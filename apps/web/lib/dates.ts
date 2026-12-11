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

export type LegalDateInput = string | Date | null | undefined;

function padDatePart(value: number): string {
  return String(value).padStart(2, "0");
}

/** Default options for timestamp rendering (e.g. "May 02, 2026, 10:30 AM"). */
const DEFAULT_TIMESTAMP_OPTIONS: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
};

/**
 * Format a SQL `Date` (YYYY-MM-DD) or ISO timestamp safely as `DD-MM-YYYY`
 * (BUG-044 global standardization). When custom Intl options are explicitly
 * passed by a specialized widget (e.g., weekday/month header), honours them.
 * Returns "—" for nullish or unparseable values.
 */
export function formatLegalDate(
  value: LegalDateInput,
  options?: Intl.DateTimeFormatOptions,
  locale?: string,
): string {
  if (value == null) return "—";
  const date = toLocalCalendarDate(value);
  if (!date) return "—";
  if (options) {
    return date.toLocaleDateString(locale, options);
  }
  return `${padDatePart(date.getDate())}-${padDatePart(date.getMonth() + 1)}-${date.getFullYear()}`;
}

/**
 * Format a timestamp as `DD-MM-YYYY, HH:MM` (24-hour local time) for tables,
 * audit trails, notifications, and activity logs (BUG-044).
 */
export function formatLegalDateTime(value: LegalDateInput): string {
  if (value == null) return "—";
  const date = toLocalCalendarDate(value);
  if (!date) return "—";
  if (typeof value === "string" && isCalendarDate(value)) {
    return formatLegalDate(date);
  }
  return `${formatLegalDate(date)}, ${padDatePart(date.getHours())}:${padDatePart(date.getMinutes())}`;
}

/**
 * Format a timestamp (SQL `timestamptz`, ISO string with timezone, or `Date`)
 * in the viewer's timezone. Returns `fallback` (default "—") for nullish,
 * blank, or unparseable inputs so callers never render "Invalid Date".
 */
export function formatTimestamp(
  value: LegalDateInput,
  options: Intl.DateTimeFormatOptions = DEFAULT_TIMESTAMP_OPTIONS,
  locale?: string,
  fallback = "—",
): string {
  if (value == null) return fallback;
  if (typeof value === "string" && value.trim() === "") return fallback;
  const date =
    value instanceof Date
      ? value
      : ISO_DATE_ONLY.test(value)
        ? toLocalCalendarDate(value)
        : new Date(value);
  if (!date || Number.isNaN(date.getTime())) return fallback;
  return date.toLocaleString(locale, options);
}

/**
 * Parse a YYYY-MM-DD string into a local-midnight Date so
 * `toLocaleDateString` renders the stored calendar day. Returns
 * `null` on unparseable input.
 */
export function toLocalCalendarDate(value: LegalDateInput): Date | null {
  if (value == null) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  const match = ISO_DATE_ONLY.exec(value);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const day = Number(match[3]);
    const d = new Date(year, month, day);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  // Fall back to the native parser for timestamptz / ISO strings with
  // a time component — those carry a timezone and need UTC handling.
  const parsed = new Date(value);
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
