"use strict";

// Image preparation for QR reading.
//
// A code that will not read is usually not unreadable — it is noisy, dim,
// unevenly lit, or the camera happened to move. Each of those has a different
// remedy, and the remedy that rescues one frame makes another worse, so the
// scanner tries several and keeps whichever reads. This file holds the
// remedies; scan.js decides when to apply them.
//
// Everything works on an 8-bit luma plane (one byte per pixel) rather than
// RGBA. QR codes carry no colour, luma is what every decoder looks at anyway,
// and a quarter of the data is a quarter of the work on a phone.

/** RGBA ImageData -> Uint8ClampedArray of luma, one byte per pixel. */
function toLuma(image) {
  const { data, width, height } = image;
  const out = new Uint8ClampedArray(width * height);
  for (let i = 0, p = 0; p < out.length; i += 4, p++)
    out[p] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
  return out;
}

/** Luma plane -> RGBA ImageData, which is what jsQR expects. */
function fromLuma(luma, width, height) {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let p = 0, i = 0; p < luma.length; p++, i += 4) {
    out[i] = out[i + 1] = out[i + 2] = luma[p];
    out[i + 3] = 255;
  }
  return new ImageData(out, width, height);
}

/**
 * Stretch the histogram so the darkest 2 % becomes black and the brightest
 * 2 % becomes white. Clipping at a percentile rather than at the true min and
 * max matters: one glare pixel or one dust speck would otherwise set the whole
 * scale and nothing would move.
 */
function contrastStretch(luma, clip = 0.02) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < luma.length; i++) hist[luma[i]]++;
  const want = luma.length * clip;
  let lo = 0, hi = 255, acc = 0;
  for (acc = 0; lo < 255 && acc < want; lo++) acc += hist[lo];
  for (acc = 0; hi > 0 && acc < want; hi--) acc += hist[hi];
  if (hi - lo < 8) return luma;             // flat image: stretching is noise
  const scale = 255 / (hi - lo);
  const out = new Uint8ClampedArray(luma.length);
  for (let i = 0; i < luma.length; i++) out[i] = (luma[i] - lo) * scale;
  return out;
}

/**
 * 3x3 median. The standard answer to speckle: it removes isolated bright or
 * dark pixels while leaving the module edges square, which a blur would not.
 * Edges are copied through rather than handled specially — a QR code's finder
 * patterns are never flush against the frame border.
 */
function median3(luma, width, height) {
  const out = new Uint8ClampedArray(luma);
  const w = new Uint8Array(9);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      let k = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) w[k++] = luma[(y + dy) * width + x + dx];
      // Nine elements: a partial selection sort to the middle beats a full
      // sort, and this runs once per pixel.
      for (let i = 0; i <= 4; i++) {
        let m = i;
        for (let j = i + 1; j < 9; j++) if (w[j] < w[m]) m = j;
        const t = w[i]; w[i] = w[m]; w[m] = t;
      }
      out[y * width + x] = w[4];
    }
  }
  return out;
}

/** Otsu's method: the global threshold that best separates two populations. */
function otsuThreshold(luma) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < luma.length; i++) hist[luma[i]]++;
  const total = luma.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, bestVar = -1;
  for (let i = 0; i < 256; i++) {
    wB += hist[i];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += i * hist[i];
    const d = sumB / wB - (sum - sumB) / wF;
    const v = wB * wF * d * d;
    if (v > bestVar) { bestVar = v; best = i; }
  }
  return best;
}

function binarize(luma, threshold) {
  const out = new Uint8ClampedArray(luma.length);
  for (let i = 0; i < luma.length; i++) out[i] = luma[i] > threshold ? 255 : 0;
  return out;
}

/**
 * Adaptive threshold: compare each pixel with the mean of the window around
 * it instead of with one number for the whole image. This is the remedy for
 * uneven lighting — a shadow across half the code, or a phone's own shadow —
 * where any global threshold must sacrifice one half or the other.
 *
 * The window mean comes from an integral image, so the cost does not depend
 * on the window size.
 */
function adaptiveThreshold(luma, width, height, radius = 0, bias = 7) {
  const r = radius || Math.max(4, Math.round(Math.min(width, height) / 24));
  // Integral image in Float64: width*height*255 overflows 32 bits past ~4 MP.
  const sum = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += luma[y * width + x];
      sum[(y + 1) * (width + 1) + x + 1] = sum[y * (width + 1) + x + 1] + row;
    }
  }
  const area = (x0, y0, x1, y1) =>
    sum[y1 * (width + 1) + x1] - sum[y0 * (width + 1) + x1] -
    sum[y1 * (width + 1) + x0] + sum[y0 * (width + 1) + x0];

  const out = new Uint8ClampedArray(luma.length);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(height, y + r + 1);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(width, x + r + 1);
      const mean = area(x0, y0, x1, y1) / ((x1 - x0) * (y1 - y0));
      out[y * width + x] = luma[y * width + x] > mean - bias ? 255 : 0;
    }
  }
  return out;
}

/**
 * Average several frames of the same scene.
 *
 * This is the one trick that uses more than one photo, and the reason the
 * scanner keeps a short history. Sensor noise is different in every frame
 * while the code itself is not, so averaging N frames cuts the noise by
 * roughly the square root of N and leaves the code untouched. In poor light
 * that is often the difference between a read and no read.
 *
 * It only helps while the camera is still. A moved frame smears the average,
 * so the caller drops frames that differ too much from the previous one.
 */
function averageFrames(frames) {
  if (frames.length === 1) return frames[0];
  const n = frames.length, len = frames[0].length;
  const acc = new Float32Array(len);
  for (const f of frames) for (let i = 0; i < len; i++) acc[i] += f[i];
  const out = new Uint8ClampedArray(len);
  for (let i = 0; i < len; i++) out[i] = acc[i] / n;
  return out;
}

/**
 * How different two frames are, 0..255, sampled rather than exhaustive.
 * Used to decide whether averaging them is meaningful.
 */
function frameDistance(a, b) {
  let acc = 0, n = 0;
  for (let i = 0; i < a.length; i += 37) { acc += Math.abs(a[i] - b[i]); n++; }
  return n ? acc / n : 255;
}

globalThis.hzImg = {
  toLuma, fromLuma, contrastStretch, median3,
  otsuThreshold, binarize, adaptiveThreshold, averageFrames, frameDistance,
};
