"use client";

import { useSyncExternalStore } from "react";

// Browser-local state (cart, wishlist). Every localStorage access is wrapped in try/catch so
// the UI keeps working when storage is blocked; an in-memory fallback keeps the session usable.

export const CART_KEY = "request-cart:v1";
export const WISHLIST_KEY = "wishlist:v1";
const CHANGE_EVENT = "local-store:change";

const memory = new Map<string, string>();

export function readRaw(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return memory.get(key) ?? null;
  }
}

export function writeRaw(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    memory.set(key, value);
  }
  try {
    window.dispatchEvent(new Event(CHANGE_EVENT));
  } catch {
    /* ignore */
  }
}

function subscribe(callback: () => void) {
  window.addEventListener(CHANGE_EVENT, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(CHANGE_EVENT, callback);
    window.removeEventListener("storage", callback);
  };
}

/** Raw string snapshot of a key (null on the server and when unset). Strings are referentially stable. */
export function useRawStore(key: string): string | null {
  return useSyncExternalStore(
    subscribe,
    () => readRaw(key),
    () => null,
  );
}
