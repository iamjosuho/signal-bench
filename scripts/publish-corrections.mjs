import fs from 'node:fs/promises';
import path from 'node:path';
import { buildBlueskyFacets, loadContent } from './publish-channels.mjs';
import { checkReview, loadReviews } from './social-review.mjs';
import { checkText } from './social-rules.mjs';

// Pushes corrections to posts that are already live: rewrites the DEV.to body and adds one Bluesky
// reply. Reads config/corrections.json (what to correct) and state/published.json (where it is live).
// Reply receipts go to state/corrections.json, which the publisher never reads.
const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const CORRECTIONS_PATH = path.join(ROOT_DIR, 'config', 'corrections.json');
const RECEIPTS_PATH = path.join(ROOT_DIR, 'state', 'corrections.json');
const PUBLISHED_PATH = path.join(ROOT_DIR, 'state', 'published.json');
const CONFIG_PATH = path.join(ROOT_DIR, 'config', 'site.json');
const POST_COLLECTION = 'app.bsky.feed.post';

const normalize = (text) => String(text ?? '').replace(/\r\n/g, '\n').trim();

async function requestJson(label, url, options) {
  const response = await fetch(url, options);
  if (!response.ok) {
    throw new Error(`${label} failed (${response.status}): ${(await response.text()).slice(0, 300)}`);
  }
  return response.json();
}

function lineDiff(before, after) {
  const [a, b] = [normalize(before).split('\n'), normalize(after).split('\n')];
  return {
    removed: a.filter((line) => !b.includes(line)),
    added: b.filter((line) => !a.includes(line))
  };
}

export function devtoArticleId(published, slug) {
  const receipt = published.posts?.[slug]?.devto;
  if (receipt?.status !== 'published' || !Number.isInteger(receipt.id)) {
    throw new Error(`no DEV.to receipt for ${slug} in state/published.json`);
  }
  return receipt.id;
}

async function fetchOwnArticle(id, apiKey) {
  const articles = await requestJson('DEV.to article list', 'https://dev.to/api/articles/me/published?per_page=1000', {
    headers: { 'api-key': apiKey }
  });
  const article = articles.find((entry) => entry.id === id);
  if (!article) {
    throw new Error(`DEV.to article ${id} is not among the published articles of this account`);
  }
  return article;
}

const keptFields = (article) => ({
  title: article.title,
  tags: [article.tag_list].flat().join(', '),
  canonicalUrl: article.canonical_url,
  url: article.url,
  publishedAt: article.published_at
});

export async function correctDevto({ id, body, canonicalUrl, apiKey, dryRun }) {
  if (!apiKey) {
    throw new Error('missing DEVTO_API_KEY');
  }
  const before = await fetchOwnArticle(id, apiKey);
  if (before.canonical_url !== canonicalUrl) {
    throw new Error(`DEV.to article ${id} has canonical URL ${before.canonical_url}, expected ${canonicalUrl}`);
  }
  const kept = keptFields(before);
  if (normalize(before.body_markdown) === normalize(body)) {
    return { status: 'unchanged', id, kept };
  }
  if (dryRun) {
    return { status: 'dry_run', id, kept, diff: lineDiff(before.body_markdown, body) };
  }

  // Only the body is sent, so DEV.to keeps title, tags, canonical URL and published state.
  await requestJson('DEV.to update', `https://dev.to/api/articles/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'api-key': apiKey },
    body: JSON.stringify({ article: { body_markdown: body } })
  });

  const after = await fetchOwnArticle(id, apiKey);
  if (normalize(after.body_markdown) !== normalize(body)) {
    throw new Error(`DEV.to accepted the update to ${id}, but the live body does not match`);
  }
  if (JSON.stringify(keptFields(after)) !== JSON.stringify(kept)) {
    throw new Error(`DEV.to update to ${id} changed other fields: ${JSON.stringify({ kept, now: keptFields(after) })}`);
  }
  return { status: 'updated', id, kept };
}

export async function replyOnBluesky({ parent, text, handle, appPassword, dryRun }) {
  if (parent?.status !== 'published' || !parent.uri || !parent.cid) {
    throw new Error('no Bluesky receipt for the post being corrected in state/published.json');
  }
  if ([...text].length > 300) {
    throw new Error(`Bluesky reply is ${[...text].length} characters, limit is 300`);
  }
  if (!handle || !appPassword) {
    throw new Error('missing BLUESKY_HANDLE or BLUESKY_APP_PASSWORD');
  }

  const session = await requestJson('Bluesky auth', 'https://bsky.social/xrpc/com.atproto.server.createSession', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: handle, password: appPassword })
  });
  const auth = { Authorization: `Bearer ${session.accessJwt}` };

  const records = [];
  let cursor;
  do {
    const params = new URLSearchParams({ repo: session.did, collection: POST_COLLECTION, limit: '100' });
    if (cursor) params.set('cursor', cursor);
    const page = await requestJson(
      'Bluesky duplicate check',
      `https://bsky.social/xrpc/com.atproto.repo.listRecords?${params}`,
      { headers: auth }
    );
    records.push(...page.records);
    cursor = page.records.length > 0 ? page.cursor : undefined;
  } while (cursor);

  if (!records.some((r) => r.uri === parent.uri && r.cid === parent.cid)) {
    throw new Error(`Bluesky post ${parent.uri} is not live on this account with the recorded cid`);
  }
  const replies = records.filter((r) => r.value?.reply?.parent?.uri === parent.uri);
  const existing = replies.find((r) => r.value.text === text);
  const receipt = { parentUri: parent.uri, text };
  if (existing) {
    return { status: 'published', uri: existing.uri, cid: existing.cid, ...receipt, publishedAt: existing.value.createdAt, recovered: true };
  }
  if (replies.length > 0) {
    throw new Error(`this account already replied to ${parent.uri} with other text (${replies[0].uri}); not replying again`);
  }

  const ref = { uri: parent.uri, cid: parent.cid };
  const record = {
    $type: POST_COLLECTION,
    text,
    facets: buildBlueskyFacets(text),
    reply: { root: ref, parent: ref },
    createdAt: new Date().toISOString()
  };
  if (dryRun) {
    return { status: 'dry_run', record };
  }
  const created = await requestJson('Bluesky reply', 'https://bsky.social/xrpc/com.atproto.repo.createRecord', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth },
    body: JSON.stringify({ repo: session.did, collection: POST_COLLECTION, record })
  });
  return { status: 'published', uri: created.uri, cid: created.cid, ...receipt, publishedAt: record.createdAt };
}

// One failing correction does not stop the others, and each reply receipt is saved as soon as it exists.
export async function applyCorrections({ corrections, posts, published, receipts, reviews = {}, siteBaseUrl, env, dryRun, save }) {
  const actions = [];
  const failures = [];
  async function run(slug, channel, correct) {
    try {
      actions.push({ slug, channel, result: await correct() });
    } catch (error) {
      failures.push({ slug, channel, error: error.message });
    }
  }

  for (const [slug, correction] of Object.entries(corrections)) {
    const post = posts.find((entry) => entry.slug === slug);
    if (!post?.fields.corrected) {
      failures.push({ slug, error: 'no article with this slug is marked corrected' });
      continue;
    }
    if (correction.devto) {
      await run(slug, 'devto', () =>
        correctDevto({
          id: devtoArticleId(published, slug),
          body: post.body,
          canonicalUrl: `${siteBaseUrl.replace(/\/$/, '')}/posts/${slug}/`,
          apiKey: env.DEVTO_API_KEY,
          dryRun
        })
      );
    }
    if (correction.blueskyReply) {
      await run(slug, 'bluesky', async () => {
        const recorded = receipts[slug]?.blueskyReply;
        if (recorded) {
          return { status: 'already_recorded', uri: recorded.uri };
        }
        // A correction quotes the wrong price, so the price rules do not apply to it. The rest does.
        const reply = { channel: 'bluesky', text: correction.blueskyReply };
        const problems = [...checkText(reply).errors, ...checkReview({ reviews, key: `correction-${slug}`, ...reply })];
        if (problems.length > 0) {
          throw new Error(`refused by the gate: ${problems.join('; ')}`);
        }
        const result = await replyOnBluesky({
          parent: published.social?.[slug]?.bluesky,
          text: correction.blueskyReply,
          handle: env.BLUESKY_HANDLE,
          appPassword: env.BLUESKY_APP_PASSWORD,
          dryRun
        });
        if (!dryRun) {
          receipts[slug] = { ...receipts[slug], blueskyReply: result };
          await save(receipts);
        }
        return result;
      });
    }
  }
  return { actions, failures };
}

async function main() {
  const readJson = async (file) => JSON.parse(await fs.readFile(file, 'utf8'));
  // Live only when explicitly asked for.
  const dryRun = process.env.DRY_RUN !== 'false';
  const { actions, failures } = await applyCorrections({
    corrections: await readJson(CORRECTIONS_PATH),
    posts: (await loadContent()).posts,
    published: await readJson(PUBLISHED_PATH),
    receipts: await readJson(RECEIPTS_PATH),
    reviews: await loadReviews(),
    siteBaseUrl: (await readJson(CONFIG_PATH)).siteBaseUrl,
    env: process.env,
    dryRun,
    save: (state) => fs.writeFile(RECEIPTS_PATH, JSON.stringify(state, null, 2) + '\n', 'utf8')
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
