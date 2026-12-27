import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ZodTypeAny } from "zod";

const { apiRequestMock } = vi.hoisted(() => ({
  apiRequestMock: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: apiRequestMock,
}));

vi.mock("./client", () => ({
  apiRequest: apiRequestMock,
}));

import * as commsExt from "./communications-ext";
import * as calendarApi from "./endpoints-calendar";
import * as commsApi from "./endpoints-comms";
import * as intelligenceApi from "./endpoints-intelligence";
import * as schemas from "./schemas";
import * as schemasCalendar from "./schemas-calendar";
import * as schemasComms from "./schemas-comms";
import * as schemasIntel from "./schemas-intelligence";

function zodSample(schema: ZodTypeAny, depth = 0): unknown {
  if (depth > 8) return null;
  const def = (schema as unknown as { def?: Record<string, unknown> }).def;
  if (!def) return {};
  switch (def.type) {
    case "string":
      return "sample";
    case "number":
      return 1;
    case "boolean":
      return true;
    case "null":
      return null;
    case "literal": {
      const vals = def.values as unknown[] | undefined;
      return vals && vals.length > 0 ? vals[0] : def.value;
    }
    case "enum": {
      const entries = def.entries as Record<string, unknown> | undefined;
      return entries ? Object.values(entries)[0] : "sample";
    }
    case "array":
      return [];
    case "record":
      return {};
    case "optional":
    case "nullable":
    case "default":
    case "readonly":
    case "catch":
      return zodSample(def.innerType as ZodTypeAny, depth + 1);
    case "pipe":
      return zodSample((def.in ?? def.out) as ZodTypeAny, depth + 1);
    case "union": {
      const opts = def.options as ZodTypeAny[];
      return opts.length > 0 ? zodSample(opts[0], depth + 1) : null;
    }
    case "object": {
      const shape = (schema as unknown as { shape: Record<string, ZodTypeAny> }).shape;
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(shape)) {
        out[k] = zodSample(v, depth + 1);
      }
      return out;
    }
    default:
      return {};
  }
}

describe("endpoints-calendar.ts complete coverage", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    apiRequestMock.mockResolvedValue({ ok: true });
  });

  it("covers all 45 calendar, mailbox, drive, and sync endpoint helpers", async () => {
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarEventListResponse));
    await calendarApi.fetchCalendarEvents({ from: "2026-12-01", to: "2026-12-31" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarEventListResponse));
    await calendarApi.fetchCalendarEvents({
      from: "2026-12-01",
      to: "2026-12-31",
      kinds: ["hearing"],
      displayTypes: ["court_hearing" as never],
      matterId: "m-1",
      clientQ: "Acme",
      courtQ: "DHC",
      assigneeMembershipId: "mem-1",
      status: "scheduled",
      priority: "high",
      quickView: "today" as never,
      includeCompleted: true,
    });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarSummaryResponse));
    await calendarApi.fetchCalendarSummary({ from: "2026-12-01", to: "2026-12-31" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarConnectionListResponse));
    await calendarApi.listCalendarConnections();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarConnectionStartResponse));
    await calendarApi.startOutlookCalendarConnection();
    apiRequestMock.mockResolvedValueOnce({
      ...(zodSample(schemasCalendar.calendarConnectionStartResponse) as Record<string, unknown>),
      provider: "outlook",
    });
    await expect(calendarApi.startGoogleCalendarConnection()).rejects.toThrow(/Unexpected calendar provider/);
    apiRequestMock.mockResolvedValueOnce({
      ...(zodSample(schemasCalendar.calendarConnectionStartResponse) as Record<string, unknown>),
      provider: "google_calendar",
    });
    await calendarApi.startGoogleCalendarConnection();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarConnectionRecord));
    await calendarApi.revokeCalendarConnection("conn-1");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarEventSyncResponse));
    await calendarApi.syncHearingToOutlook("h-1");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarEventSyncResponse));
    await calendarApi.syncHearingToGoogleCalendar("h-1");

    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.mailboxStatusResponse));
    await calendarApi.fetchGmailMailboxStatus();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.mailboxConnectionStartResponse));
    await calendarApi.startGmailMailboxConnection();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.mailboxConnectionRecord));
    await calendarApi.revokeGmailMailboxConnection("mb-1");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.mailboxImportResponse));
    await calendarApi.importRecentGmailMessages({ limit: 10 });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.mailboxImportResponse));
    await calendarApi.fetchMailboxImports();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.mailboxImportResponse));
    await calendarApi.fetchMailboxImports({
      provider: "gmail",
      matterId: "m-1",
      status: "new",
      q: "order",
      limit: 20,
    });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.mailboxMessageReviewResponse));
    await calendarApi.reviewMailboxImport({ importId: "imp-1", action: "link_metadata", matterId: "m-1" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.mailboxWatchResponse));
    await calendarApi.startGmailWatch();

    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.googleDriveStatusResponse));
    await calendarApi.fetchGoogleDriveStatus();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.googleDriveConnectionStartResponse));
    await calendarApi.startGoogleDriveConnection();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.googleDriveConnectionRecord));
    await calendarApi.revokeGoogleDriveConnection("gd-1");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.googleDriveFileListResponse));
    await calendarApi.listGoogleDriveFiles({ limit: 15 });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.driveSyncControlRecord));
    await calendarApi.fetchGoogleDriveControls();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.driveSyncControlRecord));
    await calendarApi.updateGoogleDriveControls({ allowedFolders: ["/Legal"] });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.driveCandidateSyncResponse));
    await calendarApi.syncGoogleDriveCandidates({ limit: 10 });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.driveCandidateListResponse));
    await calendarApi.fetchDriveCandidates();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.driveCandidateListResponse));
    await calendarApi.fetchDriveCandidates({
      provider: "google_drive",
      matterId: "m-1",
      status: "new",
      q: "Order",
      limit: 20,
    });
    apiRequestMock.mockResolvedValueOnce({
      candidate: zodSample(schemasComms.driveCandidateSyncResponse.shape.candidates.element),
    });
    await calendarApi.reviewDriveCandidate({ candidateId: "c-1", action: "import_file", matterId: "m-1" });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarSyncStatusResponse));
    await calendarApi.fetchCalendarSyncStatus();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarProviderEventCandidateListResponse));
    await calendarApi.fetchCalendarProviderEventCandidates();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarProviderEventCandidateListResponse));
    await calendarApi.fetchCalendarProviderEventCandidates({
      provider: "outlook",
      matterId: "m-1",
      status: "pending",
      limit: 10,
    });
    apiRequestMock.mockResolvedValueOnce({
      candidate: zodSample(schemasCalendar.calendarProviderEventCandidateRecord),
    });
    await calendarApi.reviewCalendarProviderEventCandidate({
      candidateId: "pc-1",
      action: "accept",
      matterId: "m-1",
      forceOverwriteLocked: true,
    });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.outlookBulkSyncResponse));
    await calendarApi.syncOutlookVisibleRange({ from: "2026-12-01", to: "2026-12-31" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemas.outlookBulkSyncResponse));
    await calendarApi.syncGoogleCalendarVisibleRange({ from: "2026-12-01", to: "2026-12-31" });

    await calendarApi.listEmailInvitationCandidates();
    await calendarApi.listEmailInvitationCandidates({ status: "pending" as never, limit: 10 });
    await calendarApi.extractEmailInvitationCandidates({ limit: 10 });
    await calendarApi.reviewEmailInvitationCandidate({ candidateId: "ic-1", action: "approve" });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarEventDetailResponse));
    await calendarApi.fetchCalendarEventDetail("ev-1");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarEventDetailResponse));
    await calendarApi.updateCalendarEvent({ eventId: "ev-1", occurs_on: "2026-12-20" });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarDateSuggestionListResponse));
    await calendarApi.listCalendarDateSuggestions();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarDateSuggestionListResponse));
    await calendarApi.listCalendarDateSuggestions({
      sourceKind: "court_order" as never,
      matterId: "m-1",
      status: "all",
      limit: 10,
    });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarDateSuggestionExtractResponse));
    await calendarApi.extractCalendarDateSuggestions({ matterId: "m-1", limit: 10 });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarDateSuggestionReviewResponse));
    await calendarApi.reviewCalendarDateSuggestion({ suggestionId: "ds-1", action: "confirm" });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarDailyBriefingResponse));
    await calendarApi.fetchCalendarDailyBriefing();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarDailyBriefingResponse));
    await calendarApi.fetchCalendarDailyBriefing({ date: "2026-12-19" });

    apiRequestMock.mockResolvedValueOnce({
      ...(zodSample(schemasCalendar.calendarAvailabilityResponse) as Record<string, unknown>),
      duration_minutes: 60,
    });
    await calendarApi.fetchCalendarAvailability({
      date: "2026-12-19",
      durationMinutes: 60,
      assigneeMembershipId: "mem-1",
      hoursMode: "business",
    });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarSyncPreviewResponse));
    await calendarApi.previewCalendarSync({ provider: "google_calendar", from: "2026-12-01", to: "2026-12-31" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarEventSyncResponse));
    await calendarApi.deleteHearingFromGoogleCalendar("h-1");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarEventSyncResponse));
    await calendarApi.syncTaskToOutlook("t-1");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarEventSyncResponse));
    await calendarApi.syncDeadlineToOutlook("dl-1");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarEventSyncResponse));
    await calendarApi.syncTaskToGoogleCalendar("t-1");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasCalendar.calendarEventSyncResponse));
    await calendarApi.syncDeadlineToGoogleCalendar("dl-1");
  });
});

describe("endpoints-comms, communications-ext, and endpoints-intelligence complete coverage", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    apiRequestMock.mockResolvedValue({ ok: true });
  });

  it("covers all endpoints-comms.ts and communications-ext.ts functions", async () => {
    await commsApi.listAdminNotifications();
    await commsApi.listAdminNotifications({ status: "failed", limit: 10 });
    await commsApi.testCurrentUserNotification();
    await commsApi.previewNotificationRecovery("int-1");
    await commsApi.recoverNotificationIntent({ intentId: "int-1", recoveryAction: "retry" });
    await commsApi.recoverEmailSuppression({ suppressionId: "sup-1", recoveryAction: "clear" });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.inboundEmailAliasListResponse));
    await commsApi.fetchInboundEmailAliases();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.inboundEmailAliasRecord));
    await commsApi.createInboundEmailAlias({ matterId: "m-1", status: "enabled" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.inboundEmailAliasRecord));
    await commsApi.updateInboundEmailAlias({ aliasId: "al-1", status: "disabled" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.inboundEmailEventListResponse));
    await commsApi.fetchInboundEmailEvents();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.inboundEmailEventListResponse));
    await commsApi.fetchInboundEmailEvents({ status: "new", matterId: "m-1", limit: 20 });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.notificationPreferenceResponse));
    await commsApi.fetchNotificationPreferences();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.notificationPreferenceResponse));
    await commsApi.updateUserNotificationPreferences({ digestFrequency: "daily" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.notificationPreferenceResponse));
    await commsApi.fetchTenantNotificationPreferences();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.notificationPreferenceResponse));
    await commsApi.updateTenantNotificationPreferences({ digestFrequency: "immediate" });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.phoneContactStatusResponse));
    await commsApi.fetchPhoneContact();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.phoneContactStatusResponse));
    await commsApi.startPhoneVerification({ phoneNumber: "+919876543210", channel: "sms" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.phoneContactStatusResponse));
    await commsApi.confirmPhoneVerification("123456");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.phoneContactStatusResponse));
    await commsApi.setPhoneConsent({ channel: "sms", optedIn: true, consentTextVersion: "v1" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.phoneContactStatusResponse));
    await commsApi.removePhoneContact();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.phoneTestMessageResponse));
    await commsApi.sendPhoneTestMessage({ channel: "whatsapp", template: "alert" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.phoneChannelAdminResponse));
    await commsApi.fetchAdminPhoneChannels();

    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.notificationRuleListResponse));
    await commsApi.listNotificationRules();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.notificationRuleRecord));
    await commsApi.createNotificationRule({
      scope_type: "company",
      event_type: "hearing_upcoming",
      channels: ["in_app", "email"],
    });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.notificationRuleRecord));
    await commsApi.updateNotificationRule("r-1", { enabled: false });
    await commsApi.deleteNotificationRule("r-1");

    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.communicationListResponse));
    await commsApi.fetchMatterCommunications("m-1");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.communicationTimelineResponse));
    await commsApi.fetchMatterCommunicationTimeline({ matterId: "m-1", filter: "all" as never });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.communicationRecord));
    await commsApi.createMatterCommunication({ matterId: "m-1", channel: "email", body: "Sent update" });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.emailTemplateListResponse));
    await commsApi.listEmailTemplates();
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.emailTemplateListResponse));
    await commsApi.listEmailTemplates(true);
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.emailTemplateRecord));
    await commsApi.createEmailTemplate({
      name: "Hearing Notice",
      kind: "hearing",
      subject_template: "Hearing {{date}}",
      body_template: "Listed on {{date}}",
    });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.emailTemplateRecord));
    await commsApi.updateEmailTemplate({
      templateId: "tpl-1",
      expected_updated_at: "2026-12-01T00:00:00Z",
      name: "Updated Notice",
    });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.emailTemplateRecord));
    await commsApi.archiveEmailTemplate("tpl-1");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.emailRenderResponse));
    await commsApi.renderEmailTemplate({ templateId: "tpl-1", variables: { date: "19-12-2026" } });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.communicationRecord));
    await commsApi.sendMatterEmail({
      matterId: "m-1",
      templateId: "tpl-1",
      recipient_email: "c@acme.in",
      variables: { date: "19-12-2026" },
      preview_token: "preview-tok-1",
    });

    // communications-ext.ts
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasComms.communicationRecord));
    await commsExt.updateMatterCommunication({
      matterId: "m-1",
      communicationId: "c-1",
      subject: "Revised",
      body: "Updated text",
    });
    await commsExt.deleteMatterCommunication({ matterId: "m-1", communicationId: "c-1" });
    apiRequestMock.mockResolvedValueOnce({
      attachment_id: "att-1",
      filename: "order.pdf",
      content_type: "application/pdf",
      size_bytes: 1024,
    });
    await commsExt.uploadComposeEmailAttachment({
      matterId: "m-1",
      file: new File(["pdf"], "order.pdf", { type: "application/pdf" }),
    });
    apiRequestMock.mockResolvedValueOnce([zodSample(schemasComms.communicationRecord)]);
    await commsExt.fetchMatterCommunicationsRecords("m-1");
    apiRequestMock.mockResolvedValueOnce({ attachments: [] });
    await commsExt.fetchMatterAttachmentsForEmail("m-1");
  });

  it("covers all 28 functions in endpoints-intelligence.ts", async () => {
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.matterFileQAResponse));
    await intelligenceApi.askMatterFileQuestion({ matterId: "m-1", question: "When was notice served?" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.matterFileQAHistoryResponse));
    await intelligenceApi.fetchMatterFileQAHistory({ matterId: "m-1" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.matterFileQAExportNoteResponse));
    await intelligenceApi.exportMatterFileQANote({ matterId: "m-1", entryId: "e-1" });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.proceedingIntelligenceResponse));
    await intelligenceApi.fetchProceedingIntelligence({ matterId: "m-1" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.litigationIntelligenceReviewResponse));
    await intelligenceApi.fetchLitigationIntelligenceReview({ matterId: "m-1" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.litigationIntelligenceReviewMutationResponse));
    await intelligenceApi.mutateLitigationIntelligenceReviewItem({
      matterId: "m-1",
      itemId: "it-1",
      itemType: "issue" as never,
      action: "confirm" as never,
    });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.legalKnowledgeGraphResponse));
    await intelligenceApi.fetchLegalKnowledgeGraph({ matterId: "m-1" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.legalKnowledgeGraphResponse));
    await intelligenceApi.materializeLegalKnowledgeGraph({ matterId: "m-1" });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.affidavitIntelligenceResponse));
    await intelligenceApi.fetchAffidavitIntelligence({ matterId: "m-1" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.affidavitIntelligenceResponse));
    await intelligenceApi.analyzeAffidavitIntelligence({ matterId: "m-1", attachmentId: "att-1" });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.mockHearingListResponse));
    await intelligenceApi.fetchMockHearings({ matterId: "m-1" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.mockHearingReadinessResponse));
    await intelligenceApi.fetchMockHearingReadiness({ matterId: "m-1" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.mockHearingSession));
    await intelligenceApi.startMockHearing({ matterId: "m-1" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.mockHearingSession));
    await intelligenceApi.submitMockHearingResponse({
      matterId: "m-1",
      sessionId: "s-1",
      responseText: "My Lord...",
    });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.mockHearingSession));
    await intelligenceApi.completeMockHearing({ matterId: "m-1", sessionId: "s-1" });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.hearingCoachStatusResponse));
    await intelligenceApi.fetchHearingCoach({ matterId: "m-1" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.hearingCoachReportResponse));
    await intelligenceApi.generateHearingCoach({ matterId: "m-1", sessionId: "s-1", acknowledged: true });

    await intelligenceApi.fetchBenchStrategyContext("m-1");
    await intelligenceApi.fetchBenchStrategy("m-1");
    await intelligenceApi.fetchBenchStrategy("m-1", { authorityLimit: 10, statuteLimit: 5 });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.predictiveIntelligenceResponse));
    await intelligenceApi.fetchPredictiveIntelligence("m-1");
    await intelligenceApi.fetchAppealStrength("m-1");
    await intelligenceApi.fetchAppealStrength("m-1", "dr-1");

    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.recommendationList));
    await intelligenceApi.listRecommendations("m-1");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.recommendation));
    await intelligenceApi.generateRecommendation({ matterId: "m-1", type: "next_steps" as never });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.recommendation));
    await intelligenceApi.recordRecommendationDecision({
      recommendationId: "rec-1",
      decision: "accept" as never,
    });

    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.matterStrategyEntryList));
    await intelligenceApi.listStrategyEntries("m-1");
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.matterStrategyEntry));
    await intelligenceApi.createStrategyEntry({
      matterId: "m-1",
      entry: { entry_type: "argument", title: "Limitation bar", summary: "Time barred" } as never,
    });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIntel.matterStrategyEntry));
    await intelligenceApi.updateStrategyEntry({
      matterId: "m-1",
      entryId: "se-1",
      entry: { title: "Updated" } as never,
    });
    await intelligenceApi.deleteStrategyEntry({ matterId: "m-1", entryId: "se-1" });

    expect(schemas.matter).toBeDefined();
  });
});
