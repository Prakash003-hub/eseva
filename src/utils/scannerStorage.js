/**
 * IndexedDB Autosave Store for Ultra Image Editing – Symbol Print
 * Preserves original uploaded/captured Blob files separately from non-destructive edit states
 * so refreshing or navigating never loses scanned pages or degrades image quality.
 */

const DB_NAME = 'SymbolPrint_UltraScanner_DB';
const DB_VERSION = 1;
const STORE_PAGES = 'scanner_pages';
const STORE_META = 'scanner_meta';

function openScannerDb() {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(STORE_PAGES)) {
          db.createObjectStore(STORE_PAGES, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Saves all active scanner pages (preserving original Blob/File) and ordering metadata.
 */
export async function saveScannerWorkspace(pages = [], layoutSettings = {}) {
  const db = await openScannerDb();
  if (!db) return false;

  try {
    const orderIds = pages.map((p) => p.id);
    const tx = db.transaction([STORE_PAGES, STORE_META], 'readwrite');
    const pageStore = tx.objectStore(STORE_PAGES);
    const metaStore = tx.objectStore(STORE_META);

    // Clear stale pages before writing current active list
    pageStore.clear();
    pages.forEach((p, idx) => {
      const storableBlob = p.originalBlob instanceof Blob
        ? p.originalBlob
        : (p.file instanceof Blob ? p.file : null);

      pageStore.put({
        id: p.id,
        order: idx,
        name: p.name || `Page_${idx + 1}.jpg`,
        size: p.size || '',
        width: p.width || 0,
        height: p.height || 0,
        sourceType: p.sourceType || 'gallery',
        originalBlob: storableBlob,
        originalDataUrl: !storableBlob ? (p.originalUrl || p.previewUrl || '') : '',
        editState: p.editState || {},
        analysis: p.analysis || null,
        updatedAt: Date.now()
      });
    });

    metaStore.put({
      key: 'active_session',
      orderIds,
      layoutSettings,
      savedAt: Date.now()
    });

    return await new Promise((resolve) => {
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  } catch (err) {
    console.warn('[ScannerStorage] Save error:', err);
    return false;
  }
}

/**
 * Loads previously autosaved scanner pages and layout settings from IndexedDB.
 */
export async function loadScannerWorkspace() {
  const db = await openScannerDb();
  if (!db) return { pages: [], layoutSettings: null, savedAt: null };

  try {
    const tx = db.transaction([STORE_PAGES, STORE_META], 'readonly');
    const pageStore = tx.objectStore(STORE_PAGES);
    const metaStore = tx.objectStore(STORE_META);

    const [rawPages, sessionMeta] = await Promise.all([
      new Promise((resolve) => {
        const req = pageStore.getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve([]);
      }),
      new Promise((resolve) => {
        const req = metaStore.get('active_session');
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      })
    ]);

    if (!Array.isArray(rawPages) || rawPages.length === 0) {
      return { pages: [], layoutSettings: sessionMeta?.layoutSettings || null, savedAt: null };
    }

    const orderMap = new Map();
    if (Array.isArray(sessionMeta?.orderIds)) {
      sessionMeta.orderIds.forEach((id, i) => orderMap.set(id, i));
    }

    rawPages.sort((a, b) => {
      const oa = orderMap.has(a.id) ? orderMap.get(a.id) : (a.order ?? 0);
      const ob = orderMap.has(b.id) ? orderMap.get(b.id) : (b.order ?? 0);
      return oa - ob;
    });

    const pages = rawPages.map((rec) => {
      const blob = rec.originalBlob instanceof Blob ? rec.originalBlob : null;
      const originalUrl = blob ? URL.createObjectURL(blob) : rec.originalDataUrl || '';
      return {
        id: rec.id,
        file: blob,
        originalBlob: blob,
        name: rec.name,
        size: rec.size,
        width: rec.width || 0,
        height: rec.height || 0,
        sourceType: rec.sourceType || 'gallery',
        previewUrl: originalUrl,
        originalUrl,
        editState: rec.editState || {},
        analysis: rec.analysis || null
      };
    }).filter((p) => Boolean(p.originalUrl));

    return {
      pages,
      layoutSettings: sessionMeta?.layoutSettings || null,
      savedAt: sessionMeta?.savedAt || null
    };
  } catch (err) {
    console.warn('[ScannerStorage] Load error:', err);
    return { pages: [], layoutSettings: null, savedAt: null };
  }
}

/**
 * Clears saved workspace after order submission or user Reset.
 */
export async function clearScannerWorkspace() {
  const db = await openScannerDb();
  if (!db) return false;
  try {
    const tx = db.transaction([STORE_PAGES, STORE_META], 'readwrite');
    tx.objectStore(STORE_PAGES).clear();
    tx.objectStore(STORE_META).clear();
    return await new Promise((resolve) => {
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  } catch {
    return false;
  }
}
