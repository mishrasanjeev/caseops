import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/config";
import { driveCandidateListResponse, googleDriveStatusResponse } from "@/lib/api/schemas";

const mocks = vi.hoisted(() => ({
  status: vi.fn(),
  candidates: vi.fn(),
  review: vi.fn(),
  toast: vi.fn(),
  toastSuccess: vi.fn(),
  previewMeta: vi.fn(),
  previewContent: vi.fn(),
  saveBlob: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchGoogleDriveStatus: mocks.status,
  fetchDriveCandidates: mocks.candidates,
  reviewDriveCandidate: mocks.review,
  startGoogleDriveConnection: vi.fn(),
  syncGoogleDriveCandidates: vi.fn(),
}));

vi.mock("@/lib/api/mailbox-drive-preview", () => ({
  fetchDriveCandidatePreview: mocks.previewMeta,
  fetchDriveCandidateContent: mocks.previewContent,
}));

vi.mock("@/lib/download", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/download")>();
  return { ...actual, saveBlob: mocks.saveBlob };
});

vi.mock("sonner", () => ({
  toast: { error: mocks.toast, success: mocks.toastSuccess },
}));

import DrivePage from "./page";

describe("DrivePage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.status.mockResolvedValue(
      googleDriveStatusResponse.parse({
        provider: "google_drive",
        configured: true,
        missing_config_names: [],
        connections: [
          {
            id: "connection",
            company_id: "company",
            membership_id: "owner",
            provider: "google_drive",
            provider_account_id: "offline-owner",
            display_email: "drive-owner@example.com",
            status: "connected",
            scopes: ["https://www.googleapis.com/auth/drive.readonly"],
            connected_at: "2026-10-08T00:00:00Z",
            last_list_at: null,
            created_at: "2026-10-08T00:00:00Z",
            updated_at: "2026-10-08T00:00:00Z",
          },
        ],
      }),
    );
    mocks.candidates.mockResolvedValue(
      driveCandidateListResponse.parse({
        candidates: [
          {
            id: "candidate",
            company_id: "company",
            provider_file_id: "reviewed-file",
            provider_version: "2026-10-08T00:00:00+00:00",
            name: "reviewed.txt",
            provider: "google_drive",
            status: "new",
            suggested_matter_id: "matter",
            size_bytes: 25,
            mime_type: "text/plain",
            owner_display: "Priya Sharma",
            modified_time: "2026-10-08T00:00:00Z",
            folder_path: "reviewed-evidence",
            web_url: null,
            linked_matter_id: null,
            confidence: 1,
            imported_attachment_id: null,
            provenance: {},
            last_error_redacted: null,
            created_at: "2026-10-08T00:00:00Z",
            updated_at: "2026-10-08T00:00:00Z",
          },
        ],
        pending_count: 1,
      }),
    );
  });

  it("exports the Drive review queue page", () => {
    expect(DrivePage).toBeTypeOf("function");
  });

  it("refreshes connector state after Import rejects revoked Google consent", async () => {
    let status = "connected";
    mocks.status.mockImplementation(async () =>
      googleDriveStatusResponse.parse({
        provider: "google_drive",
        configured: true,
        missing_config_names: [],
        connections: [
          {
            id: "connection",
            company_id: "company",
            membership_id: "owner",
            provider: "google_drive",
            provider_account_id: "offline-owner",
            display_email: "drive-owner@example.com",
            status,
            scopes: ["https://www.googleapis.com/auth/drive.readonly"],
            connected_at: "2026-10-08T00:00:00Z",
            last_list_at: null,
            created_at: "2026-10-08T00:00:00Z",
            updated_at: "2026-10-08T00:00:00Z",
          },
        ],
      }),
    );
    mocks.review.mockImplementation(async () => {
      status = "error";
      throw new ApiError(
        409,
        "Google authorization expired or was revoked. Reconnect this account.",
        {},
      );
    });
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    render(
      <QueryClientProvider client={client}>
        <DrivePage />
      </QueryClientProvider>,
    );
    const sync = await screen.findByRole("button", { name: "Sync Google Drive" });
    await waitFor(() => expect(sync).toBeEnabled());
    await userEvent.click(await screen.findByRole("button", { name: /^Import$/ }));
    await waitFor(() => expect(mocks.status).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "authorization needs to be reconnected",
    );
    expect(screen.getByRole("button", { name: "Reconnect Google Drive" })).toBeEnabled();
    expect(sync).toBeDisabled();
    expect(mocks.review).toHaveBeenCalledTimes(1);
    expect(mocks.toast).toHaveBeenCalledWith(
      "Google authorization expired or was revoked. Reconnect this account.",
    );
  });

  it("BUG-049 & UDAY-02 opens Drive file preview modal with full text, metadata, and Open in Drive without any Download button", async () => {
    const user = userEvent.setup();
    const textBlob = new Blob(["Complete evidence statement line 1"], { type: "text/plain" });
    // jsdom Blob.text polyfill safeguard
    if (typeof textBlob.text !== "function") {
      Object.defineProperty(textBlob, "text", {
        value: async () => "Complete evidence statement line 1",
      });
    }
    mocks.previewMeta.mockResolvedValue({
      id: "candidate",
      provider: "google_drive",
      name: "reviewed.txt",
      mime_type: "text/plain",
      size_bytes: 34,
      owner_display: "Priya Sharma",
      modified_time: "2026-10-08T00:00:00Z",
      folder_path: "reviewed-evidence",
      web_url: "https://drive.google.com/file/d/reviewed-file/view",
      status: "new",
      imported_attachment_id: null,
      preview_kind: "text",
      preview_supported: true,
      content_available: true,
      unavailable_reason: null,
    });
    mocks.previewContent.mockResolvedValue({
      blob: textBlob,
      headers: new Headers({ "content-disposition": 'inline; filename="reviewed.txt"' }),
      contentType: "text/plain",
    });

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <DrivePage />
      </QueryClientProvider>,
    );

    const viewBtn = await screen.findByTestId("drive-view-candidate");
    await user.click(viewBtn);

    const dialog = await screen.findByTestId("drive-preview-dialog");
    expect(dialog).toBeInTheDocument();
    expect(await screen.findByTestId("drive-preview-text")).toHaveTextContent(
      "Complete evidence statement line 1",
    );
    expect(screen.getByTestId("drive-preview-owner")).toHaveTextContent("Priya Sharma");
    expect(screen.getByTestId("drive-preview-type")).toHaveTextContent("text/plain");

    // Open in Drive remains present with expected href; Download button is absent
    const openInDrive = within(dialog).getByRole("link", { name: /Open in Drive/i });
    expect(openInDrive).toHaveAttribute(
      "href",
      "https://drive.google.com/file/d/reviewed-file/view",
    );
    expect(within(dialog).queryByTestId("drive-preview-download")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /download/i })).toBeNull();
    expect(within(dialog).queryByRole("link", { name: /download/i })).toBeNull();
    expect(mocks.saveBlob).not.toHaveBeenCalled();

    // Viewing never calls reviewDriveCandidate
    expect(mocks.review).not.toHaveBeenCalled();
  });

  it("BUG-049 & UDAY-02 displays informative fallback without any Download button for unsupported formats", async () => {
    const user = userEvent.setup();
    mocks.previewMeta.mockResolvedValue({
      id: "candidate",
      provider: "google_drive",
      name: "archive.zip",
      mime_type: "application/zip",
      size_bytes: 4096,
      owner_display: "Priya Sharma",
      modified_time: "2026-10-08T00:00:00Z",
      folder_path: "reviewed-evidence",
      web_url: "https://drive.google.com/file/d/archive-zip/view",
      status: "new",
      imported_attachment_id: null,
      preview_kind: "unsupported",
      preview_supported: false,
      content_available: true,
      unavailable_reason: null,
    });

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <DrivePage />
      </QueryClientProvider>,
    );

    await user.click(await screen.findByTestId("drive-view-candidate"));
    const dialog = await screen.findByTestId("drive-preview-dialog");
    expect(await screen.findByTestId("drive-preview-unsupported")).toBeInTheDocument();
    expect(screen.getByText(/Inline preview is not supported/i)).toBeInTheDocument();
    expect(screen.getByText(/import this file into a matter/i)).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: /Open in Drive/i })).toHaveAttribute(
      "href",
      "https://drive.google.com/file/d/archive-zip/view",
    );
    expect(within(dialog).queryByTestId("drive-preview-download")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /download/i })).toBeNull();
    expect(mocks.previewContent).not.toHaveBeenCalled();
    expect(mocks.review).not.toHaveBeenCalled();
  });
});
