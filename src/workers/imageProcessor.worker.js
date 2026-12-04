/**
 * Dedicated Web Worker for Ultra Document Scanning & Non-Destructive Image Processing
 * Implements:
 * 1. Automatic Document Edge & Perspective Quad Detection (Sobel + Quad Boundary)
 * 2. Blur Detection (Laplacian Variance), Exposure Analysis & Skew Angle Estimation
 * 3. Planar Homography Perspective Correction (8-DOF Matrix Solver + Bilinear Warp)
 * 4. Rotation, De-Skew Angle, Flip
 * 5. Adaptive Sauvola/Mean Threshold B&W, Document Enhance (Integral Illumination Normalization),
 *    Noise Reduction, Unsharp Masking, Exposure, Shadows, Highlights, Gamma, Brightness, Contrast, Saturation.
 */

function clamp(v, min = 0, max = 255) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Computes luminance (0..255) Float32Array from RGBA Uint8ClampedArray.
 */
function buildLuminance(data, width, height) {
  const len = width * height;
  const lum = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const o = i * 4;
    lum[i] = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
  }
  return lum;
}

/**
 * Builds O(W*H) summed-area table for fast local neighborhood averages.
 */
function buildIntegralImage(lum, width, height) {
  const stride = width + 1;
  const integral = new Float64Array(stride * (height + 1));
  for (let y = 1; y <= height; y++) {
    let rowSum = 0;
    const lumRow = (y - 1) * width;
    const curRow = y * stride;
    const prevRow = (y - 1) * stride;
    for (let x = 1; x <= width; x++) {
      rowSum += lum[lumRow + (x - 1)];
      integral[curRow + x] = integral[prevRow + x] + rowSum;
    }
  }
  return integral;
}

function getBoxMean(integral, width, height, x, y, radius) {
  const stride = width + 1;
  const x0 = Math.max(0, x - radius);
  const y0 = Math.max(0, y - radius);
  const x1 = Math.min(width - 1, x + radius);
  const y1 = Math.min(height - 1, y + radius);
  const area = (x1 - x0 + 1) * (y1 - y0 + 1);
  const sum =
    integral[(y1 + 1) * stride + (x1 + 1)] -
    integral[y0 * stride + (x1 + 1)] -
    integral[(y1 + 1) * stride + x0] +
    integral[y0 * stride + x0];
  return sum / (area || 1);
}

/**
 * Estimates horizontal text/edge skew angle in degrees [-10, +10] using projection variance.
 */
function estimateSkewAngle(lum, width, height) {
  const step = Math.max(1, Math.floor(Math.min(width, height) / 140));
  const sw = Math.floor(width / step);
  const sh = Math.floor(height / step);
  if (sw < 30 || sh < 30) return 0;

  // High-pass binary edge points for projection
  const edgePts = [];
  for (let y = 1; y < sh - 1; y++) {
    const sy = y * step;
    for (let x = 1; x < sw - 1; x++) {
      const sx = x * step;
      const idx = sy * width + sx;
      const gx = Math.abs(lum[idx + 1] - lum[idx - 1]);
      const gy = Math.abs(lum[idx + width] - lum[idx - width]);
      if (gx + gy > 38) {
        edgePts.push(x - sw / 2, y - sh / 2);
      }
    }
  }
  if (edgePts.length < 40) return 0;

  let bestAngle = 0;
  let bestScore = -1;
  const bins = new Int32Array(sh + 40);

  for (let deg = -10; deg <= 10; deg += 0.5) {
    const rad = (deg * Math.PI) / 180;
    const sinA = Math.sin(rad);
    const cosA = Math.cos(rad);
    bins.fill(0);
    const offset = Math.floor(bins.length / 2);

    for (let i = 0; i < edgePts.length; i += 2) {
      const rx = edgePts[i];
      const ry = edgePts[i + 1];
      const py = Math.round(-rx * sinA + ry * cosA) + offset;
      if (py >= 0 && py < bins.length) bins[py]++;
    }

    let score = 0;
    for (let b = 0; b < bins.length; b++) {
      score += bins[b] * bins[b];
    }
    if (score > bestScore) {
      bestScore = score;
      bestAngle = deg;
    }
  }

  return Math.abs(bestAngle) < 0.7 ? 0 : Math.round(bestAngle * 10) / 10;
}

/**
 * Analyzes image blur (Laplacian variance), exposure, orientation, skew, and document quad corners.
 */
function analyzeDocument(rgba, width, height, origWidth, origHeight) {
  const lum = buildLuminance(rgba, width, height);
  const len = width * height;

  // 1. Exposure & contrast stats
  let sumLum = 0;
  let sumSq = 0;
  let darkCount = 0;
  let brightCount = 0;
  for (let i = 0; i < len; i++) {
    const v = lum[i];
    sumLum += v;
    sumSq += v * v;
    if (v < 40) darkCount++;
    if (v > 235) brightCount++;
  }
  const meanLum = sumLum / len;
  const stdLum = Math.sqrt(Math.max(0, sumSq / len - meanLum * meanLum));

  // 2. Blur detection via Laplacian variance
  let lapSum = 0;
  let lapSqSum = 0;
  let lapCount = 0;
  for (let y = 1; y < height - 1; y += 2) {
    for (let x = 1; x < width - 1; x += 2) {
      const i = y * width + x;
      const lap =
        lum[i - width] + lum[i + width] + lum[i - 1] + lum[i + 1] - 4 * lum[i];
      lapSum += lap;
      lapSqSum += lap * lap;
      lapCount++;
    }
  }
  const lapMean = lapSum / (lapCount || 1);
  const lapVariance = Math.max(0, lapSqSum / (lapCount || 1) - lapMean * lapMean);

  let blurLevel = 'sharp';
  if (lapVariance < 45) blurLevel = 'blurry';
  else if (lapVariance < 110) blurLevel = 'moderate';

  // 3. Document Quad Detection via Sobel Gradient + Boundary Ray Scan from edges
  const grad = new Float32Array(len);
  let gradSum = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const gx =
        -lum[i - width - 1] + lum[i - width + 1] -
        2 * lum[i - 1] + 2 * lum[i + 1] -
        lum[i + width - 1] + lum[i + width + 1];
      const gy =
        -lum[i - width - 1] - 2 * lum[i - width] - lum[i - width + 1] +
        lum[i + width - 1] + 2 * lum[i + width] + lum[i + width + 1];
      const mag = Math.sqrt(gx * gx + gy * gy);
      grad[i] = mag;
      gradSum += mag;
    }
  }
  const edgeThreshold = Math.max(45, (gradSum / len) * 2.1);

  // Sample edge peaks along outer quadrants to estimate convex document quad
  const findBoundaryPoint = (startX, startY, dx, dy, maxSteps) => {
    for (let s = 2; s < maxSteps; s++) {
      const px = Math.round(startX + dx * s);
      const py = Math.round(startY + dy * s);
      if (px <= 1 || px >= width - 2 || py <= 1 || py >= height - 2) break;
      if (grad[py * width + px] > edgeThreshold) {
        return { x: px / width, y: py / height };
      }
    }
    return null;
  };

  // Scan top/bottom/left/right margins inward to detect dark/cluttered border around document
  const topLeftCandidates = [];
  const topRightCandidates = [];
  const bottomLeftCandidates = [];
  const bottomRightCandidates = [];

  for (let k = 0.08; k <= 0.35; k += 0.04) {
    const px = Math.floor(width * k);
    const py = Math.floor(height * k);
    const pTopLeft = findBoundaryPoint(px, 2, 0, 1, Math.floor(height * 0.38));
    if (pTopLeft) topLeftCandidates.push({ x: k, y: pTopLeft.y });

    const pxR = Math.floor(width * (1 - k));
    const pTopRight = findBoundaryPoint(pxR, 2, 0, 1, Math.floor(height * 0.38));
    if (pTopRight) topRightCandidates.push({ x: 1 - k, y: pTopRight.y });

    const pBotLeft = findBoundaryPoint(px, height - 3, 0, -1, Math.floor(height * 0.38));
    if (pBotLeft) bottomLeftCandidates.push({ x: k, y: pBotLeft.y });

    const pBotRight = findBoundaryPoint(pxR, height - 3, 0, -1, Math.floor(height * 0.38));
    if (pBotRight) bottomRightCandidates.push({ x: 1 - k, y: pBotRight.y });

    const pLeftTop = findBoundaryPoint(2, py, 1, 0, Math.floor(width * 0.38));
    if (pLeftTop) topLeftCandidates.push({ x: pLeftTop.x, y: k });

    const pRightTop = findBoundaryPoint(width - 3, py, -1, 0, Math.floor(width * 0.38));
    if (pRightTop) topRightCandidates.push({ x: pRightTop.x, y: k });
  }

  const pickMedianEdge = (list, fallbackX, fallbackY, mode) => {
    if (!list || list.length === 0) return { x: fallbackX, y: fallbackY };
    const xs = list.map((p) => p.x).sort((a, b) => a - b);
    const ys = list.map((p) => p.y).sort((a, b) => a - b);
    const x = mode.includes('left') ? xs[Math.floor(xs.length * 0.35)] : xs[Math.floor(xs.length * 0.65)];
    const y = mode.includes('top') ? ys[Math.floor(ys.length * 0.35)] : ys[Math.floor(ys.length * 0.65)];
    return {
      x: clamp(x, 0.01, 0.99),
      y: clamp(y, 0.01, 0.99)
    };
  };

  let corners = {
    tl: pickMedianEdge(topLeftCandidates, 0.03, 0.03, 'top-left'),
    tr: pickMedianEdge(topRightCandidates, 0.97, 0.03, 'top-right'),
    br: pickMedianEdge(bottomRightCandidates, 0.97, 0.97, 'bottom-right'),
    bl: pickMedianEdge(bottomLeftCandidates, 0.03, 0.97, 'bottom-left')
  };

  // Sanity guard: ensure quad spans meaningful area (> 25% of image) and isn't inverted
  const spanW = Math.min(corners.tr.x - corners.tl.x, corners.br.x - corners.bl.x);
  const spanH = Math.min(corners.bl.y - corners.tl.y, corners.br.y - corners.tr.y);
  const edgeDetected = spanW > 0.35 && spanH > 0.35;
  if (!edgeDetected) {
    corners = {
      tl: { x: 0.02, y: 0.02 },
      tr: { x: 0.98, y: 0.02 },
      br: { x: 0.98, y: 0.98 },
      bl: { x: 0.02, y: 0.98 }
    };
  }

  // Detect perspective distortion severity
  const topWidth = Math.hypot(corners.tr.x - corners.tl.x, corners.tr.y - corners.tl.y);
  const botWidth = Math.hypot(corners.br.x - corners.bl.x, corners.br.y - corners.bl.y);
  const leftHeight = Math.hypot(corners.bl.x - corners.tl.x, corners.bl.y - corners.tl.y);
  const rightHeight = Math.hypot(corners.br.x - corners.tr.x, corners.br.y - corners.tr.y);
  const perspectiveSkew = Math.max(
    Math.abs(topWidth - botWidth) / Math.max(0.01, topWidth, botWidth),
    Math.abs(leftHeight - rightHeight) / Math.max(0.01, leftHeight, rightHeight)
  );

  // 4. Skew angle
  const skewAngle = estimateSkewAngle(lum, width, height);

  // 5. Resolution & Overall Quality Score
  const minDim = Math.min(origWidth || width, origHeight || height);
  const isLowRes = minDim < 800;
  let qualityLabel = 'Excellent';
  let qualityStatus = 'good';
  const warnings = [];

  if (blurLevel === 'blurry') {
    warnings.push('Image looks blurry — try sharpening or re-capturing');
    qualityLabel = 'Blurry';
    qualityStatus = 'warning';
  }
  if (isLowRes) {
    warnings.push(`Low resolution (${origWidth}×${origHeight}px)`);
    if (qualityStatus === 'good') {
      qualityLabel = 'Low Res';
      qualityStatus = 'warning';
    }
  }
  if (meanLum < 75 || darkCount / len > 0.45) {
    warnings.push('Low lighting detected — Document Enhance recommended');
    if (qualityStatus === 'good') {
      qualityLabel = 'Dark Lighting';
      qualityStatus = 'fair';
    }
  } else if (meanLum > 225 || brightCount / len > 0.55) {
    warnings.push('Overexposed highlights detected');
  }
  if (stdLum < 25) {
    warnings.push('Low contrast — Contrast or B&W mode recommended');
  }

  return {
    corners,
    edgeDetected,
    perspectiveSkew: Math.round(perspectiveSkew * 100),
    skewAngle,
    orientation: (origWidth || width) > (origHeight || height) ? 'landscape' : 'portrait',
    laplacianVariance: Math.round(lapVariance),
    blurLevel,
    meanLuminance: Math.round(meanLum),
    contrastStd: Math.round(stdLum),
    isLowRes,
    qualityLabel,
    qualityStatus,
    warnings
  };
}

/**
 * Solves 3x3 planar homography mapping destination rectangle (0..outW, 0..outH)
 * back to source image quad coordinates (tl, tr, br, bl) for clean inverse bilinear sampling.
 */
function solvePerspectiveHomography(dstPts, srcPts) {
  const A = [];
  const b = [];

  for (let i = 0; i < 4; i++) {
    const x = dstPts[i].x;
    const y = dstPts[i].y;
    const u = srcPts[i].x;
    const v = srcPts[i].y;

    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }

  // Gaussian elimination with partial pivoting (8x8)
  const n = 8;
  for (let col = 0; col < n; col++) {
    let maxRow = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(A[row][col]) > Math.abs(A[maxRow][col])) {
        maxRow = row;
      }
    }
    [A[col], A[maxRow]] = [A[maxRow], A[col]];
    [b[col], b[maxRow]] = [b[maxRow], b[col]];

    const pivot = A[col][col];
    if (Math.abs(pivot) < 1e-10) return null;

    for (let j = col; j < n; j++) A[col][j] /= pivot;
    b[col] /= pivot;

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = A[row][col];
      for (let j = col; j < n; j++) {
        A[row][j] -= factor * A[col][j];
      }
      b[row] -= factor * b[col];
    }
  }

  return [b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], 1];
}

/**
 * Warps source RGBA buffer via 4-corner perspective quad into a rectified rectangle.
 */
function warpPerspectiveRGBA(srcData, srcW, srcH, corners) {
  const tl = { x: corners.tl.x * srcW, y: corners.tl.y * srcH };
  const tr = { x: corners.tr.x * srcW, y: corners.tr.y * srcH };
  const br = { x: corners.br.x * srcW, y: corners.br.y * srcH };
  const bl = { x: corners.bl.x * srcW, y: corners.bl.y * srcH };

  // Identity bypass if untouched full image
  const isFullRect =
    corners.tl.x <= 0.002 && corners.tl.y <= 0.002 &&
    corners.tr.x >= 0.998 && corners.tr.y <= 0.002 &&
    corners.br.x >= 0.998 && corners.br.y >= 0.998 &&
    corners.bl.x <= 0.002 && corners.bl.y >= 0.998;

  if (isFullRect) {
    return { data: new Uint8ClampedArray(srcData), width: srcW, height: srcH };
  }

  const wTop = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const wBot = Math.hypot(br.x - bl.x, br.y - bl.y);
  const hLeft = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  const hRight = Math.hypot(br.x - tr.x, br.y - tr.y);

  const outW = Math.max(16, Math.round(Math.max(wTop, wBot)));
  const outH = Math.max(16, Math.round(Math.max(hLeft, hRight)));

  const dstPts = [
    { x: 0, y: 0 },
    { x: outW - 1, y: 0 },
    { x: outW - 1, y: outH - 1 },
    { x: 0, y: outH - 1 }
  ];
  const srcPts = [tl, tr, br, bl];
  const H = solvePerspectiveHomography(dstPts, srcPts);

  if (!H) {
    return { data: new Uint8ClampedArray(srcData), width: srcW, height: srcH };
  }

  const outData = new Uint8ClampedArray(outW * outH * 4);
  const maxSrcX = srcW - 1.001;
  const maxSrcY = srcH - 1.001;

  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const denom = H[6] * x + H[7] * y + H[8] || 1;
      const sx = (H[0] * x + H[1] * y + H[2]) / denom;
      const sy = (H[3] * x + H[4] * y + H[5]) / denom;
      const dstIdx = (y * outW + x) * 4;

      if (sx < 0 || sy < 0 || sx > maxSrcX || sy > maxSrcY) {
        outData[dstIdx] = 255;
        outData[dstIdx + 1] = 255;
        outData[dstIdx + 2] = 255;
        outData[dstIdx + 3] = 255;
        continue;
      }

      const x0 = sx | 0;
      const y0 = sy | 0;
      const fx = sx - x0;
      const fy = sy - y0;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + srcW * 4;
      const i11 = i01 + 4;

      outData[dstIdx] = srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11;
      outData[dstIdx + 1] = srcData[i00 + 1] * w00 + srcData[i10 + 1] * w10 + srcData[i01 + 1] * w01 + srcData[i11 + 1] * w11;
      outData[dstIdx + 2] = srcData[i00 + 2] * w00 + srcData[i10 + 2] * w10 + srcData[i01 + 2] * w01 + srcData[i11 + 2] * w11;
      outData[dstIdx + 3] = 255;
    }
  }

  return { data: outData, width: outW, height: outH };
}

/**
 * Applies rotation (0/90/180/270), flips, and fine de-skew angle.
 */
function transformGeometryRGBA(srcData, srcW, srcH, rotation = 0, flipH = false, flipV = false, fineAngle = 0) {
  const rot = ((rotation % 360) + 360) % 360;
  let w = rot === 90 || rot === 270 ? srcH : srcW;
  let h = rot === 90 || rot === 270 ? srcW : srcH;

  let curData = srcData;
  if (rot !== 0 || flipH || flipV) {
    const rotated = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sx = x;
        let sy = y;
        if (rot === 90) {
          sx = y;
          sy = srcH - 1 - x;
        } else if (rot === 180) {
          sx = srcW - 1 - x;
          sy = srcH - 1 - y;
        } else if (rot === 270) {
          sx = srcW - 1 - y;
          sy = x;
        }
        if (flipH) sx = srcW - 1 - sx;
        if (flipV) sy = srcH - 1 - sy;

        const si = (sy * srcW + sx) * 4;
        const di = (y * w + x) * 4;
        rotated[di] = srcData[si];
        rotated[di + 1] = srcData[si + 1];
        rotated[di + 2] = srcData[si + 2];
        rotated[di + 3] = 255;
      }
    }
    curData = rotated;
  }

  // Fine de-skew angle rotation around center with clean white fill
  const angle = Number(fineAngle) || 0;
  if (Math.abs(angle) > 0.05) {
    const rad = (-angle * Math.PI) / 180;
    const cosA = Math.cos(rad);
    const sinA = Math.sin(rad);
    const cx = w / 2;
    const cy = h / 2;
    const out = new Uint8ClampedArray(w * h * 4);
    const maxX = w - 1.001;
    const maxY = h - 1.001;

    for (let y = 0; y < h; y++) {
      const dy = y - cy;
      for (let x = 0; x < w; x++) {
        const dx = x - cx;
        const sx = dx * cosA - dy * sinA + cx;
        const sy = dx * sinA + dy * cosA + cy;
        const di = (y * w + x) * 4;

        if (sx < 0 || sy < 0 || sx > maxX || sy > maxY) {
          out[di] = 255;
          out[di + 1] = 255;
          out[di + 2] = 255;
          out[di + 3] = 255;
          continue;
        }

        const x0 = sx | 0;
        const y0 = sy | 0;
        const fx = sx - x0;
        const fy = sy - y0;
        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;

        const i00 = (y0 * w + x0) * 4;
        const i10 = i00 + 4;
        const i01 = i00 + w * 4;
        const i11 = i01 + 4;

        out[di] = curData[i00] * w00 + curData[i10] * w10 + curData[i01] * w01 + curData[i11] * w11;
        out[di + 1] = curData[i00 + 1] * w00 + curData[i10 + 1] * w10 + curData[i01 + 1] * w01 + curData[i11 + 1] * w11;
        out[di + 2] = curData[i00 + 2] * w00 + curData[i10 + 2] * w10 + curData[i01 + 2] * w01 + curData[i11 + 2] * w11;
        out[di + 3] = 255;
      }
    }
    curData = out;
  }

  return { data: curData, width: w, height: h };
}

/**
 * Edge-preserving 3x3 bilateral-like noise smoothing.
 */
function applyNoiseReduction(data, width, height, amount) {
  const strength = clamp(amount / 100, 0, 1);
  if (strength <= 0.01) return data;

  const out = new Uint8ClampedArray(data);
  const edgeSigma = 35;

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const ci = (y * width + x) * 4;
      const cr = data[ci];
      const cg = data[ci + 1];
      const cb = data[ci + 2];

      let sumR = 0, sumG = 0, sumB = 0, wSum = 0;
      for (let ky = -1; ky <= 1; ky++) {
        for (let kx = -1; kx <= 1; kx++) {
          const ni = ((y + ky) * width + (x + kx)) * 4;
          const nr = data[ni], ng = data[ni + 1], nb = data[ni + 2];
          const diff = Math.abs(nr - cr) + Math.abs(ng - cg) + Math.abs(nb - cb);
          const weight = diff < edgeSigma * 3 ? (1 - diff / (edgeSigma * 3 + 1)) : 0.05;
          sumR += nr * weight;
          sumG += ng * weight;
          sumB += nb * weight;
          wSum += weight;
        }
      }

      out[ci] = cr * (1 - strength) + (sumR / wSum) * strength;
      out[ci + 1] = cg * (1 - strength) + (sumG / wSum) * strength;
      out[ci + 2] = cb * (1 - strength) + (sumB / wSum) * strength;
    }
  }
  return out;
}

/**
 * 3x3 unsharp-mask / Laplacian sharpen convolution.
 */
function applySharpness(data, width, height, amount) {
  const k = clamp(amount / 100, 0, 1) * 1.35;
  if (k <= 0.01) return data;

  const out = new Uint8ClampedArray(data);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = (y * width + x) * 4;
      const top = i - width * 4;
      const bot = i + width * 4;
      const left = i - 4;
      const right = i + 4;

      for (let c = 0; c < 3; c++) {
        const center = data[i + c];
        const avgNeighbors = (data[top + c] + data[bot + c] + data[left + c] + data[right + c]) * 0.25;
        const detail = center - avgNeighbors;
        out[i + c] = clamp(center + k * detail * 2.0);
      }
    }
  }
  return out;
}

/**
 * Full ultra enhancement pipeline (Modes + Exposure + Shadows + Highlights + Gamma +
 * Brightness + Contrast + Saturation + Background Cleanup + Noise Reduction + Sharpness).
 */
function enhanceRGBA(srcData, width, height, editState) {
  let data = srcData;

  // 1. Noise Reduction first so sharpening & thresholding don't amplify sensor grain
  const noiseAmount = Number(editState.noiseReduction || 0);
  if (noiseAmount > 0) {
    data = applyNoiseReduction(data, width, height, noiseAmount);
  }

  const mode = editState.filter || 'none';
  const bgCleanup = Number(editState.backgroundCleanup || 0);
  const needsLocalMean = mode === 'bw' || mode === 'doc_enhance' || bgCleanup > 0;

  let integral = null;
  let lum = null;
  if (needsLocalMean) {
    lum = buildLuminance(data, width, height);
    integral = buildIntegralImage(lum, width, height);
  }

  // Tone parameters
  // Support both old (100-centered brightness/contrast/saturation) & ultra (0-centered or normalized)
  const rawBrightness = editState.brightness !== undefined ? Number(editState.brightness) : 100;
  const rawContrast = editState.contrast !== undefined ? Number(editState.contrast) : 100;
  const rawSaturation = editState.saturation !== undefined ? Number(editState.saturation) : 100;

  const brightnessOffset = (rawBrightness - 100) * 1.4;
  const contrastFactor = Math.pow(Math.max(0.1, rawContrast / 100), 1.35);
  const saturationFactor = Math.max(0, (rawSaturation / 100) * (mode === 'color' ? 1.22 : 1.0));
  const exposureGain = Math.pow(2, Number(editState.exposure || 0) / 55);
  const shadowsAmt = Number(editState.shadows || 0) / 100;       // -1..1
  const highlightsAmt = Number(editState.highlights || 0) / 100; // -1..1
  const gammaInv = 1 / clamp(Number(editState.gamma || 1.0), 0.4, 2.5);

  const localRadius = Math.max(12, Math.round(Math.min(width, height) * 0.035));
  const cleanStrength = clamp(
    mode === 'doc_enhance' ? Math.max(0.72, bgCleanup / 100) : bgCleanup / 100,
    0,
    1
  );

  const out = new Uint8ClampedArray(data.length);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pIdx = y * width + x;
      const i = pIdx * 4;

      let r = data[i];
      let g = data[i + 1];
      let b = data[i + 2];

      // A. Mode & Background Illumination Cleanup
      if (needsLocalMean) {
        const localMean = getBoxMean(integral, width, height, x, y, localRadius);

        if (mode === 'bw') {
          // Adaptive local thresholding (clean white paper, crisp dark text even under shadows)
          const gVal = lum[pIdx];
          const adaptiveThresh = localMean * 0.87 - 6;
          const bwVal = gVal < adaptiveThresh && gVal < 210 ? 0 : 255;
          r = g = b = bwVal;
        } else if (cleanStrength > 0) {
          // Local illumination normalization + soft white-paper clamp
          const safeMean = Math.max(30, localMean);
          const normScale = Math.min(2.6, 245 / safeMean);
          const nr = clamp(r * normScale);
          const ng = clamp(g * normScale);
          const nb = clamp(b * normScale);

          // Pull near-paper highlights cleanly toward white, keep dark ink rich
          const nLum = 0.299 * nr + 0.587 * ng + 0.114 * nb;
          const boostWhite = nLum > 188 ? 255 : nLum < 120 ? 0.82 : 1.0;

          const er = boostWhite === 255 ? 255 : clamp(nr * boostWhite);
          const eg = boostWhite === 255 ? 255 : clamp(ng * boostWhite);
          const eb = boostWhite === 255 ? 255 : clamp(nb * boostWhite);

          r = r * (1 - cleanStrength) + er * cleanStrength;
          g = g * (1 - cleanStrength) + eg * cleanStrength;
          b = b * (1 - cleanStrength) + eb * cleanStrength;
        }
      }

      if (mode === 'grayscale') {
        const gray = 0.299 * r + 0.587 * g + 0.114 * b;
        r = g = b = gray;
      } else if (mode === 'auto') {
        // Smart auto document clarity boost
        r = clamp((r - 14) * 1.12);
        g = clamp((g - 14) * 1.12);
        b = clamp((b - 14) * 1.12);
      }

      // B. Exposure & Gamma
      if (exposureGain !== 1) {
        r *= exposureGain;
        g *= exposureGain;
        b *= exposureGain;
      }
      if (Math.abs(gammaInv - 1) > 0.01) {
        r = 255 * Math.pow(clamp(r) / 255, gammaInv);
        g = 255 * Math.pow(clamp(g) / 255, gammaInv);
        b = 255 * Math.pow(clamp(b) / 255, gammaInv);
      }

      // C. Shadows & Highlights selective recovery
      if (shadowsAmt !== 0 || highlightsAmt !== 0) {
        const curLum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        let delta = 0;
        if (shadowsAmt !== 0 && curLum < 0.55) {
          const weight = Math.pow(1 - curLum / 0.55, 1.5);
          delta += shadowsAmt * 70 * weight;
        }
        if (highlightsAmt !== 0 && curLum > 0.45) {
          const weight = Math.pow((curLum - 0.45) / 0.55, 1.5);
          delta += highlightsAmt * 70 * weight;
        }
        r += delta;
        g += delta;
        b += delta;
      }

      // D. Brightness & Contrast
      if (brightnessOffset !== 0 || contrastFactor !== 1) {
        r = (r - 128) * contrastFactor + 128 + brightnessOffset;
        g = (g - 128) * contrastFactor + 128 + brightnessOffset;
        b = (b - 128) * contrastFactor + 128 + brightnessOffset;
      }

      // E. Saturation (skip in monochrome modes)
      if (mode !== 'bw' && mode !== 'grayscale' && Math.abs(saturationFactor - 1) > 0.01) {
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        r = l + (r - l) * saturationFactor;
        g = l + (g - l) * saturationFactor;
        b = l + (b - l) * saturationFactor;
      }

      out[i] = clamp(r);
      out[i + 1] = clamp(g);
      out[i + 2] = clamp(b);
      out[i + 3] = 255;
    }
  }

  // 2. Sharpness last for crisp text edges
  const sharpAmount = Number(editState.sharpness || 0) + (mode === 'doc_enhance' ? 22 : 0);
  if (sharpAmount > 0) {
    return applySharpness(out, width, height, Math.min(100, sharpAmount));
  }

  return out;
}

self.onmessage = (event) => {
  const { id, type, payload } = event.data || {};
  try {
    if (type === 'ANALYZE') {
      const { buffer, width, height, origWidth, origHeight } = payload;
      const rgba = new Uint8ClampedArray(buffer);
      const result = analyzeDocument(rgba, width, height, origWidth, origHeight);
      self.postMessage({ id, ok: true, result });
      return;
    }

    if (type === 'PROCESS') {
      const { buffer, width, height, editState = {} } = payload;
      const rgba = new Uint8ClampedArray(buffer);

      // Step 1: 4-corner perspective warp (if corners set)
      const defaultCorners = {
        tl: { x: 0, y: 0 },
        tr: { x: 1, y: 0 },
        br: { x: 1, y: 1 },
        bl: { x: 0, y: 1 }
      };
      const corners = editState.corners || (editState.crop ? {
        tl: { x: editState.crop.x / 100, y: editState.crop.y / 100 },
        tr: { x: (editState.crop.x + editState.crop.width) / 100, y: editState.crop.y / 100 },
        br: { x: (editState.crop.x + editState.crop.width) / 100, y: (editState.crop.y + editState.crop.height) / 100 },
        bl: { x: editState.crop.x / 100, y: (editState.crop.y + editState.crop.height) / 100 }
      } : defaultCorners);

      const warped = warpPerspectiveRGBA(rgba, width, height, corners);

      // Step 2: Rotation, flip & fine de-skew angle
      const geom = transformGeometryRGBA(
        warped.data,
        warped.width,
        warped.height,
        editState.rotation || 0,
        Boolean(editState.flipH),
        Boolean(editState.flipV),
        editState.fineAngle || 0
      );

      // Step 3: Tone & document enhancement filters
      const finalData = enhanceRGBA(geom.data, geom.width, geom.height, editState);
      const outBuffer = finalData.buffer;

      self.postMessage(
        { id, ok: true, result: { buffer: outBuffer, width: geom.width, height: geom.height } },
        [outBuffer]
      );
      return;
    }

    self.postMessage({ id, ok: false, error: `Unknown worker message type: ${type}` });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err?.message || String(err) });
  }
};
