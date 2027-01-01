import React from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { ChamberIcon } from "./BoundRegister";
import { cardShadow, colors, fonts, radii, styles, target } from "./theme";
import type { MobileTourStep } from "../domain/platform-tour";

export type InteractiveMobileTourProps = {
  visible: boolean;
  steps: readonly MobileTourStep[];
  stepIndex: number;
  onSelectStep: (index: number) => void;
  onExploreStep: (step: MobileTourStep) => void;
  onDismiss: () => void;
  onFinish: () => void;
};

export function InteractiveMobileTour({
  visible,
  steps,
  stepIndex,
  onSelectStep,
  onExploreStep,
  onDismiss,
  onFinish,
}: InteractiveMobileTourProps) {
  if (!visible || steps.length === 0) {
    return null;
  }

  const safeIndex = Math.min(Math.max(stepIndex, 0), steps.length - 1);
  const step = steps[safeIndex];
  const isFirst = safeIndex === 0;
  const isLast = safeIndex === steps.length - 1;

  return (
    <View
      testID="mobile-platform-tour"
      accessibilityLabel="Interactive CaseOps app tour"
      style={{
        marginHorizontal: 12,
        marginBottom: 8,
        borderRadius: radii.xl,
        borderWidth: 1,
        borderColor: colors.rule,
        backgroundColor: colors.surface,
        padding: 14,
        gap: 10,
        ...cardShadow,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flex: 1, minWidth: 0 }}>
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
            <ChamberIcon name={step.icon} size={18} color={colors.brand} />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text
              testID="mobile-tour-progress"
              style={{
                color: colors.brand,
                fontFamily: fonts.sansSemiBold,
                fontSize: 12,
                lineHeight: 16,
              }}
            >
              Interactive tour · Step {safeIndex + 1} of {steps.length}
            </Text>
            <Text
              testID="mobile-tour-title"
              accessibilityRole="header"
              style={{
                color: colors.ink,
                fontFamily: fonts.sansSemiBold,
                fontSize: 15,
                lineHeight: 20,
              }}
            >
              {step.title}
            </Text>
          </View>
        </View>

        <Pressable
          testID="mobile-tour-dismiss"
          accessibilityRole="button"
          accessibilityLabel="Dismiss tour"
          onPress={onDismiss}
          style={({ pressed }) => ({
            width: 36,
            height: 36,
            borderRadius: radii.md,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: pressed ? colors.surfaceMuted : "transparent",
          })}
        >
          <ChamberIcon name="close-outline" size={20} color={colors.inkSecondary} />
        </Pressable>
      </View>

      <Text style={[styles.body, { fontSize: 13, lineHeight: 19 }]}>
        {step.summary}
      </Text>

      <View
        style={{
          backgroundColor: colors.background,
          borderWidth: 1,
          borderColor: colors.line,
          borderRadius: radii.md,
          paddingHorizontal: 10,
          paddingVertical: 8,
          gap: 6,
        }}
      >
        {step.tips.map((tip) => (
          <View key={tip} style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
            <View
              style={{
                width: 5,
                height: 5,
                borderRadius: 3,
                backgroundColor: colors.brand,
                marginTop: 7,
              }}
            />
            <Text style={[styles.muted, { flex: 1, fontSize: 12, lineHeight: 18 }]}>
              {tip}
            </Text>
          </View>
        ))}
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 6 }}
      >
        {steps.map((item, index) => {
          const active = index === safeIndex;
          return (
            <Pressable
              key={item.id}
              testID={`mobile-tour-pill-${item.id}`}
              accessibilityRole="button"
              accessibilityLabel={`Tour step ${index + 1}: ${item.shortLabel}`}
              accessibilityState={{ selected: active }}
              onPress={() => onSelectStep(index)}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: radii.pill,
                backgroundColor: active ? colors.brand : colors.surfaceMuted,
              }}
            >
              <Text
                style={{
                  color: active ? colors.surface : colors.inkSecondary,
                  fontFamily: fonts.sansSemiBold,
                  fontSize: 12,
                  lineHeight: 16,
                }}
              >
                {index + 1}. {item.shortLabel}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          paddingTop: 4,
          borderTopWidth: 1,
          borderTopColor: colors.line,
        }}
      >
        <Pressable
          testID="mobile-tour-explore"
          accessibilityRole="button"
          accessibilityLabel="Try this screen"
          onPress={() => onExploreStep(step)}
          style={({ pressed }) => ({
            minHeight: target - 6,
            paddingHorizontal: 12,
            borderRadius: radii.md,
            borderWidth: 1,
            borderColor: colors.brand,
            backgroundColor: pressed ? colors.tonal : colors.surface,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
          })}
        >
          <Text
            style={{
              color: colors.brand,
              fontFamily: fonts.sansSemiBold,
              fontSize: 13,
            }}
          >
            Try this screen
          </Text>
          <ChamberIcon name="chevron-forward" size={14} color={colors.brand} />
        </Pressable>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {!isFirst ? (
            <Pressable
              testID="mobile-tour-prev"
              accessibilityRole="button"
              accessibilityLabel="Previous tour step"
              onPress={() => onSelectStep(safeIndex - 1)}
              style={({ pressed }) => ({
                minHeight: target - 6,
                paddingHorizontal: 10,
                borderRadius: radii.md,
                borderWidth: 1,
                borderColor: colors.rule,
                backgroundColor: pressed ? colors.surfaceMuted : colors.surface,
                alignItems: "center",
                justifyContent: "center",
              })}
            >
              <Text
                style={{
                  color: colors.inkSecondary,
                  fontFamily: fonts.sansSemiBold,
                  fontSize: 13,
                }}
              >
                Prev
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            testID={isLast ? "mobile-tour-finish" : "mobile-tour-next"}
            accessibilityRole="button"
            accessibilityLabel={isLast ? "Finish tour" : "Next tour step"}
            onPress={() => (isLast ? onFinish() : onSelectStep(safeIndex + 1))}
            style={({ pressed }) => ({
              minHeight: target - 6,
              paddingHorizontal: 14,
              borderRadius: radii.md,
              backgroundColor: pressed ? colors.brandDark : colors.brand,
              alignItems: "center",
              justifyContent: "center",
            })}
          >
            <Text
              style={{
                color: colors.surface,
                fontFamily: fonts.sansSemiBold,
                fontSize: 13,
              }}
            >
              {isLast ? "Finish tour" : "Next"}
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}
