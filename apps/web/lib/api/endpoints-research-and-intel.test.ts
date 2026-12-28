import { beforeEach, describe, expect, it, vi } from "vitest";

const { apiRequestMock } = vi.hoisted(() => ({
  apiRequestMock: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: apiRequestMock,
}));

vi.mock("./client", () => ({
  apiRequest: apiRequestMock,
}));

import {
  corpusLanguageLabel,
  fetchAuthorityTreatmentSummary,
} from "./citation-treatments";
import {
  analyzeOpposingBrief,
  extractOpposingBriefFile,
  fetchStatuteCrosswalk,
  fetchStatuteSectionCrosswalk,
} from "./endpoints-brief-and-crosswalk";
import {
  createAuthorityAnnotation,
  createAuthorityResearchReport,
  createBenchAlias,
  createCaseTrackingBookmark,
  createJudgeAlias,
  createJudgmentAlertRule,
  createLegalUpdateWatchlist,
  decideStatuteSourceVersion,
  fetchAuthorityCorpusCoverage,
  fetchAuthorityCorpusStats,
  fetchAuthorityDocumentView,
  fetchAuthorityResearchReports,
  fetchCaseTrackingStatus,
  fetchCaseTrackingSupportMatrix,
  fetchCourtProfile,
  fetchIndianKanoonReadiness,
  fetchJudgeAuthorities,
  fetchJudgeProfile,
  fetchJudgmentAlertDigestPreview,
  fetchLegalUpdateDigestPreview,
  fetchSavedAuthorityAnnotations,
  fetchStatute,
  fetchStatuteAmendmentHistory,
  fetchStatuteSection,
  listCaseTrackingBookmarks,
  listCaseTrackingUpdates,
  listCourts,
  listCuratorBenches,
  listCuratorJudges,
  listJudgeAliases,
  listJudgeMappingReviews,
  listJudgmentAlertRules,
  listJudgmentAlerts,
  listLegalUpdateSourceRecords,
  listLegalUpdateWatchlists,
  listLegalUpdates,
  listStatuteSections,
  listStatuteSourceVersions,
  listStatutes,
  mergeJudgeIdentities,
  proposeStatuteSourceVersion,
  refreshCaseTrackingBookmark,
  reprocessJudgeAuthority,
  resolveJudgeMappingReview,
  runJudgmentAlertRule,
  runLegalUpdateSourceSync,
  runLegalUpdateWatchlist,
  searchAuthorities,
  searchIndianKanoon,
  searchTrackedCases,
  updateCaseTrackingBookmark,
  updateJudgmentAlert,
  updateJudgmentAlertRule,
  updateLegalUpdate,
  updateLegalUpdateWatchlist,
} from "./endpoints-research";
import { askProductGuide, searchProductGuide } from "./product-guide";
import {
  createResearchAnswer,
  fetchResearchAnswer,
  listResearchAnswers,
  polishResearchText,
  researchAnswerPending,
  saveResearchAnswerToMatter,
} from "./research-answers";
import {
  extractAuthorityEditorialMetadata,
  fetchAuthorityEditorialMetadata,
  fetchCircularSupersessionChain,
  fetchCounselFirmAnalytics,
  fetchJudgeContextAnalytics,
  fetchMotionVehicleAnalytics,
  fetchStatutePointInTime,
  listRegulatoryCirculars,
  listTribunalRegistry,
  parseTribunalOrder,
  resolveCitationAlias,
  syncAuthorityCitationAliases,
} from "./research-intel";

describe("endpoints-research.ts complete coverage", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    apiRequestMock.mockResolvedValue({ ok: true });
  });

  it("covers courts, judges, statutes, verification, and legal updates endpoints", async () => {
    await listCourts();
    await listCourts({ forumLevel: "high_court" });
    await fetchCourtProfile("ct-1");
    await fetchAuthorityDocumentView("auth/1");
    await fetchJudgeProfile("j-1");
    await fetchJudgeAuthorities("j-1");
    await fetchJudgeAuthorities("j-1", {
      cursor: "c1",
      limit: 20,
      yearFrom: 2020,
      yearTo: 2026,
      mappingConfidence: "high",
    });

    await listStatutes();
    await fetchStatute("st-1");
    await listStatuteSections("st-1");
    await fetchStatuteSection("st-1", "420/A");
    await listStatuteSourceVersions("sec/1");
    await proposeStatuteSourceVersion({
      sectionId: "sec/1",
      expected_source_version: 1,
      candidate_text: "Text",
      source_url: "https://www.indiacode.gov.in/s",
      source_publisher: "India Code",
      issuing_body: "Parliament",
      source_status: "official",
      exact_source_version: "2026",
      retrieved_at: "2026-12-01T00:00:00Z",
    });
    await decideStatuteSourceVersion({
      proposalId: "prop/1",
      expected_source_version: 1,
      decision: "approve",
      reason: "Verified",
    });

    await listLegalUpdateWatchlists();
    await createLegalUpdateWatchlist({ name: "IBC Watch" });
    await updateLegalUpdateWatchlist("wl/1", { is_archived: true });
    await runLegalUpdateWatchlist({ watchlistId: "wl/1" });
    await runLegalUpdateWatchlist({ watchlistId: "wl/1", previewOnly: true, limit: 5 });
    await listLegalUpdates();
    await listLegalUpdates({ includeDismissed: true, limit: 25 });
    await updateLegalUpdate("upd/1", "read");
    await fetchLegalUpdateDigestPreview();
    await listLegalUpdateSourceRecords();
    await listLegalUpdateSourceRecords({
      sourceKey: "prs",
      updateType: "amendment",
      statuteId: "st-1",
      summaryStatus: "completed",
      sinceDate: "2026-01-01",
      untilDate: "2026-12-31",
      limit: 10,
    });
    await runLegalUpdateSourceSync();
    await runLegalUpdateSourceSync({ sourceKey: "egazette", limit: 15 });
    await fetchStatuteAmendmentHistory("st/1");

    expect(apiRequestMock).toHaveBeenCalledTimes(28);
  });

  it("covers case tracking, judge mapping curation, authority search, Indian Kanoon, alerts, and annotations", async () => {
    await fetchCaseTrackingStatus();
    apiRequestMock.mockResolvedValueOnce({ rows: [] });
    expect(await fetchCaseTrackingSupportMatrix()).toEqual({ rows: [] });
    await searchTrackedCases({ cnr_number: "DLHC010012342026" });
    await createCaseTrackingBookmark({ case_title: "A v B" });
    await listCaseTrackingBookmarks();
    await listCaseTrackingBookmarks({ q: "Apex", limit: 20, cursor: "c2", include_total: true });
    await updateCaseTrackingBookmark("bm/1", { notification_enabled: false });
    await refreshCaseTrackingBookmark("bm/1");
    await listCaseTrackingUpdates("bm/1");

    await listJudgeAliases();
    await listJudgeMappingReviews();
    await listCuratorJudges();
    await listCuratorJudges({ courtId: "c1", q: "Khanna", limit: 10 });
    await listCuratorBenches();
    await listCuratorBenches({ courtId: "c1", q: "DB", limit: 10 });
    await resolveJudgeMappingReview("rev/1", {
      judge_id: "j-1",
      expected_record_version: 1,
      note: "Exact match",
    });
    await createJudgeAlias("j/1", { alias_text: "J. Khanna", source: "manual_curator" });
    await createBenchAlias("b/1", { alias_text: "Court 1", source: "official_court" });
    await mergeJudgeIdentities("j/src", {
      destination_judge_id: "j-dst",
      expected_source_version: 1,
      expected_destination_version: 2,
      reason: "Duplicate profile",
    });
    await reprocessJudgeAuthority("auth/1");

    await searchAuthorities({ query: "arbitration" });
    await searchAuthorities({
      query: "arbitration",
      mode: "contextual",
      limit: 5,
      offset: 10,
      language: "hin",
      includeShort: true,
      forumLevel: "supreme_court",
      courtName: "Supreme Court of India",
      documentType: "judgment",
      actSection: " Section 34 ",
    });
    await fetchIndianKanoonReadiness();
    await searchIndianKanoon({ query: "bail" });
    await searchIndianKanoon({ query: "bail", pageNumber: 2, maxResults: 5 });
    await createAuthorityResearchReport({
      name: "Bail Research",
      query: "bail",
      mode: "keyword",
      resultIds: ["a1"],
      criteria: { forum: "sc" },
    });
    await fetchAuthorityResearchReports();
    await fetchAuthorityCorpusStats();
    await fetchAuthorityCorpusCoverage();
    await createAuthorityAnnotation({ authorityId: "a1", kind: "note", title: "Key para" });

    await listJudgmentAlertRules();
    await createJudgmentAlertRule({ name: "IBC Alerts" });
    await updateJudgmentAlertRule("r1", { is_archived: true });
    await runJudgmentAlertRule({ ruleId: "r1" });
    await runJudgmentAlertRule({ ruleId: "r1", previewOnly: true, limit: 5 });
    await listJudgmentAlerts();
    await listJudgmentAlerts({ includeDismissed: true, limit: 10 });
    await updateJudgmentAlert({ alertId: "al-1", action: "dismiss" });
    await fetchJudgmentAlertDigestPreview();
    await fetchJudgmentAlertDigestPreview({ limit: 5 });
    await fetchSavedAuthorityAnnotations();
    await fetchSavedAuthorityAnnotations({ includeArchived: true, limit: 15 });

    expect(apiRequestMock).toHaveBeenCalledTimes(42);
  });
});

describe("research-intel, research-answers, citation-treatments, and brief-and-crosswalk clients", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    apiRequestMock.mockResolvedValue({ ok: true });
  });

  it("covers all research-intel.ts functions with empty and populated filters", async () => {
    await resolveCitationAlias("2023 INSC 100");
    await syncAuthorityCitationAliases("auth/1");
    await fetchAuthorityEditorialMetadata("auth/1");
    await extractAuthorityEditorialMetadata("auth/1");
    await listTribunalRegistry();
    await parseTribunalOrder({ order_text: "NCLT Mumbai order" });
    await fetchStatutePointInTime({ statuteId: "st/1" });
    await fetchStatutePointInTime({
      statuteId: "st/1",
      asOfDate: "2025-01-01",
      compareToDate: "2026-01-01",
      sectionNumber: "7",
    });
    await listRegulatoryCirculars();
    await listRegulatoryCirculars({ regulatorCode: "RBI", query: "kyc", legalStatus: "in_force" });
    await fetchCircularSupersessionChain("circ/1");
    await fetchJudgeContextAnalytics();
    await fetchJudgeContextAnalytics({ judgeName: "Khanna", courtName: "Supreme Court" });
    await fetchCounselFirmAnalytics();
    await fetchCounselFirmAnalytics({ query: "Khaitan", courtName: "Delhi HC" });
    await fetchMotionVehicleAnalytics();
    await fetchMotionVehicleAnalytics({ courtName: "Delhi HC", motionCode: "s34" });

    expect(apiRequestMock).toHaveBeenCalledTimes(17);
  });

  it("covers research-answers.ts, citation-treatments.ts, and endpoints-brief-and-crosswalk.ts", async () => {
    expect(researchAnswerPending(undefined)).toBe(false);
    expect(researchAnswerPending({ status: "queued" } as never)).toBe(true);
    expect(researchAnswerPending({ status: "running" } as never)).toBe(true);
    expect(researchAnswerPending({ status: "completed" } as never)).toBe(false);

    await createResearchAnswer({ query: "Section 138 limitation" });
    await fetchResearchAnswer("ans/1");
    await listResearchAnswers();
    await listResearchAnswers({ matterId: "m/1" });
    await saveResearchAnswerToMatter("ans/1", "m-1");
    await polishResearchText({ text: "pls chek sec 138", contextLabel: "Research question" });
    await askProductGuide("How do I create a matter?", { clientVersion: "2026-12-28" });
    await searchProductGuide("create matter", { clientVersion: "2026-12-28" });

    await fetchAuthorityTreatmentSummary("auth/1");
    expect(corpusLanguageLabel("hin")).toBe("Hindi");
    expect(corpusLanguageLabel("  EN ")).toBe("English");
    expect(corpusLanguageLabel("unknown_lang")).toBe("unknown_lang");

    await fetchStatuteCrosswalk();
    await fetchStatuteCrosswalk({ codePair: "all", q: "   " });
    await fetchStatuteCrosswalk({ codePair: "ipc_bns", q: "murder", limit: 20, offset: 5 });
    await fetchStatuteSectionCrosswalk("st/1", "302");
    await analyzeOpposingBrief({ brief_text: "Text" } as never);
    const briefFile = new File(["brief"], "brief.pdf", { type: "application/pdf" });
    await extractOpposingBriefFile(briefFile);

    expect(apiRequestMock).toHaveBeenCalledTimes(15);
  });
});
