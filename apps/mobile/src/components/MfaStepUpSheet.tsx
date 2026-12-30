import React, { useEffect, useState } from "react";
import { Text, View } from "react-native";
import {
  ActionChip,
  FilterChipRow,
  FocusedInput,
  InlineBanner,
  SheetModal,
} from "./BoundRegister";
import { styles } from "./theme";

export type MfaStepUpMethod = "totp" | "recovery_code";

export type MfaStepUpSheetProps = {
  visible: boolean;
  purpose: string;
  title?: string;
  subtitle?: string;
  busy?: boolean;
  error?: string | null;
  onSubmit: (code: string, method: MfaStepUpMethod) => Promise<void> | void;
  onClose: () => void;
  testID?: string;
};

export function MfaStepUpSheet({
  visible,
  purpose,
  title = "Verify your identity",
  subtitle = "Multi-factor authentication required",
  busy = false,
  error = null,
  onSubmit,
  onClose,
  testID = "mfa-step-up-sheet",
}: MfaStepUpSheetProps) {
  const [method, setMethod] = useState<MfaStepUpMethod>("totp");
  const [code, setCode] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) {
      setMethod("totp");
      setCode("");
      setLocalError(null);
    }
  }, [visible]);

  const normalizedCode =
    method === "totp" ? code.replace(/\D/g, "") : code.trim();
  const canSubmit =
    !busy &&
    (method === "totp"
      ? normalizedCode.length === 6
      : normalizedCode.length >= 6);
  const displayedError = localError || error;

  const handleMethodChange = (next: MfaStepUpMethod) => {
    if (busy || next === method) return;
    setMethod(next);
    setCode("");
    setLocalError(null);
  };

  const handleCodeChange = (next: string) => {
    setLocalError(null);
    if (method === "totp") {
      setCode(next.replace(/\D/g, "").slice(0, 6));
    } else {
      setCode(next);
    }
  };

  const handleSubmit = () => {
    if (busy) return;
    if (method === "totp" && normalizedCode.length !== 6) {
      setLocalError("Enter the 6-digit code from your authenticator app.");
      return;
    }
    if (method === "recovery_code" && normalizedCode.length < 6) {
      setLocalError("Enter a valid recovery code.");
      return;
    }
    setLocalError(null);
    void onSubmit(normalizedCode, method);
  };

  return (
    <SheetModal
      visible={visible}
      title={title}
      subtitle={subtitle}
      onClose={busy ? () => {} : onClose}
      closeDisabled={busy}
      testID={testID}
    >
      <Text style={styles.body}>{purpose}</Text>

      <FilterChipRow
        testID={`${testID}-method`}
        accessibilityLabel="Verification method"
        disabled={busy}
        value={method}
        onChange={handleMethodChange}
        options={[
          {
            value: "totp",
            label: "Authenticator app",
            testID: `${testID}-method-totp`,
          },
          {
            value: "recovery_code",
            label: "Recovery code",
            testID: `${testID}-method-recovery`,
          },
        ]}
      />

      {displayedError ? (
        <InlineBanner
          testID={`${testID}-error`}
          tone="danger"
          message={displayedError}
        />
      ) : null}

      <FocusedInput
        testID={`${testID}-code-input`}
        label={
          method === "totp"
            ? "6-digit authenticator code"
            : "Recovery code"
        }
        value={code}
        onChangeText={handleCodeChange}
        placeholder={
          method === "totp" ? "000000" : "Enter a backup recovery code"
        }
        keyboardType={method === "totp" ? "number-pad" : "default"}
        autoCapitalize={method === "totp" ? "none" : "characters"}
        autoCorrect={false}
        maxLength={method === "totp" ? 6 : 64}
        editable={!busy}
        helper={
          method === "totp"
            ? "Enter the current 6-digit code from your authenticator app."
            : "Each backup recovery code can be used once."
        }
      />

      <View
        style={[
          styles.row,
          { justifyContent: "flex-end", paddingTop: 4 },
        ]}
      >
        <ActionChip
          testID={`${testID}-cancel`}
          label="Cancel"
          variant="outline"
          disabled={busy}
          onPress={onClose}
        />
        <ActionChip
          testID={`${testID}-submit`}
          label={busy ? "Verifying…" : "Verify"}
          icon="shield-checkmark-outline"
          variant="primary"
          disabled={!canSubmit}
          onPress={handleSubmit}
        />
      </View>
    </SheetModal>
  );
}
