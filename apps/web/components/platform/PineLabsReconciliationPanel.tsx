"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Ban,
  Building2,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Mail,
  Plus,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { BillingStepUpModal, useBillingStepUp } from "@/components/billing/BillingStepUpModal";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { CappedList } from "@/components/ui/CappedList";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { apiErrorMessage } from "@/lib/api/config";
import {
  createPlatformManualInvoice,
  createPlatformRefundRecord,
  downloadApiFile,
  fetchPlatformFinanceReport,
  fetchPlatformManualInvoices,
  fetchPlatformSellerProfile,
  markPlatformManualInvoicePaid,
  resolvePlatformReconciliationException,
  sendPlatformManualInvoicePaymentLink,
  triggerPlatformPineLabsReconciliation,
  updatePlatformSellerProfile,
} from "@/lib/api/endpoints";
import type { PlatformManualInvoiceRecord } from "@/lib/api/schemas";
import { formatMoneyExactMinor } from "@/lib/billing-format";
import { enumLabel } from "@/lib/display-labels";

export const FINANCE_REPORT_OPTIONS = [
  { key: "settlement-imports", label: "Settlement Imports" },
  { key: "settlement-rows", label: "Settlement Rows" },
  { key: "reconciliation-exceptions", label: "Reconciliation Exceptions" },
  { key: "refunds", label: "Refunds" },
  { key: "credit-notes", label: "Credit Notes" },
  { key: "chargebacks", label: "Chargebacks" },
  { key: "provider-fee-reconciliations", label: "Provider Fee Reconciliations" },
  { key: "tds", label: "TDS" },
] as const;

type FinanceReportKey = (typeof FINANCE_REPORT_OPTIONS)[number]["key"];

function exceptionMeta(exc: Record<string, unknown>): string | null {
  const parts: string[] = [];
  const orderRef = exc.payment_order_id ?? exc.provider_order_id;
  if (orderRef) parts.push(`Order: ${String(orderRef)}`);
  const details =
    exc.details_json && typeof exc.details_json === "object"
      ? (exc.details_json as Record<string, unknown>)
      : null;
  const utr = exc.provider_reference ?? details?.utr ?? details?.provider_reference;
  if (utr) parts.push(`UTR: ${String(utr)}`);
  const rawDelta = exc.amount_delta_minor ?? details?.amount_delta_minor;
  if (typeof rawDelta === "number" && rawDelta !== 0) {
    parts.push(`Delta: ${formatMoneyExactMinor(rawDelta, "INR")}`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

function financeRowAmount(row: Record<string, unknown>): string {
  const keys = [
    "net_settlement_minor",
    "amount_minor",
    "total_amount_minor",
    "gross_amount_minor",
    "tds_deducted_minor",
    "provider_fee_minor",
    "amount_delta_minor",
  ];
  for (const key of keys) {
    if (typeof row[key] === "number") {
      const currency = typeof row.currency === "string" ? row.currency : "INR";
      return formatMoneyExactMinor(row[key] as number, currency);
    }
  }
  return "-";
}

function financeRowReference(row: Record<string, unknown>): string {
  const candidate =
    row.payment_order_id ??
    row.provider_order_id ??
    row.provider_refund_id ??
    row.credit_note_number ??
    row.certificate_number ??
    row.source_filename ??
    row.id;
  return candidate ? String(candidate) : "-";
}

export function PineLabsReconciliationPanel({
  exceptions,
}: {
  exceptions: Array<Record<string, unknown>>;
}) {
  const queryClient = useQueryClient();
  const stepUp = useBillingStepUp("billing_export");

  const sellerQuery = useQuery({
    queryKey: ["platform-admin", "seller-profile"],
    queryFn: fetchPlatformSellerProfile,
  });

  const manualInvoicesQuery = useQuery({
    queryKey: ["platform-admin", "manual-invoices"],
    queryFn: () => fetchPlatformManualInvoices({ limit: 50 }),
  });

  const [selectedReport, setSelectedReport] = useState<FinanceReportKey>("settlement-imports");
  const financeReportQuery = useQuery({
    queryKey: ["platform-admin", "finance", selectedReport],
    queryFn: () => fetchPlatformFinanceReport(selectedReport),
  });

  // Seller GST Entity form state
  const [legalName, setLegalName] = useState("Orchestrum Technologies LLP");
  const [tradeName, setTradeName] = useState("CaseOps");
  const [gstin, setGstin] = useState("09AANCM5923C1ZD");
  const [pan, setPan] = useState("AANCM5923C");
  const [stateName, setStateName] = useState("Uttar Pradesh");
  const [stateCode, setStateCode] = useState("09");
  const [sacCode, setSacCode] = useState("998314");
  const [address, setAddress] = useState("Noida, Uttar Pradesh, India");
  const [billingEmail, setBillingEmail] = useState("billing@caseops.ai");
  const [reason, setReason] = useState("Updated seller tax profile");

  // Reconciliation & ad-hoc payment link state
  const [invoiceIdToSend, setInvoiceIdToSend] = useState("");
  const [resolutionNotes, setResolutionNotes] = useState("Verified against Pine Labs UTR batch");

  // Manual invoice create form state
  const [manualCompanyId, setManualCompanyId] = useState("");
  const [manualInvoiceNumber, setManualInvoiceNumber] = useState("");
  const [manualAmountRupees, setManualAmountRupees] = useState("1000");
  const [manualAutoGst, setManualAutoGst] = useState(true);
  const [manualCustomTaxRupees, setManualCustomTaxRupees] = useState("0");
  const [manualDueOn, setManualDueOn] = useState("");
  const [manualReason, setManualReason] = useState("Manual invoice issued from platform console");

  // Inline Mark Paid state
  const [markingInvoice, setMarkingInvoice] = useState<PlatformManualInvoiceRecord | null>(null);
  const [markPaidRef, setMarkPaidRef] = useState("");
  const [markPaidTdsRupees, setMarkPaidTdsRupees] = useState("0");
  const [markPaidReason, setMarkPaidReason] = useState("Manual UTR verified against bank ledger");

  // Issue refund form state
  const [refundPaymentOrderId, setRefundPaymentOrderId] = useState("");
  const [refundProviderOrderId, setRefundProviderOrderId] = useState("");
  const [refundAmountRupees, setRefundAmountRupees] = useState("");
  const [refundReason, setRefundReason] = useState("Customer refund requested from platform console");
  const [refundExecuteViaProvider, setRefundExecuteViaProvider] = useState(true);

  const [exportingReport, setExportingReport] = useState(false);

  const sellerDirtyRef = useRef(false);

  useEffect(() => {
    const s = sellerQuery.data;
    if (!s || sellerDirtyRef.current) return;
    setLegalName(s.legal_name);
    setTradeName(s.trade_name);
    setGstin(s.gstin);
    setPan(s.pan ?? "");
    setStateName(s.state_name);
    setStateCode(s.state_code);
    setSacCode(s.sac_code);
    setAddress(s.registered_address);
    setBillingEmail(s.billing_email);
  }, [sellerQuery.data]);

  const reconcileMutation = useMutation({
    mutationFn: () => triggerPlatformPineLabsReconciliation({ days_back: 7 }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["platform-admin"] });
      toast.success(
        `Pine Labs reconciliation complete (settled=${res.pending_orders.settled ?? 0}, batches=${res.settlements.batches_fetched ?? 0}).`,
      );
    },
    onError: (err) => {
      if (stepUp.handleStepUpError(err, () => reconcileMutation.mutate())) return;
      toast.error(apiErrorMessage(err, "Pine Labs reconciliation failed."));
    },
  });

  const saveSellerMutation = useMutation({
    mutationFn: () =>
      updatePlatformSellerProfile({
        legal_name: legalName,
        trade_name: tradeName,
        gstin,
        pan: pan || null,
        state_name: stateName,
        state_code: stateCode || null,
        sac_code: sacCode,
        registered_address: address,
        billing_email: billingEmail,
        reason,
      }),
    onSuccess: () => {
      sellerDirtyRef.current = false;
      queryClient.invalidateQueries({ queryKey: ["platform-admin", "seller-profile"] });
      toast.success("Seller GST profile updated in database.");
    },
    onError: (err) => {
      if (stepUp.handleStepUpError(err, () => saveSellerMutation.mutate())) return;
      toast.error(apiErrorMessage(err, "Could not update seller profile."));
    },
  });

  const sendInvoiceLinkMutation = useMutation({
    mutationFn: (invoiceId: string) =>
      sendPlatformManualInvoicePaymentLink(invoiceId, { sendEmail: true }),
    onSuccess: (res, invoiceId) => {
      if (invoiceId === invoiceIdToSend.trim()) {
        setInvoiceIdToSend("");
      }
      queryClient.invalidateQueries({ queryKey: ["platform-admin", "manual-invoices"] });
      toast.success(`Payment link ready for ${res.invoice_number}.`);
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not send invoice payment link.")),
  });

  const resolveExceptionMutation = useMutation({
    mutationFn: (input: { exceptionId: string; status: "resolved" | "ignored" }) =>
      resolvePlatformReconciliationException(input.exceptionId, {
        resolution_status: input.status,
        resolution_notes: resolutionNotes,
      }),
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ["platform-admin"] });
      toast.success(
        vars.status === "ignored"
          ? "Reconciliation exception ignored."
          : "Reconciliation exception resolved.",
      );
    },
    onError: (err, vars) => {
      if (stepUp.handleStepUpError(err, () => resolveExceptionMutation.mutate(vars))) return;
      toast.error(apiErrorMessage(err, "Could not resolve exception."));
    },
  });

  const createManualInvoiceMutation = useMutation({
    mutationFn: () => {
      const taxableMinor = Math.max(0, Math.round((Number.parseFloat(manualAmountRupees) || 0) * 100));
      const customTaxMinor = Math.max(
        0,
        Math.round((Number.parseFloat(manualCustomTaxRupees) || 0) * 100),
      );
      return createPlatformManualInvoice({
        company_id: manualCompanyId.trim(),
        invoice_number: manualInvoiceNumber.trim(),
        amount_minor: taxableMinor,
        tax_amount_minor: manualAutoGst ? null : customTaxMinor,
        due_on: manualDueOn || null,
        reason: manualReason.trim(),
      });
    },
    onSuccess: () => {
      setManualInvoiceNumber("");
      queryClient.invalidateQueries({ queryKey: ["platform-admin", "manual-invoices"] });
      toast.success("Manual invoice created.");
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not create manual invoice.")),
  });

  const markManualInvoicePaidMutation = useMutation({
    mutationFn: (invoice: PlatformManualInvoiceRecord) => {
      const tdsMinor = Math.max(0, Math.round((Number.parseFloat(markPaidTdsRupees) || 0) * 100));
      const remainingDue = Math.max(0, invoice.total_amount_minor - invoice.amount_received_minor);
      const amountReceivedMinor = Math.max(0, remainingDue - tdsMinor);
      return markPlatformManualInvoicePaid(invoice.id, {
        amount_received_minor: amountReceivedMinor,
        tds_deducted_minor: tdsMinor,
        payment_reference: markPaidRef.trim(),
        reason: markPaidReason.trim(),
      });
    },
    onSuccess: () => {
      setMarkingInvoice(null);
      setMarkPaidRef("");
      setMarkPaidTdsRupees("0");
      queryClient.invalidateQueries({ queryKey: ["platform-admin"] });
      toast.success("Manual invoice marked paid.");
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not mark invoice paid.")),
  });

  const issueRefundMutation = useMutation({
    mutationFn: () => {
      const partialMinor = refundAmountRupees.trim()
        ? Math.max(0, Math.round((Number.parseFloat(refundAmountRupees) || 0) * 100))
        : 0;
      return createPlatformRefundRecord({
        payment_order_id: refundPaymentOrderId.trim() || null,
        provider_order_id: refundProviderOrderId.trim() || null,
        amount_minor: partialMinor,
        reason: refundReason.trim(),
        execute_via_provider: refundExecuteViaProvider,
      });
    },
    onSuccess: () => {
      setRefundPaymentOrderId("");
      setRefundProviderOrderId("");
      setRefundAmountRupees("");
      queryClient.invalidateQueries({ queryKey: ["platform-admin"] });
      toast.success("Refund recorded.");
    },
    onError: (err) => {
      if (stepUp.handleStepUpError(err, () => issueRefundMutation.mutate())) return;
      toast.error(apiErrorMessage(err, "Could not record refund."));
    },
  });

  async function handleExportFinanceReport() {
    const path = `/api/platform-admin/finance/${encodeURIComponent(selectedReport)}/export`;
    const filename = `caseops-${selectedReport}.csv`;
    setExportingReport(true);
    try {
      await stepUp.runWithStepUp(
        async () => {
          await downloadApiFile(path, filename);
          toast.success(`Exported ${selectedReport} CSV.`);
        },
        (retryErr) => toast.error(apiErrorMessage(retryErr, "Could not export finance report.")),
      );
    } catch (err) {
      toast.error(apiErrorMessage(err, "Could not export finance report."));
    } finally {
      setExportingReport(false);
    }
  }

  const openExceptions = exceptions.filter((row) => String(row.status ?? "") === "open");
  const manualInvoices = manualInvoicesQuery.data?.invoices ?? [];
  const financeRows = financeReportQuery.data?.rows ?? [];

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-start justify-between gap-4">
            <div>
              <CardTitle as="h2">Pine Labs Reconciliation &amp; Payment Links</CardTitle>
              <CardDescription>
                Poll pending Pine Labs orders, sync bank settlement UTRs, verify UPI mandates,
                resolve exceptions, and email payment links for pending invoices.
              </CardDescription>
            </div>
            <Button
              type="button"
              disabled={reconcileMutation.isPending}
              onClick={() => reconcileMutation.mutate()}
            >
              <RefreshCw className="h-4 w-4" aria-hidden />
              Run Pine Labs Reconcile
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-end gap-2">
              <div className="flex-1 min-w-[200px]">
                <Label htmlFor="platform-send-link-invoice-id">Pending Invoice ID</Label>
                <Input
                  id="platform-send-link-invoice-id"
                  value={invoiceIdToSend}
                  onChange={(e) => setInvoiceIdToSend(e.target.value)}
                  placeholder="Invoice UUID"
                />
              </div>
              <Button
                type="button"
                variant="outline"
                disabled={!invoiceIdToSend.trim() || sendInvoiceLinkMutation.isPending}
                onClick={() => sendInvoiceLinkMutation.mutate(invoiceIdToSend.trim())}
              >
                <Mail className="h-4 w-4" aria-hidden />
                Send Payment Link
              </Button>
            </div>

            {openExceptions.length > 0 ? (
              <div className="space-y-2 border-t border-[var(--color-line)] pt-3">
                <Label htmlFor="exception-resolution-note">Exception resolution note</Label>
                <Input
                  id="exception-resolution-note"
                  value={resolutionNotes}
                  onChange={(e) => setResolutionNotes(e.target.value)}
                />
                <CappedList
                  items={openExceptions}
                  cap={5}
                  noun="open exceptions"
                  testId="pinelabs-open-exceptions-cap"
                >
                  {(visible) => (
                    <div className="space-y-2">
                      {visible.map((exc) => {
                        const id = String(exc.id ?? "");
                        const meta = exceptionMeta(exc);
                        return (
                          <div
                            key={id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--color-line)] p-2 text-xs"
                          >
                            <div>
                              <strong>
                                {`${enumLabel(String(exc.exception_type ?? "exception"))} · ${id.slice(0, 8)}`}
                              </strong>
                              {meta ? (
                                <div className="mt-0.5 text-[var(--color-mute)]">{meta}</div>
                              ) : null}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={resolveExceptionMutation.isPending}
                                onClick={() =>
                                  resolveExceptionMutation.mutate({
                                    exceptionId: id,
                                    status: "resolved",
                                  })
                                }
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                                Resolve
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={resolveExceptionMutation.isPending}
                                onClick={() =>
                                  resolveExceptionMutation.mutate({
                                    exceptionId: id,
                                    status: "ignored",
                                  })
                                }
                              >
                                <Ban className="h-3.5 w-3.5" aria-hidden />
                                Ignore
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </CappedList>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-start justify-between gap-4">
            <div>
              <CardTitle as="h2">Seller GST Tax Entity (DB-Persisted)</CardTitle>
              <CardDescription>
                Snapshotted onto every GST Tax Invoice and Payment Receipt issued by CaseOps.
              </CardDescription>
            </div>
            <Building2 className="h-5 w-5 text-[var(--color-brand-700)]" aria-hidden />
          </CardHeader>
          <CardContent>
            <form
              className="grid gap-3 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                saveSellerMutation.mutate();
              }}
            >
              <div>
                <Label htmlFor="seller-legal-name">Legal name</Label>
                <Input
                  id="seller-legal-name"
                  value={legalName}
                  onChange={(e) => {
                    sellerDirtyRef.current = true;
                    setLegalName(e.target.value);
                  }}
                />
              </div>
              <div>
                <Label htmlFor="seller-trade-name">Trade name</Label>
                <Input
                  id="seller-trade-name"
                  value={tradeName}
                  onChange={(e) => {
                    sellerDirtyRef.current = true;
                    setTradeName(e.target.value);
                  }}
                />
              </div>
              <div>
                <Label htmlFor="seller-gstin">GSTIN</Label>
                <Input
                  id="seller-gstin"
                  value={gstin}
                  onChange={(e) => {
                    sellerDirtyRef.current = true;
                    setGstin(e.target.value.toUpperCase());
                  }}
                />
              </div>
              <div>
                <Label htmlFor="seller-pan">PAN</Label>
                <Input
                  id="seller-pan"
                  value={pan}
                  onChange={(e) => {
                    sellerDirtyRef.current = true;
                    setPan(e.target.value.toUpperCase());
                  }}
                />
              </div>
              <div>
                <Label htmlFor="seller-sac">SAC Code</Label>
                <Input
                  id="seller-sac"
                  value={sacCode}
                  onChange={(e) => {
                    sellerDirtyRef.current = true;
                    setSacCode(e.target.value);
                  }}
                />
              </div>
              <div>
                <Label htmlFor="seller-email">Billing email</Label>
                <Input
                  id="seller-email"
                  type="email"
                  value={billingEmail}
                  onChange={(e) => {
                    sellerDirtyRef.current = true;
                    setBillingEmail(e.target.value);
                  }}
                />
              </div>
              <div>
                <Label htmlFor="seller-state">State</Label>
                <Input
                  id="seller-state"
                  value={stateName}
                  onChange={(e) => {
                    sellerDirtyRef.current = true;
                    setStateName(e.target.value);
                  }}
                />
              </div>
              <div>
                <Label htmlFor="seller-state-code">State code</Label>
                <Input
                  id="seller-state-code"
                  value={stateCode}
                  maxLength={4}
                  placeholder="09"
                  onChange={(e) => {
                    sellerDirtyRef.current = true;
                    setStateCode(e.target.value);
                  }}
                />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="seller-address">Registered address</Label>
                <Input
                  id="seller-address"
                  value={address}
                  onChange={(e) => {
                    sellerDirtyRef.current = true;
                    setAddress(e.target.value);
                  }}
                />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="seller-audit-reason">Audit reason</Label>
                <Input
                  id="seller-audit-reason"
                  value={reason}
                  onChange={(e) => {
                    sellerDirtyRef.current = true;
                    setReason(e.target.value);
                  }}
                />
              </div>
              <div className="sm:col-span-2 flex justify-end">
                <Button type="submit" disabled={saveSellerMutation.isPending}>
                  Save Seller Entity
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>

      <Card data-testid="platform-manual-invoices-card">
        <CardHeader className="flex-row items-start justify-between gap-4">
          <div>
            <CardTitle as="h2">Manual Pending Invoices</CardTitle>
            <CardDescription>
              Issue enterprise/manual GST invoices, dispatch Pine Labs payment links, and record
              NEFT/RTGS/TDS settlements.
            </CardDescription>
          </div>
          <FileText className="h-5 w-5 text-[var(--color-brand-700)]" aria-hidden />
        </CardHeader>
        <CardContent className="space-y-4">
          <form
            className="grid gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-4 sm:grid-cols-2 lg:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              createManualInvoiceMutation.mutate();
            }}
          >
            <div>
              <Label htmlFor="manual-inv-company-id">Company ID</Label>
              <Input
                id="manual-inv-company-id"
                value={manualCompanyId}
                onChange={(e) => setManualCompanyId(e.target.value)}
                placeholder="Company UUID"
              />
            </div>
            <div>
              <Label htmlFor="manual-inv-number">Invoice number</Label>
              <Input
                id="manual-inv-number"
                value={manualInvoiceNumber}
                onChange={(e) => setManualInvoiceNumber(e.target.value)}
                placeholder="CASEOPS/26-27/MAN-001"
              />
            </div>
            <div>
              <Label htmlFor="manual-inv-amount">Taxable amount (INR)</Label>
              <Input
                id="manual-inv-amount"
                type="number"
                min={0}
                step="0.01"
                value={manualAmountRupees}
                onChange={(e) => setManualAmountRupees(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="manual-inv-due-on">Due date (optional)</Label>
              <Input
                id="manual-inv-due-on"
                type="date"
                value={manualDueOn}
                onChange={(e) => setManualDueOn(e.target.value)}
              />
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="manual-inv-reason">Invoice reason / description</Label>
              <Input
                id="manual-inv-reason"
                value={manualReason}
                onChange={(e) => setManualReason(e.target.value)}
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-xs text-[var(--color-ink-2)]">
                  <input
                    type="checkbox"
                    checked={manualAutoGst}
                    onChange={(e) => setManualAutoGst(e.target.checked)}
                  />
                  Auto 18% GST
                </label>
                {!manualAutoGst ? (
                  <div className="flex items-center gap-2">
                    <Label htmlFor="manual-inv-custom-tax">Custom GST (INR)</Label>
                    <Input
                      id="manual-inv-custom-tax"
                      type="number"
                      min={0}
                      step="0.01"
                      className="w-28"
                      value={manualCustomTaxRupees}
                      onChange={(e) => setManualCustomTaxRupees(e.target.value)}
                    />
                  </div>
                ) : null}
              </div>
              <Button
                type="submit"
                disabled={
                  !manualCompanyId.trim() ||
                  !manualInvoiceNumber.trim() ||
                  manualReason.trim().length < 3 ||
                  createManualInvoiceMutation.isPending
                }
              >
                <Plus className="h-4 w-4" aria-hidden />
                Create Manual Invoice
              </Button>
            </div>
          </form>

          <div className="overflow-x-auto @container">
            <table className="min-w-full text-left text-sm @max-[40rem]:stacked-table">
              <thead className="border-b border-[var(--color-line)] text-xs text-[var(--color-mute)]">
                <tr>
                  <th className="py-2 pr-4">Invoice</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Total (Incl. GST)</th>
                  <th className="py-2 pr-4">Payment Link</th>
                  <th className="py-2 pr-4">Actions</th>
                </tr>
              </thead>
              <tbody>
                {manualInvoices.map((inv) => {
                  const isSettled = inv.status === "paid" || inv.status === "void";
                  const isMarking = markingInvoice?.id === inv.id;
                  return (
                    <tr key={inv.id} className="border-b border-[var(--color-line-2)]">
                      <td data-label="Invoice" className="py-3 pr-4">
                        <div className="font-medium text-[var(--color-ink)]">
                          {inv.invoice_number}
                        </div>
                        {inv.company_name ? (
                          <div className="text-xs text-[var(--color-mute)]">{inv.company_name}</div>
                        ) : null}
                      </td>
                      <td data-label="Status" className="py-3 pr-4">
                        <Badge tone={inv.status === "paid" ? "success" : "warning"}>
                          {enumLabel(inv.status)}
                        </Badge>
                      </td>
                      <td data-label="Total (Incl. GST)" className="py-3 pr-4 whitespace-nowrap">
                        {formatMoneyExactMinor(inv.total_amount_minor, inv.currency)}
                      </td>
                      <td data-label="Payment Link" className="py-3 pr-4">
                        <Badge tone={inv.payment_link_url ? "success" : "neutral"}>
                          {inv.payment_link_url ? "Link active" : "Not sent"}
                        </Badge>
                      </td>
                      <td data-label="Actions" className="py-3 pr-4">
                        {!isSettled ? (
                          <div className="flex flex-col gap-2">
                            <div className="flex flex-wrap gap-2">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={sendInvoiceLinkMutation.isPending}
                                onClick={() => sendInvoiceLinkMutation.mutate(inv.id)}
                                data-testid={`manual-invoice-send-link-${inv.id}`}
                              >
                                <Mail className="h-3.5 w-3.5" aria-hidden />
                                Send Pay Link
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  if (isMarking) {
                                    setMarkingInvoice(null);
                                  } else {
                                    setMarkingInvoice(inv);
                                    setMarkPaidRef("");
                                    setMarkPaidTdsRupees("0");
                                    setMarkPaidReason("Manual UTR verified against bank ledger");
                                  }
                                }}
                                data-testid={`manual-invoice-mark-paid-${inv.id}`}
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                                Mark Paid
                              </Button>
                            </div>
                            {isMarking ? (
                              <form
                                className="grid gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] p-2.5 sm:grid-cols-3"
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  markManualInvoicePaidMutation.mutate(inv);
                                }}
                              >
                                <div>
                                  <Label htmlFor={`mark-paid-ref-${inv.id}`}>
                                    Payment reference / UTR
                                  </Label>
                                  <Input
                                    id={`mark-paid-ref-${inv.id}`}
                                    value={markPaidRef}
                                    onChange={(e) => setMarkPaidRef(e.target.value)}
                                    placeholder="UTR2026122901"
                                  />
                                </div>
                                <div>
                                  <Label htmlFor={`mark-paid-tds-${inv.id}`}>
                                    TDS deducted (INR)
                                  </Label>
                                  <Input
                                    id={`mark-paid-tds-${inv.id}`}
                                    type="number"
                                    min={0}
                                    step="0.01"
                                    value={markPaidTdsRupees}
                                    onChange={(e) => setMarkPaidTdsRupees(e.target.value)}
                                  />
                                </div>
                                <div>
                                  <Label htmlFor={`mark-paid-reason-${inv.id}`}>Reason</Label>
                                  <Input
                                    id={`mark-paid-reason-${inv.id}`}
                                    value={markPaidReason}
                                    onChange={(e) => setMarkPaidReason(e.target.value)}
                                  />
                                </div>
                                <div className="sm:col-span-3 flex justify-end gap-2">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => setMarkingInvoice(null)}
                                  >
                                    Cancel
                                  </Button>
                                  <Button
                                    type="submit"
                                    size="sm"
                                    disabled={
                                      markPaidRef.trim().length < 2 ||
                                      markPaidReason.trim().length < 3 ||
                                      markManualInvoicePaidMutation.isPending
                                    }
                                    data-testid={`manual-invoice-confirm-paid-${inv.id}`}
                                  >
                                    Confirm Paid
                                  </Button>
                                </div>
                              </form>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-xs text-[var(--color-mute)]">
                            {inv.receipt_number || "Settled"}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {manualInvoicesQuery.isSuccess && manualInvoices.length === 0 ? (
                  <tr>
                    <td className="py-4 text-[var(--color-mute)]" colSpan={5}>
                      No manual invoices recorded yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card data-testid="platform-issue-refund-card">
          <CardHeader className="flex-row items-start justify-between gap-4">
            <div>
              <CardTitle as="h2">Issue Pine Labs Refund</CardTitle>
              <CardDescription>
                Initiate a full or partial refund against a paid order and record the reversal
                ledger entry.
              </CardDescription>
            </div>
            <RotateCcw className="h-5 w-5 text-[var(--color-brand-700)]" aria-hidden />
          </CardHeader>
          <CardContent>
            <form
              className="grid gap-3 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                issueRefundMutation.mutate();
              }}
            >
              <div>
                <Label htmlFor="refund-payment-order-id">Payment order ID</Label>
                <Input
                  id="refund-payment-order-id"
                  value={refundPaymentOrderId}
                  onChange={(e) => setRefundPaymentOrderId(e.target.value)}
                  placeholder="BillingPaymentOrder UUID"
                />
              </div>
              <div>
                <Label htmlFor="refund-provider-order-id">Provider order ID</Label>
                <Input
                  id="refund-provider-order-id"
                  value={refundProviderOrderId}
                  onChange={(e) => setRefundProviderOrderId(e.target.value)}
                  placeholder="Pine Labs order ID"
                />
              </div>
              <div>
                <Label htmlFor="refund-amount-inr">Partial refund amount (INR, optional)</Label>
                <Input
                  id="refund-amount-inr"
                  type="number"
                  min={0}
                  step="0.01"
                  value={refundAmountRupees}
                  onChange={(e) => setRefundAmountRupees(e.target.value)}
                  placeholder="Leave blank for full"
                />
              </div>
              <div>
                <Label htmlFor="refund-reason">Refund reason</Label>
                <Input
                  id="refund-reason"
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                />
              </div>
              <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="flex items-center gap-2 text-xs text-[var(--color-ink-2)]">
                  <input
                    type="checkbox"
                    checked={refundExecuteViaProvider}
                    onChange={(e) => setRefundExecuteViaProvider(e.target.checked)}
                  />
                  Execute live refund via Pine Labs provider
                </label>
                <Button
                  type="submit"
                  disabled={
                    (!refundPaymentOrderId.trim() && !refundProviderOrderId.trim()) ||
                    refundReason.trim().length < 3 ||
                    issueRefundMutation.isPending
                  }
                  data-testid="platform-issue-refund-submit"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden />
                  Issue Refund
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card data-testid="platform-finance-reports-card">
          <CardHeader className="flex-row flex-wrap items-start justify-between gap-4">
            <div>
              <CardTitle as="h2">Finance Reports &amp; Exports</CardTitle>
              <CardDescription>
                Preview and export all 8 Pine Labs reconciliation, settlement, GST, refund, and TDS
                datasets.
              </CardDescription>
            </div>
            <FileSpreadsheet className="h-5 w-5 text-[var(--color-brand-700)]" aria-hidden />
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-col gap-1.5 min-w-[220px] flex-1">
                <Label htmlFor="platform-finance-report-select">Finance dataset</Label>
                <select
                  id="platform-finance-report-select"
                  aria-label="Finance dataset"
                  className="rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm"
                  value={selectedReport}
                  onChange={(e) => setSelectedReport(e.target.value as FinanceReportKey)}
                >
                  {FINANCE_REPORT_OPTIONS.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <Button
                type="button"
                variant="outline"
                disabled={exportingReport}
                onClick={() => void handleExportFinanceReport()}
                data-testid="platform-finance-export-csv"
              >
                <Download className="h-4 w-4" aria-hidden />
                Export CSV
              </Button>
            </div>

            <CappedList
              items={financeRows}
              cap={10}
              noun="rows"
              testId="platform-finance-report-cap"
            >
              {(visibleFinanceRows) => (
                <div className="overflow-x-auto @container">
                  <table className="min-w-full text-left text-xs @max-[40rem]:stacked-table">
                    <thead className="border-b border-[var(--color-line)] text-[var(--color-mute)]">
                      <tr>
                        <th className="py-1.5 pr-3">Reference</th>
                        <th className="py-1.5 pr-3">Status</th>
                        <th className="py-1.5 pr-3">Amount</th>
                        <th className="py-1.5 pr-3">Date</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleFinanceRows.map((row, idx) => (
                        <tr
                          key={`${String(row.id ?? idx)}-${idx}`}
                          className="border-b border-[var(--color-line-2)]"
                        >
                          <td
                            data-label="Reference"
                            className="py-2 pr-3 font-medium text-[var(--color-ink)]"
                          >
                            {financeRowReference(row)}
                          </td>
                          <td data-label="Status" className="py-2 pr-3">
                            <Badge tone="neutral">
                              {enumLabel(String(row.status ?? row.exception_type ?? "recorded"))}
                            </Badge>
                          </td>
                          <td data-label="Amount" className="py-2 pr-3 whitespace-nowrap">
                            {financeRowAmount(row)}
                          </td>
                          <td
                            data-label="Date"
                            className="py-2 pr-3 whitespace-nowrap text-[var(--color-mute)]"
                          >
                            {String(
                              row.settled_on ??
                                row.issued_on ??
                                row.occurred_at ??
                                row.processed_at ??
                                row.created_at ??
                                "-",
                            )}
                          </td>
                        </tr>
                      ))}
                      {financeReportQuery.isSuccess && financeRows.length === 0 ? (
                        <tr>
                          <td className="py-3 text-[var(--color-mute)]" colSpan={4}>
                            No rows in {selectedReport}.
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              )}
            </CappedList>
          </CardContent>
        </Card>
      </div>

      <BillingStepUpModal {...stepUp.modalProps} />
    </div>
  );
}
