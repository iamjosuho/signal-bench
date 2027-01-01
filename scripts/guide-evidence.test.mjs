import test from 'node:test';
import assert from 'node:assert/strict';
import { hashSource, recheckEvidence, validateEvidence } from './guide-evidence.mjs';

const now = new Date('2027-01-05T12:00:00Z');
const bytes = Buffer.from('Starter 6 USD monthly standard Commercial License Free 0 USD monthly API 0.15 USD per 1000 characters usage');
const row = { id: 'starter', provider: 'ElevenLabs', product: 'Starter', kind: 'subscription', amount: '6', unit: 'USD', cadence: 'monthly', priceQuote: '6 USD monthly', allowance: 'unavailable', conditions: 'standard', commercialUse: 'Commercial License', source: { url: 'https://elevenlabs.io/pricing', fetchedAt: '2027-01-05T11:00:00Z', sha256: hashSource(bytes), locators: ['Starter 6 USD monthly standard Commercial License Free 0 USD monthly API 0.15 USD per 1000 characters usage'] } };
const evidence = { version: 1, key: '2027-01-05-voice-guide', workload: '10 minutes of narration, about 1500 words', rows: [row] };
const options = { key: evidence.key, now };
test('evidence accepts subscription, quota and API rows with explicit units', () => {
  assert.deepEqual(validateEvidence({ ...evidence, rows: [row, { ...row, id: 'free', kind: 'quota', amount: '0', unit: 'USD', cadence: 'monthly', priceQuote: '0 USD monthly' }, { ...row, id: 'api', kind: 'api', amount: '0.15', unit: 'USD per 1000 characters', cadence: 'usage', priceQuote: '0.15 USD per 1000 characters usage' }] }, options), []);
});
test('evidence fails closed on stale, unknown, changed and unavailable data', async () => {
  assert.match(validateEvidence({ ...evidence, rows: [{ ...row, source: { ...row.source, fetchedAt: '2027-01-01T00:00:00Z' } }] }, options).join(), /stale/);
  assert.match(validateEvidence({ ...evidence, rows: [{ ...row, amount: null }] }, options).join(), /amount/);
  assert.deepEqual(await recheckEvidence(evidence, { ...options, fetchSource: async () => new Response(bytes) }), []);
  assert.match((await recheckEvidence(evidence, { ...options, fetchSource: async () => new Response('changed') })).join(), /changed/);
  assert.match((await recheckEvidence(evidence, { ...options, fetchSource: async () => { throw new Error('offline'); } })).join(), /unavailable/);
});

test('the comparison image and article table follow the same evidence', async () => {
  const { renderGuideCard } = await import('./image-card.mjs');
  const { guideTable, removeGuideTable } = await import('./guide-evidence.mjs');
  const { checkImage } = await import('./social-image.mjs');
  const first = renderGuideCard({ evidence, variant: 'social' });
  assert.deepEqual(first.errors, []);
  assert.ok(first.png.equals(renderGuideCard({ evidence, variant: 'social' }).png));
  assert.match(first.alt, /6 USD monthly/);
  const table = guideTable(evidence);
  assert.equal(removeGuideTable(`Before\n${table}\nAfter`, evidence), 'Before\n\nAfter');
  assert.throws(() => removeGuideTable(table.replace('6 | USD', '7 | USD'), evidence), /does not match/);
  const context = { key: evidence.key, date: '2027-01-05', channel: 'threads', text: 'Voice AI guide', images: { [evidence.key]: { spec: { card: 'guide-comparison', alt: first.alt }, files: { social: first.png } } }, snapshots: { '2027-01-05': { openRouter: { ok: true } } }, siteBaseUrl: 'https://signal-bench.pages.dev', guides: { [evidence.key]: evidence }, posts: [{ slug: evidence.key, fields: { type: 'guide' } }] };
  assert.deepEqual(checkImage(context).errors, []);
  const changed = structuredClone(evidence); changed.rows[0].amount = '7';
  assert.match(checkImage({ ...context, guides: { [evidence.key]: changed } }).errors.join(), /not what the generator draws/);
});

test('the checked first-party example carries exact locators and a source digest', async () => {
  const fs = await import('node:fs/promises');
  const example = JSON.parse(await fs.readFile(new URL('./fixtures/guide-evidence.elevenlabs.example.json', import.meta.url)));
  assert.deepEqual(validateEvidence(example, { key: example.key, now: new Date(example.rows[0].source.fetchedAt) }), []);
  assert.equal(example.rows[0].source.url, 'https://elevenlabs.io/pricing');
});

test('guide gates require fresh first-party facts and independent exact reviews', async () => {
  const { runGate, runCoverGate } = await import('./social-gate.mjs');
  const { renderGuideCard } = await import('./image-card.mjs');
  const { fingerprint, CRITERIA } = await import('./social-review.mjs');
  const { imageReview } = await import('./test-image.mjs');
  const text = `The guide is for a narration workflow and shows the tools you can use. https://site.dev/posts/${evidence.key}/`;
  const title = 'Voice tools for narration';
  const cards = Object.fromEntries(['social', 'cover'].map((variant) => [variant, renderGuideCard({ evidence, variant })]));
  const image = { spec: { card: 'guide-comparison', alt: cards.social.alt, author: 'artist' }, files: { social: cards.social.png, cover: cards.cover.png } };
  const payload = { date: '2027-01-05', postSlug: evidence.key, threads: { text, models: [] } };
  const post = { slug: evidence.key, fields: { date: payload.date, title, type: 'guide' }, body: '' };
  const scores = Object.fromEntries(CRITERIA.map((name) => [name, { score: 2, reason: 'A sufficiently detailed reason' }]));
  const context = { posts: [post], socials: [{ key: evidence.key, payload }], snapshots: { [payload.date]: { openRouter: { ok: true, priceIndex: {} } } }, guides: { [evidence.key]: evidence }, images: { [evidence.key]: image }, reviews: { [evidence.key]: { threads: { author: 'writer', attempts: [{ hash: fingerprint({ channel: 'threads', text }), reviewer: 'another reviewer', scores }] } } }, imageReviews: { [evidence.key]: { threads: imageReview({ image, channel: 'threads', text }), cover: imageReview({ image, channel: 'cover', text: title }) } }, tools: {}, published: {}, siteBaseUrl: 'https://site.dev', threadsStartDate: '2026-12-31', today: payload.date };
  for (const entries of [context.reviews[evidence.key], context.imageReviews[evidence.key]]) for (const entry of Object.values(entries)) entry.attempts.at(-1).guideEvidenceSha256 = hashSource(Buffer.from(JSON.stringify(evidence)));
  const fetchSource = async () => new Response(bytes);
  const input = { key: evidence.key, payload, channel: 'threads', context, live: true, fetchSource, now };
  assert.deepEqual((await runGate(input)).errors, []);
  assert.deepEqual((await runCoverGate({ slug: evidence.key, fields: post.fields, context, live: true, fetchSource, now })).errors, []);
  assert.match((await runGate({ ...input, fetchSource: async () => new Response('different') })).errors.join(), /changed/);
  assert.match((await runCoverGate({ slug: evidence.key, fields: post.fields, context, live: true, fetchSource, now: new Date('2027-01-08T12:00:00Z') })).errors.join(), /stale/);
  assert.match((await runGate({ ...input, context: { ...context, reviews: {} } })).errors.join(), /no review/);
  assert.match((await runGate({ ...input, context: { ...context, imageReviews: {} } })).errors.join(), /no review/);
  const changedEvidence = structuredClone(evidence); changedEvidence.workload += ' and a revised assumption';
  assert.match((await runGate({ ...input, context: { ...context, guides: { [evidence.key]: changedEvidence } } })).errors.join(), /not bound/);
  const standalone = { ...payload, standalone: true, postSlug: undefined };
  assert.match((await runGate({ ...input, payload: standalone })).errors.join(), /share one key/);
  const wrong = structuredClone(evidence); wrong.rows[0].amount = '60';
  assert.match(validateEvidence(wrong, options).join(), /price quote/);
});

test('article validation requires the exact structured table and preserves other price checks', async () => {
  const { validatePostDocument } = await import('./validate-cycle.mjs');
  const { guideTable } = await import('./guide-evidence.mjs');
  const table = guideTable(evidence);
  const doc = `---\ntitle: Narration guide\nslug: ${evidence.key}\ndate: 2027-01-05\narm: llm-price-diffs\nsummary: Automated guide\ntags: voice\nhumanized: true\ntype: guide\n---\nThis automated guide uses affiliate disclosure.\n\n${table}\n`;
  const input = { fileName: `${evidence.key}.md`, content: doc, siteConfig: { minPostWordCount: 1 }, validToolSlugs: new Set(), validArmIds: new Set(['llm-price-diffs']), snapshot: { openRouter: { ok: true, priceIndex: {} } }, guideEvidence: evidence };
  assert.deepEqual(validatePostDocument(input), []);
  assert.match(validatePostDocument({ ...input, content: doc.replace('6 | USD', '7 | USD') }).join(), /table missing or does not match/);
  assert.match(validatePostDocument({ ...input, guideEvidence: null }).join(), /missing, unsupported/);
  assert.match(validatePostDocument({ ...input, content: `${doc}\nThe unverified price is $8.` }).join(), /\$8/);
});

test('separate commercial-use source is checked independently', async () => {
  const rights = Buffer.from('Commercial License is available');
  const separate = structuredClone(evidence);
  separate.rows[0].rightsSource = { url: 'https://elevenlabs.io/text-to-speech', fetchedAt: '2027-01-05T11:00:00Z', sha256: hashSource(rights), locators: ['Commercial License is available'] };
  assert.deepEqual(validateEvidence(separate, options), []);
  const fetchSource = async (url) => new Response(url.endsWith('/pricing') ? bytes : rights);
  assert.deepEqual(await recheckEvidence(separate, { ...options, fetchSource }), []);
  assert.match((await recheckEvidence(separate, { ...options, fetchSource: async (url) => new Response(url.endsWith('/pricing') ? bytes : 'terms changed') })).join(), /changed/);
});
