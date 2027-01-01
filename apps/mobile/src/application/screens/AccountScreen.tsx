import type { ReactNode } from "react";
import { useCallback, useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { AccountDeviceSessions } from "../../components/AccountDeviceSessions";
import { AccountHelp } from "../../components/AccountHelp";
import { AccountPrivacyRequests } from "../../components/AccountPrivacyRequests";
import { NativeButton } from "../../components/NativeControls";
import { formatEnumLabel } from "../../components/BoundRegister";
import { Fact } from "../../components/Content";
import { colors, styles } from "../../components/theme";
import { cameraLicences } from "../../files/camera-notices";
import { viewerLicences } from "../../viewer/viewer-notices";
import { FONT_LICENSE_NOTICE } from "../../components/font-notices";

import type { MobileApplicationProps } from "../types";
import { WorkspaceUseRulesLink } from "../WorkspaceConductGate";

function formatRoleLabel(role: string): string {
  return formatEnumLabel(role);
}

export type AccountScreenProps = Pick<
  MobileApplicationProps,
  "identity" | "onSignOut"
> & {
  request?: MobileApplicationProps["request"];
  localUnlock?: MobileApplicationProps["localUnlock"];
  headerContent?: ReactNode;
  onStartTour?: () => void;
};

export function AccountScreen({
  identity,
  onSignOut,
  request,
  localUnlock,
  headerContent,
  onStartTour,
}: AccountScreenProps) {
  const [busy, setBusy] = useState(false),
    [sessionBusy, setSessionBusy] = useState(false),
    [privacyBusy, setPrivacyBusy] = useState(false),
    [softwareNotices, setSoftwareNotices] = useState(false),
    [viewerNotices, setViewerNotices] = useState(false),
    [fontNotices, setFontNotices] = useState(false),
    [localLockError, setLocalLockError] = useState<string | null>(null),
    [error, setError] = useState<string | null>(null);
  const signOutLock = useRef(false);
  const activity = useRef({ sessions: false, privacy: false, local: false });
  const markSessionBusy = useCallback((value: boolean) => {
    activity.current.sessions = value;
    setSessionBusy(value);
  }, []);
  const markPrivacyBusy = useCallback((value: boolean) => {
    activity.current.privacy = value;
    setPrivacyBusy(value);
  }, []);
  const privacyAvailable = useCallback(
    () =>
      !signOutLock.current &&
      !activity.current.sessions &&
      !activity.current.local,
    [],
  );
  const enableLocalLock = async () => {
    if (
      !localUnlock ||
      signOutLock.current ||
      activity.current.sessions ||
      activity.current.privacy ||
      activity.current.local
    )
      return;
    activity.current.local = true;
    setLocalLockError(null);
    try {
      await localUnlock.enable();
    } catch (err) {
      setLocalLockError(
        err instanceof Error && err.message.trim()
          ? err.message.trim()
          : "Biometric screen lock could not be enabled. Check device security settings and try again.",
      );
    } finally {
      activity.current.local = false;
    }
  };
  const signOut = async () => {
    if (
      signOutLock.current ||
      activity.current.sessions ||
      activity.current.privacy ||
      activity.current.local ||
      localUnlock?.busy
    )
      return;
    signOutLock.current = true;
    setBusy(true);
    setError(null);
    try {
      await onSignOut();
    } catch {
      setError(
        "Sign-out could not be confirmed. Check your connection and try again.",
      );
    } finally {
      signOutLock.current = false;
      setBusy(false);
    }
  };
  const displayName = identity.user.full_name || identity.user.email;
  const initials = displayName
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
  return (
    <ScrollView testID="account-screen" contentContainerStyle={styles.content}>
      {headerContent}
      <View style={{ gap: 4 }}>
        <Text style={styles.sectionLabel}>CHAMBERS PROFILE</Text>
        <Text accessibilityRole="header" style={styles.title}>
          Account
        </Text>
      </View>

      <View style={styles.card}>
        <View style={styles.row}>
          <View
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no"
            style={[
              styles.monogramBadge,
              { width: 44, height: 44, borderRadius: 22 },
            ]}
          >
            <Text style={[styles.monogramText, { fontSize: 18, lineHeight: 22 }]}>
              {initials || "C"}
            </Text>
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={styles.heading}>{displayName}</Text>
            <Text style={styles.status}>
              {formatRoleLabel(identity.membership.role)}
            </Text>
          </View>
        </View>
        <Fact
          label="Signed in as"
          testID="account-principal"
          value={displayName}
        />
        <Fact label="Email" value={identity.user.email} />
        <Fact
          testID="account-workspace"
          label="Workspace"
          value={identity.company.name}
        />
        <Fact label="Workspace address" value={identity.company.slug} mono />
      </View>

      {localUnlock ? (
        <View testID="account-local-lock" style={[styles.card, { gap: 12 }]}>
          <View style={[styles.row, { justifyContent: "space-between" }]}>
            <Text accessibilityRole="header" style={styles.heading}>
              Biometric screen lock
            </Text>
            <Text style={styles.status}>
              {localUnlock.enabled ? "Enabled" : "Optional"}
            </Text>
          </View>
          <Text style={styles.muted}>
            {localUnlock.enabled
              ? "Enabled for this sign-in on this installation. Sign out to turn it off."
              : "Optional: require biometrics before reopening private screens. Server sign-in and MFA still apply. Changing biometric enrollment can make the local marker unavailable; sign out and use secure sign-in if that happens."}
          </Text>
          {localUnlock.message ? (
            <View style={styles.alertBox}>
              <Text accessibilityRole="alert" style={styles.body}>
                {localUnlock.message}
              </Text>
            </View>
          ) : null}
          {localLockError ? (
            <View style={styles.alertDangerBox}>
              <Text
                testID="account-local-lock-error"
                accessibilityRole="alert"
                style={[styles.body, { color: colors.danger }]}
              >
                {localLockError}
              </Text>
            </View>
          ) : null}
          {!localUnlock.enabled ? (
            <NativeButton
              testID="local-lock-enable"
              label="Enable biometric screen lock"
              disabled={busy || sessionBusy || privacyBusy || localUnlock.busy}
              onPress={() => {
                void enableLocalLock().catch(() => {});
              }}
            />
          ) : null}
        </View>
      ) : null}

      <View style={styles.card} pointerEvents={busy ? "none" : "auto"}>
        {request ? (
          <AccountDeviceSessions
            key={`${identity.company.id}:${identity.membership.id}:${identity.user.id}`}
            request={request}
            disabled={busy || privacyBusy}
            onCurrentSessionRevoked={onSignOut}
            onBusyChange={markSessionBusy}
          />
        ) : (
          <Text testID="account-sessions-unavailable" style={styles.muted}>
            Device-session management is unavailable in this app build.
          </Text>
        )}
      </View>

      <View style={[styles.card, { gap: 12 }]}>
        <Text style={styles.sectionLabel}>SESSION</Text>
        <Text style={styles.muted}>
          Changing workspace requires sign-out and a new secure sign-in. For
          workspace and organization records, contact your organization
          administrator.{" "}
          {request
            ? "The panel below records a self account deletion request when the configured service supports it."
            : "Account request intake is unavailable in this app build."}
        </Text>
        {error ? (
          <View style={styles.alertDangerBox}>
            <Text
              testID="account-sign-out-error"
              accessibilityRole="alert"
              style={[styles.body, { color: colors.danger }]}
            >
              {error}
            </Text>
          </View>
        ) : null}
        <NativeButton
          testID="sign-out"
          label={busy ? "Signing out" : "Sign out"}
          disabled={busy || sessionBusy || privacyBusy || !!localUnlock?.busy}
          onPress={() => {
            void signOut();
          }}
        />
      </View>

      {request ? (
        <View style={styles.card}>
          <AccountPrivacyRequests
            request={request}
            subjectKey={JSON.stringify([
              identity.company.id,
              identity.membership.id,
              identity.user.id,
            ])}
            disabled={busy || sessionBusy}
            available={privacyAvailable}
            onBusyChange={markPrivacyBusy}
          />
        </View>
      ) : null}

      <View style={[styles.card, { gap: 12 }]}>
        <Text style={styles.sectionLabel}>SUPPORT &amp; GOVERNANCE</Text>
        {onStartTour ? (
          <NativeButton
            testID="account-start-tour"
            label="Interactive app tour"
            disabled={busy || sessionBusy || privacyBusy}
            onPress={onStartTour}
          />
        ) : null}
        <AccountHelp
          disabled={busy || sessionBusy || privacyBusy}
          requestPanelPresent={!!request}
        />
        <WorkspaceUseRulesLink disabled={busy || sessionBusy || privacyBusy} />
      </View>

      <View testID="account-software" style={[styles.card, { gap: 12 }]}>
        <Text style={styles.sectionLabel}>OPEN-SOURCE LICENCES</Text>
        <Text accessibilityRole="header" style={styles.heading}>
          About this software
        </Text>
        <NativeButton
          testID="account-camera-notices"
          label={
            softwareNotices
              ? "Hide camera software licences"
              : "Camera software licences"
          }
          secondary
          onPress={() => setSoftwareNotices((value) => !value)}
        />
        {softwareNotices ? (
          <View style={styles.surfaceInset}>
            <Text testID="account-camera-licences" style={styles.muted}>
              {cameraLicences}
            </Text>
          </View>
        ) : null}
        <NativeButton
          testID="account-viewer-notices"
          label={
            viewerNotices
              ? "Hide document viewer licences"
              : "Document viewer licences"
          }
          secondary
          onPress={() => setViewerNotices((value) => !value)}
        />
        {viewerNotices ? (
          <View style={styles.surfaceInset}>
            <Text testID="account-viewer-licences" style={styles.muted}>
              {viewerLicences}
            </Text>
          </View>
        ) : null}
        <NativeButton
          testID="account-font-notices"
          label={fontNotices ? "Hide font licences" : "Font licences"}
          secondary
          onPress={() => setFontNotices((value) => !value)}
        />
        {fontNotices ? (
          <View style={styles.surfaceInset}>
            <Text testID="account-font-licences" style={styles.muted}>
              {FONT_LICENSE_NOTICE}
            </Text>
          </View>
        ) : null}
      </View>
    </ScrollView>
  );
}
