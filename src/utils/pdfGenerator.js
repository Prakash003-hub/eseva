/**
 * Ultra Image Editing – Symbol Print: Print-Ready A4 PDF Generator (pdf-lib)
 * Assembles edited pages into ISO A4 (210 x 297 mm) PDFs preserving exact page order,
 * layout formatting, margins, orientation, and target DPI quality.
 */

import { PDFDocument, rgb } from 'pdf-lib';
import { renderProcessedImage, canvasToBlob } from './imageEditor';

// Standard ISO A4 dimensions in millimeters & PDF points (1 mm = 72 / 25.4 pt)
export const A4_WIDTH_MM = 210;
export const A4_HEIGHT_MM = 297;
const MM_TO_PT = 72 / 25.4;

export const LAYOUT_OPTIONS = [
  { id: '1-per-page', name: '1 per page', desc: '1 document/photo centered on A4 sheet' },
  { id: '2-per-page', name: '2 per page', desc: '2 pages per A4 sheet (Top & Bottom)' },
  { id: '4-per-page', name: '4 per page', desc: '4 pages per A4 sheet (2x2 Grid)' },
  { id: 'full-page', name: 'Full Page Fit', desc: 'Maximized on A4 with minimal margin' },
  { id: 'passport', name: 'Passport Photos', desc: '35x45mm photo grid with cut guides' },
  { id: 'id-card', name: 'ID Card (Front & Back)', desc: 'Standard 85.6x54mm cards centered' }
];

function fitIntoBox(imgWidth, imgHeight, boxWidth, boxHeight) {
  const imgRatio = imgWidth / (imgHeight || 1);
  const boxRatio = boxWidth / (boxHeight || 1);

  let w, h;
  if (imgRatio > boxRatio) {
    w = boxWidth;
    h = boxWidth / imgRatio;
  } else {
    h = boxHeight;
    w = boxHeight * imgRatio;
  }
  return { width: w, height: h };
}

function blobToUint8Array(blob) {
  return blob.arrayBuffer().then((buf) => new Uint8Array(buf));
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Failed to encode PDF data URL'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Renders an edited page canvas and embeds it cleanly into a pdf-lib PDFDocument.
 * Avoids lossy re-compression on crisp B&W / PNG-appropriate scans when using Original quality.
 */
async function embedCanvasIntoPdf(pdfDoc, canvas, qualityMode) {
  const jpegQuality = qualityMode === 'original' ? 0.96 : qualityMode === 'high' ? 0.90 : 0.78;
  const blob = await canvasToBlob(canvas, 'image/jpeg', jpegQuality);
  const bytes = await blobToUint8Array(blob);
  const embedded = await pdfDoc.embedJpg(bytes);
  return { embedded, width: canvas.width, height: canvas.height };
}

/**
 * Generates one multi-page print-ready A4 PDF using pdf-lib.
 */
export async function generateA4PdfFromImages({
  images = [],
  layout = '1-per-page',
  orientation = 'portrait', // 'portrait' | 'landscape'
  marginMm = 10,
  quality = 'high',         // 'original' | 'high' | 'standard'
  onProgress = null
}) {
  if (!images || images.length === 0) {
    throw new Error('No pages provided for PDF generation');
  }

  const isLandscape = orientation === 'landscape';
  const pageWidthMm = isLandscape ? A4_HEIGHT_MM : A4_WIDTH_MM;
  const pageHeightMm = isLandscape ? A4_WIDTH_MM : A4_HEIGHT_MM;
  const pageW = pageWidthMm * MM_TO_PT;
  const pageH = pageHeightMm * MM_TO_PT;

  // Target pixel cap aligned to 300 DPI A4 (~2480x3508) vs fast standard (~1650px)
  const maxDim = quality === 'original' ? 3200 : quality === 'high' ? 2480 : 1650;

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle('Symbol Print - Scanned Document');
  pdfDoc.setCreator('Symbol Print Ultra Scanner');

  const prepared = [];
  for (let i = 0; i < images.length; i++) {
    if (typeof onProgress === 'function') {
      onProgress({ current: i + 1, total: images.length, phase: 'rendering' });
    }
    const item = images[i];
    const source = item.originalUrl || item.previewUrl || item.dataUrl || item.file;
    const canvas = await renderProcessedImage(source, item.editState || {}, { maxDim });
    const embeddedObj = await embedCanvasIntoPdf(pdfDoc, canvas, quality);
    prepared.push(embeddedObj);
  }

  if (typeof onProgress === 'function') {
    onProgress({ current: images.length, total: images.length, phase: 'assembling' });
  }

  // Note: pdf-lib Y-axis starts at BOTTOM-LEFT (0, 0), whereas mm helpers above use TOP-LEFT.
  const drawTopDownImage = (page, embedded, xMm, yMmTop, wMm, hMm) => {
    const xPt = xMm * MM_TO_PT;
    const wPt = wMm * MM_TO_PT;
    const hPt = hMm * MM_TO_PT;
    const yPt = pageH - (yMmTop * MM_TO_PT) - hPt;
    page.drawImage(embedded, { x: xPt, y: yPt, width: wPt, height: hPt });
  };

  const drawTopDownRect = (page, xMm, yMmTop, wMm, hMm, thickness = 0.5, grayLevel = 0.78) => {
    const xPt = xMm * MM_TO_PT;
    const wPt = wMm * MM_TO_PT;
    const hPt = hMm * MM_TO_PT;
    const yPt = pageH - (yMmTop * MM_TO_PT) - hPt;
    page.drawRectangle({
      x: xPt,
      y: yPt,
      width: wPt,
      height: hPt,
      borderColor: rgb(grayLevel, grayLevel, grayLevel),
      borderWidth: thickness
    });
  };

  if (layout === 'passport') {
    const photoWidth = 35;
    const photoHeight = 45;
    const gapX = 6;
    const gapY = 8;
    const cols = isLandscape ? 6 : 4;
    const rows = isLandscape ? 3 : 4;

    const gridWidth = cols * photoWidth + (cols - 1) * gapX;
    const startX = (pageWidthMm - gridWidth) / 2;
    const startY = 18;

    for (let idx = 0; idx < prepared.length; idx++) {
      const page = pdfDoc.addPage([pageW, pageH]);
      const item = prepared[idx];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = startX + c * (photoWidth + gapX);
          const y = startY + r * (photoHeight + gapY);
          drawTopDownImage(page, item.embedded, x, y, photoWidth, photoHeight);
          drawTopDownRect(page, x, y, photoWidth, photoHeight, 0.35, 0.82);
        }
      }
    }
  } else if (layout === 'id-card') {
    const cardWidth = 85.6;
    const cardHeight = 54;
    const gapY = 15;

    for (let i = 0; i < prepared.length; i += 2) {
      const page = pdfDoc.addPage([pageW, pageH]);
      const hasSecond = i + 1 < prepared.length;
      const totalH = hasSecond ? 2 * cardHeight + gapY : cardHeight;
      const startX = (pageWidthMm - cardWidth) / 2;
      const startY = (pageHeightMm - totalH) / 2;

      drawTopDownImage(page, prepared[i].embedded, startX, startY, cardWidth, cardHeight);
      drawTopDownRect(page, startX, startY, cardWidth, cardHeight, 0.6, 0.7);

      if (hasSecond) {
        const y2 = startY + cardHeight + gapY;
        drawTopDownImage(page, prepared[i + 1].embedded, startX, y2, cardWidth, cardHeight);
        drawTopDownRect(page, startX, y2, cardWidth, cardHeight, 0.6, 0.7);
      }
    }
  } else if (layout === '2-per-page') {
    const availableWidth = pageWidthMm - marginMm * 2;
    const slotHeight = (pageHeightMm - marginMm * 2 - 8) / 2;

    for (let i = 0; i < prepared.length; i += 2) {
      const page = pdfDoc.addPage([pageW, pageH]);

      const p1 = prepared[i];
      const dims1 = fitIntoBox(p1.width, p1.height, availableWidth, slotHeight);
      const x1 = marginMm + (availableWidth - dims1.width) / 2;
      const y1 = marginMm + (slotHeight - dims1.height) / 2;
      drawTopDownImage(page, p1.embedded, x1, y1, dims1.width, dims1.height);

      if (i + 1 < prepared.length) {
        const p2 = prepared[i + 1];
        const dims2 = fitIntoBox(p2.width, p2.height, availableWidth, slotHeight);
        const x2 = marginMm + (availableWidth - dims2.width) / 2;
        const y2 = marginMm + slotHeight + 8 + (slotHeight - dims2.height) / 2;
        drawTopDownImage(page, p2.embedded, x2, y2, dims2.width, dims2.height);
      }
    }
  } else if (layout === '4-per-page') {
    const gap = 6;
    const slotWidth = (pageWidthMm - marginMm * 2 - gap) / 2;
    const slotHeight = (pageHeightMm - marginMm * 2 - gap) / 2;

    for (let i = 0; i < prepared.length; i += 4) {
      const page = pdfDoc.addPage([pageW, pageH]);

      for (let s = 0; s < 4; s++) {
        const idx = i + s;
        if (idx >= prepared.length) break;
        const col = s % 2;
        const row = Math.floor(s / 2);

        const item = prepared[idx];
        const dims = fitIntoBox(item.width, item.height, slotWidth, slotHeight);

        const boxX = marginMm + col * (slotWidth + gap);
        const boxY = marginMm + row * (slotHeight + gap);

        const imgX = boxX + (slotWidth - dims.width) / 2;
        const imgY = boxY + (slotHeight - dims.height) / 2;
        drawTopDownImage(page, item.embedded, imgX, imgY, dims.width, dims.height);
      }
    }
  } else {
    // '1-per-page' or 'full-page'
    const effMargin = layout === 'full-page' ? Math.min(marginMm, 3) : marginMm;
    const availW = pageWidthMm - effMargin * 2;
    const availH = pageHeightMm - effMargin * 2;

    for (let i = 0; i < prepared.length; i++) {
      const page = pdfDoc.addPage([pageW, pageH]);
      const item = prepared[i];
      const dims = fitIntoBox(item.width, item.height, availW, availH);
      const x = effMargin + (availW - dims.width) / 2;
      const y = effMargin + (availH - dims.height) / 2;
      drawTopDownImage(page, item.embedded, x, y, dims.width, dims.height);
    }
  }

  const pdfBytes = await pdfDoc.save();
  const blob = new Blob([pdfBytes], { type: 'application/pdf' });
  const dataUrl = await blobToDataUrl(blob);

  return {
    pdf: pdfDoc,
    blob,
    dataUrl,
    pageCount: pdfDoc.getPageCount(),
    fileSizeBytes: blob.size,
    fileSizeFormatted: (blob.size / (1024 * 1024)).toFixed(2) + ' MB'
  };
}
