import { describe, expect, it } from "vitest";

import {
  CALENDAR_SYNC_STATUS_LABELS,
  codeLabel,
  DISPOSED_MATTER_LABEL,
  MATTER_STATUS_LABELS,
  plainWords,
  PRIORITY_LABELS,
  RESEARCH_SOURCE_LABELS,
  TASK_STATUS_LABELS,
} from "./display-labels";

describe("plainWords", () => {
  it("reads an underscore code as words with a leading capital", () => {
    expect(plainWords("partially_paid")).toBe("Partially paid");
    expect(plainWords("not_enrolled")).toBe("Not enrolled");
    expect(plainWords("matter_updated")).toBe("Matter updated");
  });

  it("leaves a single word alone, because a person may have typed it", () => {
    // A notice type "gst", a role "pw1", a paragraph "versus": none is a code.
    expect(plainWords("gst")).toBe("gst");
    expect(plainWords("pw1")).toBe("pw1");
    expect(plainWords("versus")).toBe("versus");
    expect(plainWords("issued")).toBe("issued");
  });

  it("returns written text unchanged, spacing included", () => {
    expect(plainWords("Delhi High Court")).toBe("Delhi High Court");
    expect(plainWords("  indented paragraph")).toBe("  indented paragraph");
    expect(plainWords("Sec_148")).toBe("Sec_148");
    expect(plainWords("ecourts-hc")).toBe("ecourts-hc");
    expect(plainWords("draft.approve")).toBe("draft.approve");
  });
});

describe("codeLabel", () => {
  it("uses the field's own words when the map has them", () => {
    expect(codeLabel("todo", TASK_STATUS_LABELS)).toBe("To do");
    expect(codeLabel("high", PRIORITY_LABELS)).toBe("High priority");
    expect(codeLabel("delete_pending", CALENDAR_SYNC_STATUS_LABELS)).toBe(
      "Waiting to be removed from the calendar",
    );
    expect(codeLabel("ecourts-hc", RESEARCH_SOURCE_LABELS)).toBe("eCourts (High Courts)");
    expect(codeLabel("ON_HOLD", MATTER_STATUS_LABELS)).toBe("On hold");
  });

  it("falls back to plain words for a code the map does not know", () => {
    expect(codeLabel("awaiting_counsel", TASK_STATUS_LABELS)).toBe("Awaiting counsel");
    expect(codeLabel("issued")).toBe("issued");
    expect(codeLabel("Master services agreement")).toBe("Master services agreement");
  });

  it("is empty for a missing value so the caller's own fallback applies", () => {
    expect(codeLabel(null)).toBe("");
    expect(codeLabel(undefined, TASK_STATUS_LABELS)).toBe("");
    expect(codeLabel("   ")).toBe("");
    expect(codeLabel(null) || "Not recorded").toBe("Not recorded");
  });

  it("never reads an inherited key from the label map", () => {
    expect(codeLabel("constructor", MATTER_STATUS_LABELS)).toBe("constructor");
    expect(codeLabel("__proto__", MATTER_STATUS_LABELS)).toBe("__proto__");
    expect(codeLabel("toString", MATTER_STATUS_LABELS)).toBe("toString");
  });

  it("labels a completed matter with the one agreed word, for either stored value", () => {
    expect(codeLabel("disposed", MATTER_STATUS_LABELS)).toBe(DISPOSED_MATTER_LABEL);
    expect(codeLabel("closed", MATTER_STATUS_LABELS)).toBe(DISPOSED_MATTER_LABEL);
  });
});
