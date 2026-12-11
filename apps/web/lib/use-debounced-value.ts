"use client";

import { useEffect, useState } from "react";

/**
 * Return `value` after it has remained unchanged for `delayMs` milliseconds.
 * Pending timers are cleared on every change and on unmount so stale updates
 * never fire after a component leaves the tree.
 */
export function useDebouncedValue<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState<T>(value);

  useEffect(() => {
    const timer = globalThis.setTimeout(() => {
      setDebounced(value);
    }, Math.max(0, delayMs));
    return () => {
      globalThis.clearTimeout(timer);
    };
  }, [value, delayMs]);

  return debounced;
}
