import { useEffect, useState } from "react";
import { Platform, View } from "react-native";
import { ActionChip, formatShortDate } from "./BoundRegister";
import { colors } from "./theme";
import {
  dateOnlyToPickerDate,
  pickerDateToDateOnly,
} from "../domain/calendar-date";
import { localDay } from "../domain/contracts";

export type NativeDatePickerProps = {
  value: string | null;
  onChange: (day: string) => void;
  onInvalidDate?: () => void;
  disabled?: boolean;
  label?: string;
  confirmLabel?: string;
  accessibilityLabel?: string;
  onClear?: () => void;
};

export function NativeDatePicker({
  value,
  onChange,
  onInvalidDate,
  disabled = false,
  label,
  confirmLabel = "Select date",
  accessibilityLabel = "Choose date",
  onClear,
}: NativeDatePickerProps) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  const effectiveDay =
    value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : localDay();
  const selected = (date: Date) => {
    if (disabled) return;
    setOpen(false);
    let day: string;
    try {
      day = pickerDateToDateOnly(date);
    } catch {
      onInvalidDate?.();
      return;
    }
    onChange(day);
  };

  // Load only the current platform's native views, not the other native registry.
  if (Platform.OS === "android") {
    const { Host, DatePickerDialog } =
      require("@expo/ui/jetpack-compose") as typeof import("@expo/ui/jetpack-compose");
    const buttonLabel = value
      ? formatShortDate(value)
      : (label ?? "Choose date");
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <ActionChip
          testID="date-picker"
          label={buttonLabel}
          icon="calendar-outline"
          variant="outline"
          disabled={disabled || open}
          onPress={() => setOpen(true)}
        />
        {value && onClear && !disabled ? (
          <ActionChip
            label="Clear"
            icon="close"
            variant="ghost"
            onPress={onClear}
          />
        ) : null}
        {open && !disabled ? (
          <Host
            style={{ width: 1, height: 1 }}
            colorScheme="light"
            seedColor={colors.brand}
          >
            <DatePickerDialog
              initialDate={dateOnlyToPickerDate(effectiveDay).toISOString()}
              variant="picker"
              showVariantToggle
              confirmButtonLabel={confirmLabel}
              dismissButtonLabel="Cancel"
              color={colors.brand}
              onDateSelected={selected}
              onDismissRequest={() => setOpen(false)}
            />
          </Host>
        ) : null}
      </View>
    );
  }
  if (Platform.OS === "ios") {
    const { Host, DatePicker } =
      require("@expo/ui/swift-ui") as typeof import("@expo/ui/swift-ui");
    const {
      accessibilityLabel: swiftA11yLabel,
      datePickerStyle,
      disabled: nativeDisabled,
      environment,
      frame,
    } = require("@expo/ui/swift-ui/modifiers") as typeof import("@expo/ui/swift-ui/modifiers");
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Host
            matchContents={{ vertical: true }}
            ignoreSafeArea="container"
            style={{ width: "100%", minHeight: 44 }}
            colorScheme="light"
            seedColor={colors.brand}
          >
            <DatePicker
              testID="date-picker"
              title={label ?? "Date"}
              selection={dateOnlyToPickerDate(effectiveDay)}
              displayedComponents={["date"]}
              onDateChange={selected}
              modifiers={[
                datePickerStyle("compact"),
                environment({ key: "timeZone", value: "UTC" }),
                swiftA11yLabel(accessibilityLabel),
                nativeDisabled(disabled),
                frame({ minHeight: 44, maxWidth: Infinity, alignment: "leading" }),
              ]}
            />
          </Host>
        </View>
        {value && onClear && !disabled ? (
          <ActionChip
            label="Clear"
            icon="close"
            variant="ghost"
            onPress={onClear}
          />
        ) : null}
      </View>
    );
  }
  return null;
}
