import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { RefObject } from "react";
import Constants from "expo-constants";
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  View,
} from "react-native";
import { NativeButton, NativeSegments } from "../../components/NativeControls";
import { NativeDatePicker } from "../../components/NativeDatePicker";
import {
  ActionChip,
  FilterChipRow,
  RecordPickerField,
  RecordPickerSheet,
  formatEnumLabel,
} from "../../components/BoundRegister";
import { colors, styles } from "../../components/theme";
import { StableTextInput } from "../../components/StableTextInput";
import { localDay } from "../../domain/contracts";
import type { Matter } from "../../domain/contracts";
import {
  COMMON_HEARING_TIMEZONES,
  createQuickWorkController,
  hearingModes,
  hearingStatuses,
  taskStatuses,
} from "../../domain/quick-work";
import type { QuickTarget } from "../../domain/quick-work";
import {
  validateVcMeetingUrl,
  type Dec22ParityRepository,
} from "../../domain/dec22-parity";
import type { Repository } from "../../domain/repository";
import type { WorkspaceParityRepository } from "../../domain/workspace-parity";
import type { LeaveGuard } from "../types";

export function QuickWorkEditor({
  repository,
  parity,
  dec22,
  matter,
  target,
  capabilities,
  guard,
  onClose,
}: {
  repository: Repository;
  parity?: WorkspaceParityRepository;
  dec22?: Dec22ParityRepository;
  matter: Matter;
  target: QuickTarget;
  capabilities: readonly string[];
  guard: RefObject<LeaveGuard | null>;
  onClose: () => void;
}) {
  const isAutomatedTest = Boolean(Constants.expoConfig?.extra?.automatedTest);
  const [showTypedDate, setShowTypedDate] = useState(isAutomatedTest);
  const [customTimezoneMode, setCustomTimezoneMode] = useState(false);
  const [vcSuggestBusy, setVcSuggestBusy] = useState(false);
  const [vcSuggestNote, setVcSuggestNote] = useState<string | null>(null);
  const [assigneePickerOpen, setAssigneePickerOpen] = useState(false);
  const [pickedAssigneeLabel, setPickedAssigneeLabel] = useState<string | null>(
    null,
  );
  const activeControllerRef = useRef<ReturnType<typeof createQuickWorkController> | null>(null);
  const vcLookupEpochRef = useRef(0);
  const vcBusyRef = useRef(false);

  const controller = useMemo(
    () =>
      createQuickWorkController(
        repository.quickWork,
        matter,
        target,
        capabilities,
      ),
    [repository, matter, target, capabilities],
  );
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  useEffect(() => {
    activeControllerRef.current = controller;
    vcLookupEpochRef.current += 1;
    vcBusyRef.current = false;
    setVcSuggestBusy(false);
    setPickedAssigneeLabel(null);
    void controller.load();
    return () => {
      vcLookupEpochRef.current += 1;
      if (activeControllerRef.current === controller) {
        activeControllerRef.current = null;
      }
      controller.dispose();
    };
  }, [controller]);
  useEffect(() => {
    const blocked = (onCancel?: () => void) =>
      Alert.alert(
        "Save in progress",
        "Wait for the current operation before leaving.",
        [{ text: "OK", onPress: () => onCancel?.() }],
      );
    const leaveGuard = (leave: () => void, onCancel?: () => void) => {
      const decision = controller.leaveDecision();
      if (decision === "blocked") {
        blocked(onCancel);
        return;
      }
      if (decision === "closed") {
        onCancel?.();
        return;
      }
      if (decision === "confirm") {
        const current = controller.getSnapshot();
        Alert.alert(
          current.outcome?.state === "unknown"
            ? "Save outcome unknown"
            : "Leave editor?",
          current.outcome?.state === "unknown"
            ? "This request may already be saved. Leaving does not cancel or replay it. Review current Matter work before starting anything new."
            : "Unsaved fields are held only in memory. Leaving discards them.",
          [
            { text: "Stay", style: "cancel", onPress: () => onCancel?.() },
            {
              text: "Leave editor",
              style: "destructive",
              onPress: () => {
                if (
                  !controller.leave(true, leave) &&
                  controller.leaveDecision() === "blocked"
                )
                  blocked(onCancel);
              },
            },
          ],
        );
      } else controller.leave(false, leave);
    };
    guard.current = leaveGuard as LeaveGuard;
    return () => {
      if (guard.current === (leaveGuard as LeaveGuard)) guard.current = null;
    };
  }, [controller, guard]);
  const task = target.kind === "task";
  const busy = state.phase === "loading" || state.phase === "saving";
  const editing = state.phase === "editing";
  const technicalKeys = new Set([
    "due_on",
    "hearing_on",
    "hearing_time",
    "timezone",
    "meeting_url",
  ]);
  const field = (
    key: string,
    label: string,
    maximum = 255,
    multiline = false,
    editable = true,
  ) => {
    const technical = technicalKeys.has(key);
    return (
      <View key={key} style={{ gap: 5 }}>
        <Text style={styles.fieldLabel}>{label}</Text>
        <StableTextInput
          testID={`quick-${key}`}
          accessibilityLabel={label}
          value={state.fields[key] || ""}
          onChangeText={(value) => controller.change(key, value)}
          editable={editing && editable}
          maxLength={maximum}
          multiline={multiline}
          textAlignVertical={multiline ? "top" : "center"}
          autoCapitalize={technical ? "none" : "sentences"}
          autoCorrect={!technical}
          style={[styles.field, multiline && { minHeight: 100 }]}
        />
      </View>
    );
  };
  const select = (key: string, label: string, values: readonly string[]) =>
    editing ? (
      <NativeSegments
        label={label}
        value={state.fields[key]}
        options={values.map((value) => ({
          value,
          label: formatEnumLabel(value),
        }))}
        onChange={(value) => controller.change(key, value)}
      />
    ) : (
      <Text style={styles.label}>
        {label}: {formatEnumLabel(state.fields[key] ?? "")}
      </Text>
    );

  const currentTz = state.fields.timezone || "Asia/Kolkata";
  const isPresetTz = COMMON_HEARING_TIMEZONES.some(
    (item) => item.value === currentTz,
  );
  const showCustomTimezone =
    customTimezoneMode || (!isPresetTz && Boolean(state.fields.timezone));

  return (
    <KeyboardAvoidingView
      style={styles.fill}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        testID="quick-work-editor"
        automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
      >
        <View style={{ gap: 4 }}>
          <Text style={styles.sectionLabel}>
            {task ? "MATTER TASK" : "COURT HEARING"}
          </Text>
          <Text accessibilityRole="header" style={styles.title}>
            {target.id ? "Edit" : "Add"} {task ? "task" : "hearing"}
          </Text>
        </View>
        {state.contentAvailable && state.matter ? (
          <View style={styles.card}>
            <Text style={styles.mono}>{state.matter.matter_code}</Text>
            <Text style={styles.heading}>{state.matter.title}</Text>
          </View>
        ) : null}
        {busy ? (
          <View style={styles.surfaceInset}>
            <Text accessibilityLiveRegion="polite" style={styles.muted}>
              {state.phase === "saving"
                ? "Checking current state and saving once"
                : "Loading current work"}
            </Text>
          </View>
        ) : null}
        {!state.contentAvailable ? (
          <View style={styles.surfaceInset}>
            <Text testID="quick-content-unavailable" style={styles.muted}>
              Current work is hidden until access and record state can be
              verified.
            </Text>
          </View>
        ) : task ? (
          <View style={[styles.card, { gap: 14 }]}>
            {field("title", "Task title")}
            {field("description", "Description", 4000, true)}
            <View style={{ gap: 6 }}>
              <Text style={styles.fieldLabel}>
                Due date{state.fields.due_on ? ` · ${state.fields.due_on}` : " (optional)"}
              </Text>
              {editing ? (
                <NativeDatePicker
                  value={
                    /^\d{4}-\d{2}-\d{2}$/.test(state.fields.due_on || "")
                      ? state.fields.due_on
                      : localDay()
                  }
                  label="Choose due date"
                  confirmLabel="Set due date"
                  onChange={(picked) => controller.change("due_on", picked)}
                  onClear={
                    state.fields.due_on
                      ? () => controller.change("due_on", "")
                      : undefined
                  }
                  onInvalidDate={() => {}}
                />
              ) : null}
              <ActionChip
                testID="quick-due-type-date-toggle"
                label={showTypedDate ? "Hide typed date" : "Type date"}
                icon="create-outline"
                variant="ghost"
                disabled={!editing}
                onPress={() => setShowTypedDate((v) => !v)}
              />
              {showTypedDate || isAutomatedTest ? (
                <View style={{ gap: 5 }}>
                  <Text style={styles.fieldLabel}>
                    Due date (YYYY-MM-DD, optional)
                  </Text>
                  <StableTextInput
                    testID="quick-due_on"
                    accessibilityLabel="Due date (YYYY-MM-DD, optional)"
                    value={state.fields.due_on || ""}
                    onChangeText={(value) => controller.change("due_on", value)}
                    editable={editing}
                    maxLength={10}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={styles.field}
                  />
                </View>
              ) : null}
            </View>
            {select("status", "Task status", taskStatuses)}
            {select("priority", "Priority", [
              "low",
              "medium",
              "high",
              "urgent",
            ])}
            {(() => {
              const selectedOwnerId = (
                state.fields.owner_membership_id || ""
              ).trim();
              const matchedAssignee = state.availableAssignees.find(
                (m) => m.membership_id === selectedOwnerId,
              );
              const ownerLabel = !selectedOwnerId
                ? null
                : matchedAssignee?.full_name ??
                  pickedAssigneeLabel ??
                  (selectedOwnerId === state.record?.owner_membership_id
                    ? state.record?.owner_name
                    : null) ??
                  "Assigned team member";
              const ownerSubtitle = matchedAssignee
                ? [formatEnumLabel(matchedAssignee.role), matchedAssignee.email]
                    .filter(Boolean)
                    .join(" · ")
                : null;
              return (
                <>
                  <RecordPickerField
                    testID="quick-task-assignee-trigger"
                    clearTestID="quick-task-assignee-clear"
                    label="Assignee"
                    valueLabel={ownerLabel}
                    valueSubtitle={ownerSubtitle}
                    placeholder="Unassigned — tap to assign a team member"
                    disabled={!editing}
                    onPress={() => setAssigneePickerOpen(true)}
                    onClear={
                      editing && selectedOwnerId
                        ? () => {
                            setPickedAssigneeLabel(null);
                            controller.change("owner_membership_id", "");
                          }
                        : undefined
                    }
                  />
                  <RecordPickerSheet
                    testID="quick-task-assignee-picker"
                    visible={assigneePickerOpen}
                    title="Assign task"
                    subtitle="Select an eligible team member or clear to leave unassigned."
                    searchPlaceholder="Search teammates by name or email..."
                    selectedId={selectedOwnerId || null}
                    selectedLabel={ownerLabel}
                    allowClear
                    loadPage={async (query, _cursor, signal) => {
                      const needle = query.trim().toLowerCase();
                      let pool = state.availableAssignees.filter(
                        (m) => m.is_active,
                      );
                      if (pool.length === 0 && parity) {
                        const users = await parity.listCompanyUsers(signal);
                        pool = users
                          .filter((u) => u.membership_active && u.user_active)
                          .map((u) => ({
                            membership_id: u.membership_id,
                            user_id: u.user_id,
                            full_name: u.full_name,
                            email: u.email,
                            role: u.role,
                            is_active: true,
                          }));
                      }
                      const filtered = needle
                        ? pool.filter(
                            (m) =>
                              m.full_name.toLowerCase().includes(needle) ||
                              m.email.toLowerCase().includes(needle) ||
                              m.role.toLowerCase().includes(needle),
                          )
                        : pool;
                      return {
                        items: filtered.map((m) => ({
                          id: m.membership_id,
                          title: m.full_name,
                          subtitle: [formatEnumLabel(m.role), m.email]
                            .filter(Boolean)
                            .join(" · "),
                          badgeStatus: "active",
                        })),
                        nextCursor: null,
                      };
                    }}
                    onSelect={(option) => {
                      setPickedAssigneeLabel(option.title);
                      controller.change("owner_membership_id", option.id);
                    }}
                    onClear={() => {
                      setPickedAssigneeLabel(null);
                      controller.change("owner_membership_id", "");
                    }}
                    onClose={() => setAssigneePickerOpen(false)}
                  />
                </>
              );
            })()}
          </View>
        ) : (
          <View style={[styles.card, { gap: 14 }]}>
            {field("forum_name", "Forum", 255, false, !target.id)}
            {field("purpose", "Hearing purpose", 255, false, !target.id)}
            {field("judge_name", "Judge (optional)", 255, false, !target.id)}
            <View style={{ gap: 6 }}>
              <Text style={styles.fieldLabel}>
                Hearing date{state.fields.hearing_on ? ` · ${state.fields.hearing_on}` : ""}
              </Text>
              {editing ? (
                <NativeDatePicker
                  value={
                    /^\d{4}-\d{2}-\d{2}$/.test(state.fields.hearing_on || "")
                      ? state.fields.hearing_on
                      : localDay()
                  }
                  label="Choose hearing date"
                  confirmLabel="Set hearing date"
                  onChange={(picked) => controller.change("hearing_on", picked)}
                  onInvalidDate={() => {}}
                />
              ) : null}
              <ActionChip
                testID="quick-hearing-type-date-toggle"
                label={showTypedDate ? "Hide typed date" : "Type date"}
                icon="create-outline"
                variant="ghost"
                disabled={!editing}
                onPress={() => setShowTypedDate((v) => !v)}
              />
              {showTypedDate || isAutomatedTest ? (
                <View style={{ gap: 5 }}>
                  <Text style={styles.fieldLabel}>
                    Hearing date (YYYY-MM-DD)
                  </Text>
                  <StableTextInput
                    testID="quick-hearing_on"
                    accessibilityLabel="Hearing date (YYYY-MM-DD)"
                    value={state.fields.hearing_on || ""}
                    onChangeText={(value) =>
                      controller.change("hearing_on", value)
                    }
                    editable={editing}
                    maxLength={10}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={styles.field}
                  />
                </View>
              ) : null}
            </View>
            {select("status", "Hearing status", hearingStatuses)}
            {field("outcome_note", "Outcome note (optional)", 4000, true)}
            {select("time_status", "Published time", [
              "time_not_published",
              "session",
              "exact",
            ])}
            {state.fields.time_status === "exact"
              ? field("hearing_time", "Local hearing time (HH:MM)", 32)
              : null}
            {state.fields.time_status === "session"
              ? field("session_label", "Session label", 80)
              : null}
            <View style={{ gap: 6 }}>
              <Text style={styles.fieldLabel}>Hearing timezone</Text>
              <FilterChipRow
                accessibilityLabel="Hearing timezone"
                disabled={!editing}
                value={showCustomTimezone ? "__custom__" : currentTz}
                options={[
                  ...COMMON_HEARING_TIMEZONES.map((tz) => ({
                    value: tz.value as string,
                    label: tz.label,
                  })),
                  {
                    value: "__custom__",
                    label: "Custom timezone",
                    testID: "quick-timezone-custom-chip",
                  },
                ]}
                onChange={(nextVal) => {
                  if (nextVal === "__custom__") {
                    setCustomTimezoneMode(true);
                  } else {
                    setCustomTimezoneMode(false);
                    controller.change("timezone", nextVal);
                  }
                }}
              />
              {showCustomTimezone || isAutomatedTest ? (
                <View style={{ gap: 5 }}>
                  <Text style={styles.fieldLabel}>
                    IANA timezone (for example Asia/Kolkata)
                  </Text>
                  <StableTextInput
                    testID="quick-timezone"
                    accessibilityLabel="IANA timezone (for example Asia/Kolkata)"
                    value={state.fields.timezone || ""}
                    onChangeText={(value) =>
                      controller.change("timezone", value)
                    }
                    editable={editing}
                    maxLength={64}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={styles.field}
                  />
                </View>
              ) : null}
            </View>
            <View style={{ gap: 6 }}>
              <Text style={styles.fieldLabel}>Hearing mode &amp; virtual courtroom</Text>
              <FilterChipRow
                testID="quick-hearing-mode"
                accessibilityLabel="Hearing mode"
                disabled={!editing}
                value={state.fields.hearing_mode || "unknown"}
                options={hearingModes.map((m) => ({
                  value: m,
                  label: formatEnumLabel(m),
                }))}
                onChange={(nextMode) => {
                  controller.change("hearing_mode", nextMode);
                  if (nextMode === "physical" && state.fields.meeting_url) {
                    controller.change("meeting_url", "");
                  }
                }}
              />
              {field("location_text", "Location / Courtroom (optional)", 255)}
              <View style={{ flexDirection: "row", gap: 8 }}>
                <View style={{ flex: 1 }}>
                  {field("court_number", "Court No. (optional)", 64)}
                </View>
                <View style={{ flex: 1 }}>
                  {field("item_number", "Item No. (optional)", 64)}
                </View>
              </View>
              {(state.fields.hearing_mode || "unknown") !== "physical" ? (
                <View style={{ gap: 6 }}>
                  {field(
                    "meeting_url",
                    "Virtual meeting URL (https://, optional)",
                    1000,
                  )}
                  {validateVcMeetingUrl(state.fields.meeting_url || "") ? (
                    <Text style={[styles.label, { color: colors.danger }]}>
                      {validateVcMeetingUrl(state.fields.meeting_url || "")}
                    </Text>
                  ) : null}
                  {dec22 && editing ? (
                    <ActionChip
                      testID="quick-suggest-vc-btn"
                      label={vcSuggestBusy ? "Looking up..." : "Suggest official court VC link"}
                      icon="videocam-outline"
                      variant="outline"
                      disabled={vcSuggestBusy}
                      onPress={async () => {
                        if (vcBusyRef.current) return;
                        const lookupCourt =
                          (state.fields.forum_name || matter.court_name || "").trim();
                        const epoch = ++vcLookupEpochRef.current;
                        const ownerController = controller;
                        vcBusyRef.current = true;
                        setVcSuggestBusy(true);
                        setVcSuggestNote(null);
                        try {
                          const dir = await dec22.getVcDirectory(lookupCourt || undefined);
                          if (
                            vcLookupEpochRef.current !== epoch ||
                            activeControllerRef.current !== ownerController
                          ) {
                            return;
                          }
                          const best = dir.entries[0];
                          const bestUrl = dir.suggested_url || best?.url || null;
                          if (bestUrl) {
                            const currentFields = ownerController.getSnapshot().fields;
                            ownerController.change("meeting_url", bestUrl);
                            if (
                              !currentFields.hearing_mode ||
                              currentFields.hearing_mode === "unknown"
                            ) {
                              ownerController.change("hearing_mode", "virtual");
                            }
                            setVcSuggestNote(
                              `Filled ${best?.platform || "court"} VC link (${formatEnumLabel(best?.verification_status || "manual_unverified")}). Verify before joining.`,
                            );
                          } else {
                            setVcSuggestNote(
                              "No saved VC link found for this forum yet.",
                            );
                          }
                        } catch {
                          if (
                            vcLookupEpochRef.current === epoch &&
                            activeControllerRef.current === ownerController
                          ) {
                            setVcSuggestNote("Could not check court VC directory.");
                          }
                        } finally {
                          vcBusyRef.current = false;
                          if (
                            vcLookupEpochRef.current === epoch &&
                            activeControllerRef.current === ownerController
                          ) {
                            setVcSuggestBusy(false);
                          }
                        }
                      }}
                    />
                  ) : null}
                  {vcSuggestNote ? (
                    <Text style={styles.muted}>{vcSuggestNote}</Text>
                  ) : null}
                </View>
              ) : null}
              {field("cause_list_notes", "Cause list notes (optional)", 2000, true)}
            </View>
            {target.id && state.fields.status === "completed"
              ? select(
                  "create_follow_up",
                  "Create follow-up task on completion",
                  ["yes", "no"],
                )
              : null}
            <View style={styles.surfaceInset}>
              <Text style={styles.muted}>
                {target.id
                  ? `Forum, purpose and judge are read-only here. Existing reminder channels: ${state.record?.reminderChannels?.join(", ") || "none recorded"}. Rescheduling preserves this plan; no channels are added. Completion may create the follow-up task you selected; verify Matter work.`
                  : "No reminders or notifications are requested by this editor. Email, SMS, WhatsApp and in-app channels are disabled in this new hearing plan."}{" "}
                Legal dates remain on their recorded day.
              </Text>
            </View>
          </View>
        )}
        {state.outcome ? (
          <View
            accessibilityLiveRegion="polite"
            style={[
              state.outcome.state === "confirmed" ||
              state.outcome.state === "acknowledged"
                ? styles.alertSuccessBox
                : styles.alertBox,
              { gap: 12 },
            ]}
          >
            <Text
              accessibilityRole="alert"
              testID={`quick-${state.outcome.state}`}
              style={[
                styles.heading,
                {
                  color:
                    state.outcome.state === "confirmed" ||
                    state.outcome.state === "acknowledged"
                      ? colors.success
                      : colors.warning,
                },
              ]}
            >
              {state.outcome.state === "confirmed"
                ? "Saved and reloaded"
                : state.outcome.state === "unknown"
                  ? "Save outcome unknown"
                  : state.outcome.state === "acknowledged"
                    ? "Server acknowledged save"
                    : "Save not completed"}
            </Text>
            <Text style={styles.body}>{state.outcome.message}</Text>
            {state.reviewError ? (
              <Text accessibilityRole="alert" style={styles.muted}>
                {state.reviewError}
              </Text>
            ) : null}
            {state.outcome.record ? (
              <Text style={styles.mono}>
                Acknowledged ID: {state.outcome.record.id}
              </Text>
            ) : null}
            <NativeButton
              label="Reload current work"
              testID="quick-reload"
              onPress={() => {
                setPickedAssigneeLabel(null);
                void controller.load();
              }}
              disabled={busy}
              secondary
            />
            {state.reviewed &&
            state.history.length < 10 &&
            state.outcome.state !== "confirmed" &&
            state.outcome.state !== "acknowledged" &&
            (target.id || state.outcome.state !== "unknown") ? (
              <NativeButton
                label="Start a new request from reloaded state"
                testID="quick-new-request"
                onPress={controller.beginNewRequest}
                secondary
              />
            ) : null}
            {state.reviewed &&
            !target.id &&
            state.outcome.state === "unknown" ? (
              <Text style={styles.muted}>
                A missing acknowledgement cannot identify a possibly created
                record. Return to Matter {task ? "tasks" : "hearings"} and
                inspect the current records. This editor will not create it
                again.
              </Text>
            ) : null}
          </View>
        ) : (
          <NativeButton
            label={busy ? "Checking current work" : "Save once"}
            testID="quick-save"
            disabled={!editing || !state.dirty}
            onPress={() => {
              void controller.save();
            }}
          />
        )}
        {state.history.length ? (
          <View style={styles.surfaceInset}>
            <Text testID="quick-attempt-history" style={styles.muted}>
              Earlier attempt outcomes retained in this editor:{" "}
              {state.history.map((entry) => entry.outcome.state).join(", ")}.
              Starting a new request does not replay or erase them.
            </Text>
          </View>
        ) : null}
        <NativeButton
          label={task ? "Return to Matter tasks" : "Return to Matter hearings"}
          testID="quick-close"
          onPress={() => {
            if (guard.current) guard.current(onClose);
            else onClose();
          }}
          disabled={busy}
          secondary
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
