/**
 * Online Print Management System - Image Processing Utilities
 * Canvas-based non-destructive operations: crop, rotate, flip, filters, batch transforms.
 */

/**
 * Loads an image from a URL, Blob, or Data URL.
 */
export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(new Error('Failed to load image: ' + err));
    img.src = src;
  });
}

/**
 * Default editing transformation state for an image.
 */
export function createDefaultEditState() {
  return {
    rotation: 0,        // 0, 90, 180, 270
    flipH: false,
    flipV: false,
    crop: null,         // { x, y, width, height } in percentage (0 to 100) or null
    filter: 'none',     // 'none' | 'grayscale' | 'bw' | 'auto'
    brightness: 100,    // 0 to 200 (100 = normal)
    contrast: 100,      // 0 to 200 (100 = normal)
    saturation: 100     // 0 to 200 (100 = normal)
  };
}

/**
 * Applies transformations (crop, rotation, flip, CSS-level & pixel filters) onto an offscreen canvas.
 * Returns the final processed HTMLCanvasElement.
 */
export async function renderProcessedImage(imageSource, editState = {}) {
  const img = imageSource instanceof Image ? imageSource : await loadImage(imageSource);
  const state = { ...createDefaultEditState(), ...editState };

  const origWidth = img.naturalWidth || img.width;
  const origHeight = img.naturalHeight || img.height;

  // 1. Calculate crop box in pixels
  let cropX = 0;
  let cropY = 0;
  let cropW = origWidth;
  let cropH = origHeight;

  if (state.crop && state.crop.width > 0 && state.crop.height > 0) {
    cropX = Math.max(0, Math.round((state.crop.x / 100) * origWidth));
    cropY = Math.max(0, Math.round((state.crop.y / 100) * origHeight));
    cropW = Math.min(origWidth - cropX, Math.round((state.crop.width / 100) * origWidth));
    cropH = Math.min(origHeight - cropY, Math.round((state.crop.height / 100) * origHeight));
  }

  // 2. Determine canvas dimensions after rotation
  const isSwapped = state.rotation === 90 || state.rotation === 270;
  const canvasWidth = isSwapped ? cropH : cropW;
  const canvasHeight = isSwapped ? cropW : cropH;

  const canvas = document.createElement('canvas');
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvasWidth, canvasHeight);

  // 3. Setup CSS filters (brightness, contrast, saturation)
  const filters = [];
  if (state.brightness !== 100) filters.push(`brightness(${state.brightness}%)`);
  if (state.contrast !== 100) filters.push(`contrast(${state.contrast}%)`);
  if (state.saturation !== 100) filters.push(`saturate(${state.saturation}%)`);
  if (state.filter === 'grayscale') filters.push('grayscale(100%)');

  if (filters.length > 0) {
    ctx.filter = filters.join(' ');
  }

  // 4. Apply geometric transformations (center, rotate, flip)
  ctx.save();
  ctx.translate(canvasWidth / 2, canvasHeight / 2);
  ctx.rotate((state.rotation * Math.PI) / 180);
  ctx.scale(state.flipH ? -1 : 1, state.flipV ? -1 : 1);

  // Draw the cropped portion centered
  ctx.drawImage(
    img,
    cropX, cropY, cropW, cropH,
    -cropW / 2, -cropH / 2, cropW, cropH
  );
  ctx.restore();
  ctx.filter = 'none';

  // 5. Special pixel-level filters: High-Contrast Black & White or Auto-Enhance
  if (state.filter === 'bw' || state.filter === 'auto') {
    const imgData = ctx.getImageData(0, 0, canvasWidth, canvasHeight);
    const data = imgData.data;

    if (state.filter === 'bw') {
      // Clean high-contrast threshold for documents/text
      for (let i = 0; i < data.length; i += 4) {
        const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        const val = gray > 140 ? 255 : 0;
        data[i] = val;
        data[i + 1] = val;
        data[i + 2] = val;
      }
    } else if (state.filter === 'auto') {
      // Auto-enhancement: normalize contrast histogram
      let min = 255;
      let max = 0;
      for (let i = 0; i < data.length; i += 4) {
        const v = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        if (v < min) min = v;
        if (v > max) max = v;
      }
      const range = max - min || 1;
      for (let i = 0; i < data.length; i += 4) {
        data[i] = Math.min(255, Math.max(0, ((data[i] - min) / range) * 255));
        data[i + 1] = Math.min(255, Math.max(0, ((data[i + 1] - min) / range) * 255));
        data[i + 2] = Math.min(255, Math.max(0, ((data[i + 2] - min) / range) * 255));
      }
    }
    ctx.putImageData(imgData, 0, 0);
  }

  return canvas;
}

/**
 * Converts a canvas to a high-quality DataURL (JPEG or PNG).
 */
export function canvasToDataUrl(canvas, format = 'image/jpeg', quality = 0.95) {
  return canvas.toDataURL(format, quality);
}

/**
 * Converts a canvas to a Blob.
 */
export function canvasToBlob(canvas, format = 'image/jpeg', quality = 0.95) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), format, quality);
  });
}
