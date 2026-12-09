import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { listMattersMock } = vi.hoisted(() => ({
  listMattersMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  listMatters: listMattersMock,
}));

const { canCreateMatter } = vi.hoisted(() => ({ canCreateMatter: { current: false } }));
vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => capability === "matters:create" && canCreateMatter.current,
}));

import RecommendationsHubPage from "@/app/app/recommendations/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("RecommendationsHubPage", () => {
  beforeEach(() => {
    listMattersMock.mockReset();
  });

  it("renders the Recommendations header and a row per matter", async () => {
    listMattersMock.mockResolvedValue({
      matters: [
        {
          id: "m1",
          matter_code: "ACME-1",
          title: "Acme v Smith",
          status: "active",
          practice_area: "Commercial",
          forum_level: "high_court",
          next_hearing_on: null,
          created_at: "2026-04-01T00:00:00Z",
          updated_at: "2026-04-15T00:00:00Z",
        },
      ],
    });
    render(withClient(<RecommendationsHubPage />));
    // PageHeader renders the same word as both eyebrow and title here,
    // so anchor on the heading role specifically.
    expect(
      screen.getByRole("heading", { name: /Recommendations/i }),
    ).toBeInTheDocument();
    await waitFor(() => expect(listMattersMock).toHaveBeenCalled());
    expect(await screen.findByText(/Acme v Smith/i)).toBeInTheDocument();
  });

  it("with no matter, says why in one sentence and gives one button to a person who may create one", async () => {
    canCreateMatter.current = true;
    try {
      listMattersMock.mockResolvedValue({ matters: [], next_cursor: null });
      render(withClient(<RecommendationsHubPage />));
      expect(await screen.findByText("Create a matter to start generating recommendations.")).toBeVisible();
      expect(screen.getByRole("link", { name: "New matter" })).toHaveAttribute("href", "/app/matters?new=1");
    } finally {
      canCreateMatter.current = false;
    }
  });

  it("with no matter, tells a person who cannot create one whom to ask, with no button", async () => {
    listMattersMock.mockResolvedValue({ matters: [], next_cursor: null });
    render(withClient(<RecommendationsHubPage />));
    expect(await screen.findByText("There is no matter you can open yet. Ask a workspace admin to create one or add you to one.")).toBeVisible();
    expect(screen.queryByRole("link", { name: "New matter" })).not.toBeInTheDocument();
  });

  it("surfaces an error state when listMatters fails", async () => {
    listMattersMock.mockRejectedValue(new Error("network"));
    render(withClient(<RecommendationsHubPage />));
    expect(
      await screen.findByText(/Could not load matters/i),
    ).toBeInTheDocument();
  });
});
