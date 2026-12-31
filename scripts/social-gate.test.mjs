import test from 'node:test';
import assert from 'node:assert/strict';
import { publishPending } from './publish-channels.mjs';
import { gatePending, notPending, runCoverGate, runGate, runRules } from './social-gate.mjs';
import { updatePerformance } from './social-performance.mjs';
import { addAttempt, addImageAttempt, checkReview, CRITERIA, evaluateScores, fingerprint } from './social-review.mjs';
import { buildImage, imageReview, imageScores, pngResponse } from './test-image.mjs';
import { checkModelCounts, checkPrices, checkText, similarity } from './social-rules.mjs';

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'];
const PRICES = {
  'acme/swift-2': { p: 0.05, c: 0.24 },
  'acme/swift-2-1214': {
    p: 0.4,
    c: 2,
    tod: [
      { p: 0.2, c: 1, utcDays: ['saturday', 'sunday'] },
      { p: 0.2, c: 1, utcDays: WEEKDAYS, utcStart: 0, utcEnd: 200 },
      { p: 0.4, c: 2, utcDays: WEEKDAYS, utcStart: 200, utcEnd: 500 },
      { p: 0.2, c: 1, utcDays: WEEKDAYS, utcStart: 500, utcEnd: 0 }
    ]
  },
  'acme/swift-2-1214:batch': { p: 0.1, c: 0.25 },
  'other/nova-3': { p: 0.06, c: 0.36 }
};
const PREVIOUS = { 'other/nova-3': { p: 0.12, c: 0.72 } };
const prices = (text, models, today = PRICES) => checkPrices({ text, models, today, previous: PREVIOUS });

test('prices must match the snapshot, as a pair and for the right model', () => {
  assert.deepEqual(prices('Nova 3 is now $0.06 / $0.36.', ['other/nova-3']), []);
  assert.match(prices('Nova 3 is now $0.06 / $0.37.', ['other/nova-3'])[0], /does not match/);
  assert.match(prices('Nova 3 is now $0.36 / $0.06.', ['other/nova-3'])[0], /does not match/);
  assert.match(prices('Nova 3 is $0.05 / $0.24\nSwift 2 is $0.06 / $0.36', ['other/nova-3', 'acme/swift-2'])[0], /does not match/);
  assert.match(prices('GPUs rent for $2.49 an hour.', [])[0], /does not match/);
  assert.match(prices('Nova 3 costs $0.06M.', ['other/nova-3'])[0], /does not match/);
});

test('an old price is stale unless the new one is given too', () => {
  assert.match(prices('Nova 3 costs $0.12 / $0.72.', ['other/nova-3'])[0], /old price/);
  assert.deepEqual(prices('Nova 3 went from $0.12 / $0.72 to $0.06 / $0.36, down 50%, so half.', ['other/nova-3']), []);
  assert.match(prices('Nova 3 is $0.06 / $0.36, down 60%.', ['other/nova-3'])[0], /not a price difference/);
  assert.match(prices('Nova 3 is $0.06 / $0.36, 5x cheaper.', ['other/nova-3'])[0], /not a price ratio/);
});

test('the exact model must be named and declared', () => {
  // "Swift 2" is another listing than "Swift 2 1214".
  const errors = prices('Swift 2 batch is $0.10 / $0.25.', ['acme/swift-2-1214:batch']);
  assert.ok(errors.some((e) => /names acme\/swift-2, which is not in "models"/.test(e)));
  assert.ok(errors.some((e) => /does not give its full name/.test(e)));
  assert.deepEqual(prices('Swift 2 1214 batch is $0.10 / $0.25.', ['acme/swift-2-1214:batch']), []);
  assert.match(prices('Nova 3 got cheaper.', [])[0], /not in "models"/);
  assert.match(prices('Gone 9 is $1 / $2.', ['acme/gone-9'])[0], /not in the snapshot/);
});

test('time-of-day prices need their exact UTC hours and days', () => {
  const id = ['acme/swift-2-1214'];
  const good = 'Swift 2 1214 costs double at some hours:\nWeekdays 02:00-05:00 UTC: $0.40 / $2.00\nAll other hours: $0.20 / $1.00';
  assert.deepEqual(prices(good, id), []);
  assert.ok(prices('Swift 2 1214 costs $0.20 / $1.00.', id).some((e) => /state the hours in UTC/.test(e)));
  assert.ok(prices(good.replace('Weekdays ', ''), id).some((e) => /does not apply on saturday/.test(e)));
  assert.ok(prices(good.replace('05:00', '06:00'), id).some((e) => /does not apply on monday at 05:00/.test(e)));
  assert.ok(prices(good.replace('02:00-05:00', '02:00-04:00'), id).some((e) => /does not apply on monday at 04:00/.test(e)));
  assert.ok(prices(good.replace(' UTC', ''), id).some((e) => /state the hours in UTC/.test(e)));
});

test('bait, clickbait, limits and disclosure are blocked on both channels', () => {
  const base = 'The price of a run is now down to half of what it was.';
  for (const channel of ['threads', 'bluesky']) {
    const errors = (text) => checkText({ channel, text, tools: { x: { name: 'X', affiliateUrl: 'https://x.io/a' } } }).errors;
    assert.deepEqual(errors(base), []);
    assert.deepEqual(errors(`${base} Which hours do your jobs run at?`), []);
    for (const bait of ['Repost if you agree.', 'Tag a friend who needs it.', 'Comment "PRICE" below.', 'Follow for more.', 'Link in bio.', "You won't believe it."]) {
      assert.equal(errors(`${base} ${bait}`).length, 1, bait);
    }
    assert.match(errors(`${base} https://x.io/a`)[0], /disclosure/);
    assert.match(errors(`${base} ${'word '.repeat(120)}`)[0], /exceeds/);
  }
});

test('weakly supported style rules only warn', () => {
  const { errors, warnings } = checkText({ channel: 'threads', text: `The price of this is down and that is good. ${'It is so. '.repeat(10)} https://x.dev/` });
  assert.deepEqual(errors, []);
  assert.equal(warnings.length, 3);
});

test('model counts must match, and a template with new numbers is a near-duplicate', () => {
  const counts = { totalModels: 482, paidCount: 464, freeCount: 18 };
  assert.deepEqual(checkModelCounts('A diff across 482 live LLM endpoints', counts), []);
  assert.equal(checkModelCounts('A diff across 487 live LLM endpoints', counts).length, 1);
  const post = (n) => `Daily diff across all models: ${n} of them got cheaper and the biggest drop was $${n}`;
  assert.equal(similarity(post(3), post(9)), 1);
  assert.ok(similarity(post(3), 'Batch jobs can wait for the cheap window at night') < 0.1);
});

// One standalone post that is correct in every way, as the base for the gate tests.
const TEXT = 'Nova 3 now costs half of what it did yesterday: $0.06 / $0.36 per 1M tokens.';
const KEY = '2027-01-05-nova';
const scoresOf = (overrides = {}) =>
  Object.fromEntries(CRITERIA.map((name) => [name, { score: overrides[name] ?? 2, reason: 'a reason that is long enough' }]));
const reviewOf = (text, overrides, topicTag) => ({
  [KEY]: {
    threads: { author: 'writer', attempts: [{ hash: fingerprint({ channel: 'threads', text, topicTag }), text, reviewer: 'reviewer', scores: scoresOf(overrides) }] }
  }
});
const snapshot = (priceIndex, date) => ({ collectedAt: `${date}T03:42:00.000Z`, openRouter: { ok: true, totalModels: 4, paidCount: 4, freeCount: 0, priceIndex } });

const SNAPSHOTS = { '2027-01-04': snapshot(PREVIOUS, '2027-01-04'), '2027-01-05': snapshot(PRICES, '2027-01-05') };
const IMAGE = buildImage({
  spec: { card: 'price-bars', models: [{ id: 'other/nova-3', label: 'Nova 3' }], compare: true, headline: 'Nova 3 costs half of what it did' },
  snapshot: SNAPSHOTS['2027-01-05'],
  previousSnapshot: SNAPSHOTS['2027-01-04']
});

function setup({ text = TEXT, reviews = reviewOf(TEXT), payload = {}, live = PRICES, today = '2027-01-05', images = { [KEY]: IMAGE }, imageReviews } = {}) {
  const social = { key: KEY, payload: { date: '2027-01-05', standalone: true, author: 'writer', threads: { text, models: ['other/nova-3'] }, ...payload } };
  const context = {
    posts: [],
    socials: [social],
    snapshots: SNAPSHOTS,
    reviews,
    images,
    imageReviews: imageReviews ?? { [KEY]: { threads: imageReview({ image: IMAGE, channel: 'threads', text: social.payload.threads.text, topicTag: social.payload.threads.topicTag }) } },
    published: {},
    tools: {},
    siteBaseUrl: 'https://site.dev',
    threadsStartDate: '2026-12-31',
    today
  };
  return { context, social, fetchModels: async () => (live ? { ok: true, priceIndex: live } : { ok: false, error: 'HTTP 503' }) };
}

// Runs the real publisher with the real gate, and reports what reached Threads.
async function publish(t, options) {
  const { context, social, fetchModels } = setup(options);
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (input, request = {}) => {
    const { pathname } = new URL(input);
    if (pathname.startsWith('/images/')) return pngResponse(IMAGE.files.social);
    if (request.method !== 'POST') return Response.json(pathname.endsWith('/threads') ? { data: options?.onChannel || [] } : { status: 'FINISHED' });
    if (pathname.endsWith('/threads')) sent.push(Object.fromEntries(request.body));
    return Response.json({ id: 'm1' });
  });
  const published = {};
  const result = await publishPending({
    ...context,
    published,
    env: { THREADS_USER_ID: '42', THREADS_ACCESS_TOKEN: 'token' },
    dryRun: false,
    save: async () => {},
    sleep: async () => {},
    ...(options?.withoutGate ? {} : { gate: () => runGate({ ...social, channel: 'threads', context, live: true, fetchModels }) })
  });
  t.mock.restoreAll();
  return { ...result, sent, published };
}

test('a standalone post with a passing review is published once', async (t) => {
  const { sent, failures, published } = await publish(t);
  assert.deepEqual(failures, []);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].media_type, 'IMAGE');
  assert.equal(sent[0].text, TEXT);
  assert.equal(sent[0].alt_text, IMAGE.spec.alt);
  assert.equal(published.social[KEY].threads.textHash, fingerprint({ channel: 'threads', text: TEXT }));
  const again = await publish(t, { onChannel: [{ id: 'old', text: TEXT }] });
  assert.deepEqual(again.sent, []);
  assert.equal(again.published.social[KEY].threads.recovered, true);
});

test('leaving out the review, or the gate itself, never publishes', async (t) => {
  const cases = [
    [{ reviews: {} }, /has no review/],
    [{ reviews: undefined, withoutGate: true }, /no gate was run/],
    [{ reviews: { [KEY]: {} } }, /has no review/],
    [{ reviews: { [KEY]: { threads: { author: 'writer', attempts: [] } } } }, /has no review/],
    [{ reviews: { [KEY]: { threads: { pass: true } } } }, /has no review/],
    [{ reviews: { 'another-post': reviewOf(TEXT)[KEY] } }, /has no review/]
  ];
  for (const [options, reason] of cases) {
    const { sent, failures } = await publish(t, options);
    assert.deepEqual(sent, []);
    assert.match(failures[0].error, reason);
  }
});

test('changing the text or the topic after the review invalidates it', async (t) => {
  for (const threads of [
    { text: `${TEXT} `, models: ['other/nova-3'] },
    { text: TEXT.replace('now costs', 'costs'), models: ['other/nova-3'] },
    { text: TEXT, topicTag: 'AI', models: ['other/nova-3'] }
  ]) {
    const { sent, failures } = await publish(t, { payload: { threads } });
    assert.deepEqual(sent, []);
    assert.match(failures[0].error, /no review of this exact text/);
  }
});

test('a price that moved since the snapshot, or no live prices, stops the post', async (t) => {
  const moved = await publish(t, { live: { ...PRICES, 'other/nova-3': { p: 0.6, c: 2.4 } } });
  assert.deepEqual(moved.sent, []);
  assert.match(moved.failures[0].error, /live OpenRouter prices/);
  const scheduled = await publish(t, {
    live: { ...PRICES, 'other/nova-3': { p: 0.06, c: 0.36, tod: [{ p: 0.06, c: 0.36, utcStart: 0, utcEnd: 1200 }, { p: 0.03, c: 0.18, utcStart: 1200, utcEnd: 0 }] } }
  });
  assert.match(scheduled.failures[0].error, /state the hours in UTC/);
  const offline = await publish(t, { live: null });
  assert.deepEqual(offline.sent, []);
  assert.match(offline.failures[0].error, /not available/);
});

test('old standalone posts are not backfilled', async (t) => {
  assert.deepEqual((await publish(t, { today: '2027-01-08' })).sent, []);
  assert.deepEqual((await publish(t, { payload: { date: '2026-12-30' }, today: '2026-12-31' })).sent, []);
  assert.equal(notPending({ ...setup().social, channel: 'threads', ...setup().context, today: '2027-01-08' }), 'expired');
});

test('a near-duplicate is refused, from the repository or from the channel', async (t) => {
  const { context, social } = setup();
  context.seenTexts = [TEXT.replace('half', 'a third')];
  assert.ok(runRules({ ...social, channel: 'threads', context }).errors.some((e) => /near-duplicate/.test(e)));
  const { sent, failures } = await publish(t, { onChannel: [{ id: 'x', text: TEXT.replace('yesterday', 'on Monday') }] });
  assert.deepEqual(sent, []);
  assert.match(failures[0].error, /near-duplicate/);
});

test('validate sees every waiting post', async () => {
  assert.deepEqual((await gatePending(setup().context))[0].errors, []);
  assert.deepEqual((await gatePending(setup({ reviews: {} }).context))[0].errors, ['has no review']);
});

test('the verdict comes from the scores', () => {
  assert.equal(evaluateScores(scoresOf()).total, 12);
  assert.equal(evaluateScores(scoresOf({ hook: 1, share: 1, human: 1 })).pass, true);
  assert.equal(evaluateScores(scoresOf({ hook: 1, share: 1, human: 1, takeaway: 1 })).pass, false);
  assert.equal(evaluateScores(scoresOf({ hook: 0 })).pass, false);
  assert.equal(evaluateScores(scoresOf({ accuracy: 1 })).pass, false);
  assert.equal(evaluateScores(scoresOf({ honesty: 0 })).pass, false);
  assert.equal(evaluateScores({ ...scoresOf(), hook: { score: 2, reason: '' } }).pass, false);
  assert.equal(evaluateScores({ ...scoresOf(), hook: { score: 5, reason: 'a reason that is long enough' } }).pass, false);
});

test('at most two rewrites, no second try for the same text, no self-review', () => {
  const add = (reviews, text, overrides, reviewer = 'reviewer') =>
    addAttempt({ reviews, key: KEY, channel: 'threads', text, author: 'writer', answer: { reviewer, scores: scoresOf(overrides) } });
  let reviews = {};
  for (const text of ['one', 'two', 'three']) {
    const { file, verdict } = add(reviews, text, { hook: 0 });
    assert.equal(verdict.pass, false);
    reviews = { [KEY]: file };
    assert.throws(() => add(reviews, text), /already reviewed|already had/);
    assert.ok(checkReview({ reviews, key: KEY, channel: 'threads', text }).length > 0);
  }
  assert.throws(() => add(reviews, 'four'), /already had 3 reviews/);
  assert.throws(() => addAttempt({ reviews, key: 'renamed', channel: 'threads', text: 'one', author: 'writer', answer: { reviewer: 'r', scores: scoresOf() } }), /already reviewed/);
  assert.throws(() => add({}, 'one', {}, 'writer'), /must not be the author/);
  // A file edited by hand to score a failed text again.
  const forged = { ...reviewOf('one'), old: reviews[KEY] };
  assert.ok(checkReview({ reviews: forged, key: KEY, channel: 'threads', text: 'one' }).some((e) => /already failed/.test(e)));
});

test('review scores are stored next to insights at a fixed age', () => {
  const post = { id: 'm1', text: TEXT, createdAt: '2027-01-05T00:00:00Z', views: 10, likes: 1 };
  const run = (previous, collectedAt, views) =>
    updatePerformance({ previous, telemetry: { collectedAt, threads: { posts: [{ ...post, views }] } }, reviews: reviewOf(TEXT, { hook: 1 }), published: {} });
  const first = run({}, '2027-01-06T01:00:00Z', 10);
  const second = run(first, '2027-01-12T01:00:00Z', 90);
  assert.equal(second.posts.m1.review.total, 11);
  assert.equal(second.posts.m1.review.scores.hook, 1);
  assert.equal(second.posts.m1.checkpoints.day1.views, 10);
  assert.equal(second.posts.m1.checkpoints.day7.views, 90);
  assert.equal(second.posts.m1.checkpoints.day7.shares, null);
  assert.equal(second.threadsPostsMeasured, 1);
  assert.equal(second.enoughForConclusions, false);
});

test('no image, a changed image or changed alt text is refused', async (t) => {
  const changed = Buffer.from(IMAGE.files.social);
  changed[changed.length - 20] ^= 1;
  const review = (channel, overrides) => ({ [KEY]: { [channel]: imageReview({ image: IMAGE, channel, text: TEXT, overrides }) } });
  const cases = [
    [{ images: {} }, /has no image/],
    [{ images: { [KEY]: { ...IMAGE, files: { cover: IMAGE.files.cover } } } }, /has no image/],
    [{ images: { [KEY]: { ...IMAGE, files: { social: changed } } } }, /not what the generator draws/],
    [{ images: { [KEY]: { ...IMAGE, files: { social: IMAGE.files.cover } } } }, /not what the generator draws/],
    [{ images: { [KEY]: { ...IMAGE, files: { social: Buffer.from('GIF89a') } } } }, /not a PNG/],
    [{ images: { [KEY]: { ...IMAGE, spec: { ...IMAGE.spec, alt: undefined } } } }, /no alt text/],
    [{ images: { [KEY]: { ...IMAGE, spec: { ...IMAGE.spec, alt: IMAGE.spec.alt.replace('$0.06', '$0.05') } } } }, /alt text is not what/],
    [{ imageReviews: {} }, /image has no review/],
    [{ imageReviews: review('bluesky') }, /image has no review/],
    [{ imageReviews: { [KEY]: { threads: imageReview({ image: IMAGE, channel: 'threads', text: `${TEXT} Before the edit.` }) } } }, /image has no review of this exact/],
    [{ imageReviews: review('threads', { honesty: 1 }) }, /honesty is must-pass/],
    [{ imageReviews: review('threads', { phone: 0 }) }, /phone scored 0/],
    [{ imageReviews: review('threads', { phone: 1, fit: 1, alt: 1 }) }, /total 7 is below 8/]
  ];
  for (const [options, reason] of cases) {
    const { sent, failures } = await publish(t, options);
    assert.deepEqual(sent, []);
    assert.match(failures[0].error, reason);
  }
});

test('adding an image does not touch the text review, and image reviews have their own cap', () => {
  assert.deepEqual(checkReview({ reviews: reviewOf(TEXT), key: KEY, channel: 'threads', text: TEXT }), []);
  let imageReviews = {};
  const add = (sha256) =>
    addImageAttempt({ imageReviews, key: KEY, channel: 'threads', text: TEXT, alt: 'alt', sha256, author: 'artist', answer: { reviewer: 'r', scores: imageScores({ phone: 0 }) } });
  for (const sha256 of ['a', 'b', 'c']) {
    imageReviews = { [KEY]: add(sha256).file };
    assert.throws(() => add(sha256), /already reviewed|already had/);
  }
  assert.throws(() => add('d'), /already had 3 reviews/);
});

test('an article needs a reviewed cover until it is on DEV.to', async () => {
  const { context, fetchModels } = setup({ images: { p1: IMAGE } });
  const article = { slug: 'p1', fields: { date: '2027-01-05', title: 'Nova 3 is cheaper' }, body: '' };
  context.posts = [article];
  const cover = async () => (await gatePending(context)).find((result) => result.channel === 'cover');
  assert.match((await cover()).errors[0], /image has no review/);
  context.imageReviews.p1 = { cover: imageReview({ image: IMAGE, channel: 'cover', text: 'Nova 3 is cheaper' }) };
  assert.deepEqual((await cover()).errors, []);
  assert.equal((await runCoverGate({ ...article, context, live: true, fetchModels })).image.width, 1200);
  const moved = async () => ({ ok: true, priceIndex: { ...PRICES, 'other/nova-3': { p: 0.07, c: 0.36 } } });
  assert.match((await runCoverGate({ ...article, context, live: true, fetchModels: moved })).errors[0], /no longer matches live/);
  context.published = { posts: { p1: { devto: { status: 'published' } } } };
  assert.equal(await cover(), undefined);
});
