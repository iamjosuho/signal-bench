import test from 'node:test';
import assert from 'node:assert/strict';
import { publishPending } from './publish-channels.mjs';
import { assetOf, PAGE, pageResponse, pngResponse } from './test-image.mjs';

const POST_URL = 'https://site.dev/posts/p1/';
const ENV = { DEVTO_API_KEY: 'k', BLUESKY_HANDLE: 'h', BLUESKY_APP_PASSWORD: 'p' };

const IMAGE = assetOf(Buffer.from('image bytes'));

function fakeChannels({ devto = [], bluesky = [], blueskyDown = false, publicImage = IMAGE.bytes, publicPage = PAGE, uploadedSize = IMAGE.bytes.length } = {}) {
  const posted = [];
  const sent = {};
  const fetch = async (url, options = {}) => {
    const href = String(url);
    if (href.includes('/articles/me/published')) return Response.json(devto);
    if (href.endsWith('/api/articles')) {
      posted.push('devto');
      sent.devto = JSON.parse(options.body).article;
      return Response.json({ id: 1, url: 'https://dev.to/x', cover_image: 'https://media.dev.to/x' });
    }
    if (href === POST_URL) return pageResponse(publicPage);
    if (href === IMAGE.url) return publicImage ? pngResponse(publicImage) : new Response('', { status: 404 });
    if (href.includes('uploadBlob')) {
      sent.upload = options.body;
      return Response.json({ blob: { $type: 'blob', ref: { $link: 'cid' }, mimeType: 'image/png', size: uploadedSize } });
    }
    if (href.includes('createSession')) return Response.json({ did: 'did:x', accessJwt: 'j' });
    if (href.includes('listRecords')) return Response.json({ records: bluesky });
    if (href.includes('createRecord')) {
      if (blueskyDown) return new Response('down', { status: 503 });
      posted.push('bluesky');
      sent.bluesky = JSON.parse(options.body).record;
      return Response.json({ uri: 'at://1', cid: 'c' });
    }
    throw new Error(`unexpected request ${options.method || 'GET'} ${href}`);
  };
  return { fetch, posted, sent };
}

async function publish(t, channels, published, fields = {}, gates = {}) {
  const saves = [];
  t.mock.method(globalThis, 'fetch', channels.fetch);
  const result = await publishPending({
    posts: [{ slug: 'p1', fields: { title: 'T', tags: 'ai', ...fields }, body: 'B' }],
    socials: [{ key: 'p1', payload: { date: '2026-12-30', postSlug: 'p1', bluesky: { text: `Hi ${POST_URL}` } } }],
    siteBaseUrl: 'https://site.dev',
    published,
    env: ENV,
    dryRun: false,
    today: '2026-12-30',
    gate: async () => ({ errors: [], image: IMAGE }),
    coverGate: async () => ({ errors: [], image: IMAGE }),
    page: async () => PAGE,
    sleep: async () => {},
    ...gates,
    save: async (state) => saves.push(structuredClone(state))
  });
  t.mock.restoreAll();
  return { ...result, saves };
}

test('a failed channel keeps the receipts of the others, and a rerun posts only the missing one', async (t) => {
  const published = {};
  const first = fakeChannels({ blueskyDown: true });
  const run = await publish(t, first, published);
  assert.deepEqual(first.posted, ['devto']);
  assert.equal(run.failures.length, 1);
  assert.equal(run.saves.at(-1).posts.p1.devto.status, 'published');

  const second = fakeChannels();
  await publish(t, second, run.saves.at(-1));
  assert.deepEqual(second.posted, ['bluesky']);
});

test('a lost receipt is recovered from the channel instead of posting again', async (t) => {
  const channels = fakeChannels({
    devto: [{ id: 9, url: 'https://dev.to/old', canonical_url: POST_URL, published_at: 'x' }],
    bluesky: [{ uri: 'at://old', cid: 'c', value: { text: `Hi ${POST_URL}`, createdAt: 'x' } }]
  });
  const { saves } = await publish(t, channels, {});
  assert.deepEqual(channels.posted, []);
  assert.equal(saves.at(-1).posts.p1.devto.id, 9);
  assert.equal(saves.at(-1).social.p1.bluesky.uri, 'at://old');
});

test('corrected articles and their social payloads are never posted', async (t) => {
  const channels = fakeChannels();
  const { actions } = await publish(t, channels, {}, { corrected: '2026-12-30' });
  assert.deepEqual(channels.posted, []);
  assert.deepEqual(actions, []);
});

test('DEV.to gets the cover, Bluesky the uploaded image with alt text and a clickable link', async (t) => {
  const channels = fakeChannels();
  const { failures, saves } = await publish(t, channels, {});
  assert.deepEqual(failures, []);
  assert.equal(channels.sent.devto.main_image, IMAGE.url);
  assert.ok(IMAGE.bytes.equals(channels.sent.upload));
  const { embed, facets } = channels.sent.bluesky;
  assert.equal(embed.$type, 'app.bsky.embed.images');
  assert.deepEqual(embed.images, [
    { alt: IMAGE.alt, image: { $type: 'blob', ref: { $link: 'cid' }, mimeType: 'image/png', size: IMAGE.bytes.length }, aspectRatio: { width: 1080, height: 1350 } }
  ]);
  assert.equal(facets[0].features[0].uri, POST_URL);
  assert.equal(saves.at(-1).social.p1.bluesky.imageSha256, IMAGE.sha256);
});

test('a problem with the image never leads to a post without one', async (t) => {
  const refused = async () => ({ errors: ['has no image'] });
  const forgotten = async () => ({ errors: [] });
  const cases = [
    [{ publicImage: null }, {}, 'devto', /not public.*HTTP 404/],
    [{ publicImage: Buffer.from('older image') }, {}, 'devto', /other bytes/],
    [{ publicImage: null }, {}, 'bluesky', /not public.*HTTP 404/],
    [{ publicImage: Buffer.from('older image') }, {}, 'bluesky', /other bytes/],
    [{ uploadedSize: 1 }, {}, 'bluesky', /did not store the image/],
    [{}, { gate: refused, coverGate: refused }, 'bluesky', /has no image/],
    [{}, { gate: forgotten, coverGate: forgotten }, 'devto', /returned no image/]
  ];
  for (const [options, gates, channel, reason] of cases) {
    const channels = fakeChannels(options);
    const { failures } = await publish(t, channels, {}, {}, gates);
    assert.ok(!channels.posted.includes(channel));
    assert.match(failures.find((failure) => failure.channel === channel).error, reason);
  }
});

test('no channel is written to while the article is not live exactly as built', async (t) => {
  const home = Buffer.from('<title>Home | SignalBench</title>');
  const unknown = { page: undefined };
  for (const [options, gates, reason] of [[{ publicPage: home }, {}, /page is not public.*other bytes/], [{}, unknown, /no built page/]]) {
    const channels = fakeChannels(options);
    const { failures } = await publish(t, channels, {}, {}, gates);
    assert.deepEqual(channels.posted, []);
    assert.equal(channels.sent.upload, undefined);
    assert.deepEqual(failures.map((failure) => failure.channel), ['devto', 'bluesky']);
    for (const { error } of failures) assert.match(error, reason);
  }
});

test('a run for one post leaves every other waiting post alone', async (t) => {
  const channels = fakeChannels();
  const { actions, failures } = await publish(t, channels, {}, {}, { only: 'p2' });
  assert.deepEqual([channels.posted, actions, failures], [[], [], []]);
});
