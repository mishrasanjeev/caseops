"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { toast } from "sonner";

import { readinessReasonText } from "@/components/ip/IpAutomationReadiness";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Skeleton } from "@/components/ui/Skeleton";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage } from "@/lib/api/config";
import {
  fetchIpFilingTransactions,
  fetchIpWorkspaceReadiness,
  recordIpFilingConfirmation,
  recordIpFilingPreparation,
  updateTrademarkApplicationPhase,
  type IpDocket,
  type IpFeatureReadiness,
  type IpFilingTransaction,
  type IpIdentifier,
  type TrademarkApplication,
} from "@/lib/api/endpoints";
import {
  FILING_KIND_LABEL,
  applicationNumberReady,
  filingChainFor,
  filingStage,
  isPreparationAction,
  localDateTimeToIso,
  nowAsLocalDateTime,
  referenceLines,
  type FilingAction,
  type FilingStage,
} from "@/lib/ip/filing-transactions";

/**
 * Records a trademark application's filing with the office, one appended
 * fact at a time. The application becomes Filed only when the office's
 * acceptance is recorded with its evidence (server rule); this panel never
 * sets the phase directly.
 */

const ACTION_BUTTON: Record<FilingAction, string> = {
  submitted: "Record submission",
  fee_paid: "Record fee payment",
  acknowledgement_received: "Record acknowledgement",
  defect_recorded: "Record defect",
  rejected: "Record rejection",
  resubmitted: "Record corrective resubmission",
  accepted: "Record acceptance",
};

const REFERENCE_LABEL: Record<FilingAction, string> = {
  submitted: "Office filing reference",
  fee_paid: "Payment reference",
  acknowledgement_received: "Acknowledgement reference",
  defect_recorded: "Office communication reference",
  rejected: "Office communication reference",
  resubmitted: "Office filing reference",
  accepted: "Office acceptance reference",
};

const WHEN_LABEL: Record<FilingAction, string> = {
  submitted: "Submitted on",
  fee_paid: "Paid on",
  acknowledgement_received: "Received on",
  defect_recorded: "Raised on",
  rejected: "Rejected on",
  resubmitted: "Resubmitted on",
  accepted: "Accepted on",
};

const STAGE_SUMMARY: Record<FilingStage["kind"], string> = {
  not_started: "Not yet submitted",
  awaiting_acknowledgement: "Awaiting the office acknowledgement",
  acknowledged: "Acknowledged; acceptance not yet recorded",
  needs_correction: "The office raised an issue; a corrective resubmission is due",
  accepted: "Filed",
};

const DATE = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" });

function featureById(features: IpFeatureReadiness[] | undefined, id: string) {
  return features?.find((feature) => feature.feature_id === id);
}

/**
 * Whether the platform filing switch is on. While it is off, the generic
 * phase control still offers "Filed", so the switch stays a kill switch.
 */
export function useIpFilingOperations() {
  const readiness = useQuery({ queryKey: ["ip", "readiness"], queryFn: fetchIpWorkspaceReadiness });
  const prepare = featureById(readiness.data?.features, "filing_prepare");
  const confirm = featureById(readiness.data?.features, "filing_confirm");
  return {
    loaded: readiness.isSuccess,
    on: Boolean(prepare?.rollout_enabled && confirm?.rollout_enabled),
    prepare,
    confirm,
  };
}

function freshKey(): string {
  return globalThis.crypto.randomUUID();
}

export function IpFilingRecord({
  docket,
  application,
  identifiers,
  canWrite,
  onChanged,
}: {
  docket: IpDocket;
  application: TrademarkApplication;
  identifiers: IpIdentifier[];
  canWrite: boolean;
  onChanged: () => Promise<unknown>;
}) {
  const filing = useIpFilingOperations();
  const titleId = useId();
  const tracked = application.filing_phase !== "draft";
  // The server refuses every filing step on a closed docket or application
  // (ip_filing_docket_terminal, ip_filing_application_terminal). Closing a
  // docket leaves the application's phase as it was, so the record stays
  // readable but offers no step there.
  const closed = !docket.is_active || !application.is_active;
  const transactions = useQuery({
    queryKey: ["ip", "filing-transactions", application.id],
    queryFn: () => fetchIpFilingTransactions(application.id),
    enabled: filing.on && tracked,
  });
  const [action, setAction] = useState<FilingAction | null>(null);

  if (!filing.loaded || !filing.on) return null;
  if (!tracked && closed) return null;

  const section = (body: React.ReactNode) => (
    <section
      aria-labelledby={titleId}
      data-testid={`ip-filing-record-${application.id}`}
      className="flex min-w-0 flex-col gap-3 rounded-md border border-[var(--color-line)] p-3"
    >
      {body}
    </section>
  );

  if (!tracked) {
    return section(
      <>
        <h4 id={titleId} className="text-sm font-semibold">Filing with the office</h4>
        <p className="max-w-[65ch] text-sm text-[var(--color-mute)]">
          Move this application to pre-filing to record its filing. It becomes Filed when the
          office&apos;s acceptance is recorded here, with its evidence.
        </p>
      </>,
    );
  }

  if (transactions.isPending) {
    return section(
      <>
        <h4 id={titleId} className="text-sm font-semibold">Filing with the office</h4>
        <Skeleton className="h-16 w-full" />
      </>,
    );
  }
  if (transactions.isError) {
    return section(
      <>
        <h4 id={titleId} className="text-sm font-semibold">Filing with the office</h4>
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-[var(--color-danger-500)]">
          <span className="min-w-0 break-words">
            Could not load the filing record: {apiErrorMessage(transactions.error, "Request failed.")}
          </span>
          <Button type="button" size="sm" variant="outline" onClick={() => transactions.refetch()}>
            Try again
          </Button>
        </div>
      </>,
    );
  }

  const rows = transactions.data.transactions;
  // A legacy Filed application (filed before filing transactions), or a closed
  // record with nothing recorded, has nothing to show here.
  if ((closed || application.filing_phase !== "pre_filing") && rows.length === 0) return null;
  const stage = filingStage(rows);
  const open = !closed && application.filing_phase === "pre_filing" && stage.kind !== "accepted";

  return section(
    <>
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h4 id={titleId} className="text-sm font-semibold">Filing with the office</h4>
        <span className="text-xs text-[var(--color-mute)]" data-testid="ip-filing-stage">
          {open && "attemptNumber" in stage && stage.attemptNumber > 1 ? `Attempt ${stage.attemptNumber} · ` : ""}
          {stage.kind === "accepted" || open
            ? STAGE_SUMMARY[stage.kind]
            : closed
              ? "Record closed; no filing step can be recorded"
              : // Filed some other way (for example while the switch was off); the
                // record stays readable but has no next step.
                "Left pre-filing without a recorded acceptance"}
        </span>
      </div>
      <FilingLedger rows={rows} />
      {open && !action ? (
        <NextStep stage={stage} filing={filing} onChoose={setAction} />
      ) : null}
      {open && action ? (
        <FilingForm
          key={action}
          action={action}
          stage={stage}
          rows={rows}
          docket={docket}
          application={application}
          identifiers={identifiers}
          canWrite={canWrite}
          onCancel={() => setAction(null)}
          onRecorded={async () => {
            setAction(null);
            await onChanged();
          }}
        />
      ) : null}
    </>,
  );
}

function FilingLedger({ rows }: { rows: IpFilingTransaction[] }) {
  if (rows.length === 0) {
    return (
      <p className="max-w-[65ch] text-sm text-[var(--color-mute)]">
        Nothing is recorded yet. Record the submission once the application is filed with the
        office. The application becomes Filed only when the office&apos;s acceptance is recorded.
      </p>
    );
  }
  const ordered = [...rows].sort((left, right) =>
    left.created_at.localeCompare(right.created_at) || left.id.localeCompare(right.id),
  );
  return (
    <ol className="flex min-w-0 flex-col divide-y divide-[var(--color-line)]" aria-label="Filing record">
      {ordered.map((row, index) => (
        <li key={row.id} className="grid min-w-0 grid-cols-[2rem_minmax(0,1fr)] gap-x-2 py-2 first:pt-0 last:pb-0">
          <span className="pt-0.5 text-xs tabular-nums text-[var(--color-mute)]" aria-hidden>
            {String(index + 1).padStart(2, "0")}
          </span>
          <div className="min-w-0" data-testid={`ip-filing-entry-${row.transaction_kind}`}>
            <div className="break-words text-sm font-semibold">{FILING_KIND_LABEL[row.transaction_kind]}</div>
            <div className="break-words text-xs text-[var(--color-mute)]">
              <time dateTime={row.occurred_at} className="tabular-nums">{DATE.format(new Date(row.occurred_at))}</time>
              {" · Ref "}
              <span className="font-mono text-[var(--color-ink-2)]">{row.external_reference}</span>
            </div>
            <div className="break-words text-xs text-[var(--color-mute)]">Evidence: {row.evidence_reference}</div>
          </div>
        </li>
      ))}
    </ol>
  );
}

function NextStep({
  stage,
  filing,
  onChoose,
}: {
  stage: FilingStage;
  filing: ReturnType<typeof useIpFilingOperations>;
  onChoose: (action: FilingAction) => void;
}) {
  if (stage.primary === null) return null;
  const actions: FilingAction[] = [stage.primary, ...stage.secondary];
  const gate = (action: FilingAction) => (isPreparationAction(action) ? filing.prepare : filing.confirm);
  const blocked = actions
    .map((action) => gate(action))
    .filter((feature): feature is IpFeatureReadiness => Boolean(feature && !feature.available));
  const reasons = Array.from(new Set(blocked.map(readinessReasonText)));
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 flex-wrap gap-2">
        {actions.map((action, index) => {
          const feature = gate(action);
          if (!feature?.available) return null;
          return (
            <Button
              key={action}
              type="button"
              size="sm"
              variant={index === 0 ? "primary" : "outline"}
              onClick={() => onChoose(action)}
            >
              {ACTION_BUTTON[action]}
            </Button>
          );
        })}
      </div>
      {reasons.length ? (
        <p className="max-w-[65ch] break-words text-xs text-[var(--color-mute)]" data-testid="ip-filing-unavailable">
          {reasons.join(" ")}
        </p>
      ) : null}
    </div>
  );
}

function FilingForm({
  action,
  stage,
  rows,
  docket,
  application,
  identifiers,
  canWrite,
  onCancel,
  onRecorded,
}: {
  action: FilingAction;
  stage: FilingStage;
  rows: IpFilingTransaction[];
  docket: IpDocket;
  application: TrademarkApplication;
  identifiers: IpIdentifier[];
  canWrite: boolean;
  onCancel: () => void;
  onRecorded: () => Promise<void>;
}) {
  const queryClient = useQueryClient();
  const formId = useId();
  // One key per form: a retry after an uncertain failure replays the same
  // request instead of recording the step twice.
  const [idempotencyKey] = useState(freshKey);
  const [reference, setReference] = useState("");
  const [evidence, setEvidence] = useState("");
  const [when, setWhen] = useState(() => nowAsLocalDateTime());
  const feePaid = rows.find((row) => row.transaction_kind === "fee_paid");
  const [confirmation, setConfirmation] = useState("");
  const [documents, setDocuments] = useState("");
  const [forms, setForms] = useState(
    `${docket.current_particulars.form_key} ${docket.current_particulars.form_version}`,
  );
  const [fees, setFees] = useState(feePaid ? `Fee payment ${feePaid.external_reference}` : "");
  const [approval, setApproval] = useState("");
  const number = applicationNumberReady(application, identifiers);
  const [pendingAllocation, setPendingAllocation] = useState(false);
  const accepting = action === "accepted";

  const occurredAt = localDateTimeToIso(when);
  const missing: string[] = [];
  if (reference.trim().length < 3) missing.push(REFERENCE_LABEL[action].toLowerCase());
  if (evidence.trim().length < 3) missing.push("evidence");
  if (!occurredAt) missing.push("a valid date and time");
  if (accepting) {
    if (confirmation.trim().length < 5) missing.push("the authorised confirmation");
    if (!referenceLines(documents).length) missing.push("the filing documents");
    if (!referenceLines(forms).length) missing.push("the form version");
    if (!referenceLines(fees).length) missing.push("fee evidence or the no-fee basis");
    if (approval.trim().length < 3) missing.push("the approval reference");
    if (!number.ready && !pendingAllocation) missing.push("the application number or its pending status");
    if (!number.ready && pendingAllocation && !canWrite) missing.push("permission to update the application");
  }

  const record = useMutation({
    mutationFn: async () => {
      let applicationVersion = application.version;
      if (accepting && !number.ready && pendingAllocation) {
        // The office has not issued the number yet: record that fact on the
        // application first, the way the phase control does.
        const updated = await updateTrademarkApplicationPhase({
          applicationId: application.id,
          expectedVersion: application.version,
          filingPhase: "pre_filing",
          sourcePendingIdentifierAllocation: true,
        });
        applicationVersion = updated.version;
      }
      const chain = filingChainFor(stage, action, rows);
      const common = {
        applicationId: application.id,
        expectedLifecycleVersion: docket.lifecycle_version,
        expectedApplicationVersion: applicationVersion,
        attemptKey: chain.attemptKey,
        idempotencyKey,
        relatedTransactionId: chain.relatedTransactionId,
        externalReference: reference.trim(),
        evidenceReference: evidence.trim(),
        occurredAt: occurredAt!,
      };
      if (isPreparationAction(action)) {
        return recordIpFilingPreparation({ ...common, transactionKind: action });
      }
      return recordIpFilingConfirmation({
        ...common,
        transactionKind: action,
        authorizedConfirmation: accepting ? confirmation.trim() : null,
        documentRefs: accepting ? referenceLines(documents) : [],
        formRefs: accepting ? referenceLines(forms) : [],
        feeEvidenceRefs: accepting ? referenceLines(fees) : [],
        approvalReference: accepting ? approval.trim() : null,
      });
    },
    onSuccess: async (result) => {
      toast.success(
        result.transaction.transaction_kind === "accepted"
          ? "Filing accepted. The application is now Filed."
          : `${FILING_KIND_LABEL[result.transaction.transaction_kind]} recorded.`,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["ip", "filing-transactions", application.id] }),
        queryClient.invalidateQueries({ queryKey: ["ip", "core-records", docket.id] }),
      ]);
      await onRecorded();
    },
    onError: async () => {
      // The application version may have moved (for example after recording
      // the pending number); reload it so a corrected retry is current.
      await queryClient.invalidateQueries({ queryKey: ["ip", "core-records", docket.id] });
    },
  });

  const id = (name: string) => `${formId}-${name}`;
  return (
    <form
      aria-label={ACTION_BUTTON[action]}
      data-testid={`ip-filing-form-${action}`}
      className="@container flex min-w-0 flex-col gap-3 border-t border-[var(--color-line)] pt-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (missing.length === 0 && !record.isPending) record.mutate();
      }}
    >
      <div className="grid min-w-0 gap-3 @min-[520px]:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor={id("reference")}>{REFERENCE_LABEL[action]}</Label>
          <Input id={id("reference")} value={reference} maxLength={255} onChange={(event) => setReference(event.target.value)} />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor={id("when")}>{WHEN_LABEL[action]}</Label>
          <Input id={id("when")} type="datetime-local" value={when} onChange={(event) => setWhen(event.target.value)} />
        </div>
        <div className="flex min-w-0 flex-col gap-1 @min-[520px]:col-span-2">
          <Label htmlFor={id("evidence")}>Evidence</Label>
          <Input
            id={id("evidence")}
            value={evidence}
            maxLength={500}
            aria-describedby={id("evidence-hint")}
            onChange={(event) => setEvidence(event.target.value)}
          />
          <p id={id("evidence-hint")} className="text-xs text-[var(--color-mute)]">
            Where the proof is kept, for example the receipt document title or its location.
          </p>
        </div>
      </div>

      {accepting ? (
        <fieldset className="flex min-w-0 flex-col gap-3">
          <legend className="text-sm font-semibold">Acceptance evidence</legend>
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor={id("confirmation")}>Authorised confirmation</Label>
            <Textarea
              id={id("confirmation")}
              value={confirmation}
              maxLength={500}
              rows={2}
              onChange={(event) => setConfirmation(event.target.value)}
            />
          </div>
          <div className="grid min-w-0 gap-3 @min-[520px]:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-1">
              <Label htmlFor={id("documents")}>Filing documents (one per line)</Label>
              <Textarea id={id("documents")} value={documents} rows={2} onChange={(event) => setDocuments(event.target.value)} />
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <Label htmlFor={id("forms")}>Form version (one per line)</Label>
              <Textarea id={id("forms")} value={forms} rows={2} onChange={(event) => setForms(event.target.value)} />
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <Label htmlFor={id("fees")}>Fee evidence or no-fee basis (one per line)</Label>
              <Textarea id={id("fees")} value={fees} rows={2} onChange={(event) => setFees(event.target.value)} />
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <Label htmlFor={id("approval")}>Approval reference</Label>
              <Input id={id("approval")} value={approval} maxLength={500} onChange={(event) => setApproval(event.target.value)} />
            </div>
          </div>
          {number.confirmedNumber ? (
            <p className="text-sm">
              Application number <span className="font-mono">{number.confirmedNumber}</span> is confirmed.
            </p>
          ) : number.pendingAllocation ? (
            <p className="text-sm">The office has confirmed the application number is pending allocation.</p>
          ) : (
            <div className="flex min-w-0 flex-col gap-1" data-testid="ip-filing-number-required">
              <p className="max-w-[65ch] text-sm">
                Filed needs a confirmed application number. Record it under the application
                identifiers, or confirm the office has not allocated it yet.
              </p>
              <label className="flex min-w-0 items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={pendingAllocation}
                  disabled={!canWrite}
                  onChange={(event) => setPendingAllocation(event.target.checked)}
                />
                <span className="min-w-0 break-words">The office confirms the application number is pending allocation</span>
              </label>
            </div>
          )}
        </fieldset>
      ) : null}

      {record.isError ? (
        <p role="alert" className="break-words text-sm text-[var(--color-danger-500)]">
          {apiErrorMessage(record.error, "Could not record this filing step.")}
        </p>
      ) : null}
      {missing.length ? (
        <p className="break-words text-xs text-[var(--color-mute)]" data-testid="ip-filing-missing">
          Still needed: {missing.join(", ")}.
        </p>
      ) : null}
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={missing.length > 0 || record.isPending}>
          {record.isPending ? "Recording…" : ACTION_BUTTON[action]}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={record.isPending}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
