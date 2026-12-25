"use strict";

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function insideRoundRect(x, y, rx, ry, w, h, r) {
  if (x < rx || x > rx + w || y < ry || y > ry + h) return false;
  const cx = Math.max(rx + r, Math.min(rx + w - r, x));
  const cy = Math.max(ry + r, Math.min(ry + h - r, y));
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

function generateRobotPng(size = 256) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const s = size / 256;

  const blendPixel = (x, y, r, g, b, a = 255) => {
    if (x < 0 || x >= size || y < 0 || y >= size || a <= 0) return;
    const off = y * (size * 4 + 1) + 1 + x * 4;
    const dstA = raw[off + 3] / 255;
    const srcA = a / 255;
    const outA = srcA + dstA * (1 - srcA);
    if (outA <= 0) return;
    raw[off] = Math.round((r * srcA + raw[off] * dstA * (1 - srcA)) / outA);
    raw[off + 1] = Math.round((g * srcA + raw[off + 1] * dstA * (1 - srcA)) / outA);
    raw[off + 2] = Math.round((b * srcA + raw[off + 2] * dstA * (1 - srcA)) / outA);
    raw[off + 3] = Math.round(outA * 255);
  };

  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    const py = y / s;
    for (let x = 0; x < size; x++) {
      const px = x / s;

      // 顶部全息光环
      const haloDist = Math.hypot((px - 128) / 56, (py - 38) / 14);
      if (haloDist >= 0.78 && haloDist <= 1.05 && Math.abs(px - 128) > 10) {
        blendPixel(x, y, 0, 240, 255, 210);
      }

      // 顶部发光晶体
      if (py >= 34 && py <= 64 && Math.abs(px - 128) <= (py - 34) * 0.6 && py < 56) {
        blendPixel(x, y, 0, 245, 255, 255);
      }

      // 两侧战术耳翼
      const inLeftEar = px >= 22 && px <= 54 && py >= 66 && py <= 116 && py >= 116 - (px - 14) * 1.4;
      const inRightEar = px >= 202 && px <= 234 && py >= 66 && py <= 116 && py >= 116 - (242 - px) * 1.4;
      if (inLeftEar || inRightEar) {
        blendPixel(x, y, 52, 62, 80, 255);
      }
      if ((Math.abs(px - 36 - (py - 72) * 0.35) < 4 || Math.abs(px - 220 + (py - 72) * 0.35) < 4) && py >= 74 && py <= 106) {
        blendPixel(x, y, 0, 240, 255, 240);
      }

      // 深灰圆角机甲头壳
      if (insideRoundRect(px, py, 34, 58, 188, 146, 56)) {
        const t = (py - 58) / 146;
        const r = Math.round(78 - t * 56);
        const g = Math.round(92 - t * 66);
        const b = Math.round(112 - t * 76);
        blendPixel(x, y, r, g, b, 255);

        // 顶部镜面高光
        if (insideRoundRect(px, py, 64, 68, 128, 22, 11)) {
          blendPixel(x, y, 255, 255, 255, 48);
        }
        // 外圈银灰描边
        if (!insideRoundRect(px, py, 39, 63, 178, 136, 52)) {
          blendPixel(x, y, 165, 186, 210, 120);
        }
      }

      // 黑曜石曲面面罩
      if (insideRoundRect(px, py, 54, 88, 148, 86, 30)) {
        blendPixel(x, y, 7, 14, 24, 255);
        if (!insideRoundRect(px, py, 58, 92, 140, 78, 27)) {
          blendPixel(x, y, 0, 235, 255, 180);
        }
      }

      // 青色像素发光双眼 + 微光晕
      const eyeGlowL = Math.hypot((px - 96) / 28, (py - 128) / 30);
      const eyeGlowR = Math.hypot((px - 160) / 28, (py - 128) / 30);
      if (eyeGlowL < 1.15) blendPixel(x, y, 0, 240, 255, Math.round(80 * (1 - eyeGlowL / 1.15)));
      if (eyeGlowR < 1.15) blendPixel(x, y, 0, 240, 255, Math.round(80 * (1 - eyeGlowR / 1.15)));

      if (insideRoundRect(px, py, 82, 108, 26, 36, 7) || insideRoundRect(px, py, 148, 108, 26, 36, 7)) {
        blendPixel(x, y, 0, 248, 255, 255);
      }

      // 微笑像素嘴
      if (insideRoundRect(px, py, 114, 150, 28, 7, 3)) {
        blendPixel(x, y, 165, 243, 252, 230);
      }

      // 底部悬浮喷射光环
      const thrusterDist = Math.hypot((px - 128) / 62, (py - 224) / 14);
      if (thrusterDist >= 0.72 && thrusterDist <= 1.04) {
        blendPixel(x, y, 0, 240, 255, 240);
      } else if (thrusterDist < 0.72) {
        blendPixel(x, y, 165, 243, 252, Math.round(130 * (1 - thrusterDist / 0.72)));
      }
      // 喷射尾焰柔光
      if (py >= 204 && py <= 232 && Math.abs(px - 128) < 42 - (py - 204) * 0.8) {
        blendPixel(x, y, 0, 229, 255, Math.round(120 * (1 - (py - 204) / 28)));
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

function buildIcoFromPng(pngBuf, size = 256) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(1, 4); // 1 image

  const entry = Buffer.alloc(16);
  entry[0] = size >= 256 ? 0 : size; // 0 means 256
  entry[1] = size >= 256 ? 0 : size;
  entry[2] = 0; // palette count
  entry[3] = 0; // reserved
  entry.writeUInt16LE(1, 4); // color planes
  entry.writeUInt16LE(32, 6); // bpp
  entry.writeUInt32LE(pngBuf.length, 8);
  entry.writeUInt32LE(22, 12); // offset to image data (6 + 16)

  return Buffer.concat([header, entry, pngBuf]);
}

const outDir = path.join(__dirname, "..", "build");
fs.mkdirSync(outDir, { recursive: true });
const png256 = generateRobotPng(256);
const ico = buildIcoFromPng(png256, 256);
const icoPath = path.join(outDir, "icon.ico");
fs.writeFileSync(icoPath, ico);
console.log(`Generated ${icoPath} (${ico.length} bytes)`);

const png512 = generateRobotPng(512);
const pngPath = path.join(outDir, "icon.png");
fs.writeFileSync(pngPath, png512);
console.log(`Generated ${pngPath} (${png512.length} bytes)`);
