import affiliatesData from './affiliates.generated.json' with { type: 'json' };

const BOT_USER_AGENT_PATTERN =
  /bot|crawl|spider|slurp|mediapartners|facebookexternalhit|twitterbot|slackbot|discordbot|telegrambot|whatsapp|preview|curl|wget|python|httpie|axios|go-http|okhttp|headless|lighthouse|ahrefs|semrush|mj12bot|dotbot|bytespider|gptbot|claudebot|bingpreview|embedly|linkedinbot|mastodon|bluesky|cardyb|forem|linkchecker|uptime|monitor|scanner|scrapy/i;

function resolveTargetUrl(slug) {
  const tool = affiliatesData?.tools?.[slug];
  if (!tool) {
    return null;
  }
  return tool.affiliateUrl || tool.fallbackUrl || null;
}

function sanitizeParam(value, fallback) {
  const cleaned = String(value || '')
    .trim()
    .slice(0, 120)
    .replace(/[^a-zA-Z0-9._-]/g, '');
  return cleaned || fallback;
}

export function isLikelyBotRequest(request) {
  if (request.method !== 'GET') {
    return true;
  }
  const userAgent = request.headers.get('user-agent') || '';
  if (userAgent.length < 15 || BOT_USER_AGENT_PATTERN.test(userAgent)) {
    return true;
  }
  const purpose = (request.headers.get('sec-purpose') || request.headers.get('purpose') || '').toLowerCase();
  if (purpose.includes('prefetch') || purpose.includes('preview')) {
    return true;
  }
  const accept = (request.headers.get('accept') || '').toLowerCase();
  if (!accept.includes('text/html') && !accept.includes('application/xhtml')) {
    return true;
  }
  return false;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/robots.txt') {
      return new Response('User-agent: *\nDisallow: /go/\nDisallow: /api/\n', {
        status: 200,
        headers: { 'content-type': 'text/plain; charset=utf-8' }
      });
    }

    if (url.pathname === '/health') {
      return Response.json({ ok: true, toolsCount: Object.keys(affiliatesData?.tools || {}).length });
    }

    if (url.pathname.startsWith('/go/')) {
      const slug = sanitizeParam(url.pathname.slice(4).split('/')[0].toLowerCase(), '');
      const targetUrl = resolveTargetUrl(slug);
      if (!targetUrl) {
        return new Response('Unknown tool slug', { status: 404 });
      }

      const src = sanitizeParam(url.searchParams.get('src'), 'direct');
      const post = sanitizeParam(url.searchParams.get('post'), 'unknown');
      const country = sanitizeParam(request.cf?.country, 'XX');
      const createdAt = new Date().toISOString();

      if (env.DB && !isLikelyBotRequest(request)) {
        ctx.waitUntil(
          env.DB.prepare(
            'INSERT INTO clicks (slug, src, post, country, created_at) VALUES (?1, ?2, ?3, ?4, ?5)'
          )
            .bind(slug, src, post, country, createdAt)
            .run()
        );
      }

      return Response.redirect(targetUrl, 302);
    }

    if (url.pathname === '/api/stats') {
      const expected = env.STATS_API_TOKEN || '';
      const auth = request.headers.get('Authorization') || '';
      if (!expected || auth !== `Bearer ${expected}`) {
        return new Response('Unauthorized', { status: 401 });
      }

      const days = Math.min(Math.max(Number(url.searchParams.get('days') || 30), 1), 365);
      const sinceIso = new Date(Date.now() - days * 86400 * 1000).toISOString();

      const [totalRow, postRows, toolRows, sourceRows] = await Promise.all([
        env.DB.prepare('SELECT COUNT(*) AS total FROM clicks WHERE created_at >= ?1').bind(sinceIso).first(),
        env.DB.prepare(
          'SELECT post, COUNT(*) AS count FROM clicks WHERE created_at >= ?1 GROUP BY post ORDER BY count DESC'
        )
          .bind(sinceIso)
          .all(),
        env.DB.prepare(
          'SELECT slug, COUNT(*) AS count FROM clicks WHERE created_at >= ?1 GROUP BY slug ORDER BY count DESC'
        )
          .bind(sinceIso)
          .all(),
        env.DB.prepare(
          'SELECT src, COUNT(*) AS count FROM clicks WHERE created_at >= ?1 GROUP BY src ORDER BY count DESC'
        )
          .bind(sinceIso)
          .all()
      ]);

      return Response.json({
        days,
        sinceIso,
        totalClicks: Number(totalRow?.total || 0),
        byPost: Object.fromEntries((postRows?.results || []).map((r) => [r.post, Number(r.count)])),
        byTool: Object.fromEntries((toolRows?.results || []).map((r) => [r.slug, Number(r.count)])),
        bySource: Object.fromEntries((sourceRows?.results || []).map((r) => [r.src, Number(r.count)]))
      });
    }

    return new Response('SignalBench Tracker', { status: 200 });
  }
};
