"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Banknote,
  Clock,
  Eye,
  ExternalLink,
  Loader2,
  Receipt,
  RefreshCw,
  Download,
} from "lucide-react";
import { useParams } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { NewInvoiceDialog } from "@/components/app/NewInvoiceDialog";
import { NewTimeEntryDialog } from "@/components/app/NewTimeEntryDialog";
import { PdfPreviewDialog } from "@/components/document/PdfPreviewDialog";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { apiErrorMessage } from "@/lib/api/config";
import {
  createInvoicePaymentLink,
  downloadMatterInvoicePdf,
  fetchPaymentConfig,
  issueMatterInvoiceDraft,
  matterInvoicePdfPath,
  syncInvoicePaymentLink,
  voidMatterInvoiceDraft,
} from "@/lib/api/endpoints";
import { useCapability } from "@/lib/capabilities";
import { codeLabel } from "@/lib/display-labels";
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
  if (inv.status === "void" || inv.status === "paid" || inv.status === "draft") return false;
  return inv.balance_due_minor > 0;
}

// BUG-016 (2026-10-31): a draft, an outside-counsel submission or a voided
// invoice is not an issued invoice; the download names what the PDF is.
function invoicePdfLabel(inv: WorkspaceInvoice): string {
  if (inv.status === "draft") return "Draft PDF";
  if (inv.status === "needs_review") return "Review copy PDF";
  if (inv.status === "void") return "Void PDF";
  return "PDF";
}

// BUG-016: a voided draft was never billed and has nothing to collect, so it
// stays in the list but never in the money figures.
function billedInvoices(invoices: WorkspaceInvoice[]): WorkspaceInvoice[] {
  return invoices.filter((invoice) => invoice.status !== "void");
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

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["matters", matterId, "workspace"] });

  const paymentLinkMutation = useMutation({
    mutationFn: (invoiceId: string) =>
      createInvoicePaymentLink({ matterId, invoiceId }),
    onMutate: (invoiceId) => setPendingPaymentInvoiceId(invoiceId),
    onSuccess: async (record) => {
      await invalidate();
      if (record?.pine_labs_payment_url) {
        toast.success("Payment link ready — opening in a new tab.");
        window.open(record.pine_labs_payment_url, "_blank", "noopener,noreferrer");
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
  const draftActionPending = issueDraftMutation.isPending || voidDraftMutation.isPending;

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

  const billed = billedInvoices(data.invoices);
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
                  return (
                    <tr
                      key={inv.id}
                      className="border-b border-[var(--color-line-2)] last:border-0"
                    >
                      <td data-label="Invoice" className="px-4 py-3 font-medium text-[var(--color-ink)]">
                        {inv.invoice_number}
                      </td>
                      <td data-label="Issued" className="px-4 py-3 text-xs text-[var(--color-mute)]">
                        {inv.issued_on ?? "—"}
                      </td>
                      <td data-label="Total" className="px-4 py-3 text-right">
                        {formatMoney(inv.total_amount_minor, inv.currency)}
                      </td>
                      <td data-label="Balance" className="px-4 py-3 text-right text-[var(--color-ink-2)]">
                        {formatMoney(inv.balance_due_minor, inv.currency)}
                      </td>
                      <td data-label="Status" className="px-4 py-3">
                        <StatusBadge status={inv.status} />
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
                              {downloadInvoiceMutation.isPending
                              && downloadInvoiceMutation.variables === inv.id ? (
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
                      {entry.work_date} · {entry.author_name ?? "Unknown"}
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
