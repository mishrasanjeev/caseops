"use client";

import {
  type InfiniteData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import {
  ChevronDown,
  Download,
  Filter,
  Inbox,
  Loader2,
  Mail,
  Paperclip,
  Pencil,
  Plus,
  RotateCcw,
  Send,
  X,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { FormEvent } from "react";
import { toast } from "sonner";

import { MatterPicker } from "@/components/app/MatterPicker";
import {
  SendNoticeEmailDialog,
  type SendNoticeEmailTarget,
} from "@/components/notices/SendNoticeEmailDialog";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { NoticesViews } from "@/components/app/HubViews";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage } from "@/lib/api/config";
import { enumLabel } from "@/lib/display-labels";
import { listMatters } from "@/lib/api/endpoints";
import {
  type CreateNoticeInput,
  createNotice,
  downloadNoticeFile,
  getNotice,
  getNoticeUploadPolicy,
  listNotices,
  listNoticeOwners,
  type NoticeDirection,
  type NoticeListParams,
  type NoticeListResponse,
  type NoticeRecord,
  type NoticeReplyStatus,
  type UpdateNoticeInput,
  updateNotice,
  uploadNoticeFile,
} from "@/lib/api/notices";
import { useCapability } from "@/lib/capabilities";
import { cn } from "@/lib/cn";
import { formatLegalDate, todayLocalDateInput } from "@/lib/dates";
import { nameWithExtension } from "@/lib/download";
import {
  NOTICE_FIELD_ORDER,
  NOTICE_MAX_DATE,
  NOTICE_MIN_DATE,
  acceptAttribute,
  noticeDuplicateFromApi,
  noticeDuplicateHref,
  noticeErrorsFromApi,
  parseAmountMinor,
  uploadPolicyHint,
  validateNoticeDraft,
  validateNoticeFile,
  type NoticeFieldErrors,
  type NoticeFieldKey,
  type NoticeFilePolicy,
  type NoticeRuleInput,
} from "@/lib/notice-rules";
import { getStoredContext } from "@/lib/session";

const NOTICE_PAGE_SIZE = 100;

type NoticeFilters = {
  query: string;
  status: string;
  replyStatus: "all" | NoticeReplyStatus;
  matterId: string;
  ownerId: string;
  dueFrom: string;
  dueTo: string;
};

type MatterOption = { id: string; matter_code: string; title: string };
type OwnerOption = { membership_id: string; full_name: string };

type NoticeDraft = {
  direction: NoticeDirection;
  subject: string;
  noticeType: string;
  mode: string;
  authority: string;
  receivedFrom: string;
  summary: string;
  response: string;
  remarks: string;
  status: string;
  department: string;
  ownerMembershipId: string;
  receivedOn: string;
  sentOn: string;
  replyDueOn: string;
  replyRequired: boolean;
  replySent: boolean;
  replySentOn: string;
  amount: string;
  disputeAmount: string;
  recoveredAmount: string;
  currency: string;
  counselEngaged: string;
  internalSpoc: string;
  internalRemarks: string;
};

/** What a notice id in the address may look like: hexadecimal and hyphens. */
const NOTICE_ID_SHAPE = /^[0-9a-f-]{32,80}$/i;
/** How long a notice read for a pick is reused before it is read again. */
const FOUND_FRESH_MS = 60_000;

const EMPTY_FILTERS: NoticeFilters = {
  query: "",
  status: "",
  replyStatus: "all",
  matterId: "all",
  ownerId: "all",
  dueFrom: "",
  dueTo: "",
};

const CORE_NOTICE_FIELD_KEYS = new Set<NoticeFieldKey>([
  "received_on",
  "sent_on",
  "subject",
  "type",
  "file",
]);

const REPLY_STATUS_OPTIONS: Array<{ value: NoticeReplyStatus; label: string }> = [
  { value: "reply_pending", label: "Reply pending" },
  { value: "reply_overdue", label: "Reply overdue" },
  { value: "reply_due_today", label: "Due today" },
  { value: "reply_due_in_days", label: "Due soon" },
  { value: "reply_sent", label: "Reply sent" },
  { value: "not_required", label: "No reply required" },
];

const STATUS_OPTIONS = ["Open", "Under Review", "Response Pending", "Responded", "Closed"];
const selectClass =
  "flex h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-sm text-[var(--color-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]";
const compactSelectClass =
  "flex h-8 w-full min-w-[9.5rem] rounded-md border border-[var(--color-line)] bg-white px-2 py-1 text-xs text-[var(--color-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]";

function emptyDraft(): NoticeDraft {
  const today = todayLocalDateInput();
  return {
    direction: "received",
    subject: "",
    noticeType: "",
    mode: "",
    authority: "",
    receivedFrom: "",
    summary: "",
    response: "",
    remarks: "",
    status: "Open",
    department: "",
    ownerMembershipId: "",
    receivedOn: today,
    sentOn: today,
    replyDueOn: "",
    replyRequired: false,
    replySent: false,
    replySentOn: "",
    amount: "",
    disputeAmount: "",
    recoveredAmount: "",
    currency: "INR",
    counselEngaged: "",
    internalSpoc: "",
    internalRemarks: "",
  };
}

function minorToInput(value: number | null): string {
  return value === null ? "" : String(value / 100);
}

function noticeDraft(notice: NoticeRecord): NoticeDraft {
  return {
    direction: notice.direction,
    subject: notice.subject,
    noticeType: notice.type ?? "",
    mode: notice.mode ?? "",
    authority: notice.authority ?? "",
    receivedFrom: notice.received_from ?? "",
    summary: notice.summary ?? "",
    response: notice.response ?? "",
    remarks: notice.remarks ?? "",
    status: notice.status,
    department: notice.department ?? "",
    ownerMembershipId: notice.owner_membership_id ?? "",
    receivedOn: notice.received_on?.slice(0, 10) ?? "",
    sentOn: notice.sent_on?.slice(0, 10) ?? "",
    replyDueOn: notice.reply_due_on?.slice(0, 10) ?? "",
    replyRequired: notice.reply_required,
    replySent: notice.reply_sent,
    replySentOn: notice.reply_sent_on?.slice(0, 10) ?? "",
    amount: minorToInput(notice.amount_minor),
    disputeAmount: minorToInput(notice.dispute_amount_minor),
    recoveredAmount: minorToInput(notice.recovered_amount_minor),
    currency: notice.currency,
    counselEngaged: notice.counsel_engaged ?? "",
    internalSpoc: notice.internal_spoc ?? "",
    internalRemarks: notice.internal_remarks ?? "",
  };
}

function amountToMinor(value: string, label: string): number | null {
  const parsed = parseAmountMinor(value, label);
  return parsed.ok ? parsed.minor : null;
}

function ruleInput(draft: NoticeDraft, unparsableDates?: ReadonlySet<NoticeFieldKey>): NoticeRuleInput {
  // Mirror toPayload: reply fields are not sent unless a reply is required.
  return {
    ...draft,
    replyDueOn: draft.replyRequired ? draft.replyDueOn : "",
    replySent: draft.replyRequired && draft.replySent,
    unparsableDates,
  };
}

/** Inputs each rule anchors to, in form order, for focus and aria wiring. */
const REGISTER_FIELD_INPUT_ID: Partial<Record<NoticeFieldKey, string>> = {
  received_on: "new-notice-date",
  sent_on: "new-notice-date",
  subject: "new-notice-subject",
  type: "new-notice-type",
  amount_minor: "new-notice-amount",
  reply_due_on: "new-notice-reply-due",
  reply_sent_on: "new-notice-reply-sent-on",
  dispute_amount_minor: "new-notice-dispute-amount",
  recovered_amount_minor: "new-notice-recovered-amount",
  currency: "new-notice-currency",
  file: "new-notice-file",
};

const REGISTER_FIELD_KEY_BY_INPUT: Record<string, NoticeFieldKey[]> = Object.entries(
  REGISTER_FIELD_INPUT_ID,
).reduce<Record<string, NoticeFieldKey[]>>((byInput, [key, id]) => {
  if (id) (byInput[id] ??= []).push(key as NoticeFieldKey);
  return byInput;
}, {});

function toPayload(draft: NoticeDraft, matterIds: string[]): CreateNoticeInput {
  const received = draft.direction === "received";
  return {
    direction: draft.direction,
    subject: draft.subject.trim(),
    type: draft.noticeType.trim() || null,
    mode: draft.mode.trim() || null,
    authority: draft.authority.trim() || null,
    received_from: received ? draft.receivedFrom.trim() || null : null,
    summary: draft.summary.trim() || null,
    response: draft.response.trim() || null,
    remarks: draft.remarks.trim() || null,
    status: draft.status,
    department: draft.department.trim() || null,
    owner_membership_id: draft.ownerMembershipId || null,
    received_on: received ? draft.receivedOn || null : null,
    sent_on: received ? null : draft.sentOn || null,
    reply_due_on: received && draft.replyRequired ? draft.replyDueOn || null : null,
    reply_required: received && draft.replyRequired,
    reply_sent: received && draft.replyRequired && draft.replySent,
    reply_sent_on:
      received && draft.replyRequired && draft.replySent
        ? draft.replySentOn || null
        : null,
    amount_minor: received ? amountToMinor(draft.amount, "Amount") : null,
    dispute_amount_minor: received ? null : amountToMinor(draft.disputeAmount, "Dispute amount"),
    recovered_amount_minor: received
      ? null
      : amountToMinor(draft.recoveredAmount, "Recovered amount"),
    currency: draft.currency.trim().toUpperCase(),
    counsel_engaged: draft.counselEngaged.trim() || null,
    internal_spoc: draft.internalSpoc.trim() || null,
    internal_remarks: draft.internalRemarks.trim() || null,
    matter_ids: matterIds,
  };
}

const MATTER_OPTION_PAGE = 50;

/** One cursor page of the server's Matter search, most recently updated first. */
async function loadMatterOptions(
  query: string,
  cursor: string | null,
): Promise<{ matters: MatterOption[]; nextCursor: string | null }> {
  const page = await listMatters({
    limit: MATTER_OPTION_PAGE,
    q: query.trim() || undefined,
    cursor: cursor ?? undefined,
  });
  return {
    matters: page.matters.map((matter) => ({
      id: matter.id,
      matter_code: matter.matter_code,
      title: matter.title,
    })),
    nextCursor: page.next_cursor ?? null,
  };
}

function humanize(value: string): string {
  return enumLabel(value);
}

function formatDate(value: string | null): string {
  return value ? formatLegalDate(value) : "Not set";
}

function noticeDate(notice: NoticeRecord): string | null {
  return notice.direction === "received" ? notice.received_on : notice.sent_on;
}

function isLegacy(notice: NoticeRecord): boolean {
  return notice.read_only || notice.source_kind === "legacy_attachment";
}

function isClosed(notice: NoticeRecord): boolean {
  return ["closed", "responded", "disposed"].includes(notice.status.toLowerCase());
}

function isOverdue(notice: NoticeRecord, today: string): boolean {
  return Boolean(
    notice.direction === "received" &&
      notice.reply_required &&
      !notice.reply_sent &&
      !isClosed(notice) &&
      notice.reply_due_on &&
      notice.reply_due_on.slice(0, 10) < today,
  );
}

function NoticeFormDialog({
  open,
  onOpenChange,
  notice,
  matters,
  linkedMatters,
  mattersPending,
  mattersError,
  mattersHasMore,
  mattersLoadingMore,
  onLoadMoreMatters,
  matterSearch,
  onMatterSearchChange,
  owners,
  canAssignOwner,
  submitting,
  filePolicy,
  serverError,
  onOpenExisting,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  notice: NoticeRecord | null;
  /** Matters the server returned for the current search, in its order. */
  matters: MatterOption[];
  /** The edited notice's existing links, shown whatever the search. */
  linkedMatters: MatterOption[];
  mattersPending: boolean;
  mattersError: boolean;
  /** The server has more Matters for this search than are listed. */
  mattersHasMore: boolean;
  mattersLoadingMore: boolean;
  onLoadMoreMatters: () => void;
  matterSearch: string;
  onMatterSearchChange: (value: string) => void;
  owners: OwnerOption[];
  canAssignOwner: boolean;
  submitting: boolean;
  /** The upload allow-list and cap from the API; null while loading. */
  filePolicy: NoticeFilePolicy | null;
  /** The last refusal of this dialog's save, anchored inline when possible. */
  serverError: unknown;
  onOpenExisting: (noticeId: string) => void;
  onSubmit: (input: { payload: CreateNoticeInput; file: File | null }) => void;
}) {
  const [draft, setDraft] = useState<NoticeDraft>(emptyDraft);
  const [matterIds, setMatterIds] = useState<string[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [clientErrors, setClientErrors] = useState<NoticeFieldErrors>({});
  const [unparsableDates, setUnparsableDates] = useState<Set<NoticeFieldKey>>(new Set());
  const [detailsOpen, setDetailsOpen] = useState(() => Boolean(notice));
  const [pendingFocusId, setPendingFocusId] = useState<string | null>(null);
  const detailsId = `notice-form-details-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

  useEffect(() => {
    if (!open) return;
    setDraft(notice ? noticeDraft(notice) : emptyDraft());
    setMatterIds(notice?.matter_links.map((matter) => matter.matter_id) ?? []);
    setFile(null);
    setClientErrors({});
    setUnparsableDates(new Set());
    setDetailsOpen(Boolean(notice));
    setPendingFocusId(null);
  }, [notice, open]);

  // An edit is refused only for problems it introduces, like the API: a
  // legacy notice saved before these rules can still be corrected piecemeal.
  const baselineErrors = useMemo<NoticeFieldErrors>(
    () => (notice ? validateNoticeDraft(ruleInput(noticeDraft(notice))) : {}),
    [notice],
  );
  const serverErrors = useMemo(() => noticeErrorsFromApi(serverError), [serverError]);
  const duplicate = useMemo(() => noticeDuplicateFromApi(serverError), [serverError]);
  const errors: NoticeFieldErrors = { ...serverErrors, ...clientErrors };

  useEffect(() => {
    const hasDetailServerError = (Object.keys(serverErrors) as NoticeFieldKey[]).some(
      (key) => !CORE_NOTICE_FIELD_KEYS.has(key),
    );
    if (hasDetailServerError) {
      setDetailsOpen(true);
    }
  }, [serverErrors]);

  useEffect(() => {
    if (!pendingFocusId || !detailsOpen) return;
    document.getElementById(pendingFocusId)?.focus();
    setPendingFocusId(null);
  }, [detailsOpen, pendingFocusId]);

  const errorFor = (inputId: string): string | undefined =>
    (REGISTER_FIELD_KEY_BY_INPUT[inputId] ?? [])
      .filter((key) => !(draft.direction === "received" ? key === "sent_on" : key === "received_on"))
      .map((key) => errors[key])
      .find(Boolean);

  const validate = (): NoticeFieldErrors => {
    // A partly typed date may fire no change event; read the controls too.
    const unparsable = new Set(unparsableDates);
    for (const [inputId, keys] of Object.entries(REGISTER_FIELD_KEY_BY_INPUT)) {
      const input = document.getElementById(inputId) as HTMLInputElement | null;
      if (
        (input?.type === "date" || input?.dataset?.dateInput === "date") &&
        (input.validity?.badInput || input.dataset?.badDate === "true")
      ) {
        keys.forEach((key) => unparsable.add(key));
      }
    }
    const found = validateNoticeDraft(ruleInput(draft, unparsable));
    for (const key of Object.keys(found) as NoticeFieldKey[]) {
      if (baselineErrors[key] && baselineErrors[key] === found[key]) delete found[key];
    }
    const fileError = notice ? null : validateNoticeFile(file, filePolicy, { required: false });
    if (fileError) found.file = fileError;
    const hasDetailError = (Object.keys(found) as NoticeFieldKey[]).some(
      (key) => !CORE_NOTICE_FIELD_KEYS.has(key),
    );
    if (hasDetailError) {
      setDetailsOpen(true);
    }
    return found;
  };

  const submit = (allowDuplicate: boolean) => {
    const found = validate();
    setClientErrors(found);
    const first = NOTICE_FIELD_ORDER.find((key) => found[key]);
    if (first) {
      const inputId = REGISTER_FIELD_INPUT_ID[first];
      if (inputId) {
        if (!CORE_NOTICE_FIELD_KEYS.has(first) && !detailsOpen) {
          setDetailsOpen(true);
          setPendingFocusId(inputId);
        } else {
          document.getElementById(inputId)?.focus();
        }
      }
      return;
    }
    onSubmit({
      payload: { ...toPayload(draft, matterIds), ...(allowDuplicate ? { allow_duplicate: true } : {}) },
      file,
    });
  };

  const linkedIds = new Set(linkedMatters.map((matter) => matter.id));
  // Search results only; a linked Matter is listed once, in the linked group.
  const searchMatters = matters.filter((matter) => !linkedIds.has(matter.id));

  const toggleMatter = (matterId: string, checked: boolean) => {
    setMatterIds((current) =>
      checked
        ? current.includes(matterId)
          ? current
          : [...current, matterId]
        : current.filter((id) => id !== matterId),
    );
  };

  const textField = (
    id: string,
    label: string,
    key: keyof NoticeDraft,
    options: {
      required?: boolean;
      type?: string;
      placeholder?: string;
      maxLength?: number;
      min?: string;
      max?: string;
    } = {},
  ) => {
    const error = errorFor(id);
    return (
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline gap-0.5">
          <Label htmlFor={id}>{label}</Label>
          {options.required ? (
            <span className="text-sm text-[var(--color-danger-text)]" aria-hidden>*</span>
          ) : null}
        </div>
        <Input
          id={id}
          required={options.required}
          type={options.type}
          placeholder={options.placeholder}
          maxLength={options.maxLength}
          min={options.min}
          max={options.max}
          value={String(draft[key])}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(event) => {
            const input = event.target;
            const keys = REGISTER_FIELD_KEY_BY_INPUT[id] ?? [];
            if (options.type === "date") {
              setUnparsableDates((current) => {
                const next = new Set(current);
                for (const fieldKey of keys) {
                  if (input.validity?.badInput || input.dataset?.badDate === "true") next.add(fieldKey);
                  else next.delete(fieldKey);
                }
                return next;
              });
            }
            setClientErrors((current) => {
              const next = { ...current };
              for (const fieldKey of keys) delete next[fieldKey];
              return next;
            });
            setDraft((current) => ({ ...current, [key]: input.value }));
          }}
        />
        {error ? (
          <p id={`${id}-error`} className="text-xs text-[var(--color-danger-text)]" data-testid={`${id}-error`}>
            {error}
          </p>
        ) : null}
      </div>
    );
  };
  const today = todayLocalDateInput();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto" data-testid="create-notice-dialog">
        <DialogHeader>
          <DialogTitle>{notice ? "Manage notice" : "Create notice"}</DialogTitle>
          <DialogDescription>
            {notice
              ? "Update the complete standalone record and its matter links."
              : "Record a notice independently. Matter links and a document are optional."}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            submit(false);
          }}
        >
          {/* Rule R1: <=5 core field rows visible immediately. */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="new-notice-direction">Direction</Label>
              <select
                id="new-notice-direction"
                className={selectClass}
                value={draft.direction}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    direction: event.target.value as NoticeDirection,
                  }))
                }
              >
                <option value="received">Received</option>
                <option value="sent">Sent</option>
              </select>
            </div>
            {textField(
              "new-notice-date",
              draft.direction === "received" ? "Received on" : "Sent on",
              draft.direction === "received" ? "receivedOn" : "sentOn",
              { type: "date", required: true, min: NOTICE_MIN_DATE, max: today },
            )}
          </div>

          {textField("new-notice-subject", "Subject", "subject", {
            required: true,
            maxLength: 500,
            placeholder: "Short, identifiable notice subject",
          })}

          {textField("new-notice-type", "Notice type", "noticeType", {
            required: true,
            maxLength: 120,
          })}

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="new-notice-owner">Owner</Label>
            <select
              id="new-notice-owner"
              className={selectClass}
              disabled={!canAssignOwner}
              value={draft.ownerMembershipId}
              onChange={(event) =>
                setDraft((current) => ({ ...current, ownerMembershipId: event.target.value }))
              }
            >
              <option value="">Unassigned</option>
              {owners.map((owner) => (
                <option key={owner.membership_id} value={owner.membership_id}>
                  {owner.full_name}
                </option>
              ))}
            </select>
            {!canAssignOwner ? (
              <p className="text-xs text-[var(--color-mute)]">
                Owner changes require document management permission.
              </p>
            ) : null}
          </div>

          {!notice ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="new-notice-file">Notice document (optional)</Label>
              <Input
                id="new-notice-file"
                type="file"
                className="h-auto"
                accept={acceptAttribute(filePolicy)}
                aria-invalid={errors.file ? true : undefined}
                aria-describedby={errors.file ? "new-notice-file-error new-notice-file-hint" : "new-notice-file-hint"}
                onChange={(event) => {
                  setFile(event.target.files?.[0] ?? null);
                  setClientErrors((current) => {
                    const next = { ...current };
                    delete next.file;
                    return next;
                  });
                }}
              />
              <p id="new-notice-file-hint" className="text-xs text-[var(--color-mute)]">
                {uploadPolicyHint(filePolicy) ? `${uploadPolicyHint(filePolicy)} ` : ""}
                The record is saved first; a failed file step can be retried without duplicating the notice.
              </p>
              {errors.file ? (
                <p id="new-notice-file-error" className="text-xs text-[var(--color-danger-text)]" data-testid="new-notice-file-error">
                  {errors.file}
                </p>
              ) : null}
            </div>
          ) : null}

          <div>
            <button
              type="button"
              aria-expanded={detailsOpen}
              aria-controls={detailsId}
              data-testid="notice-more-details-toggle"
              onClick={() => setDetailsOpen((current) => !current)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md text-sm font-semibold text-[var(--color-ink-2)] hover:text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] max-md:min-h-11"
            >
              <ChevronDown
                aria-hidden
                className={cn("h-4 w-4 transition-transform", detailsOpen ? "" : "-rotate-90")}
              />
              More details
            </button>
            <p className="text-xs text-[var(--color-mute)]">
              Authority, status, reply tracking, amounts, notes, and linked matters. All optional.
            </p>
          </div>

          <div
            id={detailsId}
            hidden={!detailsOpen}
            data-testid="notice-more-details-section"
            className={cn("flex flex-col gap-5", !detailsOpen && "hidden")}
          >
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {textField("new-notice-authority", "Authority / counterparty", "authority")}
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="new-notice-status">Status</Label>
                <select
                  id="new-notice-status"
                  className={selectClass}
                  value={draft.status}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, status: event.target.value }))
                  }
                >
                  {Array.from(new Set([...STATUS_OPTIONS, draft.status])).map((status) => (
                    <option key={status} value={status}>{humanize(status)}</option>
                  ))}
                </select>
              </div>
              {textField("new-notice-mode", "Mode", "mode", { placeholder: "Email, post, portal..." })}
              {draft.direction === "received"
                ? textField("new-notice-from", "Received from", "receivedFrom")
                : null}
              {textField("new-notice-department", "Department", "department")}
              {textField("new-notice-spoc", "Internal SPOC", "internalSpoc")}
              {draft.direction === "received" ? (
                <>
                  {textField("new-notice-amount", "Amount", "amount", { placeholder: "0.00" })}
                  <div className="flex items-center gap-2 pt-7">
                    <input
                      id="new-notice-reply-required"
                      type="checkbox"
                      checked={draft.replyRequired}
                      onChange={(event) =>
                        setDraft((current) => ({ ...current, replyRequired: event.target.checked }))
                      }
                    />
                    <Label htmlFor="new-notice-reply-required">Reply required</Label>
                  </div>
                  {draft.replyRequired ? (
                    <>
                      {textField("new-notice-reply-due", "Reply due on", "replyDueOn", {
                        type: "date",
                        required: !draft.replySent,
                        min: draft.receivedOn || NOTICE_MIN_DATE,
                        max: NOTICE_MAX_DATE,
                      })}
                      <div className="flex items-center gap-2 pt-7">
                        <input
                          id="new-notice-reply-sent"
                          type="checkbox"
                          checked={draft.replySent}
                          onChange={(event) =>
                            setDraft((current) => ({ ...current, replySent: event.target.checked }))
                          }
                        />
                        <Label htmlFor="new-notice-reply-sent">Reply sent</Label>
                      </div>
                      {draft.replySent
                        ? textField("new-notice-reply-sent-on", "Reply sent on", "replySentOn", {
                            type: "date",
                            min: draft.receivedOn || NOTICE_MIN_DATE,
                            max: today,
                          })
                        : null}
                    </>
                  ) : null}
                </>
              ) : (
                <>
                  {textField("new-notice-dispute-amount", "Dispute amount", "disputeAmount", { placeholder: "0.00" })}
                  {textField("new-notice-recovered-amount", "Recovered amount", "recoveredAmount", { placeholder: "0.00" })}
                </>
              )}
              {textField("new-notice-currency", "Currency", "currency", { maxLength: 3 })}
              {textField("new-notice-counsel", "Counsel engaged", "counselEngaged")}
              <div className="sm:col-span-2 lg:col-span-3">
                <Label htmlFor="new-notice-summary">Summary</Label>
                <Textarea id="new-notice-summary" rows={3} value={draft.summary} onChange={(event) => setDraft((current) => ({ ...current, summary: event.target.value }))} />
              </div>
              <div className="sm:col-span-2 lg:col-span-3">
                <Label htmlFor="new-notice-response">Response / reply plan</Label>
                <Textarea id="new-notice-response" rows={3} value={draft.response} onChange={(event) => setDraft((current) => ({ ...current, response: event.target.value }))} />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="new-notice-remarks">Remarks</Label>
                <Textarea id="new-notice-remarks" rows={3} value={draft.remarks} onChange={(event) => setDraft((current) => ({ ...current, remarks: event.target.value }))} />
              </div>
              <div>
                <Label htmlFor="new-notice-internal-remarks">Internal remarks</Label>
                <Textarea id="new-notice-internal-remarks" rows={3} value={draft.internalRemarks} onChange={(event) => setDraft((current) => ({ ...current, internalRemarks: event.target.value }))} />
              </div>
            </div>

            <fieldset className="rounded-xl border border-[var(--color-line)] p-4">
              <legend className="px-1 text-sm font-semibold text-[var(--color-ink)]">Link matters (optional)</legend>
              <p className="mb-3 text-xs text-[var(--color-mute)]">
                Add or remove any accessible matter. Leave all boxes clear for a standalone notice.
              </p>
              <Label htmlFor="notice-matter-search">Search accessible matters</Label>
              <Input
                id="notice-matter-search"
                className="mb-3 mt-1.5"
                value={matterSearch}
                onChange={(event) => onMatterSearchChange(event.target.value)}
                placeholder="Matter code, title, client, or party"
              />
              {linkedMatters.length ? (
                <div className="mb-3" role="group" aria-labelledby="notice-linked-matters">
                  <p id="notice-linked-matters" className="mb-1.5 text-xs font-semibold text-[var(--color-ink)]">
                    Linked to this notice ({linkedMatters.length})
                  </p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {linkedMatters.map((matter) => (
                      <label key={matter.id} className="flex items-start gap-2 rounded-lg border border-[var(--color-line)] p-2 text-sm">
                        <input type="checkbox" className="mt-0.5" checked={matterIds.includes(matter.id)} onChange={(event) => toggleMatter(matter.id, event.target.checked)} />
                        <span className="min-w-0 break-words"><span className="font-medium">{matter.matter_code}</span> - {matter.title}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ) : null}
              {mattersPending ? (
                <div className="flex items-center gap-2 text-sm text-[var(--color-mute)]">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading matters...
                </div>
              ) : mattersError ? (
                <p className="text-sm text-[var(--color-warn-text)]">Matters could not be loaded. Existing links are preserved until the picker is available.</p>
              ) : matters.length === 0 ? (
                <p className="text-sm text-[var(--color-mute)]">No accessible matters match this search.</p>
              ) : searchMatters.length === 0 ? null : (
                <div className="grid max-h-48 gap-2 overflow-y-auto sm:grid-cols-2">
                  {searchMatters.map((matter) => (
                    <label key={matter.id} className="flex items-start gap-2 rounded-lg border border-[var(--color-line)] p-2 text-sm">
                      <input type="checkbox" className="mt-0.5" checked={matterIds.includes(matter.id)} onChange={(event) => toggleMatter(matter.id, event.target.checked)} />
                      <span><span className="font-medium">{matter.matter_code}</span> - {matter.title}</span>
                    </label>
                  ))}
                </div>
              )}
              {!mattersPending && !mattersError ? (
                <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2 text-xs text-[var(--color-mute)]">
                  <span role="status" data-testid="notice-matter-count">
                    {mattersHasMore
                      ? `Showing the ${matters.length} most recently updated matches. Search, or load more.`
                      : `${matters.length} ${matters.length === 1 ? "matter" : "matters"}${matterSearch.trim() ? (matters.length === 1 ? " matches this search" : " match this search") : ""}.`}
                    {matterIds.length ? ` ${matterIds.length} selected.` : ""}
                  </span>
                  {mattersHasMore ? (
                    <Button type="button" size="sm" variant="outline" disabled={mattersLoadingMore} onClick={onLoadMoreMatters}>
                      {mattersLoadingMore ? "Loading..." : "Load more matters"}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </fieldset>
          </div>
          {duplicate ? (
            <div
              role="alert"
              className="rounded-md border border-[var(--color-warning)] bg-[var(--color-warn-bg)] p-3 text-sm text-[var(--color-ink)]"
              data-testid="notice-duplicate"
            >
              <p className="font-medium">{duplicate.message}</p>
              <p className="mt-1 text-xs text-[var(--color-ink-2)]">
                Existing notice: {duplicate.existing.subject ?? duplicate.existing.filename ?? "Untitled notice"}
                {duplicate.existing.notice_date ? `, ${formatDate(duplicate.existing.notice_date)}` : ""}.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {duplicate.existing.source_kind === "legacy_attachment" && noticeDuplicateHref(duplicate.existing) ? (
                  // A matter notice is read-only here; it opens as that matter's document.
                  <Button href={noticeDuplicateHref(duplicate.existing) ?? ""} size="sm" variant="outline" data-testid="notice-duplicate-open">
                    Open the existing notice on its matter
                  </Button>
                ) : (
                  <Button type="button" size="sm" variant="outline" onClick={() => onOpenExisting(duplicate.existing.id)} data-testid="notice-duplicate-open">
                    Open the existing notice
                  </Button>
                )}
                {duplicate.overrideAllowed ? (
                  <Button type="button" size="sm" variant="outline" disabled={submitting} onClick={() => submit(true)} data-testid="notice-duplicate-create-anyway">
                    {notice ? "Save changes anyway" : "Save anyway as a separate notice"}
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
          {Object.keys(errors).length > 0 ? (
            <p role="alert" className="text-sm text-[var(--color-danger-text)]" data-testid="notice-form-error">
              Fix the highlighted fields to save this notice.
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : notice ? <Pencil className="h-4 w-4" aria-hidden /> : <Plus className="h-4 w-4" aria-hidden />}
              {submitting ? "Saving..." : notice ? "Save changes" : "Create notice"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function NoticeActionsCell({
  notice,
  canUpload,
  canManage,
  canSendEmail,
  updating,
  downloading,
  onEdit,
  onSendEmail,
  onUpload,
  onDownload,
}: {
  notice: NoticeRecord;
  canUpload: boolean;
  canManage: boolean;
  canSendEmail: boolean;
  updating: boolean;
  downloading: boolean;
  onEdit: (notice: NoticeRecord) => void;
  onSendEmail: (notice: NoticeRecord) => void;
  onUpload: (noticeId: string, file: File, expectedUpdatedAt: string) => void;
  onDownload: (notice: NoticeRecord) => void;
}) {
  const legacy = isLegacy(notice);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const canAttach = canUpload && !legacy && (!notice.has_file || canManage);
  const hasAnyAction = (canManage && !legacy) || notice.has_file || canAttach || canSendEmail;

  if (!hasAnyAction) {
    return <span className="text-xs text-[var(--color-mute)]">Read-only</span>;
  }

  return (
    <div className="flex w-[13.5rem] max-w-[14rem] flex-wrap items-center gap-1.5" data-testid="notice-actions-cell">
      {canSendEmail ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onSendEmail(notice)}
          data-testid="notice-send-email-trigger"
        >
          <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden /> Send via email
        </Button>
      ) : null}
      {canManage && !legacy ? (
        <Button type="button" size="sm" variant="outline" onClick={() => onEdit(notice)}>
          <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden /> Manage details & links
        </Button>
      ) : null}
      {notice.has_file ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={downloading}
          onClick={() => onDownload(notice)}
          aria-label={`Download ${notice.filename ?? "notice document"}`}
          title={notice.filename ?? "Download document"}
          className="max-w-full"
        >
          {downloading ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
          ) : (
            <Download className="h-3.5 w-3.5 shrink-0" aria-hidden />
          )}
          <span className="max-w-[9.5rem] truncate">{notice.filename ?? "Download document"}</span>
        </Button>
      ) : null}
      {canAttach ? (
        <>
          <input
            ref={fileInput}
            type="file"
            className="sr-only"
            aria-label={`Document for ${notice.subject}`}
            disabled={updating}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) onUpload(notice.id, file, notice.updated_at);
              event.target.value = "";
            }}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={updating}
            onClick={() => fileInput.current?.click()}
            aria-label={`${notice.has_file ? "Replace" : "Attach"} document for ${notice.subject}`}
          >
            <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden />
            {notice.has_file ? "Replace document" : "Attach document"}
          </Button>
        </>
      ) : null}
    </div>
  );
}

type NoticeTableRowContextValue = {
  canCreate: boolean;
  canManage: boolean;
  canSendEmail: boolean;
  directoryOwners: OwnerOption[];
  downloadingId: string | null;
  focusedNoticeId: string | null;
  updatingNoticeId: string | null;
  onDownload: (notice: NoticeRecord) => void;
  onEdit: (notice: NoticeRecord) => void;
  onSendEmail: (notice: NoticeRecord) => void;
  onUpdate: (noticeId: string, input: UpdateNoticeInput) => void;
  onUpload: (noticeId: string, file: File, expectedUpdatedAt: string) => void;
};

const NoticeTableRowContext = createContext<NoticeTableRowContextValue | null>(null);

function useNoticeTableRowContext(): NoticeTableRowContextValue {
  const value = useContext(NoticeTableRowContext);
  if (!value) {
    throw new Error("Notice table cells must render inside NoticeTableRowContext.");
  }
  return value;
}

function NoticeSubjectCell({ notice }: { notice: NoticeRecord }) {
  const { focusedNoticeId } = useNoticeTableRowContext();
  const legacy = isLegacy(notice);
  const picked = notice.id === focusedNoticeId;
  return (
    <div className="flex min-w-[14rem] max-w-[22rem] flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge tone={notice.direction === "received" ? "brand" : "neutral"}>
          {notice.direction === "received" ? (
            <Inbox className="h-3.5 w-3.5" aria-hidden />
          ) : (
            <Send className="h-3.5 w-3.5" aria-hidden />
          )}
          {humanize(notice.direction)}
        </Badge>
        <Badge tone={legacy ? "warning" : "success"}>
          {legacy ? "Legacy matter attachment - read-only" : "Global notice"}
        </Badge>
        {notice.type ? <Badge>{notice.type}</Badge> : null}
        {picked ? (
          <span data-testid="notice-opened-from-search">
            <Badge tone="brand">Opened from search</Badge>
          </span>
        ) : null}
      </div>
      <div className="break-words font-semibold text-[var(--color-ink)]">
        {notice.subject || notice.filename || "Untitled notice"}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-[var(--color-mute)]">
        {notice.authority ? <span>Authority: {notice.authority}</span> : null}
        {notice.department ? <span>Department: {notice.department}</span> : null}
        <span>{notice.owner_name ? `Owner: ${notice.owner_name}` : "Unassigned"}</span>
        {notice.last_emailed_to ? (
          <span>
            Emailed: {notice.last_emailed_to}
            {notice.last_emailed_at ? ` (${formatDate(notice.last_emailed_at)})` : ""}
          </span>
        ) : null}
      </div>
      {notice.summary ? (
        <p className="line-clamp-2 whitespace-pre-wrap text-xs leading-relaxed text-[var(--color-ink-2)]">
          {notice.summary}
        </p>
      ) : null}
    </div>
  );
}

function NoticeDatesCell({ notice }: { notice: NoticeRecord }) {
  const today = todayLocalDateInput();
  return (
    <div className="flex min-w-[10.5rem] flex-col gap-1 whitespace-nowrap text-xs" data-testid="notice-dates-cell">
      <span className="whitespace-nowrap text-[var(--color-ink-2)]">
        {notice.direction === "received" ? "Received" : "Sent"}:{" "}
        {formatDate(noticeDate(notice))}
      </span>
      {notice.reply_due_on ? (
        <span
          className={
            isOverdue(notice, today)
              ? "whitespace-nowrap font-medium text-[var(--color-warn-text)]"
              : "whitespace-nowrap text-[var(--color-mute)]"
          }
        >
          Reply due: {formatDate(notice.reply_due_on)}
        </span>
      ) : null}
    </div>
  );
}

function NoticeStatusOwnerCell({ notice }: { notice: NoticeRecord }) {
  const { canManage, directoryOwners, updatingNoticeId, onUpdate } =
    useNoticeTableRowContext();
  const legacy = isLegacy(notice);
  const updating = updatingNoticeId === notice.id;
  if (canManage && !legacy) {
    return (
      <div className="flex min-w-[9.5rem] flex-col gap-1.5">
        <select
          id={`notice-status-${notice.id}`}
          aria-label={`Status for ${notice.subject}`}
          className={compactSelectClass}
          value={notice.status}
          disabled={updating}
          onChange={(event) =>
            onUpdate(notice.id, {
              status: event.target.value,
              expected_updated_at: notice.updated_at,
            })
          }
        >
          {Array.from(new Set([...STATUS_OPTIONS, notice.status])).map((status) => (
            <option key={status} value={status}>
              {humanize(status)}
            </option>
          ))}
        </select>
        <select
          id={`notice-owner-${notice.id}`}
          aria-label={`Owner for ${notice.subject}`}
          className={compactSelectClass}
          value={notice.owner_membership_id ?? ""}
          disabled={updating}
          onChange={(event) =>
            onUpdate(notice.id, {
              owner_membership_id: event.target.value || null,
              expected_updated_at: notice.updated_at,
            })
          }
        >
          <option value="">Unassigned</option>
          {directoryOwners.map((owner) => (
            <option key={owner.membership_id} value={owner.membership_id}>
              {owner.full_name}
            </option>
          ))}
        </select>
      </div>
    );
  }
  return (
    <div className="flex min-w-[8rem] flex-col items-start gap-1">
      <Badge>{humanize(notice.status)}</Badge>
    </div>
  );
}

function NoticeConnectedActionsCell({ notice }: { notice: NoticeRecord }) {
  const {
    canCreate,
    canManage,
    canSendEmail,
    downloadingId,
    updatingNoticeId,
    onDownload,
    onEdit,
    onSendEmail,
    onUpload,
  } = useNoticeTableRowContext();
  return (
    <NoticeActionsCell
      notice={notice}
      canUpload={canCreate}
      canManage={canManage}
      canSendEmail={canSendEmail}
      updating={updatingNoticeId === notice.id}
      downloading={downloadingId === notice.id}
      onEdit={onEdit}
      onSendEmail={onSendEmail}
      onUpload={onUpload}
      onDownload={onDownload}
    />
  );
}

const NOTICE_COLUMNS: ColumnDef<NoticeRecord, unknown>[] = [
  {
    id: "subject",
    header: "Notice",
    accessorFn: (n) => n.subject || n.filename || "Untitled notice",
    cell: (ctx) => <NoticeSubjectCell notice={ctx.row.original} />,
  },
  {
    id: "dates",
    header: "Dates",
    accessorFn: (n) => noticeDate(n) ?? "",
    cell: (ctx) => <NoticeDatesCell notice={ctx.row.original} />,
  },
  {
    id: "matters",
    header: "Linked Matters",
    enableSorting: false,
    cell: (ctx) => {
      const notice = ctx.row.original;
      return (
        <div
          className="flex min-w-[12.5rem] max-w-[18rem] flex-col items-start gap-1.5"
          role="group"
          aria-label="Linked matters"
          data-testid="notice-linked-matters-cell"
        >
          {notice.matter_links.length ? (
            notice.matter_links.map((matter) => (
              <Link
                key={matter.matter_id}
                href={`/app/matters/${matter.matter_id}`}
                title={`${matter.matter_code} - ${matter.matter_title}`}
                className="inline-flex max-w-full items-center gap-1 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-2.5 py-1 text-xs font-medium text-[var(--color-ink)] hover:border-[var(--color-brand-500)]"
              >
                <span className="shrink-0 tabular-nums text-xs text-[var(--color-brand-700)]">
                  {matter.matter_code}
                </span>
                <span className="truncate">- {matter.matter_title}</span>
              </Link>
            ))
          ) : (
            <span className="text-xs text-[var(--color-mute)]">
              Standalone - no linked matters
            </span>
          )}
        </div>
      );
    },
  },
  {
    id: "status_owner",
    header: "Status & Owner",
    accessorKey: "status",
    cell: (ctx) => <NoticeStatusOwnerCell notice={ctx.row.original} />,
  },
  {
    id: "actions",
    header: "Actions",
    enableSorting: false,
    cell: (ctx) => <NoticeConnectedActionsCell notice={ctx.row.original} />,
  },
];

/**
 * Two links the search box sends a person here by:
 *   ?new=1      opens the New notice form;
 *   ?find=<id>  shows that notice first in the register and marked, on
 *               its own Received or Sent tab, with the search set to its
 *               subject.
 * The page may already be open when one is followed, so the address is read
 * again whenever the router reports a change to it. Each marker is taken out
 * of the address once it has been acted on, so a reload does not repeat it.
 */
function AnswerNoticeLinks({ onNew, onFind }: { onNew: () => void; onFind: (noticeId: string) => void }) {
  const params = useSearchParams();
  const wantsNew = params?.get("new") ?? null;
  const wantsFind = params?.get("find") ?? null;
  useEffect(() => {
    const address = new URL(window.location.href);
    const findId = address.searchParams.get("find");
    const isNew = address.searchParams.get("new") === "1";
    if (!findId && !isNew) return;
    address.searchParams.delete("find");
    address.searchParams.delete("new");
    // A null state, as Next.js documents for the native history calls: the
    // router then takes the new address as its own.
    window.history.replaceState(null, "", `${address.pathname}${address.search}${address.hash}`);
    if (findId) onFind(findId);
    else onNew();
  }, [wantsNew, wantsFind, onNew, onFind]);
  return null;
}

export default function NoticesPage() {
  const queryClient = useQueryClient();
  const [activeDirection, setActiveDirection] = useState<NoticeDirection>("received");
  const [filters, setFilters] = useState<NoticeFilters>(EMPTY_FILTERS);
  const [debouncedQuery, setDebouncedQuery] = useState(EMPTY_FILTERS.query);
  useEffect(() => {
    const handle = window.setTimeout(() => setDebouncedQuery(filters.query), 250);
    return () => window.clearTimeout(handle);
  }, [filters.query]);
  const [pageIndex, setPageIndex] = useState(0);
  const resetFilters = useCallback(() => {
    setFilters(EMPTY_FILTERS);
    setDebouncedQuery(EMPTY_FILTERS.query);
    setPageIndex(0);
  }, []);
  // R7: the single search box stays beside the Filters button at every width,
  // keeping the notice list first on desktop, tablet, and phone.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersInForce = [
    filters.status.trim() !== "",
    filters.replyStatus !== EMPTY_FILTERS.replyStatus,
    filters.matterId !== EMPTY_FILTERS.matterId,
    filters.ownerId !== EMPTY_FILTERS.ownerId,
    filters.dueFrom !== "",
    filters.dueTo !== "",
  ].filter(Boolean).length;
  const [createOpen, setCreateOpen] = useState(false);
  const [editingNotice, setEditingNotice] = useState<NoticeRecord | null>(null);
  const [emailTarget, setEmailTarget] = useState<SendNoticeEmailTarget | null>(null);
  const [matterSearch, setMatterSearch] = useState("");
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const canCreate = useCapability("documents:upload");
  const canManage = useCapability("documents:manage");
  const canSendEmail = useCapability("communications:write");
  // A link can ask for the form before the person's permissions are known,
  // so the request is kept and the form opens only for one who may create.
  const formOpen = (createOpen && canCreate) || Boolean(editingNotice);
  const deferredMatterSearch = useDeferredValue(matterSearch);
  const currentContext = useMemo(() => getStoredContext(), []);
  const openNewFromLink = useCallback(() => {
    setMatterSearch("");
    setCreateOpen(true);
  }, []);
  // A notice picked in the search box is shown first in the register and
  // marked, with the register searched by its subject. The search alone is
  // not enough: two notices can share a subject, and a subject does not
  // always match itself on the server. The pick is remembered with the
  // filters set for it, so editing a filter, resetting them or changing the
  // tab makes a new object and drops the mark without each control saying so.
  const [found, setFound] = useState<{ id: string; direction: NoticeDirection; filters: NoticeFilters } | null>(null);
  const findOrder = useRef(0);
  const findFromLink = useCallback((noticeId: string) => {
    const order = ++findOrder.current;
    // The id came from the address. Anything not shaped like one is not sent.
    if (!NOTICE_ID_SHAPE.test(noticeId)) {
      toast.error("Notice not found.");
      return;
    }
    void queryClient
      .fetchQuery({ queryKey: ["notices", "found", noticeId], queryFn: () => getNotice(noticeId), staleTime: FOUND_FRESH_MS })
      .then((notice) => {
        // Two quick picks: only the later one is shown.
        if (order !== findOrder.current) return;
        const next = { ...EMPTY_FILTERS, query: notice.subject.slice(0, 200) };
        setActiveDirection(notice.direction);
        setFilters(next);
        setDebouncedQuery(next.query);
        setFound({ id: notice.id, direction: notice.direction, filters: next });
      })
      .catch((error) => {
        if (order === findOrder.current) toast.error(apiErrorMessage(error, "Could not find that notice."));
      });
  }, [queryClient]);
  const focusedNoticeId = found && found.filters === filters && found.direction === activeDirection ? found.id : null;
  // ?notice=<id>: the matter Notices duplicate link opens that register notice.
  useEffect(() => {
    const noticeId = new URLSearchParams(window.location.search).get("notice");
    if (!noticeId) return;
    void getNotice(noticeId)
      .then(setEditingNotice)
      .catch((error) => toast.error(apiErrorMessage(error, "Could not open the notice.")));
  }, []);

  const registerParams = useMemo<NoticeListParams>(
    () => ({
      limit: NOTICE_PAGE_SIZE,
      direction: activeDirection,
      query: debouncedQuery.trim() || undefined,
      status: filters.status.trim() || undefined,
      ...(filters.replyStatus !== "all" ? { reply_status: filters.replyStatus } : {}),
      matter_id: filters.matterId === "all" ? undefined : filters.matterId,
      owner_membership_id:
        filters.ownerId === "all" ? undefined : filters.ownerId,
      due_from: filters.dueFrom || undefined,
      due_to: filters.dueTo || undefined,
    }),
    [
      activeDirection,
      debouncedQuery,
      filters.dueFrom,
      filters.dueTo,
      filters.matterId,
      filters.ownerId,
      filters.replyStatus,
      filters.status,
    ],
  );
  const hasFilters = Object.entries(filters).some(([key, value]) =>
    key === "matterId" || key === "ownerId" || key === "replyStatus"
      ? value !== "all"
      : Boolean(value),
  );
  const hasAppliedFilters =
    Boolean(debouncedQuery.trim()) ||
    Boolean(filters.status.trim()) ||
    filters.replyStatus !== "all" ||
    filters.matterId !== "all" ||
    filters.ownerId !== "all" ||
    Boolean(filters.dueFrom) ||
    Boolean(filters.dueTo);

  const noticesQuery = useInfiniteQuery({
    queryKey: ["notices", "register", registerParams],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      listNotices(
        {
          ...registerParams,
          cursor: pageParam,
          include_total: pageParam == null,
        },
        { signal },
      ),
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
  });
  // Keep initial mount within the 2-in-flight read budget: register + owners
  // run first, then secondary direction total and the MatterPicker filter run
  // once the primary register settles.
  const [registerSettled, setRegisterSettled] = useState(false);
  if (!registerSettled && noticesQuery.isFetched) {
    setRegisterSettled(true);
  }
  const receivedTotalQuery = useQuery({
    queryKey: ["notices", "direction-total", "received"],
    queryFn: ({ signal }) =>
      listNotices({ limit: 1, direction: "received" }, { signal }),
    enabled: registerSettled && (activeDirection !== "received" || hasAppliedFilters),
    staleTime: 60_000,
  });
  const sentTotalQuery = useQuery({
    queryKey: ["notices", "direction-total", "sent"],
    queryFn: ({ signal }) =>
      listNotices({ limit: 1, direction: "sent" }, { signal }),
    enabled: registerSettled && (activeDirection !== "sent" || hasAppliedFilters),
    staleTime: 60_000,
  });
  // The form's Matter list: server search with cursor pages, read only while
  // the form is open. The register's Matter filter is a MatterPicker.
  const mattersQuery = useInfiniteQuery({
    queryKey: ["matters", "notice-options", deferredMatterSearch],
    queryFn: ({ pageParam }) => loadMatterOptions(deferredMatterSearch, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: formOpen,
  });
  const ownersQuery = useQuery({
    queryKey: ["notices", "owner-options"],
    queryFn: listNoticeOwners,
    enabled: canManage,
    staleTime: 5 * 60_000,
  });
  // The API's own upload allow-list and cap; the dialog never keeps a copy.
  // Loaded on demand when the create/edit dialog opens.
  const uploadPolicyQuery = useQuery({
    queryKey: ["notices", "upload-policy"],
    queryFn: getNoticeUploadPolicy,
    enabled: canCreate && formOpen,
    staleTime: 5 * 60_000,
  });
  // The last refusal of the open dialog's save, shown inline in the dialog.
  const [formError, setFormError] = useState<unknown>(null);

  const createMutation = useMutation({
    // A register read that started before this mutation cannot know about the
    // committed notice. Cancel it before writing so its bounded, stale first
    // page cannot later replace the authoritative create response and make the
    // new row disappear in large workspaces.
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ["notices", "register"] });
    },
    mutationFn: async ({ payload, file }: { payload: CreateNoticeInput; file: File | null }): Promise<{ notice: NoticeRecord; fileError: unknown | null }> => {
      let savedNotice = await createNotice(payload);
      if (!file) return { notice: savedNotice, fileError: null };
      try {
        savedNotice = await uploadNoticeFile(
          savedNotice.id,
          file,
          savedNotice.updated_at,
        );
        return { notice: savedNotice, fileError: null };
      }
      catch (fileError) { return { notice: savedNotice, fileError }; }
    },
    onSuccess: ({ notice, fileError }) => {
      // The create response is already the server-authoritative record. Put it
      // into its unfiltered direction register immediately so a slow
      // production reconciliation cannot hide a successfully committed sent
      // notice merely because it was created while the Received tab was
      // active. Cached registers are marked stale below without fanning out
      // active refetches across the concurrency-one API.
      const unfilteredRegister =
        !registerParams.query &&
        !registerParams.status &&
        !registerParams.reply_status &&
        !registerParams.matter_id &&
        !registerParams.owner_membership_id &&
        !registerParams.due_from &&
        !registerParams.due_to;
      if (unfilteredRegister) {
        const targetRegisterParams = {
          ...registerParams,
          direction: notice.direction,
        };
        queryClient.setQueryData<InfiniteData<NoticeListResponse>>(
          ["notices", "register", targetRegisterParams],
          (current) => {
            if (!current) {
              return {
                pages: [{ notices: [notice], total: 1, next_cursor: null }],
                pageParams: [null],
              };
            }
            const alreadyPresent = current.pages.some((page) =>
              page.notices.some((row) => row.id === notice.id),
            );
            return {
              ...current,
              pages: current.pages.map((page, index) => ({
                ...page,
                notices: alreadyPresent
                  ? page.notices.map((row) =>
                      row.id === notice.id ? notice : row,
                    )
                  : index === 0
                    ? [notice, ...page.notices]
                    : page.notices,
                total:
                  typeof page.total === "number"
                    ? page.total + (alreadyPresent ? 0 : 1)
                    : page.total,
              })),
            };
          },
        );
      }
      queryClient.setQueryData<NoticeListResponse>(
        ["notices", "direction-total", notice.direction],
        (current) => current
          ? {
              ...current,
              notices: [notice],
              total:
                (typeof current.total === "number" ? current.total : 0) +
                (current.notices.some((row) => row.id === notice.id) ? 0 : 1),
            }
          : current,
      );
      setCreateOpen(false);
      void queryClient.invalidateQueries({
        queryKey: ["notices", "register"],
        // An unfiltered register already contains the authoritative response.
        // A filtered active register is the one case where the client cannot
        // know whether the new record matches, so reconcile that single query.
        refetchType:
          !unfilteredRegister && notice.direction === registerParams.direction
            ? "active"
            : "none",
      });
      void queryClient.invalidateQueries({
        queryKey: ["notices", "matter"],
        refetchType: "none",
      });
      if (fileError) toast.error(`Notice saved, but its document was not attached. ${apiErrorMessage(fileError, "Use Attach document on the saved notice to retry.")}`);
      else toast.success("Notice created.");
    },
    onError: (error) => {
      // Rule refusals and duplicates stay in the open dialog, on the field.
      if (Object.keys(noticeErrorsFromApi(error)).length > 0 || noticeDuplicateFromApi(error)) {
        setFormError(error);
        return;
      }
      toast.error(apiErrorMessage(error, "Could not create the notice."));
    },
  });
  const updateMutation = useMutation({
    mutationFn: ({ noticeId, input }: { noticeId: string; input: UpdateNoticeInput; closeDialog?: boolean }) => updateNotice(noticeId, input),
    onSuccess: (updatedNotice, variables) => {
      // A successful PATCH must release the row controls immediately. Keeping
      // the mutation pending until every active/inactive notice query refetches
      // can leave the row disabled indefinitely when one refresh is slow.
      // Apply the authoritative response first so the enabled control also has
      // the new concurrency token and cannot submit a stale follow-up write.
      queryClient.setQueriesData<InfiniteData<NoticeListResponse>>(
        { queryKey: ["notices", "register"] },
        (current) => current
          ? {
              ...current,
              pages: current.pages.map((page) => ({
                ...page,
                notices: page.notices.map((row) =>
                  row.id === updatedNotice.id ? updatedNotice : row,
                ),
              })),
            }
          : current,
      );
      void queryClient.invalidateQueries({ queryKey: ["notices"] });
      if (variables.closeDialog) setEditingNotice(null);
      toast.success("Notice updated.");
    },
    onError: (error, variables) => {
      void queryClient.invalidateQueries({ queryKey: ["notices"] });
      if (
        variables.closeDialog &&
        (Object.keys(noticeErrorsFromApi(error)).length > 0 || noticeDuplicateFromApi(error))
      ) {
        // A rule refusal or a duplicate leaves the dialog open with the
        // user's edits, the field marked or the matched notice named, as on create.
        setFormError(error);
        return;
      }
      if (variables.closeDialog) {
        void getNotice(variables.noticeId)
          .then(setEditingNotice)
          .catch(() => {
            // The list invalidation above remains the fallback when the record
            // is no longer visible under the current access policy.
          });
      }
      toast.error(apiErrorMessage(error, "Could not update the notice. Refresh and retry if another session changed it."));
    },
  });
  const fileMutation = useMutation({
    mutationFn: ({ noticeId, file, expectedUpdatedAt }: { noticeId: string; file: File; expectedUpdatedAt: string }) => uploadNoticeFile(noticeId, file, expectedUpdatedAt),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["notices"] }); toast.success("Notice document attached."); },
    onError: async (error) => {
      await queryClient.invalidateQueries({ queryKey: ["notices"] });
      toast.error(apiErrorMessage(error, "Could not attach the notice document. The notice was refreshed; retry with the latest version."));
    },
  });

  // Every write on this page marks ["notices"] stale, so the picked record
  // is read again with the register and never keeps an old version.
  const pickedQuery = useQuery({
    queryKey: ["notices", "found", focusedNoticeId],
    queryFn: () => getNotice(focusedNoticeId as string),
    enabled: focusedNoticeId !== null,
    staleTime: FOUND_FRESH_MS,
  });

  useEffect(() => {
    setPageIndex(0);
  }, [registerParams]);

  const loadedPages = useMemo(
    () => noticesQuery.data?.pages ?? [],
    [noticesQuery.data?.pages],
  );
  const safePageIndex = Math.min(pageIndex, Math.max(0, loadedPages.length - 1));
  const currentPageNotices = useMemo(
    () => loadedPages[safePageIndex]?.notices ?? [],
    [loadedPages, safePageIndex],
  );
  const notices = useMemo(() => {
    const records = new Map<string, NoticeRecord>();
    for (const page of loadedPages) {
      for (const notice of page.notices) records.set(notice.id, notice);
    }
    return Array.from(records.values());
  }, [loadedPages]);
  const matchingTotal = loadedPages[0]?.total ?? 0;
  const receivedTotal =
    receivedTotalQuery.data?.total ??
    (activeDirection === "received" && !hasAppliedFilters ? matchingTotal : 0);
  const sentTotal =
    sentTotalQuery.data?.total ??
    (activeDirection === "sent" && !hasAppliedFilters ? matchingTotal : 0);

  const directoryOwners = useMemo(() => {
    const options = new Map<string, OwnerOption>();
    for (const notice of notices) if (notice.owner_membership_id && notice.owner_name) options.set(notice.owner_membership_id, { membership_id: notice.owner_membership_id, full_name: notice.owner_name });
    if (currentContext?.membership.id && currentContext.user.full_name) options.set(currentContext.membership.id, { membership_id: currentContext.membership.id, full_name: currentContext.user.full_name });
    for (const owner of ownersQuery.data ?? []) options.set(owner.membership_id, { membership_id: owner.membership_id, full_name: owner.name });
    return Array.from(options.values()).sort((left, right) => left.full_name.localeCompare(right.full_name));
  }, [currentContext, notices, ownersQuery.data]);

  // Server rows only, so the dialog's count is the server's answer for the search.
  const formMatterOptions = useMemo(() => {
    const options = new Map<string, MatterOption>();
    for (const page of mattersQuery.data?.pages ?? []) for (const matter of page.matters) options.set(matter.id, matter);
    return Array.from(options.values());
  }, [mattersQuery.data]);
  const linkedMatterOptions = useMemo<MatterOption[]>(
    () =>
      (editingNotice?.matter_links ?? []).map((link) => ({
        id: link.matter_id,
        matter_code: link.matter_code,
        title: link.matter_title,
      })),
    [editingNotice],
  );
  const ownerOptions = useMemo(() => directoryOwners.map((owner) => ({ id: owner.membership_id, label: owner.full_name })), [directoryOwners]);
  const statusOptions = useMemo(
    () =>
      Array.from(
        new Set([...STATUS_OPTIONS, ...notices.map((notice) => notice.status)]),
      )
        .filter(Boolean)
        .sort(),
    [notices],
  );
  // The backend is the sole filter authority. Cursor pages are already sorted
  // and filtered; applying the filters again here would make unloaded matches
  // look absent and would turn `total` into a misleading client-page count.
  // The active page's rows, with a picked notice first on page 1. A picked
  // notice that the search did not return, or that has since left this tab or
  // can no longer be read, is not invented from an old copy.
  const visibleNotices = useMemo(() => {
    if (!focusedNoticeId || safePageIndex > 0) return currentPageNotices;
    const picked =
      currentPageNotices.find((notice) => notice.id === focusedNoticeId) ??
      notices.find((notice) => notice.id === focusedNoticeId) ??
      (pickedQuery.isError ? undefined : pickedQuery.data);
    if (!picked || picked.id !== focusedNoticeId || picked.direction !== activeDirection) {
      return currentPageNotices;
    }
    return [picked, ...currentPageNotices.filter((notice) => notice.id !== focusedNoticeId)];
  }, [
    activeDirection,
    currentPageNotices,
    notices,
    focusedNoticeId,
    pickedQuery.data,
    pickedQuery.isError,
    safePageIndex,
  ]);

  const activeFilterChips = useMemo(() => {
    const chips: Array<{ id: string; label: string; dismissLabel: string; onDismiss: () => void }> = [];
    if (filters.status.trim()) {
      const value = filters.status.trim();
      chips.push({
        id: "status",
        label: `Status: ${value}`,
        dismissLabel: `Dismiss status: ${value}`,
        onDismiss: () => setFilters((current) => ({ ...current, status: "" })),
      });
    }
    if (filters.replyStatus !== "all") {
      const label =
        REPLY_STATUS_OPTIONS.find((item) => item.value === filters.replyStatus)?.label ??
        filters.replyStatus;
      chips.push({
        id: "reply",
        label: `Reply: ${label}`,
        dismissLabel: `Dismiss reply state: ${label}`,
        onDismiss: () => setFilters((current) => ({ ...current, replyStatus: "all" })),
      });
    }
    if (filters.matterId !== "all") {
      chips.push({
        id: "matter",
        label: "Matter filtered",
        dismissLabel: "Dismiss matter filter",
        onDismiss: () => setFilters((current) => ({ ...current, matterId: "all" })),
      });
    }
    if (filters.ownerId !== "all") {
      const label = ownerOptions.find((item) => item.id === filters.ownerId)?.label ?? "Owner";
      chips.push({
        id: "owner",
        label: `Owner: ${label}`,
        dismissLabel: `Dismiss owner: ${label}`,
        onDismiss: () => setFilters((current) => ({ ...current, ownerId: "all" })),
      });
    }
    if (filters.dueFrom) {
      chips.push({
        id: "due-from",
        label: `Due from ${formatLegalDate(filters.dueFrom)}`,
        dismissLabel: "Dismiss due start date",
        onDismiss: () => setFilters((current) => ({ ...current, dueFrom: "" })),
      });
    }
    if (filters.dueTo) {
      chips.push({
        id: "due-to",
        label: `Due to ${formatLegalDate(filters.dueTo)}`,
        dismissLabel: "Dismiss due end date",
        onDismiss: () => setFilters((current) => ({ ...current, dueTo: "" })),
      });
    }
    return chips;
  }, [filters, ownerOptions]);

  useEffect(() => {
    // Direction-total reads are intentionally independent so both tab labels
    // work before either register has been opened. Once an unfiltered register
    // finishes reconciling, make its server-authoritative total win over any
    // optimistic increment without issuing another supporting request.
    const firstPage = noticesQuery.data?.pages[0];
    if (
      hasFilters ||
      hasAppliedFilters ||
      noticesQuery.isFetching ||
      !firstPage ||
      typeof firstPage.total !== "number"
    ) {
      return;
    }
    const firstTotal = firstPage.total;
    queryClient.setQueryData<NoticeListResponse>(
      ["notices", "direction-total", activeDirection],
      (current) => {
        const firstNotice = firstPage.notices[0];
        if (
          current &&
          current.total === firstTotal &&
          current.notices[0]?.id === firstNotice?.id
        ) {
          return current;
        }
        return {
          notices: firstNotice ? [firstNotice] : [],
          total: firstTotal,
          next_cursor: null,
        };
      },
    );
  }, [activeDirection, hasAppliedFilters, hasFilters, noticesQuery.data, noticesQuery.isFetching, queryClient]);

  const download = useCallback(async (notice: NoticeRecord) => {
    setDownloadingId(notice.id);
    try {
      await downloadNoticeFile(
        notice.id,
        nameWithExtension(notice.filename, notice.content_type, "notice-document.pdf"),
      );
    } catch (error) {
      toast.error(apiErrorMessage(error, "Could not download the notice document."));
    } finally {
      setDownloadingId(null);
    }
  }, []);

  const updatingNoticeId = updateMutation.isPending
    ? updateMutation.variables?.noticeId ?? null
    : fileMutation.isPending
      ? fileMutation.variables?.noticeId ?? null
      : null;
  const mutateUpdate = updateMutation.mutate;
  const mutateFile = fileMutation.mutate;

  const rowContextValue = useMemo<NoticeTableRowContextValue>(
    () => ({
      canCreate,
      canManage,
      canSendEmail,
      directoryOwners,
      downloadingId,
      focusedNoticeId,
      updatingNoticeId,
      onDownload: download,
      onEdit: (target) => {
        setMatterSearch("");
        setEditingNotice(target);
      },
      onSendEmail: (target) => {
        setEmailTarget({
          id: target.id,
          subject: target.subject || target.filename || "Untitled notice",
          matterId: target.matter_links[0]?.matter_id ?? null,
          hasFile: target.has_file,
          filename: target.filename,
        });
      },
      onUpdate: (noticeId, input) => mutateUpdate({ noticeId, input }),
      onUpload: (noticeId, file, expectedUpdatedAt) =>
        mutateFile({ noticeId, file, expectedUpdatedAt }),
    }),
    [
      canCreate,
      canManage,
      canSendEmail,
      directoryOwners,
      download,
      downloadingId,
      focusedNoticeId,
      mutateFile,
      mutateUpdate,
      updatingNoticeId,
    ],
  );

  const tableEmptyState = noticesQuery.isPending ? (
    <div
      className="flex items-center justify-center gap-2 py-4 text-sm text-[var(--color-mute)]"
      role="status"
      aria-label="Loading matching notices"
    >
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading matching notices...
    </div>
  ) : noticesQuery.isError ? (
    <QueryErrorState
      title="Could not load notices from this workspace"
      error={noticesQuery.error}
      onRetry={noticesQuery.refetch}
    />
  ) : (
    <EmptyState
      icon={activeDirection === "received" ? Inbox : Send}
      title={hasFilters ? "No notices match these filters" : `No ${activeDirection} notices`}
      description={
        hasFilters
          ? "Reset or adjust the workspace notice filters."
          : canCreate
            ? `Create a ${activeDirection} notice here; linking a matter is optional.`
            : `There are no ${activeDirection} notices visible in this workspace.`
      }
      action={
        hasFilters ? (
          <Button type="button" variant="outline" onClick={resetFilters}>
            <RotateCcw className="h-4 w-4" aria-hidden /> Reset filters
          </Button>
        ) : canCreate ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setMatterSearch("");
              setCreateOpen(true);
            }}
          >
            <Plus className="h-4 w-4" aria-hidden /> Create notice
          </Button>
        ) : null
      }
    />
  );

  const filtersToolbarSlot = (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        aria-expanded={filtersOpen}
        aria-controls="notice-filters"
        onClick={() => setFiltersOpen((open) => !open)}
        data-testid="notice-filters-toggle"
      >
        <Filter className="h-4 w-4" aria-hidden />
        {filtersInForce > 0 ? `Filters (${filtersInForce})` : "Filters"}
      </Button>
      {hasFilters ? (
        <Button type="button" variant="ghost" size="sm" onClick={resetFilters}>
          <RotateCcw className="h-4 w-4" aria-hidden /> Reset
        </Button>
      ) : null}
    </div>
  );

  const belowToolbarSlot = (
    <>
      {activeFilterChips.length > 0 ? (
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Active notice filters"
          data-testid="notice-active-filter-chips"
        >
          {activeFilterChips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              aria-label={chip.dismissLabel}
              onClick={chip.onDismiss}
              className="inline-flex h-7 items-center gap-1.5 rounded-full border border-[var(--color-line)] bg-[var(--color-bg-2)] px-2.5 text-xs font-medium text-[var(--color-ink)] hover:border-[var(--color-ink-3)]"
            >
              <span>{chip.label}</span>
              <X className="h-3 w-3 text-[var(--color-mute)]" aria-hidden />
            </button>
          ))}
        </div>
      ) : null}
      <div
        id="notice-filters"
        hidden={!filtersOpen}
        className={cn(
          "min-w-0 flex-col gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] p-3",
          filtersOpen ? "flex" : "hidden",
        )}
        role="group"
        aria-label="Notice filters"
        data-testid="notice-filter-grid"
      >
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-6">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="notice-status-filter">Filter by status</Label>
            <Input
              id="notice-status-filter"
              list="notice-status-suggestions"
              value={filters.status}
              onChange={(event) =>
                setFilters((current) => ({ ...current, status: event.target.value }))
              }
              placeholder="All statuses or enter exact status"
            />
            <datalist id="notice-status-suggestions">
              {statusOptions.map((status) => (
                <option key={status} value={status} />
              ))}
            </datalist>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="notice-reply-filter">Filter by reply state</Label>
            <select
              id="notice-reply-filter"
              className={selectClass}
              value={filters.replyStatus}
              onChange={(event) =>
                setFilters((current) => ({
                  ...current,
                  replyStatus: event.target.value as NoticeFilters["replyStatus"],
                }))
              }
            >
              <option value="all">All reply states</option>
              {REPLY_STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <MatterPicker
            id="notice-matter-filter"
            className="md:col-span-2 xl:col-span-2"
            label="Filter by matter"
            searchLabel="Find a matter to filter by"
            emptyOptionLabel="All matters"
            pageSize={MATTER_OPTION_PAGE}
            enabled={registerSettled}
            value={filters.matterId === "all" ? "" : filters.matterId}
            onChange={(matterId) =>
              setFilters((current) => ({ ...current, matterId: matterId || "all" }))
            }
          />
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="notice-owner-filter">Filter by owner</Label>
            <select
              id="notice-owner-filter"
              className={selectClass}
              value={filters.ownerId}
              aria-describedby={!canManage ? "notice-owner-filter-scope" : undefined}
              onChange={(event) =>
                setFilters((current) => ({ ...current, ownerId: event.target.value }))
              }
            >
              <option value="all">All owners</option>
              {ownerOptions.map((owner) => (
                <option key={owner.id} value={owner.id}>
                  {owner.label}
                </option>
              ))}
            </select>
            {!canManage ? (
              <p
                id="notice-owner-filter-scope"
                data-testid="notice-owner-filter-scope"
                className="text-xs leading-4 text-[var(--color-mute)]"
              >
                Owner choices are limited to you and owners in the loaded results. Document
                management access is required to browse the full active-member directory.
              </p>
            ) : null}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="notice-due-from">Due from</Label>
            <Input
              id="notice-due-from"
              type="date"
              value={filters.dueFrom}
              onChange={(event) =>
                setFilters((current) => ({ ...current, dueFrom: event.target.value }))
              }
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="notice-due-to">Due to</Label>
            <Input
              id="notice-due-to"
              type="date"
              value={filters.dueTo}
              onChange={(event) =>
                setFilters((current) => ({ ...current, dueTo: event.target.value }))
              }
            />
          </div>
        </div>
        <div className="flex items-center justify-end gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setFiltersOpen(false)}
            data-testid="notice-filters-done"
          >
            Done
          </Button>
        </div>
      </div>
    </>
  );

  return (
    <div className="flex flex-col gap-5" data-testid="notices-page">
      {/* Reading the address suspends while a page is prepared ahead of time;
          the boundary keeps that to this one reader. */}
      <Suspense fallback={null}>
        <AnswerNoticeLinks onNew={openNewFromLink} onFind={findFromLink} />
      </Suspense>
      <PageHeader
        title="Notices"
        actions={
          canCreate ? (
            <Button
              type="button"
              onClick={() => {
                setMatterSearch("");
                setCreateOpen(true);
              }}
            >
              <Plus className="h-4 w-4" aria-hidden /> New notice
            </Button>
          ) : null
        }
      />
      <NoticesViews current="notices" />
      {!canCreate ? (
        <div
          className="rounded-xl border border-[var(--color-line)] bg-white px-4 py-3 text-sm text-[var(--color-mute)]"
          data-testid="notices-read-only"
        >
          You have read-only notice access. Ask a workspace administrator for document upload
          permission to create notices.
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Notice direction">
        <Button
          type="button"
          size="sm"
          variant={activeDirection === "received" ? "selected" : "outline"}
          role="tab"
          aria-selected={activeDirection === "received"}
          onClick={() => setActiveDirection("received")}
          data-testid="notices-received-tab"
        >
          <Inbox className="h-4 w-4" aria-hidden /> Received ({receivedTotal})
        </Button>
        <Button
          type="button"
          size="sm"
          variant={activeDirection === "sent" ? "selected" : "outline"}
          role="tab"
          aria-selected={activeDirection === "sent"}
          onClick={() => setActiveDirection("sent")}
          data-testid="notices-sent-tab"
        >
          <Send className="h-4 w-4" aria-hidden /> Sent ({sentTotal})
        </Button>
      </div>

      <NoticeTableRowContext.Provider value={rowContextValue}>
        <DataTable
          columns={NOTICE_COLUMNS}
          data={noticesQuery.isPending || noticesQuery.isError ? [] : visibleNotices}
          getRowId={(n) => n.id}
          pinLastColumn
          searchInputId="notice-search"
          searchAriaLabel="Search"
          filterPlaceholder="Subject, authority, owner, matter…"
          toolbarSlot={filtersToolbarSlot}
          belowToolbarSlot={belowToolbarSlot}
          rowTestId={(n) => `notice-row-${n.id}`}
          rowAriaCurrent={(n) => (focusedNoticeId === n.id ? "true" : undefined)}
          rowClassName={(n) =>
            focusedNoticeId === n.id ? "bg-[var(--color-brand-50)]" : undefined
          }
          emptyState={tableEmptyState}
          server={{
            search: filters.query,
            onSearchChange: (value) =>
              setFilters((current) => ({ ...current, query: value })),
            pageIndex: safePageIndex,
            pageSize: NOTICE_PAGE_SIZE,
            totalCount: noticesQuery.isPending ? null : matchingTotal,
            canPreviousPage: safePageIndex > 0,
            canNextPage:
              safePageIndex + 1 < loadedPages.length || Boolean(noticesQuery.hasNextPage),
            busy: noticesQuery.isPending || noticesQuery.isFetchingNextPage,
            allRowsLoaded:
              !noticesQuery.isPending &&
              !noticesQuery.isError &&
              !noticesQuery.hasNextPage &&
              loadedPages.length <= 1,
            onPreviousPage: () => setPageIndex((current) => Math.max(0, current - 1)),
            onNextPage: () => {
              const nextIndex = safePageIndex + 1;
              if (nextIndex < loadedPages.length) {
                setPageIndex(nextIndex);
                return;
              }
              void noticesQuery.fetchNextPage().then((result) => {
                if ((result.data?.pages.length ?? 0) > nextIndex) {
                  setPageIndex(nextIndex);
                }
              });
            },
          }}
        />
      </NoticeTableRowContext.Provider>
      {(canCreate || canManage) ? <NoticeFormDialog open={formOpen} onOpenChange={(open) => { if (!open) { setCreateOpen(false); setEditingNotice(null); setMatterSearch(""); setFormError(null); } }} notice={editingNotice} matters={formMatterOptions} linkedMatters={linkedMatterOptions} mattersPending={mattersQuery.isPending && formOpen} mattersError={mattersQuery.isError && !mattersQuery.isFetchNextPageError} mattersHasMore={Boolean(mattersQuery.hasNextPage)} mattersLoadingMore={mattersQuery.isFetchingNextPage} onLoadMoreMatters={() => void mattersQuery.fetchNextPage()} matterSearch={matterSearch} onMatterSearchChange={setMatterSearch} owners={directoryOwners} canAssignOwner={canManage || Boolean(currentContext?.membership.id)} submitting={createMutation.isPending || updateMutation.isPending} filePolicy={uploadPolicyQuery.data ?? null} serverError={formError} onOpenExisting={(noticeId) => { setFormError(null); setCreateOpen(false); void getNotice(noticeId).then(setEditingNotice).catch((error) => toast.error(apiErrorMessage(error, "Could not open the existing notice."))); }} onSubmit={({ payload, file }) => { setFormError(null); if (editingNotice) { updateMutation.mutate({ noticeId: editingNotice.id, input: { ...payload, expected_updated_at: editingNotice.updated_at }, closeDialog: true }); } else { createMutation.mutate({ payload, file }); } }} /> : null}
      <SendNoticeEmailDialog
        target={emailTarget}
        onOpenChange={(open) => {
          if (!open) setEmailTarget(null);
        }}
        onSent={async (result) => {
          await queryClient.invalidateQueries({ queryKey: ["notices"] });
          if (result.matter_id) {
            await queryClient.invalidateQueries({ queryKey: ["matters", result.matter_id] });
          }
        }}
      />
    </div>
  );
}
