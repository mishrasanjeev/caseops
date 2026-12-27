import { describe, expect, it } from "vitest";

import {
  CALENDAR_SYNC_STATUS_LABELS,
  codeLabel,
  DISPOSED_MATTER_LABEL,
  enumLabel,
  IP_COST_STATUS_LABELS,
  IP_HANDOFF_TARGET_LABELS,
  MATTER_STATUS_LABELS,
  NOTIFICATION_CHANNEL_LABELS,
  NOTIFICATION_STATUS_LABELS,
  plainWords,
  PRIORITY_LABELS,
  RESEARCH_SOURCE_LABELS,
  sentenceCase,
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

describe("acronyms inside a code", () => {
  it("writes known abbreviations in capitals wherever they fall", () => {
    expect(plainWords("ip_registry_link")).toBe("IP registry link");
    expect(plainWords("matter_kyc_review")).toBe("Matter KYC review");
    expect(plainWords("ai_feedback")).toBe("AI feedback");
    // Not a whole word: "tip" and "skip" are left alone.
    expect(plainWords("tip_skip_reason")).toBe("Tip skip reason");
  });
});

describe("enumLabel", () => {
  it("capitalises a single word too, so one column reads in one case", () => {
    expect(enumLabel("queued")).toBe("Queued");
    expect(enumLabel("not_run")).toBe("Not run");
    expect(enumLabel("payment_pending")).toBe("Payment pending");
  });

  it("uses the map first, is empty for a missing value, and leaves written text alone", () => {
    expect(enumLabel("dead_letter", NOTIFICATION_STATUS_LABELS)).toBe(
      "Stopped after repeated failures",
    );
    expect(enumLabel(null)).toBe("");
    expect(enumLabel("  ")).toBe("");
    expect(enumLabel("Awaiting counsel")).toBe("Awaiting counsel");
    expect(enumLabel("ORDER_PROCESSED")).toBe("ORDER_PROCESSED");
    expect(enumLabel("constructor", NOTIFICATION_STATUS_LABELS)).toBe("Constructor");
  });

  it("formats notification categories, channels, tech acronyms and proper nouns cleanly", () => {
    expect(enumLabel("in_app", NOTIFICATION_CHANNEL_LABELS)).toBe("In-app");
    expect(enumLabel("email", NOTIFICATION_CHANNEL_LABELS)).toBe("Email");
    expect(enumLabel("hearing_updates")).toBe("Hearing updates");
    expect(enumLabel("tracked_case_changes")).toBe("Tracked case changes");
    expect(enumLabel("compliance_deadlines")).toBe("Compliance deadlines");
    expect(enumLabel("billing_credit_warnings")).toBe("Billing credit warnings");
    expect(enumLabel("connector_failures")).toBe("Connector failures");
    expect(enumLabel("document_processing_failures")).toBe("Document processing failures");
    expect(enumLabel("provider_operation_failures")).toBe("Provider operation failures");
    expect(enumLabel("saml_oidc_scim")).toBe("SAML OIDC SCIM");
    expect(enumLabel("sendgrid_webhook")).toBe("SendGrid webhook");
    expect(enumLabel("supreme_court")).toBe("Supreme Court");
  });
});

describe("label maps cover the values the backend writes", () => {
  it("names every notification delivery state and channel", () => {
    for (const status of [
      "queued", "sent", "delivered", "failed", "retry_scheduled", "blocked",
      "suppressed", "bounced", "cancelled", "dead_letter",
    ]) {
      expect(NOTIFICATION_STATUS_LABELS[status], status).toMatch(/^[A-Z]/);
    }
    expect(NOTIFICATION_CHANNEL_LABELS).toEqual({
      in_app: "In-app",
      email: "Email",
      sms: "SMS",
      whatsapp: "WhatsApp",
    });
  });

  it("names every journal-watch hand-off target and IP cost state", () => {
    expect(Object.keys(IP_HANDOFF_TARGET_LABELS).sort()).toEqual([
      "ip_docket_event", "ip_proceeding", "matter", "matter_deadline", "matter_task",
    ]);
    expect(Object.keys(IP_COST_STATUS_LABELS).sort()).toEqual([
      "estimate", "matched", "mismatch", "missing", "nonbillable", "unlinked",
    ]);
  });
});

describe("sentenceCase (BUG-006)", () => {
  it("converts headings and status strings to smart sentence case while preserving legal acronyms", () => {
    expect(sentenceCase("AI Recommendations")).toBe("AI recommendations");
    expect(sentenceCase("Tasks & Deadlines")).toBe("Tasks & deadlines");
    expect(sentenceCase("Download Translated PDF")).toBe("Download translated PDF");
    expect(sentenceCase("Client KYC and PAN Verification")).toBe("Client KYC and PAN verification");
    expect(sentenceCase("GSTIN and SAC/HSN Details")).toBe("GSTIN and SAC/HSN details");
    expect(sentenceCase("CrPC Section 482 and BNSS")).toBe("CrPC section 482 and BNSS");
    expect(sentenceCase("IPC, CPC, BNS, BNSS, BSA")).toBe("IPC, CPC, BNS, BNSS, BSA");
    expect(sentenceCase("RTI and PIL under FEMA and PMLA")).toBe("RTI and PIL under FEMA and PMLA");
    expect(sentenceCase("OTP and INR Payment")).toBe("OTP and INR payment");
    expect(sentenceCase("on hold")).toBe("On hold");
    expect(sentenceCase("partially paid")).toBe("Partially paid");
    expect(sentenceCase("needs ocr")).toBe("Needs OCR");
  });

  it("preserves Indian court and platform proper nouns", () => {
    expect(sentenceCase("High Court Filing Order")).toBe("High Court filing order");
    expect(sentenceCase("Supreme Court SLP Notice")).toBe("Supreme Court SLP notice");
    expect(sentenceCase("CNR Number Lookup on eCourts")).toBe("CNR number lookup on eCourts");
    expect(sentenceCase("Connect Google Drive to CaseOps")).toBe("Connect Google Drive to CaseOps");
    expect(sentenceCase("Outside Counsel Review")).toBe("Outside Counsel review");
  });
});
