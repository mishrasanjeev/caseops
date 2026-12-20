import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const apiRequestMock = vi.fn();
const createDraftMock = vi.fn();
const listMattersMock = vi.fn();

vi.mock("@/lib/api/client", () => ({
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
}));

vi.mock("@/lib/api/endpoints-drafting", () => ({
  createDraft: (...args: unknown[]) => createDraftMock(...args),
}));

vi.mock("@/lib/api/endpoints-matters", () => ({
  listMatters: (...args: unknown[]) => listMattersMock(...args),
}));

import { LegalHandoffBar } from "@/components/research/LegalHandoffBar";

function withQuery(node: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

describe("LegalHandoffBar", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    createDraftMock.mockReset();
    listMattersMock.mockReset();
  });

  it("fires zero mount requests, loads matters on demand, saves a note, creates a draft, and links to Ask Workspace", async () => {
    listMattersMock.mockResolvedValue({
      matters: [
        { id: "m-10", matter_code: "ARB-10", title: "Apex v. Orion" },
      ],
      next_cursor: null,
    });
    apiRequestMock.mockResolvedValue({ id: "note-1" });
    createDraftMock.mockResolvedValue({ id: "draft-88" });

    render(
      withQuery(
        <LegalHandoffBar
          title="Section 34 limitation research"
          summaryBody="Condonation beyond 30 days after 3 months is barred."
          assistantPrompt="Draft Section 34 limitation objection"
        />,
      ),
    );

    // Zero mount GET /api/matters/ calls until user opens a matter-targeted action
    expect(listMattersMock).not.toHaveBeenCalled();

    const askLink = screen.getByTestId("legal-handoff-bar-ask-workspace");
    expect(askLink).toHaveAttribute(
      "href",
      "/app/assistant?q=Draft+Section+34+limitation+objection",
    );

    // 1. Save to matter via on-demand matter picker
    fireEvent.click(screen.getByTestId("legal-handoff-bar-save-to-matter"));
    await waitFor(() => expect(listMattersMock).toHaveBeenCalledTimes(1));
    const select = await screen.findByTestId("legal-handoff-bar-matter-select");
    await waitFor(() =>
      expect(screen.getByRole("option", { name: /ARB-10/ })).toBeInTheDocument(),
    );
    fireEvent.change(select, { target: { value: "m-10" } });
    fireEvent.click(screen.getByTestId("legal-handoff-bar-confirm-action"));

    await waitFor(() =>
      expect(apiRequestMock).toHaveBeenCalledWith("/api/matters/m-10/notes", {
        method: "POST",
        body: {
          body: "Section 34 limitation research\n\nCondonation beyond 30 days after 3 months is barred.",
        },
      }),
    );
    expect(
      await screen.findByTestId("legal-handoff-bar-saved-matter-link"),
    ).toHaveAttribute("href", "/app/matters/m-10");

    // 2. Open in drafting creates draft and exposes link
    fireEvent.click(screen.getByTestId("legal-handoff-bar-open-in-drafting"));
    fireEvent.click(await screen.findByTestId("legal-handoff-bar-confirm-action"));
    await waitFor(() =>
      expect(createDraftMock).toHaveBeenCalledWith({
        matterId: "m-10",
        title: "Section 34 limitation research",
        draftType: "memo",
        facts: {
          research_notes: "Condonation beyond 30 days after 3 months is barred.",
          source_title: "Section 34 limitation research",
        },
      }),
    );
    expect(
      await screen.findByTestId("legal-handoff-bar-created-draft-link"),
    ).toHaveAttribute("href", "/app/matters/m-10/drafts/draft-88");
  });

  it("executes immediately without opening a picker when fixedMatterId and onSaveToMatterOverride are provided", async () => {
    const saveOverride = vi.fn().mockResolvedValue(undefined);
    createDraftMock.mockResolvedValue({ id: "draft-fixed" });

    render(
      withQuery(
        <LegalHandoffBar
          title="Matter recommendations"
          summaryBody="File rejoinder before Friday."
          fixedMatterId="m-fixed"
          onSaveToMatterOverride={saveOverride}
        />,
      ),
    );

    fireEvent.click(screen.getByTestId("legal-handoff-bar-save-to-matter"));
    await waitFor(() => expect(saveOverride).toHaveBeenCalledWith("m-fixed"));
    expect(listMattersMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("legal-handoff-bar-open-in-drafting"));
    await waitFor(() =>
      expect(createDraftMock).toHaveBeenCalledWith(
        expect.objectContaining({ matterId: "m-fixed" }),
      ),
    );
  });
});
