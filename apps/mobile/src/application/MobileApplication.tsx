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
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { colors, fonts, styles, target } from "../components/theme";
import { NativeButton } from "../components/NativeControls";
import { PrivateErrorBoundary } from "../components/PrivateErrorBoundary";
import {
  navigateRecordLink,
  type RecordLinkInbox,
} from "../domain/record-links";
import { selectTab } from "../domain/tab-selection";
import type { Matter, MatterRef, WorkItem } from "../domain/contracts";
import { createRepository } from "../domain/repository";
import { createWorkspaceParityRepository } from "../domain/workspace-parity";
import { createAiResearchRepository } from "../domain/ai-research";
import { createContractsIpOpsRepository } from "../domain/contracts-ip-ops";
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
import { useResource } from "./useResource";
import { WorkspaceConductGate } from "./WorkspaceConductGate";

import type {
  LeaveGuard,
  MatterSection,
  MobileApplicationProps,
} from "./types";

import { TodayScreen } from "./screens/TodayScreen";
import { MattersScreen } from "./screens/MattersScreen";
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
  ClientsScreen,
  IntakeScreen,
  NoticesScreen,
} from "./screens/PracticeOpsScreen";
import {
  ContractsHubScreen,
  IpSuiteScreen,
  NotificationPrefsScreen,
  OutsideCounselHubScreen,
} from "./screens/ContractsIpScreen";

export type { MobileApplicationProps } from "./types";

type Tab = "today" | "matters" | "calendar" | "work" | "workspace";

type Route =
  | { type: "home" }
  | { type: "matter"; matterId: string; section: MatterSection }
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
    }
  | {
      type: "research";
      initialTab?: ResearchTab;
      initialAuthorityId?: string;
    }
  | { type: "cause-list"; initialDate?: string }
  | { type: "case-tracking" }
  | { type: "clients"; initialClientId?: string }
  | { type: "notices"; initialNoticeId?: string }
  | { type: "intake" }
  | { type: "contracts-hub"; initialContractId?: string }
  | { type: "ip-hub" }
  | { type: "outside-counsel-hub" }
  | { type: "notification-prefs" };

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
    label: "Work",
    icon: "checkbox-outline",
    activeIcon: "checkbox",
  },
  {
    key: "workspace",
    label: "Workspace",
    icon: "grid-outline",
    activeIcon: "grid",
  },
];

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
  onSignOut,
}: MobileApplicationProps) {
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
  const [tab, setTab] = useState<Tab>("today");
  const [sourceKind, setSourceKind] = useState<SourceKind>("ip_docket");
  const sourceListInstance = useRef(0);
  const [stacks, setStacks] = useState<Record<Tab, Route[]>>({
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
  });
  const stack = stacks[tab],
    route = stack[stack.length - 1];
  const currentCameraPermissionDenial =
    cameraPermissionDenial &&
    route.type === "matter" &&
    route.section === "Files" &&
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
  const guarded = (action: () => void) => {
    const leave = () => {
      // Invalidate retained Work callbacks before React commits navigation.
      workAvailable.current = false;
      suspendWork.current?.();
      action();
    };
    return leaveGuard.current ? leaveGuard.current(leave) : leave();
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
  const openRecordLink = () => {
    if (!recordLinks) return;
    const { inbox, binding } = recordLinks;
    navigateRecordLink(
      inbox,
      binding,
      identity,
      sessionKey,
      guarded,
      (target) => {
        setStacks((previous) => ({
          ...previous,
          [tab]: [...previous[tab], target],
        }));
      },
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
      guarded(() =>
        setStacks((previous) => ({
          ...previous,
          [tab]: previous[tab].slice(0, -1),
        })),
      );
  }, [tab, stack.length]);
  const screenBackRef = useRef<(() => boolean) | null>(null);
  const [revision, setRevision] = useState(0);
  const today = useResource(`today:${revision}`, (signal) =>
    repository.today(signal),
  );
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
  const backRef = useRef(pop);
  backRef.current = pop;
  const swipe = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (event, gesture) =>
          Platform.OS === "ios" &&
          event.nativeEvent.pageX - gesture.dx < 24 &&
          gesture.dx > 30 &&
          Math.abs(gesture.dy) < 20,
        onPanResponderRelease: (_event, gesture) => {
          if (gesture.dx > 70) backRef.current();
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
      case "case-tracking":
        push({ type: "case-tracking" });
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
      const parentStack = previous[tab].slice(0, -1);
      const lastIndex = parentStack.length - 1;
      return {
        ...previous,
        [tab]: parentStack.map((item, index) =>
          index === lastIndex && item.type === "matter"
            ? { ...item, section: "Work" }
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
  const canWriteMatters = identity.capabilities.includes("matters:write");
  return (
    <SafeAreaView
      style={[styles.fill, { backgroundColor: colors.sidebar }]}
      edges={["top", "left", "right", "bottom"]}
    >
      <View style={styles.fill} {...swipe.panHandlers}>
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
            {linkState.pending ? (
              <NativeButton
                label="Open record link"
                testID="record-link-open"
                onPress={openRecordLink}
              />
            ) : null}
          </View>
        ) : null}
        {route.type !== "viewer" ? (
          <View
            style={{
              backgroundColor: colors.sidebar,
              borderBottomWidth: 1,
              borderBottomColor: colors.sidebarLine,
              paddingHorizontal: 14,
              paddingVertical: 8,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
            }}
          >
            {stack.length > 1 ? (
              <Pressable
                onPress={pop}
                accessibilityRole="button"
                accessibilityLabel="Back"
                testID="back"
                style={({ pressed }) => ({
                  minWidth: target,
                  minHeight: target,
                  justifyContent: "center",
                  alignItems: "center",
                  opacity: pressed ? 0.65 : 1,
                })}
              >
                <Ionicons
                  name="chevron-back"
                  size={24}
                  color={colors.sidebarText}
                />
              </Pressable>
            ) : null}
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                numberOfLines={1}
                style={{
                  color: colors.sidebarText,
                  fontFamily: fonts.serif,
                  fontSize: 19,
                  lineHeight: 23,
                  fontWeight: "700",
                }}
              >
                CaseOps
              </Text>
              <Text
                numberOfLines={1}
                style={{
                  color: colors.sidebarMuted,
                  fontSize: 12,
                  lineHeight: 16,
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
                  borderRadius: 6,
                  backgroundColor: pressed ? colors.sidebarActive : "transparent",
                })}
              >
                <Ionicons
                  name="search-outline"
                  size={21}
                  color={colors.sidebarText}
                />
              </Pressable>
            ) : null}
            {route.type !== "inbox" ? (
              <Pressable
                testID="notifications-open"
                onPress={() => push({ type: "inbox" })}
                accessibilityRole="button"
                accessibilityLabel="Notifications"
                style={({ pressed }) => ({
                  minWidth: target,
                  minHeight: target,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 6,
                  backgroundColor: pressed ? colors.sidebarActive : "transparent",
                })}
              >
                <Ionicons
                  name="notifications-outline"
                  size={21}
                  color={colors.sidebarText}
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
                  borderRadius: 6,
                  backgroundColor: pressed ? colors.sidebarActive : "transparent",
                })}
              >
                <Ionicons
                  name="person-circle-outline"
                  size={23}
                  color={colors.sidebarText}
                />
              </Pressable>
            ) : null}
          </View>
        ) : null}
        <View style={styles.fill}>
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
                search={() => setTab("matters")}
                openGlobalSearch={() => push({ type: "global-search" })}
                openAssistant={() => push({ type: "assistant" })}
                openResearch={() => push({ type: "research", initialTab: "search" })}
                openCauseList={() => push({ type: "cause-list" })}
                openIpHub={() => push({ type: "ip-hub" })}
              />
            </View>
            <View
              style={[
                styles.fill,
                (route.type !== "home" || tab !== "matters") && {
                  display: "none",
                },
              ]}
            >
              <MattersScreen
                repository={repository}
                parity={parity}
                canWrite={canWriteMatters}
                active={tab === "matters" && route.type === "home"}
                openMatter={openMatter}
              />
            </View>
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
                active={tab === "calendar" && route.type === "home"}
                openMatter={openMatter}
                openSource={(source) => push({ type: "source", source })}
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
                onNavigate={navigateWorkspace}
              />
            </View>
            {route.type === "quick-work" ? (
              <QuickWorkEditor
                repository={repository}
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
                  onDone={completeNote}
                  onCancel={pop}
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
              <MatterScreen
                key={`${route.matterId}:${revision}`}
                repository={repository}
                parity={parity}
                matterId={route.matterId}
                initialSection={route.section}
                canWrite={canWriteMatters}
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
              />
            ) : route.type === "counsel" ? (
              <CounselScreen
                key={`${identity.company.id}:${sessionKey}:${route.matterId}`}
                request={request}
                companyId={identity.company.id}
                matterId={route.matterId}
                guard={leaveGuard}
                backHandler={screenBackRef}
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
                repository={repository}
                parity={parity}
                canWrite={canWriteMatters}
                matterId={route.matterId}
                draftId={route.draftId}
              />
            ) : route.type === "inbox" ? (
              <InboxScreen
                request={request}
                guard={leaveGuard}
                openTarget={(target) =>
                  target.kind === "matter"
                    ? push({
                        type: "matter",
                        matterId: target.id,
                        section: "Summary",
                      })
                    : push({
                        type: "source",
                        source: { kind: "ip_docket", id: target.id },
                      })
                }
              />
            ) : route.type === "account" ? (
              <AccountScreen
                identity={identity}
                request={request}
                onSignOut={onSignOut}
                localUnlock={localUnlock}
                headerContent={<NativeSourcesButton onPress={openSourceList} />}
              />
            ) : route.type === "global-search" ? (
              <GlobalSearchScreen
                parity={parity}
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
                      setTab("matters");
                      setStacks((prev) => ({ ...prev, matters: [{ type: "home" }] }));
                      break;
                    case "assistant":
                      push({ type: "assistant" });
                      break;
                    case "research":
                      push({ type: "research", initialTab: "search" });
                      break;
                    case "cause-list":
                      push({ type: "cause-list" });
                      break;
                    case "notices":
                      push({ type: "notices" });
                      break;
                    case "intake":
                      push({ type: "intake" });
                      break;
                  }
                }}
              />
            ) : route.type === "assistant" ? (
              <AssistantScreen
                repo={aiResearch}
                companyId={identity.company.id}
                companyName={identity.company.name}
                initialScope={route.initialScope}
              />
            ) : route.type === "research" ? (
              <ResearchScreen
                repo={aiResearch}
                initialTab={route.initialTab}
                initialAuthorityId={route.initialAuthorityId}
              />
            ) : route.type === "cause-list" ? (
              <CauseListScreen
                parity={parity}
                initialDate={route.initialDate}
              />
            ) : route.type === "case-tracking" ? (
              <CaseTrackingScreen parity={parity} onOpenMatter={openMatter} />
            ) : route.type === "clients" ? (
              <ClientsScreen
                parity={parity}
                initialClientId={route.initialClientId}
                onOpenMatter={openMatter}
              />
            ) : route.type === "notices" ? (
              <NoticesScreen
                parity={parity}
                initialNoticeId={route.initialNoticeId}
                onOpenMatter={openMatter}
              />
            ) : route.type === "intake" ? (
              <IntakeScreen parity={parity} onOpenMatter={openMatter} />
            ) : route.type === "contracts-hub" ? (
              <ContractsHubScreen
                repo={contractsIp}
                initialContractId={route.initialContractId}
              />
            ) : route.type === "ip-hub" ? (
              <IpSuiteScreen
                repo={contractsIp}
                onOpenIpDocket={(id) =>
                  push({ type: "source", source: { kind: "ip_docket", id } })
                }
              />
            ) : route.type === "outside-counsel-hub" ? (
              <OutsideCounselHubScreen repo={contractsIp} />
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
        {route.type !== "note" &&
        route.type !== "quick-work" &&
        route.type !== "workspace-report" &&
        route.type !== "viewer" ? (
          <View
            style={{
              flexDirection: "row",
              borderTopWidth: 1,
              borderTopColor: colors.line,
              backgroundColor: colors.surface,
              paddingTop: 2,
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
                  onPress={() => selectTab(tab, item.key, guarded, setTab)}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    minHeight: 64,
                    paddingHorizontal: 2,
                    paddingVertical: 6,
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 3,
                    borderTopWidth: 2,
                    borderTopColor: selected ? colors.brand : "transparent",
                  }}
                >
                  <View
                    style={{
                      width: 48,
                      height: 26,
                      borderRadius: Platform.OS === "android" ? 13 : 6,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: selected ? colors.tonal : "transparent",
                    }}
                  >
                    <Ionicons
                      name={selected ? item.activeIcon : item.icon}
                      size={20}
                      color={selected ? colors.brand : colors.muted}
                    />
                  </View>
                  <Text
                    numberOfLines={1}
                    style={{
                      color: selected ? colors.brand : colors.muted,
                      fontSize: 11,
                      lineHeight: 15,
                      textAlign: "center",
                      fontWeight: selected ? "700" : "500",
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
    </SafeAreaView>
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
      style={{
        minHeight: target,
        padding: 16,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
      }}
    >
      <Ionicons
        name="shield-checkmark-outline"
        color={colors.brand}
        size={22}
      />
      <Text style={styles.body}>Source records</Text>
      <Ionicons name="chevron-forward" color={colors.brand} size={18} />
    </Pressable>
  );
}
