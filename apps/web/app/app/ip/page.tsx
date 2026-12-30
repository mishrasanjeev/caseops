"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BadgeIndianRupee,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileCheck2,
  Plus,
  Scale,
  Search,
  Settings2,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { InAppNotificationCenter } from "@/components/app/InAppNotificationCenter";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { IpAutomationReadiness, readinessReasonText } from "@/components/ip/IpAutomationReadiness";
import { IpBillingRecordSelect } from "@/components/ip/IpBillingRecordSelect";
import { IpDocketClassScope } from "@/components/ip/IpDocketClassScope";
import { IpDocketPicker } from "@/components/ip/IpDocketPicker";
import { IpFilingRecord, useIpFilingOperations } from "@/components/ip/IpFilingRecord";
import { Badge } from "@/components/ui/Badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PageHeader } from "@/components/ui/PageHeader";
import { PersonName, PersonPicker, personLabel } from "@/components/ui/PersonPicker";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { RecordSelect } from "@/components/ui/RecordSelect";
import { Skeleton } from "@/components/ui/Skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { Textarea } from "@/components/ui/Textarea";
import { IconButton } from "@/components/ui/IconButton";
import {
  addIpCostItem,
  addIpRelatedRightObligation,
  addIpTitleInterest,
  appendIpDocketEvent,
  bulkReassignIpCoverage,
  completeIpLegalDeadline,
  completeIpRelatedRightObligation,
  confirmIpLegalDeadline,
  createIpDeadlineIncident,
  createIpSharedHearing,
  listCompanyUsers,
  correctIpCostItem,
  correctIpIdentifier,
  decideIpCoverageTransfer,
  decideIpDeadlineIncidentNotification,
  discoverIpEvidence,
  enableIpWorkspace,
  fetchIpCoreRecords,
  fetchIpCoverageTransfersAwaitingMe,
  fetchIpDeadlineImpact,
  fetchIpDeadlineDependencies,
  fetchIpDeadlineWorkspace,
  fetchIpDocket,
  fetchIpDockets,
  fetchIpSharedHearings,
  fetchIpProsecutionWorkspace,
  fetchIpWorkspaceReadiness,
  listCalendarConnections,
  previewIpDocketEvent,
  previewIpIdentifierDuplicates,
  previewIpDocketLifecycle,
  proposeIpLegalDeadline,
  recalculateIpLegalDeadline,
  recordIpDeadlineIncidentAction,
  recordIpDeadlineIncidentImpact,
  reconcileIpCosts,
  resolveIpIdentifierDuplicate,
  reviewIpEvidenceCandidate,
  releaseIpIncidentKillSwitch,
  resolveIpDeadlineIncident,
  runIpWorkspaceTest,
  saveIpWorkspaceConfiguration,
  syncHearingToGoogleCalendar,
  syncHearingToOutlook,
  transitionIpDocketLifecycle,
  overrideIpLegalDeadline,
  type IpCoreRecords,
  type IpDocket,
  type IpDeadlineIncident,
  type IpDeadlineRuleVersion,
  type IpLegalDeadline,
  type IpSharedHearing,
  type IpResponsibilityAssignmentInput,
  type IpDocketEventInput,
  type IpEvidenceCandidate,
  type IpFeatureReadiness,
  type IpIdentifier,
  type IpLifecycleTransition,
  type IpWorkspaceConfigurationStatus,
  type IpWorkspaceTestResult,
  type IpWorkingCalendarVersion,
  updateIpSharedHearing,
  updateTrademarkApplicationPhase,
} from "@/lib/api/endpoints";
import { formatLegalDate, formatLegalDateTime, todayLocalDateInput } from "@/lib/dates";
import { ApiError, apiErrorMessage } from "@/lib/api/config";
import { useCapability } from "@/lib/capabilities";
import { deadlineExceptionLabel, normalJurisdiction, sameJurisdiction } from "@/lib/ip/governance";
import {
  isTerminalDocketStatus,
  lifecycleStatusBadgeLabel,
  recordStatusLabel,
  TERMINAL_DOCKET_STATUSES,
} from "@/lib/ip/portfolio-status";
import { parseReminderOffsetsHours, REMINDER_OFFSET_FORMAT_HINT } from "@/lib/reminder-offsets";
import { useSession } from "@/lib/use-session";
import { externalHref } from "@/lib/safe-href";
import { codeLabel, enumLabel, IP_COST_STATUS_LABELS, NOTIFICATION_CHANNEL_LABELS } from "@/lib/display-labels";
import {
  datetimeLocalError,
  evidenceReferenceError,
  isoCurrencyCodeError,
  meaningfulTextError,
  positiveDecimalAmountError,
  validCalendarDateError,
} from "@/lib/field-validation";

const COMMON_ISO_CURRENCIES = [
  "INR",
  "USD",
  "EUR",
  "GBP",
  "SGD",
  "AED",
  "JPY",
  "CHF",
  "AUD",
  "CAD",
] as const;

function matchesDocketSearch(row: IpDocket, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const rep = row.current_particulars?.representation_json ?? {};
  const parties = row.current_particulars?.parties_json ?? [];
  const candidates = [
    row.title,
    row.primary_identifier,
    row.status,
    typeof rep.word_mark === "string" ? rep.word_mark : null,
    typeof rep.text === "string" ? rep.text : null,
    ...parties.map((party) => party.name),
    ...row.title_interests.map((interest) => interest.party_name),
  ];
  return candidates.some(
    (value) => typeof value === "string" && value.toLowerCase().includes(needle),
  );
}

function hearingMeetingUrlError(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return "Virtual hearing link must start with http:// or https://.";
    }
    if (!parsed.hostname) {
      return "Enter a valid virtual hearing URL.";
    }
    return null;
  } catch {
    return "Enter a valid virtual hearing URL (for example https://meet.example.com/room).";
  }
}

function safeDateIso(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || validCalendarDateError(trimmed)) return null;
  const parsed = new Date(`${trimmed}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function safeDateTimeIso(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString();
}

function FieldError({ id, message }: { id: string; message: string | null }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="min-w-0 break-words text-xs text-[var(--color-danger-500)]">
      {message}
    </p>
  );
}

const TODAY = todayLocalDateInput();
const IP_NEW_TRADEMARK_PANEL_ID = "ip-new-trademark-panel";

const IpAccessWorkspace = dynamic(
  () => import("@/components/ip/IpAccessWorkspace").then((m) => m.IpAccessWorkspace),
  { ssr: false, loading: () => <Skeleton className="h-48 w-full" /> },
);
const IpDomainAvailability = dynamic(
  () => import("@/components/ip/IpDomainAvailability").then((m) => m.IpDomainAvailability),
  { ssr: false, loading: () => <Skeleton className="h-24 w-full" /> },
);
const IpDeadlineGovernanceCard = dynamic(
  () => import("@/components/ip/IpDeadlineGovernanceCard").then((m) => m.IpDeadlineGovernanceCard),
  { ssr: false, loading: () => <Skeleton className="h-48 w-full" /> },
);
const IpMatterLinkRequired = dynamic(
  () => import("@/components/ip/IpDeadlineProposalBlockers").then((m) => m.IpMatterLinkRequired),
  { ssr: false, loading: () => <Skeleton className="h-12 w-full" /> },
);
const IpDocumentWorkspace = dynamic(
  () => import("@/components/ip/IpDocumentWorkspace").then((m) => m.IpDocumentWorkspace),
  { ssr: false, loading: () => <Skeleton className="h-64 w-full" /> },
);
const IpOppositionWorkspace = dynamic(
  () => import("@/components/ip/IpOppositionWorkspace").then((m) => m.IpOppositionWorkspace),
  { ssr: false, loading: () => <Skeleton className="h-64 w-full" /> },
);
const IpPostRegistrationWorkspace = dynamic(
  () => import("@/components/ip/IpPostRegistrationWorkspace").then((m) => m.IpPostRegistrationWorkspace),
  { ssr: false, loading: () => <Skeleton className="h-64 w-full" /> },
);
const IpMatterLinksPanel = dynamic(
  () => import("@/components/ip/IpMatterLinksPanel").then((m) => m.IpMatterLinksPanel),
  { ssr: false, loading: () => <Skeleton className="h-48 w-full" /> },
);
const IpTrademarkCreatePanel = dynamic(
  () => import("@/components/ip/IpTrademarkCreatePanel").then((m) => m.IpTrademarkCreatePanel),
  { ssr: false, loading: () => <Skeleton className="h-64 w-full" /> },
);
const FORM_SELECT_CLASS =
  "h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm";
const IP_FORM_GRID = "grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3";
const DOCKET_VIEWS = ["overview", "proceedings", "schedule", "access"] as const;
type DocketView = (typeof DOCKET_VIEWS)[number];

function requestedDocketView(value: string | null): DocketView {
  return DOCKET_VIEWS.includes(value as DocketView) ? (value as DocketView) : "overview";
}

// Page areas addressable with ?tab=<value>; anything else opens the docket.
const WORKSPACE_TABS = ["docket", "documents", "availability"] as const;
type WorkspaceTab = (typeof WORKSPACE_TABS)[number];

function requestedWorkspaceTab(value: string | null): WorkspaceTab {
  return WORKSPACE_TABS.includes(value as WorkspaceTab) ? (value as WorkspaceTab) : "docket";
}

export default function IpDocketPage() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const requestedTab = requestedWorkspaceTab(searchParams.get("tab"));
  const requestedDocketId = searchParams.get("docket");
  const urlIncludeInactive =
    searchParams.get("include_inactive") === "1" ||
    searchParams.get("include_inactive") === "true";
  const requestedView = requestedDocketView(searchParams.get("view"));
  const requestedProceedingId = searchParams.get("proceeding");
  const requestedDraftId = searchParams.get("draft");
  const queryClient = useQueryClient();
  const canView = useCapability("ip:read");
  const canWrite = useCapability("ip:write");
  const canUploadDocuments = useCapability("documents:upload");
  const canManageDocuments = useCapability("documents:manage");
  const canReview = useCapability("ip:approve");
  const canCreateDraft = useCapability("drafts:create");
  const canEditDraft = useCapability("drafts:edit");
  const canGenerateDraft = useCapability("drafts:generate");
  const canReviewDraft = useCapability("drafts:review");
  const canFinalizeDraft = useCapability("drafts:finalize");
  const canFinance = useCapability("ip:fees_manage");
  const canConfigure = useCapability("ip:taxonomy_admin");
  const canManageAccess = useCapability("matter_access:manage");
  const session = useSession();
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    requestedDocketId,
  );
  const [showCreate, setShowCreate] = useState(false);
  const [showConfiguration, setShowConfiguration] = useState(false);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(requestedTab);
  const [createdDocketId, setCreatedDocketId] = useState<string | null>(null);
  const [portfolioQuery, setPortfolioQuery] = useState("");
  const [debouncedPortfolioQuery, setDebouncedPortfolioQuery] = useState("");
  const [showArchivedDockets, setShowArchivedDockets] = useState(false);
  const [archivedStatusFilter, setArchivedStatusFilter] = useState<
    "all" | (typeof TERMINAL_DOCKET_STATUSES)[number]
  >("all");
  const [retainedDockets, setRetainedDockets] = useState<Record<string, IpDocket | undefined>>({});

  useEffect(() => {
    const trimmed = portfolioQuery.trim();
    if (!trimmed) {
      setDebouncedPortfolioQuery("");
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedPortfolioQuery(trimmed);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [portfolioQuery]);

  useEffect(() => {
    setActiveTab(requestedTab);
  }, [requestedTab]);

  const replaceQuery = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(updates)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };
  const changeTab = (value: string) => {
    const tab = requestedWorkspaceTab(value);
    setActiveTab(tab);
    replaceQuery({ tab: tab === "docket" ? null : tab });
  };
  const closeCreate = () => {
    setShowCreate(false);
    window.setTimeout(() => document.getElementById("ip-new-trademark-toggle")?.focus(), 0);
  };

  const readiness = useQuery({
    queryKey: ["ip", "readiness"],
    queryFn: fetchIpWorkspaceReadiness,
    enabled: canView,
  });
  const requestedDocket = useQuery({
    queryKey: urlIncludeInactive
      ? ["ip", "dockets", requestedDocketId, "include-inactive"]
      : ["ip", "dockets", requestedDocketId],
    queryFn: async () => {
      if (urlIncludeInactive) {
        return fetchIpDocket(requestedDocketId!, { includeInactive: true });
      }
      try {
        return await fetchIpDocket(requestedDocketId!);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          return fetchIpDocket(requestedDocketId!, { includeInactive: true });
        }
        throw error;
      }
    },
    enabled:
      canView &&
      readiness.data?.workspace_available === true &&
      Boolean(requestedDocketId),
  });
  const deepLinkDocketPending = Boolean(requestedDocketId) && requestedDocket.isPending;
  const trimmedPortfolioQuery = portfolioQuery.trim();
  const hasActivePortfolioSearch = Boolean(trimmedPortfolioQuery || debouncedPortfolioQuery);
  const includeInactiveInListing = showArchivedDockets || archivedStatusFilter !== "all";
  const portfolioQueryKeySuffix = [
    ...(debouncedPortfolioQuery ? [debouncedPortfolioQuery] : []),
    ...(includeInactiveInListing
      ? [{ includeInactive: true, status: archivedStatusFilter }]
      : []),
  ];
  const listing = useQuery({
    queryKey: ["ip", "dockets", ...portfolioQueryKeySuffix],
    queryFn: ({ signal }) =>
      fetchIpDockets({
        query: debouncedPortfolioQuery || undefined,
        ...(includeInactiveInListing ? { include_inactive: true } : {}),
        ...(archivedStatusFilter !== "all" ? { docket_status: [archivedStatusFilter] } : {}),
        signal,
      }),
    enabled:
      canView &&
      readiness.data?.workspace_available === true &&
      (!requestedDocketId || Boolean(debouncedPortfolioQuery) || includeInactiveInListing),
  });
  const dockets = listing.data?.dockets ?? [];
  const visibleDockets = useMemo(() => {
    if (!trimmedPortfolioQuery) return dockets;
    if (debouncedPortfolioQuery === trimmedPortfolioQuery && listing.isSuccess) {
      return dockets;
    }
    const fallbackPool =
      requestedDocket.data && !dockets.some((row) => row.id === requestedDocket.data!.id)
        ? [requestedDocket.data, ...dockets]
        : dockets;
    return fallbackPool.filter((row) => matchesDocketSearch(row, trimmedPortfolioQuery));
  }, [
    debouncedPortfolioQuery,
    dockets,
    listing.isSuccess,
    requestedDocket.data,
    trimmedPortfolioQuery,
  ]);
  const selected = useMemo<IpDocket | null>(() => {
    const withRetained = (candidate: IpDocket | null | undefined): IpDocket | null => {
      if (!candidate) return null;
      const retained = retainedDockets[candidate.id];
      if (retained && retained.lifecycle_version >= candidate.lifecycle_version) {
        return retained;
      }
      return candidate;
    };
    const requestedCandidate =
      selectedId === requestedDocketId ? withRetained(requestedDocket.data) : null;
    if (requestedCandidate) return requestedCandidate;
    const visibleMatch = withRetained(visibleDockets.find((row) => row.id === selectedId));
    if (visibleMatch) return visibleMatch;
    const listMatch = withRetained(dockets.find((row) => row.id === selectedId));
    if (listMatch) return listMatch;
    if (selectedId) {
      const retainedMatch = retainedDockets[selectedId];
      if (retainedMatch) return retainedMatch;
    }
    const firstVisible = withRetained(visibleDockets[0]);
    if (firstVisible) return firstVisible;
    return hasActivePortfolioSearch ? null : withRetained(dockets[0]);
  }, [
    dockets,
    hasActivePortfolioSearch,
    requestedDocket.data,
    requestedDocketId,
    retainedDockets,
    selectedId,
    visibleDockets,
  ]);
  const portfolioDockets = useMemo(() => {
    if (hasActivePortfolioSearch) {
      return visibleDockets;
    }
    return selected && !dockets.some((row) => row.id === selected.id)
      ? [selected, ...dockets]
      : dockets;
  }, [dockets, hasActivePortfolioSearch, selected, visibleDockets]);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["ip", "dockets"] });
  };

  const handleLifecycleTransitioned = async (
    currentDocket: IpDocket,
    result: IpLifecycleTransition | undefined,
    submitted: {
      toStatus: string;
      effectiveAt: string;
      reason: string;
      outcome: string;
      evidenceRef: string;
      successorDocketId: string | null;
    },
  ) => {
    const updatedSnapshot: IpDocket = {
      ...currentDocket,
      status: result?.status ?? submitted.toStatus,
      is_active: result?.is_active ?? false,
      lifecycle_version: result?.lifecycle_version ?? currentDocket.lifecycle_version + 1,
      lifecycle_effective_at: result?.event?.effective_at ?? submitted.effectiveAt,
      lifecycle_reason: result?.event?.reason ?? submitted.reason,
      lifecycle_outcome: submitted.outcome,
      lifecycle_evidence_ref: submitted.evidenceRef,
      successor_docket_id: result?.successor_docket_id ?? submitted.successorDocketId ?? null,
    };
    setRetainedDockets((current) => ({ ...current, [currentDocket.id]: updatedSnapshot }));
    setSelectedId(currentDocket.id);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["ip", "prosecution", currentDocket.id] }),
      refresh(),
    ]);
    try {
      const authoritative = await fetchIpDocket(currentDocket.id, { includeInactive: true });
      if (
        authoritative &&
        authoritative.id === currentDocket.id &&
        authoritative.lifecycle_version >= updatedSnapshot.lifecycle_version
      ) {
        setRetainedDockets((current) => ({ ...current, [currentDocket.id]: authoritative }));
      }
    } catch {
      // Keep the already-recorded snapshot if the follow-up read fails.
    }
  };

  useEffect(() => {
    if (!createdDocketId || selected?.id !== createdDocketId) return;
    const heading = document.getElementById("ip-docket-title");
    if (!heading) return;
    heading.scrollIntoView?.({ block: "start" });
    heading.focus({ preventScroll: true });
    setCreatedDocketId(null);
  }, [createdDocketId, selected?.id]);

  if (!canView) {
    return (
      <EmptyState
        title="IP docket access required"
        description="Your role does not include permission to view intellectual-property records."
      />
    );
  }

  if (readiness.isPending) {
    return (
      <Card>
        <CardContent className="py-10 text-sm">Checking IP workspace readiness…</CardContent>
      </Card>
    );
  }

  if (readiness.isError) {
    return (
      <EmptyState
        title="IP workspace is unavailable"
        description={apiErrorMessage(
          readiness.error,
          "Readiness could not be verified, so IP operations remain disabled.",
        )}
        action={<Button onClick={() => readiness.refetch()}>Retry readiness check</Button>}
      />
    );
  }

  if (!readiness.data.workspace_available) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
      <IpReadinessGate
        features={readiness.data.features}
        timezone={readiness.data.timezone}
        configurationStatus={readiness.data.configuration_status}
        canConfigure={canConfigure}
        currentMembershipId={session.context?.membership.id ?? null}
        onChanged={async () => {
          await queryClient.invalidateQueries({ queryKey: ["ip", "readiness"] });
        }}
      />
      <IpDomainAvailability domains={readiness.data.domains} />
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="IP"
        description="Each trade mark with its filing details, documents, deadlines, ownership history and costs."
        actions={
          canWrite || canConfigure ? (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {canConfigure ? <IconButton label="Workspace configuration" type="button" size="sm" variant="outline" className="h-10 w-10 shrink-0 p-0"
                aria-expanded={showConfiguration} aria-controls="ip-workspace-configuration-panel"
                onClick={() => setShowConfiguration((current) => !current)}>
                <Settings2 className="h-4 w-4" aria-hidden />
              </IconButton> : null}
              {canWrite ? <Button id="ip-new-trademark-toggle" type="button" size="sm"
                variant={showCreate ? "outline" : "primary"}
                aria-expanded={showCreate} aria-controls={showCreate ? IP_NEW_TRADEMARK_PANEL_ID : undefined}
                onClick={() => (showCreate ? closeCreate() : setShowCreate(true))}>
                <Plus className="h-4 w-4" aria-hidden /> New trademark
              </Button> : null}
            </div>
          ) : null
        }
      />

      {showCreate && canWrite ? (
        <IpTrademarkCreatePanel
          onCancel={closeCreate}
          onCreated={async (docket) => {
            setShowCreate(false);
            queryClient.setQueryData(["ip", "dockets", docket.id], docket);
            setSelectedId(docket.id);
            setCreatedDocketId(docket.id);
            setActiveTab("docket");
            if (requestedDocketId || searchParams.get("tab")) {
              replaceQuery({ docket: null, view: null, proceeding: null, draft: null, tab: null });
            }
            await refresh();
          }}
        />
      ) : null}

      {canConfigure && showConfiguration ? (
        <section id="ip-workspace-configuration-panel" aria-label="Workspace configuration"
          data-testid="ip-workspace-configuration-panel" className="min-w-0">
          <IpWorkspaceSetupCard status={readiness.data.configuration_status}
            currentMembershipId={session.context?.membership.id ?? null}
            onChanged={async () => { await queryClient.invalidateQueries({ queryKey: ["ip", "readiness"] }); }} />
        </section>
      ) : null}

      <Tabs value={activeTab} onValueChange={changeTab} className="min-w-0">
        <TabsList className="h-auto w-full min-w-0 flex-wrap sm:w-auto" aria-label="IP workspace areas">
          <TabsTrigger value="docket">Docket</TabsTrigger>
          <TabsTrigger value="documents">Documents</TabsTrigger>
          <TabsTrigger value="availability">Domain availability</TabsTrigger>
        </TabsList>
        <TabsContent value="availability">
          {activeTab === "availability" ? (
            <IpDomainAvailability domains={readiness.data.domains} />
          ) : null}
        </TabsContent>
        <TabsContent value="documents">
          {activeTab !== "documents" ? null : deepLinkDocketPending ? (
            <Card><CardContent className="py-10 text-sm">Loading IP docket…</CardContent></Card>
          ) : (
            <IpDocumentWorkspace
              preferredDocketId={requestedDocketId ?? undefined}
              canUpload={canWrite && canUploadDocuments}
              canManage={canWrite && canManageDocuments}
              canReview={canReview}
              canConfigure={canConfigure}
            />
          )}
        </TabsContent>
        <TabsContent value="docket">
          {activeTab !== "docket" ? null : deepLinkDocketPending && requestedView === "access" && canManageAccess ? (
            <IpAccessWorkspaceLoading />
          ) : deepLinkDocketPending ? (
            <Card><CardContent className="py-10 text-sm">Loading IP docket…</CardContent></Card>
          ) : requestedDocketId && requestedDocket.isError ? (
            <EmptyState
              title="Could not load the linked IP docket"
              description={apiErrorMessage(requestedDocket.error, "The selected IP record is unavailable.")}
              action={<Button onClick={() => requestedDocket.refetch()}>Retry linked docket</Button>}
            />
          ) : listing.isPending && !selected && !hasActivePortfolioSearch ? (
            <Card><CardContent className="py-10 text-sm">Loading IP docket…</CardContent></Card>
          ) : listing.isError && !selected && !hasActivePortfolioSearch ? (
            <EmptyState
              title="Could not load the IP docket"
              description={apiErrorMessage(listing.error, "The IP API did not respond.")}
              action={<Button onClick={() => listing.refetch()}>Retry</Button>}
            />
          ) : portfolioDockets.length === 0 && !hasActivePortfolioSearch && !includeInactiveInListing ? (
            <EmptyState
              title="No IP records yet"
              description="Create a trademark record to validate filing particulars and begin the evidence-backed docket."
            />
          ) : (
            <div className="flex min-w-0 flex-col gap-5">
              {!requestedDocketId ? <CoverageDecisionsCard onChanged={refresh} /> : null}
              <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.4fr)]">
          <Card className="min-w-0">
            <CardHeader className="flex flex-col gap-3">
              <CardTitle as="h2">Portfolio</CardTitle>
              <div className="relative flex min-w-0 items-center">
                <Search className="pointer-events-none absolute left-3 h-4 w-4 text-[var(--color-mute)]" aria-hidden />
                <Input
                  id="ip-portfolio-search"
                  type="search"
                  aria-label="Search portfolio dockets"
                  placeholder="Search by docket title, trademark, holder, or identifier..."
                  value={portfolioQuery}
                  onChange={(event) => setPortfolioQuery(event.target.value)}
                  className="pl-9 pr-9"
                />
                {portfolioQuery ? (
                  <IconButton
                    type="button"
                    label="Clear portfolio search"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setPortfolioQuery("");
                      setDebouncedPortfolioQuery("");
                    }}
                    className="absolute right-1.5 h-7 w-7 p-0 text-[var(--color-mute)] hover:bg-[var(--color-bg-2)] hover:text-[var(--color-ink)]"
                  >
                    <X className="h-4 w-4" aria-hidden />
                  </IconButton>
                ) : null}
              </div>
              <label className="flex min-w-0 items-center gap-2 text-xs text-[var(--color-ink-2)]">
                <input
                  type="checkbox"
                  data-testid="ip-docket-include-archived"
                  checked={showArchivedDockets}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setShowArchivedDockets(checked);
                    if (!checked) setArchivedStatusFilter("all");
                  }}
                />
                <span>Show archived &amp; terminal dockets</span>
              </label>
              {showArchivedDockets ? (
                <div
                  className="flex min-w-0 flex-wrap gap-1.5"
                  role="group"
                  aria-label="Filter archived docket statuses"
                >
                  <button
                    type="button"
                    data-testid="ip-docket-status-chip-all"
                    aria-pressed={archivedStatusFilter === "all"}
                    onClick={() => setArchivedStatusFilter("all")}
                    className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                      archivedStatusFilter === "all"
                        ? "border-[var(--color-brand-500)] bg-[var(--color-brand-50)] text-[var(--color-brand-700)]"
                        : "border-[var(--color-line)] bg-white text-[var(--color-ink-2)]"
                    }`}
                  >
                    All
                  </button>
                  {TERMINAL_DOCKET_STATUSES.map((status) => (
                    <button
                      key={status}
                      type="button"
                      data-testid={`ip-docket-status-chip-${status}`}
                      aria-pressed={archivedStatusFilter === status}
                      onClick={() => setArchivedStatusFilter(status)}
                      className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                        archivedStatusFilter === status
                          ? "border-[var(--color-brand-500)] bg-[var(--color-brand-50)] text-[var(--color-brand-700)]"
                          : "border-[var(--color-line)] bg-white text-[var(--color-ink-2)]"
                      }`}
                    >
                      {lifecycleStatusBadgeLabel(status)}
                    </button>
                  ))}
                </div>
              ) : null}
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              {requestedDocketId && !hasActivePortfolioSearch && !includeInactiveInListing ? (
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--color-line)] pb-3 text-xs text-[var(--color-mute)]" role="status">
                  <span>Showing the record selected by this link.</span>
                  <Link className="font-semibold text-[var(--color-brand-700)]" href="/app/ip/portfolio">
                    Open full portfolio
                  </Link>
                </div>
              ) : listing.isFetching ? (
                <p className="text-sm text-[var(--color-mute)]" role="status">
                  Loading the portfolio…
                </p>
              ) : listing.isError ? (
                <Button variant="secondary" onClick={() => listing.refetch()}>
                  Retry portfolio
                </Button>
              ) : null}
              {listing.data?.has_more ? (
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--color-line)] pb-3 text-xs text-[var(--color-mute)]" role="status">
                  <span>Showing the 100 most recently updated records.</span>
                  <Link className="font-semibold text-[var(--color-brand-700)]" href="/app/ip/portfolio">
                    Open full portfolio
                  </Link>
                </div>
              ) : null}
              {portfolioDockets.length === 0 && (hasActivePortfolioSearch || includeInactiveInListing) && !listing.isFetching && !listing.isError ? (
                <p
                  className="rounded-md border border-dashed border-[var(--color-line)] p-4 text-center text-sm text-[var(--color-mute)]"
                  role="status"
                >
                  {hasActivePortfolioSearch
                    ? `No IP dockets match "${trimmedPortfolioQuery || debouncedPortfolioQuery}".`
                    : `No ${archivedStatusFilter === "all" ? "archived or active" : lifecycleStatusBadgeLabel(archivedStatusFilter).toLowerCase()} IP dockets found.`}
                </p>
              ) : null}
              {portfolioDockets.map((row) => {
                const rowIsTerminal = !row.is_active || isTerminalDocketStatus(row.status);
                return (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => setSelectedId(row.id)}
                    className={`min-w-0 rounded-lg border p-3 text-left ${
                      selected?.id === row.id
                        ? "border-[var(--color-brand-500)] bg-[var(--color-brand-50)]"
                        : "border-[var(--color-line)] bg-white"
                    }`}
                    data-testid={`ip-docket-${row.id}`}
                  >
                    <span className="flex min-w-0 items-center justify-between gap-2">
                      <span className="min-w-0 truncate font-semibold">{row.title}</span>
                      {rowIsTerminal ? (
                        <Badge tone="warning">{lifecycleStatusBadgeLabel(row.status)}</Badge>
                      ) : null}
                    </span>
                    <span className="mt-1 block text-xs text-[var(--color-mute)]">
                      {row.primary_identifier ?? "Unfiled"} · {recordStatusLabel(row.status)} · v{row.current_version}
                    </span>
                  </button>
                );
              })}
            </CardContent>
          </Card>

          {selected ? (
            <DocketWorkspace
              key={selected.id}
              docket={selected}
              canWrite={canWrite}
              canReview={canReview}
              canCreateDraft={canCreateDraft}
              canEditDraft={canEditDraft}
              canGenerateDraft={canGenerateDraft}
              canReviewDraft={canReviewDraft}
              canFinalizeDraft={canFinalizeDraft}
              canFinance={canFinance}
              canManageAccess={canManageAccess}
              initialView={requestedDocketId === selected.id ? requestedView : "overview"}
              initialProceedingId={
                requestedDocketId === selected.id ? requestedProceedingId : null
              }
              initialDraftId={requestedDocketId === selected.id ? requestedDraftId : null}
              currentMembershipId={session.context?.membership.id ?? null}
              onChanged={refresh}
              onLifecycleTransitioned={handleLifecycleTransitioned}
            />
          ) : null}
              </div>
            </div>
          )}
        </TabsContent>
      </Tabs>

      <IpAutomationReadiness
        features={readiness.data.features}
        manualDocketingAvailable={readiness.data.manual_docketing_available}
        canConfigure={canConfigure}
        onOpenConfiguration={() => {
          setShowConfiguration(true);
          window.setTimeout(() => document.getElementById("ip-workspace-configuration-panel")?.scrollIntoView?.({ block: "start" }), 0);
        }}
      />
    </div>
  );
}

function IpAccessWorkspaceLoading() {
  return (
    <Card className="min-w-0" data-testid="ip-access-workspace-loading">
      <CardHeader>
        <CardTitle as="h3">Internal access and ethical walls</CardTitle>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">
        <p className="text-sm text-[var(--color-mute)]">
          IP access is independent from a linked Matter. Linked Matter permissions are never
          copied.
        </p>
        <p className="text-sm" role="status">
          Loading the selected docket and its access policy…
        </p>
      </CardContent>
    </Card>
  );
}

function duePhrase(dueOn: string | null, daysUntilDue: number | null) {
  if (!dueOn) return "No due date recorded";
  const on = formatLegalDate(dueOn);
  if (daysUntilDue === null) return `Due ${on}`;
  if (daysUntilDue < 0) return `Due ${on} · ${Math.abs(daysUntilDue)} days overdue`;
  if (daysUntilDue === 0) return `Due ${on} · today`;
  return `Due ${on} · in ${daysUntilDue} ${daysUntilDue === 1 ? "day" : "days"}`;
}

/**
 * Coverage transfers waiting on the signed-in member (CAL-OPS-08).
 *
 * Rendered above the portfolio because a pending decision blocks someone
 * else's work, and it is omitted entirely when there is nothing to decide —
 * a permanently empty band would train people to ignore the space.
 */
function CoverageDecisionsCard({ onChanged }: { onChanged: () => Promise<void> }) {
  const [decliningId, setDecliningId] = useState<string | null>(null);
  const [declineReason, setDeclineReason] = useState("");
  const [deepLinked] = useState(
    () => typeof window !== "undefined" && window.location.hash === "#coverage-decisions",
  );
  const awaiting = useQuery({
    queryKey: ["ip-coverage-awaiting-me"],
    queryFn: fetchIpCoverageTransfersAwaitingMe,
  });

  const decide = useMutation({
    mutationFn: (input: {
      coverageId: string;
      decision: "accepted" | "rejected";
      reason?: string;
    }) => decideIpCoverageTransfer(input.coverageId, {
      decision: input.decision,
      reason: input.reason,
    }),
    onSuccess: async (_result, input) => {
      toast.success(
        input.decision === "accepted"
          ? "You are now responsible for this deadline."
          : "Declined. The deadline stays with a named owner.",
      );
      setDecliningId(null);
      setDeclineReason("");
      await awaiting.refetch();
      await onChanged();
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not record your decision.")),
  });

  const transfers = useMemo(() => {
    const rows = awaiting.data?.transfers ?? [];
    // Soonest first: the decision that can still be acted on matters most.
    return [...rows].sort((a, b) => {
      if (a.due_on === b.due_on) return a.docket_title.localeCompare(b.docket_title);
      if (!a.due_on) return 1;
      if (!b.due_on) return -1;
      return a.due_on < b.due_on ? -1 : 1;
    });
  }, [awaiting.data]);

  const initialDecisionError = awaiting.isError && awaiting.data === undefined;
  // The band exists only when there is a decision. Only a deep link holds its
  // place while loading: an empty placeholder above the docket collapsed after
  // a new docket had scrolled into view and pushed it off screen (BUG-001).
  const showDecisionCard =
    (awaiting.isPending && deepLinked) || initialDecisionError || transfers.length > 0;

  // The target is query-backed and usually does not exist when the browser
  // first processes /app/ip#coverage-decisions. Honor the deep link once the
  // asynchronous card has actually mounted.
  useEffect(() => {
    if (showDecisionCard && deepLinked) {
      const target = document.getElementById("coverage-decisions");
      target?.scrollIntoView({
        block: "start",
      });
      target?.focus({ preventScroll: true });
    }
  }, [deepLinked, showDecisionCard]);

  if (!showDecisionCard) return null;

  return (
    <Card
      id="coverage-decisions"
      tabIndex={-1}
      className="min-w-0 scroll-mt-6 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
      data-testid="ip-coverage-decisions"
    >
      <CardHeader>
        <CardTitle as="h2">Coverage awaiting your decision</CardTitle>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">
        {awaiting.isPending ? (
          <div
            className="flex min-w-0 flex-col gap-2"
            role="status"
            aria-live="polite"
            aria-busy="true"
            data-testid="ip-coverage-decisions-loading"
          >
            <span className="sr-only">Loading coverage decisions.</span>
            <Skeleton className="h-20 w-full" aria-hidden="true" />
          </div>
        ) : initialDecisionError ? (
          <QueryErrorState
            error={awaiting.error}
            title="Could not load coverage decisions"
            onRetry={() => awaiting.refetch()}
          />
        ) : transfers.map((row) => {
          const isDeclining = decliningId === row.coverage_id;
          const reasonId = `decline-reason-${row.coverage_id}`;
          return (
            <div
              key={row.coverage_id}
              className="min-w-0 rounded-lg border border-[var(--color-line)] bg-white p-4"
              data-testid={`ip-coverage-decision-${row.coverage_id}`}
            >
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="min-w-0 break-words font-semibold">{row.docket_title}</span>
                {row.docket_identifier ? (
                  <span className="tabular-nums text-xs text-[var(--color-mute)]">
                    {row.docket_identifier}
                  </span>
                ) : null}
                {row.critical ? <Badge tone="warning">Critical</Badge> : null}
              </div>

              <p className="mt-1 text-sm tabular-nums text-[var(--color-ink-2)]">
                {row.deadline_title ? `${row.deadline_title} · ` : ""}
                {duePhrase(row.due_on, row.days_until_due)}
              </p>

              <p className="mt-2 max-w-[70ch] text-sm text-[var(--color-mute)]">
                {row.transfer_kind === "immediate"
                  ? `You already hold this deadline. Declining moves it to ${
                      row.escalation_label ?? "the escalation owner"
                    }.`
                  : `${row.responsible_label} remains responsible until you accept.`}
              </p>

              {row.reason ? (
                <p className="mt-1 max-w-[70ch] text-sm text-[var(--color-mute)]">
                  Reason given: {row.reason}
                </p>
              ) : null}

              {isDeclining ? (
                <div className="mt-3 flex min-w-0 flex-col gap-2">
                  <Label htmlFor={reasonId}>Why are you declining?</Label>
                  <Textarea
                    id={reasonId}
                    value={declineReason}
                    onChange={(event) => setDeclineReason(event.target.value)}
                    placeholder="This is recorded against the deadline."
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={declineReason.trim().length < 5 || decide.isPending}
                      onClick={() =>
                        decide.mutate({
                          coverageId: row.coverage_id,
                          decision: "rejected",
                          reason: declineReason.trim(),
                        })
                      }
                    >
                      Confirm decline
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setDecliningId(null);
                        setDeclineReason("");
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    disabled={decide.isPending}
                    onClick={() =>
                      decide.mutate({ coverageId: row.coverage_id, decision: "accepted" })
                    }
                  >
                    Accept responsibility
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={decide.isPending}
                    onClick={() => {
                      setDecliningId(row.coverage_id);
                      setDeclineReason("");
                    }}
                  >
                    Decline
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

function IpReadinessGate({
  features,
  timezone,
  configurationStatus,
  canConfigure,
  currentMembershipId,
  onChanged,
}: {
  features: IpFeatureReadiness[];
  timezone: string;
  configurationStatus?: IpWorkspaceConfigurationStatus;
  canConfigure: boolean;
  currentMembershipId: string | null;
  onChanged: () => Promise<void>;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        title="IP workspace setup"
        description="Operational records stay hidden until your role, the CaseOps rollout and this workspace's IP setup are all ready."
      />
      <Card className="min-w-0">
        <CardHeader><CardTitle as="h2">Readiness checks</CardTitle></CardHeader>
        <CardContent className="flex min-w-0 flex-col gap-3">
          <p className="text-sm text-[var(--color-mute)]">Workspace timezone: {timezone}</p>
          {features.map((feature) => (
            <div
              key={feature.feature_id}
              className="flex min-w-0 w-full flex-col gap-2 rounded-lg border border-[var(--color-line)] p-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between"
              data-testid={`ip-readiness-${feature.feature_id}`}
            >
              <div className="min-w-0">
                <div className="break-words font-semibold">{enumLabel(feature.feature_id)}</div>
                <div className="mt-1 break-words text-xs text-[var(--color-mute)]">
                  {feature.available ? "Ready" : readinessReasonText(feature)}
                </div>
              </div>
              <span className={feature.available ? "text-sm font-semibold text-[var(--color-success-700)]" : "text-sm font-semibold text-[var(--color-warning-700)]"}>
                {feature.available ? "Ready" : "Disabled"}
              </span>
              {!feature.available && feature.manual_fallback_feature_id ? (
                <div className="w-full break-words text-xs text-[var(--color-mute)]">
                  Manual fallback: {enumLabel(feature.manual_fallback_feature_id)}
                </div>
              ) : null}
            </div>
          ))}
        </CardContent>
      </Card>
      {canConfigure ? (
        <IpWorkspaceSetupCard
          status={configurationStatus}
          currentMembershipId={currentMembershipId}
          onChanged={onChanged}
        />
      ) : null}
    </div>
  );
}

// Each self-test and the words on its button. The notice after a run names
// the test the same way.
const WORKSPACE_TESTS = [
  ["connection", "Test provider connection"],
  ["source_open", "Test source open"],
  ["notification", "Test notification (dry run)"],
  ["deadline_calculation", "Test sample deadline"],
] as const;

function IpWorkspaceSetupCard({
  status,
  currentMembershipId,
  onChanged,
}: {
  status?: IpWorkspaceConfigurationStatus;
  currentMembershipId: string | null;
  onChanged: () => Promise<void>;
}) {
  const configuration = status?.configuration ?? null;
  const currentForm = {
    jurisdiction: configuration?.jurisdictions_json[0] ?? "IN",
    office: configuration?.offices_json[0] ?? "IP India",
    timezone: configuration?.timezone ?? "Asia/Kolkata",
    holidayCalendar: configuration?.holiday_calendar_key ?? "IN-CENTRAL-2026",
    providerKey: configuration?.provider_keys_json[0] ?? "",
    acceptTerms: Boolean(configuration?.provider_keys_json[0]) && Boolean(configuration?.provider_terms_version)
      && configuration?.provider_terms_accepted_at != null,
    // Deadline and notification automation are on with the workspace; only
    // registry sync is still switched on here.
    automations: {
      registry_sync: configuration?.enabled_automations_json.includes("registry_sync") ?? false,
    },
  };
  const [configurationEdits, setConfigurationEdits] = useState<Partial<typeof currentForm>>({});
  const { jurisdiction, office, timezone, holidayCalendar, providerKey, acceptTerms, automations } = {
    ...currentForm, ...configurationEdits,
  };
  const editConfiguration = (changes: Partial<typeof currentForm>) =>
    setConfigurationEdits((current) => ({ ...current, ...changes }));
  const configurationVersion = configuration?.version ?? null;
  const [renewalPolicyDraft, setRenewalPolicyDraft] = useState<{
    version: number | null; cadence: string; time: string;
  } | null>(null);
  const renewalCadence = renewalPolicyDraft?.version === configurationVersion
    ? renewalPolicyDraft.cadence
    : configuration ? String(configuration.renewal_reminder_cadence_days ?? "") : "1";
  const renewalTime = renewalPolicyDraft?.version === configurationVersion
    ? renewalPolicyDraft.time
    : configuration ? configuration.renewal_reminder_delivery_time ?? "" : "09:00";
  const cadenceDays = Number(renewalCadence);
  const cadenceValid = Number.isInteger(cadenceDays) && cadenceDays >= 1 && cadenceDays <= 31;
  const deliveryTimeValid = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(renewalTime);
  const escalationOwner =
    configuration?.escalation_owner_membership_id ?? currentMembershipId ?? "";
  const providerAdapters = status?.provider_adapters ?? [];
  const selectedAdapter = providerAdapters.find(
    (adapter) => adapter.provider === providerKey,
  );
  const consentTermsVersion = configuration?.provider_keys_json[0] === providerKey
    ? configuration.provider_terms_version : "2026.1";

  const save = useMutation({
    mutationFn: () =>
      saveIpWorkspaceConfiguration({
        currentConfiguration: configuration ?? undefined,
        expectedVersion: configuration?.version ?? null,
        jurisdiction,
        office,
        timezone,
        holidayCalendarKey: holidayCalendar,
        renewalReminderCadenceDays: cadenceDays,
        renewalReminderDeliveryTime: renewalTime,
        escalationOwnerMembershipId: escalationOwner,
        providerKey,
        acceptProviderTerms: acceptTerms,
      }),
    onSuccess: async () => {
      toast.success("IP workspace configuration saved; prior tests and enablement were reset.");
      await onChanged();
    },
    onError: (error) =>
      toast.error(apiErrorMessage(error, "Could not save IP workspace configuration.")),
  });
  const test = useMutation({
    mutationFn: (testKind: IpWorkspaceTestResult["test_kind"]) => {
      if (!configuration) throw new Error("Save the configuration before running tests.");
      return runIpWorkspaceTest({
        version: configuration.version,
        testKind,
        providerKey:
          testKind === "connection" || testKind === "source_open"
            ? providerKey || null
            : null,
      });
    },
    onSuccess: async (result) => {
      const name = WORKSPACE_TESTS.find(([kind]) => kind === result.test_kind)?.[1] ?? "The test";
      if (result.status === "passed") toast.success(`${name}: passed.`);
      else toast.error(`${name} failed: ${enumLabel(result.failure_code) || "no reason was given"}.`);
      await onChanged();
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Readiness test could not run.")),
  });
  const enable = useMutation({
    mutationFn: (includeAutomations: boolean) => {
      if (!configuration) throw new Error("Save the configuration before enabling.");
      const enabledAutomations = includeAutomations
        ? (Object.entries(automations)
            .filter(([, enabled]) => enabled)
            .map(([feature]) => feature) as Array<
            "registry_sync" | "deadline_automation" | "notification_automation"
          >)
        : [];
      return enableIpWorkspace({ version: configuration.version, enabledAutomations });
    },
    onSuccess: async (result) => {
      toast.success(
        result.configuration?.enabled_automations_json.length
          ? "IP workspace and registry sync enabled for this tenant."
          : "IP workspace enabled; registry sync remains off.",
      );
      await onChanged();
    },
    onError: (error) => toast.error(apiErrorMessage(error, "IP workspace is not ready.")),
  });

  const tests = status?.tests ?? [];
  const latest = new Map<string, IpWorkspaceTestResult>();
  tests.forEach((row) => {
    if (!latest.has(row.test_kind)) latest.set(row.test_kind, row);
  });

  return (
    <Card className="min-w-0" data-testid="ip-workspace-configuration">
      <CardHeader><CardTitle as="h2">Configure pilot workspace</CardTitle></CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-5">
        <div className="grid min-w-0 gap-4 sm:grid-cols-2">
          <Field label="Enabled asset type">
            <Input value={configuration ? configuration.enabled_asset_types_json
              .map((kind) => enumLabel(kind)).join(", ")
              : "Trademark"} disabled aria-label="Enabled asset type" />
          </Field>
          <Field label="Jurisdiction">
            <Input value={jurisdiction} onChange={(event) => editConfiguration({ jurisdiction: event.target.value })} />
          </Field>
          <Field label="Office">
            <Input value={office} onChange={(event) => editConfiguration({ office: event.target.value })} />
          </Field>
          <Field label="IANA timezone">
            <Input value={timezone} onChange={(event) => editConfiguration({ timezone: event.target.value })} />
          </Field>
          <Field label="Holiday calendar">
            <Input
              value={holidayCalendar}
              onChange={(event) => editConfiguration({ holidayCalendar: event.target.value })}
            />
          </Field>
          <Field label="Renewal reminder cadence (days)">
            <Input type="number" min={1} max={31} step={1} inputMode="numeric" required
              aria-invalid={!cadenceValid} value={renewalCadence}
              onChange={(event) => setRenewalPolicyDraft({ version: configurationVersion,
                cadence: event.target.value, time: renewalTime })} />
          </Field>
          <Field label="Renewal reminder local time">
            <Input type="time" step={60} required aria-label="Renewal reminder local time" aria-invalid={!deliveryTimeValid}
              aria-describedby="ip-renewal-reminder-timezone" value={renewalTime}
              onChange={(event) => setRenewalPolicyDraft({ version: configurationVersion,
                cadence: renewalCadence, time: event.target.value })} />
            <span id="ip-renewal-reminder-timezone" className="break-words text-xs text-[var(--color-mute)]">
              {timezone}
            </span>
          </Field>
          <Field label="Permitted registry provider (optional)">
            <select
              className={FORM_SELECT_CLASS}
              value={providerKey}
              onChange={(event) => {
                editConfiguration({ providerKey: event.target.value, acceptTerms: false,
                  automations: { ...automations, registry_sync: false } });
              }}
              aria-label="Permitted registry provider"
            >
              <option value="">Manual docketing only</option>
              {providerAdapters.map((adapter) => (
                <option key={adapter.provider} value={adapter.provider}>
                  {adapter.display_name} ({enumLabel(adapter.adapter_status)})
                </option>
              ))}
            </select>
          </Field>
        </div>

        {selectedAdapter ? (
          <div
            className="rounded-md border border-[var(--color-line)] p-3 text-sm"
            data-testid="ip-provider-contract"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{selectedAdapter.display_name}</span>
              <Badge
                tone={selectedAdapter.adapter_status === "implemented" ? "success" : "warning"}
              >
                {enumLabel(selectedAdapter.adapter_status)}
              </Badge>
              <Badge tone="neutral">
                {enumLabel(selectedAdapter.commercial_terms_status)}
              </Badge>
            </div>
            {selectedAdapter.legal_coverage.map((coverage) => (
              <div key={`${coverage.jurisdiction}:${coverage.office}`} className="mt-2 text-xs">
                {coverage.jurisdiction} · {coverage.office} · {coverage.asset_types.join(", ")}
                {" · "}{enumLabel(coverage.coverage_status)} legal coverage
              </div>
            ))}
            {selectedAdapter.activation_blockers.length ? (
              <div className="mt-2 break-words text-xs text-[var(--color-warning-800)]">
                Activation blocked: {selectedAdapter.activation_blockers.join(", ")}
              </div>
            ) : null}
            {selectedAdapter.limitations.length ? (
              <ul className="mt-2 list-disc break-words pl-4 text-xs text-[var(--color-mute)]"
                data-testid="ip-provider-limitations">
                {selectedAdapter.limitations.map((limitation) => <li key={limitation}>{limitation}</li>)}
              </ul>
            ) : null}
          </div>
        ) : null}

        {!configuration ? <div className="rounded-lg border border-[var(--color-line)] p-3 text-sm">
          <div className="font-semibold">Seeded governance contract</div>
          <div className="mt-1 break-words text-xs text-[var(--color-mute)]">
            Document taxonomy {status?.document_taxonomy?.taxonomy_version ?? "server default"}
            {" "}· event catalogue ip-events-v1 · jurisdiction rule
            2026.1 · Monday–Friday working policy · in-app notification · 30-minute critical
            escalation.
          </div>
        </div> : null}

        <label className="flex min-w-0 items-start gap-2 text-sm">
          <input
            type="checkbox"
            checked={acceptTerms}
            onChange={(event) => editConfiguration({ acceptTerms: event.target.checked })}
            disabled={!providerKey.trim()}
          />
          <span className="min-w-0 break-words">
            Accept provider attribution and cost terms version {consentTermsVersion ?? "not configured"}. No credential is stored
            here; secrets remain in server-side integration settings.
          </span>
        </label>

        <div className="flex min-w-0 w-full flex-col gap-2 sm:flex-row sm:flex-wrap">
          <Button
            className="w-full sm:w-auto"
            onClick={() => save.mutate()}
            disabled={
              !jurisdiction.trim() ||
              !office.trim() ||
              !timezone.trim() ||
              !holidayCalendar.trim() ||
              !escalationOwner ||
              !cadenceValid ||
              !deliveryTimeValid ||
              (Boolean(providerKey.trim()) && (!acceptTerms || !consentTermsVersion)) ||
              save.isPending
            }
          >
            Save configuration
          </Button>
          <Link
            href="/app/admin/roles"
            className="w-full rounded-md border border-[var(--color-line)] px-3 py-2 text-center text-sm font-semibold sm:w-auto"
          >
            Map IP roles
          </Link>
          <Link
            href="/app/admin/teams"
            className="w-full rounded-md border border-[var(--color-line)] px-3 py-2 text-center text-sm font-semibold sm:w-auto"
          >
            Configure pilot teams
          </Link>
          <Link
            href="/app/admin/integrations"
            className="w-full rounded-md border border-[var(--color-line)] px-3 py-2 text-center text-sm font-semibold sm:w-auto"
          >
            Configure provider secrets
          </Link>
        </div>

        <div className="grid min-w-0 gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {WORKSPACE_TESTS.map(([kind, label]) => {
            const result = latest.get(kind);
            return (
              <div key={kind} className="flex min-w-0 flex-col gap-2 rounded-md bg-[var(--color-bg-2)] p-3">
                <div className="break-words text-xs text-[var(--color-mute)]">
                  {result
                    ? [enumLabel(result.status), enumLabel(result.failure_code)].filter(Boolean).join(" · ")
                    : "Not run"}
                </div>
                <Button
                  size="sm"
                  className="w-full"
                  variant="secondary"
                  onClick={() => test.mutate(kind)}
                  disabled={
                    !configuration ||
                    ((kind === "connection" || kind === "source_open") && !providerKey.trim()) ||
                    test.isPending
                  }
                >
                  {label}
                </Button>
              </div>
            );
          })}
        </div>

        <fieldset className="min-w-0 rounded-lg border border-[var(--color-line)] p-3">
          <legend className="px-1 text-sm font-semibold">Optional automation</legend>
          <p className="break-words text-xs text-[var(--color-mute)]" data-testid="ip-default-automations">
            Deadline automation and notification automation are on whenever this workspace is enabled.
          </p>
          <div className="mt-2 grid gap-2">
            {(Object.keys(automations) as Array<keyof typeof automations>).map((feature) => (
              <label key={feature} className="flex min-w-0 items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={automations[feature]}
                  disabled={
                    feature === "registry_sync" &&
                    selectedAdapter?.adapter_status !== "implemented"
                  }
                  onChange={(event) =>
                    editConfiguration({ automations: { ...automations, [feature]: event.target.checked } })
                  }
                />
                <span className="break-words">{enumLabel(feature)}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {status?.enablement_blockers.length ? (
          <div className="break-words text-xs text-[var(--color-warning-800)]" data-testid="ip-setup-blockers">
            Current blockers: {status.enablement_blockers.join(", ")}
          </div>
        ) : null}
        <div className="flex min-w-0 w-full flex-col gap-2 sm:flex-row sm:flex-wrap">
          <Button
            className="w-full sm:w-auto"
            variant="secondary"
            onClick={() => enable.mutate(false)}
            disabled={!configuration || enable.isPending}
          >
            Enable manual workspace
          </Button>
          <Button
            className="w-full sm:w-auto"
            onClick={() => enable.mutate(true)}
            disabled={!configuration || enable.isPending}
          >
            Enable selected tested automations
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

const IDENTIFIER_LABEL: Record<IpIdentifier["identifier_kind"], string> = {
  application: "Application no.",
  registration: "Registration no.",
  opposition: "Opposition no.",
  rectification: "Rectification no.",
  cancellation: "Cancellation no.",
  non_use_removal: "Non-use proceeding no.",
  appeal: "Appeal no.",
  court: "Court reference",
};

function IdentityCard({ docket, enabled, onChanged }: { docket: IpDocket; enabled: boolean; onChanged: () => Promise<void> }) {
  const queryClient = useQueryClient();
  const core = useQuery({
    queryKey: ["ip", "core-records", docket.id],
    queryFn: () => fetchIpCoreRecords(docket.id),
  });
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ["ip", "core-records", docket.id] });

  return (
    <Card className="min-w-0 xl:col-span-2" data-testid="ip-identity-workspace">
      <CardHeader><CardTitle as="h3">Application identity and duplicate review</CardTitle></CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-4">
        {core.isPending ? <Skeleton className="h-24 w-full" /> : null}
        {core.isError ? <QueryErrorState error={core.error} title="Could not load application identity" onRetry={() => core.refetch()} /> : null}
        {core.data?.applications.map((application) => (
          <div key={application.id} className="flex min-w-0 flex-col gap-3">
            <ApplicationPhaseControl
              application={application}
              identifiers={core.data.identifiers}
              enabled={enabled}
              onChanged={refresh}
            />
            <IpFilingRecord
              docket={docket}
              application={application}
              identifiers={core.data.identifiers}
              canWrite={enabled}
              onChanged={onChanged}
            />
          </div>
        ))}
        {core.data && core.data.identifiers.length === 0 ? (
          <p className="text-sm text-[var(--color-mute)]">No registry identifier has been allocated yet.</p>
        ) : null}
        {core.data?.identifiers.map((identifier) => (
          <IdentifierControl
            key={identifier.id}
            docket={docket}
            identifier={identifier}
            enabled={enabled}
            onChanged={refresh}
          />
        ))}
      </CardContent>
    </Card>
  );
}

function ApplicationPhaseControl({ application, identifiers, enabled, onChanged }: {
  application: IpCoreRecords["applications"][number];
  identifiers: IpIdentifier[];
  enabled: boolean;
  onChanged: () => Promise<unknown>;
}) {
  const [phase, setPhase] = useState<"draft" | "pre_filing" | "filed">(
    application.filing_phase as "draft" | "pre_filing" | "filed",
  );
  // While filing operations are on, Filed comes only from a recorded office
  // acceptance (IpFilingRecord); the server refuses it here.
  const filing = useIpFilingOperations();
  const offerFiled = !filing.on || application.filing_phase === "filed";
  const [pendingAllocation, setPendingAllocation] = useState(
    application.source_pending_identifier_allocation,
  );
  const confirmedApplicationNumber = identifiers.some(
    (row) =>
      row.application_id === application.id &&
      row.identifier_kind === "application" &&
      row.reconciliation_status === "confirmed" &&
      row.effective_until === null,
  );
  const mutation = useMutation({
    mutationFn: () => updateTrademarkApplicationPhase({
      applicationId: application.id,
      expectedVersion: application.version,
      filingPhase: phase,
      sourcePendingIdentifierAllocation: phase === "filed" && !confirmedApplicationNumber && pendingAllocation,
    }),
    onSuccess: async () => { toast.success("Application filing phase updated."); await onChanged(); },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not update the filing phase.")),
  });
  const canApply =
    enabled &&
    phase !== application.filing_phase &&
    (phase !== "filed" || confirmedApplicationNumber || pendingAllocation);

  return (
    <div className="grid min-w-0 gap-3 border-b border-[var(--color-line)] pb-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end">
      <div className="min-w-0 text-sm">
        <div className="font-semibold">Trademark application</div>
        <div className="text-xs text-[var(--color-mute)]">{application.office} · {application.jurisdiction} · v{application.version}</div>
      </div>
      <Field label="Filing phase">
        <select className={FORM_SELECT_CLASS} value={phase} disabled={!enabled} onChange={(event) => setPhase(event.target.value as typeof phase)}>
          <option value="draft">Draft</option>
          <option value="pre_filing">Pre-filing</option>
          {offerFiled ? <option value="filed">Filed</option> : null}
        </select>
      </Field>
      <Button size="sm" disabled={!canApply || mutation.isPending} onClick={() => mutation.mutate()}>Update phase</Button>
      {phase === "filed" && !confirmedApplicationNumber ? (
        <label className="flex min-w-0 items-start gap-2 text-xs md:col-span-3">
          <input type="checkbox" checked={pendingAllocation} onChange={(event) => setPendingAllocation(event.target.checked)} />
          Registry source confirms the number is pending allocation
        </label>
      ) : null}
    </div>
  );
}

function IdentifierControl({ docket, identifier, enabled, onChanged }: {
  docket: IpDocket;
  identifier: IpIdentifier;
  enabled: boolean;
  onChanged: () => Promise<unknown>;
}) {
  const [reason, setReason] = useState("");
  const [candidateId, setCandidateId] = useState("");
  const [showCorrection, setShowCorrection] = useState(false);
  const [correctedValue, setCorrectedValue] = useState(identifier.raw_value);
  const [correctionReason, setCorrectionReason] = useState("");
  const preview = useQuery({
    queryKey: ["ip", "identifier-duplicates", docket.id, identifier.id],
    queryFn: () => previewIpIdentifierDuplicates(docket.id, identifier.id),
    enabled: identifier.reconciliation_status === "needs_review",
  });
  useEffect(() => {
    if (!candidateId && preview.data?.candidates[0]) {
      setCandidateId(preview.data.candidates[0].identifier_id);
    }
  }, [candidateId, preview.data]);
  const resolve = useMutation({
    mutationFn: (decision: "distinct" | "supersede") => resolveIpIdentifierDuplicate({
      docketId: docket.id,
      identifierId: identifier.id,
      decision,
      decisionToken: preview.data!.decision_token,
      reason,
      supersededByIdentifierId: decision === "supersede" ? candidateId : null,
    }),
    onSuccess: async (_result, decision) => {
      toast.success(decision === "distinct" ? "Identifier confirmed as a separate filing." : "Identifier superseded; both dockets and their evidence remain intact.");
      await onChanged();
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not resolve the duplicate.")),
  });
  const correct = useMutation({
    mutationFn: () => correctIpIdentifier({
      docketId: docket.id,
      identifier,
      rawValue: correctedValue,
      reason: correctionReason,
      effectiveFrom: TODAY,
    }),
    onSuccess: async (result) => {
      toast.success(result.duplicate_candidates.length ? "Correction saved and flagged for duplicate review." : "Correction saved with the prior value retained in history.");
      setShowCorrection(false);
      await onChanged();
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not correct the identifier.")),
  });

  return (
    <div className="min-w-0 rounded-md border border-[var(--color-line)] p-3 text-sm">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold">{IDENTIFIER_LABEL[identifier.identifier_kind]}</div>
          <div className="break-all tabular-nums tabular-nums">{identifier.raw_value}</div>
          <div className="mt-1 text-xs text-[var(--color-mute)]">{identifier.office} · {identifier.jurisdiction} · source {identifier.source}</div>
        </div>
        <Badge tone={identifier.reconciliation_status === "confirmed" ? "success" : "warning"}>{enumLabel(identifier.reconciliation_status)}</Badge>
      </div>
      {identifier.effective_until ? <p className="mt-2 text-xs text-[var(--color-mute)]">Historical value through {identifier.effective_until}</p> : null}
      {identifier.correction_reason ? <p className="mt-2 text-xs text-[var(--color-mute)]">Correction reason: {identifier.correction_reason}</p> : null}

      {identifier.reconciliation_status === "needs_review" ? (
        <div className="mt-3 flex min-w-0 flex-col gap-3 border-t border-[var(--color-line)] pt-3">
          {preview.isPending ? <Skeleton className="h-16 w-full" /> : null}
          {preview.isError ? <QueryErrorState error={preview.error} title="Could not preview duplicate candidates" onRetry={() => preview.refetch()} /> : null}
          {preview.data ? (
            <>
              <p className="text-xs text-[var(--color-mute)]">This preview changes nothing. Superseding retires this number only; it does not merge or delete either docket.</p>
              {preview.data.blocking_reasons.length ? <p className="text-xs text-[var(--color-danger-700)]">Automatic supersession blocked: {preview.data.blocking_reasons.map((item) => enumLabel(item)).join(", ")}</p> : null}
              {preview.data.candidates.map((candidate) => (
                <label key={candidate.identifier_id} className="flex min-w-0 items-start gap-2 rounded-md bg-[var(--color-bg-2)] p-2">
                  <input type="radio" name={`candidate-${identifier.id}`} checked={candidateId === candidate.identifier_id} onChange={() => setCandidateId(candidate.identifier_id)} />
                  <span className="min-w-0"><strong className="break-words">{candidate.docket_title}</strong><span className="block break-all tabular-nums text-xs">{candidate.raw_value}</span></span>
                </label>
              ))}
              <Field label="Decision reason"><Textarea value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
              <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap">
                {preview.data.allowed_decisions.includes("distinct") ? <Button size="sm" className="w-full sm:w-auto" disabled={!enabled || reason.trim().length < 5 || resolve.isPending} onClick={() => resolve.mutate("distinct")}>Confirm separate filing</Button> : null}
                {preview.data.allowed_decisions.includes("supersede") ? <Button size="sm" variant="secondary" className="w-full sm:w-auto" disabled={!enabled || !candidateId || reason.trim().length < 5 || resolve.isPending} onClick={() => resolve.mutate("supersede")}>Supersede this number</Button> : null}
              </div>
            </>
          ) : null}
        </div>
      ) : enabled && !identifier.effective_until ? (
        <div className="mt-3">
          {showCorrection ? (
            <form className="grid min-w-0 gap-3 border-t border-[var(--color-line)] pt-3 md:grid-cols-2" onSubmit={(event) => { event.preventDefault(); correct.mutate(); }}>
              <Field label={`Corrected ${IDENTIFIER_LABEL[identifier.identifier_kind].toLowerCase()}`}><Input value={correctedValue} onChange={(event) => setCorrectedValue(event.target.value)} /></Field>
              <Field label="Correction reason"><Textarea value={correctionReason} onChange={(event) => setCorrectionReason(event.target.value)} /></Field>
              <div className="flex min-w-0 flex-col gap-2 sm:flex-row md:col-span-2"><Button size="sm" type="submit" disabled={correctedValue.trim() === identifier.raw_value || correctionReason.trim().length < 5 || correct.isPending}>Save correction</Button><Button size="sm" type="button" variant="ghost" onClick={() => setShowCorrection(false)}>Cancel</Button></div>
            </form>
          ) : <Button size="sm" variant="ghost" onClick={() => setShowCorrection(true)}>Correct identifier</Button>}
        </div>
      ) : null}
    </div>
  );
}

function DocketWorkspace({
  docket,
  canWrite,
  canReview,
  canCreateDraft,
  canEditDraft,
  canGenerateDraft,
  canReviewDraft,
  canFinalizeDraft,
  canFinance,
  canManageAccess,
  initialView,
  initialProceedingId,
  initialDraftId,
  currentMembershipId,
  onChanged,
  onLifecycleTransitioned,
}: {
  docket: IpDocket;
  canWrite: boolean;
  canReview: boolean;
  canCreateDraft: boolean;
  canEditDraft: boolean;
  canGenerateDraft: boolean;
  canReviewDraft: boolean;
  canFinalizeDraft: boolean;
  canFinance: boolean;
  canManageAccess: boolean;
  initialView: DocketView;
  initialProceedingId: string | null;
  initialDraftId: string | null;
  currentMembershipId: string | null;
  onChanged: () => Promise<void>;
  onLifecycleTransitioned?: (
    currentDocket: IpDocket,
    result: IpLifecycleTransition | undefined,
    submitted: {
      toStatus: string;
      effectiveAt: string;
      reason: string;
      outcome: string;
      evidenceRef: string;
      successorDocketId: string | null;
    },
  ) => Promise<void>;
}) {
  const classes = docket.current_particulars.classes_json;
  const isTerminal = !docket.is_active || isTerminalDocketStatus(docket.status);
  const effectiveWrite = canWrite && !isTerminal;
  const effectiveReview = canReview && !isTerminal;
  const effectiveFinance = canFinance && !isTerminal;
  const effectiveCreateDraft = canCreateDraft && !isTerminal;
  const effectiveEditDraft = canEditDraft && !isTerminal;
  const effectiveGenerateDraft = canGenerateDraft && !isTerminal;
  const effectiveReviewDraft = canReviewDraft && !isTerminal;
  const effectiveFinalizeDraft = canFinalizeDraft && !isTerminal;
  const [activeView, setActiveView] = useState<DocketView>(initialView);
  const [focusDraftOnly, setFocusDraftOnly] = useState(
    Boolean(initialProceedingId && initialDraftId),
  );
  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="ip-docket-workspace">
      <Card className="min-w-0">
        <CardHeader className="gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <CardTitle as="h2" id="ip-docket-title" tabIndex={-1} className="min-w-0 scroll-mt-20 break-words outline-none">{docket.title}</CardTitle>
            {isTerminal ? (
              <span data-testid="ip-docket-terminal-badge">
                <Badge tone="warning">{lifecycleStatusBadgeLabel(docket.status)}</Badge>
              </span>
            ) : null}
          </div>
          {/* Registry identities attach to national trademark records; Madrid records are reconciled in the Madrid portfolio. */}
          {docket.record_type === "trademark" ? (
            <Link href={`/app/ip/registry?docket=${encodeURIComponent(docket.id)}`} className="shrink-0 text-sm font-semibold text-[var(--color-brand-700)] hover:underline">
              Reconcile with registry
            </Link>
          ) : null}
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {isTerminal ? (
            <div
              role="status"
              data-testid="ip-docket-terminal-banner"
              className="flex min-w-0 flex-col gap-1.5 rounded-md border border-[var(--color-line)] p-3 text-xs text-[var(--color-warning-700)] sm:col-span-2 xl:col-span-4"
            >
              <p className="font-semibold">
                Read-only archived docket · {lifecycleStatusBadgeLabel(docket.status)}
              </p>
              <p>
                This docket is {lifecycleStatusBadgeLabel(docket.status)} and preserved in read-only
                mode. Original particulars, documents, and transition evidence remain accessible,
                and generic updates or new child work are disabled.
              </p>
              {docket.successor_docket_id ? (
                <p>
                  Transferred to successor docket:{" "}
                  <Link
                    href={`/app/ip?docket=${encodeURIComponent(docket.successor_docket_id)}`}
                    className="font-semibold text-[var(--color-brand-700)] underline"
                  >
                    Open successor docket ({docket.successor_docket_id})
                  </Link>
                </p>
              ) : null}
            </div>
          ) : null}
          <Metric label="Readiness" value={docket.current_particulars.readiness_status} icon={FileCheck2} />
          <Metric label="Form" value={`${docket.current_particulars.form_key} ${docket.current_particulars.form_version}`} icon={Scale} />
          <Metric label="Deadline incidents" value={String(docket.deadline_incidents.length)} icon={AlertTriangle} />
          <Metric label="Cost items" value={String(docket.cost_items.length)} icon={BadgeIndianRupee} />
          <div className="sm:col-span-2 xl:col-span-4">
            <div className="text-xs font-semibold text-[var(--color-mute)]">Class scope</div>
            <IpDocketClassScope classes={classes} />
          </div>
        </CardContent>
      </Card>

      <Tabs
        value={activeView}
        onValueChange={(value) => setActiveView(value as typeof activeView)}
        className="min-w-0"
      >
        <TabsList className="h-auto w-full min-w-0 flex-wrap sm:w-auto" aria-label="Docket work areas">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="proceedings">Proceedings</TabsTrigger>
          <TabsTrigger value="schedule">Hearings and deadlines</TabsTrigger>
          <TabsTrigger value="access">Access and links</TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          {activeView === "overview" ? (
            <div className="grid min-w-0 gap-5 xl:grid-cols-2">
              <IdentityCard key={`identity-${docket.id}`} docket={docket} enabled={effectiveWrite} onChanged={onChanged} />
              <LifecycleCard
                key={`lifecycle-${docket.id}`}
                docket={docket}
                enabled={effectiveReview}
                currentMembershipId={currentMembershipId}
                onChanged={onChanged}
                onLifecycleTransitioned={onLifecycleTransitioned}
              />
              <EvidenceCard key={`evidence-${docket.id}`} docket={docket} enabled={effectiveReview} onChanged={onChanged} />
              <CoverageCard key={`coverage-${docket.id}`} docket={docket} enabled={effectiveReview} onChanged={onChanged} />
              <IncidentCard key={`incident-${docket.id}`} docket={docket} enabled={effectiveReview} onChanged={onChanged} />
              <TitleCard key={`title-${docket.id}`} docket={docket} enabled={effectiveReview} onChanged={onChanged} />
              <ObligationCard key={`obligation-${docket.id}`} docket={docket} enabled={effectiveReview} onChanged={onChanged} />
              <CostCard key={`cost-${docket.id}`} docket={docket} enabled={effectiveFinance} onChanged={onChanged} />
            </div>
          ) : null}
        </TabsContent>
        <TabsContent value="proceedings">
          {activeView === "proceedings" ? (
            <div className="grid min-w-0 gap-5 xl:grid-cols-2">
              <IpOppositionWorkspace
                docket={docket}
                canWrite={effectiveWrite}
                canReview={effectiveReview}
                canCreateDraft={effectiveCreateDraft}
                canEditDraft={effectiveEditDraft}
                canGenerateDraft={effectiveGenerateDraft}
                canReviewDraft={effectiveReviewDraft}
                canFinalizeDraft={effectiveFinalizeDraft}
                currentMembershipId={currentMembershipId}
                initialProceedingId={initialProceedingId}
                initialDraftId={initialDraftId}
                focusDraftOnly={focusDraftOnly}
              />
              {focusDraftOnly ? (
                <div className="flex min-w-0 items-start xl:col-span-2">
                  <Button variant="secondary" onClick={() => setFocusDraftOnly(false)}>
                    Open all proceeding tools
                  </Button>
                </div>
              ) : (
                <>
                  <IpPostRegistrationWorkspace
                    docket={docket}
                    canWrite={effectiveWrite}
                    canReview={effectiveReview}
                    currentMembershipId={currentMembershipId}
                  />
                  <ProsecutionCard
                    docket={docket}
                    enabled={effectiveWrite}
                    currentMembershipId={currentMembershipId}
                    onChanged={onChanged}
                  />
                </>
              )}
            </div>
          ) : null}
        </TabsContent>
        <TabsContent value="schedule">
          {activeView === "schedule" ? (
            <div className="grid min-w-0 gap-5 xl:grid-cols-2">
              <InAppNotificationCenter
                key={`${docket.id}:${currentMembershipId}`}
                docketId={docket.id}
                membershipId={currentMembershipId}
                docketContext={{
                  markName:
                    typeof docket.current_particulars?.representation_json?.word_mark === "string"
                      ? docket.current_particulars.representation_json.word_mark.trim() || null
                      : typeof docket.current_particulars?.representation_json?.text === "string"
                        ? docket.current_particulars.representation_json.text.trim() || null
                        : null,
                  docketTitle: docket.title,
                  applicationNumber: docket.primary_identifier,
                  classes: (classes ?? [])
                    .map((item) => item.class_number)
                    .filter((num): num is number => typeof num === "number" && Number.isFinite(num)),
                }}
              />
              <HearingWorkflowCard
                key={`hearing-${docket.id}`}
                docket={docket}
                enabled={effectiveWrite}
                currentMembershipId={currentMembershipId}
              />
              <DeadlineWorkspaceCard
                docket={docket}
                enabled={effectiveReview}
                currentMembershipId={currentMembershipId}
                onChanged={onChanged}
              />
              <IpDeadlineGovernanceCard docket={docket} />
            </div>
          ) : null}
        </TabsContent>
        <TabsContent value="access">
          {/* One column: the docket detail column is too narrow to split
              without squeezing the Matter picker. */}
          {activeView === "access" ? (
            <div className="flex min-w-0 flex-col gap-5" data-testid="ip-access-tab-panels">
              {canManageAccess ? (
                <IpAccessWorkspace docket={docket} onChanged={onChanged} />
              ) : null}
              <IpMatterLinksPanel docket={docket} canWrite={effectiveWrite} onChanged={onChanged} />
            </div>
          ) : null}
        </TabsContent>
      </Tabs>

      <Card>
        <CardHeader><CardTitle as="h3">Operational links</CardTitle></CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-3">
          <Metric label="Accepted notices" value={String(docket.notice_links.length)} icon={FileCheck2} />
          <Metric label="Deadline coverage" value={String(docket.deadline_coverages.length)} icon={FileCheck2} />
          <Metric label="Title entries" value={String(docket.title_interests.length)} icon={Scale} />
        </CardContent>
      </Card>
    </div>
  );
}

function HearingWorkflowCard({
  docket,
  enabled,
  currentMembershipId,
}: {
  docket: IpDocket;
  enabled: boolean;
  currentMembershipId: string | null;
}) {
  const queryClient = useQueryClient();
  const hearingQueryKey = ["ip", "hearings", docket.id] as const;
  const hearings = useQuery({
    queryKey: hearingQueryKey,
    queryFn: () => fetchIpSharedHearings(docket.id),
  });
  const connections = useQuery({
    queryKey: ["calendar", "connections"],
    queryFn: listCalendarConnections,
  });
  const [hearingOn, setHearingOn] = useState(TODAY);
  const [timeStatus, setTimeStatus] = useState<
    "exact" | "session" | "time_not_published"
  >("time_not_published");
  const [hearingTime, setHearingTime] = useState("10:00");
  const [sessionLabel, setSessionLabel] = useState("Morning board");
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [forumName, setForumName] = useState("Trade Marks Registry");
  const [purpose, setPurpose] = useState("Hearing");
  const [mode, setMode] = useState<"physical" | "virtual" | "hybrid" | "unknown">(
    "unknown",
  );
  const [locationText, setLocationText] = useState("");
  const [meetingUrl, setMeetingUrl] = useState("");
  const [source, setSource] = useState("manual");
  const [offsets, setOffsets] = useState("48, 24");
  const [emailReminder, setEmailReminder] = useState(true);
  const [inAppReminder, setInAppReminder] = useState(true);
  const [previewing, setPreviewing] = useState(false);
  const [rescheduleDates, setRescheduleDates] = useState<Record<string, string>>({});
  // Aishwarya 2026-12-03 sweep: cancelling a hearing asks first.
  const [cancellingHearing, setCancellingHearing] = useState<IpSharedHearing | null>(null);
  const [confirmationTimes, setConfirmationTimes] = useState<Record<string, string>>({});
  const parsedOffsets = parseReminderOffsetsHours(offsets);
  const offsetValues = parsedOffsets.ok ? parsedOffsets.hours : [];
  const offsetError = parsedOffsets.ok ? null : parsedOffsets.error;
  const meetingUrlError = mode === "physical" ? null : hearingMeetingUrlError(meetingUrl);
  const reminderChannels: Array<"email" | "in_app"> = [
    ...(emailReminder ? (["email"] as const) : []),
    ...(inAppReminder ? (["in_app"] as const) : []),
  ];
  const recipientIds = currentMembershipId ? [currentMembershipId] : [];
  const colleagues = useQuery({
    queryKey: ["company-users"],
    queryFn: () => listCompanyUsers(),
    enabled: Boolean(hearings.data?.hearings.some((hearing) =>
      hearing.reminder_policy?.recipient_membership_ids?.length)),
    retry: false,
    staleTime: 5 * 60_000,
  });

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: hearingQueryKey });
  const cacheHearing = (hearing: IpSharedHearing) =>
    queryClient.setQueryData<{ docket_id: string; hearings: IpSharedHearing[] }>(
      hearingQueryKey,
      (current) => ({
        docket_id: docket.id,
        hearings: current?.hearings.some((row) => row.id === hearing.id)
          ? current.hearings.map((row) => (row.id === hearing.id ? hearing : row))
          : [hearing, ...(current?.hearings ?? [])],
      }),
    );
  const create = useMutation({
    mutationFn: () =>
      createIpSharedHearing({
        docketId: docket.id,
        hearingOn,
        timeStatus,
        hearingTime: timeStatus === "exact" ? hearingTime : null,
        sessionLabel: timeStatus === "session" ? sessionLabel : null,
        timezone,
        forumName,
        purpose,
        hearingMode: mode,
        locationText: locationText.trim() || null,
        meetingUrl: mode === "physical" ? null : meetingUrl.trim() || null,
        source,
        responsibleMembershipId: currentMembershipId,
        attendeeMembershipIds: recipientIds,
        reminderOffsetsHours: offsetValues,
        reminderChannels,
        reminderRecipientMembershipIds: recipientIds,
      }),
    onSuccess: (hearing) => {
      cacheHearing(hearing);
      setPreviewing(false);
      toast.success("Hearing and idempotent reminders scheduled.");
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not schedule hearing.")),
  });
  const update = useMutation({
    mutationFn: (input: {
      hearingId: string;
      hearingOn?: string;
      timeStatus?: "exact" | "session" | "time_not_published";
      hearingTime?: string | null;
      sessionLabel?: string | null;
      status?: "scheduled" | "completed" | "adjourned" | "cancelled";
    }) => updateIpSharedHearing({ docketId: docket.id, ...input }),
    onSuccess: (hearing, variables) => {
      cacheHearing(hearing);
      setConfirmationTimes((current) => {
        const next = { ...current };
        delete next[variables.hearingId];
        return next;
      });
      toast.success("Hearing updated; dependent reminders were superseded.");
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not update hearing.")),
  });
  const cancelHearing = useMutation({
    mutationFn: (hearingId: string) =>
      updateIpSharedHearing({ docketId: docket.id, hearingId, status: "cancelled" }),
    onSuccess: (hearing) => {
      cacheHearing(hearing);
      toast.success("Hearing cancelled; dependent reminders were superseded.");
    },
  });
  const sync = useMutation({
    mutationFn: ({ provider, hearingId }: { provider: string; hearingId: string }) =>
      provider === "outlook"
        ? syncHearingToOutlook(hearingId)
        : syncHearingToGoogleCalendar(hearingId),
    onSuccess: async () => {
      toast.success("Calendar projection synchronized; CaseOps remains authoritative.");
      await refresh();
    },
    onError: (error) =>
      toast.error(apiErrorMessage(error, "Calendar projection could not be synchronized.")),
  });
  const connectedProviders = new Set(
    (connections.data?.connections ?? [])
      .filter((row) => row.status === "connected")
      .map((row) => row.provider),
  );

  return (
    <Card className="min-w-0 xl:col-span-2" data-testid="ip-hearing-workflow">
      <CardHeader><CardTitle as="h3">Hearings, reminders, and calendar copies</CardTitle></CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-5">
        <p className="text-sm text-[var(--color-mute)]">
          CaseOps is authoritative. External calendars receive a minimal date-only copy and a
          secure source link; provider edits never alter this docket.
        </p>
        {enabled ? (
          <form
            className={IP_FORM_GRID}
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (meetingUrlError || offsetError) return;
              if (previewing) create.mutate();
              else setPreviewing(true);
            }}
          >
            <Field label="Hearing date"><Input type="date" value={hearingOn} onChange={(event) => setHearingOn(event.target.value)} /></Field>
            <Field label="Time precision">
              <select className="h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm" value={timeStatus} onChange={(event) => { setTimeStatus(event.target.value as typeof timeStatus); setPreviewing(false); }}>
                <option value="time_not_published">Time not published</option>
                <option value="session">Session / board</option>
                <option value="exact">Exact time</option>
              </select>
            </Field>
            {timeStatus === "exact" ? <Field label="Exact local time"><Input type="time" value={hearingTime} onChange={(event) => setHearingTime(event.target.value)} /></Field> : null}
            {timeStatus === "session" ? <Field label="Session label"><Input value={sessionLabel} onChange={(event) => setSessionLabel(event.target.value)} /></Field> : null}
            <Field label="IANA timezone"><Input value={timezone} onChange={(event) => setTimezone(event.target.value)} /></Field>
            <Field label="Forum"><Input value={forumName} onChange={(event) => setForumName(event.target.value)} /></Field>
            <Field label="Purpose"><Input value={purpose} onChange={(event) => setPurpose(event.target.value)} /></Field>
            <Field label="Mode" htmlFor="ip-hearing-mode">
              <select
                id="ip-hearing-mode"
                className="h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                value={mode}
                onChange={(event) => {
                  const nextMode = event.target.value as typeof mode;
                  setMode(nextMode);
                  if (nextMode === "physical") {
                    setMeetingUrl("");
                  }
                  setPreviewing(false);
                }}
              >
                <option value="unknown">Not confirmed</option><option value="physical">Physical</option><option value="virtual">Virtual</option><option value="hybrid">Hybrid</option>
              </select>
            </Field>
            <Field label="Location"><Input value={locationText} onChange={(event) => setLocationText(event.target.value)} /></Field>
            {mode !== "physical" ? (
              <Field label="Virtual hearing link" htmlFor="ip-hearing-meeting-url">
                <Input
                  id="ip-hearing-meeting-url"
                  type="url"
                  placeholder="https://..."
                  value={meetingUrl}
                  aria-invalid={meetingUrlError ? true : undefined}
                  aria-describedby={meetingUrlError ? "ip-hearing-meeting-url-error" : undefined}
                  onChange={(event) => {
                    setMeetingUrl(event.target.value);
                    setPreviewing(false);
                  }}
                />
                <FieldError id="ip-hearing-meeting-url-error" message={meetingUrlError} />
              </Field>
            ) : null}
            <Field label="Source"><Input value={source} onChange={(event) => setSource(event.target.value)} /></Field>
            <Field label="Reminder offsets" htmlFor="ip-hearing-reminder-offsets">
              <Input
                id="ip-hearing-reminder-offsets"
                value={offsets}
                aria-invalid={offsetError ? true : undefined}
                aria-describedby="ip-hearing-reminder-offsets-help"
                onChange={(event) => { setOffsets(event.target.value); setPreviewing(false); }}
              />
              <p id="ip-hearing-reminder-offsets-help" role={offsetError ? "alert" : undefined} className={`min-w-0 break-words text-xs ${offsetError ? "text-[var(--color-danger-500)]" : "text-[var(--color-mute)]"}`}>
                {offsetError ?? `Before the hearing: ${offsetValues.join(", ")} hours. ${REMINDER_OFFSET_FORMAT_HINT}`}
              </p>
            </Field>
            <fieldset className="col-span-full min-w-0 rounded-md border border-[var(--color-line)] p-3">
              <legend className="px-1 text-sm font-semibold">Reminder channels</legend>
              <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap">
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={emailReminder} onChange={(event) => setEmailReminder(event.target.checked)} /> Email</label>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={inAppReminder} onChange={(event) => setInAppReminder(event.target.checked)} /> In app</label>
              </div>
            </fieldset>
            {previewing ? (
              <div className="col-span-full min-w-0 rounded-md border border-[var(--color-line)] p-3 text-sm" data-testid="ip-hearing-preview">
                <strong>Confirm reminder policy</strong>
                <div className="mt-1 break-words">{timeStatus === "exact" ? `Exact time ${hearingTime}` : timeStatus === "session" ? `Session: ${sessionLabel}` : "Date-based reminder only; no hearing time will be invented."}</div>
                <div className="mt-1 break-words">Recipients: {recipientIds.length ? recipientIds.map((id, index) => <span key={id}>{index ? ", " : ""}<PersonName membershipId={id} /></span>) : "none"} · Offsets: {offsetValues.join(", ") || "none"} hours · Channels: {reminderChannels.map((channel) => enumLabel(channel, NOTIFICATION_CHANNEL_LABELS)).join(", ") || "none"}</div>
              </div>
            ) : null}
            <div className="col-span-full flex min-w-0 flex-wrap gap-2">
              <Button className="h-auto min-h-10 max-w-full whitespace-normal py-2 text-left" type="submit" disabled={!hearingOn || !forumName.trim() || !purpose.trim() || !offsetValues.length || !reminderChannels.length || !recipientIds.length || Boolean(meetingUrlError) || create.isPending}>
                {previewing ? "Confirm hearing and reminders" : "Preview recipients and policy"}
              </Button>
              {previewing ? <Button className="w-full sm:w-auto" type="button" variant="secondary" onClick={() => setPreviewing(false)}>Edit details</Button> : null}
            </div>
          </form>
        ) : null}

        {hearings.isPending ? <p className="text-sm">Loading hearings…</p> : null}
        {hearings.isError ? <p className="break-words text-sm text-[var(--color-danger-700)]">{apiErrorMessage(hearings.error, "Hearings could not be loaded.")}</p> : null}
        {colleagues.isError ? <div data-testid="ip-hearing-recipient-error">
          <QueryErrorState error={colleagues.error} title="Could not load saved reminder recipients"
            onRetry={() => colleagues.refetch()} />
        </div> : null}
        <div className="flex min-w-0 flex-col gap-3">
          {(hearings.data?.hearings ?? []).map((hearing: IpSharedHearing) => {
            const reminderGenerations = [...new Set(
              hearing.reminders.map((row) => row.schedule_generation),
            )].sort((left, right) => right - left);
            return (
              <article key={hearing.id} data-testid={`ip-hearing-${hearing.id}`} className="min-w-0 rounded-md border border-[var(--color-line)] p-3">
                <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <h4 className="break-words font-semibold">{hearing.purpose}</h4>
                    <p className="break-words text-xs text-[var(--color-mute)]">{formatLegalDate(hearing.hearing_on)} · {hearing.time_status === "exact" ? hearing.hearing_time : hearing.session_label ?? "Time not published"} · {hearing.timezone} · {hearing.forum_name} · {hearing.hearing_mode}</p>
                    <p className="mt-1 break-words text-xs">Source: {hearing.source}</p>
                    {hearing.reminder_policy ? <div className="mt-1 space-y-1 break-words text-xs" data-testid="ip-hearing-saved-policy">
                      <p>Reminder offsets: {(hearing.reminder_policy.offsets_hours ?? []).join(", ")} hours</p>
                      <p>Channels: {(hearing.reminder_policy.channels ?? []).map((channel) => enumLabel(channel, NOTIFICATION_CHANNEL_LABELS)).join(", ")}</p>
                      <p data-testid="ip-hearing-policy-recipients" data-recipient-membership-ids={(hearing.reminder_policy.recipient_membership_ids ?? []).join(",")}>
                        Recipients: {hearing.reminder_policy.recipient_membership_ids?.length ?? 0}
                      </p>
                      <ul aria-label="Saved reminder recipients" className="min-w-0 space-y-1">
                        {(hearing.reminder_policy.recipient_membership_ids ?? []).map((membershipId) => {
                          const colleague = colleagues.data?.users.find((row) => row.membership_id === membershipId);
                          return <li key={membershipId} data-membership-id={membershipId} className="whitespace-normal break-words">
                            {colleague ? personLabel(colleague) : colleagues.isPending
                              ? "Loading recipient details..." : "Recipient details unavailable (retained assignment)"}
                            {colleague && (!colleague.membership_active || !colleague.user_active) ? " (inactive; retained assignment)" : ""}
                          </li>;
                        })}
                      </ul>
                      {hearing.time_status !== "exact" ? <p>Date-based delivery: {hearing.reminder_policy.date_reminder_local_time ?? "18:00:00"} · {hearing.timezone}</p> : null}
                    </div> : null}
                    {hearing.time_confirmation_required ? (
                      <p className="mt-1 text-xs font-semibold text-[var(--color-warning-800)]">Time confirmation pending. Date-based reminders remain active.</p>
                    ) : null}
                  </div>
                  <span className="text-sm font-semibold">{enumLabel(hearing.status)}</span>
                </div>
                <div className="mt-3 min-w-0 space-y-3" role="group" aria-label={`Reminder delivery for ${hearing.purpose}`}>
                  {reminderGenerations.map((generation) => {
                    const generationRows = hearing.reminders.filter(
                      (row) => row.schedule_generation === generation,
                    );
                    const replacementGeneration = generationRows.find(
                      (row) => row.replacement_generation !== null,
                    )?.replacement_generation;
                    return (
                      <section key={generation} aria-label={`Reminder generation ${generation}`}>
                        <div className="mb-1 flex min-w-0 flex-wrap items-center gap-2 text-xs font-semibold">
                          <span>Reminder generation {generation}</span>
                          {replacementGeneration ? (
                            <span className="text-[var(--color-mute)]">Superseded by generation {replacementGeneration}</span>
                          ) : generation === hearing.current_schedule_generation ? (
                            <span className="text-[var(--color-success-700)]">Current schedule</span>
                          ) : null}
                        </div>
                        <div className={IP_FORM_GRID}>
                          {generationRows.map((reminder) => (
                            <div key={reminder.id} className="min-w-0 rounded-md bg-[var(--color-bg-2)] p-2 text-xs">
                              <strong>{enumLabel(reminder.channel, NOTIFICATION_CHANNEL_LABELS)}</strong> · {enumLabel(reminder.status)}
                              <div className="break-words text-[var(--color-mute)]">{formatLegalDateTime(reminder.scheduled_for)} · attempts {reminder.attempts}{reminder.last_error ? ` · ${reminder.last_error}` : ""}</div>
                            </div>
                          ))}
                        </div>
                      </section>
                    );
                  })}
                </div>
                <div className="mt-3 flex min-w-0 w-full flex-col gap-2 sm:flex-row sm:flex-wrap">
                  {hearing.time_confirmation_required ? (
                    <>
                      <Input
                        aria-label={`Published time for ${hearing.purpose}`}
                        className="w-full min-w-0 max-w-full sm:w-52 sm:shrink-0"
                        type="time"
                        value={confirmationTimes[hearing.id] ?? ""}
                        onChange={(event) => setConfirmationTimes((current) => ({
                          ...current,
                          [hearing.id]: event.target.value,
                        }))}
                      />
                      <Button
                        className="w-full sm:w-auto"
                        size="sm"
                        variant="secondary"
                        disabled={!confirmationTimes[hearing.id] || update.isPending}
                        onClick={() => update.mutate({
                          hearingId: hearing.id,
                          timeStatus: "exact",
                          hearingTime: confirmationTimes[hearing.id],
                          sessionLabel: null,
                        })}
                      >
                        Confirm published time
                      </Button>
                    </>
                  ) : null}
                  <Input aria-label={`Reschedule ${hearing.purpose}`} className="w-full min-w-0 max-w-full sm:w-52 sm:shrink-0" type="date" value={rescheduleDates[hearing.id] ?? hearing.hearing_on} onChange={(event) => setRescheduleDates((current) => ({ ...current, [hearing.id]: event.target.value }))} />
                  <Button className="w-full sm:w-auto" size="sm" variant="secondary" onClick={() => update.mutate({ hearingId: hearing.id, hearingOn: rescheduleDates[hearing.id] ?? hearing.hearing_on })}>Reschedule</Button>
                  <Button className="w-full sm:w-auto" size="sm" variant="secondary" onClick={() => setCancellingHearing(hearing)}>Cancel hearing</Button>
                  {connectedProviders.has("outlook") ? <Button className="w-full sm:w-auto" size="sm" variant="secondary" onClick={() => sync.mutate({ provider: "outlook", hearingId: hearing.id })}>Sync Outlook</Button> : null}
                  {connectedProviders.has("google_calendar") ? <Button className="w-full sm:w-auto" size="sm" variant="secondary" onClick={() => sync.mutate({ provider: "google_calendar", hearingId: hearing.id })}>Sync Google Calendar</Button> : null}
                </div>
              </article>
            );
          })}
        </div>
        {cancellingHearing ? (
          <ConfirmDialog
            open
            onOpenChange={(open) => {
              if (!open) setCancellingHearing(null);
            }}
            title={`Cancel the hearing "${cancellingHearing.purpose}" on ${formatLegalDate(cancellingHearing.hearing_on)}?`}
            description="It is marked cancelled and its pending reminders are cancelled with it. Record a new hearing if the matter is listed again."
            confirmLabel="Cancel hearing"
            cancelLabel="Keep hearing"
            pendingLabel="Cancelling…"
            onConfirm={() => cancelHearing.mutateAsync(cancellingHearing.id)}
            errorFallback="Could not cancel hearing."
            testId="ip-hearing-cancel-dialog"
          />
        ) : null}
      </CardContent>
    </Card>
  );
}

function DeadlineProvenance({
  deadline,
  rule,
  calendar,
}: {
  deadline: IpLegalDeadline;
  rule: IpDeadlineRuleVersion | undefined;
  calendar: IpWorkingCalendarVersion | undefined;
}) {
  const [open, setOpen] = useState(false);
  const dependencies = useQuery({
    queryKey: ["ip", "deadline-dependencies", deadline.id],
    queryFn: () => fetchIpDeadlineDependencies(deadline.id),
    enabled: open,
  });
  const ruleSource = externalHref(rule?.source_reference);
  const calendarSource = externalHref(calendar?.source_reference);

  return (
    <div className="mt-2 min-w-0 text-xs">
      <div className="flex min-w-0 flex-col gap-1 text-[var(--color-mute)] sm:flex-row sm:flex-wrap">
        <span className="break-words">Governing rule: {deadline.rule_citation}</span>
        {ruleSource ? (
          <a
            className="inline-flex min-w-0 items-center gap-1 break-all font-medium text-[var(--color-brand-700)] underline-offset-2 hover:underline"
            href={ruleSource}
            target="_blank"
            rel="noreferrer"
          >
            Open verified rule source
            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
          </a>
        ) : (
          <span className="break-words">Source reference: {rule?.source_reference ?? "Unavailable"}</span>
        )}
        {calendarSource ? (
          <a
            className="inline-flex min-w-0 items-center gap-1 break-all font-medium text-[var(--color-brand-700)] underline-offset-2 hover:underline"
            href={calendarSource}
            target="_blank"
            rel="noreferrer"
          >
            Open verified calendar source
            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
          </a>
        ) : null}
      </div>
      <Button
        className="mt-2 w-full sm:w-auto"
        type="button"
        size="sm"
        variant="secondary"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        {open ? <ChevronUp className="h-4 w-4" aria-hidden /> : <ChevronDown className="h-4 w-4" aria-hidden />}
        {open ? "Hide calculation provenance" : "View calculation provenance"}
      </Button>
      {open ? (
        <div
          className="mt-2 min-w-0 border-l border-[var(--color-line)] pl-3"
          data-testid={`ip-deadline-provenance-${deadline.id}`}
        >
          {dependencies.isPending ? <p>Loading stored calculation evidence…</p> : null}
          {dependencies.isError ? (
            <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
              <p className="min-w-0 flex-1 break-words text-[var(--color-danger-700)]">
                {apiErrorMessage(dependencies.error, "Calculation provenance could not be loaded.")}
              </p>
              <Button size="sm" type="button" onClick={() => dependencies.refetch()}>
                Retry provenance
              </Button>
            </div>
          ) : null}
          {dependencies.data ? (
            <>
              <p className="break-words text-[var(--color-mute)]">
                Stored by {dependencies.data.engine_version} from source version {dependencies.data.source_version}.
              </p>
              <ul className="mt-2 flex min-w-0 flex-col gap-2" aria-label="Deadline calculation inputs">
                {dependencies.data.nodes.map((node, index) => (
                  <li key={`${node.kind}-${node.reference_id ?? index}`} className="min-w-0">
                    <span className="font-semibold">{node.label}</span>
                    {node.detail ? <span className="break-words"> · {node.detail}</span> : null}
                    {!node.available ? <span className="font-semibold text-[var(--color-danger-700)]"> · unavailable</span> : null}
                  </li>
                ))}
              </ul>
              {!dependencies.data.nodes.some((node) => node.kind === "extension") ? (
                <p className="mt-2 break-words text-[var(--color-mute)]">
                  No approved extension is included in this calculation. An extension application alone does not move the legal date.
                </p>
              ) : null}
              {dependencies.data.unavailable_inputs.length ? (
                <p className="mt-2 break-words font-semibold text-[var(--color-danger-700)]">
                  Incomplete provenance: {dependencies.data.unavailable_inputs.join(", ")}
                </p>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function deadlineRuleCaption(rule: IpDeadlineRuleVersion): string {
  return `${rule.key} · version ${rule.version} · ${rule.jurisdiction}${rule.office ? ` · ${rule.office}` : ""} · ${rule.status}`;
}

function workingCalendarCaption(calendar: IpWorkingCalendarVersion): string {
  return `${calendar.name} · version ${calendar.version} · ${calendar.jurisdiction}${calendar.office ? ` · ${calendar.office}` : ""} · ${calendar.timezone} · ${calendar.status}`;
}

function DeadlineWorkspaceCard({
  docket,
  enabled,
  currentMembershipId,
  onChanged,
}: {
  docket: IpDocket;
  enabled: boolean;
  currentMembershipId: string | null;
  onChanged: () => Promise<void>;
}) {
  const queryClient = useQueryClient();
  const workspace = useQuery({
    queryKey: ["ip", "deadline-workspace", docket.id],
    queryFn: () => fetchIpDeadlineWorkspace(docket.id),
  });
  const [title, setTitle] = useState("Respond to official IP event");
  const [baseDate, setBaseDate] = useState(TODAY);
  const [certainty, setCertainty] = useState<
    "certain" | "uncertain" | "conflicting" | "unknown"
  >("certain");
  const [critical, setCritical] = useState(true);
  const [ruleVersionId, setRuleVersionId] = useState("");
  const [calendarVersionId, setCalendarVersionId] = useState("");
  const [primaryId, setPrimaryId] = useState(currentMembershipId ?? "");
  const [backupId, setBackupId] = useState("");
  const [internalTargetOn, setInternalTargetOn] = useState("");
  const [actionDate, setActionDate] = useState("");
  const [actionReason, setActionReason] = useState("");
  const [evidenceReference, setEvidenceReference] = useState("");
  const [attestation, setAttestation] = useState("");

  const activeRules = workspace.data?.rules.filter((row) => row.status === "active"
    && row.rule_kind === "deadline" && workspace.data?.eligible_rule_version_ids?.includes(row.id)) ?? [];
  // One eligible option is the only choice; with several the lawyer chooses,
  // never the first by accident. A deadline is counted only on an active
  // calendar of its rule's jurisdiction (the API refuses any other).
  const selectedRuleId = activeRules.some((row) => row.id === ruleVersionId)
    ? ruleVersionId
    : activeRules.length === 1 ? activeRules[0].id : "";
  const selectedRule = activeRules.find((row) => row.id === selectedRuleId);
  const allActiveCalendars =
    workspace.data?.calendars.filter((row) => row.status === "active") ?? [];
  const activeCalendars = selectedRule
    ? allActiveCalendars.filter((row) => sameJurisdiction(row.jurisdiction, selectedRule.jurisdiction))
    : allActiveCalendars;
  const selectedCalendarId = activeCalendars.some((row) => row.id === calendarVersionId)
    ? calendarVersionId
    : activeCalendars.length === 1 ? activeCalendars[0].id : "";
  const selectedCalendar = activeCalendars.find((row) => row.id === selectedCalendarId);
  const ruleJurisdiction = selectedRule ? normalJurisdiction(selectedRule.jurisdiction) : null;

  const refresh = async () => {
    await queryClient.invalidateQueries({
      queryKey: ["ip", "deadline-workspace", docket.id],
    });
    await onChanged();
  };
  const mutationOptions = {
    onSuccess: async () => {
      toast.success("Legal deadline workspace updated");
      await refresh();
    },
    onError: (error: unknown) =>
      toast.error(apiErrorMessage(error, "The legal deadline change was rejected.")),
  };
  const proposal = useMutation({
    mutationFn: () =>
      proposeIpLegalDeadline({
        docketId: docket.id,
        title,
        ruleVersionId: selectedRuleId,
        calendarVersionId: selectedCalendarId,
        baseDate: baseDate || null,
        baseDateCertainty: certainty,
        critical,
      }),
    ...mutationOptions,
  });

  const responsibilities = (deadline: IpLegalDeadline): IpResponsibilityAssignmentInput[] => {
    const existing = deadline.responsibilities.map((row) => ({
      membership_id: row.membership_id,
      role: row.role,
      accepted: row.accepted,
      replacement_source: "retained_assignment",
      escalation_policy: {},
    }));
    if (existing.length) return existing;
    const values: IpResponsibilityAssignmentInput[] = [];
    if (primaryId.trim()) {
      values.push({
        membership_id: primaryId.trim(),
        role: "primary",
        accepted: true,
        replacement_source: "direct_assignment",
        escalation_policy: { escalate_after_hours: 24 },
      });
    }
    if (backupId.trim()) {
      values.push({
        membership_id: backupId.trim(),
        role: "backup",
        accepted: true,
        replacement_source: "direct_assignment",
        escalation_policy: { escalate_after_hours: 24 },
      });
    }
    return values;
  };

  const confirm = useMutation({
    mutationFn: async (deadline: IpLegalDeadline) => {
      const requiresSourcedCorrection =
        deadline.result_on === null || deadline.certainty === "conflicting";
      let impactToken: string | null = null;
      if (deadline.supersedes_deadline_id) {
        impactToken = (
          await fetchIpDeadlineImpact(deadline.supersedes_deadline_id)
        ).impact_token;
      }
      return confirmIpLegalDeadline({
        deadlineId: deadline.id,
        expectedVersion: deadline.version,
        responsibilities: responsibilities(deadline),
        internalTargetOn: internalTargetOn || null,
        reminderOffsetsDays: [30, 14, 7, 1, 0],
        correctedResultOn:
          requiresSourcedCorrection && actionDate ? actionDate : null,
        correctionReason:
          requiresSourcedCorrection ? actionReason || null : null,
        correctionEvidenceReference:
          requiresSourcedCorrection ? evidenceReference || null : null,
        impactToken,
      });
    },
    ...mutationOptions,
  });
  const recalculate = useMutation({
    mutationFn: (deadline: IpLegalDeadline) =>
      recalculateIpLegalDeadline({
        deadlineId: deadline.id,
        expectedVersion: deadline.version,
        baseDate: baseDate || null,
        certainty,
        reason: actionReason,
        evidenceReference,
      }),
    ...mutationOptions,
  });
  const override = useMutation({
    mutationFn: async (deadline: IpLegalDeadline) => {
      const impact = await fetchIpDeadlineImpact(deadline.id);
      return overrideIpLegalDeadline({
        deadlineId: deadline.id,
        expectedVersion: deadline.version,
        newResultOn: actionDate,
        reason: actionReason,
        evidenceReference,
        impactToken: impact.impact_token,
        responsibilities: responsibilities(deadline),
      });
    },
    ...mutationOptions,
  });
  const complete = useMutation({
    mutationFn: (deadline: IpLegalDeadline) =>
      completeIpLegalDeadline({
        deadlineId: deadline.id,
        expectedVersion: deadline.version,
        evidenceReference,
        attestation,
      }),
    ...mutationOptions,
  });
  const deadlineActionPending =
    confirm.isPending || recalculate.isPending || override.isPending || complete.isPending;

  return (
    <Card className="min-w-0 xl:col-span-2" data-testid="ip-deadline-workspace">
      <CardHeader>
        <CardTitle as="h3">Legal deadline control</CardTitle>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-5">
        <div className="rounded-lg border border-[var(--color-line)] p-3 text-sm text-[var(--color-warning-700)]">
          Calculations are proposals. A legal deadline changes operational work only after an
          authorized user explicitly confirms it.
        </div>
        {workspace.isPending ? <p className="text-sm">Loading deadline evidence…</p> : null}
        {workspace.isError ? (
          <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            <p className="min-w-0 flex-1 break-words text-sm text-[var(--color-danger-700)]">
              {apiErrorMessage(workspace.error, "Deadline evidence could not be loaded.")}
            </p>
            <Button className="w-full sm:w-auto" onClick={() => workspace.refetch()}>
              Retry deadline workspace
            </Button>
          </div>
        ) : null}
        {workspace.data?.exceptions.length ? (
          <div className="flex min-w-0 flex-col gap-2" data-testid="ip-deadline-exceptions">
            <div className="text-xs font-semibold text-[var(--color-warning-800)]">
              Exception queue
            </div>
            {workspace.data.exceptions.map((item) => {
              const affected = workspace.data.deadlines.find((row) => row.id === item.deadline_id);
              return (
                <div
                  key={item.deadline_id}
                  className="min-w-0 rounded-lg border border-[var(--color-warning-300)] p-3 text-sm"
                  data-exception-kinds={item.exception_kinds.join(" ")}
                >
                  <strong className="break-words">{item.exception_kinds.map(deadlineExceptionLabel).join(" · ")}</strong>
                  <div className="mt-1 break-words text-xs text-[var(--color-mute)]">
                    {affected ? `${affected.title} · ` : ""}{item.result_on ? formatLegalDate(item.result_on) : "No reliable legal date"}
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}

        {enabled ? (
          <form
            className={IP_FORM_GRID}
            onSubmit={(event) => {
              event.preventDefault();
              proposal.mutate();
            }}
          >
            <Field label="Deadline title">
              <Input value={title} onChange={(event) => setTitle(event.target.value)} />
            </Field>
            <Field label="Trigger / base date">
              <Input
                type="date"
                value={baseDate}
                onChange={(event) => setBaseDate(event.target.value)}
              />
            </Field>
            <Field label="Date certainty">
              <select
                className="h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                value={certainty}
                onChange={(event) =>
                  setCertainty(event.target.value as typeof certainty)
                }
              >
                <option value="certain">Certain</option>
                <option value="uncertain">Uncertain</option>
                <option value="conflicting">Conflicting</option>
                <option value="unknown">Unknown</option>
              </select>
            </Field>
            <Field label="Active rule version">
              <select
                className="h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                value={selectedRuleId}
                onChange={(event) => setRuleVersionId(event.target.value)}
                disabled={!workspace.isSuccess || !activeRules.length}
                aria-describedby={selectedRule ? "ip-active-rule-detail" : workspace.isSuccess && !activeRules.length ? "ip-deadline-prerequisites" : undefined}
              >
                {!workspace.isSuccess || !activeRules.length ? (
                  <option value="">{workspace.isPending ? "Loading deadline rules…" : workspace.isError ? "Deadline rules unavailable" : "No eligible active deadline rule"}</option>
                ) : null}
                {workspace.isSuccess && activeRules.length > 1 && !selectedRule ? (
                  <option value="" disabled>Choose a rule version</option>
                ) : null}
                {activeRules.map((row) => (
                  <option key={row.id} value={row.id}>{deadlineRuleCaption(row)}</option>
                ))}
              </select>
            </Field>
            <Field label="Active working calendar">
              <select
                className="h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                value={selectedCalendarId}
                onChange={(event) => setCalendarVersionId(event.target.value)}
                disabled={!workspace.isSuccess || !activeCalendars.length}
                aria-describedby={selectedCalendar ? "ip-active-calendar-detail" : workspace.isSuccess && !activeCalendars.length ? "ip-deadline-prerequisites" : undefined}
              >
                {!workspace.isSuccess || !activeCalendars.length ? (
                  <option value="">{workspace.isPending ? "Loading working calendars…" : workspace.isError ? "Working calendars unavailable" : ruleJurisdiction ? `No active ${ruleJurisdiction} working calendar` : "No active working calendar"}</option>
                ) : null}
                {workspace.isSuccess && activeCalendars.length > 1 && !selectedCalendar ? (
                  <option value="" disabled>Choose a working calendar</option>
                ) : null}
                {activeCalendars.map((row) => (
                  <option key={row.id} value={row.id}>{workingCalendarCaption(row)}</option>
                ))}
              </select>
            </Field>
            <label className="flex min-w-0 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={critical}
                onChange={(event) => setCritical(event.target.checked)}
              />
              Critical legal deadline
            </label>
            <div className="col-span-full grid min-w-0 gap-2">
              {selectedRule ? <p id="ip-active-rule-detail" data-selected-option-value={selectedRule.id} className="min-w-0 whitespace-normal break-all text-sm text-[var(--color-mute)]">{deadlineRuleCaption(selectedRule)}</p> : null}
              {selectedCalendar ? <p id="ip-active-calendar-detail" data-selected-option-value={selectedCalendar.id} className="min-w-0 whitespace-normal break-all text-sm text-[var(--color-mute)]">{workingCalendarCaption(selectedCalendar)}</p> : null}
              {workspace.isSuccess && (!activeRules.length || !activeCalendars.length) ? (
                <p id="ip-deadline-prerequisites" className="min-w-0 break-words text-sm text-[var(--color-mute)]">
                  {!activeRules.length ? "No active deadline rule is selected for company deadlines. " : ""}
                  {!activeCalendars.length
                    ? ruleJurisdiction && allActiveCalendars.length
                      ? `No ${ruleJurisdiction} working calendar is active; the selected rule counts its deadline only on a calendar of its jurisdiction. `
                      : "No working calendar is active. "
                    : ""}
                  {workspace.data.governance?.rule_proposal.available || workspace.data.governance?.calendar_proposal.available
                    ? "Propose them in Rule and calendar governance below; each version needs independent approval by another owner, admin or partner."
                    : "See Rule and calendar governance below for why they cannot be proposed here."}{" "}
                  <a className="font-medium underline underline-offset-2" href="#ip-deadline-governance">Open rule and calendar governance</a>
                </p>
              ) : null}
              <Button
                className="h-auto min-h-10 w-fit max-w-full whitespace-normal py-2 text-left"
                type="submit"
                disabled={
                  !title.trim() ||
                  !selectedRuleId ||
                  !selectedCalendarId ||
                  !workspace.isSuccess ||
                  proposal.isPending ||
                  deadlineActionPending
                }
              >
                Calculate deadline proposal
              </Button>
            </div>
          </form>
        ) : null}

        {enabled && workspace.data?.deadlines.length ? (
          <div className={IP_FORM_GRID}>
            <Field label="Responsible lawyer" htmlFor="deadline-primary-owner">
              <PersonPicker
                id="deadline-primary-owner"
                value={primaryId}
                onChange={setPrimaryId}
                onlyMembershipIds={workspace.data.eligible_responsible_membership_ids ?? []}
                emptyText="No colleague has lasting access to this matter and IP record. An owner or admin can grant access on the matter."
              />
            </Field>
            <Field label="Backup" htmlFor="deadline-backup-owner">
              <PersonPicker
                id="deadline-backup-owner"
                value={backupId}
                onChange={setBackupId}
                excludeMembershipIds={[primaryId]}
                onlyMembershipIds={workspace.data.eligible_responsible_membership_ids ?? []}
                placeholder="No backup"
              />
            </Field>
            <Field label="Internal target">
              <Input
                type="date"
                value={internalTargetOn}
                onChange={(event) => setInternalTargetOn(event.target.value)}
              />
            </Field>
            <Field label="Corrected / override date">
              <Input
                type="date"
                value={actionDate}
                onChange={(event) => setActionDate(event.target.value)}
              />
            </Field>
            <Field label="Action reason">
              <Input
                value={actionReason}
                onChange={(event) => setActionReason(event.target.value)}
                placeholder="Verified source changed the date…"
              />
            </Field>
            <Field label="Evidence reference">
              <Input
                value={evidenceReference}
                onChange={(event) => setEvidenceReference(event.target.value)}
                placeholder="attachment:official-source"
              />
            </Field>
            <Field label="Completion attestation">
              <Input
                value={attestation}
                onChange={(event) => setAttestation(event.target.value)}
                placeholder="Verified official filing receipt…"
              />
            </Field>
          </div>
        ) : null}

        <div className="flex min-w-0 flex-col gap-3">
          {workspace.data?.deadlines.map((deadline) => {
            const governingRule = workspace.data.rules.find(
              (row) => row.id === deadline.rule_version_id,
            );
            const governingCalendar = workspace.data.calendars.find(
              (row) => row.id === deadline.calendar_version_id,
            );
            return (
              <div
                key={deadline.id}
                className="min-w-0 rounded-lg border border-[var(--color-line)] p-3"
                data-testid={`ip-legal-deadline-${deadline.id}`}
              >
              <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="break-words font-semibold">{deadline.title}</div>
                  <div className="mt-1 break-words text-sm">
                    {deadline.result_on ? formatLegalDate(deadline.result_on) : "Provisional — source date unresolved"} · {deadline.state} · v{deadline.version}
                  </div>
                  <div className="mt-2 break-words text-xs text-[var(--color-mute)]">
                    {deadline.explanation}
                  </div>
                  <DeadlineProvenance
                    deadline={deadline}
                    rule={governingRule}
                    calendar={governingCalendar}
                  />
                  {deadline.certainty === "conflicting" ? (
                    <div
                      className="mt-2 min-w-0 border-l border-[var(--color-line)] pl-3 text-xs"
                      data-testid={`ip-deadline-rule-conflict-${deadline.id}`}
                    >
                      <p className="font-semibold text-[var(--color-warning-900)]">
                        Conflicting source evidence blocks confirmation until a sourced correction is recorded.
                      </p>
                      <ul className="mt-1 flex min-w-0 flex-col gap-1">
                        {workspace.data.rules.map((row) => (
                          <li key={row.id} className="break-words">
                            {row.key} v{row.version} · {enumLabel(row.status)} · {row.source_reference}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
                {deadline.is_critical ? (
                  <span className="rounded-full px-2 py-1 text-xs font-semibold text-[var(--color-danger-700)]">
                    Critical
                  </span>
                ) : null}
              </div>
              {enabled ? (
                <div className="mt-3 flex min-w-0 w-full flex-col gap-2 sm:flex-row sm:flex-wrap">
                  {deadline.state === "candidate" || deadline.state === "provisional" ? (
                    <Button
                      className="w-full sm:w-auto"
                      size="sm"
                      disabled={
                        !docket.matter_id ||
                        !primaryId.trim() ||
                        (deadline.is_critical && !backupId.trim()) ||
                        ((deadline.result_on === null || deadline.certainty === "conflicting") &&
                          (!actionDate || !actionReason.trim() || !evidenceReference.trim())) ||
                        deadlineActionPending
                      }
                      aria-describedby={docket.matter_id ? undefined : `deadline-matter-required-${deadline.id}`}
                      onClick={() => confirm.mutate(deadline)}
                    >
                      Confirm legal deadline
                    </Button>
                  ) : null}
                  {(deadline.state === "candidate" || deadline.state === "provisional") && !docket.matter_id ? (
                    <IpMatterLinkRequired id={`deadline-matter-required-${deadline.id}`} docketId={docket.id} />
                  ) : null}
                  {deadline.state === "confirmed" || deadline.state === "overdue" ? (
                    <>
                      <Button
                        className="w-full sm:w-auto"
                        size="sm"
                        variant="secondary"
                        disabled={
                          !baseDate || !actionReason.trim() || !evidenceReference.trim() || deadlineActionPending
                        }
                        onClick={() => recalculate.mutate(deadline)}
                      >
                        Propose recalculation
                      </Button>
                      <Button
                        className="w-full sm:w-auto"
                        size="sm"
                        variant="secondary"
                        disabled={
                          !actionDate ||
                          !actionReason.trim() ||
                          !evidenceReference.trim() ||
                          deadlineActionPending
                        }
                        onClick={() => override.mutate(deadline)}
                      >
                        Preview impact and override
                      </Button>
                      <Button
                        className="w-full sm:w-auto"
                        size="sm"
                        disabled={
                          !evidenceReference.trim() || !attestation.trim() || deadlineActionPending
                        }
                        onClick={() => complete.mutate(deadline)}
                      >
                        Complete with legal evidence
                      </Button>
                    </>
                  ) : null}
                </div>
              ) : null}
              </div>
            );
          })}
          {workspace.data && workspace.data.deadlines.length === 0 ? (
            <p className="text-sm text-[var(--color-mute)]">No legal deadline proposals yet.</p>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

const EVENT_KINDS = [
  "filing",
  "formalities",
  "examination_report",
  "response",
  "show_cause_hearing",
  "acceptance",
  "publication",
  "registration",
  "renewal",
  "refusal",
  "abandonment",
  "restoration",
] as const;

function localDateTimeValue() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}

function ProsecutionCard({
  docket,
  enabled,
  currentMembershipId,
  onChanged,
}: {
  docket: IpDocket;
  enabled: boolean;
  currentMembershipId: string | null;
  onChanged: () => Promise<void>;
}) {
  const queryClient = useQueryClient();
  const prosecution = useQuery({
    queryKey: ["ip", "prosecution", docket.id],
    queryFn: () => fetchIpProsecutionWorkspace(docket.id),
  });
  const core = useQuery({
    queryKey: ["ip", "core-records", docket.id],
    queryFn: () => fetchIpCoreRecords(docket.id),
  });
  const [applicationId, setApplicationId] = useState("");
  const applications = core.data?.applications ?? [];
  const application =
    applications.find((candidate) => candidate.id === applicationId) ??
    applications[0] ??
    null;
  useEffect(() => {
    if (!applicationId && applications[0]) setApplicationId(applications[0].id);
  }, [applicationId, applications]);
  const [eventKind, setEventKind] = useState<(typeof EVENT_KINDS)[number]>("formalities");
  const [effectiveAt, setEffectiveAt] = useState(localDateTimeValue);
  const [reason, setReason] = useState("");
  const [evidenceRef, setEvidenceRef] = useState("");
  const [documentRef, setDocumentRef] = useState("");
  const [supersedesEventId, setSupersedesEventId] = useState("");
  const [correctionReason, setCorrectionReason] = useState("");
  const [reconcilesEventId, setReconcilesEventId] = useState("");
  const [reconciliationDecision, setReconciliationDecision] = useState<
    "" | "same_fact" | "keep_separate" | "reject_candidate"
  >("");
  const [eventSource, setEventSource] = useState<"manual" | "registry">("manual");
  const [sourceReference, setSourceReference] = useState("");
  const [backdatedAcknowledged, setBackdatedAcknowledged] = useState(false);
  const [correspondenceDirection, setCorrespondenceDirection] = useState<
    "none" | "inward" | "outward"
  >("none");
  const [receivedAt, setReceivedAt] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [preparedAt, setPreparedAt] = useState("");
  const [approvedAt, setApprovedAt] = useState("");
  const [filedAt, setFiledAt] = useState("");
  const [acceptedAt, setAcceptedAt] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [touched, setTouched] = useState({
    effectiveAt: false,
    reason: false,
    sourceReference: false,
    correctionReason: false,
    reconciliationDecision: false,
    evidenceRef: false,
    documentRef: false,
    correspondence: false,
  });

  const effectiveAtIso = safeDateTimeIso(effectiveAt);
  const receivedAtIso = safeDateTimeIso(receivedAt) || null;
  const dueAtIso = safeDateTimeIso(dueAt) || null;
  const preparedAtIso = safeDateTimeIso(preparedAt) || null;
  const approvedAtIso = safeDateTimeIso(approvedAt) || null;
  const filedAtIso = safeDateTimeIso(filedAt) || null;
  const acceptedAtIso = safeDateTimeIso(acceptedAt) || null;

  const effectiveAtError = datetimeLocalError(effectiveAt, "Effective date and time", {
    required: true,
  });
  const reasonError = meaningfulTextError(reason, "Reason", {
    required: eventSource !== "registry",
    minLength: 5,
    maxLength: 2000,
  });
  const sourceReferenceError =
    eventSource === "registry"
      ? evidenceReferenceError(sourceReference, "Registry source reference", {
          required: true,
          minLength: 2,
          maxLength: 255,
          requireLetter: true,
        })
      : null;
  const correctionReasonError = supersedesEventId
    ? meaningfulTextError(correctionReason, "Correction reason", {
        required: true,
        minLength: 5,
        maxLength: 2000,
      })
    : null;
  const reconciliationDecisionError =
    reconcilesEventId && !reconciliationDecision
      ? "Select a reconciliation decision."
      : null;
  const evidenceRefError = evidenceReferenceError(evidenceRef, "Evidence reference", {
    required: false,
    minLength: 2,
    maxLength: 500,
    requireLetter: true,
  });
  const documentRefError = evidenceReferenceError(documentRef, "Document reference", {
    required: false,
    minLength: 2,
    maxLength: 500,
    requireLetter: true,
  });

  const receivedAtError =
    correspondenceDirection !== "none"
      ? datetimeLocalError(receivedAt, "Received at", { required: false })
      : null;
  const dueAtError =
    correspondenceDirection !== "none"
      ? (datetimeLocalError(dueAt, "Due at", { required: false }) ??
          (receivedAtIso && dueAtIso && dueAtIso < receivedAtIso
            ? "Due at cannot be earlier than Received at."
            : null))
      : null;
  const preparedAtError =
    correspondenceDirection !== "none"
      ? datetimeLocalError(preparedAt, "Prepared at", { required: false })
      : null;
  const approvedAtError =
    correspondenceDirection !== "none"
      ? (datetimeLocalError(approvedAt, "Approved at", { required: false }) ??
          (preparedAtIso && approvedAtIso && approvedAtIso < preparedAtIso
            ? "Approved at cannot be earlier than Prepared at."
            : null))
      : null;
  const filedAtError =
    correspondenceDirection !== "none"
      ? (datetimeLocalError(filedAt, "Filed at", { required: false }) ??
          (approvedAtIso && filedAtIso && filedAtIso < approvedAtIso
            ? "Filed at cannot be earlier than Approved at."
            : preparedAtIso && filedAtIso && filedAtIso < preparedAtIso
              ? "Filed at cannot be earlier than Prepared at."
              : null))
      : null;
  const acceptedAtError =
    correspondenceDirection !== "none"
      ? (datetimeLocalError(acceptedAt, "Accepted at", { required: false }) ??
          (filedAtIso && acceptedAtIso && acceptedAtIso < filedAtIso
            ? "Accepted at cannot be earlier than Filed at."
            : null))
      : null;
  const correspondenceMissingError =
    correspondenceDirection !== "none" &&
    !receivedAtIso &&
    !dueAtIso &&
    !preparedAtIso &&
    !approvedAtIso &&
    !filedAtIso &&
    !acceptedAtIso
      ? "Enter at least one correspondence date and time."
      : null;
  const hasCorrespondenceError = Boolean(
    receivedAtError ||
      dueAtError ||
      preparedAtError ||
      approvedAtError ||
      filedAtError ||
      acceptedAtError ||
      correspondenceMissingError,
  );

  const correspondence = correspondenceDirection === "none"
    ? null
    : {
        direction: correspondenceDirection,
        received_at: receivedAtIso,
        due_at: dueAtIso,
        prepared_at: preparedAtIso,
        approved_at: approvedAtIso,
        filed_at: filedAtIso,
        accepted_at: acceptedAtIso,
      };
  const eventInput: IpDocketEventInput | null = currentMembershipId && effectiveAtIso
    ? {
        lifecycleVersion: docket.lifecycle_version,
        applicationId: application?.id ?? null,
        applicationVersion: application?.version ?? null,
        eventKind,
        effectiveAt: effectiveAtIso,
        responsibleMembershipId: currentMembershipId,
        reason: reason.trim(),
        evidenceRefs: evidenceRef.trim() ? [evidenceRef.trim()] : [],
        documentRefs: documentRef.trim() ? [documentRef.trim()] : [],
        source: eventSource,
        sourceReference: sourceReference.trim() || null,
        candidateStatus: reconcilesEventId ? "reconciled" : "confirmed",
        supersedesEventId: supersedesEventId || null,
        correctionReason: correctionReason.trim() || null,
        reconcilesEventId: reconcilesEventId || null,
        reconciliationDecision: reconciliationDecision || null,
        acknowledgedExceptionCodes: backdatedAcknowledged
          ? ["backdated_recalculation_review_required"]
          : [],
        correspondence,
      }
    : null;
  const inputSignature = JSON.stringify(
    eventInput
      ? { ...eventInput, acknowledgedExceptionCodes: [] }
      : null,
  );
  const [previewedSignature, setPreviewedSignature] = useState<string | null>(null);
  const preview = useMutation({
    mutationFn: () => previewIpDocketEvent(docket.id, eventInput!),
    onSuccess: () => setPreviewedSignature(inputSignature),
    onError: (error) => toast.error(apiErrorMessage(error, "Could not preview the prosecution event.")),
  });
  const resetValidation = () => {
    setSubmitted(false);
    setTouched({
      effectiveAt: false,
      reason: false,
      sourceReference: false,
      correctionReason: false,
      reconciliationDecision: false,
      evidenceRef: false,
      documentRef: false,
      correspondence: false,
    });
  };
  const commit = useMutation({
    mutationFn: () => appendIpDocketEvent(docket.id, eventInput!),
    onSuccess: async () => {
      toast.success("Prosecution event recorded in the immutable timeline.");
      setPreviewedSignature(null);
      preview.reset();
      resetValidation();
      setReason("");
      setEvidenceRef("");
      setDocumentRef("");
      setSupersedesEventId("");
      setCorrectionReason("");
      setReconcilesEventId("");
      setReconciliationDecision("");
      setEventSource("manual");
      setSourceReference("");
      setBackdatedAcknowledged(false);
      setCorrespondenceDirection("none");
      setReceivedAt("");
      setDueAt("");
      setPreparedAt("");
      setApprovedAt("");
      setFiledAt("");
      setAcceptedAt("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["ip", "prosecution", docket.id] }),
        queryClient.invalidateQueries({ queryKey: ["ip", "core-records", docket.id] }),
        onChanged(),
      ]);
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not record the prosecution event.")),
  });
  const valid = Boolean(
    eventInput &&
    !effectiveAtError &&
    !reasonError &&
    !sourceReferenceError &&
    !correctionReasonError &&
    !reconciliationDecisionError &&
    !evidenceRefError &&
    !documentRefError &&
    !hasCorrespondenceError,
  );
  const showEffectiveAtError = (touched.effectiveAt || submitted) ? effectiveAtError : null;
  const showReasonError = (touched.reason || submitted) ? reasonError : null;
  const showSourceReferenceError = (touched.sourceReference || submitted) ? sourceReferenceError : null;
  const showCorrectionReasonError = (touched.correctionReason || submitted) ? correctionReasonError : null;
  const showReconciliationDecisionError = (touched.reconciliationDecision || submitted) ? reconciliationDecisionError : null;
  const showEvidenceRefError = (touched.evidenceRef || submitted) ? evidenceRefError : null;
  const showDocumentRefError = (touched.documentRef || submitted) ? documentRefError : null;
  const showCorrespondenceErrors = touched.correspondence || submitted;
  const previewCurrent = previewedSignature === inputSignature ? preview.data : undefined;
  const commitBlocked = Boolean(
    !previewCurrent ||
    (previewCurrent.backdated && !backdatedAcknowledged) ||
    (previewCurrent.duplicate_candidate_ids.length > 0 && !reconcilesEventId),
  );

  return (
    <Card className="min-w-0" data-testid="ip-prosecution-workspace">
      <CardHeader><CardTitle as="h3">Prosecution events</CardTitle></CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-4">
        {prosecution.isPending ? <p className="text-sm">Loading prosecution timeline…</p> : null}
        {prosecution.isError ? <p className="text-sm text-[var(--color-danger-700)]">Prosecution data is unavailable; event entry remains fail-closed.</p> : null}
        {prosecution.data ? (
          <>
            <div className="grid min-w-0 gap-2 sm:grid-cols-2">
              <Metric label="Current phase" value={enumLabel(prosecution.data.current_phase)} icon={Scale} />
              <Metric label="Registry freshness" value={enumLabel(prosecution.data.registry_freshness)} icon={FileCheck2} />
            </div>
            <div className="grid min-w-0 grid-cols-2 gap-2 text-xs">
              <div>Operational completion: <strong>{prosecution.data.operational_completion_count}</strong></div>
              <div>Filing evidence: <strong>{prosecution.data.filing_evidence_count}</strong></div>
              <div>Registry acceptance: <strong>{prosecution.data.registry_acceptance_count}</strong></div>
              <div>Final disposition: <strong>{prosecution.data.final_disposition_count}</strong></div>
            </div>
            {prosecution.data.data_quality_gaps.length || prosecution.data.unconfirmed_deadline_refs.length ? (
              <div className="rounded-md border border-[var(--color-line)] p-3 text-xs text-[var(--color-warning-700)]">
                Review required: {[...prosecution.data.data_quality_gaps, ...prosecution.data.unconfirmed_deadline_refs].join(", ")}
              </div>
            ) : null}
          </>
        ) : null}

        {enabled ? (
          <form
            className="grid min-w-0 gap-3"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              setSubmitted(true);
              if (!valid) return;
              preview.mutate();
            }}
          >
            {applications.length ? (
              <RecordSelect label="Application"
                className="h-10 min-w-0 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                value={application?.id ?? ""} onChange={event => setApplicationId(event.target.value)}
                options={applications.map(candidate => ({ value: candidate.id,
                  label: [candidate.jurisdiction, candidate.office, candidate.filing_phase].filter(Boolean).join(" · "),
                }))} />
            ) : null}
            {supersedesEventId ? (
              <div className="rounded-md border border-[var(--color-line)] p-3 text-xs text-[var(--color-warning-700)]">
                Correction will supersede event {supersedesEventId}; the original remains in history.
              </div>
            ) : null}
            {reconcilesEventId ? (
              <div className="rounded-md border border-[var(--color-brand-300)] bg-[var(--color-brand-50)] p-3 text-xs text-[var(--color-brand-900)]">
                Reconciliation will append a decision for event {reconcilesEventId}.
              </div>
            ) : null}
            <Field label="Event type" htmlFor="prosecution-event-kind">
              <select
                id="prosecution-event-kind"
                className="h-10 min-w-0 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                value={eventKind}
                onChange={(event) => setEventKind(event.target.value as typeof eventKind)}
              >
                {EVENT_KINDS.map((kind) => <option key={kind} value={kind}>{enumLabel(kind)}</option>)}
              </select>
            </Field>
            <Field label="Effective date and time" htmlFor="prosecution-effective-at">
              <Input
                id="prosecution-effective-at"
                type="datetime-local"
                value={effectiveAt}
                aria-invalid={showEffectiveAtError ? true : undefined}
                aria-describedby={showEffectiveAtError ? "prosecution-effective-at-error" : undefined}
                onBlur={() => setTouched((current) => ({ ...current, effectiveAt: true }))}
                onChange={(event) => {
                  setEffectiveAt(event.target.value);
                  setTouched((current) => ({ ...current, effectiveAt: true }));
                }}
              />
              <FieldError id="prosecution-effective-at-error" message={showEffectiveAtError} />
            </Field>
            <Field label="Reason" htmlFor="prosecution-reason">
              <Input
                id="prosecution-reason"
                maxLength={2000}
                value={reason}
                aria-invalid={showReasonError ? true : undefined}
                aria-describedby={showReasonError ? "prosecution-reason-error" : undefined}
                onBlur={() => setTouched((current) => ({ ...current, reason: true }))}
                onChange={(event) => {
                  setReason(event.target.value);
                  setTouched((current) => ({ ...current, reason: true }));
                }}
              />
              <FieldError id="prosecution-reason-error" message={showReasonError} />
            </Field>
            {eventSource === "registry" ? (
              <Field label="Registry source reference" htmlFor="prosecution-source-reference">
                <Input
                  id="prosecution-source-reference"
                  maxLength={255}
                  value={sourceReference}
                  aria-invalid={showSourceReferenceError ? true : undefined}
                  aria-describedby={showSourceReferenceError ? "prosecution-source-reference-error" : undefined}
                  onBlur={() => setTouched((current) => ({ ...current, sourceReference: true }))}
                  onChange={(event) => {
                    setSourceReference(event.target.value);
                    setTouched((current) => ({ ...current, sourceReference: true }));
                  }}
                />
                <FieldError id="prosecution-source-reference-error" message={showSourceReferenceError} />
              </Field>
            ) : null}
            {supersedesEventId ? (
              <Field label="Correction reason" htmlFor="prosecution-correction-reason">
                <Textarea
                  id="prosecution-correction-reason"
                  maxLength={2000}
                  value={correctionReason}
                  aria-invalid={showCorrectionReasonError ? true : undefined}
                  aria-describedby={showCorrectionReasonError ? "prosecution-correction-reason-error" : undefined}
                  onBlur={() => setTouched((current) => ({ ...current, correctionReason: true }))}
                  onChange={(event) => {
                    setCorrectionReason(event.target.value);
                    setTouched((current) => ({ ...current, correctionReason: true }));
                  }}
                />
                <FieldError id="prosecution-correction-reason-error" message={showCorrectionReasonError} />
              </Field>
            ) : null}
            {reconcilesEventId ? (
              <Field label="Reconciliation decision" htmlFor="prosecution-reconciliation-decision">
                <select
                  id="prosecution-reconciliation-decision"
                  className="h-10 min-w-0 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                  value={reconciliationDecision}
                  aria-invalid={showReconciliationDecisionError ? true : undefined}
                  aria-describedby={showReconciliationDecisionError ? "prosecution-reconciliation-decision-error" : undefined}
                  onBlur={() => setTouched((current) => ({ ...current, reconciliationDecision: true }))}
                  onChange={(event) => {
                    setReconciliationDecision(event.target.value as typeof reconciliationDecision);
                    setTouched((current) => ({ ...current, reconciliationDecision: true }));
                  }}
                >
                  <option value="">Select decision</option>
                  <option value="same_fact">Same legal fact</option>
                  <option value="keep_separate">Keep separate</option>
                  <option value="reject_candidate">Reject candidate</option>
                </select>
                <FieldError id="prosecution-reconciliation-decision-error" message={showReconciliationDecisionError} />
              </Field>
            ) : null}
            <Field label="Evidence reference" htmlFor="prosecution-evidence-ref">
              <Input
                id="prosecution-evidence-ref"
                maxLength={500}
                value={evidenceRef}
                aria-invalid={showEvidenceRefError ? true : undefined}
                aria-describedby={showEvidenceRefError ? "prosecution-evidence-ref-error" : undefined}
                onBlur={() => setTouched((current) => ({ ...current, evidenceRef: true }))}
                onChange={(event) => {
                  setEvidenceRef(event.target.value);
                  setTouched((current) => ({ ...current, evidenceRef: true }));
                }}
                placeholder="attachment:…"
              />
              <FieldError id="prosecution-evidence-ref-error" message={showEvidenceRefError} />
            </Field>
            <Field label="Document reference" htmlFor="prosecution-document-ref">
              <Input
                id="prosecution-document-ref"
                maxLength={500}
                value={documentRef}
                aria-invalid={showDocumentRefError ? true : undefined}
                aria-describedby={showDocumentRefError ? "prosecution-document-ref-error" : undefined}
                onBlur={() => setTouched((current) => ({ ...current, documentRef: true }))}
                onChange={(event) => {
                  setDocumentRef(event.target.value);
                  setTouched((current) => ({ ...current, documentRef: true }));
                }}
                placeholder="attachment:…"
              />
              <FieldError id="prosecution-document-ref-error" message={showDocumentRefError} />
            </Field>
            <Field label="Correspondence direction" htmlFor="prosecution-correspondence-direction">
              <select
                id="prosecution-correspondence-direction"
                className="h-10 min-w-0 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                value={correspondenceDirection}
                onChange={(event) => {
                  setCorrespondenceDirection(event.target.value as typeof correspondenceDirection);
                  setTouched((current) => ({ ...current, correspondence: true }));
                }}
              >
                <option value="none">Not linked</option>
                <option value="inward">Inward registry communication</option>
                <option value="outward">Outward response</option>
              </select>
            </Field>
            {correspondenceDirection !== "none" ? (
              <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                <Field label="Received at" htmlFor="prosecution-received-at">
                  <Input
                    id="prosecution-received-at"
                    type="datetime-local"
                    value={receivedAt}
                    aria-invalid={showCorrespondenceErrors && receivedAtError ? true : undefined}
                    aria-describedby={showCorrespondenceErrors && receivedAtError ? "prosecution-received-at-error" : undefined}
                    onBlur={() => setTouched((current) => ({ ...current, correspondence: true }))}
                    onChange={(event) => {
                      setReceivedAt(event.target.value);
                      setTouched((current) => ({ ...current, correspondence: true }));
                    }}
                  />
                  <FieldError id="prosecution-received-at-error" message={showCorrespondenceErrors ? receivedAtError : null} />
                </Field>
                <Field label="Due at" htmlFor="prosecution-due-at">
                  <Input
                    id="prosecution-due-at"
                    type="datetime-local"
                    value={dueAt}
                    aria-invalid={showCorrespondenceErrors && dueAtError ? true : undefined}
                    aria-describedby={showCorrespondenceErrors && dueAtError ? "prosecution-due-at-error" : undefined}
                    onBlur={() => setTouched((current) => ({ ...current, correspondence: true }))}
                    onChange={(event) => {
                      setDueAt(event.target.value);
                      setTouched((current) => ({ ...current, correspondence: true }));
                    }}
                  />
                  <FieldError id="prosecution-due-at-error" message={showCorrespondenceErrors ? dueAtError : null} />
                </Field>
                <Field label="Prepared at" htmlFor="prosecution-prepared-at">
                  <Input
                    id="prosecution-prepared-at"
                    type="datetime-local"
                    value={preparedAt}
                    aria-invalid={showCorrespondenceErrors && preparedAtError ? true : undefined}
                    aria-describedby={showCorrespondenceErrors && preparedAtError ? "prosecution-prepared-at-error" : undefined}
                    onBlur={() => setTouched((current) => ({ ...current, correspondence: true }))}
                    onChange={(event) => {
                      setPreparedAt(event.target.value);
                      setTouched((current) => ({ ...current, correspondence: true }));
                    }}
                  />
                  <FieldError id="prosecution-prepared-at-error" message={showCorrespondenceErrors ? preparedAtError : null} />
                </Field>
                <Field label="Approved at" htmlFor="prosecution-approved-at">
                  <Input
                    id="prosecution-approved-at"
                    type="datetime-local"
                    value={approvedAt}
                    aria-invalid={showCorrespondenceErrors && approvedAtError ? true : undefined}
                    aria-describedby={showCorrespondenceErrors && approvedAtError ? "prosecution-approved-at-error" : undefined}
                    onBlur={() => setTouched((current) => ({ ...current, correspondence: true }))}
                    onChange={(event) => {
                      setApprovedAt(event.target.value);
                      setTouched((current) => ({ ...current, correspondence: true }));
                    }}
                  />
                  <FieldError id="prosecution-approved-at-error" message={showCorrespondenceErrors ? approvedAtError : null} />
                </Field>
                <Field label="Filed at" htmlFor="prosecution-filed-at">
                  <Input
                    id="prosecution-filed-at"
                    type="datetime-local"
                    value={filedAt}
                    aria-invalid={showCorrespondenceErrors && filedAtError ? true : undefined}
                    aria-describedby={showCorrespondenceErrors && filedAtError ? "prosecution-filed-at-error" : undefined}
                    onBlur={() => setTouched((current) => ({ ...current, correspondence: true }))}
                    onChange={(event) => {
                      setFiledAt(event.target.value);
                      setTouched((current) => ({ ...current, correspondence: true }));
                    }}
                  />
                  <FieldError id="prosecution-filed-at-error" message={showCorrespondenceErrors ? filedAtError : null} />
                </Field>
                <Field label="Accepted at" htmlFor="prosecution-accepted-at">
                  <Input
                    id="prosecution-accepted-at"
                    type="datetime-local"
                    value={acceptedAt}
                    aria-invalid={showCorrespondenceErrors && acceptedAtError ? true : undefined}
                    aria-describedby={showCorrespondenceErrors && acceptedAtError ? "prosecution-accepted-at-error" : undefined}
                    onBlur={() => setTouched((current) => ({ ...current, correspondence: true }))}
                    onChange={(event) => {
                      setAcceptedAt(event.target.value);
                      setTouched((current) => ({ ...current, correspondence: true }));
                    }}
                  />
                  <FieldError id="prosecution-accepted-at-error" message={showCorrespondenceErrors ? acceptedAtError : null} />
                </Field>
                <div className="sm:col-span-2">
                  <FieldError id="prosecution-correspondence-missing-error" message={showCorrespondenceErrors ? correspondenceMissingError : null} />
                </div>
              </div>
            ) : null}
            <p className="text-xs text-[var(--color-mute)]">A checklist or operational task is not filing evidence and never proves registry acceptance.</p>
            <div className="flex min-w-0 w-full flex-col gap-2 sm:flex-row sm:flex-wrap">
              <Button size="sm" className="w-full sm:w-auto" type="submit" disabled={!valid || preview.isPending}>Preview prosecution event</Button>
              <Button size="sm" className="w-full sm:w-auto" type="button" onClick={() => commit.mutate()} disabled={commitBlocked || commit.isPending}>Record prosecution event</Button>
              {supersedesEventId || reconcilesEventId ? (
                <Button
                  size="sm"
                  className="w-full sm:w-auto"
                  variant="ghost"
                  type="button"
                  onClick={() => {
                    setSupersedesEventId("");
                    setCorrectionReason("");
                    setReconcilesEventId("");
                    setReconciliationDecision("");
                    setEventSource("manual");
                    setSourceReference("");
                    setPreviewedSignature(null);
                    resetValidation();
                    preview.reset();
                  }}
                >
                  Cancel exception flow
                </Button>
              ) : null}
            </div>
          </form>
        ) : <p className="text-xs text-[var(--color-mute)]">IP write permission is required to record an event.</p>}

        {previewCurrent ? (
          <div className="rounded-md border border-[var(--color-line)] p-3 text-xs" data-testid="ip-event-preview">
            <div className="font-semibold">Preview only · {enumLabel(previewCurrent.current_phase)} → {enumLabel(previewCurrent.proposed_phase) || "unchanged"}</div>
            <div className="mt-1">Backdated recalculation: {previewCurrent.recalculation_required ? "required" : "not required"}</div>
            {previewCurrent.backdated ? (
              <label className="mt-2 flex min-h-9 items-start gap-2 rounded-md border border-[var(--color-line)] p-2 text-[var(--color-warning-700)]">
                <input
                  type="checkbox"
                  checked={backdatedAcknowledged}
                  onChange={(event) => setBackdatedAcknowledged(event.target.checked)}
                />
                <span>I reviewed the recalculation preview and later accepted events will remain current.</span>
              </label>
            ) : null}
            {previewCurrent.duplicate_candidate_ids.length && !reconcilesEventId ? (
              <div className="mt-2 grid gap-2 rounded-md border border-[var(--color-brand-300)] bg-[var(--color-brand-50)] p-2 text-[var(--color-brand-900)]">
                <strong>Possible duplicate event</strong>
                <select
                  aria-label="Duplicate event"
                  className="h-9 min-w-0 w-full rounded-md border border-[var(--color-brand-300)] bg-white px-2"
                  value={reconcilesEventId}
                  onChange={(event) => {
                    setReconcilesEventId(event.target.value);
                    setReconciliationDecision(event.target.value ? "keep_separate" : "");
                  }}
                >
                  <option value="">Select the event to reconcile</option>
                  {previewCurrent.duplicate_candidate_ids.map((id) => <option key={id} value={id}>{id}</option>)}
                </select>
              </div>
            ) : null}
            <ul className="mt-2 grid gap-1">
              {previewCurrent.checklist.map((item) => <li key={item.key}>{item.satisfied ? "✓" : "○"} {item.label}</li>)}
            </ul>
            {previewCurrent.unresolved_exception_codes.length ? (
              <div className="mt-2 break-words text-[var(--color-warning-800)]">
                Exceptions: {previewCurrent.unresolved_exception_codes.join(", ")}
              </div>
            ) : null}
          </div>
        ) : null}

        {prosecution.data?.events.length ? (
          <ol className="grid min-w-0 gap-2" aria-label="Prosecution event timeline">
            {prosecution.data.events.map((event) => {
              const eventCorrespondence = event.payload_json.correspondence as
                | { direction?: string; received_at?: string | null; filed_at?: string | null }
                | undefined;
              return (
                <li key={event.id} className="min-w-0 rounded-md border border-[var(--color-line)] p-3 text-xs">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <strong>#{event.sequence} {enumLabel(event.event_kind)}</strong>
                    <Badge tone={event.candidate_status === "candidate" ? "warning" : undefined}>
                      {enumLabel(event.candidate_status)}
                    </Badge>
                  </div>
                  <div className="mt-1 break-words">{enumLabel(event.source)} · {formatLegalDateTime(event.effective_at)} · {enumLabel(event.before_phase) || "—"} → {enumLabel(event.after_phase) || "—"}</div>
                  {event.reason ? <div className="mt-1 break-words">{event.reason}</div> : null}
                  {event.supersedes_event_id ? <div className="mt-1 break-words text-[var(--color-warning-800)]">Supersedes {event.supersedes_event_id}</div> : null}
                  {event.reconciles_event_id ? <div className="mt-1 break-words text-[var(--color-brand-800)]">{enumLabel(event.reconciliation_decision)} · reconciles {event.reconciles_event_id}</div> : null}
                  {eventCorrespondence?.direction ? (
                    <div className="mt-1 break-words text-[var(--color-mute)]">
                      {enumLabel(eventCorrespondence.direction)} correspondence
                      {eventCorrespondence.received_at ? ` · received ${formatLegalDateTime(eventCorrespondence.received_at)}` : ""}
                      {eventCorrespondence.filed_at ? ` · filed ${formatLegalDateTime(eventCorrespondence.filed_at)}` : ""}
                    </div>
                  ) : null}
                  {event.document_refs_json.length || event.resulting_deadline_refs_json.length ? (
                    <div className="mt-1 break-words text-[var(--color-mute)]">
                      {[...event.document_refs_json, ...event.resulting_deadline_refs_json].join(" · ")}
                    </div>
                  ) : null}
                  {enabled ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {EVENT_KINDS.includes(event.event_kind as typeof eventKind) ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          type="button"
                          onClick={() => {
                            if (event.application_id) setApplicationId(event.application_id);
                            setEventKind(event.event_kind as typeof eventKind);
                            setEffectiveAt(localDateTimeValue());
                            setEventSource("manual");
                            setSupersedesEventId(event.id);
                            setCorrectionReason("");
                            setReconcilesEventId("");
                            setReconciliationDecision("");
                            setReason(`Correct event ${event.sequence}.`);
                            setBackdatedAcknowledged(false);
                            setPreviewedSignature(null);
                            preview.reset();
                          }}
                        >
                          Correct event
                        </Button>
                      ) : null}
                      {event.candidate_status === "candidate" ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          type="button"
                          onClick={() => {
                            if (event.application_id) setApplicationId(event.application_id);
                            setEventKind(event.event_kind as typeof eventKind);
                            setEffectiveAt(localDateTimeValue());
                            setEventSource("registry");
                            setSourceReference(event.source_reference ?? "");
                            setReconcilesEventId(event.id);
                            setReconciliationDecision("same_fact");
                            setSupersedesEventId("");
                            setCorrectionReason("");
                            setReason("");
                            setBackdatedAcknowledged(false);
                            setPreviewedSignature(null);
                            preview.reset();
                          }}
                        >
                          Reconcile candidate
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        ) : <p className="text-xs text-[var(--color-mute)]">No prosecution events have been recorded.</p>}
      </CardContent>
    </Card>
  );
}

function lifecycleTransitionActionLabel(status: string | null | undefined): string {
  switch ((status ?? "").trim().toLowerCase()) {
    case "closed":
      return "Close";
    case "abandoned":
      return "Abandon";
    case "retired":
      return "Retire";
    case "transferred":
      return "Transfer";
    default:
      return enumLabel(status) || "Lifecycle transition";
  }
}

function LifecycleCard({
  docket,
  enabled,
  currentMembershipId,
  onChanged,
  onLifecycleTransitioned,
}: {
  docket: IpDocket;
  enabled: boolean;
  currentMembershipId: string | null;
  onChanged: () => Promise<void>;
  onLifecycleTransitioned?: (
    currentDocket: IpDocket,
    result: IpLifecycleTransition | undefined,
    submitted: {
      toStatus: string;
      effectiveAt: string;
      reason: string;
      outcome: string;
      evidenceRef: string;
      successorDocketId: string | null;
    },
  ) => Promise<void>;
}) {
  const [toStatus, setToStatus] = useState<"abandoned" | "transferred" | "retired" | "closed">("closed");
  const [effectiveAt, setEffectiveAt] = useState(localDateTimeValue);
  const [reason, setReason] = useState("");
  const [outcome, setOutcome] = useState("");
  const [evidenceRef, setEvidenceRef] = useState("");
  const [successorDocketId, setSuccessorDocketId] = useState("");
  const [secondApproverMembershipId, setSecondApproverMembershipId] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [touched, setTouched] = useState({
    effectiveAt: false,
    reason: false,
    outcome: false,
    evidenceRef: false,
    successor: false,
  });

  const isTerminalDocket =
    !docket.is_active || isTerminalDocketStatus(docket.status);
  const shouldFetchLifecycleHistory =
    isTerminalDocket ||
    Boolean(docket.lifecycle_effective_at) ||
    Boolean(docket.lifecycle_reason) ||
    Boolean(docket.lifecycle_outcome);
  const lifecycleTimeline = useQuery({
    queryKey: ["ip", "prosecution", docket.id],
    queryFn: () => fetchIpProsecutionWorkspace(docket.id),
    enabled: shouldFetchLifecycleHistory,
    retry: false,
  });
  const lifecycleEvents = useMemo(
    () =>
      (lifecycleTimeline.data?.events ?? []).filter(
        (event) => event.event_kind === "lifecycle_transition",
      ),
    [lifecycleTimeline.data?.events],
  );
  const effectiveAtError = datetimeLocalError(effectiveAt, "Effective date and time", { required: true });
  const reasonError = meaningfulTextError(reason, "Reason", { required: true, minLength: 5, maxLength: 2000 });
  const outcomeError = meaningfulTextError(outcome, "Outcome", { required: true, minLength: 2, maxLength: 120 });
  const evidenceError = evidenceReferenceError(evidenceRef, "Evidence reference", {
    required: true,
    minLength: 2,
    maxLength: 512,
    requireLetter: true,
  });
  const successorError =
    toStatus === "transferred" && !successorDocketId
      ? "Successor docket is required for a transfer."
      : null;

  const lifecycleInput = {
    lifecycleVersion: docket.lifecycle_version,
    toStatus,
    effectiveAt: safeDateTimeIso(effectiveAt),
    reason: reason.trim(),
    outcome: outcome.trim(),
    evidenceRef: evidenceRef.trim(),
    successorDocketId: toStatus === "transferred" ? successorDocketId || null : null,
    secondApproverMembershipId: secondApproverMembershipId || null,
    linkedMatterHandling: docket.matter_id ? "reviewed" as const : "not_linked" as const,
  };
  const inputSignature = JSON.stringify(lifecycleInput);
  const [previewedSignature, setPreviewedSignature] = useState<string | null>(null);
  const preview = useMutation({
    mutationFn: () => previewIpDocketLifecycle(docket.id, lifecycleInput),
    onSuccess: () => { setPreviewedSignature(inputSignature); setAcknowledged(false); },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not preview lifecycle impact.")),
  });
  const clearPreview = () => {
    setPreviewedSignature(null);
    setAcknowledged(false);
    preview.reset();
  };
  const previewCurrent = previewedSignature === inputSignature ? preview.data : undefined;
  const transition = useMutation({
    mutationFn: () => transitionIpDocketLifecycle(docket.id, {
      ...lifecycleInput,
      acknowledgedExceptionCodes: acknowledged ? previewCurrent?.blocker_codes ?? [] : [],
    }),
    onSuccess: async (result) => {
      toast.success("Docket lifecycle transition recorded.");
      clearPreview();
      setSubmitted(false);
      if (onLifecycleTransitioned) {
        await onLifecycleTransitioned(docket, result, {
          toStatus: lifecycleInput.toStatus,
          effectiveAt: lifecycleInput.effectiveAt,
          reason: lifecycleInput.reason,
          outcome: lifecycleInput.outcome,
          evidenceRef: lifecycleInput.evidenceRef,
          successorDocketId: lifecycleInput.successorDocketId,
        });
      } else {
        await onChanged();
      }
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not apply lifecycle transition.")),
  });
  const valid =
    !isTerminalDocket &&
    !effectiveAtError &&
    !reasonError &&
    !outcomeError &&
    !evidenceError &&
    !successorError;
  const blockersAcknowledged = !previewCurrent?.requires_exception_acknowledgement || acknowledged;
  const showEffectiveAtError = (touched.effectiveAt || submitted) ? effectiveAtError : null;
  const showReasonError = (touched.reason || submitted) ? reasonError : null;
  const showOutcomeError = (touched.outcome || submitted) ? outcomeError : null;
  const showEvidenceError = (touched.evidenceRef || submitted) ? evidenceError : null;
  const showSuccessorError = (touched.successor || submitted) ? successorError : null;
  const showLifecycleHistory =
    isTerminalDocket || lifecycleEvents.length > 0 || Boolean(docket.lifecycle_effective_at);

  return (
    <Card className="min-w-0" data-testid="ip-lifecycle-workflow">
      <CardHeader><CardTitle as="h3">Close, transfer, or retire</CardTitle></CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">
        <p className="text-xs text-[var(--color-mute)]">The dedicated transition locks the parent, records immutable evidence, and prevents generic updates or child work from reopening a terminal docket.</p>
        {isTerminalDocket ? (
          <p role="status" className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3 text-xs text-[var(--color-ink-2)]">
            This docket is already {enumLabel(docket.status).toLowerCase()} and locked. Terminal dockets cannot be closed, transferred, or retired again.
          </p>
        ) : enabled ? (
          <form
            className="grid min-w-0 gap-3"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              setSubmitted(true);
              if (!valid) return;
              preview.mutate();
            }}
          >
            <Field label="Transition" htmlFor="lifecycle-to-status">
              <select
                id="lifecycle-to-status"
                className="h-10 min-w-0 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                value={toStatus}
                onChange={(event) => {
                  const nextStatus = event.target.value as typeof toStatus;
                  setToStatus(nextStatus);
                  if (nextStatus !== "transferred") setSuccessorDocketId("");
                  clearPreview();
                }}
              >
                <option value="closed">Close</option><option value="abandoned">Abandon</option><option value="retired">Retire</option><option value="transferred">Transfer</option>
              </select>
            </Field>
            <Field label="Effective date and time" htmlFor="lifecycle-effective-at">
              <Input
                id="lifecycle-effective-at"
                type="datetime-local"
                value={effectiveAt}
                aria-invalid={showEffectiveAtError ? true : undefined}
                aria-describedby={showEffectiveAtError ? "lifecycle-effective-at-error" : undefined}
                onBlur={() => setTouched((current) => ({ ...current, effectiveAt: true }))}
                onChange={(event) => {
                  setEffectiveAt(event.target.value);
                  setTouched((current) => ({ ...current, effectiveAt: true }));
                  clearPreview();
                }}
              />
              <FieldError id="lifecycle-effective-at-error" message={showEffectiveAtError} />
            </Field>
            <Field label="Reason" htmlFor="lifecycle-reason">
              <Input
                id="lifecycle-reason"
                maxLength={2000}
                value={reason}
                aria-invalid={showReasonError ? true : undefined}
                aria-describedby={showReasonError ? "lifecycle-reason-error" : undefined}
                onBlur={() => setTouched((current) => ({ ...current, reason: true }))}
                onChange={(event) => {
                  setReason(event.target.value);
                  setTouched((current) => ({ ...current, reason: true }));
                  clearPreview();
                }}
              />
              <FieldError id="lifecycle-reason-error" message={showReasonError} />
            </Field>
            <Field label="Outcome" htmlFor="lifecycle-outcome">
              <Input
                id="lifecycle-outcome"
                maxLength={120}
                value={outcome}
                aria-invalid={showOutcomeError ? true : undefined}
                aria-describedby={showOutcomeError ? "lifecycle-outcome-error" : undefined}
                onBlur={() => setTouched((current) => ({ ...current, outcome: true }))}
                onChange={(event) => {
                  setOutcome(event.target.value);
                  setTouched((current) => ({ ...current, outcome: true }));
                  clearPreview();
                }}
              />
              <FieldError id="lifecycle-outcome-error" message={showOutcomeError} />
            </Field>
            <Field label="Evidence reference" htmlFor="lifecycle-evidence">
              <Input
                id="lifecycle-evidence"
                maxLength={512}
                value={evidenceRef}
                aria-invalid={showEvidenceError ? true : undefined}
                aria-describedby={showEvidenceError ? "lifecycle-evidence-error" : undefined}
                onBlur={() => setTouched((current) => ({ ...current, evidenceRef: true }))}
                onChange={(event) => {
                  setEvidenceRef(event.target.value);
                  setTouched((current) => ({ ...current, evidenceRef: true }));
                  clearPreview();
                }}
              />
              <FieldError id="lifecycle-evidence-error" message={showEvidenceError} />
            </Field>
            {toStatus === "transferred" ? (
              <div className="flex min-w-0 flex-col gap-1">
                <IpDocketPicker
                  id="lifecycle-successor-docket"
                  label="Successor docket"
                  value={successorDocketId}
                  onChange={(docketId) => {
                    setSuccessorDocketId(docketId);
                    setTouched((current) => ({ ...current, successor: true }));
                    clearPreview();
                  }}
                  excludeIds={[docket.id]}
                  required
                />
                <FieldError id="lifecycle-successor-docket-error" message={showSuccessorError} />
              </div>
            ) : null}
            <Field label="Second approver (optional)" htmlFor="lifecycle-second-approver">
              <PersonPicker
                id="lifecycle-second-approver"
                value={secondApproverMembershipId}
                excludeMembershipIds={currentMembershipId ? [currentMembershipId] : []}
                onChange={(membershipId) => {
                  setSecondApproverMembershipId(membershipId);
                  clearPreview();
                }}
                placeholder="No second approver"
              />
            </Field>
            <div className="flex min-w-0 w-full flex-col gap-2 sm:flex-row sm:flex-wrap">
              <Button size="sm" className="w-full sm:w-auto" type="submit" disabled={!valid || preview.isPending}>Preview lifecycle impact</Button>
              <Button size="sm" className="w-full sm:w-auto" type="button" onClick={() => transition.mutate()} disabled={!previewCurrent || !blockersAcknowledged || transition.isPending}>Apply lifecycle transition</Button>
            </div>
          </form>
        ) : <p className="text-xs text-[var(--color-mute)]">IP review permission is required for lifecycle transitions.</p>}
        {previewCurrent ? (
          <div className="rounded-md border border-[var(--color-line)] p-3 text-xs" data-testid="ip-lifecycle-preview">
            <div className="font-semibold">Impact preview · {enumLabel(previewCurrent.from_status)} → {enumLabel(previewCurrent.to_status)}</div>
            <ul className="mt-2 grid gap-1">
              {previewCurrent.impacts.map((impact) => <li key={`${impact.impact_kind}-${impact.record_id}`} className="break-words">{enumLabel(impact.impact_kind)}: {enumLabel(impact.current_state)} → {impact.proposed_outcome}{impact.blocking ? " · acknowledgement required" : ""}</li>)}
            </ul>
            {previewCurrent.requires_exception_acknowledgement ? (
              <label className="mt-3 flex min-w-0 items-start gap-2">
                <input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />
                <span>I reviewed and acknowledge every listed lifecycle blocker.</span>
              </label>
            ) : null}
          </div>
        ) : null}
        {showLifecycleHistory ? (
          <section
            aria-label="Lifecycle history"
            data-testid="ip-lifecycle-history"
            className="flex min-w-0 flex-col gap-2 border-t border-[var(--color-line)] pt-3 text-xs"
          >
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <h4 className="font-semibold text-[var(--color-ink)]">Lifecycle history</h4>
              <span className="text-[var(--color-mute)]">Immutable audit trail</span>
            </div>
            {lifecycleEvents.length > 0 ? (
              <ol className="flex min-w-0 flex-col gap-2">
                {lifecycleEvents.map((event) => {
                  const payload = event.payload_json ?? {};
                  const outcomeText =
                    typeof payload.outcome === "string" && payload.outcome.trim()
                      ? payload.outcome.trim()
                      : docket.lifecycle_outcome;
                  const secondApproverId =
                    typeof payload.second_approver_membership_id === "string" &&
                    payload.second_approver_membership_id.trim()
                      ? payload.second_approver_membership_id.trim()
                      : null;
                  const successorId =
                    typeof payload.successor_docket_id === "string" &&
                    payload.successor_docket_id.trim()
                      ? payload.successor_docket_id.trim()
                      : event.after_phase === "transferred"
                        ? docket.successor_docket_id
                        : null;
                  const evidenceList = event.evidence_refs_json.length
                    ? event.evidence_refs_json.join(", ")
                    : docket.lifecycle_evidence_ref;
                  return (
                    <li
                      key={event.id}
                      className="min-w-0 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3"
                    >
                      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--color-ink)]">
                          {lifecycleTransitionActionLabel(event.after_phase ?? docket.status)}
                        </span>
                        <span className="text-[var(--color-ink-2)]">
                          {enumLabel(event.before_phase ?? "active")} → {enumLabel(event.after_phase ?? docket.status)}
                        </span>
                      </div>
                      <dl className="mt-2 grid min-w-0 gap-1 text-[var(--color-ink-2)]">
                        <div>
                          <dt className="inline font-medium">Effective date and time: </dt>
                          <dd className="inline tabular-nums">{formatLegalDateTime(event.effective_at)}</dd>
                        </div>
                        {event.reason || docket.lifecycle_reason ? (
                          <div className="break-words">
                            <dt className="inline font-medium">Reason: </dt>
                            <dd className="inline">{event.reason ?? docket.lifecycle_reason}</dd>
                          </div>
                        ) : null}
                        {outcomeText ? (
                          <div className="break-words">
                            <dt className="inline font-medium">Outcome: </dt>
                            <dd className="inline">{outcomeText}</dd>
                          </div>
                        ) : null}
                        {evidenceList ? (
                          <div className="break-words">
                            <dt className="inline font-medium">Evidence reference: </dt>
                            <dd className="inline tabular-nums">{evidenceList}</dd>
                          </div>
                        ) : null}
                        {secondApproverId ? (
                          <div className="break-words">
                            <dt className="inline font-medium">Second approver: </dt>
                            <dd className="inline"><PersonName membershipId={secondApproverId} /></dd>
                          </div>
                        ) : null}
                        <div className="break-words text-[var(--color-mute)]">
                          <dt className="inline font-medium">Applied by: </dt>
                          <dd className="inline">
                            <PersonName membershipId={event.entered_by_membership_id} /> ·{" "}
                            <span className="tabular-nums">{formatLegalDateTime(event.entered_at)}</span>
                          </dd>
                        </div>
                        {successorId ? (
                          <div className="break-words">
                            <dt className="inline font-medium">Transfer target: </dt>
                            <dd className="inline">
                              <Link
                                href={`/app/ip?docket=${encodeURIComponent(successorId)}`}
                                className="font-semibold text-[var(--color-brand-700)] underline"
                              >
                                Successor docket ({successorId})
                              </Link>
                            </dd>
                          </div>
                        ) : null}
                      </dl>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <div className="min-w-0 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--color-ink)]">
                    {lifecycleTransitionActionLabel(docket.status)}
                  </span>
                  <span className="text-[var(--color-ink-2)]">
                    Active → {lifecycleStatusBadgeLabel(docket.status)}
                  </span>
                </div>
                <dl className="mt-2 grid min-w-0 gap-1 text-[var(--color-ink-2)]">
                  {docket.lifecycle_effective_at ? (
                    <div>
                      <dt className="inline font-medium">Effective date and time: </dt>
                      <dd className="inline tabular-nums">{formatLegalDateTime(docket.lifecycle_effective_at)}</dd>
                    </div>
                  ) : null}
                  {docket.lifecycle_reason ? (
                    <div className="break-words">
                      <dt className="inline font-medium">Reason: </dt>
                      <dd className="inline">{docket.lifecycle_reason}</dd>
                    </div>
                  ) : null}
                  {docket.lifecycle_outcome ? (
                    <div className="break-words">
                      <dt className="inline font-medium">Outcome: </dt>
                      <dd className="inline">{docket.lifecycle_outcome}</dd>
                    </div>
                  ) : null}
                  {docket.lifecycle_evidence_ref ? (
                    <div className="break-words">
                      <dt className="inline font-medium">Evidence reference: </dt>
                      <dd className="inline tabular-nums">{docket.lifecycle_evidence_ref}</dd>
                    </div>
                  ) : null}
                  {docket.successor_docket_id ? (
                    <div className="break-words">
                      <dt className="inline font-medium">Transfer target: </dt>
                      <dd className="inline">
                        <Link
                          href={`/app/ip?docket=${encodeURIComponent(docket.successor_docket_id)}`}
                          className="font-semibold text-[var(--color-brand-700)] underline"
                        >
                          Successor docket ({docket.successor_docket_id})
                        </Link>
                      </dd>
                    </div>
                  ) : null}
                </dl>
              </div>
            )}
          </section>
        ) : null}
      </CardContent>
    </Card>
  );
}

function EvidenceCard({ docket, enabled, onChanged }: { docket: IpDocket; enabled: boolean; onChanged: () => Promise<void> }) {
  const discover = useMutation({
    mutationFn: () => discoverIpEvidence(docket.id),
    onSuccess: async (result) => {
      toast.success(`Evidence scan complete: ${result.discovered_count} new, ${result.duplicate_count} duplicate.`);
      await onChanged();
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not scan Matter evidence.")),
  });
  const review = useMutation({
    mutationFn: ({ candidate, action }: { candidate: IpEvidenceCandidate; action: "accept" | "reject" }) =>
      reviewIpEvidenceCandidate({ docketId: docket.id, candidate, action }),
    onSuccess: async () => { toast.success("Evidence review recorded."); await onChanged(); },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not review evidence.")),
  });
  const pending = docket.evidence_candidates.filter((row) => row.status === "needs_review" || row.status === "duplicate");
  return (
    <Card className="min-w-0" data-testid="ip-evidence-intake">
      <CardHeader><CardTitle as="h3">Matter evidence intake</CardTitle></CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">
        <p className="text-xs text-[var(--color-mute)]">Discover linked notices, mailbox communications, attachments, and Drive candidates. Every result requires review; duplicates never auto-link.</p>
        {pending.length > 0 ? (
          <div
            data-testid="ip-evidence-intake-scroll"
            className="flex min-w-0 max-h-[32rem] flex-col gap-2 overflow-y-auto overscroll-contain scrollbar-none"
          >
            {pending.map((row) => {
              const sourceUnlinked = row.source_still_linked === false || !docket.matter_id;
              return (
                <div key={row.id} className="min-w-0 rounded-md border border-[var(--color-line)] p-3 text-sm" data-testid={`ip-evidence-candidate-${row.id}`}>
                  <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 break-words font-semibold">{String(row.metadata_json?.label ?? enumLabel(row.evidence_kind))}</div>
                    {sourceUnlinked ? <Badge tone="warning">Source unlinked</Badge> : null}
                  </div>
                  <div className="mt-1 text-xs text-[var(--color-mute)]">{enumLabel(row.source_type)} · {enumLabel(row.status)}</div>
                  {sourceUnlinked ? (
                    <p className="mt-2 text-xs text-[var(--color-warning-800)]">
                      This source is no longer linked to the Matter; you can reject it to dismiss it from intake.
                    </p>
                  ) : null}
                  {enabled ? (
                    <div className="mt-3 flex min-w-0 w-full flex-wrap gap-2">
                      <Button size="sm" onClick={() => review.mutate({ candidate: row, action: "accept" })} disabled={review.isPending || sourceUnlinked}>Accept and link</Button>
                      <Button size="sm" variant="secondary" onClick={() => review.mutate({ candidate: row, action: "reject" })} disabled={review.isPending}>Reject</Button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
        {enabled && docket.matter_id ? (
          <Button size="sm" className="w-full sm:w-auto" onClick={() => discover.mutate()} disabled={discover.isPending}>{discover.isPending ? "Scanning…" : "Discover Matter evidence"}</Button>
        ) : !docket.matter_id ? (
          <p className="text-xs text-[var(--color-mute)]">Link this docket to a Matter to enable evidence discovery.</p>
        ) : (
          <p className="text-xs text-[var(--color-mute)]">Evidence discovery is disabled in read-only mode.</p>
        )}
      </CardContent>
    </Card>
  );
}

function CoverageCard({ docket, enabled, onChanged }: { docket: IpDocket; enabled: boolean; onChanged: () => Promise<void> }) {
  const [fromMembershipId, setFromMembershipId] = useState("");
  const [toMembershipId, setToMembershipId] = useState("");
  const [reason, setReason] = useState("");
  const [reasonTouched, setReasonTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const reasonError = meaningfulTextError(reason, "Transfer reason", { required: true, minLength: 5, maxLength: 500 });
  const showReasonError = (reasonTouched || submitted) ? reasonError : null;
  const canSubmit = Boolean(fromMembershipId && toMembershipId && !reasonError);
  const mutation = useMutation({
    mutationFn: () => bulkReassignIpCoverage({
      fromMembershipId,
      toMembershipId,
      reason: reason.trim(),
      expectedVersions: Object.fromEntries(docket.deadline_coverages.filter((row) => row.responsible_membership_id === fromMembershipId || row.backup_membership_id === fromMembershipId).map((row) => [row.id, row.reassignment_version])),
    }),
    onSuccess: async (result) => {
      toast.success(result.pending_count ? `${result.pending_count} deadline coverage assignment(s) offered. Responsibility moves once the replacement accepts.` : `${result.reassigned_count} deadline coverage assignment(s) transferred.`);
      setReason("");
      setReasonTouched(false);
      setSubmitted(false);
      await onChanged();
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not transfer deadline coverage.")),
  });
  return (
    <Card className="min-w-0">
      <CardHeader><CardTitle as="h3">Deadline continuity</CardTitle></CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">
        {docket.deadline_coverages.map((row) => (
          <div key={row.id} className="min-w-0 rounded-md border border-[var(--color-line)] p-3 text-sm">
            <div className="min-w-0 font-semibold">
              Responsible: <PersonName membershipId={row.responsible_membership_id} />
            </div>
            <div className="mt-1 text-xs text-[var(--color-mute)]">{enumLabel(row.coverage_status)} · calendar {enumLabel(row.calendar_projection_status)} · v{row.reassignment_version}</div>
          </div>
        ))}
        {enabled && docket.deadline_coverages.length ? (
          <form
            className="grid min-w-0 gap-2"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              setSubmitted(true);
              if (!canSubmit) return;
              mutation.mutate();
            }}
          >
            <Field label="Currently responsible" htmlFor="coverage-from"><PersonPicker id="coverage-from" value={fromMembershipId} onChange={setFromMembershipId} /></Field>
            <Field label="Offer the work to" htmlFor="coverage-to"><PersonPicker id="coverage-to" value={toMembershipId} onChange={setToMembershipId} excludeMembershipIds={[fromMembershipId]} /></Field>
            <Field label="Transfer reason" htmlFor="coverage-reason">
              <Input
                id="coverage-reason"
                maxLength={500}
                value={reason}
                aria-invalid={showReasonError ? true : undefined}
                aria-describedby={showReasonError ? "coverage-reason-error" : undefined}
                onBlur={() => setReasonTouched(true)}
                onChange={(event) => {
                  setReason(event.target.value);
                  setReasonTouched(true);
                }}
              />
              <FieldError id="coverage-reason-error" message={showReasonError} />
            </Field>
            <Button size="sm" className="w-full sm:w-auto" type="submit" disabled={!canSubmit || mutation.isPending}>Offer covered deadlines</Button>
          </form>
        ) : <p className="text-xs text-[var(--color-mute)]">No covered deadlines are attached to this docket.</p>}
      </CardContent>
    </Card>
  );
}

type IncidentPanel = "actions" | "impact" | "notifications" | "resolution";

function IncidentCard({ docket, enabled, onChanged }: { docket: IpDocket; enabled: boolean; onChanged: () => Promise<void> }) {
  const [selectedId, setSelectedId] = useState("");
  const [showCreateIncident, setShowCreateIncident] = useState(false);
  const [panel, setPanel] = useState<IncidentPanel>("actions");
  const [severity, setSeverity] = useState<IpDeadlineIncident["severity"]>("high");
  const [scope, setScope] = useState<IpDeadlineIncident["defect_scope"]>("record_specific");
  const [summary, setSummary] = useState("");
  const [fingerprint, setFingerprint] = useState("");
  const [sourceReference, setSourceReference] = useState("");
  const [killFeatures, setKillFeatures] = useState<string[]>([]);
  const [killEvidence, setKillEvidence] = useState("");
  const [createTouched, setCreateTouched] = useState({
    summary: false,
    fingerprint: false,
    sourceReference: false,
    killEvidence: false,
  });
  const [createSubmitted, setCreateSubmitted] = useState(false);

  const [actionType, setActionType] = useState<"containment" | "corrective_task" | "filing" | "external_advice" | "prevention">("containment");
  const [actionStatus, setActionStatus] = useState<"planned" | "completed" | "not_available">("completed");
  const [actionReference, setActionReference] = useState("");
  const [actionDetails, setActionDetails] = useState("");
  const [actionEvidence, setActionEvidence] = useState("");
  const [actionTouched, setActionTouched] = useState({
    reference: false,
    details: false,
    evidence: false,
  });
  const [actionSubmitted, setActionSubmitted] = useState(false);

  const [recordType, setRecordType] = useState("trademark_application");
  const [recordReference, setRecordReference] = useState("");
  const [relationship, setRelationship] = useState("");
  const [assessment, setAssessment] = useState<"affected" | "not_affected" | "pending">("pending");
  const [scanMethod, setScanMethod] = useState("");
  const [scanEvidence, setScanEvidence] = useState("");
  const [scanComplete, setScanComplete] = useState(false);
  const [recipientType, setRecipientType] = useState<"client" | "insurer" | "regulator" | "court" | "external_counsel">("client");
  const [recipientReference, setRecipientReference] = useState("");
  const [decision, setDecision] = useState<"pending" | "notify" | "do_not_notify" | "not_applicable">("pending");
  const [rationale, setRationale] = useState("");
  const [approvalEvidence, setApprovalEvidence] = useState("");
  const [communicationReference, setCommunicationReference] = useState("");
  const [outcome, setOutcome] = useState<"verified" | "disproved">("verified");
  const [correctiveAction, setCorrectiveAction] = useState("");
  const [rootCause, setRootCause] = useState("");
  const [preventiveAction, setPreventiveAction] = useState("");
  const [resolutionEvidence, setResolutionEvidence] = useState("");
  const [releaseReason, setReleaseReason] = useState("");
  const [releaseEvidence, setReleaseEvidence] = useState("");

  const selected = showCreateIncident ? null : (
    docket.deadline_incidents.find((row) => row.id === selectedId)
      ?? docket.deadline_incidents.find((row) => !["verified", "disproved"].includes(row.status))
      ?? docket.deadline_incidents[0]
      ?? null
  );
  const activeSelectedId = selected?.id ?? "";
  const terminal = selected ? ["verified", "disproved"].includes(selected.status) : false;
  const refresh = async () => { await onChanged(); };

  // Reset all incident-specific draft states whenever the selected incident changes
  // so unsaved text from one incident can never bleed into another (BUG-019).
  useEffect(() => {
    setActionType("containment");
    setActionStatus("completed");
    setActionReference("");
    setActionDetails("");
    setActionEvidence("");
    setActionTouched({ reference: false, details: false, evidence: false });
    setActionSubmitted(false);
    setRecordType("trademark_application");
    setRecordReference("");
    setRelationship("");
    setAssessment("pending");
    setScanMethod("");
    setScanEvidence("");
    setScanComplete(false);
    setRecipientType("client");
    setRecipientReference("");
    setDecision("pending");
    setRationale("");
    setApprovalEvidence("");
    setCommunicationReference("");
    setOutcome("verified");
    setCorrectiveAction("");
    setRootCause("");
    setPreventiveAction("");
    setResolutionEvidence("");
    setReleaseReason("");
    setReleaseEvidence("");
  }, [activeSelectedId]);

  const summaryError = meaningfulTextError(summary, "Incident summary", { required: true, minLength: 5, maxLength: 2000 });
  const fingerprintError = evidenceReferenceError(fingerprint, "Defect fingerprint", { required: true, minLength: 3, maxLength: 255 });
  const sourceRefError = evidenceReferenceError(sourceReference, "Source evidence reference", { required: true, minLength: 3, maxLength: 500 });
  const killFeaturesError = scope === "platform_wide" && !killFeatures.length
    ? "Select at least one automation to stop for a platform-wide incident."
    : null;
  const killEvidenceError = scope === "platform_wide"
    ? evidenceReferenceError(killEvidence, "Automation stop evidence", { required: true, minLength: 3, maxLength: 500 })
    : null;
  const createValid = !summaryError && !fingerprintError && !sourceRefError && !killFeaturesError && !killEvidenceError;

  const actionReferenceError = evidenceReferenceError(actionReference, "Action reference", { required: true, minLength: 3, maxLength: 255 });
  const actionDetailsError = meaningfulTextError(actionDetails, "Action details", { required: true, minLength: 5, maxLength: 2000 });
  const actionEvidenceError = evidenceReferenceError(actionEvidence, "Evidence reference", { required: true, minLength: 3, maxLength: 500 });
  const actionValid = !actionReferenceError && !actionDetailsError && !actionEvidenceError;

  const impactValid =
    recordReference.trim().length >= 1 &&
    relationship.trim().length >= 2 &&
    scanMethod.trim().length >= 2 &&
    scanEvidence.trim().length >= 3 &&
    !(scanComplete && assessment === "pending");

  const notifyValid =
    recipientReference.trim().length >= 1 &&
    rationale.trim().length >= 5 &&
    approvalEvidence.trim().length >= 3 &&
    (decision !== "notify" || communicationReference.trim().length >= 3);

  const resolveValid =
    correctiveAction.trim().length >= 5 &&
    rootCause.trim().length >= 5 &&
    preventiveAction.trim().length >= 5 &&
    resolutionEvidence.trim().length >= 3;

  const releaseValid = releaseReason.trim().length >= 5 && releaseEvidence.trim().length >= 3;

  const create = useMutation({
    mutationFn: () => createIpDeadlineIncident({
      docketId: docket.id,
      severity,
      summary: summary.trim(),
      defectScope: scope,
      defectFingerprint: fingerprint.trim(),
      sourceReference: sourceReference.trim(),
      killSwitchFeatures: scope === "platform_wide" ? killFeatures : [],
      killSwitchEvidenceReference: scope === "platform_wide" ? killEvidence.trim() : null,
    }),
    onSuccess: async (updated) => {
      const created = updated.deadline_incidents[0];
      setSelectedId(created?.id ?? "");
      setShowCreateIncident(false);
      setSummary(""); setFingerprint(""); setSourceReference(""); setKillEvidence(""); setKillFeatures([]);
      setCreateTouched({ summary: false, fingerprint: false, sourceReference: false, killEvidence: false });
      setCreateSubmitted(false);
      toast.success("Deadline incident opened with preserved evidence.");
      await refresh();
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not open deadline incident.")),
  });
  const action = useMutation({
    mutationFn: () => recordIpDeadlineIncidentAction({
      docketId: docket.id,
      incidentId: selected!.id,
      actionType,
      actionStatus,
      actionReference: actionReference.trim(),
      details: actionDetails.trim(),
      evidenceReference: actionEvidence.trim(),
    }),
    onSuccess: async () => {
      setActionReference("");
      setActionDetails("");
      setActionEvidence("");
      setActionTouched({ reference: false, details: false, evidence: false });
      setActionSubmitted(false);
      toast.success("Incident action recorded.");
      await refresh();
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not record incident action.")),
  });
  const scan = useMutation({
    mutationFn: () => recordIpDeadlineIncidentImpact({
      docketId: docket.id,
      incidentId: selected!.id,
      recordType: recordType.trim(),
      recordReference: recordReference.trim(),
      relationship: relationship.trim(),
      assessment,
      scanMethod: scanMethod.trim(),
      evidenceReference: scanEvidence.trim(),
      complete: scanComplete,
    }),
    onSuccess: async () => { setRecordReference(""); setRelationship(""); setScanMethod(""); setScanEvidence(""); toast.success("Impact evidence recorded."); await refresh(); },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not record impact scan.")),
  });
  const notify = useMutation({
    mutationFn: () => decideIpDeadlineIncidentNotification({
      docketId: docket.id,
      incidentId: selected!.id,
      recipientType,
      recipientReference: recipientReference.trim(),
      decision,
      rationale: rationale.trim(),
      approvalEvidenceReference: approvalEvidence.trim(),
      communicationReference: communicationReference.trim() || null,
    }),
    onSuccess: async () => { setRecipientReference(""); setRationale(""); setApprovalEvidence(""); setCommunicationReference(""); toast.success("Recipient decision recorded."); await refresh(); },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not record recipient decision.")),
  });
  const resolve = useMutation({
    mutationFn: () => resolveIpDeadlineIncident({
      docketId: docket.id,
      incidentId: selected!.id,
      outcome,
      correctiveAction: correctiveAction.trim(),
      rootCause: rootCause.trim(),
      preventiveAction: preventiveAction.trim(),
      resolutionEvidenceReference: resolutionEvidence.trim(),
    }),
    onSuccess: async () => { toast.success(`Incident ${outcome}.`); await refresh(); },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not resolve incident.")),
  });
  const release = useMutation({
    mutationFn: (row: IpDeadlineIncident["kill_switches"][number]) => releaseIpIncidentKillSwitch({
      docketId: docket.id,
      incidentId: selected!.id,
      featureId: row.feature_id,
      expectedVersion: row.version,
      releaseReason: releaseReason.trim(),
      releaseEvidenceReference: releaseEvidence.trim(),
    }),
    onSuccess: async () => { setReleaseReason(""); setReleaseEvidence(""); toast.success("Automation stop released."); await refresh(); },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not release automation stop.")),
  });

  const selectClass = "h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm";
  const showSummaryError = (createTouched.summary || createSubmitted) ? summaryError : null;
  const showFingerprintError = (createTouched.fingerprint || createSubmitted) ? fingerprintError : null;
  const showSourceRefError = (createTouched.sourceReference || createSubmitted) ? sourceRefError : null;
  const showKillEvidenceError = (createTouched.killEvidence || createSubmitted) ? killEvidenceError : null;
  const showActionReferenceError = (actionTouched.reference || actionSubmitted) ? actionReferenceError : null;
  const showActionDetailsError = (actionTouched.details || actionSubmitted) ? actionDetailsError : null;
  const showActionEvidenceError = (actionTouched.evidence || actionSubmitted) ? actionEvidenceError : null;

  return (
    <Card className="min-w-0 xl:col-span-2" data-testid="ip-incident-workspace">
      <CardHeader><CardTitle as="h3">Deadline incident review</CardTitle></CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-4">
        {docket.deadline_incidents.length ? (
          <>
            <Field label="Incident" htmlFor="incident-select">
              <select
                id="incident-select"
                className={selectClass}
                value={selected?.id ?? ""}
                onChange={(event) => { setShowCreateIncident(false); setSelectedId(event.target.value); }}
              >
                {docket.deadline_incidents.map((row) => <option key={row.id} value={row.id}>{row.severity.toUpperCase()} · {enumLabel(row.status)} · {row.summary}</option>)}
              </select>
            </Field>
            <ul
              className="flex min-w-0 flex-col gap-2"
              aria-label="Saved deadline incidents"
              data-testid="ip-incident-list"
            >
              {docket.deadline_incidents.map((row) => {
                const isSelected = !showCreateIncident && selected?.id === row.id;
                return (
                  <li key={row.id} className="min-w-0">
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      data-testid={`ip-incident-item-${row.id}`}
                      onClick={() => {
                        setShowCreateIncident(false);
                        setSelectedId(row.id);
                      }}
                      className={`flex w-full min-w-0 flex-col gap-1.5 rounded-md border p-3 text-left transition-colors ${
                        isSelected
                          ? "border-[var(--color-brand-500)] bg-[var(--color-brand-50)]"
                          : "border-[var(--color-line)] bg-white hover:bg-[var(--color-bg-2)]"
                      }`}
                    >
                      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0 break-words text-sm font-semibold">{row.summary}</span>
                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          <Badge tone={row.severity === "critical" || row.severity === "high" ? "warning" : "neutral"}>
                            {enumLabel(row.severity)}
                          </Badge>
                          <Badge tone={row.status === "verified" ? "success" : row.status === "disproved" ? "neutral" : "brand"}>
                            {enumLabel(row.status)}
                          </Badge>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--color-mute)]">
                        <span>Created {formatLegalDate(row.created_at)}</span>
                        <span>{row.actions.length} {row.actions.length === 1 ? "action" : "actions"}</span>
                        <span>{enumLabel(row.defect_scope)}</span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}

        {selected ? (
          <div className="flex min-w-0 flex-col gap-4" data-testid="ip-incident-detail">
            <div className="min-w-0 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3 text-sm">
              <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <h4 className="break-words font-semibold">{selected.summary}</h4>
                  <p className="mt-1 text-xs text-[var(--color-mute)]">
                    Scope: {enumLabel(selected.defect_scope)} · Opened {formatLegalDateTime(selected.created_at)}
                    {selected.containment ? ` · Containment: ${selected.containment}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-1.5">
                  <Badge tone={selected.severity === "critical" || selected.severity === "high" ? "warning" : "neutral"}>
                    {enumLabel(selected.severity)}
                  </Badge>
                  <Badge tone={selected.status === "verified" ? "success" : selected.status === "disproved" ? "neutral" : "brand"}>
                    {enumLabel(selected.status)}
                  </Badge>
                </div>
              </div>
              {(selected.corrective_action || selected.root_cause || selected.preventive_action || selected.resolution_evidence_reference || selected.resolved_at || selected.verified_at) ? (
                <dl className="mt-3 grid gap-2 border-t border-[var(--color-line)] pt-3 text-xs sm:grid-cols-2" data-testid="ip-incident-resolution-details">
                  {selected.root_cause ? <div className="min-w-0"><dt className="font-semibold text-[var(--color-mute)]">Recorded root cause</dt><dd className="break-words">{selected.root_cause}</dd></div> : null}
                  {selected.corrective_action ? <div className="min-w-0"><dt className="font-semibold text-[var(--color-mute)]">Recorded corrective action</dt><dd className="break-words">{selected.corrective_action}</dd></div> : null}
                  {selected.preventive_action ? <div className="min-w-0"><dt className="font-semibold text-[var(--color-mute)]">Recorded preventive action</dt><dd className="break-words">{selected.preventive_action}</dd></div> : null}
                  {selected.resolution_evidence_reference ? <div className="min-w-0"><dt className="font-semibold text-[var(--color-mute)]">Recorded resolution evidence</dt><dd className="break-all">{selected.resolution_evidence_reference}</dd></div> : null}
                  {selected.resolved_at ? <div className="min-w-0"><dt className="font-semibold text-[var(--color-mute)]">Resolved at</dt><dd>{formatLegalDateTime(selected.resolved_at)}</dd></div> : null}
                  {selected.verified_at ? <div className="min-w-0"><dt className="font-semibold text-[var(--color-mute)]">Verified at</dt><dd>{formatLegalDateTime(selected.verified_at)}</dd></div> : null}
                </dl>
              ) : null}
            </div>

            <div className="grid min-w-0 gap-3 border-y border-[var(--color-line)] py-3 sm:grid-cols-2 lg:grid-cols-4">
              <Metric label="Status" value={enumLabel(selected.status)} icon={AlertTriangle} />
              <Metric label="Affected records" value={String(selected.impacts.length)} icon={FileCheck2} />
              <Metric label="Recipient decisions" value={String(selected.notification_decisions.length)} icon={FileCheck2} />
              <Metric label="Automation stops" value={String(selected.kill_switches.filter((row) => row.status === "active").length)} icon={AlertTriangle} />
            </div>

            <section className="min-w-0 space-y-2" aria-label="Recorded incident actions" data-testid="ip-incident-actions-list">
              <h4 className="text-sm font-semibold">Recorded actions ({selected.actions.length})</h4>
              {selected.actions.length ? (
                <ul className="space-y-2">
                  {selected.actions.map((item) => (
                    <li key={item.id} className="min-w-0 rounded-md border border-[var(--color-line)] bg-white p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">{enumLabel(item.action_type)} · {enumLabel(item.action_status)}</span>
                        <span className="text-[var(--color-mute)]">{formatLegalDateTime(item.recorded_at)}</span>
                      </div>
                      <p className="mt-1 break-words text-sm">{item.details}</p>
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[var(--color-mute)]">
                        <span className="break-all">Ref: {item.action_reference}</span>
                        <span className="break-all">Evidence: {item.evidence_reference}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-[var(--color-mute)]">No actions recorded for this incident yet.</p>
              )}
            </section>

            <section className="min-w-0 space-y-2" aria-label="Recorded affected records" data-testid="ip-incident-impacts-list">
              <h4 className="text-sm font-semibold">Recorded affected records ({selected.impacts.length})</h4>
              {selected.impacts.length ? (
                <ul className="space-y-2">
                  {selected.impacts.map((item) => (
                    <li key={item.id} className="min-w-0 rounded-md border border-[var(--color-line)] bg-white p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">{enumLabel(item.record_type)} · {enumLabel(item.assessment)}</span>
                        <span className="text-[var(--color-mute)]">{formatLegalDateTime(item.assessed_at)}</span>
                      </div>
                      <p className="mt-1 break-words">Relationship: {item.relationship} · Scan: {item.scan_method}</p>
                      <p className="mt-1 break-all text-[var(--color-mute)]">Evidence: {item.evidence_reference}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-[var(--color-mute)]">No affected records recorded for this incident yet.</p>
              )}
            </section>

            <section className="min-w-0 space-y-2" aria-label="Recorded recipient decisions" data-testid="ip-incident-notifications-list">
              <h4 className="text-sm font-semibold">Recorded recipient decisions ({selected.notification_decisions.length})</h4>
              {selected.notification_decisions.length ? (
                <ul className="space-y-2">
                  {selected.notification_decisions.map((item) => (
                    <li key={item.id} className="min-w-0 rounded-md border border-[var(--color-line)] bg-white p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">{enumLabel(item.recipient_type)} · {enumLabel(item.decision)} (v{item.decision_version})</span>
                        <span className="text-[var(--color-mute)]">{formatLegalDateTime(item.decided_at)}</span>
                      </div>
                      <p className="mt-1 break-words">{item.rationale}</p>
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[var(--color-mute)]">
                        <span className="break-all">Approval: {item.approval_evidence_reference}</span>
                        {item.communication_reference ? <span className="break-all">Comm: {item.communication_reference}</span> : null}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-[var(--color-mute)]">No recipient decisions recorded for this incident yet.</p>
              )}
            </section>

            {selected.kill_switches.length ? (
              <section className="min-w-0 space-y-2" aria-label="Recorded automation stops" data-testid="ip-incident-kill-switches-list">
                <h4 className="text-sm font-semibold">Recorded automation stops ({selected.kill_switches.length})</h4>
                <ul className="space-y-2">
                  {selected.kill_switches.map((item) => (
                    <li key={item.id} className="min-w-0 rounded-md border border-[var(--color-line)] bg-white p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">{enumLabel(item.feature_id)}</span>
                        <Badge tone={item.status === "active" ? "warning" : "success"}>{enumLabel(item.status)}</Badge>
                      </div>
                      <p className="mt-1 break-words">{item.reason}</p>
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[var(--color-mute)]">
                        <span className="break-all">Activation evidence: {item.activation_evidence_reference}</span>
                        {item.release_reason ? <span className="break-words">Released: {item.release_reason}</span> : null}
                        {item.release_evidence_reference ? <span className="break-all">Release evidence: {item.release_evidence_reference}</span> : null}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        ) : null}

        {enabled && !selected ? (
          <form
            className="grid min-w-0 gap-3 md:grid-cols-2"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              setCreateSubmitted(true);
              if (!createValid) return;
              create.mutate();
            }}
          >
            <Field label="Severity" htmlFor="incident-severity">
              <select id="incident-severity" className={selectClass} value={severity} onChange={(event) => setSeverity(event.target.value as typeof severity)}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="critical">Critical</option></select>
            </Field>
            <Field label="Defect scope" htmlFor="incident-scope">
              <select id="incident-scope" className={selectClass} value={scope} onChange={(event) => setScope(event.target.value as typeof scope)}><option value="record_specific">Record specific</option><option value="shared_rule">Shared rule</option><option value="shared_source">Shared source</option><option value="platform_wide">Platform wide</option></select>
            </Field>
            <Field label="Incident summary" htmlFor="incident-summary">
              <Textarea
                id="incident-summary"
                maxLength={2000}
                value={summary}
                aria-invalid={showSummaryError ? true : undefined}
                aria-describedby={showSummaryError ? "incident-summary-error" : undefined}
                onBlur={() => setCreateTouched((current) => ({ ...current, summary: true }))}
                onChange={(event) => {
                  setSummary(event.target.value);
                  setCreateTouched((current) => ({ ...current, summary: true }));
                }}
              />
              <FieldError id="incident-summary-error" message={showSummaryError} />
            </Field>
            <Field label="Defect fingerprint" htmlFor="incident-fingerprint">
              <Input
                id="incident-fingerprint"
                maxLength={255}
                value={fingerprint}
                aria-invalid={showFingerprintError ? true : undefined}
                aria-describedby={showFingerprintError ? "incident-fingerprint-error" : undefined}
                onBlur={() => setCreateTouched((current) => ({ ...current, fingerprint: true }))}
                onChange={(event) => {
                  setFingerprint(event.target.value);
                  setCreateTouched((current) => ({ ...current, fingerprint: true }));
                }}
              />
              <FieldError id="incident-fingerprint-error" message={showFingerprintError} />
            </Field>
            <Field label="Source evidence reference" htmlFor="incident-source-ref">
              <Input
                id="incident-source-ref"
                maxLength={500}
                value={sourceReference}
                aria-invalid={showSourceRefError ? true : undefined}
                aria-describedby={showSourceRefError ? "incident-source-ref-error" : undefined}
                onBlur={() => setCreateTouched((current) => ({ ...current, sourceReference: true }))}
                onChange={(event) => {
                  setSourceReference(event.target.value);
                  setCreateTouched((current) => ({ ...current, sourceReference: true }));
                }}
              />
              <FieldError id="incident-source-ref-error" message={showSourceRefError} />
            </Field>
            {scope === "platform_wide" ? (
              <div className="grid min-w-0 gap-2">
                <Label>Automation stops</Label>
                {["registry_sync", "deadline_automation", "notification_automation", "watch_operations"].map((feature) => (
                  <label key={feature} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={killFeatures.includes(feature)} onChange={(event) => setKillFeatures((current) => event.target.checked ? [...current, feature] : current.filter((row) => row !== feature))} />
                    {enumLabel(feature)}
                  </label>
                ))}
                <FieldError id="incident-kill-features-error" message={createSubmitted ? killFeaturesError : null} />
                <Input
                  aria-label="Automation stop evidence"
                  maxLength={500}
                  value={killEvidence}
                  aria-invalid={showKillEvidenceError ? true : undefined}
                  aria-describedby={showKillEvidenceError ? "incident-kill-evidence-error" : undefined}
                  onBlur={() => setCreateTouched((current) => ({ ...current, killEvidence: true }))}
                  onChange={(event) => {
                    setKillEvidence(event.target.value);
                    setCreateTouched((current) => ({ ...current, killEvidence: true }));
                  }}
                />
                <FieldError id="incident-kill-evidence-error" message={showKillEvidenceError} />
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2 md:col-span-2">
              <Button type="submit" disabled={!createValid || create.isPending}>Open incident</Button>
              {docket.deadline_incidents.length ? (
                <Button type="button" variant="ghost" onClick={() => setShowCreateIncident(false)}>Cancel</Button>
              ) : null}
            </div>
          </form>
        ) : null}

        {enabled && selected && !terminal ? (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="tablist" aria-label="Incident review stages">
              {(["actions", "impact", "notifications", "resolution"] as IncidentPanel[]).map((item) => <Button key={item} type="button" size="sm" variant={panel === item ? "selected" : "outline"} onClick={() => setPanel(item)}>{item === "notifications" ? "Recipients" : item[0].toUpperCase() + item.slice(1)}</Button>)}
            </div>
            {panel === "actions" ? (
              <form
                className="grid min-w-0 gap-3 md:grid-cols-2"
                noValidate
                onSubmit={(event) => {
                  event.preventDefault();
                  setActionSubmitted(true);
                  if (!actionValid) return;
                  action.mutate();
                }}
              >
                <Field label="Action" htmlFor="incident-action-type">
                  <select id="incident-action-type" className={selectClass} value={actionType} onChange={(event) => setActionType(event.target.value as typeof actionType)}><option value="containment">Containment</option><option value="corrective_task">Corrective task</option><option value="filing">Filing</option><option value="external_advice">External advice</option><option value="prevention">Prevention</option></select>
                </Field>
                <Field label="Action status" htmlFor="incident-action-status">
                  <select id="incident-action-status" className={selectClass} value={actionStatus} onChange={(event) => setActionStatus(event.target.value as typeof actionStatus)}><option value="planned">Planned</option><option value="completed">Completed</option><option value="not_available">Not available</option></select>
                </Field>
                <Field label="Action reference" htmlFor="incident-action-reference">
                  <Input
                    id="incident-action-reference"
                    maxLength={255}
                    value={actionReference}
                    aria-invalid={showActionReferenceError ? true : undefined}
                    aria-describedby={showActionReferenceError ? "incident-action-reference-error" : undefined}
                    onBlur={() => setActionTouched((current) => ({ ...current, reference: true }))}
                    onChange={(event) => {
                      setActionReference(event.target.value);
                      setActionTouched((current) => ({ ...current, reference: true }));
                    }}
                  />
                  <FieldError id="incident-action-reference-error" message={showActionReferenceError} />
                </Field>
                <Field label="Evidence reference" htmlFor="incident-action-evidence">
                  <Input
                    id="incident-action-evidence"
                    maxLength={500}
                    value={actionEvidence}
                    aria-invalid={showActionEvidenceError ? true : undefined}
                    aria-describedby={showActionEvidenceError ? "incident-action-evidence-error" : undefined}
                    onBlur={() => setActionTouched((current) => ({ ...current, evidence: true }))}
                    onChange={(event) => {
                      setActionEvidence(event.target.value);
                      setActionTouched((current) => ({ ...current, evidence: true }));
                    }}
                  />
                  <FieldError id="incident-action-evidence-error" message={showActionEvidenceError} />
                </Field>
                <Field label="Action details" htmlFor="incident-action-details">
                  <Textarea
                    id="incident-action-details"
                    maxLength={2000}
                    value={actionDetails}
                    aria-invalid={showActionDetailsError ? true : undefined}
                    aria-describedby={showActionDetailsError ? "incident-action-details-error" : undefined}
                    onBlur={() => setActionTouched((current) => ({ ...current, details: true }))}
                    onChange={(event) => {
                      setActionDetails(event.target.value);
                      setActionTouched((current) => ({ ...current, details: true }));
                    }}
                  />
                  <FieldError id="incident-action-details-error" message={showActionDetailsError} />
                </Field>
                <div className="flex items-end"><Button type="submit" disabled={!actionValid || action.isPending}>Record action</Button></div>
              </form>
            ) : null}
            {panel === "impact" ? <form className="grid min-w-0 gap-3 md:grid-cols-2" onSubmit={(event) => { event.preventDefault(); if (!impactValid) return; scan.mutate(); }}>
              <Field label="Record type"><Input value={recordType} onChange={(event) => setRecordType(event.target.value)} /></Field><Field label="Record reference"><Input value={recordReference} onChange={(event) => setRecordReference(event.target.value)} /></Field>
              <Field label="Relationship"><Input value={relationship} onChange={(event) => setRelationship(event.target.value)} /></Field><Field label="Assessment"><select className={selectClass} value={assessment} onChange={(event) => setAssessment(event.target.value as typeof assessment)}><option value="pending">Pending</option><option value="affected">Affected</option><option value="not_affected">Not affected</option></select></Field>
              <Field label="Scan method"><Input value={scanMethod} onChange={(event) => setScanMethod(event.target.value)} /></Field><Field label="Scan evidence"><Input value={scanEvidence} onChange={(event) => setScanEvidence(event.target.value)} /></Field>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={scanComplete} onChange={(event) => setScanComplete(event.target.checked)} />Complete impact scan</label><div className="flex items-end"><Button type="submit" disabled={!impactValid || scan.isPending}>Record impact</Button></div>
            </form> : null}
            {panel === "notifications" ? <form className="grid min-w-0 gap-3 md:grid-cols-2" onSubmit={(event) => { event.preventDefault(); if (!notifyValid) return; notify.mutate(); }}>
              <Field label="Recipient"><select className={selectClass} value={recipientType} onChange={(event) => setRecipientType(event.target.value as typeof recipientType)}><option value="client">Client</option><option value="insurer">Insurer</option><option value="regulator">Regulator</option><option value="court">Court</option><option value="external_counsel">External counsel</option></select></Field><Field label="Private recipient reference"><Input value={recipientReference} onChange={(event) => setRecipientReference(event.target.value)} /></Field>
              <Field label="Decision"><select className={selectClass} value={decision} onChange={(event) => setDecision(event.target.value as typeof decision)}><option value="pending">Pending</option><option value="notify">Notify</option><option value="do_not_notify">Do not notify</option><option value="not_applicable">Not applicable</option></select></Field><Field label="Approval evidence"><Input value={approvalEvidence} onChange={(event) => setApprovalEvidence(event.target.value)} /></Field>
              <Field label="Decision rationale"><Textarea value={rationale} onChange={(event) => setRationale(event.target.value)} /></Field><Field label="Communication reference"><Input value={communicationReference} onChange={(event) => setCommunicationReference(event.target.value)} /></Field>
              <div className="md:col-span-2"><Button type="submit" disabled={!notifyValid || notify.isPending}>Record recipient decision</Button></div>
            </form> : null}
            {panel === "resolution" ? <form className="grid min-w-0 gap-3 md:grid-cols-2" onSubmit={(event) => { event.preventDefault(); if (!resolveValid) return; resolve.mutate(); }}>
              <Field label="Outcome"><select className={selectClass} value={outcome} onChange={(event) => setOutcome(event.target.value as typeof outcome)}><option value="verified">Verified defect</option><option value="disproved">Disproved suspicion</option></select></Field><Field label="Resolution evidence"><Input value={resolutionEvidence} onChange={(event) => setResolutionEvidence(event.target.value)} /></Field>
              <Field label="Corrective action"><Textarea value={correctiveAction} onChange={(event) => setCorrectiveAction(event.target.value)} /></Field><Field label="Root cause"><Textarea value={rootCause} onChange={(event) => setRootCause(event.target.value)} /></Field>
              <Field label="Preventive action"><Textarea value={preventiveAction} onChange={(event) => setPreventiveAction(event.target.value)} /></Field><div className="flex items-end"><Button type="submit" disabled={!resolveValid || resolve.isPending}>Resolve incident</Button></div>
            </form> : null}
          </>
        ) : null}

        {enabled && selected?.kill_switches.some((row) => row.status === "active") ? <div className="grid min-w-0 gap-3 border-t border-[var(--color-line)] pt-3 md:grid-cols-2"><Field label="Release reason"><Textarea value={releaseReason} onChange={(event) => setReleaseReason(event.target.value)} /></Field><Field label="Release evidence"><Input value={releaseEvidence} onChange={(event) => setReleaseEvidence(event.target.value)} /></Field>{selected.kill_switches.filter((row) => row.status === "active").map((row) => <Button key={row.id} size="sm" variant="secondary" disabled={!terminal || !releaseValid || release.isPending} onClick={() => release.mutate(row)}>Release {enumLabel(row.feature_id).toLowerCase()}</Button>)}</div> : null}

        {enabled && selected ? <Button size="sm" variant="secondary" onClick={() => setShowCreateIncident(true)}>Open another incident</Button> : null}
      </CardContent>
    </Card>
  );
}

function TitleCard({ docket, enabled, onChanged }: { docket: IpDocket; enabled: boolean; onChanged: () => Promise<void> }) {
  const [party, setParty] = useState("");
  const [evidence, setEvidence] = useState("");
  const [touched, setTouched] = useState({ party: false, evidence: false });
  const [submitted, setSubmitted] = useState(false);

  const partyError = meaningfulTextError(party, "Owner / Assignee", { required: true, minLength: 2, maxLength: 255 });
  const evidenceError = evidenceReferenceError(evidence, "Evidence reference", { required: true, minLength: 3, maxLength: 500 });
  const valid = !partyError && !evidenceError;
  const showPartyError = (touched.party || submitted) ? partyError : null;
  const showEvidenceError = (touched.evidence || submitted) ? evidenceError : null;

  const mutation = useMutation({
    mutationFn: () => addIpTitleInterest(docket.id, {
      interestType: "ownership",
      partyName: party.trim(),
      effectiveFrom: TODAY,
      evidenceReference: evidence.trim(),
    }),
    onSuccess: async () => {
      toast.success("Title evidence added.");
      setParty("");
      setEvidence("");
      setTouched({ party: false, evidence: false });
      setSubmitted(false);
      await onChanged();
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not add title evidence.")),
  });
  return (
    <Card className="min-w-0" data-testid="ip-title-workspace">
      <CardHeader><CardTitle as="h3">Chain of title</CardTitle></CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">
        {docket.title_interests.map((row) => (
          <div key={row.id} className="min-w-0 rounded-md border border-[var(--color-line)] p-3 text-sm">
            <strong className="break-words">{row.party_name}</strong> · {enumLabel(row.interest_type)} from {row.effective_from}
            {row.conflict_flags_json.length ? <div className="mt-1 text-xs text-[var(--color-danger-700)]">Overlap requires review</div> : null}
          </div>
        ))}
        {enabled ? (
          <form
            className="grid min-w-0 gap-2"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              setSubmitted(true);
              if (!valid) return;
              mutation.mutate();
            }}
          >
            <Field label="Owner / assignee" htmlFor="title-party">
              <Input
                id="title-party"
                maxLength={255}
                value={party}
                aria-invalid={showPartyError ? true : undefined}
                aria-describedby={showPartyError ? "title-party-error" : undefined}
                onBlur={() => setTouched((current) => ({ ...current, party: true }))}
                onChange={(event) => {
                  setParty(event.target.value);
                  setTouched((current) => ({ ...current, party: true }));
                }}
              />
              <FieldError id="title-party-error" message={showPartyError} />
            </Field>
            <Field label="Evidence reference" htmlFor="title-evidence">
              <Input
                id="title-evidence"
                maxLength={500}
                value={evidence}
                aria-invalid={showEvidenceError ? true : undefined}
                aria-describedby={showEvidenceError ? "title-evidence-error" : undefined}
                onBlur={() => setTouched((current) => ({ ...current, evidence: true }))}
                onChange={(event) => {
                  setEvidence(event.target.value);
                  setTouched((current) => ({ ...current, evidence: true }));
                }}
              />
              <FieldError id="title-evidence-error" message={showEvidenceError} />
            </Field>
            <Button size="sm" type="submit" disabled={!valid || mutation.isPending}>Add ownership evidence</Button>
          </form>
        ) : null}
      </CardContent>
    </Card>
  );
}

function ObligationCard({ docket, enabled, onChanged }: { docket: IpDocket; enabled: boolean; onChanged: () => Promise<void> }) {
  const [title, setTitle] = useState("");
  const [ownerMembershipId, setOwnerMembershipId] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [evidence, setEvidence] = useState("");
  const [touched, setTouched] = useState({ title: false, owner: false, dueOn: false, evidence: false });
  const [submitted, setSubmitted] = useState(false);
  const [completionEvidence, setCompletionEvidence] = useState<Record<string, string>>({});
  const [completionTouched, setCompletionTouched] = useState<Record<string, boolean>>({});

  const titleError = meaningfulTextError(title, "Obligation", { required: true, minLength: 3, maxLength: 255 });
  const ownerError = !ownerMembershipId ? "Owner is required." : null;
  const dueOnError = validCalendarDateError(dueOn, "Due date");
  const evidenceError = evidenceReferenceError(evidence, "Obligation evidence", { required: true, minLength: 3, maxLength: 500 });
  const valid = !titleError && !ownerError && !dueOnError && !evidenceError;

  const showTitleError = (touched.title || submitted) ? titleError : null;
  const showOwnerError = (touched.owner || submitted) ? ownerError : null;
  const showDueOnError = (touched.dueOn || submitted) ? dueOnError : null;
  const showEvidenceError = (touched.evidence || submitted) ? evidenceError : null;

  const create = useMutation({
    mutationFn: () => addIpRelatedRightObligation(docket.id, {
      title: title.trim(),
      obligationType: "recordal",
      ownerMembershipId,
      dueOn: dueOn.trim() || null,
      evidenceReference: evidence.trim(),
    }),
    onSuccess: async () => {
      toast.success("Related-right obligation added.");
      setTitle("");
      setDueOn("");
      setEvidence("");
      setTouched({ title: false, owner: false, dueOn: false, evidence: false });
      setSubmitted(false);
      await onChanged();
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not add obligation.")),
  });
  const complete = useMutation({
    mutationFn: (obligationId: string) => completeIpRelatedRightObligation({
      docketId: docket.id,
      obligationId,
      completionEvidenceReference: (completionEvidence[obligationId] ?? "").trim(),
    }),
    onSuccess: async (_result, obligationId) => {
      toast.success("Obligation completed with evidence.");
      setCompletionEvidence((current) => ({ ...current, [obligationId]: "" }));
      setCompletionTouched((current) => ({ ...current, [obligationId]: false }));
      await onChanged();
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not complete obligation.")),
  });
  return (
    <Card className="min-w-0" data-testid="ip-obligation-workspace">
      <CardHeader><CardTitle as="h3">Related rights and obligations</CardTitle></CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">
        {docket.related_right_obligations.map((row) => {
          const completionValue = completionEvidence[row.id] ?? "";
          const completionErr = evidenceReferenceError(completionValue, "Completion evidence", {
            required: true,
            minLength: 3,
            maxLength: 500,
          });
          const showCompletionErr = completionTouched[row.id] ? completionErr : null;
          return (
            <div key={row.id} className="min-w-0 rounded-md border border-[var(--color-line)] p-3 text-sm">
              <div className="break-words font-semibold">{row.title}</div>
              <div className="mt-1 text-xs text-[var(--color-mute)]">{enumLabel(row.obligation_type)} · {enumLabel(row.status)}{row.due_on ? ` · due ${formatLegalDate(row.due_on)}` : ""}</div>
              {enabled && row.status === "open" ? (
                <div className="mt-3 flex min-w-0 flex-col gap-1">
                  <div className="flex min-w-0 w-full flex-col gap-2 sm:flex-row sm:flex-wrap">
                    <Input
                      className="min-w-0 flex-1"
                      maxLength={500}
                      aria-label={`Completion evidence for ${row.title}`}
                      aria-invalid={showCompletionErr ? true : undefined}
                      aria-describedby={showCompletionErr ? `obligation-completion-error-${row.id}` : undefined}
                      placeholder="Completion evidence reference"
                      value={completionValue}
                      onBlur={() => setCompletionTouched((current) => ({ ...current, [row.id]: true }))}
                      onChange={(event) => {
                        setCompletionEvidence((current) => ({ ...current, [row.id]: event.target.value }));
                        setCompletionTouched((current) => ({ ...current, [row.id]: true }));
                      }}
                    />
                    <Button
                      size="sm"
                      className="w-full sm:w-auto"
                      onClick={() => {
                        setCompletionTouched((current) => ({ ...current, [row.id]: true }));
                        if (completionErr) return;
                        complete.mutate(row.id);
                      }}
                      disabled={Boolean(completionErr) || complete.isPending}
                    >
                      Complete
                    </Button>
                  </div>
                  <FieldError id={`obligation-completion-error-${row.id}`} message={showCompletionErr} />
                </div>
              ) : null}
            </div>
          );
        })}
        {enabled ? (
          <form
            className="grid min-w-0 gap-2"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              setSubmitted(true);
              if (!valid) return;
              create.mutate();
            }}
          >
            <Field label="Obligation" htmlFor="obligation-title">
              <Input
                id="obligation-title"
                maxLength={255}
                value={title}
                aria-invalid={showTitleError ? true : undefined}
                aria-describedby={showTitleError ? "obligation-title-error" : undefined}
                onBlur={() => setTouched((current) => ({ ...current, title: true }))}
                onChange={(event) => {
                  setTitle(event.target.value);
                  setTouched((current) => ({ ...current, title: true }));
                }}
              />
              <FieldError id="obligation-title-error" message={showTitleError} />
            </Field>
            <Field label="Owner" htmlFor="obligation-owner">
              <PersonPicker
                id="obligation-owner"
                value={ownerMembershipId}
                errorId={showOwnerError ? "obligation-owner-error" : undefined}
                onChange={(membershipId) => {
                  setOwnerMembershipId(membershipId);
                  setTouched((current) => ({ ...current, owner: true }));
                }}
              />
              <FieldError id="obligation-owner-error" message={showOwnerError} />
            </Field>
            <Field label="Due date (optional)" htmlFor="obligation-due-on">
              <Input
                id="obligation-due-on"
                type="date"
                value={dueOn}
                aria-invalid={showDueOnError ? true : undefined}
                aria-describedby={showDueOnError ? "obligation-due-on-error" : undefined}
                onBlur={() => setTouched((current) => ({ ...current, dueOn: true }))}
                onChange={(event) => {
                  setDueOn(event.target.value);
                  setTouched((current) => ({ ...current, dueOn: true }));
                }}
              />
              <FieldError id="obligation-due-on-error" message={showDueOnError} />
            </Field>
            <Field label="Obligation evidence" htmlFor="obligation-evidence">
              <Input
                id="obligation-evidence"
                maxLength={500}
                value={evidence}
                aria-invalid={showEvidenceError ? true : undefined}
                aria-describedby={showEvidenceError ? "obligation-evidence-error" : undefined}
                onBlur={() => setTouched((current) => ({ ...current, evidence: true }))}
                onChange={(event) => {
                  setEvidence(event.target.value);
                  setTouched((current) => ({ ...current, evidence: true }));
                }}
              />
              <FieldError id="obligation-evidence-error" message={showEvidenceError} />
            </Field>
            <Button size="sm" className="w-full sm:w-auto" type="submit" disabled={!valid || create.isPending}>Add recordal obligation</Button>
          </form>
        ) : null}
      </CardContent>
    </Card>
  );
}

function CostAmount({ row }: { row: IpDocket["cost_items"][number] }) {
  // A withheld rate must read as withheld. Rendering 0.00 would be a lie the
  // reader has no way to detect.
  if (row.amount_withheld) {
    return (
      <span className="text-[var(--color-mute)]">
        Amount withheld — requires fee-management access
      </span>
    );
  }
  const original = `${row.currency} ${((row.amount_minor ?? 0) / 100).toFixed(2)}`;
  if (row.base_amount_minor === null || row.base_currency === null) {
    return <span className="tabular-nums">{original}</span>;
  }
  return (
    <span className="tabular-nums">
      {original}
      <span className="text-[var(--color-mute)]">
        {" "}
        → {row.base_currency} {(row.base_amount_minor / 100).toFixed(2)}
        {row.fx_rate ? ` at ${row.fx_rate}` : null}
        {row.fx_rate_source ? ` (${row.fx_rate_source})` : null}
      </span>
    </span>
  );
}

function currencyOptionsFor(current: string): string[] {
  const normalized = current.trim().toUpperCase();
  if (normalized && !COMMON_ISO_CURRENCIES.includes(normalized as (typeof COMMON_ISO_CURRENCIES)[number])) {
    return [normalized, ...COMMON_ISO_CURRENCIES];
  }
  return [...COMMON_ISO_CURRENCIES];
}

function CostCorrectionEditor({
  docket,
  row,
  onChanged,
}: {
  docket: IpDocket;
  row: IpDocket["cost_items"][number];
  onChanged: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<"void" | "supersede">("supersede");
  const [reason, setReason] = useState("");
  const [correctionEvidence, setCorrectionEvidence] = useState("");
  const [description, setDescription] = useState(row.description);
  const [amount, setAmount] = useState(
    row.amount_minor === null ? "" : (row.amount_minor / 100).toFixed(2),
  );
  const [replacementEvidence, setReplacementEvidence] = useState(row.evidence_reference);
  const [category, setCategory] = useState(row.category as "official_fee" | "professional_fee" | "associate_fee" | "disbursement" | "other");
  const [currency, setCurrency] = useState(row.currency);
  const [billable, setBillable] = useState(row.billable);
  const [costNature, setCostNature] = useState<"actual" | "estimate">(row.cost_nature);
  const [rateConfidential, setRateConfidential] = useState(row.rate_confidential);
  const [billingLinkType, setBillingLinkType] = useState<"" | "invoice" | "invoice_line_item" | "time_entry">(
    row.billing_link_type ?? "",
  );
  const [billingLinkId, setBillingLinkId] = useState(row.billing_link_id ?? "");
  const [converted, setConverted] = useState(row.fx_rate !== null);
  const [fxRate, setFxRate] = useState(row.fx_rate ?? "");
  const [fxRateSource, setFxRateSource] = useState(row.fx_rate_source ?? "");
  const [fxConvertedAt, setFxConvertedAt] = useState(row.fx_converted_at?.slice(0, 10) ?? "");
  const [baseAmount, setBaseAmount] = useState(
    row.base_amount_minor === null ? "" : (row.base_amount_minor / 100).toFixed(2),
  );
  const [baseCurrency, setBaseCurrency] = useState(row.base_currency ?? "INR");
  const [submitted, setSubmitted] = useState(false);
  const [touched, setTouched] = useState({
    reason: false,
    correctionEvidence: false,
    description: false,
    amount: false,
    currency: false,
    replacementEvidence: false,
    baseAmount: false,
    baseCurrency: false,
    fxRate: false,
    fxRateSource: false,
    fxConvertedAt: false,
  });
  const hasBillingOwner = Boolean(docket.matter_id);
  const canLinkBilling = hasBillingOwner && billable && costNature === "actual";

  const normalizedCurrency = currency.trim().toUpperCase();
  const normalizedBaseCurrency = baseCurrency.trim().toUpperCase();

  const reasonError = meaningfulTextError(reason, "Correction reason", { required: true, minLength: 3, maxLength: 1000 });
  const correctionEvidenceError = evidenceReferenceError(correctionEvidence, "Correction evidence reference", { required: true, minLength: 3, maxLength: 500 });
  const descriptionError = action === "supersede"
    ? meaningfulTextError(description, "Corrected description", { required: true, minLength: 3, maxLength: 500 })
    : null;
  const amountError = action === "supersede"
    ? positiveDecimalAmountError(amount, "Corrected amount", { required: true, maxDecimals: 2 })
    : null;
  const currencyError = action === "supersede"
    ? isoCurrencyCodeError(normalizedCurrency, "Corrected currency")
    : null;
  const replacementEvidenceError = action === "supersede"
    ? evidenceReferenceError(replacementEvidence, "Replacement evidence reference", { required: true, minLength: 3, maxLength: 500 })
    : null;
  const baseAmountError = action === "supersede" && converted
    ? positiveDecimalAmountError(baseAmount, "Corrected converted amount", { required: true, maxDecimals: 2 })
    : null;
  const baseCurrencyError = action === "supersede" && converted
    ? (isoCurrencyCodeError(normalizedBaseCurrency, "Corrected converted currency") ??
      (normalizedBaseCurrency === normalizedCurrency
        ? "Converted currency must differ from original currency."
        : null))
    : null;
  const fxRateError = action === "supersede" && converted
    ? positiveDecimalAmountError(fxRate, "Corrected exchange rate", { required: true })
    : null;
  const fxRateSourceError = action === "supersede" && converted
    ? meaningfulTextError(fxRateSource, "Corrected rate source", { required: true, minLength: 2, maxLength: 120 })
    : null;
  const fxConvertedAtError = action === "supersede" && converted
    ? validCalendarDateError(fxConvertedAt, "Corrected conversion date", { required: true })
    : null;

  const billingLinkIncomplete = action === "supersede" && canLinkBilling && Boolean(billingLinkType) !== Boolean(billingLinkId);
  const formValid =
    !reasonError &&
    !correctionEvidenceError &&
    !descriptionError &&
    !amountError &&
    !currencyError &&
    !replacementEvidenceError &&
    !baseAmountError &&
    !baseCurrencyError &&
    !fxRateError &&
    !fxRateSourceError &&
    !fxConvertedAtError &&
    !billingLinkIncomplete;

  const correction = useMutation({
    mutationFn: () => correctIpCostItem(docket.id, row.id, {
      action,
      reason: reason.trim(),
      correctionEvidenceReference: correctionEvidence.trim(),
      replacement: action === "supersede"
        ? {
            category,
            description: description.trim(),
            amountMinor: Math.round(Number(amount.trim()) * 100),
            currency: normalizedCurrency,
            evidenceReference: replacementEvidence.trim(),
            billingLinkType: canLinkBilling ? billingLinkType || null : null,
            billingLinkId: canLinkBilling ? billingLinkId || null : null,
            billable: hasBillingOwner ? billable : false,
            costNature,
            rateConfidential,
            fxRate: converted ? fxRate.trim() : null,
            fxRateSource: converted ? fxRateSource.trim() : null,
            fxConvertedAt: converted ? safeDateIso(fxConvertedAt) : null,
            baseAmountMinor: converted ? Math.round(Number(baseAmount.trim()) * 100) : null,
            baseCurrency: converted ? normalizedBaseCurrency : null,
          }
        : null,
    }),
    onSuccess: async () => {
      toast.success(action === "void"
        ? "Cost evidence voided; the original history is retained."
        : "Replacement cost evidence appended; the original is retained as superseded.");
      setOpen(false);
      setSubmitted(false);
      await onChanged();
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not correct cost evidence.")),
  });

  if (!open) {
    return (
      <Button size="sm" type="button" variant="secondary" onClick={() => setOpen(true)}>
        Correct or void
      </Button>
    );
  }

  const showReasonError = (touched.reason || submitted) ? reasonError : null;
  const showCorrectionEvidenceError = (touched.correctionEvidence || submitted) ? correctionEvidenceError : null;
  const showDescriptionError = (touched.description || submitted) ? descriptionError : null;
  const showAmountError = (touched.amount || submitted) ? amountError : null;
  const showCurrencyError = (touched.currency || submitted) ? currencyError : null;
  const showReplacementEvidenceError = (touched.replacementEvidence || submitted) ? replacementEvidenceError : null;
  const showBaseAmountError = (touched.baseAmount || submitted) ? baseAmountError : null;
  const showBaseCurrencyError = baseCurrencyError;
  const showFxRateError = (touched.fxRate || submitted) ? fxRateError : null;
  const showFxRateSourceError = (touched.fxRateSource || submitted) ? fxRateSourceError : null;
  const showFxConvertedAtError = (touched.fxConvertedAt || submitted) ? fxConvertedAtError : null;
  const idPrefix = `ip-cost-correction-${row.id}`;

  return (
    <form
      className="mt-3 grid min-w-0 gap-2 rounded-md border border-[var(--color-line)] p-3"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setSubmitted(true);
        if (!formValid) return;
        correction.mutate();
      }}
    >
      <p className="text-xs text-[var(--color-mute)]">
        The original cost and evidence never change. A supersession appends a complete,
        independently editable replacement; every carried value is shown below rather
        than copied silently. A void keeps only the historical row. Inactive rows are
        excluded from reconciliation counts and cost totals.
      </p>
      <Field label="Correction action" htmlFor={`${idPrefix}-action`}>
        <select
          id={`${idPrefix}-action`}
          className="h-10 min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
          value={action}
          onChange={(event) => setAction(event.target.value as typeof action)}
        >
          <option value="supersede">Supersede with corrected evidence</option>
          <option value="void">Void without replacement</option>
        </select>
      </Field>
      <Field label="Correction reason" htmlFor={`${idPrefix}-reason`}>
        <Textarea
          id={`${idPrefix}-reason`}
          maxLength={1000}
          value={reason}
          aria-invalid={showReasonError ? true : undefined}
          aria-describedby={showReasonError ? `${idPrefix}-reason-error` : undefined}
          onBlur={() => setTouched((current) => ({ ...current, reason: true }))}
          onChange={(event) => {
            setReason(event.target.value);
            setTouched((current) => ({ ...current, reason: true }));
          }}
        />
        <FieldError id={`${idPrefix}-reason-error`} message={showReasonError} />
      </Field>
      <Field label="Correction evidence reference" htmlFor={`${idPrefix}-evidence`}>
        <Input
          id={`${idPrefix}-evidence`}
          maxLength={500}
          value={correctionEvidence}
          aria-invalid={showCorrectionEvidenceError ? true : undefined}
          aria-describedby={showCorrectionEvidenceError ? `${idPrefix}-evidence-error` : undefined}
          onBlur={() => setTouched((current) => ({ ...current, correctionEvidence: true }))}
          onChange={(event) => {
            setCorrectionEvidence(event.target.value);
            setTouched((current) => ({ ...current, correctionEvidence: true }));
          }}
        />
        <FieldError id={`${idPrefix}-evidence-error`} message={showCorrectionEvidenceError} />
      </Field>
      {action === "supersede" ? (
        <div className="grid min-w-0 gap-2">
          <Field label="Corrected category" htmlFor={`${idPrefix}-category`}>
            <select
              id={`${idPrefix}-category`}
              className="h-10 min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
              value={category}
              onChange={(event) => setCategory(event.target.value as typeof category)}
            >
              <option value="official_fee">Official fee</option>
              <option value="professional_fee">Professional fee</option>
              <option value="associate_fee">Associate fee</option>
              <option value="disbursement">Disbursement</option>
              <option value="other">Other</option>
            </select>
          </Field>
          <Field label="Corrected description" htmlFor={`${idPrefix}-description`}>
            <Input
              id={`${idPrefix}-description`}
              maxLength={500}
              value={description}
              aria-invalid={showDescriptionError ? true : undefined}
              aria-describedby={showDescriptionError ? `${idPrefix}-description-error` : undefined}
              onBlur={() => setTouched((current) => ({ ...current, description: true }))}
              onChange={(event) => {
                setDescription(event.target.value);
                setTouched((current) => ({ ...current, description: true }));
              }}
            />
            <FieldError id={`${idPrefix}-description-error`} message={showDescriptionError} />
          </Field>
          <Field label={`Corrected amount (${normalizedCurrency || currency})`} htmlFor={`${idPrefix}-amount`}>
            <Input
              id={`${idPrefix}-amount`}
              type="text"
              inputMode="decimal"
              maxLength={24}
              value={amount}
              aria-invalid={showAmountError ? true : undefined}
              aria-describedby={showAmountError ? `${idPrefix}-amount-error` : undefined}
              onBlur={() => setTouched((current) => ({ ...current, amount: true }))}
              onChange={(event) => {
                setAmount(event.target.value);
                setTouched((current) => ({ ...current, amount: true }));
              }}
            />
            <FieldError id={`${idPrefix}-amount-error`} message={showAmountError} />
          </Field>
          <Field label="Corrected currency" htmlFor={`${idPrefix}-currency`}>
            <select
              id={`${idPrefix}-currency`}
              className="h-10 min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
              value={normalizedCurrency}
              aria-invalid={showCurrencyError ? true : undefined}
              aria-describedby={showCurrencyError ? `${idPrefix}-currency-error` : undefined}
              onChange={(event) => {
                setCurrency(event.target.value.toUpperCase());
                setTouched((current) => ({ ...current, currency: true }));
              }}
            >
              {currencyOptionsFor(normalizedCurrency).map((code) => (
                <option key={code} value={code}>{code}</option>
              ))}
            </select>
            <FieldError id={`${idPrefix}-currency-error`} message={showCurrencyError} />
          </Field>
          <Field label="Replacement evidence reference" htmlFor={`${idPrefix}-replacement-evidence`}>
            <Input
              id={`${idPrefix}-replacement-evidence`}
              maxLength={500}
              value={replacementEvidence}
              aria-invalid={showReplacementEvidenceError ? true : undefined}
              aria-describedby={showReplacementEvidenceError ? `${idPrefix}-replacement-evidence-error` : undefined}
              onBlur={() => setTouched((current) => ({ ...current, replacementEvidence: true }))}
              onChange={(event) => {
                setReplacementEvidence(event.target.value);
                setTouched((current) => ({ ...current, replacementEvidence: true }));
              }}
            />
            <FieldError id={`${idPrefix}-replacement-evidence-error`} message={showReplacementEvidenceError} />
          </Field>
          <Field label="Corrected cost nature" htmlFor={`${idPrefix}-cost-nature`}>
            <select
              id={`${idPrefix}-cost-nature`}
              className="h-10 min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
              value={costNature}
              onChange={(event) => setCostNature(event.target.value as typeof costNature)}
            >
              <option value="actual">Actual expense incurred</option>
              <option value="estimate">Provider estimate or quote</option>
            </select>
          </Field>
          {hasBillingOwner ? (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={billable} onChange={(event) => setBillable(event.target.checked)} />
              Corrected cost is billable
            </label>
          ) : (
            <p className="text-xs text-[var(--color-mute)]">
              This docket has no Matter, so the replacement remains explicitly nonbillable.
            </p>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={rateConfidential} onChange={(event) => setRateConfidential(event.target.checked)} />
            Corrected rate is confidential
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={converted} onChange={(event) => setConverted(event.target.checked)} />
            Replacement includes an exchange conversion
          </label>
          {converted ? (
            <div className="grid min-w-0 gap-2 rounded-md border border-[var(--color-line)] p-3">
              <Field label="Corrected converted amount" htmlFor={`${idPrefix}-base-amount`}>
                <Input
                  id={`${idPrefix}-base-amount`}
                  type="text"
                  inputMode="decimal"
                  maxLength={24}
                  value={baseAmount}
                  aria-invalid={showBaseAmountError ? true : undefined}
                  aria-describedby={showBaseAmountError ? `${idPrefix}-base-amount-error` : undefined}
                  onBlur={() => setTouched((current) => ({ ...current, baseAmount: true }))}
                  onChange={(event) => {
                    setBaseAmount(event.target.value);
                    setTouched((current) => ({ ...current, baseAmount: true }));
                  }}
                />
                <FieldError id={`${idPrefix}-base-amount-error`} message={showBaseAmountError} />
              </Field>
              <Field label="Corrected converted currency" htmlFor={`${idPrefix}-base-currency`}>
                <select
                  id={`${idPrefix}-base-currency`}
                  className="h-10 min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                  value={normalizedBaseCurrency}
                  aria-invalid={showBaseCurrencyError ? true : undefined}
                  aria-describedby={showBaseCurrencyError ? `${idPrefix}-base-currency-error` : undefined}
                  onChange={(event) => {
                    setBaseCurrency(event.target.value.toUpperCase());
                    setTouched((current) => ({ ...current, baseCurrency: true }));
                  }}
                >
                  {currencyOptionsFor(normalizedBaseCurrency).map((code) => (
                    <option key={code} value={code}>{code}</option>
                  ))}
                </select>
                <FieldError id={`${idPrefix}-base-currency-error`} message={showBaseCurrencyError} />
              </Field>
              <Field label="Corrected exchange rate" htmlFor={`${idPrefix}-fx-rate`}>
                <Input
                  id={`${idPrefix}-fx-rate`}
                  type="text"
                  inputMode="decimal"
                  maxLength={24}
                  value={fxRate}
                  aria-invalid={showFxRateError ? true : undefined}
                  aria-describedby={showFxRateError ? `${idPrefix}-fx-rate-error` : undefined}
                  onBlur={() => setTouched((current) => ({ ...current, fxRate: true }))}
                  onChange={(event) => {
                    setFxRate(event.target.value);
                    setTouched((current) => ({ ...current, fxRate: true }));
                  }}
                />
                <FieldError id={`${idPrefix}-fx-rate-error`} message={showFxRateError} />
              </Field>
              <Field label="Corrected rate source" htmlFor={`${idPrefix}-fx-source`}>
                <Input
                  id={`${idPrefix}-fx-source`}
                  maxLength={120}
                  value={fxRateSource}
                  aria-invalid={showFxRateSourceError ? true : undefined}
                  aria-describedby={showFxRateSourceError ? `${idPrefix}-fx-source-error` : undefined}
                  onBlur={() => setTouched((current) => ({ ...current, fxRateSource: true }))}
                  onChange={(event) => {
                    setFxRateSource(event.target.value);
                    setTouched((current) => ({ ...current, fxRateSource: true }));
                  }}
                />
                <FieldError id={`${idPrefix}-fx-source-error`} message={showFxRateSourceError} />
              </Field>
              <Field label="Corrected conversion date" htmlFor={`${idPrefix}-fx-date`}>
                <Input
                  id={`${idPrefix}-fx-date`}
                  type="date"
                  value={fxConvertedAt}
                  aria-invalid={showFxConvertedAtError ? true : undefined}
                  aria-describedby={showFxConvertedAtError ? `${idPrefix}-fx-date-error` : undefined}
                  onBlur={() => setTouched((current) => ({ ...current, fxConvertedAt: true }))}
                  onChange={(event) => {
                    setFxConvertedAt(event.target.value);
                    setTouched((current) => ({ ...current, fxConvertedAt: true }));
                  }}
                />
                <FieldError id={`${idPrefix}-fx-date-error`} message={showFxConvertedAtError} />
              </Field>
            </div>
          ) : null}
          {canLinkBilling ? (
            <>
              <Field label="Corrected matter billing link type" htmlFor={`${idPrefix}-billing-type`}>
                <select
                  id={`${idPrefix}-billing-type`}
                  className="h-10 min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                  value={billingLinkType}
                  onChange={(event) => { setBillingLinkType(event.target.value as typeof billingLinkType); setBillingLinkId(""); }}
                >
                  <option value="">No billing link</option>
                  <option value="invoice">Invoice</option>
                  <option value="invoice_line_item">Invoice line item</option>
                  <option value="time_entry">Time entry</option>
                </select>
              </Field>
              {billingLinkType && docket.matter_id ? (
                <IpBillingRecordSelect
                  id={`ip-cost-correction-billing-record-${row.id}`}
                  label="Corrected matter billing record"
                  matterId={docket.matter_id}
                  linkType={billingLinkType}
                  value={billingLinkId}
                  onChange={setBillingLinkId}
                />
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button
          size="sm"
          type="submit"
          disabled={!formValid || correction.isPending}
        >
          {action === "void" ? "Void cost evidence" : "Append corrected cost"}
        </Button>
        <Button size="sm" type="button" variant="secondary" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function CostCard({ docket, enabled, onChanged }: { docket: IpDocket; enabled: boolean; onChanged: () => Promise<void> }) {
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [evidence, setEvidence] = useState("");
  const [billingLinkType, setBillingLinkType] = useState<"" | "invoice" | "invoice_line_item" | "time_entry">("");
  const [billingLinkId, setBillingLinkId] = useState("");
  const [costNature, setCostNature] = useState<"actual" | "estimate">("actual");
  const [rateConfidential, setRateConfidential] = useState(false);
  const [converted, setConverted] = useState(false);
  const [currency, setCurrency] = useState("INR");
  const [fxRate, setFxRate] = useState("");
  const [fxRateSource, setFxRateSource] = useState("");
  const [fxConvertedAt, setFxConvertedAt] = useState("");
  const [baseAmount, setBaseAmount] = useState("");
  const [baseCurrency, setBaseCurrency] = useState("INR");
  const [category, setCategory] = useState<IpCostCategory>("official_fee");
  const [submitted, setSubmitted] = useState(false);
  const [touched, setTouched] = useState({
    description: false,
    amount: false,
    evidence: false,
    currency: false,
    baseAmount: false,
    baseCurrency: false,
    fxRate: false,
    fxRateSource: false,
    fxConvertedAt: false,
  });

  // UJ-52-EXC-01: with no billing Matter the cost is still recorded, but only
  // as nonbillable evidence. The billing decision is deferred, not the fee.
  const hasBillingOwner = Boolean(docket.matter_id);
  // An estimate and a nonbillable cost have nothing in the ledger to point at.
  const canLinkBilling = hasBillingOwner && costNature === "actual";

  const normalizedCurrency = currency.trim().toUpperCase();
  const normalizedBaseCurrency = baseCurrency.trim().toUpperCase();

  const descriptionError = meaningfulTextError(description, "Description", { required: true, minLength: 3, maxLength: 500 });
  const amountError = positiveDecimalAmountError(amount, "Amount", { required: true, maxDecimals: 2 });
  const evidenceError = evidenceReferenceError(evidence, "Evidence reference", { required: true, minLength: 3, maxLength: 500 });
  const currencyError = isoCurrencyCodeError(normalizedCurrency, "Original currency");
  const baseAmountError = converted
    ? positiveDecimalAmountError(baseAmount, "Converted amount", { required: true, maxDecimals: 2 })
    : null;
  const baseCurrencyError = converted
    ? (isoCurrencyCodeError(normalizedBaseCurrency, "Converted currency") ??
      (normalizedBaseCurrency === normalizedCurrency
        ? "Converted currency must differ from original currency."
        : null))
    : null;
  const fxRateError = converted
    ? positiveDecimalAmountError(fxRate, "Exchange rate", { required: true })
    : null;
  const fxRateSourceError = converted
    ? meaningfulTextError(fxRateSource, "Rate source", { required: true, minLength: 2, maxLength: 120 })
    : null;
  const fxConvertedAtError = converted
    ? validCalendarDateError(fxConvertedAt, "Conversion date", { required: true })
    : null;

  const billingLinkIncomplete = canLinkBilling && Boolean(billingLinkType) !== Boolean(billingLinkId);
  const formValid =
    !descriptionError &&
    !amountError &&
    !evidenceError &&
    !currencyError &&
    !baseAmountError &&
    !baseCurrencyError &&
    !fxRateError &&
    !fxRateSourceError &&
    !fxConvertedAtError &&
    !billingLinkIncomplete;

  const resetForm = () => {
    setDescription(""); setAmount(""); setEvidence(""); setBillingLinkId("");
    setFxRate(""); setFxRateSource(""); setFxConvertedAt(""); setBaseAmount("");
    setConverted(false); setCurrency("INR"); setBaseCurrency("INR");
    setRateConfidential(false); setCategory("official_fee");
    setSubmitted(false);
    setTouched({
      description: false,
      amount: false,
      evidence: false,
      currency: false,
      baseAmount: false,
      baseCurrency: false,
      fxRate: false,
      fxRateSource: false,
      fxConvertedAt: false,
    });
  };

  const mutation = useMutation({
    mutationFn: () => addIpCostItem(docket.id, {
      category,
      description: description.trim(),
      amountMinor: Math.round(Number(amount.trim()) * 100),
      currency: normalizedCurrency,
      evidenceReference: evidence.trim(),
      billingLinkType: canLinkBilling ? billingLinkType || null : null,
      billingLinkId: canLinkBilling ? billingLinkId || null : null,
      billable: hasBillingOwner,
      costNature,
      rateConfidential,
      fxRate: converted ? fxRate.trim() : null,
      fxRateSource: converted ? fxRateSource.trim() : null,
      fxConvertedAt: converted ? safeDateIso(fxConvertedAt) : null,
      baseAmountMinor: converted ? Math.round(Number(baseAmount.trim()) * 100) : null,
      baseCurrency: converted ? normalizedBaseCurrency : null,
    }),
    onSuccess: async () => {
      toast.success("Immutable cost evidence added.");
      resetForm();
      await onChanged();
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not add cost evidence.")),
  });
  const reconcile = useMutation({
    mutationFn: () => reconcileIpCosts(docket.id),
    onSuccess: async (report) => {
      toast.success(hasBillingOwner
        ? `Reconciled: ${report.matched_count} matched, ${report.mismatch_count} mismatched.`
        : `Verified: ${report.nonbillable_count} nonbillable cost item(s); no billing effect.`);
      await onChanged();
    },
    onError: (error) => toast.error(apiErrorMessage(error, "Could not reconcile IP costs.")),
  });

  const showDescriptionError = (touched.description || submitted) ? descriptionError : null;
  const showAmountError = (touched.amount || submitted) ? amountError : null;
  const showEvidenceError = (touched.evidence || submitted) ? evidenceError : null;
  const showCurrencyError = (touched.currency || submitted) ? currencyError : null;
  const showBaseAmountError = (touched.baseAmount || submitted) ? baseAmountError : null;
  const showBaseCurrencyError = baseCurrencyError;
  const showFxRateError = (touched.fxRate || submitted) ? fxRateError : null;
  const showFxRateSourceError = (touched.fxRateSource || submitted) ? fxRateSourceError : null;
  const showFxConvertedAtError = (touched.fxConvertedAt || submitted) ? fxConvertedAtError : null;

  return (
    <Card className="min-w-0" data-testid="ip-cost-workspace">
      <CardHeader><CardTitle as="h3">IP cost evidence</CardTitle></CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">
        {docket.cost_items.map((row) => (
          <div
            key={row.id}
            className="min-w-0 rounded-md border border-[var(--color-line)] p-3 text-sm"
            data-testid={`ip-cost-item-${row.id}`}
          >
            <strong className="break-words">{row.description}</strong>{" "}
            <CostAmount row={row} />
            <div className="mt-1 text-xs text-[var(--color-mute)]">
              {codeLabel(row.reconciliation_status, IP_COST_STATUS_LABELS)}
              {row.cost_nature === "estimate" ? " · Provider estimate" : null}
              {row.rate_confidential ? " · Confidential rate" : null}
              {row.lineage_status === "voided" ? " · Voided — excluded from totals" : null}
              {row.lineage_status === "superseded" ? " · Superseded — excluded from totals" : null}
              {row.corrects_cost_item_id ? ` · Corrects ${row.corrects_cost_item_id}` : null}
            </div>
            <div className="mt-1 break-words text-xs text-[var(--color-mute)]">
              Evidence: {row.evidence_reference}
            </div>
            {row.correction_reason ? (
              <div className="mt-1 break-words text-xs text-[var(--color-mute)]">
                Correction: {row.correction_reason} · Evidence: {row.correction_evidence_reference}
              </div>
            ) : null}
            {enabled && row.lineage_status === "active" ? (
              <div className="mt-2">
                <CostCorrectionEditor docket={docket} row={row} onChanged={onChanged} />
              </div>
            ) : null}
          </div>
        ))}
        {enabled ? (
          <form
            className="grid min-w-0 gap-2"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              setSubmitted(true);
              if (!formValid) return;
              mutation.mutate();
            }}
          >
            {!hasBillingOwner ? (
              <p className="text-xs text-[var(--color-mute)]">
                This record has no Matter billing owner, so the cost is captured as
                nonbillable evidence. Link the record to a Matter to bill it; Matter
                billing remains the only accounting owner either way. Capture and
                status verification cannot create an invoice, invoice line, payment
                attempt, or collection.
              </p>
            ) : null}
            <Field label="Category" htmlFor="ip-cost-category">
              <select id="ip-cost-category" className="h-10 min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm" value={category} onChange={(event) => setCategory(event.target.value as IpCostCategory)}>
                {COST_CATEGORIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </Field>
            <Field label="Description" htmlFor="ip-cost-description">
              <Input
                id="ip-cost-description"
                maxLength={500}
                value={description}
                aria-invalid={showDescriptionError ? true : undefined}
                aria-describedby={showDescriptionError ? "ip-cost-description-error" : undefined}
                onBlur={() => setTouched((current) => ({ ...current, description: true }))}
                onChange={(event) => {
                  setDescription(event.target.value);
                  setTouched((current) => ({ ...current, description: true }));
                }}
              />
              <FieldError id="ip-cost-description-error" message={showDescriptionError} />
            </Field>
            <Field label={`Amount (${normalizedCurrency || currency})`} htmlFor="ip-cost-amount">
              <Input
                id="ip-cost-amount"
                type="text"
                inputMode="decimal"
                maxLength={24}
                value={amount}
                aria-invalid={showAmountError ? true : undefined}
                aria-describedby={showAmountError ? "ip-cost-amount-error" : undefined}
                onBlur={() => setTouched((current) => ({ ...current, amount: true }))}
                onChange={(event) => {
                  setAmount(event.target.value);
                  setTouched((current) => ({ ...current, amount: true }));
                }}
              />
              <FieldError id="ip-cost-amount-error" message={showAmountError} />
            </Field>
            <Field label="Evidence reference" htmlFor="ip-cost-evidence">
              <Input
                id="ip-cost-evidence"
                maxLength={500}
                value={evidence}
                aria-invalid={showEvidenceError ? true : undefined}
                aria-describedby={showEvidenceError ? "ip-cost-evidence-error" : undefined}
                onBlur={() => setTouched((current) => ({ ...current, evidence: true }))}
                onChange={(event) => {
                  setEvidence(event.target.value);
                  setTouched((current) => ({ ...current, evidence: true }));
                }}
              />
              <FieldError id="ip-cost-evidence-error" message={showEvidenceError} />
            </Field>
            <Field label="Cost nature" htmlFor="ip-cost-nature">
              <select id="ip-cost-nature" className="h-10 min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm" value={costNature} onChange={(event) => setCostNature(event.target.value as typeof costNature)}>
                <option value="actual">Actual expense incurred</option>
                <option value="estimate">Provider estimate or quote</option>
              </select>
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={rateConfidential} onChange={(event) => setRateConfidential(event.target.checked)} />
              Confidential rate — hide the amount from members without fee-management access
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={converted}
                onChange={(event) => {
                  const checked = event.target.checked;
                  setConverted(checked);
                  if (!checked) {
                    setCurrency("INR");
                    setBaseCurrency("INR");
                  }
                }}
              />
              This cost was incurred in another currency
            </label>
            {converted ? (
              <div className="grid min-w-0 gap-2 rounded-md border border-[var(--color-line)] p-3">
                <p className="text-xs text-[var(--color-mute)]">
                  The amount above stays as originally incurred. Record what it was
                  converted to, at which rate, from which source, and when.
                </p>
                <Field label="Original currency" htmlFor="ip-cost-original-currency">
                  <select
                    id="ip-cost-original-currency"
                    className="h-10 min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                    value={normalizedCurrency}
                    aria-invalid={showCurrencyError ? true : undefined}
                    aria-describedby={showCurrencyError ? "ip-cost-original-currency-error" : undefined}
                    onChange={(event) => {
                      setCurrency(event.target.value.toUpperCase());
                      setTouched((current) => ({ ...current, currency: true }));
                    }}
                  >
                    {currencyOptionsFor(normalizedCurrency).map((code) => (
                      <option key={code} value={code}>{code}</option>
                    ))}
                  </select>
                  <FieldError id="ip-cost-original-currency-error" message={showCurrencyError} />
                </Field>
                <Field label="Converted amount" htmlFor="ip-cost-converted-amount">
                  <Input
                    id="ip-cost-converted-amount"
                    type="text"
                    inputMode="decimal"
                    maxLength={24}
                    value={baseAmount}
                    aria-invalid={showBaseAmountError ? true : undefined}
                    aria-describedby={showBaseAmountError ? "ip-cost-converted-amount-error" : undefined}
                    onBlur={() => setTouched((current) => ({ ...current, baseAmount: true }))}
                    onChange={(event) => {
                      setBaseAmount(event.target.value);
                      setTouched((current) => ({ ...current, baseAmount: true }));
                    }}
                  />
                  <FieldError id="ip-cost-converted-amount-error" message={showBaseAmountError} />
                </Field>
                <Field label="Converted currency" htmlFor="ip-cost-converted-currency">
                  <select
                    id="ip-cost-converted-currency"
                    className="h-10 min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                    value={normalizedBaseCurrency}
                    aria-invalid={showBaseCurrencyError ? true : undefined}
                    aria-describedby={showBaseCurrencyError ? "ip-cost-converted-currency-error" : undefined}
                    onChange={(event) => {
                      setBaseCurrency(event.target.value.toUpperCase());
                      setTouched((current) => ({ ...current, baseCurrency: true }));
                    }}
                  >
                    {currencyOptionsFor(normalizedBaseCurrency).map((code) => (
                      <option key={code} value={code}>{code}</option>
                    ))}
                  </select>
                  <FieldError id="ip-cost-converted-currency-error" message={showBaseCurrencyError} />
                </Field>
                <Field label="Exchange rate" htmlFor="ip-cost-fx-rate">
                  <Input
                    id="ip-cost-fx-rate"
                    type="text"
                    inputMode="decimal"
                    maxLength={24}
                    value={fxRate}
                    aria-invalid={showFxRateError ? true : undefined}
                    aria-describedby={showFxRateError ? "ip-cost-fx-rate-error" : undefined}
                    onBlur={() => setTouched((current) => ({ ...current, fxRate: true }))}
                    onChange={(event) => {
                      setFxRate(event.target.value);
                      setTouched((current) => ({ ...current, fxRate: true }));
                    }}
                  />
                  <FieldError id="ip-cost-fx-rate-error" message={showFxRateError} />
                </Field>
                <Field label="Rate source" htmlFor="ip-cost-fx-source">
                  <Input
                    id="ip-cost-fx-source"
                    maxLength={120}
                    value={fxRateSource}
                    aria-invalid={showFxRateSourceError ? true : undefined}
                    aria-describedby={showFxRateSourceError ? "ip-cost-fx-source-error" : undefined}
                    onBlur={() => setTouched((current) => ({ ...current, fxRateSource: true }))}
                    onChange={(event) => {
                      setFxRateSource(event.target.value);
                      setTouched((current) => ({ ...current, fxRateSource: true }));
                    }}
                  />
                  <FieldError id="ip-cost-fx-source-error" message={showFxRateSourceError} />
                </Field>
                <Field label="Conversion date" htmlFor="ip-cost-fx-date">
                  <Input
                    id="ip-cost-fx-date"
                    type="date"
                    value={fxConvertedAt}
                    aria-invalid={showFxConvertedAtError ? true : undefined}
                    aria-describedby={showFxConvertedAtError ? "ip-cost-fx-date-error" : undefined}
                    onBlur={() => setTouched((current) => ({ ...current, fxConvertedAt: true }))}
                    onChange={(event) => {
                      setFxConvertedAt(event.target.value);
                      setTouched((current) => ({ ...current, fxConvertedAt: true }));
                    }}
                  />
                  <FieldError id="ip-cost-fx-date-error" message={showFxConvertedAtError} />
                </Field>
              </div>
            ) : null}
            {canLinkBilling ? (
              <Field label="Matter billing link type" htmlFor="ip-cost-billing-link-type">
                <select id="ip-cost-billing-link-type" className="h-10 min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm" value={billingLinkType} onChange={(event) => { setBillingLinkType(event.target.value as typeof billingLinkType); setBillingLinkId(""); }}>
                  <option value="">No billing link</option>
                  <option value="invoice">Invoice</option>
                  <option value="invoice_line_item">Invoice line item</option>
                  <option value="time_entry">Time entry</option>
                </select>
              </Field>
            ) : (
              <p className="text-xs text-[var(--color-mute)]">
                {costNature === "estimate"
                  ? "An estimate is not an expense, so it is not linked to a billing record."
                  : "A nonbillable cost is not linked to a billing record."}
              </p>
            )}
            {canLinkBilling && billingLinkType && docket.matter_id ? (
              <IpBillingRecordSelect
                id="ip-cost-billing-record"
                label="Matter billing record"
                matterId={docket.matter_id}
                linkType={billingLinkType}
                value={billingLinkId}
                onChange={setBillingLinkId}
              />
            ) : null}
            <div className="flex min-w-0 w-full flex-col gap-2 sm:flex-row sm:flex-wrap">
              <Button size="sm" className="w-full sm:w-auto" type="submit" disabled={!formValid || mutation.isPending}>
                {hasBillingOwner ? "Add cost evidence" : "Add nonbillable cost evidence"}
              </Button>
              <Button size="sm" className="w-full sm:w-auto" type="button" variant="secondary" onClick={() => reconcile.mutate()} disabled={reconcile.isPending}>
                {hasBillingOwner ? "Reconcile with Matter billing" : "Verify nonbillable evidence"}
              </Button>
            </div>
          </form>
        ) : null}
      </CardContent>
    </Card>
  );
}

type IpCostCategory = "official_fee" | "professional_fee" | "associate_fee" | "disbursement" | "other";

// Same values as the API's IpCostItemCreate.category literal.
const COST_CATEGORIES: ReadonlyArray<readonly [IpCostCategory, string]> = [
  ["official_fee", "Official fee"],
  ["professional_fee", "Professional fee"],
  ["associate_fee", "Associate fee"],
  ["disbursement", "Disbursement"],
  ["other", "Other"],
];

function Field({
  label,
  children,
  htmlFor,
}: {
  label: string;
  children: React.ReactNode;
  // When the control is a composite (a picker with its own filter box), the
  // label must point at the real control by id rather than wrap the group,
  // otherwise it binds to whichever input happens to come first.
  htmlFor?: string;
}) {
  if (htmlFor) {
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <Label className="break-words leading-snug" htmlFor={htmlFor}>{label}</Label>
        {children}
      </div>
    );
  }
  return <label className="flex min-w-0 flex-col gap-1"><span className="break-words text-sm font-medium leading-snug text-[var(--color-ink-2)]">{label}</span>{children}</label>;
}

function Metric({ label, value, icon: Icon }: { label: string; value: string; icon: typeof Scale }) {
  return (
    <div className="min-w-0 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3">
      <div className="flex items-center gap-2 text-xs text-[var(--color-mute)]"><Icon className="h-4 w-4" aria-hidden />{label}</div>
      <div className="mt-1 truncate font-semibold">{enumLabel(value)}</div>
    </div>
  );
}
