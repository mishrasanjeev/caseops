"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  KeyRound,
  Loader2,
  ReceiptText,
  ShieldAlert,
} from "lucide-react";
import { toast } from "sonner";

import { PineLabsReconciliationPanel } from "@/components/platform/PineLabsReconciliationPanel";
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
import { PageHeader } from "@/components/ui/PageHeader";
import { apiErrorMessage } from "@/lib/api/config";
import {
  fetchMarginReadiness,
  fetchPasswordResetReadiness,
  fetchPineLabsUatReadiness,
  fetchPlatformFinanceReport,
  fetchPlatformProductionReadiness,
  fetchPlatformSupportMatrix,
  fetchSecretRotationReadiness,
  fetchProductionBillingSignoff,
  recordPineLabsActivationDecision,
} from "@/lib/api/endpoints";
import type {
  CaseTrackingSupportMatrixAdminResponse,
  MarginReadinessResponse,
  PasswordResetReadinessResponse,
  PineLabsUatReadinessResponse,
  PlatformProductionReadinessResponse,
  ProductionBillingSignoffResponse,
  SecretRotationEvidenceListResponse,
} from "@/lib/api/schemas";
import { formatMoneyExactMinor, formatMoneyMinor } from "@/lib/billing-format";
import { useCapability } from "@/lib/capabilities";
import { enumLabel } from "@/lib/display-labels";
import { formatLegalDateTime } from "@/lib/dates";

function toneForStatus(status: string | boolean): "neutral" | "brand" | "success" | "warning" {
  if (status === true || ["pass", "complete", "ready", "go"].includes(String(status))) {
    return "success";
  }
  if (["fail", "blocked", "no_go"].includes(String(status))) return "warning";
  if (["pending", "not_recorded"].includes(String(status))) return "neutral";
  return "brand";
}

function label(value: string): string {
  return enumLabel(value);
}

function valueToString(value: unknown): string {
  if (value === null || value === undefined) return "-";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return JSON.stringify(value);
}

function formatTimestamp(value: string | null | undefined): string {
  if (!value) return "-";
  const formatted = formatLegalDateTime(value);
  return formatted === "—" ? value : formatted;
}

function UnifiedProductionGates({
  readiness,
}: {
  readiness: PlatformProductionReadinessResponse | undefined;
}) {
  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-4">
        <div>
          <CardTitle as="h2">Unified production signoff</CardTitle>
          <CardDescription>
            Billing, Pine Labs, provider, finance, backup/restore, docs, and security gates.
          </CardDescription>
        </div>
        <Badge tone={readiness?.ready ? "success" : "warning"}>
          {readiness?.ready ? "Production ready" : "Not production ready"}
        </Badge>
      </CardHeader>
      <CardContent className="space-y-4">
        {(readiness?.not_ready_reasons ?? []).length > 0 ? (
          <div className="rounded-lg border border-[var(--color-line)] p-3 text-sm text-[var(--color-warning-700)]">
            <div className="font-semibold">Not production ready reasons</div>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {readiness?.not_ready_reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b border-[var(--color-line)] text-xs text-[var(--color-mute)]">
              <tr>
                <th className="py-2 pr-4">Gate</th>
                <th className="py-2 pr-4">Area</th>
                <th className="py-2 pr-4">Class</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2 pr-4">Evidence</th>
              </tr>
            </thead>
            <tbody>
              {(readiness?.gates ?? []).map((gate) => (
                <tr key={`${gate.category}-${gate.gate_code}`} className="border-b border-[var(--color-line-2)]">
                  <td className="py-3 pr-4">
                    <div className="font-medium text-[var(--color-ink)]">{gate.label}</div>
                    {gate.not_ready_reason ? (
                      <div className="mt-1 max-w-xl text-xs text-[var(--color-warning-800)]">
                        {gate.not_ready_reason}
                      </div>
                    ) : null}
                  </td>
                  <td className="py-3 pr-4">{label(gate.category)}</td>
                  <td className="py-3 pr-4">{enumLabel(gate.readiness_classification)}</td>
                  <td className="py-3 pr-4">
                    <Badge tone={gate.ready ? "success" : "warning"}>
                      {gate.ready ? "Ready" : enumLabel(gate.status)}
                    </Badge>
                  </td>
                  <td className="py-3 pr-4">{gate.evidence_ref ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}

function SecretRotationReadiness({
  readiness,
}: {
  readiness: SecretRotationEvidenceListResponse | undefined;
}) {
  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-4">
        <div>
          <CardTitle as="h2">Historical secret rotation</CardTitle>
          <CardDescription>
            Founder-only proof ledger for external provider rotation. Credential values are never stored.
          </CardDescription>
        </div>
        <Badge tone={readiness?.complete ? "success" : "warning"}>
          {readiness?.complete ? "Complete" : "Provider/UAT blocked"}
        </Badge>
      </CardHeader>
      <CardContent className="space-y-4">
        {(readiness?.not_ready_reasons ?? []).length > 0 ? (
          <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-subtle)] p-3 text-sm text-[var(--color-ink-2)]">
            {readiness?.not_ready_reasons.join(" ")}
          </div>
        ) : null}
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b border-[var(--color-line)] text-xs text-[var(--color-mute)]">
              <tr>
                <th className="py-2 pr-4">Provider</th>
                <th className="py-2 pr-4">App</th>
                <th className="py-2 pr-4">Credential</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2 pr-4">Last Evidence</th>
                <th className="py-2 pr-4">Residual Risk</th>
              </tr>
            </thead>
            <tbody>
              {(readiness?.records ?? []).map((record) => (
                <tr key={record.id} className="border-b border-[var(--color-line-2)]">
                  <td className="py-3 pr-4 font-medium">{record.provider}</td>
                  <td className="py-3 pr-4">{record.affected_app}</td>
                  <td className="py-3 pr-4">{record.credential_label}</td>
                  <td className="py-3 pr-4">
                    <Badge tone={record.status === "validated" ? "success" : "warning"}>
                      {enumLabel(record.status)}
                    </Badge>
                    <div className="mt-1 text-xs text-[var(--color-mute)]">
                      revoked {record.old_credential_revoked ? "yes" : "no"} / validated{" "}
                      {record.validation_performed ? "yes" : "no"}
                    </div>
                  </td>
                  <td className="py-3 pr-4">{formatTimestamp(record.last_evidence_at)}</td>
                  <td className="py-3 pr-4">{record.residual_risk ?? "-"}</td>
                </tr>
              ))}
              {(readiness?.records ?? []).length === 0 ? (
                <tr>
                  <td className="py-4 text-[var(--color-mute)]" colSpan={6}>
                    No external rotation proof has been recorded.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}

function ReadinessSummary({
  pine,
  signoff,
  margin,
}: {
  pine: PineLabsUatReadinessResponse | undefined;
  signoff: ProductionBillingSignoffResponse | undefined;
  margin: MarginReadinessResponse | undefined;
}) {
  const blocked = Boolean(
    pine?.production_activation_blocked || !signoff?.complete || margin?.blocked,
  );
  return (
    <div className="grid gap-4 md:grid-cols-3">
      <div className="rounded-lg border border-[var(--color-line)] bg-white p-4 shadow-[var(--shadow-soft)]">
        <div className="flex items-center justify-between gap-3">
          <div className="text-sm text-[var(--color-mute)]">Pine Labs UAT</div>
          <Badge tone={toneForStatus(Boolean(pine?.complete))}>
            {pine?.complete ? "Complete" : "Blocked"}
          </Badge>
        </div>
        <div className="mt-2 text-2xl font-semibold text-[var(--color-ink)]">
          {pine?.missing_required_scenarios.length ?? 0} missing
        </div>
      </div>
      <div className="rounded-lg border border-[var(--color-line)] bg-white p-4 shadow-[var(--shadow-soft)]">
        <div className="flex items-center justify-between gap-3">
          <div className="text-sm text-[var(--color-mute)]">Billing signoff</div>
          <Badge tone={toneForStatus(Boolean(signoff?.complete))}>
            {signoff?.complete ? "Complete" : "Blocked"}
          </Badge>
        </div>
        <div className="mt-2 text-2xl font-semibold text-[var(--color-ink)]">
          {signoff?.missing_required_checks.length ?? 0} missing
        </div>
      </div>
      <div className="rounded-lg border border-[var(--color-line)] bg-white p-4 shadow-[var(--shadow-soft)]">
        <div className="flex items-center justify-between gap-3">
          <div className="text-sm text-[var(--color-mute)]">Activation gate</div>
          <Badge tone={blocked ? "warning" : "success"}>{blocked ? "Blocked" : "Ready"}</Badge>
        </div>
        <div className="mt-2 text-2xl font-semibold text-[var(--color-ink)]">
          {margin?.minimum_gross_margin_bps
            ? `${(margin.minimum_gross_margin_bps / 100).toFixed(0)}% floor`
            : "70% floor"}
        </div>
      </div>
    </div>
  );
}

function PineEvidenceTable({
  readiness,
  busy,
  onDecision,
}: {
  readiness: PineLabsUatReadinessResponse | undefined;
  busy: boolean;
  onDecision: (decision: "go" | "no_go") => void;
}) {
  const goBlocked = !readiness?.activation_prerequisites_met;

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-4">
        <div>
          <CardTitle as="h2">Pine Labs UAT evidence</CardTitle>
          <CardDescription>
            Scenario results come from exact-release CI and provider probes. This console cannot self-attest a pass.
          </CardDescription>
        </div>
        <ShieldAlert className="h-5 w-5 text-[var(--color-warning-700)]" aria-hidden />
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge tone={readiness?.production_activation_blocked ? "warning" : "success"}>
            {readiness?.production_activation_blocked ? "Activation blocked" : "Evidence complete"}
          </Badge>
          <Badge tone="neutral">Mode: {enumLabel(readiness?.provider_mode) || "Unknown"}</Badge>
          <Badge tone="neutral">Env: {enumLabel(readiness?.environment) || "Unknown"}</Badge>
          {readiness ? (
            <>
              <Badge tone={readiness.webhook_secret_configured ? "success" : "warning"}>
                Webhook secret: {readiness.webhook_secret_configured ? "Configured" : "Missing"}
              </Badge>
              <Badge tone={readiness.live_checkout_enabled ? "success" : "neutral"}>
                Live checkout: {readiness.live_checkout_enabled ? "Enabled" : "Disabled"}
              </Badge>
              {readiness.resolved_api_base_url ? (
                <Badge tone="neutral">API: {readiness.resolved_api_base_url}</Badge>
              ) : null}
            </>
          ) : null}
        </div>
        {(readiness?.activation_blockers ?? []).length > 0 ? (
          <div className="rounded-lg border border-[var(--color-line)] p-3 text-sm text-[var(--color-warning-700)]">
            <div className="font-semibold">Activation blockers</div>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {readiness?.activation_blockers.map((blocker) => (
                <li key={blocker}>{blocker}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b border-[var(--color-line)] text-xs text-[var(--color-mute)]">
              <tr>
                <th className="py-2 pr-4">Scenario</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2 pr-4">Order</th>
                <th className="py-2 pr-4">Webhook</th>
                <th className="py-2 pr-4">Observed</th>
              </tr>
            </thead>
            <tbody>
              {(readiness?.scenarios ?? []).map((scenario) => (
                <tr key={scenario.scenario_code} className="border-b border-[var(--color-line-2)]">
                  <td className="py-3 pr-4 font-medium">{scenario.label}</td>
                  <td className="py-3 pr-4">
                    <Badge tone={toneForStatus(scenario.result_status)}>
                      {enumLabel(scenario.result_status)}
                    </Badge>
                  </td>
                  <td className="py-3 pr-4">{scenario.provider_order_id ?? "-"}</td>
                  <td className="py-3 pr-4">{scenario.webhook_id ?? "-"}</td>
                  <td className="py-3 pr-4">{scenario.observed_at ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => onDecision("no_go")}>
            Record no-go
          </Button>
          <Button
            type="button"
            disabled={busy || goBlocked}
            onClick={() => onDecision("go")}
          >
            Record go
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function BillingSignoffTable({
  signoff,
}: {
  signoff: ProductionBillingSignoffResponse | undefined;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Machine-verified billing checks</CardTitle>
        <CardDescription>
          Exact-release CI, probes, and configuration are authoritative. Missing machine evidence fails closed.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b border-[var(--color-line)] text-xs text-[var(--color-mute)]">
              <tr>
                <th className="py-2 pr-4">Check</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2 pr-4">Evidence</th>
                <th className="py-2 pr-4">Recorded</th>
              </tr>
            </thead>
            <tbody>
              {(signoff?.checks ?? []).map((check) => (
                <tr key={check.check_code} className="border-b border-[var(--color-line-2)]">
                  <td className="py-3 pr-4 font-medium">{check.label}</td>
                  <td className="py-3 pr-4">
                    <Badge tone={toneForStatus(check.result_status)}>
                      {enumLabel(check.result_status)}
                    </Badge>
                  </td>
                  <td className="py-3 pr-4">{check.evidence_ref ?? "-"}</td>
                  <td className="py-3 pr-4">{check.recorded_at ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}

function PasswordResetReadiness({
  readiness,
}: {
  readiness: PasswordResetReadinessResponse | undefined;
}) {
  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-4">
        <div>
          <CardTitle as="h2">Password reset readiness</CardTitle>
          <CardDescription>
            Reset domain and SendGrid template metadata are visible without token or secret values.
          </CardDescription>
        </div>
        <KeyRound className="h-5 w-5 text-[var(--color-brand-700)]" aria-hidden />
      </CardHeader>
      <CardContent>
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-[var(--color-mute)]">Reset domain</dt>
            <dd className="font-medium text-[var(--color-ink)]">
              {readiness?.reset_link_domain ?? "-"}
            </dd>
          </div>
          <div>
            <dt className="text-[var(--color-mute)]">Reset path</dt>
            <dd className="font-medium text-[var(--color-ink)]">
              {readiness?.reset_path ?? "-"}
            </dd>
          </div>
          <div>
            <dt className="text-[var(--color-mute)]">Provider</dt>
            <dd>
              <Badge tone={readiness?.provider_configured ? "success" : "warning"}>
                {enumLabel(readiness?.email_provider) || "SendGrid"}:{" "}
                {readiness?.provider_configured ? "Configured" : "Blocked"}
              </Badge>
            </dd>
          </div>
          <div>
            <dt className="text-[var(--color-mute)]">Template</dt>
            <dd className="font-medium text-[var(--color-ink)]">
              {enumLabel(readiness?.template_kind) || "-"}
            </dd>
          </div>
          <div>
            <dt className="text-[var(--color-mute)]">Token TTL</dt>
            <dd className="font-medium text-[var(--color-ink)]">
              {readiness?.token_ttl_minutes ?? 60} minutes
            </dd>
          </div>
          <div>
            <dt className="text-[var(--color-mute)]">Secrets exposed</dt>
            <dd>
              <Badge tone={readiness?.secrets_exposed ? "warning" : "success"}>
                {readiness?.secrets_exposed ? "Yes" : "No"}
              </Badge>
            </dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  );
}

function MarginReadiness({ readiness }: { readiness: MarginReadinessResponse | undefined }) {
  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-4">
        <div>
          <CardTitle as="h2">Margin readiness</CardTitle>
          <CardDescription>
            Public plan activation is blocked by missing, low-margin, or unapproved estimated scenarios.
          </CardDescription>
        </div>
        <AlertTriangle className="h-5 w-5 text-[var(--color-warning-700)]" aria-hidden />
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b border-[var(--color-line)] text-xs text-[var(--color-mute)]">
              <tr>
                <th className="py-2 pr-4">Scenario</th>
                <th className="py-2 pr-4">Margin</th>
                <th className="py-2 pr-4">Estimated Costs</th>
                <th className="py-2 pr-4">Gate</th>
              </tr>
            </thead>
            <tbody>
              {(readiness?.required_scenarios ?? []).map((scenario) => (
                <tr key={scenario.scenario_code} className="border-b border-[var(--color-line-2)]">
                  <td className="py-3 pr-4 font-medium">{label(scenario.scenario_code)}</td>
                  <td className="py-3 pr-4">
                    {scenario.latest_gross_margin_bps === null
                      ? "-"
                      : `${(scenario.latest_gross_margin_bps / 100).toFixed(1)}%`}
                  </td>
                  <td className="py-3 pr-4">
                    <Badge tone={scenario.uses_unapproved_estimated_costs ? "warning" : "success"}>
                      {scenario.uses_unapproved_estimated_costs ? "Review" : "Approved actuals"}
                    </Badge>
                  </td>
                  <td className="py-3 pr-4">
                    <Badge tone={scenario.readiness_blocked ? "warning" : "success"}>
                      {scenario.missing
                        ? "Missing"
                        : scenario.readiness_blocked
                          ? "Blocked"
                          : "Ready"}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}

function FinanceExceptions({ rows }: { rows: Record<string, unknown>[] }) {
  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-4">
        <div>
          <CardTitle as="h2">Reconciliation exceptions</CardTitle>
          <CardDescription>
            Settlement, refund, credit note, chargeback, provider fee, GST, and TDS rows are exportable.
          </CardDescription>
        </div>
        <ReceiptText className="h-5 w-5 text-[var(--color-brand-700)]" aria-hidden />
      </CardHeader>
      <CardContent>
        {/* The API returns the latest 500 rows (production_safety.list_finance_rows). */}
        <CappedList
          items={rows}
          cap={8}
          noun="exceptions"
          serverLimit={500}
          testId="finance-exceptions-cap"
          className="mt-2"
        >
          {(visibleRows) => (
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b border-[var(--color-line)] text-xs text-[var(--color-mute)]">
              <tr>
                <th className="py-2 pr-4">Type</th>
                <th className="py-2 pr-4">Severity</th>
                <th className="py-2 pr-4">Status</th>
                <th className="py-2 pr-4">Reference</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row, index) => (
                <tr key={`${valueToString(row.id)}-${index}`} className="border-b border-[var(--color-line-2)]">
                  <td className="py-3 pr-4 font-medium">
                    {enumLabel(valueToString(row.exception_type ?? row.kind))}
                  </td>
                  <td className="py-3 pr-4">{enumLabel(valueToString(row.severity))}</td>
                  <td className="py-3 pr-4">
                    <Badge tone={toneForStatus(valueToString(row.status))}>
                      {enumLabel(valueToString(row.status))}
                    </Badge>
                  </td>
                  <td className="py-3 pr-4">
                    <div>
                      {valueToString(
                        row.payment_order_id ??
                          row.provider_order_id ??
                          row.provider_reference ??
                          row.id,
                      )}
                    </div>
                    {typeof row.amount_delta_minor === "number" && row.amount_delta_minor !== 0 ? (
                      <div className="mt-0.5 text-xs text-[var(--color-warning-700)]">
                        Delta:{" "}
                        {formatMoneyExactMinor(
                          row.amount_delta_minor,
                          typeof row.currency === "string" ? row.currency : "INR",
                        )}
                      </div>
                    ) : null}
                  </td>
                </tr>
              ))}
              {rows.length === 0 ? (
                <tr>
                  <td className="py-4 text-[var(--color-mute)]" colSpan={4}>
                    No open reconciliation exceptions.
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
  );
}

function SupportMatrix({ matrix }: { matrix: CaseTrackingSupportMatrixAdminResponse | undefined }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">Case tracking support matrix</CardTitle>
        <CardDescription>
          Internal refresh costs and evidence are visible only to platform admin.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b border-[var(--color-line)] text-xs text-[var(--color-mute)]">
              <tr>
                <th className="py-2 pr-4">Court</th>
                <th className="py-2 pr-4">Provider</th>
                <th className="py-2 pr-4">Refresh</th>
                <th className="py-2 pr-4">Bulk</th>
                <th className="py-2 pr-4">Status</th>
              </tr>
            </thead>
            <tbody>
              {(matrix?.rows ?? []).map((row) => (
                <tr key={row.id} className="border-b border-[var(--color-line-2)]">
                  <td className="py-3 pr-4 font-medium">{row.court}</td>
                  <td className="py-3 pr-4">{row.provider}</td>
                  <td className="py-3 pr-4">{formatMoneyMinor(row.refresh_cost_minor)}</td>
                  <td className="py-3 pr-4">{formatMoneyMinor(row.bulk_refresh_cost_minor)}</td>
                  <td className="py-3 pr-4">
                    <Badge tone={row.enabled ? "success" : "warning"}>
                      {row.enabled ? "Enabled" : "Disabled"}
                    </Badge>
                  </td>
                </tr>
              ))}
              {(matrix?.rows ?? []).length === 0 ? (
                <tr>
                  <td className="py-4 text-[var(--color-mute)]" colSpan={5}>
                    No support matrix rows yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}

export default function PaidProductionReadinessPage() {
  const canPlatform = useCapability("platform:admin");
  const queryClient = useQueryClient();
  const pineQuery = useQuery({
    queryKey: ["platform-admin", "pine-labs", "uat-readiness"],
    queryFn: fetchPineLabsUatReadiness,
    enabled: canPlatform,
  });
  const signoffQuery = useQuery({
    queryKey: ["platform-admin", "billing-signoff"],
    queryFn: fetchProductionBillingSignoff,
    enabled: canPlatform,
  });
  const marginQuery = useQuery({
    queryKey: ["platform-admin", "margin-readiness"],
    queryFn: fetchMarginReadiness,
    enabled: canPlatform,
  });
  const resetQuery = useQuery({
    queryKey: ["platform-admin", "password-reset-readiness"],
    queryFn: fetchPasswordResetReadiness,
    enabled: canPlatform,
  });
  const productionReadinessQuery = useQuery({
    queryKey: ["platform-admin", "production-readiness"],
    queryFn: fetchPlatformProductionReadiness,
    enabled: canPlatform,
  });
  const secretRotationQuery = useQuery({
    queryKey: ["platform-admin", "secret-rotation-readiness"],
    queryFn: fetchSecretRotationReadiness,
    enabled: canPlatform,
  });
  const exceptionsQuery = useQuery({
    queryKey: ["platform-admin", "finance", "reconciliation-exceptions"],
    queryFn: () => fetchPlatformFinanceReport("reconciliation-exceptions"),
    enabled: canPlatform,
  });
  const supportQuery = useQuery({
    queryKey: ["platform-admin", "case-tracking", "support-matrix"],
    queryFn: fetchPlatformSupportMatrix,
    enabled: canPlatform,
  });

  const activationMutation = useMutation({
    mutationFn: recordPineLabsActivationDecision,
    onSuccess: async () => {
      toast.success("Activation decision recorded.");
      await queryClient.invalidateQueries({
        queryKey: ["platform-admin", "pine-labs", "uat-readiness"],
      });
      await queryClient.invalidateQueries({
        queryKey: ["platform-admin", "production-readiness"],
      });
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not record decision.")),
  });
  if (!canPlatform) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          title="Access denied"
          description="Paid-production readiness is restricted to the configured founder super-admin."
        />
      </div>
    );
  }

  const loading =
    pineQuery.isPending ||
    signoffQuery.isPending ||
    marginQuery.isPending ||
    resetQuery.isPending ||
    productionReadinessQuery.isPending ||
    secretRotationQuery.isPending ||
    exceptionsQuery.isPending ||
    supportQuery.isPending;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Paid-production readiness"
        description="Machine-derived release, probe, configuration, Pine Labs, margin, finance, and case-tracking readiness."
        actions={
          <div className="flex gap-2">
            <Button href="/app/platform-admin/costs" variant="outline">
              Costs
            </Button>
            <Button href="/app/platform-admin/provider-events" variant="outline">
              Provider events
            </Button>
          </div>
        }
      />

      {loading ? (
        <Card>
          <CardContent className="flex items-center gap-2 text-sm text-[var(--color-mute)]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Loading readiness evidence...
          </CardContent>
        </Card>
      ) : null}

      <ReadinessSummary
        pine={pineQuery.data}
        signoff={signoffQuery.data}
        margin={marginQuery.data}
      />

      <UnifiedProductionGates readiness={productionReadinessQuery.data} />

      <SecretRotationReadiness
        readiness={secretRotationQuery.data ?? productionReadinessQuery.data?.secret_rotation}
      />

      <PineEvidenceTable
        readiness={pineQuery.data}
        busy={activationMutation.isPending}
        onDecision={(decision) =>
          activationMutation.mutate({
            runId: pineQuery.data?.run_id ?? null,
            founderGoNoGo: decision,
            notes:
              decision === "go"
                ? "Founder go decision after complete UAT evidence."
                : "Founder no-go decision recorded; live provider remains disabled.",
          })
        }
      />

      <div className="grid gap-6 xl:grid-cols-2">
        <BillingSignoffTable signoff={signoffQuery.data} />
        <PasswordResetReadiness readiness={resetQuery.data} />
      </div>

      <MarginReadiness readiness={marginQuery.data} />

      <div className="grid gap-6 xl:grid-cols-2">
        <FinanceExceptions rows={exceptionsQuery.data?.rows ?? []} />
        <SupportMatrix matrix={supportQuery.data} />
      </div>

      <PineLabsReconciliationPanel exceptions={exceptionsQuery.data?.rows ?? []} />
    </div>
  );
}
