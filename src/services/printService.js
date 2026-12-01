/**
 * Online Print Management System - Print Service
 * Authoritative pricing calculation, order management, and payment verification.
 */

import { executeAppsScriptPost, executeAppsScriptGet } from './db.js';
import { storeOrderDocument, getOrderDocument } from '../utils/orderStorage.js';

// Default Pricing Configuration
export const DEFAULT_PRICING = {
  singleSided: {
    bw: 2,     // ₹2 per page
    colour: 10 // ₹10 per page
  },
  frontAndBack: {
    bw: 1,     // ₹1 per physical sheet
    colour: 10 // ₹10 per physical sheet
  },
  serviceChargePercent: 0.02 // 2% service charge rounded up
};

/**
 * Parses a page range string (e.g., "1-5, 8, 11-12") into an array of page numbers.
 */
export function parsePageRange(rangeStr, maxPages = 1) {
  if (!rangeStr || typeof rangeStr !== 'string' || !rangeStr.trim()) {
    return Array.from({ length: maxPages }, (_, i) => i + 1);
  }

  const parts = rangeStr.split(',');
  const pagesSet = new Set();

  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;

    if (trimmed.includes('-')) {
      const [startStr, endStr] = trimmed.split('-');
      const start = parseInt(startStr.trim(), 10);
      const end = parseInt(endStr.trim(), 10);
      if (!isNaN(start) && !isNaN(end) && start > 0 && end >= start) {
        for (let p = Math.max(1, start); p <= Math.min(maxPages, end); p++) {
          pagesSet.add(p);
        }
      }
    } else {
      const single = parseInt(trimmed, 10);
      if (!isNaN(single) && single >= 1 && single <= maxPages) {
        pagesSet.add(single);
      }
    }
  }

  const result = Array.from(pagesSet).sort((a, b) => a - b);
  return result.length > 0 ? result : Array.from({ length: maxPages }, (_, i) => i + 1);
}

/**
 * Calculates print amount according to business pricing specifications.
 * Print Amount = Applicable Rate × Billable Quantity.
 * Service Charge = 2% of Print Amount rounded UP to next whole rupee.
 * Total Payable = Print Amount + Service Charge.
 */
export function calculatePrintPrice({
  totalPages = 1,
  printType = 'single',    // 'single' | 'duplex'
  colourType = 'bw',       // 'bw' | 'colour'
  copies = 1,
  pageRange = '',
  pricing = DEFAULT_PRICING
}) {
  const safePages = Math.max(1, parseInt(totalPages, 10) || 1);
  const safeCopies = Math.max(1, parseInt(copies, 10) || 1);

  const selectedPagesList = parsePageRange(pageRange, safePages);
  const selectedPageCount = selectedPagesList.length;

  let billableQuantity = selectedPageCount;
  let rate = pricing.singleSided.bw;

  if (printType === 'duplex') {
    // Front & Back: rate per physical sheet (each sheet holds 2 pages)
    billableQuantity = Math.ceil(selectedPageCount / 2);
    rate = colourType === 'colour' ? pricing.frontAndBack.colour : pricing.frontAndBack.bw;
  } else {
    // Single-Sided: rate per page
    billableQuantity = selectedPageCount;
    rate = colourType === 'colour' ? pricing.singleSided.colour : pricing.singleSided.bw;
  }

  const printAmount = billableQuantity * rate * safeCopies;
  const serviceCharge = Math.ceil(printAmount * (pricing.serviceChargePercent || 0.02));
  const totalAmount = printAmount + serviceCharge;

  return {
    selectedPagesCount: selectedPageCount,
    billableQuantity,
    applicableRate: rate,
    copies: safeCopies,
    printAmount,
    serviceCharge,
    totalAmount
  };
}

// Local storage key for fallback/offline persistence
const PRINT_ORDERS_STORAGE_KEY = 'subi_print_orders_db';

export function getLocalPrintOrders() {
  try {
    const raw = localStorage.getItem(PRINT_ORDERS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

export function saveLocalPrintOrders(orders) {
  try {
    const safeOrders = Array.isArray(orders) ? orders.filter(Boolean) : [];
    try {
      localStorage.setItem(PRINT_ORDERS_STORAGE_KEY, JSON.stringify(safeOrders));
    } catch (quotaErr) {
      // If quota exceeded, strip heavy pdfDataUrl from localStorage so orders list is preserved
      const stripped = safeOrders.map(o => ({
        ...o,
        pdfDataUrl: o.pdfDataUrl && o.pdfDataUrl.length > 500 ? '' : o.pdfDataUrl
      }));
      localStorage.setItem(PRINT_ORDERS_STORAGE_KEY, JSON.stringify(stripped));
    }
  } catch (e) {
    console.error('Failed to save orders locally', e);
  }
}

/**
 * Generates an authoritative unique order ID: ORD-YYYYMM-XXXX
 */
export function generatePrintOrderId() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const random = Math.floor(1000 + Math.random() * 9000);
  return `ORD-${year}${month}-${random}`;
}

/**
 * Submits a new print order to Google Apps Script / Google Drive / Google Sheets.
 */
export async function submitPrintOrder(orderPayload) {
  const orderId = orderPayload.orderId || generatePrintOrderId();
  const timestamp = new Date().toISOString();

  const formattedOrder = {
    ...orderPayload,
    orderId,
    createdAt: timestamp,
    updatedAt: timestamp,
    printStatus: orderPayload.printStatus || 'Pending',
    paymentStatus: orderPayload.paymentStatus || (orderPayload.paymentMethod === 'cash' ? 'Unpaid' : 'Pending')
  };

  // 1. Persist full high-resolution PDF document in IndexedDB (500MB+ storage capacity)
  if (formattedOrder.pdfDataUrl) {
    await storeOrderDocument(orderId, formattedOrder.pdfDataUrl);
  }

  // 2. Save in local storage metadata list
  const localOrders = getLocalPrintOrders();
  localOrders.unshift(formattedOrder);
  saveLocalPrintOrders(localOrders);

  // 3. Transmit to Google Apps Script Web App
  try {
    const res = await executeAppsScriptPost('createPrintOrder', { payload: formattedOrder });
    const driveId = res?.driveFileId || res?.data?.driveFileId;
    if (driveId) {
      formattedOrder.driveFileId = driveId;
      formattedOrder.fileUrl = `https://drive.google.com/uc?export=view&id=${driveId}`;
      saveLocalPrintOrders(localOrders.map(o => o.orderId === orderId ? { ...o, driveFileId: driveId, fileUrl: formattedOrder.fileUrl } : o));
    }
    return { success: true, order: formattedOrder, driveFileId: driveId };
  } catch (err) {
    console.warn('[PrintService] Remote GAS order sync deferred/offline:', err);
  }

  return { success: true, order: formattedOrder, isLocal: true };
}

/**
 * Fetches print orders with optional filtering for Admin.
 */
export async function getPrintOrders(filter = 'all') {
  let orders = [];

  try {
    const res = await executeAppsScriptGet('getPrintOrders');
    if (Array.isArray(res)) {
      orders = res;
    } else if (res && Array.isArray(res.data)) {
      orders = res.data;
    }
  } catch (e) {
    console.warn('[PrintService] Remote GAS fetch failed, using local orders:', e);
  }

  // Merge with local orders defensively
  const localOrders = getLocalPrintOrders();
  const orderMap = new Map();

  (Array.isArray(orders) ? orders : []).forEach(o => {
    if (o && typeof o === 'object') {
      const id = o.orderId || o.Order_ID;
      if (id) orderMap.set(String(id), o);
    }
  });

  (Array.isArray(localOrders) ? localOrders : []).forEach(o => {
    if (o && typeof o === 'object') {
      const id = o.orderId || o.Order_ID;
      if (id && !orderMap.has(String(id))) {
        orderMap.set(String(id), o);
      }
    }
  });

  const all = Array.from(orderMap.values()).filter(Boolean);

  // Normalization helper with IndexedDB document restoration & Drive link resolution
  const normalized = await Promise.all(all.map(async (o) => {
    const orderId = String(o.orderId || o.Order_ID || '');
    const driveId = String(o.driveFileId || o.Drive_File_ID || o.drive_file_id || '').trim();
    let pdfDataUrl = String(o.pdfDataUrl || o.pdf_data_url || '');

    // If pdfDataUrl is not present in local storage, check IndexedDB
    if (!pdfDataUrl && orderId) {
      try {
        const cached = await getOrderDocument(orderId);
        if (cached) pdfDataUrl = cached;
      } catch (e) {}
    }

    const fileUrl = String(o.fileUrl || o.File_URL || (driveId ? `https://drive.google.com/uc?export=view&id=${driveId}` : ''));

    return {
      orderId,
      customerName: String(o.customerName || o.Customer_Name || 'Valued Customer'),
      mobileNumber: String(o.mobileNumber || o.Mobile_Number || ''),
      email: String(o.email || o.Email || ''),
      fileName: String(o.fileName || o.File_Name || 'Document.pdf'),
      driveFileId: driveId,
      fileUrl,
      pdfDataUrl,
      totalPages: Math.max(1, parseInt(o.totalPages || o.Total_Pages || 1, 10) || 1),
      copies: Math.max(1, parseInt(o.copies || o.Copies || 1, 10) || 1),
      printType: String(o.printType || o.Print_Type || 'single'),
      colourType: String(o.colourType || o.Colour_Type || 'bw'),
      paperSize: String(o.paperSize || o.Paper_Size || 'A4'),
      orientation: String(o.orientation || o.Orientation || 'portrait'),
      pageRange: String(o.pageRange || o.Page_Range || 'All'),
      printAmount: parseFloat(o.printAmount || o.Print_Amount || 0) || 0,
      serviceCharge: parseFloat(o.serviceCharge || o.Service_Charge || 0) || 0,
      totalAmount: parseFloat(o.totalAmount || o.Total_Amount || 0) || 0,
      paymentMethod: String(o.paymentMethod || o.Payment_Method || 'cash'),
      paymentStatus: String(o.paymentStatus || o.Payment_Status || 'Unpaid'),
      razorpayOrderId: String(o.razorpayOrderId || o.Razorpay_Order_ID || ''),
      razorpayPaymentId: String(o.razorpayPaymentId || o.Razorpay_Payment_ID || ''),
      printStatus: String(o.printStatus || o.Print_Status || 'Pending'),
      createdAt: o.createdAt || o.Created_Date || new Date().toISOString()
    };
  }));

  if (filter === 'all') return normalized;
  return normalized.filter(o => {
    if (filter === 'pending') return o.printStatus === 'Pending';
    if (filter === 'printing') return o.printStatus === 'Printing';
    if (filter === 'completed') return o.printStatus === 'Completed';
    if (filter === 'paid') return o.paymentStatus === 'Paid';
    if (filter === 'unpaid') return o.paymentStatus === 'Unpaid';
    return true;
  });
}

/**
 * Updates an order's print or payment status.
 */
export async function updatePrintOrderStatus(orderId, updates) {
  // 1. Update in local storage
  const local = getLocalPrintOrders();
  const updatedLocal = local.map(o => {
    if ((o.orderId || o.Order_ID) === orderId) {
      return { ...o, ...updates, updatedAt: new Date().toISOString() };
    }
    return o;
  });
  saveLocalPrintOrders(updatedLocal);

  // 2. Sync to GAS
  try {
    await executeAppsScriptPost('updatePrintOrderStatus', { orderId, ...updates });
  } catch (err) {
    console.warn('[PrintService] Remote status update deferred:', err);
  }

  return { success: true };
}

/**
 * Dynamically loads the Razorpay Checkout script if not already present.
 */
export function loadRazorpayScript() {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined' && window.Razorpay) {
      resolve(true);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}
