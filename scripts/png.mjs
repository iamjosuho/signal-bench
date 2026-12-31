// A small PNG writer and header reader. It has its own compressor because zlib may produce different
// bytes on different processors, and the gate rebuilds each image and compares it byte by byte.
import { crc32 } from 'node:zlib';

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const MIN_MATCH = 3;
const MAX_MATCH = 258;
const WINDOW = 32768;
const MAX_CHAIN = 24;

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DISTANCE_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DISTANCE_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

function adler32(data) {
  let a = 1;
  let b = 0;
  for (let i = 0; i < data.length; i += 1) {
    a = (a + data[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

// LZ77 with the fixed Huffman codes of RFC 1951, wrapped as a zlib stream.
export function compress(data) {
  const out = [0x78, 0x01];
  let bits = 0;
  let count = 0;
  const put = (value, length) => {
    bits |= value << count;
    count += length;
    while (count >= 8) {
      out.push(bits & 255);
      bits >>>= 8;
      count -= 8;
    }
  };
  const putCode = (code, length) => {
    let reversed = 0;
    for (let i = 0; i < length; i += 1) reversed |= ((code >> i) & 1) << (length - 1 - i);
    put(reversed, length);
  };
  const symbol = (value) => {
    if (value < 144) putCode(48 + value, 8);
    else if (value < 256) putCode(400 + value - 144, 9);
    else if (value < 280) putCode(value - 256, 7);
    else putCode(192 + value - 280, 8);
  };
  const slot = (bases, value) => {
    let i = bases.length - 1;
    while (bases[i] > value) i -= 1;
    return i;
  };

  put(1, 1);
  put(1, 2);
  const head = new Int32Array(65536).fill(-1);
  const previous = new Int32Array(data.length);
  const hashAt = (i) => ((data[i] << 8) ^ (data[i + 1] << 4) ^ (data[i + 2] * 257)) & 65535;
  const insert = (i) => {
    if (i + 2 >= data.length) return;
    const hash = hashAt(i);
    previous[i] = head[hash];
    head[hash] = i;
  };
  for (let i = 0; i < data.length; ) {
    let best = 0;
    let distance = 0;
    if (i + 2 < data.length) {
      const limit = Math.min(MAX_MATCH, data.length - i);
      let candidate = head[hashAt(i)];
      for (let chain = 0; candidate >= 0 && i - candidate <= WINDOW && chain < MAX_CHAIN && best < limit; chain += 1) {
        let length = 0;
        while (length < limit && data[candidate + length] === data[i + length]) length += 1;
        if (length > best) {
          best = length;
          distance = i - candidate;
        }
        candidate = previous[candidate];
      }
    }
    if (best >= MIN_MATCH) {
      const l = slot(LENGTH_BASE, best);
      symbol(257 + l);
      put(best - LENGTH_BASE[l], LENGTH_EXTRA[l]);
      const d = slot(DISTANCE_BASE, distance);
      putCode(d, 5);
      put(distance - DISTANCE_BASE[d], DISTANCE_EXTRA[d]);
      for (let end = i + best; i < end; i += 1) insert(i);
    } else {
      symbol(data[i]);
      insert(i);
      i += 1;
    }
  }
  symbol(256);
  if (count > 0) put(0, 8 - count);
  const sum = adler32(data);
  out.push(sum >>> 24, (sum >>> 16) & 255, (sum >>> 8) & 255, sum & 255);
  return Buffer.from(out);
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const result = Buffer.alloc(body.length + 8);
  result.writeUInt32BE(data.length, 0);
  body.copy(result, 4);
  result.writeUInt32BE(crc32(body), body.length + 4);
  return result;
}

// `rgb` holds 3 bytes per pixel.
export function encodePng({ width, height, rgb }) {
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    rgb.copy(rows, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('sRGB', Buffer.from([0])),
    chunk('IDAT', compress(rows)),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

export function readPngHeader(bytes) {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(SIGNATURE) || bytes.toString('latin1', 12, 16) !== 'IHDR') {
    return null;
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), bitDepth: bytes[24], colorType: bytes[25] };
}
