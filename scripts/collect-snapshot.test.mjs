import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { computeModelDiffs, readFinalSnapshot, resolvePricing } from './collect-snapshot.mjs';

const PEAK = { utc_start: 100, utc_end: 1500, prompt: '0.00000015', completion: '0.0000006' };
const OFF_PEAK = { utc_start: 1500, utc_end: 100, prompt: '0.000000075', completion: '0.0000003' };
const at = (live) => resolvePricing({ prompt: live.prompt, completion: live.completion, overrides: [OFF_PEAK, PEAK] });

test('a time-of-day schedule gives the same price at any hour', () => {
  assert.deepEqual(at(OFF_PEAK), at(PEAK));
  assert.equal(at(OFF_PEAK).p, 0.15);
  assert.equal(at(OFF_PEAK).c, 0.6);
  assert.deepEqual(computeModelDiffs({ m: at(OFF_PEAK) }, { m: at(PEAK) }).priceChanges, []);
});

test('an older snapshot holding a scheduled rate is not a price change', () => {
  assert.deepEqual(computeModelDiffs({ m: at(PEAK) }, { m: { p: 0.075, c: 0.3 } }).priceChanges, []);
  assert.equal(computeModelDiffs({ m: at(PEAK) }, { m: { p: 0.2, c: 0.9 } }).priceChanges.length, 1);
});

test('prompt-length tiers do not change the base price', () => {
  const tiered = { prompt: '0.000002', completion: '0.00001', overrides: [{ min_prompt_tokens: 272000, prompt: '0.000004' }] };
  assert.deepEqual(resolvePricing(tiered), { p: 2, c: 10, tod: [] });
});

test('only a missing or failed snapshot may be written', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'snapshot-'));
  const file = path.join(dir, 'day.json');
  assert.equal(await readFinalSnapshot(file), null);
  await fs.writeFile(file, JSON.stringify({ openRouter: { ok: false } }));
  assert.equal(await readFinalSnapshot(file), null);
  await fs.writeFile(file, JSON.stringify({ openRouter: { ok: true } }));
  assert.ok(await readFinalSnapshot(file));
  await fs.rm(dir, { recursive: true });
});

test('a weekday schedule with utc_days is recorded in full', () => {
  // OpenRouter's entry for deepseek/deepseek-v4.1-flash-1214 on 2026-12-30, without the cache prices.
  const weekdays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'];
  const low = { prompt: '0.00000015', completion: '0.0000006' };
  const high = { prompt: '0.0000003', completion: '0.0000012' };
  const window = (utc_start, utc_end, rate) => ({ utc_days: weekdays, utc_start, utc_end, ...rate });
  const overrides = [
    { utc_days: ['saturday', 'sunday'], ...low },
    window(0, 100, low),
    window(100, 400, high),
    window(400, 600, low),
    window(600, 1000, high),
    window(1000, 0, low)
  ];
  const offPeak = resolvePricing({ ...low, overrides });
  assert.deepEqual(offPeak, resolvePricing({ ...high, overrides }));
  assert.deepEqual([offPeak.p, offPeak.c, offPeak.tod.length], [0.3, 1.2, 6]);
  assert.deepEqual(offPeak.tod[0], { p: 0.15, c: 0.6, utcDays: ['saturday', 'sunday'] });
  assert.deepEqual(offPeak.tod[2], { p: 0.3, c: 1.2, utcDays: weekdays, utcStart: 100, utcEnd: 400 });
});
