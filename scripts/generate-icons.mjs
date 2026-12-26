import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const BG = [0x0b, 0x0c, 0x0e, 255];
const FG = [0xf4, 0xf5, 0xf7];
const ACCENT = [0x22, 0xc5, 0x5e];

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter None
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function blendPixel(buf, idx, rgb, alpha) {
  const a = clamp01(alpha);
  if (a <= 0) return;
  buf[idx] = Math.round(buf[idx] * (1 - a) + rgb[0] * a);
  buf[idx + 1] = Math.round(buf[idx + 1] * (1 - a) + rgb[1] * a);
  buf[idx + 2] = Math.round(buf[idx + 2] * (1 - a) + rgb[2] * a);
  buf[idx + 3] = 255;
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = clamp01(((px - x1) * dx + (py - y1) * dy) / lenSq);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function distToArc(px, py, cx, cy, r, startRad, endRad) {
  const dx = px - cx;
  const dy = py - cy;
  const angle = Math.atan2(dy, dx);
  const mid = (startRad + endRad) / 2;
  const half = (endRad - startRad) / 2;
  let diff = angle - mid;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  if (Math.abs(diff) <= half) {
    return Math.abs(Math.hypot(dx, dy) - r);
  }
  const x1 = cx + Math.cos(startRad) * r;
  const y1 = cy + Math.sin(startRad) * r;
  const x2 = cx + Math.cos(endRad) * r;
  const y2 = cy + Math.sin(endRad) * r;
  return Math.min(Math.hypot(px - x1, py - y1), Math.hypot(px - x2, py - y2));
}

function renderIcon(size, maskable = false) {
  const rgba = Buffer.alloc(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const idx = i * 4;
    rgba[idx] = BG[0];
    rgba[idx + 1] = BG[1];
    rgba[idx + 2] = BG[2];
    rgba[idx + 3] = BG[3];
  }

  // Coordinate space mapped from 512x512 canvas
  const scale = size / 512;
  const aa = 1.25;

  const arcCx = 256;
  const arcCy = maskable ? 336 : 330;
  const arcR = maskable ? 148 : 164;
  const strokeHalf = (maskable ? 22 : 26) / 2;

  const outerStart = (-Math.PI * 5) / 6 + 0.12;
  const outerEnd = (-Math.PI * 1) / 6 - 0.12;
  const greenHalf = 0.28;
  const greenStart = -Math.PI / 2 - greenHalf;
  const greenEnd = -Math.PI / 2 + greenHalf;

  const needleTop = arcCy - arcR + 10;
  const needleBot = arcCy + 18;
  const needleHalf = 11.5;

  const dotR = 24;
  const glowR = 88;

  for (let y = 0; y < size; y++) {
    const py = (y + 0.5) / scale;
    for (let x = 0; x < size; x++) {
      const px = (x + 0.5) / scale;
      const idx = (y * size + x) * 4;

      // Subtle radial green glow around center pivot
      const dGlow = Math.hypot(px - arcCx, py - (arcCy - 60));
      if (dGlow < glowR) {
        const g = (1 - dGlow / glowR) ** 2 * 0.14;
        blendPixel(rgba, idx, ACCENT, g);
      }

      // Outer subtle arc
      const dOuter = distToArc(px, py, arcCx, arcCy, arcR, outerStart, outerEnd);
      const aOuter = clamp01((strokeHalf - dOuter) / aa + 0.5);
      if (aOuter > 0) {
        blendPixel(rgba, idx, FG, aOuter * 0.26);
      }

      // In-tune green center arc
      const dGreen = distToArc(px, py, arcCx, arcCy, arcR, greenStart, greenEnd);
      const aGreen = clamp01((strokeHalf - dGreen) / aa + 0.5);
      if (aGreen > 0) {
        blendPixel(rgba, idx, ACCENT, aGreen);
      }

      // Vertical precision needle
      const dNeedle = distToSegment(px, py, arcCx, needleBot, arcCx, needleTop);
      const aNeedle = clamp01((needleHalf - dNeedle) / aa + 0.5);
      if (aNeedle > 0) {
        blendPixel(rgba, idx, FG, aNeedle);
      }

      // Pivot circle
      const dDot = Math.hypot(px - arcCx, py - needleBot);
      const aDot = clamp01((dotR - dDot) / aa + 0.5);
      if (aDot > 0) {
        blendPixel(rgba, idx, ACCENT, aDot);
      }
    }
  }

  return encodePNG(size, size, rgba);
}

const outDir = path.resolve(process.cwd(), 'public');
fs.mkdirSync(outDir, { recursive: true });

const targets = [
  { file: 'icon-192.png', size: 192, maskable: true },
  { file: 'icon-512.png', size: 512, maskable: true },
  { file: 'apple-touch-icon.png', size: 180, maskable: false },
];

for (const { file, size, maskable } of targets) {
  const png = renderIcon(size, maskable);
  const fullPath = path.join(outDir, file);
  fs.writeFileSync(fullPath, png);
  console.log(`Generated ${file} (${size}x${size}, ${png.length} bytes)`);
}
