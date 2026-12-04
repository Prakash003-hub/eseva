/**
 * Ultra Image Editing – Symbol Print: Image Processing & CV Bridge
 * Combines Web Worker pixel processing + optional OpenCV.js WASM edge detection
 * with full non-destructive edit state support (perspective, de-skew, modes, tone, cleanup).
 */

let workerInstance = null;
let jobSeq = 0;
const pendingJobs = new Map();

function getProcessorWorker() {
  if (typeof Worker === 'undefined') return null;
  if (!workerInstance) {
    workerInstance = new Worker(
      new URL('../workers/imageProcessor.worker.js', import.meta.url),
      { type: 'module' }
    );
    workerInstance.onmessage = (event) => {
      const { id, ok, result, error } = event.data || {};
      const handler = pendingJobs.get(id);
      if (!handler) return;
      pendingJobs.delete(id);
      if (ok) handler.resolve(result);
      else handler.reject(new Error(error || 'Image worker failure'));
    };
    workerInstance.onerror = (err) => {
      for (const [, handler] of pendingJobs.entries()) {
        handler.reject(new Error(err?.message || 'Worker runtime error'));
      }
      pendingJobs.clear();
      workerInstance = null;
    };
  }
  return workerInstance;
}

function runWorkerTask(type, payload, transferables = []) {
  const worker = getProcessorWorker();
  if (!worker) {
    return Promise.reject(new Error('Web Worker unsupported in this browser'));
  }
  const id = ++jobSeq;
  return new Promise((resolve, reject) => {
    pendingJobs.set(id, { resolve, reject });
    worker.postMessage({ id, type, payload }, transferables);
  });
}

let openCvLoadPromise = null;

/**
 * Progressively loads OpenCV.js WASM in background if online; never blocks or fails offline.
 */
export function ensureOpenCvLoaded(timeoutMs = 6000) {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.cv && window.cv.Mat) return Promise.resolve(window.cv);
  if (openCvLoadPromise) return openCvLoadPromise;

  openCvLoadPromise = new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs);
    const finish = (cvObj) => {
      clearTimeout(timer);
      resolve(cvObj || null);
    };

    const existingScript = document.querySelector('script[data-opencv-loader="true"]');
    if (existingScript) {
      if (window.cv && window.cv.Mat) {
        finish(window.cv);
      } else {
        existingScript.addEventListener('load', () => {
          if (window.cv && window.cv.Mat) finish(window.cv);
          else if (window.cv) window.cv.onRuntimeInitialized = () => finish(window.cv);
          else finish(null);
        });
        existingScript.addEventListener('error', () => finish(null));
      }
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://docs.opencv.org/4.10.0/opencv.js';
    script.async = true;
    script.dataset.opencvLoader = 'true';
    script.onload = () => {
      if (window.cv && window.cv.Mat) {
        finish(window.cv);
      } else if (window.cv) {
        window.cv.onRuntimeInitialized = () => finish(window.cv);
      } else {
        finish(null);
      }
    };
    script.onerror = () => finish(null);
    document.head.appendChild(script);
  });

  return openCvLoadPromise;
}

/**
 * Loads an HTMLImageElement from URL, Blob URL, or DataURL.
 */
export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image source'));
    if (src instanceof Blob) {
      const objUrl = URL.createObjectURL(src);
      img.onload = () => {
        URL.revokeObjectURL(objUrl);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        reject(new Error('Failed to load image blob'));
      };
      img.src = objUrl;
    } else {
      img.src = src;
    }
  });
}

/**
 * Non-destructive default editing state for each document page.
 */
export function createDefaultEditState() {
  return {
    rotation: 0,           // 0, 90, 180, 270
    fineAngle: 0,          // -15 to +15 degrees (de-skew)
    flipH: false,
    flipV: false,
    crop: null,            // Legacy rectangular percentage crop { x, y, width, height }
    corners: null,         // { tl: {x,y}, tr: {x,y}, br: {x,y}, bl: {x,y} } normalized 0..1
    filter: 'none',        // 'none' | 'color' | 'grayscale' | 'bw' | 'doc_enhance' | 'auto'
    brightness: 100,       // 50..180 (100 = neutral)
    contrast: 100,         // 50..180 (100 = neutral)
    saturation: 100,       // 0..200 (100 = neutral)
    exposure: 0,           // -100..100
    shadows: 0,            // -100..100
    highlights: 0,         // -100..100
    gamma: 1.0,            // 0.5..2.2
    sharpness: 0,          // 0..100
    noiseReduction: 0,     // 0..100
    backgroundCleanup: 0   // 0..100
  };
}

/**
 * Checks whether an editState still represents an untouched identity image.
 */
export function isDefaultEditState(editState = {}) {
  const d = createDefaultEditState();
  const s = { ...d, ...editState };
  return (
    s.rotation === 0 &&
    Math.abs(s.fineAngle || 0) < 0.05 &&
    !s.flipH &&
    !s.flipV &&
    !s.crop &&
    !s.corners &&
    s.filter === 'none' &&
    s.brightness === 100 &&
    s.contrast === 100 &&
    s.saturation === 100 &&
    s.exposure === 0 &&
    s.shadows === 0 &&
    s.highlights === 0 &&
    Math.abs(s.gamma - 1.0) < 0.01 &&
    s.sharpness === 0 &&
    s.noiseReduction === 0 &&
    s.backgroundCleanup === 0
  );
}

/**
 * Attempts OpenCV.js quad contour extraction on a small analysis canvas.
 * Returns normalized { tl, tr, br, bl } or null if OpenCV isn't loaded or no clear 4-corner sheet found.
 */
function detectQuadWithOpenCv(canvas) {
  const cv = typeof window !== 'undefined' ? window.cv : null;
  if (!cv || !cv.Mat) return null;

  let src = null, gray = null, blurred = null, edged = null, contours = null, hierarchy = null;
  try {
    src = cv.imread(canvas);
    gray = new cv.Mat();
    blurred = new cv.Mat();
    edged = new cv.Mat();
    contours = new cv.MatVector();
    hierarchy = new cv.Mat();

    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY, 0);
    cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0, 0, cv.BORDER_DEFAULT);
    cv.Canny(blurred, edged, 50, 150, 3, false);

    cv.findContours(edged, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);

    const imgArea = canvas.width * canvas.height;
    let bestQuad = null;
    let bestArea = 0;

    for (let i = 0; i < contours.size(); i++) {
      const cnt = contours.get(i);
      const area = cv.contourArea(cnt, false);
      if (area < imgArea * 0.18) {
        cnt.delete();
        continue;
      }

      const peri = cv.arcLength(cnt, true);
      const approx = new cv.Mat();
      cv.approxPolyDP(cnt, approx, 0.025 * peri, true);

      if (approx.rows === 4 && area > bestArea) {
        bestArea = area;
        const pts = [];
        for (let r = 0; r < 4; r++) {
          pts.push({
            x: approx.data32S[r * 2] / canvas.width,
            y: approx.data32S[r * 2 + 1] / canvas.height
          });
        }
        bestQuad = pts;
      }
      approx.delete();
      cnt.delete();
    }

    if (!bestQuad || bestQuad.length !== 4) return null;

    // Order quad points clockwise: TL, TR, BR, BL
    const sumSorted = [...bestQuad].sort((a, b) => (a.x + a.y) - (b.x + b.y));
    const diffSorted = [...bestQuad].sort((a, b) => (a.y - a.x) - (b.y - b.x));
    return {
      tl: sumSorted[0],
      br: sumSorted[3],
      tr: diffSorted[0],
      bl: diffSorted[3]
    };
  } catch (err) {
    console.warn('[OpenCV Quad Detect]:', err);
    return null;
  } finally {
    src?.delete?.();
    gray?.delete?.();
    blurred?.delete?.();
    edged?.delete?.();
    contours?.delete?.();
    hierarchy?.delete?.();
  }
}

/**
 * Extracts raw ImageData on an analysis/render canvas scaled nicely up to maxDim.
 */
function rasterizeToCanvas(img, maxDim = 0) {
  const origW = img.naturalWidth || img.width;
  const origH = img.naturalHeight || img.height;
  let w = origW;
  let h = origH;

  if (maxDim > 0 && Math.max(origW, origH) > maxDim) {
    const scale = maxDim / Math.max(origW, origH);
    w = Math.max(16, Math.round(origW * scale));
    h = Math.max(16, Math.round(origH * scale));
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  return { canvas, ctx, width: w, height: h, origWidth: origW, origHeight: origH };
}

/**
 * Analyzes an image (document boundaries, perspective distortion, orientation, skew angle, blur & quality).
 */
export async function analyzeDocumentImage(imageSource) {
  const img = imageSource instanceof Image ? imageSource : await loadImage(imageSource);
  const { canvas, ctx, width, height, origWidth, origHeight } = rasterizeToCanvas(img, 420);
  const imgData = ctx.getImageData(0, 0, width, height);

  // Start OpenCV lazy load in parallel (never blocks offline)
  ensureOpenCvLoaded().catch(() => null);
  const openCvQuad = detectQuadWithOpenCv(canvas);

  try {
    const copyBuf = imgData.data.slice().buffer;
    const analysis = await runWorkerTask(
      'ANALYZE',
      { buffer: copyBuf, width, height, origWidth, origHeight },
      [copyBuf]
    );

    if (openCvQuad) {
      analysis.corners = openCvQuad;
      analysis.edgeDetected = true;
      analysis.engine = 'opencv+worker';
    } else {
      analysis.engine = 'cv-worker';
    }

    analysis.origWidth = origWidth;
    analysis.origHeight = origHeight;
    return analysis;
  } catch (err) {
    console.warn('[analyzeDocumentImage Fallback]:', err);
    return {
      corners: openCvQuad || {
        tl: { x: 0.03, y: 0.03 },
        tr: { x: 0.97, y: 0.03 },
        br: { x: 0.97, y: 0.97 },
        bl: { x: 0.03, y: 0.97 }
      },
      edgeDetected: Boolean(openCvQuad),
      perspectiveSkew: 0,
      skewAngle: 0,
      orientation: origWidth > origHeight ? 'landscape' : 'portrait',
      laplacianVariance: 120,
      blurLevel: 'sharp',
      meanLuminance: 140,
      contrastStd: 50,
      isLowRes: Math.min(origWidth, origHeight) < 800,
      qualityLabel: Math.min(origWidth, origHeight) < 800 ? 'Low Res' : 'Good',
      qualityStatus: Math.min(origWidth, origHeight) < 800 ? 'warning' : 'good',
      warnings: Math.min(origWidth, origHeight) < 800 ? [`Low resolution (${origWidth}×${origHeight}px)`] : [],
      origWidth,
      origHeight,
      engine: openCvQuad ? 'opencv' : 'basic'
    };
  }
}

/**
 * Applies full non-destructive transforms (perspective crop, rotate, fineAngle, flip,
 * document enhancement modes, exposure/shadows/highlights/gamma/sharpness/noise/bg cleanup)
 * in the Web Worker and returns an HTMLCanvasElement.
 */
export async function renderProcessedImage(imageSource, editState = {}, options = {}) {
  const img = imageSource instanceof Image ? imageSource : await loadImage(imageSource);
  const state = { ...createDefaultEditState(), ...editState };
  const maxDim = options.maxDim || 0; // 0 = native size; preview uses ~1100; print PDF uses ~2480-3200

  const { canvas, ctx, width, height } = rasterizeToCanvas(img, maxDim);

  // Fast-path return for completely untouched original image
  if (isDefaultEditState(state)) {
    return canvas;
  }

  try {
    const imgData = ctx.getImageData(0, 0, width, height);
    const bufferCopy = imgData.data.slice().buffer;
    const processed = await runWorkerTask(
      'PROCESS',
      { buffer: bufferCopy, width, height, editState: state },
      [bufferCopy]
    );

    const outCanvas = document.createElement('canvas');
    outCanvas.width = processed.width;
    outCanvas.height = processed.height;
    const outCtx = outCanvas.getContext('2d');
    const outImgData = new ImageData(
      new Uint8ClampedArray(processed.buffer),
      processed.width,
      processed.height
    );
    outCtx.putImageData(outImgData, 0, 0);
    return outCanvas;
  } catch (workerErr) {
    console.warn('[Worker Render Fallback -> Main Thread Canvas]:', workerErr);
    // Clean main-thread fallback for basic transforms
    const isSwapped = state.rotation === 90 || state.rotation === 270;
    const fbCanvas = document.createElement('canvas');
    fbCanvas.width = isSwapped ? height : width;
    fbCanvas.height = isSwapped ? width : height;
    const fbCtx = fbCanvas.getContext('2d');
    fbCtx.fillStyle = '#ffffff';
    fbCtx.fillRect(0, 0, fbCanvas.width, fbCanvas.height);

    const filters = [];
    if (state.brightness !== 100) filters.push(`brightness(${state.brightness}%)`);
    if (state.contrast !== 100) filters.push(`contrast(${state.contrast}%)`);
    if (state.saturation !== 100) filters.push(`saturate(${state.saturation}%)`);
    if (state.filter === 'grayscale' || state.filter === 'bw') filters.push('grayscale(100%)');
    if (filters.length) fbCtx.filter = filters.join(' ');

    fbCtx.save();
    fbCtx.translate(fbCanvas.width / 2, fbCanvas.height / 2);
    fbCtx.rotate((((state.rotation || 0) + (state.fineAngle || 0)) * Math.PI) / 180);
    fbCtx.scale(state.flipH ? -1 : 1, state.flipV ? -1 : 1);
    fbCtx.drawImage(canvas, -width / 2, -height / 2);
    fbCtx.restore();
    return fbCanvas;
  }
}

export function canvasToDataUrl(canvas, format = 'image/jpeg', quality = 0.95) {
  return canvas.toDataURL(format, quality);
}

export function canvasToBlob(canvas, format = 'image/jpeg', quality = 0.95) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), format, quality);
  });
}
