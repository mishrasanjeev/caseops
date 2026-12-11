import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { capabilityMock, getMock, updateMock, getTokenMock, updateTokenMock } = vi.hoisted(() => ({
  capabilityMock: vi.fn(),
  getMock: vi.fn(),
  updateMock: vi.fn(),
  getTokenMock: vi.fn(),
  updateTokenMock: vi.fn(),
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (cap: string) => capabilityMock(cap),
}));

vi.mock("@/lib/api/endpoints", () => ({
  getTenantAIPolicy: getMock,
  updateTenantAIPolicy: updateMock,
  getAITokenGovernance: getTokenMock,
  updateAITokenGovernance: updateTokenMock,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { TenantAIPolicyCard } from "@/components/app/TenantAIPolicyCard";

describe("TenantAIPolicyCard model-name hygiene (BUG-071)", () => {
  beforeEach(() => {
    capabilityMock.mockReset();
    getMock.mockReset();
    updateMock.mockReset();
    getTokenMock.mockReset();
    updateTokenMock.mockReset();
    capabilityMock.mockReturnValue(true);
    getMock.mockResolvedValue({
      company_id: "c-1",
      predictive_bench_strategy_enabled: false,
      workspace_assistant_enabled: true,
      policy_version: 1,
    });
    getTokenMock.mockResolvedValue({
      firm_quota_tokens: null,
      user_quota_tokens: null,
      warning_threshold_percent: 90,
      firm_state: "unlimited",
      firm_used_tokens: 4500,
      firm_remaining_tokens: null,
      top_users: [],
      usage_by_purpose_model: [
        {
          purpose: "contract_clause_extraction",
          provider: "openai",
          model: "gpt-5.1",
          used_tokens: 2500,
        },
        {
          purpose: "workspace_assistant",
          provider: "openai",
          model: "gpt-5.1-mini",
          used_tokens: 2000,
        },
      ],
    });
  });

  it("renders plain-language purpose labels without exposing internal AI model names", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <TenantAIPolicyCard />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Contract clause extraction")).toBeInTheDocument();
    expect(screen.getByText("Workspace assistant", { selector: "span" })).toBeInTheDocument();
    expect(screen.queryByText(/gpt-5\.1/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/openai/i)).not.toBeInTheDocument();
  });
});
