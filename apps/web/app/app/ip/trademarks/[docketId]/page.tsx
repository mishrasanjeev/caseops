"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink, FileText, Gavel, Shield, CalendarClock } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { ApiError } from "@/lib/api/config";
import { fetchIpDocket, type IpDocket } from "@/lib/api/endpoints";
import { useCapability } from "@/lib/capabilities";
import { formatLegalDateTime } from "@/lib/dates";
import { codeLabel } from "@/lib/display-labels";
import {
  isTerminalDocketStatus,
  lifecycleStatusBadgeLabel,
  recordStatusLabel,
} from "@/lib/ip/portfolio-status";

function extractWordMark(docket: IpDocket): string | null {
  const rep = docket.current_particulars?.representation_json;
  if (!rep) return null;
  if (typeof rep.word_mark === "string" && rep.word_mark.trim()) return rep.word_mark.trim();
  if (typeof rep.text === "string" && rep.text.trim()) return rep.text.trim();
  return null;
}

function safeDecodeParam(raw: string | undefined): string {
  if (!raw) return "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export default function TrademarkDocketDetailPage() {
  const params = useParams<{ docketId?: string | string[] }>();
  const rawDocketId = Array.isArray(params?.docketId) ? params.docketId[0] : params?.docketId;
  const docketId = safeDecodeParam(rawDocketId);
  const canView = useCapability("ip:read");

  const docketQuery = useQuery({
    queryKey: ["ip", "trademark-record", docketId],
    queryFn: async ({ signal }) => {
      try {
        return await fetchIpDocket(docketId, { signal });
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          return fetchIpDocket(docketId, { includeInactive: true, signal });
        }
        throw error;
      }
    },
    enabled: canView && Boolean(docketId),
  });

  if (!canView) {
    return (
      <EmptyState
        title="IP docket access required"
        description="Your role does not include permission to view intellectual-property records."
      />
    );
  }

  if (!docketId) {
    return (
      <EmptyState
        title="Trademark docket not specified"
        description="Select a trademark record from the IP portfolio or trademark docket."
        action={<Button href="/app/ip/portfolio">Open portfolio</Button>}
      />
    );
  }

  const encodedParamId = encodeURIComponent(docketId);
  const fallbackWorkspaceHref = `/app/ip?docket=${encodedParamId}`;

  if (docketQuery.isPending) {
    return (
      <div className="flex flex-col gap-4" data-testid="trademark-docket-loading">
        <Skeleton className="h-12 w-2/3" />
        <Skeleton className="h-44 w-full" />
      </div>
    );
  }

  if (docketQuery.isError || !docketQuery.data) {
    return (
      <div className="flex flex-col gap-4">
        <QueryErrorState
          title="Could not load trademark docket"
          error={docketQuery.error}
          onRetry={docketQuery.refetch}
        />
        <div>
          <Button href={fallbackWorkspaceHref} variant="outline" size="sm">
            Open in IP docket workspace
          </Button>
        </div>
      </div>
    );
  }

  const docket = docketQuery.data;
  const encodedId = encodeURIComponent(docket.id);
  const workspaceHref = `/app/ip?docket=${encodedId}`;
  const isTerminal = !docket.is_active || isTerminalDocketStatus(docket.status);
  const wordMark = extractWordMark(docket);
  const particulars = docket.current_particulars;
  const classes = particulars?.classes_json ?? [];
  const parties = particulars?.parties_json ?? [];

  return (
    <div className="flex min-w-0 flex-col gap-6" data-testid="trademark-docket-detail">
      <Link
        href="/app/ip/portfolio"
        className="inline-flex w-fit items-center gap-1.5 text-xs font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)]"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
        Back to trademark portfolio
      </Link>

      <PageHeader
        eyebrow="Trademark record"
        title={docket.title}
        description={`${docket.primary_identifier ?? "Unfiled"} · ${recordStatusLabel(docket.status)} · v${docket.current_version}`}
        actions={
          <Button
            href={workspaceHref}
            data-testid="trademark-open-workspace"
          >
            <ExternalLink className="h-4 w-4" aria-hidden />
            Open full docket workspace
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={isTerminal ? "warning" : "success"}>
          {isTerminal ? lifecycleStatusBadgeLabel(docket.status) : recordStatusLabel(docket.status)}
        </Badge>
        <Badge tone="neutral">{codeLabel(docket.record_type) || "Trademark"}</Badge>
        {particulars?.mark_kind ? (
          <Badge tone="neutral">{codeLabel(particulars.mark_kind)}</Badge>
        ) : null}
        {particulars?.readiness_status ? (
          <Badge tone="brand">
            Readiness: {codeLabel(particulars.readiness_status)}
          </Badge>
        ) : null}
        {docket.restricted ? <Badge tone="warning">Restricted access</Badge> : null}
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <CardTitle as="h2">Filing summary</CardTitle>
            <CardDescription>
              Canonical trademark particulars recorded on this docket.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs font-medium uppercase tracking-[0.08em] text-[var(--color-mute)]">
                  Primary identifier
                </dt>
                <dd className="mt-0.5 font-mono text-[var(--color-ink)]">
                  {docket.primary_identifier ?? "Not filed"}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-[0.08em] text-[var(--color-mute)]">
                  Word mark
                </dt>
                <dd className="mt-0.5 text-[var(--color-ink)]">
                  {wordMark ?? "Not recorded"}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-[0.08em] text-[var(--color-mute)]">
                  Last updated
                </dt>
                <dd className="mt-0.5 text-[var(--color-ink-2)]">
                  {formatLegalDateTime(docket.updated_at)}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-[0.08em] text-[var(--color-mute)]">
                  Linked matter
                </dt>
                <dd className="mt-0.5">
                  {docket.matter_id ? (
                    <Link
                      href={`/app/matters/${encodeURIComponent(docket.matter_id)}`}
                      className="font-medium text-[var(--color-brand-700)] hover:underline"
                      data-testid="trademark-linked-matter"
                    >
                      Open linked matter
                    </Link>
                  ) : (
                    <span className="text-[var(--color-mute)]">None linked</span>
                  )}
                </dd>
              </div>
            </dl>

            {classes.length > 0 ? (
              <div className="border-t border-[var(--color-line)] pt-3">
                <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--color-mute)]">
                  Nice classes ({classes.length})
                </h3>
                <ul className="mt-2 space-y-1.5 text-sm">
                  {classes.map((entry) => (
                    <li
                      key={`${entry.class_number}-${entry.specification}`}
                      className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-3 py-2"
                    >
                      <span className="font-semibold text-[var(--color-ink)]">
                        Class {entry.class_number}
                      </span>
                      {entry.specification ? (
                        <span className="text-[var(--color-ink-2)]">
                          {" "}
                          — {entry.specification}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {parties.length > 0 ? (
              <div className="border-t border-[var(--color-line)] pt-3">
                <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--color-mute)]">
                  Parties ({parties.length})
                </h3>
                <ul className="mt-2 space-y-1 text-sm">
                  {parties.map((party, index) => (
                    <li key={`${party.role}-${party.name}-${index}`} className="flex gap-2">
                      <span className="font-medium text-[var(--color-ink)]">{party.name}</span>
                      <span className="text-[var(--color-mute)]">
                        ({codeLabel(party.role)})
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle as="h2">Docket workspace views</CardTitle>
            <CardDescription>
              Jump directly to documents, proceedings, deadlines, or access controls for this trademark.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <Button
              href={`${workspaceHref}&tab=documents`}
              variant="outline"
              className="justify-start"
              data-testid="trademark-link-documents"
            >
              <FileText className="h-4 w-4" aria-hidden />
              Documents &amp; evidence ({docket.evidence_candidates.length})
            </Button>
            <Button
              href={`${workspaceHref}&view=proceedings`}
              variant="outline"
              className="justify-start"
              data-testid="trademark-link-proceedings"
            >
              <Gavel className="h-4 w-4" aria-hidden />
              Prosecution &amp; oppositions
            </Button>
            <Button
              href={`${workspaceHref}&view=schedule`}
              variant="outline"
              className="justify-start"
              data-testid="trademark-link-schedule"
            >
              <CalendarClock className="h-4 w-4" aria-hidden />
              Deadlines &amp; hearings ({docket.deadline_coverages.length})
            </Button>
            <Button
              href={`${workspaceHref}&view=access`}
              variant="outline"
              className="justify-start"
              data-testid="trademark-link-access"
            >
              <Shield className="h-4 w-4" aria-hidden />
              Access &amp; ethical walls
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
