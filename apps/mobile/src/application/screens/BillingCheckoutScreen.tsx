import React, { useCallback, useMemo, useState } from "react";
import {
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
  CounterStrip,
  FocusedInput,
  InlineBanner,
  RegisterHeader,
  SectionRule,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
  useToast,
} from "../../components/BoundRegister";
import { Empty } from "../../components/Content";
import { colors, fonts, radii, styles, target } from "../../components/theme";
import {
  computeWalletTopupBreakdown,
  formatInrMinor,
  isInAppCheckoutAllowedForPlatform,
  isSafeCheckoutRedirectUrl,
  type MobileBillingRepository,
} from "../../domain/billing";
import { mutationFailureMessage } from "../../domain/repository";
import { useResource } from "../useResource";

const WALLET_PRESETS_RUPEES = [500, 1000, 2500, 5000] as const;

export function BillingCheckoutScreen({
  repo,
  capabilities,
}: {
  repo: MobileBillingRepository;
  capabilities?: string[];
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
            Workspace subscription and payment controls are not available in this
            iOS app.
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
          title="Billing & Wallet"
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

  return <AndroidBillingCheckoutContent repo={repo} />;
}

function AndroidBillingCheckoutContent({
  repo,
}: {
  repo: MobileBillingRepository;
}) {
  const toast = useToast();
  const [selectedRupees, setSelectedRupees] = useState<string>("1000");
  const [selectedPlanCode, setSelectedPlanCode] = useState<string>("");
  const [couponCode, setCouponCode] = useState<string>("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const currentRes = useResource(
    "mobile-billing-current",
    (signal) => repo.getCurrent(signal),
  );
  const plansRes = useResource(
    "mobile-billing-plans",
    (signal) => repo.getPlans(signal),
  );
  const ledgerRes = useResource(
    "mobile-wallet-ledger",
    (signal) => repo.listWalletLedger({ limit: 50 }, signal),
  );
  const invoicesRes = useResource(
    "mobile-billing-invoices",
    (signal) => repo.listInvoices(signal),
  );

  const parsedRupees = useMemo(() => {
    const num = Number(selectedRupees.replace(/,/g, "").trim());
    if (!Number.isFinite(num) || num <= 0) return 0;
    return Math.round(num);
  }, [selectedRupees]);

  const topupBreakdown = useMemo(
    () => computeWalletTopupBreakdown(parsedRupees * 100),
    [parsedRupees],
  );

  const openCheckoutBrowser = useCallback(
    async (url: string | null | undefined, fallbackMessage: string) => {
      if (isSafeCheckoutRedirectUrl(url)) {
        await WebBrowser.openBrowserAsync(url);
        setStatusMessage("Returned from checkout. Pull down to refresh status.");
        currentRes.reload();
        ledgerRes.reload();
        invoicesRes.reload();
      } else {
        setStatusMessage(fallbackMessage);
      }
    },
    [currentRes, invoicesRes, ledgerRes],
  );

  const current =
    currentRes.resource.state === "ready" ? currentRes.resource.data : null;
  const plans =
    plansRes.resource.state === "ready" ? plansRes.resource.data : [];
  const paidPlans = useMemo(
    () => plans.filter((p) => p.monthly_amount_minor !== null),
    [plans],
  );
  const ledger =
    ledgerRes.resource.state === "ready" ? ledgerRes.resource.data : null;
  const invoices =
    invoicesRes.resource.state === "ready" ? invoicesRes.resource.data : [];

  const activePlanCode =
    selectedPlanCode ||
    paidPlans[0]?.plan_code ||
    (current?.plan_code &&
    paidPlans.some((p) => p.plan_code === current.plan_code)
      ? current.plan_code
      : undefined) ||
    "solo_pro";

  const handleLoadWallet = async () => {
    if (busyAction !== null) return;
    if (topupBreakdown.wallet_credit_minor < 10000) {
      toast.show("Minimum wallet top-up is ₹100.", "error");
      return;
    }
    if (topupBreakdown.wallet_credit_minor > 50_000_000) {
      toast.show("Maximum single wallet top-up is ₹5,00,000.", "error");
      return;
    }
    setBusyAction("wallet");
    setStatusMessage(null);
    try {
      const res = await repo.createWalletTopup({
        amount_minor: topupBreakdown.wallet_credit_minor,
      });
      toast.show(res.next_action, "success");
      await openCheckoutBrowser(res.provider_checkout_url, res.next_action);
    } catch (error) {
      toast.show(mutationFailureMessage(error), "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handleStartUpiMandate = async () => {
    if (busyAction !== null) return;
    setBusyAction("mandate");
    setStatusMessage(null);
    try {
      const res = await repo.createUpiMandate({
        plan_code: activePlanCode,
        interval: "month",
      });
      toast.show(res.next_action, "success");
      await openCheckoutBrowser(res.provider_checkout_url, res.next_action);
    } catch (error) {
      toast.show(mutationFailureMessage(error), "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handlePlanCheckout = async () => {
    if (busyAction !== null) return;
    setBusyAction("plan");
    setStatusMessage(null);
    try {
      const res = await repo.createPlanCheckout({
        plan_code: activePlanCode,
        interval: "month",
        coupon_code: couponCode.trim() || undefined,
      });
      toast.show(res.next_action, "success");
      await openCheckoutBrowser(res.provider_checkout_url, res.next_action);
    } catch (error) {
      toast.show(mutationFailureMessage(error), "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handleMandateAction = async (
    action: "pause" | "resume" | "cancel" | "sync",
  ) => {
    if (busyAction !== null) return;
    setBusyAction(`mandate-${action}`);
    try {
      const res = await repo.manageUpiMandate(action);
      toast.show(
        `Mandate status: ${formatEnumLabel(res.mandate_status ?? action)}`,
        "success",
      );
      currentRes.reload();
    } catch (error) {
      toast.show(mutationFailureMessage(error), "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handlePayInvoice = async (invoiceId: string, sendEmail: boolean) => {
    if (busyAction !== null) return;
    setBusyAction(`inv-${invoiceId}-${sendEmail ? "email" : "pay"}`);
    try {
      const res = await repo.createInvoicePayLink(invoiceId, sendEmail);
      const msg = sendEmail
        ? res.emailed
          ? "Payment link emailed."
          : "Payment link ready."
        : "Opening Pine Labs payment link...";
      toast.show(msg, "success");
      if (!sendEmail) {
        await openCheckoutBrowser(res.payment_link_url, msg);
      } else {
        setStatusMessage(msg);
      }
    } catch (error) {
      toast.show(mutationFailureMessage(error), "error");
    } finally {
      setBusyAction(null);
    }
  };

  const refreshing =
    currentRes.resource.state === "loading" ||
    ledgerRes.resource.state === "loading" ||
    invoicesRes.resource.state === "loading";

  const mandateStatusLower = (current?.mandate_status ?? "").toLowerCase();
  const canPauseMandate = mandateStatusLower === "active";
  const canResumeMandate = mandateStatusLower === "paused";
  const canCancelMandate =
    mandateStatusLower !== "" &&
    mandateStatusLower !== "cancelled" &&
    mandateStatusLower !== "canceled" &&
    mandateStatusLower !== "expired";

  return (
    <ScrollView
      testID="screen-android-billing-checkout"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            currentRes.reload();
            plansRes.reload();
            ledgerRes.reload();
            invoicesRes.reload();
          }}
        />
      }
    >
      <RegisterHeader
        eyebrow="Android Checkout · Pine Labs"
        title="Billing & Wallet"
        subtitle="Cards, UPI, UPI AutoPay monthly mandate, GST invoices & timestamped usage passbook"
      />

      {statusMessage ? (
        <InlineBanner
          tone="info"
          title="Checkout update"
          message={statusMessage}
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
              value: current.mandate_status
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
          100% of loaded amount is credited to your wallet. 18% GST is invoiced
          immediately for Input Tax Credit; usage deductions are net of GST.
        </Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
          {WALLET_PRESETS_RUPEES.map((amount) => (
            <ActionChip
              key={amount}
              testID={`mobile-wallet-preset-${amount}`}
              label={`₹${amount.toLocaleString("en-IN")}`}
              variant={parsedRupees === amount ? "selected" : "outline"}
              disabled={busyAction !== null}
              onPress={() => setSelectedRupees(String(amount))}
            />
          ))}
        </View>
        <View style={{ marginTop: 10 }}>
          <FocusedInput
            label="Custom Wallet Credit (INR)"
            value={selectedRupees}
            onChangeText={setSelectedRupees}
            keyboardType="numeric"
            placeholder="1000"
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
          <Text style={{ color: colors.ink, fontFamily: fonts.sansSemiBold, fontSize: 15 }}>
            Total Payable: {formatInrMinor(topupBreakdown.total_payable_minor)}
          </Text>
        </View>
        <Pressable
          testID="mobile-load-wallet-btn"
          accessibilityRole="button"
          disabled={busyAction !== null}
          onPress={handleLoadWallet}
          style={({ pressed }) => ({
            marginTop: 12,
            minHeight: target,
            borderRadius: radii.md,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: pressed ? colors.brandDark : colors.brand,
            opacity: busyAction !== null ? 0.6 : 1,
          })}
        >
          <Text style={{ color: colors.surface, fontFamily: fonts.sansSemiBold, fontSize: 15 }}>
            {busyAction === "wallet"
              ? "Opening Pine Labs Checkout..."
              : `Load Wallet (${formatInrMinor(topupBreakdown.total_payable_minor)})`}
          </Text>
        </Pressable>
      </SurfaceCard>

      <SectionRule title="Monthly Subscription & UPI AutoPay" />
      <SurfaceCard testID="mobile-upi-mandate-card">
        <Text style={styles.heading}>Recurring UPI AutoPay Mandate</Text>
        <Text style={styles.muted}>
          Automate your monthly subscription via UPI AutoPay (GPay, PhonePe,
          Paytm, BHIM) or pay once via Cards / UPI / NetBanking.
        </Text>
        {paidPlans.length > 0 ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
            {paidPlans.map((plan) => (
              <ActionChip
                key={plan.plan_code}
                label={`${plan.display_name} (${formatInrMinor(plan.monthly_amount_minor ?? 0)}/mo)`}
                variant={activePlanCode === plan.plan_code ? "selected" : "outline"}
                disabled={busyAction !== null}
                onPress={() => setSelectedPlanCode(plan.plan_code)}
              />
            ))}
          </View>
        ) : null}
        <View style={{ marginTop: 10 }}>
          <FocusedInput
            label="Coupon code (optional)"
            value={couponCode}
            onChangeText={setCouponCode}
            placeholder="PROMO2026"
            autoCapitalize="characters"
          />
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
          <ActionChip
            testID="mobile-upi-mandate-btn"
            label={
              busyAction === "mandate"
                ? "Creating Mandate..."
                : "Enable Monthly UPI AutoPay"
            }
            variant="primary"
            disabled={busyAction !== null}
            onPress={handleStartUpiMandate}
          />
          <ActionChip
            testID="mobile-plan-checkout-btn"
            label={
              busyAction === "plan" ? "Starting..." : "One-Time Cards / UPI"
            }
            disabled={busyAction !== null}
            onPress={handlePlanCheckout}
          />
        </View>
        {current?.mandate_status ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
            {canPauseMandate ? (
              <ActionChip
                testID="mobile-mandate-pause"
                label="Pause Mandate"
                disabled={busyAction !== null}
                onPress={() => handleMandateAction("pause")}
              />
            ) : null}
            {canResumeMandate ? (
              <ActionChip
                testID="mobile-mandate-resume"
                label="Resume Mandate"
                disabled={busyAction !== null}
                onPress={() => handleMandateAction("resume")}
              />
            ) : null}
            <ActionChip
              testID="mobile-mandate-sync"
              label="Sync Status"
              disabled={busyAction !== null}
              onPress={() => handleMandateAction("sync")}
            />
            {canCancelMandate ? (
              <ActionChip
                testID="mobile-mandate-cancel"
                label="Cancel Mandate"
                disabled={busyAction !== null}
                onPress={() => handleMandateAction("cancel")}
              />
            ) : null}
          </View>
        ) : null}
      </SurfaceCard>

      <SectionRule title="GST Invoices & Pending Payments" />
      <View testID="mobile-invoices-section" style={{ gap: 10 }}>
        {invoices.length === 0 ? (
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
            return (
              <SurfaceCard key={inv.id} testID={`mobile-invoice-${inv.id}`}>
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <Text style={styles.heading}>{inv.invoice_number}</Text>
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
                {isPending ? (
                  <View style={{ flexDirection: "row", gap: 8, marginTop: 10 }}>
                    <ActionChip
                      testID={`mobile-invoice-pay-${inv.id}`}
                      label="Pay Now"
                      variant="primary"
                      disabled={busyAction !== null}
                      onPress={() => handlePayInvoice(inv.id, false)}
                    />
                    <ActionChip
                      testID={`mobile-invoice-email-${inv.id}`}
                      label="Email Payment Link"
                      disabled={busyAction !== null}
                      onPress={() => handlePayInvoice(inv.id, true)}
                    />
                  </View>
                ) : null}
              </SurfaceCard>
            );
          })
        )}
      </View>

      <SectionRule title="Wallet Usage & Deduction Passbook" />
      <View testID="mobile-wallet-passbook" style={{ gap: 8 }}>
        {!ledger || ledger.entries.length === 0 ? (
          <Empty
            title="No wallet transactions yet"
            message="Every wallet top-up and credit deduction appears here with its exact date, time, and narration."
          />
        ) : (
          ledger.entries.map((entry) => {
            const isCredit = entry.direction === "credit";
            return (
              <SurfaceCard key={entry.id}>
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <Text style={[styles.body, { flex: 1 }]}>
                    {entry.narration}
                  </Text>
                  <Text
                    style={{
                      fontFamily: fonts.sansSemiBold,
                      color: isCredit ? colors.success : colors.danger,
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
              </SurfaceCard>
            );
          })
        )}
      </View>
    </ScrollView>
  );
}
