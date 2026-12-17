import React from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { colors, fonts, styles, target } from "./theme";

export type IconName = React.ComponentProps<typeof Ionicons>["name"];

// Plain-language enum formatting per .impeccable.md rule R2 (no raw snake_case).
const STATUS_LABELS: Record<string, string> = {
  active: "Active",
  intake: "Intake",
  on_hold: "On hold",
  disposed: "Disposed",
  closed: "Disposed",
  draft: "Draft",
  in_review: "In review",
  submitted_for_review: "In review",
  under_review: "Under review",
  changes_requested: "Changes requested",
  approved: "Approved",
  finalized: "Finalized",
  filed: "Filed",
  filing_rejected: "Filing rejected",
  served: "Served",
  todo: "To do",
  in_progress: "In progress",
  blocked: "Blocked",
  completed: "Completed",
  cancelled: "Cancelled",
  scheduled: "Scheduled",
  adjourned: "Adjourned",
  pending: "Pending",
  indexed: "Indexed",
  needs_ocr: "Needs OCR",
  failed: "Failed",
  processing: "Processing",
  paid: "Paid",
  partially_paid: "Partially paid",
  issued: "Issued",
  void: "Void",
  rejected: "Rejected",
  expired: "Expired",
  terminated: "Terminated",
  negotiation: "Negotiation",
  executed: "Executed",
  proposed: "Proposed",
  accepted: "Accepted",
  deferred: "Deferred",
  edited: "Edited",
  new: "New",
  triaging: "Triaging",
  overdue: "Overdue",
  due_today: "Due today",
  upcoming: "Upcoming",
  missing: "Missing",
  not_required: "Not required",
  verified: "Verified",
  submitted: "Submitted",
  requested: "Requested",
  required: "Required",
  waived: "Waived",
  unread: "Unread",
  read: "Read",
  dismissed: "Dismissed",
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
  lower_court: "District & Lower Court",
  high_court: "High Court",
  supreme_court: "Supreme Court",
  tribunal: "Tribunal",
  arbitration: "Arbitration",
  advisory: "Advisory",
  time_not_published: "Time TBA",
  session: "Session",
  exact: "Exact time",
  received: "Received",
  sent: "Sent",
  outbound: "Outbound",
  inbound: "Inbound",
  preferred: "Preferred",
  inactive: "Inactive",
  answered: "Answered",
  abstained: "Abstained",
  queued: "Queued",
  running: "Running",
  matched: "Matched",
  flagged: "Flagged",
  deviation: "Deviation",
  relevant: "Relevant",
  not_relevant: "Not relevant",
  monitor: "Monitor",
  reviewing: "Reviewing",
  hearing: "Hearing",
  task: "Task",
  task_date: "Task",
  filing_deadline: "Filing deadline",
  internal_target: "Internal target",
  renewal: "Renewal",
  client_instruction: "Client instruction",
  reminder: "Reminder",
  deadline: "Deadline",
};

export function formatEnumLabel(value: string | null | undefined): string {
  if (!value) return "Not set";
  const key = value.trim().toLowerCase();
  if (Object.hasOwn(STATUS_LABELS, key)) return STATUS_LABELS[key];
  return value
    .replaceAll("_", " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

type StatusTone = "success" | "info" | "warning" | "danger" | "hollow" | "accent";

const SUCCESS_STATES = new Set([
  "active",
  "approved",
  "indexed",
  "reviewed",
  "paid",
  "completed",
  "executed",
  "verified",
  "accepted",
  "matched",
  "answered",
  "preferred",
  "clear",
]);
const INFO_STATES = new Set([
  "intake",
  "processing",
  "submitted_for_review",
  "in_review",
  "under_review",
  "issued",
  "created",
  "in_progress",
  "scheduled",
  "proposed",
  "new",
  "triaging",
  "negotiation",
  "submitted",
  "queued",
  "running",
  "filed",
  "served",
  "finalized",
  "unread",
  "reviewing",
  "upcoming",
]);
const WARNING_STATES = new Set([
  "on_hold",
  "review_required",
  "needs_ocr",
  "changes_requested",
  "partially_paid",
  "pending",
  "adjourned",
  "due_today",
  "deferred",
  "high",
  "flagged",
  "deviation",
  "monitor",
  "requested",
  "required",
  "missing",
  "medium",
]);
const DANGER_STATES = new Set([
  "void",
  "rejected",
  "failed",
  "expired",
  "terminated",
  "blocked",
  "overdue",
  "urgent",
  "filing_rejected",
  "conflicted",
  "relevant",
  "high_risk",
]);
const HOLLOW_STATES = new Set([
  "disposed",
  "closed",
  "draft",
  "cancelled",
  "unknown",
  "inactive",
  "not_required",
  "not_relevant",
  "dismissed",
  "read",
  "archived",
  "waived",
  "abstained",
  "low",
]);

function statusTone(status: string | null | undefined): StatusTone {
  const key = (status ?? "").trim().toLowerCase();
  if (SUCCESS_STATES.has(key)) return "success";
  if (DANGER_STATES.has(key)) return "danger";
  if (WARNING_STATES.has(key)) return "warning";
  if (INFO_STATES.has(key)) return "info";
  if (HOLLOW_STATES.has(key)) return "hollow";
  return "accent";
}

const TONE_COLOR: Record<Exclude<StatusTone, "hollow">, string> = {
  success: colors.success,
  info: colors.info,
  warning: colors.warning,
  danger: colors.danger,
  accent: colors.accent,
};

// Matches CaseOps Web StatusBadge: an 8x8px square marker beside bold text.
// Filled for live states, hollow outlined square for disposed/draft/closed.
export function StatusMarker({
  status,
  label,
  testID,
}: {
  status: string | null | undefined;
  label?: string;
  testID?: string;
}) {
  const tone = statusTone(status);
  const text = label ?? formatEnumLabel(status);
  const squareStyle =
    tone === "hollow"
      ? {
          width: 8,
          height: 8,
          borderRadius: 1.5,
          borderWidth: 1.5,
          borderColor: colors.muted,
          backgroundColor: "transparent",
        }
      : {
          width: 8,
          height: 8,
          borderRadius: 1.5,
          backgroundColor: TONE_COLOR[tone],
        };
  return (
    <View
      testID={testID}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        alignSelf: "flex-start",
      }}
    >
      <View style={squareStyle} />
      <Text
        style={{
          color: tone === "danger" ? colors.danger : colors.ink,
          fontSize: 12,
          lineHeight: 16,
          fontWeight: "700",
        }}
      >
        {text}
      </Text>
    </View>
  );
}

const CURRENCY_DECIMALS: Record<string, number> = {
  INR: 2,
  USD: 2,
  EUR: 2,
  GBP: 2,
  SGD: 2,
  AED: 2,
  AUD: 2,
  CAD: 2,
  JPY: 0,
  KRW: 0,
  KWD: 3,
  BHD: 3,
  OMR: 3,
};

export function formatMoneyMinor(
  amountMinor: number | null | undefined,
  currency = "INR",
): string {
  if (amountMinor === null || amountMinor === undefined || !Number.isFinite(amountMinor)) {
    return "Not recorded";
  }
  const code = (currency || "INR").toUpperCase();
  const decimals = CURRENCY_DECIMALS[code];
  if (decimals === undefined) return `${code} ${amountMinor} minor units`;
  const major = amountMinor / 10 ** decimals;
  try {
    return new Intl.NumberFormat(code === "INR" ? "en-IN" : "en-US", {
      style: "currency",
      currency: code,
      minimumFractionDigits: decimals === 0 ? 0 : amountMinor % 10 ** decimals === 0 ? 0 : decimals,
      maximumFractionDigits: decimals,
    }).format(major);
  } catch {
    return `${code} ${major.toFixed(decimals)}`;
  }
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return "Not recorded";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (!match) return iso;
  const date = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
  );
  try {
    return new Intl.DateTimeFormat("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    }).format(date);
  } catch {
    return match[0];
  }
}

export function eventKindColor(kind: string | null | undefined): string {
  switch ((kind ?? "").toLowerCase()) {
    case "hearing":
      return colors.accent;
    case "task":
    case "task_date":
      return colors.info;
    case "filing_deadline":
      return colors.danger;
    case "internal_target":
      return colors.warning;
    case "renewal":
      return colors.success;
    case "client_instruction":
      return colors.info;
    case "reminder":
      return colors.violet;
    default:
      return colors.inkSecondary;
  }
}

// Double-ruled Bound Register page header (mirrors web PageHeader .rule-double).
export function RegisterHeader({
  title,
  eyebrow,
  subtitle,
  action,
  testID,
}: {
  title: string;
  eyebrow?: string;
  subtitle?: string;
  action?: React.ReactNode;
  testID?: string;
}) {
  return (
    <View style={styles.doubleRule}>
      <View style={styles.doubleRuleInner}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            {eyebrow ? (
              <Text style={styles.sectionLabel}>{eyebrow}</Text>
            ) : null}
            <Text
              testID={testID}
              accessibilityRole="header"
              style={styles.registerTitle}
            >
              {title}
            </Text>
            {subtitle ? <Text style={styles.muted}>{subtitle}</Text> : null}
          </View>
          {action ? <View style={{ paddingTop: 2 }}>{action}</View> : null}
        </View>
      </View>
    </View>
  );
}

// Ruled counter strip: single horizontal band of tabular figures separated by hairlines.
export function CounterStrip({
  items,
}: {
  items: {
    key: string;
    label: string;
    value: string | number;
    tone?: "default" | "accent" | "danger" | "info" | "success" | "warning";
    onPress?: () => void;
    testID?: string;
  }[];
}) {
  const toneColor = (tone?: string) => {
    switch (tone) {
      case "accent":
        return colors.accent;
      case "danger":
        return colors.danger;
      case "info":
        return colors.info;
      case "success":
        return colors.success;
      case "warning":
        return colors.warning;
      default:
        return colors.ink;
    }
  };
  return (
    <View
      style={{
        flexDirection: "row",
        backgroundColor: colors.surface,
        borderTopWidth: 1,
        borderBottomWidth: 1,
        borderColor: colors.line,
        borderLeftWidth: 1,
        borderRightWidth: 1,
        borderRadius: 6,
        overflow: "hidden",
      }}
    >
      {items.map((item, idx) => {
        const inner = (
          <View
            style={{
              paddingVertical: 11,
              paddingHorizontal: 10,
              gap: 3,
              alignItems: "flex-start",
            }}
          >
            <Text
              style={{
                fontFamily: fonts.mono,
                fontSize: 20,
                lineHeight: 24,
                fontWeight: "700",
                color: toneColor(item.tone),
                fontVariant: ["tabular-nums"],
              }}
            >
              {String(item.value)}
            </Text>
            <Text
              numberOfLines={1}
              style={{
                color: colors.muted,
                fontSize: 11,
                lineHeight: 15,
                fontWeight: "600",
              }}
            >
              {item.label}
            </Text>
          </View>
        );
        const cellStyle = {
          flex: 1,
          minWidth: 0,
          borderLeftWidth: idx > 0 ? StyleSheet.hairlineWidth : 0,
          borderLeftColor: colors.line,
        };
        return item.onPress ? (
          <Pressable
            key={item.key}
            testID={item.testID}
            accessibilityRole="button"
            onPress={item.onPress}
            style={({ pressed }) => [
              cellStyle,
              { backgroundColor: pressed ? colors.surfaceMuted : colors.surface },
            ]}
          >
            {inner}
          </Pressable>
        ) : (
          <View key={item.key} testID={item.testID} style={cellStyle}>
            {inner}
          </View>
        );
      })}
    </View>
  );
}

export function SectionRule({
  title,
  count,
  icon,
  actionLabel,
  onAction,
  testID,
}: {
  title: string;
  count?: number | string | null;
  icon?: IconName;
  actionLabel?: string;
  onAction?: () => void;
  testID?: string;
}) {
  return (
    <View
      testID={testID}
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        borderBottomWidth: 1,
        borderBottomColor: colors.line,
        paddingBottom: 7,
        marginTop: 4,
        gap: 8,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
        {icon ? (
          <Ionicons
            name={icon}
            size={15}
            color={colors.brand}
            accessibilityElementsHidden
            importantForAccessibility="no"
          />
        ) : null}
        <Text accessibilityRole="header" style={styles.sectionLabel}>
          {title}
        </Text>
        {count !== undefined && count !== null ? (
          <Text
            style={{
              fontFamily: fonts.mono,
              fontSize: 12,
              color: colors.muted,
              fontVariant: ["tabular-nums"],
            }}
          >
            ({count})
          </Text>
        ) : null}
      </View>
      {actionLabel && onAction ? (
        <Pressable
          accessibilityRole="button"
          onPress={onAction}
          style={({ pressed }) => ({
            minHeight: 32,
            justifyContent: "center",
            paddingHorizontal: 6,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <Text style={{ color: colors.brand, fontSize: 13, fontWeight: "700" }}>
            {actionLabel}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function SurfaceCard({
  children,
  accentColor,
  onPress,
  testID,
  padding = 14,
}: {
  children: React.ReactNode;
  accentColor?: string;
  onPress?: () => void;
  testID?: string;
  padding?: number;
}) {
  const cardStyle = {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    borderLeftWidth: accentColor ? 3.5 : 1,
    borderLeftColor: accentColor ?? colors.line,
    borderRadius: 6,
    padding,
    gap: 8,
  };
  if (onPress) {
    return (
      <Pressable
        testID={testID}
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => [
          cardStyle,
          { backgroundColor: pressed ? colors.surfaceMuted : colors.surface },
        ]}
      >
        {children}
      </Pressable>
    );
  }
  return (
    <View testID={testID} style={cardStyle}>
      {children}
    </View>
  );
}

// Compact inline Bound Register button (avoids giant 100%-width stacked buttons).
export function ActionChip({
  label,
  icon,
  variant = "outline",
  onPress,
  disabled,
  testID,
  fullWidth,
}: {
  label: string;
  icon?: IconName;
  variant?: "primary" | "secondary" | "outline" | "selected" | "danger" | "ghost";
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
  fullWidth?: boolean;
}) {
  const bg =
    variant === "primary"
      ? colors.brand
      : variant === "selected"
        ? colors.ink
        : variant === "danger"
          ? colors.dangerSurface
          : variant === "ghost"
            ? "transparent"
            : colors.surface;
  const border =
    variant === "primary"
      ? colors.brand
      : variant === "selected"
        ? colors.ink
        : variant === "secondary"
          ? colors.brand
          : variant === "danger"
            ? colors.danger
            : variant === "ghost"
              ? "transparent"
              : colors.rule;
  const fg =
    variant === "primary" || variant === "selected"
      ? colors.surface
      : variant === "secondary"
        ? colors.brand
        : variant === "danger"
          ? colors.danger
          : colors.ink;

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled, selected: variant === "selected" }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        minHeight: 40,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 5,
        borderWidth: variant === "ghost" ? 0 : 1,
        borderColor: border,
        backgroundColor: bg,
        opacity: disabled ? 0.45 : pressed ? 0.72 : 1,
        alignSelf: fullWidth ? "stretch" : "flex-start",
      })}
    >
      {icon ? (
        <Ionicons
          name={icon}
          size={16}
          color={fg}
          accessibilityElementsHidden
          importantForAccessibility="no"
        />
      ) : null}
      <Text
        numberOfLines={1}
        style={{
          color: fg,
          fontSize: 13,
          lineHeight: 18,
          fontWeight: "700",
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function FilterChipRow<T extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
}: {
  options: { value: T; label: string; count?: number; testID?: string }[];
  value: T;
  onChange: (next: T) => void;
  accessibilityLabel?: string;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityLabel={accessibilityLabel}
      contentContainerStyle={{ gap: 8, paddingVertical: 2 }}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            testID={option.testID}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(option.value)}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 5,
              minHeight: 36,
              paddingHorizontal: 12,
              paddingVertical: 6,
              borderRadius: 5,
              borderWidth: 1,
              borderColor: active ? colors.ink : colors.line,
              backgroundColor: active
                ? colors.ink
                : pressed
                  ? colors.surfaceMuted
                  : colors.surface,
            })}
          >
            <Text
              style={{
                color: active ? colors.surface : colors.ink,
                fontSize: 13,
                fontWeight: "700",
              }}
            >
              {option.label}
            </Text>
            {option.count !== undefined ? (
              <Text
                style={{
                  fontFamily: fonts.mono,
                  fontSize: 11,
                  color: active ? colors.sidebarMuted : colors.muted,
                  fontVariant: ["tabular-nums"],
                }}
              >
                {option.count}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

// Underlined register tab strip (mirrors web Tabs — active underlined in ink).
export function HorizontalTabStrip<T extends string>({
  tabs,
  value,
  onChange,
  accessibilityLabel,
}: {
  tabs: { value: T; label: string; count?: number; testID?: string }[];
  value: T;
  onChange: (next: T) => void;
  accessibilityLabel?: string;
}) {
  return (
    <View
      style={{
        borderBottomWidth: 1,
        borderBottomColor: colors.line,
      }}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityRole="tablist"
        accessibilityLabel={accessibilityLabel}
        contentContainerStyle={{ gap: 4 }}
      >
        {tabs.map((item) => {
          const active = item.value === value;
          return (
            <Pressable
              key={item.value}
              testID={item.testID}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => onChange(item.value)}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                minHeight: 42,
                paddingHorizontal: 11,
                borderBottomWidth: 2.5,
                borderBottomColor: active ? colors.ink : "transparent",
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Text
                style={{
                  color: active ? colors.ink : colors.muted,
                  fontSize: 14,
                  fontWeight: active ? "700" : "600",
                }}
              >
                {item.label}
              </Text>
              {item.count !== undefined ? (
                <Text
                  style={{
                    fontFamily: fonts.mono,
                    fontSize: 11,
                    color: active ? colors.ink : colors.muted,
                    fontVariant: ["tabular-nums"],
                  }}
                >
                  {item.count}
                </Text>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

export function SearchBar({
  value,
  onChangeText,
  onSubmit,
  onClear,
  placeholder,
  testID,
  submitTestID,
  clearTestID,
  autoFocus,
  accessibilityLabel,
}: {
  value: string;
  onChangeText: (text: string) => void;
  onSubmit?: () => void;
  onClear?: () => void;
  placeholder: string;
  testID?: string;
  submitTestID?: string;
  clearTestID?: string;
  autoFocus?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.rule,
        borderRadius: 6,
        minHeight: target,
        paddingLeft: 12,
        paddingRight: 6,
        gap: 8,
      }}
    >
      <Ionicons
        name="search-outline"
        size={18}
        color={colors.muted}
        accessibilityElementsHidden
        importantForAccessibility="no"
      />
      <TextInput
        testID={testID}
        accessibilityLabel={accessibilityLabel ?? placeholder}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        autoFocus={autoFocus}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        onSubmitEditing={onSubmit}
        style={{
          flex: 1,
          minWidth: 0,
          color: colors.ink,
          fontSize: 15,
          lineHeight: 20,
          paddingVertical: 8,
        }}
      />
      {value.length > 0 && onClear ? (
        <Pressable
          testID={clearTestID}
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          onPress={onClear}
          style={{
            minWidth: 36,
            minHeight: 36,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Ionicons name="close-circle" size={18} color={colors.muted} />
        </Pressable>
      ) : null}
      {onSubmit ? (
        <Pressable
          testID={submitTestID}
          accessibilityRole="button"
          accessibilityLabel="Search"
          onPress={onSubmit}
          style={({ pressed }) => ({
            backgroundColor: colors.brand,
            borderRadius: 4,
            minHeight: 34,
            paddingHorizontal: 12,
            justifyContent: "center",
            opacity: pressed ? 0.75 : 1,
          })}
        >
          <Text style={{ color: colors.surface, fontSize: 13, fontWeight: "700" }}>
            Search
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function InlineBanner({
  tone = "info",
  title,
  message,
  actionLabel,
  onAction,
  testID,
}: {
  tone?: "info" | "warning" | "danger" | "success" | "accent";
  title?: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  testID?: string;
}) {
  const palette = {
    info: { bg: colors.infoSurface, border: colors.info, fg: colors.info, icon: "information-circle-outline" as IconName },
    warning: { bg: colors.warningSurface, border: colors.warning, fg: colors.warning, icon: "alert-circle-outline" as IconName },
    danger: { bg: colors.dangerSurface, border: colors.danger, fg: colors.danger, icon: "warning-outline" as IconName },
    success: { bg: colors.successSurface, border: colors.success, fg: colors.success, icon: "checkmark-circle-outline" as IconName },
    accent: { bg: colors.accentSurface, border: colors.accent, fg: colors.accent, icon: "shield-checkmark-outline" as IconName },
  }[tone];

  return (
    <View
      testID={testID}
      accessibilityRole={tone === "danger" || tone === "warning" ? "alert" : undefined}
      style={{
        backgroundColor: palette.bg,
        borderLeftWidth: 3.5,
        borderLeftColor: palette.border,
        borderWidth: 1,
        borderColor: colors.lineSubtle,
        borderRadius: 5,
        padding: 12,
        gap: 6,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
        <Ionicons
          name={palette.icon}
          size={18}
          color={palette.fg}
          style={{ marginTop: 1 }}
          accessibilityElementsHidden
          importantForAccessibility="no"
        />
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          {title ? (
            <Text style={{ color: palette.fg, fontSize: 14, fontWeight: "700" }}>
              {title}
            </Text>
          ) : null}
          <Text style={{ color: colors.ink, fontSize: 14, lineHeight: 20 }}>
            {message}
          </Text>
        </View>
      </View>
      {actionLabel && onAction ? (
        <View style={{ paddingLeft: 26 }}>
          <ActionChip label={actionLabel} variant="outline" onPress={onAction} />
        </View>
      ) : null}
    </View>
  );
}

export function SkeletonRows({ count = 3 }: { count?: number }) {
  return (
    <View accessibilityLiveRegion="polite" style={{ gap: 10, paddingVertical: 8 }}>
      {Array.from({ length: count }).map((_, idx) => (
        <View
          key={idx}
          style={{
            backgroundColor: colors.surface,
            borderWidth: 1,
            borderColor: colors.lineSubtle,
            borderRadius: 6,
            padding: 14,
            gap: 8,
          }}
        >
          <View
            style={{
              height: 15,
              width: idx % 2 === 0 ? "76%" : "64%",
              backgroundColor: colors.surfaceMuted,
              borderRadius: 3,
            }}
          />
          <View
            style={{
              height: 12,
              width: idx % 2 === 0 ? "48%" : "56%",
              backgroundColor: colors.surfaceMuted,
              borderRadius: 3,
            }}
          />
        </View>
      ))}
    </View>
  );
}

export function SheetModal({
  visible,
  title,
  subtitle,
  onClose,
  children,
  testID,
}: {
  visible: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  testID?: string;
}) {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={{
          flex: 1,
          backgroundColor: colors.overlay,
          justifyContent: "flex-end",
        }}
      >
        <View
          testID={testID}
          style={{
            backgroundColor: colors.paper,
            borderTopLeftRadius: 10,
            borderTopRightRadius: 10,
            borderTopWidth: 2,
            borderTopColor: colors.ink,
            maxHeight: "90%",
            width: "100%",
            maxWidth: 720,
            alignSelf: "center",
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: 18,
              paddingVertical: 14,
              borderBottomWidth: 1,
              borderBottomColor: colors.line,
              gap: 12,
            }}
          >
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text
                accessibilityRole="header"
                style={{
                  color: colors.ink,
                  fontFamily: fonts.serif,
                  fontSize: 20,
                  lineHeight: 26,
                  fontWeight: "700",
                }}
              >
                {title}
              </Text>
              {subtitle ? <Text style={styles.muted}>{subtitle}</Text> : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              onPress={onClose}
              style={{
                minWidth: 44,
                minHeight: 44,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Ionicons name="close" size={22} color={colors.ink} />
            </Pressable>
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              paddingHorizontal: 18,
              paddingTop: 14,
              paddingBottom: 28,
              gap: 12,
            }}
          >
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
