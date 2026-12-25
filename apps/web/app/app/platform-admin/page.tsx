"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BarChart3,
  Building2,
  CalendarPlus,
  CreditCard,
  Loader2,
  ShieldCheck,
  Languages,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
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
import { SettingsViews } from "@/components/app/HubViews";
import { PageHeader } from "@/components/ui/PageHeader";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage } from "@/lib/api/config";
import {
  extendPlatformCompanyTrial,
  fetchPlatformEnrollments,
  fetchPlatformMarginAlerts,
  fetchPlatformOverview,
  fetchPlatformTrials,
} from "@/lib/api/endpoints";
import type { PlatformTrialRecord } from "@/lib/api/schemas-billing";
import { formatLimit, formatMoneyMinor } from "@/lib/billing-format";
import { useCapability } from "@/lib/capabilities";
import { formatLegalDateTimeInZone } from "@/lib/dates";
import { codeLabel } from "@/lib/display-labels";

const TRIAL_EXTENSION_PRESETS = [
  { days: 14, label: "+14 days" },
  { days: 30, label: "+1 month (30 days)" },
  { days: 60, label: "+2 months (60 days)" },
  { days: 90, label: "+3 months (90 days)" },
] as const;

const sourceLabels: Record<string, string> = {
  homepage: "Homepage", pricing_page: "Pricing", solo_lawyers: "Solo lawyers",
  law_firms: "Law firms", general_counsels: "General counsels", guide: "Guide",
  resource: "Resource", demo: "Demo", legacy_api: "Legacy public API",
};
const roleLabels: Record<string, string> = {
  solo_advocate: "Solo advocate", partner: "Partner", associate: "Associate",
  general_counsel: "General counsel", legal_ops: "Legal operations", other: "Other",
  not_specified: "Not specified",
};
const intentLabels: Record<string, string> = {
  demo: "Demo discussion", pilot: "Pilot discussion", pricing: "Pricing discussion",
  not_specified: "Not specified",
};
const notificationLabels: Record<string, string> = {
  pending: "Pending", sending: "In progress", retry_pending: "Retry pending",
  exhausted: "Attempts exhausted", sent: "Sent (transport accepted)",
};

function MetricCard({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: string;
  icon: LucideIcon;
}) {
  return (
    <div className="rounded-lg border border-[var(--color-line)] bg-white p-4 shadow-[var(--shadow-soft)]">
      <div className="flex items-center justify-between gap-3">
        <div className="text-sm text-[var(--color-mute)]">{label}</div>
        <Icon className="h-4 w-4 text-[var(--color-brand-700)]" aria-hidden />
      </div>
      <div className="mt-2 text-2xl font-semibold text-[var(--color-ink)]">{value}</div>
    </div>
  );
}

export default function PlatformAdminPage() {
  const canPlatform = useCapability("platform:admin");
  const queryClient = useQueryClient();
  const [selectedTrial, setSelectedTrial] = useState<PlatformTrialRecord | null>(null);
  const [extensionDays, setExtensionDays] = useState("30");
  const [extensionReason, setExtensionReason] = useState("");
  const overviewQuery = useQuery({
    queryKey: ["platform-admin", "overview"],
    queryFn: fetchPlatformOverview,
    enabled: canPlatform,
  });
  const enrollmentsQuery = useQuery({
    queryKey: ["platform-admin", "enrollments"],
    queryFn: fetchPlatformEnrollments,
    enabled: canPlatform,
  });
  const alertsQuery = useQuery({
    queryKey: ["platform-admin", "margin-alerts"],
    queryFn: fetchPlatformMarginAlerts,
    enabled: canPlatform,
  });
  const trialsQuery = useQuery({
    queryKey: ["platform-admin", "trials"],
    queryFn: () => fetchPlatformTrials({ limit: 50 }),
    enabled: canPlatform,
  });
  const extendTrialMutation = useMutation({
    mutationFn: ({
      companyId,
      days,
      reason,
    }: {
      companyId: string;
      days: number;
      reason: string;
    }) => extendPlatformCompanyTrial(companyId, { extension_days: days, reason }),
    onSuccess: (updated, vars) => {
      toast.success(`Extended trial for ${updated.company_name} by ${vars.days} days.`);
      setSelectedTrial(null);
      setExtensionReason("");
      void queryClient.invalidateQueries({ queryKey: ["platform-admin", "trials"] });
      void queryClient.invalidateQueries({ queryKey: ["platform-admin", "overview"] });
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not extend trial period."));
    },
  });

  function openTrialExtend(row: PlatformTrialRecord) {
    setSelectedTrial(row);
    setExtensionDays(String(Math.min(30, Math.max(1, row.extension_days_remaining))));
    setExtensionReason("");
  }

  function submitTrialExtend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedTrial || extendTrialMutation.isPending) return;
    const trimmedDays = extensionDays.trim();
    const days = /^\d+$/.test(trimmedDays) ? Number(trimmedDays) : Number.NaN;
    if (!Number.isInteger(days) || days < 1 || days > selectedTrial.extension_days_remaining) {
      toast.error(`Enter between 1 and ${selectedTrial.extension_days_remaining} days.`);
      return;
    }
    const reason = extensionReason.trim();
    if (reason.length < 3) {
      toast.error("Provide a short reason (at least 3 characters).");
      return;
    }
    extendTrialMutation.mutate({ companyId: selectedTrial.company_id, days, reason });
  }

  if (!canPlatform) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          title="Access denied"
          description="Platform administration is restricted to the configured founder super-admin."
        />
        <Card>
          <CardHeader>
            <CardTitle as="h2">Founder-only console</CardTitle>
            <CardDescription>
              Workspace owner and tenant admin roles do not grant this access.
            </CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  const overview = overviewQuery.data;
  const alerts = alertsQuery.data?.alerts ?? overview?.margin_alerts ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Platform admin"
        description="Cross-tenant billing, revenue, costs, margins, enrollment, and provider reconciliation."
        actions={
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button href="/app/platform-admin/integrations" variant="outline">
              Integrations
            </Button>
            <Button href="/app/platform-admin/costs" variant="outline">
              Costs
            </Button>
            <Button href="/app/platform-admin/profit" variant="outline">
              Profit dashboard
            </Button>
            <Button href="/app/platform-admin/paid-production" variant="outline">
              Paid safety
            </Button>
            <Button href="/app/platform-admin/provider-events" variant="outline">
              Provider events
            </Button>
            <Button href="/app/platform-admin/forum-aliases" variant="outline">
              <Languages className="h-4 w-4" aria-hidden />
              Forum aliases
            </Button>
          </div>
        }
      />
      <SettingsViews current="platform-admin" />

      {overviewQuery.isPending ? (
        <Card>
          <CardContent className="flex items-center gap-2 text-sm text-[var(--color-mute)]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Loading platform overview...
          </CardContent>
        </Card>
      ) : null}

      {overview ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <MetricCard
            label="Monthly recurring revenue"
            value={formatMoneyMinor(overview.mrr_minor)}
            icon={CreditCard}
          />
          <MetricCard
            label="Annual recurring revenue"
            value={formatMoneyMinor(overview.arr_minor)}
            icon={BarChart3}
          />
          <MetricCard
            label="Gross profit"
            value={formatMoneyMinor(overview.gross_profit_minor)}
            icon={ShieldCheck}
          />
          <MetricCard
            label="Gross margin"
            value={
              overview.gross_margin_bps === null
                ? "n/a"
                : `${(overview.gross_margin_bps / 100).toFixed(1)}%`
            }
            icon={Building2}
          />
        </div>
      ) : null}

      {overview ? (
        <div className="grid gap-6 lg:grid-cols-[0.9fr_1.1fr]">
          <Card>
            <CardHeader>
              <CardTitle as="h2">Operating counters</CardTitle>
              <CardDescription>Founder-only platform metrics.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex justify-between gap-3">
                <span className="text-[var(--color-mute)]">Active subscriptions</span>
                <span className="font-medium">{formatLimit(overview.active_subscriptions)}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[var(--color-mute)]">Trials</span>
                <span className="font-medium">{formatLimit(overview.trial_count)}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[var(--color-mute)]">Failed payments</span>
                <span className="font-medium">{formatLimit(overview.failed_payments)}</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[var(--color-mute)]">Variable costs</span>
                <span className="font-medium">
                  {formatMoneyMinor(overview.total_variable_cost_minor)}
                </span>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-start justify-between gap-4">
              <div>
                <CardTitle as="h2">Margin and loss-risk alerts</CardTitle>
                <CardDescription>
                  Internal cost and profit visibility is restricted to platform admin.
                </CardDescription>
              </div>
              <AlertTriangle className="h-5 w-5 text-[var(--color-warning-700)]" aria-hidden />
            </CardHeader>
            <CardContent className="space-y-3">
              {alerts.map((alert, index) => (
                <div
                  key={String(alert.company_id ?? alert.plan_code ?? index)}
                  className="rounded-lg border border-[var(--color-line)] p-3 text-sm text-[var(--color-warning-700)]"
                >
                  <div className="font-semibold">
                    {String(alert.company_name ?? alert.plan_code ?? "Margin alert")}
                  </div>
                  <div className="mt-1">
                    {String(alert.message ?? alert.reason ?? "Review contribution margin.")}
                  </div>
                </div>
              ))}
              {alerts.length === 0 ? (
                <div className="text-sm text-[var(--color-mute)]">
                  No active margin alerts.
                </div>
              ) : null}
            </CardContent>
          </Card>
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle as="h2">Recent enrollments</CardTitle>
          <CardDescription>Trial starts and saved public demo, pilot and pricing requests.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="relative min-w-0 overflow-x-auto">
            <table aria-label="Recent enrollments" className="min-w-full text-left text-sm">
              <thead className="border-b border-[var(--color-line)] text-xs text-[var(--color-mute)]">
                <tr>
                  <th className="py-2 pr-4">Company</th>
                  <th className="py-2 pr-4">Contact</th>
                  <th className="py-2 pr-4">Request</th>
                  <th className="py-2 pr-4">Segment</th>
                  <th className="py-2 pr-4">Plan</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Notification</th>
                </tr>
              </thead>
              <tbody>
                {(enrollmentsQuery.data?.enrollments ?? []).map((row) => {
                  const attribution = row.attribution;
                  const notification = row.demo_notification;
                  const source = attribution?.entry_point ?? row.source;
                  const state = notification?.notification_status;
                  const approvalPending = notification?.last_error_code === "sender_approval_pending";
                  return <tr key={row.id} className="border-b border-[var(--color-line-2)] align-top">
                    <td className="py-3 pr-4">{row.company_name ?? row.company_id ?? "-"}</td>
                    <td className="min-w-[14rem] max-w-[20rem] break-words py-3 pr-4">
                      <div className="font-medium">{row.contact_name ?? "Name not provided"}</div>
                      <div className="text-xs text-[var(--color-mute)]">{row.contact_email ?? "Email not provided"}</div>
                      {row.contact_mobile ? <div className="mt-1 text-xs">{row.contact_mobile}</div> : null}
                      {row.notes ? <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed">{row.notes}</p> : null}
                    </td>
                    <td className="min-w-[12rem] max-w-[18rem] break-words py-3 pr-4">
                      <div>{source ? sourceLabels[source] ?? source : "Not recorded"}</div>
                      <div className="mt-1 text-xs">Role: {attribution?.role ? roleLabels[attribution.role] ?? codeLabel(attribution.role) : "Not specified"}</div>
                      <div className="text-xs">Intent: {attribution?.intent ? intentLabels[attribution.intent] ?? attribution.intent : "Not specified"}</div>
                      <div className="mt-1 text-xs text-[var(--color-mute)]">{attribution?.attribution_qualified ? "First-party request" : "Unqualified attribution"}</div>
                      <div className="mt-2 break-all text-xs text-[var(--color-mute)]">Reference: {row.id}</div>
                    </td>
                    <td className="py-3 pr-4">{row.segment}</td>
                    <td className="py-3 pr-4">{row.selected_plan ?? "-"}</td>
                    <td className="py-3 pr-4">
                      <Badge tone="brand">{codeLabel(row.status)}</Badge>
                    </td>
                    <td className="min-w-[12rem] max-w-[18rem] break-words py-3 pr-4">
                      <div>{approvalPending ? "Pending sender approval" : state ? notificationLabels[state] ?? state : "Not recorded"}</div>
                      {notification?.attempts !== undefined ? <div className="mt-1 text-xs">{notification.attempts} attempts</div> : null}
                      {notification?.last_error_code ? <div className="mt-1 text-xs text-[var(--color-mute)]">Error code: {notification.last_error_code}</div> : null}
                      {approvalPending ? <div className="mt-1 text-xs text-[var(--color-mute)]">No delivery confirmed.</div> : null}
                    </td>
                  </tr>;
                })}
                {enrollmentsQuery.isPending || enrollmentsQuery.isError || (enrollmentsQuery.data?.enrollments ?? []).length === 0 ? (
                  <tr>
                    <td className="py-4 text-[var(--color-mute)]" colSpan={7}>
                      {enrollmentsQuery.isPending ? "Loading enrollments..." : enrollmentsQuery.isError ? "Unable to load enrollments." : "No enrollment activity yet."}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
          <div className="mt-4">
            <Link
              href="/app/platform-admin/profit"
              className="text-sm font-medium text-[var(--color-brand-700)]"
            >
              Open company profitability table
            </Link>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle as="h2">Trial workspaces</CardTitle>
          <CardDescription>
            Increase an active or expired trial period by up to 90 days (3 months) total.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {selectedTrial ? (
            <form
              onSubmit={submitTrialExtend}
              aria-label="Extend trial period"
              className="max-w-2xl space-y-4 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] p-4"
            >
              <div className="space-y-1">
                <div className="font-semibold text-[var(--color-ink)]">
                  Extend trial for {selectedTrial.company_name}
                </div>
                <div className="text-xs text-[var(--color-mute)]">
                  {selectedTrial.extension_days_remaining} of {selectedTrial.max_extension_days}{" "}
                  extension days remaining
                </div>
              </div>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Quick trial duration presets">
                {TRIAL_EXTENSION_PRESETS.map((preset) => (
                  <Button
                    key={preset.days}
                    type="button"
                    size="sm"
                    variant={Number.parseInt(extensionDays, 10) === preset.days ? "primary" : "outline"}
                    disabled={
                      extendTrialMutation.isPending ||
                      preset.days > selectedTrial.extension_days_remaining
                    }
                    onClick={() => setExtensionDays(String(preset.days))}
                  >
                    {preset.label}
                  </Button>
                ))}
              </div>
              <div className="grid gap-4 sm:grid-cols-[11rem_minmax(0,1fr)]">
                <div className="space-y-1.5">
                  <Label htmlFor="founder-trial-days">
                    Days (1–{selectedTrial.extension_days_remaining})
                  </Label>
                  <Input
                    id="founder-trial-days"
                    type="number"
                    min={1}
                    max={selectedTrial.extension_days_remaining}
                    required
                    disabled={extendTrialMutation.isPending}
                    value={extensionDays}
                    onChange={(event) => setExtensionDays(event.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="founder-trial-reason">Reason</Label>
                  <Textarea
                    id="founder-trial-reason"
                    required
                    minLength={3}
                    maxLength={500}
                    rows={2}
                    placeholder="e.g. Extended pilot for firm evaluation"
                    disabled={extendTrialMutation.isPending}
                    value={extensionReason}
                    onChange={(event) => setExtensionReason(event.target.value)}
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={extendTrialMutation.isPending}>
                  <CalendarPlus className="h-4 w-4" aria-hidden />
                  {extendTrialMutation.isPending ? "Extending..." : "Confirm trial extension"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={extendTrialMutation.isPending}
                  onClick={() => setSelectedTrial(null)}
                >
                  Cancel
                </Button>
              </div>
            </form>
          ) : null}

          <div className="relative min-w-0 overflow-x-auto @container">
            <table
              aria-label="Trial workspaces"
              className="min-w-full text-left text-sm @max-[48rem]:stacked-table"
            >
              <thead className="border-b border-[var(--color-line)] text-xs text-[var(--color-mute)]">
                <tr>
                  <th className="py-2 pr-4">Workspace</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Trial Ends (IST)</th>
                  <th className="py-2 pr-4">Extensions Used</th>
                  <th className="py-2 pr-4">Action</th>
                </tr>
              </thead>
              <tbody>
                {(trialsQuery.data?.items ?? []).map((row) => (
                  <tr key={row.company_id} className="border-b border-[var(--color-line-2)] align-top">
                    <td data-label="Workspace" className="py-3 pr-4">
                      <div className="font-medium">{row.company_name}</div>
                      <div className="text-xs text-[var(--color-mute)]">{row.company_slug}</div>
                    </td>
                    <td data-label="Status" className="py-3 pr-4">
                      <Badge tone={row.trial_expired ? "warning" : "success"}>
                        {row.trial_expired ? "Expired trial" : "Active trial"}
                      </Badge>
                    </td>
                    <td data-label="Trial Ends (IST)" className="py-3 pr-4 tabular-nums">
                      {row.trial_end
                        ? `${formatLegalDateTimeInZone(row.trial_end, "Asia/Kolkata")} IST`
                        : "Not recorded"}
                    </td>
                    <td data-label="Extensions Used" className="py-3 pr-4 tabular-nums">
                      <div>
                        {row.extension_days_used} / {row.max_extension_days} days
                      </div>
                      <div className="text-xs text-[var(--color-mute)]">
                        {row.extension_days_remaining} days left
                      </div>
                    </td>
                    <td data-label="Action" className="py-3 pr-4">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!row.can_extend || extendTrialMutation.isPending}
                        onClick={() => openTrialExtend(row)}
                      >
                        <CalendarPlus className="h-4 w-4" aria-hidden />
                        {row.can_extend ? "Extend trial" : "3-month cap reached"}
                      </Button>
                    </td>
                  </tr>
                ))}
                {trialsQuery.isPending || trialsQuery.isError || (trialsQuery.data?.items ?? []).length === 0 ? (
                  <tr>
                    <td className="py-4 text-[var(--color-mute)]" colSpan={5}>
                      {trialsQuery.isPending
                        ? "Loading trial workspaces..."
                        : trialsQuery.isError
                          ? "Unable to load trial workspaces."
                          : "No trial workspaces right now."}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
