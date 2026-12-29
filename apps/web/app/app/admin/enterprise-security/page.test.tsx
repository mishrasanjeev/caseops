import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  CursorAccessReviewPageResponse,
  DlpPromptScanResponse,
  DpdpComplianceJobListResponse,
  EnterpriseIamPolicyResponse,
  LegalBenchEvaluationReport,
  LegalBenchSuiteCatalogResponse,
  OwnerProofWallPolicyListResponse,
  ScimListResponse,
  SiemPreviewResponse,
} from "@/lib/api/enterprise-spaces";

const {
  getEnterpriseIamPolicyMock,
  updateEnterpriseIamPolicyMock,
  getSamlMetadataXmlMock,
  issueScimBearerTokenMock,
  listScimUsersMock,
  listOwnerProofWallPoliciesMock,
  initiateOwnerProofWallPolicyMock,
  listAccessReviewMembersCursorMock,
  verifyCmekEnvelopeMock,
  scanPromptDlpMock,
  getSiemPreviewMock,
  listDpdpJobsMock,
  executeDpdpJobMock,
  listLegalBenchSuitesMock,
  runLegalBenchEvaluationMock,
  listMatterEthicalWallsMock,
  toastErrorMock,
} = vi.hoisted(() => ({
  getEnterpriseIamPolicyMock: vi.fn(),
  updateEnterpriseIamPolicyMock: vi.fn(),
  getSamlMetadataXmlMock: vi.fn(),
  issueScimBearerTokenMock: vi.fn(),
  listScimUsersMock: vi.fn(),
  listOwnerProofWallPoliciesMock: vi.fn(),
  initiateOwnerProofWallPolicyMock: vi.fn(),
  listAccessReviewMembersCursorMock: vi.fn(),
  verifyCmekEnvelopeMock: vi.fn(),
  scanPromptDlpMock: vi.fn(),
  getSiemPreviewMock: vi.fn(),
  listDpdpJobsMock: vi.fn(),
  executeDpdpJobMock: vi.fn(),
  listLegalBenchSuitesMock: vi.fn(),
  runLegalBenchEvaluationMock: vi.fn(),
  listMatterEthicalWallsMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    error: toastErrorMock,
    success: vi.fn(),
  },
}));

vi.mock("@/lib/api/matter-ethical-walls", () => ({
  listMatterEthicalWalls: listMatterEthicalWallsMock,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: () => true,
}));

vi.mock("@/lib/api/enterprise-spaces", async (load) => ({
  ...(await load<typeof import("@/lib/api/enterprise-spaces")>()),
  getEnterpriseIamPolicy: getEnterpriseIamPolicyMock,
  updateEnterpriseIamPolicy: updateEnterpriseIamPolicyMock,
  getSamlMetadataXml: getSamlMetadataXmlMock,
  issueScimBearerToken: issueScimBearerTokenMock,
  listScimUsers: listScimUsersMock,
  listOwnerProofWallPolicies: listOwnerProofWallPoliciesMock,
  initiateOwnerProofWallPolicy: initiateOwnerProofWallPolicyMock,
  listAccessReviewMembersCursor: listAccessReviewMembersCursorMock,
  verifyCmekEnvelope: verifyCmekEnvelopeMock,
  scanPromptDlp: scanPromptDlpMock,
  getSiemPreview: getSiemPreviewMock,
  listDpdpJobs: listDpdpJobsMock,
  executeDpdpJob: executeDpdpJobMock,
  listLegalBenchSuites: listLegalBenchSuitesMock,
  runLegalBenchEvaluation: runLegalBenchEvaluationMock,
}));

import EnterpriseSecurityConsolePage from "@/app/app/admin/enterprise-security/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const SAMPLE_POLICY: EnterpriseIamPolicyResponse = {
  id: "pol-1",
  company_id: "comp-1",
  company_slug: "aster-legal",
  sso_protocol: "saml2",
  idp_provider: "okta",
  idp_entity_id: "https://idp.okta.com/aster",
  idp_sso_url: "https://aster.okta.com/sso/saml",
  has_idp_x509_cert: true,
  oidc_issuer_url: null,
  oidc_client_id: null,
  verified_domains: ["asterlegal.in"],
  enforce_sso_only: true,
  scim_enabled: true,
  has_scim_token: true,
  scim_last_sync_at: "2026-12-17T08:00:00Z",
  cmek_enabled: true,
  cmek_kms_key_uri:
    "gcp-kms://projects/aster/locations/asia-south1/keyRings/kr1/cryptoKeys/k1",
  data_residency_region: "asia-south1",
  dlp_policy: {
    enabled: true,
    action: "redact",
    detect_indian_pan: true,
    detect_aadhaar: true,
    detect_gstin: true,
    detect_contact_pii: true,
    detect_secrets: true,
    detect_mnpi: true,
    mnpi_codenames: ["HELIOS"],
  },
  ip_allowlist_cidrs: ["10.20.0.0/16"],
  siem_config: {
    enabled: true,
    sink_provider: "sentinel",
    format: "cef",
  },
  sp_entity_id:
    "https://app.caseops.in/api/enterprise-security/saml/aster-legal/metadata",
  sp_acs_url:
    "https://app.caseops.in/api/enterprise-security/saml/aster-legal/acs",
  sp_metadata_url: "/api/enterprise-security/saml/metadata.xml",
  updated_at: "2026-12-17T09:00:00Z",
};

const SAMPLE_SCIM: ScimListResponse = {
  schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
  totalResults: 1,
  startIndex: 1,
  itemsPerPage: 1,
  Resources: [
    {
      id: "mem-scim-1",
      userId: "usr-1",
      userName: "meera.iyer@asterlegal.in",
      displayName: "Meera Iyer",
      active: true,
      role: "partner",
    },
  ],
};

const SAMPLE_WALLS: OwnerProofWallPolicyListResponse = {
  policies: [
    {
      id: "cust-pol-1",
      company_id: "comp-1",
      ethical_wall_id: "wall-owner-1",
      matter_id: "mat-9",
      matter_code: "MAT-CONF-09",
      excluded_membership_id: "mem-owner-1",
      excluded_email: "managing.partner@asterlegal.in",
      excluded_role: "owner",
      primary_custodian_membership_id: "mem-admin-1",
      primary_custodian_name: "General Counsel Admin 1",
      secondary_custodian_membership_id: "mem-admin-2",
      secondary_custodian_name: "Ethics Partner Admin 2",
      enforce_on_owners: true,
      approval_status: "active",
      second_approved_at: "2026-12-17T09:45:00Z",
      created_at: "2026-12-17T09:30:00Z",
      updated_at: "2026-12-17T09:45:00Z",
    },
  ],
};

const SAMPLE_CURSOR: CursorAccessReviewPageResponse = {
  members: [
    {
      membership_id: "mem-1",
      user_id: "u-1",
      email: "meera.iyer@asterlegal.in",
      full_name: "Meera Iyer",
      role: "partner",
      is_active: true,
      active_grant_count: 4,
      active_wall_count: 1,
      created_at: "2026-11-15T10:00:00Z",
    },
  ],
  next_cursor: "eyJhZnRlcl9pZCI6Im1lbS0xIn0",
  has_more: true,
  limit: 50,
  returned_count: 1,
};

const SAMPLE_SIEM: SiemPreviewResponse = {
  format: "cef",
  sink_provider: "sentinel",
  event_count: 1,
  cef_lines: [
    "CEF:0|CaseOps|EnterpriseLegalOS|5.0|ethical_wall.owner_proof_cosigned|ethical_wall.owner_proof_cosigned|3|rt=1797490000000 outcome=success",
  ],
  json_events: [],
  generated_at: "2026-12-17T10:00:00Z",
};

const SAMPLE_DPDP: DpdpComplianceJobListResponse = {
  jobs: [
    {
      id: "dpdp-held-1",
      company_id: "comp-1",
      requested_by_membership_id: "mem-admin-1",
      approved_by_membership_id: null,
      job_type: "subject_erasure",
      data_principal_identifier: "held.witness@corp.in",
      status: "blocked_by_legal_hold",
      legal_hold_checked: true,
      blocking_hold_ids: ["lh-sebi-2026"],
      manifest: {},
      receipt_sha256: null,
      executed_at: null,
      created_at: "2026-12-17T10:00:00Z",
      updated_at: "2026-12-17T10:05:00Z",
    },
  ],
};

const SAMPLE_SUITES: LegalBenchSuiteCatalogResponse = {
  suites: [
    {
      suite_id: "shepards_hierarchy_polarity",
      suite_number: 1,
      title: "Shepard's Hierarchy & Polarity Entailment Traps",
      jurisdictions: ["India"],
      engine_under_test: "authority_treatments + quote_verifier",
      task_count: 6,
      description: "Evaluates Art. 141 coram & polarity traps.",
    },
  ],
  total_golden_tasks: 31,
  release_gate_threshold: 0.9,
};

const SAMPLE_DIRECTORY_WALLS = {
  walls: [
    {
      id: "wall-dir-1",
      matter_id: "mat-9",
      matter_code: "MAT-CONF-09",
      matter_title: "Project Helios M&A",
      excluded_membership_id: "mem-owner-1",
      excluded_full_name: "Managing Partner",
      excluded_email: "managing.partner@asterlegal.in",
      excluded_role: "owner" as const,
      excluded_membership_active: true,
      enforced: true,
      reason: "Conflict screen",
      created_by_membership_id: "mem-admin-1",
      created_by_full_name: "General Counsel Admin 1",
      created_at: "2026-12-17T09:00:00Z",
    },
  ],
  truncated: false,
};

describe("EnterpriseSecurityConsolePage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getEnterpriseIamPolicyMock.mockResolvedValue(SAMPLE_POLICY);
    listScimUsersMock.mockResolvedValue(SAMPLE_SCIM);
    listOwnerProofWallPoliciesMock.mockResolvedValue(SAMPLE_WALLS);
    listMatterEthicalWallsMock.mockResolvedValue(SAMPLE_DIRECTORY_WALLS);
    listAccessReviewMembersCursorMock.mockResolvedValue(SAMPLE_CURSOR);
    getSiemPreviewMock.mockResolvedValue(SAMPLE_SIEM);
    listDpdpJobsMock.mockResolvedValue(SAMPLE_DPDP);
    listLegalBenchSuitesMock.mockResolvedValue(SAMPLE_SUITES);
  });

  it("renders SAML 2.0 / SCIM 2.0 tab, previews SP metadata XML, and issues a one-time SCIM token", async () => {
    getSamlMetadataXmlMock.mockResolvedValueOnce(
      '<?xml version="1.0"?><md:EntityDescriptor entityID="https://app.caseops.in/saml"/>',
    );
    issueScimBearerTokenMock.mockResolvedValueOnce({
      token: "cs_scim_live_secret_token_once",
      token_prefix: "cs_scim_live_s",
      token_sha256: "a".repeat(64),
      scim_base_url: "/api/enterprise-security/scim/v2",
      issued_at: "2026-12-17T10:15:00Z",
    });

    render(withClient(<EnterpriseSecurityConsolePage />));

    await waitFor(() => {
      expect(screen.getByText("Meera Iyer")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId("preview-saml-metadata-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("saml-metadata-preview")).toHaveTextContent(
        "EntityDescriptor",
      );
    });

    fireEvent.click(screen.getByTestId("issue-scim-token-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("issued-scim-token-box")).toHaveTextContent(
        "cs_scim_live_secret_token_once",
      );
    });
  });

  it("navigates across Owner-Proof Walls, CMEK/DLP, Legal-Hold-Blocked DPDP, and LegalBench Scorecard tabs", async () => {
    const dlpRes: DlpPromptScanResponse = {
      allowed: true,
      action_applied: "redacted",
      risk_level: "critical",
      total_findings: 3,
      redacted_prompt:
        "Draft tax opinion for PAN [REDACTED:IN_PAN], Aadhaar [REDACTED:IN_AADHAAR]",
      findings: [],
      scanned_at: "2026-12-17T10:20:00Z",
    };
    scanPromptDlpMock.mockResolvedValueOnce(dlpRes);

    const lbReport: LegalBenchEvaluationReport = {
      run_id: "lb-20261217",
      release_gate_threshold: 0.9,
      release_gate_passed: true,
      aggregate_precision: 1.0,
      aggregate_recall: 1.0,
      aggregate_f1: 1.0,
      aggregate_rubric_score: 100.0,
      total_suites: 6,
      total_tasks: 31,
      total_passed_tasks: 31,
      total_latency_ms: 14.2,
      suites: [
        {
          suite_id: "shepards_hierarchy_polarity",
          suite_number: 1,
          title: "Shepard's Hierarchy & Polarity Entailment Traps",
          jurisdictions: ["India"],
          task_count: 6,
          passed_count: 6,
          precision: 1.0,
          recall: 1.0,
          f1: 1.0,
          rubric_score: 100.0,
          latency_ms: 2.1,
          suite_passed: true,
          tasks: [],
        },
      ],
      evaluated_at: "2026-12-17T10:25:00Z",
    };
    runLegalBenchEvaluationMock.mockResolvedValueOnce(lbReport);

    render(withClient(<EnterpriseSecurityConsolePage />));

    // Tab 2: Dual-Custodian Owner-Proof Walls & Cursor Access Reviews
    fireEvent.click(screen.getByTestId("tab-walls-reviews"));
    await waitFor(() => {
      expect(
        screen.getByTestId("owner-proof-policy-wall-owner-1"),
      ).toHaveTextContent("MAT-CONF-09");
    });
    expect(screen.getByText(/Joined 15-11-2026/)).toBeInTheDocument();

    // Tab 3: CMEK, DLP & SIEM
    fireEvent.click(screen.getByTestId("tab-cmek-dlp-siem"));
    await waitFor(() => {
      expect(screen.getByTestId("run-dlp-scan-btn")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("run-dlp-scan-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("dlp-scan-result")).toHaveTextContent(
        "[REDACTED:IN_PAN]",
      );
    });

    // Tab 4: India DPDP Act 2023 fail-closed Legal Hold view
    fireEvent.click(screen.getByTestId("tab-dpdp"));
    await waitFor(() => {
      expect(screen.getByTestId("dpdp-job-dpdp-held-1")).toHaveTextContent(
        "Blocked by legal hold",
      );
    });
    expect(screen.getByText(/lh-sebi-2026/)).toBeInTheDocument();

    // Tab 5: CaseOps LegalBench Runner
    fireEvent.click(screen.getByTestId("tab-legalbench"));
    await waitFor(() => {
      expect(screen.getByTestId("run-legalbench-btn")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId("run-legalbench-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("legalbench-scorecard")).toHaveTextContent(
        "GATE PASSED",
      );
    });
    expect(screen.getByText("100.0%")).toBeInTheDocument();
  });

  it("renders OIDC fields when OIDC is selected, saves Tab 3 DLP/SIEM settings, and requires confirmation before SCIM offboarding", async () => {
    updateEnterpriseIamPolicyMock.mockResolvedValue(SAMPLE_POLICY);
    render(withClient(<EnterpriseSecurityConsolePage />));

    await waitFor(() => {
      expect(screen.getByText("Meera Iyer")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByTestId("iam-sso-protocol"), {
      target: { value: "oidc" },
    });
    expect(screen.getByTestId("iam-oidc-issuer")).toBeInTheDocument();
    expect(screen.getByTestId("iam-oidc-client-id")).toBeInTheDocument();

    // Clicking Offboard opens ConfirmDialog instead of immediately deactivating
    fireEvent.click(screen.getByTestId("scim-offboard-mem-scim-1"));
    expect(
      await screen.findByTestId("confirm-scim-offboard-dialog"),
    ).toHaveTextContent("Offboard Meera Iyer?");

    // Tab 3 Save persists DLP enforcement mode and SIEM format
    fireEvent.click(screen.getByTestId("tab-cmek-dlp-siem"));
    fireEvent.change(screen.getByLabelText("DLP enforcement action"), {
      target: { value: "block" },
    });
    fireEvent.click(screen.getByText("Structured JSON"));
    fireEvent.click(screen.getByTestId("save-security-controls-btn"));

    await waitFor(() => {
      expect(updateEnterpriseIamPolicyMock).toHaveBeenCalledWith(
        expect.objectContaining({
          dlp_policy: expect.objectContaining({ action: "block" }),
          siem_config: expect.objectContaining({ format: "json" }),
        }),
      );
    });
  });

  it("queries listMatterEthicalWalls only on Tab 2, renders searchable ethical-wall picker, initiates Owner-Proof lock, and toasts errors", async () => {
    initiateOwnerProofWallPolicyMock.mockResolvedValueOnce(
      SAMPLE_WALLS.policies[0],
    );
    render(withClient(<EnterpriseSecurityConsolePage />));

    await waitFor(() => {
      expect(screen.getByText("Meera Iyer")).toBeInTheDocument();
    });
    // Must stay gated off while on Tab 1 (sso-scim)
    expect(listMatterEthicalWallsMock).not.toHaveBeenCalled();

    // Switch to Tab 2 (walls-reviews)
    fireEvent.click(screen.getByTestId("tab-walls-reviews"));
    await waitFor(() => {
      expect(listMatterEthicalWallsMock).toHaveBeenCalledWith(
        expect.anything(),
        { q: undefined },
      );
    });

    const wallSelect = screen.getByTestId(
      "owner-proof-wall-id-input",
    ) as HTMLSelectElement;
    await waitFor(() => {
      expect(wallSelect).toBeEnabled();
    });
    expect(wallSelect).toHaveTextContent(
      "MAT-CONF-09 · Managing Partner (Owner) — Conflict screen",
    );

    // Search filter queries server directory with q
    fireEvent.change(screen.getByTestId("owner-proof-wall-search"), {
      target: { value: "MAT-CONF-09" },
    });
    await waitFor(() => {
      expect(listMatterEthicalWallsMock).toHaveBeenCalledWith(
        expect.anything(),
        { q: "MAT-CONF-09" },
      );
      expect(wallSelect).toBeEnabled();
    });

    // Select wall and initiate Owner-Proof policy
    fireEvent.change(wallSelect, { target: { value: "wall-dir-1" } });
    expect(wallSelect.value).toBe("wall-dir-1");
    fireEvent.click(screen.getByTestId("initiate-owner-proof-btn"));
    await waitFor(() => {
      expect(initiateOwnerProofWallPolicyMock).toHaveBeenCalledWith(
        "wall-dir-1",
        true,
      );
    });

    // Failing mutation triggers both inline alert and toast.error
    initiateOwnerProofWallPolicyMock.mockRejectedValueOnce(
      new Error("Custodian conflict on wall initiation"),
    );
    fireEvent.change(wallSelect, { target: { value: "wall-dir-1" } });
    fireEvent.click(screen.getByTestId("initiate-owner-proof-btn"));
    await waitFor(() => {
      expect(toastErrorMock).toHaveBeenCalledWith(
        "Custodian conflict on wall initiation",
      );
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Custodian conflict on wall initiation",
    );
  });
});
