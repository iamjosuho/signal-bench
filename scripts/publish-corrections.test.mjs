import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCorrections, devtoArticleId } from './publish-corrections.mjs';
import { CRITERIA, fingerprint } from './social-review.mjs';

const URL_P1 = 'https://site.dev/posts/p1/';
const TEXT = `The é in this text is for the byte offset: ${URL_P1}`;
const PARENT = { status: 'published', uri: 'at://did:x/app.bsky.feed.post/1', cid: 'c1' };
const PUBLISHED = {
  posts: { p0: { devto: { status: 'published', id: 6 } }, p1: { devto: { status: 'published', id: 7 } } },
  social: { p1: { bluesky: PARENT } }
};
const REVIEWS = {
  'correction-p1': {
    bluesky: {
      author: 'writer',
      attempts: [
        {
          hash: fingerprint({ channel: 'bluesky', text: TEXT }),
          reviewer: 'reviewer',
          scores: Object.fromEntries(CRITERIA.map((name) => [name, { score: 2, reason: 'a reason that is long enough' }]))
        }
      ]
    }
  }
};
const reply = (text, parent = PARENT.uri) => ({
  uri: 'at://did:x/app.bsky.feed.post/2',
  cid: 'c2',
  value: { text, createdAt: 'then', reply: { parent: { uri: parent } } }
});

function fakeLive({ replies = [], article = {}, pageSize = 100 } = {}) {
  const live = { id: 7, title: 'T', tag_list: ['ai', 'llm'], canonical_url: URL_P1, url: 'u', published_at: 'd', body_markdown: 'old\nsame', ...article };
  const records = [...replies, { uri: PARENT.uri, cid: PARENT.cid, value: { text: `Hi ${URL_P1}` } }];
  const writes = [];
  const fetch = async (url, options = {}) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname === '/api/articles/me/published') return Response.json([{ id: 6 }, { ...live }]);
    if (options.method === 'PUT') {
      const { article: sent } = JSON.parse(options.body);
      writes.push({ pathname, sent });
      Object.assign(live, sent);
      return Response.json(live);
    }
    if (pathname.endsWith('createSession')) return Response.json({ did: 'did:x', accessJwt: 'j' });
    if (pathname.endsWith('listRecords')) {
      const start = Number(searchParams.get('cursor') || 0);
      const end = start + pageSize;
      return Response.json({ records: records.slice(start, end), cursor: end < records.length ? String(end) : undefined });
    }
    if (pathname.endsWith('createRecord')) {
      const { record } = JSON.parse(options.body);
      writes.push({ pathname, record });
      records.unshift({ uri: 'at://new', cid: 'n', value: record });
      return Response.json({ uri: 'at://new', cid: 'n' });
    }
    throw new Error(`unexpected request ${url}`);
  };
  return { fetch, writes };
}

async function correct(t, live, options = {}) {
  t.mock.method(globalThis, 'fetch', live.fetch);
  const receipts = options.receipts || {};
  const result = await applyCorrections({
    corrections: { p1: options.correction || { devto: true, blueskyReply: TEXT } },
    posts: [{ slug: 'p1', fields: { title: 'New title', tags: 'other', corrected: '2026-12-30' }, body: 'new\nsame\n', ...options.post }],
    published: PUBLISHED,
    receipts,
    reviews: options.reviews ?? REVIEWS,
    siteBaseUrl: 'https://site.dev',
    env: { DEVTO_API_KEY: 'k', BLUESKY_HANDLE: 'h', BLUESKY_APP_PASSWORD: 'p' },
    dryRun: options.dryRun ?? false,
    save: async () => {}
  });
  t.mock.restoreAll();
  return { ...result, receipts };
}

test('the DEV.to id comes from the receipt of the same slug', () => {
  assert.equal(devtoArticleId(PUBLISHED, 'p1'), 7);
  assert.throws(() => devtoArticleId(PUBLISHED, 'p2'), /no DEV.to receipt for p2/);
});

test('the DEV.to update sends only the body', async (t) => {
  const live = fakeLive();
  const { failures } = await correct(t, live, { correction: { devto: true } });
  assert.deepEqual(failures, []);
  assert.deepEqual(live.writes, [{ pathname: '/api/articles/7', sent: { body_markdown: 'new\nsame\n' } }]);
});

test('a DEV.to article that belongs to another URL is not touched', async (t) => {
  const live = fakeLive({ article: { canonical_url: 'https://site.dev/posts/p9/' } });
  const { failures } = await correct(t, live, { correction: { devto: true } });
  assert.match(failures[0].error, /canonical URL/);
  assert.deepEqual(live.writes, []);
});

test('the reply points at the post and links its URL by byte offset', async (t) => {
  const live = fakeLive();
  const { receipts } = await correct(t, live, { correction: { blueskyReply: TEXT } });
  const { record } = live.writes[0];
  const ref = { uri: PARENT.uri, cid: PARENT.cid };
  assert.deepEqual(record.reply, { root: ref, parent: ref });
  const { byteStart, byteEnd } = record.facets[0].index;
  assert.equal(Buffer.from(TEXT).subarray(byteStart, byteEnd).toString(), URL_P1);
  assert.equal(receipts.p1.blueskyReply.uri, 'at://new');
});

test('a rerun changes nothing, with or without the receipt', async (t) => {
  const live = fakeLive();
  const { receipts } = await correct(t, live);
  assert.equal(live.writes.length, 2);
  await correct(t, live, { receipts });
  const lost = await correct(t, live);
  assert.equal(live.writes.length, 2);
  assert.equal(lost.receipts.p1.blueskyReply.recovered, true);
});

test('an existing reply is found on a later page, and different text is not posted next to it', async (t) => {
  const elsewhere = reply(TEXT, 'at://did:x/app.bsky.feed.post/9');
  const same = fakeLive({ replies: [elsewhere, reply(TEXT)], pageSize: 1 });
  assert.equal((await correct(t, same, { correction: { blueskyReply: TEXT } })).receipts.p1.blueskyReply.cid, 'c2');
  assert.deepEqual(same.writes, []);

  const other = fakeLive({ replies: [reply('Earlier wording')] });
  const { failures } = await correct(t, other, { correction: { blueskyReply: TEXT } });
  assert.match(failures[0].error, /already replied/);
  assert.deepEqual(other.writes, []);
});

test('a dry run shows the changes and writes nothing', async (t) => {
  const live = fakeLive();
  const { actions, receipts } = await correct(t, live, { dryRun: true });
  assert.deepEqual(actions[0].result.diff, { removed: ['old'], added: ['new'] });
  assert.equal(actions[1].result.record.text, TEXT);
  assert.deepEqual(live.writes, []);
  assert.deepEqual(receipts, {});
});

test('an article that is not marked corrected is refused', async (t) => {
  const live = fakeLive();
  const { failures } = await correct(t, live, { post: { fields: {} } });
  assert.equal(failures.length, 1);
  assert.deepEqual(live.writes, []);
});

test('a correction reply without a passing review is refused', async (t) => {
  const live = fakeLive();
  const { failures } = await correct(t, live, { correction: { blueskyReply: TEXT }, reviews: {} });
  assert.match(failures[0].error, /has no review/);
  assert.deepEqual(live.writes, []);
});
