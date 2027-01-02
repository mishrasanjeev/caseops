import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  BackHandler,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  Share,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { colors, fonts, radii, styles, target } from "../components/theme";
import {
  ChamberIcon,
  ToastProvider,
  useSafeInsets,
} from "../components/BoundRegister";
import { NativeButton } from "../components/NativeControls";
import { InteractiveMobileTour } from "../components/InteractiveMobileTour";
import { PrivateErrorBoundary } from "../components/PrivateErrorBoundary";
import {
  buildMobilePlatformTourSteps,
  readMobilePlatformTourState,
  writeMobilePlatformTourState,
  type MobileTourStep,
} from "../domain/platform-tour";
import {
  buildRecordShareUrl,
  navigateRecordLink,
  parseAppActionPath,
  type RecordLinkInbox,
  type RecordLinkRoute,
} from "../domain/record-links";
import { selectTab } from "../domain/tab-selection";
import { createInboxRepository } from "../domain/recipient-inbox";
import type { Matter, MatterRef, Workspace, Today, WorkItem } from "../domain/contracts";
import { createRepository } from "../domain/repository";
import { createWorkspaceParityRepository } from "../domain/workspace-parity";
import { createAsyncAiJobsRepository } from "../domain/ai-jobs";
import { createAiResearchRepository } from "../domain/ai-research";
import { createContractsIpOpsRepository } from "../domain/contracts-ip-ops";
import { createLegalIntelVaultsRepository } from "../domain/legal-intel-vaults";
import { createWorkflowsSpacesAdminRepository } from "../domain/workflows-spaces-admin";
import { createDec22ParityRepository } from "../domain/dec22-parity";
import { createMattersBulkLitigantRepository } from "../domain/matters-bulk-litigant";
import { createSourceRecordsRepository } from "../domain/source-records";
import { sourceListEntries } from "../domain/source-navigation";
import {
  workspaceConductRepository,
  type WorkspaceReportTarget,
} from "../domain/workspace-conduct";
import type {
  SourceKind,
  SourceLocator,
  SourceRef,
} from "../domain/source-records";
import { createMatterFilesApi } from "../files/api";
import { attachmentViewerSource } from "../viewer/contracts";
import type { ViewerSource, ViewerPorts } from "../viewer/contracts";
import type { PrivateDocumentViewerProps } from "../viewer/PrivateDocumentViewer";
import { createCourtroomResourceCache } from "../storage/courtroom-cache";
import { useResource } from "./useResource";
import { WorkspaceConductGate } from "./WorkspaceConductGate";

import {
  normalizeMatterSection,
  type LeaveGuard,
  type MatterSection,
  type MobileApplicationProps,
} from "./types";

import { TodayScreen } from "./screens/TodayScreen";
import { MattersScreen } from "./screens/MattersScreen";
import { BulkMatterImportScreen } from "./screens/BulkMatterImportScreen";
import { BulkMatterUpdateScreen } from "./screens/BulkMatterUpdateScreen";
import { LitigantLookupScreen } from "./screens/LitigantLookupScreen";
import { CalendarScreen } from "./screens/CalendarScreen";
import { WorkScreen } from "./screens/WorkScreen";
import { MatterScreen } from "./screens/MatterScreen";
import { NoteEditor } from "./screens/NoteEditor";
import { QuickWorkEditor } from "./screens/QuickWorkEditor";
import type { QuickTarget } from "../domain/quick-work";
import { DraftScreen } from "./screens/DraftScreen";
import { AccountScreen } from "./screens/AccountScreen";
import { WorkspaceReportScreen } from "./screens/WorkspaceReportScreen";
import { InboxScreen } from "./screens/InboxScreen";
import { CounselScreen } from "./screens/CounselScreen";
import {
  ReadthroughScreen,
  type ReadthroughTarget,
} from "./screens/ReadthroughScreen";
import {
  SourceRecordsScreen,
  SourceRecordDetailScreen,
} from "./screens/SourceRecordsScreen";
import {
  WorkspaceHubScreen,
  type WorkspaceDestination,
} from "./screens/WorkspaceHubScreen";
import { GlobalSearchScreen } from "./screens/GlobalSearchScreen";
import { AssistantScreen } from "./screens/AssistantScreen";
import { ResearchScreen, type ResearchTab } from "./screens/ResearchScreen";
import { CauseListScreen, CaseTrackingScreen } from "./screens/CourtOpsScreen";
import {
  ActiveAlertsScreen,
  CourtMonitoringCardsScreen,
  RelatedMattersSearchScreen,
} from "./screens/CourtIntelScreens";
import {
  ClientsScreen,
  IntakeScreen,
  NoticesScreen,
} from "./screens/PracticeOpsScreen";
import {
  ContractsHubScreen,
  IpSuiteScreen,
  NotificationPrefsScreen,
  OutsideCounselHubScreen,
  type IpSuiteTab,
} from "./screens/ContractsIpScreen";
import {
  KnowledgeScreen,
  VaultsScreen,
} from "./screens/VaultsKnowledgeScreens";
import {
  LitigationAnalyticsScreen,
  PointInTimeStatutesScreen,
} from "./screens/StatutesAnalyticsScreens";
import {
  AgenticWorkflowsScreen,
  SharedSpacesScreen,
} from "./screens/WorkflowsSpacesScreens";
import {
  AdminGovernanceScreen,
  BriefAnalyzerScreen,
  ProductGuideScreen,
  type BriefAnalyzerDraft,
} from "./screens/BriefGuideAdminScreens";
import { BillingCheckoutScreen } from "./screens/BillingCheckoutScreen";
import {
  createMobileBillingRepository,
  isInAppCheckoutAllowedForPlatform,
} from "../domain/billing";

export type { MobileApplicationProps } from "./types";

type Tab = "today" | "matters" | "calendar" | "work" | "workspace";

type Route =
  | { type: "home" }
  | {
      type: "matter";
      matterId: string;
      section: MatterSection;
      activitySub?: "feed" | "timeline" | "notices" | "comms";
    }
  | { type: "note"; matter: Matter }
  | { type: "quick-work"; matter: Matter; target: QuickTarget }
  | { type: "draft"; matterId: string; draftId: string }
  | { type: "source-list"; instance: number }
  | { type: "viewer"; source: ViewerSource }
  | { type: "source"; source: SourceRef; locator?: SourceLocator }
  | { type: "inbox" }
  | { type: "counsel"; matterId: string }
  | { type: "readthrough"; matterId: string; target: ReadthroughTarget }
  | { type: "workspace-report"; subject: WorkspaceReportTarget }
  | { type: "account" }
  | { type: "global-search" }
  | {
      type: "assistant";
      initialScope?: { scope_type: "matter"; scope_id: string; label: string };
      initialSessionId?: string;
    }
  | {
      type: "research";
      initialTab?: ResearchTab;
      initialAuthorityId?: string;
    }
  | { type: "pit-statutes" }
  | { type: "litigation-analytics" }
  | { type: "vaults"; initialVaultId?: string }
  | { type: "knowledge" }
  | { type: "agentic-workflows"; initialWorkflowId?: string }
  | { type: "shared-spaces"; initialSpaceId?: string }
  | { type: "brief-analyzer" }
  | { type: "product-guide" }
  | { type: "admin-hub" }
  | {
      type: "billing-checkout";
      checkoutSessionId?: string;
      returnStatus?: string;
    }
  | { type: "cause-list"; initialDate?: string; initialCourt?: string }
  | { type: "case-tracking" }
  | { type: "active-alerts" }
  | { type: "court-cards" }
  | { type: "related-matters" }
  | { type: "bulk-matter-import" }
  | { type: "bulk-matter-update" }
  | { type: "litigant-lookup"; initialQuery?: string }
  | { type: "clients"; initialClientId?: string }
  | { type: "notices"; initialNoticeId?: string }
  | { type: "intake" }
  | { type: "contracts-hub"; initialContractId?: string }
  | { type: "ip-hub"; initialDocketId?: string; initialTab?: IpSuiteTab }
  | { type: "outside-counsel-hub" }
  | { type: "notification-prefs" };

function recordLinkToAppRoute(
  target: RecordLinkRoute,
  platformOs: string,
): { tab?: Tab; route?: Route } {
  switch (target.type) {
    case "today":
      return { tab: "today" };
    case "matters":
      return { tab: "matters" };
    case "calendar":
      return { tab: "calendar" };
    case "matter":
      return {
        route: {
          type: "matter",
          matterId: target.matterId,
          section: target.section,
          ...(target.activitySub ? { activitySub: target.activitySub } : {}),
        },
      };
    case "draft":
      return {
        route: {
          type: "draft",
          matterId: target.matterId,
          draftId: target.draftId,
        },
      };
    case "counsel":
      return { route: { type: "counsel", matterId: target.matterId } };
    case "source":
      return {
        route:
          target.source.kind === "contract"
            ? { type: "contracts-hub", initialContractId: target.source.id }
            : { type: "ip-hub", initialDocketId: target.source.id },
      };
    case "vaults":
      return { route: { type: "vaults", initialVaultId: target.vaultId } };
    case "research":
      return {
        route: {
          type: "research",
          initialTab: target.tab ?? "search",
          initialAuthorityId: target.authorityId,
        },
      };
    case "workflows":
      return {
        route: {
          type: "agentic-workflows",
          initialWorkflowId: target.workflowId,
        },
      };
    case "shared-spaces":
      return {
        route: { type: "shared-spaces", initialSpaceId: target.spaceId },
      };
    case "notices":
      return { route: { type: "notices", initialNoticeId: target.noticeId } };
    case "cause-list":
      return {
        route: {
          type: "cause-list",
          initialDate: target.initialDate,
          ...(target.initialCourt ? { initialCourt: target.initialCourt } : {}),
        },
      };
    case "court-cards":
      return { route: { type: "court-cards" } };
    case "assistant":
      return {
        route: { type: "assistant", initialSessionId: target.sessionId },
      };
    case "clients":
      return { route: { type: "clients", initialClientId: target.clientId } };
    case "contracts-hub":
      return {
        route: { type: "contracts-hub", initialContractId: target.contractId },
      };
    case "ip-hub":
      return {
        route: {
          type: "ip-hub",
          initialDocketId: target.docketId,
          initialTab: target.initialTab as IpSuiteTab | undefined,
        },
      };
    case "case-tracking":
      return { route: { type: "case-tracking" } };
    case "intake":
      return { route: { type: "intake" } };
    case "notification-prefs":
      return { route: { type: "notification-prefs" } };
    case "billing-checkout":
      return {
        route: isInAppCheckoutAllowedForPlatform(platformOs)
          ? {
              type: "billing-checkout",
              ...(target.checkoutSessionId
                ? { checkoutSessionId: target.checkoutSessionId }
                : {}),
              ...(target.returnStatus
                ? { returnStatus: target.returnStatus }
                : {}),
            }
          : { type: "account" },
      };
    case "admin-hub":
      return { route: { type: "admin-hub" } };
    case "outside-counsel-hub":
      return { route: { type: "outside-counsel-hub" } };
    case "inbox":
      return { route: { type: "inbox" } };
    case "active-alerts":
      return { route: { type: "active-alerts" } };
    case "knowledge":
      return { route: { type: "knowledge" } };
    case "product-guide":
      return { route: { type: "product-guide" } };
    case "litigation-analytics":
      return { route: { type: "litigation-analytics" } };
    case "pit-statutes":
      return { route: { type: "pit-statutes" } };
    case "brief-analyzer":
      return { route: { type: "brief-analyzer" } };
    case "bulk-matter-import":
      return { route: { type: "bulk-matter-import" } };
    case "bulk-matter-update":
      return { route: { type: "bulk-matter-update" } };
    case "litigant-lookup":
      return {
        route: {
          type: "litigant-lookup",
          ...(target.initialQuery ? { initialQuery: target.initialQuery } : {}),
        },
      };
    case "account":
      return { route: { type: "account" } };
  }
}

function matterSectionToRecordLinkSection(
  section: MatterSection,
):
  | "Summary"
  | "Activity"
  | "Files"
  | "Work"
  | "Hearings"
  | "Billing"
  | "Insights"
  | "Drafts" {
  switch (section) {
    case "Documents":
    case "Files":
      return "Files";
    case "Hearings":
      return "Hearings";
    case "Billing":
      return "Billing";
    case "Insights":
      return "Insights";
    case "Drafts":
      return "Drafts";
    case "Tasks":
    case "Work":
      return "Work";
    case "Activity":
      return "Activity";
    default:
      return "Summary";
  }
}

function routeToRecordLink(route: Route): RecordLinkRoute | null {
  switch (route.type) {
    case "matter":
      return {
        type: "matter",
        matterId: route.matterId,
        section: matterSectionToRecordLinkSection(route.section),
      };
    case "draft":
      return { type: "draft", matterId: route.matterId, draftId: route.draftId };
    case "counsel":
      return { type: "counsel", matterId: route.matterId };
    case "contracts-hub":
      return route.initialContractId
        ? { type: "source", source: { kind: "contract", id: route.initialContractId } }
        : null;
    case "ip-hub":
      return route.initialDocketId
        ? { type: "source", source: { kind: "ip_docket", id: route.initialDocketId } }
        : null;
    case "source":
      return { type: "source", source: route.source };
    case "vaults":
      return route.initialVaultId
        ? { type: "vaults", vaultId: route.initialVaultId }
        : { type: "vaults" };
    case "research":
      return route.initialAuthorityId
        ? { type: "research", authorityId: route.initialAuthorityId }
        : { type: "research" };
    case "agentic-workflows":
      return route.initialWorkflowId
        ? { type: "workflows", workflowId: route.initialWorkflowId }
        : { type: "workflows" };
    case "shared-spaces":
      return route.initialSpaceId
        ? { type: "shared-spaces", spaceId: route.initialSpaceId }
        : { type: "shared-spaces" };
    case "notices":
      return route.initialNoticeId
        ? { type: "notices", noticeId: route.initialNoticeId }
        : { type: "notices" };
    case "cause-list":
      return { type: "cause-list" };
    case "bulk-matter-import":
      return { type: "bulk-matter-import" };
    case "bulk-matter-update":
      return { type: "bulk-matter-update" };
    case "litigant-lookup":
      return { type: "litigant-lookup" };
    case "assistant":
      return route.initialSessionId
        ? { type: "assistant", sessionId: route.initialSessionId }
        : { type: "assistant" };
    default:
      return null;
  }
}

function routeTitle(route: Route): string {
  switch (route.type) {
    case "matter":
      return "Matter";
    case "note":
      return "Add note";
    case "quick-work":
      return "Add work";
    case "draft":
      return "Draft";
    case "source-list":
      return "Source records";
    case "source":
      return "Source record";
    case "inbox":
      return "Inbox";
    case "counsel":
      return "Outside counsel";
    case "readthrough":
      return route.target.kind === "recommendations"
        ? "Recommendations"
        : "Hearing pack";
    case "workspace-report":
      return "Report an issue";
    case "account":
      return "Account";
    case "global-search":
      return "Search";
    case "assistant":
      return "Ask";
    case "research":
      return "Research";
    case "pit-statutes":
      return "Statute history and circulars";
    case "litigation-analytics":
      return "Analytics";
    case "vaults":
      return "Vaults";
    case "knowledge":
      return "Clauses and precedents";
    case "agentic-workflows":
      return "Workflows";
    case "shared-spaces":
      return "Shared spaces";
    case "brief-analyzer":
      return "Check opposing brief";
    case "product-guide":
      return "Help";
    case "admin-hub":
      return "Firm admin";
    case "billing-checkout":
      return "Billing & wallet";
    case "cause-list":
      return "Cause list";
    case "case-tracking":
      return "Case tracking";
    case "active-alerts":
      return "Alerts";
    case "court-cards":
      return "Court reports";
    case "related-matters":
      return "Find related cases";
    case "bulk-matter-import":
      return "Bulk create matters";
    case "bulk-matter-update":
      return "Bulk update matters";
    case "litigant-lookup":
      return "Litigant lookup";
    case "clients":
      return "Clients";
    case "notices":
      return "Notices";
    case "intake":
      return "Intake";
    case "contracts-hub":
      return "Contracts";
    case "ip-hub":
      return "IP";
    case "outside-counsel-hub":
      return "Outside counsel";
    case "notification-prefs":
      return "Notifications";
    default:
      return "CaseOps";
  }
}

function userInitials(
  fullName: string | null | undefined,
  email: string | null | undefined,
): string {
  const source = (fullName || "").trim() || (email || "").split("@")[0] || "U";
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

const tabs: {
  key: Tab;
  label: string;
  icon: React.ComponentProps<typeof Ionicons>["name"];
  activeIcon: React.ComponentProps<typeof Ionicons>["name"];
}[] = [
  { key: "today", label: "Today", icon: "today-outline", activeIcon: "today" },
  {
    key: "matters",
    label: "Matters",
    icon: "briefcase-outline",
    activeIcon: "briefcase",
  },
  {
    key: "calendar",
    label: "Calendar",
    icon: "calendar-outline",
    activeIcon: "calendar",
  },
  {
    key: "work",
    label: "Tasks",
    icon: "checkbox-outline",
    activeIcon: "checkbox",
  },
  {
    key: "workspace",
    label: "More",
    icon: "grid-outline",
    activeIcon: "grid",
  },
];

type TransientWorkspaceSnapshot = {
  principalKey: string;
  tab: Tab;
  sourceKind: SourceKind;
  sourceListInstance: number;
  stacks: Record<Tab, Route[]>;
  draftBuffers: Record<string, string>;
  formDrafts: {
    briefAnalyzer?: BriefAnalyzerDraft | null;
  };
};

const MAX_TRANSIENT_DRAFT_BUFFERS = 16;
const MAX_TRANSIENT_DRAFT_CHARS = 100_000;
let transientWorkspace: TransientWorkspaceSnapshot | null = null;

export function clearTransientWorkspaceState(): void {
  transientWorkspace = null;
}

function sanitizeStacksForResume(
  stacks: Record<Tab, Route[]>,
): Record<Tab, Route[]> {
  const cleanStack = (list: Route[]): Route[] => {
    // Private binary document views never auto-reopen on foreground resume.
    const filtered = list.filter((item) => item.type !== "viewer");
    return filtered.length > 0 ? filtered : [{ type: "home" }];
  };
  return {
    today: cleanStack(stacks.today),
    matters: cleanStack(stacks.matters),
    calendar: cleanStack(stacks.calendar),
    work: cleanStack(stacks.work),
    workspace: cleanStack(stacks.workspace),
  };
}

function readTransientDraftBuffer(
  principalKey: string,
  bufferKey: string,
): string {
  if (!transientWorkspace || transientWorkspace.principalKey !== principalKey) {
    return "";
  }
  return transientWorkspace.draftBuffers[bufferKey] ?? "";
}

function writeTransientDraftBuffer(
  principalKey: string,
  bufferKey: string,
  value: string,
): void {
  if (!transientWorkspace || transientWorkspace.principalKey !== principalKey) {
    return;
  }
  const next = { ...transientWorkspace.draftBuffers };
  if (!value) {
    delete next[bufferKey];
  } else {
    const keys = Object.keys(next);
    if (!Object.hasOwn(next, bufferKey) && keys.length >= MAX_TRANSIENT_DRAFT_BUFFERS) {
      delete next[keys[0]];
    }
    next[bufferKey] = value.slice(0, MAX_TRANSIENT_DRAFT_CHARS);
  }
  transientWorkspace = { ...transientWorkspace, draftBuffers: next };
}

function readTransientBriefDraft(
  principalKey: string,
): BriefAnalyzerDraft | null {
  if (!transientWorkspace || transientWorkspace.principalKey !== principalKey) {
    return null;
  }
  return transientWorkspace.formDrafts.briefAnalyzer ?? null;
}

function writeTransientBriefDraft(
  principalKey: string,
  draft: BriefAnalyzerDraft | null,
): void {
  if (!transientWorkspace || transientWorkspace.principalKey !== principalKey) {
    return;
  }
  transientWorkspace = {
    ...transientWorkspace,
    formDrafts: {
      ...transientWorkspace.formDrafts,
      briefAnalyzer: draft,
    },
  };
}

export function MobileApplication(props: MobileApplicationProps) {
  return (
    <ApplicationContent
      key={JSON.stringify([
        props.identity.company.id,
        props.identity.user.id,
        props.identity.membership.id,
        props.identity.membership.role,
        props.sessionKey,
        [...props.identity.capabilities].sort(),
      ])}
      {...props}
    />
  );
}

export default MobileApplication;

function ApplicationContent({
  request,
  identity,
  sessionKey,
  apiOrigin,
  recordPolicy,
  initialFilesMatterId,
  initialAccount,
  recordLinks,
  selectedFile,
  cameraPermissionDenial,
  onChooseFile,
  onCapturePhoto,
  selectingFile,
  selectionRevision,
  readFileSelection,
  localUnlock,
  onClearSelectedFile,
  viewer,
  hasTopBanner,
  onSignOut: rawOnSignOut,
}: MobileApplicationProps) {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const safeInsets = useSafeInsets();
  const isTablet = windowWidth >= 768 && windowHeight >= 600;
  const sortedCapabilitiesKey = useMemo(
    () => [...identity.capabilities].sort().join(","),
    [identity.capabilities],
  );
  const principalKey = useMemo(
    () =>
      JSON.stringify([
        identity.company.id,
        identity.user.id,
        identity.membership.id,
        identity.membership.role,
        sortedCapabilitiesKey,
        sessionKey,
      ]),
    [
      identity.company.id,
      identity.user.id,
      identity.membership.id,
      identity.membership.role,
      sortedCapabilitiesKey,
      sessionKey,
    ],
  );
  const stableSessionScope = recordLinks?.binding.sessionId || sessionKey;
  const cacheScope = useMemo(
    () =>
      JSON.stringify([
        apiOrigin ?? "default",
        identity.company.id,
        identity.user.id,
        identity.membership.id,
        identity.membership.role,
        sortedCapabilitiesKey,
        stableSessionScope,
      ]),
    [
      apiOrigin,
      identity.company.id,
      identity.user.id,
      identity.membership.id,
      identity.membership.role,
      sortedCapabilitiesKey,
      stableSessionScope,
    ],
  );
  if (transientWorkspace && transientWorkspace.principalKey !== principalKey) {
    transientWorkspace = null;
  }
  const hasExplicitEntry = Boolean(initialAccount || initialFilesMatterId);
  const restored =
    !hasExplicitEntry &&
    transientWorkspace &&
    transientWorkspace.principalKey === principalKey
      ? transientWorkspace
      : null;

  const onSignOut = useCallback(async () => {
    clearTransientWorkspaceState();
    await rawOnSignOut();
  }, [rawOnSignOut]);

  useEffect(() => {
    return viewer.subscribeInvalidation((reason) => {
      if (reason === "logout" || reason === "revoked") {
        clearTransientWorkspaceState();
      }
    });
  }, [viewer]);

  const repository = useMemo(() => createRepository(request), [request]);
  const parity = useMemo(
    () => createWorkspaceParityRepository(request, identity.capabilities),
    [request, identity.capabilities],
  );
  const aiResearch = useMemo(
    () => createAiResearchRepository(request),
    [request],
  );
  const contractsIp = useMemo(
    () => createContractsIpOpsRepository(request),
    [request],
  );
  const legalIntelVaults = useMemo(
    () => createLegalIntelVaultsRepository(request),
    [request],
  );
  const workflowsSpacesAdmin = useMemo(
    () => createWorkflowsSpacesAdminRepository(request),
    [request],
  );
  const dec22Parity = useMemo(
    () => createDec22ParityRepository(request),
    [request],
  );
  const mattersBulkLitigant = useMemo(
    () => createMattersBulkLitigantRepository(request, viewer?.requestBytes),
    [request, viewer],
  );
  const asyncJobs = useMemo(
    () => createAsyncAiJobsRepository(request),
    [request],
  );
  const billingRepo = useMemo(
    () => createMobileBillingRepository(request, Platform.OS, viewer?.requestBytes),
    [request, viewer],
  );
  const conduct = useMemo(() => workspaceConductRepository(request), [request]);
  const sources = useMemo(
    () =>
      createSourceRecordsRepository(
        request,
        identity.company.id,
        identity.capabilities,
      ),
    [request, identity.company.id, identity.capabilities],
  );
  const viewerPorts = useMemo<ViewerPorts>(
    () => ({
      ...viewer,
      revalidate: async (source, { signal }) => {
        if (
          source.companyId !== identity.company.id ||
          source.userId !== identity.user.id ||
          source.sessionKey !== sessionKey
        )
          throw new Error("The private session changed.");
        const scope = {
          companyId: identity.company.id,
          userId: identity.user.id,
          sessionKey,
          matterId: source.matterId,
        };
        const workspace = await createMatterFilesApi(request, scope).workspace(
          signal,
        );
        const file = workspace.attachments.find(
          (item) => item.id === source.attachmentId,
        );
        if (!file)
          throw new Error("The private source is no longer available.");
        return attachmentViewerSource(scope, file);
      },
    }),
    [viewer, request, identity.company.id, identity.user.id, sessionKey],
  );
  const [tab, setTab] = useState<Tab>(restored?.tab ?? "today");
  const [sourceKind, setSourceKind] = useState<SourceKind>(
    restored?.sourceKind ?? "ip_docket",
  );
  const sourceListInstance = useRef(restored?.sourceListInstance ?? 0);
  const [stacks, setStacks] = useState<Record<Tab, Route[]>>(
    restored
      ? sanitizeStacksForResume(restored.stacks)
      : {
          today: initialAccount
            ? [{ type: "home" }, { type: "account" }]
            : initialFilesMatterId
              ? [
                  { type: "home" },
                  {
                    type: "matter",
                    matterId: initialFilesMatterId,
                    section: "Files",
                  },
                ]
              : [{ type: "home" }],
          matters: [{ type: "home" }],
          calendar: [{ type: "home" }],
          work: [{ type: "home" }],
          workspace: [{ type: "home" }],
        },
  );
  useEffect(() => {
    const existingBuffers =
      transientWorkspace?.principalKey === principalKey
        ? transientWorkspace.draftBuffers
        : {};
    const existingFormDrafts =
      transientWorkspace?.principalKey === principalKey
        ? transientWorkspace.formDrafts
        : {};
    transientWorkspace = {
      principalKey,
      tab,
      sourceKind,
      sourceListInstance: sourceListInstance.current,
      stacks: sanitizeStacksForResume(stacks),
      draftBuffers: existingBuffers,
      formDrafts: existingFormDrafts,
    };
  }, [principalKey, tab, sourceKind, stacks]);
  const stack = stacks[tab],
    route = stack[stack.length - 1];
  const currentCameraPermissionDenial =
    cameraPermissionDenial &&
    route.type === "matter" &&
    normalizeMatterSection(route.section) === "Documents" &&
    route.matterId === cameraPermissionDenial.matterId
      ? cameraPermissionDenial
      : undefined;
  useEffect(() => {
    if (
      (selectedFile &&
        !(
          route.type === "matter" && route.matterId === selectedFile.matterId
        )) ||
      (cameraPermissionDenial &&
        !currentCameraPermissionDenial &&
        readFileSelection().revision === selectionRevision)
    )
      onClearSelectedFile();
  }, [
    route,
    selectedFile,
    cameraPermissionDenial,
    currentCameraPermissionDenial,
    readFileSelection,
    selectionRevision,
    onClearSelectedFile,
  ]);
  const workAvailable = useRef(false);
  const suspendWork = useRef<(() => void) | null>(null);
  workAvailable.current = route.type === "home" && tab === "work";
  const workSubject = JSON.stringify([
    identity.company.id,
    identity.user.id,
    identity.membership.id,
    identity.membership.role,
    sessionKey,
    [...identity.capabilities].sort(),
  ]);
  const leaveGuard = useRef<LeaveGuard | null>(null);
  const guarded = (action: () => void, onCancel?: () => void) => {
    const leave = () => {
      // Invalidate retained Work callbacks before React commits navigation.
      workAvailable.current = false;
      suspendWork.current?.();
      action();
    };
    if (!leaveGuard.current) {
      leave();
      return;
    }
    (
      leaveGuard.current as (
        leaveFn: () => void,
        cancelFn?: () => void,
      ) => void
    )(leave, onCancel);
  };
  const push = (next: Route) =>
    guarded(() =>
      setStacks((previous) => {
        if (next.type === "workspace-report") {
          const parent = previous[tab].at(-1);
          if (
            parent?.type !== "matter" ||
            parent.matterId !== next.subject.matter_id
          )
            return previous;
        }
        return { ...previous, [tab]: [...previous[tab], next] };
      }),
    );
  const openSourceList = () => {
    const instance = sourceListInstance.current + 1;
    if (!Number.isSafeInteger(instance)) return;
    sourceListInstance.current = instance;
    push({ type: "source-list", instance });
  };
  const linkState = recordLinks?.inbox.snapshot;
  const attemptedLink = useRef<{ inbox: RecordLinkInbox; id: number } | null>(
    null,
  );
  const applyRecordLinkTarget = (target: RecordLinkRoute) => {
    const resolved = recordLinkToAppRoute(target, Platform.OS);
    if (resolved.tab) {
      setTab(resolved.tab);
      setStacks((previous) => ({
        ...previous,
        [resolved.tab!]: [{ type: "home" }],
      }));
      return;
    }
    if (resolved.route) {
      const nextRoute = resolved.route;
      setStacks((previous) => {
        const currentStack = previous[tab];
        const top = currentStack[currentStack.length - 1];
        if (
          nextRoute.type === "billing-checkout" &&
          top?.type === "billing-checkout"
        ) {
          return {
            ...previous,
            [tab]: [...currentStack.slice(0, -1), nextRoute],
          };
        }
        return {
          ...previous,
          [tab]: [...currentStack, nextRoute],
        };
      });
    }
  };
  const openActionHref = (href: string | null | undefined): boolean => {
    if (!href) return false;
    const parsed = parseAppActionPath(href);
    if (!parsed) return false;
    applyRecordLinkTarget(parsed);
    return true;
  };
  const dismissRecordLink = useCallback(() => {
    attemptedLink.current = null;
    recordLinks?.inbox.invalidate();
  }, [recordLinks]);
  const openRecordLink = () => {
    if (!recordLinks) return;
    const { inbox, binding } = recordLinks;
    navigateRecordLink(
      inbox,
      binding,
      identity,
      sessionKey,
      (leave) => guarded(leave, dismissRecordLink),
      applyRecordLinkTarget,
    );
  };
  useEffect(() => {
    const pending = linkState?.pending;
    if (
      !recordLinks ||
      !pending ||
      (attemptedLink.current?.inbox === recordLinks.inbox &&
        attemptedLink.current.id === pending.id)
    )
      return;
    attemptedLink.current = { inbox: recordLinks.inbox, id: pending.id };
    openRecordLink();
  }, [recordLinks?.inbox, linkState?.pending?.id]);
  const pop = useCallback(() => {
    if (stack.length > 1)
      guarded(() => {
        screenBackRef.current = null;
        setStacks((previous) => ({
          ...previous,
          [tab]: previous[tab].slice(0, -1),
        }));
      });
  }, [tab, stack.length]);
  const screenBackRef = useRef<(() => boolean) | null>(null);
  const handleBack = useCallback(() => {
    if (screenBackRef.current?.()) return;
    pop();
  }, [pop]);
  const [revision, setRevision] = useState(0);
  const [createMatterSignal, setCreateMatterSignal] = useState(0);
  const [mattersFilter, setMattersFilter] = useState<{ query: string; rev: number }>({
    query: "",
    rev: 0,
  });
  const [assistantChatOpen, setAssistantChatOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [inboxSyncRev, setInboxSyncRev] = useState(0);
  const lastInboxSyncRevRef = useRef(0);
  const lastUnreadFetchAt = useRef(0);
  const inboxRepo = useMemo(() => createInboxRepository(request), [request]);
  const prevRouteType = useRef(route.type);
  useEffect(() => {
    if (route.type !== "assistant") setAssistantChatOpen(false);
  }, [route.type]);
  useEffect(() => {
    const returningFromInbox =
      prevRouteType.current === "inbox" && route.type !== "inbox";
    prevRouteType.current = route.type;
    if (route.type === "inbox") return;
    const inboxChanged = inboxSyncRev !== lastInboxSyncRevRef.current;
    const now = Date.now();
    if (
      !returningFromInbox &&
      !inboxChanged &&
      lastUnreadFetchAt.current > 0 &&
      now - lastUnreadFetchAt.current < 15_000
    ) {
      return;
    }
    lastInboxSyncRevRef.current = inboxSyncRev;
    lastUnreadFetchAt.current = now;
    const controller = new AbortController();
    void inboxRepo
      .page("active", null, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return;
        const count = page.items.filter((i) => i.status === "unread").length;
        setUnreadCount(count);
      })
      .catch(() => {
        // Unread badge is advisory; never surface background poll errors.
      });
    return () => controller.abort();
  }, [inboxRepo, route.type, revision, inboxSyncRev]);
  const todayCache = useMemo(
    () => createCourtroomResourceCache<Today>(cacheScope, "today"),
    [cacheScope],
  );
  const today = useResource(
    `today:${revision}`,
    (signal) => repository.today(signal),
    true,
    todayCache,
  );
  const currentMatterCache = useMemo(
    () =>
      route.type === "matter"
        ? createCourtroomResourceCache<Workspace>(
            cacheScope,
            `matter:${route.matterId}`,
          )
        : undefined,
    [cacheScope, route.type === "matter" ? route.matterId : ""],
  );
  const shareUrl = useMemo(() => {
    if (!recordPolicy) return null;
    const linkRoute = routeToRecordLink(route);
    if (!linkRoute) return null;
    return buildRecordShareUrl(recordPolicy, identity.company.id, linkRoute);
  }, [recordPolicy, identity.company.id, route]);
  const shareCurrentRecord = useCallback(() => {
    if (!shareUrl) return;
    void Share.share({
      title: routeTitle(route),
      message: shareUrl,
      url: shareUrl,
    }).catch(() => {
      // Native share cancellation or unavailability is non-fatal.
    });
  }, [shareUrl, route]);
  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        if (screenBackRef.current?.()) return true;
        if (stack.length > 1) {
          pop();
          return true;
        }
        if (tab !== "today") {
          guarded(() => setTab("today"));
          return true;
        }
        return false;
      },
    );
    return () => subscription.remove();
  }, [pop, stack.length, tab]);
  const backRef = useRef(handleBack);
  backRef.current = handleBack;
  const showNavChrome =
    route.type !== "note" &&
    route.type !== "quick-work" &&
    route.type !== "workspace-report" &&
    route.type !== "viewer" &&
    !(route.type === "assistant" && assistantChatOpen);
  const wideTabletRail = windowWidth >= 1024;
  const tabletRailWidth =
    isTablet && showNavChrome ? (wideTabletRail ? 196 : 88) : 0;
  const canEdgeSwipeRef = useRef(false);
  canEdgeSwipeRef.current =
    stack.length > 1 || Boolean(screenBackRef.current);
  const edgeStartMinXRef = useRef(0);
  edgeStartMinXRef.current = safeInsets.left + tabletRailWidth;
  const swipe = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (event, gesture) => {
          if (Platform.OS !== "ios" || !canEdgeSwipeRef.current) {
            return false;
          }
          const startX = event.nativeEvent.pageX - gesture.dx;
          const minX = edgeStartMinXRef.current;
          return (
            startX >= minX &&
            startX < minX + 24 &&
            gesture.dx > 30 &&
            Math.abs(gesture.dy) < 20
          );
        },
        onPanResponderRelease: (_event, gesture) => {
          if (gesture.dx > 70 && canEdgeSwipeRef.current) backRef.current();
        },
      }),
    [],
  );
  const openMatter = (matter: MatterRef, section: MatterSection = "Summary") =>
    push({ type: "matter", matterId: matter.id, section });
  const openWork = (item: WorkItem) =>
    item.kind === "draft"
      ? push({ type: "draft", matterId: item.matter.id, draftId: item.id })
      : openMatter(item.matter, item.kind === "task" ? "Work" : "Summary");
  const navigateWorkspace = (dest: WorkspaceDestination) => {
    switch (dest) {
      case "search":
        push({ type: "global-search" });
        break;
      case "assistant":
        push({ type: "assistant" });
        break;
      case "research":
        push({ type: "research", initialTab: "search" });
        break;
      case "statutes":
        push({ type: "research", initialTab: "statutes" });
        break;
      case "courts":
        push({ type: "research", initialTab: "courts" });
        break;
      case "clients":
        push({ type: "clients" });
        break;
      case "notices":
        push({ type: "notices" });
        break;
      case "intake":
        push({ type: "intake" });
        break;
      case "cause-list":
        push({ type: "cause-list" });
        break;
      case "pit-statutes":
        push({ type: "pit-statutes" });
        break;
      case "litigation-analytics":
        push({ type: "litigation-analytics" });
        break;
      case "vaults":
        push({ type: "vaults" });
        break;
      case "knowledge":
        push({ type: "knowledge" });
        break;
      case "brief-analyzer":
        push({ type: "brief-analyzer" });
        break;
      case "agentic-workflows":
        push({ type: "agentic-workflows" });
        break;
      case "shared-spaces":
        push({ type: "shared-spaces" });
        break;
      case "product-guide":
        push({ type: "product-guide" });
        break;
      case "admin-hub":
        push({ type: "admin-hub" });
        break;
      case "billing-checkout":
        if (isInAppCheckoutAllowedForPlatform(Platform.OS)) {
          push({ type: "billing-checkout" });
        } else {
          push({ type: "account" });
        }
        break;
      case "case-tracking":
        push({ type: "case-tracking" });
        break;
      case "active-alerts":
        push({ type: "active-alerts" });
        break;
      case "court-cards":
        push({ type: "court-cards" });
        break;
      case "related-matters":
        push({ type: "related-matters" });
        break;
      case "bulk-matter-import":
        push({ type: "bulk-matter-import" });
        break;
      case "bulk-matter-update":
        push({ type: "bulk-matter-update" });
        break;
      case "litigant-lookup":
        push({ type: "litigant-lookup" });
        break;
      case "contracts":
        push({ type: "contracts-hub" });
        break;
      case "ip-hub":
        push({ type: "ip-hub" });
        break;
      case "outside-counsel":
        push({ type: "outside-counsel-hub" });
        break;
      case "inbox":
        push({ type: "inbox" });
        break;
      case "notification-prefs":
        push({ type: "notification-prefs" });
        break;
      case "source-records":
        openSourceList();
        break;
      case "account":
        push({ type: "account" });
        break;
    }
  };

  const tourSteps = useMemo(
    () => buildMobilePlatformTourSteps(identity.capabilities),
    [identity.capabilities],
  );
  const [tourOpen, setTourOpen] = useState(false);
  const [tourStepIndex, setTourStepIndex] = useState(0);
  const [tourEngaged, setTourEngaged] = useState(false);
  const tourCheckedRef = useRef<string | null>(null);

  useEffect(() => {
    const scope = `${identity.company.id}:${identity.user.id}`;
    if (tourCheckedRef.current === scope) return;
    if (initialAccount || initialFilesMatterId) return;
    if (tab !== "today" || route.type !== "home") return;
    tourCheckedRef.current = scope;
    let cancelled = false;
    void readMobilePlatformTourState(identity.company.id, identity.user.id).then(
      (saved) => {
        if (!cancelled && !saved) {
          setTourStepIndex(0);
          setTourEngaged(false);
          setTourOpen(true);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [
    identity.company.id,
    identity.user.id,
    initialAccount,
    initialFilesMatterId,
    route.type,
    tab,
  ]);

  useEffect(() => {
    if (!tourOpen || tourEngaged) return;
    if (tab !== "today" || route.type !== "home") {
      setTourOpen(false);
    }
  }, [route.type, tab, tourEngaged, tourOpen]);

  const startMobileTour = useCallback(() => {
    setTourStepIndex(0);
    setTourEngaged(true);
    setTourOpen(true);
  }, []);

  const dismissMobileTour = useCallback(() => {
    const step = tourSteps[Math.min(tourStepIndex, tourSteps.length - 1)];
    setTourOpen(false);
    setTourEngaged(false);
    void writeMobilePlatformTourState(
      identity.company.id,
      identity.user.id,
      "dismissed",
      step?.id ?? "today",
    );
  }, [identity.company.id, identity.user.id, tourStepIndex, tourSteps]);

  const finishMobileTour = useCallback(() => {
    const step = tourSteps[Math.min(tourStepIndex, tourSteps.length - 1)];
    setTourOpen(false);
    setTourEngaged(false);
    void writeMobilePlatformTourState(
      identity.company.id,
      identity.user.id,
      "completed",
      step?.id ?? "more-help",
    );
  }, [identity.company.id, identity.user.id, tourStepIndex, tourSteps]);

  const selectMobileTourStep = useCallback(
    (nextIndex: number) => {
      setTourEngaged(true);
      setTourStepIndex(Math.min(Math.max(nextIndex, 0), tourSteps.length - 1));
    },
    [tourSteps.length],
  );

  const exploreMobileTourStep = (step: MobileTourStep) => {
    setTourEngaged(true);
    if (step.target.kind === "tab") {
      handoffToTab(step.target.tab);
    } else {
      navigateWorkspace(step.target.destination);
    }
  };

  const completeNote = () => {
    leaveGuard.current = null;
    setRevision((value) => value + 1);
    setStacks((previous) => {
      const parentStack = previous[tab].slice(0, -1);
      const lastIndex = parentStack.length - 1;
      return {
        ...previous,
        [tab]: parentStack.map((item, index) =>
          index === lastIndex && item.type === "matter"
            ? { ...item, section: "Activity" }
            : item,
        ),
      };
    });
  };
  const completeQuickWork = () => {
    leaveGuard.current = null;
    setRevision((value) => value + 1);
    setStacks((previous) => {
      const currentStack = previous[tab];
      const popped = currentStack[currentStack.length - 1];
      const nextSection: MatterSection =
        popped?.type === "quick-work" && popped.target.kind === "hearing"
          ? "Hearings"
          : "Tasks";
      const parentStack = currentStack.slice(0, -1);
      const lastIndex = parentStack.length - 1;
      return {
        ...previous,
        [tab]: parentStack.map((item, index) =>
          index === lastIndex && item.type === "matter"
            ? { ...item, section: nextSection }
            : item,
        ),
      };
    });
  };
  const resetToToday = () => {
    leaveGuard.current = null;
    screenBackRef.current = null;
    setTab("today");
    setStacks({
      today: [{ type: "home" }],
      matters: [{ type: "home" }],
      calendar: [{ type: "home" }],
      work: [{ type: "home" }],
      workspace: [{ type: "home" }],
    });
  };
  const handoffToTab = (targetTab: Tab, after?: () => void) => {
    guarded(() => {
      screenBackRef.current = null;
      const originTab = tab;
      setTab(targetTab);
      setStacks((prev) => ({
        ...prev,
        ...(originTab !== targetTab && prev[originTab].length > 1
          ? { [originTab]: prev[originTab].slice(0, -1) }
          : {}),
        [targetTab]: [{ type: "home" }],
      }));
      after?.();
    });
  };
  const canWriteMatters = identity.capabilities.includes("matters:write");
  const isSubRoute = stack.length > 1;
  const initials = userInitials(identity.user.full_name, identity.user.email);
  const isMattersTabletSplit =
    isTablet &&
    tab === "matters" &&
    (route.type === "home" || route.type === "matter");
  const splitContentWidth = Math.max(
    0,
    windowWidth - tabletRailWidth - safeInsets.left - safeInsets.right,
  );
  const splitMasterWidth = Math.min(
    380,
    Math.max(240, Math.round(splitContentWidth * 0.38)),
  );
  const openMatterFromList = (
    matter: MatterRef,
    section: MatterSection = "Summary",
  ) => {
    if (isMattersTabletSplit && route.type === "matter") {
      guarded(() => {
        screenBackRef.current = null;
        setStacks((previous) => ({
          ...previous,
          matters: [
            previous.matters[0] ?? { type: "home" },
            { type: "matter", matterId: matter.id, section },
          ],
        }));
      });
      return;
    }
    openMatter(matter, section);
  };
  const onPressTabItem = (nextTab: Tab) => {
    if (nextTab === tab) {
      if (stack.length > 1) {
        guarded(() => {
          screenBackRef.current = null;
          setStacks((prev) => ({
            ...prev,
            [tab]: [{ type: "home" }],
          }));
        });
      }
      return;
    }
    selectTab(tab, nextTab, guarded, setTab);
  };
  return (
    <ToastProvider>
      <SafeAreaView
        style={[
          styles.fill,
          {
            backgroundColor:
              !isTablet && showNavChrome ? colors.surface : colors.paper,
          },
        ]}
        edges={
          hasTopBanner
            ? ["left", "right", "bottom"]
            : ["top", "left", "right", "bottom"]
        }
      >
      <View
        style={[styles.fill, isTablet && showNavChrome ? { flexDirection: "row" } : null]}
        {...swipe.panHandlers}
      >
        {isTablet && showNavChrome ? (
          <View
            testID="tablet-nav-rail"
            accessibilityRole="tablist"
            style={{
              width: wideTabletRail ? 196 : 88,
              borderRightWidth: 1,
              borderRightColor: colors.line,
              backgroundColor: colors.surface,
            }}
          >
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{
                paddingTop: 12,
                paddingBottom: 12,
                paddingHorizontal: 8,
                gap: 6,
              }}
            >
              {tabs.map((item) => {
                const selected = tab === item.key;
                return (
                  <Pressable
                    testID={`tab-${item.key}`}
                    key={item.key}
                    accessibilityRole="tab"
                    accessibilityState={{ selected }}
                    onPress={() => onPressTabItem(item.key)}
                    style={({ pressed }) => ({
                      flexDirection: wideTabletRail ? "row" : "column",
                      alignItems: "center",
                      justifyContent: wideTabletRail ? "flex-start" : "center",
                      minHeight: 48,
                      paddingHorizontal: wideTabletRail ? 12 : 4,
                      paddingVertical: 8,
                      gap: wideTabletRail ? 10 : 4,
                      borderRadius: radii.md,
                      backgroundColor: selected
                        ? colors.tonal
                        : pressed
                          ? colors.surfaceMuted
                          : "transparent",
                    })}
                  >
                    <ChamberIcon
                      name={selected ? item.activeIcon : item.icon}
                      size={20}
                      color={selected ? colors.brand : colors.muted}
                    />
                    <Text
                      numberOfLines={1}
                      style={{
                        color: selected ? colors.brand : colors.muted,
                        fontFamily: selected ? fonts.sansSemiBold : fonts.sansMedium,
                        fontSize: wideTabletRail ? 13 : 12,
                        lineHeight: wideTabletRail ? 17 : 15,
                      }}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}
        <View style={styles.fill}>
        {linkState?.pending || linkState?.message ? (
          <View
            style={{
              padding: 12,
              gap: 8,
              backgroundColor: colors.tonal,
              borderBottomWidth: 1,
              borderBottomColor: colors.line,
            }}
          >
            <Text accessibilityLiveRegion="polite" style={styles.body}>
              {linkState.message || "A record link is ready to open."}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {linkState.pending ? (
                <NativeButton
                  label="Open record link"
                  testID="record-link-open"
                  fullWidth={false}
                  onPress={openRecordLink}
                />
              ) : null}
              <NativeButton
                label="Dismiss"
                testID="record-link-dismiss"
                secondary
                fullWidth={false}
                onPress={dismissRecordLink}
              />
            </View>
          </View>
        ) : null}
        {route.type !== "viewer" ? (
          <View
            style={{
              backgroundColor: colors.surface,
              borderBottomWidth: 1,
              borderBottomColor: colors.line,
              paddingHorizontal: 12,
              paddingVertical: 8,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
            }}
          >
            {isSubRoute ? (
              <Pressable
                onPress={handleBack}
                accessibilityRole="button"
                accessibilityLabel="Back"
                testID="back"
                style={({ pressed }) => ({
                  minWidth: target,
                  minHeight: target,
                  justifyContent: "center",
                  alignItems: "center",
                  borderRadius: radii.md,
                  backgroundColor: pressed ? colors.surfaceMuted : "transparent",
                })}
              >
                <ChamberIcon
                  name="chevron-back"
                  size={22}
                  color={colors.ink}
                />
              </Pressable>
            ) : (
              <View
                accessible={false}
                accessibilityElementsHidden
                importantForAccessibility="no"
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 9,
                  backgroundColor: colors.sidebar,
                  alignItems: "center",
                  justifyContent: "center",
                  marginLeft: 4,
                  marginRight: 2,
                }}
              >
                <Text
                  accessible={false}
                  accessibilityElementsHidden
                  importantForAccessibility="no"
                  style={{
                    color: colors.surface,
                    fontFamily: fonts.sansSemiBold,
                    fontSize: 17,
                    lineHeight: 20,
                  }}
                >
                  C
                </Text>
              </View>
            )}
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                accessibilityRole="header"
                numberOfLines={1}
                style={
                  isSubRoute
                    ? {
                        color: colors.ink,
                        fontFamily: fonts.sansBold,
                        fontSize: 16.5,
                        lineHeight: 21,
                        letterSpacing: -0.2,
                      }
                    : {
                        color: colors.ink,
                        fontFamily: fonts.sansSemiBold,
                        fontSize: 20,
                        lineHeight: 24,
                        letterSpacing: -0.2,
                      }
                }
              >
                {isSubRoute ? routeTitle(route) : "CaseOps"}
              </Text>
              <Text
                numberOfLines={1}
                style={{
                  color: colors.muted,
                  fontFamily: fonts.sans,
                  fontSize: 12,
                  lineHeight: 15,
                }}
              >
                {identity.company.name}
              </Text>
            </View>
            {route.type !== "global-search" ? (
              <Pressable
                testID="global-search-open"
                onPress={() => push({ type: "global-search" })}
                accessibilityRole="button"
                accessibilityLabel="Search workspace"
                style={({ pressed }) => ({
                  minWidth: target,
                  minHeight: target,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: radii.md,
                  backgroundColor: pressed ? colors.surfaceMuted : "transparent",
                })}
              >
                <ChamberIcon
                  name="search-outline"
                  size={20}
                  color={colors.inkSecondary}
                />
              </Pressable>
            ) : null}
            {route.type !== "inbox" ? (
              <Pressable
                testID="notifications-open"
                onPress={() => push({ type: "inbox" })}
                accessibilityRole="button"
                accessibilityLabel={
                  unreadCount > 0
                    ? `Notifications, ${unreadCount} unread`
                    : "Notifications"
                }
                style={({ pressed }) => ({
                  minWidth: target,
                  minHeight: target,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: radii.md,
                  backgroundColor: pressed ? colors.surfaceMuted : "transparent",
                })}
              >
                <View>
                  <ChamberIcon
                    name="notifications-outline"
                    size={20}
                    color={colors.inkSecondary}
                  />
                  {unreadCount > 0 ? (
                    <View
                      testID="notifications-unread-badge"
                      style={{
                        position: "absolute",
                        top: -5,
                        right: -7,
                        minWidth: 20,
                        minHeight: 20,
                        borderRadius: radii.pill,
                        backgroundColor: colors.danger,
                        alignItems: "center",
                        justifyContent: "center",
                        paddingHorizontal: 4,
                        borderWidth: 1.5,
                        borderColor: colors.surface,
                      }}
                    >
                      <Text
                        style={{
                          color: colors.surface,
                          fontFamily: fonts.sansBold,
                          fontVariant: ["tabular-nums"],
                          fontSize: 12,
                          lineHeight: 14,
                        }}
                      >
                        {unreadCount > 9 ? "9+" : String(unreadCount)}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </Pressable>
            ) : null}
            {shareUrl ? (
              <Pressable
                testID="share-record-link"
                onPress={shareCurrentRecord}
                accessibilityRole="button"
                accessibilityLabel="Share record link"
                style={({ pressed }) => ({
                  minWidth: target,
                  minHeight: target,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: radii.md,
                  backgroundColor: pressed ? colors.surfaceMuted : "transparent",
                })}
              >
                <ChamberIcon
                  name="share-outline"
                  size={20}
                  color={colors.inkSecondary}
                />
              </Pressable>
            ) : null}
            {route.type !== "account" ? (
              <Pressable
                testID="account-open"
                onPress={() => push({ type: "account" })}
                accessibilityRole="button"
                accessibilityLabel="Account"
                style={({ pressed }) => ({
                  minWidth: target,
                  minHeight: target,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: radii.md,
                  backgroundColor: pressed ? colors.surfaceMuted : "transparent",
                })}
              >
                <View
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: 15,
                    backgroundColor: colors.tonal,
                    borderWidth: 1,
                    borderColor: colors.line,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text
                    style={{
                      color: colors.brand,
                      fontFamily: fonts.sansBold,
                      fontSize: 12,
                      lineHeight: 14,
                    }}
                  >
                    {initials}
                  </Text>
                </View>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        <View
          testID={isMattersTabletSplit ? "tablet-split-view" : undefined}
          style={[styles.fill, isMattersTabletSplit ? { flexDirection: "row" } : null]}
        >
          <PrivateErrorBoundary
            resetKey={`${tab}:${stack.length}:${route.type}:${revision}`}
            onReset={resetToToday}
            onSignOut={onSignOut}
          >
            {sourceListEntries(stacks, identity.company.id, sourceKind).map(
              ({ entry, origin, key }) => (
                <SourceRecordsScreen
                  key={key}
                  repository={sources}
                  kind={sourceKind}
                  onKindChange={setSourceKind}
                  active={origin === tab && entry === route}
                  openSource={(source, locator) =>
                    push({ type: "source", source, locator })
                  }
                />
              ),
            )}
            <View
              style={[
                styles.fill,
                (route.type !== "home" || tab !== "today") && {
                  display: "none",
                },
              ]}
            >
              <TodayScreen
                resource={today.resource}
                reload={today.reload}
                openWork={openWork}
                search={() => handoffToTab("matters")}
                dec22={dec22Parity}
                openGlobalSearch={() => push({ type: "global-search" })}
                openAssistant={() => push({ type: "assistant" })}
                openResearch={() => push({ type: "research", initialTab: "search" })}
                openCauseList={() => push({ type: "cause-list" })}
                openActiveAlerts={() => push({ type: "active-alerts" })}
                openRelatedMatters={() => push({ type: "related-matters" })}
                openIpHub={() => push({ type: "ip-hub" })}
                openCalendar={() => handoffToTab("calendar")}
                openWorkTab={() => handoffToTab("work")}
                openMatter={openMatter}
                openIpDocket={(id) =>
                  push({ type: "ip-hub", initialDocketId: id })
                }
                openActionHref={openActionHref}
              />
            </View>
            <View
              style={[
                isMattersTabletSplit
                  ? {
                      width: splitMasterWidth,
                      borderRightWidth: 1,
                      borderRightColor: colors.line,
                    }
                  : styles.fill,
                !isMattersTabletSplit &&
                  (route.type !== "home" || tab !== "matters") && {
                    display: "none",
                  },
              ]}
            >
              <MattersScreen
                repository={repository}
                parity={parity}
                dec22={dec22Parity}
                bulkRepo={mattersBulkLitigant}
                canWrite={canWriteMatters}
                capabilities={identity.capabilities}
                active={
                  (tab === "matters" && route.type === "home") ||
                  isMattersTabletSplit
                }
                selectedMatterId={
                  isMattersTabletSplit && route.type === "matter"
                    ? route.matterId
                    : null
                }
                openMatter={openMatterFromList}
                openRelatedMatters={() => push({ type: "related-matters" })}
                openCourtCards={() => push({ type: "court-cards" })}
                openBulkImport={() => push({ type: "bulk-matter-import" })}
                openBulkUpdate={() => push({ type: "bulk-matter-update" })}
                openLitigantLookup={() => push({ type: "litigant-lookup" })}
                createTrigger={createMatterSignal}
                initialQuery={mattersFilter.query}
                initialQueryRevision={mattersFilter.rev}
              />
            </View>
            {isMattersTabletSplit && route.type === "home" ? (
              <View
                testID="tablet-split-placeholder"
                style={[
                  styles.fill,
                  {
                    alignItems: "center",
                    justifyContent: "center",
                    padding: 32,
                    backgroundColor: colors.background,
                    gap: 8,
                  },
                ]}
              >
                <ChamberIcon name="briefcase-outline" size={32} color={colors.muted} />
                <Text style={styles.heading}>Select a matter</Text>
                <Text style={[styles.muted, { textAlign: "center", maxWidth: 320 }]}>
                  Choose a matter from the register on the left to inspect its cockpit, filings, and hearings side by side.
                </Text>
              </View>
            ) : null}
            <View
              style={[
                styles.fill,
                (route.type !== "home" || tab !== "calendar") && {
                  display: "none",
                },
              ]}
            >
              <CalendarScreen
                repository={repository}
                parity={parity}
                cacheScope={cacheScope}
                active={tab === "calendar" && route.type === "home"}
                openMatter={openMatter}
                openSource={(source) =>
                  source.kind === "contract"
                    ? push({ type: "contracts-hub", initialContractId: source.id })
                    : push({ type: "ip-hub", initialDocketId: source.id })
                }
                openCauseList={(initialDate) =>
                  push({ type: "cause-list", initialDate })
                }
                openCaseTracking={() => push({ type: "case-tracking" })}
                openNotices={() => push({ type: "notices" })}
              />
            </View>
            <View
              style={[
                styles.fill,
                (route.type !== "home" || tab !== "work") && {
                  display: "none",
                },
              ]}
            >
              <WorkScreen
                resource={today.resource}
                reload={today.reload}
                openWork={openWork}
                openMatter={(matter) => openMatter(matter, "Work")}
                request={request}
                memberId={identity.membership.id}
                subjectKey={workSubject}
                capabilities={identity.capabilities}
                active={tab === "work" && route.type === "home"}
                available={() => workAvailable.current}
                deactivate={suspendWork}
                backHandler={screenBackRef}
              />
            </View>
            <View
              style={[
                styles.fill,
                (route.type !== "home" || tab !== "workspace") && {
                  display: "none",
                },
              ]}
            >
              <WorkspaceHubScreen
                companyName={identity.company.name}
                userName={identity.user.full_name}
                role={identity.membership.role}
                capabilities={identity.capabilities}
                onNavigate={navigateWorkspace}
                onStartTour={startMobileTour}
              />
            </View>
            {route.type === "quick-work" ? (
              <QuickWorkEditor
                repository={repository}
                parity={parity}
                dec22={dec22Parity}
                matter={route.matter}
                target={route.target}
                capabilities={identity.capabilities}
                guard={leaveGuard}
                onClose={completeQuickWork}
              />
            ) : route.type === "note" ? (
              <WorkspaceConductGate repository={conduct} action="notes">
                <NoteEditor
                  repository={repository}
                  matter={route.matter}
                  guard={leaveGuard}
                  initialBody={readTransientDraftBuffer(
                    principalKey,
                    `note:${route.matter.id}`,
                  )}
                  onBodyChange={(value) =>
                    writeTransientDraftBuffer(
                      principalKey,
                      `note:${route.matter.id}`,
                      value,
                    )
                  }
                  onDone={() => {
                    writeTransientDraftBuffer(
                      principalKey,
                      `note:${route.matter.id}`,
                      "",
                    );
                    completeNote();
                  }}
                  onCancel={() => {
                    const matterId = route.matter.id;
                    if (stack.length > 1) {
                      guarded(() => {
                        writeTransientDraftBuffer(
                          principalKey,
                          `note:${matterId}`,
                          "",
                        );
                        screenBackRef.current = null;
                        setStacks((previous) => ({
                          ...previous,
                          [tab]: previous[tab].slice(0, -1),
                        }));
                      });
                    }
                  }}
                />
              </WorkspaceConductGate>
            ) : route.type === "workspace-report" ? (
              <WorkspaceReportScreen
                key={JSON.stringify(route.subject)}
                subject={route.subject}
                repository={conduct}
                guard={leaveGuard}
                onClose={pop}
              />
            ) : route.type === "matter" ? (
              <View style={styles.fill}>
                <MatterScreen
                  key={`${route.matterId}:${revision}`}
                  repository={repository}
                  parity={parity}
                  dec22={dec22Parity}
                  asyncJobs={asyncJobs}
                  requestBytes={viewer?.requestBytes}
                  matterId={route.matterId}
                  initialSection={route.section}
                  initialActivitySub={route.activitySub}
                  canWrite={canWriteMatters}
                  capabilities={identity.capabilities}
                  currentMembershipId={identity.membership.id}
                  reportNote={(itemId) =>
                    push({
                      type: "workspace-report",
                      subject: {
                        kind: "note",
                        matter_id: route.matterId,
                        item_id: itemId,
                      },
                    })
                  }
                  reportAuthor={(itemId, membershipId) =>
                    push({
                      type: "workspace-report",
                      subject: {
                        kind: "user",
                        matter_id: route.matterId,
                        item_id: itemId,
                        source_kind: "note",
                        membership_id: membershipId,
                      },
                    })
                  }
                  onSectionChange={(section) =>
                    setStacks((previous) => ({
                      ...previous,
                      [tab]: previous[tab].map((item, index) =>
                        index === previous[tab].length - 1 &&
                        item.type === "matter"
                          ? { ...item, section }
                          : item,
                      ),
                    }))
                  }
                  files={{
                    request,
                    conduct,
                    companyId: identity.company.id,
                    userId: identity.user.id,
                    sessionKey,
                    matterId: route.matterId,
                    capabilities: identity.capabilities,
                    selectedFile,
                    cameraPermissionDeniedAtVersion:
                      currentCameraPermissionDenial?.expectedLifecycleVersion,
                    onChooseFile: (version) =>
                      onChooseFile(route.matterId, version),
                    onCapturePhoto: (version) =>
                      onCapturePhoto(route.matterId, version),
                    selectingFile,
                    selectionRevision,
                    readFileSelection,
                    onClearSelectedFile,
                    onOpenFile: (source) => push({ type: "viewer", source }),
                    onReportFile: (itemId) =>
                      push({
                        type: "workspace-report",
                        subject: {
                          kind: "file",
                          matter_id: route.matterId,
                          item_id: itemId,
                        },
                      }),
                    onReportUploader: (itemId, membershipId) =>
                      push({
                        type: "workspace-report",
                        subject: {
                          kind: "user",
                          matter_id: route.matterId,
                          item_id: itemId,
                          source_kind: "file",
                          membership_id: membershipId,
                        },
                      }),
                    currentMembershipId: identity.membership.id,
                    guard: leaveGuard,
                  }}
                  addNote={(matter) => push({ type: "note", matter })}
                  openQuickWork={(matter, target) =>
                    push({ type: "quick-work", matter, target })
                  }
                  openDraft={(draftId) =>
                    push({ type: "draft", matterId: route.matterId, draftId })
                  }
                  openCounsel={() =>
                    push({ type: "counsel", matterId: route.matterId })
                  }
                  openRecommendations={() =>
                    push({
                      type: "readthrough",
                      matterId: route.matterId,
                      target: { kind: "recommendations" },
                    })
                  }
                  openHearingPack={(hearingId) =>
                    push({
                      type: "readthrough",
                      matterId: route.matterId,
                      target: { kind: "pack", hearingId },
                    })
                  }
                  openAssistantForMatter={(m) =>
                    push({
                      type: "assistant",
                      initialScope: {
                        scope_type: "matter",
                        scope_id: m.id,
                        label: m.title,
                      },
                    })
                  }
                  openMatter={openMatter}
                  backHandler={screenBackRef}
                  cacheAdapter={currentMatterCache}
                />
              </View>
            ) : route.type === "counsel" ? (
              <CounselScreen
                key={`${identity.company.id}:${sessionKey}:${route.matterId}`}
                request={request}
                companyId={identity.company.id}
                matterId={route.matterId}
                guard={leaveGuard}
                backHandler={screenBackRef}
                dec22={dec22Parity}
                contractsIp={contractsIp}
                capabilities={identity.capabilities}
              />
            ) : route.type === "readthrough" ? (
              <ReadthroughScreen
                key={JSON.stringify([
                  identity.company.id,
                  sessionKey,
                  route.matterId,
                  route.target,
                ])}
                request={request}
                companyId={identity.company.id}
                matterId={route.matterId}
                target={route.target}
                guard={leaveGuard}
                backHandler={screenBackRef}
              />
            ) : route.type === "draft" ? (
              <DraftScreen
                key={`${route.matterId}:${route.draftId}`}
                repository={repository}
                parity={parity}
                asyncJobs={asyncJobs}
                canWrite={canWriteMatters}
                capabilities={identity.capabilities}
                matterId={route.matterId}
                draftId={route.draftId}
                initialEditBody={readTransientDraftBuffer(
                  principalKey,
                  `draft:${route.matterId}:${route.draftId}`,
                )}
                onEditBodyChange={(value) =>
                  writeTransientDraftBuffer(
                    principalKey,
                    `draft:${route.matterId}:${route.draftId}`,
                    value,
                  )
                }
              />
            ) : route.type === "inbox" ? (
              <InboxScreen
                request={request}
                guard={leaveGuard}
                onInboxChanged={() => setInboxSyncRev((n) => n + 1)}
                openTarget={(target, record) => {
                  if (record?.actionPath && openActionHref(record.actionPath)) {
                    return;
                  }
                  if (target.kind === "matter") {
                    push({
                      type: "matter",
                      matterId: target.id,
                      section: "Summary",
                    });
                  } else if (target.kind === "ip_docket") {
                    push({
                      type: "ip-hub",
                      initialDocketId: target.id,
                    });
                  } else {
                    handoffToTab("today");
                  }
                }}
              />
            ) : route.type === "account" ? (
              <AccountScreen
                identity={identity}
                request={request}
                onSignOut={onSignOut}
                localUnlock={localUnlock}
                headerContent={<NativeSourcesButton onPress={openSourceList} />}
                onStartTour={startMobileTour}
              />
            ) : route.type === "global-search" ? (
              <GlobalSearchScreen
                parity={parity}
                canCreateMatter={canWriteMatters}
                capabilities={identity.capabilities}
                onOpenMatter={(m) => openMatter(m)}
                onOpenClient={(id) => push({ type: "clients", initialClientId: id })}
                onOpenContract={(id) =>
                  push({ type: "contracts-hub", initialContractId: id })
                }
                onOpenNotice={(id) => push({ type: "notices", initialNoticeId: id })}
                onOpenAuthority={(id) =>
                  push({
                    type: "research",
                    initialTab: "search",
                    initialAuthorityId: id,
                  })
                }
                onQuickAction={(action) => {
                  switch (action.type) {
                    case "new-matter":
                      handoffToTab("matters", () =>
                        setCreateMatterSignal((n) => n + 1),
                      );
                      break;
                    case "matters":
                      handoffToTab("matters");
                      break;
                    case "calendar":
                      handoffToTab("calendar");
                      break;
                    case "work":
                      handoffToTab("work");
                      break;
                    case "assistant":
                      push({ type: "assistant" });
                      break;
                    case "research":
                      push({ type: "research", initialTab: "search" });
                      break;
                    case "statutes":
                      push({ type: "research", initialTab: "statutes" });
                      break;
                    case "pit-statutes":
                      push({ type: "pit-statutes" });
                      break;
                    case "brief-analyzer":
                      push({ type: "brief-analyzer" });
                      break;
                    case "litigation-analytics":
                      push({ type: "litigation-analytics" });
                      break;
                    case "cause-list":
                      push({ type: "cause-list" });
                      break;
                    case "case-tracking":
                      push({ type: "case-tracking" });
                      break;
                    case "litigant-lookup":
                      push({ type: "litigant-lookup" });
                      break;
                    case "court-cards":
                      push({ type: "court-cards" });
                      break;
                    case "related-matters":
                      push({ type: "related-matters" });
                      break;
                    case "active-alerts":
                      push({ type: "active-alerts" });
                      break;
                    case "notices":
                      push({ type: "notices" });
                      break;
                    case "intake":
                      push({ type: "intake" });
                      break;
                    case "clients":
                      push({ type: "clients" });
                      break;
                    case "contracts":
                      push({ type: "contracts-hub" });
                      break;
                    case "outside-counsel":
                      push({ type: "outside-counsel-hub" });
                      break;
                    case "vaults":
                      push({ type: "vaults" });
                      break;
                    case "knowledge":
                      push({ type: "knowledge" });
                      break;
                    case "agentic-workflows":
                      push({ type: "agentic-workflows" });
                      break;
                    case "shared-spaces":
                      push({ type: "shared-spaces" });
                      break;
                    case "bulk-matter-import":
                      push({ type: "bulk-matter-import" });
                      break;
                    case "bulk-matter-update":
                      push({ type: "bulk-matter-update" });
                      break;
                    case "admin-hub":
                      push({ type: "admin-hub" });
                      break;
                    case "notification-prefs":
                      push({ type: "notification-prefs" });
                      break;
                    case "product-guide":
                      push({ type: "product-guide" });
                      break;
                    case "ip-hub":
                      push({ type: "ip-hub", initialTab: action.initialTab });
                      break;
                  }
                }}
              />
            ) : route.type === "assistant" ? (
              <AssistantScreen
                key={
                  route.initialSessionId ??
                  route.initialScope?.scope_id ??
                  "assistant-home"
                }
                repo={aiResearch}
                companyId={identity.company.id}
                companyName={identity.company.name}
                capabilities={identity.capabilities}
                initialScope={route.initialScope}
                initialSessionId={route.initialSessionId}
                backHandler={screenBackRef}
                onActiveChatChange={setAssistantChatOpen}
                openMatter={(matterId) =>
                  push({ type: "matter", matterId, section: "Summary" })
                }
                openAuthority={(authorityId) =>
                  push({
                    type: "research",
                    initialTab: "search",
                    initialAuthorityId: authorityId,
                  })
                }
              />
            ) : route.type === "research" ? (
              <ResearchScreen
                key={`${route.initialTab ?? "search"}:${route.initialAuthorityId ?? ""}`}
                repo={aiResearch}
                capabilities={identity.capabilities}
                initialTab={route.initialTab}
                initialAuthorityId={route.initialAuthorityId}
                backHandler={screenBackRef}
              />
            ) : route.type === "pit-statutes" ? (
              <PointInTimeStatutesScreen
                repo={legalIntelVaults}
                backHandler={screenBackRef}
              />
            ) : route.type === "litigation-analytics" ? (
              <LitigationAnalyticsScreen repo={legalIntelVaults} />
            ) : route.type === "vaults" ? (
              <VaultsScreen
                key={route.initialVaultId ?? "all"}
                repo={legalIntelVaults}
                repository={repository}
                parity={parity}
                legalIntel={legalIntelVaults}
                requestBytes={viewer?.requestBytes}
                initialVaultId={route.initialVaultId}
                splitMode={isTablet}
                onOpenMatter={(matterId) =>
                  push({ type: "matter", matterId, section: "Summary" })
                }
                capabilities={identity.capabilities}
                backHandler={screenBackRef}
              />
            ) : route.type === "knowledge" ? (
              <KnowledgeScreen
                repo={legalIntelVaults}
                repository={repository}
                parity={parity}
                legalIntel={legalIntelVaults}
                requestBytes={viewer?.requestBytes}
                onOpenMatter={(matterId) =>
                  push({ type: "matter", matterId, section: "Summary" })
                }
                capabilities={identity.capabilities}
                onOpenDraft={(matterId, draftId) =>
                  push({ type: "draft", matterId, draftId })
                }
                backHandler={screenBackRef}
              />
            ) : route.type === "agentic-workflows" ? (
              <AgenticWorkflowsScreen
                key={route.initialWorkflowId ?? "all"}
                repo={workflowsSpacesAdmin}
                repository={repository}
                parity={parity}
                legalIntel={legalIntelVaults}
                requestBytes={viewer?.requestBytes}
                initialWorkflowId={route.initialWorkflowId}
                onOpenMatter={(matterId) =>
                  push({ type: "matter", matterId, section: "Summary" })
                }
                capabilities={identity.capabilities}
                backHandler={screenBackRef}
              />
            ) : route.type === "shared-spaces" ? (
              <SharedSpacesScreen
                key={route.initialSpaceId ?? "all"}
                repo={workflowsSpacesAdmin}
                repository={repository}
                parity={parity}
                legalIntel={legalIntelVaults}
                requestBytes={viewer?.requestBytes}
                initialSpaceId={route.initialSpaceId}
                capabilities={identity.capabilities}
                onOpenMatter={(matterId) =>
                  push({ type: "matter", matterId, section: "Summary" })
                }
                backHandler={screenBackRef}
              />
            ) : route.type === "brief-analyzer" ? (
              <BriefAnalyzerScreen
                repo={workflowsSpacesAdmin}
                repository={repository}
                parity={parity}
                asyncJobs={asyncJobs}
                legalIntel={legalIntelVaults}
                requestBytes={viewer?.requestBytes}
                draftState={readTransientBriefDraft(principalKey)}
                onDraftChange={(draft) =>
                  writeTransientBriefDraft(principalKey, draft)
                }
                onOpenMatter={(matterId) =>
                  push({ type: "matter", matterId, section: "Summary" })
                }
                onOpenAuthority={(authorityId) =>
                  push({
                    type: "research",
                    initialTab: "search",
                    initialAuthorityId: authorityId,
                  })
                }
              />
            ) : route.type === "product-guide" ? (
              <ProductGuideScreen
                repo={workflowsSpacesAdmin}
                onNavigate={navigateWorkspace}
                onStartTour={startMobileTour}
                onOpenTab={(coreTab) => {
                  if (coreTab === "today") handoffToTab("today");
                  else if (coreTab === "matters") handoffToTab("matters");
                  else handoffToTab("calendar");
                }}
              />
            ) : route.type === "admin-hub" ? (
              <AdminGovernanceScreen
                repo={workflowsSpacesAdmin}
                request={request}
                capabilities={identity.capabilities}
                actorRole={identity.membership.role}
                actorMembershipId={identity.membership.id}
                backHandler={screenBackRef}
              />
            ) : route.type === "billing-checkout" ? (
              <BillingCheckoutScreen
                repo={billingRepo}
                request={request}
                capabilities={identity.capabilities}
                requestBytes={viewer?.requestBytes}
                initialCheckoutSessionId={route.checkoutSessionId}
                initialReturnStatus={route.returnStatus}
              />
            ) : route.type === "cause-list" ? (
              <CauseListScreen
                key={`${route.initialDate ?? "today"}:${route.initialCourt ?? ""}`}
                parity={parity}
                dec22={dec22Parity}
                asyncJobs={asyncJobs}
                requestBytes={viewer?.requestBytes}
                canWrite={canWriteMatters}
                cacheScope={cacheScope}
                initialDate={route.initialDate}
                initialCourt={route.initialCourt}
                onOpenMatter={openMatter}
              />
            ) : route.type === "case-tracking" ? (
              <CaseTrackingScreen
                parity={parity}
                dec22={dec22Parity}
                asyncJobs={asyncJobs}
                requestBytes={viewer?.requestBytes}
                onOpenMatter={openMatter}
                backHandler={screenBackRef}
              />
            ) : route.type === "active-alerts" ? (
              <ActiveAlertsScreen
                dec22={dec22Parity}
                capabilities={identity.capabilities}
                onOpenMatter={openMatter}
                onOpenHref={openActionHref}
                backHandler={screenBackRef}
              />
            ) : route.type === "court-cards" ? (
              <CourtMonitoringCardsScreen
                dec22={dec22Parity}
                capabilities={identity.capabilities}
                onOpenMattersQuery={(q) => {
                  handoffToTab("matters", () =>
                    setMattersFilter((prev) => ({ query: q, rev: prev.rev + 1 })),
                  );
                }}
                backHandler={screenBackRef}
              />
            ) : route.type === "related-matters" ? (
              <RelatedMattersSearchScreen
                dec22={dec22Parity}
                capabilities={identity.capabilities}
                onOpenMatter={openMatter}
              />
            ) : route.type === "bulk-matter-import" ? (
              <BulkMatterImportScreen
                repo={mattersBulkLitigant}
                capabilities={identity.capabilities}
                onImported={() => setRevision((value) => value + 1)}
                onOpenMatter={openMatter}
              />
            ) : route.type === "bulk-matter-update" ? (
              <BulkMatterUpdateScreen
                repo={mattersBulkLitigant}
                capabilities={identity.capabilities}
                onUpdated={() => setRevision((value) => value + 1)}
              />
            ) : route.type === "litigant-lookup" ? (
              <LitigantLookupScreen
                key={route.initialQuery ?? "litigant-lookup"}
                repo={mattersBulkLitigant}
                dec22={dec22Parity}
                capabilities={identity.capabilities}
                initialQuery={route.initialQuery}
                onOpenMatter={openMatter}
                onOpenAuthority={(authorityId) =>
                  push({
                    type: "research",
                    initialTab: "search",
                    initialAuthorityId: authorityId,
                  })
                }
              />
            ) : route.type === "clients" ? (
              <ClientsScreen
                key={route.initialClientId ?? "all"}
                parity={parity}
                capabilities={identity.capabilities}
                initialClientId={route.initialClientId}
                onOpenMatter={openMatter}
                backHandler={screenBackRef}
              />
            ) : route.type === "notices" ? (
              <NoticesScreen
                key={route.initialNoticeId ?? "all"}
                parity={parity}
                capabilities={identity.capabilities}
                requestBytes={viewer?.requestBytes}
                initialNoticeId={route.initialNoticeId}
                onOpenMatter={openMatter}
                backHandler={screenBackRef}
              />
            ) : route.type === "intake" ? (
              <IntakeScreen
                parity={parity}
                capabilities={identity.capabilities}
                onOpenMatter={openMatter}
                backHandler={screenBackRef}
              />
            ) : route.type === "contracts-hub" ? (
              <ContractsHubScreen
                key={route.initialContractId ?? "all"}
                repo={contractsIp}
                asyncJobs={asyncJobs}
                requestBytes={viewer?.requestBytes}
                capabilities={identity.capabilities}
                initialContractId={route.initialContractId}
                backHandler={screenBackRef}
              />
            ) : route.type === "ip-hub" ? (
              <IpSuiteScreen
                key={`${route.initialDocketId ?? "all"}:${route.initialTab ?? "portfolio"}`}
                repo={contractsIp}
                requestBytes={viewer?.requestBytes}
                capabilities={identity.capabilities}
                initialDocketId={route.initialDocketId}
                initialTab={route.initialTab}
                backHandler={screenBackRef}
                onOpenIpDocket={(id) =>
                  push({ type: "source", source: { kind: "ip_docket", id } })
                }
              />
            ) : route.type === "outside-counsel-hub" ? (
              <OutsideCounselHubScreen
                repo={contractsIp}
                dec22={dec22Parity}
                parity={parity}
                capabilities={identity.capabilities}
              />
            ) : route.type === "notification-prefs" ? (
              <NotificationPrefsScreen repo={contractsIp} />
            ) : route.type === "source-list" ? null : route.type ===
              "source" ? (
              <SourceRecordDetailScreen
                repository={sources}
                source={route.source}
                locator={route.locator}
              />
            ) : route.type === "viewer" ? (
              <PrivateViewerRoute
                source={route.source}
                ports={viewerPorts}
                onClose={pop}
              />
            ) : null}
          </PrivateErrorBoundary>
        </View>
        <InteractiveMobileTour
          visible={tourOpen && route.type !== "viewer"}
          steps={tourSteps}
          stepIndex={tourStepIndex}
          onSelectStep={selectMobileTourStep}
          onExploreStep={exploreMobileTourStep}
          onDismiss={dismissMobileTour}
          onFinish={finishMobileTour}
        />
        {!isTablet && showNavChrome ? (
          <View
            testID="phone-bottom-tabs"
            accessibilityRole="tablist"
            style={{
              flexDirection: "row",
              borderTopWidth: 1,
              borderTopColor: colors.line,
              backgroundColor: colors.surface,
              paddingTop: 4,
              paddingBottom: 2,
            }}
          >
            {tabs.map((item) => {
              const selected = tab === item.key;
              return (
                <Pressable
                  testID={`tab-${item.key}`}
                  key={item.key}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  onPress={() => onPressTabItem(item.key)}
                  style={({ pressed }) => ({
                    flex: 1,
                    minWidth: 0,
                    minHeight: 56,
                    paddingHorizontal: 2,
                    paddingVertical: 6,
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 4,
                    opacity: pressed ? 0.72 : 1,
                  })}
                >
                  <View
                    style={{
                      width: 44,
                      height: 28,
                      borderRadius: radii.pill,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: selected ? colors.tonal : "transparent",
                    }}
                  >
                    <ChamberIcon
                      name={selected ? item.activeIcon : item.icon}
                      size={20}
                      color={selected ? colors.brand : colors.muted}
                    />
                  </View>
                  <Text
                    numberOfLines={1}
                    style={{
                      color: selected ? colors.brand : colors.muted,
                      fontFamily: selected ? fonts.sansSemiBold : fonts.sansMedium,
                      fontSize: 12,
                      lineHeight: 14,
                      textAlign: "center",
                      letterSpacing: 0,
                    }}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
        </View>
      </View>
    </SafeAreaView>
    </ToastProvider>
  );
}

type PrivateViewerModule = typeof import("../viewer/PrivateDocumentViewer");
let privateViewer: { module: PrivateViewerModule } | { failed: true } | null =
  null;

// Metro bundles the renderer and PDF assets without evaluating them at launch.
// A module that fails to initialise stays failed until the app restarts, so
// the first failure is kept and the route renders a way back instead of
// throwing during render.
function loadPrivateViewer(): PrivateViewerModule | null {
  if (!privateViewer)
    try {
      privateViewer = {
        module:
          require("../viewer/PrivateDocumentViewer") as PrivateViewerModule,
      };
    } catch (error) {
      privateViewer = { failed: true };
      // Observable without exposing document data: the module, not a source.
      console.warn(
        JSON.stringify({
          event: "private_viewer_unavailable",
          error: error instanceof Error ? error.name : typeof error,
        }),
      );
    }
  return "module" in privateViewer ? privateViewer.module : null;
}

function PrivateViewerRoute(props: PrivateDocumentViewerProps) {
  const viewer = loadPrivateViewer();
  if (viewer) return <viewer.PrivateDocumentViewer {...props} />;
  return (
    <View
      testID="private-viewer-unavailable"
      style={[styles.content, { flex: 1, justifyContent: "center" }]}
    >
      <Text accessibilityRole="alert" style={styles.heading}>
        Document reader unavailable
      </Text>
      <Text style={styles.body}>
        The document reader could not start. Restart CaseOps, then open the
        document again.
      </Text>
      <NativeButton
        label="Close"
        testID="private-viewer-close"
        onPress={props.onClose}
      />
    </View>
  );
}

function NativeSourcesButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      testID="account-ip-records"
      accessibilityRole="button"
      accessibilityLabel="Source records"
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        {
          minHeight: target,
          paddingVertical: 13,
          paddingHorizontal: 14,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          backgroundColor: pressed ? colors.surfaceMuted : colors.surface,
        },
      ]}
    >
      <View
        style={{
          width: 34,
          height: 34,
          borderRadius: radii.md,
          backgroundColor: colors.tonal,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <ChamberIcon
          name="shield-checkmark-outline"
          color={colors.brand}
          size={18}
        />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          style={{
            color: colors.ink,
            fontFamily: fonts.sansSemiBold,
            fontSize: 15,
            lineHeight: 20,
          }}
        >
          Source records
        </Text>
        <Text style={styles.label}>
          IP dockets, court orders & official filings
        </Text>
      </View>
      <ChamberIcon name="chevron-forward" color={colors.muted} size={18} />
    </Pressable>
  );
}
