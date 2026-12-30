import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AppState,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
} from "react-native";
import * as WebBrowser from "expo-web-browser";
import {
  ActionChip,
  ConfirmSheet,
  CounterStrip,
  FocusedInput,
  InlineBanner,
  RegisterHeader,
  SearchBar,
  SectionRule,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  useDebouncedValue,
  useToast,
} from "../../components/BoundRegister";
import { Empty } from "../../components/Content";
import {
  MfaStepUpSheet,
  type MfaStepUpMethod,
} from "../../components/MfaStepUpSheet";
import { colors, fonts, radii, styles, target } from "../../components/theme";
import {
  computeWalletTopupBreakdown,
  formatInrMinor,
  hasManageableMandate,
  invoiceRemainingDueMinor,
  isInAppCheckoutAllowedForPlatform,
  normalizeSafeCheckoutRedirectUrl,
  validateWalletTopupMinor,
  type MobileBillingInvoice,
  type MobileBillingMode,
  type MobileBillingPlan,
  type MobileBillingRepository,
} from "../../domain/billing";
import {
  completeMfaStepUp,
  extractMfaStepUpPurpose,
} from "../../domain/mfa-step-up";
import {
  mutationFailureMessage,
  type AuthorizedRequest,
} from "../../domain/repository";
import { openPrivateExportFile } from "../../files/private-export";
import type { RequestBytes } from "../../viewer/contracts";
import { useResource } from "../useResource";

const WALLET_PRESETS_RUPEES = [500, 1000, 2500, 5000] as const;

const BILLING_MODE_OPTIONS: ReadonlyArray<{
  value: MobileBillingMode;
  label: string;
}> = [
  { value: "subscription", label: "Subscription" },
  { value: "prepaid_wallet", label: "Prepaid Wallet" },
  { value: "hybrid", label: "Hybrid" },
];

const PASSBOOK_DIRECTION_OPTIONS: ReadonlyArray<{
  value: "" | "credit" | "debit";
  label: string;
  testID: string;
}> = [
  { value: "", label: "All", testID: "mobile-passbook-dir-all" },
  { value: "credit", label: "Credits", testID: "mobile-passbook-dir-credit" },
  { value: "debit", label: "Debits", testID: "mobile-passbook-dir-debit" },
];

type PendingConfirmAction =
  | { kind: "sub-cancel" }
  | { kind: "mandate-cancel" }
  | { kind: "wallet-pay"; invoice: MobileBillingInvoice; amountMinor: number };

type PendingPdfDownload = {
  invoiceId: string;
  label: string;
  kind: "invoice" | "receipt";
};

export function BillingCheckoutScreen({
  repo,
  request,
  capabilities,
  requestBytes,
  initialCheckoutSessionId,
  initialReturnStatus,
}: {
  repo: MobileBillingRepository;
  request?: AuthorizedRequest;
  capabilities?: string[];
  requestBytes?: RequestBytes;
  initialCheckoutSessionId?: string;
  initialReturnStatus?: string;
}) {
  const isAndroidCheckoutAllowed =
    isInAppCheckoutAllowedForPlatform(Platform.OS) && repo.checkoutAllowed;
  const hasBillingAdmin = Boolean(capabilities?.includes("workspace:admin"));

  // Strict Apple App Store Guideline 3.1.1 compliance:
  // On iOS, mount zero billing hooks, emit zero network calls, and render zero
  // checkout, wallet load, mandate, payment link, or external purchase UI.
  if (!isAndroidCheckoutAllowed) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <RegisterHeader
          testID="billing-ios-unavailable"
          eyebrow="Workspace"
          title="Billing"
          subtitle="Unavailable in this app"
        />
        <SurfaceCard>
          <Text style={styles.body}>
            Billing controls are not available in the iOS app.
          </Text>
        </SurfaceCard>
      </ScrollView>
    );
  }

  if (!hasBillingAdmin) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <RegisterHeader
          testID="billing-no-permission"
          eyebrow="Workspace"
          title="Billing & wallet"
          subtitle="Administrator access required"
        />
        <SurfaceCard>
          <Text style={styles.body}>
            Only workspace administrators can manage subscriptions, wallet
            top-ups, and invoices.
          </Text>
        </SurfaceCard>
      </ScrollView>
    );
  }

  return (
    <AndroidBillingCheckoutContent
      repo={repo}
      request={request}
      requestBytes={requestBytes}
      initialCheckoutSessionId={initialCheckoutSessionId}
      initialReturnStatus={initialReturnStatus}
    />
  );
}

function AndroidBillingCheckoutContent({
  repo,
  request,
  requestBytes,
  initialCheckoutSessionId,
  initialReturnStatus,
}: {
  repo: MobileBillingRepository;
  request?: AuthorizedRequest;
  requestBytes?: RequestBytes;
  initialCheckoutSessionId?: string;
  initialReturnStatus?: string;
}) {
  const toast = useToast();
  const [selectedRupees, setSelectedRupees] = useState<string>("1000");
  const [selectedPlanCode, setSelectedPlanCode] = useState<string>("");
  const [billingInterval, setBillingInterval] = useState<"month" | "year">(
    "month",
  );
  const [couponCode, setCouponCode] = useState<string>("");
  const [selectedAddOnCode, setSelectedAddOnCode] = useState<string>("");
  const [addOnQuantity, setAddOnQuantity] = useState<string>("1");
  const [ledgerSearch, setLedgerSearch] = useState<string>("");
  const [ledgerDirection, setLedgerDirection] = useState<
    "" | "credit" | "debit"
  >("");
  const [selectedFy, setSelectedFy] = useState<string>("");

  // Billing & GSTIN Profile editor state
  const [billingName, setBillingName] = useState<string>("");
  const [billingEmail, setBillingEmail] = useState<string>("");
  const [billingPhone, setBillingPhone] = useState<string>("");
  const [gstin, setGstin] = useState<string>("");
  const [pan, setPan] = useState<string>("");
  const [billingState, setBillingState] = useState<string>("");
  const [billingMode, setBillingMode] =
    useState<MobileBillingMode>("subscription");
  const [lowBalanceRupees, setLowBalanceRupees] = useState<string>("250");
  const [profileDirty, setProfileDirty] = useState<boolean>(false);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] =
    useState<PendingConfirmAction | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [mfaChallenge, setMfaChallenge] = useState<{
    purpose: string;
    pendingDownload: PendingPdfDownload;
  } | null>(null);
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaError, setMfaError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const busyRef = useRef(false);
  const mfaBusyRef = useRef(false);
  const pendingCheckoutSessionRef = useRef<string | null>(null);
  const lastSyncedReturnKeyRef = useRef<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const debouncedLedgerSearch = useDebouncedValue(ledgerSearch.trim(), 250);
  const currentRes = useResource("mobile-billing-current", (signal) =>
    repo.getCurrent(signal),
  );
  const plansRes = useResource("mobile-billing-plans", (signal) =>
    repo.getPlans(signal),
  );
  const addOnsRes = useResource("mobile-billing-addons", (signal) =>
    repo.getAddOns(signal),
  );
  const ledgerRes = useResource(
    `mobile-wallet-ledger:${ledgerDirection}:${debouncedLedgerSearch}`,
    (signal) =>
      repo.listWalletLedger(
        {
          q: debouncedLedgerSearch || undefined,
          direction: ledgerDirection || undefined,
          limit: 50,
        },
        signal,
      ),
  );
  const invoicesRes = useResource("mobile-billing-invoices", (signal) =>
    repo.listInvoices(signal),
  );
  const paymentsRes = useResource("mobile-billing-payments", (signal) =>
    repo.listPayments(100, signal),
  );
  const taxSummaryRes = useResource(
    `mobile-billing-tax-summary:${selectedFy}`,
    (signal) => repo.getTaxSummary(selectedFy || undefined, signal),
  );

  const reloadCurrent = currentRes.reload;
  const reloadPlans = plansRes.reload;
  const reloadAddOns = addOnsRes.reload;
  const reloadLedger = ledgerRes.reload;
  const reloadInvoices = invoicesRes.reload;
  const reloadPayments = paymentsRes.reload;
  const reloadTaxSummary = taxSummaryRes.reload;

  const reloadAll = useCallback(() => {
    reloadCurrent();
    reloadPlans();
    reloadAddOns();
    reloadLedger();
    reloadInvoices();
    reloadPayments();
    reloadTaxSummary();
  }, [
    reloadAddOns,
    reloadCurrent,
    reloadInvoices,
    reloadLedger,
    reloadPayments,
    reloadPlans,
    reloadTaxSummary,
  ]);

  const syncCheckoutSession = useCallback(
    async (
      sessionId: string,
      returnStatus?: string,
      signal?: AbortSignal,
    ) => {
      try {
        const synced = await repo.syncCheckout(sessionId, signal);
        if (!mountedRef.current || signal?.aborted) return;
        if (pendingCheckoutSessionRef.current === sessionId) {
          pendingCheckoutSessionRef.current = null;
        }
        const paid = synced.status === "paid" || synced.status === "completed";
        setStatusMessage(
          paid
            ? "Payment verified. Subscription, wallet balance, and GST invoice updated."
            : returnStatus === "cancelled"
              ? `Checkout was cancelled (${formatEnumLabel(synced.status)}).`
              : `Checkout synced (${formatEnumLabel(synced.status)}). Pull down to refresh if payment is still settling.`,
        );
      } catch (syncError) {
        if (!mountedRef.current || signal?.aborted) return;
        setStatusMessage(
          `Returned from checkout, but status sync failed: ${mutationFailureMessage(syncError)}`,
        );
      }
      if (mountedRef.current && !signal?.aborted) {
        reloadAll();
      }
    },
    [reloadAll, repo],
  );

  // Sync automatically when Android returns via Pine Labs deep link.
  useEffect(() => {
    const sessionId = initialCheckoutSessionId?.trim();
    if (!sessionId) return;
    const key = `${sessionId}:${initialReturnStatus ?? ""}`;
    if (lastSyncedReturnKeyRef.current === key) return;
    lastSyncedReturnKeyRef.current = key;
    pendingCheckoutSessionRef.current = sessionId;
    const ctrl = new AbortController();
    void syncCheckoutSession(sessionId, initialReturnStatus, ctrl.signal);
    return () => ctrl.abort();
  }, [initialCheckoutSessionId, initialReturnStatus, syncCheckoutSession]);

  // Also sync any pending checkout session if the app returns to foreground.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      if (
        nextState === "active" &&
        mountedRef.current &&
        pendingCheckoutSessionRef.current &&
        !busyRef.current
      ) {
        const sessionId = pendingCheckoutSessionRef.current;
        pendingCheckoutSessionRef.current = null;
        void syncCheckoutSession(sessionId);
      }
    });
    return () => sub.remove();
  }, [syncCheckoutSession]);

  const current =
    currentRes.resource.state === "ready" ? currentRes.resource.data : null;
  const plans = useMemo(
    () =>
      plansRes.resource.state === "ready"
        ? plansRes.resource.data.filter(
            (p) =>
              p.monthly_amount_minor !== null || p.annual_amount_minor !== null,
          )
        : [],
    [plansRes.resource],
  );
  const addOns = useMemo(
    () => (addOnsRes.resource.state === "ready" ? addOnsRes.resource.data : []),
    [addOnsRes.resource],
  );
  const ledger =
    ledgerRes.resource.state === "ready" ? ledgerRes.resource.data : null;
  const invoices =
    invoicesRes.resource.state === "ready" ? invoicesRes.resource.data : [];
  const payments =
    paymentsRes.resource.state === "ready" ? paymentsRes.resource.data : [];
  const taxSummary =
    taxSummaryRes.resource.state === "ready"
      ? taxSummaryRes.resource.data
      : null;

  const accountSnapshotKey = useMemo(
    () => (current ? JSON.stringify(current.billing_account) : ""),
    [current],
  );
  const currentAccountRef = useRef(current?.billing_account ?? null);
  currentAccountRef.current = current?.billing_account ?? null;

  useEffect(() => {
    const acct = currentAccountRef.current;
    if (!accountSnapshotKey || !acct || profileDirty) return;
    setBillingName(acct.billing_name ?? "");
    setBillingEmail(acct.billing_email ?? "");
    setBillingPhone(acct.billing_phone ?? "");
    setGstin(acct.gstin ?? "");
    setPan(acct.pan ?? "");
    setBillingState(acct.billing_state ?? "");
    setBillingMode(acct.billing_mode);
    setLowBalanceRupees(
      String(Math.round((acct.low_balance_alert_minor ?? 25000) / 100)),
    );
  }, [accountSnapshotKey, profileDirty]);

  const walletInputState = useMemo(() => {
    const cleaned = selectedRupees.replace(/,/g, "").trim();
    if (!cleaned) {
      return {
        rupees: 0,
        minor: 0,
        error: "Enter a wallet top-up amount in INR (₹100 – ₹5,00,000).",
      };
    }
    if (!/^\d+$/.test(cleaned)) {
      return {
        rupees: 0,
        minor: 0,
        error: "Enter a whole rupee amount without decimals (e.g., 1000).",
      };
    }
    const rupees = Number(cleaned);
    if (!Number.isSafeInteger(rupees) || rupees <= 0) {
      return {
        rupees: 0,
        minor: 0,
        error: "Enter a valid wallet top-up amount in INR.",
      };
    }
    const minor = rupees * 100;
    return {
      rupees,
      minor,
      error: validateWalletTopupMinor(minor),
    };
  }, [selectedRupees]);

  const parsedRupees = walletInputState.rupees;
  const topupBreakdown = useMemo(
    () => computeWalletTopupBreakdown(walletInputState.minor),
    [walletInputState.minor],
  );
  const walletBoundError = walletInputState.error;

  const lowBalanceState = useMemo(() => {
    const cleaned = lowBalanceRupees.replace(/,/g, "").trim();
    if (!cleaned) {
      return {
        minor: null as number | null,
        error: "Enter a low-balance alert threshold in INR (₹0 – ₹5,00,000).",
      };
    }
    if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) {
      return {
        minor: null as number | null,
        error: "Enter a valid non-negative INR threshold (up to 2 decimal places).",
      };
    }
    const minor = Math.round(Number(cleaned) * 100);
    if (!Number.isSafeInteger(minor) || minor < 0 || minor > 50_000_000) {
      return {
        minor: null as number | null,
        error: "Threshold must be between ₹0 and ₹5,00,000.",
      };
    }
    return { minor, error: null as string | null };
  }, [lowBalanceRupees]);

  const activePlanCode =
    selectedPlanCode ||
    plans[0]?.plan_code ||
    (current?.plan_code &&
    plans.some((p) => p.plan_code === current.plan_code)
      ? current.plan_code
      : "");

  const activePlan = useMemo(
    () => plans.find((p) => p.plan_code === activePlanCode) ?? null,
    [activePlanCode, plans],
  );

  const isAnnualOnlyPlan =
    activePlan !== null &&
    activePlan.monthly_amount_minor === null &&
    activePlan.annual_amount_minor !== null;

  const isMonthlyOnlyPlan =
    activePlan !== null &&
    activePlan.annual_amount_minor === null &&
    activePlan.monthly_amount_minor !== null;

  const effectiveInterval: "month" | "year" = isAnnualOnlyPlan
    ? "year"
    : isMonthlyOnlyPlan
      ? "month"
      : billingInterval;

  useEffect(() => {
    if (isAnnualOnlyPlan && billingInterval !== "year") {
      setBillingInterval("year");
    } else if (isMonthlyOnlyPlan && billingInterval !== "month") {
      setBillingInterval("month");
    }
  }, [billingInterval, isAnnualOnlyPlan, isMonthlyOnlyPlan]);

  const activeAddOnCode = selectedAddOnCode || addOns[0]?.plan_code || "";
  const activeAddOn = useMemo(
    () => addOns.find((a) => a.plan_code === activeAddOnCode) ?? null,
    [activeAddOnCode, addOns],
  );

  const parsedAddOnQuantity = useMemo(() => {
    const n = Number.parseInt(addOnQuantity.trim(), 10);
    if (!Number.isFinite(n) || n < 1) return 1;
    return Math.min(1000, n);
  }, [addOnQuantity]);

  const openCheckoutBrowser = useCallback(
    async (
      url: string | null | undefined,
      fallbackMessage: string,
      checkoutSessionId?: string | null,
      providerDisabled = false,
    ) => {
      if (providerDisabled) {
        if (mountedRef.current) setStatusMessage(fallbackMessage);
        reloadAll();
        return;
      }
      const normalizedUrl = normalizeSafeCheckoutRedirectUrl(url);
      if (normalizedUrl) {
        if (checkoutSessionId) {
          pendingCheckoutSessionRef.current = checkoutSessionId;
        }
        await WebBrowser.openBrowserAsync(normalizedUrl);
        if (!mountedRef.current) return;
        if (checkoutSessionId) {
          await syncCheckoutSession(checkoutSessionId);
        } else {
          setStatusMessage("Returned from checkout. Refreshing billing status.");
          reloadAll();
        }
      } else {
        if (mountedRef.current) setStatusMessage(fallbackMessage);
      }
    },
    [reloadAll, syncCheckoutSession],
  );

  const handleSelectPlan = (plan: MobileBillingPlan) => {
    setSelectedPlanCode(plan.plan_code);
    if (
      plan.monthly_amount_minor === null &&
      plan.annual_amount_minor !== null
    ) {
      setBillingInterval("year");
    } else if (
      plan.annual_amount_minor === null &&
      plan.monthly_amount_minor !== null
    ) {
      setBillingInterval("month");
    }
  };

  const handleLoadWallet = async () => {
    if (busyRef.current || busyAction !== null) return;
    if (walletBoundError) {
      toast.show(walletBoundError, "error");
      return;
    }
    busyRef.current = true;
    setBusyAction("wallet");
    setStatusMessage(null);
    try {
      const res = await repo.createWalletTopup({
        amount_minor: topupBreakdown.wallet_credit_minor,
      });
      if (res.provider_disabled) {
        const msg =
          "Pine Labs gateway is currently disabled in this environment.";
        toast.show(msg, "info");
        await openCheckoutBrowser(null, msg, res.id, true);
      } else {
        toast.show(res.next_action, "success");
        await openCheckoutBrowser(
          res.provider_checkout_url,
          res.next_action,
          res.id,
          false,
        );
      }
    } catch (error) {
      toast.show(mutationFailureMessage(error), "error");
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handleStartUpiMandate = async () => {
    if (busyRef.current || busyAction !== null || !activePlanCode) return;
    busyRef.current = true;
    setBusyAction("mandate");
    setStatusMessage(null);
    try {
      const res = await repo.createUpiMandate({
        plan_code: activePlanCode,
        interval: effectiveInterval,
      });
      if (res.provider_disabled) {
        const msg =
          "Pine Labs UPI AutoPay is currently disabled in this environment.";
        toast.show(msg, "info");
        await openCheckoutBrowser(null, msg, res.id, true);
      } else {
        toast.show(res.next_action, "success");
        await openCheckoutBrowser(
          res.provider_checkout_url,
          res.next_action,
          res.id,
          false,
        );
      }
    } catch (error) {
      toast.show(mutationFailureMessage(error), "error");
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handlePlanCheckout = async () => {
    if (busyRef.current || busyAction !== null || !activePlanCode) return;
    busyRef.current = true;
    setBusyAction("plan");
    setStatusMessage(null);
    try {
      const res = await repo.createPlanCheckout({
        plan_code: activePlanCode,
        interval: effectiveInterval,
        coupon_code: couponCode.trim() || undefined,
      });
      if (res.provider_disabled) {
        const msg =
          "Pine Labs checkout is currently disabled in this environment.";
        toast.show(msg, "info");
        await openCheckoutBrowser(null, msg, res.id, true);
      } else {
        toast.show(res.next_action, "success");
        await openCheckoutBrowser(
          res.provider_checkout_url,
          res.next_action,
          res.id,
          false,
        );
      }
    } catch (error) {
      toast.show(mutationFailureMessage(error), "error");
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handleAddOnCheckout = async () => {
    if (busyRef.current || busyAction !== null || !activeAddOnCode) return;
    busyRef.current = true;
    setBusyAction("addon");
    setStatusMessage(null);
    try {
      const res = await repo.createAddOnCheckout({
        add_on_code: activeAddOnCode,
        interval: activeAddOn?.recurring
          ? activeAddOn.billing_interval === "year"
            ? "year"
            : "month"
          : undefined,
        quantity: parsedAddOnQuantity,
      });
      if (res.provider_disabled) {
        const msg =
          "Pine Labs checkout is currently disabled in this environment.";
        toast.show(msg, "info");
        await openCheckoutBrowser(null, msg, res.id, true);
      } else {
        toast.show(res.next_action, "success");
        await openCheckoutBrowser(
          res.provider_checkout_url,
          res.next_action,
          res.id,
          false,
        );
      }
    } catch (error) {
      toast.show(mutationFailureMessage(error), "error");
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handleMandateAction = async (
    action: "pause" | "resume" | "cancel" | "sync",
  ): Promise<{ ok: boolean; error?: string }> => {
    if (busyRef.current || busyAction !== null) return { ok: false };
    busyRef.current = true;
    setBusyAction(`mandate-${action}`);
    try {
      const res = await repo.manageUpiMandate(action);
      toast.show(
        `Mandate status: ${formatEnumLabel(res.mandate_status ?? action)}`,
        "success",
      );
      reloadAll();
      return { ok: true };
    } catch (error) {
      const msg = mutationFailureMessage(error);
      toast.show(msg, "error");
      return { ok: false, error: msg };
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handleSubscriptionToggle = async (
    action: "cancel" | "reactivate",
  ): Promise<{ ok: boolean; error?: string }> => {
    if (busyRef.current || busyAction !== null) return { ok: false };
    busyRef.current = true;
    setBusyAction(`sub-${action}`);
    try {
      if (action === "cancel") {
        await repo.cancelSubscription();
        toast.show(
          "Subscription cancellation scheduled at period end.",
          "success",
        );
      } else {
        await repo.reactivateSubscription();
        toast.show("Subscription reactivated.", "success");
      }
      reloadAll();
      return { ok: true };
    } catch (error) {
      const msg = mutationFailureMessage(error);
      toast.show(msg, "error");
      return { ok: false, error: msg };
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handlePayInvoice = async (invoiceId: string, sendEmail: boolean) => {
    if (busyRef.current || busyAction !== null) return;
    busyRef.current = true;
    setBusyAction(`inv-${invoiceId}-${sendEmail ? "email" : "pay"}`);
    setStatusMessage(null);
    try {
      const res = await repo.createInvoicePayLink(invoiceId, sendEmail);
      if (res.provider_disabled) {
        const msg =
          "Pine Labs payment links are currently disabled in this environment.";
        toast.show(msg, "info");
        if (mountedRef.current) setStatusMessage(msg);
        return;
      }
      if (!sendEmail) {
        const safePayUrl = normalizeSafeCheckoutRedirectUrl(
          res.payment_link_url,
        );
        if (!safePayUrl) {
          const msg =
            "No valid Pine Labs payment link was returned for this invoice.";
          toast.show(msg, "error");
          if (mountedRef.current) setStatusMessage(msg);
          return;
        }
        const msg = "Opening Pine Labs payment link...";
        toast.show(msg, "success");
        await openCheckoutBrowser(
          safePayUrl,
          msg,
          res.checkout_session_id,
          false,
        );
      } else {
        const msg = res.emailed
          ? "Payment link emailed."
          : res.email_error
            ? `Payment link ready (${res.email_error}).`
            : "Payment link ready.";
        toast.show(msg, "success");
        if (mountedRef.current) setStatusMessage(msg);
      }
    } catch (error) {
      toast.show(mutationFailureMessage(error), "error");
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handlePayInvoiceWithWallet = async (
    invoiceId: string,
  ): Promise<{ ok: boolean; error?: string }> => {
    if (busyRef.current || busyAction !== null) return { ok: false };
    busyRef.current = true;
    setBusyAction(`inv-wallet-${invoiceId}`);
    setStatusMessage(null);
    try {
      const res = await repo.payInvoiceWithWallet(invoiceId);
      const msg = res.receipt_number
        ? `Invoice paid from prepaid wallet (Receipt ${res.receipt_number}).`
        : "Invoice paid from prepaid wallet.";
      toast.show(msg, "success");
      if (mountedRef.current) setStatusMessage(msg);
      reloadAll();
      return { ok: true };
    } catch (error) {
      const msg = mutationFailureMessage(error);
      toast.show(msg, "error");
      return { ok: false, error: msg };
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handleConfirmDestructiveAction = async () => {
    if (!confirmAction) return;
    setConfirmError(null);
    let result: { ok: boolean; error?: string } = { ok: false };
    if (confirmAction.kind === "sub-cancel") {
      result = await handleSubscriptionToggle("cancel");
    } else if (confirmAction.kind === "mandate-cancel") {
      result = await handleMandateAction("cancel");
    } else if (confirmAction.kind === "wallet-pay") {
      result = await handlePayInvoiceWithWallet(confirmAction.invoice.id);
    }
    if (!mountedRef.current) return;
    if (result.ok) {
      setConfirmAction(null);
      setConfirmError(null);
    } else if (result.error) {
      setConfirmError(result.error);
    }
  };

  const handleResendInvoice = async (invoiceId: string) => {
    if (busyRef.current || busyAction !== null) return;
    busyRef.current = true;
    setBusyAction(`inv-resend-${invoiceId}`);
    try {
      const res = await repo.resendInvoiceEmail(invoiceId);
      const msg = res.emailed
        ? `Email sent for ${res.invoice_number || "invoice"}.`
        : `Email prepared (${res.email_error ?? "check billing email"}).`;
      toast.show(msg, res.emailed ? "success" : "info");
      reloadInvoices();
    } catch (error) {
      toast.show(mutationFailureMessage(error), "error");
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handleDownloadPdf = async (
    invoiceId: string,
    label: string,
    kind: "invoice" | "receipt",
    skipMfaPrompt = false,
  ) => {
    if (busyRef.current || busyAction !== null) return;
    busyRef.current = true;
    setBusyAction(`pdf-${kind}-${invoiceId}`);
    try {
      const fetched =
        kind === "receipt"
          ? await repo.downloadReceiptPdf(invoiceId, requestBytes)
          : await repo.downloadInvoicePdf(invoiceId, requestBytes);
      try {
        if (!fetched.bytes.byteLength) {
          throw new Error("The downloaded PDF file was empty.");
        }
        const safeLabel = (label || invoiceId).replace(/[^a-zA-Z0-9._-]+/g, "_");
        const filename =
          kind === "receipt"
            ? `caseops-receipt-${safeLabel}.pdf`
            : `caseops-invoice-${safeLabel}.pdf`;
        const exported = await openPrivateExportFile({
          bytes: fetched.bytes,
          filename,
          mimeType: "application/pdf",
          title: filename,
          message: `${kind === "receipt" ? "Payment Receipt" : "GST Tax Invoice"} ${label || invoiceId}`,
        });
        toast.show(
          kind === "receipt"
            ? `Receipt PDF ready (${exported.filename}).`
            : `Invoice PDF ready (${exported.filename}).`,
          "success",
        );
      } finally {
        fetched.bytes.fill(0);
      }
    } catch (error) {
      const stepUpPurpose = !skipMfaPrompt
        ? extractMfaStepUpPurpose(error)
        : null;
      if (stepUpPurpose && request && mountedRef.current) {
        setMfaError(null);
        setMfaChallenge({
          purpose:
            stepUpPurpose === "step_up" ? "billing_export" : stepUpPurpose,
          pendingDownload: { invoiceId, label, kind },
        });
        return;
      }
      toast.show(
        mutationFailureMessage(
          error,
          kind === "receipt"
            ? "Could not download receipt PDF."
            : "Could not download invoice PDF.",
        ),
        "error",
      );
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const handleMfaStepUpSubmit = async (
    code: string,
    method: MfaStepUpMethod,
  ) => {
    if (!mfaChallenge || !request || mfaBusyRef.current) return;
    mfaBusyRef.current = true;
    setMfaBusy(true);
    setMfaError(null);
    const { purpose, pendingDownload } = mfaChallenge;
    try {
      await completeMfaStepUp(request, { code, purpose, method });
      if (!mountedRef.current) return;
      setMfaChallenge(null);
      setMfaError(null);
      mfaBusyRef.current = false;
      setMfaBusy(false);
      await handleDownloadPdf(
        pendingDownload.invoiceId,
        pendingDownload.label,
        pendingDownload.kind,
        true,
      );
    } catch (error) {
      if (mountedRef.current) {
        setMfaError(
          mutationFailureMessage(
            error,
            "Multi-factor verification failed. Check the code and try again.",
          ),
        );
      }
    } finally {
      mfaBusyRef.current = false;
      if (mountedRef.current) setMfaBusy(false);
    }
  };

  const handleSaveProfile = async () => {
    if (busyRef.current || busyAction !== null) return;
    if (lowBalanceState.minor === null) {
      toast.show(
        lowBalanceState.error || "Enter a valid low-balance alert threshold.",
        "error",
      );
      return;
    }
    busyRef.current = true;
    setBusyAction("profile");
    try {
      await repo.updateAccount({
        billing_name: billingName.trim() || null,
        billing_email: billingEmail.trim() || null,
        billing_phone: billingPhone.trim() || null,
        gstin: gstin.trim(),
        pan: pan.trim(),
        billing_state: billingState.trim() || null,
        billing_mode: billingMode,
        low_balance_alert_minor: lowBalanceState.minor,
      });
      if (mountedRef.current) setProfileDirty(false);
      toast.show("Billing & GSTIN profile saved.", "success");
      reloadCurrent();
      reloadLedger();
      reloadTaxSummary();
    } catch (error) {
      toast.show(mutationFailureMessage(error), "error");
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusyAction(null);
    }
  };

  const refreshing =
    currentRes.resource.state === "loading" ||
    ledgerRes.resource.state === "loading" ||
    invoicesRes.resource.state === "loading" ||
    paymentsRes.resource.state === "loading" ||
    taxSummaryRes.resource.state === "loading";

  const showMandateControls = hasManageableMandate(current?.mandate_status);
  const normalizedMandateStatus = (current?.mandate_status ?? "")
    .trim()
    .toLowerCase();
  const walletBalanceMinor =
    current?.wallet_balance_minor ?? ledger?.wallet_balance_minor ?? 0;
  const lowBalanceAlertMinor =
    current?.low_balance_alert_minor ?? ledger?.low_balance_alert_minor ?? 25000;
  const isLowBalance =
    current !== null && walletBalanceMinor < lowBalanceAlertMinor;
  const isBusy = busyAction !== null;

  const confirmModalCopy =
    confirmAction?.kind === "sub-cancel"
      ? {
          testID: "mobile-confirm-sub-cancel",
          title: "Cancel subscription at period end?",
          message:
            "Your workspace will remain active through the current billing period, after which the subscription will not renew.",
          confirmLabel: "Cancel subscription",
          destructive: true,
        }
      : confirmAction?.kind === "mandate-cancel"
        ? {
            testID: "mobile-confirm-mandate-cancel",
            title: "Cancel UPI AutoPay mandate?",
            message:
              "Automatic recurring renewals through UPI AutoPay will stop. You can still pay invoices manually or set up a new mandate later.",
            confirmLabel: "Cancel mandate",
            destructive: true,
          }
        : confirmAction?.kind === "wallet-pay"
          ? {
              testID: "mobile-confirm-wallet-pay",
              title: "Pay invoice from prepaid wallet?",
              message: `Debit ${formatInrMinor(confirmAction.amountMinor)} from your prepaid wallet to settle invoice ${confirmAction.invoice.invoice_number}?`,
              confirmLabel: "Pay with wallet",
              destructive: false,
            }
          : null;

  return (
    <ScrollView
      testID="screen-android-billing-checkout"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={reloadAll} />
      }
    >
      <RegisterHeader
        eyebrow="Android Checkout · Pine Labs"
        title="Billing & wallet"
        subtitle="Cards, UPI, UPI AutoPay mandate, add-ons, GST invoices, receipts & GSTR-2B tax summary"
      />

      {statusMessage ? (
        <InlineBanner
          testID="mobile-billing-status-banner"
          tone="info"
          title="Checkout update"
          message={statusMessage}
        />
      ) : null}

      {currentRes.resource.state === "error" ? (
        <InlineBanner
          testID="mobile-billing-current-error"
          tone="danger"
          title={currentRes.resource.error.title}
          message={currentRes.resource.error.message}
          actionLabel="Retry"
          onAction={reloadCurrent}
        />
      ) : null}

      {current?.provider_disabled ? (
        <InlineBanner
          testID="mobile-billing-provider-disabled-banner"
          tone="warning"
          title="Payment gateway disabled"
          message="Pine Labs live checkout is currently disabled in this environment."
        />
      ) : null}

      {isLowBalance ? (
        <InlineBanner
          testID="mobile-wallet-low-balance-banner"
          tone="warning"
          title="Low prepaid wallet balance"
          message={`Balance ${formatInrMinor(walletBalanceMinor)} is below your alert threshold of ${formatInrMinor(lowBalanceAlertMinor)}.`}
        />
      ) : null}

      {current ? (
        <CounterStrip
          items={[
            {
              key: "wallet",
              label: "Wallet Balance",
              value: formatInrMinor(current.wallet_balance_minor),
            },
            {
              key: "plan",
              label: "Plan",
              value: current.plan_name,
            },
            {
              key: "credits",
              label: "AI Credits",
              value:
                current.ai_credits_remaining !== null
                  ? `${current.ai_credits_remaining}/${current.ai_credits_included ?? "∞"}`
                  : "Unlimited",
            },
            {
              key: "mandate",
              label: "UPI Mandate",
              value:
                current.mandate_status &&
                current.mandate_status.toLowerCase() !== "none"
                  ? formatEnumLabel(current.mandate_status)
                  : "Not active",
            },
          ]}
        />
      ) : null}

      <SectionRule title="Prepaid INR Wallet (Load Money)" />
      <SurfaceCard testID="mobile-wallet-topup-card">
        <Text style={styles.heading}>Load Wallet Credit + 18% GST</Text>
        <Text style={styles.muted}>
          100% of loaded amount is credited to your wallet (₹100 to ₹5,00,000).
          18% GST is invoiced immediately for Input Tax Credit; usage deductions
          are net of GST.
        </Text>
        {ledger ? (
          <Text style={styles.muted}>
            Mode: {formatEnumLabel(ledger.billing_mode)} · Loaded:{" "}
            {formatInrMinor(ledger.total_credited_minor)} · Deducted:{" "}
            {formatInrMinor(ledger.total_debited_minor)} · Alert below:{" "}
            {formatInrMinor(ledger.low_balance_alert_minor)}
          </Text>
        ) : null}
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 8,
            marginTop: 10,
          }}
        >
          {WALLET_PRESETS_RUPEES.map((amount) => (
            <ActionChip
              key={amount}
              testID={`mobile-wallet-preset-${amount}`}
              label={`₹${amount.toLocaleString("en-IN")}`}
              variant={parsedRupees === amount ? "selected" : "outline"}
              disabled={isBusy}
              onPress={() => setSelectedRupees(String(amount))}
            />
          ))}
        </View>
        <View style={{ marginTop: 10 }}>
          <FocusedInput
            testID="mobile-wallet-amount-input"
            label="Custom Wallet Credit (INR, ₹100 – ₹5,00,000)"
            value={selectedRupees}
            onChangeText={setSelectedRupees}
            keyboardType="numeric"
            placeholder="1000"
            editable={!isBusy}
            error={walletBoundError}
          />
        </View>
        <View
          style={{
            marginTop: 10,
            padding: 12,
            borderRadius: radii.md,
            backgroundColor: colors.surfaceMuted,
            gap: 4,
          }}
        >
          <Text style={styles.body}>
            Wallet Credit: {formatInrMinor(topupBreakdown.wallet_credit_minor)}
          </Text>
          <Text style={styles.muted}>
            GST (18%): {formatInrMinor(topupBreakdown.gst_minor)}
          </Text>
          <Text
            style={{
              color: colors.ink,
              fontFamily: fonts.sansSemiBold,
              fontSize: 15,
            }}
          >
            Total Payable: {formatInrMinor(topupBreakdown.total_payable_minor)}
          </Text>
        </View>
        <Pressable
          testID="mobile-load-wallet-btn"
          accessibilityRole="button"
          disabled={isBusy || walletBoundError !== null}
          onPress={handleLoadWallet}
          style={({ pressed }) => ({
            marginTop: 12,
            minHeight: target,
            borderRadius: radii.md,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: pressed ? colors.brandDark : colors.brand,
            opacity: isBusy || walletBoundError !== null ? 0.6 : 1,
          })}
        >
          <Text
            style={{
              color: colors.surface,
              fontFamily: fonts.sansSemiBold,
              fontSize: 15,
            }}
          >
            {busyAction === "wallet"
              ? "Opening Pine Labs Checkout..."
              : `Load Wallet (${formatInrMinor(topupBreakdown.total_payable_minor)})`}
          </Text>
        </Pressable>
      </SurfaceCard>

      <SectionRule title="Subscription Plans & UPI AutoPay" />
      <SurfaceCard testID="mobile-upi-mandate-card">
        <Text style={styles.heading}>Plan Checkout & Recurring UPI AutoPay</Text>
        <Text style={styles.muted}>
          Automate your subscription via UPI AutoPay (GPay, PhonePe, Paytm,
          BHIM) or pay once via Cards / UPI / NetBanking.
        </Text>
        {plansRes.resource.state === "error" ? (
          <InlineBanner
            testID="mobile-billing-plans-error"
            tone="danger"
            title={plansRes.resource.error.title}
            message={plansRes.resource.error.message}
            actionLabel="Retry"
            onAction={reloadPlans}
          />
        ) : null}
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 8,
            marginTop: 10,
          }}
        >
          <ActionChip
            testID="mobile-interval-month"
            label="Monthly"
            variant={effectiveInterval === "month" ? "selected" : "outline"}
            disabled={isBusy || isAnnualOnlyPlan}
            onPress={() => setBillingInterval("month")}
          />
          <ActionChip
            testID="mobile-interval-year"
            label="Annual"
            variant={effectiveInterval === "year" ? "selected" : "outline"}
            disabled={isBusy || isMonthlyOnlyPlan}
            onPress={() => setBillingInterval("year")}
          />
        </View>
        {isAnnualOnlyPlan ? (
          <Text style={styles.muted}>
            This plan is billed annually only (auto-selected Annual interval).
          </Text>
        ) : null}
        {plans.length > 0 ? (
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              gap: 8,
              marginTop: 10,
            }}
          >
            {plans.map((plan) => {
              const planAnnualOnly =
                plan.monthly_amount_minor === null &&
                plan.annual_amount_minor !== null;
              const useAnnual =
                planAnnualOnly ||
                (effectiveInterval === "year" &&
                  plan.annual_amount_minor !== null);
              const priceMinor = useAnnual
                ? (plan.annual_amount_minor ?? 0)
                : (plan.monthly_amount_minor ?? 0);
              const unit = useAnnual ? "yr" : "mo";
              return (
                <ActionChip
                  key={plan.plan_code}
                  testID={`mobile-plan-option-${plan.plan_code}`}
                  label={`${plan.display_name} (${formatInrMinor(priceMinor)}/${unit})`}
                  variant={
                    activePlanCode === plan.plan_code ? "selected" : "outline"
                  }
                  disabled={isBusy}
                  onPress={() => handleSelectPlan(plan)}
                />
              );
            })}
          </View>
        ) : null}
        <View style={{ marginTop: 10 }}>
          <FocusedInput
            testID="mobile-coupon-input"
            label="Coupon code (optional)"
            value={couponCode}
            onChangeText={setCouponCode}
            placeholder="PROMO2026"
            autoCapitalize="characters"
            editable={!isBusy}
          />
        </View>
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 8,
            marginTop: 12,
          }}
        >
          <ActionChip
            testID="mobile-upi-mandate-btn"
            label={
              busyAction === "mandate"
                ? "Creating Mandate..."
                : effectiveInterval === "year"
                  ? "Enable Annual UPI AutoPay"
                  : "Enable Monthly UPI AutoPay"
            }
            variant="primary"
            disabled={isBusy || !activePlanCode}
            onPress={handleStartUpiMandate}
          />
          <ActionChip
            testID="mobile-plan-checkout-btn"
            label={
              busyAction === "plan" ? "Starting..." : "One-Time Cards / UPI"
            }
            disabled={isBusy || !activePlanCode}
            onPress={handlePlanCheckout}
          />
        </View>

        {current ? (
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              gap: 8,
              marginTop: 10,
            }}
          >
            {current.cancel_at_period_end ? (
              <ActionChip
                testID="mobile-subscription-reactivate"
                label={
                  busyAction === "sub-reactivate"
                    ? "Reactivating..."
                    : "Reactivate Subscription"
                }
                variant="secondary"
                disabled={isBusy}
                onPress={() => void handleSubscriptionToggle("reactivate")}
              />
            ) : (
              <ActionChip
                testID="mobile-subscription-cancel"
                label={
                  busyAction === "sub-cancel"
                    ? "Cancelling..."
                    : "Cancel at Period End"
                }
                variant="danger"
                disabled={isBusy}
                onPress={() => {
                  setConfirmError(null);
                  setConfirmAction({ kind: "sub-cancel" });
                }}
              />
            )}
          </View>
        ) : null}

        {showMandateControls ? (
          <View
            testID="mobile-mandate-controls"
            style={{ gap: 6, marginTop: 10 }}
          >
            {current?.mandate_max_amount_minor !== null ||
            current?.mandate_next_debit_at ||
            current?.mandate_last_debited_at ? (
              <Text style={styles.muted}>
                {[
                  current?.mandate_max_amount_minor !== null &&
                  current?.mandate_max_amount_minor !== undefined
                    ? `Max cap: ${formatInrMinor(current.mandate_max_amount_minor)}`
                    : null,
                  current?.mandate_next_debit_at
                    ? `Next debit: ${current.mandate_next_debit_at}`
                    : null,
                  current?.mandate_last_debited_at
                    ? `Last debited: ${current.mandate_last_debited_at}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Text>
            ) : null}
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {normalizedMandateStatus === "active" ? (
                <ActionChip
                  testID="mobile-mandate-pause"
                  label="Pause Mandate"
                  disabled={isBusy}
                  onPress={() => void handleMandateAction("pause")}
                />
              ) : null}
              {normalizedMandateStatus === "paused" ||
              normalizedMandateStatus === "halted" ? (
                <ActionChip
                  testID="mobile-mandate-resume"
                  label="Resume Mandate"
                  disabled={isBusy}
                  onPress={() => void handleMandateAction("resume")}
                />
              ) : null}
              <ActionChip
                testID="mobile-mandate-sync"
                label="Sync Status"
                disabled={isBusy}
                onPress={() => void handleMandateAction("sync")}
              />
              <ActionChip
                testID="mobile-mandate-cancel"
                label="Cancel Mandate"
                variant="danger"
                disabled={isBusy}
                onPress={() => {
                  setConfirmError(null);
                  setConfirmAction({ kind: "mandate-cancel" });
                }}
              />
            </View>
          </View>
        ) : null}
      </SurfaceCard>

      <SectionRule title="Add-ons & Credit Packs" count={addOns.length} />
      <SurfaceCard testID="mobile-addons-card">
        <Text style={styles.heading}>Buy AI Credits & Capacity Add-ons</Text>
        <Text style={styles.muted}>
          AI credit packs are one-time top-ups; user, case, and storage packs
          recur alongside your plan.
        </Text>
        {addOnsRes.resource.state === "error" ? (
          <InlineBanner
            testID="mobile-billing-addons-error"
            tone="danger"
            title={addOnsRes.resource.error.title}
            message={addOnsRes.resource.error.message}
            actionLabel="Retry"
            onAction={reloadAddOns}
          />
        ) : addOns.length === 0 ? (
          <Text style={styles.muted}>No add-ons available right now.</Text>
        ) : (
          <>
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                gap: 8,
                marginTop: 8,
              }}
            >
              {addOns.map((addOn) => {
                const suffix =
                  addOn.billing_interval === "one_time"
                    ? "pack"
                    : addOn.billing_interval === "year"
                      ? "yr"
                      : "mo";
                return (
                  <ActionChip
                    key={addOn.plan_code}
                    testID={`mobile-addon-option-${addOn.plan_code}`}
                    label={`${addOn.display_name} (${formatInrMinor(addOn.unit_amount_minor)}/${suffix})`}
                    variant={
                      activeAddOnCode === addOn.plan_code
                        ? "selected"
                        : "outline"
                    }
                    disabled={isBusy}
                    onPress={() => setSelectedAddOnCode(addOn.plan_code)}
                  />
                );
              })}
            </View>
            <View style={{ marginTop: 10 }}>
              <FocusedInput
                testID="mobile-addon-quantity-input"
                label="Quantity (1 – 1000)"
                value={addOnQuantity}
                onChangeText={setAddOnQuantity}
                keyboardType="numeric"
                placeholder="1"
                editable={!isBusy}
              />
            </View>
            <View style={{ marginTop: 10 }}>
              <ActionChip
                testID="mobile-addon-checkout-btn"
                label={
                  busyAction === "addon"
                    ? "Starting Add-on Checkout..."
                    : `Buy ${activeAddOn?.display_name ?? "Add-on"} (x${parsedAddOnQuantity})`
                }
                variant="primary"
                disabled={isBusy || !activeAddOnCode}
                onPress={handleAddOnCheckout}
              />
            </View>
          </>
        )}
      </SurfaceCard>

      <SectionRule
        title="GST Invoices & Pending Payments"
        count={invoices.length}
      />
      <View testID="mobile-invoices-section" style={{ gap: 10 }}>
        {invoicesRes.resource.state === "error" ? (
          <InlineBanner
            testID="mobile-billing-invoices-error"
            tone="danger"
            title={invoicesRes.resource.error.title}
            message={invoicesRes.resource.error.message}
            actionLabel="Retry"
            onAction={reloadInvoices}
          />
        ) : invoices.length === 0 ? (
          <Empty
            title="No invoices yet"
            message="GST tax invoices and payment receipts appear here automatically after checkout."
          />
        ) : (
          invoices.map((inv) => {
            const isPending =
              inv.status !== "paid" &&
              inv.status !== "void" &&
              inv.status !== "cancelled";
            const isPaidOrPartial =
              inv.status === "paid" ||
              inv.status === "partially_paid" ||
              inv.amount_received_minor > 0;
            const remainingDueMinor = invoiceRemainingDueMinor(inv);
            const canPayWithWallet =
              isPending &&
              remainingDueMinor > 0 &&
              walletBalanceMinor >= remainingDueMinor;
            return (
              <SurfaceCard key={inv.id} testID={`mobile-invoice-${inv.id}`}>
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: 8,
                  }}
                >
                  <Text style={[styles.heading, { flex: 1, minWidth: 0 }]}>
                    {inv.invoice_number}
                  </Text>
                  <StatusMarker status={inv.status} />
                </View>
                <Text style={styles.muted}>
                  Base {formatInrMinor(inv.amount_minor)} + GST{" "}
                  {formatInrMinor(inv.tax_amount_minor)} = Total{" "}
                  {formatInrMinor(inv.total_amount_minor)}
                </Text>
                {inv.receipt_number ? (
                  <Text style={styles.muted}>
                    Receipt: {inv.receipt_number}
                  </Text>
                ) : null}
                {isPending && remainingDueMinor > 0 ? (
                  <Text style={styles.muted}>
                    Balance due: {formatInrMinor(remainingDueMinor)}
                  </Text>
                ) : null}
                <View
                  style={{
                    flexDirection: "row",
                    flexWrap: "wrap",
                    gap: 8,
                    marginTop: 10,
                  }}
                >
                  {isPending ? (
                    <>
                      <ActionChip
                        testID={`mobile-invoice-pay-${inv.id}`}
                        label="Pay Now"
                        variant="primary"
                        disabled={isBusy}
                        onPress={() => void handlePayInvoice(inv.id, false)}
                      />
                      {canPayWithWallet ? (
                        <ActionChip
                          testID={`mobile-invoice-wallet-pay-${inv.id}`}
                          label="Pay with Wallet"
                          variant="secondary"
                          disabled={isBusy}
                          onPress={() => {
                            setConfirmError(null);
                            setConfirmAction({
                              kind: "wallet-pay",
                              invoice: inv,
                              amountMinor: remainingDueMinor,
                            });
                          }}
                        />
                      ) : null}
                      <ActionChip
                        testID={`mobile-invoice-email-${inv.id}`}
                        label="Email Payment Link"
                        disabled={isBusy}
                        onPress={() => void handlePayInvoice(inv.id, true)}
                      />
                    </>
                  ) : null}
                  <ActionChip
                    testID={`mobile-invoice-pdf-${inv.id}`}
                    label="Invoice PDF"
                    disabled={isBusy}
                    onPress={() =>
                      void handleDownloadPdf(
                        inv.id,
                        inv.invoice_number,
                        "invoice",
                      )
                    }
                  />
                  {isPaidOrPartial ? (
                    <ActionChip
                      testID={`mobile-invoice-receipt-pdf-${inv.id}`}
                      label="Receipt PDF"
                      disabled={isBusy}
                      onPress={() =>
                        void handleDownloadPdf(
                          inv.id,
                          inv.receipt_number || inv.invoice_number,
                          "receipt",
                        )
                      }
                    />
                  ) : null}
                  <ActionChip
                    testID={`mobile-invoice-resend-${inv.id}`}
                    label={
                      inv.status === "paid" ? "Email Receipt" : "Resend Email"
                    }
                    disabled={isBusy}
                    onPress={() => void handleResendInvoice(inv.id)}
                  />
                </View>
              </SurfaceCard>
            );
          })
        )}
      </View>

      <SectionRule
        title="Wallet Usage & Deduction Passbook"
        count={ledger?.entries.length ?? 0}
      />
      <View testID="mobile-wallet-passbook" style={{ gap: 8 }}>
        <SearchBar
          testID="mobile-passbook-search"
          clearTestID="mobile-passbook-search-clear"
          value={ledgerSearch}
          onChangeText={setLedgerSearch}
          onClear={() => setLedgerSearch("")}
          placeholder="Search narration, actor, or ref..."
        />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {PASSBOOK_DIRECTION_OPTIONS.map((opt) => (
            <ActionChip
              key={opt.testID}
              testID={opt.testID}
              label={opt.label}
              variant={ledgerDirection === opt.value ? "selected" : "outline"}
              disabled={isBusy}
              onPress={() => setLedgerDirection(opt.value)}
            />
          ))}
        </View>
        {ledgerRes.resource.state === "error" ? (
          <InlineBanner
            testID="mobile-billing-ledger-error"
            tone="danger"
            title={ledgerRes.resource.error.title}
            message={ledgerRes.resource.error.message}
            actionLabel="Retry"
            onAction={reloadLedger}
          />
        ) : !ledger || ledger.entries.length === 0 ? (
          <Empty
            title="No wallet transactions yet"
            message="Every wallet top-up and credit deduction appears here with its exact date, time, actor, and narration."
          />
        ) : (
          ledger.entries.map((entry) => {
            const isCredit = entry.direction === "credit";
            const metaParts = [
              entry.actor_name ? `Actor: ${entry.actor_name}` : null,
              entry.matter_reference
                ? `Matter: ${entry.matter_reference}`
                : null,
              entry.reference_code ? `Ref: ${entry.reference_code}` : null,
            ].filter(Boolean);
            return (
              <SurfaceCard key={entry.id} testID={`mobile-passbook-${entry.id}`}>
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: 8,
                  }}
                >
                  <Text style={[styles.body, { flex: 1, minWidth: 0 }]}>
                    {entry.narration}
                  </Text>
                  <Text
                    style={{
                      fontFamily: fonts.sansSemiBold,
                      color: isCredit ? colors.success : colors.danger,
                      flexShrink: 0,
                    }}
                  >
                    {isCredit ? "+" : "-"}
                    {formatInrMinor(Math.abs(entry.amount_minor))}
                  </Text>
                </View>
                <Text style={styles.muted}>
                  {entry.timestamp_ist} · Balance:{" "}
                  {formatInrMinor(entry.balance_after_minor)}
                </Text>
                {metaParts.length > 0 ? (
                  <Text style={styles.muted}>{metaParts.join(" · ")}</Text>
                ) : null}
              </SurfaceCard>
            );
          })
        )}
      </View>

      <SectionRule
        title="All Payments & Receipts History"
        count={payments.length}
      />
      <View testID="mobile-payments-section" style={{ gap: 8 }}>
        {paymentsRes.resource.state === "error" ? (
          <InlineBanner
            testID="mobile-billing-payments-error"
            tone="danger"
            title={paymentsRes.resource.error.title}
            message={paymentsRes.resource.error.message}
            actionLabel="Retry"
            onAction={reloadPayments}
          />
        ) : payments.length === 0 ? (
          <Empty
            title="No payments recorded yet"
            message="Pine Labs cards, UPI, UPI AutoPay mandates, and wallet load receipts appear here with IST timestamps and RRN references."
          />
        ) : (
          payments.map((payment) => (
            <SurfaceCard
              key={payment.id}
              testID={`mobile-payment-${payment.id}`}
            >
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 8,
                }}
              >
                <Text style={[styles.heading, { flex: 1, minWidth: 0 }]}>
                  {formatEnumLabel(payment.checkout_type)}
                </Text>
                <StatusMarker status={payment.status} />
              </View>
              <Text style={styles.body}>
                {formatInrMinor(
                  payment.amount_paid_minor || payment.total_amount_minor,
                )}{" "}
                ·{" "}
                {payment.payment_method_summary ||
                  payment.payment_mode ||
                  "Pine Labs"}
              </Text>
              <Text style={styles.muted}>
                {payment.paid_at_ist || payment.created_at_ist} ·{" "}
                {payment.acquirer_rrn || payment.merchant_reference}
              </Text>
              {payment.invoice_number || payment.receipt_number ? (
                <Text style={styles.muted}>
                  {[
                    payment.invoice_number
                      ? `Invoice: ${payment.invoice_number}`
                      : null,
                    payment.receipt_number
                      ? `Receipt: ${payment.receipt_number}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              ) : null}
              {payment.invoice_id && payment.status === "paid" ? (
                <View style={{ marginTop: 6 }}>
                  <ActionChip
                    testID={`mobile-payment-receipt-${payment.id}`}
                    label="Receipt PDF"
                    disabled={isBusy}
                    onPress={() =>
                      void handleDownloadPdf(
                        payment.invoice_id as string,
                        payment.receipt_number ||
                          payment.invoice_number ||
                          payment.id,
                        "receipt",
                      )
                    }
                  />
                </View>
              ) : null}
            </SurfaceCard>
          ))
        )}
      </View>

      <SectionRule title="Tax Filings & GSTR-2B Summary" />
      <View testID="mobile-tax-summary-section" style={{ gap: 10 }}>
        {taxSummaryRes.resource.state === "error" ? (
          <InlineBanner
            testID="mobile-billing-tax-error"
            tone="danger"
            title={taxSummaryRes.resource.error.title}
            message={taxSummaryRes.resource.error.message}
            actionLabel="Retry"
            onAction={reloadTaxSummary}
          />
        ) : null}
        <SurfaceCard testID="mobile-tax-summary-card">
          <Text style={styles.heading}>GST Input Tax Credit (GSTR-2B)</Text>
          <Text style={styles.muted}>
            Seller:{" "}
            {taxSummary?.seller.legal_name ?? "Orchestrum Technologies LLP"} ·
            GSTIN: {taxSummary?.seller.gstin ?? "09AANCM5923C1ZD"} · SAC{" "}
            {taxSummary?.seller.sac_code ?? "998314"}
          </Text>
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              gap: 8,
              marginTop: 8,
            }}
          >
            <ActionChip
              testID="mobile-tax-fy-all"
              label="All FYs"
              variant={selectedFy === "" ? "selected" : "outline"}
              disabled={isBusy}
              onPress={() => setSelectedFy("")}
            />
            {(taxSummary?.available_financial_years ?? []).map((fy) => (
              <ActionChip
                key={fy}
                testID={`mobile-tax-fy-${fy}`}
                label={fy}
                variant={selectedFy === fy ? "selected" : "outline"}
                disabled={isBusy}
                onPress={() => setSelectedFy(fy)}
              />
            ))}
          </View>
          {taxSummary ? (
            <View style={{ gap: 4, marginTop: 8 }}>
              <Text style={styles.body}>
                Taxable Value:{" "}
                {formatInrMinor(taxSummary.totals.taxable_total_minor)}
              </Text>
              <Text style={styles.muted}>
                CGST {formatInrMinor(taxSummary.totals.cgst_total_minor)} · SGST{" "}
                {formatInrMinor(taxSummary.totals.sgst_total_minor)} · IGST{" "}
                {formatInrMinor(taxSummary.totals.igst_total_minor)}
              </Text>
              <Text style={styles.body}>
                Total Paid:{" "}
                {formatInrMinor(taxSummary.totals.amount_paid_minor)} · Pending
                Balance: {formatInrMinor(taxSummary.totals.outstanding_minor)}
              </Text>
              <Text style={styles.muted}>
                {taxSummary.totals.paid_count} paid ·{" "}
                {taxSummary.totals.pending_count} pending (FY{" "}
                {taxSummary.financial_year})
              </Text>
            </View>
          ) : null}
        </SurfaceCard>

        {taxSummary && taxSummary.invoices.length > 0
          ? taxSummary.invoices.map((row) => (
              <SurfaceCard
                key={row.id}
                testID={`mobile-tax-invoice-${row.id}`}
              >
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: 8,
                  }}
                >
                  <Text style={[styles.heading, { flex: 1, minWidth: 0 }]}>
                    {row.invoice_number}
                  </Text>
                  <StatusMarker status={row.status} />
                </View>
                <Text style={styles.muted}>
                  {row.financial_year} · Issued {row.issued_on} · SAC{" "}
                  {row.sac_code}
                </Text>
                <Text style={styles.muted}>
                  Taxable {formatInrMinor(row.taxable_amount_minor)} · CGST{" "}
                  {formatInrMinor(row.cgst_amount_minor)} · SGST{" "}
                  {formatInrMinor(row.sgst_amount_minor)} · IGST{" "}
                  {formatInrMinor(row.igst_amount_minor)} · Total{" "}
                  {formatInrMinor(row.total_amount_minor)}
                </Text>
              </SurfaceCard>
            ))
          : null}
      </View>

      <SectionRule title="Billing & GSTIN Profile" />
      <SurfaceCard testID="mobile-billing-profile-card">
        <Text style={styles.heading}>Tax Invoice & Buyer Details</Text>
        <Text style={styles.muted}>
          These buyer details appear on every automated GST Tax Invoice and
          Payment Receipt for your Input Tax Credit claims.
        </Text>
        <FocusedInput
          testID="mobile-profile-name-input"
          label="Legal / Billing Name"
          value={billingName}
          onChangeText={(v) => {
            setProfileDirty(true);
            setBillingName(v);
          }}
          placeholder="Sharma & Associates LLP"
          editable={!isBusy}
        />
        <FocusedInput
          testID="mobile-profile-email-input"
          label="Billing Email"
          value={billingEmail}
          onChangeText={(v) => {
            setProfileDirty(true);
            setBillingEmail(v);
          }}
          keyboardType="email-address"
          autoCapitalize="none"
          placeholder="accounts@yourfirm.in"
          editable={!isBusy}
        />
        <FocusedInput
          testID="mobile-profile-phone-input"
          label="Billing Phone"
          value={billingPhone}
          onChangeText={(v) => {
            setProfileDirty(true);
            setBillingPhone(v);
          }}
          keyboardType="phone-pad"
          placeholder="+91 98XXXXXXXX"
          editable={!isBusy}
        />
        <FocusedInput
          testID="mobile-profile-gstin-input"
          label="Buyer GSTIN (optional)"
          value={gstin}
          onChangeText={(v) => {
            setProfileDirty(true);
            setGstin(v.toUpperCase());
          }}
          autoCapitalize="characters"
          maxLength={15}
          placeholder="09AANCM5923C1ZD"
          editable={!isBusy}
        />
        <FocusedInput
          testID="mobile-profile-pan-input"
          label="PAN"
          value={pan}
          onChangeText={(v) => {
            setProfileDirty(true);
            setPan(v.toUpperCase());
          }}
          autoCapitalize="characters"
          maxLength={10}
          placeholder="AANCM5923C"
          editable={!isBusy}
        />
        <FocusedInput
          testID="mobile-profile-state-input"
          label="State (Place of Supply)"
          value={billingState}
          onChangeText={(v) => {
            setProfileDirty(true);
            setBillingState(v);
          }}
          placeholder="Uttar Pradesh"
          editable={!isBusy}
        />
        <Text style={styles.fieldLabel}>Billing Mode</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {BILLING_MODE_OPTIONS.map((opt) => (
            <ActionChip
              key={opt.value}
              testID={`mobile-profile-mode-${opt.value}`}
              label={opt.label}
              variant={billingMode === opt.value ? "selected" : "outline"}
              disabled={isBusy}
              onPress={() => {
                setProfileDirty(true);
                setBillingMode(opt.value);
              }}
            />
          ))}
        </View>
        <FocusedInput
          testID="mobile-profile-low-balance-input"
          label="Low-Balance Alert Threshold (INR)"
          value={lowBalanceRupees}
          onChangeText={(v) => {
            setProfileDirty(true);
            setLowBalanceRupees(v);
          }}
          keyboardType="decimal-pad"
          placeholder="250"
          editable={!isBusy}
          error={lowBalanceState.error}
        />
        <View style={{ marginTop: 8 }}>
          <ActionChip
            testID="mobile-profile-save-btn"
            label={
              busyAction === "profile"
                ? "Saving Profile..."
                : "Save Billing & GST Profile"
            }
            variant="primary"
            disabled={isBusy || lowBalanceState.error !== null}
            onPress={() => void handleSaveProfile()}
          />
        </View>
      </SurfaceCard>

      <ConfirmSheet
        testID={confirmModalCopy?.testID ?? "mobile-billing-confirm"}
        visible={Boolean(confirmModalCopy)}
        title={confirmModalCopy?.title ?? ""}
        message={confirmModalCopy?.message ?? ""}
        confirmLabel={confirmModalCopy?.confirmLabel ?? "Confirm"}
        destructive={Boolean(confirmModalCopy?.destructive)}
        busy={isBusy}
        error={confirmError}
        onCancel={() => {
          setConfirmError(null);
          setConfirmAction(null);
        }}
        onConfirm={() => void handleConfirmDestructiveAction()}
      />

      <MfaStepUpSheet
        testID="mobile-billing-mfa-sheet"
        visible={Boolean(mfaChallenge)}
        purpose="Verify multi-factor authentication to export this billing document."
        busy={mfaBusy}
        error={mfaError}
        onClose={() => {
          if (!mfaBusy) {
            setMfaError(null);
            setMfaChallenge(null);
          }
        }}
        onSubmit={handleMfaStepUpSubmit}
      />
    </ScrollView>
  );
}
