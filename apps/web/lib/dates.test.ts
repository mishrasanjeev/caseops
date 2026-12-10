import { describe, expect, it } from "vitest";
import {
  formatLegalDate,
  formatLegalDateTime,
  hearingTimeLabel,
  isCalendarDate,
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
