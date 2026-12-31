import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { loadGateContext, notPending, runCoverGate, runGate, taipeiDate } from './social-gate.mjs';
import { assertPublicImage } from './social-image.mjs';
import { fingerprint } from './social-review.mjs';
import { findNearDuplicate, NEAR_DUPLICATE, normalizeText } from './social-rules.mjs';
import { redactToken, threadsRequest } from './threads-api.mjs';
import { parseFrontmatter } from './validate-cycle.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const PUBLISHED_PATH = path.join(ROOT_DIR, 'state', 'published.json');
const CONFIG_PATH = path.join(ROOT_DIR, 'config', 'site.json');
const POSTS_DIR = path.join(ROOT_DIR, 'content', 'posts');
const SOCIAL_DIR = path.join(ROOT_DIR, 'content', 'social');

export function buildBlueskyFacets(text) {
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

async function publishToDevto({ title, bodyMarkdown, canonicalUrl, tags, image, apiKey, dryRun, sleep }) {
  if (!apiKey) {
    return { status: 'skipped', reason: 'missing_devto_api_key' };
  }
  if (dryRun) {
    return { status: 'dry_run', channel: 'devto', title, canonicalUrl, image: image.url };
  }
  const tagList = String(tags || 'ai,developers,cloud,abotwrotethis')
    .split(',')
    .map((t) => t.trim().toLowerCase().replace(/[^a-z0-9]/g, ''))
    .filter(Boolean)
    .slice(0, 4);
  if (!tagList.includes('abotwrotethis') && tagList.length < 4) {
    tagList.push('abotwrotethis');
  }

  const mineRes = await fetch('https://dev.to/api/articles/me/published?per_page=100', {
    headers: { 'api-key': apiKey }
  });
  if (!mineRes.ok) {
    throw new Error(`DEV.to duplicate check failed (${mineRes.status}); not publishing`);
  }
  const existing = (await mineRes.json()).find((article) => article.canonical_url === canonicalUrl);
  if (existing) {
    return { status: 'published', id: existing.id, url: existing.url, publishedAt: existing.published_at, recovered: true };
  }

  await assertPublicImage(image, { sleep });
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
        main_image: image.url,
        tags: tagList
      }
    })
  });
  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`DEV.to publish failed (${response.status}): ${errText.slice(0, 300)}`);
  }
  const data = await response.json();
  // The article is live at this point, so a missing cover is noted in the receipt instead of failing.
  return {
    status: 'published',
    id: data.id,
    url: data.url,
    publishedAt: new Date().toISOString(),
    ...(data.cover_image ? {} : { warning: 'DEV.to did not return a cover image' })
  };
}

// An earlier copy of this post on the channel, found by its article link or, for a standalone post,
// by its exact text. Anything else that is nearly the same blocks publishing.
function findEarlierCopy({ text, postUrl, recentPosts, channel }) {
  const copy = recentPosts.find((post) =>
    postUrl ? post.text?.includes(postUrl) : normalizeText(post.text) === normalizeText(text)
  );
  if (copy) {
    return copy;
  }
  const nearest = findNearDuplicate(text, recentPosts.map((post) => post.text).filter(Boolean));
  if (nearest.score >= NEAR_DUPLICATE.fail) {
    throw new Error(`refused: near-duplicate of a post already on ${channel} ("${nearest.text.slice(0, 60)}")`);
  }
  return null;
}

async function publishToBluesky({ text, postUrl, image, handle, appPassword, dryRun }) {
  if (!handle || !appPassword) {
    return { status: 'skipped', reason: 'missing_bluesky_credentials' };
  }
  if (dryRun) {
    return { status: 'dry_run', channel: 'bluesky', length: text.length, image: image.sha256 };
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

  const listParams = new URLSearchParams({ repo: session.did, collection: 'app.bsky.feed.post', limit: '100' });
  const listRes = await fetch(`https://bsky.social/xrpc/com.atproto.repo.listRecords?${listParams}`, {
    headers: { Authorization: `Bearer ${session.accessJwt}` }
  });
  if (!listRes.ok) {
    throw new Error(`Bluesky duplicate check failed (${listRes.status}); not publishing`);
  }
  const recentPosts = (await listRes.json()).records
    .filter((r) => !r.value?.reply)
    .map((r) => ({ uri: r.uri, cid: r.cid, text: r.value?.text, createdAt: r.value?.createdAt }));
  const existing = findEarlierCopy({ text, postUrl, recentPosts, channel: 'Bluesky' });
  if (existing) {
    return { status: 'published', uri: existing.uri, cid: existing.cid, publishedAt: existing.createdAt, recovered: true };
  }

  const uploadRes = await fetch('https://bsky.social/xrpc/com.atproto.repo.uploadBlob', {
    method: 'POST',
    headers: { 'Content-Type': 'image/png', Authorization: `Bearer ${session.accessJwt}` },
    body: image.bytes
  });
  if (!uploadRes.ok) {
    throw new Error(`Bluesky image upload failed (${uploadRes.status}); not publishing`);
  }
  const { blob } = await uploadRes.json();
  if (!blob?.ref || blob.size !== image.bytes.length || blob.mimeType !== 'image/png') {
    throw new Error('Bluesky did not store the image as sent; not publishing');
  }

  // The article link stays a clickable facet in the text: a post holds an image or a link card, not both.
  const record = {
    $type: 'app.bsky.feed.post',
    text,
    facets: buildBlueskyFacets(text),
    embed: {
      $type: 'app.bsky.embed.images',
      images: [{ alt: image.alt, image: blob, aspectRatio: { width: image.width, height: image.height } }]
    },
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

// Meta advises about 30 seconds before publishing, then one status query a minute for at most
// five minutes.
async function waitForThreadsContainer({ containerId, accessToken, sleep }) {
  await sleep(30_000);
  for (let attempt = 1; ; attempt += 1) {
    const { status, error_message: reason } = await threadsRequest(encodeURIComponent(containerId), {
      accessToken,
      params: { fields: 'status,error_message' },
      action: 'container status check'
    });
    if (status === 'FINISHED') {
      return;
    }
    if (status !== 'IN_PROGRESS' || attempt === 5) {
      throw new Error(`Threads container not ready (${status}${reason ? `: ${redactToken(reason, accessToken)}` : ''}); not publishing`);
    }
    await sleep(60_000);
  }
}

async function publishToThreads({ text, topicTag, postUrl, image, userId, accessToken, dryRun, sleep }) {
  if (!userId || !accessToken) {
    return { status: 'skipped', reason: 'missing_threads_credentials' };
  }
  if (dryRun) {
    return { status: 'dry_run', channel: 'threads', length: text.length, image: image.url };
  }

  const user = encodeURIComponent(userId);
  const recent = await threadsRequest(`${user}/threads`, {
    accessToken,
    params: { fields: 'id,text,timestamp', limit: '100' },
    action: 'duplicate check'
  });
  const existing = findEarlierCopy({ text, postUrl, recentPosts: recent.data, channel: 'Threads' });
  if (existing) {
    return { status: 'published', id: existing.id, publishedAt: existing.timestamp, recovered: true };
  }

  await assertPublicImage(image, { sleep });
  const container = await threadsRequest(`${user}/threads`, {
    accessToken,
    method: 'POST',
    params: { media_type: 'IMAGE', image_url: image.url, alt_text: image.alt, text, ...(topicTag === undefined ? {} : { topic_tag: topicTag }) },
    action: 'create'
  });
  if (!container.id) {
    throw new Error('Threads create returned no container id; not publishing');
  }
  await waitForThreadsContainer({ containerId: container.id, accessToken, sleep });
  const published = await threadsRequest(`${user}/threads_publish`, {
    accessToken,
    method: 'POST',
    params: { creation_id: container.id },
    action: 'publish'
  });
  return { status: 'published', id: published.id, publishedAt: new Date().toISOString() };
}

// Publishes whatever has no receipt yet. `save` runs after every success, so a later failure
// cannot lose a receipt, and one failing channel does not stop the others.
export async function publishPending({
  posts,
  socials,
  siteBaseUrl,
  threadsStartDate,
  published,
  env,
  dryRun,
  save,
  sleep = delay,
  today = taipeiDate(),
  // Fails closed: a caller that forgets the gate cannot post.
  gate = async () => ({ errors: ['no gate was run'] }),
  coverGate = async () => ({ errors: ['no gate was run'] })
}) {
  published.posts = published.posts || {};
  published.social = published.social || {};
  const actions = [];
  const failures = [];
  const urlFor = (slug) => `${siteBaseUrl.replace(/\/$/, '')}/posts/${slug}/`;
  // A corrected article is a fix to something already announced, never a new announcement.
  const correctedSlugs = new Set(posts.filter((post) => post.fields.corrected).map((post) => post.slug));

  // There is no text-only fallback: no image, no post.
  function passed({ errors, image }) {
    if (errors.length > 0) {
      throw new Error(`refused by the gate: ${errors.join('; ')}`);
    }
    if (!image?.bytes || !image.alt || !image.url || !image.sha256) {
      throw new Error('refused: the gate returned no image');
    }
    return image;
  }

  async function run(receipts, channel, label, publish) {
    if (receipts[channel]?.status === 'published') {
      return;
    }
    try {
      const result = await publish();
      actions.push({ ...label, channel, result });
      if (!dryRun && result.status === 'published') {
        receipts[channel] = result;
        await save(published);
      }
    } catch (error) {
      failures.push({ ...label, channel, error: error.message });
    }
  }

  for (const { slug, fields, body } of posts) {
    if (correctedSlugs.has(slug)) {
      continue;
    }
    published.posts[slug] = published.posts[slug] || {};
    await run(published.posts[slug], 'devto', { type: 'post', slug }, async () =>
      publishToDevto({
        image: passed(await coverGate({ slug, fields })),
        title: fields.title,
        bodyMarkdown: body,
        canonicalUrl: urlFor(slug),
        tags: fields.tags,
        apiKey: env.DEVTO_API_KEY || '',
        dryRun,
        sleep
      })
    );
  }

  const publishers = {
    bluesky: (entry, postUrl, image) =>
      publishToBluesky({
        image,
        text: entry.text,
        postUrl,
        handle: env.BLUESKY_HANDLE || '',
        appPassword: env.BLUESKY_APP_PASSWORD || '',
        dryRun
      }),
    threads: (entry, postUrl, image) =>
      publishToThreads({
        image,
        text: entry.text,
        topicTag: entry.topicTag,
        postUrl,
        userId: env.THREADS_USER_ID || '',
        accessToken: env.THREADS_ACCESS_TOKEN || '',
        dryRun,
        sleep
      })
  };
  for (const { key, payload } of socials) {
    for (const [channel, publish] of Object.entries(publishers)) {
      // Old, corrected, expired and already published posts. Threads joined later than the other
      // channels, so articles from before its start date have no receipt and must not be backfilled.
      if (notPending({ key, payload, channel, posts, published, threadsStartDate, today })) {
        continue;
      }
      published.social[key] = published.social[key] || {};
      await run(published.social[key], channel, { type: 'social', key }, async () => {
        const image = passed(await gate({ key, payload, channel }));
        const entry = payload[channel];
        const result = await publish(entry, payload.standalone === true ? undefined : urlFor(payload.postSlug), image);
        if (result.status !== 'published') {
          return result;
        }
        // A recovered post may be older than this image.
        return { ...result, textHash: fingerprint({ channel, ...entry }), ...(result.recovered ? {} : { imageSha256: image.sha256 }) };
      });
    }
  }

  return { actions, failures };
}

export async function loadContent() {
  const posts = [];
  for (const fileName of (await fs.readdir(POSTS_DIR)).filter((f) => f.endsWith('.md')).sort()) {
    const parsed = parseFrontmatter(await fs.readFile(path.join(POSTS_DIR, fileName), 'utf8'));
    if (parsed) {
      posts.push({ slug: parsed.fields.slug || fileName.replace(/\.md$/, ''), ...parsed });
    }
  }
  const socials = [];
  for (const fileName of (await fs.readdir(SOCIAL_DIR)).filter((f) => f.endsWith('.json')).sort()) {
    socials.push({
      key: fileName.replace(/\.json$/, ''),
      payload: JSON.parse(await fs.readFile(path.join(SOCIAL_DIR, fileName), 'utf8'))
    });
  }
  return { posts, socials };
}

async function main() {
  const dryRun = process.env.DRY_RUN === 'true';
  const siteConfig = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));
  const published = JSON.parse(await fs.readFile(PUBLISHED_PATH, 'utf8'));
  const content = await loadContent();
  const context = await loadGateContext(content);
  const { actions, failures } = await publishPending({
    ...content,
    siteBaseUrl: siteConfig.siteBaseUrl,
    threadsStartDate: context.threadsStartDate,
    today: context.today,
    gate: ({ key, payload, channel }) => runGate({ key, payload, channel, context, live: true }),
    coverGate: ({ slug, fields }) => runCoverGate({ slug, fields, context, live: true }),
    published,
    env: process.env,
    dryRun,
    save: (state) => fs.writeFile(PUBLISHED_PATH, JSON.stringify(state, null, 2) + '\n', 'utf8')
  });

  console.log(JSON.stringify({ dryRun, actions, failures }, null, 2));
  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
