import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/config";

const { capabilityMock, fetchIpDocketMock, routeParams } = vi.hoisted(() => ({
  capabilityMock: vi.fn(),
  fetchIpDocketMock: vi.fn(),
  routeParams: { current: { docketId: "tm-docket/42" } as { docketId?: string } },
}));

vi.mock("next/navigation", () => ({
  useParams: () => routeParams.current,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => capabilityMock(capability),
}));

vi.mock("@/lib/api/endpoints", () => ({
  fetchIpDocket: fetchIpDocketMock,
}));

import TrademarkDocketDetailPage from "./page";

function renderWithQuery(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const SAMPLE_DOCKET = {
  id: "tm-docket/42",
  company_id: "co-1",
  matter_id: "matter-7",
  record_type: "trademark",
  title: "APEX LEGAL Word Mark",
  primary_identifier: "TM-2026-5510",
  status: "registered",
  is_active: true,
  lifecycle_version: 2,
  lifecycle_effective_at: null,
  lifecycle_reason: null,
  lifecycle_outcome: null,
  lifecycle_source: null,
  lifecycle_evidence_ref: null,
  successor_docket_id: null,
  restricted: false,
  access_policy_version: 1,
  current_version: 3,
  current_particulars: {
    id: "part-1",
    docket_id: "tm-docket/42",
    version: 3,
    form_key: "tm_a",
    form_version: "1",
    mark_kind: "word_mark",
    representation_json: { word_mark: "APEX LEGAL" },
    classes_json: [{ class_number: 45, specification: "Legal services" }],
    use_priority_json: null,
    parties_json: [{ role: "proprietor", name: "Apex Legal LLP" }],
    agent_json: null,
    filing_manifest_json: [],
    readiness_status: "ready",
    readiness_errors_json: [],
    finalized_at: null,
    created_at: "2026-10-01T10:00:00Z",
  },
  notice_links: [],
  evidence_candidates: [{ id: "ev-1" }],
  deadline_coverages: [{ id: "cov-1" }],
  deadline_incidents: [],
  title_interests: [],
  related_right_obligations: [],
  cost_items: [],
  created_at: "2026-10-01T10:00:00Z",
  updated_at: "2026-12-15T14:30:00Z",
};

describe("TrademarkDocketDetailPage", () => {
  beforeEach(() => {
    capabilityMock.mockReset();
    capabilityMock.mockReturnValue(true);
    fetchIpDocketMock.mockReset();
    fetchIpDocketMock.mockResolvedValue(SAMPLE_DOCKET);
    routeParams.current = { docketId: "tm-docket%2F42" };
  });

  it("loads the trademark docket and renders encoded deep-links into /app/ip?docket=...", async () => {
    renderWithQuery(<TrademarkDocketDetailPage />);

    expect(
      await screen.findByRole("heading", { level: 1, name: "APEX LEGAL Word Mark" }),
    ).toBeInTheDocument();
    expect(fetchIpDocketMock).toHaveBeenCalledWith("tm-docket/42", {
      signal: expect.any(AbortSignal),
    });
    expect(screen.getByTestId("trademark-open-workspace")).toHaveAttribute(
      "href",
      "/app/ip?docket=tm-docket%2F42",
    );
    expect(screen.getByTestId("trademark-link-documents")).toHaveAttribute(
      "href",
      "/app/ip?docket=tm-docket%2F42&tab=documents",
    );
    expect(screen.getByTestId("trademark-link-proceedings")).toHaveAttribute(
      "href",
      "/app/ip?docket=tm-docket%2F42&view=proceedings",
    );
    expect(screen.getByTestId("trademark-linked-matter")).toHaveAttribute(
      "href",
      "/app/matters/matter-7",
    );
    expect(screen.getByText("Class 45")).toBeInTheDocument();
    expect(screen.getByText("Apex Legal LLP")).toBeInTheDocument();
  });

  it("retries with includeInactive on 404 for archived/terminal dockets", async () => {
    fetchIpDocketMock
      .mockRejectedValueOnce(new ApiError(404, "Not found", null))
      .mockResolvedValueOnce({ ...SAMPLE_DOCKET, is_active: false, status: "abandoned" });

    renderWithQuery(<TrademarkDocketDetailPage />);

    expect(
      await screen.findByRole("heading", { level: 1, name: "APEX LEGAL Word Mark" }),
    ).toBeInTheDocument();
    expect(fetchIpDocketMock).toHaveBeenNthCalledWith(2, "tm-docket/42", {
      includeInactive: true,
      signal: expect.any(AbortSignal),
    });
  });

  it("blocks access and does not fetch when ip:read is missing", () => {
    capabilityMock.mockReturnValue(false);
    renderWithQuery(<TrademarkDocketDetailPage />);

    expect(screen.getByText("IP docket access required")).toBeInTheDocument();
    expect(fetchIpDocketMock).not.toHaveBeenCalled();
  });
});
