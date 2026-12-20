"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { Badge } from "@/components/ui/Badge";
import { Card, CardContent } from "@/components/ui/Card";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { fetchTenantEnterpriseReadiness } from "@/lib/api/endpoints";
import type { TenantEnterpriseReadinessResponse } from "@/lib/api/schemas";
import { useCapability } from "@/lib/capabilities";
import { codeLabel } from "@/lib/display-labels";

// Moved here from the Admin page on 5 December 2026 so that page can open on
// people, roles and teams. What the page shows is unchanged.

function EnterpriseReadinessCard({
  readiness,
}: {
  readiness: TenantEnterpriseReadinessResponse | undefined;
}) {
  const identity = readiness?.enterprise_identity;
  const agents = readiness?.agent_trust_plane;
  const ai = readiness?.ai_governance;
  return (
    <Card>
      <CardContent className="pt-6">
        <div className="grid gap-4 md:grid-cols-3">
          <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="text-sm font-semibold text-[var(--color-ink)]">SSO / SCIM</div>
              <Badge tone="neutral">{codeLabel(identity?.readiness_classification) || "planned"}</Badge>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-[var(--color-mute)]">
              {identity?.not_enabled_reason ??
                "OIDC, SAML, and SCIM are not enabled until IdP UAT evidence is recorded."}
            </p>
            {/* Each state is a term and its value, so a screen reader reads
                them as pairs; the accessibility sweep refused bare rows. */}
            <dl className="mt-3 grid grid-cols-2 gap-2 text-xs text-[var(--color-ink-2)]">
              <div className="flex gap-1">
                <dt>OIDC:</dt>
                <dd>{codeLabel(identity?.oidc_status) || "disabled"}</dd>
              </div>
              <div className="flex gap-1">
                <dt>SAML:</dt>
                <dd>{codeLabel(identity?.saml_status) || "planned"}</dd>
              </div>
              <div className="flex gap-1">
                <dt>SCIM:</dt>
                <dd>{codeLabel(identity?.scim_status) || "planned"}</dd>
              </div>
              <div className="flex gap-1">
                <dt>Enforce:</dt>
                <dd>{codeLabel(identity?.sso_enforcement_status) || "disabled"}</dd>
              </div>
            </dl>
          </div>
          <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="text-sm font-semibold text-[var(--color-ink)]">Agent trust</div>
              <Badge tone="warning">{codeLabel(agents?.readiness_classification) || "planned"}</Badge>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-[var(--color-mute)]">
              {agents?.not_enabled_reason ??
                "Autonomous scoped-agent execution is not live."}
            </p>
            <div className="mt-3 text-xs text-[var(--color-ink-2)]">
              Grants {agents?.grant_count ?? 0} / active {agents?.active_grant_count ?? 0};
              executions {agents?.execution_count ?? 0}
            </div>
          </div>
          <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="text-sm font-semibold text-[var(--color-ink)]">AI governance</div>
              <Badge tone="brand">{codeLabel(ai?.readiness_classification) || "review-first"}</Badge>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-[var(--color-mute)]">
              Prompt/model approvals, regression evidence, legal disclaimers, and audit gates remain required for AI workflows.
            </p>
            <div className="mt-3 text-xs text-[var(--color-ink-2)]">
              Approved {ai?.approved_policy_count ?? 0}; pending {ai?.pending_policy_count ?? 0};
              blocked {ai?.blocked_policy_count ?? 0}
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export default function EnterpriseReadinessPage() {
  const canAdmin = useCapability("workspace:admin");
  const canPlatformAdmin = useCapability("platform:admin");
  const enterpriseReadinessQuery = useQuery({
    queryKey: ["admin", "enterprise-readiness"],
    queryFn: fetchTenantEnterpriseReadiness,
    enabled: canAdmin,
  });
  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/app/admin"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)]"
      >
        Back to admin
      </Link>
      <PageHeader
        eyebrow="Admin"
        title="Enterprise readiness"
        description="SSO/SCIM, agent trust, and AI governance status without implying unavailable features are live."
      />
      {canAdmin ? (
        <>
          {enterpriseReadinessQuery.isPending ? (
            <Card>
              <CardContent className="pt-6" role="status" aria-label="Loading enterprise readiness">
                <div className="grid gap-4 md:grid-cols-3">
                  <Skeleton className="h-36 w-full" />
                  <Skeleton className="h-36 w-full" />
                  <Skeleton className="h-36 w-full" />
                </div>
                <p className="mt-3 text-xs text-[var(--color-mute)]">
                  Loading enterprise readiness…
                </p>
              </CardContent>
            </Card>
          ) : enterpriseReadinessQuery.isError ? (
            <QueryErrorState
              title="Could not load enterprise readiness"
              error={enterpriseReadinessQuery.error}
              onRetry={enterpriseReadinessQuery.refetch}
            />
          ) : (
            <EnterpriseReadinessCard readiness={enterpriseReadinessQuery.data} />
          )}

          <Card data-testid="readiness-live-controls">
            <CardContent className="pt-6">
              <h2 className="text-sm font-semibold text-[var(--color-ink)]">
                Configure live security &amp; integration controls
              </h2>
              <p className="mt-1 text-xs text-[var(--color-mute)]">
                Open the live administration consoles to configure enterprise identity, workspace connectors, and platform controls.
              </p>
              <div className="mt-4 grid gap-3 md:grid-cols-3">
                <Link
                  href="/app/admin/enterprise-security"
                  data-testid="readiness-link-enterprise-security"
                  className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-4 transition-colors hover:border-[var(--color-brand-500)] hover:bg-[var(--color-surface)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
                >
                  <div className="text-sm font-semibold text-[var(--color-brand-700)]">
                    Live SSO, SCIM, Ethical Walls &amp; DPDP
                  </div>
                  <p className="mt-1 text-xs text-[var(--color-mute)]">
                    Configure SAML/OIDC SSO, SCIM provisioning, ethical walls, CMEK, DLP, and DPDP controls.
                  </p>
                </Link>
                <Link
                  href="/app/admin/integrations"
                  data-testid="readiness-link-integrations"
                  className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-4 transition-colors hover:border-[var(--color-brand-500)] hover:bg-[var(--color-surface)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
                >
                  <div className="text-sm font-semibold text-[var(--color-brand-700)]">
                    Workspace integrations
                  </div>
                  <p className="mt-1 text-xs text-[var(--color-mute)]">
                    Manage Google Workspace, Microsoft 365, Outlook Calendar Sync, and connector health.
                  </p>
                </Link>
                {canPlatformAdmin ? (
                  <Link
                    href="/app/platform-admin"
                    data-testid="readiness-link-platform-admin"
                    className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-4 transition-colors hover:border-[var(--color-brand-500)] hover:bg-[var(--color-surface)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
                  >
                    <div className="text-sm font-semibold text-[var(--color-brand-700)]">
                      Platform admin console
                    </div>
                    <p className="mt-1 text-xs text-[var(--color-mute)]">
                      Manage platform-wide tenant rollouts, forum aliases, and provider cost controls.
                    </p>
                  </Link>
                ) : null}
              </div>
            </CardContent>
          </Card>
        </>
      ) : (
        <Card>
          <CardContent className="pt-6">
            <p className="text-sm text-[var(--color-mute)]" data-testid="readiness-not-allowed">
              Only a workspace owner or admin can see enterprise readiness.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
