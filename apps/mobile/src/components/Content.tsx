import React from "react";
import { Pressable, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { NativeButton } from "./NativeControls";
import { ChamberIcon, SkeletonRows } from "./BoundRegister";
import { cardShadow, colors, fonts, radii, styles, target } from "./theme";
import type { Resource } from "../application/useResource";

export function formatSyncedAgo(
  syncedAt: number,
  now: number = Date.now(),
): string {
  if (!Number.isFinite(syncedAt) || !Number.isFinite(now)) return "just now";
  const diffMs = Math.max(0, now - syncedAt);
  if (diffMs < 60_000) return "just now";
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function OfflineSnapshotBanner({
  syncedAt,
  reload,
}: {
  syncedAt?: number;
  reload: () => void;
}) {
  const headline =
    typeof syncedAt === "number" && Number.isFinite(syncedAt)
      ? `Offline snapshot · Last synced ${formatSyncedAgo(syncedAt)}`
      : "Offline snapshot";
  return (
    <View
      testID="offline-snapshot-banner"
      accessibilityRole="alert"
      style={{
        backgroundColor: colors.warningSurface,
        borderWidth: 1,
        borderColor: colors.line,
        borderLeftWidth: 3.5,
        borderLeftColor: colors.warning,
        borderRadius: radii.lg,
        padding: 14,
        gap: 8,
      }}
    >
      <Text style={[styles.heading, { color: colors.warning }]}>
        {headline}
      </Text>
      <Text style={styles.body}>
        Showing cached read-only view. Actions require a connection.
      </Text>
      <NativeButton label="Retry" onPress={reload} secondary />
    </View>
  );
}

export function ResourceView<T>({
  resource,
  reload,
  children,
}: {
  resource: Resource<T>;
  reload: () => void;
  children: (value: T) => React.ReactNode;
}) {
  if (resource.state === "loading")
    return (
      <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
        <Text style={styles.muted}>Loading current records</Text>
        <SkeletonRows count={3} />
      </View>
    );
  if (resource.state === "error")
    return (
      <View
        style={{
          backgroundColor: colors.dangerSurface,
          borderWidth: 1,
          borderColor: colors.line,
          borderLeftWidth: 3.5,
          borderLeftColor: colors.danger,
          borderRadius: radii.lg,
          padding: 15,
          gap: 10,
        }}
      >
        <Text
          accessibilityRole="alert"
          style={[styles.heading, { color: colors.danger }]}
        >
          {resource.error.title}
        </Text>
        <Text style={styles.body}>{resource.error.message}</Text>
        <NativeButton label="Reload" onPress={reload} secondary />
      </View>
    );
  if (resource.stale) {
    return (
      <View style={{ gap: 12 }}>
        <OfflineSnapshotBanner syncedAt={resource.syncedAt} reload={reload} />
        {children(resource.data)}
      </View>
    );
  }
  return <>{children(resource.data)}</>;
}

export function RecordRow({
  title,
  subtitle,
  meta,
  onPress,
  testID,
  icon = "chevron-forward",
  accentColor,
  leadingIcon,
  badge,
}: {
  title: string;
  subtitle?: string | null;
  meta?: string | null;
  onPress?: () => void;
  testID?: string;
  icon?: React.ComponentProps<typeof Ionicons>["name"];
  accentColor?: string;
  leadingIcon?: React.ComponentProps<typeof Ionicons>["name"];
  badge?: React.ReactNode;
}) {
  const iconBg =
    accentColor === colors.danger
      ? colors.dangerSurface
      : accentColor === colors.success
        ? colors.successSurface
        : accentColor === colors.warning || accentColor === colors.accent
          ? colors.warningSurface
          : colors.tonal;

  const content = (
    <>
      {leadingIcon ? (
        <View
          style={{
            width: 38,
            height: 38,
            borderRadius: radii.pill,
            backgroundColor: iconBg,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <ChamberIcon
            name={leadingIcon}
            size={18}
            color={accentColor ?? colors.brand}
          />
        </View>
      ) : null}
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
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
              color: colors.ink,
              fontFamily: fonts.sansSemiBold,
              fontSize: 15,
              lineHeight: 20,
              flex: 1,
              letterSpacing: -0.1,
            }}
          >
            {title}
          </Text>
          {badge ?? null}
        </View>
        {subtitle ? (
          <Text
            style={{
              color: colors.muted,
              fontFamily: fonts.sans,
              fontSize: 13,
              lineHeight: 18,
            }}
          >
            {subtitle}
          </Text>
        ) : null}
        {meta ? (
          <Text
            style={{
              color: colors.muted,
              fontFamily: fonts.mono,
              fontSize: 12,
              lineHeight: 17,
              fontVariant: ["tabular-nums"],
            }}
          >
            {meta}
          </Text>
        ) : null}
      </View>
      {onPress ? (
        <ChamberIcon name={icon} size={17} color={colors.muted} />
      ) : null}
    </>
  );
  const rowStyle = {
    minHeight: target,
    paddingHorizontal: 14,
    paddingVertical: 13,
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radii.lg,
    ...cardShadow,
  };
  return onPress ? (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        rowStyle,
        { backgroundColor: pressed ? colors.surfaceMuted : colors.surface },
      ]}
    >
      {content}
    </Pressable>
  ) : (
    <View testID={testID} style={rowStyle}>
      {content}
    </View>
  );
}

export function Empty({
  title,
  message,
  icon = "document-text-outline",
  action,
}: {
  title: string;
  message: string;
  icon?: React.ComponentProps<typeof Ionicons>["name"];
  action?: React.ReactNode;
}) {
  return (
    <View
      style={{
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderStyle: "dashed",
        borderColor: colors.rule,
        borderRadius: radii.xl,
        paddingVertical: 24,
        paddingHorizontal: 18,
        gap: 8,
        alignItems: "flex-start",
      }}
    >
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: radii.pill,
          backgroundColor: colors.paper,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <ChamberIcon name={icon} size={19} color={colors.muted} />
      </View>
      <Text style={styles.heading}>{title}</Text>
      <Text style={styles.muted}>{message}</Text>
      {action ? <View style={{ marginTop: 4 }}>{action}</View> : null}
    </View>
  );
}

export function Fact({
  label,
  value,
  testID,
  mono,
}: {
  label: string;
  value: string | null | undefined;
  testID?: string;
  mono?: boolean;
}) {
  return (
    <View style={[styles.divider, { gap: 3, paddingVertical: 9 }]}>
      <Text
        style={{
          color: colors.muted,
          fontFamily: fonts.sansMedium,
          fontSize: 12,
          lineHeight: 16,
        }}
      >
        {label}
      </Text>
      <Text testID={testID} selectable style={mono ? styles.mono : styles.body}>
        {value || "Not recorded"}
      </Text>
    </View>
  );
}
