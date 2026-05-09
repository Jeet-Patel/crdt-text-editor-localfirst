import type { Op } from "../crdt/types";

const OPS_STORE = "ops";
const META_STORE = "meta";
const VERSION = 2;

const USER_ID_KEY = "user-id";

export interface OpStore {
  loadAllOps(): Promise<Op[]>;
  appendOps(ops: Op[]): Promise<void>;
  clear(): Promise<void>;
  close(): void;
  getUserId(): Promise<string | null>;
  setUserId(id: string): Promise<void>;
}

export function openOpStore(dbName = "localfirst-editor"): Promise<OpStore> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(OPS_STORE)) {
        db.createObjectStore(OPS_STORE, { autoIncrement: true });
      }
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE);
      }
    };
    req.onsuccess = () => resolve(wrap(req.result));
    req.onerror = () => reject(req.error ?? new Error("openOpStore failed"));
  });
}

function wrap(db: IDBDatabase): OpStore {
  let tail: Promise<void> = Promise.resolve();

  return {
    loadAllOps(): Promise<Op[]> {
      return new Promise((resolve, reject) => {
        const tx = db.transaction(OPS_STORE, "readonly");
        const req = tx.objectStore(OPS_STORE).getAll();
        req.onsuccess = () => resolve(req.result as Op[]);
        req.onerror = () => reject(req.error ?? new Error("loadAllOps failed"));
      });
    },

    appendOps(ops: Op[]): Promise<void> {
      const next = tail.then(
        () =>
          new Promise<void>((resolve, reject) => {
            if (ops.length === 0) return resolve();
            const tx = db.transaction(OPS_STORE, "readwrite");
            const store = tx.objectStore(OPS_STORE);
            for (const op of ops) store.add(op);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error ?? new Error("appendOps failed"));
            tx.onabort = () => reject(tx.error ?? new Error("appendOps aborted"));
          }),
      );
      tail = next.catch(() => undefined);
      return next;
    },

    clear(): Promise<void> {
      return new Promise((resolve, reject) => {
        const tx = db.transaction(OPS_STORE, "readwrite");
        const req = tx.objectStore(OPS_STORE).clear();
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error ?? new Error("clear failed"));
      });
    },

    close(): void {
      db.close();
    },

    getUserId(): Promise<string | null> {
      return new Promise((resolve, reject) => {
        const tx = db.transaction(META_STORE, "readonly");
        const req = tx.objectStore(META_STORE).get(USER_ID_KEY);
        req.onsuccess = () => {
          const value = req.result;
          resolve(typeof value === "string" ? value : null);
        };
        req.onerror = () => reject(req.error ?? new Error("getUserId failed"));
      });
    },

    setUserId(id: string): Promise<void> {
      return new Promise((resolve, reject) => {
        const tx = db.transaction(META_STORE, "readwrite");
        const req = tx.objectStore(META_STORE).put(id, USER_ID_KEY);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error ?? new Error("setUserId failed"));
        tx.onerror = () => reject(tx.error ?? new Error("setUserId tx failed"));
      });
    },
  };
}
