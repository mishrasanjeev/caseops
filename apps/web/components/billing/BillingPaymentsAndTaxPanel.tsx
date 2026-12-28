"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Download, FileSpreadsheet, Receipt } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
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
  downloadApiFile,
  fetchBillingPayments,
  fetchBillingTaxSummary,
  updateBillingAccount,
} from "@/lib/api/endpoints";
import type { BillingAccountRecord } from "@/lib/api/schemas";
import { formatMoneyMinor } from "@/lib/billing-format";
import { enumLabel } from "@/lib/display-labels";

export function BillingPaymentsAndTaxPanel({
  canAdmin,
  account,
}: {
  canAdmin: boolean;
  account: BillingAccountRecord | null;
}) {
  const queryClient = useQueryClient();
  const [financialYear, setFinancialYear] = useState("");
  const [billingName, setBillingName] = useState(account?.billing_name ?? "");
  const [billingEmail, setBillingEmail] = useState(account?.billing_email ?? "");
  const [billingPhone, setBillingPhone] = useState(account?.billing_phone ?? "");
  const [gstin, setGstin] = useState(account?.gstin ?? "");
  const [pan, setPan] = useState(account?.pan ?? "");
  const [billingState, setBillingState] = useState(account?.billing_state ?? "");
  const [billingMode, setBillingMode] = useState<"subscription" | "prepaid_wallet" | "hybrid">(
    (account?.billing_mode as "subscription" | "prepaid_wallet" | "hybrid") || "subscription",
  );
  const [lowBalanceRupees, setLowBalanceRupees] = useState(
    String(Math.round((account?.low_balance_alert_minor ?? 25000) / 100)),
  );

  useEffect(() => {
    if (!account) return;
    setBillingName(account.billing_name ?? "");
    setBillingEmail(account.billing_email ?? "");
    setBillingPhone(account.billing_phone ?? "");
    setGstin(account.gstin ?? "");
    setPan(account.pan ?? "");
    setBillingState(account.billing_state ?? "");
    if (
      account.billing_mode === "subscription" ||
      account.billing_mode === "prepaid_wallet" ||
      account.billing_mode === "hybrid"
    ) {
      setBillingMode(account.billing_mode);
    }
    setLowBalanceRupees(String(Math.round((account.low_balance_alert_minor ?? 25000) / 100)));
  }, [account]);

  const paymentsQuery = useQuery({
    queryKey: ["billing", "payments"],
    queryFn: () => fetchBillingPayments(100),
  });

  const taxSummaryQuery = useQuery({
    queryKey: ["billing", "tax-summary", financialYear],
    queryFn: () => fetchBillingTaxSummary(financialYear || undefined),
  });

  const saveAccountMutation = useMutation({
    mutationFn: () =>
      updateBillingAccount({
        billing_name: billingName.trim() || null,
        billing_email: billingEmail.trim() || null,
        billing_phone: billingPhone.trim() || null,
        gstin: gstin.trim() || "",
        pan: pan.trim() || "",
        billing_state: billingState.trim() || null,
        billing_mode: billingMode,
        low_balance_alert_minor: Math.max(0, Math.round((Number(lowBalanceRupees) || 0) * 100)),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["billing"] });
      toast.success("Billing & GSTIN profile saved.");
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not update billing profile.")),
  });

  const taxSummary = taxSummaryQuery.data;
  const payments = paymentsQuery.data?.payments ?? [];

  return (
    <div className="flex flex-col gap-6">
      <Card data-testid="tax-filing-summary-card">
        <CardHeader className="flex-row flex-wrap items-start justify-between gap-4">
          <div>
            <CardTitle as="h2">Tax Filings &amp; GST ITC Summary (GSTR-2B)</CardTitle>
            <CardDescription>
              Seller:{" "}
              <strong>
                {String(taxSummary?.seller?.legal_name ?? "Orchestrum Technologies LLP")}
              </strong>{" "}
              · GSTIN:{" "}
              <strong>{String(taxSummary?.seller?.gstin ?? "09AANCM5923C1ZD")}</strong> · SAC 998314.
              Download GST-ready reports for your CA and tax filings.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Financial year"
              className="rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm"
              value={financialYear}
              onChange={(e) => setFinancialYear(e.target.value)}
            >
              <option value="">All Financial Years</option>
              {(taxSummary?.available_financial_years ?? []).map((fy) => (
                <option key={fy} value={fy}>
                  {fy}
                </option>
              ))}
            </select>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                const suffix = financialYear
                  ? `?financial_year=${encodeURIComponent(financialYear)}`
                  : "";
                downloadApiFile(
                  `/api/billing/tax-summary/export${suffix}`,
                  `caseops-gstr2b-tax-summary-${(financialYear || "all").toLowerCase()}.csv`,
                ).catch((err) => toast.error(apiErrorMessage(err, "Tax export failed.")));
              }}
              data-testid="tax-summary-export-csv"
            >
              <FileSpreadsheet className="h-4 w-4" aria-hidden />
              Export GSTR-2B CSV
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-3">
              <div className="text-xs text-[var(--color-mute)]">Taxable value</div>
              <div className="mt-1 text-lg font-semibold text-[var(--color-ink)]">
                {formatMoneyMinor(taxSummary?.totals.taxable_total_minor ?? 0, "INR")}
              </div>
            </div>
            <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-3">
              <div className="text-xs text-[var(--color-mute)]">Total GST (ITC eligible)</div>
              <div className="mt-1 text-lg font-semibold text-[var(--color-ink)]">
                {formatMoneyMinor(taxSummary?.totals.tax_total_minor ?? 0, "INR")}
              </div>
              <div className="mt-0.5 text-xs text-[var(--color-mute)]">
                CGST {formatMoneyMinor(taxSummary?.totals.cgst_total_minor ?? 0, "INR")} · SGST{" "}
                {formatMoneyMinor(taxSummary?.totals.sgst_total_minor ?? 0, "INR")} · IGST{" "}
                {formatMoneyMinor(taxSummary?.totals.igst_total_minor ?? 0, "INR")}
              </div>
            </div>
            <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-3">
              <div className="text-xs text-[var(--color-mute)]">Total paid</div>
              <div className="mt-1 text-lg font-semibold text-[var(--color-ink)]">
                {formatMoneyMinor(taxSummary?.totals.amount_paid_minor ?? 0, "INR")}
              </div>
            </div>
            <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-3">
              <div className="text-xs text-[var(--color-mute)]">Pending balance</div>
              <div className="mt-1 text-lg font-semibold text-[var(--color-ink)]">
                {formatMoneyMinor(taxSummary?.totals.outstanding_minor ?? 0, "INR")}
              </div>
              <div className="mt-0.5 text-xs text-[var(--color-mute)]">
                {taxSummary?.totals.paid_count ?? 0} paid · {taxSummary?.totals.pending_count ?? 0}{" "}
                pending
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card data-testid="payments-history-card">
        <CardHeader className="flex-row items-start justify-between gap-4">
          <div>
            <CardTitle as="h2">All Payments &amp; Receipts History</CardTitle>
            <CardDescription>
              Complete history of Pine Labs Online payments across cards, UPI, UPI AutoPay mandates,
              and wallet loads with RRN/UTR references.
            </CardDescription>
          </div>
          <Receipt className="h-5 w-5 text-[var(--color-brand-700)]" aria-hidden />
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto @container">
            <table className="min-w-full text-left text-sm @max-[40rem]:stacked-table">
              <thead className="border-b border-[var(--color-line)] text-xs text-[var(--color-mute)]">
                <tr>
                  <th className="py-2 pr-4">Date &amp; Time (IST)</th>
                  <th className="py-2 pr-4">Type</th>
                  <th className="py-2 pr-4">Mode / UTR</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Amount (incl. GST)</th>
                  <th className="py-2 pr-4">Documents</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((payment) => (
                  <tr key={payment.id} className="border-b border-[var(--color-line-2)]">
                    <td
                      data-label="Date & Time (IST)"
                      className="py-3 pr-4 whitespace-nowrap text-xs"
                    >
                      {payment.paid_at_ist || payment.created_at_ist}
                    </td>
                    <td data-label="Type" className="py-3 pr-4">
                      {enumLabel(payment.checkout_type)}
                    </td>
                    <td data-label="Mode / UTR" className="py-3 pr-4">
                      <div>{payment.payment_method_summary || payment.payment_mode || "Pine Labs"}</div>
                      <div className="text-xs text-[var(--color-mute)]">
                        {payment.acquirer_rrn || payment.merchant_reference}
                      </div>
                    </td>
                    <td data-label="Status" className="py-3 pr-4">
                      <Badge tone={payment.status === "paid" ? "success" : "warning"}>
                        {enumLabel(payment.status)}
                      </Badge>
                    </td>
                    <td
                      data-label="Amount (incl. GST)"
                      className="py-3 pr-4 whitespace-nowrap font-medium"
                    >
                      {formatMoneyMinor(
                        payment.amount_paid_minor || payment.total_amount_minor,
                        payment.currency,
                      )}
                    </td>
                    <td data-label="Documents" className="py-3 pr-4">
                      {payment.invoice_id ? (
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              downloadApiFile(
                                `/api/billing/invoices/${encodeURIComponent(payment.invoice_id as string)}/receipt`,
                                `caseops-receipt-${payment.receipt_number || payment.invoice_id}.pdf`,
                              ).catch((err) => toast.error(apiErrorMessage(err, "Receipt download failed.")))
                            }
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden />
                            Receipt PDF
                          </Button>
                        </div>
                      ) : (
                        <span className="text-xs text-[var(--color-mute)]">—</span>
                      )}
                    </td>
                  </tr>
                ))}
                {paymentsQuery.isSuccess && payments.length === 0 ? (
                  <tr>
                    <td className="py-4 text-[var(--color-mute)]" colSpan={6}>
                      No online payments recorded yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Card data-testid="billing-gst-profile-card">
        <CardHeader className="flex-row items-start justify-between gap-4">
          <div>
            <CardTitle as="h2">Billing &amp; GSTIN Profile (Tax Invoice Details)</CardTitle>
            <CardDescription>
              These buyer details appear on every automated GST Tax Invoice and Payment Receipt for
              your ITC claims.
            </CardDescription>
          </div>
          <Building2 className="h-5 w-5 text-[var(--color-brand-700)]" aria-hidden />
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-4 md:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              saveAccountMutation.mutate();
            }}
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="billing-legal-name">Legal Name / Firm Name</Label>
              <Input
                id="billing-legal-name"
                value={billingName}
                onChange={(e) => setBillingName(e.target.value)}
                placeholder="e.g. Sharma & Associates LLP"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="billing-email-input">Billing Email (receives invoices &amp; receipts)</Label>
              <Input
                id="billing-email-input"
                type="email"
                value={billingEmail}
                onChange={(e) => setBillingEmail(e.target.value)}
                placeholder="accounts@yourfirm.in"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="billing-gstin-input">Buyer GSTIN (optional for B2B ITC)</Label>
              <Input
                id="billing-gstin-input"
                value={gstin}
                onChange={(e) => setGstin(e.target.value.toUpperCase())}
                placeholder="09AANCM5923C1ZD"
                maxLength={15}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="billing-pan-input">PAN</Label>
              <Input
                id="billing-pan-input"
                value={pan}
                onChange={(e) => setPan(e.target.value.toUpperCase())}
                placeholder="AANCM5923C"
                maxLength={10}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="billing-state-input">State (Place of Supply)</Label>
              <Input
                id="billing-state-input"
                value={billingState}
                onChange={(e) => setBillingState(e.target.value)}
                placeholder="Uttar Pradesh"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="billing-phone-input">Billing Phone</Label>
              <Input
                id="billing-phone-input"
                value={billingPhone}
                onChange={(e) => setBillingPhone(e.target.value)}
                placeholder="+91 98XXXXXXXX"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="billing-mode-select">Billing Mode</Label>
              <select
                id="billing-mode-select"
                className="rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm"
                value={billingMode}
                onChange={(e) =>
                  setBillingMode(e.target.value as "subscription" | "prepaid_wallet" | "hybrid")
                }
              >
                <option value="subscription">Monthly / Annual Subscription</option>
                <option value="prepaid_wallet">Prepaid Wallet (Pay-as-you-go)</option>
                <option value="hybrid">Hybrid (Subscription + Prepaid Wallet)</option>
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="billing-low-balance-input">Low-Balance Alert Threshold (INR)</Label>
              <Input
                id="billing-low-balance-input"
                type="number"
                min={0}
                value={lowBalanceRupees}
                onChange={(e) => setLowBalanceRupees(e.target.value)}
              />
            </div>
            <div className="md:col-span-2 flex justify-end">
              <Button
                type="submit"
                disabled={!canAdmin || saveAccountMutation.isPending}
                data-testid="save-billing-profile-button"
              >
                Save Billing &amp; GST Profile
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
