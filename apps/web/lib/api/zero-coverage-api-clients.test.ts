import { beforeEach, describe, expect, it, vi } from "vitest";

const { apiRequestMock, apiBlobDataRequestMock } = vi.hoisted(() => ({
  apiRequestMock: vi.fn(),
  apiBlobDataRequestMock: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: apiRequestMock,
  apiBlobDataRequest: apiBlobDataRequestMock,
}));

vi.mock("./client", () => ({
  apiRequest: apiRequestMock,
  apiBlobDataRequest: apiBlobDataRequestMock,
}));

import {
  checkPasswordResetStatus,
  completeAccountSetup,
  completeMfaLoginChallenge,
  completePasswordReset,
  completePasswordResetChallenge,
  fetchAuthContext,
  fetchPasswordResetOptions,
  sendWorkspaceOtp,
  signIn,
  startPasswordReset,
  startTrialWorkspace,
  verifyWorkspaceOtp,
} from "./auth";
import {
  listAIFeedback,
  reviewAIFeedback,
  submitProductGuideFeedback,
  submitWorkspaceAssistantFeedback,
} from "./ai-feedback";
import {
  linkMatterCase,
  resolveMatterCase,
  searchMatterCases,
} from "./case-tracking-matter-resolution";
import {
  deleteInboundEmailAlias,
  reviewInboundEmailEvent,
} from "./inbound-email-actions";
import {
  createIntelligentReview,
  finalizeIntelligentReview,
  getIntelligentReview,
  listIntelligentReviews,
  publishIntelligentReview,
  updateIntelligentReviewAuthorities,
} from "./intelligent-reviews";
import {
  dismissIpOfficialSearchImport,
  linkIpOfficialSearchImport,
  listIpOfficialSearchImports,
  stageIpOfficialSearchImport,
  uploadIpOfficialSearchPage,
} from "./ip-official-search";
import {
  fetchDriveCandidateContent,
  fetchDriveCandidatePreview,
  fetchMailboxAttachmentContent,
  fetchMailboxMessagePreview,
} from "./mailbox-drive-preview";
import {
  deleteMatterBillingRate,
  updateMatterBillingRate,
} from "./matter-billing-rates";
import {
  ensureGoogleDriveCandidate,
  importGoogleDriveCandidateToMatter,
} from "./matter-drive-actions";
import {
  completeMatterHearing,
  createValidatedCourtOrderAndExtract,
  deleteMatterTask,
  listCurrentCompanyUsers,
  listManagedMatterTasks,
  manageMatterTask,
  updateMatterHearingDetails,
} from "./matter-workflows";
import { searchProductGuide } from "./product-guide";

const sampleDriveCandidate = {
  id: "cand-1",
  company_id: "comp-1",
  provider: "google_drive" as const,
  provider_file_id: "gfile-123",
  provider_version: "v1",
  name: "Order.pdf",
  status: "new" as const,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
};

describe("auth API client", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    apiRequestMock.mockResolvedValue({ ok: true });
  });

  it("covers all auth, OTP, trial workspace, MFA, setup, and password reset endpoints", async () => {
    await signIn({ email: "a@firm.in", password: "secret", companySlug: "firm" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/auth/login", {
      method: "POST",
      body: { email: "a@firm.in", password: "secret", company_slug: "firm" },
      token: null,
    });

    await sendWorkspaceOtp({
      companyName: "Firm LLP",
      companySlug: "firm-llp",
      companyType: "law_firm",
      ownerFullName: "Asha Rao",
      ownerEmail: "asha@firm.in",
    });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/billing/trials/otp/send", {
      method: "POST",
      body: {
        company_name: "Firm LLP",
        company_slug: "firm-llp",
        company_type: "law_firm",
        owner_full_name: "Asha Rao",
        owner_email: "asha@firm.in",
      },
      token: null,
    });

    await verifyWorkspaceOtp({ challengeId: "ch-1", email: "asha@firm.in", otpCode: "123456" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/billing/trials/otp/verify", {
      method: "POST",
      body: { challenge_id: "ch-1", email: "asha@firm.in", otp_code: "123456" },
      token: null,
    });

    apiRequestMock.mockResolvedValueOnce({ auth: { access_token: "t1" }, trial_end: "2027-01-01" });
    const trialNoOtp = await startTrialWorkspace({
      companyName: "Solo Law",
      companySlug: "solo-law",
      companyType: "solo",
      ownerFullName: "Rohan",
      ownerEmail: "rohan@solo.in",
      ownerPassword: "pw!",
    });
    expect(trialNoOtp).toEqual({ session: { access_token: "t1" }, trialEnd: "2027-01-01" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/billing/trials", {
      method: "POST",
      body: {
        company_name: "Solo Law",
        company_slug: "solo-law",
        company_type: "solo",
        owner_full_name: "Rohan",
        owner_email: "rohan@solo.in",
        owner_password: "pw!",
        source: "sign_in",
      },
      token: null,
    });

    apiRequestMock.mockResolvedValueOnce({ auth: { access_token: "t2" }, trial_end: null });
    const trialWithOtp = await startTrialWorkspace({
      companyName: "Corp Legal",
      companySlug: "corp-legal",
      companyType: "corporate_legal",
      ownerFullName: "Meera",
      ownerEmail: "meera@corp.in",
      ownerPassword: "pw!",
      otpChallengeId: "ch-2",
      otpCode: "654321",
    });
    expect(trialWithOtp).toEqual({ session: { access_token: "t2" }, trialEnd: null });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/billing/trials", {
      method: "POST",
      body: expect.objectContaining({ otp_challenge_id: "ch-2", otp_code: "654321" }),
      token: null,
    });

    await fetchAuthContext("tok-1");
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/auth/me", { token: "tok-1" });

    await fetchPasswordResetOptions();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/auth/password-reset/options", {
      method: "GET",
      token: null,
    });

    await startPasswordReset({ companySlug: "firm", email: "a@firm.in" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/auth/password-reset/start", {
      method: "POST",
      body: { channel: "email", company_slug: "firm", email: "a@firm.in" },
      token: null,
    });

    await startPasswordReset({ channel: "whatsapp", phoneNumber: "9812345678" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/auth/password-reset/start", {
      method: "POST",
      body: { channel: "whatsapp", phone_number: "9812345678" },
      token: null,
    });

    await checkPasswordResetStatus({ challengeId: "chg-1", pollKey: "poll-one" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/auth/password-reset/status", {
      method: "POST",
      body: { challenge_id: "chg-1", poll_key: "poll-one" },
      token: null,
    });

    await completePasswordResetChallenge({
      challengeId: "chg-1",
      pollKey: "poll-one",
      code: "123456",
      password: "NewPassword2!",
    });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/auth/password-reset/complete-challenge", {
      method: "POST",
      body: {
        challenge_id: "chg-1",
        poll_key: "poll-one",
        code: "123456",
        password: "NewPassword2!",
      },
      token: null,
    });

    await completeMfaLoginChallenge({ code: "111222" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/auth/mfa/step-up", {
      method: "POST",
      body: { code: "111222", purpose: "step_up", method: "totp" },
    });

    await completeMfaLoginChallenge({ code: "REC-99", method: "recovery_code" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/auth/mfa/step-up", {
      method: "POST",
      body: { code: "REC-99", purpose: "step_up", method: "recovery_code" },
    });

    await completeAccountSetup({ token: "setup-tok", password: "NewPassword1!" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/auth/account-setup/complete", {
      method: "POST",
      body: { token: "setup-tok", password: "NewPassword1!" },
      token: null,
    });

    await completePasswordReset({ token: "reset-tok", password: "NewPassword2!" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/auth/password-reset/complete", {
      method: "POST",
      body: { token: "reset-tok", password: "NewPassword2!" },
      token: null,
    });
  });
});

describe("mailbox-drive-preview & matter-drive-actions API clients", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    apiBlobDataRequestMock.mockReset();
  });

  it("fetches previews and normalizes blob content types with and without headers", async () => {
    apiRequestMock.mockResolvedValue({ id: "m-1" });
    await fetchMailboxMessagePreview("msg/1");
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/mailbox/messages/msg%2F1/preview");

    await fetchDriveCandidatePreview("cand/1");
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/drive/candidates/cand%2F1/preview");

    const blob = new Blob(["pdf"]);
    const signal = new AbortController().signal;
    apiBlobDataRequestMock.mockResolvedValueOnce({
      blob,
      headers: new Headers({ "content-type": "Application/PDF; charset=utf-8" }),
    });
    const attInline = await fetchMailboxAttachmentContent("msg/1", "att/2", signal);
    expect(attInline.contentType).toBe("application/pdf");
    expect(apiBlobDataRequestMock).toHaveBeenLastCalledWith(
      "/api/mailbox/messages/msg%2F1/attachments/att%2F2/content",
      { signal, timeoutMs: 60_000, maxBytes: 32 * 1024 * 1024 },
    );

    apiBlobDataRequestMock.mockResolvedValueOnce({
      blob,
      headers: new Headers(),
    });
    const attDownload = await fetchMailboxAttachmentContent("msg/1", "att/2", undefined, {
      download: true,
    });
    expect(attDownload.contentType).toBe("application/octet-stream");
    expect(apiBlobDataRequestMock).toHaveBeenLastCalledWith(
      "/api/mailbox/messages/msg%2F1/attachments/att%2F2/content?download=1",
      { signal: undefined, timeoutMs: 60_000, maxBytes: 32 * 1024 * 1024 },
    );

    apiBlobDataRequestMock.mockResolvedValueOnce({
      blob,
      headers: new Headers({ "content-type": "image/PNG; boundary=x" }),
    });
    const driveWithCt = await fetchDriveCandidateContent("cand/1", signal);
    expect(driveWithCt.contentType).toBe("image/png");

    apiBlobDataRequestMock.mockResolvedValueOnce({
      blob,
      headers: new Headers(),
    });
    const driveNoCt = await fetchDriveCandidateContent("cand/1");
    expect(driveNoCt.contentType).toBe("application/octet-stream");
  });

  it("handles ensureGoogleDriveCandidate existing hit, sync hit, null miss, and import", async () => {
    apiRequestMock.mockResolvedValueOnce({
      candidates: [sampleDriveCandidate],
      pending_count: 1,
    });
    const hit = await ensureGoogleDriveCandidate("gfile-123");
    expect(hit?.id).toBe("cand-1");
    expect(apiRequestMock).toHaveBeenCalledTimes(1);

    apiRequestMock
      .mockResolvedValueOnce({ candidates: [], pending_count: 0 })
      .mockResolvedValueOnce({
        provider: "google_drive",
        examined_count: 1,
        created_count: 1,
        duplicate_count: 0,
        candidates: [sampleDriveCandidate],
      });
    const syncedHit = await ensureGoogleDriveCandidate("gfile-123");
    expect(syncedHit?.provider_file_id).toBe("gfile-123");

    apiRequestMock
      .mockResolvedValueOnce({ candidates: [], pending_count: 0 })
      .mockResolvedValueOnce({
        provider: "google_drive",
        examined_count: 0,
        created_count: 0,
        duplicate_count: 0,
        candidates: [],
      });
    const miss = await ensureGoogleDriveCandidate("missing-file");
    expect(miss).toBeNull();

    apiRequestMock.mockResolvedValueOnce({ candidate: sampleDriveCandidate });
    const imported = await importGoogleDriveCandidateToMatter({
      candidateId: "cand/1",
      matterId: "m-1",
    });
    expect(imported.id).toBe("cand-1");
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/drive/candidates/cand%2F1", {
      method: "PATCH",
      body: { action: "import_file", matter_id: "m-1" },
    });
  });
});

describe("matter-workflows, ip-official-search, intelligent-reviews, and remaining small API clients", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    apiRequestMock.mockResolvedValue({ ok: true });
  });

  it("covers matter-workflows endpoints", async () => {
    await updateMatterHearingDetails({ matterId: "m/1", hearingId: "h/2", purpose: "Arguments" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/matters/m%2F1/hearings/h%2F2/details", {
      method: "PATCH",
      body: { purpose: "Arguments" },
    });

    await completeMatterHearing({ matterId: "m/1", hearingId: "h/2" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/matters/m%2F1/hearings/h%2F2/complete", {
      method: "POST",
      body: {},
    });

    await completeMatterHearing({ matterId: "m/1", hearingId: "h/2", outcome_summary: "Stay granted" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/matters/m%2F1/hearings/h%2F2/complete", {
      method: "POST",
      body: { outcome_summary: "Stay granted" },
    });

    await createValidatedCourtOrderAndExtract({
      matterId: "m/1",
      order_date: "2026-12-10",
      title: "Interim Stay",
      summary: "Stay continued",
    });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/matters/m%2F1/orders/create-and-extract", {
      method: "POST",
      body: { order_date: "2026-12-10", title: "Interim Stay", summary: "Stay continued" },
    });

    await listManagedMatterTasks("m/1");
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/matters/m%2F1/tasks/managed");

    await listManagedMatterTasks("m/1", false);
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/matters/m%2F1/tasks/managed?include_completed=false",
    );

    await manageMatterTask("m/1", "t/3", { status: "completed" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/matters/m%2F1/tasks/t%2F3/manage", {
      method: "PATCH",
      body: { status: "completed" },
    });

    await deleteMatterTask("m/1", "t/3");
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/matters/m%2F1/tasks/t%2F3", {
      method: "DELETE",
    });

    await listCurrentCompanyUsers();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/companies/current/users");
  });

  it("covers ip-official-search endpoints", async () => {
    const signal = new AbortController().signal;
    await listIpOfficialSearchImports();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/ip/official-search/imports?limit=25&offset=0", {
      signal: undefined,
    });

    await listIpOfficialSearchImports({ offset: 50, signal });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/ip/official-search/imports?limit=25&offset=50",
      { signal },
    );

    const htmlFile = new File(["<html>ok</html>"], "estatus.html", { type: "text/html" });
    await uploadIpOfficialSearchPage({ metadata: { source_kind: "ipindia_estatus" }, file: htmlFile });
    const uploadCall = apiRequestMock.mock.calls.at(-1)!;
    expect(uploadCall[0]).toBe("/api/ip/official-search/imports");
    expect(uploadCall[1].method).toBe("POST");
    expect((uploadCall[1].body as FormData).get("metadata_json")).toBe(
      JSON.stringify({ source_kind: "ipindia_estatus" }),
    );
    expect((uploadCall[1].body as FormData).get("upload")).toBe(htmlFile);

    await linkIpOfficialSearchImport({ importId: "imp/1", expectedVersion: 2, applicationId: "app-9" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/ip/official-search/imports/imp%2F1/link", {
      method: "POST",
      body: { expected_version: 2, application_id: "app-9" },
    });

    await stageIpOfficialSearchImport({ importId: "imp/1", expectedVersion: 3 });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/ip/official-search/imports/imp%2F1/stage-new-record",
      { method: "POST", body: { expected_version: 3 } },
    );

    await dismissIpOfficialSearchImport({
      importId: "imp/1",
      expectedVersion: 4,
      reason: "Duplicate capture",
    });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/ip/official-search/imports/imp%2F1/dismiss",
      { method: "POST", body: { expected_version: 4, reason: "Duplicate capture" } },
    );
  });

  it("covers intelligent-reviews endpoints", async () => {
    await createIntelligentReview({
      issue: "Limitation under Section 138 NI Act",
      sourceResearchReportId: "rep-1",
      facts: [{ label: "Cheque Date", value: "01-01-2026" }],
      documentRefs: ["doc-1"],
      includedAuthorityIds: ["auth-1"],
    });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/research/reviews", {
      method: "POST",
      body: {
        issue: "Limitation under Section 138 NI Act",
        source_research_report_id: "rep-1",
        matter_id: null,
        ip_docket_id: null,
        ip_proceeding_id: null,
        facts: [{ label: "Cheque Date", value: "01-01-2026" }],
        document_refs: ["doc-1"],
        included_authority_ids: ["auth-1"],
      },
    });

    await listIntelligentReviews();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/research/reviews?limit=50");

    await listIntelligentReviews({ matterId: "m-1", ipDocketId: "ip-2", limit: 10 });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/research/reviews?limit=10&matter_id=m-1&ip_docket_id=ip-2",
    );

    await getIntelligentReview("rev/1");
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/research/reviews/rev%2F1");

    await updateIntelligentReviewAuthorities({
      reviewId: "rev/1",
      includedAuthorityIds: ["a1", "a2"],
    });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/research/reviews/rev%2F1/authorities", {
      method: "PATCH",
      body: { included_authority_ids: ["a1", "a2"], lawyer_notes: null },
    });

    await finalizeIntelligentReview({ reviewId: "rev/1", lawyerNotes: "Approved" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/research/reviews/rev%2F1/finalize", {
      method: "POST",
      body: { lawyer_notes: "Approved" },
    });

    await finalizeIntelligentReview({ reviewId: "rev/1" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/research/reviews/rev%2F1/finalize", {
      method: "POST",
      body: { lawyer_notes: null },
    });

    await publishIntelligentReview({ reviewId: "rev/1" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/research/reviews/rev%2F1/publish", {
      method: "POST",
      body: { title: null },
    });

    await publishIntelligentReview({ reviewId: "rev/1", title: "Final Note" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/research/reviews/rev%2F1/publish", {
      method: "POST",
      body: { title: "Final Note" },
    });
  });

  it("covers ai-feedback, matter-billing-rates, case-tracking-matter-resolution, product-guide, and inbound-email-actions", async () => {
    await submitProductGuideFeedback(
      {
        submission_key: "sub-1",
        target_type: "product_guide_command",
        target_id: "cmd-1",
        catalog_fingerprint: "fp-1",
      },
      { feedback_type: "rating", rating: "helpful" },
    );
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/ai-feedback/product-guide", {
      method: "POST",
      body: {
        submission_key: "sub-1",
        target_type: "product_guide_command",
        target_id: "cmd-1",
        catalog_fingerprint: "fp-1",
        feedback_type: "rating",
        rating: "helpful",
      },
    });

    await submitWorkspaceAssistantFeedback(
      { submission_key: "sub-2", session_id: "s-1", turn_id: "t-1" },
      { feedback_type: "report", category: "unsafe_citation", comment: "Check para 4" },
    );
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/ai-feedback/workspace-assistant", {
      method: "POST",
      body: {
        submission_key: "sub-2",
        session_id: "s-1",
        turn_id: "t-1",
        feedback_type: "report",
        category: "unsafe_citation",
        comment: "Check para 4",
      },
    });

    await listAIFeedback({});
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/admin/ai-feedback?limit=50");

    await listAIFeedback({
      status: "open",
      surface: "workspace_assistant",
      category: "answer_quality",
      limit: 15,
    });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/admin/ai-feedback?limit=15&status=open&surface=workspace_assistant&category=answer_quality",
    );

    await reviewAIFeedback("fb-1", {
      expected_updated_at: "2026-12-10T00:00:00Z",
      status: "resolved",
      review_notes: "Fixed prompt",
    });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/admin/ai-feedback/fb-1", {
      method: "PATCH",
      body: {
        expected_updated_at: "2026-12-10T00:00:00Z",
        status: "resolved",
        review_notes: "Fixed prompt",
      },
    });

    const validRate = {
      id: "rate-1",
      company_id: "c-1",
      billing_profile_id: "prof-1",
      rate_scope: "role",
      currency: "INR",
      amount_minor_per_hour: 500000,
      is_active: true,
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
    };
    apiRequestMock.mockResolvedValueOnce(validRate);
    const updatedRate = await updateMatterBillingRate({
      profileId: "prof/1",
      rateId: "rate/1",
      body: { amount_minor_per_hour: 500000 },
    });
    expect(updatedRate.id).toBe("rate-1");
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/admin/matter-billing/prof%2F1/rates/rate%2F1",
      { method: "PATCH", body: { amount_minor_per_hour: 500000 } },
    );

    await deleteMatterBillingRate({ profileId: "prof/1", rateId: "rate/1" });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/admin/matter-billing/prof%2F1/rates/rate%2F1",
      { method: "DELETE" },
    );

    await resolveMatterCase("m/5");
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/case-tracking/matters/m%2F5/resolve", {
      method: "POST",
    });

    await searchMatterCases({
      matterId: "m-5",
      input: { forum: "supreme_court", query: "Apex" } as never,
    });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/case-tracking/search", {
      method: "POST",
      body: { forum: "supreme_court", query: "Apex", matter_id: "m-5" },
    });

    await linkMatterCase({ matterId: "m/5", linkToken: "lt-99" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/case-tracking/matters/m%2F5/link", {
      method: "POST",
      body: { link_token: "lt-99" },
    });

    const signal = new AbortController().signal;
    await searchProductGuide("  create matter ", { clientVersion: "2026.12" });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/product-guide/search?q=create+matter&client_version=2026.12&limit=8",
      { signal: undefined, timeoutMs: 15_000 },
    );

    await searchProductGuide("vault", { clientVersion: "2026.12", limit: 4, signal });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/product-guide/search?q=vault&client_version=2026.12&limit=4",
      { signal, timeoutMs: 15_000 },
    );

    await deleteInboundEmailAlias("alias/1");
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/mailbox/inbound-aliases/alias%2F1", {
      method: "DELETE",
    });

    await reviewInboundEmailEvent({ eventId: "ev/1", action: "ignore" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/mailbox/inbound-events/ev%2F1", {
      method: "PATCH",
      body: {
        action: "ignore",
        matter_id: null,
        note_body: null,
        task_title: null,
        task_description: null,
      },
    });

    await reviewInboundEmailEvent({
      eventId: "ev/2",
      action: "create_task",
      matterId: "m-1",
      noteBody: "Note",
      taskTitle: "File reply",
      taskDescription: "Urgent",
    });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/mailbox/inbound-events/ev%2F2", {
      method: "PATCH",
      body: {
        action: "create_task",
        matter_id: "m-1",
        note_body: "Note",
        task_title: "File reply",
        task_description: "Urgent",
      },
    });
  });
});
