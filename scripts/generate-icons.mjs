import { mkdir, writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function blendPixel(buf, idx, r, g, b, a) {
  const alpha = a / 255;
  const inv = 1 - alpha;
  buf[idx] = Math.round(r * alpha + buf[idx] * inv);
  buf[idx + 1] = Math.round(g * alpha + buf[idx + 1] * inv);
  buf[idx + 2] = Math.round(b * alpha + buf[idx + 2] * inv);
  buf[idx + 3] = 255;
}

function renderGiftIcon(size, maskable) {
  const rgba = Buffer.alloc(size * size * 4);
  const scale = maskable ? 0.62 : 0.78;
  const cx = size / 2;
  const cy = size / 2;
  const circleR = (size * scale) / 2;
  const strokeW = Math.max(2, size * 0.008);

  const giftCx = cx;
  const giftCy = cy + size * 0.04;
  const angle = (12 * Math.PI) / 180; // inverse rotation of -12deg
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);

  const boxW = size * scale * 0.54;
  const boxH = size * scale * 0.38;
  const lidW = boxW * 1.12;
  const lidH = boxH * 0.30;
  const ribbonW = boxW * 0.16;

  const boxTop = -boxH / 2 + lidH * 0.4;
  const boxBottom = boxTop + boxH;
  const lidTop = -boxH / 2 - lidH * 0.55;
  const lidBottom = lidTop + lidH;
  const bowRx = boxW * 0.14;
  const bowRy = boxH * 0.17;
  const bowCy = lidTop - bowRy * 0.7;
  const bowOffsetX = bowRx * 0.88;
  const bowStroke = Math.max(3, size * 0.024);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const t = (x + y) / (2 * size);
      rgba[idx] = Math.round(24 + (64 - 24) * t);
      rgba[idx + 1] = Math.round(21 + (45 - 21) * t);
      rgba[idx + 2] = Math.round(47 + (154 - 47) * t);
      rgba[idx + 3] = 255;

      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);
      if (dist <= circleR) {
        blendPixel(rgba, idx, 255, 255, 255, 24);
      }
      if (Math.abs(dist - circleR) <= strokeW / 2) {
        blendPixel(rgba, idx, 255, 255, 255, 64);
      }

      // Transform into rotated gift coordinates
      const gx = (x - giftCx) * cosA - (y - giftCy) * sinA;
      const gy = (x - giftCx) * sinA + (y - giftCy) * cosA;

      // Bow loops
      const dLeft = Math.hypot((gx + bowOffsetX) / bowRx, (gy - bowCy) / bowRy);
      const dRight = Math.hypot((gx - bowOffsetX) / bowRx, (gy - bowCy) / bowRy);
      const ringTol = bowStroke / Math.max(bowRx, bowRy);
      if (Math.abs(dLeft - 1) <= ringTol * 0.55 || Math.abs(dRight - 1) <= ringTol * 0.55) {
        blendPixel(rgba, idx, 190, 246, 219, 255);
      }

      // Gift body
      if (gx >= -boxW / 2 && gx <= boxW / 2 && gy >= boxTop && gy <= boxBottom) {
        if (Math.abs(gx) <= ribbonW / 2) {
          blendPixel(rgba, idx, 190, 246, 219, 255);
        } else {
          blendPixel(rgba, idx, 194, 175, 253, 255);
        }
        if (gy <= boxTop + lidH * 0.22) {
          blendPixel(rgba, idx, 23, 19, 48, 55);
        }
      }

      // Gift lid
      if (gx >= -lidW / 2 && gx <= lidW / 2 && gy >= lidTop && gy <= lidBottom) {
        if (Math.abs(gx) <= ribbonW / 2) {
          blendPixel(rgba, idx, 190, 246, 219, 255);
        } else {
          blendPixel(rgba, idx, 221, 208, 255, 255);
        }
      }
    }
  }

  return encodePng(size, size, rgba);
}

await mkdir('dist/icons', { recursive: true });
await Promise.all([
  writeFile('dist/icons/icon-192.png', renderGiftIcon(192, false)),
  writeFile('dist/icons/icon-512.png', renderGiftIcon(512, false)),
  writeFile('dist/icons/icon-maskable-512.png', renderGiftIcon(512, true)),
  writeFile('dist/icons/apple-touch-icon-180.png', renderGiftIcon(180, false)),
]);
console.log('Íconos PNG generados en dist/icons/');
