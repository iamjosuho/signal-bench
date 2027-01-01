// The image of a post: files, automatic checks and public address.
//   node scripts/social-image.mjs build <key>    draws the images named in content/images/<key>.json
//   node scripts/social-image.mjs public <key>   checks that the deployed images are the reviewed ones
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { cardFacts, modelIds, renderCard, renderGuideCard, VARIANTS } from './image-card.mjs';
import { readPngHeader } from './png.mjs';
import { modelsNamedIn } from './social-rules.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
export const IMAGES_DIR = path.join(ROOT_DIR, 'content', 'images');

// Limits from the official docs, see docs/social-post-rules.md. `ratio` is width / height.
const MB = 1_000_000;
export const IMAGE_LIMITS = {
  threads: { variant: 'social', bytes: 8 * MB, minWidth: 320, maxSide: 4096, ratio: [0.1, 10], alt: 1000 },
  bluesky: { variant: 'social', bytes: 2 * MB, minWidth: 320, maxSide: 4096, ratio: [0.5, 2], alt: 2000 },
  // DEV.to states only 1000 x 420. The rest are the limits of X link previews.
  cover: { variant: 'cover', bytes: 5 * MB, minWidth: 1000, maxSide: 4096, ratio: [1.5, 2.4], alt: 420 }
};

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const imageFileName = (key, variant) => `${key}.${variant}.png`;
// The hash in the address means a cached copy can never be an older image.
export const imagePublicPath = (key, variant, hash) => `/images/${key}.${variant}.${hash.slice(0, 16)}.png`;
export const imageUrl = (siteBaseUrl, key, variant, hash) => `${siteBaseUrl.replace(/\/$/, '')}${imagePublicPath(key, variant, hash)}`;

// { key: { spec, files: { social, cover } } }. A file that does not exist is left out.
export async function loadImages(dir = IMAGES_DIR) {
  const images = {};
  let names;
  try {
    names = await fs.readdir(dir);
  } catch (error) {
    if (error.code === 'ENOENT') return images;
    throw error;
  }
  for (const name of names.filter((n) => n.endsWith('.json')).sort()) {
    const key = name.replace(/\.json$/, '');
    const files = {};
    for (const variant of Object.keys(VARIANTS)) {
      if (names.includes(imageFileName(key, variant))) files[variant] = await fs.readFile(path.join(dir, imageFileName(key, variant)));
    }
    images[key] = { spec: JSON.parse(await fs.readFile(path.join(dir, name), 'utf8')), files };
  }
  return images;
}

const previousOf = (snapshots, date) => snapshots[Object.keys(snapshots).filter((other) => other < date).sort().at(-1)];

// Layer A for one image. Returns { errors, asset }, with an asset only when nothing is wrong.
export function checkImage({ key, date, channel, text, images, snapshots, siteBaseUrl, guides, posts }) {
  const limits = IMAGE_LIMITS[channel];
  const image = images?.[key];
  const bytes = image?.files?.[limits.variant];
  if (!image || !bytes) {
    return { errors: [`has no image (content/images/${image ? imageFileName(key, limits.variant) : `${key}.json`})`] };
  }
  const errors = [];
  const { spec } = image;
  const header = readPngHeader(bytes);
  if (!header) {
    errors.push('image is not a PNG file');
  } else {
    const { width, height } = header;
    const ratio = width / height;
    if (width < limits.minWidth || Math.max(width, height) > limits.maxSide) errors.push(`image is ${width} x ${height}, outside the ${channel} limits`);
    if (ratio < limits.ratio[0] || ratio > limits.ratio[1]) errors.push(`image ratio ${ratio.toFixed(2)} is outside the ${channel} limits`);
  }
  if (bytes.length > limits.bytes) errors.push(`image has ${bytes.length} bytes, ${channel} allows ${limits.bytes}`);

  const { alt } = spec;
  if (typeof alt !== 'string' || alt.trim().length < 30) errors.push('image has no alt text');
  else if ([...alt].length > limits.alt) errors.push(`image alt text has ${[...alt].length} characters, ${channel} allows ${limits.alt}`);

  const snapshot = snapshots[date];
  if (!snapshot?.openRouter?.ok) {
    errors.push(`no usable price snapshot for the image (${date})`);
    return { errors };
  }
  try {
    const guide = posts?.find((p) => p.slug === key)?.fields.type === 'guide';
    if (guide !== (spec.card === 'guide-comparison')) throw new Error('guide requires a guide-comparison card, reserved for guides');
    const card = guide ? renderGuideCard({ evidence: guides?.[key], variant: limits.variant }) : renderCard({ spec, snapshot, previousSnapshot: previousOf(snapshots, date), variant: limits.variant });
    errors.push(...card.errors.map((error) => `image: ${error}`));
    if (!card.png.equals(bytes)) errors.push('image is not what the generator draws from the snapshot: build it again');
    if (card.alt !== alt) errors.push('image alt text is not what the generator writes: build it again');
  } catch (error) {
    errors.push(`image: ${error.message}`);
  }
  // The image has to be about what the post is about.
  const ids = modelIds(spec).filter(Boolean);
  if (text !== undefined && ids.length > 0 && modelsNamedIn(text, ids).size === 0) {
    errors.push('image shows no model that the post names');
  }
  if (errors.length > 0) return { errors };
  const hash = sha256(bytes);
  return {
    errors,
    asset: { bytes, alt, sha256: hash, width: header.width, height: header.height, url: imageUrl(siteBaseUrl, key, limits.variant, hash) }
  };
}

export const drawnImage = ({ key, date, variant, images, snapshots, guides }) =>
  (images[key].spec.card === 'guide-comparison' ? renderGuideCard({ evidence: guides?.[key], variant }) : renderCard({ spec: images[key].spec, snapshot: snapshots[date], previousSnapshot: previousOf(snapshots, date), variant })).canvas;

// The figures on the image against OpenRouter as it is now.
export function checkImageLive({ key, date, images, snapshots, liveIndex }) {
  const { spec } = images[key];
  const input = { spec, snapshot: snapshots[date], previousSnapshot: previousOf(snapshots, date) };
  try {
    return isDeepStrictEqual(cardFacts(input), cardFacts({ ...input, index: liveIndex })) ? [] : ['image no longer matches live OpenRouter prices'];
  } catch (error) {
    return [`image no longer matches live OpenRouter prices: ${error.message}`];
  }
}

// The site answers unknown addresses with its home page and status 200, so only the bytes prove anything.
async function assertPublic({ what, url, type: expectedType, sha256: expected }, { sleep = async () => {}, attempts = 3 } = {}) {
  let problem;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (attempt > 1) await sleep(10_000);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000), cache: 'no-store' });
      const type = response.headers.get('content-type') || '';
      const bytes = Buffer.from(await response.arrayBuffer());
      if (!response.ok) problem = `HTTP ${response.status}`;
      else if (!type.startsWith(expectedType)) problem = `content type "${type}"`;
      else if (sha256(bytes) !== expected) problem = `other bytes than the reviewed ${what}`;
      else return;
    } catch (error) {
      problem = error.message;
    }
  }
  throw new Error(`${what} is not public at ${url} (${problem}); deploy the site first, not publishing`);
}

export const assertPublicImage = ({ url, sha256: expected }, options) => assertPublic({ what: 'image', url, type: 'image/png', sha256: expected }, options);
export const assertPublicPage = ({ url, html }, options) => assertPublic({ what: 'page', url, type: 'text/html', sha256: sha256(html) }, options);

async function main() {
  const [command, key] = process.argv.slice(2);
  const readJson = async (...parts) => JSON.parse(await fs.readFile(path.join(ROOT_DIR, ...parts), 'utf8'));
  if (!['build', 'public'].includes(command) || !/^\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/.test(key || '')) {
    throw new Error('usage: social-image.mjs build|public <key>');
  }
  if (command === 'public') {
    const { siteBaseUrl } = await readJson('config', 'site.json');
    const { files } = (await loadImages())[key] || { files: {} };
    if (Object.keys(files).length < Object.keys(VARIANTS).length) throw new Error(`${key} does not have all images`);
    for (const [variant, bytes] of Object.entries(files)) {
      const url = imageUrl(siteBaseUrl, key, variant, sha256(bytes));
      await assertPublicImage({ url, sha256: sha256(bytes) }, { attempts: 1 });
      console.log(`ok ${url}`);
    }
    return;
  }

  const specPath = path.join(IMAGES_DIR, `${key}.json`);
  const spec = JSON.parse(await fs.readFile(specPath, 'utf8'));
  const date = key.slice(0, 10);
  const dates = (await fs.readdir(path.join(ROOT_DIR, 'data', 'snapshots'))).map((name) => name.slice(0, 10)).filter((other) => other <= date);
  const snapshots = Object.fromEntries(await Promise.all(dates.map(async (day) => [day, await readJson('data', 'snapshots', `${day}.json`)])));
  if (!snapshots[date]) throw new Error(`no snapshot for ${date}`);
  const evidence = spec.card === 'guide-comparison' ? await readJson('data', 'guides', `${key}.json`) : null;
  const cards = Object.keys(VARIANTS).map((variant) => [variant, evidence ? renderGuideCard({ evidence, variant }) : renderCard({ spec, snapshot: snapshots[date], previousSnapshot: previousOf(snapshots, date), variant })]);
  const errors = cards.flatMap(([variant, card]) => card.errors.map((error) => `${variant}: ${error}`));
  for (const [variant, card] of cards) {
    const file = path.join(IMAGES_DIR, imageFileName(key, variant));
    await fs.writeFile(file, card.png);
    console.log(`${file} ${card.width}x${card.height} ${card.png.length} bytes`);
  }
  await fs.writeFile(specPath, JSON.stringify({ ...spec, alt: cards[0][1].alt }, null, 2) + '\n', 'utf8');
  if (errors.length > 0) throw new Error(`the gate will refuse this image:\n- ${errors.join('\n- ')}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
