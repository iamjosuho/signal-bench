// What one release consists of, shared by the local release command and the publisher.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { CHANNELS } from './social-rules.mjs';
import { isExpired, notPending } from './social-gate.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

export const isKey = (key) => /^\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/.test(key || '');

export const contentFiles = (key) => [
  `content/posts/${key}.md`,
  `data/guides/${key}.json`,
  `content/social/${key}.json`,
  `content/images/${key}.json`,
  `content/images/${key}.social.png`,
  `content/images/${key}.cover.png`,
  `state/reviews/${key}.json`,
  `state/image-reviews/${key}.json`
];

// Identifies exactly what was approved: every file of the post, its images and its reviews.
export async function contentDigest(key, rootDir = ROOT_DIR) {
  if (!isKey(key)) throw new Error(`not a post key: ${key}`);
  const hash = createHash('sha256');
  let found = 0;
  for (const file of contentFiles(key)) {
    const bytes = await fs.readFile(path.join(rootDir, file)).catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    // Preserve existing digests when a non-guide has no evidence file.
    if (!bytes && file === `data/guides/${key}.json`) continue;
    found += bytes ? 1 : 0;
    hash.update(`${file}\0${bytes ? bytes.length : 'absent'}\0`);
    if (bytes) hash.update(bytes);
  }
  if (found === 0) throw new Error(`no content for ${key}`);
  return hash.digest('hex');
}

// Every channel this post is meant for, and why one cannot be posted any more.
export function releasePlan({ key, posts, socials, published, threadsStartDate, today }) {
  const plan = [];
  const post = posts.find((entry) => entry.slug === key);
  if (post) {
    const done = published.posts?.[key]?.devto?.status === 'published';
    const blocked = post.fields.corrected ? 'corrected article' : isExpired(post.fields.date, today) ? 'expired' : null;
    plan.push({ channel: 'devto', done, blocked: done ? null : blocked });
  }
  const payload = socials.find((entry) => entry.key === key)?.payload;
  for (const channel of CHANNELS.filter((name) => payload?.[name])) {
    const done = published.social?.[key]?.[channel]?.status === 'published';
    plan.push({ channel, done, blocked: done ? null : notPending({ key, payload, channel, posts, published, threadsStartDate, today }) });
  }
  if (plan.length === 0) throw new Error(`${key} has no article and no social post`);
  return plan;
}

// The article page a release links to. A standalone post has none.
export function pageSlug({ key, posts, socials }) {
  const payload = socials.find((entry) => entry.key === key)?.payload;
  return posts.some((entry) => entry.slug === key) ? key : payload?.standalone === true ? null : payload?.postSlug;
}

export const builtPage = (slug) => fs.readFile(path.join(ROOT_DIR, 'dist', 'posts', slug, 'index.html'));
