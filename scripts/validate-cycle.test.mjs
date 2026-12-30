import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractGoSlugs,
  findUndisclosedAffiliateLinks,
  validatePostDocument,
  validatePriceFigures,
  validateSocialPayload
} from './validate-cycle.mjs';
import { isLikelyBotRequest } from '../worker/src/index.js';

const SITE_CONFIG = {
  minPostWordCount: 20,
  disclosureKeyword: 'affiliate',
  aiDisclosureKeyword: 'automated'
};

const VALID_TOOLS = new Set(['elevenlabs', 'digitalocean', 'runpod', 'openrouter']);
const VALID_ARMS = new Set(['llm-price-diffs', 'gpu-cloud-value']);

test('extractGoSlugs finds unique tool slugs', () => {
  const text = 'Compare https://x.dev/go/elevenlabs?src=web and https://x.dev/go/runpod?src=devto and /go/elevenlabs';
  assert.deepEqual(extractGoSlugs(text).sort(), ['elevenlabs', 'runpod']);
});

test('validatePostDocument accepts compliant post', () => {
  const content = `---
title: "Daily LLM Price Diff"
slug: "2026-12-28-llm-price-diff"
date: "2026-12-28"
arm: "llm-price-diffs"
summary: "Automated benchmark summary"
tags: "ai,llm,cloud,abotwrotethis"
humanized: "true"
---
This automated benchmark report compares live public token prices across models and infrastructure providers including [RunPod](https://signal-bench-tracker.workers.dev/go/runpod?src=web&post=2026-12-28-llm-price-diff).

Disclosure: This post is produced by an automated pipeline and may contain affiliate links that earn a commission at no extra cost to you.
`;
  const errors = validatePostDocument({
    fileName: '2026-12-28-llm-price-diff.md',
    content,
    siteConfig: SITE_CONFIG,
    validToolSlugs: VALID_TOOLS,
    validArmIds: VALID_ARMS,
    snapshot: { openRouter: { ok: true, priceIndex: {} } }
  });
  assert.deepEqual(errors, []);
});

test('validatePostDocument rejects unregistered tool slugs and missing disclosures', () => {
  const content = `---
title: "Bad Post"
slug: "bad-post"
date: "2026-12-28"
arm: "llm-price-diffs"
summary: "Too short"
tags: "ai"
---
Click https://signal-bench-tracker.workers.dev/go/nonexistent-tool now.
`;
  const errors = validatePostDocument({
    fileName: 'bad.md',
    content,
    siteConfig: SITE_CONFIG,
    validToolSlugs: VALID_TOOLS,
    validArmIds: VALID_ARMS
  });
  assert.ok(errors.some((e) => e.includes('affiliate')));
  assert.ok(errors.some((e) => e.includes('automated')));
  assert.ok(errors.some((e) => e.includes('nonexistent-tool')));
});

test('validateSocialPayload enforces bluesky 300-char limit and tool registry', () => {
  const validErrors = validateSocialPayload({
    fileName: '2026-12-28.json',
    payload: {
      date: '2026-12-28',
      postSlug: '2026-12-28-llm-price-diff',
      bluesky: {
        text: 'Automated daily LLM pricing snapshot is live. Compare top 32k+ context models: https://signal-bench.pages.dev/posts/2026-12-28-llm-price-diff/'
      }
    },
    validToolSlugs: VALID_TOOLS
  });
  assert.deepEqual(validErrors, []);

  const invalidErrors = validateSocialPayload({
    fileName: 'bad-social.json',
    payload: {
      date: '2026-12-28',
      postSlug: 'p1',
      bluesky: {
        text: 'a'.repeat(305)
      }
    },
    validToolSlugs: VALID_TOOLS
  });
  assert.ok(invalidErrors.some((e) => e.includes('300 characters')));
});

test('isLikelyBotRequest filters crawlers, HEAD, and prefetch requests while allowing browsers', () => {
  const browserReq = new Request('https://example.com/go/elevenlabs', {
    method: 'GET',
    headers: {
      'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    }
  });
  const headReq = new Request('https://example.com/go/elevenlabs', {
    method: 'HEAD',
    headers: {
      'user-agent': 'Mozilla/5.0 Chrome/131.0.0.0',
      accept: 'text/html'
    }
  });
  const botReq = new Request('https://example.com/go/elevenlabs', {
    method: 'GET',
    headers: {
      'user-agent': 'Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)',
      accept: 'text/html'
    }
  });
  const curlReq = new Request('https://example.com/go/elevenlabs', {
    method: 'GET',
    headers: {
      'user-agent': 'curl/8.7.1',
      accept: '*/*'
    }
  });
  assert.equal(isLikelyBotRequest(browserReq), false);
  assert.equal(isLikelyBotRequest(headReq), true);
  assert.equal(isLikelyBotRequest(botReq), true);
  assert.equal(isLikelyBotRequest(curlReq), true);
});

const TOOLS = {
  elevenlabs: { name: 'ElevenLabs', affiliateUrl: 'https://try.elevenlabs.io/abc' },
  runpod: { name: 'RunPod', affiliateUrl: '' }
};
const EL_LINK = '[ElevenLabs](https://t.dev/go/elevenlabs?src=web&post=p)';
const EL_DISCLOSURE = '(we are an independent affiliate of ElevenLabs and may receive compensation for referrals)';

test('every affiliate link needs its own adjacent disclosure', () => {
  const check = (text) => findUndisclosedAffiliateLinks(text, TOOLS).length;
  assert.equal(check(`Try ${EL_LINK} ${EL_DISCLOSURE} today.`), 0);
  assert.equal(check('Try [RunPod](https://t.dev/go/runpod?src=web).'), 0);
  assert.equal(check(`Try ${EL_LINK} today.\n\nFooter ${EL_DISCLOSURE}`), 1);
  assert.equal(check(`${EL_LINK} ${EL_DISCLOSURE} and again ${EL_LINK}.`), 1);
  assert.equal(check('Raw https://try.elevenlabs.io/abc link'), 1);
  assert.equal(check('Bare https://t.dev/go/elevenlabs link'), 1);
});

const snap = (priceIndex) => ({ openRouter: { ok: true, priceIndex } });
const figureErrors = (body, fields = {}) =>
  validatePriceFigures({
    fields,
    body,
    snapshot: snap({ 'a/x': { p: 0.02, c: 0.15 }, 'a/y': { p: 1, c: 5 } }),
    previousSnapshot: snap({ 'a/x': { p: 0.06, c: 0.36 }, 'a/y': { p: 1, c: 5 } })
  });
const table = (row) =>
  `| Model | Prompt / 1M (Prev -> Now) | Completion / 1M | Combined Diff | Cost (20M in + 2M out) |\n| :--- | ---: | ---: | ---: | ---: |\n${row}`;

test('price figures matching the snapshots pass', () => {
  const body = `${table('| `a/x` | $0.0600 -> $0.0200 | $0.1500 | -59.52% | $0.70 |')}\n\nNow \`a/x\` is $0.02 / $0.15, so the job costs $0.70 instead of $1.92.`;
  assert.deepEqual(figureErrors(body, { title: 'Down to $0.70' }), []);
});

test('wrong price figures fail wherever they appear', () => {
  assert.equal(figureErrors(table('| `a/x` | $0.0600 -> $0.0300 | $0.1500 | -59.52% | $0.70 |')).length, 1);
  assert.equal(figureErrors(table('| `a/x` | $0.0600 -> $0.0200 | $0.1500 | -50.00% | $0.70 |')).length, 1);
  assert.equal(figureErrors(table('| `a/x` | $0.0600 -> $0.0200 | $0.1500 | -59.52% | $0.90 |')).length, 1);
  assert.equal(figureErrors(table('| `a/gone` | $0.0600 -> $0.0200 | $0.1500 | -59.52% | $0.70 |')).length, 1);
  assert.equal(figureErrors('`a/x` costs $1 per 1M.').length, 1);
  assert.equal(figureErrors('GPUs rent for $2.49 an hour.').length, 1);
  assert.equal(figureErrors('No figures here.', { title: 'Now $9' }).length, 1);
});
