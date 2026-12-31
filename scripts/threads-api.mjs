// Docs: https://developers.facebook.com/documentation/threads
const API_BASE = 'https://graph.threads.com/v1.0';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const INSIGHT_METRICS = ['views', 'likes', 'replies', 'reposts', 'quotes', 'shares'];

export const isIsoDate = (value) => typeof value === 'string' && DATE.test(value);

// Fails closed: without a valid start date or article date nothing is eligible.
export function isThreadsEligible(articleDate, startDate) {
  return isIsoDate(articleDate) && isIsoDate(startDate) && articleDate >= startDate;
}

// Meta can echo a malformed token back in its error text, sometimes only part of it.
export function redactToken(text, token) {
  let safe = String(text);
  if (token) {
    safe = safe.replaceAll(token, '[redacted]').replaceAll(encodeURIComponent(token), '[redacted]');
  }
  return safe.replace(/THAA[\w-]*/g, '[redacted]').replace(/[\w-]{40,}/g, '[redacted]');
}

// The token travels in a header so it is never part of a request URL. The one exception is
// debug_token, whose input_token must be a query parameter; URLs are never put in errors.
export async function threadsRequest(pathName, { accessToken, params = {}, method = 'GET', action }) {
  const query = new URLSearchParams(params);
  const isGet = method === 'GET';
  let response;
  let raw;
  try {
    response = await fetch(`${API_BASE}/${pathName}${isGet ? `?${query}` : ''}`, {
      method,
      headers: { Authorization: `Bearer ${accessToken}` },
      ...(isGet ? {} : { body: query }),
      signal: AbortSignal.timeout(30_000)
    });
    raw = await response.text();
  } catch (error) {
    throw new Error(`Threads ${action} failed: ${redactToken(error.message, accessToken)}`);
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    data = null;
  }
  if (!response.ok || !data || data.error) {
    const { code, error_subcode: subcode, message } = data?.error || {};
    const detail = [code && `code ${code}`, subcode && `subcode ${subcode}`, message].filter(Boolean).join(', ');
    throw new Error(
      `Threads ${action} failed (${response.status}): ${redactToken(detail || 'unexpected response', accessToken).slice(0, 300)}`
    );
  }
  return data;
}

export async function fetchThreadsMetrics({ userId, accessToken }) {
  if (!userId || !accessToken) {
    return { ok: false, skipped: true, reason: 'missing_threads_credentials', posts: [] };
  }
  try {
    const { data } = await threadsRequest(`${encodeURIComponent(userId)}/threads`, {
      accessToken,
      params: { fields: 'id,media_type,permalink,text,timestamp', limit: '30' },
      action: 'post list'
    });
    // Reposts of other accounts have no insights.
    const own = data.filter((post) => post.media_type !== 'REPOST_FACADE');
    const posts = await Promise.all(
      own.map(async (post) => {
        const base = {
          id: post.id,
          permalink: post.permalink || '',
          text: post.text || '',
          createdAt: post.timestamp || '',
          hasImage: ['IMAGE', 'CAROUSEL_ALBUM'].includes(post.media_type)
        };
        try {
          const insights = await threadsRequest(`${encodeURIComponent(post.id)}/insights`, {
            accessToken,
            params: { metric: INSIGHT_METRICS.join(',') },
            action: 'insights'
          });
          // A metric Meta left out is null, not zero.
          const valueOf = (name) => insights.data.find((m) => m.name === name)?.values?.[0]?.value ?? null;
          return { ...base, ...Object.fromEntries(INSIGHT_METRICS.map((name) => [name, valueOf(name)])) };
        } catch (error) {
          return { ...base, error: redactToken(error.message, accessToken) };
        }
      })
    );
    return { ok: posts.every((post) => !post.error), skipped: false, posts };
  } catch (error) {
    return { ok: false, skipped: false, error: redactToken(error.message, accessToken), posts: [] };
  }
}

export async function checkConnection({ userId, accessToken }) {
  if (!userId || !accessToken) {
    throw new Error('THREADS_USER_ID or THREADS_ACCESS_TOKEN is not set');
  }
  const me = await threadsRequest('me', { accessToken, params: { fields: 'id,username' }, action: 'profile check' });
  if (String(me.id) !== String(userId)) {
    throw new Error('THREADS_USER_ID does not belong to the account that owns the token');
  }
  const limit = await threadsRequest(`${encodeURIComponent(userId)}/threads_publishing_limit`, {
    accessToken,
    params: { fields: 'quota_usage,config' },
    action: 'publishing limit check'
  });
  const quota = limit.data?.[0];
  if (quota?.quota_usage === undefined || !quota.config?.quota_total) {
    throw new Error('Threads publishing limit check returned no quota');
  }
  return { username: me.username, quota: `${quota.quota_usage}/${quota.config.quota_total}` };
}

// Asks Meta when the token really expires, so nothing has to be updated by hand after a rotation.
// Permission grants have their own, separate expiry (data_access_expires_at).
export async function checkTokenExpiry({ accessToken, warningDays, now = Date.now() }) {
  if (!accessToken) {
    throw new Error('THREADS_ACCESS_TOKEN is not set');
  }
  const { data } = await threadsRequest('debug_token', {
    accessToken,
    params: { input_token: accessToken },
    action: 'token expiry check'
  });
  if (!data?.is_valid) {
    throw new Error('the Threads token is no longer valid');
  }
  if (!data.expires_at) {
    throw new Error('Meta returned no expiry date for the Threads token');
  }
  const ends = [data.expires_at, data.data_access_expires_at].filter(Boolean).map((seconds) => seconds * 1000);
  const deadline = Math.min(...ends);
  const daysLeft = Math.floor((deadline - now) / DAY_MS);
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  return {
    ok: daysLeft > warningDays,
    daysLeft,
    tokenExpires: day(data.expires_at * 1000),
    permissionExpires: data.data_access_expires_at ? day(data.data_access_expires_at * 1000) : 'not reported'
  };
}
