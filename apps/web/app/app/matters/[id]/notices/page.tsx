"use client";

import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Filter,
  Inbox,
  Link2,
  Loader2,
  Mail,
  Paperclip,
  Pencil,
  Search,
  Send,
  Upload,
} from "lucide-react";
import { useParams } from "next/navigation";
import { type FormEvent, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import {
  SendNoticeEmailDialog,
  type SendNoticeEmailTarget,
} from "@/components/notices/SendNoticeEmailDialog";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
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
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage } from "@/lib/api/config";
import {
  updateMatterAttachmentMetadata,
  uploadMatterAttachment,
} from "@/lib/api/endpoints";
import {
  downloadNoticeFile,
  fetchNoticeSummary,
  listNotices,
  updateNotice,
  type NoticeRecord,
  type NoticeReplyStatus,
} from "@/lib/api/notices";
import type { WorkspaceAttachment } from "@/lib/api/workspace-types";
import { useCapability } from "@/lib/capabilities";
import { formatLegalDate, todayLocalDateInput } from "@/lib/dates";
import { meaningfulTextError } from "@/lib/field-validation";
import { formatCurrencyMinorUnits } from "@/lib/minor-units";
import { useMatterWorkspace } from "@/lib/use-matter-workspace";
import {
  validateNoticeFile,
  acceptAttribute,
  parseAmountMinor,
} from "@/lib/notice-rules";
import {
  MatterNoticeUploadForm,
  NOTICE_MODE_OPTIONS,
  NOTICE_STATUS_OPTIONS,
  NOTICE_TYPE_OPTIONS,
} from "@/components/matters/MatterNoticeUploadForm";
import { enumLabel } from "@/lib/display-labels";

type NoticeDirection = "received" | "sent";
type RelatedDocumentRole = "reply" | "supporting";

type NoticeFilters = {
  query: string;
  status: string;
  replyStatus: string;
  dueFrom: string;
  dueTo: string;
  authority: string;
  matter: string;
  department: string;
};

type RelatedUploadTarget = {
  parentId: string;
  parentSubject: string;
  direction: NoticeDirection;
  role: RelatedDocumentRole;
};

type ManagedNoticeTarget =
  | { kind: "standalone"; record: NoticeRecord }
  | { kind: "attachment"; record: WorkspaceAttachment };

type NoticeEditDraft = {
  direction: NoticeDirection;
  subject: string;
  type: string;
  status: string;
  mode: string;
  authority: string;
  receivedFrom: string;
  department: string;
  internalSpoc: string;
  counselEngaged: string;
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
  summary: string;
  response: string;
  remarks: string;
  internalRemarks: string;
  matterIds: string[];
};

const EMPTY_FILTERS: NoticeFilters = {
  query: "",
  status: "",
  replyStatus: "",
  dueFrom: "",
  dueTo: "",
  authority: "",
  matter: "",
  department: "",
};

const selectClass =
  "flex h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-sm text-[var(--color-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] focus-visible:ring-offset-1";

function displayName(doc: WorkspaceAttachment): string {
  return doc.original_filename ?? doc.filename ?? "Notice document";
}

function formatDate(value: string | null | undefined): string {
  return formatLegalDate(value);
}

function todayIso(): string {
  return todayLocalDateInput();
}

function humanSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "-";
  const units = ["B", "KB", "MB", "GB"];
  let index = 0;
  let size = bytes;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return `${size.toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

function formatMoney(
  minor: number | null | undefined,
  currency: string | null | undefined,
): string | null {
  if (minor === null || minor === undefined) return null;
  return formatCurrencyMinorUnits(minor, currency || "INR");
}

function minorToMajorInput(minor: number | null | undefined): string {
  if (minor === null || minor === undefined) return "";
  return (minor / 100).toFixed(minor % 100 === 0 ? 0 : 2);
}

function noticeDirection(notice: WorkspaceAttachment): NoticeDirection {
  return notice.notice_direction === "sent" ? "sent" : "received";
}

function noticeDocumentRole(notice: WorkspaceAttachment): string {
  return notice.notice_document_role ?? "notice";
}

function noticeDate(notice: WorkspaceAttachment): string | null | undefined {
  return noticeDirection(notice) === "sent"
    ? notice.notice_sent_on ?? notice.document_date ?? notice.created_at
    : notice.notice_received_on ?? notice.document_date ?? notice.created_at;
}

function replyStatus(notice: WorkspaceAttachment): string | null {
  if (noticeDirection(notice) !== "received") return null;
  return notice.notice_reply_status ?? "not_required";
}

function replyStatusLabel(notice: WorkspaceAttachment): string {
  const status = replyStatus(notice);
  if (status === "reply_sent") return "Reply Sent";
  if (status === "reply_overdue") return "Reply Overdue";
  if (status === "reply_due_today") return "Reply Due Today";
  if (status === "reply_due_in_days") {
    return `Reply Due in ${notice.notice_reply_days_remaining ?? "?"} Days`;
  }
  if (status === "reply_pending") return "Reply Pending";
  return "No Reply Required";
}

function replyBadgeTone(notice: WorkspaceAttachment): "neutral" | "brand" | "success" | "warning" {
  const status = replyStatus(notice);
  if (status === "reply_sent") return "success";
  if (status === "reply_due_today" || status === "reply_overdue") return "warning";
  if (status === "reply_due_in_days" || status === "reply_pending") return "brand";
  return "neutral";
}

function searchableText(notice: WorkspaceAttachment): string {
  return [
    displayName(notice),
    notice.notice_subject,
    notice.notice_type,
    notice.notice_authority,
    notice.notice_source,
    notice.notice_received_from,
    notice.notice_summary,
    notice.notice_response,
    notice.notice_remarks,
    notice.notice_status,
    notice.notice_department,
    notice.notice_internal_spoc,
    notice.notice_internal_remarks,
    notice.notice_counsel_engaged,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function dateInRange(value: string | null | undefined, from: string, to: string): boolean {
  if (!from && !to) return true;
  if (!value) return false;
  const dateValue = value.slice(0, 10);
  if (from && dateValue < from) return false;
  if (to && dateValue > to) return false;
  return true;
}

function globalNoticeSearchableText(notice: NoticeRecord): string {
  return [
    notice.subject,
    notice.type,
    notice.authority,
    notice.received_from,
    notice.summary,
    notice.response,
    notice.remarks,
    notice.department,
    notice.owner_name,
    notice.filename,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

const LINKED_GLOBAL_NOTICES_PAGE_SIZE = 50;

function optionsWithCurrent(options: readonly string[], current: string): string[] {
  const trimmed = current.trim();
  if (!trimmed || options.includes(trimmed)) return [...options];
  return [trimmed, ...options];
}

function draftFromStandalone(record: NoticeRecord): NoticeEditDraft {
  return {
    direction: record.direction,
    subject: record.subject ?? "",
    type: record.type ?? "",
    status: record.status ?? "Open",
    mode: record.mode ?? "",
    authority: record.authority ?? "",
    receivedFrom: record.received_from ?? "",
    department: record.department ?? "",
    internalSpoc: record.internal_spoc ?? "",
    counselEngaged: record.counsel_engaged ?? "",
    receivedOn: record.received_on ?? "",
    sentOn: record.sent_on ?? "",
    replyDueOn: record.reply_due_on ?? "",
    replyRequired: record.reply_required,
    replySent: record.reply_sent,
    replySentOn: record.reply_sent_on ?? "",
    amount: minorToMajorInput(record.amount_minor),
    disputeAmount: minorToMajorInput(record.dispute_amount_minor),
    recoveredAmount: minorToMajorInput(record.recovered_amount_minor),
    currency: record.currency || "INR",
    summary: record.summary ?? "",
    response: record.response ?? "",
    remarks: record.remarks ?? "",
    internalRemarks: record.internal_remarks ?? "",
    matterIds: record.matter_links.map((link) => link.matter_id),
  };
}

function draftFromAttachment(record: WorkspaceAttachment, matterId: string): NoticeEditDraft {
  const dir = noticeDirection(record);
  return {
    direction: dir,
    subject: record.notice_subject ?? displayName(record),
    type: record.notice_type ?? "",
    status: record.notice_status ?? "Open",
    mode: record.notice_mode ?? "",
    authority: record.notice_authority ?? "",
    receivedFrom: record.notice_received_from ?? record.notice_source ?? "",
    department: record.notice_department ?? "",
    internalSpoc: record.notice_internal_spoc ?? "",
    counselEngaged: record.notice_counsel_engaged ?? "",
    receivedOn: record.notice_received_on ?? (dir === "received" ? record.document_date ?? "" : ""),
    sentOn: record.notice_sent_on ?? (dir === "sent" ? record.document_date ?? "" : ""),
    replyDueOn: record.notice_reply_due_on ?? "",
    replyRequired: Boolean(record.notice_reply_required),
    replySent: Boolean(record.notice_reply_sent),
    replySentOn: record.notice_reply_sent_on ?? "",
    amount: minorToMajorInput(record.notice_amount_minor),
    disputeAmount: minorToMajorInput(record.notice_dispute_amount_minor),
    recoveredAmount: minorToMajorInput(record.notice_recovered_amount_minor),
    currency: record.notice_currency || "INR",
    summary: record.notice_summary ?? "",
    response: record.notice_response ?? "",
    remarks: record.notice_remarks ?? "",
    internalRemarks: record.notice_internal_remarks ?? "",
    matterIds: [matterId],
  };
}

export default function MatterNoticesPage() {
  const params = useParams<{ id: string }>();
  const matterId = params.id;
  const queryClient = useQueryClient();
  const relatedFileInput = useRef<HTMLInputElement | null>(null);
  const [activeTab, setActiveTab] = useState<NoticeDirection>("received");
  const [filters, setFilters] = useState<NoticeFilters>(EMPTY_FILTERS);
  const [relatedUploadTarget, setRelatedUploadTarget] =
    useState<RelatedUploadTarget | null>(null);
  const [replySentDates, setReplySentDates] = useState<Record<string, string>>({});
  const [downloadingGlobalId, setDownloadingGlobalId] = useState<string | null>(null);
  const [managedNotice, setManagedNotice] = useState<ManagedNoticeTarget | null>(null);
  const [emailTarget, setEmailTarget] = useState<SendNoticeEmailTarget | null>(null);
  const [editDraft, setEditDraft] = useState<NoticeEditDraft | null>(null);
  const [editFormError, setEditFormError] = useState<string | null>(null);
  const canUpload = useCapability("documents:upload");
  const canManageDocuments = useCapability("documents:manage");
  const canSendEmail = useCapability("communications:write");
  const { data } = useMatterWorkspace(matterId);
  const linkedNoticeParams = useMemo(
    () => ({
      matter_id: matterId,
      direction: activeTab,
      source_kind: "standalone" as const,
      query: filters.query.trim() || undefined,
      status: filters.status || undefined,
      reply_status:
        activeTab === "received" && filters.replyStatus
          ? (filters.replyStatus as NoticeReplyStatus)
          : undefined,
      authority: filters.authority.trim() || undefined,
      department: filters.department.trim() || undefined,
      due_from: filters.dueFrom || undefined,
      due_to: filters.dueTo || undefined,
      limit: LINKED_GLOBAL_NOTICES_PAGE_SIZE,
    }),
    [
      activeTab,
      filters.authority,
      filters.department,
      filters.dueFrom,
      filters.dueTo,
      filters.query,
      filters.replyStatus,
      filters.status,
      matterId,
    ],
  );
  const linkedGlobalSummaryQuery = useQuery({
    queryKey: ["notices", "matter", matterId, "summary"],
    queryFn: ({ signal }) =>
      fetchNoticeSummary(
        {
          matter_id: matterId,
          source_kind: "standalone",
        },
        { signal },
      ),
  });
  const linkedGlobalNoticesQuery = useInfiniteQuery({
    queryKey: ["notices", "matter", matterId, linkedNoticeParams],
    initialPageParam: null as string | null,
    placeholderData: keepPreviousData,
    queryFn: ({ pageParam, signal }) =>
      listNotices(
        {
          ...linkedNoticeParams,
          cursor: pageParam,
          include_total: pageParam == null,
        },
        { signal },
      ),
    getNextPageParam: (lastPage, allPages) => {
      const next = lastPage.next_cursor ?? null;
      if (!next) return undefined;
      // Guard against a repeated cursor creating an infinite paging loop.
      if (allPages.slice(0, -1).some((page) => page.next_cursor === next)) {
        return undefined;
      }
      return next;
    },
  });

  const linkedGlobalNotices = useMemo(() => {
    const notices = new Map<string, NoticeRecord>();
    for (const page of linkedGlobalNoticesQuery.data?.pages ?? []) {
      for (const notice of page.notices) {
        if (notice.source_kind === "standalone" && !notice.read_only) {
          notices.set(notice.id, notice);
        }
      }
    }
    return Array.from(notices.values());
  }, [linkedGlobalNoticesQuery.data]);

  const allNoticeDocuments = useMemo(
    () => (data?.attachments ?? []).filter((attachment) => attachment.document_type === "notice"),
    [data?.attachments],
  );

  const primaryNotices = useMemo(
    () =>
      allNoticeDocuments
        .filter(
          (attachment) =>
            noticeDocumentRole(attachment) === "notice" &&
            !attachment.notice_parent_attachment_id,
        )
        .sort((left, right) => {
          const leftDate = noticeDate(left) ?? "";
          const rightDate = noticeDate(right) ?? "";
          return rightDate.localeCompare(leftDate);
        }),
    [allNoticeDocuments],
  );

  const childDocumentsByParent = useMemo(() => {
    const grouped = new Map<string, WorkspaceAttachment[]>();
    for (const document of allNoticeDocuments) {
      const parentId = document.notice_parent_attachment_id;
      if (!parentId) continue;
      const group = grouped.get(parentId) ?? [];
      group.push(document);
      grouped.set(parentId, group);
    }
    for (const group of grouped.values()) {
      group.sort((left, right) => (right.created_at ?? "").localeCompare(left.created_at ?? ""));
    }
    return grouped;
  }, [allNoticeDocuments]);

  const receivedNotices = primaryNotices.filter(
    (notice) => noticeDirection(notice) === "received",
  );
  const sentNotices = primaryNotices.filter((notice) => noticeDirection(notice) === "sent");
  const pendingReplies = receivedNotices.filter((notice) =>
    ["reply_pending", "reply_due_in_days"].includes(replyStatus(notice) ?? ""),
  );
  const overdueReplies = receivedNotices.filter(
    (notice) => replyStatus(notice) === "reply_overdue",
  );
  const dueTodayReplies = receivedNotices.filter(
    (notice) => replyStatus(notice) === "reply_due_today",
  );
  const dueThisWeekReplies = receivedNotices.filter((notice) => {
    const days = notice.notice_reply_days_remaining;
    return replyStatus(notice) === "reply_due_in_days" && days !== null && days !== undefined && days <= 7;
  });
  const globalNoticeSummary = linkedGlobalSummaryQuery.data;
  const globalReceivedCount = globalNoticeSummary?.received_count ?? 0;
  const globalSentCount = globalNoticeSummary?.sent_count ?? 0;
  const globalPendingReplyCount = globalNoticeSummary?.pending_reply_count ?? 0;
  const globalOverdueReplyCount = globalNoticeSummary?.overdue_reply_count ?? 0;
  const globalDueTodayReplyCount = globalNoticeSummary?.due_today_reply_count ?? 0;
  const globalDueThisWeekReplyCount = globalNoticeSummary?.due_this_week_reply_count ?? 0;

  const visibleNotices = primaryNotices.filter((notice) => {
    if (noticeDirection(notice) !== activeTab) return false;
    if (filters.query && !searchableText(notice).includes(filters.query.toLowerCase())) {
      return false;
    }
    if (filters.status && (notice.notice_status || "Open") !== filters.status) {
      return false;
    }
    if (activeTab === "received" && filters.replyStatus && replyStatus(notice) !== filters.replyStatus) {
      return false;
    }
    if (!dateInRange(notice.notice_reply_due_on, filters.dueFrom, filters.dueTo)) {
      return false;
    }
    if (
      filters.authority &&
      !(notice.notice_authority ?? "").toLowerCase().includes(filters.authority.toLowerCase())
    ) {
      return false;
    }
    if (
      filters.department &&
      !(notice.notice_department ?? "").toLowerCase().includes(filters.department.toLowerCase())
    ) {
      return false;
    }
    if (filters.matter && data?.matter) {
      const matterText = `${data.matter.matter_code} ${data.matter.title}`.toLowerCase();
      if (!matterText.includes(filters.matter.toLowerCase())) return false;
    }
    return true;
  });

  const visibleGlobalNotices = linkedGlobalNotices.filter((notice) => {
    if (notice.direction !== activeTab) return false;
    if (
      filters.query &&
      !globalNoticeSearchableText(notice).includes(filters.query.toLowerCase())
    ) {
      return false;
    }
    if (filters.status && notice.status !== filters.status) return false;
    if (
      activeTab === "received" &&
      filters.replyStatus &&
      (filters.replyStatus === "reply_sent"
        ? !notice.reply_sent
        : filters.replyStatus === "not_required"
          ? notice.reply_required
          : filters.replyStatus === "reply_overdue"
            ? !(
                notice.reply_required &&
                !notice.reply_sent &&
                notice.reply_due_on &&
                notice.reply_due_on.slice(0, 10) < todayIso()
              )
            : !(notice.reply_required && !notice.reply_sent))
    ) {
      return false;
    }
    if (!dateInRange(notice.reply_due_on, filters.dueFrom, filters.dueTo)) return false;
    if (
      filters.authority &&
      !(notice.authority ?? "").toLowerCase().includes(filters.authority.toLowerCase())
    ) return false;
    if (
      filters.department &&
      !(notice.department ?? "").toLowerCase().includes(filters.department.toLowerCase())
    ) return false;
    if (filters.matter && data?.matter) {
      const matterText = `${data.matter.matter_code} ${data.matter.title}`.toLowerCase();
      if (!matterText.includes(filters.matter.toLowerCase())) return false;
    }
    return true;
  });

  const statusOptions = Array.from(
    new Set([
      ...primaryNotices.map((notice) => notice.notice_status || "Open"),
      ...(globalNoticeSummary?.statuses ?? []),
      ...linkedGlobalNotices.map((notice) => notice.status),
    ]),
  ).sort();

  const invalidateWorkspace = async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: ["matters", matterId, "workspace"],
      }),
      queryClient.invalidateQueries({
        queryKey: ["notices", "matter", matterId],
      }),
    ]);
  };

  const relatedUploadMutation = useMutation({
    mutationFn: ({ file, target }: { file: File; target: RelatedUploadTarget }) => {
      const sentOn = target.role === "reply" ? replySentDates[target.parentId] || todayIso() : null;
      return uploadMatterAttachment({
        matterId,
        file,
        documentType: "notice",
        lifecycleStage: "initiation",
        documentDate: sentOn,
        noticeDirection: target.direction,
        noticeDocumentRole: target.role,
        noticeParentAttachmentId: target.parentId,
        noticeSubject:
          target.role === "reply"
            ? `Reply - ${target.parentSubject}`
            : `Supporting - ${target.parentSubject}`,
        noticeReplySentOn: sentOn,
        sequenceIndex: null,
        linkedCourtOrderId: null,
        hearingId: null,
      });
    },
    onSuccess: async (_result, variables) => {
      await invalidateWorkspace();
      toast.success(
        variables.target.role === "reply"
          ? "Reply document uploaded."
          : "Supporting document uploaded.",
      );
      setRelatedUploadTarget(null);
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not upload the notice document."));
    },
    onSettled: () => {
      if (relatedFileInput.current) relatedFileInput.current.value = "";
    },
  });

  const markReplySentMutation = useMutation({
    mutationFn: (notice: WorkspaceAttachment) =>
      updateMatterAttachmentMetadata({
        matterId,
        attachmentId: notice.id,
        notice_reply_sent: true,
        notice_reply_sent_on: replySentDates[notice.id] || todayIso(),
      }),
    onSuccess: async () => {
      await invalidateWorkspace();
      toast.success("Reply status updated.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not update reply status."));
    },
  });

  const manageNoticeMutation = useMutation({
    mutationFn: async ({
      target,
      draft,
    }: {
      target: ManagedNoticeTarget;
      draft: NoticeEditDraft;
    }) => {
      const isReceived = draft.direction === "received";
      const amount = parseAmountMinor(draft.amount, "Amount");
      const dispute = parseAmountMinor(draft.disputeAmount, "Dispute amount");
      const recovered = parseAmountMinor(draft.recoveredAmount, "Recovered amount");
      if (isReceived && !amount.ok) throw new Error(amount.message);
      if (!isReceived && !dispute.ok) throw new Error(dispute.message);
      if (!isReceived && !recovered.ok) throw new Error(recovered.message);

      if (target.kind === "standalone") {
        return updateNotice(target.record.id, {
          expected_updated_at: target.record.updated_at,
          direction: draft.direction,
          subject: draft.subject.trim(),
          type: draft.type.trim() || null,
          status: draft.status.trim() || "Open",
          mode: draft.mode.trim() || null,
          authority: draft.authority.trim() || null,
          received_from: isReceived ? draft.receivedFrom.trim() || null : null,
          department: draft.department.trim() || null,
          internal_spoc: draft.internalSpoc.trim() || null,
          counsel_engaged: draft.counselEngaged.trim() || null,
          received_on: isReceived ? draft.receivedOn || null : null,
          sent_on: isReceived ? null : draft.sentOn || null,
          reply_due_on: isReceived ? draft.replyDueOn || null : null,
          reply_required: isReceived ? draft.replyRequired : false,
          reply_sent: isReceived ? draft.replySent : false,
          reply_sent_on: isReceived && draft.replySent ? draft.replySentOn || todayIso() : null,
          amount_minor: isReceived && amount.ok ? amount.minor : null,
          dispute_amount_minor: !isReceived && dispute.ok ? dispute.minor : null,
          recovered_amount_minor: !isReceived && recovered.ok ? recovered.minor : null,
          currency: draft.currency.trim().toUpperCase() || "INR",
          summary: draft.summary.trim() || null,
          response: isReceived ? draft.response.trim() || null : null,
          remarks: draft.remarks.trim() || null,
          internal_remarks: draft.internalRemarks.trim() || null,
          matter_ids: draft.matterIds,
        });
      }

      return updateMatterAttachmentMetadata({
        matterId,
        attachmentId: target.record.id,
        notice_subject: draft.subject.trim(),
        notice_type: draft.type.trim() || null,
        notice_status: draft.status.trim() || "Open",
        notice_mode: draft.mode.trim() || null,
        notice_authority: draft.authority.trim() || null,
        notice_received_from: isReceived ? draft.receivedFrom.trim() || null : null,
        notice_source: isReceived ? draft.receivedFrom.trim() || null : null,
        notice_department: draft.department.trim() || null,
        notice_internal_spoc: draft.internalSpoc.trim() || null,
        notice_counsel_engaged: draft.counselEngaged.trim() || null,
        notice_received_on: isReceived ? draft.receivedOn || null : null,
        notice_sent_on: isReceived ? null : draft.sentOn || null,
        notice_reply_due_on: isReceived ? draft.replyDueOn || null : null,
        notice_reply_required: isReceived ? draft.replyRequired : false,
        notice_reply_sent: isReceived ? draft.replySent : false,
        notice_reply_sent_on: isReceived && draft.replySent ? draft.replySentOn || todayIso() : null,
        notice_amount_minor: isReceived && amount.ok ? amount.minor : null,
        notice_dispute_amount_minor: !isReceived && dispute.ok ? dispute.minor : null,
        notice_recovered_amount_minor: !isReceived && recovered.ok ? recovered.minor : null,
        notice_currency: draft.currency.trim().toUpperCase() || "INR",
        notice_summary: draft.summary.trim() || null,
        notice_response: isReceived ? draft.response.trim() || null : null,
        notice_remarks: draft.remarks.trim() || null,
        notice_internal_remarks: draft.internalRemarks.trim() || null,
      });
    },
    onSuccess: async () => {
      setManagedNotice(null);
      setEditDraft(null);
      setEditFormError(null);
      await invalidateWorkspace();
      toast.success("Notice updated.");
    },
    onError: (err) => {
      const msg = apiErrorMessage(err, "Could not update the notice.");
      setEditFormError(msg);
      toast.error(msg);
    },
  });

  const openManageStandalone = (record: NoticeRecord) => {
    setManagedNotice({ kind: "standalone", record });
    setEditDraft(draftFromStandalone(record));
    setEditFormError(null);
  };

  const openManageAttachment = (record: WorkspaceAttachment) => {
    setManagedNotice({ kind: "attachment", record });
    setEditDraft(draftFromAttachment(record, matterId));
    setEditFormError(null);
  };

  const submitManageNotice = (event: FormEvent) => {
    event.preventDefault();
    if (!managedNotice || !editDraft) return;
    const subjectErr = meaningfulTextError(editDraft.subject, "Subject", {
      required: true,
      minLength: 2,
      maxLength: 500,
    });
    if (subjectErr) {
      setEditFormError(subjectErr);
      return;
    }
    for (const [label, raw] of [
      ["Authority", editDraft.authority],
      ["Department", editDraft.department],
      ["Internal SPOC", editDraft.internalSpoc],
      ["Counsel engaged", editDraft.counselEngaged],
      ["Summary", editDraft.summary],
      ["Remarks", editDraft.remarks],
      ["Internal remarks", editDraft.internalRemarks],
    ] as const) {
      if (raw.trim()) {
        const msg = meaningfulTextError(raw, label, { required: false, minLength: 2 });
        if (msg) {
          setEditFormError(msg);
          return;
        }
      }
    }
    setEditFormError(null);
    manageNoticeMutation.mutate({ target: managedNotice, draft: editDraft });
  };

  const downloadGlobalNotice = async (notice: NoticeRecord) => {
    setDownloadingGlobalId(notice.id);
    try {
      await downloadNoticeFile(
        notice.id,
        notice.filename ?? "notice-document",
      );
    } catch (error) {
      toast.error(
        apiErrorMessage(error, "Could not download the linked notice document."),
      );
    } finally {
      setDownloadingGlobalId(null);
    }
  };

  if (!data) return null;

  const matterLabel = `${data.matter.matter_code} - ${data.matter.title}`;

  return (
    <div className="flex flex-col gap-5" data-testid="matter-notices-page">
      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardHeader>
            <CardTitle>Pending replies</CardTitle>
            <CardDescription>Received notices awaiting response.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-semibold text-[var(--color-ink)]">
              {pendingReplies.length + globalPendingReplyCount}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Overdue replies</CardTitle>
            <CardDescription>Past due with no reply sent.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex items-center gap-2 text-3xl font-semibold text-[var(--color-warning-800)]">
              {overdueReplies.length + globalOverdueReplyCount}
              {overdueReplies.length + globalOverdueReplyCount > 0 ? <AlertTriangle className="h-5 w-5" aria-hidden /> : null}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Due today</CardTitle>
            <CardDescription>Reply deadline expires today.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-semibold text-[var(--color-ink)]">
              {dueTodayReplies.length + globalDueTodayReplyCount}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Due this week</CardTitle>
            <CardDescription>Replies due in the next 7 days.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-semibold text-[var(--color-ink)]">
              {dueThisWeekReplies.length + globalDueThisWeekReplyCount}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle as="h1">Notices</CardTitle>
            <CardDescription>
              Notice received and notice sent workflows linked to {matterLabel}.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button href={`/app/matters/${matterId}/documents`} variant="outline">
              <FileText className="h-4 w-4" aria-hidden />
              Documents
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="mb-5 flex flex-wrap gap-2" role="tablist" aria-label="Notice workflows">
            <Button
              type="button"
              variant={activeTab === "received" ? "selected" : "outline"}
              onClick={() => setActiveTab("received")}
              data-testid="notice-received-tab"
            >
              <Inbox className="h-4 w-4" aria-hidden />
              Notice Received
              <Badge tone={activeTab === "received" ? "neutral" : "brand"}>
                {receivedNotices.length + globalReceivedCount}
              </Badge>
            </Button>
            <Button
              type="button"
              variant={activeTab === "sent" ? "selected" : "outline"}
              onClick={() => setActiveTab("sent")}
              data-testid="notice-sent-tab"
            >
              <Send className="h-4 w-4" aria-hidden />
              Notice Sent
              <Badge tone={activeTab === "sent" ? "neutral" : "brand"}>
                {sentNotices.length + globalSentCount}
              </Badge>
            </Button>
          </div>

          {canUpload ? (
            <MatterNoticeUploadForm
              matterId={matterId}
              direction={activeTab}
              filePolicy={data.storage_governance ?? null}
              onUploaded={invalidateWorkspace}
            />
          ) : null}

          <div className="mb-5 rounded-lg border border-[var(--color-line)] bg-white p-4">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[var(--color-ink)]">
              <Filter className="h-4 w-4" aria-hidden />
              Search and filters
            </div>
            <div className="grid gap-3 md:grid-cols-4">
              <div className="md:col-span-2">
                <Label htmlFor="notice-filter-query">Search</Label>
                <div className="relative mt-1.5">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--color-mute)]" />
                  <Input
                    id="notice-filter-query"
                    className="pl-9"
                    value={filters.query}
                    onChange={(event) =>
                      setFilters((current) => ({
                        ...current,
                        query: event.target.value,
                      }))
                    }
                    data-testid="notice-filter-query"
                  />
                </div>
              </div>
              <div>
                <Label htmlFor="notice-filter-status">Status</Label>
                <select
                  id="notice-filter-status"
                  className={`${selectClass} mt-1.5`}
                  value={filters.status}
                  onChange={(event) =>
                    setFilters((current) => ({ ...current, status: event.target.value }))
                  }
                  data-testid="notice-filter-status"
                >
                  <option value="">All statuses</option>
                  {statusOptions.map((statusValue) => (
                    <option key={statusValue} value={statusValue}>
                      {statusValue}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="notice-filter-reply-status">Reply status</Label>
                <select
                  id="notice-filter-reply-status"
                  className={`${selectClass} mt-1.5`}
                  value={filters.replyStatus}
                  onChange={(event) =>
                    setFilters((current) => ({
                      ...current,
                      replyStatus: event.target.value,
                    }))
                  }
                  disabled={activeTab === "sent"}
                  data-testid="notice-filter-reply-status"
                >
                  <option value="">All reply statuses</option>
                  <option value="reply_pending">Reply pending</option>
                  <option value="reply_sent">Reply sent</option>
                  <option value="reply_overdue">Reply overdue</option>
                  <option value="reply_due_today">Reply due today</option>
                  <option value="reply_due_in_days">Reply due in days</option>
                  <option value="not_required">No reply required</option>
                </select>
              </div>
              <div>
                <Label htmlFor="notice-filter-due-from">Due from</Label>
                <Input
                  id="notice-filter-due-from"
                  className="mt-1.5"
                  type="date"
                  value={filters.dueFrom}
                  onChange={(event) =>
                    setFilters((current) => ({ ...current, dueFrom: event.target.value }))
                  }
                  data-testid="notice-filter-due-from"
                />
              </div>
              <div>
                <Label htmlFor="notice-filter-due-to">Due to</Label>
                <Input
                  id="notice-filter-due-to"
                  className="mt-1.5"
                  type="date"
                  value={filters.dueTo}
                  onChange={(event) =>
                    setFilters((current) => ({ ...current, dueTo: event.target.value }))
                  }
                  data-testid="notice-filter-due-to"
                />
              </div>
              <div>
                <Label htmlFor="notice-filter-authority">Authority</Label>
                <Input
                  id="notice-filter-authority"
                  className="mt-1.5"
                  value={filters.authority}
                  onChange={(event) =>
                    setFilters((current) => ({
                      ...current,
                      authority: event.target.value,
                    }))
                  }
                  data-testid="notice-filter-authority"
                />
              </div>
              <div>
                <Label htmlFor="notice-filter-matter">Matter</Label>
                <Input
                  id="notice-filter-matter"
                  className="mt-1.5"
                  value={filters.matter}
                  onChange={(event) =>
                    setFilters((current) => ({ ...current, matter: event.target.value }))
                  }
                  data-testid="notice-filter-matter"
                />
              </div>
              <div>
                <Label htmlFor="notice-filter-department">Department</Label>
                <Input
                  id="notice-filter-department"
                  className="mt-1.5"
                  value={filters.department}
                  onChange={(event) =>
                    setFilters((current) => ({
                      ...current,
                      department: event.target.value,
                    }))
                  }
                  data-testid="notice-filter-department"
                />
              </div>
            </div>
          </div>

          <input
            ref={relatedFileInput}
            type="file"
            className="hidden"
            data-testid="matter-notice-related-file-input"
            accept={acceptAttribute(data.storage_governance)}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file || !relatedUploadTarget) return;
              const fileError = validateNoticeFile(file, data.storage_governance);
              if (fileError) {
                toast.error(fileError);
                event.target.value = "";
                return;
              }
              relatedUploadMutation.mutate({ file, target: relatedUploadTarget });
            }}
          />

          {visibleGlobalNotices.length > 0 || linkedGlobalNoticesQuery.hasNextPage ? (
            <div className="mb-4 space-y-3" data-testid="linked-global-notices">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[var(--color-ink)]">
                    Linked global notices
                  </h2>
                  <p className="text-xs text-[var(--color-mute)]">
                    One source record shared with this matter; the file is not duplicated.
                  </p>
                </div>
                <Button href="/app/notices" variant="outline" size="sm">
                  Manage global register
                </Button>
              </div>
              <div
                className="max-h-[26rem] space-y-3 overflow-y-auto overscroll-contain scrollbar-none"
                data-testid={`notices-scroll-global-${activeTab}`}
              >
                {visibleGlobalNotices.map((notice) => (
                  <article
                    key={notice.id}
                    className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] p-4"
                    data-testid={`matter-global-notice-${notice.id}`}
                  >
                    <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                            {notice.subject}
                          </h3>
                          <Badge tone="success">Global notice</Badge>
                          <Badge tone={notice.direction === "received" ? "brand" : "neutral"}>
                            {notice.direction === "received" ? "Received" : "Sent"}
                          </Badge>
                          <Badge>{enumLabel(notice.status)}</Badge>
                        </div>
                        <div className="mt-2 grid gap-2 text-xs text-[var(--color-ink-2)] sm:grid-cols-2 lg:grid-cols-3">
                          <span>
                            {notice.direction === "received" ? "Received" : "Sent"}{" "}
                            {formatDate(
                              notice.direction === "received"
                                ? notice.received_on
                                : notice.sent_on,
                            )}
                          </span>
                          {notice.type ? <span>Type: {notice.type}</span> : null}
                          {notice.mode ? <span>Mode: {notice.mode}</span> : null}
                          {notice.authority ? <span>Authority: {notice.authority}</span> : null}
                          {notice.department ? <span>Department: {notice.department}</span> : null}
                          {notice.owner_name ? <span>Owner: {notice.owner_name}</span> : null}
                          {notice.counsel_engaged ? (
                            <span>Counsel: {notice.counsel_engaged}</span>
                          ) : null}
                          {notice.reply_due_on ? (
                            <span>Reply due: {formatDate(notice.reply_due_on)}</span>
                          ) : null}
                          {notice.filename ? <span>File: {notice.filename}</span> : null}
                          {notice.last_emailed_to ? (
                            <span>
                              Last emailed: {notice.last_emailed_to}
                              {notice.last_emailed_at ? ` (${formatDate(notice.last_emailed_at)})` : ""}
                            </span>
                          ) : null}
                        </div>
                        {notice.summary ? (
                          <p className="mt-2 text-xs leading-5 text-[var(--color-ink-2)]">
                            {notice.summary}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 flex-wrap gap-2">
                        {canSendEmail ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              setEmailTarget({
                                id: notice.id,
                                subject: notice.subject,
                                matterId,
                                hasFile: notice.has_file,
                                filename: notice.filename,
                              })
                            }
                            data-testid="notice-send-email-trigger"
                          >
                            <Mail className="h-3.5 w-3.5" aria-hidden />
                            Send via email
                          </Button>
                        ) : null}
                        {notice.has_file ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={downloadingGlobalId === notice.id}
                            onClick={() => downloadGlobalNotice(notice)}
                            aria-label={`Download linked ${notice.filename ?? "notice document"}`}
                          >
                            {downloadingGlobalId === notice.id ? (
                              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                            ) : (
                              <Download className="h-4 w-4" aria-hidden />
                            )}
                            Download
                          </Button>
                        ) : null}
                        {canManageDocuments ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => openManageStandalone(notice)}
                            data-testid={`manage-notice-btn-${notice.id}`}
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden />
                            Manage notice and links
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
              {linkedGlobalNoticesQuery.hasNextPage ? (
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void linkedGlobalNoticesQuery.fetchNextPage()}
                    disabled={linkedGlobalNoticesQuery.isFetchingNextPage}
                    data-testid="linked-global-notices-load-more"
                  >
                    {linkedGlobalNoticesQuery.isFetchingNextPage
                      ? "Loading..."
                      : "Load more linked notices"}
                  </Button>
                </div>
              ) : null}
              {linkedGlobalNoticesQuery.isFetchNextPageError ? (
                <p role="alert" className="text-xs text-[var(--color-danger-700)]">
                  Could not load more linked notices. Try again.
                </p>
              ) : null}
            </div>
          ) : null}

          {visibleNotices.length === 0 && visibleGlobalNotices.length === 0 && !linkedGlobalNoticesQuery.hasNextPage ? (
            <EmptyState
              icon={activeTab === "received" ? Inbox : Send}
              title={activeTab === "received" ? "No received notices" : "No sent notices"}
              description={
                canUpload
                  ? "No notices on file yet. Upload a notice with structured metadata, or adjust the filters."
                  : "Classified notice documents will appear here when available."
              }
            />
          ) : visibleNotices.length > 0 ? (
            <div
              className="max-h-[26rem] overflow-y-auto overscroll-contain scrollbar-none rounded-lg border border-[var(--color-line)] bg-white"
              data-testid={`notices-scroll-matter-${activeTab}`}
            >
              <ul className="divide-y divide-[var(--color-line)]">
                {visibleNotices.map((notice) => {
                  const viewHref = `/app/matters/${matterId}/documents/${notice.id}/view`;
                  const children = childDocumentsByParent.get(notice.id) ?? [];
                  const isOverdue = replyStatus(notice) === "reply_overdue";
                  const replySentOn = replySentDates[notice.id] ?? notice.notice_reply_sent_on ?? "";
                  const amount =
                    noticeDirection(notice) === "received"
                      ? formatMoney(notice.notice_amount_minor, notice.notice_currency)
                      : formatMoney(
                          notice.notice_dispute_amount_minor,
                          notice.notice_currency,
                        );
                  const recovered = formatMoney(
                    notice.notice_recovered_amount_minor,
                    notice.notice_currency,
                  );
                  const receivedFrom = notice.notice_received_from ?? notice.notice_source;
                  return (
                    <li
                      key={notice.id}
                      className={`px-4 py-4 ${isOverdue ? "border-l border-[var(--color-line)]" : ""}`}
                      data-testid="matter-notice-row"
                    >
                      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h2 className="text-sm font-semibold text-[var(--color-ink)]">
                              {notice.notice_subject ?? displayName(notice)}
                            </h2>
                            <Badge tone={noticeDirection(notice) === "received" ? "brand" : "neutral"}>
                              {noticeDirection(notice) === "received" ? "Received" : "Sent"}
                            </Badge>
                            <Badge tone="neutral">{enumLabel(notice.notice_status) || "Open"}</Badge>
                            {noticeDirection(notice) === "received" ? (
                              <Badge tone={replyBadgeTone(notice)}>
                                {replyStatusLabel(notice)}
                              </Badge>
                            ) : null}
                            <StatusBadge status={notice.processing_status ?? "unknown"} />
                          </div>
                          {notice.notice_subject ? (
                            <div className="mt-1 truncate text-xs text-[var(--color-mute)]">
                              {displayName(notice)}
                            </div>
                          ) : null}
                          <div className="mt-2 grid gap-2 text-xs text-[var(--color-ink-2)] sm:grid-cols-2 lg:grid-cols-3">
                            <span>
                              {noticeDirection(notice) === "received" ? "Received" : "Sent"}{" "}
                              {formatDate(noticeDate(notice))}
                            </span>
                            {notice.notice_type ? <span>Type: {notice.notice_type}</span> : null}
                            {notice.notice_mode ? <span>Mode: {notice.notice_mode}</span> : null}
                            {notice.notice_authority ? <span>Authority: {notice.notice_authority}</span> : null}
                            {receivedFrom ? <span>From: {receivedFrom}</span> : null}
                            {notice.notice_department ? <span>Department: {notice.notice_department}</span> : null}
                            {notice.notice_internal_spoc ? <span>SPOC: {notice.notice_internal_spoc}</span> : null}
                            {amount ? <span>Amount: {amount}</span> : null}
                            {recovered ? <span>Recovered: {recovered}</span> : null}
                            {notice.notice_reply_due_on ? (
                              <span>Reply due: {formatDate(notice.notice_reply_due_on)}</span>
                            ) : null}
                            {notice.notice_reply_sent_on ? (
                              <span>Reply sent: {formatDate(notice.notice_reply_sent_on)}</span>
                            ) : null}
                            {notice.notice_counsel_engaged ? (
                              <span>Counsel: {notice.notice_counsel_engaged}</span>
                            ) : null}
                            <span>{humanSize(notice.size_bytes)}</span>
                          </div>
                          {notice.notice_summary ? (
                            <p className="mt-2 text-xs leading-5 text-[var(--color-ink-2)]">
                              {notice.notice_summary}
                            </p>
                          ) : null}
                          {notice.notice_response ? (
                            <p className="mt-2 text-xs leading-5 text-[var(--color-ink-2)]">
                              Response: {notice.notice_response}
                            </p>
                          ) : null}
                          {notice.notice_internal_remarks ? (
                            <p className="mt-2 text-xs leading-5 text-[var(--color-mute)]">
                              Internal: {notice.notice_internal_remarks}
                            </p>
                          ) : null}
                          {noticeDirection(notice) === "received" ? (
                            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-[var(--color-mute)]">
                              <Bell className="h-4 w-4" aria-hidden />
                              Reminders: {(notice.notice_reminder_offsets ?? [7, 3, 1]).join(", ")} days before
                            </div>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 flex-wrap gap-2">
                          <Button href={viewHref} variant="outline" size="sm">
                            <Eye className="h-4 w-4" aria-hidden />
                            View
                          </Button>
                          {canSendEmail ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                setEmailTarget({
                                  id: notice.id,
                                  subject: notice.notice_subject ?? displayName(notice),
                                  matterId,
                                  hasFile: true,
                                  filename: displayName(notice),
                                })
                              }
                              data-testid="notice-send-email-trigger"
                            >
                              <Mail className="h-4 w-4" aria-hidden />
                              Send via email
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={relatedUploadMutation.isPending}
                            onClick={() => {
                              setRelatedUploadTarget({
                                parentId: notice.id,
                                parentSubject: notice.notice_subject ?? displayName(notice),
                                direction: noticeDirection(notice),
                                role: "supporting",
                              });
                              relatedFileInput.current?.click();
                            }}
                          >
                            <Paperclip className="h-4 w-4" aria-hidden />
                            Add document
                          </Button>
                          {noticeDirection(notice) === "received" ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={relatedUploadMutation.isPending}
                              onClick={() => {
                                setRelatedUploadTarget({
                                  parentId: notice.id,
                                  parentSubject: notice.notice_subject ?? displayName(notice),
                                  direction: "received",
                                  role: "reply",
                                });
                                relatedFileInput.current?.click();
                              }}
                            >
                              <Upload className="h-4 w-4" aria-hidden />
                              Reply document
                            </Button>
                          ) : null}
                          {canManageDocuments ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => openManageAttachment(notice)}
                              data-testid={`manage-notice-btn-${notice.id}`}
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden />
                              Manage notice and links
                            </Button>
                          ) : null}
                        </div>
                      </div>
                      {noticeDirection(notice) === "received" ? (
                        <div className="mt-3 flex flex-wrap items-end gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3">
                          <div>
                            <Label htmlFor={`reply-sent-on-${notice.id}`}>Reply sent date</Label>
                            <Input
                              id={`reply-sent-on-${notice.id}`}
                              className="mt-1.5 w-44"
                              type="date"
                              min={notice.notice_received_on ?? undefined}
                              max={todayIso()}
                              value={replySentOn}
                              onChange={(event) =>
                                setReplySentDates((current) => ({
                                  ...current,
                                  [notice.id]: event.target.value,
                                }))
                              }
                            />
                          </div>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={markReplySentMutation.isPending}
                            onClick={() => markReplySentMutation.mutate(notice)}
                          >
                            {markReplySentMutation.isPending ? (
                              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                            ) : (
                              <CheckCircle2 className="h-4 w-4" aria-hidden />
                            )}
                            Mark reply sent
                          </Button>
                        </div>
                      ) : null}
                      {children.length > 0 ? (
                        <div className="mt-3 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3">
                          <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-[var(--color-mute)]">
                            <Paperclip className="h-4 w-4" aria-hidden />
                            Documents and reply history
                          </div>
                          <ul className="space-y-2">
                            {children.map((child) => (
                              <li
                                key={child.id}
                                className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-ink-2)]"
                              >
                                <div className="flex min-w-0 flex-wrap items-center gap-2">
                                  <Badge tone={noticeDocumentRole(child) === "reply" ? "success" : "neutral"}>
                                    {noticeDocumentRole(child) === "reply" ? "Reply" : "Supporting"}
                                  </Badge>
                                  <span className="truncate">{displayName(child)}</span>
                                  <span>{formatDate(child.document_date ?? child.created_at)}</span>
                                </div>
                                <Button
                                  href={`/app/matters/${matterId}/documents/${child.id}/view`}
                                  variant="ghost"
                                  size="sm"
                                >
                                  <Eye className="h-4 w-4" aria-hidden />
                                  View
                                </Button>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </CardContent>
      </Card>

      {managedNotice && editDraft ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) {
              setManagedNotice(null);
              setEditDraft(null);
              setEditFormError(null);
            }
          }}
        >
          <DialogContent
            className="max-h-[85vh] max-w-2xl overflow-y-auto"
            data-testid="manage-notice-dialog"
          >
            <DialogHeader>
              <DialogTitle>Manage notice and links</DialogTitle>
              <DialogDescription>
                Edit the saved notice details and review linked matters or documents. Saving updates this existing notice record.
              </DialogDescription>
            </DialogHeader>
            <form className="flex flex-col gap-3" onSubmit={submitManageNotice}>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <Label htmlFor="edit-notice-subject">Subject</Label>
                  <Input
                    id="edit-notice-subject"
                    className="mt-1"
                    required
                    value={editDraft.subject}
                    onChange={(event) =>
                      setEditDraft((cur) => (cur ? { ...cur, subject: event.target.value } : cur))
                    }
                    data-testid="edit-notice-subject"
                  />
                </div>
                <div>
                  <Label htmlFor="edit-notice-type">Type of notice</Label>
                  <select
                    id="edit-notice-type"
                    className={`${selectClass} mt-1`}
                    value={editDraft.type}
                    onChange={(event) =>
                      setEditDraft((cur) => (cur ? { ...cur, type: event.target.value } : cur))
                    }
                    data-testid="edit-notice-type"
                  >
                    <option value="">Select notice type</option>
                    {optionsWithCurrent(NOTICE_TYPE_OPTIONS, editDraft.type).map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label htmlFor="edit-notice-status">Status</Label>
                  <select
                    id="edit-notice-status"
                    className={`${selectClass} mt-1`}
                    value={editDraft.status}
                    onChange={(event) =>
                      setEditDraft((cur) => (cur ? { ...cur, status: event.target.value } : cur))
                    }
                    data-testid="edit-notice-status"
                  >
                    {optionsWithCurrent(NOTICE_STATUS_OPTIONS, editDraft.status).map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label htmlFor="edit-notice-mode">Delivery mode</Label>
                  <select
                    id="edit-notice-mode"
                    className={`${selectClass} mt-1`}
                    value={editDraft.mode}
                    onChange={(event) =>
                      setEditDraft((cur) => (cur ? { ...cur, mode: event.target.value } : cur))
                    }
                    data-testid="edit-notice-mode"
                  >
                    <option value="">Select delivery mode</option>
                    {optionsWithCurrent(NOTICE_MODE_OPTIONS, editDraft.mode).map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label htmlFor="edit-notice-date">
                    {editDraft.direction === "received" ? "Date of receipt" : "Notice sent date"}
                  </Label>
                  <Input
                    id="edit-notice-date"
                    type="date"
                    className="mt-1"
                    value={editDraft.direction === "received" ? editDraft.receivedOn : editDraft.sentOn}
                    onChange={(event) =>
                      setEditDraft((cur) =>
                        cur
                          ? cur.direction === "received"
                            ? { ...cur, receivedOn: event.target.value }
                            : { ...cur, sentOn: event.target.value }
                          : cur,
                      )
                    }
                    data-testid="edit-notice-date"
                  />
                </div>
                <div>
                  <Label htmlFor="edit-notice-authority">Authority</Label>
                  <Input
                    id="edit-notice-authority"
                    className="mt-1"
                    value={editDraft.authority}
                    onChange={(event) =>
                      setEditDraft((cur) => (cur ? { ...cur, authority: event.target.value } : cur))
                    }
                    data-testid="edit-notice-authority"
                  />
                </div>
                <div>
                  <Label htmlFor="edit-notice-department">Department</Label>
                  <Input
                    id="edit-notice-department"
                    className="mt-1"
                    value={editDraft.department}
                    onChange={(event) =>
                      setEditDraft((cur) => (cur ? { ...cur, department: event.target.value } : cur))
                    }
                    data-testid="edit-notice-department"
                  />
                </div>
                <div>
                  <Label htmlFor="edit-notice-spoc">Internal SPOC</Label>
                  <Input
                    id="edit-notice-spoc"
                    className="mt-1"
                    value={editDraft.internalSpoc}
                    onChange={(event) =>
                      setEditDraft((cur) =>
                        cur ? { ...cur, internalSpoc: event.target.value } : cur,
                      )
                    }
                  />
                </div>
                <div>
                  <Label htmlFor="edit-notice-counsel">Counsel engaged</Label>
                  <Input
                    id="edit-notice-counsel"
                    className="mt-1"
                    value={editDraft.counselEngaged}
                    onChange={(event) =>
                      setEditDraft((cur) =>
                        cur ? { ...cur, counselEngaged: event.target.value } : cur,
                      )
                    }
                  />
                </div>
                {editDraft.direction === "received" ? (
                  <>
                    <div>
                      <Label htmlFor="edit-notice-received-from">Received from</Label>
                      <Input
                        id="edit-notice-received-from"
                        className="mt-1"
                        value={editDraft.receivedFrom}
                        onChange={(event) =>
                          setEditDraft((cur) =>
                            cur ? { ...cur, receivedFrom: event.target.value } : cur,
                          )
                        }
                      />
                    </div>
                    <div>
                      <Label htmlFor="edit-notice-amount">Amount</Label>
                      <Input
                        id="edit-notice-amount"
                        className="mt-1"
                        inputMode="decimal"
                        value={editDraft.amount}
                        onChange={(event) =>
                          setEditDraft((cur) => (cur ? { ...cur, amount: event.target.value } : cur))
                        }
                      />
                    </div>
                    <div>
                      <Label htmlFor="edit-notice-reply-due">Reply due date</Label>
                      <Input
                        id="edit-notice-reply-due"
                        type="date"
                        className="mt-1"
                        value={editDraft.replyDueOn}
                        onChange={(event) =>
                          setEditDraft((cur) =>
                            cur ? { ...cur, replyDueOn: event.target.value } : cur,
                          )
                        }
                      />
                    </div>
                    <div className="flex items-center gap-4 pt-6">
                      <label className="flex items-center gap-2 text-xs font-medium text-[var(--color-ink-2)]">
                        <input
                          type="checkbox"
                          checked={editDraft.replyRequired}
                          onChange={(event) =>
                            setEditDraft((cur) =>
                              cur ? { ...cur, replyRequired: event.target.checked } : cur,
                            )
                          }
                        />
                        Reply required
                      </label>
                      <label className="flex items-center gap-2 text-xs font-medium text-[var(--color-ink-2)]">
                        <input
                          type="checkbox"
                          checked={editDraft.replySent}
                          onChange={(event) =>
                            setEditDraft((cur) =>
                              cur ? { ...cur, replySent: event.target.checked } : cur,
                            )
                          }
                        />
                        Reply sent
                      </label>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <Label htmlFor="edit-notice-dispute-amount">Dispute amount</Label>
                      <Input
                        id="edit-notice-dispute-amount"
                        className="mt-1"
                        inputMode="decimal"
                        value={editDraft.disputeAmount}
                        onChange={(event) =>
                          setEditDraft((cur) =>
                            cur ? { ...cur, disputeAmount: event.target.value } : cur,
                          )
                        }
                      />
                    </div>
                    <div>
                      <Label htmlFor="edit-notice-recovered-amount">Recovered amount</Label>
                      <Input
                        id="edit-notice-recovered-amount"
                        className="mt-1"
                        inputMode="decimal"
                        value={editDraft.recoveredAmount}
                        onChange={(event) =>
                          setEditDraft((cur) =>
                            cur ? { ...cur, recoveredAmount: event.target.value } : cur,
                          )
                        }
                      />
                    </div>
                  </>
                )}
                <div className="sm:col-span-2">
                  <Label htmlFor="edit-notice-summary">Summary</Label>
                  <Textarea
                    id="edit-notice-summary"
                    className="mt-1"
                    rows={2}
                    value={editDraft.summary}
                    onChange={(event) =>
                      setEditDraft((cur) => (cur ? { ...cur, summary: event.target.value } : cur))
                    }
                    data-testid="edit-notice-summary"
                  />
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor="edit-notice-remarks">Remarks</Label>
                  <Textarea
                    id="edit-notice-remarks"
                    className="mt-1"
                    rows={2}
                    value={editDraft.remarks}
                    onChange={(event) =>
                      setEditDraft((cur) => (cur ? { ...cur, remarks: event.target.value } : cur))
                    }
                  />
                </div>
              </div>

              <div className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3 text-xs">
                <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-[var(--color-ink)]">
                  <Link2 className="h-3.5 w-3.5" aria-hidden />
                  Linked matters & documents
                </div>
                {managedNotice.kind === "standalone" ? (
                  <ul className="space-y-1 text-[var(--color-ink-2)]">
                    {managedNotice.record.matter_links.map((link) => (
                      <li key={link.matter_id} className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={editDraft.matterIds.includes(link.matter_id)}
                          onChange={(event) => {
                            const checked = event.target.checked;
                            setEditDraft((cur) =>
                              cur
                                ? {
                                    ...cur,
                                    matterIds: checked
                                      ? Array.from(new Set([...cur.matterIds, link.matter_id]))
                                      : cur.matterIds.filter((id) => id !== link.matter_id),
                                  }
                                : cur,
                            );
                          }}
                        />
                        <span>
                          {link.matter_code} - {link.matter_title}
                        </span>
                      </li>
                    ))}
                    {managedNotice.record.filename ? (
                      <li className="text-[var(--color-mute)]">
                        Attached file: {managedNotice.record.filename}
                      </li>
                    ) : null}
                  </ul>
                ) : (
                  <p className="text-[var(--color-ink-2)]">
                    Linked matter: {matterLabel} · Document: {displayName(managedNotice.record)}
                  </p>
                )}
              </div>

              {editFormError ? (
                <p role="alert" className="text-xs text-[var(--color-danger-text)]">
                  {editFormError}
                </p>
              ) : null}

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setManagedNotice(null);
                    setEditDraft(null);
                    setEditFormError(null);
                  }}
                  disabled={manageNoticeMutation.isPending}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={manageNoticeMutation.isPending}
                  data-testid="edit-notice-submit"
                >
                  {manageNoticeMutation.isPending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Saving…
                    </>
                  ) : (
                    "Save changes"
                  )}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}

      <SendNoticeEmailDialog
        target={emailTarget}
        onOpenChange={(open) => {
          if (!open) setEmailTarget(null);
        }}
        onSent={async () => {
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ["notices"] }),
            queryClient.invalidateQueries({ queryKey: ["matters", matterId] }),
          ]);
        }}
      />
    </div>
  );
}
