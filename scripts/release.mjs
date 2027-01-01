// Releases one approved post from this machine, without a pull request:
//   node scripts/release.mjs check <key>                                 all checks; prints the digest to approve
//   node scripts/release.mjs publish <key> --approved <digest> [--dry-run]
// publish repeats the checks, pushes to main, deploys the site, compares the live page and images with
// the local ones, and only then starts the publish workflow, which is the only thing that posts.
// Every step can be repeated: after a failure, run the same command again.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { builtPage, contentDigest, contentFiles, isKey, pageSlug, releasePlan } from './release-content.mjs';
import { assertPublicImage, assertPublicPage, imageUrl, sha256 } from './social-image.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const OWNER = 'iamjosuho';
const REPO = `${OWNER}/signal-bench`;
const PAGES_PROJECT = 'signal-bench';
const WORKFLOW = 'publish-and-deploy.yml';
const exec = promisify(execFile);

async function runCommand(command, args, { env = {} } = {}) {
  try {
    const { stdout } = await exec(command, args, { cwd: ROOT_DIR, env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024 });
    return stdout.trim();
  } catch (error) {
    // execFile's own message repeats the command line; the output says what went wrong.
    throw new Error(`${command} ${args.slice(0, 3).join(' ')} failed:\n${`${error.stdout || ''}${error.stderr || ''}`.trim().slice(-3000) || error.message}`);
  }
}

// A release may only carry its own post. `changes` are the lines of git diff --name-status.
export function outOfScope(changes, key) {
  const date = key.slice(0, 10);
  const own = new Set([...contentFiles(key), 'state/ledger.json']);
  return changes.filter((line) => {
    const [status, file] = line.split('\t');
    if (status === 'D') return true;
    // The first snapshot of a day is final, so a release can add one but never change it.
    if (file === `data/snapshots/${date}.json`) return status !== 'A';
    return !own.has(file) && !(file.startsWith(`decisions/${date}-`) && file.endsWith('.md'));
  });
}

async function syncedHead(run) {
  const clean = async () => {
    const status = await run('git', ['status', '--porcelain']);
    if (status) throw new Error(`commit or remove these first:\n${status}`);
  };
  await clean();
  await run('git', ['fetch', '--quiet', 'origin', 'main']);
  const isAncestor = (a, b) => run('git', ['merge-base', '--is-ancestor', a, b]).then(() => true, () => false);
  if (await isAncestor('HEAD', 'origin/main')) {
    await run('git', ['merge', '--quiet', '--ff-only', 'origin/main']);
  } else if (!(await isAncestor('origin/main', 'HEAD'))) {
    throw new Error('main has moved: run git rebase origin/main, then start again');
  }
  return { sha: await run('git', ['rev-parse', 'HEAD']), clean };
}

// Writes nothing outside this checkout.
export async function check({ key, run, gate, digestOf = contentDigest }) {
  const { sha, clean } = await syncedHead(run);
  const changes = (await run('git', ['diff', '--name-status', '--no-renames', 'origin/main', sha])).split('\n').filter(Boolean);
  const foreign = outOfScope(changes, key);
  if (foreign.length > 0) throw new Error(`these changes do not belong to ${key}:\n${foreign.join('\n')}`);
  const authors = (await run('git', ['log', '--format=%an', `origin/main..${sha}`])).split('\n').filter((name) => name && name !== OWNER);
  if (authors.length > 0) throw new Error(`commits must be by ${OWNER}, not ${[...new Set(authors)].join(', ')}`);

  const results = await Promise.allSettled([run('npm', ['test']), run('npm', ['run', 'validate']), run('npm', ['run', 'build'])]);
  const failed = results.filter((result) => result.status === 'rejected').map((result) => result.reason.message);
  if (failed.length > 0) throw new Error(failed.join('\n'));
  const { plan, files } = await gate(key);
  const blocked = plan.filter((entry) => entry.blocked);
  if (blocked.length > 0) throw new Error(`cannot be released: ${blocked.map((entry) => `${entry.channel}: ${entry.blocked}`).join('; ')}`);

  // What was checked is what goes out.
  await clean();
  if ((await run('git', ['rev-parse', 'HEAD'])) !== sha) throw new Error('HEAD changed during the checks; start again');
  return { sha, digest: await digestOf(key), plan, files };
}

export async function publish({ key, approved, dryRun, run, gate, verifyPublic, sleep = delay, digestOf = contentDigest, log = console.log }) {
  const current = await digestOf(key);
  if (approved !== current) throw new Error(`the approved digest does not match these files (now ${current}); get the change approved first`);
  const { sha, plan, files, digest } = await check({ key, run, gate, digestOf });
  if (digest !== approved || (await digestOf(key)) !== approved) throw new Error('the files changed during the checks');
  const waiting = plan.filter((entry) => !entry.done).map((entry) => entry.channel);
  if (waiting.length === 0) return { status: 'already published', key, commit: sha };

  const token = await run('gh', ['auth', 'token', '-u', OWNER]);
  const github = { env: { GH_TOKEN: token, GITHUB_TOKEN: '' } };
  // Only the account that owns the project can list its deployments.
  await run('npx', ['--yes', 'wrangler', 'pages', 'deployment', 'list', '--project-name', PAGES_PROJECT, '--json']);
  if (dryRun) return { status: 'dry run: nothing was pushed, deployed or posted', key, commit: sha, digest: approved, waiting };

  // Without a push trigger in the workflow, this posts nothing.
  const credentials = ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential'];
  await run('git', [...credentials, 'push', '--quiet', `https://github.com/${REPO}.git`, `${sha}:refs/heads/main`], github);
  log(`main is at ${sha}`);

  const isLive = await verifyPublic(files, { attempts: 1 }).then(() => true, () => false);
  if (!isLive) {
    await run('git', ['fetch', '--quiet', 'origin', 'main']);
    if ((await run('git', ['rev-parse', 'origin/main'])) !== sha) throw new Error('main moved before the deploy; run the same command again');
    await run('npm', ['run', 'deploy:pages', '--', '--commit-hash', sha]);
    await verifyPublic(files, { attempts: 6 });
  }
  log('the live page and images are the approved ones');

  const request = randomUUID();
  await run('gh', ['workflow', 'run', WORKFLOW, '-R', REPO, '--ref', 'main', '-f', `key=${key}`, '-f', `digest=${approved}`, '-f', 'dry_run=false', '-f', `request=${request}`], github);
  let id;
  for (let attempt = 0; attempt < 20 && !id; attempt += 1) {
    await sleep(3000);
    const runs = JSON.parse(await run('gh', ['run', 'list', '-R', REPO, '--workflow', WORKFLOW, '--limit', '20', '--json', 'databaseId,displayTitle'], github));
    id = runs.find((entry) => entry.displayTitle.includes(request))?.databaseId;
  }
  if (!id) throw new Error('the publish workflow did not show up; check its runs before you start again');
  const url = `https://github.com/${REPO}/actions/runs/${id}`;
  log(`publishing: ${url}`);
  const failure = await run('gh', ['run', 'watch', String(id), '-R', REPO, '--exit-status', '--interval', '10'], github).then(() => null, (error) => error);

  // The receipts on main are the proof, whatever the run said.
  await run('git', ['fetch', '--quiet', 'origin', 'main']);
  const published = JSON.parse(await run('git', ['show', 'origin/main:state/published.json']));
  const receipts = { devto: published.posts?.[key]?.devto, ...published.social?.[key] };
  const missing = plan.filter((entry) => receipts[entry.channel]?.status !== 'published').map((entry) => entry.channel);
  if (missing.length > 0 || failure) {
    throw new Error(`${missing.length > 0 ? `no receipt for ${missing.join(', ')}` : 'the run failed, but every channel has a receipt'}; see ${url}. Running the same command again does not post twice.`);
  }
  return { status: 'published', key, commit: sha, run: url, receipts };
}

// Layer A, the reviews and live prices for the channels that are still waiting.
async function liveGate(key) {
  const { loadContent } = await import('./publish-channels.mjs');
  const { loadGateContext, runCoverGate, runGate } = await import('./social-gate.mjs');
  const context = await loadGateContext(await loadContent());
  const plan = releasePlan({ key, ...context });
  const payload = context.socials.find((entry) => entry.key === key)?.payload;
  const post = context.posts.find((entry) => entry.slug === key);
  for (const { channel } of plan.filter((entry) => !entry.done && !entry.blocked)) {
    const { errors } = channel === 'devto' ? await runCoverGate({ slug: key, fields: post.fields, context, live: true }) : await runGate({ key, payload, channel, context, live: true });
    if (errors.length > 0) throw new Error(`${channel}: ${errors.join('; ')}`);
  }
  const base = context.siteBaseUrl.replace(/\/$/, '');
  const slug = pageSlug({ key, ...context });
  const files = Object.entries(context.images[key]?.files || {}).map(([variant, bytes]) => ({ url: imageUrl(base, key, variant, sha256(bytes)), sha256: sha256(bytes) }));
  if (slug) files.push({ url: `${base}/posts/${slug}/`, html: await builtPage(slug) });
  return { plan, files };
}

async function verifyFiles(files, { attempts }) {
  for (const file of files) {
    await (file.html ? assertPublicPage : assertPublicImage)(file, { attempts, sleep: delay });
  }
}

async function main() {
  const [command, key, ...rest] = process.argv.slice(2);
  const dryRun = rest.includes('--dry-run');
  const approved = rest[rest.indexOf('--approved') + 1];
  const options = rest.filter((arg) => arg !== '--dry-run');
  const valid = command === 'check' ? rest.length === 0 : command === 'publish' && options.length === 2 && options[0] === '--approved' && /^[0-9a-f]{64}$/.test(approved);
  if (!valid || !isKey(key)) throw new Error('usage: release.mjs check <key> | publish <key> --approved <digest> [--dry-run]');
  const tools = { run: runCommand, gate: liveGate, verifyPublic: verifyFiles };
  if (command === 'publish') {
    console.log(JSON.stringify(await publish({ key, approved, dryRun, ...tools }), null, 2));
    return;
  }
  const { sha, digest, plan } = await check({ key, ...tools });
  console.log(JSON.stringify({ status: 'ready for approval', key, commit: sha, digest, waiting: plan.filter((entry) => !entry.done).map((entry) => entry.channel) }, null, 2));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
