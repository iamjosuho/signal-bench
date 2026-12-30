import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const SNAPSHOTS_DIR = path.join(ROOT_DIR, 'data', 'snapshots');

function getTodayDateString() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
}

async function fetchJsonWithTimeout(url, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'SignalBenchBot/1.0 (+https://signal-bench.pages.dev)' }
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} for ${url}`);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function normalizePerMillion(pricePerToken) {
  const numeric = Number(pricePerToken);
  if (!Number.isFinite(numeric) || numeric < 0) {
    return null;
  }
  return Number((numeric * 1_000_000).toFixed(4));
}

// OpenRouter reports whichever rate applies at request time. Some models have a standing
// time-of-day schedule, so two runs at different hours see different "prices" with no
// repricing. Record the schedule and use its highest rate as the standard price.
export function resolvePricing(pricing) {
  const live = { p: normalizePerMillion(pricing?.prompt), c: normalizePerMillion(pricing?.completion) };
  const tod = (Array.isArray(pricing?.overrides) ? pricing.overrides : [])
    .filter((o) => o.utc_start !== undefined || o.utc_end !== undefined || o.utc_days !== undefined)
    .map((o) => ({
      p: normalizePerMillion(o.prompt ?? pricing.prompt),
      c: normalizePerMillion(o.completion ?? pricing.completion),
      ...(o.utc_days ? { utcDays: o.utc_days } : {}),
      ...(o.utc_start !== undefined ? { utcStart: o.utc_start } : {}),
      ...(o.utc_end !== undefined ? { utcEnd: o.utc_end } : {})
    }))
    .filter((o) => o.p !== null && o.c !== null);
  if (live.p === null || live.c === null || tod.length === 0) {
    return { ...live, tod: [] };
  }
  const standard = [live, ...tod].reduce((max, o) => (o.p + o.c > max.p + max.c ? o : max));
  return { p: standard.p, c: standard.c, tod };
}

export async function fetchOpenRouterModels() {
  try {
    const payload = await fetchJsonWithTimeout('https://openrouter.ai/api/v1/models');
    const rawModels = Array.isArray(payload?.data) ? payload.data : [];
    const models = rawModels
      .map((item) => {
        const { p, c, tod } = resolvePricing(item.pricing);
        return {
          id: String(item.id || ''),
          name: String(item.name || item.id || ''),
          created: Number(item.created || 0),
          contextLength: Number(item.context_length || 0),
          promptPer1M: p,
          completionPer1M: c,
          ...(tod.length > 0 ? { timeOfDayRates: tod } : {})
        };
      })
      .filter((item) => item.id && item.promptPer1M !== null && item.completionPer1M !== null);

    const paidModels = models.filter((m) => m.promptPer1M > 0 || m.completionPer1M > 0);
    const freeModels = models.filter((m) => m.promptPer1M === 0 && m.completionPer1M === 0);

    const newestModels = [...models]
      .sort((a, b) => b.created - a.created)
      .slice(0, 15);

    const cheapestPaid = [...paidModels]
      .filter((m) => m.contextLength >= 32000)
      .sort((a, b) => (a.promptPer1M + a.completionPer1M) - (b.promptPer1M + b.completionPer1M))
      .slice(0, 20);

    return {
      ok: true,
      totalModels: models.length,
      paidCount: paidModels.length,
      freeCount: freeModels.length,
      newestModels,
      cheapestPaid,
      priceIndex: Object.fromEntries(
        models.map((m) => [
          m.id,
          {
            p: m.promptPer1M,
            c: m.completionPer1M,
            ctx: m.contextLength,
            ...(m.timeOfDayRates ? { tod: m.timeOfDayRates } : {})
          }
        ])
      )
    };
  } catch (error) {
    return {
      ok: false,
      error: error.message,
      totalModels: 0,
      paidCount: 0,
      freeCount: 0,
      newestModels: [],
      cheapestPaid: [],
      priceIndex: {}
    };
  }
}

async function fetchHackerNewsSignals() {
  const queries = ['LLM pricing', 'GPU cloud', 'ElevenLabs', 'AI agent'];
  const items = [];
  const seen = new Set();
  const thirtyDaysAgo = Math.floor(Date.now() / 1000) - 30 * 86400;

  for (const query of queries) {
    try {
      const encoded = encodeURIComponent(query);
      const url = `https://hn.algolia.com/api/v1/search_by_date?query=${encoded}&tags=story&hitsPerPage=8&numericFilters=points>15,created_at_i>${thirtyDaysAgo}`;
      const data = await fetchJsonWithTimeout(url, 15000);
      const hits = Array.isArray(data?.hits) ? data.hits : [];
      for (const hit of hits) {
        if (!hit.objectID || seen.has(hit.objectID)) {
          continue;
        }
        seen.add(hit.objectID);
        items.push({
          id: hit.objectID,
          query,
          title: String(hit.title || ''),
          url: hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`,
          points: Number(hit.points || 0),
          comments: Number(hit.num_comments || 0),
          createdAt: hit.created_at || ''
        });
      }
    } catch {
      continue;
    }
  }

  return items.sort((a, b) => b.points - a.points).slice(0, 20);
}

async function loadPreviousSnapshot(today) {
  try {
    const files = await fs.readdir(SNAPSHOTS_DIR);
    const previousFiles = files
      .filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name) && name < `${today}.json`)
      .sort();
    if (previousFiles.length === 0) {
      return null;
    }
    const latestPrevious = previousFiles[previousFiles.length - 1];
    const raw = await fs.readFile(path.join(SNAPSHOTS_DIR, latestPrevious), 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function computeModelDiffs(currentIndex, previousIndex) {
  if (!previousIndex || Object.keys(previousIndex).length === 0) {
    return {
      newModels: [],
      removedModels: [],
      priceChanges: []
    };
  }

  const newModels = [];
  const removedModels = [];
  const priceChanges = [];

  for (const [id, cur] of Object.entries(currentIndex)) {
    const prev = previousIndex[id];
    if (!prev) {
      newModels.push({ id, promptPer1M: cur.p, completionPer1M: cur.c, contextLength: cur.ctx });
      continue;
    }
    // Snapshots taken before schedules were recorded hold whichever rate was live at the time.
    const prevWasScheduledRate = !prev.tod && (cur.tod || []).some((o) => o.p === prev.p && o.c === prev.c);
    if (!prevWasScheduledRate && (prev.p !== cur.p || prev.c !== cur.c)) {
      const prevTotal = prev.p + prev.c;
      const curTotal = cur.p + cur.c;
      const pctDelta = prevTotal > 0 ? Number((((curTotal - prevTotal) / prevTotal) * 100).toFixed(2)) : null;
      priceChanges.push({
        id,
        previousPromptPer1M: prev.p,
        currentPromptPer1M: cur.p,
        previousCompletionPer1M: prev.c,
        currentCompletionPer1M: cur.c,
        percentChange: pctDelta
      });
    }
  }

  for (const id of Object.keys(previousIndex)) {
    if (!currentIndex[id]) {
      removedModels.push(id);
    }
  }

  priceChanges.sort((a, b) => Math.abs(b.percentChange || 0) - Math.abs(a.percentChange || 0));

  return {
    newModels: newModels.slice(0, 25),
    removedModels: removedModels.slice(0, 25),
    priceChanges: priceChanges.slice(0, 25)
  };
}

// The first good snapshot of a day is final, because articles cite it. Only a snapshot whose
// price fetch failed may be replaced.
export async function readFinalSnapshot(targetPath) {
  let raw;
  try {
    raw = await fs.readFile(targetPath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
  const snapshot = JSON.parse(raw);
  return snapshot.openRouter?.ok ? snapshot : null;
}

async function main() {
  const today = getTodayDateString();
  await fs.mkdir(SNAPSHOTS_DIR, { recursive: true });
  const targetPath = path.join(SNAPSHOTS_DIR, `${today}.json`);

  const existing = await readFinalSnapshot(targetPath);
  if (existing) {
    console.log(JSON.stringify({ date: today, status: 'kept_existing', collectedAt: existing.collectedAt, outputPath: targetPath }, null, 2));
    return;
  }

  const [openRouter, hnSignals, previousSnapshot] = await Promise.all([
    fetchOpenRouterModels(),
    fetchHackerNewsSignals(),
    loadPreviousSnapshot(today)
  ]);

  const diffs = computeModelDiffs(
    openRouter.priceIndex,
    previousSnapshot?.openRouter?.priceIndex || null
  );

  const snapshot = {
    date: today,
    collectedAt: new Date().toISOString(),
    openRouter,
    diffs,
    hnSignals
  };

  await fs.writeFile(targetPath, JSON.stringify(snapshot, null, 2) + '\n', 'utf8');

  const summary = {
    date: today,
    openRouterOk: openRouter.ok,
    totalModels: openRouter.totalModels,
    newModelsCount: diffs.newModels.length,
    priceChangesCount: diffs.priceChanges.length,
    hnSignalsCount: hnSignals.length,
    outputPath: targetPath
  };
  console.log(JSON.stringify(summary, null, 2));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
