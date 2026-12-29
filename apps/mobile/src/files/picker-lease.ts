export const DEFAULT_DOCUMENT_PICKER_LEASE_TTL_MS = 120_000;

type LeaseEntry = {
  expiresAt: number;
};

const activeLeases = new Map<symbol, LeaseEntry>();

function pruneExpired(now: number): void {
  for (const [token, entry] of activeLeases) {
    if (now >= entry.expiresAt) {
      activeLeases.delete(token);
    }
  }
}

export function acquireDocumentPickerLease(
  ttlMs: number = DEFAULT_DOCUMENT_PICKER_LEASE_TTL_MS,
  now: number = Date.now(),
): () => void {
  const boundedTtl =
    Number.isFinite(ttlMs) && ttlMs > 0
      ? Math.min(ttlMs, DEFAULT_DOCUMENT_PICKER_LEASE_TTL_MS)
      : DEFAULT_DOCUMENT_PICKER_LEASE_TTL_MS;
  pruneExpired(now);
  const token = Symbol("document-picker-lease");
  activeLeases.set(token, { expiresAt: now + boundedTtl });
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeLeases.delete(token);
  };
}

export function isDocumentPickerLeaseActive(now: number = Date.now()): boolean {
  pruneExpired(now);
  return activeLeases.size > 0;
}

export function remainingDocumentPickerLeaseMs(
  now: number = Date.now(),
): number {
  pruneExpired(now);
  let maxRemaining = 0;
  for (const entry of activeLeases.values()) {
    const remaining = entry.expiresAt - now;
    if (remaining > maxRemaining) maxRemaining = remaining;
  }
  return maxRemaining;
}

export function clearDocumentPickerLeases(): void {
  activeLeases.clear();
}
