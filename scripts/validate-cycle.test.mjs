import test from 'node:test';
import assert from 'node:assert/strict';
import { extractGoSlugs, validatePostDocument, validateSocialPayload } from './validate-cycle.mjs';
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
    validArmIds: VALID_ARMS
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
