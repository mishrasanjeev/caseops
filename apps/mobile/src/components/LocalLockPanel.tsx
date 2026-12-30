import { ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { NativeButton, NativeProgress } from "./NativeControls";
import { styles } from "./theme";

function AutoBiometricPrompt(props: {
  biometric: boolean;
  available: boolean;
  busy: boolean;
  message: string;
  onUnlock: () => void;
}) {
  // Loaded inside the mounted effect subcomponent so pure-Node static JSX
  // tests that invoke LocalLockPanel without autoPrompt keep their exact import closure.
  const { useEffect, useRef } = require("react") as typeof import("react");
  const promptedRef = useRef(false);
  const onUnlockRef = useRef(props.onUnlock);
  onUnlockRef.current = props.onUnlock;

  useEffect(() => {
    if (!props.biometric) {
      promptedRef.current = false;
      return;
    }
    if (
      !promptedRef.current &&
      props.available &&
      !props.busy &&
      !props.message
    ) {
      promptedRef.current = true;
      onUnlockRef.current();
    }
  }, [props.biometric, props.available, props.busy, props.message]);

  return null;
}

export function LocalLockPanel(props: {
  biometric: boolean;
  available: boolean;
  busy: boolean;
  message: string;
  onUnlock: () => void;
  onSignOut: () => void;
  autoPrompt?: boolean;
}) {
  return (
    <SafeAreaView testID="local-lock" style={styles.fill}>
      {props.autoPrompt ? (
        <AutoBiometricPrompt
          biometric={props.biometric}
          available={props.available}
          busy={props.busy}
          message={props.message}
          onUnlock={props.onUnlock}
        />
      ) : null}
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { flexGrow: 1, justifyContent: "center", maxWidth: 520 },
        ]}
      >
        <View style={[styles.card, { padding: 22, gap: 18 }]}>
          <View style={[styles.row, { gap: 14 }]}>
            <View
              accessible={false}
              accessibilityElementsHidden
              importantForAccessibility="no"
              style={styles.monogramBadge}
            >
              <Text style={styles.monogramText}>C</Text>
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={styles.sectionLabel}>Protected workspace</Text>
              <Text accessibilityRole="header" style={styles.title}>
                CaseOps locked
              </Text>
            </View>
          </View>
          <Text style={styles.body}>
            {props.biometric
              ? "Unlock with biometrics, then CaseOps will check your current server session."
              : "Your workspace must be checked again before private information is shown."}
          </Text>
          {props.message ? (
            <View style={styles.alertBox}>
              <Text
                testID="local-lock-message"
                accessibilityRole="alert"
                style={styles.body}
              >
                {props.message}
              </Text>
            </View>
          ) : null}
          {props.busy ? (
            <View style={[styles.surfaceInset, { gap: 8 }]}>
              <NativeProgress />
              <Text
                testID="local-lock-busy"
                accessibilityLiveRegion="polite"
                style={styles.muted}
              >
                Checking access. Finish or cancel any device prompt before
                trying again.
              </Text>
            </View>
          ) : null}
          <View style={{ gap: 10 }}>
            <NativeButton
              testID="local-unlock"
              label={
                props.biometric ? "Unlock with biometrics" : "Recheck workspace"
              }
              disabled={props.busy || !props.available}
              onPress={props.onUnlock}
            />
            <NativeButton
              testID="local-lock-sign-out"
              label="Sign out and use secure sign-in"
              secondary
              onPress={props.onSignOut}
            />
          </View>
          <View style={styles.surfaceInset}>
            <Text style={styles.muted}>
              Biometrics protect this device's local screen access. They do not
              replace server sign-in or multi-factor authentication.
            </Text>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
