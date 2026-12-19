import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  apiRequestMock,
  apiDownloadRequestMock,
  fetchWithTimeoutMock,
  saveBlobMock,
} = vi.hoisted(() => ({
  apiRequestMock: vi.fn(),
  apiDownloadRequestMock: vi.fn(),
  fetchWithTimeoutMock: vi.fn(),
  saveBlobMock: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: apiRequestMock,
  apiDownloadRequest: apiDownloadRequestMock,
  fetchWithTimeout: fetchWithTimeoutMock,
}));

vi.mock("@/lib/api/config", () => ({
  API_BASE_URL: "https://api.caseops.test",
}));

vi.mock("@/lib/download", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/download")>()),
  saveBlob: saveBlobMock,
}));

import {
  cancelFirmOcTask,
  createFirmMatterOcTask,
  deletePortalOcTaskFile,
  downloadFirmOcTaskFile,
  downloadPortalOcReferenceDoc,
  downloadPortalOcTaskFile,
  fetchAdminMatterPortalGrants,
  fetchFirmMatterOcSubmissions,
  fetchFirmMatterOcTasks,
  fetchMatterInvoicesExtended,
  fetchOutsideCounselProfileDetail,
  fetchPortalOcTasks,
  invitePortalUserWithTasks,
  issueOcOrDraftInvoice,
  portalOcTaskFilePreviewPath,
  reassignFirmOcTask,
  recordMatterInvoicePayment,
  rejectMatterInvoice,
  replacePortalOcTaskFile,
  reviewFirmOcTask,
  reviseMatterInvoice,
  revokeMatterPortalGrant,
  startPortalOcTask,
  submitPortalOcInvoiceWithTasks,
  submitPortalOcTask,
  updateMatterDraftInvoice,
  uploadPortalOcTaskFile,
  voidOcMatterInvoice,
} from "./outside-counsel-workflow";
import {
  acknowledgePortalInstruction,
  fetchAdminPortalIpGrants,
  fetchFirmPortalInstructions,
  fetchPortalGrantShareableDocuments,
  fetchPortalIpRecord,
  fetchPortalIpRecords,
  fetchPortalKycDocumentBlob,
  fetchPortalKycDocuments,
  fetchPortalMatter,
  fetchPortalMatterClients,
  fetchPortalMatterCommunications,
  fetchPortalMatterHearings,
  fetchPortalMatters,
  fetchPortalOcInvoices,
  fetchPortalOcMatter,
  fetchPortalOcMatters,
  fetchPortalOcTimeEntries,
  fetchPortalOcWorkProduct,
  fetchPortalPublication,
  fetchPortalPublications,
  fetchPortalSession,
  invitePortalUser,
  logoutPortal,
  postPortalMatterReply,
  publishIpDocumentToPortal,
  publishIpReportToPortal,
  removePortalKycDocument,
  requestPortalMagicLink,
  revokePortalIpGrant,
  submitPortalInstruction,
  submitPortalMatterKyc,
  submitPortalOcInvoice,
  submitPortalOcTimeEntry,
  uploadPortalKycDocument,
  uploadPortalOcWorkProduct,
  verifyPortalMagicLink,
} from "./portal";

describe("portal.ts API client", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    apiDownloadRequestMock.mockReset();
    fetchWithTimeoutMock.mockReset();
    saveBlobMock.mockReset();
    apiRequestMock.mockResolvedValue({ ok: true });
    document.cookie = "caseops_portal_csrf=portal-csrf-42; path=/";
  });

  afterEach(() => {
    document.cookie = "caseops_portal_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  });

  it("covers portal auth, admin IP grants, publications, and client instructions", async () => {
    await requestPortalMagicLink({ companySlug: "firm", email: "c@acme.in" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/portal/auth/request-link", {
      method: "POST",
      body: { company_slug: "firm", email: "c@acme.in" },
    });

    await verifyPortalMagicLink("tok-1");
    await logoutPortal();
    await fetchPortalSession();
    await invitePortalUser({ email: "c@acme.in", fullName: "Client", role: "client" });
    await fetchAdminPortalIpGrants();
    await revokePortalIpGrant({ grantId: "g/1", rowVersion: 2, reason: "Expired" });
    await publishIpReportToPortal({
      portalUserId: "pu-1",
      grantIds: ["g-1"],
      title: "Q4 Renewal Report",
      reportKind: "renewals",
      filters: {},
      renewalStates: ["due"],
      rowLimit: 50,
      expectedSnapshotSha256: "abc",
    });
    await fetchPortalGrantShareableDocuments("g/1");
    await publishIpDocumentToPortal({
      portalUserId: "pu-1",
      grantId: "g-1",
      documentId: "d-1",
      versionNumber: 1,
      title: "Certificate",
      scheduledFor: "2026-12-20T00:00:00Z",
    });
    await fetchFirmPortalInstructions();
    await acknowledgePortalInstruction({
      instructionId: "inst/1",
      rowVersion: 1,
      status: "accepted",
      reason: "Proceeding",
    });
    await fetchPortalIpRecords();
    await fetchPortalIpRecord("d/1");
    await fetchPortalPublications();
    await fetchPortalPublication("pub/1");
    await fetchPortalMatters();
    await fetchPortalMatter("m-1");
    await fetchPortalMatterCommunications("m-1");
    await fetchPortalMatterHearings("m-1");
    await fetchPortalMatterClients("m-1");
    await fetchPortalKycDocuments("m/1", "c/1");
    await fetchPortalOcMatters();
    await fetchPortalOcMatter("m-1");
    await fetchPortalOcWorkProduct("m-1");
    await fetchPortalOcInvoices("m-1");
    await fetchPortalOcTimeEntries("m-1");

    expect(apiRequestMock).toHaveBeenCalledTimes(27);

    const blob = new Blob(["kyc"]);
    apiDownloadRequestMock.mockResolvedValue({ blob, headers: new Headers() });
    expect(
      await fetchPortalKycDocumentBlob({ matterId: "m-1", clientId: "c-1", documentId: "d-1" }),
    ).toBe(blob);
    expect(apiDownloadRequestMock).toHaveBeenLastCalledWith(
      "/api/portal/matters/m-1/kyc/documents/d-1/download?client_id=c-1",
      { signal: undefined },
    );
    await fetchPortalKycDocumentBlob({
      matterId: "m-1",
      clientId: "c-1",
      documentId: "d-1",
      inline: true,
    });
    expect(apiDownloadRequestMock).toHaveBeenLastCalledWith(
      "/api/portal/matters/m-1/kyc/documents/d-1/download?client_id=c-1&inline=true",
      { signal: undefined },
    );
  });

  it("covers portalMutate, portalMultipartPost, and removePortalKycDocument success, 204, and error paths", async () => {
    fetchWithTimeoutMock.mockResolvedValue(
      new Response(JSON.stringify({ id: "ok" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    await submitPortalInstruction({
      publicationId: "pub/1",
      decision: "renew",
      instructionKind: "renewal",
      docketId: "d-1",
      note: "Renew ASAP",
    });
    expect(fetchWithTimeoutMock).toHaveBeenLastCalledWith(
      "https://api.caseops.test/api/portal/publications/pub%2F1/instructions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "X-Portal-CSRF-Token": "portal-csrf-42" }),
      }),
    );

    fetchWithTimeoutMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await postPortalMatterReply("m-1", "Acknowledged");

    fetchWithTimeoutMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ matter_id: "m-1", client_id: "c-1", submitted_at: "now" }), {
        status: 200,
      }),
    );
    await submitPortalMatterKyc("m-1", "c-1", [{ name: "PAN.pdf" }]);

    fetchWithTimeoutMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ id: "inv-1" }), { status: 200 }),
    );
    await submitPortalOcInvoice("m-1", {
      invoice_number: "OC-1",
      issued_on: "2026-12-01",
      currency: "INR",
      line_items: [{ description: "Appearance", amount_minor: 100000 }],
    });

    fetchWithTimeoutMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ id: "te-1" }), { status: 200 }),
    );
    await submitPortalOcTimeEntry("m-1", {
      work_date: "2026-12-01",
      description: "Drafting",
      duration_minutes: 60,
      billable: true,
      rate_currency: "INR",
    });

    const pdf = new File(["pdf"], "pan.pdf", { type: "application/pdf" });
    fetchWithTimeoutMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ id: "kyc-1" }), { status: 200 }),
    );
    await uploadPortalKycDocument({
      matterId: "m-1",
      clientId: "c-1",
      documentType: "pan" as never,
      label: "  PAN Card  ",
      file: pdf,
    });

    fetchWithTimeoutMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ id: "wp-1" }), { status: 200 }),
    );
    await uploadPortalOcWorkProduct("m-1", pdf);

    fetchWithTimeoutMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await removePortalKycDocument({ matterId: "m-1", clientId: "c-1", documentId: "kyc-1" });

    // Error paths (JSON detail + non-JSON fallback + missing CSRF cookie)
    document.cookie = "caseops_portal_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
    fetchWithTimeoutMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: "CSRF invalid" }), { status: 403 }),
    );
    await expect(postPortalMatterReply("m-1", "Fail")).rejects.toMatchObject({
      name: "ApiError",
      detail: "CSRF invalid",
      status: 403,
    });

    fetchWithTimeoutMock.mockResolvedValueOnce(new Response("bad gateway", { status: 502 }));
    await expect(uploadPortalOcWorkProduct("m-1", pdf)).rejects.toMatchObject({
      detail: "Portal request failed.",
      status: 502,
    });

    fetchWithTimeoutMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: "Locked KYC" }), { status: 409 }),
    );
    await expect(
      removePortalKycDocument({ matterId: "m-1", clientId: "c-1", documentId: "kyc-1" }),
    ).rejects.toMatchObject({ detail: "Locked KYC", status: 409 });

    fetchWithTimeoutMock.mockResolvedValueOnce(new Response("err", { status: 500 }));
    await expect(
      removePortalKycDocument({ matterId: "m-1", clientId: "c-1", documentId: "kyc-1" }),
    ).rejects.toMatchObject({ detail: "Could not remove the document.", status: 500 });
  });
});

describe("outside-counsel-workflow.ts API client", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    apiDownloadRequestMock.mockReset();
    fetchWithTimeoutMock.mockReset();
    saveBlobMock.mockReset();
    apiRequestMock.mockResolvedValue({ ok: true });
    document.cookie = "caseops_portal_csrf=oc-csrf-9; path=/";
  });

  afterEach(() => {
    document.cookie = "caseops_portal_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  });

  it("covers firm OC profiles, grants, tasks, submissions, downloads, and extended invoices", async () => {
    await fetchOutsideCounselProfileDetail("oc/1");
    await invitePortalUserWithTasks({
      email: "oc@firm.in",
      fullName: "Advocate",
      role: "outside_counsel",
      matterIds: ["m-1"],
      canUpload: true,
      canInvoice: true,
      canReply: true,
    });
    await fetchAdminMatterPortalGrants();
    await fetchAdminMatterPortalGrants({ matterId: "m-1", role: "client", includeRevoked: true });
    await revokeMatterPortalGrant({ grantId: "g-1" });
    await fetchFirmMatterOcTasks("m-1");
    await fetchFirmMatterOcTasks("m-1", { counselId: "oc-1", status: "pending" });
    await createFirmMatterOcTask("m-1", {
      portal_user_id: "pu-1",
      title: "Draft reply",
      priority: "high",
      requires_document: true,
    });
    await fetchFirmMatterOcSubmissions("m-1");
    await fetchFirmMatterOcSubmissions("m-1", {
      counselId: "oc-1",
      taskId: "t-1",
      reviewStatus: "submitted_for_review",
      submittedFrom: "2026-12-01",
      submittedTo: "2026-12-19",
      q: "affidavit",
    });
    await reviewFirmOcTask({ matterId: "m-1", taskId: "t-1", decision: "approve" });
    await reassignFirmOcTask({ matterId: "m-1", taskId: "t-1", newPortalUserId: "pu-2" });
    await cancelFirmOcTask({ matterId: "m-1", taskId: "t-1", reason: "Settled" });
    await fetchPortalOcTasks("m-1");
    await fetchMatterInvoicesExtended("m-1");
    await updateMatterDraftInvoice({ matterId: "m-1", invoiceId: "inv-1", patch: { notes: "Updated" } });
    await issueOcOrDraftInvoice({ matterId: "m-1", invoiceId: "inv-1" });
    await rejectMatterInvoice({ matterId: "m-1", invoiceId: "inv-1", rejectionReason: "Duplicate" });
    await voidOcMatterInvoice({ matterId: "m-1", invoiceId: "inv-1" });
    await recordMatterInvoicePayment({
      matterId: "m-1",
      invoiceId: "inv-1",
      amountMinor: 50000,
      paidOn: "2026-12-15",
      paymentMode: "neft",
    });
    await reviseMatterInvoice({
      matterId: "m-1",
      invoiceId: "inv-1",
      lineItems: [{ description: "Revised fee", amount_minor: 45000 }],
    });

    expect(apiRequestMock).toHaveBeenCalledTimes(21);
    expect(portalOcTaskFilePreviewPath("m/1", "t/2", "f/3")).toBe(
      "/api/portal/oc/matters/m%2F1/tasks/t%2F2/files/f%2F3/download?inline=true",
    );

    const blob = new Blob(["pdf"], { type: "application/pdf" });
    apiDownloadRequestMock.mockResolvedValue({
      blob,
      headers: new Headers({ "content-disposition": 'attachment; filename="reply.pdf"' }),
    });
    await downloadFirmOcTaskFile({ matterId: "m-1", taskId: "t-1", fileId: "f-1", fallbackFilename: "doc" });
    await downloadPortalOcTaskFile({ matterId: "m-1", taskId: "t-1", fileId: "f-1", fallbackFilename: "doc" });
    apiDownloadRequestMock.mockResolvedValueOnce({ blob, headers: new Headers() });
    await downloadPortalOcReferenceDoc({
      matterId: "m-1",
      taskId: "t-1",
      attachmentId: "att-1",
      fallbackFilename: "ref",
    });
    expect(saveBlobMock).toHaveBeenCalledTimes(3);
  });

  it("covers OC portal JSON mutations, multipart uploads, 204 deletes, and error responses", async () => {
    const file = new File(["draft"], "reply.pdf", { type: "application/pdf" });

    fetchWithTimeoutMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ id: "t-1", status: "in_progress" }), { status: 200 }),
    );
    await startPortalOcTask("m-1", "t-1");

    fetchWithTimeoutMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ id: "f-1" }), { status: 200 }),
    );
    await uploadPortalOcTaskFile("m-1", "t-1", file);

    fetchWithTimeoutMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ id: "f-2" }), { status: 200 }),
    );
    await replacePortalOcTaskFile("m-1", "t-1", "f-1", file);

    fetchWithTimeoutMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await deletePortalOcTaskFile("m-1", "t-1", "f-2");

    fetchWithTimeoutMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ id: "t-1", status: "submitted_for_review" }), { status: 200 }),
    );
    await submitPortalOcTask("m-1", "t-1", "Ready for review");

    fetchWithTimeoutMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ id: "inv-2" }), { status: 200 }),
    );
    await submitPortalOcInvoiceWithTasks("m-1", {
      invoice_number: "OC-2",
      issued_on: "2026-12-10",
      currency: "INR",
      line_items: [{ description: "Fee", amount_minor: 20000 }],
      linked_task_ids: ["t-1"],
    });

    // Error paths for portalJsonRequest and portalMultipartUpload (object detail + non-JSON)
    fetchWithTimeoutMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: { code: "locked" } }), { status: 422 }),
    );
    await expect(submitPortalOcTask("m-1", "t-1")).rejects.toMatchObject({
      detail: '{"code":"locked"}',
      status: 422,
    });

    fetchWithTimeoutMock.mockResolvedValueOnce(new Response("err", { status: 500 }));
    await expect(startPortalOcTask("m-1", "t-1")).rejects.toMatchObject({
      detail: "Portal request failed.",
      status: 500,
    });

    fetchWithTimeoutMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: "File too large" }), { status: 413 }),
    );
    await expect(uploadPortalOcTaskFile("m-1", "t-1", file)).rejects.toMatchObject({
      detail: "File too large",
      status: 413,
    });

    fetchWithTimeoutMock.mockResolvedValueOnce(new Response("err", { status: 503 }));
    await expect(replacePortalOcTaskFile("m-1", "t-1", "f-1", file)).rejects.toMatchObject({
      detail: "Portal upload failed.",
      status: 503,
    });
  });
});
