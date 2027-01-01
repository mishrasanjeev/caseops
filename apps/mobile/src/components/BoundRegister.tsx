import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { ContractError } from "../domain/contracts";
import { formatEnumLabel } from "../domain/display-labels";
import { errorStatus, readFailure, type ReadFailure } from "../domain/repository";
export { formatEnumLabel };
import {
  cardShadow,
  colors,
  floatingShadow,
  fonts,
  radii,
  styles,
  target,
} from "./theme";

export type IconName = React.ComponentProps<typeof Ionicons>["name"];

// Crisp 1.75px stroke icon bridge: maps legacy Ionicons identifiers to refined
// Feather / MaterialCommunityIcons glyphs, eliminating forbidden sparkles,
// carpentry hammer, and media-rewind icons while remaining Node-test-safe.
type MappedGlyph =
  | { family: "feather"; name: string }
  | { family: "mci"; name: string };

export const ICON_MAP: Partial<Record<string, MappedGlyph>> = {
  "sparkles-outline": { family: "feather", name: "book-open" },
  sparkles: { family: "feather", name: "book-open" },
  "hammer-outline": { family: "mci", name: "gavel" },
  hammer: { family: "mci", name: "gavel" },
  "play-back-outline": { family: "feather", name: "chevrons-left" },
  "play-forward-outline": { family: "feather", name: "chevrons-right" },
  "arrow-back-outline": { family: "feather", name: "arrow-left" },
  "arrow-back": { family: "feather", name: "arrow-left" },
  "arrow-up-circle-outline": { family: "feather", name: "arrow-up-circle" },
  "arrow-forward-circle-outline": { family: "feather", name: "arrow-right-circle" },
  "chevron-back": { family: "feather", name: "chevron-left" },
  "chevron-forward": { family: "feather", name: "chevron-right" },
  "chevron-down": { family: "feather", name: "chevron-down" },
  "chevron-up": { family: "feather", name: "chevron-up" },
  "search-outline": { family: "feather", name: "search" },
  search: { family: "feather", name: "search" },
  "notifications-outline": { family: "feather", name: "bell" },
  notifications: { family: "feather", name: "bell" },
  "person-circle-outline": { family: "feather", name: "user" },
  "person-outline": { family: "feather", name: "user" },
  "person-add-outline": { family: "feather", name: "user-plus" },
  "people-outline": { family: "feather", name: "users" },
  "briefcase-outline": { family: "feather", name: "briefcase" },
  briefcase: { family: "feather", name: "briefcase" },
  "calendar-outline": { family: "feather", name: "calendar" },
  calendar: { family: "feather", name: "calendar" },
  "checkbox-outline": { family: "feather", name: "check-square" },
  checkbox: { family: "feather", name: "check-square" },
  "grid-outline": { family: "feather", name: "grid" },
  grid: { family: "feather", name: "grid" },
  "home-outline": { family: "feather", name: "home" },
  home: { family: "feather", name: "home" },
  "today-outline": { family: "feather", name: "sun" },
  today: { family: "feather", name: "sun" },
  "add-outline": { family: "feather", name: "plus" },
  "add-circle-outline": { family: "feather", name: "plus-circle" },
  add: { family: "feather", name: "plus" },
  remove: { family: "feather", name: "minus" },
  "close-outline": { family: "feather", name: "x" },
  close: { family: "feather", name: "x" },
  "close-circle": { family: "feather", name: "x-circle" },
  "close-circle-outline": { family: "feather", name: "x-circle" },
  "document-text-outline": { family: "feather", name: "file-text" },
  "document-outline": { family: "feather", name: "file" },
  "document-attach-outline": { family: "feather", name: "paperclip" },
  "documents-outline": { family: "feather", name: "layers" },
  "file-tray-full-outline": { family: "feather", name: "inbox" },
  "folder-outline": { family: "feather", name: "folder" },
  "folder-open-outline": { family: "feather", name: "folder" },
  "book-outline": { family: "feather", name: "book-open" },
  "library-outline": { family: "mci", name: "scale-balance" },
  "business-outline": { family: "mci", name: "bank-outline" },
  "shield-checkmark-outline": { family: "feather", name: "shield" },
  "shield-outline": { family: "feather", name: "shield" },
  "mail-outline": { family: "feather", name: "mail" },
  "mail-unread-outline": { family: "feather", name: "mail" },
  "chatbubbles-outline": { family: "feather", name: "message-square" },
  "chatbubble-ellipses-outline": { family: "feather", name: "message-square" },
  "chatbox-ellipses-outline": { family: "feather", name: "message-circle" },
  "send-outline": { family: "feather", name: "send" },
  send: { family: "feather", name: "send" },
  "time-outline": { family: "feather", name: "clock" },
  "timer-outline": { family: "feather", name: "clock" },
  "alarm-outline": { family: "feather", name: "clock" },
  "receipt-outline": { family: "feather", name: "file-text" },
  "cash-outline": { family: "feather", name: "credit-card" },
  "card-outline": { family: "feather", name: "credit-card" },
  "create-outline": { family: "feather", name: "edit-3" },
  "refresh-outline": { family: "feather", name: "refresh-cw" },
  "checkmark-circle-outline": { family: "feather", name: "check-circle" },
  "checkmark-done-outline": { family: "feather", name: "check-circle" },
  "checkmark-outline": { family: "feather", name: "check" },
  "alert-circle-outline": { family: "feather", name: "alert-circle" },
  "warning-outline": { family: "feather", name: "alert-triangle" },
  "information-circle-outline": { family: "feather", name: "info" },
  "list-outline": { family: "feather", name: "list" },
  "eye-outline": { family: "feather", name: "eye" },
  "lock-closed-outline": { family: "feather", name: "lock" },
  "attach-outline": { family: "feather", name: "paperclip" },
  "globe-outline": { family: "feather", name: "globe" },
  "download-outline": { family: "feather", name: "download" },
  "file-tray-outline": { family: "feather", name: "inbox" },
  "analytics-outline": { family: "feather", name: "bar-chart-2" },
  "layers-outline": { family: "feather", name: "layers" },
  "square-outline": { family: "feather", name: "square" },
  "swap-horizontal-outline": { family: "feather", name: "repeat" },
  "pricetag-outline": { family: "feather", name: "tag" },
  "log-out-outline": { family: "feather", name: "log-out" },
  "trash-outline": { family: "feather", name: "trash-2" },
  "archive-outline": { family: "feather", name: "archive" },
  "open-outline": { family: "feather", name: "external-link" },
  "share-outline": { family: "feather", name: "share" },
  "bookmark-outline": { family: "feather", name: "bookmark" },
  "bookmarks-outline": { family: "feather", name: "bookmark" },
  bookmark: { family: "feather", name: "bookmark" },
  "camera-outline": { family: "feather", name: "camera" },
  "cloud-upload-outline": { family: "feather", name: "upload" },
  "filter-outline": { family: "feather", name: "sliders" },
  "options-outline": { family: "feather", name: "sliders" },
  "ellipsis-vertical": { family: "feather", name: "more-vertical" },
  "settings-outline": { family: "feather", name: "settings" },
  "git-branch-outline": { family: "feather", name: "git-branch" },
  "git-commit-outline": { family: "feather", name: "git-commit" },
  "git-compare-outline": { family: "feather", name: "git-pull-request" },
  "ribbon-outline": { family: "feather", name: "award" },
  "pulse-outline": { family: "feather", name: "activity" },
  "stats-chart-outline": { family: "feather", name: "bar-chart-2" },
  "bulb-outline": { family: "feather", name: "compass" },
  "compass-outline": { family: "feather", name: "compass" },
  "flash-outline": { family: "feather", name: "zap" },
  "scan-outline": { family: "feather", name: "maximize" },
  "hourglass-outline": { family: "feather", name: "clock" },
  "scale-outline": { family: "mci", name: "scale-balance" },
  "clipboard-outline": { family: "feather", name: "clipboard" },
  "newspaper-outline": { family: "feather", name: "file-text" },
  "videocam-outline": { family: "feather", name: "video" },
  "cloud-download-outline": { family: "feather", name: "download" },
};

let cachedFeather: React.ComponentType<any> | null | undefined;
let cachedMci: React.ComponentType<any> | null | undefined;

function getFeather(): React.ComponentType<any> | null {
  if (cachedFeather !== undefined) return cachedFeather;
  try {
    const mod = require("@expo/vector-icons/Feather");
    cachedFeather = mod?.default ?? mod ?? null;
  } catch {
    cachedFeather = null;
  }
  return cachedFeather ?? null;
}

function getMci(): React.ComponentType<any> | null {
  if (cachedMci !== undefined) return cachedMci;
  try {
    const mod = require("@expo/vector-icons/MaterialCommunityIcons");
    cachedMci = mod?.default ?? mod ?? null;
  } catch {
    cachedMci = null;
  }
  return cachedMci ?? null;
}

export function ChamberIcon({
  name,
  size = 18,
  color = colors.ink,
  style,
}: {
  name: IconName;
  size?: number;
  color?: string;
  style?: object;
}) {
  const mapped = ICON_MAP[name];
  if (mapped?.family === "feather") {
    const Feather = getFeather();
    if (Feather) {
      return (
        <Feather
          name={mapped.name}
          size={size}
          color={color}
          style={style}
          accessibilityElementsHidden
          importantForAccessibility="no"
        />
      );
    }
  } else if (mapped?.family === "mci") {
    const Mci = getMci();
    if (Mci) {
      return (
        <Mci
          name={mapped.name}
          size={size}
          color={color}
          style={style}
          accessibilityElementsHidden
          importantForAccessibility="no"
        />
      );
    }
  }
  return (
    <Ionicons
      name={name}
      size={size}
      color={color}
      style={style}
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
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
  "verified_official",
  "verified_licensed",
  "enacted",
  "accepted",
  "matched",
  "answered",
  "preferred",
  "clear",
  "responded",
  "replied",
  "green",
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
  "suggested",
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
  "relevant",
  "instructed",
  "filing_in_progress",
  "blue_a",
  "blue_i",
  "light_blue",
]);
const WARNING_STATES = new Set([
  "on_hold",
  "review_required",
  "needs_ocr",
  "changes_requested",
  "partially_paid",
  "partially_approved",
  "unpaid",
  "retry_scheduled",
  "delete_pending",
  "pending",
  "adjourned",
  "due",
  "due_today",
  "grace",
  "deferred",
  "high",
  "flagged",
  "deviation",
  "monitor",
  "requested",
  "required",
  "missing",
  "medium",
  "unverified",
  "orange",
  "yellow",
  "mixed",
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
  "disputed",
  "dead_letter",
  "high_risk",
  "quarantined",
  "repealed",
  "red",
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
  "retired",
  "grey",
  "not_checked",
  "disabled",
]);

function statusTone(status: string | null | undefined): StatusTone {
  const key = (status ?? "").trim().toLowerCase();
  if (SUCCESS_STATES.has(key)) return "success";
  if (DANGER_STATES.has(key)) return "danger";
  if (WARNING_STATES.has(key)) return "warning";
  if (INFO_STATES.has(key)) return "info";
  if (HOLLOW_STATES.has(key)) return "hollow";
  return "hollow";
}

const TONE_PALETTE: Record<
  StatusTone,
  { dot: string; bg: string; text: string; hollow?: boolean }
> = {
  success: { dot: colors.success, bg: colors.successSurface, text: colors.success },
  info: { dot: colors.info, bg: colors.infoSurface, text: colors.info },
  warning: { dot: colors.warning, bg: colors.warningSurface, text: colors.warning },
  danger: { dot: colors.danger, bg: colors.dangerSurface, text: colors.danger },
  accent: { dot: colors.brand, bg: colors.tonal, text: colors.brand },
  hollow: {
    dot: colors.muted,
    bg: colors.surfaceMuted,
    text: colors.inkSecondary,
    hollow: true,
  },
};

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
  const palette = TONE_PALETTE[tone];
  const text = label ?? formatEnumLabel(status);
  return (
    <View
      testID={testID}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        alignSelf: "flex-start",
        flexShrink: 0,
        maxWidth: "100%",
      }}
    >
      <View
        style={
          palette.hollow
            ? {
                width: 8,
                height: 8,
                borderRadius: 2,
                borderWidth: 1,
                borderColor: palette.dot,
                backgroundColor: "transparent",
                flexShrink: 0,
              }
            : {
                width: 8,
                height: 8,
                borderRadius: 2,
                backgroundColor: palette.dot,
                flexShrink: 0,
              }
        }
      />
      <Text
        style={{
          color: palette.text,
          fontFamily: fonts.sansSemiBold,
          fontSize: 12,
          lineHeight: 16,
          flexShrink: 1,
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
  if (decimals === undefined) {
    const major = amountMinor / 100;
    const hasFraction = amountMinor % 100 !== 0;
    const formatted = major.toLocaleString("en-US", {
      minimumFractionDigits: hasFraction ? 2 : 0,
      maximumFractionDigits: 2,
    });
    return `${code} ${formatted}`;
  }
  const major = amountMinor / 10 ** decimals;
  try {
    return new Intl.NumberFormat(code === "INR" ? "en-IN" : "en-US", {
      style: "currency",
      currency: code,
      minimumFractionDigits:
        decimals === 0 ? 0 : amountMinor % 10 ** decimals === 0 ? 0 : decimals,
      maximumFractionDigits: decimals,
    }).format(major);
  } catch {
    return `${code} ${major.toFixed(decimals)}`;
  }
}

export function formatCompactInr(amountMinor: number | null | undefined): string {
  if (amountMinor === null || amountMinor === undefined || !Number.isFinite(amountMinor)) {
    return "—";
  }
  const major = amountMinor / 100;
  const abs = Math.abs(major);
  const sign = major < 0 ? "-" : "";
  if (abs >= 99_95_000) {
    const cr = abs / 1e7;
    return `${sign}₹${cr.toFixed(cr >= 9.995 ? 1 : 2)} Cr`;
  }
  if (abs >= 1e5) {
    const lakhs = abs / 1e5;
    return `${sign}₹${lakhs.toFixed(1)} L`;
  }
  return formatMoneyMinor(amountMinor, "INR");
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return "Not recorded";
  const trimmed = iso.trim();
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (dateOnlyMatch) {
    const date = new Date(
      Date.UTC(Number(dateOnlyMatch[1]), Number(dateOnlyMatch[2]) - 1, Number(dateOnlyMatch[3])),
    );
    try {
      return new Intl.DateTimeFormat("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      }).format(date);
    } catch {
      return dateOnlyMatch[0];
    }
  }
  if (trimmed.includes("T")) {
    const parsed = Date.parse(trimmed);
    if (!Number.isNaN(parsed)) {
      try {
        return new Intl.DateTimeFormat("en-IN", {
          day: "numeric",
          month: "short",
          year: "numeric",
        }).format(new Date(parsed));
      } catch {
        return trimmed.slice(0, 10);
      }
    }
  }
  return iso;
}

export function formatShortDateTime(iso: string | null | undefined): string {
  if (!iso) return "Not recorded";
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return formatShortDate(iso);
  try {
    return new Intl.DateTimeFormat("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(parsed));
  } catch {
    return formatShortDate(iso);
  }
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return "Not recorded";
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return formatShortDate(iso);
  const diffSec = Math.round((Date.now() - parsed) / 1000);
  if (diffSec < 60 && diffSec >= -60) return "Just now";
  const diffMin = Math.round(diffSec / 60);
  if (diffMin > 0 && diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr > 0 && diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.round(diffHr / 24);
  if (diffDays === 1) return "Yesterday";
  if (diffDays > 1 && diffDays < 7) return `${diffDays}d ago`;
  return formatShortDate(iso);
}

export function eventKindColor(kind: string | null | undefined): string {
  switch ((kind ?? "").toLowerCase()) {
    case "hearing":
      return colors.brand;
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
      return colors.brand;
    default:
      return colors.inkSecondary;
  }
}

// Modern Chambers airy screen header.
export function RegisterHeader({
  title,
  eyebrow,
  subtitle,
  action,
  serif = false,
  editorial = false,
  testID,
}: {
  title: string;
  eyebrow?: string;
  subtitle?: string;
  action?: React.ReactNode;
  serif?: boolean;
  editorial?: boolean;
  testID?: string;
}) {
  const useEditorial = serif || editorial;
  return (
    <View style={{ paddingBottom: 4 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 12,
        }}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          {eyebrow ? (
            <Text
              numberOfLines={1}
              style={{
                color: colors.muted,
                fontFamily: fonts.sansMedium,
                fontSize: 13,
                lineHeight: 18,
              }}
            >
              {eyebrow}
            </Text>
          ) : null}
          <Text
            testID={testID}
            accessibilityRole="header"
            style={useEditorial ? styles.editorialTitle : styles.registerTitle}
          >
            {title}
          </Text>
          {subtitle ? <Text style={styles.muted}>{subtitle}</Text> : null}
        </View>
        {action ? <View style={{ paddingTop: 4 }}>{action}</View> : null}
      </View>
    </View>
  );
}

// Signature Modern Chambers deep Royal Indigo spotlight card (e.g., Next Hearing).
export function HeroSpotlightCard({
  badge,
  badgeLabel,
  eyebrow,
  title,
  subtitle,
  meta,
  actionLabel,
  ctaLabel,
  onPress,
  testID,
}: {
  badge?: string;
  badgeLabel?: string;
  eyebrow?: string;
  title: string;
  subtitle?: string | null;
  meta?: string | null;
  actionLabel?: string;
  ctaLabel?: string;
  onPress?: () => void;
  testID?: string;
}) {
  const pillText = badge ?? badgeLabel ?? eyebrow;
  const buttonText = actionLabel ?? ctaLabel;
  const inner = (
    <View
      testID={testID}
      style={{
        backgroundColor: colors.sidebar,
        borderRadius: radii.xl,
        padding: 18,
        gap: 10,
        ...floatingShadow,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        {eyebrow && (badge || badgeLabel) ? (
          <Text
            style={{
              color: colors.sidebarMuted,
              fontFamily: fonts.sansSemiBold,
              fontSize: 12,
              letterSpacing: 0,
            }}
          >
            {eyebrow}
          </Text>
        ) : null}
        {pillText ? (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              alignSelf: "flex-start",
              paddingVertical: 2,
            }}
          >
            <View
              style={{
                width: 8,
                height: 8,
                backgroundColor: colors.sidebarText,
              }}
            />
            <Text
              style={{
                color: colors.sidebarText,
                fontFamily: fonts.sansMedium,
                fontSize: 12,
                letterSpacing: 0,
                fontVariant: ["tabular-nums"],
              }}
            >
              {pillText}
            </Text>
          </View>
        ) : null}
      </View>
      <Text
        style={{
          color: colors.surface,
          fontFamily: fonts.sansSemiBold,
          fontSize: 22,
          lineHeight: 28,
          letterSpacing: -0.2,
        }}
      >
        {title}
      </Text>
      {subtitle ? (
        <Text
          style={{
            color: colors.sidebarText,
            fontFamily: fonts.sansMedium,
            fontSize: 14,
            lineHeight: 20,
          }}
        >
          {subtitle}
        </Text>
      ) : null}
      {meta ? (
        <Text
          style={{
            color: colors.sidebarMuted,
            fontFamily: fonts.sans,
            fontSize: 12,
            lineHeight: 18,
            fontVariant: ["tabular-nums"],
          }}
        >
          {meta}
        </Text>
      ) : null}
      {buttonText && onPress ? (
        <View style={{ paddingTop: 4 }}>
          <View
            style={{
              alignSelf: "flex-start",
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              borderWidth: 1,
              borderColor: colors.sidebarMuted,
              borderRadius: radii.pill,
              paddingHorizontal: 14,
              paddingVertical: 8,
            }}
          >
            <Text
              style={{
                color: colors.surface,
                fontFamily: fonts.sansSemiBold,
                fontSize: 13,
              }}
            >
              {buttonText}
            </Text>
            <ChamberIcon name="chevron-forward" size={14} color={colors.surface} />
          </View>
        </View>
      ) : null}
    </View>
  );

  if (onPress) {
    return (
      <Pressable
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => ({ opacity: pressed ? 0.92 : 1 })}
      >
        {inner}
      </Pressable>
    );
  }
  return inner;
}

// Elevated KPI strip: single crisp white 14px card of tabular figures with hairline dividers.
export function CounterStrip({
  items,
  scrollable = false,
}: {
  items: {
    key: string;
    label: string;
    value: string | number;
    tone?: "default" | "accent" | "danger" | "info" | "success" | "warning";
    onPress?: () => void;
    testID?: string;
  }[];
  scrollable?: boolean;
}) {
  const toneColor = (tone?: string) => {
    switch (tone) {
      case "accent":
        return colors.brand;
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
  const cells = items.map((item, idx) => {
    const inner = (
      <View
        style={{
          paddingVertical: 14,
          paddingHorizontal: scrollable ? 14 : 8,
          gap: 4,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.72}
          style={{
            fontFamily: fonts.sansBold,
            fontSize: 19,
            lineHeight: 23,
            color: toneColor(item.tone),
            fontVariant: ["tabular-nums"],
          }}
        >
          {String(item.value)}
        </Text>
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={{
            color: colors.muted,
            fontFamily: fonts.sansMedium,
            fontSize: 12,
            lineHeight: 14,
            textAlign: "center",
          }}
        >
          {item.label}
        </Text>
      </View>
    );
    const cellStyle = {
      ...(scrollable ? { minWidth: 96 } : { flex: 1, minWidth: 0 }),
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
  });

  if (scrollable) {
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.line,
          borderRadius: radii.xl,
          ...cardShadow,
        }}
        contentContainerStyle={{ flexDirection: "row", flexGrow: 1 }}
      >
        {cells}
      </ScrollView>
    );
  }

  return (
    <View
      style={{
        flexDirection: "row",
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.line,
        borderRadius: radii.xl,
        overflow: "hidden",
        ...cardShadow,
      }}
    >
      {cells}
    </View>
  );
}

export function SectionRule({
  title,
  count,
  icon,
  action,
  actionLabel,
  onAction,
  testID,
}: {
  title: string;
  count?: number | string | null;
  icon?: IconName;
  action?: React.ReactNode;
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
        paddingTop: 6,
        paddingBottom: 2,
        gap: 8,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 7, flex: 1, minWidth: 0 }}>
        {icon ? <ChamberIcon name={icon} size={15} color={colors.brand} /> : null}
        <Text
          accessibilityRole="header"
          style={{
            color: colors.ink,
            fontFamily: fonts.sansSemiBold,
            fontSize: 15,
            lineHeight: 20,
            letterSpacing: -0.2,
            flexShrink: 1,
          }}
        >
          {title}
        </Text>
        {count !== undefined && count !== null ? (
          <View
            style={{
              backgroundColor: colors.surfaceMuted,
              paddingHorizontal: 7,
              paddingVertical: 2,
              borderRadius: radii.pill,
            }}
          >
            <Text
              style={{
                fontFamily: fonts.sansMedium,
                fontSize: 12,
                color: colors.muted,
                fontVariant: ["tabular-nums"],
              }}
            >
              {count}
            </Text>
          </View>
        ) : null}
      </View>
      {action ? (
        action
      ) : actionLabel && onAction ? (
        <Pressable
          accessibilityRole="button"
          onPress={onAction}
          style={({ pressed }) => ({
            minHeight: target,
            minWidth: target,
            alignItems: "center",
            justifyContent: "center",
            paddingHorizontal: 6,
            opacity: pressed ? 0.65 : 1,
          })}
        >
          <Text
            style={{
              color: colors.brand,
              fontFamily: fonts.sansSemiBold,
              fontSize: 13,
            }}
          >
            {actionLabel}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function SurfaceCard({
  children,
  onPress,
  testID,
  padding = 14,
}: {
  children: React.ReactNode;
  /** Retained for callers; Option A shows state with a marker, not a coloured side stripe. */
  accentColor?: string;
  onPress?: () => void;
  testID?: string;
  padding?: number;
}) {
  const cardStyle = {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.lg,
    padding,
    gap: 8,
    ...cardShadow,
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

// Compact Modern Chambers action button (>=44pt touch target, 10px radius).
export function ActionChip({
  label,
  icon,
  variant = "outline",
  onPress,
  disabled,
  testID,
  fullWidth,
  accessibilityLabel,
}: {
  label: string;
  icon?: IconName;
  variant?:
    | "primary"
    | "secondary"
    | "outline"
    | "selected"
    | "danger"
    | "dangerSolid"
    | "ghost";
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
  fullWidth?: boolean;
  accessibilityLabel?: string;
}) {
  const bg =
    variant === "primary"
      ? colors.brand
      : variant === "dangerSolid"
        ? colors.danger
        : variant === "selected"
          ? colors.ink
          : variant === "secondary"
            ? colors.tonal
            : variant === "danger"
              ? colors.dangerSurface
              : variant === "ghost"
                ? "transparent"
                : colors.surface;
  const border =
    variant === "primary"
      ? colors.brand
      : variant === "dangerSolid"
        ? colors.danger
        : variant === "selected"
          ? colors.ink
          : variant === "secondary"
            ? colors.tonal
            : variant === "danger"
              ? colors.danger
              : variant === "ghost"
                ? "transparent"
                : colors.borderInteractive;
  const fg =
    variant === "primary" || variant === "selected" || variant === "dangerSolid"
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
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: !!disabled, selected: variant === "selected" }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        minHeight: target,
        minWidth: target,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderRadius: radii.md,
        borderWidth: variant === "ghost" || variant === "secondary" ? 0 : 1,
        borderColor: border,
        backgroundColor: bg,
        opacity: disabled ? 0.45 : pressed ? 0.78 : 1,
        alignSelf: fullWidth ? "stretch" : "flex-start",
      })}
    >
      {icon ? <ChamberIcon name={icon} size={15} color={fg} /> : null}
      <Text
        numberOfLines={1}
        ellipsizeMode="tail"
        style={{
          color: fg,
          fontFamily: fonts.sansSemiBold,
          fontSize: 13.5,
          lineHeight: 18,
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
  disabled = false,
  accessibilityLabel,
  testID,
}: {
  options: { value: T; label: string; count?: number; testID?: string }[];
  value: T;
  onChange: (next: T) => void;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
}) {
  return (
    <ScrollView
      testID={testID}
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
            disabled={disabled}
            accessibilityRole="button"
            accessibilityState={{ selected: active, disabled }}
            onPress={() => onChange(option.value)}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              minHeight: target,
              minWidth: target,
              paddingHorizontal: 13,
              paddingVertical: 8,
              borderRadius: radii.pill,
              borderWidth: 1,
              borderColor: active ? colors.ink : colors.borderInteractive,
              backgroundColor: active
                ? colors.ink
                : pressed
                  ? colors.surfaceMuted
                  : colors.surface,
              opacity: disabled ? 0.5 : 1,
            })}
          >
            <Text
              style={{
                color: active ? colors.surface : colors.inkSecondary,
                fontFamily: active ? fonts.sansSemiBold : fonts.sansMedium,
                fontSize: 13,
              }}
            >
              {option.label}
            </Text>
            {option.count !== undefined ? (
              <Text
                style={{
                  fontFamily: fonts.sansMedium,
                  fontSize: 12,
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

// Clean single-row underlined tab strip (Modern Chambers Royal Indigo active rule).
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
        backgroundColor: colors.surface,
        borderBottomWidth: 1,
        borderBottomColor: colors.line,
        borderRadius: radii.md,
      }}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityRole="tablist"
        accessibilityLabel={accessibilityLabel}
        contentContainerStyle={{ gap: 4, paddingHorizontal: 6 }}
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
                justifyContent: "center",
                gap: 5,
                minHeight: target,
                minWidth: target,
                paddingHorizontal: 12,
                borderBottomWidth: 2.5,
                borderBottomColor: active ? colors.brand : "transparent",
                opacity: pressed ? 0.72 : 1,
              })}
            >
              <Text
                style={{
                  color: active ? colors.brand : colors.muted,
                  fontFamily: active ? fonts.sansSemiBold : fonts.sansMedium,
                  fontSize: 14,
                }}
              >
                {item.label}
              </Text>
              {item.count !== undefined ? (
                <Text
                  style={{
                    fontFamily: fonts.sansMedium,
                    fontSize: 12,
                    color: active ? colors.brand : colors.muted,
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
  showClear,
  placeholder,
  testID,
  submitTestID,
  clearTestID,
  autoFocus,
  maxLength,
  spellCheck,
  accessibilityLabel,
}: {
  value: string;
  onChangeText: (text: string) => void;
  onSubmit?: () => void;
  onClear?: () => void;
  showClear?: boolean;
  placeholder: string;
  testID?: string;
  submitTestID?: string;
  clearTestID?: string;
  autoFocus?: boolean;
  maxLength?: number;
  spellCheck?: boolean;
  accessibilityLabel?: string;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <View
      testID={testID ? `${testID}-container` : undefined}
      style={{
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: colors.surface,
        borderWidth: focused ? 1.5 : 1,
        borderColor: focused ? colors.brand : colors.borderInteractive,
        borderRadius: radii.lg,
        minHeight: target + 10,
        paddingVertical: 4,
        paddingLeft: 12,
        paddingRight: 5,
        gap: 6,
        ...cardShadow,
      }}
    >
      <View style={{ flexShrink: 0 }}>
        <ChamberIcon
          name="search-outline"
          size={17}
          color={focused ? colors.brand : colors.muted}
        />
      </View>
      <TextInput
        testID={testID}
        accessibilityLabel={accessibilityLabel ?? placeholder}
        value={value}
        onChangeText={onChangeText}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        maxLength={maxLength}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        autoFocus={autoFocus}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={spellCheck}
        returnKeyType="search"
        onSubmitEditing={onSubmit}
        style={{
          flex: 1,
          minWidth: 0,
          color: colors.ink,
          fontFamily: fonts.sans,
          fontSize: 15,
          lineHeight: 20,
          paddingVertical: 8,
        }}
      />
      {(value.length > 0 || showClear) && onClear ? (
        <Pressable
          testID={clearTestID}
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          onPress={onClear}
          style={{
            minWidth: target,
            minHeight: target,
            flexShrink: 0,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <ChamberIcon name="close-circle" size={17} color={colors.muted} />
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
            borderRadius: radii.sm,
            minHeight: target,
            minWidth: target,
            flexShrink: 0,
            paddingHorizontal: 14,
            justifyContent: "center",
            alignItems: "center",
            opacity: pressed ? 0.8 : 1,
          })}
        >
          <Text
            numberOfLines={1}
            style={{
              color: colors.surface,
              fontFamily: fonts.sansSemiBold,
              fontSize: 13,
            }}
          >
            Search
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function FocusedInput({
  label,
  value,
  onChangeText,
  placeholder,
  multiline,
  numberOfLines,
  keyboardType,
  autoCapitalize,
  autoCorrect,
  maxLength,
  error,
  hint,
  helper,
  testID,
  editable = true,
  minHeight,
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  multiline?: boolean;
  numberOfLines?: number;
  keyboardType?: React.ComponentProps<typeof TextInput>["keyboardType"];
  autoCapitalize?: React.ComponentProps<typeof TextInput>["autoCapitalize"];
  autoCorrect?: boolean;
  maxLength?: number;
  error?: string | null;
  hint?: string | null;
  helper?: string | null;
  testID?: string;
  editable?: boolean;
  minHeight?: number;
}) {
  const [focused, setFocused] = useState(false);
  const helperText = hint ?? helper;
  const computedMinHeight =
    minHeight ?? (multiline ? Math.max(92, (numberOfLines ?? 3) * 24 + 20) : undefined);
  return (
    <View style={{ gap: 5, flex: 1, minWidth: 0 }}>
      <View
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <Text style={[styles.fieldLabel, { flex: 1, minWidth: 0 }]}>{label}</Text>
        {maxLength ? (
          <Text style={[styles.mono, { fontSize: 12, color: colors.muted, flexShrink: 0 }]}>
            {value.length}/{maxLength}
          </Text>
        ) : null}
      </View>
      <TextInput
        testID={testID}
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        multiline={multiline}
        numberOfLines={numberOfLines}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
        autoCorrect={autoCorrect}
        maxLength={maxLength}
        editable={editable}
        textAlignVertical={multiline ? "top" : "center"}
        style={[
          styles.field,
          computedMinHeight ? { minHeight: computedMinHeight } : null,
          {
            minWidth: 0,
            borderWidth: focused ? 1.5 : 1,
            borderColor: error
              ? colors.danger
              : focused
                ? colors.brand
                : colors.borderInteractive,
            opacity: editable ? 1 : 0.6,
          },
        ]}
      />
      {error ? (
        <Text
          accessibilityRole="alert"
          style={{ color: colors.danger, fontFamily: fonts.sansMedium, fontSize: 12.5 }}
        >
          {error}
        </Text>
      ) : helperText ? (
        <Text style={styles.label}>{helperText}</Text>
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
    info: {
      bg: colors.infoSurface,
      border: colors.info,
      fg: colors.info,
      icon: "information-circle-outline" as IconName,
    },
    warning: {
      bg: colors.warningSurface,
      border: colors.warning,
      fg: colors.warning,
      icon: "alert-circle-outline" as IconName,
    },
    danger: {
      bg: colors.dangerSurface,
      border: colors.danger,
      fg: colors.danger,
      icon: "warning-outline" as IconName,
    },
    success: {
      bg: colors.successSurface,
      border: colors.success,
      fg: colors.success,
      icon: "checkmark-circle-outline" as IconName,
    },
    accent: {
      bg: colors.tonal,
      border: colors.brand,
      fg: colors.brand,
      icon: "shield-checkmark-outline" as IconName,
    },
  }[tone];

  return (
    <View
      testID={testID}
      accessibilityRole={tone === "danger" || tone === "warning" ? "alert" : undefined}
      style={{
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.line,
        borderRadius: radii.lg,
        padding: 13,
        gap: 8,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 9 }}>
        <ChamberIcon name={palette.icon} size={17} color={palette.fg} style={{ marginTop: 2 }} />
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          {title ? (
            <Text
              style={{
                color: palette.fg,
                fontFamily: fonts.sansSemiBold,
                fontSize: 14,
              }}
            >
              {title}
            </Text>
          ) : null}
          <Text style={[styles.body, { fontSize: 13.5, lineHeight: 20 }]}>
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
  const pulse = useRef(
    typeof Animated?.Value === "function" ? new Animated.Value(0.6) : null,
  ).current;

  useEffect(() => {
    if (!pulse || typeof Animated?.loop !== "function") return;
    let active = true;
    let loop: Animated.CompositeAnimation | null = null;
    const start = (reduced: boolean) => {
      if (!active || reduced) return;
      loop = Animated.loop(
        Animated.sequence([
          Animated.timing(pulse, {
            toValue: 1,
            duration: 720,
            useNativeDriver: true,
          }),
          Animated.timing(pulse, {
            toValue: 0.48,
            duration: 720,
            useNativeDriver: true,
          }),
        ]),
      );
      loop.start();
    };
    if (typeof AccessibilityInfo?.isReduceMotionEnabled === "function") {
      void AccessibilityInfo.isReduceMotionEnabled()
        .then(start)
        .catch(() => start(false));
    } else {
      start(false);
    }
    return () => {
      active = false;
      loop?.stop();
    };
  }, [pulse]);

  const cardBaseStyle = {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.lg,
    padding: 15,
    gap: 9,
  };
  return (
    <View
      accessibilityLiveRegion="polite"
      accessibilityLabel="Loading"
      style={{ gap: 10, paddingVertical: 6 }}
    >
      {Array.from({ length: count }).map((_, idx) => {
        const inner = (
          <>
            <View
              style={{
                height: 15,
                width: idx % 2 === 0 ? "74%" : "62%",
                backgroundColor: colors.surfaceMuted,
                borderRadius: 6,
              }}
            />
            <View
              style={{
                height: 12,
                width: idx % 2 === 0 ? "46%" : "56%",
                backgroundColor: colors.surfaceMuted,
                borderRadius: 6,
              }}
            />
          </>
        );
        return pulse && Animated?.View ? (
          <Animated.View key={idx} style={[cardBaseStyle, { opacity: pulse }]}>
            {inner}
          </Animated.View>
        ) : (
          <View key={idx} style={cardBaseStyle}>
            {inner}
          </View>
        );
      })}
    </View>
  );
}

export function useSafeInsets(): {
  top: number;
  bottom: number;
  left: number;
  right: number;
} {
  try {
    const mod = require("react-native-safe-area-context") as typeof import("react-native-safe-area-context");
    if (typeof mod.useSafeAreaInsets === "function") {
      const insets = mod.useSafeAreaInsets();
      return {
        top: insets?.top ?? 0,
        bottom: insets?.bottom ?? 0,
        left: insets?.left ?? 0,
        right: insets?.right ?? 0,
      };
    }
  } catch {
    // Node test environments may not mount SafeAreaProvider.
  }
  return { top: 0, bottom: 0, left: 0, right: 0 };
}

export function useSafeBottomInset(): number {
  return useSafeInsets().bottom;
}

export function useDebouncedValue<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState<T>(value);

  useEffect(() => {
    if (delayMs <= 0) {
      setDebounced(value);
      return;
    }
    const timer = setTimeout(() => {
      setDebounced(value);
    }, delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return delayMs <= 0 ? value : debounced;
}

export type ToastTone = "success" | "error" | "danger" | "warning" | "info";
export type ToastItem = { id: number; message: string; tone: ToastTone };
export type ToastContextValue = {
  show: (message: string, tone?: ToastTone) => void;
  showToast: (message: string, tone?: ToastTone) => void;
  activeToast: ToastItem | null;
  dismiss: () => void;
};

const ToastContext = createContext<ToastContextValue>({
  show: () => {},
  showToast: () => {},
  activeToast: null,
  dismiss: () => {},
});

export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}

function ToastBannerOverlay({
  toast,
  onDismiss,
  inModal = false,
}: {
  toast: ToastItem | null;
  onDismiss: () => void;
  inModal?: boolean;
}) {
  const insets = useSafeInsets();
  const { width, height } = useWindowDimensions();
  const isTablet = width >= 768 && height >= 600;

  if (!toast) return null;

  const isError = toast.tone === "error" || toast.tone === "danger";
  const palette = isError
    ? { bg: colors.danger, icon: "warning-outline" as IconName }
    : toast.tone === "warning"
      ? { bg: colors.warning, icon: "warning-outline" as IconName }
      : toast.tone === "success"
        ? { bg: colors.success, icon: "checkmark-circle-outline" as IconName }
        : { bg: colors.sidebar, icon: "information-circle-outline" as IconName };

  const bottomOffset = inModal
    ? Math.max(insets.bottom + 20, 24)
    : isTablet
      ? Math.max(insets.bottom + 24, 28)
      : Math.max(insets.bottom + 76, 86);

  return (
    <View
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: Math.max(insets.left + 16, 16),
        right: Math.max(insets.right + 16, 16),
        bottom: bottomOffset,
        alignItems: "center",
        zIndex: 999,
      }}
    >
      <Pressable
        testID={inModal ? "modal-toast-banner" : "toast-banner"}
        accessibilityRole={isError ? "alert" : "button"}
        accessibilityLiveRegion={isError ? "assertive" : "polite"}
        accessibilityHint="Double tap to dismiss"
        onPress={onDismiss}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 9,
          backgroundColor: palette.bg,
          borderWidth: 1,
          borderColor: palette.bg,
          paddingHorizontal: 15,
          paddingVertical: 12,
          borderRadius: radii.lg,
          maxWidth: 520,
          ...floatingShadow,
        }}
      >
        <ChamberIcon name={palette.icon} size={17} color={colors.surface} />
        <Text
          testID={inModal ? "modal-toast-message" : "toast-message"}
          style={{
            color: colors.surface,
            fontFamily: fonts.sansMedium,
            fontSize: 13.5,
            lineHeight: 19,
            flexShrink: 1,
          }}
        >
          {toast.message}
        </Text>
      </Pressable>
    </View>
  );
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toast, setToast] = useState<ToastItem | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dismiss = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    setToast(null);
  }, []);

  const showToast = useCallback((message: string, tone: ToastTone = "info") => {
    if (timerRef.current) clearTimeout(timerRef.current);
    setToast({ id: Date.now(), message, tone });
    timerRef.current = setTimeout(() => {
      setToast(null);
      timerRef.current = null;
    }, 3400);
  }, []);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  const contextValue = useMemo<ToastContextValue>(
    () => ({ show: showToast, showToast, activeToast: toast, dismiss }),
    [showToast, toast, dismiss],
  );

  return (
    <ToastContext.Provider value={contextValue}>
      {children}
      <ToastBannerOverlay toast={toast} onDismiss={dismiss} />
    </ToastContext.Provider>
  );
}

export function ScreenKeyboardScroll({
  testID,
  refreshControl,
  children,
  style,
  contentContainerStyle,
}: {
  testID?: string;
  refreshControl?: React.ComponentProps<typeof ScrollView>["refreshControl"];
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
}) {
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <ScrollView
        testID={testID}
        style={style}
        refreshControl={refreshControl}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, contentContainerStyle]}
      >
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

export function SheetModal({
  visible,
  title,
  subtitle,
  onClose,
  closeDisabled = false,
  children,
  testID,
}: {
  visible: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  closeDisabled?: boolean;
  children: React.ReactNode;
  testID?: string;
}) {
  const insets = useSafeInsets();
  const { width, height } = useWindowDimensions();
  const isTablet = width >= 768 && height >= 600;
  const { activeToast, dismiss } = useToast();
  const handleClose = closeDisabled ? () => {} : onClose;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      supportedOrientations={[
        "portrait",
        "portrait-upside-down",
        "landscape",
        "landscape-left",
        "landscape-right",
      ]}
      onRequestClose={handleClose}
    >
      <KeyboardAvoidingView
        behavior="padding"
        style={
          isTablet
            ? {
                flex: 1,
                backgroundColor: colors.overlay,
                justifyContent: "center",
                alignItems: "center",
                padding: 24,
                paddingTop: Math.max(insets.top + 16, 24),
                paddingBottom: Math.max(insets.bottom + 16, 24),
                paddingLeft: Math.max(insets.left + 24, 24),
                paddingRight: Math.max(insets.right + 24, 24),
              }
            : {
                flex: 1,
                backgroundColor: colors.overlay,
                justifyContent: "flex-end",
                paddingTop: insets.top,
                paddingLeft: insets.left,
                paddingRight: insets.right,
              }
        }
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss sheet"
          accessibilityState={{ disabled: closeDisabled }}
          disabled={closeDisabled}
          onPress={closeDisabled ? undefined : onClose}
          style={
            isTablet
              ? { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }
              : { flex: 1 }
          }
        />
        <View
          testID={testID}
          accessibilityViewIsModal
          onAccessibilityEscape={closeDisabled ? undefined : onClose}
          style={
            isTablet
              ? {
                  backgroundColor: colors.surface,
                  borderRadius: radii.xl,
                  maxHeight: "86%",
                  width: "100%",
                  maxWidth: 560,
                  alignSelf: "center",
                  overflow: "hidden",
                  ...floatingShadow,
                }
              : {
                  backgroundColor: colors.surface,
                  borderTopLeftRadius: radii.sheet,
                  borderTopRightRadius: radii.sheet,
                  maxHeight: "90%",
                  width: "100%",
                  maxWidth: 720,
                  alignSelf: "center",
                  ...floatingShadow,
                }
          }
        >
          {!isTablet ? (
            <View style={{ alignItems: "center", paddingTop: 10, paddingBottom: 2 }}>
              <View
                style={{
                  width: 36,
                  height: 4,
                  borderRadius: 2,
                  backgroundColor: colors.rule,
                }}
              />
            </View>
          ) : null}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: 18,
              paddingVertical: 12,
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
                  fontFamily: fonts.sansBold,
                  fontSize: 19,
                  lineHeight: 25,
                  letterSpacing: -0.3,
                }}
              >
                {title}
              </Text>
              {subtitle ? <Text style={styles.muted}>{subtitle}</Text> : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close"
              accessibilityState={{ disabled: closeDisabled }}
              disabled={closeDisabled}
              onPress={closeDisabled ? undefined : onClose}
              style={({ pressed }) => ({
                minWidth: target,
                minHeight: target,
                borderRadius: radii.pill,
                backgroundColor:
                  pressed && !closeDisabled ? colors.surfaceMuted : colors.paper,
                alignItems: "center",
                justifyContent: "center",
                opacity: closeDisabled ? 0.4 : 1,
              })}
            >
              <ChamberIcon name="close" size={20} color={colors.ink} />
            </Pressable>
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              paddingHorizontal: 18,
              paddingTop: 14,
              paddingBottom: isTablet ? 20 : Math.max(insets.bottom + 20, 28),
              gap: 12,
            }}
          >
            {children}
          </ScrollView>
        </View>
        {visible && activeToast ? (
          <ToastBannerOverlay toast={activeToast} onDismiss={dismiss} inModal />
        ) : null}
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function ConfirmSheet({
  visible,
  title,
  message,
  confirmLabel,
  cancelLabel = "Cancel",
  destructive = false,
  busy = false,
  error,
  noteLabel,
  notePlaceholder,
  noteRequired = false,
  onConfirm,
  onCancel,
  testID,
}: {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  error?: string | null;
  noteLabel?: string;
  notePlaceholder?: string;
  noteRequired?: boolean;
  onConfirm: (note: string) => void;
  onCancel: () => void;
  testID?: string;
}) {
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!visible) setNote("");
  }, [visible]);

  const canConfirm = !busy && (!noteRequired || note.trim().length > 0);
  return (
    <SheetModal
      visible={visible}
      title={title}
      onClose={busy ? () => {} : onCancel}
      closeDisabled={busy}
      testID={testID}
    >
      <Text style={styles.body}>{message}</Text>
      {error ? (
        <InlineBanner
          testID={testID ? `${testID}-error` : undefined}
          tone="danger"
          message={error}
        />
      ) : null}
      {noteLabel ? (
        <FocusedInput
          label={noteLabel}
          value={note}
          onChangeText={setNote}
          placeholder={notePlaceholder}
          multiline
          minHeight={84}
        />
      ) : null}
      <View style={[styles.row, { justifyContent: "flex-end", paddingTop: 4 }]}>
        <ActionChip
          testID={testID ? `${testID}-cancel` : undefined}
          label={cancelLabel}
          variant="outline"
          disabled={busy}
          onPress={onCancel}
        />
        <ActionChip
          testID={testID ? `${testID}-confirm` : undefined}
          label={busy ? "Working…" : confirmLabel}
          variant={destructive ? "dangerSolid" : "primary"}
          disabled={!canConfirm}
          onPress={() => onConfirm(note.trim())}
        />
      </View>
    </SheetModal>
  );
}

export function FloatingActionButton({
  label,
  icon = "add",
  onPress,
  testID,
}: {
  label: string;
  icon?: IconName;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        position: "absolute",
        right: 18,
        bottom: 18,
        width: 56,
        height: 56,
        borderRadius: 28,
        backgroundColor: pressed ? colors.brandDark : colors.brand,
        alignItems: "center",
        justifyContent: "center",
        ...floatingShadow,
      })}
    >
      <ChamberIcon name={icon} size={24} color={colors.surface} />
    </Pressable>
  );
}

export type RecordPickerOption<T = unknown> = {
  id: string;
  title: string;
  subtitle?: string | null;
  meta?: string | null;
  badgeLabel?: string | null;
  badgeStatus?: string | null;
  data?: T;
};

export type RecordPickerPage<T = unknown> = {
  items: ReadonlyArray<RecordPickerOption<T>>;
  nextCursor?: string | null;
};

function isTransientNextPageFailure(err: unknown, failure: ReadFailure): boolean {
  if (failure.kind === "offline") return true;
  if (failure.kind === "restricted" || failure.kind === "contract") return false;
  const status = errorStatus(err);
  return status !== null && [429, 502, 503, 504].includes(status);
}

export function RecordPickerField({
  label,
  valueLabel,
  valueSubtitle,
  placeholder = "Select record…",
  onPress,
  onClear,
  disabled = false,
  helper,
  error,
  icon = "chevron-down",
  testID,
  clearTestID,
}: {
  label: string;
  valueLabel?: string | null;
  valueSubtitle?: string | null;
  placeholder?: string;
  onPress: () => void;
  onClear?: () => void;
  disabled?: boolean;
  helper?: string | null;
  error?: string | null;
  icon?: IconName;
  testID?: string;
  clearTestID?: string;
}) {
  const hasValue = Boolean(valueLabel && valueLabel.trim());
  return (
    <View style={{ gap: 5 }}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: error ? colors.danger : colors.borderInteractive,
          borderRadius: radii.lg,
          minHeight: target,
          opacity: disabled ? 0.6 : 1,
          ...cardShadow,
        }}
      >
        <Pressable
          testID={testID}
          accessibilityRole="button"
          accessibilityLabel={
            hasValue ? `${label}: ${valueLabel}` : `${label}: ${placeholder}`
          }
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={onPress}
          style={({ pressed }) => ({
            flex: 1,
            minHeight: target,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingLeft: 13,
            paddingRight: hasValue && onClear && !disabled ? 4 : 12,
            paddingVertical: 9,
            gap: 8,
            opacity: pressed ? 0.78 : 1,
          })}
        >
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text
              numberOfLines={1}
              style={{
                color: hasValue ? colors.ink : colors.muted,
                fontFamily: hasValue ? fonts.sansMedium : fonts.sans,
                fontSize: 14.5,
                lineHeight: 20,
              }}
            >
              {hasValue ? valueLabel : placeholder}
            </Text>
            {hasValue && valueSubtitle ? (
              <Text
                numberOfLines={1}
                style={{
                  color: colors.muted,
                  fontFamily: fonts.sans,
                  fontSize: 12.5,
                  lineHeight: 17,
                }}
              >
                {valueSubtitle}
              </Text>
            ) : null}
          </View>
          <ChamberIcon name={icon} size={17} color={colors.muted} />
        </Pressable>
        {hasValue && onClear && !disabled ? (
          <Pressable
            testID={clearTestID}
            accessibilityRole="button"
            accessibilityLabel={`Clear ${label}`}
            onPress={onClear}
            style={{
              minWidth: target,
              minHeight: target,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <ChamberIcon name="close-circle" size={17} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <Text
          accessibilityRole="alert"
          style={{ color: colors.danger, fontFamily: fonts.sansMedium, fontSize: 12.5 }}
        >
          {error}
        </Text>
      ) : helper ? (
        <Text style={styles.label}>{helper}</Text>
      ) : null}
    </View>
  );
}

export type RecordPickerSheetProps<T = unknown> = {
  visible: boolean;
  title: string;
  subtitle?: string;
  searchPlaceholder?: string;
  selectedId?: string | null;
  selectedLabel?: string | null;
  allowClear?: boolean;
  allowClearWhenUnselected?: boolean;
  clearLabel?: string;
  allowCustom?: boolean;
  customLabel?: string;
  customPlaceholder?: string;
  initialCustomValue?: string;
  onSelectCustom?: (customValue: string) => void;
  loadPage: (
    query: string,
    cursor: string | null,
    signal: AbortSignal,
  ) => Promise<RecordPickerPage<T>>;
  onSelect: (option: RecordPickerOption<T>) => void;
  onClear?: () => void;
  onClose: () => void;
  inline?: boolean;
  onBack?: () => void;
  emptyTitle?: string;
  emptyMessage?: string;
  debounceMs?: number;
  testID?: string;
};

export function RecordPickerSheet<T = unknown>({
  visible,
  title,
  subtitle,
  searchPlaceholder = "Search records…",
  selectedId,
  selectedLabel,
  allowClear = false,
  allowClearWhenUnselected = true,
  clearLabel,
  allowCustom = false,
  customLabel = "Use custom value",
  customPlaceholder = "Enter custom value…",
  initialCustomValue = "",
  onSelectCustom,
  loadPage,
  onSelect,
  onClear,
  onClose,
  inline = false,
  onBack,
  emptyTitle = "No matching records",
  emptyMessage = "Try adjusting your search terms.",
  debounceMs = 180,
  testID,
}: RecordPickerSheetProps<T>) {
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [reloadNonce, setReloadNonce] = useState(0);
  const [items, setItems] = useState<RecordPickerOption<T>[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failure, setFailure] = useState<ReadFailure | null>(null);
  const [customMode, setCustomMode] = useState(false);
  const [customValue, setCustomValue] = useState(initialCustomValue);

  const loadPageRef = useRef(loadPage);
  loadPageRef.current = loadPage;
  const seenCursorsRef = useRef<Set<string>>(new Set());
  const activeAbortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    if (!visible) {
      activeAbortRef.current?.abort();
      activeAbortRef.current = null;
      setSearchInput("");
      setDebouncedQuery("");
      setCustomMode(false);
      return;
    }
    setCustomValue(initialCustomValue);
  }, [visible, initialCustomValue]);

  useEffect(() => {
    if (!visible) return;
    if (searchInput === debouncedQuery) return;
    if (debounceMs <= 0) {
      setDebouncedQuery(searchInput);
      return;
    }
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput);
    }, debounceMs);
    return () => clearTimeout(timer);
  }, [visible, searchInput, debouncedQuery, debounceMs]);

  useEffect(() => {
    if (!visible) return;
    activeAbortRef.current?.abort();
    const ctrl = new AbortController();
    activeAbortRef.current = ctrl;
    const seq = ++requestSeqRef.current;
    seenCursorsRef.current = new Set();
    setLoading(true);
    setLoadingMore(false);
    setFailure(null);

    void loadPageRef
      .current(debouncedQuery.trim(), null, ctrl.signal)
      .then((page) => {
        if (ctrl.signal.aborted || seq !== requestSeqRef.current) return;
        const next = page.nextCursor ?? null;
        if (next !== null && !next.trim()) {
          throw new ContractError("continuation cursor");
        }
        if (next !== null) {
          seenCursorsRef.current.add(next);
        }
        const unique: RecordPickerOption<T>[] = [];
        const seenIds = new Set<string>();
        for (const opt of page.items) {
          if (!seenIds.has(opt.id)) {
            seenIds.add(opt.id);
            unique.push(opt);
          }
        }
        setItems(unique);
        setNextCursor(next);
        setFailure(null);
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted || seq !== requestSeqRef.current) return;
        // First-page, authorization, policy and unknown errors always hide cached private rows.
        setItems([]);
        setNextCursor(null);
        setFailure(readFailure(err));
      })
      .finally(() => {
        if (!ctrl.signal.aborted && seq === requestSeqRef.current) {
          setLoading(false);
        }
      });

    return () => {
      ctrl.abort();
    };
  }, [visible, debouncedQuery, reloadNonce]);

  const handleLoadMore = async () => {
    if (!visible || loading || loadingMore || !nextCursor) return;
    const cursorToLoad = nextCursor;
    activeAbortRef.current?.abort();
    const ctrl = new AbortController();
    activeAbortRef.current = ctrl;
    const seq = ++requestSeqRef.current;
    setLoadingMore(true);
    setFailure(null);

    try {
      const page = await loadPageRef.current(
        debouncedQuery.trim(),
        cursorToLoad,
        ctrl.signal,
      );
      if (ctrl.signal.aborted || seq !== requestSeqRef.current) return;
      const next = page.nextCursor ?? null;
      if (
        next !== null &&
        (!next.trim() || next === cursorToLoad || seenCursorsRef.current.has(next))
      ) {
        throw new ContractError("repeating continuation");
      }
      if (next !== null) {
        seenCursorsRef.current.add(next);
      }
      setItems((prev) => {
        const seenIds = new Set(prev.map((item) => item.id));
        const merged = [...prev];
        for (const opt of page.items) {
          if (!seenIds.has(opt.id)) {
            seenIds.add(opt.id);
            merged.push(opt);
          }
        }
        return merged;
      });
      setNextCursor(next);
      setFailure(null);
    } catch (err: unknown) {
      if (ctrl.signal.aborted || seq !== requestSeqRef.current) return;
      const mapped = readFailure(err);
      if (!isTransientNextPageFailure(err, mapped)) {
        // Authorization, policy, contract, and unknown errors hide cached private data.
        setItems([]);
        setNextCursor(null);
      }
      setFailure(mapped);
    } finally {
      if (!ctrl.signal.aborted && seq === requestSeqRef.current) {
        setLoadingMore(false);
      }
    }
  };

  const trimmedSelectedLabel = selectedLabel?.trim() || "";
  const hasSelectedLabel = trimmedSelectedLabel.length > 0;
  const hasSelection = Boolean(
    (selectedId && selectedId.trim()) || hasSelectedLabel,
  );
  const showClearAction = Boolean(
    allowClear && onClear && (hasSelection || allowClearWhenUnselected !== false),
  );
  const effectiveClearLabel =
    clearLabel ?? (hasSelection ? "Clear selection" : "Leave unassigned");

  const pickerBody = (
    <>
      <SearchBar
        testID={testID ? `${testID}-search` : "record-picker-search"}
        submitTestID={testID ? `${testID}-search-submit` : "record-picker-search-submit"}
        clearTestID={testID ? `${testID}-search-clear` : "record-picker-search-clear"}
        value={searchInput}
        onChangeText={setSearchInput}
        onSubmit={() => {
          if (searchInput === debouncedQuery) {
            setReloadNonce((n) => n + 1);
          } else {
            setDebouncedQuery(searchInput);
          }
        }}
        showClear={searchInput.length > 0 || debouncedQuery.length > 0}
        onClear={() => {
          setSearchInput("");
          setDebouncedQuery("");
        }}
        placeholder={searchPlaceholder}
      />

      {hasSelectedLabel ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 8,
            backgroundColor: colors.tonal,
            borderRadius: radii.md,
            paddingHorizontal: 12,
            paddingVertical: 9,
          }}
        >
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={styles.sectionLabel}>Currently selected</Text>
            <Text
              numberOfLines={1}
              style={[styles.body, { fontFamily: fonts.sansSemiBold }]}
            >
              {trimmedSelectedLabel}
            </Text>
          </View>
          {showClearAction && onClear ? (
            <ActionChip
              testID={testID ? `${testID}-clear` : "record-picker-clear"}
              label={effectiveClearLabel}
              icon="close-circle"
              variant="outline"
              onPress={() => {
                onClear();
                onClose();
              }}
            />
          ) : null}
        </View>
      ) : showClearAction && onClear ? (
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <ActionChip
            testID={testID ? `${testID}-clear` : "record-picker-clear"}
            label={effectiveClearLabel}
            icon="close-circle"
            variant="outline"
            onPress={() => {
              onClear();
              onClose();
            }}
          />
        </View>
      ) : null}

      {allowCustom && onSelectCustom ? (
        <View style={{ gap: 8 }}>
          <ActionChip
            testID={testID ? `${testID}-custom-toggle` : "record-picker-custom-toggle"}
            label={customMode ? "Browse directory records" : customLabel}
            icon={customMode ? "list-outline" : "create-outline"}
            variant="secondary"
            onPress={() => {
              if (!customMode && searchInput.trim() && !customValue.trim()) {
                setCustomValue(searchInput.trim());
              }
              setCustomMode((v) => !v);
            }}
          />
          {customMode ? (
            <SurfaceCard>
              <FocusedInput
                testID={testID ? `${testID}-custom-input` : "record-picker-custom-input"}
                label={customLabel}
                value={customValue}
                onChangeText={setCustomValue}
                placeholder={customPlaceholder}
              />
              <ActionChip
                testID={testID ? `${testID}-custom-apply` : "record-picker-custom-apply"}
                label="Apply custom value"
                icon="checkmark-outline"
                variant="primary"
                disabled={!customValue.trim()}
                onPress={() => {
                  const trimmed = customValue.trim();
                  if (!trimmed) return;
                  onSelectCustom(trimmed);
                  onClose();
                }}
              />
            </SurfaceCard>
          ) : null}
        </View>
      ) : null}

      {failure ? (
        <InlineBanner
          testID={testID ? `${testID}-error` : "record-picker-error"}
          tone="danger"
          title={failure.title}
          message={failure.message}
          actionLabel="Retry"
          onAction={() => {
            if (items.length > 0 && nextCursor) {
              void handleLoadMore();
            } else {
              setReloadNonce((n) => n + 1);
            }
          }}
        />
      ) : null}

      {loading ? (
        <SkeletonRows count={3} />
      ) : items.length === 0 && !failure ? (
        <SurfaceCard>
          <Text style={styles.heading}>{emptyTitle}</Text>
          <Text style={styles.muted}>{emptyMessage}</Text>
        </SurfaceCard>
      ) : (
        <View style={{ gap: 8 }}>
          {items.map((option) => {
            const isSelected = Boolean(selectedId && option.id === selectedId);
            return (
              <SurfaceCard
                key={option.id}
                testID={
                  testID
                    ? `${testID}-option-${option.id}`
                    : `record-picker-option-${option.id}`
                }
                accentColor={isSelected ? colors.success : undefined}
                onPress={() => {
                  onSelect(option);
                  onClose();
                }}
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <Text
                    style={{
                      flex: 1,
                      color: colors.ink,
                      fontFamily: fonts.sansSemiBold,
                      fontSize: 15,
                      lineHeight: 20,
                    }}
                  >
                    {option.title}
                  </Text>
                  {isSelected ? (
                    <StatusMarker status="verified" label="Selected" />
                  ) : option.badgeStatus || option.badgeLabel ? (
                    <StatusMarker
                      status={option.badgeStatus ?? "info"}
                      label={option.badgeLabel ?? undefined}
                    />
                  ) : null}
                </View>
                {option.subtitle ? (
                  <Text style={styles.muted}>{option.subtitle}</Text>
                ) : null}
                {option.meta ? (
                  <Text style={[styles.mono, { fontSize: 12, color: colors.muted }]}>
                    {option.meta}
                  </Text>
                ) : null}
              </SurfaceCard>
            );
          })}
          {nextCursor ? (
            <ActionChip
              testID={testID ? `${testID}-load-more` : "record-picker-load-more"}
              label={loadingMore ? "Loading…" : "Load more"}
              icon="chevron-down"
              variant="outline"
              fullWidth
              disabled={loadingMore}
              onPress={() => {
                void handleLoadMore();
              }}
            />
          ) : null}
        </View>
      )}
    </>
  );

  if (inline) {
    if (!visible) return null;
    const handleBack = onBack ?? onClose;
    return (
      <View testID={testID} style={{ gap: 12 }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            paddingBottom: 8,
            borderBottomWidth: 1,
            borderBottomColor: colors.line,
          }}
        >
          <ActionChip
            testID={testID ? `${testID}-back` : "record-picker-back"}
            label="Back"
            icon="arrow-back-outline"
            variant="ghost"
            accessibilityLabel={`Back from ${title}`}
            onPress={handleBack}
          />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              style={{
                color: colors.ink,
                fontFamily: fonts.sansSemiBold,
                fontSize: 16,
                lineHeight: 21,
              }}
            >
              {title}
            </Text>
            {subtitle ? <Text style={styles.muted}>{subtitle}</Text> : null}
          </View>
        </View>
        {pickerBody}
      </View>
    );
  }

  return (
    <SheetModal
      visible={visible}
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      testID={testID}
    >
      {pickerBody}
    </SheetModal>
  );
}

export function InlineRecordPicker<T = unknown>({
  visible = true,
  ...props
}: Omit<RecordPickerSheetProps<T>, "inline" | "visible"> & {
  visible?: boolean;
}) {
  return <RecordPickerSheet {...props} visible={visible} inline />;
}
