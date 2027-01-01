// Shared by the tests: a real card for a made-up model, with a passing review for a given text.
import { renderCard, VARIANTS } from './image-card.mjs';
import { imageUrl, sha256 } from './social-image.mjs';
import { IMAGE_CRITERIA, imageFingerprint } from './social-review.mjs';

export const imageScores = (overrides = {}) =>
  Object.fromEntries(IMAGE_CRITERIA.map((name) => [name, { score: overrides[name] ?? 2, reason: 'a reason that is long enough' }]));

export function buildImage({ spec, snapshot, previousSnapshot }) {
  const cards = Object.fromEntries(Object.keys(VARIANTS).map((variant) => [variant, renderCard({ spec, snapshot, previousSnapshot, variant })]));
  return {
    spec: { ...spec, author: 'artist', alt: cards.social.alt },
    files: Object.fromEntries(Object.entries(cards).map(([variant, card]) => [variant, card.png]))
  };
}

export function imageReview({ image, channel, text, topicTag, overrides }) {
  const hash = imageFingerprint({ channel, text, topicTag, alt: image.spec.alt, sha256: sha256(image.files[channel === 'cover' ? 'cover' : 'social']) });
  return { author: 'artist', attempts: [{ hash, reviewer: 'reviewer', scores: imageScores(overrides) }] };
}

export const assetOf = (bytes, siteBaseUrl = 'https://site.dev') => ({
  bytes,
  alt: 'What the image shows',
  sha256: sha256(bytes),
  width: 1080,
  height: 1350,
  url: imageUrl(siteBaseUrl, 'p1', 'social', sha256(bytes))
});

export const PAGE = Buffer.from('<!doctype html><title>The article</title>');
export const pageResponse = (html = PAGE) => new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });

export const pngResponse = (bytes) => new Response(bytes, { headers: { 'content-type': 'image/png' } });
