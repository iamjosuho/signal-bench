import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const LEDGER_PATH = path.join(ROOT_DIR, 'state', 'ledger.json');
const POSTS_DIR = path.join(ROOT_DIR, 'content', 'posts');
const TELEMETRY_DIR = path.join(ROOT_DIR, 'data', 'telemetry');

function parseFrontmatter(markdown) {
  const match = markdown.match(/^---\n([\s\S]*?)\n---/);
  if (!match) {
    return {};
  }
  const result = {};
  for (const line of match[1].split('\n')) {
    const idx = line.indexOf(':');
    if (idx === -1) {
      continue;
    }
    const key = line.slice(0, idx).trim();
    const rawValue = line.slice(idx + 1).trim();
    result[key] = rawValue.replace(/^["']|["']$/g, '');
  }
  return result;
}

async function readLatestTelemetry() {
  try {
    const files = (await fs.readdir(TELEMETRY_DIR))
      .filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name))
      .sort();
    if (files.length === 0) {
      return null;
    }
    const raw = await fs.readFile(path.join(TELEMETRY_DIR, files[files.length - 1]), 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function readPostIndex() {
  try {
    const files = (await fs.readdir(POSTS_DIR)).filter((name) => name.endsWith('.md')).sort();
    const posts = [];
    for (const file of files) {
      const content = await fs.readFile(path.join(POSTS_DIR, file), 'utf8');
      const fm = parseFrontmatter(content);
      posts.push({
        file,
        slug: fm.slug || file.replace(/\.md$/, ''),
        arm: fm.arm || 'uncategorized',
        date: fm.date || ''
      });
    }
    return posts;
  } catch {
    return [];
  }
}

function computeUcbScore(arm, totalTrials, explorationConstant) {
  if (arm.trials === 0) {
    return 999;
  }
  const ctrReward = arm.views > 0 ? (arm.outboundClicks / arm.views) * 100 : 0;
  const clickReward = arm.outboundClicks / arm.trials;
  const conversionReward = (arm.conversions || 0) * 5;
  const meanReward = ctrReward * 0.4 + clickReward * 0.6 + conversionReward;
  const bonus = explorationConstant * Math.sqrt(Math.log(Math.max(totalTrials, 1) + 1) / arm.trials);
  return Number((meanReward + bonus).toFixed(4));
}

async function main() {
  const ledger = JSON.parse(await fs.readFile(LEDGER_PATH, 'utf8'));
  const [posts, telemetry] = await Promise.all([readPostIndex(), readLatestTelemetry()]);

  const devtoViewsByCanonical = new Map();
  if (telemetry?.devto?.ok) {
    for (const article of telemetry.devto.articles) {
      if (article.canonicalUrl) {
        devtoViewsByCanonical.set(article.canonicalUrl, article.pageViewsCount);
      }
      if (article.slug) {
        devtoViewsByCanonical.set(article.slug, article.pageViewsCount);
      }
    }
  }

  const clicksByPost = telemetry?.tracker?.byPost || {};

  for (const arm of Object.values(ledger.arms)) {
    arm.trials = 0;
    arm.views = 0;
    arm.outboundClicks = 0;
  }

  for (const post of posts) {
    if (!ledger.arms[post.arm]) {
      ledger.arms[post.arm] = {
        label: post.arm,
        status: 'active',
        trials: 0,
        views: 0,
        outboundClicks: 0,
        conversions: 0,
        estimatedRevenueUsd: 0,
        ucbScore: 999,
        primaryTools: []
      };
    }
    const arm = ledger.arms[post.arm];
    arm.trials += 1;
    arm.outboundClicks += Number(clicksByPost[post.slug] || 0);
    for (const [key, views] of devtoViewsByCanonical.entries()) {
      if (key.includes(post.slug)) {
        arm.views += Number(views || 0);
        break;
      }
    }
  }

  const totalTrials = Object.values(ledger.arms).reduce((sum, arm) => sum + arm.trials, 0);
  const c = Number(ledger.policy?.explorationConstant || 1.414);
  const retireLimit = Number(ledger.policy?.retireAfterZeroClickTrials || 5);

  for (const arm of Object.values(ledger.arms)) {
    arm.ucbScore = computeUcbScore(arm, totalTrials, c);
    if (arm.status === 'active' && arm.trials >= retireLimit && arm.outboundClicks === 0) {
      arm.status = 'underperforming_review';
    }
  }

  ledger.totalCycles = posts.length;
  ledger.updatedAt = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });

  await fs.writeFile(LEDGER_PATH, JSON.stringify(ledger, null, 2) + '\n', 'utf8');

  const ranked = Object.entries(ledger.arms)
    .map(([id, arm]) => ({ id, status: arm.status, trials: arm.trials, views: arm.views, clicks: arm.outboundClicks, ucbScore: arm.ucbScore }))
    .sort((a, b) => b.ucbScore - a.ucbScore);

  console.log(JSON.stringify({ updatedAt: ledger.updatedAt, totalCycles: ledger.totalCycles, ranked }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
