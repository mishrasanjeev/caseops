import React from "react";
import { Text, View } from "react-native";
import {
  ActionChip,
  ChamberIcon,
  InlineBanner,
  SurfaceCard,
  type IconName,
} from "./BoundRegister";
import { colors, fonts, radii, styles } from "./theme";
import {
  classifyMobileAsyncError,
  isActiveAsyncAiJob,
  type AsyncAiJobRecord,
} from "../domain/ai-jobs";

export type AsyncJobBannerProps = {
  subjectLabel: string;
  job: AsyncAiJobRecord | null;
  submitting?: boolean;
  cancelling?: boolean;
  elapsedSeconds?: number;
  error?: unknown;
  pollWarning?: string | null;
  onCancel?: () => void;
  onRetry?: () => void;
  onRefreshStatus?: () => void;
  onRefreshSaved?: () => void;
  onDismiss?: () => void;
  testID?: string;
};

export function AsyncJobBanner({
  subjectLabel,
  job,
  submitting = false,
  cancelling = false,
  elapsedSeconds = 0,
  error,
  pollWarning,
  onCancel,
  onRetry,
  onRefreshStatus,
  onRefreshSaved,
  onDismiss,
  testID = "async-job-banner",
}: AsyncJobBannerProps) {
  const active = submitting || isActiveAsyncAiJob(job);

  if (active) {
    const pct = Math.max(
      8,
      Math.min(100, submitting ? 10 : (job?.progress_pct ?? 15)),
    );
    const stageText =
      submitting
        ? `Queuing ${subjectLabel}…`
        : job?.stage_label ||
          (job?.status === "queued"
            ? "Queued on CaseOps worker…"
            : "Processing in background…");

    return (
      <SurfaceCard testID={testID} accentColor={colors.brand} padding={12}>
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8,
          }}
        >
          <Text
            style={{
              color: colors.ink,
              fontFamily: fonts.sansBold,
              fontSize: 14,
              flex: 1,
            }}
          >
            {subjectLabel} in progress
          </Text>
          <Text
            style={[
              styles.mono,
              {
                color: colors.brand,
                fontFamily: fonts.sansBold,
                fontVariant: ["tabular-nums"],
              },
            ]}
          >
            {pct}% · {elapsedSeconds}s
          </Text>
        </View>
        <Text style={styles.muted}>{stageText}</Text>
        <View
          accessibilityRole="progressbar"
          accessibilityLabel={`${subjectLabel} progress: ${pct}%`}
          accessibilityValue={{ min: 0, max: 100, now: pct }}
          style={{
            height: 6,
            borderRadius: radii.pill,
            backgroundColor: colors.line,
            overflow: "hidden",
          }}
        >
          <View
            style={{
              height: 6,
              width: `${pct}%`,
              borderRadius: radii.pill,
              backgroundColor: colors.brand,
            }}
          />
        </View>
        <Text style={[styles.muted, { fontSize: 12 }]}>
          Runs safely on the server — you can switch screens and return without losing progress.
        </Text>
        {pollWarning ? (
          <InlineBanner
            tone="warning"
            message={pollWarning}
            actionLabel={onRefreshStatus ? "Check status" : undefined}
            onAction={onRefreshStatus}
          />
        ) : null}
        <View style={styles.row}>
          {onRefreshStatus ? (
            <ActionChip
              testID={`${testID}-refresh-status`}
              label="Check status"
              icon="refresh-outline"
              variant="outline"
              onPress={onRefreshStatus}
            />
          ) : null}
          {onCancel && !submitting ? (
            <ActionChip
              testID={`${testID}-cancel`}
              label={cancelling ? "Cancelling…" : "Cancel"}
              icon="close-circle-outline"
              variant="danger"
              disabled={cancelling}
              onPress={onCancel}
            />
          ) : null}
        </View>
      </SurfaceCard>
    );
  }

  if (error) {
    const info = classifyMobileAsyncError(error, subjectLabel);
    const isCancelled = info.category === "cancelled";
    const isWarning = info.category === "quota" || info.category === "timeout";
    const toneColor = isCancelled
      ? colors.muted
      : isWarning
        ? colors.warning
        : colors.danger;
    const surfaceBg = isCancelled
      ? colors.surfaceMuted
      : isWarning
        ? colors.warningSurface
        : colors.dangerSurface;
    const borderTint = isCancelled
      ? colors.rule
      : isWarning
        ? colors.warning
        : colors.danger;
    const iconName: IconName = isCancelled
      ? "information-circle-outline"
      : isWarning
        ? "alert-circle-outline"
        : "warning-outline";

    return (
      <View
        testID={testID}
        accessibilityRole="alert"
        accessibilityLiveRegion="assertive"
        style={{
          backgroundColor: surfaceBg,
          borderWidth: 1,
          borderColor: borderTint,
          borderRadius: radii.lg,
          padding: 12,
          gap: 8,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
          <ChamberIcon
            name={iconName}
            size={17}
            color={toneColor}
            style={{ marginTop: 2 }}
          />
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Text
              style={{
                color: isCancelled ? colors.ink : toneColor,
                fontFamily: fonts.sansBold,
                fontSize: 14,
              }}
            >
              {info.title}
            </Text>
            <Text style={styles.body}>{info.detail}</Text>
          </View>
        </View>
        <View style={styles.row}>
          {info.showRefreshSaved && onRefreshSaved ? (
            <ActionChip
              testID={`${testID}-refresh-saved`}
              label="Refresh saved results"
              icon="refresh-outline"
              variant="secondary"
              onPress={onRefreshSaved}
            />
          ) : null}
          {info.retryable && onRetry ? (
            <ActionChip
              testID={`${testID}-retry`}
              label="Try again"
              icon="refresh-outline"
              variant="primary"
              onPress={onRetry}
            />
          ) : null}
          {onDismiss ? (
            <ActionChip
              testID={`${testID}-dismiss`}
              label="Dismiss"
              variant="ghost"
              onPress={onDismiss}
            />
          ) : null}
        </View>
      </View>
    );
  }

  return null;
}
