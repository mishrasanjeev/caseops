import React, { useEffect, useRef, useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  View,
} from "react-native";
import { NativeButton } from "../../components/NativeControls";
import { colors, styles } from "../../components/theme";
import { StableTextInput } from "../../components/StableTextInput";
import type { Matter } from "../../domain/contracts";
import { createNoteSubmission, verifySavedNote } from "../../domain/repository";
import type { NoteSaveResult, Repository } from "../../domain/repository";

import type { LeaveGuard } from "../types";

export function NoteEditor({
  repository,
  matter,
  guard,
  onDone,
  onCancel,
  initialBody = "",
  onBodyChange,
}: {
  repository: Repository;
  matter: Matter;
  guard: React.RefObject<LeaveGuard | null>;
  onDone: () => void;
  onCancel: () => void;
  initialBody?: string;
  onBodyChange?: (value: string) => void;
}) {
  const [body, setBodyState] = useState(initialBody),
    [busy, setBusy] = useState(false),
    [result, setResult] = useState<NoteSaveResult | null>(null);
  const setBody = (next: string) => {
    setBodyState(next);
    onBodyChange?.(next);
  };
  const lock = useRef(false);
  const verifyLock = useRef(false);
  const blocked = busy || result !== null;
  const restricted =
    !!result &&
    (result.state === "rejected" || result.state === "acknowledged") &&
    result.restricted;
  useEffect(() => {
    const handleLeave = (leave: () => void, onCancel?: () => void) => {
      if (busy) {
        Alert.alert(
          "Save in progress",
          "Wait for the save outcome before leaving.",
          [{ text: "OK", onPress: () => onCancel?.() }],
        );
        return;
      }
      if (
        body.trim() &&
        result?.state !== "confirmed" &&
        result?.state !== "acknowledged"
      ) {
        Alert.alert(
          result?.state === "unknown"
            ? "Save outcome unknown"
            : "Discard unsaved note?",
          result?.state === "unknown"
            ? "The note may already be saved. Leaving does not cancel it or send it again."
            : "This note is only held in memory and has not been saved.",
          [
            { text: "Stay", style: "cancel", onPress: () => onCancel?.() },
            { text: "Leave editor", style: "destructive", onPress: leave },
          ],
        );
        return;
      }
      leave();
    };
    guard.current = handleLeave as LeaveGuard;
    return () => {
      if (guard.current === (handleLeave as LeaveGuard)) guard.current = null;
    };
  }, [body, busy, result, guard]);
  const save = async () => {
    if (lock.current || blocked) return;
    lock.current = true;
    setBusy(true);
    const operation = createNoteSubmission(repository, matter, body);
    try {
      const outcome = await operation.save();
      setResult(outcome);
      if (
        outcome.state === "confirmed" ||
        ((outcome.state === "rejected" || outcome.state === "acknowledged") &&
          outcome.restricted)
      ) {
        onBodyChange?.("");
      }
      if (
        (outcome.state === "rejected" || outcome.state === "acknowledged") &&
        outcome.restricted
      )
        setBody("");
    } finally {
      setBusy(false);
    }
  };
  const verify = async () => {
    if (verifyLock.current || busy || result?.state !== "acknowledged") return;
    verifyLock.current = true;
    setBusy(true);
    try {
      const checked = await verifySavedNote(repository, matter.id, result.note);
      setResult(checked);
      if (
        checked.state === "confirmed" ||
        (checked.state === "acknowledged" && checked.restricted)
      ) {
        onBodyChange?.("");
      }
      if (checked.state === "acknowledged" && checked.restricted) setBody("");
    } finally {
      verifyLock.current = false;
      setBusy(false);
    }
  };
  return (
    <KeyboardAvoidingView
      style={styles.fill}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
      >
        <View style={{ gap: 4 }}>
          <Text style={styles.sectionLabel}>Matter Activity</Text>
          <Text accessibilityRole="header" style={styles.title}>
            Add note
          </Text>
        </View>
        <View style={styles.card}>
          {restricted ? (
            <Text style={styles.heading}>Matter access changed</Text>
          ) : (
            <>
              <Text style={styles.mono}>{matter.matter_code}</Text>
              <Text style={styles.heading}>{matter.title}</Text>
            </>
          )}
        </View>
        <View style={[styles.card, { gap: 10 }]}>
          <View style={[styles.row, { justifyContent: "space-between" }]}>
            <Text style={styles.fieldLabel}>Internal note</Text>
            <Text style={styles.mono}>{body.length}/4000</Text>
          </View>
          <StableTextInput
            testID="note-input"
            accessibilityLabel="Internal note"
            value={body}
            onChangeText={setBody}
            editable={!blocked}
            multiline
            maxLength={4000}
            textAlignVertical="top"
            placeholder="Record factual updates, hearing remarks, or next steps…"
            placeholderTextColor={colors.muted}
            style={[styles.field, { minHeight: 200 }]}
          />
        </View>
        {result ? (
          <View
            accessibilityLiveRegion="polite"
            style={[
              result.state === "confirmed" || result.state === "acknowledged"
                ? styles.alertSuccessBox
                : styles.alertBox,
              { gap: 10 },
            ]}
          >
            <Text
              testID={
                result.state === "confirmed" ? "note-confirmed" : "note-outcome"
              }
              accessibilityRole="alert"
              style={[
                styles.heading,
                {
                  color:
                    result.state === "confirmed" ||
                    result.state === "acknowledged"
                      ? colors.success
                      : colors.warning,
                },
              ]}
            >
              {result.state === "confirmed"
                ? "Note saved and reloaded"
                : result.state === "acknowledged"
                  ? "Note acknowledged"
                  : result.state === "unknown"
                    ? "Save outcome unknown"
                    : "Note not accepted"}
            </Text>
            <Text style={styles.body}>
              {result.state === "confirmed"
                ? "The same saved note was verified in the matter workspace."
                : result.message}
            </Text>
            {!restricted &&
            (result.state === "confirmed" ||
              result.state === "acknowledged") ? (
              <Text style={styles.mono}>Saved note ID: {result.note.id}</Text>
            ) : null}
            {result.state === "acknowledged" ? (
              <NativeButton
                label={busy ? "Verifying saved note" : "Verify saved note"}
                disabled={busy}
                onPress={() => {
                  void verify();
                }}
                secondary
              />
            ) : null}
            {result.state === "rejected" && !result.restricted ? (
              <NativeButton
                label="Edit note"
                onPress={() => {
                  lock.current = false;
                  setResult(null);
                }}
                secondary
              />
            ) : null}
            <NativeButton
              label="Return to matter activity"
              testID="note-return"
              onPress={() => {
                if (guard.current) guard.current(onDone);
                else onDone();
              }}
              secondary
            />
          </View>
        ) : (
          <NativeButton
            testID="note-save"
            label={busy ? "Saving note" : "Save note"}
            onPress={() => {
              void save();
            }}
            disabled={busy || body.trim().length < 2}
          />
        )}
        <NativeButton
          label="Cancel"
          onPress={onCancel}
          disabled={busy}
          secondary
        />
        <View style={styles.surfaceInset}>
          <Text style={styles.label}>
            Unsaved text is held only while this app is open. It is not an
            offline draft.
          </Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
