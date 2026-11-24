// SPDX-License-Identifier: GPL-3.0-or-later
// Lecture et écriture de PNG, juste ce qu'il faut pour les planches d'icônes du jeu.
// Lecture : PNG 8 bits RGB ou RGBA, sans entrelacement -> pixels RGBA. Écriture : RGBA, sans filtre.
// L'écriture est déterministe (mêmes pixels -> mêmes octets), pour que deux joueurs obtiennent le même fichier.
const zlib = require('zlib');

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function decode(buffer) {
  if (!buffer || buffer.length < 8 || !buffer.subarray(0, 8).equals(SIGNATURE)) return null;
  let pos = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat = [];
  while (pos + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(pos);
    const type = buffer.toString('latin1', pos + 4, pos + 8);
    const data = buffer.subarray(pos + 8, pos + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const depth = data[8];
      const color = data[9];
      if (depth !== 8 || data[12] !== 0 || (color !== 6 && color !== 2)) return null;   // non pris en charge
      channels = color === 6 ? 4 : 3;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + length;
  }
  if (!width || !channels) return null;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(width * height * 4);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i += 1) {
      const a = i >= channels ? line[i - channels] : 0;
      const b = prev[i];
      const c = i >= channels ? prev[i - channels] : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) return null;
      line[i] = (line[i] + add) & 255;
    }
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      out[o] = line[x * channels];
      out[o + 1] = line[x * channels + 1];
      out[o + 2] = line[x * channels + 2];
      out[o + 3] = channels === 4 ? line[x * channels + 3] : 255;
    }
    prev = line;
  }
  return { width, height, pixels: out };
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

function encode({ width, height, pixels }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

// Morceaux (carrés de TILE px) qui diffèrent entre deux images de même taille
const TILE = 32;
function changedTiles(before, after) {
  if (before.width !== after.width || before.height !== after.height) return null;
  const tiles = [];
  for (let ty = 0; ty < before.height; ty += TILE) {
    for (let tx = 0; tx < before.width; tx += TILE) {
      const w = Math.min(TILE, before.width - tx);
      const h = Math.min(TILE, before.height - ty);
      let differs = false;
      for (let y = ty; y < ty + h && !differs; y += 1) {
        const o = (y * before.width + tx) * 4;
        differs = !before.pixels.subarray(o, o + w * 4).equals(after.pixels.subarray(o, o + w * 4));
      }
      if (differs) {
        const pixels = Buffer.alloc(w * h * 4);
        for (let y = 0; y < h; y += 1) {
          const o = ((ty + y) * before.width + tx) * 4;
          after.pixels.copy(pixels, y * w * 4, o, o + w * 4);
        }
        tiles.push({ x: tx, y: ty, w, h, pixels });
      }
    }
  }
  return tiles;
}

function paste(image, tile) {
  for (let y = 0; y < tile.h; y += 1) {
    tile.pixels.copy(image.pixels, ((tile.y + y) * image.width + tile.x) * 4, y * tile.w * 4, (y + 1) * tile.w * 4);
  }
}

module.exports = { decode, encode, changedTiles, paste };
