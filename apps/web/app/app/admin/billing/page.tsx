"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  CreditCard,
  Download,
  ExternalLink,
  Eye,
  Mail,
  PauseCircle,
  PlayCircle,
  Receipt,
  RefreshCw,
  Repeat,
  RotateCcw,
  ShoppingCart,
  Wallet,
  XCircle,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { BillingPaymentsAndTaxPanel } from "@/components/billing/BillingPaymentsAndTaxPanel";
import { BillingStepUpModal, useBillingStepUp } from "@/components/billing/BillingStepUpModal";
import { WalletAndPassbookPanel } from "@/components/billing/WalletAndPassbookPanel";
import { PdfPreviewDialog } from "@/components/document/PdfPreviewDialog";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { CappedList } from "@/components/ui/CappedList";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { apiErrorMessage } from "@/lib/api/config";
import { formatLegalDate, formatLegalDateTime } from "@/lib/dates";
import {
  cancelBillingSubscription,
  createBillingAddOnCheckout,
  createBillingCheckout,
  createBillingUpiMandate,
  createSaasInvoicePaymentLink,
  downloadApiFile,
  fetchBillingAddOns,
  fetchBillingCheckout,
  fetchBillingCreditLedger,
  fetchBillingInvoices,
  fetchBillingPlans,
  fetchCurrentBilling,
  manageBillingUpiMandate,
  paySaasInvoiceWithWallet,
  reactivateBillingSubscription,
  resendSaasInvoiceEmail,
  syncBillingCheckout,
} from "@/lib/api/endpoints";
import type {
  BillingCheckoutResponse,
  BillingPlanRecord,
  BillingUsageSnapshot,
} from "@/lib/api/schemas";
import {
  RETIRED_IP_WORKSPACE_ADD_ON,
  formatBytes,
  formatLimit,
  formatMoneyExactMinor,
  formatMoneyMinor,
  ratioPercent,
} from "@/lib/billing-format";
import { useCapability } from "@/lib/capabilities";
import { codeLabel, enumLabel, INVOICE_STATUS_LABELS } from "@/lib/display-labels";
import { safeExternalHttpsUrl } from "@/lib/safe-href";

const TERMINAL_CHECKOUT_STATUSES = new Set([
  "paid",
  "completed",
  "failed",
  "cancelled",
  "provider_disabled",
]);

function statusTone(status: string): "neutral" | "brand" | "success" | "warning" {
  if (["active", "paid", "manual_active", "completed", "succeeded"].includes(status)) {
    return "success";
  }
  if (["trialing", "pending", "paused", "requires_provider_action"].includes(status)) return "warning";
  if (["cancelled", "failed", "halted", "provider_disabled", "suspended"].includes(status)) return "neutral";
  return "brand";
}

function Metric({
  label,
  used,
  limit,
  formatter,
}: {
  label: string;
  used: number;
  limit: number | null | undefined;
  formatter?: (value: number | null | undefined) => string;
}) {
  const pct = ratioPercent(used, limit);
  const render = formatter ?? ((value) => formatLimit(value));
  return (
    <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-3">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="font-medium text-[var(--color-ink)]">{label}</span>
        <span className="text-[var(--color-mute)]">
          {render(used)} / {limit === null || limit === undefined ? "Unlimited" : render(limit)}
        </span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--color-line)]">
        <div
          className="h-full rounded-full bg-[var(--color-brand-700)]"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function usageMetrics(usage: BillingUsageSnapshot) {
  return [
    {
      label: "AI credits",
      used: usage.ai_credits_used,
      limit: usage.ai_credits_included ?? null,
    },
    {
      label: "Tracked cases",
      used: usage.tracked_cases_used,
      limit: usage.tracked_cases_limit ?? null,
    },
    {
      label: "Manual refreshes today",
      used: usage.manual_refreshes_used_today,
      limit: usage.manual_refreshes_limit_daily ?? null,
    },
    {
      label: "Storage",
      used: usage.storage_used_bytes,
      limit: usage.storage_limit_bytes ?? null,
      formatter: formatBytes,
    },
    {
      label: "Internal users",
      used: usage.users_internal_used,
      limit: usage.users_internal_limit ?? null,
    },
    {
      label: "Active matters",
      used: usage.matters_active_used,
      limit: usage.matters_active_limit ?? null,
    },
  ];
}

function planPrice(plan: BillingPlanRecord, interval: "month" | "year") {
  return plan.prices.find((price) => price.interval === interval) ?? null;
}

function BillingPageLoading() {
  return (
    <div
      className="flex flex-col gap-6"
      role="status"
      aria-live="polite"
      aria-busy="true"
      data-testid="billing-page-loading"
    >
      <span className="sr-only">Loading plan, usage, invoices, and credits.</span>
      <div className="grid gap-6 xl:grid-cols-[0.95fr_1.05fr]" aria-hidden="true">
        <Card>
          <CardContent className="flex flex-col gap-3">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-9 w-36" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="grid gap-3 md:grid-cols-2">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </CardContent>
        </Card>
      </div>
      <div className="grid gap-6 xl:grid-cols-[1.2fr_0.8fr]" aria-hidden="true">
        <Card>
          <CardContent className="grid gap-3 md:grid-cols-3">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex flex-col gap-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-9 w-44" />
          </CardContent>
        </Card>
      </div>
      <Card aria-hidden="true">
        <CardContent className="flex flex-col gap-3">
          <Skeleton className="h-5 w-44" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </CardContent>
      </Card>
      <Card aria-hidden="true">
        <CardContent className="flex flex-col gap-3">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </CardContent>
      </Card>
    </div>
  );
}

function checkoutMessage(checkout: BillingCheckoutResponse) {
  if (checkout.status === "paid" || checkout.status === "completed") {
    return "Payment verified by backend. Subscription, wallet credits, and GST invoice/receipt are active.";
  }
  if (checkout.provider_disabled) {
    return "Provider-disabled mode created a safe checkout record. No payment has been marked successful.";
  }
  if (checkout.status === "failed" || checkout.status === "cancelled") {
    return "Checkout ended without verified payment.";
  }
  return "Waiting for Pine Labs verification, webhook, or backend status sync.";
}

export default function TenantBillingPage() {
  const canAdmin = useCapability("workspace:admin");
  const queryClient = useQueryClient();
  const stepUp = useBillingStepUp("billing_export");
  const searchParams = useSearchParams();
  const checkoutId =
    searchParams.get("checkout_session") ??
    searchParams.get("session_id") ??
    searchParams.get("checkout");
  const payInvoiceId = searchParams.get("pay_invoice");
  const billingAction = searchParams.get("action");
  const billingSection = searchParams.get("section");
  const autoSyncedCheckoutIdsRef = useRef<Set<string>>(new Set());
  const directPayBannerRef = useRef<HTMLDivElement | null>(null);
  const handledDeepLinkRef = useRef<string | null>(null);
  const [lastCheckout, setLastCheckout] = useState<BillingCheckoutResponse | null>(null);
  const [selectedPlan, setSelectedPlan] = useState("solo_pro");
  const [interval, setInterval] = useState<"month" | "year">("month");
  const [couponCode, setCouponCode] = useState("");
  const [selectedAddOn, setSelectedAddOn] = useState("addon_ai_250");
  const [addOnQuantity, setAddOnQuantity] = useState("1");
  const [downloading, setDownloading] = useState<string | null>(null);
  // Bug-005 sweep: every invoice list offers View before Download.
  const [viewingInvoice, setViewingInvoice] = useState<{ id: string; invoice_number: string } | null>(null);

  const currentQuery = useQuery({
    queryKey: ["billing", "current"],
    queryFn: fetchCurrentBilling,
  });
  const plansQuery = useQuery({
    queryKey: ["billing", "plans"],
    queryFn: fetchBillingPlans,
  });
  const addOnsQuery = useQuery({
    queryKey: ["billing", "add-ons"],
    queryFn: fetchBillingAddOns,
  });
  const invoicesQuery = useQuery({
    queryKey: ["billing", "invoices"],
    queryFn: fetchBillingInvoices,
  });
  const ledgerQuery = useQuery({
    queryKey: ["billing", "credit-ledger"],
    queryFn: fetchBillingCreditLedger,
  });
  const checkoutQuery = useQuery({
    queryKey: ["billing", "checkout", checkoutId],
    queryFn: () => fetchBillingCheckout(checkoutId as string),
    enabled: Boolean(checkoutId),
  });

  useEffect(() => {
    if (checkoutQuery.data) setLastCheckout(checkoutQuery.data);
  }, [checkoutQuery.data]);

  useEffect(() => {
    if (!checkoutId || !canAdmin) return;
    const session = checkoutQuery.data;
    if (!session || TERMINAL_CHECKOUT_STATUSES.has(session.status)) return;
    if (autoSyncedCheckoutIdsRef.current.has(checkoutId)) return;
    autoSyncedCheckoutIdsRef.current.add(checkoutId);
    let active = true;
    syncBillingCheckout(checkoutId)
      .then((synced) => {
        if (!active) return;
        setLastCheckout(synced);
        queryClient.invalidateQueries({ queryKey: ["billing"] });
        if (synced.status === "paid" || synced.status === "completed") {
          toast.success("Payment verified by backend.");
        } else if (synced.status === "failed" || synced.status === "cancelled") {
          toast.error("Checkout ended without verified payment.");
        } else {
          toast.info("Checkout status synced; awaiting final Pine Labs confirmation.");
        }
      })
      .catch((err) => {
        if (!active) return;
        toast.error(apiErrorMessage(err, "Could not sync checkout status."));
      });
    return () => {
      active = false;
    };
  }, [checkoutId, canAdmin, checkoutQuery.data, queryClient]);

  const visiblePlans = useMemo(
    () => (plansQuery.data?.plans ?? []).filter((plan) => !plan.plan_code.includes("enterprise")),
    [plansQuery.data],
  );
  // Every plan includes the IP workspace (2026-12-03), so its retired add-on is
  // never offered, even by an API revision that still lists it.
  const addOns = (addOnsQuery.data?.add_ons ?? []).filter(
    (addOn) => addOn.plan_code !== RETIRED_IP_WORKSPACE_ADD_ON,
  );
  const current = currentQuery.data;
  const currentPlan = current?.subscription?.plan_code ?? "none";
  const mandateStatus = current?.subscription?.mandate_status ?? "none";
  const walletBalanceMinor = current?.billing_account?.wallet_balance_minor ?? 0;

  const planCheckoutMutation = useMutation({
    mutationFn: () =>
      createBillingCheckout({
        planCode: selectedPlan,
        interval,
        couponCode: couponCode.trim() || null,
        successUrl:
          typeof window === "undefined"
            ? null
            : `${window.location.origin}/app/admin/billing`,
        cancelUrl:
          typeof window === "undefined"
            ? null
            : `${window.location.origin}/app/admin/billing`,
      }),
    onSuccess: (checkout) => {
      setLastCheckout(checkout);
      toast.success("Checkout created.");
      const safeCheckoutUrl = safeExternalHttpsUrl(checkout.provider_checkout_url);
      if (safeCheckoutUrl) {
        window.location.assign(safeCheckoutUrl);
      }
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not start checkout.")),
  });

  const upiMandateMutation = useMutation({
    mutationFn: () =>
      createBillingUpiMandate({
        planCode: selectedPlan,
        interval,
        couponCode: couponCode.trim() || null,
        successUrl:
          typeof window === "undefined"
            ? null
            : `${window.location.origin}/app/admin/billing?mandate=success`,
        cancelUrl:
          typeof window === "undefined"
            ? null
            : `${window.location.origin}/app/admin/billing?mandate=cancelled`,
      }),
    onSuccess: (checkout) => {
      setLastCheckout(checkout);
      queryClient.invalidateQueries({ queryKey: ["billing"] });
      toast.success("UPI AutoPay mandate checkout created.");
      const safeUrl = safeExternalHttpsUrl(checkout.provider_checkout_url);
      if (safeUrl) {
        window.location.assign(safeUrl);
      }
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not start UPI AutoPay mandate.")),
  });

  const manageMandateMutation = useMutation({
    mutationFn: (action: "pause" | "resume" | "cancel" | "sync") =>
      manageBillingUpiMandate(action),
    onSuccess: (data, action) => {
      queryClient.setQueryData(["billing", "current"], data);
      toast.success(`UPI AutoPay mandate ${action} completed.`);
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not update UPI AutoPay mandate.")),
  });

  const addOnCheckoutMutation = useMutation({
    mutationFn: () =>
      createBillingAddOnCheckout({
        addOnCode: selectedAddOn,
        quantity: Math.max(1, Number.parseInt(addOnQuantity, 10) || 1),
        successUrl:
          typeof window === "undefined"
            ? null
            : `${window.location.origin}/app/admin/billing`,
        cancelUrl:
          typeof window === "undefined"
            ? null
            : `${window.location.origin}/app/admin/billing`,
      }),
    onSuccess: (checkout) => {
      setLastCheckout(checkout);
      toast.success("Add-on checkout created.");
      const safeCheckoutUrl = safeExternalHttpsUrl(checkout.provider_checkout_url);
      if (safeCheckoutUrl) {
        window.location.assign(safeCheckoutUrl);
      }
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not start add-on checkout.")),
  });

  const payInvoiceLinkMutation = useMutation({
    mutationFn: (invoiceId: string) =>
      createSaasInvoicePaymentLink(invoiceId, { sendEmail: true }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["billing"] });
      if (res.provider_disabled) {
        toast.info("Pine Labs gateway is currently disabled in this environment.");
        return;
      }
      toast.success(
        res.emailed
          ? `Payment link generated & emailed for ${res.invoice_number}.`
          : `Payment link ready for ${res.invoice_number}.`,
      );
      const safeUrl = safeExternalHttpsUrl(res.payment_link_url);
      if (safeUrl) {
        window.location.assign(safeUrl);
      }
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not create invoice payment link.")),
  });

  const payInvoiceWithWalletMutation = useMutation({
    mutationFn: (invoiceId: string) => paySaasInvoiceWithWallet(invoiceId),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["billing"] });
      toast.success(
        res.receipt_number
          ? `Invoice ${res.invoice_number} paid from wallet (Receipt ${res.receipt_number}).`
          : `Invoice ${res.invoice_number} paid from wallet.`,
      );
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not pay invoice with wallet.")),
  });

  const resendInvoiceMutation = useMutation({
    mutationFn: (invoiceId: string) => resendSaasInvoiceEmail(invoiceId),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["billing", "invoices"] });
      toast.success(
        res.emailed
          ? `Email sent for ${res.invoice_number}.`
          : `Prepared ${res.invoice_number} email (${res.email_error ?? "check billing email"}).`,
      );
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not send invoice email.")),
  });

  const syncMutation = useMutation({
    mutationFn: (id: string) => syncBillingCheckout(id),
    onSuccess: (checkout) => {
      setLastCheckout(checkout);
      queryClient.invalidateQueries({ queryKey: ["billing"] });
      toast.success("Checkout status synced.");
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not sync checkout.")),
  });

  const cancelMutation = useMutation({
    mutationFn: cancelBillingSubscription,
    onSuccess: (data) => {
      queryClient.setQueryData(["billing", "current"], data);
      toast.success("Subscription cancellation scheduled.");
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not cancel subscription.")),
  });

  const reactivateMutation = useMutation({
    mutationFn: reactivateBillingSubscription,
    onSuccess: (data) => {
      queryClient.setQueryData(["billing", "current"], data);
      toast.success("Subscription reactivated.");
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not reactivate subscription.")),
  });

  async function runDownload(path: string, fallback: string) {
    setDownloading(path);
    try {
      await stepUp.runWithStepUp(
        async () => {
          await downloadApiFile(path, fallback);
          toast.success("Download started.");
        },
        (retryErr) => toast.error(apiErrorMessage(retryErr, "Download failed.")),
      );
    } catch (err) {
      toast.error(apiErrorMessage(err, "Download failed."));
    } finally {
      setDownloading(null);
    }
  }

  const isPending =
    currentQuery.isPending ||
    plansQuery.isPending ||
    addOnsQuery.isPending ||
    invoicesQuery.isPending ||
    ledgerQuery.isPending ||
    (Boolean(checkoutId) && checkoutQuery.isPending);

  const highlightedInvoice = useMemo(
    () =>
      payInvoiceId
        ? (invoicesQuery.data?.invoices ?? []).find((inv) => inv.id === payInvoiceId) ?? null
        : null,
    [payInvoiceId, invoicesQuery.data],
  );

  function focusElement(el: HTMLElement | null) {
    if (!el) return;
    if (typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    el.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (isPending || typeof window === "undefined") return;
    const hashId = window.location.hash.replace(/^#/, "").trim().toLowerCase();
    const sectionKey = (billingSection ?? "").trim().toLowerCase();
    const actionKey = (billingAction ?? "").trim().toLowerCase();
    const navKey = `${payInvoiceId ?? ""}|${actionKey}|${sectionKey}|${hashId}`;
    if (navKey === "|||" || handledDeepLinkRef.current === navKey) return;

    if (payInvoiceId && highlightedInvoice && directPayBannerRef.current) {
      handledDeepLinkRef.current = navKey;
      focusElement(directPayBannerRef.current);
      return;
    }
    if (actionKey === "topup" || sectionKey === "wallet" || hashId === "wallet") {
      const walletCard = document.getElementById("wallet");
      const topupInput = document.getElementById("wallet-topup-amount");
      if (walletCard) {
        handledDeepLinkRef.current = navKey;
        if (typeof walletCard.scrollIntoView === "function") {
          walletCard.scrollIntoView({ behavior: "smooth", block: "start" });
        }
        if (actionKey === "topup" && topupInput instanceof HTMLElement) {
          topupInput.focus({ preventScroll: true });
        } else {
          walletCard.focus({ preventScroll: true });
        }
      }
      return;
    }
    const targetSection = sectionKey || hashId;
    if (["mandate", "plans", "invoices", "tax"].includes(targetSection)) {
      const el = document.getElementById(targetSection);
      if (el) {
        handledDeepLinkRef.current = navKey;
        focusElement(el);
      }
    }
  }, [isPending, payInvoiceId, highlightedInvoice, billingAction, billingSection]);

  const highlightedRemainingDue = highlightedInvoice
    ? Math.max(
        0,
        highlightedInvoice.total_amount_minor -
          highlightedInvoice.amount_received_minor -
          (highlightedInvoice.tds_deducted_minor ?? 0),
      )
    : 0;
  const highlightedIsPayable =
    highlightedInvoice !== null &&
    highlightedInvoice.status !== "paid" &&
    highlightedInvoice.status !== "void";
  const highlightedInsufficientWallet = walletBalanceMinor < highlightedRemainingDue;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Billing"
        description="Plans, UPI AutoPay mandates, prepaid INR wallet, GST invoices, payment receipts, and tax filings powered by Pine Labs Online."
        actions={
          <div className="flex gap-2">
            <Button href="/app/admin/billing/usage" variant="outline">
              Usage report
            </Button>
          </div>
        }
      />

      {!canAdmin ? (
        <Card>
          <CardHeader>
            <CardTitle as="h2">Billing access required</CardTitle>
            <CardDescription>
              Ask a workspace owner or admin to manage subscription billing.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : null}

      {isPending ? (
        <BillingPageLoading />
      ) : (
        <>
          {highlightedInvoice ? (
            <div
              ref={directPayBannerRef}
              tabIndex={-1}
              className="rounded-[var(--radius-lg)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-700)]"
              data-testid={
                highlightedIsPayable
                  ? "direct-pay-invoice-banner"
                  : "direct-pay-invoice-paid-banner"
              }
            >
            <Card boxed className="border-[var(--color-brand-700)]">
              <CardHeader className="flex-row flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle as="h2">
                      {highlightedIsPayable
                        ? `Pending invoice ready to pay: ${highlightedInvoice.invoice_number}`
                        : `Invoice settled: ${highlightedInvoice.invoice_number}`}
                    </CardTitle>
                    <Badge tone={statusTone(highlightedInvoice.status)}>
                      {codeLabel(highlightedInvoice.status, INVOICE_STATUS_LABELS)}
                    </Badge>
                  </div>
                  <CardDescription>
                    {highlightedIsPayable
                      ? `Remaining due: ${formatMoneyExactMinor(highlightedRemainingDue, highlightedInvoice.currency)} (incl. GST)${highlightedInvoice.due_on ? ` · Due ${formatLegalDate(highlightedInvoice.due_on)}` : ""}. Pay directly via Pine Labs (UPI, Cards, NetBanking, Wallets) or Prepaid Wallet.`
                      : `Paid in full${highlightedInvoice.receipt_number ? ` · Receipt ${highlightedInvoice.receipt_number}` : ""}. Download your GST Tax Invoice and official Payment Receipt PDF below.`}
                  </CardDescription>
                </div>
                {highlightedIsPayable ? (
                  <CreditCard className="h-5 w-5 text-[var(--color-brand-700)]" aria-hidden />
                ) : (
                  <CheckCircle2 className="h-5 w-5 text-[var(--color-success-700)]" aria-hidden />
                )}
              </CardHeader>
              <CardContent className="flex flex-wrap items-center gap-2">
                {highlightedIsPayable ? (
                  <>
                    <Button
                      type="button"
                      disabled={!canAdmin || payInvoiceLinkMutation.isPending}
                      onClick={() => payInvoiceLinkMutation.mutate(highlightedInvoice.id)}
                      data-testid="direct-pay-invoice-online"
                    >
                      <ExternalLink className="h-4 w-4" aria-hidden />
                      Pay Online Now (Pine Labs)
                    </Button>
                    {canAdmin ? (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={
                          payInvoiceWithWalletMutation.isPending ||
                          highlightedRemainingDue <= 0 ||
                          highlightedInsufficientWallet
                        }
                        title={
                          highlightedInsufficientWallet
                            ? `Wallet balance (${formatMoneyExactMinor(walletBalanceMinor, highlightedInvoice.currency)}) is lower than remaining due (${formatMoneyExactMinor(highlightedRemainingDue, highlightedInvoice.currency)}). Load wallet first.`
                            : "Pay this invoice using your prepaid INR wallet"
                        }
                        onClick={() => payInvoiceWithWalletMutation.mutate(highlightedInvoice.id)}
                        data-testid="direct-pay-invoice-wallet"
                      >
                        <Wallet className="h-4 w-4" aria-hidden />
                        Pay with Prepaid Wallet
                      </Button>
                    ) : null}
                  </>
                ) : (
                  <Button
                    type="button"
                    disabled={
                      !canAdmin ||
                      downloading ===
                        `/api/billing/invoices/${encodeURIComponent(highlightedInvoice.id)}/receipt`
                    }
                    onClick={() =>
                      runDownload(
                        `/api/billing/invoices/${encodeURIComponent(highlightedInvoice.id)}/receipt`,
                        `caseops-receipt-${highlightedInvoice.receipt_number || highlightedInvoice.id}.pdf`,
                      )
                    }
                    data-testid="direct-pay-invoice-receipt"
                  >
                    <Receipt className="h-4 w-4" aria-hidden />
                    Download Receipt PDF
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    setViewingInvoice({
                      id: highlightedInvoice.id,
                      invoice_number: highlightedInvoice.invoice_number,
                    })
                  }
                  data-testid="direct-pay-invoice-view"
                >
                  <Eye className="h-4 w-4" aria-hidden />
                  View Invoice PDF
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => focusElement(document.getElementById("invoices"))}
                >
                  Jump to Invoices
                </Button>
              </CardContent>
            </Card>
            </div>
          ) : null}

          {current ? (
        <div className="grid gap-6 xl:grid-cols-[0.95fr_1.05fr]">
          <Card
            id="mandate"
            tabIndex={-1}
            className="focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-700)]"
          >
            <CardHeader className="flex-row items-start justify-between gap-4">
              <div>
                <CardTitle as="h2">Current plan &amp; UPI AutoPay</CardTitle>
                <CardDescription>
                  Tenant-scoped billing account, recurring UPI mandate, and entitlement state.
                </CardDescription>
              </div>
              <CreditCard className="h-5 w-5 text-[var(--color-brand-700)]" aria-hidden />
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={statusTone(current.subscription?.status ?? "none")}>
                  {enumLabel(current.subscription?.status) || "No subscription"}
                </Badge>
                <span className="text-sm font-medium text-[var(--color-ink)]">
                  {current.subscription?.plan_name ?? "No active plan"}
                </span>
                <span className="text-sm text-[var(--color-mute)]">
                  {current.subscription?.billing_interval ?? ""}
                </span>
                {mandateStatus && mandateStatus !== "none" ? (
                  <Badge tone={statusTone(mandateStatus)} data-testid="upi-mandate-status-badge">
                    UPI AutoPay: {enumLabel(mandateStatus)}
                  </Badge>
                ) : null}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-3">
                  <div className="text-xs text-[var(--color-mute)]">Billing email</div>
                  <div className="text-sm font-medium text-[var(--color-ink)]">
                    {current.billing_account?.billing_email ?? "Not configured"}
                  </div>
                </div>
                <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-3">
                  <div className="text-xs text-[var(--color-mute)]">Provider state</div>
                  <div className="text-sm font-medium text-[var(--color-ink)]">
                    {String(current.payment_provider.mode ?? "disabled")}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {current.subscription?.cancel_at_period_end ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!canAdmin || reactivateMutation.isPending}
                    onClick={() => reactivateMutation.mutate()}
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden />
                    Reactivate
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!canAdmin || cancelMutation.isPending || !current.subscription}
                    onClick={() => cancelMutation.mutate()}
                  >
                    <XCircle className="h-4 w-4" aria-hidden />
                    Cancel at period end
                  </Button>
                )}
                {mandateStatus === "active" ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!canAdmin || manageMandateMutation.isPending}
                    onClick={() => manageMandateMutation.mutate("pause")}
                  >
                    <PauseCircle className="h-4 w-4" aria-hidden />
                    Pause UPI mandate
                  </Button>
                ) : null}
                {mandateStatus === "paused" ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!canAdmin || manageMandateMutation.isPending}
                    onClick={() => manageMandateMutation.mutate("resume")}
                  >
                    <PlayCircle className="h-4 w-4" aria-hidden />
                    Resume UPI mandate
                  </Button>
                ) : null}
                {mandateStatus && mandateStatus !== "none" && mandateStatus !== "cancelled" ? (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!canAdmin || manageMandateMutation.isPending}
                      onClick={() => manageMandateMutation.mutate("sync")}
                    >
                      <RefreshCw className="h-4 w-4" aria-hidden />
                      Sync mandate
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!canAdmin || manageMandateMutation.isPending}
                      onClick={() => manageMandateMutation.mutate("cancel")}
                    >
                      <XCircle className="h-4 w-4" aria-hidden />
                      Cancel mandate
                    </Button>
                  </>
                ) : null}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle as="h2">Usage summary</CardTitle>
              <CardDescription>
                Top-up credits and prepaid INR wallet balance are tracked alongside included monthly quotas.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-3 md:grid-cols-2">
                {usageMetrics(current.usage).map((metric) => (
                  <Metric key={metric.label} {...metric} />
                ))}
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-3 text-sm text-[var(--color-ink-2)]">
                <span>
                  Top-up credits available:{" "}
                  <span className="font-semibold">{current.usage.topup_credits_available}</span>
                </span>
                <span>
                  Prepaid wallet:{" "}
                  <span className="font-semibold">
                    {formatMoneyExactMinor(walletBalanceMinor, "INR")}
                  </span>
                </span>
              </div>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {lastCheckout ? (
        <Card>
          <CardHeader className="flex-row items-start justify-between gap-4">
            <div>
              <CardTitle as="h2">Checkout status</CardTitle>
              <CardDescription>{checkoutMessage(lastCheckout)}</CardDescription>
            </div>
            {["paid", "completed"].includes(lastCheckout.status) ? (
              <CheckCircle2 className="h-5 w-5 text-[var(--color-success-700)]" aria-hidden />
            ) : (
              <RefreshCw className="h-5 w-5 text-[var(--color-brand-700)]" aria-hidden />
            )}
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm text-[var(--color-ink-2)]">
              <span className="font-medium">{lastCheckout.id}</span> -{" "}
              {formatMoneyExactMinor(lastCheckout.total_amount_minor, lastCheckout.currency)} -{" "}
              {enumLabel(lastCheckout.status)}
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={!canAdmin || syncMutation.isPending}
              onClick={() => syncMutation.mutate(lastCheckout.id)}
            >
              <RefreshCw className="h-4 w-4" aria-hidden />
              Sync backend status
            </Button>
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[1.2fr_0.8fr]">
        <Card
          id="plans"
          tabIndex={-1}
          className="focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-700)]"
        >
          <CardHeader>
            <CardTitle as="h2">Change plan (Cards, UPI &amp; UPI AutoPay Mandate)</CardTitle>
            <CardDescription>
              Pay once via Pine Labs Hosted Checkout (Cards, UPI, NetBanking, Wallets) or set up
              automated monthly billing via UPI AutoPay mandate.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 md:grid-cols-3">
              {visiblePlans.map((plan) => {
                const price = planPrice(plan, interval);
                const active = currentPlan === plan.plan_code;
                return (
                  <button
                    key={plan.plan_code}
                    type="button"
                    onClick={() => setSelectedPlan(plan.plan_code)}
                    className={
                      selectedPlan === plan.plan_code
                        ? "rounded-lg border border-[var(--color-ink)] bg-[var(--color-ink)] p-4 text-left text-white"
                        : "rounded-lg border border-[var(--color-line)] bg-white p-4 text-left hover:bg-[var(--color-bg-2)]"
                    }
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{plan.display_name}</span>
                      {active ? <Badge tone="success">Current</Badge> : null}
                    </div>
                    <div className="mt-2 text-sm opacity-80">
                      {formatMoneyMinor(price?.amount_minor, price?.currency ?? "INR")} / {interval}
                    </div>
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="billing-interval">Interval</Label>
                <select
                  id="billing-interval"
                  className="rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm"
                  value={interval}
                  onChange={(e) => setInterval(e.target.value as "month" | "year")}
                >
                  <option value="month">Monthly</option>
                  <option value="year">Annual</option>
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="billing-coupon">Coupon code (optional)</Label>
                <Input
                  id="billing-coupon"
                  className="w-40"
                  placeholder="PROMO20"
                  value={couponCode}
                  onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                />
              </div>
              <Button
                type="button"
                disabled={!canAdmin || planCheckoutMutation.isPending}
                onClick={() => planCheckoutMutation.mutate()}
              >
                <ShoppingCart className="h-4 w-4" aria-hidden />
                Start checkout
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={!canAdmin || upiMandateMutation.isPending}
                onClick={() => upiMandateMutation.mutate()}
                data-testid="subscribe-upi-mandate-button"
              >
                <Repeat className="h-4 w-4" aria-hidden />
                Subscribe via UPI AutoPay
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle as="h2">Add-ons and credits</CardTitle>
            <CardDescription>
              AI credit packs are one-time top-ups; case, user, storage, and API packs recur.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                addOnCheckoutMutation.mutate();
              }}
            >
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="billing-addon">Add-on</Label>
                <select
                  id="billing-addon"
                  className="rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm"
                  value={selectedAddOn}
                  onChange={(e) => setSelectedAddOn(e.target.value)}
                >
                  {addOns.map((addOn) => {
                    const price = addOn.prices[0];
                    return (
                      <option key={addOn.plan_code} value={addOn.plan_code}>
                        {addOn.display_name} -{" "}
                        {formatMoneyMinor(price?.amount_minor, price?.currency ?? "INR")}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="billing-addon-quantity">Quantity</Label>
                <Input
                  id="billing-addon-quantity"
                  type="number"
                  min={1}
                  max={1000}
                  value={addOnQuantity}
                  onChange={(e) => setAddOnQuantity(e.target.value)}
                />
              </div>
              <Button type="submit" disabled={!canAdmin || addOnCheckoutMutation.isPending}>
                <ShoppingCart className="h-4 w-4" aria-hidden />
                Buy credits/capacity
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <WalletAndPassbookPanel canAdmin={canAdmin} onCheckoutCreated={setLastCheckout} />

      <Card
        id="invoices"
        tabIndex={-1}
        className="focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-700)]"
      >
        <CardHeader className="flex-row flex-wrap items-start justify-between gap-4">
          <div>
            <CardTitle as="h2">Invoices, Receipts and downloads</CardTitle>
            <CardDescription>
              Pay pending invoices online via Pine Labs Payment Link or prepaid wallet, download GST
              Tax Invoices and official Payment Receipts, and export reports for tax filings.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={!canAdmin || downloading === "/api/billing/statement"}
              onClick={() => runDownload("/api/billing/statement", "caseops-billing-statement.csv")}
            >
              <Download className="h-4 w-4" aria-hidden />
              Statement CSV
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!canAdmin || downloading === "/api/billing/statement?format=pdf"}
              onClick={() =>
                runDownload("/api/billing/statement?format=pdf", "caseops-billing-statement.pdf")
              }
            >
              <Download className="h-4 w-4" aria-hidden />
              Statement PDF
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!canAdmin || downloading === "/api/billing/payments/export"}
              onClick={() => runDownload("/api/billing/payments/export", "caseops-payments.csv")}
            >
              <Download className="h-4 w-4" aria-hidden />
              Payment export
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!canAdmin || downloading === "/api/billing/credit-ledger/export"}
              onClick={() =>
                runDownload("/api/billing/credit-ledger/export", "caseops-credit-ledger.csv")
              }
            >
              <Download className="h-4 w-4" aria-hidden />
              Credit ledger export
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {invoicesQuery.isError ? (
            <QueryErrorState
              error={invoicesQuery.error}
              title="Could not load invoices"
              onRetry={() => invoicesQuery.refetch()}
            />
          ) : invoicesQuery.isSuccess ? (
            <div className="@container overflow-x-auto" data-testid="saas-invoices-table">
            <table className="min-w-full text-left text-sm @max-[40rem]:stacked-table">
              <thead className="border-b border-[var(--color-line)] text-xs text-[var(--color-mute)]">
                <tr>
                  <th className="py-2 pr-4">Invoice / Receipt</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Total (Incl. GST)</th>
                  <th className="py-2 pr-4">Issued</th>
                  <th className="py-2 pr-4">Actions</th>
                </tr>
              </thead>
              <tbody>
                {(invoicesQuery.data?.invoices ?? []).map((invoice) => {
                  const isPaid = invoice.status === "paid";
                  const isPayable = invoice.status !== "paid" && invoice.status !== "void";
                  const isDeepLinked = payInvoiceId === invoice.id;
                  const remainingDue = Math.max(
                    0,
                    invoice.total_amount_minor -
                      invoice.amount_received_minor -
                      (invoice.tds_deducted_minor ?? 0),
                  );
                  const insufficientWallet = walletBalanceMinor < remainingDue;
                  const invoicePdfPath = `/api/billing/invoices/${encodeURIComponent(invoice.id)}/download`;
                  const receiptPdfPath = `/api/billing/invoices/${encodeURIComponent(invoice.id)}/receipt`;
                  const invoiceJsonPath = `/api/billing/invoices/${encodeURIComponent(invoice.id)}/download?format=json`;
                  return (
                  <tr
                    key={invoice.id}
                    data-highlighted-invoice={isDeepLinked ? "true" : undefined}
                    className={
                      isDeepLinked
                        ? "border-b border-[var(--color-brand-700)] bg-[var(--color-bg-2)]"
                        : "border-b border-[var(--color-line-2)]"
                    }
                  >
                    <td data-label="Invoice" className="py-3 pr-4">
                      <div className="font-medium">{invoice.invoice_number}</div>
                      {invoice.receipt_number ? (
                        <div className="text-xs text-[var(--color-mute)]">
                          Receipt: {invoice.receipt_number}
                        </div>
                      ) : null}
                    </td>
                    <td data-label="Status" className="py-3 pr-4">
                      <Badge tone={statusTone(invoice.status)}>
                        {codeLabel(invoice.status, INVOICE_STATUS_LABELS)}
                      </Badge>
                    </td>
                    <td data-label="Total" className="py-3 pr-4">
                      <div>{formatMoneyExactMinor(invoice.total_amount_minor, invoice.currency)}</div>
                      {invoice.tax_amount_minor > 0 ? (
                        <div className="text-xs text-[var(--color-mute)]">
                          incl. {formatMoneyExactMinor(invoice.tax_amount_minor, invoice.currency)} GST
                        </div>
                      ) : null}
                    </td>
                    <td data-label="Issued" className="py-3 pr-4">{invoice.issued_on ? formatLegalDate(invoice.issued_on) : "-"}</td>
                    <td data-label="Actions" className="py-3 pr-4">
                      <div className="flex flex-wrap gap-2">
                      {isPayable ? (
                        <Button
                          type="button"
                          size="sm"
                          disabled={!canAdmin || payInvoiceLinkMutation.isPending}
                          onClick={() => payInvoiceLinkMutation.mutate(invoice.id)}
                          data-testid={`saas-invoice-pay-${invoice.id}`}
                        >
                          <ExternalLink className="h-4 w-4" aria-hidden />
                          Pay Now
                        </Button>
                      ) : null}
                      {isPayable && canAdmin ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={
                            payInvoiceWithWalletMutation.isPending ||
                            remainingDue <= 0 ||
                            insufficientWallet
                          }
                          title={
                            insufficientWallet
                              ? `Wallet balance (${formatMoneyExactMinor(walletBalanceMinor, invoice.currency)}) is lower than remaining due (${formatMoneyExactMinor(remainingDue, invoice.currency)}). Load wallet first.`
                              : "Pay this invoice using your prepaid INR wallet"
                          }
                          onClick={() => payInvoiceWithWalletMutation.mutate(invoice.id)}
                          data-testid={`saas-invoice-pay-wallet-${invoice.id}`}
                        >
                          <Wallet className="h-4 w-4" aria-hidden />
                          Pay with Wallet
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setViewingInvoice({ id: invoice.id, invoice_number: invoice.invoice_number })}
                        data-testid={`saas-invoice-view-${invoice.id}`}
                        aria-label={`View invoice ${invoice.invoice_number}`}
                      >
                        <Eye className="h-4 w-4" aria-hidden />
                        View
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!canAdmin || downloading === invoicePdfPath}
                        onClick={() =>
                          runDownload(invoicePdfPath, `caseops-invoice-${invoice.id}.pdf`)
                        }
                      >
                        <Download className="h-4 w-4" aria-hidden />
                        Invoice
                      </Button>
                      {isPaid || invoice.amount_received_minor > 0 ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={!canAdmin || downloading === receiptPdfPath}
                          onClick={() =>
                            runDownload(
                              receiptPdfPath,
                              `caseops-receipt-${invoice.receipt_number || invoice.id}.pdf`,
                            )
                          }
                          data-testid={`saas-invoice-receipt-${invoice.id}`}
                        >
                          <Receipt className="h-4 w-4" aria-hidden />
                          Receipt
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!canAdmin || downloading === invoiceJsonPath}
                        onClick={() =>
                          runDownload(invoiceJsonPath, `caseops-invoice-${invoice.id}.json`)
                        }
                      >
                        <Download className="h-4 w-4" aria-hidden />
                        JSON
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!canAdmin || resendInvoiceMutation.isPending}
                        onClick={() => resendInvoiceMutation.mutate(invoice.id)}
                        data-testid={`saas-invoice-resend-${invoice.id}`}
                      >
                        <Mail className="h-4 w-4" aria-hidden />
                        {isPaid ? "Email Receipt" : "Email Link"}
                      </Button>
                      </div>
                    </td>
                  </tr>
                  );
                })}
                {(invoicesQuery.data?.invoices ?? []).length === 0 ? (
                  <tr>
                    <td className="py-4 text-[var(--color-mute)]" colSpan={5}>
                      No SaaS invoices yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <PdfPreviewDialog
        open={viewingInvoice !== null}
        onOpenChange={(open) => {
          if (!open) setViewingInvoice(null);
        }}
        title={viewingInvoice ? `Invoice ${viewingInvoice.invoice_number}` : "Invoice"}
        description="Preview of the CaseOps invoice. Download saves this exact document."
        source={
          viewingInvoice ? `/api/billing/invoices/${encodeURIComponent(viewingInvoice.id)}/download` : null
        }
        fallbackFileName={viewingInvoice ? `caseops-invoice-${viewingInvoice.id}.pdf` : "caseops-invoice.pdf"}
        testId="saas-invoice-view-dialog"
      />

      <BillingPaymentsAndTaxPanel canAdmin={canAdmin} account={current?.billing_account ?? null} />

      <Card>
        <CardHeader>
          <CardTitle as="h2">Recent credit ledger</CardTitle>
          <CardDescription>
            Tenant-visible credit grants, timestamped usage deductions with narration, refunds, and expiry.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {ledgerQuery.isError ? (
            <QueryErrorState
              error={ledgerQuery.error}
              title="Could not load credit activity"
              onRetry={() => ledgerQuery.refetch()}
            />
          ) : ledgerQuery.isSuccess ? (
            // The API returns the latest 500 entries (saas_billing.credit_ledger).
            <CappedList
              items={ledgerQuery.data.rows}
              cap={8}
              noun="entries"
              serverLimit={500}
              testId="credit-ledger-cap"
              className="mt-2"
            >
              {(visibleRows) => (
            <div className="overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="border-b border-[var(--color-line)] text-xs text-[var(--color-mute)]">
                <tr>
                  <th className="py-2 pr-4">Date &amp; Time</th>
                  <th className="py-2 pr-4">Bucket</th>
                  <th className="py-2 pr-4">Event &amp; Usage Narration</th>
                  <th className="py-2 pr-4">Delta</th>
                  <th className="py-2 pr-4">Balance</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => (
                  <tr key={row.id} className="border-b border-[var(--color-line-2)]">
                    <td className="py-3 pr-4 whitespace-nowrap">{formatLegalDateTime(row.created_at)}</td>
                    <td className="py-3 pr-4">{row.credit_bucket}</td>
                    <td className="py-3 pr-4">
                      <div className="font-medium">{enumLabel(row.event_type)}</div>
                      {row.reason ? (
                        <div className="text-xs text-[var(--color-mute)]">{row.reason}</div>
                      ) : null}
                    </td>
                    <td className="py-3 pr-4">{row.delta}</td>
                    <td className="py-3 pr-4">{row.balance_after}</td>
                  </tr>
                ))}
                {ledgerQuery.data.rows.length === 0 ? (
                  <tr>
                    <td className="py-4 text-[var(--color-mute)]" colSpan={5}>
                      No credit activity yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
            </div>
              )}
            </CappedList>
          ) : null}
        </CardContent>
      </Card>
        </>
      )}

      <BillingStepUpModal {...stepUp.modalProps} />
    </div>
  );
}
