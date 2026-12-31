import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { Canvas, measureText } from './canvas.mjs';
import { cardFacts, checkLayout, contrast, dayNames, easternRange, money, renderCard, VARIANTS } from './image-card.mjs';
import { compress, encodePng, readPngHeader } from './png.mjs';
import { checkImageLive } from './social-image.mjs';

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'];
const [LOW, HIGH] = [{ p: 0.2, c: 0.8 }, { p: 0.4, c: 1.6 }];
const window = (utcStart, utcEnd, rate) => ({ ...rate, utcDays: WEEKDAYS, utcStart, utcEnd });
const SCHEDULED = {
  ...HIGH,
  tod: [{ ...LOW, utcDays: ['saturday', 'sunday'] }, window(0, 100, LOW), window(100, 400, HIGH), window(400, 600, LOW), window(600, 1000, HIGH), window(1000, 0, LOW)]
};
const snapshot = (priceIndex, collectedAt = '2026-12-31T03:42:06.004Z') => ({ collectedAt, openRouter: { ok: true, priceIndex } });
const HOURS = { card: 'price-by-hour', model: 'acme/swift-2', label: 'Swift 2', note: 'Other providers may charge less.' };
const BARS = { card: 'price-bars', models: [{ id: 'acme/nova-3', label: 'Nova 3' }, { id: 'acme/orbit-4', label: 'Orbit 4' }], headline: 'Nova 3 costs half as much' };
const INDEX = { 'acme/swift-2': SCHEDULED, 'acme/nova-3': { p: 0.1, c: 0.5 }, 'acme/orbit-4': { p: 0.2, c: 1 } };
const render = (spec, variant = 'social', index = INDEX, collectedAt) => renderCard({ spec, snapshot: snapshot(index, collectedAt), variant });

test('the PNG writer is valid and repeats itself', () => {
  const noise = Buffer.from(Array.from({ length: 70_000 }, (_, i) => (i * i * 31 + (i >> 3)) & 255));
  for (const data of [Buffer.alloc(0), Buffer.from('a'), Buffer.alloc(100_000, 7), noise]) {
    assert.ok(inflateSync(compress(data)).equals(data));
  }
  const png = encodePng(new Canvas(20, 10, '#102030'));
  assert.deepEqual(readPngHeader(png), { width: 20, height: 10, bitDepth: 8, colorType: 2 });
});

// If this fails on one machine only, images built there would be refused elsewhere.
test('the same input gives the same bytes on every machine', () => {
  const hash = (spec, variant) => createHash('sha256').update(render(spec, variant).png).digest('hex').slice(0, 16);
  assert.deepEqual(
    [hash(HOURS, 'social'), hash(HOURS, 'cover'), hash(BARS, 'social'), hash(BARS, 'cover')],
    ['d0ee349f6e4c66e9', '1926d70a35c2cb0e', 'f1b69bac274557e2', 'bc5969376c67732b']
  );
});

test('every card fits, reads well and has a full alt text', () => {
  for (const spec of [HOURS, BARS]) {
    for (const variant of Object.keys(VARIANTS)) assert.deepEqual(render(spec, variant).errors, []);
  }
});

test('hours are converted from UTC to US Eastern, including the day', () => {
  const winter = cardFacts({ spec: HOURS, snapshot: snapshot(INDEX) });
  assert.equal(winter.zone, 'EST');
  assert.deepEqual(winter.easternPeaks, ['Mon-Fri 1-5 a.m.', 'Sun-Thu 8-11 p.m.']);
  assert.deepEqual(winter.utcPeaks, [{ days: 'Mon-Fri', ranges: ['01:00-04:00', '06:00-10:00'] }]);
  assert.equal(winter.shownDays, 'Mon-Thu');
  assert.deepEqual(winter.shown.flatMap((on, hour) => (on ? [hour] : [])), [1, 2, 3, 4, 20, 21, 22]);
  const summer = cardFacts({ spec: HOURS, snapshot: snapshot(INDEX, '2027-07-01T03:42:00.000Z') });
  assert.equal(summer.zone, 'EDT');
  assert.deepEqual(summer.easternPeaks, ['Mon-Fri 2-6 a.m.', 'Sun-Thu 9 p.m.-12 a.m.']);
  assert.equal(easternRange([10, 20]), '10 a.m.-8 p.m.');
  assert.equal(dayNames([0, 1, 5, 6]), 'Fri-Mon');
  assert.deepEqual([money(0.3), money(0.075), money(1.2), money(2)], ['$0.30', '$0.075', '$1.20', '$2.00']);
});

test('bars start at zero and keep the ratio of the prices', () => {
  const { canvas } = render(HOURS);
  // The longest unbroken run of the color in one column, so text above the bar does not count.
  const rowsOf = (x, color) => {
    let [run, longest] = [0, 0];
    for (let y = 0; y < canvas.height; y++) {
      const at = (y * canvas.width + x) * 3;
      run = color.every((c, i) => canvas.rgb[at + i] === c) ? run + 1 : 0;
      longest = Math.max(longest, run);
    }
    return longest;
  };
  const step = 860 / 24;
  const peak = rowsOf(Math.round(110 + 2.5 * step), [0x23, 0x2e, 0x53]);
  const offPeak = rowsOf(Math.round(110 + 6.5 * step), [0x14, 0x6f, 0x5c]);
  assert.ok(Math.abs(peak / offPeak - 2) < 0.03, `${peak} / ${offPeak}`);
});

test('wrong wording and prices the card cannot show are refused', () => {
  const refuse = (spec, reason, index) => assert.throws(() => render(spec, 'social', index), reason);
  refuse({ ...HOURS, label: 'Swift' }, /not the full name/);
  refuse({ ...HOURS, note: 'Others charge $0.10.' }, /without numbers/);
  refuse({ ...HOURS, model: 'acme/nova-3', label: 'Nova 3' }, /no time-of-day prices/);
  refuse({ ...BARS, models: [BARS.models[0], { id: 'acme/swift-2', label: 'Swift 2' }] }, /use the price-by-hour card/);
  refuse({ ...BARS, models: [BARS.models[0]] }, /needs 2 to 4 models/);
  refuse({ card: 'photo' }, /unknown card/);
  refuse(HOURS, /same ratio/, { 'acme/swift-2': { ...SCHEDULED, tod: SCHEDULED.tod.map((o) => (o.p === 0.4 ? { ...o, c: 0.8 } : o)) } });
  assert.match(render({ ...BARS, headline: 'Nova 3 costs 90% less' }).errors[0], /90%/);
  assert.match(render({ ...BARS, headline: 'Nova 3 costs $0.09' }).errors[0], /\$0\.09/);
  assert.ok(render({ ...BARS, headline: 'A very long headline '.repeat(12) }).errors.length > 0);
});

test('the layout check finds small, faint, overlapping and cut off text', () => {
  const canvas = new Canvas(1080, 1350, '#fbf0dc');
  const problems = (...items) =>
    checkLayout({
      canvas,
      width: 1080,
      safe: VARIANTS.social.safe,
      texts: items.map(({ text = 'Text', x = 200, y = 400, size = 40, color = '#232e53' }) => {
        const width = measureText(text, { size, weight: 'medium' });
        return { text, size, color, box: { x0: x, y0: y - size * 0.76, x1: x + width, y1: y + size * 0.22 } };
      })
    });
  assert.deepEqual(problems({}, { y: 500 }), []);
  assert.match(problems({ size: 20 })[0], /too small/);
  assert.match(problems({ color: '#e46443' })[0], /contrast/);
  assert.match(problems({}, { y: 410 })[0], /overlaps/);
  assert.match(problems({ x: 960 })[0], /does not fit/);
  assert.equal(Math.round(contrast([0, 0, 0], [255, 255, 255])), 21);
});

test('a live price or hour that differs from the image is found', () => {
  const live = (entry) =>
    checkImageLive({
      key: 'k',
      date: '2026-12-31',
      images: { k: { spec: HOURS } },
      snapshots: { '2026-12-31': snapshot(INDEX) },
      liveIndex: { 'acme/swift-2': entry }
    });
  assert.deepEqual(live(structuredClone(SCHEDULED)), []);
  assert.equal(live({ ...SCHEDULED, tod: SCHEDULED.tod.map((o) => (o.utcStart === 100 ? { ...o, utcEnd: 300 } : o.utcStart === 400 ? { ...o, utcStart: 300 } : o)) }).length, 1);
  assert.equal(live({ p: 0.2, c: 0.8 }).length, 1);
  assert.equal(live(undefined).length, 1);
});
