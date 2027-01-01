// The one gate for every Threads and Bluesky post. `validate` runs it without live prices, the
// publisher runs it again with live prices right before each post. There is no way to switch it off.
//   node scripts/social-gate.mjs [--live]                          checks everything waiting to be published
//   node scripts/social-gate.mjs packet <key> <channel>             prints what the reviewer gets
//   node scripts/social-gate.mjs record <key> <channel> <file.json> stores the reviewer's answer
//   node scripts/social-gate.mjs image-packet <key> <channel>       the same for the image, where channel
//   node scripts/social-gate.mjs image-record <key> <channel> <file.json>  can also be cover
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { shrink } from './canvas.mjs';
import { fetchOpenRouterModels } from './collect-snapshot.mjs';
import { modelIds } from './image-card.mjs';
import { encodePng } from './png.mjs';
import { checkImage, checkImageLive, drawnImage, IMAGE_LIMITS, imageFileName, IMAGES_DIR, loadImages } from './social-image.mjs';
import {
  addAttempt,
  addImageAttempt,
  buildImagePacket,
  buildPacket,
  checkImageReview,
  checkReview,
  IMAGE_REVIEWS_DIR,
  loadReviews,
  REVIEWS_DIR
} from './social-review.mjs';
import { CHANNELS, checkModelCounts, checkPrices, checkText, findNearDuplicate, NEAR_DUPLICATE, normalizeText, parseWorkload } from './social-rules.mjs';
import { isIsoDate, isThreadsEligible } from './threads-api.mjs';
import { hashSource, recheckEvidence, validateEvidence } from './guide-evidence.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const DAY_MS = 24 * 60 * 60 * 1000;
// Prices move daily, so an unpublished post goes stale. This also stops a backfill.
export const MAX_POST_AGE_DAYS = 2;
const DUPLICATE_WINDOW_DAYS = 30;

export const taipeiDate = (now = new Date()) => now.toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

export const isExpired = (date, today) => !isIsoDate(date) || daysBetween(date, today) > MAX_POST_AGE_DAYS;

// Why a channel of a payload will never be posted, or null when it is waiting to go out.
export function notPending({ key, payload, channel, posts, published, threadsStartDate, today }) {
  if (!payload[channel]) return 'no text for this channel';
  if (published.social?.[key]?.[channel]?.status === 'published') return 'already published';
  if (payload.standalone !== true) {
    const post = posts.find((entry) => entry.slug === payload.postSlug);
    if (post?.fields.corrected) return 'corrected article';
    if (channel === 'threads' && post && !isThreadsEligible(post.fields.date, threadsStartDate)) return 'before the Threads start date';
  }
  if (channel === 'threads' && !isThreadsEligible(payload.date, threadsStartDate)) return 'before the Threads start date';
  if (isExpired(payload.date, today)) return 'expired';
  return null;
}

export function checkShape({ key, payload, posts }) {
  const errors = [];
  if (payload.standalone === true) {
    if (payload.postSlug) errors.push('a standalone post cannot have a postSlug');
  } else if (payload.standalone !== undefined) {
    errors.push('standalone must be true or absent');
  } else {
    const post = posts.find((entry) => entry.slug === payload.postSlug);
    if (!post) {
      errors.push('postSlug is not an existing article (use "standalone": true for a post without one)');
    } else if (post.fields.date !== payload.date) {
      errors.push(`date must be the article date ${post.fields.date}`);
    }
  }
  if (!key.startsWith(`${payload.date}-`)) errors.push('file name must start with its date');
  return errors;
}

const indexOf = (snapshot) => snapshot?.openRouter?.priceIndex || {};

// Layer A. Returns { errors, warnings }.
export function runRules({ key, payload, channel, context }) {
  const { posts, socials, snapshots, tools, siteBaseUrl, today, seenTexts = [] } = context;
  const { text, topicTag, models = [] } = payload[channel];
  const post = posts.find((entry) => entry.slug === payload.postSlug);
  if (typeof text !== 'string' || !Array.isArray(models)) {
    return { errors: ['text must be a string and models a list'], warnings: [] };
  }
  const articleUrl = payload.standalone === true ? undefined : `${siteBaseUrl.replace(/\/$/, '')}/posts/${payload.postSlug}/`;
  const { errors, warnings } = checkText({ channel, text, topicTag, tools, articleUrl });
  errors.unshift(...checkShape({ key, payload, posts }));
  if (payload.date > today) errors.push('date is in the future');

  const snapshot = snapshots[payload.date];
  if (!snapshot?.openRouter?.ok) {
    errors.push(`no usable price snapshot for ${payload.date}`);
  } else {
    const previousDate = Object.keys(snapshots).filter((date) => date < payload.date).sort().at(-1);
    errors.push(
      ...checkPrices({
        text,
        models,
        today: indexOf(snapshot),
        previous: indexOf(snapshots[previousDate]),
        workloads: workloadsOf(post)
      }),
      ...checkModelCounts(text, snapshot.openRouter)
    );
  }

  const recent = socials
    .filter((other) => other.key !== key && other.payload[channel]?.text)
    .filter((other) => Math.abs(daysBetween(other.payload.date, payload.date)) <= DUPLICATE_WINDOW_DAYS)
    .map((other) => other.payload[channel].text);
  // The same text already on the channel is this post with a lost receipt: the publisher recovers it.
  const seen = seenTexts.filter((other) => normalizeText(other) !== normalizeText(text));
  const nearest = findNearDuplicate(text, [...recent, ...seen]);
  if (nearest.score >= NEAR_DUPLICATE.fail) {
    errors.push(`is a near-duplicate (${nearest.score.toFixed(2)}) of "${nearest.text.slice(0, 60)}"`);
  } else if (nearest.score >= NEAR_DUPLICATE.warn) {
    warnings.push(`resembles a recent post (${nearest.score.toFixed(2)}): "${nearest.text.slice(0, 60)}"`);
  }
  return { errors, warnings };
}

function workloadsOf(post) {
  return (post?.body || '').split('\n').filter((line) => line.trim().startsWith('|')).flatMap((line) => line.split('|').map(parseWorkload).filter(Boolean));
}

// The same price rules against OpenRouter as it is now. No prices, no post.
export async function recheckLivePrices({ payload, channel, context, fetchModels = fetchOpenRouterModels }) {
  const { text, models = [] } = payload[channel];
  if (models.length === 0 && !/[$%]/.test(text)) return [];
  const live = await fetchModels();
  if (!live.ok) return [`live prices are not available (${live.error}); not publishing`];
  const previousDate = Object.keys(context.snapshots).filter((date) => date < payload.date).sort().at(-1);
  return checkPrices({
    text,
    models,
    today: live.priceIndex,
    previous: indexOf(context.snapshots[previousDate]),
    workloads: workloadsOf(context.posts.find((entry) => entry.slug === payload.postSlug)),
    source: 'live OpenRouter prices'
  });
}

const guideReviewHash = (evidence) => hashSource(Buffer.from(JSON.stringify(evidence)));
function guideReviewErrors(reviews, key, channel, evidence) {
  if (!evidence || reviews?.[key]?.[channel]?.attempts?.at(-1)?.guideEvidenceSha256 !== guideReviewHash(evidence)) return ['review is not bound to this guide evidence'];
  return [];
}

// Layer A and B of the image that goes out with a post. `text` is the post, or the title for a cover.
function runImageGate({ key, date, channel, text, topicTag, context }) {
  const { errors, asset } = checkImage({ key, date, channel, text, ...context });
  if (errors.length === 0) {
    const { alt, sha256 } = asset;
    errors.push(...checkImageReview({ imageReviews: context.imageReviews, key, channel, text, topicTag, alt, sha256 }));
    if (context.posts.find((post) => post.slug === key)?.fields.type === 'guide') errors.push(...guideReviewErrors(context.imageReviews, key, channel, context.guides?.[key]));
  }
  return { errors, asset };
}

async function recheckLiveImage({ key, date, context, fetchModels = fetchOpenRouterModels }) {
  if (context.images[key]?.spec?.card === 'guide-comparison') return [];
  const live = await fetchModels();
  if (!live.ok) return [`live prices are not available (${live.error}); not publishing`];
  return checkImageLive({ key, date, images: context.images, snapshots: context.snapshots, liveIndex: live.priceIndex });
}

// `image` is only returned when everything passed.
export async function runGate({ key, payload, channel, context, live = false, fetchModels, fetchSource, now = new Date() }) {
  const { errors, warnings } = runRules({ key, payload, channel, context });
  const post = context.posts.find((entry) => entry.slug === payload.postSlug) || context.posts.find((entry) => entry.slug === key && entry.fields.type === 'guide');
  if (post?.fields.type === 'guide') {
    if (post.slug !== key || payload.postSlug !== key || payload.standalone === true) errors.push('guide social and article must share one key');
    errors.push(...validateEvidence(context.guides?.[post.slug], { key: post.slug, now }));
    if (live && !errors.length) errors.push(...await recheckEvidence(context.guides[post.slug], { key: post.slug, now, fetchSource }));
  }
  if (errors.length === 0) {
    errors.push(...checkReview({ reviews: context.reviews, key, channel, ...payload[channel] }));
    if (post?.fields.type === 'guide') errors.push(...guideReviewErrors(context.reviews, key, channel, context.guides?.[post.slug]));
  }
  const { text, topicTag } = payload[channel];
  const image = runImageGate({ key, date: payload.date, channel, text, topicTag, context });
  errors.push(...image.errors);
  if (errors.length === 0 && live) {
    errors.push(...(await recheckLivePrices({ payload, channel, context, fetchModels })));
    errors.push(...(await recheckLiveImage({ key, date: payload.date, context, fetchModels })));
  }
  return { errors, warnings, ...(errors.length === 0 ? { image: image.asset } : {}) };
}

// The cover of an article that is not on DEV.to yet.
export async function runCoverGate({ slug, fields, context, live = false, fetchModels, fetchSource, now = new Date() }) {
  const { errors, asset } = runImageGate({ key: slug, date: fields.date, channel: 'cover', text: fields.title, context });
  if (fields.type === 'guide') {
    errors.push(...validateEvidence(context.guides?.[slug], { key: slug, now }));
    if (live && !errors.length) errors.push(...await recheckEvidence(context.guides[slug], { key: slug, now, fetchSource }));
  }
  if (errors.length === 0 && live) {
    errors.push(...(await recheckLiveImage({ key: slug, date: fields.date, context, fetchModels })));
  }
  return { errors, ...(errors.length === 0 ? { image: asset } : {}) };
}

export const coverPending = ({ slug, fields, published }) => !fields.corrected && published.posts?.[slug]?.devto?.status !== 'published';

async function readJson(...parts) {
  return JSON.parse(await fs.readFile(path.join(ROOT_DIR, ...parts), 'utf8'));
}

async function readDated(dir) {
  const names = (await fs.readdir(path.join(ROOT_DIR, 'data', dir))).filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name));
  return Object.fromEntries(await Promise.all(names.map(async (name) => [name.slice(0, 10), await readJson('data', dir, name)])));
}

// Everything the gate needs besides the articles and payloads themselves.
export async function loadGateContext({ posts, socials }) {
  const [snapshots, telemetry, affiliates, site, threads, published, reviews, imageReviews, images] = await Promise.all([
    readDated('snapshots'),
    readDated('telemetry'),
    readJson('state', 'affiliates.json'),
    readJson('config', 'site.json'),
    readJson('config', 'threads.json'),
    readJson('state', 'published.json'),
    loadReviews(),
    loadReviews(IMAGE_REVIEWS_DIR),
    loadImages()
  ]);
  const guides = {};
  for (const post of posts.filter((post) => post.fields.type === 'guide')) {
    guides[post.slug] = await readJson('data', 'guides', `${post.slug}.json`).catch((error) => { if (error.code === 'ENOENT') return null; throw error; });
  }
  const latest = telemetry[Object.keys(telemetry).sort().at(-1)];
  // Posts made by hand are only known from telemetry.
  const seenTexts = [...(latest?.threads?.posts || []), ...(latest?.bluesky?.posts || [])].map((post) => post.text).filter(Boolean);
  return {
    posts,
    socials,
    snapshots,
    guides,
    seenTexts,
    reviews,
    imageReviews,
    images,
    published,
    tools: affiliates.tools,
    siteBaseUrl: site.siteBaseUrl,
    threadsStartDate: threads.startDate,
    today: taipeiDate()
  };
}

export async function gatePending(context, { live = false, fetchModels } = {}) {
  const results = [];
  for (const { key, payload } of context.socials) {
    for (const channel of CHANNELS) {
      const skipped = notPending({ key, payload, channel, ...context });
      if (skipped) {
        if (skipped === 'expired') results.push({ key, channel, skipped });
        continue;
      }
      const { errors, warnings } = await runGate({ key, payload, channel, context, live, fetchModels });
      results.push({ key, channel, errors, warnings });
    }
  }
  for (const { slug, fields } of context.posts) {
    if (!coverPending({ slug, fields, published: context.published })) continue;
    const { errors } = await runCoverGate({ slug, fields, context, live, fetchModels });
    results.push({ key: slug, channel: 'cover', errors, warnings: [] });
  }
  return results;
}

async function saveAttempt({ key, channel, file, verdict, dir = REVIEWS_DIR }) {
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, `${key}.json`), JSON.stringify(file, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ key, channel, attempt: file[channel].attempts.length, ...verdict }, null, 2));
  if (!verdict.pass) process.exitCode = 1;
}

function priceFacts({ date, models, context }) {
  const index = indexOf(context.snapshots[date]);
  const bases = new Set(models.map((id) => id.split(':')[0]));
  return {
    date,
    prices: Object.fromEntries(models.map((id) => [id, index[id]])),
    otherListingsWithSimilarNames: Object.fromEntries(
      Object.entries(index).filter(([id]) => !models.includes(id) && [...bases].some((base) => id.startsWith(base.replace(/-\d{4}$/, ''))))
    )
  };
}

async function reviewImage({ command, key, channel, answerPath, context }) {
  const payload = context.socials.find((social) => social.key === key)?.payload;
  const post = context.posts.find((entry) => entry.slug === (channel === 'cover' ? key : payload?.postSlug));
  const content = channel === 'cover' ? post && { text: post.fields.title } : payload?.[channel];
  if (!content || !IMAGE_LIMITS[channel]) {
    throw new Error(`usage: social-gate.mjs ${command} <key> <${Object.keys(IMAGE_LIMITS).join('|')}>${command === 'image-record' ? ' <answer.json>' : ''}`);
  }
  const { text, topicTag } = content;
  const date = channel === 'cover' ? post.fields.date : payload.date;
  const { errors, asset } = checkImage({ key, date, channel, text, ...context });
  if (errors.length > 0) {
    throw new Error(`fix these before the review:\n- ${errors.join('\n- ')}`);
  }
  const { alt, sha256 } = asset;
  const { spec } = context.images[key];
  if (command === 'image-packet') {
    const { variant } = IMAGE_LIMITS[channel];
    const previewPath = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'image-review-')), `${key}.${variant}.phone.png`);
    await fs.writeFile(previewPath, encodePng(shrink(drawnImage({ key, date, variant, ...context }), 390)));
    const previousDate = Object.keys(context.snapshots).filter((other) => other < date).sort().at(-1);
    const facts = {
      ...priceFacts({ date, models: modelIds(spec), context }),
      collectedAt: context.snapshots[date].collectedAt,
      ...(post?.fields.type === 'guide' ? { guideEvidence: context.guides?.[post.slug], guideEvidenceSha256: guideReviewHash(context.guides[post.slug]) } : {}),
      ...(spec.compare ? { previous: priceFacts({ date: previousDate, models: modelIds(spec), context }).prices } : {})
    };
    const imagePath = path.join(IMAGES_DIR, imageFileName(key, variant));
    console.log(buildImagePacket({ channel, text, topicTag, alt, facts, article: post?.body, imagePath, previewPath }));
    return;
  }
  if (!spec.author) throw new Error(`content/images/${key}.json needs an "author" (who made the image)`);
  const answer = JSON.parse(await fs.readFile(answerPath, 'utf8'));
  const result = addImageAttempt({ imageReviews: context.imageReviews, key, channel, text, topicTag, alt, sha256, author: spec.author, answer });
  if (post?.fields.type === 'guide') {
    const evidenceHash = guideReviewHash(context.guides[post.slug]);
    if (answer.guideEvidenceSha256 !== evidenceHash) throw new Error('review answer must include the exact guideEvidenceSha256 from its packet');
    result.file[channel].attempts.at(-1).guideEvidenceSha256 = evidenceHash;
  }
  await saveAttempt({ key, channel, ...result, dir: IMAGE_REVIEWS_DIR });
}

// A Bluesky correction reply. It quotes the wrong price, so only the text rules and the review apply.
async function reviewCorrection({ command, slug, answerPath, context }) {
  const correction = (await readJson('config', 'corrections.json'))[slug];
  const post = context.posts.find((entry) => entry.slug === slug);
  if (!correction?.blueskyReply || !correction.author || !post) {
    throw new Error(`config/corrections.json needs a blueskyReply and an author for ${slug}`);
  }
  const reply = { channel: 'bluesky', text: correction.blueskyReply };
  const { errors, warnings } = checkText({ ...reply, tools: context.tools });
  if (errors.length > 0) {
    throw new Error(`fix these before the review:\n- ${errors.join('\n- ')}`);
  }
  if (command === 'packet') {
    console.log(buildPacket({ ...reply, facts: { correctionOf: slug }, warnings, article: post.body }));
    return;
  }
  const key = `correction-${slug}`;
  const answer = JSON.parse(await fs.readFile(answerPath, 'utf8'));
  await saveAttempt({ key, channel: 'bluesky', ...addAttempt({ reviews: context.reviews, key, ...reply, author: correction.author, answer }) });
}

async function main() {
  const [command, key, channel, answerPath] = process.argv.slice(2);
  const { loadContent } = await import('./publish-channels.mjs');
  const context = await loadGateContext(await loadContent());

  if (command === 'image-packet' || command === 'image-record') {
    await reviewImage({ command, key, channel, answerPath, context });
    return;
  }
  if (command === 'packet' || command === 'record') {
    if (key?.startsWith('correction-')) {
      await reviewCorrection({ command, slug: key.slice('correction-'.length), answerPath: answerPath ?? channel, context });
      return;
    }
    const payload = context.socials.find((social) => social.key === key)?.payload;
    if (!payload?.[channel] || !CHANNELS.includes(channel)) {
      throw new Error(`usage: social-gate.mjs ${command} <key> <${CHANNELS.join('|')}>${command === 'record' ? ' <answer.json>' : ''}`);
    }
    const { errors, warnings } = runRules({ key, payload, channel, context });
    const post = context.posts.find((entry) => entry.slug === payload.postSlug);
    if (post?.fields.type === 'guide') errors.push(...validateEvidence(context.guides?.[post.slug], { key: post.slug }));
    if (errors.length > 0) {
      throw new Error(`fix these before the review:\n- ${errors.join('\n- ')}`);
    }
    const { text, topicTag, models = [] } = payload[channel];
    if (command === 'packet') {
      const snapshot = context.snapshots[payload.date];
      const facts = {
        ...priceFacts({ date: payload.date, models, context }),
        ...(post ? { priceChangesSincePreviousSnapshot: snapshot.diffs?.priceChanges } : {}),
        ...(post?.fields.type === 'guide' ? { guideEvidence: context.guides?.[post.slug], guideEvidenceSha256: guideReviewHash(context.guides[post.slug]) } : {}),
        modelCounts: { total: snapshot.openRouter.totalModels, paid: snapshot.openRouter.paidCount, free: snapshot.openRouter.freeCount }
      };
      console.log(buildPacket({ channel, text, topicTag, facts, warnings, article: post?.body }));
      return;
    }
    if (!payload.author) throw new Error('the payload needs an "author" (who wrote the text)');
    const answer = JSON.parse(await fs.readFile(answerPath, 'utf8'));
    const { file, verdict } = addAttempt({ reviews: context.reviews, key, channel, text, topicTag, author: payload.author, answer });
    if (post?.fields.type === 'guide') {
      const evidenceHash = guideReviewHash(context.guides[post.slug]);
      if (answer.guideEvidenceSha256 !== evidenceHash) throw new Error('review answer must include the exact guideEvidenceSha256 from its packet');
      file[channel].attempts.at(-1).guideEvidenceSha256 = evidenceHash;
    }
    await saveAttempt({ key, channel, file, verdict });
    return;
  }

  const results = await gatePending(context, { live: command === '--live' });
  console.log(JSON.stringify({ live: command === '--live', results }, null, 2));
  if (results.some((result) => result.errors?.length > 0)) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
