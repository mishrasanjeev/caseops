"use client";

import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";
import {
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ChangeEvent, FocusEvent, InputHTMLAttributes, KeyboardEvent } from "react";

import { Tooltip } from "@/components/ui/Tooltip";
import {
  buildMonthGrid,
  isoDate,
  MONTH_NAMES,
  parseIsoDate,
  WEEKDAY_LABELS,
} from "@/lib/calendar/display";
import { cn } from "@/lib/cn";
import {
  formatTypedDateInput,
  formatTypedDateTimeInput,
  isoToDisplayDate,
  isoToDisplayDateTime,
  parseDateInputToIso,
  parseDateTimeInputToIso,
  todayLocalDateInput,
} from "@/lib/dates";

const ISO_DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME_ONLY = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0"));

const BASE_INPUT_CLASSES =
  "flex h-10 w-full rounded-md border border-[var(--color-line)] bg-white pl-3 pr-10 py-2 text-sm text-[var(--color-ink)] placeholder:text-[var(--color-mute-2)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]";

export type DateInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type">;

function computeWrappingLabelText(container: HTMLElement | null): string | null {
  if (!container) return null;
  const label = container.closest("label");
  if (!label) return null;
  const htmlFor = label.getAttribute("for");
  if (htmlFor) return null;
  const parts: string[] = [];
  for (const node of Array.from(label.childNodes)) {
    if (node === container || (node instanceof Node && node.contains(container))) continue;
    const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text) parts.push(text);
  }
  const combined = parts.join(" ").trim();
  return combined || null;
}

function splitLayoutClasses(className?: string): { wrapper: string; input: string } {
  if (!className) return { wrapper: "w-full", input: "" };
  const wrapperTokens: string[] = [];
  const inputTokens: string[] = [];
  for (const token of className.split(/\s+/).filter(Boolean)) {
    if (/^(?:[a-z]+:)?(?:mt-|mb-|ml-|mr-|mx-|my-|m-|self-|col-|flex-|grow|basis-)/.test(token)) {
      wrapperTokens.push(token);
    } else if (/^(?:[a-z]+:)?(?:w-|max-w-|min-w-|shrink)/.test(token)) {
      wrapperTokens.push(token);
      inputTokens.push(token);
    } else {
      inputTokens.push(token);
    }
  }
  const hasWidth = wrapperTokens.some((t) => /^(?:[a-z]+:)?w-/.test(t));
  return {
    wrapper: cn(hasWidth ? undefined : "w-full", wrapperTokens),
    input: inputTokens.join(" "),
  };
}

function toStringValue(value: InputHTMLAttributes<HTMLInputElement>["value"]): string {
  if (value == null) return "";
  if (Array.isArray(value)) return String(value[0] ?? "");
  return String(value);
}

function makeSyntheticChangeEvent(
  inputEl: HTMLInputElement,
  isoValue: string,
  baseEvent?: ChangeEvent<HTMLInputElement>,
): ChangeEvent<HTMLInputElement> {
  const targetProxy = new Proxy(inputEl, {
    get(target, prop) {
      if (prop === "value") return isoValue;
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  if (baseEvent) {
    return Object.assign(Object.create(Object.getPrototypeOf(baseEvent)), baseEvent, {
      target: targetProxy,
      currentTarget: targetProxy,
    });
  }
  return {
    type: "change",
    target: targetProxy,
    currentTarget: targetProxy,
    bubbles: true,
    cancelable: false,
    defaultPrevented: false,
    isDefaultPrevented: () => false,
    isPropagationStopped: () => false,
    persist: () => {},
    preventDefault: () => {},
    stopPropagation: () => {},
    nativeEvent: new Event("change", { bubbles: true }),
    timeStamp: Date.now(),
    eventPhase: 0,
    isTrusted: false,
  } as ChangeEvent<HTMLInputElement>;
}

function normalizeDateProp(raw: string): { iso: string; display: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { iso: "", display: "" };
  const displayFromIso = isoToDisplayDate(trimmed);
  if (displayFromIso) return { iso: trimmed, display: displayFromIso };
  const parsed = parseDateInputToIso(trimmed);
  if (parsed) return { iso: parsed, display: isoToDisplayDate(parsed) };
  return { iso: "", display: "" };
}

function normalizeDateTimeProp(raw: string): { iso: string; display: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { iso: "", display: "" };
  const parsed = parseDateTimeInputToIso(trimmed);
  if (parsed) return { iso: parsed, display: isoToDisplayDateTime(parsed) };
  return { iso: "", display: "" };
}

function computeDateValidity(
  text: string,
  parsedIso: string | null,
  minIso: string | null,
  maxIso: string | null,
  isDateTime: boolean,
): { badDate: boolean; message: string } {
  const trimmed = text.trim();
  if (!trimmed) return { badDate: false, message: "" };
  if (!parsedIso) {
    return {
      badDate: true,
      message: isDateTime
        ? "Enter a valid date and time in DD-MM-YYYY HH:MM format."
        : "Enter a valid date in DD-MM-YYYY format.",
    };
  }
  if (minIso && parsedIso < minIso) {
    const label = isDateTime ? isoToDisplayDateTime(minIso) || isoToDisplayDate(minIso) : isoToDisplayDate(minIso);
    return {
      badDate: false,
      message: `Date must be on or after ${label || minIso}.`,
    };
  }
  if (maxIso && parsedIso > maxIso) {
    const label = isDateTime ? isoToDisplayDateTime(maxIso) || isoToDisplayDate(maxIso) : isoToDisplayDate(maxIso);
    return {
      badDate: false,
      message: `Date must be on or before ${label || maxIso}.`,
    };
  }
  return { badDate: false, message: "" };
}

function yearOptionsAround(centerYear: number): number[] {
  const minYear = Math.min(1900, centerYear - 10);
  const maxYear = Math.max(2100, centerYear + 10);
  const list: number[] = [];
  for (let y = minYear; y <= maxYear; y++) list.push(y);
  return list;
}

/**
 * Standardized `DD-MM-YYYY` date input that speaks canonical ISO (`YYYY-MM-DD`)
 * over its `value` / `onChange` boundary so API payloads, form schemas, and
 * React state remain untouched while users always see and enter `DD-MM-YYYY`.
 */
export const DateInput = forwardRef<HTMLInputElement, DateInputProps>(function DateInput(
  {
    className,
    value,
    defaultValue,
    onChange,
    onBlur,
    onKeyDown,
    placeholder = "DD-MM-YYYY",
    min,
    max,
    disabled,
    readOnly,
    ...rest
  },
  forwardedRef,
) {
  const isControlled = value !== undefined;
  const externalRaw = isControlled ? toStringValue(value) : toStringValue(defaultValue);
  const normalizedExternal = normalizeDateProp(externalRaw);

  const [text, setText] = useState<string>(normalizedExternal.display);
  const [badDate, setBadDate] = useState<boolean>(false);
  const [open, setOpen] = useState<boolean>(false);

  const prevExternalIsoRef = useRef<string>(normalizedExternal.iso);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const setInputRefs = useCallback(
    (node: HTMLInputElement | null) => {
      inputRef.current = node;
      if (typeof forwardedRef === "function") {
        forwardedRef(node);
      } else if (forwardedRef) {
        forwardedRef.current = node;
      }
    },
    [forwardedRef],
  );

  const minIso = useMemo(() => {
    const raw = toStringValue(min);
    return raw ? parseDateInputToIso(raw) : null;
  }, [min]);

  const maxIso = useMemo(() => {
    const raw = toStringValue(max);
    return raw ? parseDateInputToIso(raw) : null;
  }, [max]);

  const currentIso = useMemo(() => parseDateInputToIso(text), [text]);

  const [viewYear, setViewYear] = useState<number>(() => {
    const base = parseIsoDate(normalizedExternal.iso) ?? parseIsoDate(todayLocalDateInput())!;
    return base.getFullYear();
  });
  const [viewMonth, setViewMonth] = useState<number>(() => {
    const base = parseIsoDate(normalizedExternal.iso) ?? parseIsoDate(todayLocalDateInput())!;
    return base.getMonth();
  });

  // Sync external controlled value changes (e.g., Edit dialog load or form reset)
  // without clobbering in-progress draft text during user typing.
  useEffect(() => {
    if (!isControlled) return;
    if (normalizedExternal.iso !== prevExternalIsoRef.current) {
      prevExternalIsoRef.current = normalizedExternal.iso;
      setText(normalizedExternal.display);
      setBadDate(false);
    }
  }, [isControlled, normalizedExternal.iso, normalizedExternal.display]);

  // Preserve exact accessible name when wrapped inside `<label><span>Due</span><DateInput /></label>`
  // so the sibling calendar button's tooltip `aria-label` is never appended to the input's label.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el || rest["aria-label"] || rest["aria-labelledby"]) return;
    const labelText = computeWrappingLabelText(containerRef.current);
    if (labelText) {
      el.setAttribute("aria-label", labelText);
    }
  }, [rest["aria-label"], rest["aria-labelledby"]]);

  // Keep native HTML custom validity & data-bad-date in sync with current text and min/max.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const validity = computeDateValidity(text, currentIso, minIso, maxIso, false);
    el.setCustomValidity(validity.message);
    if (validity.badDate) {
      el.dataset.badDate = "true";
    } else {
      delete el.dataset.badDate;
    }
    setBadDate(validity.badDate);
  }, [text, currentIso, minIso, maxIso]);

  // Close popover on outside pointerdown or Escape.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        inputRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onEscape, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onEscape, true);
    };
  }, [open]);

  const emitIso = useCallback(
    (iso: string, isBad: boolean, message: string, baseEvent?: ChangeEvent<HTMLInputElement>) => {
      const el = inputRef.current;
      if (el) {
        if (isBad) {
          el.dataset.badDate = "true";
        } else {
          delete el.dataset.badDate;
        }
        el.setCustomValidity(message);
      }
      prevExternalIsoRef.current = iso;
      if (onChange && el) {
        onChange(makeSyntheticChangeEvent(el, iso, baseEvent));
      }
    },
    [onChange],
  );

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const raw = formatTypedDateInput(event.target.value, text);
    const trimmed = raw.trim();

    if (trimmed === "") {
      setText("");
      setBadDate(false);
      emitIso("", false, "", event);
      return;
    }

    const parsed = parseDateInputToIso(trimmed);
    const validity = computeDateValidity(raw, parsed, minIso, maxIso, false);

    if (parsed) {
      const nextDisplay =
        ISO_DATE_ONLY.test(trimmed) || /^\d{8}$/.test(trimmed)
          ? isoToDisplayDate(parsed)
          : raw;
      setText(nextDisplay);
      setBadDate(false);
      emitIso(parsed, false, validity.message, event);
    } else {
      setText(raw);
      setBadDate(true);
      emitIso("", true, validity.message, event);
    }
  };

  const handleBlur = (event: FocusEvent<HTMLInputElement>) => {
    const trimmed = text.trim();
    if (trimmed === "") {
      if (text !== "") setText("");
    } else {
      const parsed = parseDateInputToIso(trimmed);
      if (parsed) {
        const canonicalDisplay = isoToDisplayDate(parsed);
        if (canonicalDisplay && canonicalDisplay !== text) {
          setText(canonicalDisplay);
        }
      }
    }
    onBlur?.(event);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" && event.altKey && !disabled && !readOnly) {
      event.preventDefault();
      openCalendar();
    }
    onKeyDown?.(event);
  };

  const openCalendar = () => {
    if (disabled || readOnly) return;
    const anchor =
      parseIsoDate(currentIso) ??
      parseIsoDate(minIso) ??
      parseIsoDate(todayLocalDateInput())!;
    setViewYear(anchor.getFullYear());
    setViewMonth(anchor.getMonth());
    setOpen(true);
  };

  const toggleCalendar = () => {
    if (open) {
      setOpen(false);
    } else {
      openCalendar();
    }
  };

  const selectIsoDay = (dayIso: string) => {
    const display = isoToDisplayDate(dayIso);
    const validity = computeDateValidity(display, dayIso, minIso, maxIso, false);
    setText(display);
    setBadDate(false);
    emitIso(dayIso, false, validity.message);
    setOpen(false);
    inputRef.current?.focus();
  };

  const clearValue = () => {
    setText("");
    setBadDate(false);
    emitIso("", false, "");
    setOpen(false);
    inputRef.current?.focus();
  };

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const todayIso = todayLocalDateInput();
  const todayDisabled = Boolean((minIso && todayIso < minIso) || (maxIso && todayIso > maxIso));
  const grid = useMemo(() => buildMonthGrid(new Date(viewYear, viewMonth, 1)), [viewYear, viewMonth]);
  const years = useMemo(() => yearOptionsAround(viewYear), [viewYear]);
  const layout = splitLayoutClasses(className);

  return (
    <div ref={containerRef} className={cn("relative", layout.wrapper)}>
      <input
        {...rest}
        ref={setInputRefs}
        type="text"
        inputMode="text"
        autoComplete="off"
        placeholder={placeholder}
        min={min}
        max={max}
        disabled={disabled}
        readOnly={readOnly}
        value={text}
        onChange={handleInputChange}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        data-date-input="date"
        data-bad-date={badDate ? "true" : undefined}
        className={cn(BASE_INPUT_CLASSES, layout.input)}
      />
      <Tooltip label="Open calendar">
        <button
          type="button"
          disabled={disabled || readOnly}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            toggleCalendar();
          }}
          aria-expanded={open}
          aria-haspopup="dialog"
          className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-[var(--color-mute)] hover:text-[var(--color-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] focus-visible:ring-offset-1 rounded-r-md disabled:cursor-not-allowed disabled:text-[var(--color-disabled-text)]"
        >
          <Calendar className="h-4 w-4" aria-hidden />
        </button>
      </Tooltip>

      {open ? (
        <div
          role="dialog"
          aria-label="Choose date"
          className="absolute left-0 top-full z-50 mt-1 w-72 rounded-md border border-[var(--color-line)] bg-white p-3 shadow-[var(--shadow-raised)]"
        >
          <div className="mb-2 flex items-center justify-between gap-1">
            <Tooltip label="Previous month">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden />
              </button>
            </Tooltip>
            <div className="flex items-center gap-1.5 text-sm font-medium text-[var(--color-ink)]">
              <span>{MONTH_NAMES[viewMonth]}</span>
              <select
                aria-label="Year"
                value={viewYear}
                onChange={(e) => setViewYear(Number(e.target.value))}
                className="rounded border border-[var(--color-line)] bg-white px-1.5 py-0.5 text-xs font-medium text-[var(--color-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
            <Tooltip label="Next month">
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
              >
                <ChevronRight className="h-4 w-4" aria-hidden />
              </button>
            </Tooltip>
          </div>

          <div className="mb-1 grid grid-cols-7 text-center text-xs font-medium text-[var(--color-mute)]">
            {WEEKDAY_LABELS.map((day) => (
              <span key={day} className="py-1">
                {day}
              </span>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-0.5">
            {grid.map((day) => {
              const dayIso = isoDate(day);
              const inMonth = day.getMonth() === viewMonth;
              const selected = currentIso === dayIso;
              const isToday = dayIso === todayIso;
              const outOfRange = Boolean((minIso && dayIso < minIso) || (maxIso && dayIso > maxIso));
              return (
                <button
                  key={dayIso}
                  type="button"
                  disabled={outOfRange}
                  data-date={dayIso}
                  aria-label={isoToDisplayDate(dayIso)}
                  aria-pressed={selected}
                  onClick={() => selectIsoDay(dayIso)}
                  className={cn(
                    "flex h-8 w-full items-center justify-center rounded-md text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] disabled:cursor-not-allowed disabled:text-[var(--color-disabled-text)]",
                    selected
                      ? "bg-[var(--color-brand-600)] font-semibold text-white"
                      : inMonth
                        ? "text-[var(--color-ink)] hover:bg-[var(--color-bg-2)]"
                        : "text-[var(--color-mute-2)] hover:bg-[var(--color-bg-2)]",
                    isToday && !selected && "ring-1 ring-[var(--color-brand-500)]",
                  )}
                >
                  {day.getDate()}
                </button>
              );
            })}
          </div>

          <div className="mt-2 flex items-center justify-between border-t border-[var(--color-line)] pt-2">
            <button
              type="button"
              disabled={todayDisabled}
              onClick={() => selectIsoDay(todayIso)}
              className="rounded px-2 py-1 text-xs font-medium text-[var(--color-brand-700)] hover:bg-[var(--color-bg-2)] disabled:cursor-not-allowed disabled:text-[var(--color-disabled-text)]"
            >
              Today
            </button>
            <button
              type="button"
              onClick={clearValue}
              className="rounded px-2 py-1 text-xs font-medium text-[var(--color-mute)] hover:bg-[var(--color-bg-2)] hover:text-[var(--color-ink)]"
            >
              Clear
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
});

/**
 * Standardized `DD-MM-YYYY HH:MM` date-time input that speaks canonical ISO
 * (`YYYY-MM-DDTHH:MM`) over its `value` / `onChange` boundary.
 */
export const DateTimeInput = forwardRef<HTMLInputElement, DateInputProps>(function DateTimeInput(
  {
    className,
    value,
    defaultValue,
    onChange,
    onBlur,
    onKeyDown,
    placeholder = "DD-MM-YYYY HH:MM",
    min,
    max,
    disabled,
    readOnly,
    ...rest
  },
  forwardedRef,
) {
  const isControlled = value !== undefined;
  const externalRaw = isControlled ? toStringValue(value) : toStringValue(defaultValue);
  const normalizedExternal = normalizeDateTimeProp(externalRaw);

  const [text, setText] = useState<string>(normalizedExternal.display);
  const [badDate, setBadDate] = useState<boolean>(false);
  const [open, setOpen] = useState<boolean>(false);

  const prevExternalIsoRef = useRef<string>(normalizedExternal.iso);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const setInputRefs = useCallback(
    (node: HTMLInputElement | null) => {
      inputRef.current = node;
      if (typeof forwardedRef === "function") {
        forwardedRef(node);
      } else if (forwardedRef) {
        forwardedRef.current = node;
      }
    },
    [forwardedRef],
  );

  const minIso = useMemo(() => {
    const raw = toStringValue(min).trim();
    if (!raw) return null;
    const dt = parseDateTimeInputToIso(raw);
    if (dt) return dt;
    const d = parseDateInputToIso(raw);
    return d ? `${d}T00:00` : null;
  }, [min]);

  const maxIso = useMemo(() => {
    const raw = toStringValue(max).trim();
    if (!raw) return null;
    const dt = parseDateTimeInputToIso(raw);
    if (dt) return dt;
    const d = parseDateInputToIso(raw);
    return d ? `${d}T23:59` : null;
  }, [max]);

  const minDatePart = minIso ? minIso.slice(0, 10) : null;
  const maxDatePart = maxIso ? maxIso.slice(0, 10) : null;

  const currentIso = useMemo(() => parseDateTimeInputToIso(text), [text]);
  const currentDatePart = currentIso ? currentIso.slice(0, 10) : null;
  const currentHour = currentIso ? currentIso.slice(11, 13) : "09";
  const currentMinute = currentIso ? currentIso.slice(14, 16) : "00";

  const [viewYear, setViewYear] = useState<number>(() => {
    const base =
      parseIsoDate(normalizedExternal.iso.slice(0, 10)) ?? parseIsoDate(todayLocalDateInput())!;
    return base.getFullYear();
  });
  const [viewMonth, setViewMonth] = useState<number>(() => {
    const base =
      parseIsoDate(normalizedExternal.iso.slice(0, 10)) ?? parseIsoDate(todayLocalDateInput())!;
    return base.getMonth();
  });

  useEffect(() => {
    if (!isControlled) return;
    if (normalizedExternal.iso !== prevExternalIsoRef.current) {
      prevExternalIsoRef.current = normalizedExternal.iso;
      setText(normalizedExternal.display);
      setBadDate(false);
    }
  }, [isControlled, normalizedExternal.iso, normalizedExternal.display]);

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el || rest["aria-label"] || rest["aria-labelledby"]) return;
    const labelText = computeWrappingLabelText(containerRef.current);
    if (labelText) {
      el.setAttribute("aria-label", labelText);
    }
  }, [rest["aria-label"], rest["aria-labelledby"]]);

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const validity = computeDateValidity(text, currentIso, minIso, maxIso, true);
    el.setCustomValidity(validity.message);
    if (validity.badDate) {
      el.dataset.badDate = "true";
    } else {
      delete el.dataset.badDate;
    }
    setBadDate(validity.badDate);
  }, [text, currentIso, minIso, maxIso]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        inputRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onEscape, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onEscape, true);
    };
  }, [open]);

  const emitIso = useCallback(
    (iso: string, isBad: boolean, message: string, baseEvent?: ChangeEvent<HTMLInputElement>) => {
      const el = inputRef.current;
      if (el) {
        if (isBad) {
          el.dataset.badDate = "true";
        } else {
          delete el.dataset.badDate;
        }
        el.setCustomValidity(message);
      }
      prevExternalIsoRef.current = iso;
      if (onChange && el) {
        onChange(makeSyntheticChangeEvent(el, iso, baseEvent));
      }
    },
    [onChange],
  );

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const raw = formatTypedDateTimeInput(event.target.value, text);
    const trimmed = raw.trim();

    if (trimmed === "") {
      setText("");
      setBadDate(false);
      emitIso("", false, "", event);
      return;
    }

    const parsed = parseDateTimeInputToIso(trimmed);
    const validity = computeDateValidity(raw, parsed, minIso, maxIso, true);

    if (parsed) {
      const nextDisplay =
        ISO_DATETIME_ONLY.test(trimmed) || /^\d{8}\s+\d{2}:\d{2}/.test(trimmed)
          ? isoToDisplayDateTime(parsed)
          : raw;
      setText(nextDisplay);
      setBadDate(false);
      emitIso(parsed, false, validity.message, event);
    } else {
      setText(raw);
      setBadDate(true);
      emitIso("", true, validity.message, event);
    }
  };

  const handleBlur = (event: FocusEvent<HTMLInputElement>) => {
    const trimmed = text.trim();
    if (trimmed === "") {
      if (text !== "") setText("");
    } else {
      const parsed = parseDateTimeInputToIso(trimmed);
      if (parsed) {
        const canonicalDisplay = isoToDisplayDateTime(parsed);
        if (canonicalDisplay && canonicalDisplay !== text) {
          setText(canonicalDisplay);
        }
      }
    }
    onBlur?.(event);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" && event.altKey && !disabled && !readOnly) {
      event.preventDefault();
      openCalendar();
    }
    onKeyDown?.(event);
  };

  const openCalendar = () => {
    if (disabled || readOnly) return;
    const anchor =
      parseIsoDate(currentDatePart) ??
      parseIsoDate(minDatePart) ??
      parseIsoDate(todayLocalDateInput())!;
    setViewYear(anchor.getFullYear());
    setViewMonth(anchor.getMonth());
    setOpen(true);
  };

  const toggleCalendar = () => {
    if (open) setOpen(false);
    else openCalendar();
  };

  const applyDateTime = (dayIso: string, hour: string, minute: string) => {
    const nextIso = `${dayIso}T${hour}:${minute}`;
    const display = isoToDisplayDateTime(nextIso);
    const validity = computeDateValidity(display, nextIso, minIso, maxIso, true);
    setText(display);
    setBadDate(false);
    emitIso(nextIso, false, validity.message);
  };

  const clearValue = () => {
    setText("");
    setBadDate(false);
    emitIso("", false, "");
    setOpen(false);
    inputRef.current?.focus();
  };

  const shiftMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const todayIso = todayLocalDateInput();
  const todayDisabled = Boolean(
    (minDatePart && todayIso < minDatePart) || (maxDatePart && todayIso > maxDatePart),
  );
  const grid = useMemo(() => buildMonthGrid(new Date(viewYear, viewMonth, 1)), [viewYear, viewMonth]);
  const years = useMemo(() => yearOptionsAround(viewYear), [viewYear]);
  const layout = splitLayoutClasses(className);

  return (
    <div ref={containerRef} className={cn("relative", layout.wrapper)}>
      <input
        {...rest}
        ref={setInputRefs}
        type="text"
        inputMode="text"
        autoComplete="off"
        placeholder={placeholder}
        min={min}
        max={max}
        disabled={disabled}
        readOnly={readOnly}
        value={text}
        onChange={handleInputChange}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        data-date-input="datetime-local"
        data-bad-date={badDate ? "true" : undefined}
        className={cn(BASE_INPUT_CLASSES, layout.input)}
      />
      <Tooltip label="Open calendar">
        <button
          type="button"
          disabled={disabled || readOnly}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            toggleCalendar();
          }}
          aria-expanded={open}
          aria-haspopup="dialog"
          className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-[var(--color-mute)] hover:text-[var(--color-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] focus-visible:ring-offset-1 rounded-r-md disabled:cursor-not-allowed disabled:text-[var(--color-disabled-text)]"
        >
          <Calendar className="h-4 w-4" aria-hidden />
        </button>
      </Tooltip>

      {open ? (
        <div
          role="dialog"
          aria-label="Choose date and time"
          className="absolute left-0 top-full z-50 mt-1 w-72 rounded-md border border-[var(--color-line)] bg-white p-3 shadow-[var(--shadow-raised)]"
        >
          <div className="mb-2 flex items-center justify-between gap-1">
            <Tooltip label="Previous month">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden />
              </button>
            </Tooltip>
            <div className="flex items-center gap-1.5 text-sm font-medium text-[var(--color-ink)]">
              <span>{MONTH_NAMES[viewMonth]}</span>
              <select
                aria-label="Year"
                value={viewYear}
                onChange={(e) => setViewYear(Number(e.target.value))}
                className="rounded border border-[var(--color-line)] bg-white px-1.5 py-0.5 text-xs font-medium text-[var(--color-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
            <Tooltip label="Next month">
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
              >
                <ChevronRight className="h-4 w-4" aria-hidden />
              </button>
            </Tooltip>
          </div>

          <div className="mb-1 grid grid-cols-7 text-center text-xs font-medium text-[var(--color-mute)]">
            {WEEKDAY_LABELS.map((day) => (
              <span key={day} className="py-1">
                {day}
              </span>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-0.5">
            {grid.map((day) => {
              const dayIso = isoDate(day);
              const inMonth = day.getMonth() === viewMonth;
              const selected = currentDatePart === dayIso;
              const isToday = dayIso === todayIso;
              const outOfRange = Boolean(
                (minDatePart && dayIso < minDatePart) || (maxDatePart && dayIso > maxDatePart),
              );
              return (
                <button
                  key={dayIso}
                  type="button"
                  disabled={outOfRange}
                  data-date={dayIso}
                  aria-label={isoToDisplayDate(dayIso)}
                  aria-pressed={selected}
                  onClick={() => applyDateTime(dayIso, currentHour, currentMinute)}
                  className={cn(
                    "flex h-8 w-full items-center justify-center rounded-md text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] disabled:cursor-not-allowed disabled:text-[var(--color-disabled-text)]",
                    selected
                      ? "bg-[var(--color-brand-600)] font-semibold text-white"
                      : inMonth
                        ? "text-[var(--color-ink)] hover:bg-[var(--color-bg-2)]"
                        : "text-[var(--color-mute-2)] hover:bg-[var(--color-bg-2)]",
                    isToday && !selected && "ring-1 ring-[var(--color-brand-500)]",
                  )}
                >
                  {day.getDate()}
                </button>
              );
            })}
          </div>

          <div className="mt-2 flex items-center justify-between gap-2 border-t border-[var(--color-line)] pt-2">
            <span className="text-xs font-medium text-[var(--color-mute)]">Time (24h)</span>
            <div className="flex items-center gap-1">
              <select
                aria-label="Hour"
                value={currentHour}
                onChange={(e) => applyDateTime(currentDatePart ?? todayIso, e.target.value, currentMinute)}
                className="rounded border border-[var(--color-line)] bg-white px-1.5 py-1 text-xs text-[var(--color-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
              >
                {HOURS.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
              <span className="text-xs text-[var(--color-mute)]">:</span>
              <select
                aria-label="Minute"
                value={currentMinute}
                onChange={(e) => applyDateTime(currentDatePart ?? todayIso, currentHour, e.target.value)}
                className="rounded border border-[var(--color-line)] bg-white px-1.5 py-1 text-xs text-[var(--color-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
              >
                {MINUTES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-2 flex items-center justify-between border-t border-[var(--color-line)] pt-2">
            <button
              type="button"
              disabled={todayDisabled}
              onClick={() => applyDateTime(todayIso, currentHour, currentMinute)}
              className="rounded px-2 py-1 text-xs font-medium text-[var(--color-brand-700)] hover:bg-[var(--color-bg-2)] disabled:cursor-not-allowed disabled:text-[var(--color-disabled-text)]"
            >
              Today
            </button>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={clearValue}
                className="rounded px-2 py-1 text-xs font-medium text-[var(--color-mute)] hover:bg-[var(--color-bg-2)] hover:text-[var(--color-ink)]"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  inputRef.current?.focus();
                }}
                className="rounded bg-[var(--color-brand-600)] px-2.5 py-1 text-xs font-medium text-white hover:bg-[var(--color-brand-700)]"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
});
