import fs from 'node:fs/promises';
import path from 'node:path';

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

export function validatePostDocument({ fileName, content, siteConfig, validToolSlugs, validArmIds }) {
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

  const usedSlugs = extractGoSlugs(body);
  for (const slug of usedSlugs) {
    if (!validToolSlugs.has(slug)) {
      errors.push(`${fileName}: unknown /go/${slug} tool not registered in state/affiliates.json`);
    }
  }

  return errors;
}

export function validateSocialPayload({ fileName, payload, validToolSlugs }) {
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
    if (channel === 'threads' && entry.text && entry.text.length > 500) {
      errors.push(`${fileName}: threads.text exceeds 500 characters (${entry.text.length})`);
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

async function runCli() {
  const siteConfig = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'config', 'site.json'), 'utf8'));
  const affiliates = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'state', 'affiliates.json'), 'utf8'));
  const ledger = JSON.parse(await fs.readFile(path.join(ROOT_DIR, 'state', 'ledger.json'), 'utf8'));

  const validToolSlugs = new Set(Object.keys(affiliates.tools || {}));
  const validArmIds = new Set(Object.keys(ledger.arms || {}));
  const errors = [];

  const postsDir = path.join(ROOT_DIR, 'content', 'posts');
  const socialDir = path.join(ROOT_DIR, 'content', 'social');
  await fs.mkdir(postsDir, { recursive: true });
  await fs.mkdir(socialDir, { recursive: true });

  const postFiles = (await fs.readdir(postsDir)).filter((f) => f.endsWith('.md')).sort();
  const postsPerDate = new Map();

  for (const fileName of postFiles) {
    const content = await fs.readFile(path.join(postsDir, fileName), 'utf8');
    errors.push(...validatePostDocument({ fileName, content, siteConfig, validToolSlugs, validArmIds }));
    const parsed = parseFrontmatter(content);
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
    errors.push(...validateSocialPayload({ fileName, payload, validToolSlugs }));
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
