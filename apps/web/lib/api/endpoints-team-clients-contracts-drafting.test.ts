import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  apiRequestMock,
  apiDownloadRequestMock,
  apiBlobDataRequestMock,
  fetchBlobWithTimeoutMock,
} = vi.hoisted(() => ({
  apiRequestMock: vi.fn(),
  apiDownloadRequestMock: vi.fn(),
  apiBlobDataRequestMock: vi.fn(),
  fetchBlobWithTimeoutMock: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: apiRequestMock,
  apiDownloadRequest: apiDownloadRequestMock,
  apiBlobDataRequest: apiBlobDataRequestMock,
  fetchBlobWithTimeout: fetchBlobWithTimeoutMock,
}));

vi.mock("./client", () => ({
  apiRequest: apiRequestMock,
  apiDownloadRequest: apiDownloadRequestMock,
  apiBlobDataRequest: apiBlobDataRequestMock,
  fetchBlobWithTimeout: fetchBlobWithTimeoutMock,
}));

vi.mock("./config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./config")>()),
  API_BASE_URL: "https://api.caseops.test",
}));

import {
  createTenantPlaybook,
  createTenantPlaybookRule,
  fetchTenantPlaybook,
  listAllTenantPlaybooks,
  replaceContractAttachment,
  updateContractCommercial,
  updateContractDetails,
  updateContractObligation,
  updateContractTermSuggestionFull,
  updateTenantPlaybook,
  updateTenantPlaybookRule,
} from "./contracts";
import {
  BRANDING_IMAGE_MAX_BYTES,
  brandingImageProblem,
  fetchBillingDocumentVerification,
  fetchBrandingImage,
  fetchDocumentBranding,
  isVerificationToken,
  removeBrandingImage,
  sha256Hex,
  updateDocumentBranding,
  uploadBrandingImage,
} from "./document-branding";
import {
  fetchDraftCourtProfileState,
  fetchDraftingPrefill,
  fetchPersistedFilingChecklist,
  generateDraftWithCourtProfile,
  listCourtFormatProfilesByCategory,
  saveFilingChecklist,
  updateDraftCourtProfile,
} from "./drafting-enhancements";
import {
  archiveClient,
  assignClientToMatter,
  createClient,
  fetchClient,
  fetchClientKycDocumentBlob,
  fetchMatterClientVerification,
  listClientKycDocuments,
  listClients,
  rejectClientKyc,
  removeClientKycDocument,
  submitClientKyc,
  unarchiveClient,
  unassignClientFromMatter,
  updateClient,
  uploadClientKycDocument,
  verifyClientKyc,
} from "./endpoints-clients";
import {
  acceptContractTermSuggestion,
  compareContractAgainstTenantPlaybook,
  comparePlaybook,
  createContract,
  createContractLegalReference,
  createContractObligation,
  createContractTermSuggestion,
  createOutsideCounselAssignment,
  createOutsideCounselProfile,
  createOutsideCounselSpendRecord,
  extractContractClauses,
  extractContractClausesByParty,
  extractContractObligations,
  fetchContractAttachmentRedline,
  fetchContractWorkspace,
  fetchOutsideCounselRecommendations,
  fetchOutsideCounselWorkspace,
  installDefaultPlaybook,
  listContracts,
  listTenantContractPlaybooks,
  rejectContractTermSuggestion,
  restoreContract,
  updateContractAttachmentMetadata,
  updateContractLegalReference,
  updateContractMetadata,
  updateContractTermSuggestion,
  updateOutsideCounselProfile,
  updateOutsideCounselSpendRecord,
  uploadContractAttachment,
} from "./endpoints-contracts";
import {
  approveDraft,
  compareDraftRevisions,
  createDraft,
  draftDocxUrl,
  draftFilingBundleUrl,
  draftPdfUrl,
  extractDraftingData,
  fetchDraft,
  fetchDraftingSuggestions,
  fetchDraftingTemplate,
  fetchFilingChecklist,
  fetchTemplateRecommendations,
  finalizeDraft,
  generateDraftVersion,
  listCourtFormatProfiles,
  listDraftingData,
  listDraftingTemplates,
  listDrafts,
  previewDraft,
  requestDraftChanges,
  reviewDraftingDataField,
  saveDraftEdits,
  submitDraft,
  updateDraftTitle,
} from "./endpoints-drafting";
import {
  addTeamMember,
  assignEmployeeCustomRole,
  cancelEmployeeImport,
  commitEmployeeImport,
  commitEmployeeOffboarding,
  createCustomRole,
  createEmployee,
  createIntakeRequest,
  createTeam,
  deleteCustomRole,
  deleteTeam,
  downloadEmployeeImportTemplate,
  getTeamDeletionImpact,
  listCapabilityCatalog,
  listCompanyUsers,
  listCustomRoles,
  listEmployeeAudit,
  listEmployeeMatterAccess,
  listEmployees,
  listIntakeRequests,
  listTeams,
  previewEmployeeImport,
  previewEmployeeOffboarding,
  promoteIntakeRequest,
  removeTeamMember,
  resendEmployeeSetup,
  resetEmployeePassword,
  setTeamScoping,
  updateCustomRole,
  updateEmployee,
  updateIntakeRequest,
  updateTeam,
  updateTeamMemberLead,
} from "./endpoints-team";
import {
  assignTeamLeader,
  bulkAssignTeamMatters,
  createTeamEnhanced,
  getTeamDetail,
  listMatterSharedTeams,
  listTeamAssignableMatters,
  listTeamEligibleMembers,
  reassignTeamMatters,
  removeTeamMatterAccess,
  updateTeamDetails,
  updateTeamMatterAccess,
} from "./teams-workflow";

const sampleDraft = {
  id: "dr-1",
  company_id: "c-1",
  matter_id: "m-1",
  ip_docket_id: null,
  ip_proceeding_id: null,
  created_by_membership_id: "mem-1",
  title: "Writ Petition",
  draft_type: "brief",
  status: "draft",
  review_required: true,
  current_version_id: null,
  versions: [],
  reviews: [],
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
};

const sampleDraftingField = {
  id: "df-1",
  matter_id: "m-1",
  source_attachment_id: null,
  field_key: "petitioner_name",
  label: "Petitioner",
  proposed_value: "Apex Corp",
  reviewed_value: null,
  effective_value: "Apex Corp",
  confidence_band: "high",
  status: "suggested",
  source_snippet: null,
  source_verified: true,
  reviewed_by_membership_id: null,
  reviewed_at: null,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
};

const sampleDraftingExtraction = {
  matter_id: "m-1",
  fields: [sampleDraftingField],
  counts: { suggested: 1, needs_review: 0, confirmed: 0, overridden: 0, rejected: 0 },
  created_count: 1,
  updated_count: 0,
  source_attachment_count: 1,
};

describe("endpoints-team & teams-workflow API clients", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    fetchBlobWithTimeoutMock.mockReset();
    apiRequestMock.mockResolvedValue({ ok: true });
  });

  it("covers all endpoints-team.ts functions including template download success and error", async () => {
    await listCompanyUsers();
    await listEmployees();
    await listEmployees({ q: "Rao", role: "partner", status: "active", department: "Litigation" });
    await createEmployee({ fullName: "Asha", email: "a@firm.in", role: "member" });
    await updateEmployee({ membershipId: "mem-1", fullName: "Asha Rao" });
    await resendEmployeeSetup("mem-1");
    await resetEmployeePassword("mem-1");
    await listEmployeeAudit("mem-1");
    await listEmployeeMatterAccess("mem-1");
    await previewEmployeeOffboarding({ membershipId: "mem-1" });
    await commitEmployeeOffboarding({ membershipId: "mem-1", reassignToMembershipId: "mem-2" });

    const csvBlob = new Blob(["a,b"]);
    fetchBlobWithTimeoutMock.mockResolvedValueOnce({ ok: true, status: 200, blob: csvBlob });
    expect(await downloadEmployeeImportTemplate("csv")).toBe(csvBlob);
    fetchBlobWithTimeoutMock.mockResolvedValueOnce({ ok: true, status: 200, blob: csvBlob });
    await downloadEmployeeImportTemplate("xlsx");
    fetchBlobWithTimeoutMock.mockResolvedValueOnce({ ok: false, status: 500, blob: csvBlob });
    await expect(downloadEmployeeImportTemplate("csv")).rejects.toThrow("Template download failed (500).");

    await previewEmployeeImport(new File(["csv"], "emp.csv"));
    await commitEmployeeImport("job-1");
    await cancelEmployeeImport("job-1");
    await listCapabilityCatalog();
    await listCustomRoles();
    await listCustomRoles({ includeInactive: true });
    await createCustomRole({ name: "Reviewer", permissions: ["matters:read"] });
    await updateCustomRole({ roleId: "r-1", name: "Senior Reviewer" });
    await deleteCustomRole("r-1");
    await assignEmployeeCustomRole({ membershipId: "mem-1", customRoleId: "r-1" });

    await listTeams();
    await createTeam({ name: "Disputes", slug: "disputes" });
    await updateTeam({ teamId: "t-1", name: "Commercial Disputes" });
    await getTeamDeletionImpact("t-1");
    await deleteTeam("t-1");
    await addTeamMember({ teamId: "t-1", membershipId: "mem-1" });
    await updateTeamMemberLead({ teamId: "t-1", teamMembershipId: "tm-1", isLead: true });
    await removeTeamMember({ teamId: "t-1", membershipId: "mem-1" });
    await removeTeamMember({ teamId: "t-1", membershipId: "mem-1", expectedTeamMembershipId: "tm-1" });
    await setTeamScoping(true);

    await listIntakeRequests();
    await listIntakeRequests({ status: "new", assignedToMe: true });
    await createIntakeRequest({
      title: "NDA review",
      category: "contract_review",
      priority: "high",
      requesterName: "Sales",
      description: "Need turnaround",
    });
    await updateIntakeRequest({ requestId: "req-1", status: "triaging" });
    await promoteIntakeRequest({ requestId: "req-1", matterCode: "M-99" });

    expect(apiRequestMock).toHaveBeenCalledTimes(36);
  });

  it("covers all teams-workflow.ts functions", async () => {
    await createTeamEnhanced({ name: "IP Team", slug: "ip-team" });
    await updateTeamDetails({
      teamId: "t-1",
      name: "IP & Patents",
      slug: "ip-patents",
      description: "Patents",
      kind: "practice_area",
      department: "IP",
      practice_area: "Patents",
      is_active: true,
    });
    await assignTeamLeader({ teamId: "t-1", membershipId: "mem-1" });
    await getTeamDetail("t-1");
    await listTeamEligibleMembers("t-1");
    await listTeamEligibleMembers("t-1", "  Rao ");
    await listTeamAssignableMatters("t-1");
    await listTeamAssignableMatters("t-1", "  M-1 ");
    await bulkAssignTeamMatters({ teamId: "t-1", matterIds: ["m-1"], accessLevel: "edit" });
    await updateTeamMatterAccess({ teamId: "t-1", matterId: "m-1", accessLevel: "manage" });
    await removeTeamMatterAccess({ teamId: "t-1", matterId: "m-1" });
    await reassignTeamMatters({ teamId: "t-1", targetTeamId: "t-2" });
    await listMatterSharedTeams("m-1");

    expect(apiRequestMock).toHaveBeenCalledTimes(13);
  });
});

describe("endpoints-clients, endpoints-contracts, and contracts API clients", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    apiDownloadRequestMock.mockReset();
    apiRequestMock.mockResolvedValue({ ok: true });
  });

  it("covers all endpoints-clients.ts functions", async () => {
    const signal = new AbortController().signal;
    await listClients();
    await listClients({ q: "Acme", limit: 20, cursor: "c1", signal });
    await fetchClient("cl-1");
    await createClient({ name: "Acme", client_type: "corporate" });
    await updateClient("cl-1", { city: "Mumbai" });
    await archiveClient("cl-1");
    await unarchiveClient("cl-1");
    await assignClientToMatter({ matterId: "m-1", clientId: "cl-1" });
    await assignClientToMatter({ matterId: "m-1", clientId: "cl-1", role: "petitioner", isPrimary: true });
    await unassignClientFromMatter({ matterId: "m-1", clientId: "cl-1" });
    await fetchMatterClientVerification("m-1");
    await submitClientKyc({ clientId: "cl-1", documents: [{ name: "PAN.pdf" }] });
    await verifyClientKyc({ clientId: "cl-1", reviewedDocumentIds: ["d-1"] });
    await rejectClientKyc({ clientId: "cl-1", reason: "Blurry scan" });
    await listClientKycDocuments("cl/1");
    const file = new File(["pdf"], "pan.pdf", { type: "application/pdf" });
    await uploadClientKycDocument({ clientId: "cl-1", documentType: "pan" as never, label: "  PAN ", file });
    await removeClientKycDocument({ clientId: "cl-1", documentId: "d-1" });

    const blob = new Blob(["pdf"]);
    apiDownloadRequestMock.mockResolvedValue({ blob, headers: new Headers() });
    expect(await fetchClientKycDocumentBlob({ clientId: "cl-1", documentId: "d-1" })).toBe(blob);
    await fetchClientKycDocumentBlob({ clientId: "cl-1", documentId: "d-1", inline: true });

    expect(apiRequestMock).toHaveBeenCalledTimes(17);
  });

  it("covers all endpoints-contracts.ts and contracts.ts CRUD functions", async () => {
    apiRequestMock.mockResolvedValueOnce({ company_id: "c-1", contracts: [], next_cursor: null });
    await listContracts();
    apiRequestMock.mockResolvedValueOnce({ company_id: "c-1", contracts: [], next_cursor: null });
    await listContracts({ limit: 10, cursor: "c1", q: "MSA", include_total: true });

    apiRequestMock.mockResolvedValueOnce({
      summary: {
        profile_count: 0,
        total_counsel_count: 0,
        active_assignment_count: 0,
        total_agreed_minor: 0,
        total_budget_minor: 0,
        total_spend_minor: 0,
        approved_spend_minor: 0,
        total_paid_minor: 0,
        total_pending_minor: 0,
        pending_invoice_count: 0,
        overdue_invoice_count: 0,
        currency: "INR",
        currency_codes: ["INR"],
        currency_count: 1,
        multi_currency: false,
        outstanding_invoice_minor: 0,
        profitability_signal_minor: 0,
        payment_status_counts: {},
      },
      profiles: [],
    });
    await fetchOutsideCounselWorkspace();

    await createOutsideCounselProfile({ name: "AZB" });
    await updateOutsideCounselProfile({ counselId: "oc-1", patch: { firmCity: "Delhi" } });
    await createOutsideCounselAssignment({ matterId: "m-1", counselId: "oc-1" });
    await createOutsideCounselSpendRecord({
      matterId: "m-1",
      counselId: "oc-1",
      description: "Hearing fee",
      amountMinor: 100000,
    });
    await updateOutsideCounselSpendRecord({ spendRecordId: "sp-1", patch: { status: "approved" } });
    await fetchOutsideCounselRecommendations({ matterId: "m-1" });

    await fetchContractWorkspace("con-1");
    await createContractObligation("con-1", { title: "Deliver SLA" } as never);
    await createContract({ title: "MSA", contractCode: "CON-1", contractType: "MSA" });
    const file = new File(["docx"], "msa.docx");
    await uploadContractAttachment({
      contractId: "con-1",
      file,
      attachmentRole: "primary_contract",
      parentAttachmentId: "att-0",
      documentDate: "2026-12-01",
      notes: "Signed",
    });
    await updateContractMetadata({ contractId: "con-1", expected_updated_at: "2026-12-01T00:00:00Z" });
    await createContractLegalReference({ contractId: "con-1", act_name: "Indian Contract Act" });
    await updateContractLegalReference({ contractId: "con-1", referenceId: "ref-1", status: "accepted" });
    await createContractTermSuggestion({ contractId: "con-1" });
    await updateContractTermSuggestion({
      contractId: "con-1",
      suggestionId: "sug-1",
      expected_updated_at: "2026-12-01T00:00:00Z",
    });
    await acceptContractTermSuggestion({
      contractId: "con-1",
      suggestionId: "sug-1",
      expected_updated_at: "2026-12-01T00:00:00Z",
    });
    await rejectContractTermSuggestion({ contractId: "con-1", suggestionId: "sug-1" });
    await updateContractAttachmentMetadata({ contractId: "con-1", attachmentId: "att-1" });
    await extractContractClauses({ contractId: "con-1" });

    const signal = new AbortController().signal;
    apiRequestMock.mockResolvedValueOnce({ playbooks: [] });
    expect(await listTenantContractPlaybooks()).toEqual([]);
    apiRequestMock.mockResolvedValueOnce({ playbooks: [] });
    expect(await listTenantContractPlaybooks({ signal })).toEqual([]);

    await compareContractAgainstTenantPlaybook({ contractId: "con-1", playbookId: "pb-1" });
    await extractContractClausesByParty({
      contractId: "con-1",
      firstPartyName: "Alpha",
      secondPartyName: "Beta",
      firstPartyAliases: [],
      secondPartyAliases: [],
      representedParty: "first",
    });
    await extractContractObligations({ contractId: "con-1" });
    await installDefaultPlaybook({ contractId: "con-1" });
    await comparePlaybook({ contractId: "con-1" });
    await fetchContractAttachmentRedline({ contractId: "con-1", attachmentId: "att-1" });

    // contracts.ts CRUD helpers
    await updateContractDetails("con-1", { expected_updated_at: "t1", title: "MSA v2" });
    await updateContractCommercial("con/1", { expected_updated_at: "t1", status: "executed" });
    await updateContractObligation("con/1", "ob/1", { status: "completed" as never });
    await updateContractTermSuggestionFull({
      contractId: "con/1",
      suggestionId: "sug/1",
      expected_updated_at: "t1",
    });
    await replaceContractAttachment({ contractId: "con/1", attachmentId: "att/1", file });
    apiRequestMock.mockResolvedValueOnce({ playbooks: [] });
    expect(await listAllTenantPlaybooks()).toEqual([]);
    await fetchTenantPlaybook("pb/1");
    await createTenantPlaybook({ name: "Standard MSA", description: null });
    await updateTenantPlaybook("pb/1", { is_archived: true });
    await createTenantPlaybookRule("pb/1", {
      rule_name: "Cap",
      clause_type: "liability",
      expected_position: "12m fees",
      severity: "high",
    });
    await updateTenantPlaybookRule("pb/1", "rule/1", { is_archived: false });

    expect(apiRequestMock).toHaveBeenCalledTimes(41);
  });
});

describe("endpoints-drafting, drafting-enhancements, and document-branding API clients", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    apiBlobDataRequestMock.mockReset();
    apiRequestMock.mockResolvedValue({ ok: true });
  });

  it("covers all endpoints-drafting.ts and drafting-enhancements.ts functions", async () => {
    apiRequestMock.mockResolvedValueOnce({ drafts: [sampleDraft], next_cursor: null });
    await listDrafts("m-1");
    apiRequestMock.mockResolvedValueOnce(sampleDraftingExtraction);
    await listDraftingData("m-1");
    apiRequestMock.mockResolvedValueOnce(sampleDraftingExtraction);
    await extractDraftingData("m-1");
    apiRequestMock.mockResolvedValueOnce(sampleDraftingField);
    await reviewDraftingDataField({ matterId: "m-1", fieldId: "df-1", action: "confirm" });
    apiRequestMock.mockResolvedValueOnce(sampleDraft);
    await fetchDraft({ matterId: "m-1", draftId: "dr-1" });
    apiRequestMock.mockResolvedValueOnce(sampleDraft);
    await createDraft({ matterId: "m-1", title: "Petition", draftType: "brief" });
    apiRequestMock.mockResolvedValueOnce(sampleDraft);
    await generateDraftVersion({ matterId: "m-1", draftId: "dr-1" });
    apiRequestMock.mockResolvedValueOnce(sampleDraft);
    await saveDraftEdits({ matterId: "m-1", draftId: "dr-1", body: "Updated body" });
    apiRequestMock.mockResolvedValueOnce(sampleDraft);
    await submitDraft("m-1", "dr-1", "Ready");
    apiRequestMock.mockResolvedValueOnce(sampleDraft);
    await requestDraftChanges("m-1", "dr-1");
    apiRequestMock.mockResolvedValueOnce(sampleDraft);
    await approveDraft("m-1", "dr-1");
    apiRequestMock.mockResolvedValueOnce(sampleDraft);
    await finalizeDraft("m-1", "dr-1", "Verified", { courtRulesReviewed: true });
    apiRequestMock.mockResolvedValueOnce(sampleDraft);
    await updateDraftTitle({ matterId: "m-1", draftId: "dr-1", title: "Amended Petition" });
    apiRequestMock.mockResolvedValueOnce({
      id: "ct-1",
      company_id: "c-1",
      linked_matter_id: null,
      owner_membership_id: null,
      title: "Restored MSA",
      contract_code: "CT-1",
      counterparty_name: null,
      contract_type: "MSA",
      status: "executed",
      previous_status: null,
      archived_at: null,
      is_archived: false,
      jurisdiction: null,
      effective_on: null,
      expires_on: null,
      renewal_on: null,
      auto_renewal: false,
      currency: "INR",
      total_value_minor: null,
      summary: null,
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-28T00:00:00Z",
    });
    await restoreContract("ct/1", { restore_status: "executed" });

    expect(draftDocxUrl("m-1", "dr-1")).toBe("https://api.caseops.test/api/matters/m-1/drafts/dr-1/export.docx");
    expect(draftPdfUrl("m-1", "dr-1")).toBe("https://api.caseops.test/api/matters/m-1/drafts/dr-1/export.pdf");
    expect(draftPdfUrl("m-1", "dr-1", "delhi hc")).toBe(
      "https://api.caseops.test/api/matters/m-1/drafts/dr-1/export.pdf?court_profile=delhi%20hc",
    );
    expect(draftFilingBundleUrl("m-1", "dr-1")).toBe(
      "https://api.caseops.test/api/matters/m-1/drafts/dr-1/filing-bundle.zip",
    );
    expect(
      draftFilingBundleUrl("m-1", "dr-1", {
        courtProfile: "sc",
        vakalatDraftId: "v1",
        attachmentIds: ["a1", "a2"],
      }),
    ).toBe(
      "https://api.caseops.test/api/matters/m-1/drafts/dr-1/filing-bundle.zip?court_profile=sc&vakalat_draft_id=v1&attachment_ids=a1%2Ca2",
    );

    await compareDraftRevisions({ matterId: "m-1", draftId: "dr-1", prevRevision: 1, nextRevision: 2, contextLines: 3 });
    await fetchFilingChecklist({ matterId: "m-1", draftId: "dr-1" });
    await fetchFilingChecklist({ matterId: "m-1", draftId: "dr-1", courtProfile: "sc" });
    apiRequestMock.mockResolvedValueOnce({ profiles: [] });
    expect(await listCourtFormatProfiles()).toEqual([]);
    apiRequestMock.mockResolvedValueOnce({ templates: [] });
    expect(await listDraftingTemplates()).toEqual([]);
    await fetchTemplateRecommendations({ forum_level: "high_court" });
    await fetchTemplateRecommendations({ forum_level: "high_court", practice_area: "criminal" });
    await fetchDraftingTemplate("bail");
    await fetchDraftingSuggestions("bail");
    await previewDraft({ template_type: "bail", facts: {} });

    // drafting-enhancements.ts
    await fetchDraftingPrefill({ matterId: "m/1", templateType: "bail" });
    await fetchPersistedFilingChecklist({ matterId: "m/1", draftId: "dr/1" });
    await fetchPersistedFilingChecklist({ matterId: "m/1", draftId: "dr/1", courtProfile: "sc" });
    await saveFilingChecklist({ matterId: "m/1", draftId: "dr/1", items: { index: true } });
    apiRequestMock.mockResolvedValueOnce({ profiles: [] });
    expect(await listCourtFormatProfilesByCategory()).toEqual([]);
    apiRequestMock.mockResolvedValueOnce({ profiles: [] });
    expect(await listCourtFormatProfilesByCategory("high_court", { includeAll: true })).toEqual([]);
    await fetchDraftCourtProfileState({ matterId: "m/1", draftId: "dr/1" });
    await updateDraftCourtProfile({
      matterId: "m/1",
      draftId: "dr/1",
      courtProfile: "sc",
      regenerate: true,
    });
    await generateDraftWithCourtProfile({ matterId: "m/1", draftId: "dr/1", courtProfile: "sc" });
  });

  it("covers all document-branding.ts API, validation, token, and SHA-256 helpers", async () => {
    await fetchDocumentBranding();
    await updateDocumentBranding({ watermark_text: "CONFIDENTIAL" } as never);
    const png = new File(["png"], "logo.png", { type: "image/png" });
    await uploadBrandingImage("logo", png);
    await removeBrandingImage("signature");
    const blob = new Blob(["img"]);
    apiBlobDataRequestMock.mockResolvedValueOnce({ blob, headers: new Headers() });
    expect(await fetchBrandingImage("logo")).toBe(blob);

    expect(brandingImageProblem(new File(["<svg/>"], "x.svg", { type: "image/svg+xml" }))).toMatch(/SVG/i);
    expect(brandingImageProblem(new File(["txt"], "x.txt", { type: "text/plain" }))).toMatch(/PNG or JPEG/i);
    const big = new File([new Uint8Array(BRANDING_IMAGE_MAX_BYTES + 1)], "big.png", { type: "image/png" });
    expect(brandingImageProblem(big)).toMatch(/2 MB/i);
    expect(brandingImageProblem(png)).toBeNull();

    expect(isVerificationToken("a".repeat(43))).toBe(true);
    expect(isVerificationToken("short")).toBe(false);
    await fetchBillingDocumentVerification("a".repeat(43));

    const hash = await sha256Hex(new Blob(["caseops"]));
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });
});
