import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const pad = (value: number) => String(value).padStart(2, "0");

const { fetchDraftingTemplateMock, fetchDraftingSuggestionsMock } = vi.hoisted(() => ({
  fetchDraftingTemplateMock: vi.fn(),
  fetchDraftingSuggestionsMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  createDraft: vi.fn(),
  fetchDraftingSuggestions: fetchDraftingSuggestionsMock,
  fetchDraftingTemplate: fetchDraftingTemplateMock,
  previewDraft: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { DraftingStepper } from "@/components/drafting/DraftingStepper";

// Cap (3) + 5: the header showed three statutory bases and dropped the rest.
const BASES = Array.from({ length: 8 }, (_, index) => `Statutory basis ${pad(index + 1)}`);
// Cap (8) + 5: the bail template ships 11 section suggestions; 9+ were dropped.
const OPTIONS = Array.from({ length: 13 }, (_, index) => `Section ${pad(index + 1)}`);

function renderStepper() {
  fetchDraftingTemplateMock.mockResolvedValue({
    template_type: "bail",
    display_name: "Bail application",
    summary: "Regular bail application.",
    statutory_basis: BASES,
    step_groups: ["facts"],
    fields: [
      {
        name: "sections_charged",
        label: "Sections charged",
        kind: "string",
        required: false,
        placeholder: null,
        help_text: null,
        example: null,
        enum_options: null,
        step_group: "facts",
      },
    ],
    facts_model_json_schema: {},
  });
  fetchDraftingSuggestionsMock.mockResolvedValue({
    template_type: "bail",
    fields: [{ field_name: "sections_charged", label: "Sections charged", options: OPTIONS }],
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <DraftingStepper matterId="m1" templateType="bail" />
    </QueryClientProvider>,
  );
}

describe("DraftingStepper list caps", () => {
  it("shows every statutory basis of the template", async () => {
    renderStepper();

    expect(await screen.findByText("Bail application")).toBeInTheDocument();
    for (const basis of BASES) expect(screen.getByText(basis)).toBeInTheDocument();
  });

  it("states the suggestion count and reaches every suggestion", async () => {
    renderStepper();

    expect(await screen.findByTestId("suggest-sections_charged-Section 01")).toBeInTheDocument();
    const cap = screen.getByTestId("suggest-sections_charged-cap");
    expect(within(cap).getByTestId("suggest-sections_charged-cap-count")).toHaveTextContent(
      "Showing 8 of 13 suggestions.",
    );
    expect(screen.queryByTestId("suggest-sections_charged-Section 09")).not.toBeInTheDocument();

    fireEvent.click(within(cap).getByRole("button", { name: "Show all 13" }));

    for (const option of OPTIONS) {
      expect(screen.getByTestId(`suggest-sections_charged-${option}`)).toBeInTheDocument();
    }
  });
});
