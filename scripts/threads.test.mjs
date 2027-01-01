import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadContent, publishPending } from './publish-channels.mjs';
import { checkConnection, checkTokenExpiry, fetchThreadsMetrics, isThreadsEligible, redactToken } from './threads-api.mjs';
import { checkText } from './social-rules.mjs';
import { assetOf, PAGE, pageResponse, pngResponse } from './test-image.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const TOKEN = 'THAAsecret-token_123';
const CREDENTIALS = { THREADS_USER_ID: '42', THREADS_ACCESS_TOKEN: TOKEN };
const POST_URL = 'https://site.dev/posts/p1/';
const EXISTING = [
  '2026-12-28-1m-context-llm-pricing-breakdown',
  '2026-12-29-voice-agent-llm-price-drops',
  '2026-12-30-api-price-swings-vs-gpu-cloud'
];

const IMAGE = assetOf(Buffer.from('image bytes'));

function fakeThreads(t, { statuses = ['FINISHED'], existing = [], createError, publicImage = IMAGE.bytes, publicPage = PAGE } = {}) {
  const calls = [];
  calls.sent = [];
  const queue = [...statuses];
  t.mock.method(globalThis, 'fetch', async (input, options = {}) => {
    const url = new URL(input);
    const method = options.method || 'GET';
    if (url.href === POST_URL) {
      calls.push('GET page');
      return pageResponse(publicPage);
    }
    if (url.href === IMAGE.url) {
      calls.push('GET image');
      return publicImage ? pngResponse(publicImage) : new Response('', { status: 404 });
    }
    assert.equal(url.origin, 'https://graph.threads.com');
    assert.ok(!url.href.includes(TOKEN), 'token must not be in the URL');
    assert.equal(options.headers.Authorization, `Bearer ${TOKEN}`);
    calls.push(`${method} ${url.pathname}`);
    if (method === 'GET' && url.pathname === '/v1.0/42/threads') return Response.json({ data: existing });
    if (method === 'POST' && url.pathname === '/v1.0/42/threads') {
      calls.sent.push(Object.fromEntries(options.body));
      return createError ? Response.json({ error: createError }, { status: 400 }) : Response.json({ id: 'c1' });
    }
    if (url.pathname === '/v1.0/c1') return Response.json({ status: queue.shift() });
    if (method === 'POST' && url.pathname === '/v1.0/42/threads_publish') return Response.json({ id: 'm1' });
    throw new Error(`unexpected request ${method} ${url.pathname}`);
  });
  return calls;
}

async function publishOne({ date = '2026-12-31', fields = {}, published = {}, ...rest } = {}) {
  const waits = [];
  const result = await publishPending({
    posts: [{ slug: 'p1', fields: { title: 'T', date, ...fields }, body: 'B' }],
    socials: [{ key: 'p1', payload: { date, postSlug: 'p1', threads: { text: `Hi ${POST_URL}` } } }],
    siteBaseUrl: 'https://site.dev',
    threadsStartDate: '2026-12-31',
    published,
    env: CREDENTIALS,
    dryRun: false,
    save: async () => {},
    sleep: async (ms) => waits.push(ms),
    today: '2026-12-31',
    page: async () => PAGE,
    gate: async () => ({ errors: [], image: IMAGE }),
    coverGate: async () => ({ errors: [], image: IMAGE }),
    ...rest
  });
  return { ...result, waits, published };
}

const threadsActions = (actions) => actions.filter((action) => action.channel === 'threads');

test('the three articles from before Threads never reach it, even with credentials', async (t) => {
  const calls = fakeThreads(t);
  const { startDate } = JSON.parse(await fs.readFile(path.join(ROOT, 'config', 'threads.json'), 'utf8'));
  const content = await loadContent();
  // `corrected` is removed so this proves the date gate alone, not the corrected-article skip.
  const posts = content.posts
    .filter((post) => EXISTING.includes(post.slug))
    .map((post) => ({ ...post, fields: { ...post.fields, corrected: undefined } }));
  const socials = content.socials.filter((social) => EXISTING.includes(social.payload.postSlug));
  assert.equal(posts.length, 3);
  assert.equal(socials.filter((social) => social.payload.threads).length, 3);

  for (const dryRun of [true, false]) {
    const { actions, failures } = await publishPending({
      posts,
      socials,
      siteBaseUrl: 'https://signal-bench.pages.dev',
      threadsStartDate: startDate,
      published: {},
      env: CREDENTIALS,
      dryRun,
      save: async () => {},
      sleep: async () => {},
      // Not even with an open gate on the day after they were written.
      today: '2026-12-31',
      gate: async () => ({ errors: [], image: IMAGE }),
      coverGate: async () => ({ errors: [], image: IMAGE })
    });
    assert.deepEqual(threadsActions(actions), []);
    assert.deepEqual(failures, []);
  }
  assert.deepEqual([...calls], []);
});

test('the date gate starts on the start date and fails closed', () => {
  assert.equal(isThreadsEligible('2026-12-31', '2026-12-31'), true);
  assert.equal(isThreadsEligible('2026-12-30', '2026-12-31'), false);
  assert.equal(isThreadsEligible('2027-01-01', undefined), false);
  assert.equal(isThreadsEligible(undefined, '2026-12-31'), false);
  assert.equal(isThreadsEligible('tomorrow', '2026-12-31'), false);
});

test('a missing start date, a corrected article or a receipt keeps an article off Threads', async (t) => {
  const calls = fakeThreads(t);
  await publishOne({ threadsStartDate: undefined });
  await publishOne({ fields: { corrected: '2027-01-01' } });
  await publishOne({ published: { social: { p1: { threads: { status: 'published', id: 'm0' } } } } });
  assert.deepEqual([...calls], []);
});

test('a new article is published only after its container is ready', async (t) => {
  const calls = fakeThreads(t, { statuses: ['IN_PROGRESS', 'FINISHED'] });
  const { published, waits, failures } = await publishOne();
  assert.deepEqual(failures, []);
  assert.deepEqual(waits, [30_000, 60_000]);
  assert.deepEqual(calls.sent, [{ media_type: 'IMAGE', image_url: IMAGE.url, alt_text: IMAGE.alt, text: `Hi ${POST_URL}` }]);
  assert.deepEqual([...calls], [
    'GET /v1.0/42/threads',
    'GET page',
    'GET image',
    'POST /v1.0/42/threads',
    'GET /v1.0/c1',
    'GET /v1.0/c1',
    'POST /v1.0/42/threads_publish'
  ]);
  assert.equal(published.social.p1.threads.id, 'm1');
});

test('a container that fails or never gets ready is not published', async (t) => {
  for (const statuses of [['ERROR'], ['EXPIRED'], Array(5).fill('IN_PROGRESS')]) {
    const calls = fakeThreads(t, { statuses });
    const { failures, published } = await publishOne();
    assert.equal(failures.length, 1);
    assert.ok(!calls.includes('POST /v1.0/42/threads_publish'));
    assert.equal(published.social.p1.threads, undefined);
    t.mock.restoreAll();
  }
});

test('Threads gets nothing when the image is not public with the reviewed bytes', async (t) => {
  for (const publicImage of [null, Buffer.from('older image')]) {
    const calls = fakeThreads(t, { publicImage });
    const { failures, waits } = await publishOne();
    assert.match(failures[0].error, /not public/);
    assert.deepEqual(waits, [10_000, 10_000]);
    assert.ok(!calls.some((call) => call.startsWith('POST')));
    t.mock.restoreAll();
  }
});

test('a lost Threads receipt is recovered instead of posting again', async (t) => {
  const calls = fakeThreads(t, { existing: [{ id: 'old', text: `Hi ${POST_URL}`, timestamp: 'x' }] });
  const { published } = await publishOne();
  assert.deepEqual([...calls], ['GET /v1.0/42/threads']);
  assert.equal(published.social.p1.threads.id, 'old');
});

test('errors keep the reason and drop the token', async (t) => {
  fakeThreads(t, { createError: { code: 190, message: `Malformed access token ${TOKEN}` } });
  const { failures } = await publishOne();
  assert.match(failures[0].error, /code 190, Malformed access token \[redacted\]/);
  assert.ok(!JSON.stringify(failures).includes(TOKEN));
  assert.equal(redactToken('cut THAAsecret-tok', TOKEN), 'cut [redacted]');
  assert.equal(redactToken('THREADS_API__LINK_LIMIT_EXCEEDED', TOKEN), 'THREADS_API__LINK_LIMIT_EXCEEDED');
});

const TOOLS = {
  elevenlabs: { name: 'ElevenLabs', affiliateUrl: 'https://try.elevenlabs.io/abc' },
  runpod: { name: 'RunPod', affiliateUrl: '' }
};
const check = (text) => checkText({ channel: 'threads', text, tools: TOOLS, articleUrl: POST_URL }).errors;
const GOOD = `Two models fell and the cost of a run is down to half: ${POST_URL}`;

test('Threads copy: length, links and article URL', () => {
  assert.deepEqual(check(GOOD), []);
  assert.deepEqual(check(GOOD + 'a'.repeat(500 - GOOD.length - 1).replace(/^/, ' ')), []);
  assert.match(check(`${GOOD} ${'a'.repeat(500)}`)[0], /exceeds 500/);
  assert.match(check(`${GOOD} ${'🚀'.repeat(110)}`)[0], /exceeds 500/);
  const links = (n) => Array.from({ length: n }, (_, i) => `https://x.dev/${i}`).join(' ');
  assert.deepEqual(check(`${GOOD} ${links(4)}`), []);
  assert.match(check(`${GOOD} ${links(5)}`)[0], /6 links/);
  assert.match(check('Two models fell and the cost of a run is down to half.')[0], /must link to/);
});

test('Threads copy must be English', () => {
  assert.match(check(`兩個模型的價格下降了一半 ${POST_URL}`)[0], /English/);
  assert.match(check(`Dos modelos bajaron de precio y el coste cae a la mitad ${POST_URL}`)[0], /English/);
  assert.match(check(`${GOOD} 價格`)[0], /English/);
});

test('an affiliate link in Threads copy needs its own disclosure', () => {
  const note = '(we are an independent affiliate of ElevenLabs and may receive compensation for referrals)';
  assert.deepEqual(check(`${GOOD} https://t.dev/go/elevenlabs?src=threads ${note}`), []);
  assert.deepEqual(check(`${GOOD} https://t.dev/go/runpod?src=threads`), []);
  assert.match(check(`${GOOD} https://t.dev/go/elevenlabs?src=threads`)[0], /disclosure/);
  assert.match(check(`${GOOD} https://try.elevenlabs.io/abc Affiliate links may apply.`)[0], /disclosure/);
});

test('telemetry skips without credentials and never throws', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw new Error(`network down ${TOKEN}`);
  });
  const skipped = await fetchThreadsMetrics({ userId: '', accessToken: TOKEN });
  assert.equal(skipped.reason, 'missing_threads_credentials');
  assert.equal(globalThis.fetch.mock.callCount(), 0);
  const failed = await fetchThreadsMetrics({ userId: '42', accessToken: TOKEN });
  assert.equal(failed.ok, false);
  assert.ok(!JSON.stringify(failed).includes(TOKEN));
});

test('telemetry records insights per post and survives one failing post', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input) => {
    const { pathname } = new URL(input);
    if (pathname === '/v1.0/42/threads') {
      return Response.json({ data: [{ id: '1', text: 'a' }, { id: '2' }, { id: '3', media_type: 'REPOST_FACADE' }] });
    }
    if (pathname === '/v1.0/1/insights') {
      return Response.json({ data: [{ name: 'views', values: [{ value: 7 }] }, { name: 'likes', values: [{ value: 0 }] }] });
    }
    return Response.json({ error: { code: 10, message: 'no permission' } }, { status: 403 });
  });
  const { ok, posts } = await fetchThreadsMetrics({ userId: '42', accessToken: TOKEN });
  assert.equal(ok, false);
  assert.equal(posts.length, 2);
  assert.deepEqual([posts[0].views, posts[0].likes, posts[0].shares], [7, 0, null]);
  assert.match(posts[1].error, /code 10/);
});

test('connection check returns only username and quota, and rejects the wrong account', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input) =>
    new URL(input).pathname === '/v1.0/me'
      ? Response.json({ id: '42', username: 'pinemarlo' })
      : Response.json({ data: [{ quota_usage: 0, config: { quota_total: 250, quota_duration: 86400 } }] })
  );
  assert.deepEqual(await checkConnection({ userId: '42', accessToken: TOKEN }), { username: 'pinemarlo', quota: '0/250' });
  await assert.rejects(checkConnection({ userId: '43', accessToken: TOKEN }), /does not belong/);
});

test('token expiry check warns early, on whichever expiry comes first', async (t) => {
  const now = Date.parse('2027-01-01T00:00:00Z');
  const inDays = (days) => now / 1000 + days * 86400;
  let data;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data }));
  const run = () => checkTokenExpiry({ accessToken: TOKEN, warningDays: 21, now });

  data = { is_valid: true, expires_at: inDays(22), data_access_expires_at: inDays(80) };
  assert.equal((await run()).ok, true);
  data = { is_valid: true, expires_at: inDays(21), data_access_expires_at: inDays(80) };
  assert.equal((await run()).ok, false);
  data = { is_valid: true, expires_at: inDays(50), data_access_expires_at: inDays(5) };
  assert.equal((await run()).daysLeft, 5);
  data = { is_valid: false };
  await assert.rejects(run(), /no longer valid/);
  data = { is_valid: true };
  await assert.rejects(run(), /no expiry date/);
});
