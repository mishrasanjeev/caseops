"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
  Briefcase,
  CalendarDays,
  Download,
  FileCheck2,
  Fingerprint,
  Loader2,
  LogOut,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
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
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { apiErrorMessage, isApiErrorShape } from "@/lib/api/config";
import {
  fetchPortalMatters,
  fetchPortalIpRecords,
  fetchPortalPublications,
  fetchPortalSession,
  logoutPortal,
  type PortalMatter,
  type PortalIpRecord,
} from "@/lib/api/portal";
import { formatLegalDate } from "@/lib/dates";
import { codeLabel, enumLabel, MATTER_STATUS_LABELS } from "@/lib/display-labels";
import { apiOrExternalHref, internalAppHref } from "@/lib/safe-href";

export default function PortalLandingPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  // All hooks declared up-front so an early return below cannot
  // change the hook-call order between renders (React rule of
  // hooks). The early return for the session-error state lives
  // AFTER every useQuery / useMutation call.
  const sessionQuery = useQuery({
    queryKey: ["portal", "session"],
    queryFn: () => fetchPortalSession(),
    retry: 0,
  });
  const logoutMutation = useMutation({
    mutationFn: () => logoutPortal(),
    onSuccess: () => {
      queryClient.clear();
      router.replace("/portal/sign-in");
    },
    onError: (error) => {
      toast.error(apiErrorMessage(error, "Could not sign out cleanly. Try again."));
    },
  });
  const portalUser = sessionQuery.data?.portal_user;
  const isOutsideCounsel = portalUser?.role === "outside_counsel";
  const isUnauthorizedSession =
    sessionQuery.isError &&
    isApiErrorShape(sessionQuery.error) &&
    (sessionQuery.error.status === 401 || sessionQuery.error.status === 403);
  const mattersQuery = useQuery({
    queryKey: ["portal", "matters"],
    queryFn: () => fetchPortalMatters(),
    enabled: Boolean(portalUser) && !isOutsideCounsel,
  });
  const roleLabel =
    portalUser?.role === "outside_counsel"
      ? "Outside counsel"
      : portalUser?.role === "client"
        ? "Client"
        : "Portal user";
  const matters: PortalMatter[] = mattersQuery.data?.matters ?? [];
  const ipRecordsQuery = useQuery({
    queryKey: ["portal", "ip-records"],
    queryFn: fetchPortalIpRecords,
    enabled: Boolean(portalUser) && !isOutsideCounsel,
  });
  const publicationsQuery = useQuery({
    queryKey: ["portal", "publications"],
    queryFn: fetchPortalPublications,
    enabled: Boolean(portalUser) && !isOutsideCounsel,
  });
  const ipRecords: PortalIpRecord[] = ipRecordsQuery.data?.records ?? [];
  const publications = publicationsQuery.data?.publications ?? [];

  useEffect(() => {
    if (isUnauthorizedSession) {
      router.replace("/portal/sign-in");
    } else if (isOutsideCounsel) {
      router.replace("/portal/oc");
    }
  }, [isOutsideCounsel, isUnauthorizedSession, router]);

  if (isUnauthorizedSession) {
    return (
      <main
        className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-4 px-6 py-10"
        data-testid="portal-auth-redirect"
      >
        <div className="space-y-2">
          <h1 className="text-lg font-semibold text-[var(--color-ink)]">
            Sign in to your portal
          </h1>
          <p className="flex items-center gap-2 text-sm text-[var(--color-ink-2)]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Redirecting to portal sign-in…
          </p>
        </div>
        <div>
          <Button href="/portal/sign-in" variant="outline" size="sm">
            Sign in to portal
          </Button>
        </div>
      </main>
    );
  }

  if (sessionQuery.isError) {
    return (
      <main className="mx-auto flex min-h-screen max-w-3xl flex-col gap-6 px-6 py-10">
        <QueryErrorState
          error={sessionQuery.error}
          title="Could not load your portal session"
          onRetry={() => sessionQuery.refetch()}
        />
      </main>
    );
  }

  if (isOutsideCounsel) {
    return (
      <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-3 px-6 py-10">
        <p className="flex items-center gap-2 text-sm text-[var(--color-ink-2)]">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          Opening outside-counsel portal
        </p>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col gap-6 px-6 py-10">
      <PageHeader
        title={
          portalUser
            ? `Welcome, ${portalUser.full_name.split(" ")[0]}`
            : "Workspace portal"
        }
        description={
          portalUser
            ? `Signed in as ${portalUser.email} (${roleLabel}). Tap a matter below to see status, hearings, communications, and KYC.`
            : "Loading your portal session…"
        }
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => logoutMutation.mutate()}
            disabled={logoutMutation.isPending}
            data-testid="portal-logout"
          >
            <LogOut className="mr-1 h-3.5 w-3.5" aria-hidden />
            Sign out
          </Button>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="h-4 w-4" aria-hidden /> Your matters
          </CardTitle>
          <CardDescription>
            Every matter your firm has explicitly granted you. You cannot
            see anything outside this list.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {mattersQuery.isError ? (
            <QueryErrorState
              error={mattersQuery.error}
              title="Could not load your matters"
              onRetry={() => mattersQuery.refetch()}
            />
          ) : matters.length === 0 ? (
            <EmptyState
              icon={Briefcase}
              title="No matters yet"
              description="Your workspace has not granted you a matter yet. The firm will let you know when one is ready."
            />
          ) : (
            <ul className="space-y-2">
              {matters.map((m) => {
                const matterHref =
                  internalAppHref(`/portal/matters/${encodeURIComponent(m.id)}`) ?? "/portal";
                return (
                  <li
                    key={m.id}
                    className="flex items-center justify-between gap-2 rounded-md border border-[var(--color-line)] px-3 py-2"
                    data-testid={`portal-matter-${m.id}`}
                  >
                    <Link
                      href={matterHref}
                      className="flex flex-1 flex-col"
                    >
                      <span className="text-sm font-medium text-[var(--color-ink)]">
                        {m.title}
                      </span>
                      <span className="text-xs text-[var(--color-mute)]">
                        {[
                          m.matter_code,
                          m.court_name,
                          m.next_hearing_on
                            ? `Next hearing ${formatLegalDate(m.next_hearing_on)}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </Link>
                    <div className="flex items-center gap-2">
                      <Badge tone="brand">{codeLabel(m.status, MATTER_STATUS_LABELS)}</Badge>
                      <Button href={matterHref} size="sm" variant="outline">
                        Open <ArrowUpRight className="ml-1 h-3.5 w-3.5" aria-hidden />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Fingerprint className="h-4 w-4" aria-hidden /> Your IP records
          </CardTitle>
          <CardDescription>Trademark and IP records expressly shared by your firm.</CardDescription>
        </CardHeader>
        <CardContent>
          {ipRecordsQuery.isError ? (
            <QueryErrorState
              error={ipRecordsQuery.error}
              title="Could not load IP records"
              onRetry={() => ipRecordsQuery.refetch()}
            />
          ) : !ipRecords.length ? (
            <EmptyState title="No IP records yet" />
          ) : (
            <ul className="space-y-2">
              {ipRecords.map((record) => {
                const recordHref =
                  internalAppHref(`/portal/ip/${encodeURIComponent(record.id)}`) ?? "/portal";
                return (
                  <li
                    key={record.id}
                    className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--color-line)] px-3 py-3"
                    data-testid={`portal-ip-${record.id}`}
                  >
                    <Link href={recordHref} className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{record.title}</span>
                      <span className="block truncate text-xs text-[var(--color-mute)]">
                        {record.primary_identifier ?? record.identifiers[0] ?? enumLabel(record.record_type)}
                      </span>
                    </Link>
                    <div className="flex items-center gap-2">
                      {record.status ? <Badge tone="brand">{enumLabel(record.status)}</Badge> : null}
                      <Button href={recordHref} size="sm" variant="outline">
                        Open <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <FileCheck2 className="h-4 w-4" aria-hidden /> Approved updates
          </CardTitle>
        </CardHeader>
        <CardContent>
          {publicationsQuery.isError ? (
            <QueryErrorState
              error={publicationsQuery.error}
              title="Could not load approved updates"
              onRetry={() => publicationsQuery.refetch()}
            />
          ) : !publications.length ? (
            <EmptyState title="No approved updates" />
          ) : (
            <ul className="space-y-2">
              {publications.map((publication) => {
                const primaryTarget =
                  publication.targets?.find((target) => target.current) ??
                  publication.targets?.[0] ??
                  null;
                const targetHref = primaryTarget?.ip_docket_record_id
                  ? internalAppHref(`/portal/ip/${encodeURIComponent(primaryTarget.ip_docket_record_id)}`)
                  : null;
                const documentHref =
                  publication.document_filename && publication.access_state === "available"
                    ? apiOrExternalHref(`/api/portal/publications/${encodeURIComponent(publication.id)}/document`)
                    : null;
                const subtitle = [
                  enumLabel(publication.publication_kind),
                  primaryTarget?.docket_title,
                  enumLabel(publication.delivery_status) || "Delivery pending",
                ]
                  .filter(Boolean)
                  .join(" · ");

                return (
                  <li
                    key={publication.id}
                    data-testid={`portal-publication-${publication.id}`}
                    className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--color-line)] pb-3 last:border-0 last:pb-0"
                  >
                    {targetHref ? (
                      <Link
                        href={targetHref}
                        className="min-w-0 flex-1 rounded-sm transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
                      >
                        <p className="truncate text-sm font-semibold text-[var(--color-ink)]">
                          {publication.title}
                        </p>
                        <p className="truncate text-xs text-[var(--color-mute)]">{subtitle}</p>
                      </Link>
                    ) : (
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-[var(--color-ink)]">
                          {publication.title}
                        </p>
                        <p className="truncate text-xs text-[var(--color-mute)]">{subtitle}</p>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={publication.access_state === "available" ? "success" : "warning"}>
                        {enumLabel(publication.access_state)}
                      </Badge>
                      {documentHref && publication.document_filename ? (
                        <a
                          href={documentHref}
                          aria-label={`Download ${publication.document_filename}`}
                          className="inline-flex items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--color-brand-700)] transition-colors hover:bg-[var(--color-bg-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
                        >
                          <Download className="h-3.5 w-3.5 shrink-0" aria-hidden />
                          <span className="max-w-[14rem] truncate">{publication.document_filename}</span>
                        </a>
                      ) : null}
                      {targetHref ? (
                        <Button href={targetHref} size="sm" variant="outline">
                          Open <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                        </Button>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <p className="flex items-center gap-1.5 text-xs text-[var(--color-mute)]">
        <CalendarDays className="h-3.5 w-3.5" aria-hidden />
        Signed in as {portalUser?.email ?? "—"} · {roleLabel}
      </p>

      <p className="text-xs text-[var(--color-mute)]">
        Need help? Contact your firm. CaseOps cannot reset portal access
        — only the firm that invited you can.
      </p>
    </main>
  );
}
