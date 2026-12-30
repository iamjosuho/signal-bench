// Layer A of the social gate: deterministic checks on the text of one Threads or Bluesky post.
// Sources and evidence levels for each rule: docs/social-post-rules.md
// `errors` block a post. `warnings` are style advice with weaker evidence and never block.

export const CHANNELS = ['threads', 'bluesky'];
const LIMITS = {
  // Threads counts emoji by their UTF-8 bytes and does not say how it counts other non-ASCII
  // characters, so every character is counted in bytes. That can only be stricter.
  threads: { max: 500, unit: 'characters, counted as UTF-8 bytes', measure: (text) => Buffer.byteLength(text, 'utf8'), links: 5 },
  bluesky: { max: 300, unit: 'characters', measure: (text) => text.length, links: Infinity }
};
export const NEAR_DUPLICATE = { fail: 0.5, warn: 0.3 };

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'];
const WEEKEND = ['saturday', 'sunday'];
const EPSILON = 1e-9;

// Words that are common in English and rare in other Latin-script languages.
const ENGLISH_WORDS = new Set(
  'the and of to from with for is are was were at by its it this that than when while now up under between on if can you your all any not has have does did what which how costs price same'.split(' ')
);

// Explicit requests for a reaction. A real question is not bait.
const BAIT_PATTERNS = [
  /\b(?:like|repost|share|quote|comment|reply|follow)\b[^.!?\n]{0,30}\bif you\b/i,
  /\b(?:tag|mention)\s+(?:a|your|someone|somebody|\d+)\b/i,
  /\b(?:comment|reply|type|drop|say)\s+(?:["'“‘][^"'”’\n]+["'”’]|[A-Z]{2,}\b|a\s+\S+)[^.!?\n]{0,30}\b(?:below|to get|for (?:the|a|my)|and i(?:'ll| will))\b/i,
  /\b(?:follow|like|repost|share)\s+(?:me|us|this|for more|to get|to see|and)\b/i,
  /\b(?:smash|hit)\s+(?:the\s+)?(?:like|follow)\b/i,
  /\bdouble[- ]tap\b/i,
  /\b(?:agree or disagree|yes or no)\s*\?/i,
  /\blink in (?:the )?(?:bio|comments?|repl(?:y|ies))\b/i
];

const CLICKBAIT_PATTERNS = [
  /\byou won'?t believe\b/i,
  /\bwhat happened next\b/i,
  /\bthis (?:one )?(?:trick|secret|hack)\b/i,
  /\bnobody (?:is talking|talks) about\b/i,
  /\b(?:will|going to) (?:shock|blow your mind)\b/i
];

export const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const withoutUrls = (text) => text.replace(/https?:\/\/\S+/gi, ' ');

export function urlsIn(text) {
  return new Set((text.match(/https?:\/\/[^\s)]+/gi) || []).map((url) => url.replace(/[.,;:!?]+$/, '')));
}

export function normalizeText(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

export function parseWorkload(label) {
  const load = label.match(/([\d.]+)M\s+in\b.*?([\d.]+)M\s+out\b/i);
  return load ? { input: Number(load[1]), output: Number(load[2]) } : null;
}

// Share of three-word sequences two texts have in common. Numbers are masked, so yesterday's
// template with today's prices still counts as the same post.
export function similarity(a, b) {
  const shingles = (text) => {
    const words = (withoutUrls(text).toLowerCase().match(/[\p{L}\p{N}.$%:+-]+/gu) || []).map((word) =>
      /^[$+-]?\d/.test(word) ? '#' : word
    );
    return new Set(words.slice(2).map((_, i) => words.slice(i, i + 3).join(' ')));
  };
  const [left, right] = [shingles(a), shingles(b)];
  if (left.size === 0 || right.size === 0) {
    return normalizeText(a) === normalizeText(b) ? 1 : 0;
  }
  const shared = [...left].filter((item) => right.has(item)).length;
  return shared / (left.size + right.size - shared);
}

export function findNearDuplicate(text, recentTexts) {
  let worst = { score: 0, text: '' };
  for (const other of recentTexts) {
    const score = similarity(text, other);
    if (score > worst.score) {
      worst = { score, text: other };
    }
  }
  return worst;
}

const nameKey = (text) => `-${text.toLowerCase().replace(/[^a-z0-9.]+/g, '-')}-`;
const baseOf = (id) => id.split(':')[0];
const variantOf = (id) => id.split(':')[1] || '';
const tailOf = (id) => baseOf(id).split('/').pop();

// Model ids (without variant) a text names. The longest name wins, so "V4.1 Flash 1214" is not also
// read as "V4.1 Flash", which is a different listing with other prices.
export function modelsNamedIn(text, ids) {
  let key = nameKey(withoutUrls(text));
  const bases = [...new Set(ids.map(baseOf))].sort((a, b) => tailOf(b).length - tailOf(a).length);
  const found = new Set();
  for (const base of bases) {
    const pattern = new RegExp(`(?<![a-z0-9.])${escapeRegExp(nameKey(tailOf(base)).slice(1, -1))}(?![a-z0-9]|\\.\\d)`, 'g');
    if (pattern.test(key)) {
      found.add(base);
      key = key.replace(pattern, '~');
    }
  }
  return found;
}

const ratesOf = (entry) => (entry ? [entry, ...(entry.tod || [])] : []);
const same = (a, b) => Math.abs(a - b) < EPSILON;
const minutes = (hhmm) => Math.floor(hhmm / 100) * 60 + (hhmm % 100);

export function rateAt(entry, day, minute) {
  return (entry.tod || []).find((o) => {
    if (o.utcDays && !o.utcDays.includes(day)) return false;
    if (o.utcStart === undefined && o.utcEnd === undefined) return true;
    const start = minutes(o.utcStart ?? 0);
    const end = minutes(o.utcEnd ?? 0) || 1440;
    return start < end ? minute >= start && minute < end : minute >= start || minute < end;
  });
}

function parseFigures(line) {
  const figures = [];
  const number = (raw) => Number(raw.replace(/,/g, '').replace(/\.$/, ''));
  const decimals = (raw) => (raw.replace(/\.$/, '').split('.')[1] || '').length;
  const rest = line.replace(/\$\s?(\d[\d,]*(?:\.\d+)?)\s*\/\s*\$\s?(\d[\d,]*(?:\.\d+)?)/g, (raw, p, c) => {
    figures.push({ raw, p: number(p), c: number(c) });
    return ' ';
  });
  for (const m of rest.matchAll(/\$\s?(\d[\d,]*(?:\.\d+)?)([kmb]\b)?(?:\s+(input|prompt|output|completion)\b)?/gi)) {
    const key = m[3] ? (/input|prompt/i.test(m[3]) ? 'p' : 'c') : null;
    figures.push({ raw: m[0], value: m[2] ? NaN : number(m[1]), decimals: decimals(m[1]), key });
  }
  return figures;
}

function matches(figure, rate) {
  if (figure.p !== undefined) return same(figure.p, rate.p) && same(figure.c, rate.c);
  if (figure.key) return same(figure.value, rate[figure.key]);
  return same(figure.value, rate.p) || same(figure.value, rate.c);
}

const isWorkloadCost = (figure, rate, workloads) =>
  figure.decimals >= 2 &&
  workloads.some((w) => Math.abs(figure.value - (rate.p * w.input + rate.c * w.output)) <= 0.5 * 10 ** -figure.decimals + EPSILON);

function daysIn(line) {
  if (/\bweekdays?\b|\bmon(?:day)?\s*(?:-|–|to)\s*fri(?:day)?\b/i.test(line)) return WEEKDAYS;
  if (/\bweekends?\b|\bsat(?:urday)?\s*(?:-|–|to|and|\/|&)\s*sun(?:day)?\b/i.test(line)) return WEEKEND;
  return [...WEEKDAYS, ...WEEKEND];
}

const SLOT = 15;
function slotsIn(line) {
  const slots = new Set();
  for (const m of line.matchAll(/(\d{1,2}):(\d{2})\s*(?:-|–|—|to|until)\s*(\d{1,2}):(\d{2})/gi)) {
    const start = Number(m[1]) * 60 + Number(m[2]);
    const end = Number(m[3]) * 60 + Number(m[4]) || 1440;
    for (const day of daysIn(line)) {
      for (let t = 0; t < 1440; t += SLOT) {
        if (start < end ? t >= start && t < end : t >= start || t < end) slots.add(`${day} ${t}`);
      }
    }
  }
  return slots;
}

const OTHER_HOURS = /\b(?:other|rest|otherwise|outside|remaining|else)\b/i;

function checkSchedule({ figure, line, entry, id, statedSlots }) {
  const slots = slotsIn(line);
  if (slots.size === 0 && OTHER_HOURS.test(line) && statedSlots.size > 0) {
    for (const day of [...WEEKDAYS, ...WEEKEND]) {
      for (let t = 0; t < 1440; t += SLOT) {
        if (!statedSlots.has(`${day} ${t}`)) slots.add(`${day} ${t}`);
      }
    }
  }
  if (slots.size === 0) {
    return `${figure.raw} for ${id} depends on the time of day: put its UTC hours on the same line`;
  }
  for (const slot of slots) {
    const [day, t] = slot.split(' ');
    const rate = rateAt(entry, day, Number(t));
    if (!rate || !matches(figure, rate)) {
      const clock = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
      return `${figure.raw} for ${id} does not apply on ${day} at ${clock} UTC`;
    }
  }
  return null;
}

const FRACTION_WORDS = [
  [/\b(?:twice|doubled?|doubles)\b/i, 2],
  [/\b(?:tripled?|triples)\b/i, 3],
  [/\b(?:half|halves|halved)\b/i, 2],
  [/\ba third\b/i, 3],
  [/\ba quarter\b/i, 4]
];

// `today` and `previous` are price indexes: { id: { p, c, tod? } }. The same function runs against the
// day's snapshot in Layer A and against live prices right before publishing.
export function checkPrices({ text, models = [], today, previous = {}, workloads = [], source = 'the snapshot' }) {
  const errors = [];
  const prose = withoutUrls(text);
  const lines = prose.split('\n');
  const allIds = [...new Set([...Object.keys(today), ...Object.keys(previous), ...models])];
  const recognizable = allIds.filter((id) => models.includes(id) || (/\d/.test(tailOf(id)) && tailOf(id).length >= 4));
  const named = modelsNamedIn(prose, recognizable);
  const declaredBases = new Set(models.map(baseOf));

  for (const base of named) {
    if (!declaredBases.has(base)) {
      errors.push(`the text names ${base}, which is not in "models"`);
    }
  }
  for (const id of models) {
    if (!today[id]) {
      errors.push(`${id} is not in ${source}`);
    }
    if (!named.has(baseOf(id))) {
      errors.push(`"models" lists ${id}, but the text does not give its full name (${tailOf(id)})`);
    }
    const variant = variantOf(id);
    if (variant && !new RegExp(`\\b${escapeRegExp(variant)}\\b`, 'i').test(prose)) {
      errors.push(`"models" lists ${id}, but the text does not say "${variant}"`);
    }
  }

  const statedSlots = new Set(lines.flatMap((line) => [...slotsIn(line)]));
  for (const id of models) {
    if (today[id]?.tod?.length && (statedSlots.size === 0 || !/\bUTC\b/.test(prose))) {
      errors.push(`${id} has time-of-day prices: state the hours in UTC`);
    }
  }

  const quoted = [];
  for (const line of lines) {
    const onLine = modelsNamedIn(line, models);
    const candidates = models.filter((id) => {
      if (onLine.size > 0 && !onLine.has(baseOf(id))) return false;
      const variant = variantOf(id);
      const variantsOnLine = models.some((m) => variantOf(m) && new RegExp(`\\b${escapeRegExp(variantOf(m))}\\b`, 'i').test(line));
      if (variant) return new RegExp(`\\b${escapeRegExp(variant)}\\b`, 'i').test(line);
      return !variantsOnLine || onLine.has(id);
    });
    for (const figure of parseFigures(line)) {
      const current = candidates.filter((id) =>
        ratesOf(today[id]).some((rate) => matches(figure, rate) || isWorkloadCost(figure, rate, workloads))
      );
      const old = candidates.filter((id) =>
        ratesOf(previous[id]).some((rate) => matches(figure, rate) || isWorkloadCost(figure, rate, workloads))
      );
      quoted.push({ figure, current, old });
      if (current.length === 0 && old.length === 0) {
        errors.push(`${figure.raw} does not match any listed model in ${source}`);
        continue;
      }
      // One model without a schedule is enough to back the figure.
      const problems = current.map((id) =>
        today[id].tod?.length && ratesOf(today[id]).some((rate) => matches(figure, rate))
          ? checkSchedule({ figure, line, entry: today[id], id, statedSlots })
          : null
      );
      if (problems.length > 0 && problems.every(Boolean)) {
        errors.push(problems[0]);
      }
    }
  }
  for (const { figure, current, old } of quoted) {
    const updated = old.some((id) => quoted.some((q) => q.figure !== figure && q.current.includes(id)));
    if (current.length === 0 && old.length > 0 && !updated) {
      errors.push(`${figure.raw} is an old price of ${old[0]}: it no longer matches ${source}`);
    }
  }

  const rates = models.flatMap((id) => [...ratesOf(today[id]), ...ratesOf(previous[id])]);
  const ratios = [];
  for (const a of rates) {
    for (const b of rates) {
      for (const [x, y] of [[a.p, b.p], [a.c, b.c], [a.p + a.c, b.p + b.c]]) {
        if (y > 0 && x > 0) ratios.push(x / y);
      }
    }
  }
  for (const m of prose.matchAll(/(\d[\d,]*(?:\.(\d+))?)\s?%/g)) {
    const value = Number(m[1].replace(/,/g, ''));
    const tolerance = 0.5 * 10 ** -(m[2]?.length || 0) + EPSILON;
    if (!ratios.some((ratio) => Math.abs(Math.abs(ratio - 1) * 100 - value) <= tolerance)) {
      errors.push(`${m[0]} is not a price difference between the listed models in ${source}`);
    }
  }
  if (models.length > 0) {
    const multiples = [
      ...[...prose.matchAll(/\b(\d[\d,]*(?:\.\d+)?)x\b/gi)].map((m) => [m[0], Number(m[1].replace(/,/g, ''))]),
      ...FRACTION_WORDS.filter(([pattern]) => pattern.test(prose)).map(([pattern, n]) => [prose.match(pattern)[0], n])
    ];
    for (const [raw, n] of multiples) {
      if (!ratios.some((ratio) => Math.abs(ratio / n - 1) <= 0.05)) {
        errors.push(`"${raw}" is not a price ratio between the listed models in ${source}`);
      }
    }
  }
  return errors;
}

export function checkModelCounts(text, openRouter) {
  const known = [openRouter.totalModels, openRouter.paidCount, openRouter.freeCount];
  return [...withoutUrls(text).matchAll(/\b(\d{3,})\s+(?:[\w+-]+\s+){0,3}?(?:models|endpoints)\b/gi)]
    .filter((m) => !known.includes(Number(m[1])))
    .map((m) => `"${m[0]}" does not match the snapshot (${known.join(', ')})`);
}

// Rules that need nothing but the text itself.
export function checkText({ channel, text, topicTag, tools, articleUrl }) {
  const errors = [];
  const warnings = [];
  const limit = LIMITS[channel];
  const length = limit.measure(text);
  if (length > limit.max) {
    errors.push(`exceeds ${limit.max} characters (${length} ${limit.unit})`);
  }
  if (text.trim().length < 20) {
    errors.push('is missing or too short');
  }

  const urls = urlsIn(text);
  if (urls.size > limit.links) {
    errors.push(`has ${urls.size} links, ${channel} allows ${limit.links}`);
  }
  // The publisher finds an earlier copy of the post by this URL, so without it a retry could post twice.
  if (articleUrl && !urls.has(articleUrl)) {
    errors.push(`must link to ${articleUrl}`);
  }

  const prose = withoutUrls(text);
  const foreign = [...prose].some((char) => /\p{L}/u.test(char) && !/\p{Script=Latin}/u.test(char));
  const englishWords = new Set((prose.toLowerCase().match(/[a-z]+/g) || []).filter((word) => ENGLISH_WORDS.has(word)));
  if (foreign || englishWords.size < 3) {
    errors.push('must be written in English');
  }

  for (const [slug, tool] of Object.entries(tools || {})) {
    if (!tool.affiliateUrl) {
      continue;
    }
    const target = `(?:/go/${escapeRegExp(slug)}(?![a-z0-9-])|${escapeRegExp(tool.affiliateUrl)})`;
    const total = (text.match(new RegExp(target, 'gi')) || []).length;
    const disclosed = new RegExp(
      `${target}[^\\s()]*\\s+\\([^)\\n]*independent affiliate of ${escapeRegExp(tool.name)}\\b[^)\\n]*may (?:receive compensation|be compensated)[^)\\n]*\\)`,
      'gi'
    );
    if ((text.match(disclosed) || []).length < total) {
      errors.push(`links to ${tool.name} without an affiliate disclosure directly after the link`);
    }
  }

  const bait = BAIT_PATTERNS.map((pattern) => prose.match(pattern)?.[0]).find(Boolean);
  if (bait) {
    errors.push(`asks for engagement ("${bait}")`);
  }
  const clickbait = CLICKBAIT_PATTERNS.map((pattern) => prose.match(pattern)?.[0]).find(Boolean);
  if (clickbait) {
    errors.push(`uses clickbait ("${clickbait}")`);
  }

  const firstLine = prose.trim().split('\n')[0];
  if (firstLine.length > 100) {
    warnings.push(`first line is long (${firstLine.length} characters): lead with the finding`);
  }
  if ((prose.match(/(?:^|\s)#\w+/g) || []).length > 2) {
    warnings.push('has more than two hashtags');
  }
  if (channel === 'threads' && urls.size > 0) {
    warnings.push('has a link: link posts had lower engagement in 2026 data, though Threads has since changed how it ranks them');
  }
  if (channel === 'threads' && topicTag === undefined) {
    warnings.push('has no topicTag: Meta recommends one relevant tag');
  }

  if (topicTag !== undefined) {
    if (channel !== 'threads') {
      errors.push('topicTag only exists on Threads');
    } else if (typeof topicTag !== 'string' || topicTag.length < 1 || topicTag.length > 50 || /[.&\n]/.test(topicTag)) {
      errors.push('topicTag must be 1 to 50 characters without periods or ampersands');
    }
  }
  return { errors, warnings };
}
