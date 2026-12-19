import { beforeEach, describe, expect, it, vi } from "vitest";

const { apiRequestMock } = vi.hoisted(() => ({
  apiRequestMock: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: apiRequestMock,
}));

import {
  checkinDocumentToDms,
  createAgentWorkflowTemplate,
  createESignHandoff,
  decideAgentWorkflowRun,
  fetchAgentWorkflowCatalog,
  fetchAgentWorkflowRunDetail,
  fetchAgentWorkflowRuns,
  fetchAgentWorkflowTemplates,
  fetchAudioTranscripts,
  fetchEnterpriseConnectors,
  fetchGoogleWorkspaceExportMap,
  fetchOfficeAddinManifestXml,
  fileOutlookEmailToMatter,
  ingestAudioTranscript,
  runEnterpriseConnectorSync,
  runWordCitationVerify,
  runWordPlaybookReview,
  runWordProofread,
  searchAudioTranscripts,
  startAgentWorkflowRun,
  upsertEnterpriseConnector,
} from "./workflows-office-dms";

describe("workflows-office-dms API client", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    apiRequestMock.mockResolvedValue({ ok: true });
  });

  it("calls agentic workflow catalog, templates, runs, decisions, and audio transcript endpoints", async () => {
    await fetchAgentWorkflowCatalog();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/agentic-workflows/catalog");

    await fetchAgentWorkflowCatalog("all");
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/agentic-workflows/catalog");

    await fetchAgentWorkflowCatalog("litigation");
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/agentic-workflows/catalog?category=litigation",
    );

    await fetchAgentWorkflowTemplates();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/agentic-workflows/templates");

    const tplPayload = {
      name: "Bail Review Flow",
      category: "litigation" as const,
      description: "Verify citations and draft bail reply",
      steps: [{ step_id: "s1", node_type: "hybrid_research" as const, title: "Research", depends_on: [] }],
    };
    await createAgentWorkflowTemplate(tplPayload);
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/agentic-workflows/templates", {
      method: "POST",
      body: tplPayload,
    });

    await fetchAgentWorkflowRuns();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/agentic-workflows/runs");

    await fetchAgentWorkflowRuns("m/10");
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/agentic-workflows/runs?matter_id=m%2F10");

    await startAgentWorkflowRun({ builtin_template_key: "due_diligence", auto_approve: false });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/agentic-workflows/runs", {
      method: "POST",
      body: { builtin_template_key: "due_diligence", auto_approve: false },
    });

    await fetchAgentWorkflowRunDetail("run/5");
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/agentic-workflows/runs/run%2F5");

    await decideAgentWorkflowRun("run/5", { approved: true, note: "Proceed" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/agentic-workflows/runs/run%2F5/decision", {
      method: "POST",
      body: { approved: true, note: "Proceed" },
    });

    await fetchAudioTranscripts();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/agentic-workflows/audio-transcripts");

    await fetchAudioTranscripts("m/10");
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/agentic-workflows/audio-transcripts?matter_id=m%2F10",
    );

    const ingestPayload = {
      title: "Cross-examination Day 1",
      recording_kind: "court_hearing" as const,
      language_code: "hi-IN" as const,
      transcript_or_caption_text: "Witness stated receipt was signed.",
    };
    await ingestAudioTranscript(ingestPayload);
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/agentic-workflows/audio-transcripts", {
      method: "POST",
      body: ingestPayload,
    });

    await searchAudioTranscripts("receipt");
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/agentic-workflows/audio-transcripts/search?q=receipt",
    );

    await searchAudioTranscripts("receipt", "m-9");
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/agentic-workflows/audio-transcripts/search?q=receipt&matter_id=m-9",
    );
  });

  it("calls Word/Outlook add-in, enterprise connectors, DMS check-in, eSign, and Drive export map endpoints", async () => {
    await fetchOfficeAddinManifestXml();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/office-dms/addin/manifest.xml", {
      headers: { Accept: "application/xml" },
    });

    await fetchOfficeAddinManifestXml("https://app.caseops.in");
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/office-dms/addin/manifest.xml?app_base_url=https%3A%2F%2Fapp.caseops.in",
      { headers: { Accept: "application/xml" } },
    );

    await runWordPlaybookReview({
      document_text: "MSA text",
      party_stance: "customer",
      contract_type: "msa",
    });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/office-dms/addin/word/review", {
      method: "POST",
      body: { document_text: "MSA text", party_stance: "customer", contract_type: "msa" },
    });

    await runWordCitationVerify({ document_text: "See Section 420 IPC." });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/office-dms/addin/word/verify-citations", {
      method: "POST",
      body: { document_text: "See Section 420 IPC." },
    });

    await runWordProofread({ document_text: "The Company shall pay." });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/office-dms/addin/word/proofread", {
      method: "POST",
      body: { document_text: "The Company shall pay." },
    });

    const emailPayload = {
      matter_id: "m-1",
      subject: "Hearing adjourned",
      sender: "opposing@firm.in",
      body_text: "Listed on 12-01-2027.",
      attachment_names: ["order.pdf"],
    };
    await fileOutlookEmailToMatter(emailPayload);
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/office-dms/addin/outlook/file-email", {
      method: "POST",
      body: emailPayload,
    });

    await fetchEnterpriseConnectors();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/office-dms/connectors");

    const connPayload = {
      display_name: "iManage Cloud",
      status: "active" as const,
      mirror_ethical_walls: true,
    };
    await upsertEnterpriseConnector("imanage/prod", connPayload);
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/office-dms/connectors/imanage%2Fprod", {
      method: "PUT",
      body: connPayload,
    });

    await runEnterpriseConnectorSync("imanage/prod", { matter_id: "m-1" });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/office-dms/connectors/imanage%2Fprod/sync",
      { method: "POST", body: { matter_id: "m-1" } },
    );

    const checkinPayload = {
      matter_id: "m-1",
      document_title: "Petition v2",
      filename: "petition-v2.docx",
      content_text_or_ooxml: "content",
    };
    await checkinDocumentToDms("netdocuments", checkinPayload);
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/office-dms/connectors/netdocuments/dms-checkin",
      { method: "POST", body: checkinPayload },
    );

    const esignPayload = {
      provider_key: "aadhaar_esign" as const,
      document_title: "Board Resolution",
      signers: [{ name: "Director", email: "dir@acme.in" }],
    };
    await createESignHandoff(esignPayload);
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/office-dms/esign/handoff", {
      method: "POST",
      body: esignPayload,
    });

    await fetchGoogleWorkspaceExportMap();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/office-dms/gdrive/export-map");
  });
});
