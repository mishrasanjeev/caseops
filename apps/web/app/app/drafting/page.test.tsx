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

import DraftingHubPage from "@/app/app/drafting/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("DraftingHubPage", () => {
  beforeEach(() => {
    listMattersMock.mockReset();
  });

  it("renders the Drafting studio header and lists matters as drafting entry-points", async () => {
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
    render(withClient(<DraftingHubPage />));
    expect(screen.getByText(/Drafting studio/i)).toBeInTheDocument();
    await waitFor(() => expect(listMattersMock).toHaveBeenCalled());
    expect(await screen.findByText(/Acme v Smith/i)).toBeInTheDocument();
  });

  it("with no matter, says why in one sentence and gives one button to a person who may create one", async () => {
    canCreateMatter.current = true;
    try {
      listMattersMock.mockResolvedValue({ matters: [], next_cursor: null });
      render(withClient(<DraftingHubPage />));
      expect(await screen.findByText("Every draft belongs to a matter, so create a matter to start drafting.")).toBeVisible();
      expect(screen.getByRole("link", { name: "New matter" })).toHaveAttribute("href", "/app/matters?new=1");
    } finally {
      canCreateMatter.current = false;
    }
  });

  it("with no matter, tells a person who cannot create one whom to ask, with no button", async () => {
    listMattersMock.mockResolvedValue({ matters: [], next_cursor: null });
    render(withClient(<DraftingHubPage />));
    // True whether the firm has no matter or has many this person cannot open.
    expect(await screen.findByText("There is no matter you can open yet. Ask a workspace admin to create one or add you to one.")).toBeVisible();
    expect(screen.getByText("No matters to show")).toBeVisible();
    expect(screen.queryByRole("link", { name: "New matter" })).not.toBeInTheDocument();
  });

  it("surfaces an error state when listMatters fails", async () => {
    listMattersMock.mockRejectedValue(new Error("network"));
    render(withClient(<DraftingHubPage />));
    expect(
      await screen.findByText(/Could not load matters/i),
    ).toBeInTheDocument();
  });
});
