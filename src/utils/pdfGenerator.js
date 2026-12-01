/**
 * Online Print Management System - High-Quality Image-to-PDF Generator
 * Generates ISO A4 (210 x 297 mm) multi-page PDFs using jsPDF and Canvas.
 */

import { jsPDF } from 'jspdf';
import { renderProcessedImage, canvasToDataUrl } from './imageEditor';

// Standard A4 dimensions in millimeters
export const A4_WIDTH_MM = 210;
export const A4_HEIGHT_MM = 297;

/**
 * Available Layout Configurations:
 * - '1-per-page': Single image centered on A4 sheet
 * - '2-per-page': Two images per A4 sheet (top & bottom)
 * - '4-per-page': Four images per A4 sheet (2x2 grid)
 * - 'passport': 35x45mm passport photos in a neat printable grid
 * - 'id-card': Front and back ID cards (85.6 x 54 mm) centered
 * - 'full-page': Image filling A4 page with minimal border
 */
export const LAYOUT_OPTIONS = [
  { id: '1-per-page', name: '1 per page', desc: '1 image centered on A4 sheet' },
  { id: '2-per-page', name: '2 per page', desc: '2 images per A4 sheet (Top & Bottom)' },
  { id: '4-per-page', name: '4 per page', desc: '4 images per A4 sheet (2x2 Grid)' },
  { id: 'full-page', name: 'Full Page Fit', desc: 'Maximized on A4 with minimal margin' },
  { id: 'passport', name: 'Passport Photos', desc: '35x45mm photo grid with cut lines' },
  { id: 'id-card', name: 'ID Card (Front & Back)', desc: 'Standard 85.6x54mm cards centered' }
];

/**
 * Calculates bounding box inside an area preserving aspect ratio.
 */
function fitIntoBox(imgWidth, imgHeight, boxWidth, boxHeight) {
  const imgRatio = imgWidth / imgHeight;
  const boxRatio = boxWidth / boxHeight;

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

/**
 * Generates an A4 PDF from a list of image items.
 * Each item: { file, previewUrl, editState }
 */
export async function generateA4PdfFromImages({
  images = [],
  layout = '1-per-page',
  orientation = 'portrait', // 'portrait' | 'landscape'
  marginMm = 10,
  quality = 'high'          // 'original' | 'high' | 'standard'
}) {
  if (!images || images.length === 0) {
    throw new Error('No images provided for PDF generation');
  }

  const isLandscape = orientation === 'landscape';
  const pageWidth = isLandscape ? A4_HEIGHT_MM : A4_WIDTH_MM;
  const pageHeight = isLandscape ? A4_WIDTH_MM : A4_HEIGHT_MM;

  const pdf = new jsPDF({
    orientation: isLandscape ? 'landscape' : 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true
  });

  const qualityFactor = quality === 'original' ? 0.98 : quality === 'high' ? 0.92 : 0.82;

  // Process and render all images through the image editor
  const processedCanvases = [];
  for (let i = 0; i < images.length; i++) {
    const item = images[i];
    const source = item.previewUrl || item.dataUrl || item.file;
    const canvas = await renderProcessedImage(source, item.editState || {});
    processedCanvases.push(canvas);
  }

  // --- LAYOUT RENDERING ---

  if (layout === 'passport') {
    // Passport photo layout: 35 x 45 mm photos with thin cutting border
    const photoWidth = 35;
    const photoHeight = 45;
    const gapX = 6;
    const gapY = 8;
    const cols = 4;
    const rows = 4; // 16 photos per A4 page

    const gridWidth = cols * photoWidth + (cols - 1) * gapX;
    const startX = (pageWidth - gridWidth) / 2;
    const startY = 20;

    let canvasIdx = 0;
    let pageCount = 1;

    while (canvasIdx < processedCanvases.length) {
      if (pageCount > 1) {
        pdf.addPage('a4', isLandscape ? 'landscape' : 'portrait');
      }

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const canvas = processedCanvases[canvasIdx % processedCanvases.length];
          const imgData = canvasToDataUrl(canvas, 'image/jpeg', qualityFactor);

          const x = startX + c * (photoWidth + gapX);
          const y = startY + r * (photoHeight + gapY);

          pdf.addImage(imgData, 'JPEG', x, y, photoWidth, photoHeight, undefined, 'FAST');
          // Draw thin cut guides
          pdf.setDrawColor(210, 210, 210);
          pdf.setLineWidth(0.1);
          pdf.rect(x, y, photoWidth, photoHeight);
        }
      }
      canvasIdx += 1;
      pageCount++;
    }
  } else if (layout === 'id-card') {
    // ID Card layout: standard 85.6 x 54 mm (Front & Back)
    const cardWidth = 85.6;
    const cardHeight = 54;
    const gapY = 15;

    let canvasIdx = 0;
    let pageCount = 1;

    while (canvasIdx < processedCanvases.length) {
      if (pageCount > 1) {
        pdf.addPage('a4', isLandscape ? 'landscape' : 'portrait');
      }

      const totalH = 2 * cardHeight + gapY;
      const startX = (pageWidth - cardWidth) / 2;
      const startY = (pageHeight - totalH) / 2;

      // Front card
      const frontCanvas = processedCanvases[canvasIdx];
      const frontData = canvasToDataUrl(frontCanvas, 'image/jpeg', qualityFactor);
      pdf.addImage(frontData, 'JPEG', startX, startY, cardWidth, cardHeight, undefined, 'FAST');
      pdf.setDrawColor(180, 180, 180);
      pdf.setLineWidth(0.2);
      pdf.rect(startX, startY, cardWidth, cardHeight);

      // Back card (if available)
      if (canvasIdx + 1 < processedCanvases.length) {
        const backCanvas = processedCanvases[canvasIdx + 1];
        const backData = canvasToDataUrl(backCanvas, 'image/jpeg', qualityFactor);
        const y2 = startY + cardHeight + gapY;
        pdf.addImage(backData, 'JPEG', startX, y2, cardWidth, cardHeight, undefined, 'FAST');
        pdf.rect(startX, y2, cardWidth, cardHeight);
        canvasIdx += 2;
      } else {
        canvasIdx += 1;
      }
      pageCount++;
    }
  } else if (layout === '2-per-page') {
    // 2 images per page: stacked top & bottom
    const availableWidth = pageWidth - marginMm * 2;
    const slotHeight = (pageHeight - marginMm * 2 - 8) / 2;

    for (let i = 0; i < processedCanvases.length; i += 2) {
      if (i > 0) {
        pdf.addPage('a4', isLandscape ? 'landscape' : 'portrait');
      }

      // Slot 1 (Top)
      const canvas1 = processedCanvases[i];
      const dims1 = fitIntoBox(canvas1.width, canvas1.height, availableWidth, slotHeight);
      const x1 = marginMm + (availableWidth - dims1.width) / 2;
      const y1 = marginMm + (slotHeight - dims1.height) / 2;
      pdf.addImage(canvasToDataUrl(canvas1, 'image/jpeg', qualityFactor), 'JPEG', x1, y1, dims1.width, dims1.height, undefined, 'FAST');

      // Slot 2 (Bottom)
      if (i + 1 < processedCanvases.length) {
        const canvas2 = processedCanvases[i + 1];
        const dims2 = fitIntoBox(canvas2.width, canvas2.height, availableWidth, slotHeight);
        const x2 = marginMm + (availableWidth - dims2.width) / 2;
        const y2 = marginMm + slotHeight + 8 + (slotHeight - dims2.height) / 2;
        pdf.addImage(canvasToDataUrl(canvas2, 'image/jpeg', qualityFactor), 'JPEG', x2, y2, dims2.width, dims2.height, undefined, 'FAST');
      }
    }
  } else if (layout === '4-per-page') {
    // 4 images per page (2x2 grid)
    const gap = 6;
    const slotWidth = (pageWidth - marginMm * 2 - gap) / 2;
    const slotHeight = (pageHeight - marginMm * 2 - gap) / 2;

    for (let i = 0; i < processedCanvases.length; i += 4) {
      if (i > 0) {
        pdf.addPage('a4', isLandscape ? 'landscape' : 'portrait');
      }

      for (let s = 0; s < 4; s++) {
        const idx = i + s;
        if (idx >= processedCanvases.length) break;

        const col = s % 2;
        const row = Math.floor(s / 2);

        const canvas = processedCanvases[idx];
        const dims = fitIntoBox(canvas.width, canvas.height, slotWidth, slotHeight);

        const boxX = marginMm + col * (slotWidth + gap);
        const boxY = marginMm + row * (slotHeight + gap);

        const imgX = boxX + (slotWidth - dims.width) / 2;
        const imgY = boxY + (slotHeight - dims.height) / 2;

        pdf.addImage(canvasToDataUrl(canvas, 'image/jpeg', qualityFactor), 'JPEG', imgX, imgY, dims.width, dims.height, undefined, 'FAST');
      }
    }
  } else {
    // Default '1-per-page' or 'full-page'
    const effMargin = layout === 'full-page' ? Math.min(marginMm, 4) : marginMm;
    const availW = pageWidth - effMargin * 2;
    const availH = pageHeight - effMargin * 2;

    for (let i = 0; i < processedCanvases.length; i++) {
      if (i > 0) {
        pdf.addPage('a4', isLandscape ? 'landscape' : 'portrait');
      }

      const canvas = processedCanvases[i];
      const dims = fitIntoBox(canvas.width, canvas.height, availW, availH);
      const x = effMargin + (availW - dims.width) / 2;
      const y = effMargin + (availH - dims.height) / 2;

      pdf.addImage(canvasToDataUrl(canvas, 'image/jpeg', qualityFactor), 'JPEG', x, y, dims.width, dims.height, undefined, 'FAST');
    }
  }

  const totalPages = pdf.getNumberOfPages();
  const blob = pdf.output('blob');
  const dataUrl = pdf.output('datauristring');

  return {
    pdf,
    blob,
    dataUrl,
    pageCount: totalPages,
    fileSizeBytes: blob.size,
    fileSizeFormatted: (blob.size / (1024 * 1024)).toFixed(2) + ' MB'
  };
}
