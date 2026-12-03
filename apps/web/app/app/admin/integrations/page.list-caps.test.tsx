import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/capabilities", () => ({ useCapability: () => true }));

import TenantIntegrationsPage from "@/app/app/admin/integrations/page";
import {
  googleDriveFiles,
  jsonResponse,
  mockBillingFetch,
  tenantIntegrationHealth,
} from "@/test/billing-fixtures";

const pad = (value: number) => String(value).padStart(2, "0");

// Cap (12) + 5: the panel listed 12 health records and hid the rest silently.
const HEALTH = Array.from({ length: 17 }, (_, index) => ({
  ...tenantIntegrationHealth.health[0],
  id: `health-${index + 1}`,
  provider: `provider-${pad(index + 1)}`,
}));

// Cap (5) + 5: the page asked for 10 files, said "Loaded 10", and showed 5.
const DRIVE_FILES = Array.from({ length: 10 }, (_, index) => ({
  ...googleDriveFiles.files[0],
  provider_file_id: `drive-file-${index + 1}`,
  name: `Drive file ${pad(index + 1)}.pdf`,
}));

describe("TenantIntegrationsPage list caps", () => {
  const fetchMock = vi.fn();
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    fetchMock.mockReset();
    mockBillingFetch(fetchMock);
    const fixtures = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/admin/integrations/health") && !url.includes("/check")) {
        return jsonResponse({ ...tenantIntegrationHealth, health: HEALTH });
      }
      if (url.includes("/api/drive/google/files")) {
        return jsonResponse({ ...googleDriveFiles, files: DRIVE_FILES });
      }
      return fixtures(input, init);
    });
    originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  function renderPage() {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    return render(
      <QueryClientProvider client={client}>
        <TenantIntegrationsPage />
      </QueryClientProvider>,
    );
  }

  it("states the connector health count and reaches every health record", async () => {
    renderPage();

    expect(await screen.findByText("provider-01")).toBeInTheDocument();
    const cap = screen.getByTestId("connector-health-cap");
    expect(within(cap).getByTestId("connector-health-cap-count")).toHaveTextContent(
      "Showing 12 of 17 health records.",
    );
    expect(screen.queryByText("provider-13")).not.toBeInTheDocument();

    fireEvent.click(within(cap).getByRole("button", { name: "Show all 17" }));

    for (const row of HEALTH) expect(screen.getByText(row.provider)).toBeInTheDocument();
  });

  it("shows every Drive file the stated count says was loaded", async () => {
    renderPage();

    fireEvent.click(await screen.findByTestId("google-drive-list-files"));

    expect(await screen.findByTestId("google-drive-message")).toHaveTextContent(
      "Loaded 10 recent Drive files.",
    );
    for (const file of DRIVE_FILES) expect(screen.getByText(file.name)).toBeInTheDocument();
  });
});
