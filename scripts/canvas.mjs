// Draws filled shapes and text into an RGB image, in plain JavaScript. Only + - * / and square roots
// are used, which give the same result on every machine.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const FONT_DIR = path.resolve(import.meta.dirname, '..', 'assets', 'fonts');
const FONTS = {
  bold: ['Poppins-Bold.ttf', '983676516167748b74de6f4771fb384c664fd913acb8b471122ecacf5da5ea6c'],
  semibold: ['Poppins-SemiBold.ttf', 'd3bf1bdaf0550e83da9ac0b1d1d9fe6db086835a83aa28578e609a394b9a0286'],
  medium: ['Poppins-Medium.ttf', '90373e7d838d32468438fc3e152dca0bdb12edcab99ea639f158790b1ba1fd05']
};
const CURVE_STEPS = 12;

class Font {
  constructor([file, sha256]) {
    const data = fs.readFileSync(path.join(FONT_DIR, file));
    if (createHash('sha256').update(data).digest('hex') !== sha256) {
      throw new Error(`${file} is not the pinned font file`);
    }
    this.data = data;
    this.tables = {};
    for (let i = 0; i < data.readUInt16BE(4); i += 1) {
      const at = 12 + 16 * i;
      this.tables[data.toString('latin1', at, at + 4)] = data.readUInt32BE(at + 8);
    }
    this.unitsPerEm = data.readUInt16BE(this.tables.head + 18);
    this.longLoca = data.readInt16BE(this.tables.head + 50) === 1;
    this.metricsCount = data.readUInt16BE(this.tables.hhea + 34);
    this.glyphs = new Map();
    const cmap = this.tables.cmap;
    for (let i = 0; i < data.readUInt16BE(cmap + 2); i += 1) {
      const table = cmap + data.readUInt32BE(cmap + 8 + 8 * i);
      if (data.readUInt16BE(table) === 4) this.cmap = table;
    }
  }

  glyphIndex(char) {
    const { data, cmap } = this;
    const code = char.codePointAt(0);
    const segments = data.readUInt16BE(cmap + 6);
    for (let i = 0; i < segments; i += 2) {
      if (code > data.readUInt16BE(cmap + 14 + i)) continue;
      const start = data.readUInt16BE(cmap + 16 + segments + i);
      if (code < start) break;
      const delta = data.readUInt16BE(cmap + 16 + 2 * segments + i);
      const rangeAt = cmap + 16 + 3 * segments + i;
      const range = data.readUInt16BE(rangeAt);
      const glyph = range === 0 ? code : data.readUInt16BE(rangeAt + range + 2 * (code - start));
      if (glyph !== 0) return (glyph + delta) & 65535;
      break;
    }
    throw new Error(`the font has no "${char}"`);
  }

  advance(glyph) {
    return this.data.readUInt16BE(this.tables.hmtx + 4 * Math.min(glyph, this.metricsCount - 1));
  }

  // Closed outlines as lists of points, with curves already flattened.
  outline(glyph) {
    if (!this.glyphs.has(glyph)) this.glyphs.set(glyph, this.readOutline(glyph));
    return this.glyphs.get(glyph);
  }

  readOutline(glyph) {
    const { data, tables } = this;
    const offset = (i) => (this.longLoca ? data.readUInt32BE(tables.loca + 4 * i) : 2 * data.readUInt16BE(tables.loca + 2 * i));
    let at = tables.glyf + offset(glyph);
    if (offset(glyph) === offset(glyph + 1)) return [];
    const contourCount = data.readInt16BE(at);
    at += 10;
    if (contourCount < 0) {
      const parts = [];
      let flags;
      do {
        flags = data.readUInt16BE(at);
        const part = data.readUInt16BE(at + 2);
        if (!(flags & 2) || flags & (8 | 64 | 128)) throw new Error(`glyph ${glyph} uses an unsupported transform`);
        const dx = flags & 1 ? data.readInt16BE(at + 4) : data.readInt8(at + 4);
        const dy = flags & 1 ? data.readInt16BE(at + 6) : data.readInt8(at + 5);
        at += flags & 1 ? 8 : 6;
        parts.push(...this.outline(part).map((contour) => contour.map(([x, y]) => [x + dx, y + dy])));
      } while (flags & 32);
      return parts;
    }
    const ends = Array.from({ length: contourCount }, (_, i) => data.readUInt16BE(at + 2 * i));
    at += 2 * contourCount;
    at += 2 + data.readUInt16BE(at);
    const total = ends.at(-1) + 1;
    const flags = [];
    while (flags.length < total) {
      const flag = data[at++];
      flags.push(flag);
      if (flag & 8) for (let repeat = data[at++]; repeat > 0; repeat -= 1) flags.push(flag);
    }
    const coordinates = (short, sameOrPositive) => {
      let value = 0;
      return flags.map((flag) => {
        if (flag & short) value += flag & sameOrPositive ? data[at++] : -data[at++];
        else if (!(flag & sameOrPositive)) {
          value += data.readInt16BE(at);
          at += 2;
        }
        return value;
      });
    };
    const xs = coordinates(2, 16);
    const ys = coordinates(4, 32);
    let first = 0;
    return ends.map((end) => {
      const points = [];
      for (let i = first; i <= end; i += 1) points.push({ x: xs[i], y: ys[i], on: Boolean(flags[i] & 1) });
      first = end + 1;
      return flattenQuadratics(points);
    });
  }
}

function flattenQuadratics(points) {
  const middle = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, on: true });
  const full = points.flatMap((point, i) => {
    const next = points[(i + 1) % points.length];
    return !point.on && !next.on ? [point, middle(point, next)] : [point];
  });
  const start = full.findIndex((point) => point.on);
  const ordered = [...full.slice(start), ...full.slice(0, start)];
  const result = [];
  for (let i = 0; i < ordered.length; i += 1) {
    const point = ordered[i];
    if (point.on) {
      result.push([point.x, point.y]);
      continue;
    }
    const from = ordered[i - 1];
    const to = ordered[(i + 1) % ordered.length];
    for (let step = 1; step < CURVE_STEPS; step += 1) {
      const t = step / CURVE_STEPS;
      const u = 1 - t;
      result.push([u * u * from.x + 2 * u * t * point.x + t * t * to.x, u * u * from.y + 2 * u * t * point.y + t * t * to.y]);
    }
  }
  return result;
}

const loaded = {};
const fontOf = (weight) => (loaded[weight] ??= new Font(FONTS[weight]));

export function measureText(text, { size, weight }) {
  const font = fontOf(weight);
  return ([...text].reduce((sum, char) => sum + font.advance(font.glyphIndex(char)), 0) * size) / font.unitsPerEm;
}

export const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

export class Canvas {
  constructor(width, height, background) {
    this.width = width;
    this.height = height;
    this.rgb = Buffer.alloc(width * height * 3);
    const color = hexToRgb(background);
    for (let i = 0; i < this.rgb.length; i += 1) this.rgb[i] = color[i % 3];
  }

  // Fills closed contours with exact pixel coverage (signed area per pixel, then a running sum).
  fill(contours, hex) {
    const { width, height, rgb } = this;
    const area = new Float64Array((width + 2) * height);
    const add = (x, y, value) => {
      area[y * (width + 2) + Math.min(Math.max(x, 0), width + 1)] += value;
    };
    for (const contour of contours) {
      contour.forEach((from, i) => {
        const to = contour[(i + 1) % contour.length];
        if (from[1] === to[1]) return;
        const direction = from[1] < to[1] ? 1 : -1;
        const [top, bottom] = direction === 1 ? [from, to] : [to, from];
        const slope = (bottom[0] - top[0]) / (bottom[1] - top[1]);
        for (let row = Math.max(0, Math.floor(top[1])); row < Math.min(height, Math.ceil(bottom[1])); row += 1) {
          const y0 = Math.max(row, top[1]);
          const y1 = Math.min(row + 1, bottom[1]);
          const x0 = top[0] + (y0 - top[1]) * slope;
          const x1 = top[0] + (y1 - top[1]) * slope;
          const [left, right] = x0 < x1 ? [x0, x1] : [x1, x0];
          const cover = direction * (y1 - y0);
          const firstPixel = Math.floor(left);
          const lastPixel = Math.max(firstPixel, Math.ceil(right) - 1);
          let covered = 0;
          for (let pixel = firstPixel; pixel <= lastPixel; pixel += 1) {
            // Share of the edge inside this pixel, and where its middle sits.
            const a = Math.max(left, pixel);
            const b = Math.min(right, pixel + 1);
            const share = right > left ? (b - a) / (right - left) : 1;
            const inside = share * (pixel + 1 - (a + b) / 2);
            add(pixel, row, cover * (inside + covered));
            add(pixel + 1, row, cover * (share - inside));
            covered = 0;
          }
        }
      });
    }
    const color = hexToRgb(hex);
    for (let y = 0; y < height; y += 1) {
      let sum = 0;
      for (let x = 0; x < width; x += 1) {
        sum += area[y * (width + 2) + x];
        const alpha = Math.min(1, Math.abs(sum));
        if (alpha < 1e-6) continue;
        const at = (y * width + x) * 3;
        for (let c = 0; c < 3; c += 1) rgb[at + c] = Math.round(rgb[at + c] + (color[c] - rgb[at + c]) * alpha);
      }
    }
  }

  // `x` is the left edge and `y` the baseline.
  text(text, { x, y, size, weight, color }) {
    const font = fontOf(weight);
    const scale = size / font.unitsPerEm;
    const contours = [];
    let pen = x;
    for (const char of text) {
      const glyph = font.glyphIndex(char);
      contours.push(...font.outline(glyph).map((contour) => contour.map(([gx, gy]) => [pen + gx * scale, y - gy * scale])));
      pen += font.advance(glyph) * scale;
    }
    this.fill(contours, color);
  }

  colorsIn({ x0, y0, x1, y1 }) {
    const colors = new Set();
    for (let y = Math.max(0, Math.floor(y0)); y < Math.min(this.height, Math.ceil(y1)); y += 1) {
      for (let x = Math.max(0, Math.floor(x0)); x < Math.min(this.width, Math.ceil(x1)); x += 1) {
        const at = (y * this.width + x) * 3;
        colors.add((this.rgb[at] << 16) | (this.rgb[at + 1] << 8) | this.rgb[at + 2]);
      }
    }
    return [...colors].map((c) => [c >> 16, (c >> 8) & 255, c & 255]);
  }
}

// A quadratic curve from the last point.
const curve = (points, [cx, cy], [x, y]) => {
  const [x0, y0] = points.at(-1);
  for (let step = 1; step <= CURVE_STEPS; step += 1) {
    const t = step / CURVE_STEPS;
    const u = 1 - t;
    points.push([u * u * x0 + 2 * u * t * cx + t * t * x, u * u * y0 + 2 * u * t * cy + t * t * y]);
  }
};

// Any polygon with rounded corners.
export function roundedPolygon(corners, radius) {
  const points = [];
  corners.forEach((corner, i) => {
    const towards = (other) => {
      const [dx, dy] = [other[0] - corner[0], other[1] - corner[1]];
      const length = Math.sqrt(dx * dx + dy * dy);
      const r = Math.min(radius, length / 2);
      return [corner[0] + (dx * r) / length, corner[1] + (dy * r) / length];
    };
    points.push(towards(corners[(i + corners.length - 1) % corners.length]));
    curve(points, corner, towards(corners[(i + 1) % corners.length]));
  });
  return points;
}

export const roundedRect = (x, y, width, height, radius) =>
  roundedPolygon([[x, y], [x + width, y], [x + width, y + height], [x, y + height]], radius);

// The four-pointed star from the avatar.
export function spark(cx, cy, r) {
  const points = [[cx, cy - r]];
  for (const [x, y] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
    const [px, py] = points.at(-1);
    const target = [cx + x * r, cy + y * r];
    curve(points, [cx + (px - cx + target[0] - cx) * 0.14, cy + (py - cy + target[1] - cy) * 0.14], target);
  }
  return points;
}

// Averages every source pixel under each target pixel, for a phone-size preview.
export function shrink({ width, height, rgb }, targetWidth) {
  const scale = width / targetWidth;
  const targetHeight = Math.round(height / scale);
  const result = Buffer.alloc(targetWidth * targetHeight * 3);
  for (let y = 0; y < targetHeight; y += 1) {
    const [y0, y1] = [Math.floor(y * scale), Math.min(height, Math.ceil((y + 1) * scale))];
    for (let x = 0; x < targetWidth; x += 1) {
      const [x0, x1] = [Math.floor(x * scale), Math.min(width, Math.ceil((x + 1) * scale))];
      const sum = [0, 0, 0];
      for (let sy = y0; sy < y1; sy += 1) {
        for (let sx = x0; sx < x1; sx += 1) for (let c = 0; c < 3; c += 1) sum[c] += rgb[(sy * width + sx) * 3 + c];
      }
      for (let c = 0; c < 3; c += 1) result[(y * targetWidth + x) * 3 + c] = Math.round(sum[c] / ((y1 - y0) * (x1 - x0)));
    }
  }
  return { width: targetWidth, height: targetHeight, rgb: result };
}
