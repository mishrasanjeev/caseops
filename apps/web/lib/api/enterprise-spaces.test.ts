import { beforeEach, describe, expect, it, vi } from "vitest";

const { apiRequestMock } = vi.hoisted(() => ({
  apiRequestMock: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: apiRequestMock,
}));

import {
  addSharedSpaceComment,
  addSharedSpaceItem,
  askSharedSpace,
  cosignOwnerProofWallPolicy,
  createDpdpJob,
  createSharedSpace,
  executeDpdpJob,
  getEnterpriseIamPolicy,
  getGcPanelDashboard,
  getSamlMetadataXml,
  getSharedSpaceDetail,
  getSiemPreview,
  initiateOwnerProofWallPolicy,
  issueScimBearerToken,
  listAccessReviewMembersCursor,
  listDpdpJobs,
  listLegalBenchSuites,
  listOwnerProofWallPolicies,
  listScimUsers,
  listSharedSpaces,
  patchScimUserStatus,
  provisionScimUser,
  runLegalBenchEvaluation,
  scanPromptDlp,
  submitZeroSeatBusinessIntake,
  updateEnterpriseIamPolicy,
  validateSamlOrOidcAssertion,
  verifyCmekEnvelope,
} from "./enterprise-spaces";

describe("enterprise-spaces API client", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    apiRequestMock.mockResolvedValue({ ok: true });
  });

  it("calls shared client spaces, GC panel, and zero-seat business intake endpoints", async () => {
    await listSharedSpaces();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/shared-spaces/");

    await listSharedSpaces("matter/42");
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/shared-spaces/?matter_id=matter%2F42");

    await createSharedSpace({ name: "Acme Closing Room", allow_shared_ai_qa: true });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/shared-spaces/", {
      method: "POST",
      body: { name: "Acme Closing Room", allow_shared_ai_qa: true },
    });

    await getSharedSpaceDetail("sp/1");
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/shared-spaces/sp%2F1");

    await addSharedSpaceItem("sp/1", { item_type: "document", title: "Draft SPA" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/shared-spaces/sp%2F1/items", {
      method: "POST",
      body: { item_type: "document", title: "Draft SPA" },
    });

    await addSharedSpaceComment("sp/1", { item_id: "item-1", body: "Looks aligned", stance: "accept" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/shared-spaces/sp%2F1/comments", {
      method: "POST",
      body: { item_id: "item-1", body: "Looks aligned", stance: "accept" },
    });

    await askSharedSpace("sp/1", "What is the closing date?");
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/shared-spaces/sp%2F1/ask", {
      method: "POST",
      body: { question: "What is the closing date?" },
    });

    await getGcPanelDashboard();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/shared-spaces/gc-panel");

    const intakePayload = {
      requester_name: "Priya",
      requester_email: "priya@acme.in",
      business_unit: "Sales",
      category: "contract_review" as const,
      title: "MSA Review",
      description: "Need markup by Friday",
    };
    await submitZeroSeatBusinessIntake("  Acme-Corp  ", intakePayload);
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/shared-spaces/business-intake/acme-corp",
      {
        method: "POST",
        body: intakePayload,
        token: "zero-seat-portal-intake",
      },
    );

    const tokenIntakePayload = { ...intakePayload, intake_token: "  tok-custom-99  " };
    await submitZeroSeatBusinessIntake("Acme", tokenIntakePayload);
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/shared-spaces/business-intake/acme",
      {
        method: "POST",
        body: tokenIntakePayload,
        token: "tok-custom-99",
      },
    );
  });

  it("calls IAM, SAML/OIDC, SCIM, and owner-proof ethical wall endpoints", async () => {
    await getEnterpriseIamPolicy();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/enterprise-security/iam-policy");

    const iamPayload = {
      sso_protocol: "saml2" as const,
      verified_domains: ["acme.in"],
      enforce_sso_only: true,
      scim_enabled: true,
      cmek_enabled: true,
      data_residency_region: "asia-south1",
      dlp_policy: {
        enabled: true,
        action: "redact" as const,
        detect_indian_pan: true,
        detect_aadhaar: true,
        detect_gstin: true,
        detect_contact_pii: true,
        detect_secrets: true,
        detect_mnpi: true,
        mnpi_codenames: ["Project Lotus"],
      },
      ip_allowlist_cidrs: ["10.0.0.0/24"],
      siem_config: {
        enabled: true,
        sink_provider: "splunk" as const,
        format: "cef" as const,
      },
    };
    await updateEnterpriseIamPolicy(iamPayload);
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/enterprise-security/iam-policy", {
      method: "PUT",
      body: iamPayload,
    });

    await getSamlMetadataXml();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/enterprise-security/saml/metadata.xml");

    await validateSamlOrOidcAssertion({ saml_xml: "<Assertion/>" });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/enterprise-security/saml/validate-assertion",
      { method: "POST", body: { saml_xml: "<Assertion/>" } },
    );

    await issueScimBearerToken();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/enterprise-security/scim/token", {
      method: "POST",
    });

    await listScimUsers();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/enterprise-security/scim/v2/Users");

    await listScimUsers('userName eq "a@b.com"');
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/enterprise-security/scim/v2/Users?filter=userName%20eq%20%22a%40b.com%22",
    );

    await provisionScimUser({ userName: "a@b.com", displayName: "A", role: "lawyer", active: true });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/enterprise-security/scim/v2/Users", {
      method: "POST",
      body: { userName: "a@b.com", displayName: "A", role: "lawyer", active: true },
    });

    await patchScimUserStatus("mem/1", false);
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/enterprise-security/scim/v2/Users/mem%2F1",
      {
        method: "PATCH",
        body: { Operations: [{ op: "Replace", path: "active", value: false }] },
      },
    );

    await listOwnerProofWallPolicies();
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/enterprise-security/ethical-walls/owner-proof",
    );

    await initiateOwnerProofWallPolicy("wall/7");
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/enterprise-security/ethical-walls/wall%2F7/owner-proof/initiate",
      { method: "POST", body: { enforce_on_owners: true } },
    );

    await initiateOwnerProofWallPolicy("wall/7", false);
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/enterprise-security/ethical-walls/wall%2F7/owner-proof/initiate",
      { method: "POST", body: { enforce_on_owners: false } },
    );

    await cosignOwnerProofWallPolicy("wall/7");
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/enterprise-security/ethical-walls/wall%2F7/owner-proof/cosign",
      { method: "POST" },
    );
  });

  it("calls access review cursor, CMEK, DLP, SIEM, DPDP, and LegalBench endpoints", async () => {
    await listAccessReviewMembersCursor();
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/enterprise-security/access-reviews/members-cursor",
    );

    await listAccessReviewMembersCursor({ limit: 50, cursor: "cur_2" });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/enterprise-security/access-reviews/members-cursor?limit=50&cursor=cur_2",
    );

    await verifyCmekEnvelope({ kms_key_uri: "projects/p/key", data_residency_region: "asia-south1" });
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/enterprise-security/cmek/verify-envelope",
      {
        method: "POST",
        body: { kms_key_uri: "projects/p/key", data_residency_region: "asia-south1" },
      },
    );

    await scanPromptDlp({ prompt_text: "PAN ABCDE1234F", action_override: "redact" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/enterprise-security/dlp/scan", {
      method: "POST",
      body: { prompt_text: "PAN ABCDE1234F", action_override: "redact" },
    });

    await getSiemPreview();
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/enterprise-security/siem/preview?format=cef&limit=25",
    );

    await getSiemPreview("json", 10);
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/enterprise-security/siem/preview?format=json&limit=10",
    );

    await listDpdpJobs();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/enterprise-security/dpdp/jobs");

    await createDpdpJob({ job_type: "dsar_export", data_principal_identifier: "user@acme.in" });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/enterprise-security/dpdp/jobs", {
      method: "POST",
      body: { job_type: "dsar_export", data_principal_identifier: "user@acme.in" },
    });

    await executeDpdpJob("job/99");
    expect(apiRequestMock).toHaveBeenLastCalledWith(
      "/api/enterprise-security/dpdp/jobs/job%2F99/execute",
      { method: "POST" },
    );

    await listLegalBenchSuites();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/enterprise-security/legalbench/suites");

    await runLegalBenchEvaluation();
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/enterprise-security/legalbench/run", {
      method: "POST",
      body: {},
    });

    await runLegalBenchEvaluation({ suite_ids: ["s1"], release_gate_threshold: 0.9 });
    expect(apiRequestMock).toHaveBeenLastCalledWith("/api/enterprise-security/legalbench/run", {
      method: "POST",
      body: { suite_ids: ["s1"], release_gate_threshold: 0.9 },
    });
  });
});
