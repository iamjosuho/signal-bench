import fs from 'node:fs/promises';
import path from 'node:path';
// A guide uses an explicit, post-bound evidence file; no missing value means free.
import { createHash } from 'node:crypto';

const HOSTS = new Set(['elevenlabs.io', 'www.elevenlabs.io', 'openai.com', 'platform.openai.com', 'descript.com', 'www.descript.com', 'help.descript.com']);
export const MAX_EVIDENCE_AGE_MS = 48 * 60 * 60 * 1000;
export const hashSource = (bytes) => createHash('sha256').update(bytes).digest('hex');

export function validateEvidence(evidence, { key, now = new Date(), checkAge = true } = {}) {
  const errors = [];
  if (!evidence || evidence.version !== 1 || evidence.key !== key) return ['missing, unsupported or wrong guide evidence'];
  if (!Array.isArray(evidence.rows) || !evidence.rows.length || evidence.rows.length > 3) return ['guide needs one to three evidence rows'];
  if (typeof evidence.workload !== 'string' || evidence.workload.trim().length < 20 || /[\r\n|]/.test(evidence.workload)) errors.push('explicit workload and assumptions required');
  const ids = new Set();
  for (const row of evidence.rows) {
    if (!row || typeof row !== 'object') { errors.push('invalid row'); continue; }
    const { id, provider, product, kind, amount, unit, cadence, priceQuote, allowance, conditions, commercialUse, source, rightsSource } = row;
    if (!/^[a-z0-9-]+$/.test(id || '') || ids.has(id)) errors.push('missing or duplicate row id');
    ids.add(id);
    for (const [name, value] of Object.entries({ provider, product, unit, cadence, conditions, commercialUse })) {
      if (typeof value !== 'string' || !value.trim() || /[\r\n|]/.test(value)) errors.push(`${id}: invalid ${name}`);
    }
    if (typeof allowance !== 'string' || !allowance.trim() || /[\r\n|]/.test(allowance)) errors.push(`${id}: allowance must be explicit (use unavailable if unknown)`);
    if (typeof unit !== 'string' || !/(?:USD|\$)/.test(unit)) errors.push(`${id}: unit must state USD`);
    if (!['subscription', 'quota', 'api'].includes(kind)) errors.push(`${id}: unsupported price kind`);
    if (typeof amount !== 'string' || !/^\d+(?:\.\d+)?$/.test(amount)) errors.push(`${id}: amount must be an exact decimal string`);
    const escaped = String(amount || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (typeof priceQuote !== 'string' || !unit || !cadence || !priceQuote.includes(unit) || !priceQuote.includes(cadence) || !new RegExp(`(?<![0-9.])${escaped}(?![0-9.])`).test(priceQuote)) errors.push(`${id}: exact price quote must contain amount, unit and cadence`);
    try {
      const url = new URL(source?.url);
      const domains = { ElevenLabs: ['elevenlabs.io', 'www.elevenlabs.io'], OpenAI: ['openai.com', 'platform.openai.com'], Descript: ['descript.com', 'www.descript.com', 'help.descript.com'] };
      if (!domains[provider]?.includes(url.hostname)) throw new Error();
      if (url.protocol !== 'https:' || !HOSTS.has(url.hostname) || url.username || url.password || url.search || url.hash) throw new Error();
    } catch { errors.push(`${id}: source must be a permitted first-party HTTPS URL`); }
    const timestamp = Date.parse(source?.fetchedAt);
    const age = now.getTime() - timestamp;
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(source?.fetchedAt || '') || !Number.isFinite(timestamp) || (checkAge && (age < 0 || age > MAX_EVIDENCE_AGE_MS))) errors.push(`${id}: source timestamp missing, future or stale`);
    if (!/^[a-f0-9]{64}$/.test(source?.sha256 || '')) errors.push(`${id}: source hash missing`);
    if (!Array.isArray(source?.locators) || source.locators.length === 0 || source.locators.some((x) => typeof x !== 'string' || x.trim().length < 8)) errors.push(`${id}: exact source locators required`);
    else for (const [name, value] of Object.entries({ product, amount, unit, cadence, priceQuote, conditions, ...(rightsSource ? {} : { commercialUse }), ...(allowance === 'unavailable' ? {} : { allowance }) })) {
      if (typeof value === 'string' && !source.locators.some((locator) => locator.includes(value))) errors.push(`${id}: ${name} is not in a source locator`);
    }
    if (Array.isArray(source?.locators) && !source.locators.some((locator) => [product, priceQuote].every((value) => typeof value === 'string' && locator.includes(value)))) errors.push(`${id}: product and price terms need one common locator`);
    if (rightsSource) {
      try {
        const url = new URL(rightsSource.url);
        const domains = { ElevenLabs: ['elevenlabs.io', 'www.elevenlabs.io'], OpenAI: ['openai.com', 'platform.openai.com'], Descript: ['descript.com', 'www.descript.com', 'help.descript.com'] };
        if (url.protocol !== 'https:' || !domains[provider]?.includes(url.hostname) || url.username || url.password || url.search || url.hash) throw new Error();
      } catch { errors.push(`${id}: rights source must be a permitted first-party HTTPS URL`); }
      const rightsTimestamp = Date.parse(rightsSource.fetchedAt);
      const rightsAge = now.getTime() - rightsTimestamp;
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(rightsSource.fetchedAt || '') || !Number.isFinite(rightsTimestamp) || (checkAge && (rightsAge < 0 || rightsAge > MAX_EVIDENCE_AGE_MS))) errors.push(`${id}: rights source timestamp missing, future or stale`);
      if (!/^[a-f0-9]{64}$/.test(rightsSource.sha256 || '')) errors.push(`${id}: rights source hash missing`);
      if (!Array.isArray(rightsSource.locators) || !rightsSource.locators.length || rightsSource.locators.some((locator) => typeof locator !== 'string' || locator.trim().length < 8) || !rightsSource.locators.some((locator) => typeof commercialUse === 'string' && locator.includes(commercialUse))) errors.push(`${id}: rights source must locate commercial-use wording`);
    }
  }
  return errors;
}

// Complete response hashes make any changed source fail closed. Redirects fail closed too.
export async function recheckEvidence(evidence, { key, now = new Date(), fetchSource = fetch } = {}) {
  const errors = validateEvidence(evidence, { key, now });
  if (errors.length) return errors;
  for (const row of evidence.rows) for (const source of [row.source, row.rightsSource].filter(Boolean)) {
    try {
      const response = await fetchSource(source.url, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      if (hashSource(bytes) !== source.sha256) throw new Error('source changed');
      const html = bytes.toString('utf8');
      if (source.locators.some((locator) => !html.includes(locator))) throw new Error('source locator missing');
    } catch (error) { errors.push(`${row.id}: source unavailable or changed (${error.message})`); }
  }
  return errors;
}

// The post embeds exactly this table between the markers. Arbitrary amounts elsewhere remain
// subject to the normal OpenRouter validator and cannot borrow a guide row's price.
export function guideTable(evidence) {
  return ['<!-- guide-evidence:start -->', `Workload: ${evidence.workload}`, '', '| Provider | Product | Type | Amount | Unit | Cadence | Allowance | Conditions | Commercial use | Source |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |', ...evidence.rows.map((r) => `| ${r.provider} | ${r.product} | ${r.kind} | ${r.amount} | ${r.unit} | ${r.cadence} | ${r.allowance} | ${r.conditions} | ${r.commercialUse} | [Price source](${r.source.url})${r.rightsSource ? `; [Use terms](${r.rightsSource.url})` : ''} |`), '<!-- guide-evidence:end -->'].join('\n');
}

export function removeGuideTable(body, evidence) {
  const table = guideTable(evidence);
  if (body.split(table).length !== 2 || (body.match(/<!-- guide-evidence:start -->/g) || []).length !== 1 || (body.match(/<!-- guide-evidence:end -->/g) || []).length !== 1) throw new Error('guide evidence table missing or does not match structured data');
  return body.replace(table, '');
}

async function main() {
  const [command, key] = process.argv.slice(2);
  if (!['table', 'verify'].includes(command) || !/^\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/.test(key || '')) throw new Error('usage: guide-evidence.mjs table|verify <post-key>');
  const file = path.resolve(import.meta.dirname, '..', 'data', 'guides', `${key}.json`);
  const evidence = JSON.parse(await fs.readFile(file, 'utf8'));
  const errors = command === 'verify' ? await recheckEvidence(evidence, { key }) : validateEvidence(evidence, { key });
  if (errors.length) throw new Error(errors.join('\n'));
  console.log(command === 'table' ? guideTable(evidence) : 'Guide evidence matches public sources.');
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch((error) => { console.error(error.message); process.exitCode = 1; });
