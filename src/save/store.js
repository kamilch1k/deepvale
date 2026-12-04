// One IndexedDB record holding the current world. Every call resolves (null / false on failure) and never
// throws, so the game runs normally when storage is blocked (private windows, disabled site data).
const DB_NAME = 'deepvale';
const DB_VERSION = 1;
const STORE = 'saves';
const SLOT = 'world';
// Some browsers leave an open request pending forever when storage is blocked; boot must not wait on it.
const OPEN_TIMEOUT_MS = 3000;

function openDatabase() {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('open timed out')), OPEN_TIMEOUT_MS);
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => {
      clearTimeout(timer);
      resolve(request.result);
    };
    request.onerror = () => {
      clearTimeout(timer);
      reject(request.error);
    };
  });
}

function finished(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve(true);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

export class SaveStore {
  constructor() {
    this.opening = null;
    this.warned = false;
  }

  warn(what, error) {
    if (this.warned) return;
    this.warned = true;
    console.warn(`save: ${what} failed, playing without saves:`, error?.message ?? error);
  }

  // Through a promise so a missing or forbidden indexedDB global becomes a rejection, not a throw.
  database() {
    this.opening ??= Promise.resolve().then(openDatabase).catch((error) => {
      this.warn('opening storage', error);
      return null;
    });
    return this.opening;
  }

  async read() {
    try {
      const db = await this.database();
      if (!db) return null;
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(SLOT);
      return await new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result ?? null);
        request.onerror = () => reject(request.error);
      });
    } catch (error) {
      this.warn('reading', error);
      return null;
    }
  }

  async write(state) {
    return this.change((store) => store.put(state, SLOT), 'writing');
  }

  async clear() {
    return this.change((store) => store.delete(SLOT), 'wiping');
  }

  async change(action, what) {
    try {
      const db = await this.database();
      if (!db) return false;
      const transaction = db.transaction(STORE, 'readwrite');
      action(transaction.objectStore(STORE));
      // Commit now rather than at the next idle point: pagehide may be the last chance.
      transaction.commit?.();
      return await finished(transaction);
    } catch (error) {
      this.warn(what, error);
      return false;
    }
  }
}
