import { describe, expect, it } from "vitest";

import type { IpFilingTransaction, IpFilingTransactionKind } from "@/lib/api/endpoints";

import {
  applicationNumberReady,
  filingAttempts,
  filingChainFor,
  filingStage,
  isCorrectableFilingTransaction,
  isoToLocalDateTime,
  localDateTimeToIso,
  nextAttemptKey,
  nowAsLocalDateTime,
  referenceLines,
  validateFilingOccurredAt,
} from "./filing-transactions";

let serial = 0;
function tx(
  kind: IpFilingTransactionKind,
  attempt = "attempt-1",
  related: string | null = null,
): IpFilingTransaction {
  serial += 1;
  return {
    id: `tx-${serial}`,
    company_id: "company",
    docket_id: "docket",
    application_id: "application",
    transaction_kind: kind,
    attempt_key: attempt,
    idempotency_key: `key-${serial}`,
    related_transaction_id: related,
    filing_event_id: null,
    external_reference: `ref-${serial}`,
    evidence_reference: `evidence-${serial}`,
    occurred_at: `2026-12-01T05:${String(serial).padStart(2, "0")}:00Z`,
    authorized_confirmation: null,
    details_json: {},
    recorded_by_membership_id: "member",
    // Deliberately out of insertion order in some tests: created_at decides.
    created_at: `2026-12-01T06:${String(serial).padStart(2, "0")}:00Z`,
  };
}

describe("filing stage (IPLF-039I, UJ-32)", () => {
  it("starts with a submission and a fresh attempt", () => {
    const stage = filingStage([]);
    expect(stage.kind).toBe("not_started");
    expect(stage.primary).toBe("submitted");
    expect(filingChainFor(stage, "submitted", [])).toEqual({ relatedTransactionId: null, attemptKey: "attempt-1" });
  });

  it("after a submission asks for the acknowledgement; payment alone never files (UJ-32-EXC-01)", () => {
    const submitted = tx("submitted");
    const paid = tx("fee_paid", "attempt-1", submitted.id);
    let stage = filingStage([submitted]);
    expect(stage.kind).toBe("awaiting_acknowledgement");
    expect(stage.primary).toBe("acknowledgement_received");
    expect(stage.secondary).toEqual(["fee_paid", "defect_recorded", "rejected"]);
    expect(filingChainFor(stage, "fee_paid", [submitted])).toEqual({
      relatedTransactionId: submitted.id,
      attemptKey: "attempt-1",
    });
    stage = filingStage([submitted, paid]);
    expect(stage.kind).toBe("awaiting_acknowledgement");
    expect(stage.secondary).toEqual(["defect_recorded", "rejected"]);
  });

  it("acceptance references the acknowledgement of the same attempt", () => {
    const submitted = tx("submitted");
    const ack = tx("acknowledgement_received", "attempt-1", submitted.id);
    const stage = filingStage([submitted, ack]);
    expect(stage.kind).toBe("acknowledged");
    expect(stage.primary).toBe("accepted");
    expect(filingChainFor(stage, "accepted", [submitted, ack])).toEqual({
      relatedTransactionId: ack.id,
      attemptKey: "attempt-1",
    });
    // A late fee payment still references the submission, as the server requires.
    expect(filingChainFor(stage, "fee_paid", [submitted, ack]).relatedTransactionId).toBe(submitted.id);
  });

  it("a defect needs a corrective resubmission under a new attempt key (UJ-32-EXC-02)", () => {
    const submitted = tx("submitted");
    const ack = tx("acknowledgement_received", "attempt-1", submitted.id);
    const defect = tx("defect_recorded", "attempt-1", ack.id);
    const rows = [submitted, ack, defect];
    const stage = filingStage(rows);
    expect(stage.kind).toBe("needs_correction");
    expect(stage.primary).toBe("resubmitted");
    expect(filingChainFor(stage, "resubmitted", rows)).toEqual({
      relatedTransactionId: defect.id,
      attemptKey: "attempt-2",
    });
    const resubmitted = tx("resubmitted", "attempt-2", defect.id);
    const next = filingStage([...rows, resubmitted]);
    expect(next.kind).toBe("awaiting_acknowledgement");
    expect("attemptNumber" in next && next.attemptNumber).toBe(2);
    expect(filingAttempts([...rows, resubmitted])).toEqual(["attempt-1", "attempt-2"]);
  });

  it("an accepted filing takes no further steps", () => {
    const submitted = tx("submitted");
    const ack = tx("acknowledgement_received", "attempt-1", submitted.id);
    const accepted = tx("accepted", "attempt-1", ack.id);
    const stage = filingStage([accepted, submitted, ack]);
    expect(stage.kind).toBe("accepted");
    expect(stage.primary).toBeNull();
    expect(() => filingChainFor(stage, "accepted", [])).toThrow();
  });

  it("orders by the server's append order, not the backdated occurred_at", () => {
    const submitted = tx("submitted");
    const ack = tx("acknowledgement_received", "attempt-1", submitted.id);
    // Backdate the acknowledgement's occurrence before the submission's; it
    // was still appended after it.
    const backdated = { ...ack, occurred_at: "2026-11-01T00:00:00Z" };
    expect(filingStage([backdated, submitted]).kind).toBe("acknowledged");
  });

  it("never reuses an attempt key the server has seen", () => {
    const first = tx("submitted", "attempt-2");
    expect(nextAttemptKey([first])).toBe("attempt-3");
  });
});

describe("filing helpers", () => {
  it("applies IP-ID-04: a confirmed current number or an explicit pending allocation", () => {
    const application = { id: "application", source_pending_identifier_allocation: false };
    const number = {
      identifier_kind: "application" as const,
      application_id: "application",
      effective_until: null,
      reconciliation_status: "confirmed",
      raw_value: "TM/1/2026",
    };
    expect(applicationNumberReady(application, [number])).toEqual({
      ready: true,
      confirmedNumber: "TM/1/2026",
      pendingAllocation: false,
    });
    expect(applicationNumberReady(application, [{ ...number, reconciliation_status: "needs_review" }]).ready).toBe(false);
    expect(applicationNumberReady(application, [{ ...number, effective_until: "2026-12-01" }]).ready).toBe(false);
    expect(applicationNumberReady(application, [{ ...number, application_id: "other" }]).ready).toBe(false);
    expect(
      applicationNumberReady({ ...application, source_pending_identifier_allocation: true }, []),
    ).toEqual({ ready: true, confirmedNumber: null, pendingAllocation: true });
  });

  it("splits reference lines and converts local times to offset instants", () => {
    expect(referenceLines(" Form TM-A \r\n\n fee receipt ")).toEqual(["Form TM-A", "fee receipt"]);
    expect(localDateTimeToIso("2026-12-03T10:30")).toBe(new Date("2026-12-03T10:30").toISOString());
    expect(localDateTimeToIso("2026-12-03")).toBeNull();
    expect(localDateTimeToIso("not a date")).toBeNull();
    expect(nowAsLocalDateTime(new Date(2026, 11, 3, 9, 5))).toBe("2026-12-03T09:05");
    expect(isoToLocalDateTime(new Date(2026, 11, 3, 9, 5).toISOString())).toBe("2026-12-03T09:05");
  });

  it("BUG-008 validates filing occurred_at ordering, future rejection, and correctable kinds", () => {
    const now = new Date(2026, 11, 13, 12, 0, 0);
    const submittedAt = new Date(2026, 11, 10, 10, 0, 0).toISOString();
    expect(validateFilingOccurredAt("2026-12-13T12:30", { action: "submitted", now })).toBe(
      "Date and time cannot be in the future.",
    );
    expect(
      validateFilingOccurredAt("2026-12-10T09:00", { action: "fee_paid", relatedOccurredAt: submittedAt, now }),
    ).toBe("Payment date cannot be earlier than the office submission date.");
    expect(
      validateFilingOccurredAt("2026-12-10T10:30", { action: "fee_paid", relatedOccurredAt: submittedAt, now }),
    ).toBeNull();
    expect(isCorrectableFilingTransaction({ transaction_kind: "submitted" })).toBe(true);
    expect(isCorrectableFilingTransaction({ transaction_kind: "fee_paid" })).toBe(true);
    expect(isCorrectableFilingTransaction({ transaction_kind: "accepted" })).toBe(false);
  });
});
