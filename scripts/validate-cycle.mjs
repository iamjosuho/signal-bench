import fs from 'node:fs/promises';
import path from 'node:path';
import { isIsoDate } from './threads-api.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

export function parseFrontmatter(markdown) {
  const match = markdown.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) {
    return null;
  }
  const fields = {};
  for (const line of match[1].split('\n')) {
    const idx = line.indexOf(':');
    if (idx === -1) {
      continue;
    }
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    fields[key] = value.replace(/^["']|["']$/g, '');
  }
  return { fields, body: match[2] };
}

export function extractGoSlugs(text) {
  const slugs = new Set();
  const regex = /\/go\/([a-z0-9-]+)/gi;
  let match = regex.exec(text);
  while (match !== null) {
    slugs.add(match[1].toLowerCase());
    match = regex.exec(text);
  }
  return [...slugs];
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Every link that can earn commission must be followed directly by its own disclosure, e.g.
// [ElevenLabs](.../go/elevenlabs?...) (we are an independent affiliate of ElevenLabs and may receive compensation for referrals)
export function findUndisclosedAffiliateLinks(text, tools) {
  const errors = [];
  for (const [slug, tool] of Object.entries(tools || {})) {
    if (!tool.affiliateUrl) {
      continue;
    }
    const target = `(?:/go/${escapeRegExp(slug)}(?![a-z0-9-])|${escapeRegExp(tool.affiliateUrl)})`;
    const total = (text.match(new RegExp(target, 'gi')) || []).length;
    const disclosed = new RegExp(
      `\\]\\([^\\s)]*${target}[^\\s)]*\\) \\([^)\\n]*independent affiliate of ${escapeRegExp(tool.name)}\\b[^)\\n]*may (?:receive compensation|be compensated)[^)\\n]*\\)`,
      'gi'
    );
    const ok = (text.match(disclosed) || []).length;
    if (ok < total) {
      errors.push(`${total - ok} ${tool.name} affiliate link(s) without an adjacent disclosure`);
    }
  }
  return errors;
}

const THREADS_MAX_LENGTH = 500;
const THREADS_MAX_LINKS = 5;
// Words that are common in English and rare in other Latin-script languages.
const ENGLISH_WORDS = new Set(
  'the and of to from with for is are was were at by its this that than when while now up under between'.split(' ')
);

export function validateThreadsText({ text, tools, articleUrl }) {
  const errors = [];
  // Threads counts emoji by their UTF-8 bytes and does not say how it counts other non-ASCII
  // characters, so every character is counted in bytes. That can only be stricter.
  const length = Buffer.byteLength(text, 'utf8');
  if (length > THREADS_MAX_LENGTH) {
    errors.push(`threads.text exceeds ${THREADS_MAX_LENGTH} characters (${length}, counted as UTF-8 bytes)`);
  }

  const urls = new Set((text.match(/https?:\/\/[^\s)]+/gi) || []).map((url) => url.replace(/[.,;:!?]+$/, '')));
  if (urls.size > THREADS_MAX_LINKS) {
    errors.push(`threads.text has ${urls.size} links, Threads allows ${THREADS_MAX_LINKS}`);
  }
  // The publisher finds an earlier copy of the post by this URL, so without it a retry could post twice.
  if (articleUrl && !urls.has(articleUrl)) {
    errors.push(`threads.text must link to ${articleUrl}`);
  }

  const prose = text.replace(/https?:\/\/\S+/gi, ' ');
  const foreign = [...prose].some((char) => /\p{L}/u.test(char) && !/\p{Script=Latin}/u.test(char));
  const englishWords = new Set((prose.toLowerCase().match(/[a-z]+/g) || []).filter((word) => ENGLISH_WORDS.has(word)));
  if (foreign || englishWords.size < 3) {
    errors.push('threads.text must be written in English');
  }

  for (const [slug, tool] of Object.entries(tools || {})) {
    if (!tool.affiliateUrl) {
      continue;
    }
    const target = `(?:/go/${escapeRegExp(slug)}(?![a-z0-9-])|${escapeRegExp(tool.affiliateUrl)})`;
    const total = (text.match(new RegExp(target, 'gi')) || []).length;
    const disclosed = new RegExp(
      `${target}[^\\s()]*\\s+\\([^)\\n]*independent affiliate of ${escapeRegExp(tool.name)}\\b[^)\\n]*may (?:receive compensation|be compensated)[^)\\n]*\\)`,
      'gi'
    );
    if ((text.match(disclosed) || []).length < total) {
      errors.push(`threads.text links to ${tool.name} without an affiliate disclosure directly after the link`);
    }
  }
  return errors;
}

const RATE_EPSILON = 1e-9;

function parseAmounts(text) {
  return [...text.matchAll(/\$\s?(\d[\d,]*(?:\.\d+)?)/g)].map((m) => {
    const digits = m[1].replace(/,/g, '').replace(/\.$/, '');
    return { raw: m[0], value: Number(digits), decimals: (digits.split('.')[1] || '').length };
  });
}

function ratesFor(entry) {
  return entry ? [entry, ...(entry.tod || [])] : [];
}

const isRate = (amount, rate) => Math.abs(amount.value - rate) < RATE_EPSILON;
const isCost = (amount, cost) =>
  amount.decimals >= 2 && Math.abs(amount.value - cost) <= 0.5 * 10 ** -amount.decimals + 1e-9;

function splitRow(line) {
  return line.trim().slice(1, -1).split('|').map((cell) => cell.trim());
}

// Checks every dollar figure in the title, summary and body. Table cells are checked against the
// row's model and the column's meaning. A figure in prose must be a rate or workload cost of a
// model named in that paragraph or, when none is named, of a model in the article's tables.
export function validatePriceFigures({ fields, body, snapshot, previousSnapshot }) {
  const errors = [];
  const today = snapshot?.openRouter?.priceIndex || {};
  const previous = previousSnapshot?.openRouter?.priceIndex || {};
  const isModel = (id) => Object.hasOwn(today, id) || Object.hasOwn(previous, id);
  const tableModels = new Set();
  const workloads = [];
  const prose = [fields.title || '', fields.summary || ''];
  let header = null;

  for (const line of body.split('\n')) {
    const trimmed = line.trim();
    if (!(trimmed.startsWith('|') && trimmed.endsWith('|'))) {
      header = null;
      prose.push(trimmed);
      continue;
    }
    const cells = splitRow(trimmed);
    if (cells.every((cell) => /^:?-+:?$/.test(cell))) {
      continue;
    }
    if (!header) {
      header = cells.map((label) => {
        const load = label.match(/([\d.]+)M\s+in\b.*?([\d.]+)M\s+out\b/i);
        if (load) {
          const workload = { input: Number(load[1]), output: Number(load[2]) };
          workloads.push(workload);
          return { label, workload };
        }
        if (/prompt|input/i.test(label)) return { label, key: 'p' };
        if (/completion|output/i.test(label)) return { label, key: 'c' };
        return { label, diff: /diff|change/i.test(label) };
      });
      prose.push(trimmed);
      continue;
    }

    const id = (cells[0].match(/`([^`]+)`/) || [])[1];
    const hasFigures = parseAmounts(trimmed).length > 0;
    if (!id || !isModel(id)) {
      if (hasFigures) {
        errors.push(`table row "${cells[0]}" has prices but its model is not in the snapshot`);
      }
      continue;
    }
    tableModels.add(id);
    cells.forEach((cell, i) => {
      const column = header[i] || {};
      const amounts = parseAmounts(cell);
      const sources = amounts.length === 2 ? [previous[id], today[id]] : [today[id]];
      if (column.diff && /%/.test(cell)) {
        const [a, b] = [previous[id], today[id]];
        const stated = Number(cell.replace(/[^\d.+-]/g, ''));
        const actual = a && b && a.p + a.c > 0 ? ((b.p + b.c - a.p - a.c) / (a.p + a.c)) * 100 : NaN;
        if (!(Math.abs(stated - actual) <= 0.0051)) {
          errors.push(`${id}: "${column.label}" says ${cell}, snapshots give ${actual.toFixed(2)}%`);
        }
      }
      if (amounts.length === 0) {
        return;
      }
      if (amounts.length > 2 || (!column.key && !column.workload)) {
        errors.push(`${id}: cannot check ${cell} in column "${column.label}"`);
        return;
      }
      amounts.forEach((amount, j) => {
        const rates = ratesFor(sources[j]);
        const ok = column.workload
          ? rates.some((r) => isCost(amount, r.p * column.workload.input + r.c * column.workload.output))
          : rates.some((r) => isRate(amount, r[column.key]));
        if (!ok) {
          errors.push(`${id}: ${amount.raw} in column "${column.label}" does not match the snapshot`);
        }
      });
    });
  }

  for (const paragraph of prose) {
    const named = [...paragraph.matchAll(/`([^`]+)`/g)].map((m) => m[1]).filter(isModel);
    const candidates = named.length > 0 ? named : [...tableModels];
    const rates = candidates.flatMap((id) => [...ratesFor(today[id]), ...ratesFor(previous[id])]);
    for (const amount of parseAmounts(paragraph)) {
      const ok = rates.some(
        (r) =>
          isRate(amount, r.p) ||
          isRate(amount, r.c) ||
          workloads.some((w) => isCost(amount, r.p * w.input + r.c * w.output))
      );
      if (!ok) {
        errors.push(`${amount.raw} is not backed by the snapshot: "${paragraph.slice(0, 80)}"`);
      }
    }
  }
  return errors;
}

export function validatePostDocument({
  fileName,
  content,
  siteConfig,
  validToolSlugs,
  validArmIds,
  tools,
  snapshot,
  previousSnapshot
}) {
  const errors = [];
  const parsed = parseFrontmatter(content);
  if (!parsed) {
    return [`${fileName}: missing YAML frontmatter`];
  }

  const { fields, body } = parsed;
  const requiredFields = ['title', 'slug', 'date', 'arm', 'summary', 'tags', 'humanized'];
  for (const field of requiredFields) {
    if (!fields[field]) {
      errors.push(`${fileName}: missing required frontmatter field "${field}"`);
    }
  }

  if (fields.humanized && fields.humanized.toLowerCase() !== 'true') {
    errors.push(`${fileName}: humanized must be "true" after running the humanizer pass`);
  }

  if (fields.date && !/^\d{4}-\d{2}-\d{2}$/.test(fields.date)) {
    errors.push(`${fileName}: invalid date format "${fields.date}"`);
  }

  if (fields.arm && !validArmIds.has(fields.arm)) {
    errors.push(`${fileName}: unknown bandit arm "${fields.arm}"`);
  }

  const wordCount = body.trim().split(/\s+/).filter(Boolean).length;
  if (wordCount < Number(siteConfig.minPostWordCount || 350)) {
    errors.push(`${fileName}: word count ${wordCount} below minimum ${siteConfig.minPostWordCount}`);
  }

  const lowerBody = body.toLowerCase();
  if (!lowerBody.includes(String(siteConfig.disclosureKeyword || 'affiliate').toLowerCase())) {
    errors.push(`${fileName}: missing affiliate disclosure`);
  }
  if (!lowerBody.includes(String(siteConfig.aiDisclosureKeyword || 'automated').toLowerCase())) {
    errors.push(`${fileName}: missing automated/AI data disclosure`);
  }

  errors.push(...findUndisclosedAffiliateLinks(body, tools).map((e) => `${fileName}: ${e}`));
  if (!snapshot?.openRouter?.ok) {
    errors.push(`${fileName}: no usable price snapshot for ${fields.date}`);
  } else {
    errors.push(
      ...validatePriceFigures({ fields, body, snapshot, previousSnapshot }).map((e) => `${fileName}: ${e}`)
    );
  }

  const usedSlugs = extractGoSlugs(body);
  for (const slug of usedSlugs) {
    if (!validToolSlugs.has(slug)) {
      errors.push(`${fileName}: unknown /go/${slug} tool not registered in state/affiliates.json`);
    }
  }

  return errors;
}

export function validateSocialPayload({ fileName, payload, validToolSlugs, tools, siteBaseUrl }) {
  const errors = [];
  if (!payload || typeof payload !== 'object') {
    return [`${fileName}: payload must be a JSON object`];
  }
  if (!payload.date || !/^\d{4}-\d{2}-\d{2}$/.test(payload.date)) {
    errors.push(`${fileName}: invalid or missing date`);
  }
  if (!payload.postSlug) {
    errors.push(`${fileName}: missing postSlug`);
  }

  const channels = ['bluesky', 'threads'];
  let enabledCount = 0;
  for (const channel of channels) {
    const entry = payload[channel];
    if (!entry) {
      continue;
    }
    enabledCount += 1;
    if (typeof entry.text !== 'string' || entry.text.trim().length < 20) {
      errors.push(`${fileName}: ${channel}.text is missing or too short`);
    }
    if (channel === 'bluesky' && entry.text && entry.text.length > 300) {
      errors.push(`${fileName}: bluesky.text exceeds 300 characters (${entry.text.length})`);
    }
    if (channel === 'threads' && typeof entry.text === 'string') {
      const articleUrl = siteBaseUrl && `${siteBaseUrl.replace(/\/$/, '')}/posts/${payload.postSlug}/`;
      errors.push(...validateThreadsText({ text: entry.text, tools, articleUrl }).map((e) => `${fileName}: ${e}`));
    }
    for (const slug of extractGoSlugs(`${entry.text || ''} ${entry.linkUrl || ''}`)) {
      if (!validToolSlugs.has(slug)) {
        errors.push(`${fileName}: ${channel} references unregistered /go/${slug}`);
      }
    }
  }

  if (enabledCount === 0) {
    errors.push(`${fileName}: must include at least one social channel (bluesky or threads)`);
  }

  return errors;
}

async function loadSnapshots(date) {
  const dir = path.join(ROOT_DIR, 'data', 'snapshots');
  const names = (await fs.readdir(dir)).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  const read = async (name) => (name ? JSON.parse(await fs.readFile(path.join(dir, name), 'utf8')) : null);
  return {
    snapshot: await read(names.find((n) => n === `${date}.json`)),
    previousSnapshot: await read(names.filter((n) => n < `${date}.json`).at(-1))
  };
}

async function runCli() {
  const siteConfig = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'config', 'site.json'), 'utf8'));
  const affiliates = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'state', 'affiliates.json'), 'utf8'));
  const ledger = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'state', 'ledger.json'), 'utf8'));

  const validToolSlugs = new Set(Object.keys(affiliates.tools || {}));
  const validArmIds = new Set(Object.keys(ledger.arms || {}));
  const errors = [];

  const threadsConfig = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'config', 'threads.json'), 'utf8'));
  if (!isIsoDate(threadsConfig.startDate)) {
    errors.push('config/threads.json: startDate must be YYYY-MM-DD');
  }
  if (!(threadsConfig.tokenWarningDays >= 14)) {
    errors.push('config/threads.json: tokenWarningDays must be at least 14');
  }

  const postsDir = path.join(ROOT_DIR, 'content', 'posts');
  const socialDir = path.join(ROOT_DIR, 'content', 'social');
  await fs.mkdir(postsDir, { recursive: true });
  await fs.mkdir(socialDir, { recursive: true });

  const postFiles = (await fs.readdir(postsDir)).filter((f) => f.endsWith('.md')).sort();
  const postsPerDate = new Map();

  for (const fileName of postFiles) {
    const content = await fs.readFile(path.join(postsDir, fileName), 'utf8');
    const parsed = parseFrontmatter(content);
    errors.push(
      ...validatePostDocument({
        fileName,
        content,
        siteConfig,
        validToolSlugs,
        validArmIds,
        tools: affiliates.tools,
        ...(await loadSnapshots(parsed?.fields?.date))
      })
    );
    if (parsed?.fields?.date) {
      postsPerDate.set(parsed.fields.date, (postsPerDate.get(parsed.fields.date) || 0) + 1);
    }
  }

  for (const [date, count] of postsPerDate.entries()) {
    if (count > Number(siteConfig.maxPostsPerDay || 1)) {
      errors.push(`Rate cap exceeded on ${date}: ${count} posts > max ${siteConfig.maxPostsPerDay}`);
    }
  }

  const socialFiles = (await fs.readdir(socialDir)).filter((f) => f.endsWith('.json')).sort();
  const socialsPerDate = new Map();

  for (const fileName of socialFiles) {
    const raw = await fs.readFile(path.join(socialDir, fileName), 'utf8');
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      errors.push(`${fileName}: invalid JSON`);
      continue;
    }
    errors.push(
      ...validateSocialPayload({
        fileName,
        payload,
        validToolSlugs,
        tools: affiliates.tools,
        siteBaseUrl: siteConfig.siteBaseUrl
      })
    );
    if (payload.date) {
      socialsPerDate.set(payload.date, (socialsPerDate.get(payload.date) || 0) + 1);
    }
  }

  for (const [date, count] of socialsPerDate.entries()) {
    if (count > Number(siteConfig.maxSocialsPerDay || 2)) {
      errors.push(`Social rate cap exceeded on ${date}: ${count} files > max ${siteConfig.maxSocialsPerDay}`);
    }
  }

  if (errors.length > 0) {
    console.error('Validation failed:');
    for (const err of errors) {
      console.error(`- ${err}`);
    }
    process.exit(1);
  }

  console.log(
    JSON.stringify(
      {
        status: 'ok',
        postsValidated: postFiles.length,
        socialValidated: socialFiles.length
      },
      null,
      2
    )
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runCli().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
