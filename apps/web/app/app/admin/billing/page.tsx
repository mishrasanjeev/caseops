"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  CreditCard,
  Download,
  Eye,
  RefreshCw,
  RotateCcw,
  ShoppingCart,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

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
import {
  cancelBillingSubscription,
  createBillingAddOnCheckout,
  createBillingCheckout,
  downloadApiFile,
  fetchBillingAddOns,
  fetchBillingCheckout,
  fetchBillingCreditLedger,
  fetchBillingInvoices,
  fetchBillingPlans,
  fetchCurrentBilling,
  reactivateBillingSubscription,
  syncBillingCheckout,
} from "@/lib/api/endpoints";
import type {
  BillingCheckoutResponse,
  BillingPlanRecord,
  BillingUsageSnapshot,
} from "@/lib/api/schemas";
import {
  IP_WORKSPACE_ADD_ON,
  addOnAvailability,
  addOnAvailableOn,
  formatBytes,
  formatLimit,
  formatMoneyMinor,
  ratioPercent,
} from "@/lib/billing-format";
import { useCapability } from "@/lib/capabilities";

function statusTone(status: string): "neutral" | "brand" | "success" | "warning" {
  if (["active", "paid", "manual_active", "completed", "succeeded"].includes(status)) {
    return "success";
  }
  if (["trialing", "pending", "requires_provider_action"].includes(status)) return "warning";
  if (["cancelled", "failed", "provider_disabled", "suspended"].includes(status)) return "neutral";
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
    return "Payment verified by backend. Subscription or credits are active.";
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
  const searchParams = useSearchParams();
  const checkoutId = searchParams.get("checkout_session") ?? searchParams.get("session_id");
  const [lastCheckout, setLastCheckout] = useState<BillingCheckoutResponse | null>(null);
  const [selectedPlan, setSelectedPlan] = useState("solo_pro");
  const [interval, setInterval] = useState<"month" | "year">("month");
  const [selectedAddOn, setSelectedAddOn] = useState("addon_ai_250");
  const [addOnQuantity, setAddOnQuantity] = useState("1");
  const [ipInterval, setIpInterval] = useState<"month" | "year">("year");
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

  const visiblePlans = useMemo(
    () => (plansQuery.data?.plans ?? []).filter((plan) => !plan.plan_code.includes("enterprise")),
    [plansQuery.data],
  );
  const allAddOns = addOnsQuery.data?.add_ons ?? [];
  // The IP workspace add-on has its own panel; the pack picker lists the rest.
  const addOns = allAddOns.filter((addOn) => addOn.plan_code !== IP_WORKSPACE_ADD_ON);
  const ipAddOn = allAddOns.find((addOn) => addOn.plan_code === IP_WORKSPACE_ADD_ON) ?? null;
  const current = currentQuery.data;
  const currentPlan = current?.subscription?.plan_code ?? "none";
  const ipActive = current?.entitlements.ip_workspace === true;
  const ipAvailable = ipAddOn ? addOnAvailableOn(ipAddOn, current?.subscription?.segment) : false;

  const planCheckoutMutation = useMutation({
    mutationFn: () =>
      createBillingCheckout({
        planCode: selectedPlan,
        interval,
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
      if (checkout.provider_checkout_url) {
        window.location.assign(checkout.provider_checkout_url);
      }
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not start checkout.")),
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
      if (checkout.provider_checkout_url) {
        window.location.assign(checkout.provider_checkout_url);
      }
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not start add-on checkout.")),
  });

  const ipCheckoutMutation = useMutation({
    mutationFn: () =>
      createBillingAddOnCheckout({
        addOnCode: IP_WORKSPACE_ADD_ON,
        interval: ipInterval,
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
      toast.success("IP workspace checkout created.");
      if (checkout.provider_checkout_url) {
        window.location.assign(checkout.provider_checkout_url);
      }
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not start IP workspace checkout.")),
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
      await downloadApiFile(path, fallback);
      toast.success("Download started.");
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

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Workspace billing"
        title="Plan, usage, invoices, and credits"
        description="Payment status changes only after backend verification or a verified Pine Labs webhook."
        actions={
          <div className="flex gap-2">
            <Button href="/app/admin/billing/usage" variant="outline">
              Usage report
            </Button>
            <Button href="/pricing" variant="outline">
              Public pricing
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
          {current ? (
        <div className="grid gap-6 xl:grid-cols-[0.95fr_1.05fr]">
          <Card>
            <CardHeader className="flex-row items-start justify-between gap-4">
              <div>
                <CardTitle as="h2">Current plan</CardTitle>
                <CardDescription>
                  Tenant-scoped billing account and entitlement state.
                </CardDescription>
              </div>
              <CreditCard className="h-5 w-5 text-[var(--color-brand-700)]" aria-hidden />
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={statusTone(current.subscription?.status ?? "none")}>
                  {current.subscription?.status ?? "No subscription"}
                </Badge>
                <span className="text-sm font-medium text-[var(--color-ink)]">
                  {current.subscription?.plan_name ?? "No active plan"}
                </span>
                <span className="text-sm text-[var(--color-mute)]">
                  {current.subscription?.billing_interval ?? ""}
                </span>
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
                    disabled={reactivateMutation.isPending}
                    onClick={() => reactivateMutation.mutate()}
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden />
                    Reactivate
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={cancelMutation.isPending || !current.subscription}
                    onClick={() => cancelMutation.mutate()}
                  >
                    <XCircle className="h-4 w-4" aria-hidden />
                    Cancel at period end
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle as="h2">Usage summary</CardTitle>
              <CardDescription>
                Top-up credits are shown separately from included monthly credits.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid gap-3 md:grid-cols-2">
                {usageMetrics(current.usage).map((metric) => (
                  <Metric key={metric.label} {...metric} />
                ))}
              </div>
              <div className="mt-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-3 text-sm text-[var(--color-ink-2)]">
                Top-up credits available:{" "}
                <span className="font-semibold">{current.usage.topup_credits_available}</span>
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
              <CheckCircle2 className="h-5 w-5 text-green-700" aria-hidden />
            ) : (
              <RefreshCw className="h-5 w-5 text-[var(--color-brand-700)]" aria-hidden />
            )}
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm text-[var(--color-ink-2)]">
              <span className="font-medium">{lastCheckout.id}</span> -{" "}
              {formatMoneyMinor(lastCheckout.total_amount_minor, lastCheckout.currency)} -{" "}
              {lastCheckout.status}
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={syncMutation.isPending}
              onClick={() => syncMutation.mutate(lastCheckout.id)}
            >
              <RefreshCw className="h-4 w-4" aria-hidden />
              Sync backend status
            </Button>
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[1.2fr_0.8fr]">
        <Card>
          <CardHeader>
            <CardTitle as="h2">Change plan</CardTitle>
            <CardDescription>
              Checkout creates a backend order first; redirects are provisional.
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
              <Button
                type="button"
                disabled={!canAdmin || planCheckoutMutation.isPending}
                onClick={() => planCheckoutMutation.mutate()}
              >
                <ShoppingCart className="h-4 w-4" aria-hidden />
                Start checkout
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

      {ipAddOn ? (
        <Card data-testid="ip-workspace-addon">
          <CardHeader className="flex-row items-start justify-between gap-4">
            <div>
              <CardTitle as="h2">{ipAddOn.display_name} add-on</CardTitle>
              <CardDescription>{ipAddOn.description}</CardDescription>
            </div>
            <Badge tone={ipActive ? "success" : "neutral"}>
              {ipActive ? "Active" : "Not included"}
            </Badge>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              {(["month", "year"] as const).map((term) => {
                const price = planPrice(ipAddOn, term);
                return (
                  <div key={term}>
                    <dt className="text-xs text-[var(--color-mute)]">
                      {term === "month" ? "Monthly" : "Annual"}
                    </dt>
                    <dd className="font-medium tabular-nums text-[var(--color-ink)]">
                      {formatMoneyMinor(price?.amount_minor, price?.currency ?? "INR")} + GST
                    </dd>
                  </div>
                );
              })}
              <div>
                <dt className="text-xs text-[var(--color-mute)]">Available on</dt>
                <dd className="font-medium text-[var(--color-ink)]">{addOnAvailability(ipAddOn)}</dd>
              </div>
            </dl>
            {ipActive ? (
              <p className="text-sm text-[var(--color-ink-2)]">
                The IP workspace is included in this workspace.
              </p>
            ) : ipAvailable ? (
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="ip-addon-interval">Billing</Label>
                  <select
                    id="ip-addon-interval"
                    className="rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm"
                    value={ipInterval}
                    onChange={(e) => setIpInterval(e.target.value as "month" | "year")}
                  >
                    <option value="year">Annual</option>
                    <option value="month">Monthly</option>
                  </select>
                </div>
                <Button
                  type="button"
                  disabled={!canAdmin || ipCheckoutMutation.isPending}
                  onClick={() => ipCheckoutMutation.mutate()}
                >
                  <ShoppingCart className="h-4 w-4" aria-hidden />
                  Add IP workspace
                </Button>
                <p className="basis-full text-sm text-[var(--color-mute)]">
                  Where online payment is not open, request it from{" "}
                  <Link href="/pricing#pricing-request" className="underline">public pricing</Link>{" "}
                  and the CaseOps team activates it by invoice.
                </p>
              </div>
            ) : (
              <p className="text-sm text-[var(--color-ink-2)]">
                Not available on the {current?.subscription?.plan_name ?? "current"} plan.
              </p>
            )}
          </CardContent>
        </Card>
      ) : null}

          <Card>
        <CardHeader className="flex-row items-start justify-between gap-4">
          <div>
            <CardTitle as="h2">Invoices and downloads</CardTitle>
            <CardDescription>
              Downloads are tenant-scoped and audited by the API.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={downloading === "/api/billing/statement"}
              onClick={() => runDownload("/api/billing/statement", "caseops-billing-statement.csv")}
            >
              <Download className="h-4 w-4" aria-hidden />
              Statement CSV
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={downloading === "/api/billing/statement?format=pdf"}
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
              onClick={() => runDownload("/api/billing/payments/export", "caseops-payments.csv")}
            >
              <Download className="h-4 w-4" aria-hidden />
              Payment export
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => runDownload("/api/billing/credit-ledger/export", "caseops-credit-ledger.csv")}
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
              <thead className="border-b border-[var(--color-line)] text-xs uppercase text-[var(--color-mute)]">
                <tr>
                  <th className="py-2 pr-4">Invoice</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Total</th>
                  <th className="py-2 pr-4">Issued</th>
                  <th className="py-2 pr-4">Actions</th>
                </tr>
              </thead>
              <tbody>
                {(invoicesQuery.data?.invoices ?? []).map((invoice) => (
                  <tr key={invoice.id} className="border-b border-[var(--color-line-2)]">
                    <td data-label="Invoice" className="py-3 pr-4 font-medium">{invoice.invoice_number}</td>
                    <td data-label="Status" className="py-3 pr-4">{invoice.status}</td>
                    <td data-label="Total" className="py-3 pr-4">
                      {formatMoneyMinor(invoice.total_amount_minor, invoice.currency)}
                    </td>
                    <td data-label="Issued" className="py-3 pr-4">{invoice.issued_on ?? "-"}</td>
                    <td data-label="Actions" className="py-3 pr-4">
                      <div className="flex flex-wrap gap-2">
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
                        onClick={() =>
                          runDownload(
                            `/api/billing/invoices/${encodeURIComponent(invoice.id)}/download`,
                            `caseops-invoice-${invoice.id}.pdf`,
                          )
                        }
                      >
                        <Download className="h-4 w-4" aria-hidden />
                        Invoice
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          runDownload(
                            `/api/billing/invoices/${encodeURIComponent(invoice.id)}/download?format=json`,
                            `caseops-invoice-${invoice.id}.json`,
                          )
                        }
                      >
                        <Download className="h-4 w-4" aria-hidden />
                        JSON
                      </Button>
                      </div>
                    </td>
                  </tr>
                ))}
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

      <Card>
        <CardHeader>
          <CardTitle as="h2">Recent credit ledger</CardTitle>
          <CardDescription>Tenant-visible credit grants, debits, refunds, and expiry.</CardDescription>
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
              <thead className="border-b border-[var(--color-line)] text-xs uppercase text-[var(--color-mute)]">
                <tr>
                  <th className="py-2 pr-4">Date</th>
                  <th className="py-2 pr-4">Bucket</th>
                  <th className="py-2 pr-4">Event</th>
                  <th className="py-2 pr-4">Delta</th>
                  <th className="py-2 pr-4">Balance</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => (
                  <tr key={row.id} className="border-b border-[var(--color-line-2)]">
                    <td className="py-3 pr-4">{new Date(row.created_at).toLocaleDateString()}</td>
                    <td className="py-3 pr-4">{row.credit_bucket}</td>
                    <td className="py-3 pr-4">{row.event_type}</td>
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
    </div>
  );
}
