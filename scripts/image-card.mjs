// Price cards for social posts, drawn from a day's snapshot. A card spec names models and wording but
// never a price or an hour: those always come from the price index.
//
//   { "card": "price-by-hour", "model": "vendor/id", "label": "Model Name", "note": "..." }
//   { "card": "price-bars", "models": [{ "id": "vendor/id", "label": "Model Name" }], "headline": "...", "note": "..." }
//   { "card": "price-bars", "models": [one model], "compare": true, ... }   yesterday against today
import { Canvas, hexToRgb, measureText, roundedPolygon, roundedRect, spark } from './canvas.mjs';
import { encodePng } from './png.mjs';
import { checkPrices, modelsNamedIn, rateAt } from './social-rules.mjs';

const ORANGE = '#e46443';
const CREAM = '#fbf0dc';
const NAVY = '#232e53';
const GREEN = '#146f5c';

// social: Threads and Bluesky (4:5). cover: DEV.to and link previews. DEV.to crops covers to
// 1000 x 420, so all text on the cover stays inside the middle band that survives the crop.
export const VARIANTS = {
  social: { width: 1080, height: 1350, safe: { x0: 90, y0: 60, x1: 990, y1: 1300 } },
  cover: { width: 1200, height: 630, safe: { x0: 90, y0: 64, x1: 1130, y1: 566 } }
};
// Text must stay at least this tall when the image fills a 390 px wide phone screen.
const PHONE_WIDTH = 390;
const MIN_PHONE_TEXT = 10;
const MIN_CONTRAST = 4.5;

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const SHORT = DAYS.map((day) => day[0].toUpperCase() + day.slice(1, 3));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const pad = (n) => String(n).padStart(2, '0');
export function money(value) {
  const digits = String(Number(value.toFixed(6)));
  const decimals = digits.split('.')[1]?.length || 0;
  return `$${decimals < 2 ? value.toFixed(2) : digits}`;
}
const pair = (rate) => `${money(rate.p)} / ${money(rate.c)}`;
const utcStamp = (iso) => {
  const at = new Date(iso);
  return `${MONTHS[at.getUTCMonth()]} ${at.getUTCDate()}, ${at.getUTCFullYear()}, ${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())} UTC`;
};

function clock(hour) {
  const h = hour % 24;
  return [String(h % 12 || 12), h < 12 ? 'a.m.' : 'p.m.'];
}
export function easternRange([start, end]) {
  const [a, aHalf] = clock(start);
  const [b, bHalf] = clock(end);
  return aHalf === bHalf ? `${a}-${b} ${bHalf}` : `${a} ${aHalf}-${b} ${bHalf}`;
}
const utcRange = ([start, end]) => `${pad(start)}:00-${pad(end % 24)}:00`;

function rangesOf(hours) {
  const ranges = [];
  hours.forEach((on, hour) => {
    if (!on) return;
    if (ranges.at(-1)?.[1] === hour) ranges.at(-1)[1] = hour + 1;
    else ranges.push([hour, hour + 1]);
  });
  return ranges;
}

// [1, 2, 3, 4, 5] is "Mon-Fri". A run may wrap around the weekend.
export function dayNames(days) {
  if (days.length === 7) return 'Daily';
  const has = new Set(days);
  const runs = days
    .filter((day) => !has.has((day + 6) % 7))
    .map((day) => {
      let last = day;
      while (has.has((last + 1) % 7)) last = (last + 1) % 7;
      return day === last ? SHORT[day] : `${SHORT[day]}-${SHORT[last]}`;
    });
  return runs.join(', ');
}

// Groups days that share the same hours: [{ days, ranges }].
function groupDays(week) {
  const groups = new Map();
  week.forEach((hours, day) => {
    const ranges = rangesOf(hours);
    if (ranges.length === 0) return;
    const key = JSON.stringify(ranges);
    groups.set(key, { days: [...(groups.get(key)?.days || []), day], ranges });
  });
  return [...groups.values()];
}

function easternOffset(iso) {
  const at = new Date(iso);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', day: 'numeric', hour: 'numeric', timeZoneName: 'short' })
      .formatToParts(at)
      .map((part) => [part.type, part.value])
  );
  const hours = (Number(parts.day) === at.getUTCDate() ? 0 : -24) + Number(parts.hour) - at.getUTCHours();
  return { hours, name: parts.timeZoneName };
}

function hourlyFacts({ spec, index, observedAt }) {
  const entry = index[spec.model];
  if (!entry) throw new Error(`${spec.model} is not in the price index`);
  if (!entry.tod?.length) throw new Error(`${spec.model} has no time-of-day prices: use the price-bars card`);
  const slots = [];
  for (const day of DAYS) {
    for (let hour = 0; hour < 24; hour += 1) {
      const rates = [0, 15, 30, 45].map((minute) => rateAt(entry, day, hour * 60 + minute));
      if (rates.some((rate) => !rate || rate.p !== rates[0]?.p || rate.c !== rates[0]?.c)) {
        throw new Error(`the schedule of ${spec.model} is not a full set of whole hours`);
      }
      slots.push(rates[0]);
    }
  }
  const distinct = [...new Map(slots.map((rate) => [pair(rate), { p: rate.p, c: rate.c }])).values()].sort((a, b) => b.p + b.c - a.p - a.c);
  if (distinct.length !== 2) throw new Error(`${spec.model} has ${distinct.length} different rates, this card shows 2`);
  const [peak, offPeak] = distinct;
  const ratio = peak.p / offPeak.p;
  if (Math.abs(ratio - peak.c / offPeak.c) > 1e-6) throw new Error('input and output do not change by the same ratio: one bar cannot show both');
  const isPeak = slots.map((rate) => rate.p === peak.p);
  const zone = easternOffset(observedAt);
  const weekOf = (shift) => DAYS.map((_, day) => Array.from({ length: 24 }, (__, hour) => isPeak[(((day * 24 + hour - shift) % 168) + 168) % 168]));
  const eastern = weekOf(zone.hours);

  // The chart shows the pattern most US workdays have.
  const patterns = new Map();
  for (const day of [1, 2, 3, 4, 5]) {
    const key = JSON.stringify(eastern[day]);
    patterns.set(key, [...(patterns.get(key) || []), day]);
  }
  const shownDays = [...patterns.values()].sort((a, b) => b.length - a.length)[0];

  // Eastern hours read better per window: "Mon-Fri 1-5 a.m., Sun-Thu 8-11 p.m."
  const windows = new Map();
  eastern.forEach((hours, day) => {
    for (const range of rangesOf(hours)) {
      const key = JSON.stringify(range);
      windows.set(key, { range, days: [...(windows.get(key)?.days || []), day] });
    }
  });
  return {
    peak,
    offPeak,
    ratio: Number(ratio.toFixed(2)),
    zone: zone.name,
    shown: eastern[shownDays[0]],
    shownDays: dayNames(shownDays),
    easternPeaks: [...windows.values()].sort((a, b) => a.range[0] - b.range[0]).map(({ range, days }) => `${dayNames(days)} ${easternRange(range)}`),
    utcPeaks: groupDays(weekOf(0)).map(({ days, ranges }) => ({ days: dayNames(days), ranges: ranges.map(utcRange) }))
  };
}

function barFacts({ spec, index, previousIndex, observedAt, previousObservedAt }) {
  const { models = [], compare = false } = spec;
  if (models.length < 1 || models.length > 4 || (compare && models.length !== 1) || (!compare && models.length < 2)) {
    throw new Error('price-bars needs 2 to 4 models, or exactly 1 with "compare": true');
  }
  const rate = (from, id) => {
    const entry = from?.[id];
    if (!entry) throw new Error(`${id} is not in the price index`);
    if (entry.tod?.length) throw new Error(`${id} has time-of-day prices: use the price-by-hour card`);
    if (!(entry.p > 0)) throw new Error(`${id} has no input price to draw`);
    return { p: entry.p, c: entry.c };
  };
  if (!compare) return { rows: models.map(({ id, label }) => ({ label, ...rate(index, id) })) };
  const day = (iso) => utcStamp(iso).split(',')[0];
  return {
    rows: [
      { label: day(previousObservedAt), ...rate(previousIndex, models[0].id) },
      { label: day(observedAt), ...rate(index, models[0].id), current: true }
    ]
  };
}

export const modelIds = (spec) => (spec.card === 'price-by-hour' ? [spec.model] : (spec.models || []).map(({ id }) => id));

// Everything on the card that comes from prices. Two price indexes with equal facts give the same card.
export function cardFacts({ spec, snapshot, previousSnapshot, index = snapshot.openRouter.priceIndex }) {
  const input = {
    spec,
    index,
    previousIndex: previousSnapshot?.openRouter?.priceIndex,
    observedAt: snapshot.collectedAt,
    previousObservedAt: previousSnapshot?.collectedAt
  };
  if (spec.card === 'price-by-hour') return hourlyFacts(input);
  if (spec.card === 'price-bars') return barFacts(input);
  throw new Error(`unknown card "${spec.card}"`);
}

function wordingOf(spec) {
  const labels = spec.card === 'price-by-hour' ? [[spec.model, spec.label]] : (spec.models || []).map(({ id, label }) => [id, label]);
  for (const [id, label] of labels) {
    if (typeof label !== 'string' || !modelsNamedIn(label, [id]).has(id.split(':')[0])) throw new Error(`label "${label}" is not the full name of ${id}`);
    const variant = id.split(':')[1];
    if (variant && !label.toLowerCase().includes(variant)) throw new Error(`label "${label}" must say "${variant}"`);
  }
  if (spec.note !== undefined && (typeof spec.note !== 'string' || /[\d$%]/.test(spec.note))) {
    throw new Error('note must be text without numbers');
  }
  if (spec.card === 'price-bars' && (typeof spec.headline !== 'string' || !spec.headline.trim())) {
    throw new Error('price-bars needs a headline');
  }
}

class Card {
  constructor(variant) {
    Object.assign(this, VARIANTS[variant]);
    this.canvas = new Canvas(this.width, this.height, ORANGE);
    this.texts = [];
  }

  // Text is only queued here, so every shape is on the canvas when contrast is measured.
  text(text, { x, y, size, weight = 'medium', color = NAVY, align = 'left', role = 'text' }) {
    const width = measureText(text, { size, weight });
    const left = align === 'right' ? x - width : align === 'center' ? x - width / 2 : x;
    this.texts.push({ text, x: left, y, size, weight, color, role, box: { x0: left, y0: y - size * 0.76, x1: left + width, y1: y + size * 0.22 } });
  }

  // Splits text into lines that fit.
  wrapped(text, { width, lineHeight, y, ...style }) {
    const lines = [];
    for (const word of text.split(' ')) {
      const longer = lines.length > 0 ? `${lines.at(-1)} ${word}` : word;
      if (lines.length > 0 && measureText(longer, { size: style.size, weight: style.weight || 'medium' }) <= width) lines[lines.length - 1] = longer;
      else lines.push(word);
    }
    lines.forEach((line, i) => this.text(line, { ...style, y: y + i * lineHeight }));
    return y + (lines.length - 1) * lineHeight;
  }

  finish() {
    const problems = checkLayout(this);
    for (const { text, ...style } of this.texts) this.canvas.text(text, style);
    return problems;
  }
}

const luminance = (rgb) => {
  const [r, g, b] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

// Runs before the text is drawn, on the pixels the text will cover.
export function checkLayout({ canvas, texts, width, safe }) {
  const errors = [];
  const minSize = (MIN_PHONE_TEXT * width) / PHONE_WIDTH;
  texts.forEach(({ text, size, color, box }, i) => {
    if (size < minSize) errors.push(`"${text}" is too small for a phone (${size}, minimum ${minSize.toFixed(1)})`);
    if (box.x0 < safe.x0 || box.y0 < safe.y0 || box.x1 > safe.x1 || box.y1 > safe.y1) errors.push(`"${text}" does not fit`);
    const lowest = Math.min(...canvas.colorsIn(box).map((background) => contrast(hexToRgb(color), background)));
    if (lowest < MIN_CONTRAST) errors.push(`"${text}" has too little contrast (${lowest.toFixed(1)}, minimum ${MIN_CONTRAST})`);
    for (const other of texts.slice(i + 1)) {
      if (box.x0 < other.box.x1 && other.box.x0 < box.x1 && box.y0 < other.box.y1 && other.box.y0 < box.y1) {
        errors.push(`"${text}" overlaps "${other.text}"`);
      }
    }
  });
  return errors;
}

function drawTag(card, variant) {
  if (variant === 'social') {
    card.canvas.fill([roundedPolygon([[50, 210], [260, 40], [820, 40], [1030, 210], [1030, 1315], [50, 1315]], 34)], CREAM);
    card.canvas.fill([spark(540, 118, 46)], ORANGE);
  } else {
    card.canvas.fill([roundedPolygon([[170, 24], [1165, 24], [1165, 606], [170, 606], [35, 460], [35, 170]], 28)], CREAM);
    card.canvas.fill([spark(112, 315, 40)], ORANGE);
  }
}

function footer(card, variant, observedAt) {
  const [x0, x1, y, size] = variant === 'social' ? [110, 970, 1278, 29] : [175, 1115, 558, 31];
  card.text('@pinemarlo', { x: x0, y, size, weight: 'semibold', color: GREEN });
  card.text(`Source: OpenRouter, ${utcStamp(observedAt)}`, { x: x1, y, size, align: 'right' });
}

// Bars start at zero, so their heights have the same ratio as the prices.
function drawHours(card, { facts, x0, x1, top, base }) {
  const step = (x1 - x0) / 24;
  facts.shown.forEach((isPeak, hour) => {
    const height = ((isPeak ? facts.peak.p : facts.offPeak.p) / facts.peak.p) * (base - top);
    card.canvas.fill([roundedRect(x0 + hour * step + step * 0.09, base - height, step * 0.82, height, step * 0.2)], isPeak ? NAVY : GREEN);
  });
  card.canvas.fill([roundedRect(x0, base + 4, x1 - x0, 4, 2)], NAVY);
}

function drawByHour(card, variant, { spec, facts, observedAt }) {
  const social = variant === 'social';
  const [x0, x1, top, base] = social ? [110, 970, 710, 985] : [640, 1115, 158, 352];
  drawHours(card, { facts, x0, x1, top, base });
  const step = (x1 - x0) / 24;
  const size = social ? { hours: 34, price: 42, axis: 29 } : { hours: 31, price: 31, axis: 31 };
  const rise = social ? 50 : 37;

  for (const [start, end] of rangesOf(facts.shown)) {
    const width = measureText(pair(facts.peak), { size: size.price, weight: 'bold' });
    const x = Math.min(x0 + start * step, x1 - width);
    card.text(easternRange([start, end]), { x, y: top - 18 - rise, size: size.hours, weight: 'semibold' });
    card.text(pair(facts.peak), { x, y: top - 18, size: size.price, weight: 'bold' });
  }
  const longest = rangesOf(facts.shown.map((on) => !on)).sort((a, b) => b[1] - b[0] - (a[1] - a[0]))[0];
  const middle = x0 + ((longest[0] + longest[1]) / 2) * step;
  const offTop = base - (facts.offPeak.p / facts.peak.p) * (base - top);
  card.text('Off-peak', { x: middle, y: offTop - 18 - rise, size: size.hours, weight: 'semibold', color: GREEN, align: 'center' });
  card.text(pair(facts.offPeak), { x: middle, y: offTop - 18, size: size.price, weight: 'bold', color: GREEN, align: 'center' });

  const ticks = social ? [[0, '12 a.m.'], [6, '6 a.m.'], [12, 'noon'], [18, '6 p.m.'], [24, '12 a.m.']] : [[0, '12 a.m.'], [12, 'noon'], [24, '12 a.m.']];
  for (const [hour, text] of ticks) {
    const align = hour === 0 ? 'left' : hour === 24 ? 'right' : 'center';
    card.text(text, { x: x0 + hour * step, y: base + (social ? 42 : 40), size: size.axis, align, role: 'axis' });
  }

  const headline = headlineOf(spec, facts);
  const eastern = `Peak (${facts.zone}): ${facts.easternPeaks.join(', ')}`;
  const utc = `Peak (UTC): ${facts.utcPeaks.map(({ days, ranges }) => `${days} ${ranges.join(', ')}`).join('; ')}`;
  const shown = `Chart: ${facts.shownDays}, US Eastern time (${facts.zone})`;
  if (social) {
    card.text(spec.label, { x: 110, y: 256, size: 48, weight: 'semibold', color: GREEN });
    card.wrapped(headline, { x: 110, y: 358, width: 860, lineHeight: 92, size: 80, weight: 'bold' });
    card.text('OpenRouter list price, USD per 1M tokens', { x: 110, y: 522, size: 35 });
    card.text('input / output', { x: 110, y: 568, size: 35 });
    card.text(shown, { x: 110, y: 1082, size: 32, weight: 'semibold' });
    card.text(eastern, { x: 110, y: 1126, size: 30 });
    card.text(utc, { x: 110, y: 1168, size: 30 });
    if (spec.note) card.text(spec.note, { x: 110, y: 1222, size: 34, weight: 'semibold', color: GREEN });
  } else {
    card.text(spec.label, { x: 175, y: 98, size: 33, weight: 'semibold', color: GREEN });
    card.wrapped(headline, { x: 175, y: 162, width: 440, lineHeight: 51, size: 49, weight: 'bold' });
    card.text('OpenRouter list price, USD', { x: 175, y: 306, size: 31 });
    card.text('per 1M tokens, input / output', { x: 175, y: 344, size: 31 });
    if (spec.note) card.wrapped(spec.note, { x: 175, y: 392, width: 440, lineHeight: 38, size: 31, weight: 'semibold', color: GREEN });
    card.text(`${facts.shownDays}, US Eastern (${facts.zone})`, { x: 640, y: 436, size: 31, weight: 'semibold' });
    card.text(eastern, { x: 175, y: 478, size: 31 });
    card.text(utc, { x: 175, y: 516, size: 31 });
  }
  footer(card, variant, observedAt);
}

function drawBars(card, variant, { spec, facts, observedAt }) {
  const social = variant === 'social';
  const { rows } = facts;
  const largest = Math.max(...rows.map((row) => row.p));
  const [x0, x1] = social ? [110, 970] : [175, 1115];
  const start = social ? 640 : 262;
  const step = ((social ? 1130 : 470) - start) / rows.length;
  const bar = Math.min(social ? 56 : 30, step * 0.45);
  const cheapest = Math.min(...rows.map((row) => row.p));
  rows.forEach((row, i) => {
    const y = start + i * step;
    const color = row.p === cheapest ? GREEN : NAVY;
    const width = (row.p / largest) * (x1 - x0);
    card.canvas.fill([roundedRect(x0, y + 14, width, bar, Math.min(14, width / 2))], color);
    card.text(row.label, { x: x0, y, size: social ? 36 : 31, weight: 'semibold', color });
    card.text(pair(row), { x: x1, y, size: social ? 40 : 31, weight: 'bold', color, align: 'right' });
  });
  const subject = spec.compare ? `${spec.models[0].label}, ` : '';
  if (social) {
    card.wrapped(spec.headline, { x: x0, y: 285, width: 860, lineHeight: 76, size: 70, weight: 'bold' });
    card.wrapped(`${subject}OpenRouter list price, USD per 1M tokens, input / output`, { x: x0, y: 520, width: 860, lineHeight: 44, size: 33 });
    card.text('Bar length: input price, from $0', { x: x0, y: 1172, size: 30 });
    if (spec.note) card.text(spec.note, { x: x0, y: 1222, size: 34, weight: 'semibold', color: GREEN });
  } else {
    card.wrapped(spec.headline, { x: x0, y: 112, width: 940, lineHeight: 50, size: 44, weight: 'bold' });
    card.wrapped(`${subject}OpenRouter list price, USD per 1M tokens, input / output. Bars: input, from $0`, { x: x0, y: 186, width: 940, lineHeight: 36, size: 31 });
    if (spec.note) card.text(spec.note, { x: x0, y: 512, size: 31, weight: 'semibold', color: GREEN });
  }
  footer(card, variant, observedAt);
}

function headlineOf(spec, facts) {
  if (spec.card !== 'price-by-hour') return spec.headline;
  return facts.ratio === 2 ? 'List price doubles in peak hours' : `Peak hours list at ${facts.ratio}x the off-peak price`;
}

// The alt text says everything the image says. It uses the same line format as a post, so the price
// rules can check it against the snapshot without looking at how the image was made.
function altText({ spec, facts, observedAt }) {
  const headline = `${headlineOf(spec, facts)}.`;
  const note = spec.note ? ` ${spec.note}` : '';
  const source = `Source: OpenRouter, ${utcStamp(observedAt)}.`;
  if (spec.card === 'price-by-hour') {
    return [
      `${headline} Bar chart by hour: ${spec.label}, OpenRouter list price, USD per 1M tokens, input / output.`,
      ...facts.utcPeaks.map(({ days, ranges }) => `${days} ${ranges.join(' and ')} UTC: ${pair(facts.peak)}`),
      `All other hours: ${pair(facts.offPeak)}`,
      `Peak in ${facts.zone}: ${facts.easternPeaks.join(', ')} (chart: ${facts.shownDays}).${note} ${source}`
    ].join('\n');
  }
  const subject = spec.compare ? `${spec.models[0].label}, ` : '';
  return [
    `${headline} Bar chart: ${subject}OpenRouter list price, USD per 1M tokens, input / output.`,
    ...facts.rows.map((row) => `${spec.compare ? `${spec.models[0].label} on ` : ''}${row.label}: ${pair(row)}`),
    `${note} ${source}`.trim()
  ].join('\n');
}

const FIGURES = /\$[\d.]+|\d{2}:\d{2}|\d{1,2}(?: [ap]\.m\.)?-\d{1,2} [ap]\.m\.|\b[\d.]+x\b|\d+%/g;

// Renders one variant. `errors` lists everything wrong with wording, layout or figures.
export function renderCard({ spec, snapshot, previousSnapshot, variant }) {
  wordingOf(spec);
  const observedAt = snapshot.collectedAt;
  const facts = cardFacts({ spec, snapshot, previousSnapshot });
  const card = new Card(variant);
  drawTag(card, variant);
  (spec.card === 'price-by-hour' ? drawByHour : drawBars)(card, variant, { spec, facts, observedAt });
  const errors = card.finish();

  const alt = altText({ spec, facts, observedAt });
  errors.push(
    ...checkPrices({
      text: alt,
      models: modelIds(spec),
      today: snapshot.openRouter.priceIndex,
      previous: previousSnapshot?.openRouter?.priceIndex || {}
    }).map((error) => `alt text: ${error}`)
  );
  for (const { text, role } of card.texts) {
    for (const [figure] of role === 'axis' ? [] : text.matchAll(FIGURES)) {
      if (figure !== '$0' && !alt.includes(figure)) errors.push(`"${figure}" is on the image but not in the alt text`);
    }
  }
  return { png: encodePng(card.canvas), canvas: card.canvas, width: card.width, height: card.height, alt, facts, errors, texts: card.texts };
}

// Guide figures and wording are drawn only from the post's structured evidence.
export function renderGuideCard({ evidence, variant }) {
  const card = new Card(variant);
  drawTag(card, variant);
  const social = variant === 'social';
  const x = social ? 110 : 175;
  const y = social ? 300 : 97;
  const step = social ? 230 : 115;
  card.text('Voice AI price comparison', { x, y, size: social ? 56 : 42, weight: 'bold' });
  const lines = [];
  evidence.rows.forEach((row, i) => {
    const at = y + (social ? 130 : 70) + i * step;
    const label = `${row.provider} ${row.product} (${row.kind})`;
    const price = `${row.amount} ${row.unit} ${row.cadence}`;
    const details = `${row.allowance}; ${row.conditions}`;
    card.text(label, { x, y: at, size: social ? 38 : 31, weight: 'semibold', color: GREEN });
    card.text(price, { x, y: at + (social ? 52 : 42), size: social ? 36 : 31 });
    card.text(details, { x, y: at + (social ? 102 : 80), size: social ? 32 : 31 });
    lines.push(`${label}: ${price}. Allowance and conditions: ${details}. Commercial use: ${row.commercialUse}. Source: ${row.source.url}.${row.rightsSource ? ` Use terms: ${row.rightsSource.url}.` : ''}`);
  });
  card.text('See guide for terms and workload', { x, y: social ? 1185 : 510, size: social ? 32 : 31 });
  const earliest = evidence.rows.flatMap((row) => [row.source, row.rightsSource].filter(Boolean).map((source) => source.fetchedAt.slice(0, 10))).sort()[0];
  card.text(`Sources checked ${earliest} UTC or later`, { x, y: social ? 1245 : 555, size: social ? 30 : 31 });
  const errors = card.finish();
  return { png: encodePng(card.canvas), canvas: card.canvas, width: card.width, height: card.height, alt: `Voice AI price comparison.\n${lines.join('\n')}\nSee guide for terms and workload. Sources checked ${earliest} UTC or later.`, errors, texts: card.texts };
}
