import React from "react";
import { Pressable, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { NativeButton, NativeProgress } from "./NativeControls";
import { colors, styles, target } from "./theme";
import type { Resource } from "../application/useResource";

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
      <View
        accessibilityLiveRegion="polite"
        style={{ paddingVertical: 14, gap: 12 }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <NativeProgress />
          <Text style={styles.muted}>Loading current records</Text>
        </View>
        {[0, 1, 2].map((index) => (
          <View
            key={index}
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
                width: index % 2 === 0 ? "78%" : "64%",
                backgroundColor: colors.surfaceMuted,
                borderRadius: 3,
              }}
            />
            <View
              style={{
                height: 12,
                width: index % 2 === 0 ? "46%" : "55%",
                backgroundColor: colors.surfaceMuted,
                borderRadius: 3,
              }}
            />
          </View>
        ))}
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
          borderRadius: 6,
          padding: 14,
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
  const content = (
    <>
      {leadingIcon ? (
        <View
          style={{
            width: 34,
            height: 34,
            borderRadius: 5,
            backgroundColor: colors.surfaceMuted,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Ionicons
            name={leadingIcon}
            size={18}
            color={accentColor ?? colors.brand}
            accessibilityElementsHidden
            importantForAccessibility="no"
          />
        </View>
      ) : null}
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <Text
            style={[
              styles.body,
              { fontWeight: "700", fontSize: 15, lineHeight: 21, flex: 1 },
            ]}
          >
            {title}
          </Text>
          {badge ?? null}
        </View>
        {subtitle ? (
          <Text style={[styles.muted, { fontSize: 13, lineHeight: 19 }]}>
            {subtitle}
          </Text>
        ) : null}
        {meta ? <Text style={styles.label}>{meta}</Text> : null}
      </View>
      {onPress ? (
        <Ionicons
          name={icon}
          size={18}
          color={colors.muted}
          accessibilityElementsHidden
          importantForAccessibility="no"
        />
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
    borderLeftWidth: accentColor ? 3.5 : 1,
    borderLeftColor: accentColor ?? colors.line,
    borderRadius: 6,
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
        borderColor: colors.line,
        borderRadius: 6,
        paddingVertical: 24,
        paddingHorizontal: 18,
        gap: 8,
        alignItems: "flex-start",
      }}
    >
      <View
        style={{
          width: 36,
          height: 36,
          borderRadius: 6,
          backgroundColor: colors.surfaceMuted,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Ionicons
          name={icon}
          size={18}
          color={colors.muted}
          accessibilityElementsHidden
          importantForAccessibility="no"
        />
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
      <Text style={styles.sectionLabel}>{label}</Text>
      <Text testID={testID} selectable style={mono ? styles.mono : styles.body}>
        {value || "Not recorded"}
      </Text>
    </View>
  );
}
