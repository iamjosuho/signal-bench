import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { contentDigest, contentFiles, releasePlan } from './release-content.mjs';
import { outOfScope, publish } from './release.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const KEY = '2027-01-05-voice-guide';
// check() hashes real files, so a whole release needs a post that exists.
const LIVE = '2026-12-30-api-price-swings-vs-gpu-cloud';
const SHA = 'a'.repeat(40);
const DIGEST = 'd'.repeat(64);
const PLAN = ['devto', 'threads', 'bluesky'].map((channel) => ({ channel, done: false, blocked: null }));

// Answers every command the release runs, and records the ones that change something.
function fakeTools({ key = LIVE, plan = PLAN, answers = {}, live = false, receipts = ['devto', 'threads', 'bluesky'], digests = [DIGEST, DIGEST, DIGEST] } = {}) {
  const writes = [];
  let deployed = live;
  let request;
  const run = async (command, args, options) => {
    const line = [command, ...args].join(' ');
    for (const [pattern, answer] of Object.entries(answers)) {
      if (line.includes(pattern)) {
        if (answer instanceof Error) throw answer;
        return answer;
      }
    }
    if (line.includes(' push ')) {
      assert.equal(options.env.GH_TOKEN, 'owner-token');
      writes.push(`push ${args.at(-1)}`);
    } else if (line.includes('deploy:pages')) {
      deployed = true;
      writes.push('deploy');
    } else if (line.includes('workflow run')) {
      assert.equal(options.env.GH_TOKEN, 'owner-token');
      request = args.find((arg) => arg.startsWith('request=')).slice(8);
      writes.push(`dispatch ${args.filter((arg) => /^(key|digest|dry_run)=/.test(arg)).join(' ')}`);
    } else if (line.includes('run list')) {
      return JSON.stringify([{ databaseId: 1, displayTitle: 'another' }, { databaseId: 7, displayTitle: `Publish ${key} ${request}` }]);
    } else if (line.includes('auth token')) {
      return 'owner-token';
    } else if (line.includes('rev-parse')) {
      return SHA;
    } else if (line.includes('--is-ancestor HEAD')) {
      throw new Error('not an ancestor');
    } else if (line.includes('published.json')) {
      const done = (channel) => (receipts.includes(channel) ? { status: 'published' } : undefined);
      return JSON.stringify({ posts: { [key]: { devto: done('devto') } }, social: { [key]: { threads: done('threads'), bluesky: done('bluesky') } } });
    }
    return '';
  };
  const verifyPublic = async () => {
    if (!deployed) throw new Error('page is not public');
    writes.push('verified');
  };
  const input = { key, approved: DIGEST, run, verifyPublic, gate: async () => ({ plan, files: [] }), digestOf: async () => digests.shift(), sleep: async () => {}, log: () => {} };
  return { writes, input };
}

test('a release pushes, deploys, verifies and only then starts the publisher', async () => {
  const { writes, input } = fakeTools({});
  const result = await publish(input);
  assert.equal(result.status, 'published');
  assert.deepEqual(writes, [`push ${SHA}:refs/heads/main`, 'deploy', 'verified', `dispatch key=${LIVE} digest=${DIGEST} dry_run=false`]);
});

test('a retry does not deploy again when the site is already right', async () => {
  const { writes, input } = fakeTools({ live: true });
  await publish(input);
  assert.ok(!writes.includes('deploy'));
});

test('a failed check stops before anything is written', async () => {
  const failure = new Error('failed');
  const cases = [
    [{ digests: ['other'] }, /approved digest does not match/],
    [{ digests: [DIGEST, 'other'] }, /changed during the checks/],
    [{ answers: { 'status --porcelain': ' M content/posts/x.md' } }, /commit or remove/],
    [{ answers: { 'merge-base': failure } }, /main has moved/],
    [{ answers: { 'diff --name-status': 'A\tcontent/posts/2027-01-07-other-draft.md' } }, /do not belong/],
    [{ answers: { 'log --format': 'someone' } }, /must be by iamjosuho/],
    [{ answers: { 'npm test': failure } }, /failed/],
    [{ answers: { 'run validate': failure } }, /failed/],
    [{ answers: { 'run build': failure } }, /failed/],
    [{ plan: [{ channel: 'bluesky', done: false, blocked: 'expired' }] }, /bluesky: expired/],
    [{ answers: { 'auth token': failure } }, /failed/],
    [{ answers: { 'pages deployment list': failure } }, /failed/]
  ];
  for (const [options, reason] of cases) {
    const { writes, input } = fakeTools(options);
    await assert.rejects(publish(input), reason);
    assert.deepEqual(writes, []);
  }
  const { writes, input } = fakeTools();
  await assert.rejects(publish({ ...input, gate: async () => { throw new Error('live prices moved'); } }), /live prices moved/);
  assert.match((await publish({ ...fakeTools().input, dryRun: true })).status, /dry run/);
  assert.deepEqual(writes, []);
});

test('a failed push, deploy or live check never starts the publisher', async () => {
  for (const pattern of [' push ', 'deploy:pages']) {
    const { writes, input } = fakeTools({ answers: { [pattern]: new Error('failed') } });
    await assert.rejects(publish(input), /failed/);
    assert.ok(!writes.some((write) => write.startsWith('dispatch')));
  }
  const { writes, input } = fakeTools();
  await assert.rejects(publish({ ...input, verifyPublic: async () => { throw new Error('other bytes'); } }), /other bytes/);
  assert.ok(!writes.some((write) => write.startsWith('dispatch')));
});

test('a missing receipt is a failure even when the run was green', async () => {
  const { input } = fakeTools({ receipts: ['devto'] });
  await assert.rejects(publish(input), /no receipt for/);
});

test('nothing is done for a post that is out everywhere', async () => {
  const { writes, input } = fakeTools({ plan: PLAN.map((entry) => ({ ...entry, done: true })) });
  assert.equal((await publish(input)).status, 'already published');
  assert.deepEqual(writes, []);
});

test('a release carries only its own post', () => {
  const own = [...contentFiles(KEY).map((file) => `A\t${file}`), 'M\tstate/ledger.json', 'A\tdecisions/2027-01-05-cycle.md', 'A\tdata/snapshots/2027-01-05.json'];
  assert.deepEqual(outOfScope(own, KEY), []);
  const foreign = [
    'M\tdata/snapshots/2027-01-05.json',
    `D\tcontent/posts/${KEY}.md`,
    'M\tcontent/posts/2026-12-30-api-price-swings-vs-gpu-cloud.md',
    'M\tstate/published.json',
    'M\tstate/affiliates.json',
    'M\tscripts/social-gate.mjs',
    'M\t.github/workflows/publish-and-deploy.yml'
  ];
  assert.deepEqual(outOfScope(foreign, KEY), foreign);
});

test('the digest covers every file of the post', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'digest-'));
  await assert.rejects(contentDigest(KEY, dir), /no content/);
  await assert.rejects(contentDigest('../x', dir), /not a post key/);
  const seen = new Set();
  for (const file of contentFiles(KEY)) {
    await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await fs.writeFile(path.join(dir, file), 'x');
    seen.add(await contentDigest(KEY, dir));
  }
  assert.equal(seen.size, contentFiles(KEY).length);
  await fs.rm(dir, { recursive: true });
});

test('the plan names every channel and refuses an old or corrected post', () => {
  const input = {
    key: KEY,
    posts: [{ slug: KEY, fields: { date: '2027-01-05' } }],
    socials: [{ key: KEY, payload: { date: '2027-01-05', postSlug: KEY, threads: {}, bluesky: {} } }],
    published: {},
    threadsStartDate: '2026-12-31'
  };
  const blocked = (changes) => releasePlan({ ...input, today: '2027-01-05', ...changes }).map((entry) => entry.blocked);
  assert.deepEqual(blocked(), [null, null, null]);
  assert.deepEqual(blocked({ today: '2027-01-08' }), ['expired', 'expired', 'expired']);
  assert.deepEqual(blocked({ posts: [{ slug: KEY, fields: { date: '2027-01-05', corrected: '2027-01-05' } }] }), Array(3).fill('corrected article'));
  assert.throws(() => releasePlan({ ...input, key: '2027-01-06-other', today: '2027-01-06' }), /no article and no social post/);
});

test('the publisher refuses a live run without a post or with other files than the approved ones', async () => {
  const run = (env) =>
    promisify(execFile)(process.execPath, ['scripts/publish-channels.mjs'], { cwd: ROOT, env: { PATH: process.env.PATH, ...env } }).then(
      () => assert.fail('should have failed'),
      (error) => error.stderr
    );
  assert.match(await run({}), /PUBLISH_KEY is required/);
  assert.match(await run({ PUBLISH_KEY: '2026-12-30-api-price-swings-vs-gpu-cloud', PUBLISH_DIGEST: DIGEST }), /not the approved ones/);
});

test('only a manual start can publish', async () => {
  const workflow = await fs.readFile(path.join(ROOT, '.github', 'workflows', 'publish-and-deploy.yml'), 'utf8');
  const triggers = workflow.slice(workflow.indexOf('\non:'), workflow.indexOf('\npermissions:'));
  assert.deepEqual(triggers.match(/^ {2}\w+:/gm), ['  workflow_dispatch:']);
  for (const name of await fs.readdir(path.join(ROOT, '.github', 'workflows'))) {
    if (name === 'publish-and-deploy.yml') continue;
    assert.doesNotMatch(await fs.readFile(path.join(ROOT, '.github', 'workflows', name), 'utf8'), /npm run publish|publish-channels/);
  }
});

test('a guide dry run checks its evidence and performs no writes', async () => {
  const { recheckEvidence, hashSource } = await import('./guide-evidence.mjs');
  const body = Buffer.from('Starter 6 USD monthly standard Commercial License');
  const observed = new Date();
  const evidence = { version: 1, key: KEY, workload: '10 minutes and about 1500 words of narration', rows: [{ id: 'starter', provider: 'ElevenLabs', product: 'Starter', kind: 'subscription', amount: '6', unit: 'USD', cadence: 'monthly', priceQuote: '6 USD monthly', allowance: 'unavailable', conditions: 'standard', commercialUse: 'Commercial License', source: { url: 'https://elevenlabs.io/pricing', fetchedAt: observed.toISOString(), sha256: hashSource(body), locators: [body.toString()] } }] };
  const { writes, input } = fakeTools({ key: KEY });
  input.gate = async () => { const errors = await recheckEvidence(evidence, { key: KEY, now: observed, fetchSource: async () => new Response(body) }); if (errors.length) throw Error(errors.join()); return { plan: PLAN, files: [] }; };
  assert.match((await publish({ ...input, dryRun: true })).status, /dry run/);
  assert.deepEqual(writes, []);
  const failed = fakeTools({ key: KEY });
  failed.input.gate = async () => { const errors = await recheckEvidence(evidence, { key: KEY, now: observed, fetchSource: async () => new Response('changed') }); if (errors.length) throw Error(errors.join()); return { plan: PLAN, files: [] }; };
  await assert.rejects(publish({ ...failed.input, dryRun: true }), /changed/);
  assert.deepEqual(failed.writes, []);
});
