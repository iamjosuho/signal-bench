import fs from 'node:fs/promises';
import path from 'node:path';
import { updatePerformance } from './social-performance.mjs';
import { loadReviews } from './social-review.mjs';
import { fetchThreadsMetrics } from './threads-api.mjs';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const TELEMETRY_DIR = path.join(ROOT_DIR, 'data', 'telemetry');
const CONFIG_PATH = path.join(ROOT_DIR, 'config', 'site.json');
const PERFORMANCE_PATH = path.join(ROOT_DIR, 'state', 'social-performance.json');
const PUBLISHED_PATH = path.join(ROOT_DIR, 'state', 'published.json');

function getTodayDateString() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
}

async function fetchTrackerStats(trackerBaseUrl, token) {
  if (!trackerBaseUrl || !token) {
    return { ok: false, skipped: true, reason: 'missing_tracker_token', byPost: {}, byTool: {}, totalClicks: 0 };
  }
  try {
    const response = await fetch(`${trackerBaseUrl.replace(/\/$/, '')}/api/stats?days=30`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = await response.json();
    return {
      ok: true,
      skipped: false,
      totalClicks: Number(data.totalClicks || 0),
      byPost: data.byPost || {},
      byTool: data.byTool || {},
      bySource: data.bySource || {}
    };
  } catch (error) {
    return { ok: false, skipped: false, error: error.message, byPost: {}, byTool: {}, totalClicks: 0 };
  }
}

async function fetchDevtoMetrics(apiKey) {
  if (!apiKey) {
    return { ok: false, skipped: true, reason: 'missing_devto_api_key', articles: [] };
  }
  try {
    const response = await fetch('https://dev.to/api/articles/me?per_page=100', {
      headers: { 'api-key': apiKey }
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const rows = await response.json();
    const articles = Array.isArray(rows)
      ? rows.map((row) => ({
          id: row.id,
          slug: row.slug,
          title: row.title,
          url: row.url,
          canonicalUrl: row.canonical_url || '',
          pageViewsCount: Number(row.page_views_count || 0),
          positiveReactionsCount: Number(row.positive_reactions_count || 0),
          commentsCount: Number(row.comments_count || 0),
          publishedAt: row.published_at || ''
        }))
      : [];
    return { ok: true, skipped: false, articles };
  } catch (error) {
    return { ok: false, skipped: false, error: error.message, articles: [] };
  }
}

async function fetchBlueskyMetrics(handle) {
  if (!handle) {
    return { ok: false, skipped: true, reason: 'missing_bluesky_handle', posts: [] };
  }
  try {
    const url = `https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(handle)}&limit=30`;
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = await response.json();
    const feed = Array.isArray(data?.feed) ? data.feed : [];
    const posts = feed.map((item) => ({
      uri: item.post?.uri || '',
      text: item.post?.record?.text || '',
      createdAt: item.post?.record?.createdAt || '',
      hasImage: item.post?.record?.embed?.$type === 'app.bsky.embed.images',
      likeCount: Number(item.post?.likeCount || 0),
      repostCount: Number(item.post?.repostCount || 0),
      replyCount: Number(item.post?.replyCount || 0)
    }));
    return { ok: true, skipped: false, posts };
  } catch (error) {
    return { ok: false, skipped: false, error: error.message, posts: [] };
  }
}

async function main() {
  const today = getTodayDateString();
  await fs.mkdir(TELEMETRY_DIR, { recursive: true });

  const siteConfig = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));
  const published = JSON.parse(await fs.readFile(PUBLISHED_PATH, 'utf8'));

  const trackerBaseUrl = process.env.TRACKER_BASE_URL || siteConfig.trackerBaseUrl;
  const [tracker, devto, bluesky, threads] = await Promise.all([
    fetchTrackerStats(trackerBaseUrl, process.env.STATS_API_TOKEN || ''),
    fetchDevtoMetrics(process.env.DEVTO_API_KEY || ''),
    fetchBlueskyMetrics(process.env.BLUESKY_HANDLE || ''),
    fetchThreadsMetrics({
      userId: process.env.THREADS_USER_ID || '',
      accessToken: process.env.THREADS_ACCESS_TOKEN || ''
    })
  ]);

  const telemetry = {
    date: today,
    collectedAt: new Date().toISOString(),
    publishedPostsCount: Object.keys(published.posts || {}).length,
    publishedSocialCount: Object.keys(published.social || {}).length,
    tracker,
    devto,
    bluesky,
    threads
  };

  const targetPath = path.join(TELEMETRY_DIR, `${today}.json`);
  await fs.writeFile(targetPath, JSON.stringify(telemetry, null, 2) + '\n', 'utf8');

  // The telemetry above is already saved, so a problem here cannot cost a day of data.
  let performance;
  try {
    const previous = JSON.parse(
      await fs.readFile(PERFORMANCE_PATH, 'utf8').catch((error) => (error.code === 'ENOENT' ? '{}' : Promise.reject(error)))
    );
    performance = updatePerformance({ previous, telemetry, reviews: await loadReviews(), published });
    await fs.writeFile(PERFORMANCE_PATH, JSON.stringify(performance, null, 2) + '\n', 'utf8');
  } catch (error) {
    console.warn(`Social performance not updated: ${error.message}`);
  }

  console.log(
    JSON.stringify(
      {
        date: today,
        trackerOk: tracker.ok,
        totalClicks: tracker.totalClicks,
        devtoOk: devto.ok,
        devtoArticles: devto.articles.length,
        blueskyOk: bluesky.ok,
        blueskyPosts: bluesky.posts.length,
        threadsOk: threads.ok,
        threadsPosts: threads.posts.length,
        threadsPostsMeasured: performance?.threadsPostsMeasured ?? null,
        outputPath: targetPath
      },
      null,
      2
    )
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
