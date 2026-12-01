/**
 * Online Print Management System - IndexedDB Order Document Storage
 * Provides persistent high-capacity browser storage (500MB+) for PDF documents,
 * eliminating localStorage 5MB quota limitations and ensuring print previews never fail.
 */

const DB_NAME = 'SubiPrintOrders_Vault';
const DB_VERSION = 1;
const STORE_NAME = 'order_documents';

// Synchronous memory cache for instant turn-around
const memoryDocCache = new Map();

function openOrdersDb() {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      resolve(null);
      return;
    }
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'orderId' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = (err) => {
        console.warn('[OrderVault] IndexedDB open error:', err);
        resolve(null);
      };
    } catch (e) {
      console.warn('[OrderVault] IndexedDB unavailable:', e);
      resolve(null);
    }
  });
}

/**
 * Stores a full PDF Data URL or Blob in IndexedDB by orderId.
 */
export async function storeOrderDocument(orderId, pdfDataUrl) {
  if (!orderId || !pdfDataUrl) return false;
  memoryDocCache.set(String(orderId), pdfDataUrl);
  try {
    const db = await openOrdersDb();
    if (!db) return true;
    return new Promise((resolve) => {
      const tx = db.transaction([STORE_NAME], 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put({
        orderId: String(orderId),
        pdfDataUrl,
        savedAt: Date.now()
      });
      tx.oncomplete = () => resolve(true);
      tx.onerror = (e) => {
        console.warn('[OrderVault] Store failed:', e);
        resolve(true); // memory cache still succeeded
      };
    });
  } catch (e) {
    console.warn('[OrderVault] Store error:', e);
    return true;
  }
}

/**
 * Retrieves a stored PDF Data URL from IndexedDB by orderId.
 */
export async function getOrderDocument(orderId) {
  if (!orderId) return null;
  const key = String(orderId);
  if (memoryDocCache.has(key)) {
    return memoryDocCache.get(key);
  }
  try {
    const db = await openOrdersDb();
    if (!db) return null;
    return new Promise((resolve) => {
      const tx = db.transaction([STORE_NAME], 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        if (req.result && req.result.pdfDataUrl) {
          memoryDocCache.set(key, req.result.pdfDataUrl);
          resolve(req.result.pdfDataUrl);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    });
  } catch (e) {
    console.warn('[OrderVault] Get error:', e);
    return null;
  }
}

/**
 * Attaches or updates a document for an existing order.
 */
export async function updateOrderDocument(orderId, pdfDataUrl) {
  return await storeOrderDocument(orderId, pdfDataUrl);
}
