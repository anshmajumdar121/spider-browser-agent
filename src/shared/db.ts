// shared/db.ts
// Tiny IndexedDB wrapper, no external dependencies.
//
// Schema:
//   db: 'spider'
//   stores:
//     'messages' (keyPath: 'id', index 'byCreatedAt' on createdAt)
//
// Why IDB and not chrome.storage.local? `chrome.storage.local` is capped at
// ~10MB and is slow for many small writes. IDB handles hundreds of MB and
// has indexes for efficient range queries.
//
// Why no `idb` library? The API surface we need is small — open, put,
// getAll-by-range, clear. Wrapping it ourselves saves a dependency.

import type { ChatMessage } from './types';

const DB_NAME = 'spider';
const DB_VERSION = 1;
const STORE_MESSAGES = 'messages';

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_MESSAGES)) {
        const store = db.createObjectStore(STORE_MESSAGES, { keyPath: 'id' });
        store.createIndex('byCreatedAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IDB open failed'));
  });
  return dbPromise;
}

/** Promisify an IDBRequest. */
function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IDB request failed'));
  });
}

/** Put (insert or replace) a chat message. Idempotent on id. */
export async function putMessage(m: ChatMessage): Promise<void> {
  const db = await open();
  const tx = db.transaction(STORE_MESSAGES, 'readwrite');
  tx.objectStore(STORE_MESSAGES).put(m);
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IDB tx failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IDB tx aborted'));
  });
}

/** Get all messages ordered by createdAt ascending. Optionally limit. */
export async function getAllMessages(limit?: number): Promise<ChatMessage[]> {
  const db = await open();
  const tx = db.transaction(STORE_MESSAGES, 'readonly');
  const idx = tx.objectStore(STORE_MESSAGES).index('byCreatedAt');
  const all = await wrap(idx.getAll());
  // getAll on an index returns values; they're already sorted by the index key.
  return typeof limit === 'number' ? all.slice(-limit) : all;
}

/** Clear all chat messages. Returns count removed. */
export async function clearMessages(): Promise<number> {
  const db = await open();
  const tx = db.transaction(STORE_MESSAGES, 'readwrite');
  const store = tx.objectStore(STORE_MESSAGES);
  const count = await wrap(store.count());
  store.clear();
  await new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  return count;
}

/**
 * LRU evict — keep the newest `max` messages by createdAt.
 * Called after each insert to keep the store bounded.
 */
export async function evictOlderThan(max: number): Promise<number> {
  const db = await open();
  const tx = db.transaction(STORE_MESSAGES, 'readwrite');
  const store = tx.objectStore(STORE_MESSAGES);
  const total = await wrap(store.count());
  if (total <= max) return 0;
  const idx = store.index('byCreatedAt');
  const toRemove = total - max;
  let removed = 0;

  await new Promise<void>((resolve, reject) => {
    const cur = idx.openCursor();
    cur.onsuccess = () => {
      const cursor = cur.result;
      if (!cursor || removed >= toRemove) return resolve();
      cursor.delete();
      removed += 1;
      cursor.continue();
    };
    cur.onerror = () => reject(cur.error);
  });

  return removed;
}
