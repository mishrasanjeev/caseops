import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_DOCUMENT_PICKER_LEASE_TTL_MS,
  acquireDocumentPickerLease,
  clearDocumentPickerLeases,
  isDocumentPickerLeaseActive,
  remainingDocumentPickerLeaseMs,
} from "./picker-lease.ts";

test("document picker lease acquires, releases idempotently, and supports overlapping tokens", () => {
  clearDocumentPickerLeases();
  assert.equal(isDocumentPickerLeaseActive(1000), false);
  assert.equal(remainingDocumentPickerLeaseMs(1000), 0);

  const releaseA = acquireDocumentPickerLease(30_000, 1000);
  assert.equal(isDocumentPickerLeaseActive(1000), true);
  assert.equal(remainingDocumentPickerLeaseMs(1000), 30_000);

  const releaseB = acquireDocumentPickerLease(60_000, 5000);
  assert.equal(isDocumentPickerLeaseActive(5000), true);
  assert.equal(remainingDocumentPickerLeaseMs(5000), 60_000);

  // Releasing A leaves B active; repeated release of A is a safe no-op.
  releaseA();
  releaseA();
  assert.equal(isDocumentPickerLeaseActive(5000), true);
  assert.equal(remainingDocumentPickerLeaseMs(5000), 60_000);

  releaseB();
  assert.equal(isDocumentPickerLeaseActive(5000), false);
  assert.equal(remainingDocumentPickerLeaseMs(5000), 0);
});

test("document picker lease auto-expires after TTL even without explicit release and clamps above default max TTL", () => {
  clearDocumentPickerLeases();
  const base = 10_000;
  acquireDocumentPickerLease(999_999, base);
  assert.equal(
    remainingDocumentPickerLeaseMs(base),
    DEFAULT_DOCUMENT_PICKER_LEASE_TTL_MS,
  );
  assert.equal(
    isDocumentPickerLeaseActive(base + DEFAULT_DOCUMENT_PICKER_LEASE_TTL_MS - 1),
    true,
  );
  assert.equal(
    isDocumentPickerLeaseActive(base + DEFAULT_DOCUMENT_PICKER_LEASE_TTL_MS),
    false,
  );
  assert.equal(
    remainingDocumentPickerLeaseMs(base + DEFAULT_DOCUMENT_PICKER_LEASE_TTL_MS),
    0,
  );

  // Invalid TTL falls back safely to default bounded TTL, and clearDocumentPickerLeases wipes active leases.
  acquireDocumentPickerLease(-5, base);
  assert.equal(
    remainingDocumentPickerLeaseMs(base),
    DEFAULT_DOCUMENT_PICKER_LEASE_TTL_MS,
  );
  clearDocumentPickerLeases();
  assert.equal(isDocumentPickerLeaseActive(base), false);
});
