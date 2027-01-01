/**
 * Legal dates are calendar dates. They do NOT carry a time or a
 * timezone — a hearing listed on 2026-05-02 is on May 2, period, no
 * matter what timezone the reviewing lawyer happens to be in.
 *
 * Naive `new Date("2026-05-02")` is interpreted by JS as UTC
 * midnight. In any non-UTC timezone, `toLocaleDateString()` then
 * renders the *previous* calendar day — so a filing date that is
 * 2026-05-02 in the SQL `Date` column becomes "May 01, 2026" on
 * screens viewed in UTC-negative timezones. This is a legal-product
 * ship-stopper: cause-list dates, listing dates, and contract
 * effective dates MUST display as the day the database stores.
 *
 * `formatLegalDate` parses the YYYY-MM-DD components and constructs
 * a local-midnight Date so the local formatter renders the right day.
 * Use it for every SQL `Date` field rendered on the UI.
 *
 * For timestamps (SQL `timestamptz`, ISO strings with Z) the normal
 * `new Date(iso).toLocaleString()` path is correct — the offset is
 * semantically meaningful there.
 */

const ISO_DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DMY_DATE_INPUT = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})$/;
const COMPACT_DMY_DATE_INPUT = /^(\d{2})(\d{2})(\d{4})$/;
const ISO_DATETIME_INPUT = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/;
const DMY_DATETIME_INPUT = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})(?:,\s*|\s+)(\d{2}):(\d{2})(?::(\d{2}))?$/;
const COMPACT_DMY_DATETIME_INPUT = /^(\d{2})(\d{2})(\d{4})(?:,\s*|\s+)(\d{2}):(\d{2})(?::(\d{2}))?$/;

export type LegalDateInput = string | Date | null | undefined;

function padDatePart(value: number): string {
  return String(value).padStart(2, "0");
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1 || year > 9999) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  d.setUTCFullYear(year);
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

function isValidClockTime(hour: number, minute: number, second = 0): boolean {
  return (
    hour >= 0 && hour <= 23 &&
    minute >= 0 && minute <= 59 &&
    second >= 0 && second <= 59
  );
}

/**
 * Auto-formats forward-typed date strings into `DD-MM-YYYY` while never
 * interfering with Backspace, 2-digit partial inputs (e.g. `"02"`),
 * explicit `/` or `.` separators, or ISO `YYYY-MM-DD` `.fill()` inputs.
 */
export function formatTypedDateInput(raw: string, previousText = ""): string {
  if (!raw) return raw;
  // Never fight the user when deleting characters.
  if (previousText && raw.length < previousText.length) {
    return raw;
  }
  const trimmed = raw.trim();
  // Preserve ISO YYYY-MM-DD inputs (e.g. Playwright/Vitest `.fill("2026-12-28")`).
  if (/^\d{4}-/.test(trimmed)) {
    return raw;
  }
  // Pure digits: leave 1-4 digits untouched so both partial day ("02") and
  // character-by-character ISO year prefixes ("2026" before "-08-15") stay
  // intact; once 5-8 consecutive digits are entered without separators (which
  // cannot be ISO YYYY-MM-DD), format as DD-MM-YYYY ("31122026" -> "31-12-2026").
  if (/^\d{5,8}$/.test(trimmed)) {
    return `${trimmed.slice(0, 2)}-${trimmed.slice(2, 4)}-${trimmed.slice(4)}`;
  }
  // First hyphen already present, user continued typing digits past MM ("31-122026" -> "31-12-2026").
  const missingSecondSep = /^(\d{2})([-/.])(\d{2})(\d{1,4})$/.exec(trimmed);
  if (missingSecondSep) {
    return `${missingSecondSep[1]}${missingSecondSep[2]}${missingSecondSep[3]}${missingSecondSep[2]}${missingSecondSep[4]}`;
  }
  return raw;
}

/**
 * Auto-formats forward-typed date-time strings (`DDMMYYYY HH:MM` -> `DD-MM-YYYY HH:MM`)
 * while preserving ISO `YYYY-MM-DDTHH:MM`, Backspace, and explicit separators.
 */
export function formatTypedDateTimeInput(raw: string, previousText = ""): string {
  if (!raw) return raw;
  if (previousText && raw.length < previousText.length) {
    return raw;
  }
  const trimmed = raw.trim();
  if (/^\d{4}-/.test(trimmed)) {
    return raw;
  }
  const spaceIdx = raw.search(/\s/);
  if (spaceIdx === -1) {
    return formatTypedDateInput(raw, previousText);
  }
  const datePart = raw.slice(0, spaceIdx);
  const timePart = raw.slice(spaceIdx);
  const formattedDate = formatTypedDateInput(datePart, "");
  return `${formattedDate}${timePart}`;
}

/**
 * Strictly converts a valid canonical ISO calendar date (`YYYY-MM-DD`)
 * into `DD-MM-YYYY` display format. Returns `""` for empty or invalid input.
 */
export function isoToDisplayDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const trimmed = iso.trim();
  const match = ISO_DATE_ONLY.exec(trimmed);
  if (!match) return "";
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!isValidCalendarDate(year, month, day)) return "";
  return `${match[3]}-${match[2]}-${match[1]}`;
}

/**
 * Parses a date string typed in `DD-MM-YYYY`, `DD/MM/YYYY`, `DD.MM.YYYY`,
 * compact `DDMMYYYY`, or `YYYY-MM-DD` with strict Gregorian calendar validation
 * (rejects `31-02-2026`, `32-01-2026`, `00-12-2026`, `14-13-2026`, etc.).
 * Returns canonical `YYYY-MM-DD` or `null`.
 */
export function parseDateInputToIso(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const dmy = DMY_DATE_INPUT.exec(trimmed);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[3]);
    const year = Number(dmy[4]);
    if (!isValidCalendarDate(year, month, day)) return null;
    return `${dmy[4]}-${padDatePart(month)}-${padDatePart(day)}`;
  }

  const compactDmy = COMPACT_DMY_DATE_INPUT.exec(trimmed);
  if (compactDmy) {
    const day = Number(compactDmy[1]);
    const month = Number(compactDmy[2]);
    const year = Number(compactDmy[3]);
    if (!isValidCalendarDate(year, month, day)) return null;
    return `${compactDmy[3]}-${compactDmy[2]}-${compactDmy[1]}`;
  }

  const iso = ISO_DATE_ONLY.exec(trimmed);
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    if (!isValidCalendarDate(year, month, day)) return null;
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }

  return null;
}

/**
 * Strictly converts a naive ISO date-time (`YYYY-MM-DDTHH:MM` or with `:SS`)
 * into `DD-MM-YYYY HH:MM` display format. Returns `""` for empty or invalid input.
 */
export function isoToDisplayDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const trimmed = iso.trim();
  const match = ISO_DATETIME_INPUT.exec(trimmed);
  if (!match) return "";
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;
  if (!isValidCalendarDate(year, month, day)) return "";
  if (!isValidClockTime(hour, minute, second)) return "";
  return `${match[3]}-${match[2]}-${match[1]} ${match[4]}:${match[5]}`;
}

/**
 * Parses a date-time string in `DD-MM-YYYY HH:MM`, `DD-MM-YYYY, HH:MM`,
 * `DD/MM/YYYY HH:MM`, `DD.MM.YYYY HH:MM`, `DDMMYYYY HH:MM`, `YYYY-MM-DDTHH:MM`,
 * or `YYYY-MM-DD HH:MM` with strict calendar & 24-hour clock validation.
 * Returns canonical `YYYY-MM-DDTHH:MM` or `null`.
 */
export function parseDateTimeInputToIso(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const dmy = DMY_DATETIME_INPUT.exec(trimmed);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[3]);
    const year = Number(dmy[4]);
    const hour = Number(dmy[5]);
    const minute = Number(dmy[6]);
    const second = dmy[7] ? Number(dmy[7]) : 0;
    if (!isValidCalendarDate(year, month, day)) return null;
    if (!isValidClockTime(hour, minute, second)) return null;
    return `${dmy[4]}-${padDatePart(month)}-${padDatePart(day)}T${dmy[5]}:${dmy[6]}`;
  }

  const compactDmy = COMPACT_DMY_DATETIME_INPUT.exec(trimmed);
  if (compactDmy) {
    const day = Number(compactDmy[1]);
    const month = Number(compactDmy[2]);
    const year = Number(compactDmy[3]);
    const hour = Number(compactDmy[4]);
    const minute = Number(compactDmy[5]);
    const second = compactDmy[6] ? Number(compactDmy[6]) : 0;
    if (!isValidCalendarDate(year, month, day)) return null;
    if (!isValidClockTime(hour, minute, second)) return null;
    return `${compactDmy[3]}-${compactDmy[2]}-${compactDmy[1]}T${compactDmy[4]}:${compactDmy[5]}`;
  }

  const iso = ISO_DATETIME_INPUT.exec(trimmed);
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    const hour = Number(iso[4]);
    const minute = Number(iso[5]);
    const second = iso[6] ? Number(iso[6]) : 0;
    if (!isValidCalendarDate(year, month, day)) return null;
    if (!isValidClockTime(hour, minute, second)) return null;
    return `${iso[1]}-${iso[2]}-${iso[3]}T${iso[4]}:${iso[5]}`;
  }

  return null;
}

function formatDateInZoneParts(
  date: Date,
  timeZone?: string,
): { day: string; month: string; year: string; hour: string; minute: string } {
  const buildFormatter = (tz?: string) =>
    new Intl.DateTimeFormat("en-GB", {
      ...(tz ? { timeZone: tz } : {}),
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      hourCycle: "h23",
    });

  let formatter: Intl.DateTimeFormat;
  try {
    formatter = buildFormatter(timeZone);
  } catch {
    formatter = buildFormatter(undefined);
  }

  const parts = formatter.formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  const rawHour = pick("hour");
  return {
    day: pick("day").padStart(2, "0"),
    month: pick("month").padStart(2, "0"),
    year: pick("year"),
    hour: rawHour === "24" ? "00" : rawHour.padStart(2, "0"),
    minute: pick("minute").padStart(2, "0"),
  };
}

/**
 * Format a SQL `Date` (YYYY-MM-DD) or ISO timestamp safely as `DD-MM-YYYY`
 * (BUG-044 global standardization). Standard full-date options (such as
 * `{ day, month, year }`) always produce `DD-MM-YYYY` so callers never
 * accidentally render `May 02, 2026`. Specialized non-full-date formats
 * (e.g., weekday labels or month-only headings without `day`) still honor
 * explicit Intl options when passed. Returns "—" for nullish or unparseable values.
 */
export function formatLegalDate(
  value: LegalDateInput,
  options?: Intl.DateTimeFormatOptions,
  locale?: string,
): string {
  if (value == null) return "—";
  if (typeof value === "string" && value.trim() === "") return "—";
  const date = toLocalCalendarDate(value);
  if (!date) return "—";
  if (options) {
    const wantsSpecializedFormat =
      options.weekday != null ||
      options.dateStyle != null ||
      options.hour != null ||
      options.minute != null ||
      (options.month != null && options.day == null);
    if (wantsSpecializedFormat) {
      return date.toLocaleDateString(locale, options);
    }
    if (options.timeZone && !(typeof value === "string" && isCalendarDate(value.trim()))) {
      const p = formatDateInZoneParts(date, options.timeZone);
      return `${p.day}-${p.month}-${p.year}`;
    }
  }
  return `${padDatePart(date.getDate())}-${padDatePart(date.getMonth() + 1)}-${date.getFullYear()}`;
}

/**
 * Format a timestamp as `DD-MM-YYYY, HH:MM` (24-hour local time) for tables,
 * audit trails, notifications, and activity logs (BUG-044).
 */
export function formatLegalDateTime(value: LegalDateInput): string {
  if (value == null) return "—";
  if (typeof value === "string" && value.trim() === "") return "—";
  const date = toLocalCalendarDate(value);
  if (!date) return "—";
  if (typeof value === "string" && isCalendarDate(value.trim())) {
    return formatLegalDate(date);
  }
  return `${formatLegalDate(date)}, ${padDatePart(date.getHours())}:${padDatePart(date.getMinutes())}`;
}

/**
 * Format a timestamp as `DD-MM-YYYY, HH:MM` in the specified IANA timezone
 * (or the viewer's local timezone when omitted), reassembled from
 * `Intl.DateTimeFormat("en-GB", ...)` parts so slashes or month names never appear.
 * Bare `YYYY-MM-DD` calendar dates return `DD-MM-YYYY` without inventing a time.
 */
export function formatLegalDateTimeInZone(
  value: LegalDateInput,
  timeZone?: string,
): string {
  if (value == null) return "—";
  if (typeof value === "string" && value.trim() === "") return "—";
  if (typeof value === "string" && isCalendarDate(value.trim())) {
    return formatLegalDate(value.trim());
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const p = formatDateInZoneParts(date, timeZone);
  return `${p.day}-${p.month}-${p.year}, ${p.hour}:${p.minute}`;
}

/**
 * Format a timestamp (SQL `timestamptz`, ISO string with timezone, or `Date`)
 * as standardized `DD-MM-YYYY, HH:MM` (respecting `options.timeZone` if passed).
 * Honors explicit custom Intl month/weekday/style overrides only when forced.
 * Returns `fallback` (default "—") for nullish, blank, or unparseable inputs.
 */
export function formatTimestamp(
  value: LegalDateInput,
  options?: Intl.DateTimeFormatOptions,
  locale?: string,
  fallback = "—",
): string {
  if (value == null) return fallback;
  if (typeof value === "string" && value.trim() === "") return fallback;
  const trimmed = typeof value === "string" ? value.trim() : null;
  const date =
    value instanceof Date
      ? value
      : trimmed && ISO_DATE_ONLY.test(trimmed)
        ? toLocalCalendarDate(trimmed)
        : new Date(value);
  if (!date || Number.isNaN(date.getTime())) return fallback;

  const hasCustomOverride =
    options != null &&
    (options.month != null ||
      options.weekday != null ||
      options.dateStyle != null ||
      options.timeStyle != null);

  if (hasCustomOverride) {
    return date.toLocaleString(locale, options);
  }
  if (trimmed && ISO_DATE_ONLY.test(trimmed)) {
    return formatLegalDate(date);
  }
  return formatLegalDateTimeInZone(date, options?.timeZone);
}

/**
 * Parse a YYYY-MM-DD string into a local-midnight Date so
 * `toLocaleDateString` renders the stored calendar day. Returns
 * `null` on unparseable or impossible calendar input.
 */
export function toLocalCalendarDate(value: LegalDateInput): Date | null {
  if (value == null) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  const match = ISO_DATE_ONLY.exec(trimmed);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (!isValidCalendarDate(year, month, day)) return null;
    const d = new Date(year, month - 1, day);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  // Fall back to the native parser for timestamptz / ISO strings with
  // a time component — those carry a timezone and need UTC handling.
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** True for a bare calendar day (`YYYY-MM-DD`), which carries no time of day. */
export function isCalendarDate(value: string): boolean {
  return ISO_DATE_ONLY.test(value);
}

/** Time-of-day fields a hearing may carry beside its calendar day. */
export type HearingTimeFields = {
  time_status?: string | null;
  hearing_time?: string | null;
  session_label?: string | null;
  timezone?: string | null;
};

/**
 * The time of day recorded for a hearing, or `null` when only its day is
 * known. A hearing date is a SQL `Date`, never an instant: formatting it
 * as a date-time invents a time of day (midnight UTC reads as 05:30 AM in
 * India). Print the day with `formatLegalDate` and this label beside it.
 */
export function hearingTimeLabel(hearing: HearingTimeFields): string | null {
  if (hearing.hearing_time) {
    return `${hearing.hearing_time.slice(0, 5)} ${hearing.timezone ?? ""}`.trim();
  }
  if (hearing.time_status === "session" && hearing.session_label) {
    return hearing.session_label;
  }
  return null;
}

/**
 * Return a value suitable for an HTML date input using the user's local
 * calendar day. UTC conversion can return yesterday or tomorrow around
 * local midnight.
 */
export function todayLocalDateInput(now: Date = new Date()): string {
  return [
    now.getFullYear(),
    padDatePart(now.getMonth() + 1),
    padDatePart(now.getDate()),
  ].join("-");
}
