"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Search, Wallet } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { BillingStepUpModal, useBillingStepUp } from "@/components/billing/BillingStepUpModal";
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
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { apiErrorMessage } from "@/lib/api/config";
import {
  createWalletTopupCheckout,
  downloadApiFile,
  fetchBillingWalletLedger,
} from "@/lib/api/endpoints";
import type { BillingCheckoutResponse } from "@/lib/api/schemas";
import { formatMoneyExactMinor } from "@/lib/billing-format";
import { enumLabel } from "@/lib/display-labels";
import { safeExternalHttpsUrl } from "@/lib/safe-href";

const PRESET_AMOUNTS_RUPEES = [500, 1000, 2500, 5000] as const;

export function WalletAndPassbookPanel({
  canAdmin,
  onCheckoutCreated,
}: {
  canAdmin: boolean;
  onCheckoutCreated: (checkout: BillingCheckoutResponse) => void;
}) {
  const queryClient = useQueryClient();
  const stepUp = useBillingStepUp("billing_export");
  const [amountRupees, setAmountRupees] = useState("1000");
  const [direction, setDirection] = useState<"" | "credit" | "debit">("");
  const [searchText, setSearchText] = useState("");
  const [exportingCsv, setExportingCsv] = useState(false);

  const walletQuery = useQuery({
    queryKey: ["billing", "wallet-ledger", direction, searchText],
    queryFn: () =>
      fetchBillingWalletLedger({
        direction: direction || undefined,
        q: searchText.trim() || undefined,
        limit: 100,
      }),
  });

  const parsedRupees = Math.max(0, Number.parseFloat(amountRupees) || 0);
  const walletCreditMinor = Math.round(parsedRupees * 100);
  const gstMinor = Math.round((walletCreditMinor * 18) / 100);
  const totalPayableMinor = walletCreditMinor + gstMinor;

  const topupMutation = useMutation({
    mutationFn: () =>
      createWalletTopupCheckout({
        amountMinor: walletCreditMinor,
        successUrl:
          typeof window === "undefined"
            ? null
            : `${window.location.origin}/app/admin/billing?wallet_topup=success`,
        cancelUrl:
          typeof window === "undefined"
            ? null
            : `${window.location.origin}/app/admin/billing?wallet_topup=cancelled`,
      }),
    onSuccess: (checkout) => {
      onCheckoutCreated(checkout);
      queryClient.invalidateQueries({ queryKey: ["billing"] });
      toast.success("Wallet checkout session created.");
      const safeUrl = safeExternalHttpsUrl(checkout.provider_checkout_url);
      if (safeUrl) {
        window.location.assign(safeUrl);
      }
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not start wallet top-up.")),
  });

  async function handleExportPassbookCsv() {
    const params = new URLSearchParams();
    if (direction) params.set("direction", direction);
    if (searchText.trim()) params.set("q", searchText.trim());
    const suffix = params.toString() ? `?${params.toString()}` : "";
    const path = `/api/billing/wallet/ledger/export${suffix}`;
    setExportingCsv(true);
    try {
      await stepUp.runWithStepUp(
        async () => {
          await downloadApiFile(path, "caseops-wallet-passbook.csv");
        },
        (retryErr) => toast.error(apiErrorMessage(retryErr, "Export failed.")),
      );
    } catch (err) {
      toast.error(apiErrorMessage(err, "Export failed."));
    } finally {
      setExportingCsv(false);
    }
  }

  const wallet = walletQuery.data;
  const isLowBalance =
    wallet !== undefined && wallet.wallet_balance_minor < wallet.low_balance_alert_minor;

  return (
    <div className="flex flex-col gap-6" data-testid="wallet-passbook-section">
      <Card id="wallet" tabIndex={-1} className="focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-700)]">
        <CardHeader className="flex-row items-start justify-between gap-4">
          <div>
            <CardTitle as="h2">Prepaid INR Wallet (Load Money)</CardTitle>
            <CardDescription>
              Load funds via Pine Labs (UPI, Cards, NetBanking, Wallets). 100% of the loaded amount
              is credited to your wallet; 18% GST is invoiced upfront for GST Input Tax Credit so
              ongoing usage deductions carry zero double-taxation.
            </CardDescription>
          </div>
          <Wallet className="h-5 w-5 text-[var(--color-brand-700)]" aria-hidden />
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 md:grid-cols-3">
            <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-3">
              <div className="text-xs text-[var(--color-mute)]">Available wallet balance</div>
              <div
                className="mt-1 text-xl font-semibold text-[var(--color-ink)]"
                data-testid="wallet-balance-value"
              >
                {formatMoneyExactMinor(wallet?.wallet_balance_minor ?? 0, "INR")}
              </div>
              <div className="mt-1 flex items-center gap-2 text-xs text-[var(--color-mute)]">
                <Badge tone={isLowBalance ? "warning" : "success"}>
                  {enumLabel(wallet?.billing_mode ?? "subscription")}
                </Badge>
                {isLowBalance ? <span>Below alert threshold</span> : null}
              </div>
            </div>
            <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-3">
              <div className="text-xs text-[var(--color-mute)]">Total loaded</div>
              <div className="mt-1 text-lg font-semibold text-[var(--color-ink)]">
                {formatMoneyExactMinor(wallet?.total_credited_minor ?? 0, "INR")}
              </div>
            </div>
            <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-3">
              <div className="text-xs text-[var(--color-mute)]">Total usage deducted</div>
              <div className="mt-1 text-lg font-semibold text-[var(--color-ink)]">
                {formatMoneyExactMinor(wallet?.total_debited_minor ?? 0, "INR")}
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] p-4 space-y-3">
            <div className="flex flex-wrap gap-2">
              {PRESET_AMOUNTS_RUPEES.map((rupees) => (
                <Button
                  key={rupees}
                  type="button"
                  size="sm"
                  variant={amountRupees === String(rupees) ? "primary" : "outline"}
                  onClick={() => setAmountRupees(String(rupees))}
                  data-testid={`wallet-preset-${rupees}`}
                >
                  +₹{rupees.toLocaleString("en-IN")}
                </Button>
              ))}
            </div>
            <div className="grid gap-3 md:grid-cols-[1fr_auto] md:items-end">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="wallet-topup-amount">Wallet credit amount (INR, min ₹100)</Label>
                <Input
                  id="wallet-topup-amount"
                  type="number"
                  min={100}
                  max={500000}
                  step={50}
                  value={amountRupees}
                  onChange={(e) => setAmountRupees(e.target.value)}
                />
              </div>
              <Button
                type="button"
                disabled={!canAdmin || topupMutation.isPending || walletCreditMinor < 10_000}
                onClick={() => topupMutation.mutate()}
                data-testid="wallet-load-submit"
              >
                <Wallet className="h-4 w-4" aria-hidden />
                Load wallet via Pine Labs
              </Button>
            </div>
            <div
              className="rounded-md bg-[var(--color-bg)] px-3 py-2 text-xs text-[var(--color-ink-2)]"
              data-testid="wallet-gst-breakdown"
            >
              Wallet Credit:{" "}
              <strong>{formatMoneyExactMinor(walletCreditMinor, "INR")}</strong> + GST (18%):{" "}
              <strong>{formatMoneyExactMinor(gstMinor, "INR")}</strong> = Total Payable via Pine Labs:{" "}
              <strong>{formatMoneyExactMinor(totalPayableMinor, "INR")}</strong>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row flex-wrap items-start justify-between gap-4">
          <div>
            <CardTitle as="h2">Usage &amp; Wallet Deduction Passbook</CardTitle>
            <CardDescription>
              Every wallet credit and usage deduction with clear narration, IST date &amp; time
              stamp, actor, and running balance.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-[var(--color-mute)]"
                aria-hidden
              />
              <Input
                aria-label="Search passbook narration"
                placeholder="Search narration or ref..."
                className="pl-8 w-52"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
              />
            </div>
            <select
              aria-label="Filter passbook direction"
              className="rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm"
              value={direction}
              onChange={(e) => setDirection(e.target.value as "" | "credit" | "debit")}
            >
              <option value="">All entries</option>
              <option value="credit">Credits (Loads)</option>
              <option value="debit">Deductions (Usage)</option>
            </select>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!canAdmin || exportingCsv}
              onClick={() => void handleExportPassbookCsv()}
            >
              <Download className="h-4 w-4" aria-hidden />
              Passbook CSV
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {walletQuery.isError ? (
            <QueryErrorState
              error={walletQuery.error}
              title="Could not load wallet passbook"
              onRetry={() => walletQuery.refetch()}
            />
          ) : (
            <div className="overflow-x-auto @container" data-testid="wallet-passbook-table">
              <table className="min-w-full text-left text-sm @max-[40rem]:stacked-table">
                <thead className="border-b border-[var(--color-line)] text-xs text-[var(--color-mute)]">
                  <tr>
                    <th className="py-2 pr-4">Date &amp; Time (IST)</th>
                    <th className="py-2 pr-4">Usage Narration / Description</th>
                    <th className="py-2 pr-4">Category</th>
                    <th className="py-2 pr-4">Amount</th>
                    <th className="py-2 pr-4">Balance After</th>
                  </tr>
                </thead>
                <tbody>
                  {(wallet?.entries ?? []).map((entry) => (
                    <tr key={entry.id} className="border-b border-[var(--color-line-2)]">
                      <td
                        data-label="Date & Time (IST)"
                        className="py-3 pr-4 whitespace-nowrap text-xs text-[var(--color-ink-2)]"
                      >
                        {entry.timestamp_ist}
                      </td>
                      <td data-label="Usage Narration / Description" className="py-3 pr-4">
                        <div className="font-medium text-[var(--color-ink)]">{entry.narration}</div>
                        {entry.matter_reference || entry.reference_code ? (
                          <div className="mt-0.5 text-xs text-[var(--color-mute)]">
                            {[entry.matter_reference, entry.reference_code].filter(Boolean).join(" · ")}
                          </div>
                        ) : null}
                      </td>
                      <td data-label="Category" className="py-3 pr-4">
                        <Badge tone={entry.direction === "credit" ? "success" : "neutral"}>
                          {enumLabel(entry.category)}
                        </Badge>
                      </td>
                      <td data-label="Amount" className="py-3 pr-4 whitespace-nowrap font-medium">
                        {entry.direction === "credit" ? "+" : "-"}
                        {formatMoneyExactMinor(Math.abs(entry.amount_minor), entry.currency)}
                      </td>
                      <td data-label="Balance After" className="py-3 pr-4 whitespace-nowrap">
                        {formatMoneyExactMinor(entry.balance_after_minor, entry.currency)}
                      </td>
                    </tr>
                  ))}
                  {walletQuery.isSuccess && (wallet?.entries ?? []).length === 0 ? (
                    <tr>
                      <td className="py-4 text-[var(--color-mute)]" colSpan={5}>
                        No wallet entries yet. Load money into your prepaid wallet to see every
                        timestamped credit and usage deduction here.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <BillingStepUpModal {...stepUp.modalProps} />
    </div>
  );
}
