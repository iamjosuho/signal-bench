import fs from 'node:fs/promises';
import path from 'node:path';
import { parseFrontmatter } from './validate-cycle.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const PUBLISHED_PATH = path.join(ROOT_DIR, 'state', 'published.json');
const CONFIG_PATH = path.join(ROOT_DIR, 'config', 'site.json');
const POSTS_DIR = path.join(ROOT_DIR, 'content', 'posts');
const SOCIAL_DIR = path.join(ROOT_DIR, 'content', 'social');

function buildBlueskyFacets(text) {
  const facets = [];
  const encoder = new TextEncoder();
  const regex = /https?:\/\/[^\s)]+/g;
  let match = regex.exec(text);
  while (match !== null) {
    const startChar = match.index;
    const url = match[0];
    const byteStart = encoder.encode(text.slice(0, startChar)).byteLength;
    const byteEnd = byteStart + encoder.encode(url).byteLength;
    facets.push({
      index: { byteStart, byteEnd },
      features: [{ $type: 'app.bsky.richtext.facet#link', uri: url }]
    });
    match = regex.exec(text);
  }
  return facets;
}

async function publishToDevto({ title, bodyMarkdown, canonicalUrl, tags, apiKey, dryRun }) {
  if (!apiKey) {
    return { status: 'skipped', reason: 'missing_devto_api_key' };
  }
  if (dryRun) {
    return { status: 'dry_run', channel: 'devto', title, canonicalUrl };
  }
  const tagList = String(tags || 'ai,developers,cloud,abotwrotethis')
    .split(',')
    .map((t) => t.trim().toLowerCase().replace(/[^a-z0-9]/g, ''))
    .filter(Boolean)
    .slice(0, 4);
  if (!tagList.includes('abotwrotethis') && tagList.length < 4) {
    tagList.push('abotwrotethis');
  }

  const response = await fetch('https://dev.to/api/articles', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'api-key': apiKey
    },
    body: JSON.stringify({
      article: {
        title,
        published: true,
        body_markdown: bodyMarkdown,
        canonical_url: canonicalUrl,
        tags: tagList
      }
    })
  });
  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`DEV.to publish failed (${response.status}): ${errText.slice(0, 300)}`);
  }
  const data = await response.json();
  return { status: 'published', id: data.id, url: data.url, publishedAt: new Date().toISOString() };
}

async function publishToBluesky({ text, handle, appPassword, dryRun }) {
  if (!handle || !appPassword) {
    return { status: 'skipped', reason: 'missing_bluesky_credentials' };
  }
  if (dryRun) {
    return { status: 'dry_run', channel: 'bluesky', length: text.length };
  }

  const sessionRes = await fetch('https://bsky.social/xrpc/com.atproto.server.createSession', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: handle, password: appPassword })
  });
  if (!sessionRes.ok) {
    throw new Error(`Bluesky auth failed (${sessionRes.status})`);
  }
  const session = await sessionRes.json();

  const record = {
    $type: 'app.bsky.feed.post',
    text,
    facets: buildBlueskyFacets(text),
    createdAt: new Date().toISOString()
  };

  const postRes = await fetch('https://bsky.social/xrpc/com.atproto.repo.createRecord', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.accessJwt}`
    },
    body: JSON.stringify({
      repo: session.did,
      collection: 'app.bsky.feed.post',
      record
    })
  });
  if (!postRes.ok) {
    const errText = await postRes.text();
    throw new Error(`Bluesky post failed (${postRes.status}): ${errText.slice(0, 300)}`);
  }
  const data = await postRes.json();
  return { status: 'published', uri: data.uri, cid: data.cid, publishedAt: new Date().toISOString() };
}

async function publishToThreads({ text, userId, accessToken, dryRun }) {
  if (!userId || !accessToken) {
    return { status: 'skipped', reason: 'missing_threads_credentials' };
  }
  if (dryRun) {
    return { status: 'dry_run', channel: 'threads', length: text.length };
  }

  const createParams = new URLSearchParams({
    media_type: 'TEXT',
    text,
    access_token: accessToken
  });
  const createRes = await fetch(`https://graph.threads.net/v1.0/${encodeURIComponent(userId)}/threads`, {
    method: 'POST',
    body: createParams
  });
  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`Threads create failed (${createRes.status}): ${errText.slice(0, 300)}`);
  }
  const created = await createRes.json();

  const publishParams = new URLSearchParams({
    creation_id: created.id,
    access_token: accessToken
  });
  const pubRes = await fetch(`https://graph.threads.net/v1.0/${encodeURIComponent(userId)}/threads_publish`, {
    method: 'POST',
    body: publishParams
  });
  if (!pubRes.ok) {
    const errText = await pubRes.text();
    throw new Error(`Threads publish failed (${pubRes.status}): ${errText.slice(0, 300)}`);
  }
  const published = await pubRes.json();
  return { status: 'published', id: published.id, publishedAt: new Date().toISOString() };
}

async function main() {
  const dryRun = process.env.DRY_RUN === 'true';
  const siteConfig = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));
  const published = JSON.parse(await fs.readFile(PUBLISHED_PATH, 'utf8'));
  published.posts = published.posts || {};
  published.social = published.social || {};

  const actions = [];
  const postFiles = (await fs.readdir(POSTS_DIR)).filter((f) => f.endsWith('.md')).sort();

  for (const fileName of postFiles) {
    const raw = await fs.readFile(path.join(POSTS_DIR, fileName), 'utf8');
    const parsed = parseFrontmatter(raw);
    if (!parsed) {
      continue;
    }
    const slug = parsed.fields.slug || fileName.replace(/\.md$/, '');
    published.posts[slug] = published.posts[slug] || {};

    if (!published.posts[slug].devto || published.posts[slug].devto.status !== 'published') {
      const canonicalUrl = `${siteConfig.siteBaseUrl.replace(/\/$/, '')}/posts/${slug}/`;
      const result = await publishToDevto({
        title: parsed.fields.title,
        bodyMarkdown: parsed.body,
        canonicalUrl,
        tags: parsed.fields.tags,
        apiKey: process.env.DEVTO_API_KEY || '',
        dryRun
      });
      actions.push({ type: 'post', slug, channel: 'devto', result });
      if (!dryRun && result.status === 'published') {
        published.posts[slug].devto = result;
      }
    }
  }

  const socialFiles = (await fs.readdir(SOCIAL_DIR)).filter((f) => f.endsWith('.json')).sort();
  for (const fileName of socialFiles) {
    const key = fileName.replace(/\.json$/, '');
    const payload = JSON.parse(await fs.readFile(path.join(SOCIAL_DIR, fileName), 'utf8'));
    published.social[key] = published.social[key] || {};

    if (payload.bluesky && published.social[key].bluesky?.status !== 'published') {
      const result = await publishToBluesky({
        text: payload.bluesky.text,
        handle: process.env.BLUESKY_HANDLE || '',
        appPassword: process.env.BLUESKY_APP_PASSWORD || '',
        dryRun
      });
      actions.push({ type: 'social', key, channel: 'bluesky', result });
      if (!dryRun && result.status === 'published') {
        published.social[key].bluesky = result;
      }
    }

    if (payload.threads && published.social[key].threads?.status !== 'published') {
      const result = await publishToThreads({
        text: payload.threads.text,
        userId: process.env.THREADS_USER_ID || '',
        accessToken: process.env.THREADS_ACCESS_TOKEN || '',
        dryRun
      });
      actions.push({ type: 'social', key, channel: 'threads', result });
      if (!dryRun && result.status === 'published') {
        published.social[key].threads = result;
      }
    }
  }

  if (!dryRun) {
    await fs.writeFile(PUBLISHED_PATH, JSON.stringify(published, null, 2) + '\n', 'utf8');
  }

  console.log(JSON.stringify({ dryRun, actions }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
