"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Banknote,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  ExternalLink,
  Eye,
  FilePlus2,
  Loader2,
  Mail,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  Trash2,
  XCircle,
} from "lucide-react";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { NewInvoiceDialog } from "@/components/app/NewInvoiceDialog";
import { NewTimeEntryDialog } from "@/components/app/NewTimeEntryDialog";
import { PdfPreviewDialog } from "@/components/document/PdfPreviewDialog";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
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
  createInvoicePaymentLink,
  downloadMatterInvoicePdf,
  fetchMatterInvoiceNotifications,
  fetchPaymentConfig,
  issueMatterInvoiceDraft,
  matterInvoicePdfPath,
  syncInvoicePaymentLink,
  voidMatterInvoiceDraft,
} from "@/lib/api/endpoints";
import {
  fetchMatterInvoicesExtended,
  issueOcOrDraftInvoice,
  recordMatterInvoicePayment,
  rejectMatterInvoice,
  reviseMatterInvoice,
  updateMatterDraftInvoice,
  voidOcMatterInvoice,
  type InvoiceWorkflowRecord,
} from "@/lib/api/outside-counsel-workflow";
import { useCapability } from "@/lib/capabilities";
import { formatLegalDate, todayLocalDateInput } from "@/lib/dates";
import { codeLabel } from "@/lib/display-labels";
import { safeExternalHttpsUrl } from "@/lib/safe-href";
import { useMatterWorkspace } from "@/lib/use-matter-workspace";
import type { WorkspaceInvoice, WorkspaceTimeEntry } from "@/lib/api/workspace-types";

function formatMoney(minor: number, currency = "INR"): string {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
    minimumFractionDigits: 0,
  }).format(minor / 100);
}

function formatHourlyRate(entry: WorkspaceTimeEntry): string {
  if (!entry.rate_amount_minor) return "Rate not resolved";
  return `${formatMoney(entry.rate_amount_minor, entry.rate_currency ?? "INR")}/hr`;
}

function canIssuePaymentLink(inv: WorkspaceInvoice): boolean {
  // BUG-016: a draft PDF says it is not payable; it is issued first, from its
  // own action, before a payment link is offered.
  if (
    inv.status === "void" ||
    inv.status === "paid" ||
    inv.status === "draft" ||
    inv.status === "rejected" ||
    inv.status === "needs_review"
  ) {
    return false;
  }
  return inv.balance_due_minor > 0;
}

// BUG-016 (2026-10-31): a draft, an outside-counsel submission or a voided
// invoice is not an issued invoice; the download names what the PDF is.
function invoicePdfLabel(inv: WorkspaceInvoice): string {
  if (inv.status === "draft") return "Draft PDF";
  if (inv.status === "needs_review") return "Review copy PDF";
  if (inv.status === "void") return "Void PDF";
  if (inv.status === "rejected") return "Rejected PDF";
  return "PDF";
}

// BUG-016 / OC Enhancement §10: voided, rejected, and superseded rows stay in
// the list for audit history but never inflate billed or balance figures.
function billedInvoices(
  invoices: WorkspaceInvoice[],
  supersededIds: Set<string>,
): WorkspaceInvoice[] {
  return invoices.filter(
    (invoice) =>
      invoice.status !== "void" &&
      invoice.status !== "rejected" &&
      !supersededIds.has(invoice.id),
  );
}

function hasPaymentAttempt(inv: WorkspaceInvoice): boolean {
  // BUG-016 Codex fix 2026-04-21: Sync is only meaningful after a
  // Pay Link has been issued. Gate the button on the workspace
  // response so users don't click into a 409 precondition error.
  return (inv.payment_attempts?.length ?? 0) > 0;
}

export default function MatterBillingPage() {
  const params = useParams<{ id: string }>();
  const matterId = params.id;
  const { data } = useMatterWorkspace(matterId);
  const queryClient = useQueryClient();
  const canIssueInvoice = useCapability("invoices:issue");
  const canVoidInvoice = useCapability("invoices:void");
  const canSendPaymentLink = useCapability("invoices:send_payment_link");
  const canWriteTimeEntry = useCapability("time_entries:write");
  // Bug-005: the invoice being viewed before download (same PDF, same gate).
  const [viewingInvoice, setViewingInvoice] = useState<WorkspaceInvoice | null>(null);
  // BUG-015 Codex fix 2026-04-21: gate Pay Link on environment-
  // level gateway readiness. Pay Link only renders when Pine Labs
  // is configured; otherwise the invoice row skips that action
  // so the user isn't invited into a preventable 503.
  const paymentConfigQuery = useQuery({
    queryKey: ["payments", "config"],
    queryFn: () => fetchPaymentConfig(),
    staleTime: 5 * 60 * 1000,
    enabled: canSendPaymentLink,
  });
  const pineLabsConfigured =
    paymentConfigQuery.data?.pine_labs_configured === true;

  const [pendingPaymentInvoiceId, setPendingPaymentInvoiceId] = useState<string | null>(
    null,
  );
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [billableOnly, setBillableOnly] = useState(false);

  // Extended invoice metadata (payments, OC counsel, linked tasks, superseded flags)
  const extendedInvoicesQuery = useQuery({
    queryKey: ["matters", matterId, "invoices-ext"],
    queryFn: () => fetchMatterInvoicesExtended(matterId),
    enabled: Boolean(matterId),
    retry: 0,
  });
  const extById = useMemo(() => {
    const map = new Map<string, InvoiceWorkflowRecord>();
    for (const item of extendedInvoicesQuery.data?.invoices ?? []) {
      map.set(item.id, item);
    }
    return map;
  }, [extendedInvoicesQuery.data]);
  const supersededIds = useMemo(() => {
    const set = new Set<string>();
    for (const item of extendedInvoicesQuery.data?.invoices ?? []) {
      if (item.is_superseded) set.add(item.id);
    }
    return set;
  }, [extendedInvoicesQuery.data]);

  const [editingDraft, setEditingDraft] = useState<WorkspaceInvoice | null>(null);
  const [payingInvoice, setPayingInvoice] = useState<WorkspaceInvoice | null>(null);
  const [revisingInvoice, setRevisingInvoice] = useState<WorkspaceInvoice | null>(null);
  const [rejectingInvoice, setRejectingInvoice] = useState<WorkspaceInvoice | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [voidingOcInvoice, setVoidingOcInvoice] = useState<WorkspaceInvoice | null>(null);
  const [emailHistoryInvoice, setEmailHistoryInvoice] = useState<WorkspaceInvoice | null>(null);

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ["matters", matterId, "workspace"] });
    await queryClient.invalidateQueries({ queryKey: ["matters", matterId, "invoices-ext"] });
    await queryClient.invalidateQueries({ queryKey: ["matters", matterId, "invoice-notifications"] });
    await queryClient.invalidateQueries({ queryKey: ["outside-counsel"] });
  };

  const paymentLinkMutation = useMutation({
    mutationFn: (invoiceId: string) =>
      createInvoicePaymentLink({ matterId, invoiceId }),
    onMutate: (invoiceId) => setPendingPaymentInvoiceId(invoiceId),
    onSuccess: async (record) => {
      await invalidate();
      const safePaymentUrl = safeExternalHttpsUrl(record?.pine_labs_payment_url);
      if (safePaymentUrl) {
        toast.success("Payment link ready — opening in a new tab.");
        window.open(safePaymentUrl, "_blank", "noopener,noreferrer");
      } else {
        toast.success("Payment link request accepted.");
      }
    },
    onError: (err) => {
      toast.error(
        apiErrorMessage(err, "Could not issue a payment link."),
      );
    },
    onSettled: () => setPendingPaymentInvoiceId(null),
  });

  const syncPaymentMutation = useMutation({
    mutationFn: (invoiceId: string) =>
      syncInvoicePaymentLink({ matterId, invoiceId }),
    onMutate: (invoiceId) => setPendingPaymentInvoiceId(invoiceId),
    onSuccess: async () => {
      await invalidate();
      toast.success("Payment status refreshed.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not sync payment."));
    },
    onSettled: () => setPendingPaymentInvoiceId(null),
  });
  const downloadInvoiceMutation = useMutation({
    mutationFn: (invoiceId: string) => downloadMatterInvoicePdf({ matterId, invoiceId }),
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not download invoice PDF."));
    },
  });
  // BUG-016: a draft is either issued (final; the firm's invoice) or voided
  // (created by mistake). Both are two-step; the API refuses either on
  // anything but a draft, so neither is offered on other rows.
  const [confirmDraft, setConfirmDraft] = useState<
    { id: string; action: "issue" | "void" } | null
  >(null);
  const issueDraftMutation = useMutation({
    mutationFn: (invoiceId: string) => issueMatterInvoiceDraft({ matterId, invoiceId }),
    onSuccess: async (record) => {
      setConfirmDraft(null);
      await invalidate();
      toast.success(`Invoice ${record.invoice_number} issued.`);
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not issue the draft invoice."));
    },
  });
  const voidDraftMutation = useMutation({
    mutationFn: (invoiceId: string) => voidMatterInvoiceDraft({ matterId, invoiceId }),
    onSuccess: async (record) => {
      setConfirmDraft(null);
      await invalidate();
      toast.success(`Draft ${record.invoice_number} voided.`);
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not void the draft invoice."));
    },
  });
  const issueOcMutation = useMutation({
    mutationFn: (invoiceId: string) => issueOcOrDraftInvoice({ matterId, invoiceId }),
    onSuccess: async (record) => {
      await invalidate();
      const emailMsg = record.email_delivery?.delivered
        ? " Invoice PDF emailed to counsel."
        : "";
      toast.success(`Invoice ${record.invoice_number} approved and issued.${emailMsg}`);
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not issue invoice."));
    },
  });
  const rejectOcMutation = useMutation({
    mutationFn: ({ invoiceId, reason }: { invoiceId: string; reason: string }) =>
      rejectMatterInvoice({ matterId, invoiceId, rejectionReason: reason }),
    onSuccess: async (record) => {
      setRejectReason("");
      await invalidate();
      toast.success(`Invoice ${record.invoice_number} rejected.`);
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not reject invoice."));
    },
  });
  const voidOcMutation = useMutation({
    mutationFn: (invoiceId: string) =>
      voidOcMatterInvoice({ matterId, invoiceId, reason: "Voided from matter billing." }),
    onSuccess: async (record) => {
      await invalidate();
      toast.success(`Invoice ${record.invoice_number} voided.`);
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not void invoice."));
    },
  });
  const draftActionPending =
    issueDraftMutation.isPending ||
    voidDraftMutation.isPending ||
    issueOcMutation.isPending;

  const filteredTimeEntries = useMemo(() => {
    if (!data) return [] as WorkspaceTimeEntry[];
    return data.time_entries.filter((entry) => {
      if (billableOnly && !entry.billable) return false;
      if (fromDate && entry.work_date < fromDate) return false;
      if (toDate && entry.work_date > toDate) return false;
      return true;
    });
  }, [data, fromDate, toDate, billableOnly]);

  if (!data) return null;

  const billed = billedInvoices(data.invoices, supersededIds);
  const totalBilled = billed.reduce(
    (acc, invoice) => acc + invoice.total_amount_minor,
    0,
  );
  const totalReceived = billed.reduce(
    (acc, invoice) => acc + invoice.amount_received_minor,
    0,
  );
  const balanceDue = billed.reduce(
    (acc, invoice) => acc + invoice.balance_due_minor,
    0,
  );
  const billableMinutes = data.time_entries
    .filter((t) => t.billable)
    .reduce((acc, t) => acc + t.duration_minutes, 0);
  const resolvedRates = data.time_entries
    .filter((entry) => entry.billable && entry.rate_amount_minor)
    .map((entry) => `${formatHourlyRate(entry)} (${codeLabel(entry.rate_source) || "configured"})`);
  const rateSummary = [...new Set(resolvedRates)].slice(0, 3).join(", ") || "No rates applied yet";

  return (
    <div className="flex flex-col gap-5">
      <section className="grid gap-4 md:grid-cols-4">
        <KpiCard icon={Receipt} label="Total billed" value={formatMoney(totalBilled)} />
        <KpiCard icon={Banknote} label="Collected" value={formatMoney(totalReceived)} />
        <KpiCard icon={Banknote} label="Balance due" value={formatMoney(balanceDue)} />
        <KpiCard icon={Clock} label="Billable minutes" value={String(billableMinutes)} />
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Billing setup</CardTitle>
          <CardDescription>The billing profile and hourly rates used for this matter.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm md:grid-cols-2">
          <div>
            <div className="text-xs uppercase tracking-[0.06em] text-[var(--color-mute)]">
              Applied profile
            </div>
            <div className="mt-1 font-medium text-[var(--color-ink)]">
              {data.matter.billing_profile_id ?? "Default billing profile"}
            </div>
          </div>
          <div>
            <div className="text-xs uppercase tracking-[0.06em] text-[var(--color-mute)]">
              Applied rates
            </div>
            <div className="mt-1 font-medium text-[var(--color-ink)]">{rateSummary}</div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle>Invoices</CardTitle>
            <CardDescription>
              Every invoice on this matter. A draft is not payable until it is issued.
            </CardDescription>
          </div>
          {canIssueInvoice ? <NewInvoiceDialog matterId={matterId} /> : null}
        </CardHeader>
        <CardContent>
          {data.invoices.length === 0 ? (
            <EmptyState
              icon={Receipt}
              title="No invoices yet"
              description={
                canIssueInvoice
                  ? "Create the first draft invoice on this matter. Uninvoiced billable time rolls in by default."
                  : "Ask a team member with billing permission to create the first invoice."
              }
            />
          ) : (
            // BUG-016: the invoice actions must not widen the page at 393px.
            <div className="@container overflow-x-auto" data-testid="matter-invoices-table">
            <table className="w-full text-sm tabular @max-[48rem]:stacked-table">
              <thead>
                <tr className="border-b border-[var(--color-line)] bg-[var(--color-bg)] text-xs uppercase tracking-[0.06em] text-[var(--color-mute)]">
                  <th className="px-4 py-2.5 text-left font-semibold">Invoice</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Issued</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Total</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Balance</th>
                  <th className="px-4 py-2.5 text-left font-semibold">Status</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.invoices.map((inv) => {
                  const isPending = pendingPaymentInvoiceId === inv.id;
                  const ext = extById.get(inv.id);
                  const isSuperseded = ext?.is_superseded === true;
                  return (
                    <tr
                      key={inv.id}
                      className="border-b border-[var(--color-line-2)] last:border-0"
                    >
                      <td data-label="Invoice" className="px-4 py-3 font-medium text-[var(--color-ink)]">
                        <div>{inv.invoice_number}</div>
                        {ext?.outside_counsel_name ? (
                          <div className="text-xs font-normal text-[var(--color-mute)]">
                            Outside counsel: {ext.outside_counsel_name}
                            {ext.agreed_fee_minor != null
                              ? ` · Agreed fee ${formatMoney(ext.agreed_fee_minor, inv.currency)}`
                              : ""}
                          </div>
                        ) : null}
                        {ext && ext.linked_tasks.length > 0 ? (
                          <div className="mt-0.5 text-xs font-normal text-[var(--color-mute)]">
                            Tasks: {ext.linked_tasks.map((t) => t.title).join(", ")}
                          </div>
                        ) : null}
                        {ext?.rejection_reason ? (
                          <div className="mt-0.5 text-xs font-normal text-[var(--color-danger-text)]">
                            Reason: {ext.rejection_reason}
                          </div>
                        ) : null}
                        {ext && ext.payments.length > 0 ? (
                          <div className="mt-1 flex flex-col gap-0.5 text-xs font-normal text-[var(--color-mute)]">
                            {ext.payments.map((p) => (
                              <span key={p.id}>
                                Paid {formatMoney(p.amount_minor, p.currency)} via{" "}
                                {codeLabel(p.payment_mode)} on {formatLegalDate(p.paid_on)}
                                {p.payment_reference ? ` (${p.payment_reference})` : ""}
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </td>
                      <td data-label="Issued" className="px-4 py-3 text-xs text-[var(--color-mute)]">
                        {inv.issued_on ? formatLegalDate(inv.issued_on) : "—"}
                      </td>
                      <td data-label="Total" className="px-4 py-3 text-right">
                        {formatMoney(inv.total_amount_minor, inv.currency)}
                      </td>
                      <td data-label="Balance" className="px-4 py-3 text-right text-[var(--color-ink-2)]">
                        {formatMoney(inv.balance_due_minor, inv.currency)}
                      </td>
                      <td data-label="Status" className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge status={inv.status} />
                          {isSuperseded ? <Badge tone="warning">Superseded</Badge> : null}
                        </div>
                      </td>
                      <td data-label="Actions" className="px-4 py-3 text-right">
                        <div className="flex flex-wrap items-center justify-end gap-2 @max-[48rem]:justify-start">
                          {canIssueInvoice ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => setViewingInvoice(inv)}
                              data-testid={`invoice-view-${inv.id}`}
                              aria-label={`View invoice ${inv.invoice_number}`}
                            >
                              <Eye className="h-4 w-4" aria-hidden />
                              View
                            </Button>
                          ) : null}
                          {canIssueInvoice ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={downloadInvoiceMutation.isPending}
                              onClick={() => downloadInvoiceMutation.mutate(inv.id)}
                              data-testid={`invoice-pdf-${inv.id}`}
                              aria-label={`${invoicePdfLabel(inv)} for ${inv.invoice_number}`}
                            >
                              {downloadInvoiceMutation.isPending &&
                              downloadInvoiceMutation.variables === inv.id ? (
                                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                              ) : (
                                <Download className="h-4 w-4" aria-hidden />
                              )}
                              {invoicePdfLabel(inv)}
                            </Button>
                          ) : null}
                          {inv.status === "draft" && confirmDraft?.id === inv.id ? (
                            <>
                              <span
                                className="text-xs text-[var(--color-ink-2)]"
                                data-testid={`invoice-confirm-note-${inv.id}`}
                              >
                                {confirmDraft.action === "issue"
                                  ? "Issuing is final; an issued invoice cannot be voided here."
                                  : "The draft is kept as void; its time can be billed again."}
                              </span>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={draftActionPending}
                                onClick={() =>
                                  confirmDraft.action === "issue"
                                    ? issueDraftMutation.mutate(inv.id)
                                    : voidDraftMutation.mutate(inv.id)
                                }
                                data-testid={`invoice-${confirmDraft.action}-confirm-${inv.id}`}
                                aria-label={`Confirm ${confirmDraft.action} of draft ${inv.invoice_number}`}
                              >
                                {draftActionPending ? (
                                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                                ) : null}
                                {confirmDraft.action === "issue" ? "Confirm issue" : "Confirm void"}
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={draftActionPending}
                                onClick={() => setConfirmDraft(null)}
                              >
                                Keep draft
                              </Button>
                            </>
                          ) : inv.status === "draft" ? (
                            <>
                              {canIssueInvoice ? (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={draftActionPending}
                                  onClick={() => setEditingDraft(inv)}
                                  data-testid={`invoice-edit-${inv.id}`}
                                  aria-label={`Edit draft ${inv.invoice_number}`}
                                >
                                  <Pencil className="h-3.5 w-3.5" aria-hidden />
                                  Edit draft
                                </Button>
                              ) : null}
                              {canIssueInvoice ? (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  disabled={draftActionPending}
                                  onClick={() => setConfirmDraft({ id: inv.id, action: "issue" })}
                                  data-testid={`invoice-issue-${inv.id}`}
                                  aria-label={`Issue invoice ${inv.invoice_number}`}
                                >
                                  Issue invoice
                                </Button>
                              ) : null}
                              {canVoidInvoice ? (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  disabled={draftActionPending}
                                  onClick={() => setConfirmDraft({ id: inv.id, action: "void" })}
                                  data-testid={`invoice-void-${inv.id}`}
                                  aria-label={`Void draft ${inv.invoice_number}`}
                                >
                                  Void draft
                                </Button>
                              ) : null}
                            </>
                          ) : null}

                          {inv.status === "needs_review" && !isSuperseded ? (
                            <>
                              {canIssueInvoice ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={draftActionPending}
                                  onClick={() => issueOcMutation.mutate(inv.id)}
                                  data-testid={`invoice-oc-issue-${inv.id}`}
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                                  Approve &amp; issue
                                </Button>
                              ) : null}
                              {canIssueInvoice ? (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => {
                                    setRejectingInvoice(inv);
                                    setRejectReason("");
                                  }}
                                  data-testid={`invoice-oc-reject-${inv.id}`}
                                >
                                  <XCircle className="h-3.5 w-3.5" aria-hidden />
                                  Reject
                                </Button>
                              ) : null}
                              {canVoidInvoice ? (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setVoidingOcInvoice(inv)}
                                  data-testid={`invoice-oc-void-${inv.id}`}
                                >
                                  Void
                                </Button>
                              ) : null}
                            </>
                          ) : null}

                          {(inv.status === "issued" || inv.status === "partially_paid") &&
                          !isSuperseded &&
                          canIssueInvoice &&
                          inv.balance_due_minor > 0 ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => setPayingInvoice(inv)}
                              data-testid={`invoice-record-payment-${inv.id}`}
                            >
                              <CreditCard className="h-3.5 w-3.5" aria-hidden />
                              Record payment
                            </Button>
                          ) : null}

                          {(inv.status === "rejected" || inv.status === "void") &&
                          !isSuperseded &&
                          canIssueInvoice ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => setRevisingInvoice(inv)}
                              data-testid={`invoice-revise-${inv.id}`}
                            >
                              <FilePlus2 className="h-3.5 w-3.5" aria-hidden />
                              Revise invoice
                            </Button>
                          ) : null}

                          {canSendPaymentLink ? (
                            <>
                              {canIssuePaymentLink(inv) && pineLabsConfigured ? (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  disabled={isPending}
                                  onClick={() => paymentLinkMutation.mutate(inv.id)}
                                  data-testid={`invoice-payment-link-${inv.id}`}
                                >
                                  {isPending && paymentLinkMutation.isPending ? (
                                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                                  ) : (
                                    <ExternalLink className="h-4 w-4" aria-hidden />
                                  )}
                                  Pay link
                                </Button>
                              ) : null}
                              {inv.balance_due_minor > 0 &&
                              inv.status !== "void" &&
                              hasPaymentAttempt(inv) ? (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  disabled={isPending}
                                  onClick={() => syncPaymentMutation.mutate(inv.id)}
                                  data-testid={`invoice-payment-sync-${inv.id}`}
                                >
                                  {isPending && syncPaymentMutation.isPending ? (
                                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                                  ) : (
                                    <RefreshCw className="h-4 w-4" aria-hidden />
                                  )}
                                  Sync
                                </Button>
                              ) : null}
                            </>
                          ) : null}
                          {inv.status !== "draft" && inv.status !== "void" && inv.status !== "rejected" ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => setEmailHistoryInvoice(inv)}
                              data-testid={`invoice-email-history-${inv.id}`}
                              aria-label={`View client email history for ${inv.invoice_number}`}
                            >
                              <Mail className="h-3.5 w-3.5" aria-hidden />
                              Email log
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          )}
        </CardContent>
      </Card>

      <InvoiceEmailHistoryDialog
        matterId={matterId}
        invoice={emailHistoryInvoice}
        onClose={() => setEmailHistoryInvoice(null)}
      />

      <EditDraftInvoiceDialog
        matterId={matterId}
        invoice={editingDraft}
        extended={editingDraft ? extById.get(editingDraft.id) ?? null : null}
        onClose={() => setEditingDraft(null)}
        onSaved={invalidate}
      />

      <RecordPaymentDialog
        matterId={matterId}
        invoice={payingInvoice}
        onClose={() => setPayingInvoice(null)}
        onRecorded={invalidate}
      />

      <ReviseInvoiceDialog
        matterId={matterId}
        invoice={revisingInvoice}
        extended={revisingInvoice ? extById.get(revisingInvoice.id) ?? null : null}
        onClose={() => setRevisingInvoice(null)}
        onRevised={invalidate}
      />

      {rejectingInvoice ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setRejectingInvoice(null);
          }}
          title={`Reject invoice ${rejectingInvoice.invoice_number}?`}
          description="Rejected invoices remain visible in history for audit but are excluded from Approved Spend and Payable balances."
          confirmLabel="Reject invoice"
          pendingLabel="Rejecting…"
          confirmDisabled={rejectReason.trim().length < 3}
          onConfirm={() =>
            rejectOcMutation.mutateAsync({
              invoiceId: rejectingInvoice.id,
              reason: rejectReason.trim(),
            })
          }
          errorFallback="Could not reject invoice."
          testId="invoice-oc-reject-dialog"
        >
          <div className="mt-2 flex flex-col gap-1">
            <Label htmlFor="invoice-reject-reason">Rejection reason</Label>
            <Textarea
              id="invoice-reject-reason"
              rows={2}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Explain why this invoice is being rejected…"
              data-testid="invoice-reject-reason-input"
            />
          </div>
        </ConfirmDialog>
      ) : null}

      {voidingOcInvoice ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setVoidingOcInvoice(null);
          }}
          title={`Void invoice ${voidingOcInvoice.invoice_number}?`}
          description="Voided invoices stay in audit history and are excluded from Approved Spend and Payable totals."
          confirmLabel="Void invoice"
          pendingLabel="Voiding…"
          onConfirm={() => voidOcMutation.mutateAsync(voidingOcInvoice.id)}
          errorFallback="Could not void invoice."
          testId="invoice-oc-void-dialog"
        />
      ) : null}

      <PdfPreviewDialog
        open={viewingInvoice !== null}
        onOpenChange={(open) => {
          if (!open) setViewingInvoice(null);
        }}
        title={viewingInvoice ? `Invoice ${viewingInvoice.invoice_number}` : "Invoice"}
        description={
          viewingInvoice
            ? `${invoicePdfLabel(viewingInvoice)} preview. Download saves this exact document.`
            : undefined
        }
        source={viewingInvoice ? matterInvoicePdfPath(matterId, viewingInvoice.id) : null}
        fallbackFileName={viewingInvoice ? `${viewingInvoice.invoice_number || "invoice"}.pdf` : "invoice.pdf"}
        testId="invoice-view-dialog"
      />

      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle>Time entries</CardTitle>
            <CardDescription>
              {filteredTimeEntries.length === data.time_entries.length
                ? `${data.time_entries.length} total`
                : `${filteredTimeEntries.length} of ${data.time_entries.length} shown`}
            </CardDescription>
          </div>
          {canWriteTimeEntry ? <NewTimeEntryDialog matterId={matterId} /> : null}
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
            <div className="flex flex-col gap-1">
              <Label htmlFor="time-from">From</Label>
              <Input
                id="time-from"
                type="date"
                value={fromDate}
                onChange={(event) => setFromDate(event.target.value)}
                data-testid="time-filter-from"
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="time-to">To</Label>
              <Input
                id="time-to"
                type="date"
                value={toDate}
                onChange={(event) => setToDate(event.target.value)}
                data-testid="time-filter-to"
              />
            </div>
            <label className="flex items-center gap-2 pb-2 text-sm text-[var(--color-ink-2)]">
              <input
                type="checkbox"
                checked={billableOnly}
                onChange={(event) => setBillableOnly(event.target.checked)}
                data-testid="time-filter-billable"
              />
              <span>Billable only</span>
            </label>
          </div>

          {filteredTimeEntries.length === 0 ? (
            <EmptyState
              icon={Clock}
              title="No time logged"
              description={
                canWriteTimeEntry
                  ? "Log the first entry. Billable time rolls into the next invoice automatically."
                  : "Ask a team member with time-entry permission to log work here."
              }
            />
          ) : (
            <ul className="divide-y divide-[var(--color-line-2)]">
              {filteredTimeEntries.map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-start justify-between gap-4 py-3"
                >
                  <div>
                    <div className="text-sm text-[var(--color-ink)]">{entry.description}</div>
                    <div className="text-xs text-[var(--color-mute)]">
                      {formatLegalDate(entry.work_date)} · {entry.author_name ?? "Unknown"}
                    </div>
                  </div>
                  <div className="text-right text-xs text-[var(--color-ink-2)]">
                    <div className="font-semibold">{entry.duration_minutes} min</div>
                    <div className="text-[var(--color-mute)]">
                      {entry.billable ? "Billable" : "Non-billable"}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function KpiCard({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Banknote;
  label: string;
  value: string;
}) {
  return (
    <Card>
      <CardContent className="flex items-start gap-3 py-5">
        <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--color-bg)] text-[var(--color-ink-3)]">
          <Icon className="h-5 w-5" aria-hidden />
        </span>
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--color-mute-2)]">
            {label}
          </div>
          <div
            className="tabular text-xl font-semibold tracking-tight text-[var(--color-ink)]"
            data-testid={`billing-kpi-${label.toLowerCase().replace(/\s+/g, "-")}`}
          >
            {value}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

type EditableLine = { key: string; description: string; amountRupees: string };

function EditDraftInvoiceDialog({
  matterId,
  invoice,
  extended,
  onClose,
  onSaved,
}: {
  matterId: string;
  invoice: WorkspaceInvoice | null;
  extended: InvoiceWorkflowRecord | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [issuedOn, setIssuedOn] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<EditableLine[]>([]);

  useEffect(() => {
    if (!invoice) return;
    setIssuedOn(invoice.issued_on ?? todayLocalDateInput());
    setDueOn(invoice.due_on ?? "");
    setNotes(extended?.notes ?? "");
    const sourceLines = extended?.line_items ?? [];
    if (sourceLines.length > 0) {
      setLines(
        sourceLines.map((li, i) => ({
          key: li.id || `line-${i}`,
          description: li.description,
          amountRupees: String(li.line_total_amount_minor / 100),
        })),
      );
    } else {
      setLines([
        {
          key: "line-0",
          description: "Legal services",
          amountRupees: String(invoice.total_amount_minor / 100),
        },
      ]);
    }
  }, [invoice, extended]);

  const saveMutation = useMutation({
    mutationFn: () => {
      if (!invoice) throw new Error("No draft selected.");
      const parsedLines = lines
        .filter((l) => l.description.trim().length > 0)
        .map((l) => ({
          description: l.description.trim(),
          amount_minor: Math.round(Number(l.amountRupees || 0) * 100),
        }));
      return updateMatterDraftInvoice({
        matterId,
        invoiceId: invoice.id,
        patch: {
          issued_on: issuedOn || undefined,
          due_on: dueOn || null,
          notes: notes.trim() || null,
          line_items: parsedLines,
        },
      });
    },
    onSuccess: async (updated) => {
      await onSaved();
      toast.success(`Draft invoice ${updated.invoice_number} saved.`);
      onClose();
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not update draft invoice."));
    },
  });

  if (!invoice) return null;
  const dueError =
    dueOn && issuedOn && dueOn < issuedOn
      ? "Due date cannot be earlier than the issue date."
      : null;
  const subtotalMinor = lines.reduce(
    (sum, l) => sum + Math.round(Number(l.amountRupees || 0) * 100),
    0,
  );
  const validLines = lines.filter(
    (l) => l.description.trim().length >= 2 && Number(l.amountRupees || 0) >= 0,
  );
  const canSave = !dueError && validLines.length > 0 && !saveMutation.isPending;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="sm:max-w-lg max-h-[88vh] overflow-y-auto"
        data-testid="edit-draft-invoice-dialog"
      >
        <DialogHeader>
          <DialogTitle>Edit draft invoice {invoice.invoice_number}</DialogTitle>
          <DialogDescription>
            Update dates, line items, or notes while the invoice is still in Draft status.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="edit-draft-issued">Issued on</Label>
              <Input
                id="edit-draft-issued"
                type="date"
                value={issuedOn}
                onChange={(e) => setIssuedOn(e.target.value)}
                data-testid="edit-draft-issued"
              />
            </div>
            <div>
              <Label htmlFor="edit-draft-due">Due on</Label>
              <Input
                id="edit-draft-due"
                type="date"
                value={dueOn}
                min={issuedOn || undefined}
                onChange={(e) => setDueOn(e.target.value)}
                data-testid="edit-draft-due"
              />
              {dueError ? (
                <p className="mt-1 text-xs text-[var(--color-danger-text)]">{dueError}</p>
              ) : null}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <Label>Line items</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setLines((prev) => [
                    ...prev,
                    { key: `line-${Date.now()}-${prev.length}`, description: "", amountRupees: "" },
                  ])
                }
                data-testid="edit-draft-add-line"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden /> Add line
              </Button>
            </div>
            {lines.map((line, idx) => (
              <div key={line.key} className="grid grid-cols-[1fr_110px_auto] items-center gap-2">
                <Input
                  value={line.description}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((row) =>
                        row.key === line.key ? { ...row, description: e.target.value } : row,
                      ),
                    )
                  }
                  placeholder="Description"
                  aria-label={`Line ${idx + 1} description`}
                  data-testid={`edit-draft-line-desc-${idx}`}
                />
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={line.amountRupees}
                  onChange={(e) =>
                    setLines((prev) =>
                      prev.map((row) =>
                        row.key === line.key ? { ...row, amountRupees: e.target.value } : row,
                      ),
                    )
                  }
                  placeholder="Amount"
                  aria-label={`Line ${idx + 1} amount`}
                  data-testid={`edit-draft-line-amount-${idx}`}
                />
                <IconButton
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={lines.length <= 1}
                  onClick={() => setLines((prev) => prev.filter((row) => row.key !== line.key))}
                  label={`Remove line ${idx + 1}`}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                </IconButton>
              </div>
            ))}
            <div className="text-right text-xs font-medium text-[var(--color-ink-2)]">
              Subtotal: {formatMoney(subtotalMinor, invoice.currency)}
            </div>
          </div>

          <div>
            <Label htmlFor="edit-draft-notes">Notes</Label>
            <Textarea
              id="edit-draft-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              data-testid="edit-draft-notes"
            />
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose} disabled={saveMutation.isPending}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!canSave}
            onClick={() => saveMutation.mutate()}
            data-testid="edit-draft-save"
          >
            {saveMutation.isPending ? "Saving…" : "Save draft"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RecordPaymentDialog({
  matterId,
  invoice,
  onClose,
  onRecorded,
}: {
  matterId: string;
  invoice: WorkspaceInvoice | null;
  onClose: () => void;
  onRecorded: () => Promise<void>;
}) {
  const [amountRupees, setAmountRupees] = useState("");
  const [paidOn, setPaidOn] = useState(todayLocalDateInput());
  const [paymentMode, setPaymentMode] = useState("NEFT");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");

  useEffect(() => {
    if (!invoice) return;
    setAmountRupees(String(invoice.balance_due_minor / 100));
    setPaidOn(todayLocalDateInput());
    setPaymentMode("NEFT");
    setReference("");
    setNotes("");
  }, [invoice]);

  const amountMinor = Math.round(Number(amountRupees || 0) * 100);
  const exceedsBalance = invoice !== null && amountMinor > invoice.balance_due_minor;

  const payMutation = useMutation({
    mutationFn: () => {
      if (!invoice) throw new Error("No invoice selected.");
      return recordMatterInvoicePayment({
        matterId,
        invoiceId: invoice.id,
        amountMinor,
        paidOn,
        paymentMode,
        paymentReference: reference.trim() || null,
        notes: notes.trim() || null,
      });
    },
    onSuccess: async (updated) => {
      await onRecorded();
      toast.success(
        updated.status === "paid"
          ? `Invoice ${updated.invoice_number} paid in full.`
          : `Partial payment recorded on ${updated.invoice_number}.`,
      );
      onClose();
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not record payment."));
    },
  });

  if (!invoice) return null;
  const canPay =
    amountMinor > 0 &&
    !exceedsBalance &&
    paidOn.length > 0 &&
    paymentMode.trim().length >= 2 &&
    !payMutation.isPending;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="record-payment-dialog">
        <DialogHeader>
          <DialogTitle>Record payment for {invoice.invoice_number}</DialogTitle>
          <DialogDescription>
            Remaining balance: {formatMoney(invoice.balance_due_minor, invoice.currency)}. Record a
            partial or full payment.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="pay-amount">Amount ({invoice.currency})</Label>
              <Input
                id="pay-amount"
                type="number"
                min={0.01}
                step="0.01"
                value={amountRupees}
                onChange={(e) => setAmountRupees(e.target.value)}
                data-testid="record-payment-amount"
              />
              {exceedsBalance ? (
                <p
                  role="alert"
                  className="mt-1 text-xs text-[var(--color-danger-text)]"
                  data-testid="record-payment-overpay-error"
                >
                  Amount cannot exceed remaining balance (
                  {formatMoney(invoice.balance_due_minor, invoice.currency)}).
                </p>
              ) : null}
            </div>
            <div>
              <Label htmlFor="pay-date">Payment date</Label>
              <Input
                id="pay-date"
                type="date"
                value={paidOn}
                onChange={(e) => setPaidOn(e.target.value)}
                data-testid="record-payment-date"
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="pay-mode">Payment mode</Label>
              <select
                id="pay-mode"
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value)}
                className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm"
                data-testid="record-payment-mode"
              >
                <option value="NEFT">NEFT</option>
                <option value="RTGS">RTGS</option>
                <option value="IMPS">IMPS</option>
                <option value="UPI">UPI</option>
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="Cheque">Cheque</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div>
              <Label htmlFor="pay-ref">Reference / UTR (optional)</Label>
              <Input
                id="pay-ref"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="UTR123456789"
                data-testid="record-payment-reference"
              />
            </div>
          </div>
          <div>
            <Label htmlFor="pay-notes">Notes (optional)</Label>
            <Textarea
              id="pay-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              data-testid="record-payment-notes"
            />
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose} disabled={payMutation.isPending}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!canPay}
            onClick={() => payMutation.mutate()}
            data-testid="record-payment-submit"
          >
            {payMutation.isPending ? "Recording…" : "Record payment"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReviseInvoiceDialog({
  matterId,
  invoice,
  extended,
  onClose,
  onRevised,
}: {
  matterId: string;
  invoice: WorkspaceInvoice | null;
  extended: InvoiceWorkflowRecord | null;
  onClose: () => void;
  onRevised: () => Promise<void>;
}) {
  const [description, setDescription] = useState("");
  const [amountRupees, setAmountRupees] = useState("");
  const [notes, setNotes] = useState("");

  useEffect(() => {
    if (!invoice) return;
    const first = extended?.line_items[0];
    setDescription(first?.description ?? "Revised legal services");
    setAmountRupees(String(invoice.total_amount_minor / 100));
    setNotes("");
  }, [invoice, extended]);

  const reviseMutation = useMutation({
    mutationFn: () => {
      if (!invoice) throw new Error("No invoice selected.");
      return reviseMatterInvoice({
        matterId,
        invoiceId: invoice.id,
        notes: notes.trim() || null,
        lineItems: [
          {
            description: description.trim(),
            amount_minor: Math.round(Number(amountRupees || 0) * 100),
          },
        ],
      });
    },
    onSuccess: async (created) => {
      await onRevised();
      toast.success(`Revised invoice ${created.invoice_number} created.`);
      onClose();
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not create revised invoice."));
    },
  });

  if (!invoice) return null;
  const canRevise =
    description.trim().length >= 2 && Number(amountRupees || 0) > 0 && !reviseMutation.isPending;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="revise-invoice-dialog">
        <DialogHeader>
          <DialogTitle>Create revised invoice superseding {invoice.invoice_number}</DialogTitle>
          <DialogDescription>
            Creates a new invoice record with a fresh number while preserving{" "}
            {invoice.invoice_number} as superseded history (zero double-counting).
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div>
            <Label htmlFor="revise-desc">Line item description</Label>
            <Input
              id="revise-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              data-testid="revise-invoice-description"
            />
          </div>
          <div>
            <Label htmlFor="revise-amount">Amount ({invoice.currency})</Label>
            <Input
              id="revise-amount"
              type="number"
              min={0.01}
              step="0.01"
              value={amountRupees}
              onChange={(e) => setAmountRupees(e.target.value)}
              data-testid="revise-invoice-amount"
            />
          </div>
          <div>
            <Label htmlFor="revise-notes">Revision notes (optional)</Label>
            <Textarea
              id="revise-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose} disabled={reviseMutation.isPending}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={!canRevise}
            onClick={() => reviseMutation.mutate()}
            data-testid="revise-invoice-submit"
          >
            {reviseMutation.isPending ? "Creating…" : "Create revised invoice"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const INVOICE_EMAIL_EVENT_LABELS: Record<string, string> = {
  invoice_issued: "Invoice issued",
  invoice_partial_payment: "Partial payment",
  invoice_full_payment: "Full payment confirmation",
};

function InvoiceEmailHistoryDialog({
  matterId,
  invoice,
  onClose,
}: {
  matterId: string;
  invoice: WorkspaceInvoice | null;
  onClose: () => void;
}) {
  const notificationsQuery = useQuery({
    queryKey: ["matters", matterId, "invoice-notifications", invoice?.id ?? "none"],
    queryFn: () =>
      fetchMatterInvoiceNotifications({ matterId, invoiceId: invoice!.id }),
    enabled: Boolean(invoice),
    retry: 0,
  });

  if (!invoice) return null;
  const items = notificationsQuery.data?.items ?? [];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg" data-testid="invoice-email-history-dialog">
        <DialogHeader>
          <DialogTitle>Client email notifications — {invoice.invoice_number}</DialogTitle>
          <DialogDescription>
            Automatic client emails recorded for invoice issuance, partial payments, and full payment receipts.
          </DialogDescription>
        </DialogHeader>
        {notificationsQuery.isLoading ? (
          <div className="flex items-center gap-2 py-6 text-sm text-[var(--color-mute)]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Loading notification history…
          </div>
        ) : notificationsQuery.isError ? (
          <p className="py-4 text-sm text-red-600">
            Could not load client email notification history.
          </p>
        ) : items.length === 0 ? (
          <p className="py-4 text-sm text-[var(--color-mute)]">
            No automatic client emails were queued for this invoice. Verify that associated clients on this matter have valid email addresses.
          </p>
        ) : (
          <div className="max-h-80 space-y-2.5 overflow-y-auto pr-1">
            {items.map((entry) => (
              <div
                key={entry.id}
                className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)]/60 p-3 text-xs"
                data-testid={`invoice-email-entry-${entry.event_type}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge tone="brand">
                      {INVOICE_EMAIL_EVENT_LABELS[entry.event_type] ?? codeLabel(entry.event_type)}
                    </Badge>
                    <StatusBadge status={entry.status} />
                    {entry.has_pdf_attachment ? (
                      <Badge tone="neutral">PDF attached</Badge>
                    ) : null}
                  </div>
                  <span className="text-[var(--color-mute)]">
                    {formatLegalDate(entry.created_at)}
                  </span>
                </div>
                <p className="mt-1.5 font-medium text-[var(--color-ink)]">{entry.subject}</p>
                <p className="mt-0.5 text-[var(--color-ink-2)]">
                  To: {entry.recipient_name ? `${entry.recipient_name} <${entry.recipient_email}>` : entry.recipient_email}
                </p>
                {entry.dispatch_error ? (
                  <p className="mt-1 text-red-600">Delivery error: {entry.dispatch_error}</p>
                ) : null}
              </div>
            ))}
          </div>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

