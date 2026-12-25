"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";

import { readinessReasonText } from "@/components/ip/IpAutomationReadiness";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Skeleton } from "@/components/ui/Skeleton";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage } from "@/lib/api/config";
import { formatLegalDateTime } from "@/lib/dates";
import {
  correctIpFilingTransaction,
  fetchIpDocumentsForDocket,
  fetchIpFilingTransactions,
  fetchIpWorkspaceReadiness,
  recordIpFilingConfirmation,
  recordIpFilingPreparation,
  updateTrademarkApplicationPhase,
  type IpDocket,
  type IpDocument,
  type IpFeatureReadiness,
  type IpFilingTransaction,
  type IpIdentifier,
  type TrademarkApplication,
} from "@/lib/api/endpoints";
import { filingReferenceError, meaningfulTextError } from "@/lib/field-validation";
import {
  FILING_KIND_LABEL,
  applicationNumberReady,
  filingChainFor,
  filingStage,
  isCorrectableFilingTransaction,
  isPreparationAction,
  isoToLocalDateTime,
  localDateTimeToIso,
  nowAsLocalDateTime,
  referenceLines,
  validateFilingOccurredAt,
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

const DATE_TIME = { format: (value: Date) => formatLegalDateTime(value) };
const SELECT_CLASS =
  "h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm disabled:cursor-not-allowed disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]";
const ERROR_CLASS = "break-words text-xs text-[var(--color-danger-text)]";

function documentOptionLabel(doc: IpDocument): string {
  const displayName = doc.versions[0]?.display_name || doc.title;
  return `${displayName} (v${doc.current_version})`;
}

function evidenceDisplayText(evidenceRef: string, documents: IpDocument[]): string {
  const stripped = evidenceRef.startsWith("document:") ? evidenceRef.slice("document:".length) : evidenceRef;
  const matched = documents.find((doc) => doc.id === stripped || doc.id === evidenceRef);
  return matched ? documentOptionLabel(matched) : evidenceRef;
}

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
  const docketDocumentsQuery = useQuery({
    queryKey: ["ip", "documents", docket.id],
    queryFn: () => fetchIpDocumentsForDocket(docket.id),
    enabled: filing.on && tracked,
  });
  const availableDocuments = useMemo(
    () =>
      (docketDocumentsQuery.data?.items ?? []).filter(
        (doc) => !doc.retirement && doc.read_only_reason !== "retired",
      ),
    [docketDocumentsQuery.data],
  );
  const [action, setAction] = useState<FilingAction | null>(null);
  const [editingTxId, setEditingTxId] = useState<string | null>(null);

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

  const canEditRow = (row: IpFilingTransaction): boolean =>
    open
    && canWrite
    && isCorrectableFilingTransaction(row)
    && (isPreparationAction(row.transaction_kind)
      ? Boolean(filing.prepare?.available)
      : Boolean(filing.confirm?.available));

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
      <FilingLedger
        rows={rows}
        documents={availableDocuments}
        documentsLoading={docketDocumentsQuery.isPending}
        documentsError={docketDocumentsQuery.isError}
        onRetryDocuments={() => void docketDocumentsQuery.refetch()}
        canEditRow={canEditRow}
        editingTxId={open ? editingTxId : null}
        onStartEdit={(txId) => {
          setAction(null);
          setEditingTxId((current) => (current === txId ? null : txId));
        }}
        onCancelEdit={() => setEditingTxId(null)}
        docket={docket}
        application={application}
        onCorrected={async () => {
          setEditingTxId(null);
          await onChanged();
        }}
      />
      {open && !action && !editingTxId ? (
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
          documents={availableDocuments}
          documentsLoading={docketDocumentsQuery.isPending}
          documentsError={docketDocumentsQuery.isError}
          onRetryDocuments={() => void docketDocumentsQuery.refetch()}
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

function FilingLedger({
  rows,
  documents,
  documentsLoading,
  documentsError,
  onRetryDocuments,
  canEditRow,
  editingTxId,
  onStartEdit,
  onCancelEdit,
  docket,
  application,
  onCorrected,
}: {
  rows: IpFilingTransaction[];
  documents: IpDocument[];
  documentsLoading: boolean;
  documentsError: boolean;
  onRetryDocuments: () => void;
  canEditRow: (row: IpFilingTransaction) => boolean;
  editingTxId: string | null;
  onStartEdit: (txId: string) => void;
  onCancelEdit: () => void;
  docket: IpDocket;
  application: TrademarkApplication;
  onCorrected: () => Promise<void>;
}) {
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
      {ordered.map((row, index) => {
        const editable = canEditRow(row);
        const editing = editable && editingTxId === row.id;
        const correctionCount = row.correction_count ?? 0;
        const kindLabel = FILING_KIND_LABEL[row.transaction_kind].toLowerCase();
        return (
          <li key={row.id} className="grid min-w-0 grid-cols-[2rem_minmax(0,1fr)] gap-x-2 py-2 first:pt-0 last:pb-0">
            <span className="pt-0.5 text-xs tabular-nums text-[var(--color-mute)]" aria-hidden>
              {String(index + 1).padStart(2, "0")}
            </span>
            <div className="min-w-0" data-testid={`ip-filing-entry-${row.transaction_kind}`}>
              <div className="flex min-w-0 items-start justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="break-words text-sm font-semibold">{FILING_KIND_LABEL[row.transaction_kind]}</span>
                  {correctionCount > 0 ? (
                    <Badge tone="neutral" data-testid={`ip-filing-edited-${row.id}`}>
                      {correctionCount === 1 ? "Edited" : `Edited (${correctionCount})`}
                    </Badge>
                  ) : null}
                </div>
                {editable ? (
                  <IconButton
                    label={`Edit ${kindLabel} transaction`}
                    size="sm"
                    variant="ghost"
                    className="h-7 w-7 shrink-0 p-0"
                    onClick={() => onStartEdit(row.id)}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden />
                  </IconButton>
                ) : null}
              </div>
              <div className="break-words text-xs text-[var(--color-mute)]">
                <time dateTime={row.occurred_at} className="tabular-nums">{DATE_TIME.format(new Date(row.occurred_at))}</time>
                {" · Ref "}
                <span className="tabular-nums text-[var(--color-ink-2)]">{row.external_reference}</span>
              </div>
              <div className="break-words text-xs text-[var(--color-mute)]">
                Evidence: {evidenceDisplayText(row.evidence_reference, documents)}
              </div>
              {correctionCount > 0 && row.correction_reason ? (
                <div className="mt-0.5 break-words text-xs text-[var(--color-mute)]">
                  Last correction: {row.correction_reason}
                </div>
              ) : null}
              {editing ? (
                <FilingCorrectionForm
                  row={row}
                  rows={rows}
                  docket={docket}
                  application={application}
                  documents={documents}
                  documentsLoading={documentsLoading}
                  documentsError={documentsError}
                  onRetryDocuments={onRetryDocuments}
                  onCancel={onCancelEdit}
                  onCorrected={onCorrected}
                />
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function EvidenceDocumentSelect({
  id,
  value,
  documents,
  documentsLoading,
  documentsError,
  onRetryDocuments,
  retainedValue,
  disabled,
  onChange,
}: {
  id: string;
  value: string;
  documents: IpDocument[];
  documentsLoading: boolean;
  documentsError: boolean;
  onRetryDocuments: () => void;
  retainedValue?: string | null;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const normalizedRetained =
    retainedValue && !documents.some((doc) => doc.id === retainedValue || `document:${doc.id}` === retainedValue)
      ? retainedValue
      : null;
  const hasOptions = documents.length > 0 || Boolean(normalizedRetained);
  const hintId = `${id}-hint`;
  return (
    <div className="flex min-w-0 flex-col gap-1 @min-[520px]:col-span-2">
      <Label htmlFor={id}>Evidence</Label>
      <select
        id={id}
        className={SELECT_CLASS}
        value={value}
        disabled={disabled || documentsLoading || documentsError || !hasOptions}
        aria-describedby={hintId}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="" disabled>
          {documentsLoading
            ? "Loading trademark docket documents…"
            : documentsError
              ? "Documents could not be loaded"
              : hasOptions
                ? "Select an uploaded document"
                : "No documents available"}
        </option>
        {normalizedRetained ? (
          <option value={normalizedRetained}>Current evidence: {normalizedRetained}</option>
        ) : null}
        {documents.map((doc) => (
          <option key={doc.id} value={doc.id}>
            {documentOptionLabel(doc)}
          </option>
        ))}
      </select>
      {documentsError ? (
        <div id={hintId} role="alert" className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-danger-text)]">
          <span>Could not load docket documents.</span>
          <Button type="button" size="sm" variant="outline" onClick={onRetryDocuments}>
            Retry documents
          </Button>
        </div>
      ) : !documentsLoading && documents.length === 0 ? (
        <p id={hintId} className="text-xs text-[var(--color-warning-900)]">
          No documents uploaded to this trademark docket yet. Upload a document in the Documents tab to attach evidence.
        </p>
      ) : (
        <p id={hintId} className="text-xs text-[var(--color-mute)]">
          Choose an uploaded document from this trademark docket as proof for this filing step.
        </p>
      )}
    </div>
  );
}

function FilingCorrectionForm({
  row,
  rows,
  docket,
  application,
  documents,
  documentsLoading,
  documentsError,
  onRetryDocuments,
  onCancel,
  onCorrected,
}: {
  row: IpFilingTransaction;
  rows: IpFilingTransaction[];
  docket: IpDocket;
  application: TrademarkApplication;
  documents: IpDocument[];
  documentsLoading: boolean;
  documentsError: boolean;
  onRetryDocuments: () => void;
  onCancel: () => void;
  onCorrected: () => Promise<void>;
}) {
  const queryClient = useQueryClient();
  const formId = useId();
  const initialEvidence = (() => {
    const stripped = row.evidence_reference.startsWith("document:")
      ? row.evidence_reference.slice("document:".length)
      : row.evidence_reference;
    const match = documents.find((doc) => doc.id === stripped || doc.id === row.evidence_reference);
    return match ? match.id : row.evidence_reference;
  })();
  const [reference, setReference] = useState(row.external_reference);
  const [when, setWhen] = useState(() => isoToLocalDateTime(row.occurred_at));
  const [evidence, setEvidence] = useState(initialEvidence);
  const [correctionReason, setCorrectionReason] = useState("");
  const [touchedReason, setTouchedReason] = useState(false);

  const parentRow = row.related_transaction_id
    ? rows.find((candidate) => candidate.id === row.related_transaction_id) ?? null
    : null;
  const earliestChild = rows
    .filter((candidate) => candidate.related_transaction_id === row.id)
    .map((candidate) => candidate.occurred_at)
    .sort()[0] ?? null;

  const referenceErr = filingReferenceError(reference, REFERENCE_LABEL[row.transaction_kind], {
    required: true,
    minLength: 3,
    maxLength: 255,
  });
  const whenErr = validateFilingOccurredAt(when, {
    action: row.transaction_kind,
    relatedOccurredAt: parentRow?.occurred_at ?? null,
    earliestDependentOccurredAt: earliestChild,
  });
  const reasonErr = meaningfulTextError(correctionReason, "Correction reason", {
    required: true,
    minLength: 5,
    maxLength: 500,
  });
  const occurredAt = localDateTimeToIso(when);
  const canSave = !referenceErr && !whenErr && !reasonErr && evidence.trim().length > 0 && Boolean(occurredAt);

  const saveCorrection = useMutation({
    mutationFn: () =>
      correctIpFilingTransaction({
        applicationId: application.id,
        transactionId: row.id,
        lifecycleVersion: docket.lifecycle_version,
        applicationVersion: application.version,
        externalReference: reference.trim(),
        evidenceReference: evidence.trim(),
        occurredAt: occurredAt!,
        correctionReason: correctionReason.trim(),
      }),
    onSuccess: async () => {
      toast.success("Filing transaction updated.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["ip", "filing-transactions", application.id] }),
        queryClient.invalidateQueries({ queryKey: ["ip", "core-records", docket.id] }),
      ]);
      await onCorrected();
    },
  });

  const id = (name: string) => `${formId}-${name}`;
  return (
    <form
      aria-label={`Edit ${FILING_KIND_LABEL[row.transaction_kind]}`}
      data-testid={`ip-filing-edit-form-${row.id}`}
      noValidate
      className="@container mt-3 flex min-w-0 flex-col gap-3 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3"
      onSubmit={(event) => {
        event.preventDefault();
        setTouchedReason(true);
        if (canSave && !saveCorrection.isPending) saveCorrection.mutate();
      }}
    >
      <div className="grid min-w-0 gap-3 @min-[520px]:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor={id("reference")}>{REFERENCE_LABEL[row.transaction_kind]}</Label>
          <Input
            id={id("reference")}
            value={reference}
            maxLength={255}
            aria-invalid={referenceErr ? true : undefined}
            aria-describedby={referenceErr ? id("reference-error") : undefined}
            onChange={(event) => setReference(event.target.value)}
          />
          {referenceErr ? <p id={id("reference-error")} className={ERROR_CLASS}>{referenceErr}</p> : null}
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor={id("when")}>{WHEN_LABEL[row.transaction_kind]}</Label>
          <Input
            id={id("when")}
            type="datetime-local"
            value={when}
            aria-invalid={whenErr ? true : undefined}
            aria-describedby={whenErr ? id("when-error") : undefined}
            onChange={(event) => setWhen(event.target.value)}
          />
          {whenErr ? <p id={id("when-error")} role="alert" className={ERROR_CLASS}>{whenErr}</p> : null}
        </div>
        <EvidenceDocumentSelect
          id={id("evidence")}
          value={evidence}
          documents={documents}
          documentsLoading={documentsLoading}
          documentsError={documentsError}
          onRetryDocuments={onRetryDocuments}
          retainedValue={row.evidence_reference}
          disabled={saveCorrection.isPending}
          onChange={setEvidence}
        />
        <div className="flex min-w-0 flex-col gap-1 @min-[520px]:col-span-2">
          <Label htmlFor={id("reason")}>Correction reason</Label>
          <Input
            id={id("reason")}
            value={correctionReason}
            maxLength={500}
            placeholder="State why this filing transaction is being corrected…"
            aria-invalid={reasonErr && (touchedReason || correctionReason.length > 0) ? true : undefined}
            aria-describedby={reasonErr && (touchedReason || correctionReason.length > 0) ? id("reason-error") : undefined}
            onBlur={() => setTouchedReason(true)}
            onChange={(event) => setCorrectionReason(event.target.value)}
          />
          {reasonErr && (touchedReason || correctionReason.length > 0) ? (
            <p id={id("reason-error")} className={ERROR_CLASS}>{reasonErr}</p>
          ) : null}
        </div>
      </div>
      {saveCorrection.isError ? (
        <p role="alert" className="break-words text-sm text-[var(--color-danger-500)]">
          {apiErrorMessage(saveCorrection.error, "Could not update this filing transaction.")}
        </p>
      ) : null}
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={!canSave || saveCorrection.isPending}>
          {saveCorrection.isPending ? "Saving…" : "Save correction"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel} disabled={saveCorrection.isPending}>
          Cancel
        </Button>
      </div>
    </form>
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
  documents: docketDocuments,
  documentsLoading,
  documentsError,
  onRetryDocuments,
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
  documents: IpDocument[];
  documentsLoading: boolean;
  documentsError: boolean;
  onRetryDocuments: () => void;
  onCancel: () => void;
  onRecorded: () => Promise<void>;
}) {
  const queryClient = useQueryClient();
  const formId = useId();
  // One key per form: a retry after an uncertain failure replays the same
  // request instead of recording the step twice.
  const [idempotencyKey] = useState(freshKey);
  const [reference, setReference] = useState("");
  const [referenceTouched, setReferenceTouched] = useState(false);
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

  const chain = filingChainFor(stage, action, rows);
  const relatedTx = chain.relatedTransactionId
    ? rows.find((row) => row.id === chain.relatedTransactionId) ?? null
    : null;
  const referenceErr = filingReferenceError(reference, REFERENCE_LABEL[action], {
    required: true,
    minLength: 3,
    maxLength: 255,
  });
  const visibleReferenceErr = referenceTouched || reference.length > 0 ? referenceErr : null;
  const whenErr = validateFilingOccurredAt(when, {
    action,
    relatedOccurredAt: relatedTx?.occurred_at ?? null,
  });
  const occurredAt = localDateTimeToIso(when);
  const missing: string[] = [];
  if (referenceErr) missing.push(REFERENCE_LABEL[action].toLowerCase());
  if (!evidence.trim()) missing.push("an uploaded evidence document");
  if (whenErr || !occurredAt) missing.push("a valid date and time");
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
      const nextChain = filingChainFor(stage, action, rows);
      const common = {
        applicationId: application.id,
        expectedLifecycleVersion: docket.lifecycle_version,
        expectedApplicationVersion: applicationVersion,
        attemptKey: nextChain.attemptKey,
        idempotencyKey,
        relatedTransactionId: nextChain.relatedTransactionId,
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
      noValidate
      className="@container flex min-w-0 flex-col gap-3 border-t border-[var(--color-line)] pt-3"
      onSubmit={(event) => {
        event.preventDefault();
        setReferenceTouched(true);
        if (missing.length === 0 && !record.isPending) record.mutate();
      }}
    >
      <div className="grid min-w-0 gap-3 @min-[520px]:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor={id("reference")}>{REFERENCE_LABEL[action]}</Label>
          <Input
            id={id("reference")}
            value={reference}
            maxLength={255}
            aria-invalid={visibleReferenceErr ? true : undefined}
            aria-describedby={visibleReferenceErr ? id("reference-error") : undefined}
            onBlur={() => setReferenceTouched(true)}
            onChange={(event) => setReference(event.target.value)}
          />
          {visibleReferenceErr ? <p id={id("reference-error")} className={ERROR_CLASS}>{visibleReferenceErr}</p> : null}
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor={id("when")}>{WHEN_LABEL[action]}</Label>
          <Input
            id={id("when")}
            type="datetime-local"
            value={when}
            aria-invalid={whenErr ? true : undefined}
            aria-describedby={whenErr ? id("when-error") : undefined}
            onChange={(event) => setWhen(event.target.value)}
          />
          {whenErr ? <p id={id("when-error")} role="alert" className={ERROR_CLASS}>{whenErr}</p> : null}
        </div>
        <EvidenceDocumentSelect
          id={id("evidence")}
          value={evidence}
          documents={docketDocuments}
          documentsLoading={documentsLoading}
          documentsError={documentsError}
          onRetryDocuments={onRetryDocuments}
          disabled={record.isPending}
          onChange={setEvidence}
        />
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
              Application number <span className="tabular-nums">{number.confirmedNumber}</span> is confirmed.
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
