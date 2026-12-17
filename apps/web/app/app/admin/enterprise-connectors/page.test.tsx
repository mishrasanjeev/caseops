import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchConnectors: vi.fn(),
  upsertConnector: vi.fn(),
  runSync: vi.fn(),
  checkinDms: vi.fn(),
  createEsign: vi.fn(),
  fetchExportMap: vi.fn(),
  fetchManifest: vi.fn(),
  saveBlob: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/lib/api/workflows-office-dms", () => ({
  fetchEnterpriseConnectors: mocks.fetchConnectors,
  upsertEnterpriseConnector: mocks.upsertConnector,
  runEnterpriseConnectorSync: mocks.runSync,
  checkinDocumentToDms: mocks.checkinDms,
  createESignHandoff: mocks.createEsign,
  fetchGoogleWorkspaceExportMap: mocks.fetchExportMap,
  fetchOfficeAddinManifestXml: mocks.fetchManifest,
}));

vi.mock("@/lib/download", () => ({
  saveBlob: mocks.saveBlob,
}));

vi.mock("sonner", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
  },
}));

import EnterpriseConnectorsAdminPage from "./page";

function withClient(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

describe("EnterpriseConnectorsAdminPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.fetchConnectors.mockResolvedValue({
      connectors: [
        {
          id: "conn-1",
          company_id: "c-1",
          configured_by_membership_id: "m-1",
          provider_key: "imanage_work",
          provider_category: "legal_dms",
          display_name: "iManage Work 10 Legal DMS",
          status: "active",
          endpoint_url: "https://cloudimanage.com/work/api/v2",
          tenant_external_id: "CAB-01",
          mirror_ethical_walls: true,
          settings_json: {},
          last_synced_at: "2026-12-17T10:00:00Z",
          last_error: null,
          created_at: "2026-12-17T09:00:00Z",
          updated_at: "2026-12-17T10:00:00Z",
        },
      ],
      supported_providers: [],
    });
    mocks.fetchExportMap.mockResolvedValue({
      exports: [
        {
          source_mime_type: "application/vnd.google-apps.document",
          target_format: "DOCX",
          target_mime_type:
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          file_extension: ".docx",
        },
        {
          source_mime_type: "application/vnd.google-apps.spreadsheet",
          target_format: "XLSX",
          target_mime_type:
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          file_extension: ".xlsx",
        },
        {
          source_mime_type: "application/vnd.google-apps.presentation",
          target_format: "PDF",
          target_mime_type: "application/pdf",
          file_extension: ".pdf",
        },
      ],
    });
    mocks.upsertConnector.mockResolvedValue({
      id: "conn-1",
      company_id: "c-1",
      configured_by_membership_id: "m-1",
      provider_key: "imanage_work",
      provider_category: "legal_dms",
      display_name: "iManage Work 10 Legal DMS",
      status: "active",
      endpoint_url: "https://cloudimanage.com/work/api/v2",
      tenant_external_id: "CAB-01",
      mirror_ethical_walls: true,
      settings_json: {},
      last_synced_at: null,
      last_error: null,
      created_at: "2026-12-17T09:00:00Z",
      updated_at: "2026-12-17T10:00:00Z",
    });
    mocks.runSync.mockResolvedValue({
      provider_key: "imanage_work",
      connector_status: "active",
      synced_at: "2026-12-17T10:05:00Z",
      workspace_target: "matter-cabinet-m1",
      ethical_wall_acl: {
        matter_id: "m1",
        restricted_access: true,
        excluded_membership_ids: ["walled-user-1"],
        excluded_team_ids: [],
        granted_membership_ids: ["partner-1"],
        granted_team_ids: [],
        policy_digest_sha256: "a".repeat(64),
      },
      google_export_resolutions: [],
      preview_items: [],
    });
    mocks.checkinDms.mockResolvedValue({
      provider_key: "imanage_work",
      matter_id: "m1",
      dms_document_number: "IMANAGE_WORK-998877",
      version_number: 2,
      content_sha256: "b".repeat(64),
      cabinet_or_library_id: "CAB-01",
      checked_in_at_dmy: "17-12-2026",
      ethical_wall_acl_mirrored: true,
      ethical_wall_acl: null,
    });
    mocks.createEsign.mockResolvedValue({
      provider_key: "aadhaar_esign",
      envelope_id: "env-aadhaar-esign-1234",
      status: "handoff_ready",
      matter_id: null,
      document_title: "Settlement & Non-Disclosure Agreement",
      document_sha256: "c".repeat(64),
      signing_ceremony_url: "https://esign-esp.caseops.invalid/ceremony/env-1234",
      compliance_profile: {},
      signers: [],
      created_at_dmy: "17-12-2026",
    });
    mocks.fetchManifest.mockResolvedValue("<OfficeApp />");
  });

  it("configures DMS connectors with Ethical-Wall ACL Mirroring, runs eSign handoff, and displays Google Workspace export map", async () => {
    const user = userEvent.setup();
    render(withClient(<EnterpriseConnectorsAdminPage />));

    expect(
      await screen.findByText("application/vnd.google-apps.document"),
    ).toBeInTheDocument();
    expect(screen.getByText("DOCX (.docx)")).toBeInTheDocument();

    await user.click(screen.getByTestId("save-connector-btn"));
    await waitFor(() => {
      expect(mocks.upsertConnector).toHaveBeenCalledWith(
        "imanage_work",
        expect.objectContaining({ mirror_ethical_walls: true }),
      );
    });

    await user.click(screen.getByTestId("test-connector-sync-btn"));
    expect(await screen.findByTestId("connector-sync-preview")).toBeInTheDocument();
    expect(screen.getByText(/Excluded Memberships: 1/)).toBeInTheDocument();

    await user.type(screen.getByLabelText("Matter ID"), "m1");
    await user.click(screen.getByTestId("dms-checkin-btn"));
    expect(await screen.findByTestId("dms-checkin-result")).toBeInTheDocument();

    await user.click(screen.getByTestId("create-esign-btn"));
    expect(await screen.findByTestId("esign-handoff-result")).toBeInTheDocument();
    expect(screen.getByText(/env-aadhaar-esign-1234/)).toBeInTheDocument();
  });
});
