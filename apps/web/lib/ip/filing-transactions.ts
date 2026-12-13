import type {
  IpFilingConfirmationKind,
  IpFilingPreparationKind,
  IpFilingTransaction,
  IpFilingTransactionKind,
  IpIdentifier,
  TrademarkApplication,
} from "@/lib/api/endpoints";

/**
 * Where a trademark application's filing stands, derived from its appended
 * filing transactions. The order rules mirror the server
 * (`ip_lifecycle._validate_filing_transaction_chain`):
 * - a submission opens an attempt;
 * - fee payment, acknowledgement, defect and rejection reference the
 *   attempt's submission (or its acknowledgement);
 * - a defect or rejection can only be cured by a corrective resubmission
 *   under a new attempt key;
 * - acceptance references the attempt's acknowledgement and is the only
 *   transaction that makes the application Filed.
 */

export const FILING_KIND_LABEL: Record<IpFilingTransactionKind, string> = {
  submitted: "Submitted to the office",
  fee_paid: "Official fee paid",
  resubmitted: "Corrective resubmission",
  acknowledgement_received: "Office acknowledgement received",
  defect_recorded: "Defect raised by the office",
  rejected: "Rejected by the office",
  accepted: "Filing accepted",
};

export type FilingAction =
  | "submitted"
  | "fee_paid"
  | "acknowledgement_received"
  | "defect_recorded"
  | "rejected"
  | "resubmitted"
  | "accepted";

export const PREPARATION_ACTIONS: ReadonlySet<FilingAction> = new Set<FilingAction>([
  "submitted",
  "fee_paid",
  "resubmitted",
]);

export function isPreparationAction(
  action: FilingAction,
): action is IpFilingPreparationKind {
  return PREPARATION_ACTIONS.has(action);
}

export function isConfirmationAction(
  action: FilingAction,
): action is IpFilingConfirmationKind {
  return !PREPARATION_ACTIONS.has(action);
}

export type FilingStage =
  | { kind: "not_started"; primary: "submitted"; secondary: FilingAction[] }
  | {
      kind: "awaiting_acknowledgement";
      attemptKey: string;
      attemptNumber: number;
      submission: IpFilingTransaction;
      primary: "acknowledgement_received";
      secondary: FilingAction[];
    }
  | {
      kind: "acknowledged";
      attemptKey: string;
      attemptNumber: number;
      submission: IpFilingTransaction;
      acknowledgement: IpFilingTransaction;
      primary: "accepted";
      secondary: FilingAction[];
    }
  | {
      kind: "needs_correction";
      attemptKey: string;
      attemptNumber: number;
      issue: IpFilingTransaction;
      primary: "resubmitted";
      secondary: FilingAction[];
    }
  | { kind: "accepted"; acceptance: IpFilingTransaction; primary: null; secondary: FilingAction[] };

function chronological(rows: IpFilingTransaction[]): IpFilingTransaction[] {
  // Created order is the server's append order; occurred_at may be backdated.
  return [...rows].sort((left, right) =>
    left.created_at.localeCompare(right.created_at) || left.id.localeCompare(right.id),
  );
}

/** The attempts in the order they were opened (submission, then each resubmission). */
export function filingAttempts(rows: IpFilingTransaction[]): string[] {
  const keys: string[] = [];
  for (const row of chronological(rows)) {
    if ((row.transaction_kind === "submitted" || row.transaction_kind === "resubmitted")
      && !keys.includes(row.attempt_key)) {
      keys.push(row.attempt_key);
    }
  }
  return keys;
}

/** A fresh attempt key that the server has not seen on this application. */
export function nextAttemptKey(rows: IpFilingTransaction[]): string {
  const used = new Set(rows.map((row) => row.attempt_key));
  let number = filingAttempts(rows).length + 1;
  while (used.has(`attempt-${number}`)) number += 1;
  return `attempt-${number}`;
}

export function filingStage(rows: IpFilingTransaction[]): FilingStage {
  const ordered = chronological(rows);
  const acceptance = ordered.find((row) => row.transaction_kind === "accepted");
  if (acceptance) return { kind: "accepted", acceptance, primary: null, secondary: [] };
  const attempts = filingAttempts(ordered);
  if (attempts.length === 0) {
    return { kind: "not_started", primary: "submitted", secondary: [] };
  }
  const attemptKey = attempts[attempts.length - 1];
  const attemptNumber = attempts.length;
  const current = ordered.filter((row) => row.attempt_key === attemptKey);
  const submission = [...current]
    .reverse()
    .find((row) => row.transaction_kind === "submitted" || row.transaction_kind === "resubmitted")!;
  const issue = [...current]
    .reverse()
    .find((row) => row.transaction_kind === "defect_recorded" || row.transaction_kind === "rejected");
  if (issue) {
    return { kind: "needs_correction", attemptKey, attemptNumber, issue, primary: "resubmitted", secondary: [] };
  }
  const feePaid = current.some((row) => row.transaction_kind === "fee_paid");
  const acknowledgement = [...current]
    .reverse()
    .find((row) => row.transaction_kind === "acknowledgement_received");
  if (acknowledgement) {
    return {
      kind: "acknowledged",
      attemptKey,
      attemptNumber,
      submission,
      acknowledgement,
      primary: "accepted",
      secondary: [...(feePaid ? [] : ["fee_paid" as const]), "defect_recorded", "rejected"],
    };
  }
  return {
    kind: "awaiting_acknowledgement",
    attemptKey,
    attemptNumber,
    submission,
    primary: "acknowledgement_received",
    secondary: [...(feePaid ? [] : ["fee_paid" as const]), "defect_recorded", "rejected"],
  };
}

/** The transaction a new action must reference, and the attempt key it must carry. */
export function filingChainFor(
  stage: FilingStage,
  action: FilingAction,
  rows: IpFilingTransaction[],
): { relatedTransactionId: string | null; attemptKey: string } {
  switch (stage.kind) {
    case "not_started":
      return { relatedTransactionId: null, attemptKey: nextAttemptKey(rows) };
    case "needs_correction":
      return { relatedTransactionId: stage.issue.id, attemptKey: nextAttemptKey(rows) };
    case "awaiting_acknowledgement":
      return { relatedTransactionId: stage.submission.id, attemptKey: stage.attemptKey };
    case "acknowledged":
      return {
        relatedTransactionId:
          action === "fee_paid" ? stage.submission.id : stage.acknowledgement.id,
        attemptKey: stage.attemptKey,
      };
    case "accepted":
      throw new Error("An accepted filing takes no further filing transactions.");
  }
}

/** Same rule as `ip_records.assert_application_can_enter_filed_phase`. */
export function applicationNumberReady(
  application: Pick<TrademarkApplication, "id" | "source_pending_identifier_allocation">,
  identifiers: Pick<
    IpIdentifier,
    "identifier_kind" | "application_id" | "effective_until" | "reconciliation_status" | "raw_value"
  >[],
): { ready: boolean; confirmedNumber: string | null; pendingAllocation: boolean } {
  const confirmed = identifiers.find(
    (row) =>
      row.identifier_kind === "application"
      && row.application_id === application.id
      && row.effective_until === null
      && row.reconciliation_status === "confirmed",
  );
  return {
    ready: Boolean(confirmed) || application.source_pending_identifier_allocation,
    confirmedNumber: confirmed?.raw_value ?? null,
    pendingAllocation: application.source_pending_identifier_allocation,
  };
}

/** Lines of a multi-line reference field: trimmed, blank lines dropped. */
export function referenceLines(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/**
 * A `datetime-local` value (local wall time, no zone) as an ISO instant. The
 * API rejects a time without an offset, so the browser's offset is applied.
 */
export function localDateTimeToIso(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value)) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/** The current local time as a `datetime-local` value, to the minute. */
export function nowAsLocalDateTime(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

/** Convert an ISO timestamp to a local `datetime-local` input value (YYYY-MM-DDTHH:mm). */
export function isoToLocalDateTime(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return nowAsLocalDateTime();
  return nowAsLocalDateTime(parsed);
}

/** Pre-acceptance transactions may be corrected via the append-only corrections endpoint (BUG-008). */
export function isCorrectableFilingTransaction(
  row: Pick<IpFilingTransaction, "transaction_kind">,
): boolean {
  return row.transaction_kind !== "accepted";
}

const RELATED_ORDER_MESSAGE: Record<FilingAction, string> = {
  submitted: "Submission date cannot be earlier than the previous filing step.",
  fee_paid: "Payment date cannot be earlier than the office submission date.",
  acknowledgement_received: "Acknowledgement date cannot be earlier than the office submission date.",
  defect_recorded: "Defect date cannot be earlier than the related filing step.",
  rejected: "Rejection date cannot be earlier than the related filing step.",
  resubmitted: "Resubmission date cannot be earlier than the office defect or rejection date.",
  accepted: "Acceptance date cannot be earlier than the office acknowledgement date.",
};

/**
 * Validate a filing transaction's `occurred_at` local datetime input:
 * - must be a valid datetime-local value,
 * - must not be in the future,
 * - must not precede its related predecessor transaction,
 * - when correcting an existing transaction, must not follow any dependent child transaction.
 */
export function validateFilingOccurredAt(
  localValue: string,
  opts: {
    action: FilingAction;
    relatedOccurredAt?: string | null;
    earliestDependentOccurredAt?: string | null;
    now?: Date;
  },
): string | null {
  const iso = localDateTimeToIso(localValue);
  if (!iso) return "Enter a valid date and time.";
  const instant = new Date(iso);
  const now = opts.now ?? new Date();
  if (instant.getTime() > now.getTime()) {
    return "Date and time cannot be in the future.";
  }
  if (opts.relatedOccurredAt) {
    const related = new Date(opts.relatedOccurredAt);
    if (!Number.isNaN(related.getTime()) && instant.getTime() < related.getTime()) {
      return RELATED_ORDER_MESSAGE[opts.action];
    }
  }
  if (opts.earliestDependentOccurredAt) {
    const dependent = new Date(opts.earliestDependentOccurredAt);
    if (!Number.isNaN(dependent.getTime()) && instant.getTime() > dependent.getTime()) {
      return "Date and time cannot be later than a subsequent filing transaction that depends on it.";
    }
  }
  return null;
}
