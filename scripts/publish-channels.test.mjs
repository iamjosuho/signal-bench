import test from 'node:test';
import assert from 'node:assert/strict';
import { publishPending } from './publish-channels.mjs';

const POST_URL = 'https://site.dev/posts/p1/';
const ENV = { DEVTO_API_KEY: 'k', BLUESKY_HANDLE: 'h', BLUESKY_APP_PASSWORD: 'p' };

function fakeChannels({ devto = [], bluesky = [], blueskyDown = false } = {}) {
  const posted = [];
  const fetch = async (url, options = {}) => {
    const href = String(url);
    if (href.includes('/articles/me/published')) return Response.json(devto);
    if (href.endsWith('/api/articles')) {
      posted.push('devto');
      return Response.json({ id: 1, url: 'https://dev.to/x' });
    }
    if (href.includes('createSession')) return Response.json({ did: 'did:x', accessJwt: 'j' });
    if (href.includes('listRecords')) return Response.json({ records: bluesky });
    if (href.includes('createRecord')) {
      if (blueskyDown) return new Response('down', { status: 503 });
      posted.push('bluesky');
      return Response.json({ uri: 'at://1', cid: 'c' });
    }
    throw new Error(`unexpected request ${options.method || 'GET'} ${href}`);
  };
  return { fetch, posted };
}

async function publish(t, channels, published, fields = {}) {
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
    gate: async () => ({ errors: [] }),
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
