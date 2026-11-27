// Lokale Speicherung in IndexedDB: Dokumente + Metadaten (für die Notizliste).

const DB_NAME = 'faltnotiz';
const DB_VERSION = 1;
let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('docs')) db.createObjectStore('docs', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(stores, mode, fn) {
  return open().then(
    (db) =>
      new Promise((resolve, reject) => {
        const t = db.transaction(stores, mode);
        let result;
        Promise.resolve(fn(t)).then((r) => (result = r));
        t.oncomplete = () => resolve(result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      })
  );
}

const req2p = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

export async function listMeta() {
  const all = await tx(['meta'], 'readonly', (t) => req2p(t.objectStore('meta').getAll()));
  return (all || []).sort((a, b) => b.updated - a.updated);
}

export function getDoc(id) {
  return tx(['docs'], 'readonly', (t) => req2p(t.objectStore('docs').get(id)));
}

export function saveDoc(doc, thumb) {
  const meta = { id: doc.id, title: doc.title, updated: doc.updated, created: doc.created, theme: doc.theme, thumb };
  return tx(['docs', 'meta'], 'readwrite', (t) => {
    t.objectStore('docs').put(doc);
    t.objectStore('meta').put(meta);
  });
}

export function deleteDoc(id) {
  return tx(['docs', 'meta'], 'readwrite', (t) => {
    t.objectStore('docs').delete(id);
    t.objectStore('meta').delete(id);
  });
}

export async function requestPersistence() {
  try {
    if (navigator.storage && navigator.storage.persist) await navigator.storage.persist();
  } catch (_) {
    /* egal */
  }
}
