import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const OUT = 'public/icons';

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBytes = Buffer.from(type);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])));
  return Buffer.concat([len, typeBytes, data, crc]);
}

function putPixel(buf, width, x, y, rgba) {
  if (x < 0 || y < 0 || x >= width || y >= width) return;
  const i = (y * width + x) * 4;
  const a = rgba[3] / 255;
  buf[i] = Math.round(rgba[0] * a + buf[i] * (1 - a));
  buf[i + 1] = Math.round(rgba[1] * a + buf[i + 1] * (1 - a));
  buf[i + 2] = Math.round(rgba[2] * a + buf[i + 2] * (1 - a));
  buf[i + 3] = Math.min(255, Math.round(rgba[3] + buf[i + 3] * (1 - a)));
}

function fillRoundedRect(buf, width, x, y, w, h, r, top, bottom) {
  for (let py = Math.floor(y); py < y + h; py++) {
    const t = (py - y) / h;
    const color = [
      Math.round(top[0] * (1 - t) + bottom[0] * t),
      Math.round(top[1] * (1 - t) + bottom[1] * t),
      Math.round(top[2] * (1 - t) + bottom[2] * t),
      255,
    ];
    for (let px = Math.floor(x); px < x + w; px++) {
      const dx = px < x + r ? x + r - px : px > x + w - r ? px - (x + w - r) : 0;
      const dy = py < y + r ? y + r - py : py > y + h - r ? py - (y + h - r) : 0;
      if (dx * dx + dy * dy <= r * r) putPixel(buf, width, px, py, color);
    }
  }
}

function fillEllipse(buf, width, cx, cy, rx, ry, rgba) {
  for (let y = Math.floor(cy - ry); y <= cy + ry; y++) {
    for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
      const nx = (x - cx) / rx;
      const ny = (y - cy) / ry;
      if (nx * nx + ny * ny <= 1) putPixel(buf, width, x, y, rgba);
    }
  }
}

function drawLine(buf, width, x1, y1, x2, y2, stroke, rgba) {
  const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1)));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = x1 + (x2 - x1) * t;
    const y = y1 + (y2 - y1) * t;
    fillEllipse(buf, width, x, y, stroke / 2, stroke / 2, rgba);
  }
}

function renderIcon(size) {
  const scale = 4;
  const width = size * scale;
  const buf = Buffer.alloc(width * width * 4);
  const s = scale;
  const u = (size / 32) * scale;
  const black = [18, 14, 10, 242];

  fillRoundedRect(buf, width, 2 * u, 2 * u, width - 4 * u, width - 4 * u, 7 * u, [252, 194, 62], [224, 144, 16]);

  const cx = size * s / 2;
  fillEllipse(buf, width, cx, 12.8 * u, 4.3 * u, 3.8 * u, black);
  fillEllipse(buf, width, cx, 20.3 * u, 5.2 * u, 4.8 * u, black);

  const legs = [
    [12, 11.5, 5.1, 7.2], [20, 11.5, 26.9, 7.2],
    [11.5, 13.2, 4.2, 13.6], [20.5, 13.2, 27.8, 13.6],
    [11, 15.5, 5, 21.2], [21, 15.5, 27, 21.2],
    [12, 19, 6.1, 26.2], [20, 19, 25.9, 26.2],
  ];
  for (const [x1, y1, x2, y2] of legs) {
    drawLine(buf, width, x1 * u, y1 * u, x2 * u, y2 * u, 1.65 * u, black);
  }

  fillEllipse(buf, width, 14 * u, 11.4 * u, 0.9 * u, 0.9 * u, [255, 255, 255, 235]);
  fillEllipse(buf, width, 18 * u, 11.4 * u, 0.9 * u, 0.9 * u, [255, 255, 255, 235]);

  const down = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let yy = 0; yy < scale; yy++) {
        for (let xx = 0; xx < scale; xx++) {
          const i = (((y * scale + yy) * width) + (x * scale + xx)) * 4;
          r += buf[i]; g += buf[i + 1]; b += buf[i + 2]; a += buf[i + 3];
        }
      }
      const o = (y * size + x) * 4;
      const n = scale * scale;
      down[o] = Math.round(r / n);
      down[o + 1] = Math.round(g / n);
      down[o + 2] = Math.round(b / n);
      down[o + 3] = Math.round(a / n);
    }
  }
  return down;
}

function png(size, rgba) {
  const scanlines = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1);
    scanlines[row] = 0;
    rgba.copy(scanlines, row + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(scanlines)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const size of [16, 48, 128]) {
  writeFileSync(`${OUT}/icon${size}.png`, png(size, renderIcon(size)));
}
