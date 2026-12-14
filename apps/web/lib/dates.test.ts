import { describe, expect, it } from "vitest";
import {
  formatLegalDate,
  formatLegalDateTime,
  formatLegalDateTimeInZone,
  formatTimestamp,
  hearingTimeLabel,
  isCalendarDate,
  isoToDisplayDate,
  isoToDisplayDateTime,
  parseDateInputToIso,
  parseDateTimeInputToIso,
  todayLocalDateInput,
  toLocalCalendarDate,
} from "./dates";

describe("formatLegalDate", () => {
  it("renders a SQL Date (YYYY-MM-DD) as standardized DD-MM-YYYY", () => {
    // BUG-044: standardized DD-MM-YYYY display across the application while
    // preserving exact local calendar day (no UTC midnight off-by-one shift).
    const out = formatLegalDate("2026-05-02");
    expect(out).toBe("02-05-2026");
  });

  it("renders null / undefined as an em-dash placeholder", () => {
    expect(formatLegalDate(null)).toBe("—");
    expect(formatLegalDate(undefined)).toBe("—");
    expect(formatLegalDateTime(null)).toBe("—");
  });

  it("formats calendar dates and timestamps consistently via formatLegalDateTime", () => {
    expect(formatLegalDateTime("2026-12-07")).toBe("07-12-2026");
    expect(formatLegalDateTime(new Date(2026, 11, 7, 14, 5))).toBe("07-12-2026, 14:05");
  });

  it("preserves the calendar day across a timezone hostile to UTC parsing", () => {
    // A YYYY-MM-DD must always render as its own day. If this stops
    // being true, every legal calendar surface in the app is off by
    // one day in U.S. Eastern et al.
    const d = toLocalCalendarDate("2026-01-01");
    expect(d).not.toBeNull();
    expect(d!.getFullYear()).toBe(2026);
    expect(d!.getMonth()).toBe(0);
    expect(d!.getDate()).toBe(1);
  });

  it("passes ISO timestamps (with time component) through the native parser", () => {
    const d = toLocalCalendarDate("2026-04-18T12:00:00Z");
    expect(d).not.toBeNull();
    expect(d!.getUTCFullYear()).toBe(2026);
  });

  it("returns null on garbage input rather than Invalid Date", () => {
    expect(toLocalCalendarDate("not-a-date")).toBeNull();
    expect(toLocalCalendarDate("")).toBeNull();
  });

  it("builds date-input defaults from local calendar components", () => {
    const localEarlyMorning = new Date(2026, 0, 2, 0, 15, 0);
    expect(todayLocalDateInput(localEarlyMorning)).toBe("2026-01-02");
  });
});

describe("isCalendarDate", () => {
  it("is true only for a bare YYYY-MM-DD", () => {
    expect(isCalendarDate("2026-12-08")).toBe(true);
    expect(isCalendarDate("2026-12-08T00:00:00Z")).toBe(false);
    expect(isCalendarDate("2026-12-08 10:30")).toBe(false);
    expect(isCalendarDate("")).toBe(false);
  });
});

describe("hearingTimeLabel", () => {
  it("is null when the hearing records only its day", () => {
    expect(hearingTimeLabel({})).toBeNull();
    expect(
      hearingTimeLabel({
        time_status: "time_not_published",
        hearing_time: null,
        session_label: null,
        timezone: "Asia/Kolkata",
      }),
    ).toBeNull();
    // A session label without the session status is not a recorded time.
    expect(
      hearingTimeLabel({ time_status: "time_not_published", session_label: "Afternoon" }),
    ).toBeNull();
  });

  it("prints the recorded wall-clock time with its zone, never a converted one", () => {
    expect(
      hearingTimeLabel({
        time_status: "exact",
        hearing_time: "10:30:00",
        timezone: "Asia/Kolkata",
      }),
    ).toBe("10:30 Asia/Kolkata");
    expect(hearingTimeLabel({ time_status: "exact", hearing_time: "14:05:00" })).toBe("14:05");
  });

  it("prints the session label for a session listing", () => {
    expect(
      hearingTimeLabel({ time_status: "session", session_label: "Afternoon" }),
    ).toBe("Afternoon");
  });
});

describe("formatTimestamp", () => {
  it("defaults to DD-MM-YYYY, HH:MM and respects options.timeZone", () => {
    expect(formatTimestamp("2026-05-02T14:35:00Z", { timeZone: "UTC" })).toBe("02-05-2026, 14:35");
    expect(formatTimestamp("2026-12-14T09:05:00Z", { timeZone: "Asia/Kolkata" })).toBe("14-12-2026, 14:35");
    expect(formatTimestamp(new Date("2026-11-14T00:05:00Z"), { timeZone: "UTC" })).toBe("14-11-2026, 00:05");
  });

  it("renders bare YYYY-MM-DD strings as DD-MM-YYYY without UTC day shift", () => {
    expect(formatTimestamp("2026-05-02")).toBe("02-05-2026");
    expect(formatTimestamp("2026-05-02", undefined, "en-US")).toBe("02-05-2026");
  });

  it("honors explicit custom month/style overrides when passed", () => {
    const out = formatTimestamp(
      "2026-05-02T14:35:00Z",
      { year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "UTC", hour12: false },
      "en-US",
    );
    expect(out).toMatch(/May 02, 2026/);
    expect(out).toMatch(/14:35/);
  });

  it("returns the fallback placeholder for nullish, blank, or invalid inputs", () => {
    expect(formatTimestamp(null)).toBe("—");
    expect(formatTimestamp(undefined)).toBe("—");
    expect(formatTimestamp("")).toBe("—");
    expect(formatTimestamp("   ")).toBe("—");
    expect(formatTimestamp("not-a-timestamp")).toBe("—");
    expect(formatTimestamp(new Date("invalid"))).toBe("—");
    expect(formatTimestamp(null, undefined, undefined, "Never")).toBe("Never");
  });
});

describe("formatLegalDate option guardrails", () => {
  it("always formats full dates as DD-MM-YYYY even if legacy month: short options are passed", () => {
    expect(
      formatLegalDate("2026-05-02", { day: "2-digit", month: "short", year: "numeric" }),
    ).toBe("02-05-2026");
  });

  it("still allows explicit month-only headings when day is omitted", () => {
    expect(formatLegalDate("2026-05-02", { month: "long", year: "numeric" }, "en-US")).toBe("May 2026");
  });
});

describe("isoToDisplayDate", () => {
  it("strictly converts valid YYYY-MM-DD to DD-MM-YYYY", () => {
    expect(isoToDisplayDate("2026-12-14")).toBe("14-12-2026");
    expect(isoToDisplayDate("2024-02-29")).toBe("29-02-2024");
  });

  it("returns empty string for nullish, empty, non-ISO, or invalid calendar dates", () => {
    expect(isoToDisplayDate(null)).toBe("");
    expect(isoToDisplayDate(undefined)).toBe("");
    expect(isoToDisplayDate("")).toBe("");
    expect(isoToDisplayDate("14-12-2026")).toBe("");
    expect(isoToDisplayDate("2026-02-31")).toBe("");
    expect(isoToDisplayDate("2026-02-29")).toBe("");
  });
});

describe("parseDateInputToIso", () => {
  it("accepts DD-MM-YYYY, DD/MM/YYYY, and YYYY-MM-DD", () => {
    expect(parseDateInputToIso("14-12-2026")).toBe("2026-12-14");
    expect(parseDateInputToIso("14/12/2026")).toBe("2026-12-14");
    expect(parseDateInputToIso("2026-12-14")).toBe("2026-12-14");
    expect(parseDateInputToIso("29-02-2024")).toBe("2024-02-29");
    expect(parseDateInputToIso(" 02-05-2026 ")).toBe("2026-05-02");
  });

  it("rejects impossible calendar dates and incomplete strings", () => {
    expect(parseDateInputToIso("31-02-2026")).toBeNull();
    expect(parseDateInputToIso("29-02-2026")).toBeNull();
    expect(parseDateInputToIso("32-01-2026")).toBeNull();
    expect(parseDateInputToIso("00-12-2026")).toBeNull();
    expect(parseDateInputToIso("14-13-2026")).toBeNull();
    expect(parseDateInputToIso("2026-02-31")).toBeNull();
    expect(parseDateInputToIso("14-12-202")).toBeNull();
    expect(parseDateInputToIso("")).toBeNull();
  });
});

describe("isoToDisplayDateTime & parseDateTimeInputToIso", () => {
  it("converts ISO datetimes (with or without seconds) to DD-MM-YYYY HH:MM", () => {
    expect(isoToDisplayDateTime("2026-12-14T14:30")).toBe("14-12-2026 14:30");
    expect(isoToDisplayDateTime("2026-12-14T00:05:59")).toBe("14-12-2026 00:05");
    expect(isoToDisplayDateTime("2026-02-31T10:00")).toBe("");
    expect(isoToDisplayDateTime("2026-12-14T24:00")).toBe("");
    expect(isoToDisplayDateTime(null)).toBe("");
  });

  it("parses DD-MM-YYYY, DD/MM/YYYY, and ISO datetimes with strict calendar and clock validation", () => {
    expect(parseDateTimeInputToIso("14-12-2026 14:30")).toBe("2026-12-14T14:30");
    expect(parseDateTimeInputToIso("14-12-2026, 14:30")).toBe("2026-12-14T14:30");
    expect(parseDateTimeInputToIso("14/12/2026 09:05")).toBe("2026-12-14T09:05");
    expect(parseDateTimeInputToIso("2026-12-14T14:30")).toBe("2026-12-14T14:30");
    expect(parseDateTimeInputToIso("2026-12-14 14:30")).toBe("2026-12-14T14:30");
    expect(parseDateTimeInputToIso("2026-12-14T14:30:45")).toBe("2026-12-14T14:30");
    expect(parseDateTimeInputToIso("31-02-2026 14:30")).toBeNull();
    expect(parseDateTimeInputToIso("14-12-2026 24:00")).toBeNull();
    expect(parseDateTimeInputToIso("14-12-2026 14:60")).toBeNull();
    expect(parseDateTimeInputToIso("")).toBeNull();
  });
});

describe("formatLegalDateTimeInZone", () => {
  it("formats instants as DD-MM-YYYY, HH:MM in the requested IANA timezone", () => {
    expect(formatLegalDateTimeInZone("2026-12-14T09:05:00Z", "Asia/Kolkata")).toBe("14-12-2026, 14:35");
    expect(formatLegalDateTimeInZone("2026-12-14T00:05:00Z", "UTC")).toBe("14-12-2026, 00:05");
    expect(formatLegalDateTimeInZone("2026-12-14T23:30:00Z", "Asia/Kolkata")).toBe("15-12-2026, 05:00");
  });

  it("returns DD-MM-YYYY for bare dates and em-dash for invalid inputs", () => {
    expect(formatLegalDateTimeInZone("2026-12-14", "America/New_York")).toBe("14-12-2026");
    expect(formatLegalDateTimeInZone(null, "Asia/Kolkata")).toBe("—");
    expect(formatLegalDateTimeInZone("invalid", "Asia/Kolkata")).toBe("—");
  });
});
