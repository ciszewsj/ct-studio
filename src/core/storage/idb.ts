import { createStore, del, get, set } from 'idb-keyval';
import type { StateStorage } from 'zustand/middleware';

const store = typeof indexedDB !== 'undefined' ? createStore('ct-studio', 'settings') : undefined;

/** Zustand `persist` storage backed by IndexedDB (falls back to memory when unavailable). */
export const idbStorage: StateStorage = {
  getItem: async (name) => (store ? ((await get<string>(name, store)) ?? null) : null),
  setItem: async (name, value) => {
    if (store) await set(name, value, store);
  },
  removeItem: async (name) => {
    if (store) await del(name, store);
  },
};
