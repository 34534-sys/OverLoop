"use client";

import { useSyncExternalStore } from "react";

const noop = () => () => {};

/** false while React hydrates (matches server HTML), true afterwards. */
export function useHydrated() {
  return useSyncExternalStore(noop, () => true, () => false);
}
