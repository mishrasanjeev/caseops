import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ZodTypeAny } from "zod";

const { apiRequestMock, apiDownloadRequestMock, downloadApiFileMock } = vi.hoisted(() => ({
  apiRequestMock: vi.fn(),
  apiDownloadRequestMock: vi.fn(),
  downloadApiFileMock: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: apiRequestMock,
  apiDownloadRequest: apiDownloadRequestMock,
}));

vi.mock("./client", () => ({
  apiRequest: apiRequestMock,
  apiDownloadRequest: apiDownloadRequestMock,
}));

vi.mock("./endpoints-shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./endpoints-shared")>();
  return {
    ...actual,
    downloadApiFile: downloadApiFileMock,
  };
});

import * as accessReviews from "./access-reviews";
import * as ipPortfolio from "./endpoints-ip-portfolio";
import * as ipProsecution from "./endpoints-ip-prosecution";
import * as patentProceedings from "./ip-patent-proceedings";
import * as patentProsecution from "./ip-patent-prosecution";
import * as specialistWorkflows from "./ip-specialist-workflows";
import * as schemasDrafting from "./schemas-drafting";
import * as schemasIp from "./schemas-ip";

const UUID = "00000000-0000-4000-8000-000000000001";
const SHA = "a".repeat(64);
const DATE = "2026-12-19";
const DATETIME = "2026-12-19T12:00:00Z";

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

describe("endpoints-ip-prosecution.ts complete coverage", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    apiDownloadRequestMock.mockReset();
    downloadApiFileMock.mockReset();
    apiRequestMock.mockResolvedValue({ ok: true });
    downloadApiFileMock.mockResolvedValue(undefined);
    apiDownloadRequestMock.mockResolvedValue({ blob: new Blob(["ok"]), headers: new Headers() });
  });

  it("covers all 103 IP prosecution, deadlines, oppositions, incidents, access, and governance helpers", async () => {
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIp.ipPleadingTemplateList));
    await ipProsecution.listIpPleadingTemplates({ docketId: "d-1", proceedingId: "p-1" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasDrafting.draftList));
    await ipProsecution.listIpPleadingDrafts({ docketId: "d-1", proceedingId: "p-1" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasDrafting.draft));
    await ipProsecution.getIpPleadingDraft({ docketId: "d-1", proceedingId: "p-1", draftId: "dr-1" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasDrafting.draft));
    await ipProsecution.createIpPleadingDraft({ docketId: "d-1", proceedingId: "p-1", title: "Counter", templateKey: "tm_counter" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasDrafting.draft));
    await ipProsecution.generateIpPleadingDraft({ docketId: "d-1", proceedingId: "p-1", draftId: "dr-1" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasDrafting.draft));
    await ipProsecution.saveIpPleadingDraft({ docketId: "d-1", proceedingId: "p-1", draftId: "dr-1", body: "Body" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasDrafting.draft));
    await ipProsecution.updateIpPleadingDraftTitle({ docketId: "d-1", proceedingId: "p-1", draftId: "dr-1", title: "Amended Counter" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasDrafting.draft));
    await ipProsecution.transitionIpPleadingDraft({ docketId: "d-1", proceedingId: "p-1", draftId: "dr-1", action: "submit" });
    await ipProsecution.downloadIpPleadingDraft({ docketId: "d-1", proceedingId: "p-1", draftId: "dr-1" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasIp.ipDraftValidationReport));
    await ipProsecution.validateIpPleadingDraft({ docketId: "d-1", proceedingId: "p-1", draftId: "dr-1", versionId: "v-1" });
    await ipProsecution.compareIpPleadingDraftRevisions({ docketId: "d-1", proceedingId: "p-1", draftId: "dr-1", prevRevision: 1, nextRevision: 2 });
    await ipProsecution.downloadIpPleadingFilingBundle({ docketId: "d-1", proceedingId: "p-1", draftId: "dr-1" });
    apiRequestMock.mockResolvedValueOnce(zodSample(schemasDrafting.draft));
    await ipProsecution.transitionIpPleadingLifecycle({ docketId: "d-1", proceedingId: "p-1", draftId: "dr-1", action: "file", reference: "FIL-1" } as never);

    await ipProsecution.fetchIpSharedHearings("d-1");
    await ipProsecution.createIpSharedHearing({ docketId: "d-1", hearingOn: DATE, timeStatus: "exact", hearingTime: "10:30" } as never);
    await ipProsecution.updateIpSharedHearing({ docketId: "d-1", hearingId: "h-1", hearingOn: DATE } as never);
    await ipProsecution.fetchIpDeadlineWorkspace("d-1");
    await ipProsecution.proposeIpWorkingCalendar({ key: "in", name: "IN", jurisdiction: "IN", office: "TMR", timezone: "Asia/Kolkata", holidays: [], sourceReference: "ref" } as never);
    await ipProsecution.activateIpWorkingCalendar({ calendarVersionId: "cv-1", reason: "OK", conflictReviewed: true });
    await ipProsecution.withdrawIpWorkingCalendar({ calendarVersionId: "cv-1", reason: "Superseded" });
    await ipProsecution.proposeIpDeadlineRule({ key: "r1", jurisdiction: "IN", office: "TMR", rightKind: "trademark" } as never);
    await ipProsecution.fetchIpDeadlineRuleImpact("rv-1");
    await ipProsecution.activateIpDeadlineRule({ ruleVersionId: "rv-1", reviewerMembershipId: "m-1", impactAcknowledged: true, impactReason: "OK" } as never);
    await ipProsecution.fetchIpRulePolicies();
    await ipProsecution.selectIpRulePolicy({ ruleVersionId: "rv-1", expectedPolicyVersion: 1, autoConfirmEligible: true });
    await ipProsecution.transitionIpDeadlineRule({ ruleVersionId: "rv-1", impactToken: "t-1", reason: "Fix", emergencyDisable: false });
    await ipProsecution.proposeIpLegalDeadline({ docketId: "d-1", title: "Reply", ruleVersionId: "rv-1", calendarVersionId: "cv-1", baseDate: DATE } as never);
    await ipProsecution.fetchIpDeadlineImpact("dl-1");
    await ipProsecution.fetchIpDeadlineDependencies("dl-1");
    await ipProsecution.confirmIpLegalDeadline({ deadlineId: "dl-1", expectedVersion: 1, responsibilities: [], internalTargetOn: DATE } as never);
    await ipProsecution.overrideIpLegalDeadline({ deadlineId: "dl-1", expectedVersion: 1, newResultOn: DATE, reason: "Order", evidenceReference: "e-1" } as never);
    await ipProsecution.recalculateIpLegalDeadline({ deadlineId: "dl-1", expectedVersion: 1, baseDate: DATE, certainty: "certain" } as never);
    await ipProsecution.completeIpLegalDeadline({ deadlineId: "dl-1", expectedVersion: 1, evidenceReference: "e-1", attestation: "Filed" });

    await ipProsecution.fetchIpCoreRecords("d-1");
    await ipProsecution.createIpOppositionProceeding({ docketId: "d-1", applicationId: "a-1", side: "applicant", office: "TMR", jurisdiction: "IN" } as never);
    await ipProsecution.fetchIpOppositionWorkspace({ docketId: "d-1", proceedingId: "p-1" });
    await ipProsecution.createIpPostRegistrationProceeding({ docketId: "d-1", applicationId: "a-1", proceedingKind: "rectification" as never, side: "claimant", office: "TMR", jurisdiction: "IN" } as never);
    await ipProsecution.fetchIpPostRegistrationWorkspace({ docketId: "d-1", proceedingId: "p-1" });
    await ipProsecution.saveIpPostRegistrationWorkspace({ docketId: "d-1", proceedingId: "p-1", lifecycleVersion: 1, proceedingVersion: 1 } as never);
    await ipProsecution.recordIpPostRegistrationAction({ docketId: "d-1", proceedingId: "p-1", lifecycleVersion: 1, proceedingVersion: 1, actionKind: "order" as never } as never);
    await ipProsecution.fetchIpOppositionApplicantWorkflow({ docketId: "d-1", proceedingId: "p-1" });
    await ipProsecution.fetchIpOppositionOpponentWorkflow({ docketId: "d-1", proceedingId: "p-1" });
    await ipProsecution.fetchIpOppositionSharedWorkflow({ docketId: "d-1", proceedingId: "p-1" });
    await ipProsecution.recordIpOppositionSharedAction({ docketId: "d-1", proceedingId: "p-1", lifecycleVersion: 1, proceedingVersion: 1, responsibleMembershipId: "m-1" } as never);
    await ipProsecution.createIpOppositionIdentifier({ docketId: "d-1", proceedingId: "p-1", rawValue: "OPP-1", office: "TMR", jurisdiction: "IN", source: "official" } as never);
    await ipProsecution.proposeIpOppositionApplicantDeadline({ docketId: "d-1", proceedingId: "p-1", workflowStage: "counterstatement_due" } as never);
    await ipProsecution.recordIpOppositionApplicantAction({ docketId: "d-1", proceedingId: "p-1", lifecycleVersion: 1, proceedingVersion: 1, responsibleMembershipId: "m-1" } as never);
    await ipProsecution.proposeIpOppositionOpponentDeadline({ docketId: "d-1", proceedingId: "p-1", workflowStage: "notice_filing_due" } as never);
    await ipProsecution.recordIpOppositionOpponentAction({ docketId: "d-1", proceedingId: "p-1", lifecycleVersion: 1, proceedingVersion: 1, responsibleMembershipId: "m-1" } as never);
    await ipProsecution.saveIpOppositionWorkspace({ docketId: "d-1", proceedingId: "p-1", lifecycleVersion: 1, proceedingVersion: 1 } as never);
    await ipProsecution.transitionIpOppositionStage({ docketId: "d-1", proceedingId: "p-1", lifecycleVersion: 1, proceedingVersion: 1, toStage: "hearing" } as never);

    apiRequestMock.mockResolvedValueOnce({
      ...(zodSample(schemasIp.ipNiceClassCatalogue) as Record<string, unknown>),
      classes: Array.from({ length: 45 }, (_, idx) => ({
        ...(zodSample(schemasIp.ipNiceClassCatalogue.shape.classes.element) as Record<string, unknown>),
        number: idx + 1,
      })),
    });
    await ipProsecution.fetchIpNiceClasses("12");
    await ipProsecution.createManualTrademarkApplication({ title: "TM", restricted: false, assetTitle: "TM", jurisdiction: "IN", office: "TMR", classes: [{ classNumber: 9, specification: "Software" }] } as never);
    await ipProsecution.previewIpIdentifierDuplicates("d-1", "id-1");
    await ipProsecution.resolveIpIdentifierDuplicate({ docketId: "d-1", identifierId: "id-1", decision: "distinct", decisionToken: "t-1", reason: "Different class" } as never);
    await ipProsecution.correctIpIdentifier({ docketId: "d-1", identifier: { id: "id-1", version: 1 } as never, rawValue: "12345", reason: "Typo", effectiveFrom: DATE });
    await ipProsecution.updateTrademarkApplicationPhase({ applicationId: "a-1", expectedVersion: 1, filingPhase: "filed" } as never);
    await ipProsecution.fetchIpFilingTransactions("a-1");
    await ipProsecution.recordIpFilingPreparation({ applicationId: "a-1", transactionKind: "prepare" as never } as never);
    await ipProsecution.recordIpFilingConfirmation({ applicationId: "a-1", transactionKind: "confirm" as never, authorizedConfirmation: "OK" } as never);
    await ipProsecution.correctIpFilingTransaction({ applicationId: "a-1", transactionId: "tx-1", lifecycleVersion: 1, applicationVersion: 1 } as never);
    await ipProsecution.fetchIpProsecutionWorkspace("d-1");
    await ipProsecution.previewIpDocketEvent("d-1", { event_kind: "exam_report" } as never);
    await ipProsecution.appendIpDocketEvent("d-1", { event_kind: "exam_report" } as never);
    await ipProsecution.previewIpDocketLifecycle("d-1", { to_status: "registered" } as never);
    await ipProsecution.transitionIpDocketLifecycle("d-1", { to_status: "registered" } as never);
    await ipProsecution.createIpDocket({ title: "Apex", markText: "APEX" } as never);

    await ipProsecution.createIpDeadlineIncident({ docketId: "d-1", severity: "high", summary: "Missed", defectScope: "record_specific" } as never);
    await ipProsecution.recordIpDeadlineIncidentAction({ docketId: "d-1", incidentId: "inc-1", actionType: "containment" } as never);
    await ipProsecution.recordIpDeadlineIncidentImpact({ docketId: "d-1", incidentId: "inc-1", recordType: "deadline", recordReference: "dl-1", relationship: "direct", assessment: "none" } as never);
    await ipProsecution.decideIpDeadlineIncidentNotification({ docketId: "d-1", incidentId: "inc-1", recipientType: "client" } as never);
    await ipProsecution.resolveIpDeadlineIncident({ docketId: "d-1", incidentId: "inc-1", outcome: "verified", correctiveAction: "Fixed", rootCause: "Holiday" } as never);
    await ipProsecution.releaseIpIncidentKillSwitch({ docketId: "d-1", incidentId: "inc-1", featureId: "f-1", expectedVersion: 1, releaseReason: "Verified" } as never);
    await ipProsecution.fetchIpAccessPanel("d-1");
    await ipProsecution.previewIpAccessChange("d-1", { action: "grant" } as never);
    await ipProsecution.applyIpAccessChange("d-1", { action: "grant" } as never, "pt-1");
    await ipProsecution.addIpTitleInterest("d-1", { interestType: "ownership", partyName: "Apex" } as never);
    await ipProsecution.addIpCostItem("d-1", { category: "official_fee", description: "Filing" } as never);
    await ipProsecution.correctIpCostItem("d-1", "c-1", { action: "void", reason: "Dup", correctionEvidenceReference: "e-1" } as never);
    await ipProsecution.discoverIpEvidence("d-1");
    await ipProsecution.reviewIpEvidenceCandidate({ docketId: "d-1", candidate: { id: "ec-1", kind: "order" } as never, action: "accept" });
    await ipProsecution.fetchIpDailyDocket();
    await ipProsecution.fetchIpDailyDocket({ team: "t-1", staleSources: ["tmr"] });
    await ipProsecution.fetchIpReportFoundation();
    await ipProsecution.previewIpReport({ reportKind: "portfolio" as never, rowLimit: 50, confidentiality: "internal" });
    await ipProsecution.fetchIpAssignedCoverage();
    await ipProsecution.fetchIpAssignedCoverage({ unacknowledgedOnly: true });
    await ipProsecution.bulkAcknowledgeIpCoverage({ coverageIds: ["cv-1"] });
    await ipProsecution.fetchIpDocketQueues();
    await ipProsecution.saveIpDocketQueue({ name: "My Queue", filters: {} });
    await ipProsecution.deleteIpDocketQueue("q-1");
    await ipProsecution.checkIpCalendarDrift();
    await ipProsecution.fetchIpCalendarReconciliationCandidates();
    await ipProsecution.fetchIpCalendarReconciliationCandidates({ includeResolved: true, limit: 10 });
    await ipProsecution.decideIpCalendarReconciliationCandidate("cr-1", { action: "accept", evidenceReference: "e-1", expectedSnapshotSha256: SHA });
    await ipProsecution.createIpControlReview({ filters: {} });
    await ipProsecution.fetchIpControlReviews();
    await ipProsecution.decideIpControlReviewException("r-1", "d-1", "missing", { expectedVersion: 1, disposition: "resolved" } as never);
    await ipProsecution.recordIpControlReviewSample("r-1", { expectedVersion: 1, docketId: "d-1", sourceEvidenceReference: "e-1" } as never);
    await ipProsecution.recordIpControlReviewExport("r-1", { expectedVersion: 1, outcome: "generated" } as never);
    await ipProsecution.signOffIpControlReview("r-1", { expectedVersion: 1, attestation: "Checked" } as never);
    await ipProsecution.fetchIpCoverageTransfersAwaitingMe();
    await ipProsecution.decideIpCoverageTransfer("cv-1", { decision: "accepted" });
    await ipProsecution.bulkReassignIpCoverage({ fromMembershipId: "m-1", toMembershipId: "m-2", reason: "Leave", expectedVersions: {} } as never);
    await ipProsecution.addIpRelatedRightObligation("d-1", { title: "Royalty", obligationType: "royalty" } as never);
    await ipProsecution.completeIpRelatedRightObligation({ docketId: "d-1", obligationId: "ob-1", completionEvidenceReference: "e-1" });
    await ipProsecution.reconcileIpCosts("d-1");
  });
});

describe("endpoints-ip-portfolio.ts and specialist/patent/access-reviews API clients", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    apiDownloadRequestMock.mockReset();
    apiRequestMock.mockResolvedValue({ ok: true });
    apiDownloadRequestMock.mockResolvedValue({ blob: new Blob(["ok"]), headers: new Headers() });
  });

  it("covers all 96 functions in endpoints-ip-portfolio.ts", async () => {
    const file = new File(["pdf"], "doc.pdf", { type: "application/pdf" });

    await ipPortfolio.fetchIpDocuments();
    await ipPortfolio.fetchIpDocuments({ docketId: "d-1", taxonomyKey: "filing", state: "approved" as never, query: "tm", limit: 10, offset: 5 } as never);
    await ipPortfolio.fetchIpDocument("doc-1");
    await ipPortfolio.fetchIpDocumentsForDocket("d-1");
    await ipPortfolio.fetchIpDocumentRetirement("doc-1");
    await ipPortfolio.retireIpDocument({ documentId: "doc-1", expectedCurrentVersion: 1, reason: "Duplicate" });
    await ipPortfolio.fetchIpDocumentTaxonomy();
    await ipPortfolio.seedIpDocumentTaxonomy();
    await ipPortfolio.previewIpDocumentName({ clientCode: "ACME", mark: "APEX", jurisdiction: "IN", applicationNo: "123" } as never);
    await ipPortfolio.uploadIpDocument({ file, taxonomyKey: "filing", title: "App", confidentiality: "internal" } as never);
    await ipPortfolio.uploadIpDocumentVersion({ documentId: "doc-1", expectedCurrentVersion: 1, file, clientCode: "ACME" } as never);
    await ipPortfolio.addIpDocumentLinks({ documentId: "doc-1", expectedCurrentVersion: 1, docketId: "d-1" });
    await ipPortfolio.transitionIpDocument({ documentId: "doc-1", version: 1, expectedState: "draft" as never, targetState: "approved" as never });
    await ipPortfolio.importIpDocumentAliases({ taxonomyKey: "filing", aliases: ["TM-A"], dryRun: true });
    await ipPortfolio.previewIpDocumentBulk([]);
    await ipPortfolio.applyIpDocumentBulk({ items: [], previewToken: "pt-1" });

    apiRequestMock.mockResolvedValueOnce({
      configuration: null,
      domain_catalogue: [],
      tests: [],
      readiness: {},
    });
    await ipPortfolio.fetchIpWorkspaceReadiness();
    await ipPortfolio.saveIpWorkspaceConfiguration({
      expectedVersion: null,
      jurisdiction: "IN",
      office: "TMR",
      timezone: "Asia/Kolkata",
      holidayCalendarKey: "in-default",
      escalationOwnerMembershipId: "mem-1",
      providerKey: "tmr",
      acceptProviderTerms: true,
    });
    await ipPortfolio.runIpWorkspaceTest({ version: 1, testKind: "registry" as never });
    await ipPortfolio.enableIpWorkspace({ version: 1, enabledAutomations: ["registry_sync"] });

    await ipPortfolio.fetchIpPortfolio({} as never);
    await ipPortfolio.fetchIpPortfolio({ query: "apex", status: "registered", rightKind: "trademark" } as never, { limit: 20, cursor: "c1", include_total: true });
    await ipPortfolio.fetchIpDocketAudit("d-1");
    await ipPortfolio.fetchIpDocketAudit("d-1", { category: "lifecycle", limit: 10 } as never);
    await ipPortfolio.fetchIpRenewalTracker({ category: "due_soon" as never, query: "apex", limit: 20, cursor: "c1", horizonDays: 90 } as never);
    await ipPortfolio.updateIpPortfolioDates("d-1", { expected_current_version: 1, reason: "Correction" } as never);
    await ipPortfolio.fetchIpPortfolioFamilies({} as never, { grouping: "mark", limit: 10, cursor: "c1" });
    await ipPortfolio.listIpPortfolioSavedViews();
    await ipPortfolio.createIpPortfolioSavedView({ name: "Active", filters: {} as never, columns: ["mark"] });
    await ipPortfolio.updateIpPortfolioSavedView({ id: "v-1", name: "Active 2", filters: {} as never, columns: ["mark"], isDefault: true, expectedVersion: 1 });
    await ipPortfolio.deleteIpPortfolioSavedView("v-1");
    await ipPortfolio.createIpPortfolioExport({ filters: {} as never, columns: ["mark"], previewToken: "pt-1" });
    await ipPortfolio.previewIpPortfolioExport({ filters: {} as never, columns: ["mark"] });
    await ipPortfolio.listIpPortfolioExports();
    await ipPortfolio.getIpPortfolioExport("exp-1");
    await ipPortfolio.retryIpPortfolioExport("exp-1");
    await ipPortfolio.downloadIpPortfolioExport("exp-1");

    await ipPortfolio.uploadIpPortfolioImport(file);
    await ipPortfolio.listIpPortfolioImports();
    await ipPortfolio.getIpPortfolioImport("imp-1");
    await ipPortfolio.revalidateIpPortfolioImport("imp-1");
    await ipPortfolio.reconcileIpPortfolioImport({ jobId: "imp-1", expectedJobVersion: 1, decisions: [] });
    apiRequestMock.mockResolvedValueOnce({
      job: { id: "imp-1", status: "committed", source_sha256: SHA, commit_batch_size: 10, version: 2, pending_commit_count: 0, total_rows: 0 },
      rows: [],
      replayed: false,
    });
    await ipPortfolio.commitIpPortfolioImport({ jobId: "imp-1", previewToken: "pt-1", idempotencyKey: "k-1" });
    apiRequestMock.mockResolvedValueOnce({
      job: { id: "imp-1", status: "committed", source_sha256: SHA, commit_batch_size: 10, version: 2, pending_commit_count: 0, total_rows: 0 },
      rows: [],
      replayed: false,
    });
    await ipPortfolio.resumeIpPortfolioImport({ jobId: "imp-1", expectedJobVersion: 1, previewToken: "pt-1" });
    await ipPortfolio.downloadIpPortfolioImportErrors("imp-1");
    await ipPortfolio.downloadIpPortfolioImportTemplate("xlsx");
    await ipPortfolio.listBulkImportJobs();
    await ipPortfolio.listBulkImportJobs("ip_portfolio" as never, 10);
    await ipPortfolio.getBulkImportManifest("ip_portfolio" as never, "imp-1");
    await ipPortfolio.downloadBulkImportErrors("ip_portfolio" as never, "imp-1");

    await ipPortfolio.fetchIpDockets();
    await ipPortfolio.fetchIpDockets({ query: "apex", cursor: "c1", include_inactive: true, docket_status: ["active"] });
    await ipPortfolio.fetchIpDocket("d-1");
    await ipPortfolio.fetchIpDocket("d-1", { includeInactive: true });
    await ipPortfolio.updateIpPortfolioRenewalDate({ docketId: "d-1", expectedCurrentVersion: 1, renewalDueDate: DATE, reason: "Updated" });
    expect(ipPortfolio.nextIpListOffset({ items: [1], total: 5, limit: 1, offset: 0, has_more: true } as never)).toBe(1);
    expect(ipPortfolio.nextIpListOffset({ items: [1], total: 1, limit: 1, offset: 0, has_more: false } as never)).toBeUndefined();

    await ipPortfolio.fetchIpForeignAssociateInstructions();
    await ipPortfolio.fetchIpForeignAssociateInstructions({ docketId: "d-1", status: "sent" as never, outstandingResponse: true });
    await ipPortfolio.fetchIpForeignAssociateWorkspace("fa-1");
    await ipPortfolio.fetchIpPortalClientInstructions();
    await ipPortfolio.fetchIpForeignAssociateCreateOptions({ docketId: "d-1", targetJurisdiction: "US" });
    await ipPortfolio.createIpForeignAssociateInstruction({ docketId: "d-1", expectedLifecycleVersion: 1, instructionThreadKey: "th-1" } as never);
    await ipPortfolio.recordIpForeignAssociateTransaction({ instructionId: "fa-1", expectedVersion: 1, expectedLifecycleVersion: 1, transactionKind: "reply" as never } as never);
    await ipPortfolio.scheduleIpForeignAssociateReminders({
      instruction: { id: "fa-1", row_version: 1 } as never,
      expectedLifecycleVersion: 1,
      reminderOffsetsHours: [24],
      channels: ["in_app"],
      escalationAfterHours: 48,
    });

    await ipPortfolio.fetchIpRecordals();
    await ipPortfolio.fetchIpRecordals({ docketId: "d-1", recordalType: "assignment" as never, status: "filed" as never });
    await ipPortfolio.fetchIpRecordalWorkspace("rec-1");
    await ipPortfolio.fetchIpRecordalInstruments("d-1");
    await ipPortfolio.createIpRecordal({ docketId: "d-1", expectedLifecycleVersion: 1, responsibleMembershipId: "m-1", reason: "Assign", recordalType: "assignment" as never } as never);
    await ipPortfolio.recordIpRecordalTransaction({ recordalId: "rec-1", expectedVersion: 1, expectedLifecycleVersion: 1, transactionKind: "file" as never } as never);

    await ipPortfolio.fetchMadridRecords();
    await ipPortfolio.fetchMadridRecords({ recordKind: "international_registration" as never, parentRegistrationId: "mr-1" });
    await ipPortfolio.createMadridRecord({ recordKind: "international_registration" as never, direction: "outbound" as never } as never);
    await ipPortfolio.fetchMadridWorkspace("mr-1");
    await ipPortfolio.recordMadridAction({ recordId: "mr-1", expectedVersion: 1, expectedLifecycleVersion: 1, actionKind: "grant" as never, authority: "wipo" } as never);

    await ipPortfolio.fetchIpWatchWorkspace("d-1", { profilesOffset: 0 } as never);
    await ipPortfolio.fetchIpJournalFeedStatus();
    await ipPortfolio.updateIpJournalFeedSetting({ enabled: true, expectedVersion: 1 });
    await ipPortfolio.searchIpJournalPublications("apex");
    await ipPortfolio.createIpWatchProfile({ docketId: "d-1", name: "Watch", providerKey: "tmr", wordTerms: ["APEX"], phoneticTerms: [], deviceReferences: [] } as never);
    await ipPortfolio.updateIpWatchProfileStatus({ profileId: "wp-1", expectedVersion: 1, pollStatus: "paused", reason: "Hold" });
    await ipPortfolio.ingestIpJournal({ idempotencyKey: "k-1", providerKey: "tmr", costMinor: 0, publication: { journal_number: "2000" } as never });
    await ipPortfolio.decideIpWatchHit({ hitId: "wh-1", expectedVersion: 1, disposition: "oppose" as never, reason: "Confusing", sourceConfirmed: true });
    await ipPortfolio.createIpWatchHandoff({ hitId: "wh-1", handoffKind: "opposition" as never });

    await ipPortfolio.fetchIpRegistryWorkspaces("d-1");
    await ipPortfolio.fetchIpRegistryDiffs("rl-1");
    await ipPortfolio.createIpRegistryLink({ docketId: "d-1", office: "TMR", jurisdiction: "IN", identifierKind: "application_number" } as never);
    await ipPortfolio.decideIpRegistryMatch({ linkId: "rl-1", expectedVersion: 1, decision: "confirm", reason: "Matched" });
    await ipPortfolio.recordIpRegistryManualSnapshot({ linkId: "rl-1", expectedLinkVersion: 1, idempotencyKey: "k-1", sourceUrl: "https://ipindia.gov.in", sourceRetrievedAt: DATETIME, parserVersion: "1" } as never);
    await ipPortfolio.recordIpRegistryFailure({ linkId: "rl-1", expectedLinkVersion: 1, idempotencyKey: "k-1", responseClass: "rate_limit" } as never);
    await ipPortfolio.resolveIpRegistryDiff({ diffId: "rd-1", expectedVersion: 1, decision: "accept", reason: "Confirmed" });

    await ipPortfolio.fetchIpTrackedCaseReferences("d-1");
    await ipPortfolio.createIpTrackedCaseReference({ docketId: "d-1", proceedingId: "p-1", trackedCaseId: "tc-1", purpose: "Appeal", evidenceReference: "e-1" });
    await ipPortfolio.decideIpTrackedCaseReference({ linkId: "tl-1", expectedVersion: 1, decision: "confirm", reason: "Exact" });

    await ipPortfolio.fetchIpDocketMatterLinks("d-1");
    await ipPortfolio.fetchMatterIpLinks("m-1");
    await ipPortfolio.createIpDocketMatterLink({ docketId: "d-1", matterId: "m-1", relationRole: "enforcement" as never, reason: "Suit" } as never);
    await ipPortfolio.retireIpDocketMatterLink({ docketId: "d-1", linkId: "l-1", reason: "Closed", expectedLinkUpdatedAt: DATETIME, expectedDocketUpdatedAt: DATETIME });

    await ipPortfolio.fetchIpRenewalPortfolio();
    await ipPortfolio.scheduleIpRenewalReminders({ docketId: "d-1", term: { id: "rt-1", state: "due" as never, version: 1, updated_at: DATETIME } });
    await ipPortfolio.createIpRenewalInstruction({ docketId: "d-1", termId: "rt-1", decision: "renew" as never, scope: {}, sourceChannel: "email" } as never);
    await ipPortfolio.acknowledgeIpRenewalInstruction({ docketId: "d-1", termId: "rt-1", instruction: { id: "ri-1", row_version: 1, updated_at: DATETIME } as never, status: "accepted", reason: "OK" });
    await ipPortfolio.fetchIpRenewalTransitionReferences({ docketId: "d-1", termId: "rt-1" });
    await ipPortfolio.transitionIpRenewalTerm({ docketId: "d-1", term: { id: "rt-1", state: "due" as never, version: 1, updated_at: DATETIME } as never, targetState: "instructed" as never, reason: "Approved" });
  });

  it("covers ip-specialist-workflows, ip-patent-prosecution, ip-patent-proceedings, and access-reviews", async () => {
    const src = { kind: "document_version" as const, document_id: UUID, document_version_id: UUID, content_sha256: SHA };
    const wfSource = { document_id: UUID, document_version_id: UUID, content_sha256: SHA, locator: "p.1" };
    const specialistRec = { id: UUID, lifecycle_version: 1 } as never;

    apiRequestMock.mockResolvedValueOnce({ records: [], next_cursor: null });
    await specialistWorkflows.fetchWorkflows(UUID, UUID);
    apiRequestMock.mockResolvedValueOnce({ records: [], next_cursor: null });
    await specialistWorkflows.fetchContractCostOptions(UUID, UUID, UUID);
    apiRequestMock.mockResolvedValueOnce({ id: UUID, description: "Filing fee" });
    await specialistWorkflows.recordContractCost(specialistRec, UUID, { description: "Fee", amount_minor: 100, currency: "INR", cost_nature: "actual", source: wfSource }, "k-1");
    apiRequestMock.mockResolvedValueOnce({ id: UUID, description: "Voided" });
    await specialistWorkflows.voidContractCost(specialistRec, UUID, UUID, "Dup", wfSource, "k-2");
    apiRequestMock.mockResolvedValueOnce({ records: [], next_cursor: null });
    await specialistWorkflows.fetchContractObligations(UUID, UUID, UUID);
    apiRequestMock.mockResolvedValueOnce({ records: [], next_cursor: null });
    await specialistWorkflows.fetchContractPerformance(UUID, UUID, UUID, UUID);
    apiRequestMock.mockResolvedValueOnce({ id: UUID, obligation_id: UUID, action: "complete", occurred_on: DATE, account: "Done", source: wfSource, cost_item_id: null, recorded_at: DATETIME });
    await specialistWorkflows.saveContractPerformance(specialistRec, UUID, UUID, { action: "complete", occurred_on: DATE, account: "Done", source: wfSource, replacement_cost_item_id: null }, "k-3");
    apiRequestMock.mockResolvedValueOnce({ id: UUID, task_id: UUID, deadline_id: UUID, due_on: DATE, kind: "filing", title: "Submit", status: "open", source: wfSource, cost_item_id: null });
    await specialistWorkflows.saveContractObligation(specialistRec, { id: UUID, version: 1 } as never, { kind: "filing", title: "Submit", due_on_as_supplied: DATE, source: wfSource, cost_item_id: null }, "k-4");

    // ip-patent-prosecution
    const evidenceItem = {
      id: UUID,
      application_id: UUID,
      sequence: 1,
      anchor_version: 1,
      lifecycle_version: 1,
      reason: "Filed",
      created_at: DATETIME,
      source: src,
      root_id: UUID,
      predecessor_id: null,
      edition: 1,
      is_current: true,
      title: "Claims",
      document_kind: "claims",
      documents: [{ document_kind: "claims", source: src }],
      manifest_sha256: SHA,
    };
    const prosPreview = {
      application_id: UUID,
      work_sequence: 1,
      current_phase: "filing_preparation",
      proposed_phase: "filed",
      backdated: false,
      affected_deadline_ids: [],
      required_acknowledgements: [],
      preview_sha256: SHA,
      changes_deadlines: false,
      authoritative_calculation_available: false,
    };
    const prosEvent = {
      id: UUID,
      application_id: UUID,
      sequence: 1,
      anchor_version: 1,
      lifecycle_version: 1,
      reason: "Filed",
      created_at: DATETIME,
      source: src,
      event_kind: "filing",
      received_on: DATE,
      effective_on: DATE,
      evidence_id: UUID,
      before_phase: "filing_preparation",
      after_phase: "filed",
      exceptional_transition_reason: null,
      impact: prosPreview,
    };

    apiRequestMock.mockResolvedValueOnce({ application_id: UUID, work_sequence: 1, records: [evidenceItem], next_cursor: null });
    await patentProsecution.fetchPatentEvidence(UUID, 1, 1);
    apiRequestMock.mockResolvedValueOnce({ application_id: UUID, work_sequence: 1, records: [prosEvent], next_cursor: null });
    await patentProsecution.fetchPatentProsecution(UUID, 1, 1);
    apiRequestMock.mockResolvedValueOnce(evidenceItem);
    await patentProsecution.createPatentEvidence(UUID, { expected_version: 1, expected_lifecycle_version: 1, expected_work_sequence: 1, reason: "Init", title: "Claims", document_kind: "claims", source: src, documents: [{ document_kind: "claims", source: src }] }, "k-1");
    apiRequestMock.mockResolvedValueOnce(prosPreview);
    await patentProsecution.previewPatentProsecution(UUID, { expected_version: 1, expected_lifecycle_version: 1, expected_work_sequence: 1, reason: "File", event_kind: "filing", received_on: DATE, effective_on: DATE, source: src, evidence_id: UUID, expected_phase: "filing_preparation", exceptional_transition_reason: null });
    apiRequestMock.mockResolvedValueOnce(prosEvent);
    await patentProsecution.createPatentProsecution(UUID, { expected_version: 1, expected_lifecycle_version: 1, expected_work_sequence: 1, reason: "File", event_kind: "filing", received_on: DATE, effective_on: DATE, source: src, evidence_id: UUID, expected_phase: "filing_preparation", exceptional_transition_reason: null }, "k-2");

    // ip-patent-proceedings
    const procPreview = {
      proceeding_id: UUID,
      current_stage: "notice_recorded",
      proposed_stage: "response_filed",
      required_acknowledgements: [],
      preview_sha256: SHA,
      changes_application_phase: false,
      changes_deadlines: false,
    };
    const procEvent = {
      id: UUID,
      revision: 1,
      sequence: 1,
      anchor_version: 1,
      lifecycle_version: 1,
      before_stage: null,
      after_stage: "notice_recorded",
      source: src,
      received_on: DATE,
      effective_on: DATE,
      proceeding_number: "OPP-1",
      evidence_id: null,
      reason: "Notice",
      outcome: null,
      exceptional_transition_reason: null,
      impact: null,
      created_at: DATETIME,
    };
    const procRec = {
      id: UUID,
      application_id: UUID,
      docket_id: UUID,
      proceeding_kind: "patent_pre_grant_opposition",
      title: "Pre-grant opp",
      counterparty: "Rival",
      side: "applicant",
      office: "IPO",
      jurisdiction: "IN",
      version: 1,
      stage: "notice_recorded",
      lifecycle_version: 1,
      operational: true,
      allowed_stages: ["response_filed"],
      latest: procEvent,
    };

    apiRequestMock.mockResolvedValueOnce({ application_id: UUID, work_sequence: 1, records: [procRec], next_cursor: null });
    await patentProceedings.fetchPatentProceedings(UUID, UUID, 1);
    apiRequestMock.mockResolvedValueOnce({ proceeding: procRec, events: [procEvent] });
    await patentProceedings.fetchPatentProceedingHistory(UUID, UUID);
    apiRequestMock.mockResolvedValueOnce(procRec);
    await patentProceedings.createPatentProceeding(UUID, { expected_version: 1, expected_lifecycle_version: 1, expected_work_sequence: 1, reason: "Notice", source: src, received_on: DATE, effective_on: DATE, proceeding_number: "OPP-1", title: "Opp", counterparty: "Rival", side: "applicant", source_pending_identifier_allocation: false, proceeding_kind: "patent_pre_grant_opposition" }, "k-1");
    apiRequestMock.mockResolvedValueOnce(procPreview);
    await patentProceedings.previewPatentProceeding(UUID, UUID, { expected_version: 1, expected_lifecycle_version: 1, expected_work_sequence: 1, expected_proceeding_version: 1, reason: "Reply", source: src, received_on: DATE, effective_on: DATE, proceeding_number: "OPP-1", to_stage: "response_filed", evidence_id: null, outcome: null, exceptional_transition_reason: null });
    apiRequestMock.mockResolvedValueOnce(procRec);
    await patentProceedings.transitionPatentProceeding(UUID, UUID, { expected_version: 1, expected_lifecycle_version: 1, expected_work_sequence: 1, expected_proceeding_version: 1, reason: "Reply", source: src, received_on: DATE, effective_on: DATE, proceeding_number: "OPP-1", to_stage: "response_filed", evidence_id: null, outcome: null, exceptional_transition_reason: null }, "k-2");

    // access-reviews
    const scope = { target_type: "matter" as const, target_id: "m-1", target_title: "Suit", access_policy_version: 1, grants: [] };
    const campaign = {
      id: "camp-1",
      title: "Q4 Review",
      reason: "Periodic",
      trigger: "periodic",
      status: "open" as const,
      version: 1,
      creator_user_id: "u-1",
      created_at: DATETIME,
      finalized_at: null,
      snapshot: scope,
      decisions: [],
    };
    apiRequestMock.mockResolvedValueOnce({ targets: [{ id: "m-1", title: "Suit" }], next_after_id: null });
    await accessReviews.listReviewTargets("matter", "suit", "m-0");
    apiRequestMock.mockResolvedValueOnce(scope);
    await accessReviews.fetchReviewScope("matter", "m-1");
    apiRequestMock.mockResolvedValueOnce({ campaigns: [campaign], next_before_id: null });
    await accessReviews.listAccessReviews("camp-0");
    apiRequestMock.mockResolvedValueOnce(campaign);
    await accessReviews.fetchAccessReview("camp-1");
    apiRequestMock.mockResolvedValueOnce(campaign);
    await accessReviews.createAccessReview(scope, "Q4 Review", "Periodic", "periodic");
    apiRequestMock.mockResolvedValueOnce(campaign);
    await accessReviews.decideAccessReview(campaign, "g-1", "keep", "Active member");
    apiRequestMock.mockResolvedValueOnce({ ...campaign, status: "finalized", finalized_at: DATETIME });
    await accessReviews.finalizeAccessReview(campaign);
  });
});
