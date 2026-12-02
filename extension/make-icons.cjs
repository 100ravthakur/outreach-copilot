// Builds the extension icons (purple rounded square with a white "spark") as PNG files, no dependencies.
// Run: node extension/make-icons.cjs
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};

function icon(size) {
  const px = Buffer.alloc(size * size * 4);
  const r = size * 0.22; // corner radius
  const inRounded = (x, y) => {
    const cx = Math.min(Math.max(x, r), size - r), cy = Math.min(Math.max(y, r), size - r);
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
  };
  // 4-point star (spark) centred, as a white shape.
  const inSpark = (x, y) => {
    const dx = Math.abs(x - size / 2) / (size * 0.34), dy = Math.abs(y - size / 2) / (size * 0.34);
    return Math.sqrt(dx) + Math.sqrt(dy) <= 1;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let a = 0, rr = 0, gg = 0, bb = 0;
      // 4x4 supersampling for smooth edges
      for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
        const X = x + (sx + 0.5) / 4, Y = y + (sy + 0.5) / 4;
        if (!inRounded(X, Y)) continue;
        a += 1;
        if (inSpark(X, Y)) { rr += 255; gg += 255; bb += 255; } else {
          const t = (X + Y) / (2 * size); // gradient #8b5cf6 -> #6d28d9
          rr += 0x8b + (0x6d - 0x8b) * t; gg += 0x5c + (0x28 - 0x5c) * t; bb += 0xf6 + (0xd9 - 0xf6) * t;
        }
      }
      const i = (y * size + x) * 4;
      if (a) { px[i] = rr / a; px[i + 1] = gg / a; px[i + 2] = bb / a; px[i + 3] = (a / 16) * 255; }
    }
  }
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) { raw[y * (size * 4 + 1)] = 0; px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4); }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const dir = path.join(__dirname, 'icons');
fs.mkdirSync(dir, { recursive: true });
for (const s of [16, 32, 48, 128]) fs.writeFileSync(path.join(dir, `icon${s}.png`), icon(s));
console.log('icons written to', dir);
