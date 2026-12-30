import { useEffect, useState } from "react";
import { Platform, View } from "react-native";
import { ActionChip, formatShortDate } from "./BoundRegister";
import { colors } from "./theme";
import {
  dateOnlyToPickerDate,
  pickerDateToDateOnly,
} from "../domain/calendar-date";
import { dateOnly, localDay } from "../domain/contracts";

export type NativeDatePickerProps = {
  value: string | null;
  onChange: (day: string) => void;
  onInvalidDate?: () => void;
  disabled?: boolean;
  label?: string;
  confirmLabel?: string;
  accessibilityLabel?: string;
  onClear?: () => void;
  testID?: string;
};

function safeDateOnly(value: string | null): string {
  try {
    return value ? dateOnly(value) : localDay();
  } catch {
    return localDay();
  }
}

function validDateOnlyOrNull(value: string | null): string | null {
  if (!value) return null;
  try {
    return dateOnly(value);
  } catch {
    return null;
  }
}

export function NativeDatePicker({
  value,
  onChange,
  onInvalidDate,
  disabled = false,
  label,
  confirmLabel = "Select date",
  accessibilityLabel = "Choose date",
  onClear,
  testID = "date-picker",
}: NativeDatePickerProps) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  const effectiveDay = safeDateOnly(value);
  const normalizedValue = validDateOnlyOrNull(value);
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
    const buttonLabel = normalizedValue
      ? formatShortDate(normalizedValue)
      : (label ?? "Choose date");
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <ActionChip
          testID={testID}
          label={buttonLabel}
          accessibilityLabel={accessibilityLabel}
          icon="calendar-outline"
          variant="outline"
          disabled={disabled || open}
          onPress={() => setOpen(true)}
        />
        {value && onClear && !disabled ? (
          <ActionChip
            testID={`${testID}-clear`}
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
    if (!value) {
      return (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <ActionChip
            testID={testID}
            label={label ?? "Choose date"}
            accessibilityLabel={accessibilityLabel}
            icon="calendar-outline"
            variant="outline"
            disabled={disabled}
            onPress={() => onChange(localDay())}
          />
        </View>
      );
    }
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
              testID={testID}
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
        {onClear && !disabled ? (
          <ActionChip
            testID={`${testID}-clear`}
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
