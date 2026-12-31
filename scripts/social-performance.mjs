// Puts the review scores of each post next to what it achieved, so we can later see which rules
// predict reach. It only records: nothing here changes a rule or a score.
import { CRITERIA, evaluateScores, fingerprint } from './social-review.mjs';
import { normalizeText, urlsIn } from './social-rules.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
// Posts are compared at the same age, so each one is measured on these days after publishing.
export const CHECKPOINT_DAYS = [1, 3, 7];
export const MIN_POSTS = 50;
const METRICS = {
  threads: ['views', 'likes', 'replies', 'reposts', 'quotes', 'shares'],
  bluesky: ['likeCount', 'replyCount', 'repostCount']
};

const features = ({ text, hasImage }, topicTag) => ({
  image: Boolean(hasImage),
  characters: text.length,
  lines: text.split('\n').filter((line) => line.trim()).length,
  firstLineCharacters: text.trim().split('\n')[0].length,
  links: urlsIn(text).size,
  question: text.includes('?'),
  topicTag: Boolean(topicTag)
});

function findReview({ reviews, channel, post, published }) {
  const receiptKey = Object.entries(published.social || {}).find(([, receipts]) => {
    const receipt = receipts[channel];
    return receipt && (receipt.id === post.id || receipt.uri === post.uri) && (receipt.id || receipt.uri);
  })?.[0];
  for (const [key, file] of Object.entries(reviews)) {
    const attempt = file[channel]?.attempts?.find((entry) =>
      key === receiptKey
        ? entry.hash === published.social[receiptKey][channel].textHash
        : normalizeText(entry.text) === normalizeText(post.text)
    );
    if (attempt) return { key, attempt };
  }
  return { key: receiptKey || null, attempt: null };
}

export function updatePerformance({ previous = {}, telemetry, reviews, published }) {
  const posts = { ...previous.posts };
  for (const channel of Object.keys(METRICS)) {
    for (const post of telemetry[channel]?.posts || []) {
      const id = post.id || post.uri;
      if (!id || !post.createdAt || post.error) continue;
      const ageDays = Math.floor((Date.parse(telemetry.collectedAt) - Date.parse(post.createdAt)) / DAY_MS);
      const metrics = Object.fromEntries(METRICS[channel].map((name) => [name, post[name] ?? null]));
      const { key, attempt } = findReview({ reviews, channel, post, published });
      const old = posts[id] || {};
      const checkpoints = { ...old.checkpoints };
      if (CHECKPOINT_DAYS.includes(ageDays) && !checkpoints[`day${ageDays}`]) {
        checkpoints[`day${ageDays}`] = metrics;
      }
      posts[id] = {
        channel,
        key,
        createdAt: post.createdAt,
        textHash: attempt?.hash || fingerprint({ channel, text: post.text }),
        review: attempt
          ? {
              reviewer: attempt.reviewer,
              total: evaluateScores(attempt.scores).total,
              scores: Object.fromEntries(CRITERIA.map((name) => [name, attempt.scores[name].score]))
            }
          : old.review || null,
        features: features(post, attempt?.topicTag),
        checkpoints,
        latest: { ageDays, ...metrics }
      };
    }
  }
  const measured = Object.values(posts).filter((post) => post.channel === 'threads' && post.review && post.checkpoints.day7).length;
  return {
    note: `Do not draw conclusions before ${MIN_POSTS} reviewed Threads posts have a day-7 measurement. See docs/social-post-rules.md.`,
    threadsPostsMeasured: measured,
    enoughForConclusions: measured >= MIN_POSTS,
    posts
  };
}
