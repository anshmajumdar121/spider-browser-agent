// selectors/store.ts
// Persist element fingerprints in IndexedDB so adaptive selectors survive
// browser restarts. Uses a dedicated database (separate from chat DB).

import type { ElementFingerprint } from './fingerprint';

const DB_NAME = 'spider-selectors';
const STORE_NAME = 'fingerprints';
const DB_VERSION = 1;

interface StoredFingerprint {
  key: string;                      // `${domain}:${selectorId}`
  fingerprint: ElementFingerprint;
  lastUsed: number;                 // Date.now()
  successCount: number;             // how many times relocation succeeded
}

// Module-level DB promise for connection reuse.
let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });

  return dbPromise;
}

/**
 * Save (or update) a fingerprint for the given domain + selector target.
 */
export async function saveFingerprint(
  domain: string,
  selectorId: string,
  fp: ElementFingerprint,
): Promise<void> {
  const db = await openDB();
  const key = `${domain}:${selectorId}`;

  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);

    // Try to read existing record to preserve successCount
    const getReq = store.get(key);
    getReq.onsuccess = () => {
      const existing = getReq.result as StoredFingerprint | undefined;
      const record: StoredFingerprint = {
        key,
        fingerprint: fp,
        lastUsed: Date.now(),
        successCount: existing ? existing.successCount + 1 : 1,
      };
      store.put(record);
    };

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Load a stored fingerprint for the given domain + selector target.
 */
export async function loadFingerprint(
  domain: string,
  selectorId: string,
): Promise<ElementFingerprint | null> {
  const db = await openDB();
  const key = `${domain}:${selectorId}`;

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(key);

    req.onsuccess = () => {
      const record = req.result as StoredFingerprint | undefined;
      resolve(record ? record.fingerprint : null);
    };
    req.onerror = () => reject(req.error);
  });
}

/**
 * Remove fingerprints older than `maxAge` milliseconds.
 */
export async function clearExpiredFingerprints(maxAge: number): Promise<void> {
  const db = await openDB();
  const cutoff = Date.now() - maxAge;

  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const cursorReq = store.openCursor();

    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor) return; // done iterating
      const record = cursor.value as StoredFingerprint;
      if (record.lastUsed < cutoff) {
        cursor.delete();
      }
      cursor.continue();
    };

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
