import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  createDraftMock,
  fetchDraftingPrefillMock,
  fetchDraftingSuggestionsMock,
  fetchDraftingTemplateMock,
  previewDraftMock,
  pushMock,
} = vi.hoisted(() => ({
  createDraftMock: vi.fn(),
  fetchDraftingPrefillMock: vi.fn(),
  fetchDraftingSuggestionsMock: vi.fn(),
  fetchDraftingTemplateMock: vi.fn(),
  previewDraftMock: vi.fn(),
  pushMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  createDraft: createDraftMock,
  fetchDraftingSuggestions: fetchDraftingSuggestionsMock,
  fetchDraftingTemplate: fetchDraftingTemplateMock,
  previewDraft: previewDraftMock,
}));

vi.mock("@/lib/api/drafting-enhancements", () => ({
  fetchDraftingPrefill: fetchDraftingPrefillMock,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { DraftingStepper } from "@/components/drafting/DraftingStepper";

const AFFIDAVIT_SCHEMA = {
  template_type: "affidavit",
  display_name: "Affidavit",
  summary: "Generic evidentiary affidavit.",
  statutory_basis: ["CPC Order XIX"],
  step_groups: ["deponent", "statement"],
  fields: [
    {
      name: "deponent_name",
      label: "Deponent's full name",
      kind: "string",
      required: true,
      placeholder: null,
      help_text: null,
      example: null,
      enum_options: null,
      step_group: "deponent",
    },
    {
      name: "deponent_age",
      label: "Age",
      kind: "number",
      required: true,
      placeholder: null,
      help_text: null,
      example: null,
      enum_options: null,
      step_group: "deponent",
    },
    {
      name: "deponent_occupation",
      label: "Occupation",
      kind: "string",
      required: true,
      placeholder: null,
      help_text: null,
      example: null,
      enum_options: null,
      step_group: "deponent",
    },
    {
      name: "deponent_address",
      label: "Address",
      kind: "text",
      required: true,
      placeholder: null,
      help_text: null,
      example: null,
      enum_options: null,
      step_group: "deponent",
    },
    {
      name: "statement_paragraphs",
      label: "Sworn statement paragraphs",
      kind: "text",
      required: true,
      placeholder: null,
      help_text: "One point per line; the drafter numbers them automatically.",
      example: null,
      enum_options: null,
      step_group: "statement",
    },
    {
      name: "sworn_place",
      label: "Place of swearing",
      kind: "string",
      required: true,
      placeholder: null,
      help_text: null,
      example: null,
      enum_options: null,
      step_group: "statement",
    },
    {
      name: "sworn_date",
      label: "Date of swearing",
      kind: "date",
      required: true,
      placeholder: null,
      help_text: null,
      example: null,
      enum_options: null,
      step_group: "statement",
    },
  ],
  facts_model_json_schema: {},
};

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("DraftingStepper (BUG-078 & BUG-113)", () => {
  beforeEach(() => {
    createDraftMock.mockReset();
    fetchDraftingPrefillMock.mockReset();
    fetchDraftingSuggestionsMock.mockReset();
    fetchDraftingTemplateMock.mockReset();
    previewDraftMock.mockReset();
    pushMock.mockReset();

    fetchDraftingTemplateMock.mockResolvedValue(AFFIDAVIT_SCHEMA);
    fetchDraftingSuggestionsMock.mockResolvedValue({
      template_type: "affidavit",
      fields: [],
    });
    fetchDraftingPrefillMock.mockResolvedValue({
      matter_id: "m-1",
      template_type: "affidavit",
      values: {
        deponent_name: "Rohan Deshmukh",
        deponent_address: "Plot 42, Okhla Industrial Estate, New Delhi 110020",
        sworn_place: "New Delhi",
        sworn_date: "2026-05-01",
      },
      sources: {
        deponent_name: "client.primary_contact_name",
        deponent_address: "client.address",
        sworn_place: "client.city",
        sworn_date: "tenant.today",
      },
      populated_count: 4,
      total_fields: 7,
    });
    createDraftMock.mockResolvedValue({ id: "d-new" });
  });

  it("BUG-078/113: dynamically auto-populates available fields in Solo mode and keeps unavailable fields blank", async () => {
    render(withClient(<DraftingStepper matterId="m-1" templateType="affidavit" solo />));

    expect(await screen.findByTestId("drafting-prefill-banner")).toHaveTextContent(
      "Auto-populated 4 fields from Matter & Workspace details",
    );
    expect(screen.getByLabelText(/Deponent's full name/)).toHaveValue("Rohan Deshmukh");
    expect(screen.getByLabelText(/Address/)).toHaveValue(
      "Plot 42, Okhla Industrial Estate, New Delhi 110020",
    );
    expect(screen.getByLabelText(/Place of swearing/)).toHaveValue("New Delhi");
    expect(screen.getByLabelText(/Date of swearing/)).toHaveValue("2026-05-01");
    // Never fabricates unavailable personal attributes.
    expect(screen.getByLabelText(/Age/)).toHaveValue("");
    expect(screen.getByLabelText(/Occupation/)).toHaveValue("");
  });

  it("BUG-113: enforces field-wise semantic validation for name, age, occupation, address, place, and date", async () => {
    const user = userEvent.setup({ delay: null });
    render(withClient(<DraftingStepper matterId="m-1" templateType="affidavit" solo />));

    await screen.findByTestId("drafting-prefill-banner");

    const nameInput = screen.getByLabelText(/Deponent's full name/);
    await user.clear(nameInput);
    await user.type(nameInput, "123456");

    const ageInput = screen.getByLabelText(/Age/);
    await user.type(ageInput, "abc");

    const occInput = screen.getByLabelText(/Occupation/);
    await user.type(occInput, "@@@###");

    const addrInput = screen.getByLabelText(/Address/);
    await user.clear(addrInput);
    await user.type(addrInput, "@@@###");

    const placeInput = screen.getByLabelText(/Place of swearing/);
    await user.clear(placeInput);
    await user.type(placeInput, "99999");

    const dateInput = screen.getByLabelText(/Date of swearing/);
    await user.clear(dateInput);
    await user.type(dateInput, "2099-01-01");

    await user.click(screen.getByTestId("drafting-solo-generate"));

    expect(
      await screen.findByText(/Deponent's full name must contain letters/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Age must be a whole number between 1 and 120/)).toBeInTheDocument();
    expect(screen.getByText(/Occupation must contain letters/)).toBeInTheDocument();
    expect(screen.getByText(/Address cannot contain only special characters/)).toBeInTheDocument();
    expect(screen.getByText(/Place of swearing must contain letters/)).toBeInTheDocument();
    expect(
      screen.getByText(/Date of swearing cannot be more than 30 days in the future/),
    ).toBeInTheDocument();
    expect(createDraftMock).not.toHaveBeenCalled();
  });

  it("BUG-113: auto-numbers sworn statement paragraphs, supports add/edit/remove, and submits cleanly", async () => {
    const user = userEvent.setup({ delay: null });
    render(withClient(<DraftingStepper matterId="m-1" templateType="affidavit" solo />));

    await screen.findByTestId("drafting-prefill-banner");

    await user.type(screen.getByLabelText(/Age/), "42");
    await user.type(screen.getByLabelText(/Occupation/), "Director");

    expect(screen.getByTestId("statement-paragraph-number-0")).toHaveTextContent("1.");
    await user.type(
      screen.getByTestId("statement-paragraph-input-0"),
      "Authorized signatory of Aster.",
    );
    await user.click(screen.getByTestId("statement-paragraph-add"));
    expect(screen.getByTestId("statement-paragraph-number-1")).toHaveTextContent("2.");
    await user.type(screen.getByTestId("statement-paragraph-input-1"), "Drop me.");
    await user.click(screen.getByTestId("statement-paragraph-add"));
    expect(screen.getByTestId("statement-paragraph-number-2")).toHaveTextContent("3.");
    await user.type(
      screen.getByTestId("statement-paragraph-input-2"),
      "Annexed invoices are true copies.",
    );

    // Remove paragraph 2 -> remaining paragraph 3 re-numbers to 2.
    await user.click(screen.getByTestId("statement-paragraph-remove-1"));
    expect(screen.getByTestId("statement-paragraph-number-1")).toHaveTextContent("2.");
    expect(screen.queryByTestId("statement-paragraph-row-2")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("drafting-solo-generate"));

    await waitFor(() => expect(createDraftMock).toHaveBeenCalledTimes(1));
    const call = createDraftMock.mock.calls[0][0];
    expect(call.facts.deponent_name).toBe("Rohan Deshmukh");
    expect(call.facts.deponent_age).toBe(42);
    expect(call.facts.statement_paragraphs).toBe(
      "1. Authorized signatory of Aster.\n2. Annexed invoices are true copies.",
    );
    expect(pushMock).toHaveBeenCalledWith("/app/matters/m-1/drafts/d-new");
  });

  it("BUG-078/113: Start Drafting multi-step flow pre-populates step 1 and blocks Next on invalid age", async () => {
    const user = userEvent.setup({ delay: null });
    render(withClient(<DraftingStepper matterId="m-1" templateType="affidavit" />));

    expect(await screen.findByTestId("drafting-prefill-banner")).toBeInTheDocument();
    expect(screen.getByLabelText(/Deponent's full name/)).toHaveValue("Rohan Deshmukh");

    await user.type(screen.getByLabelText(/Age/), "-5");
    await user.type(screen.getByLabelText(/Occupation/), "Director");
    await user.click(screen.getByRole("button", { name: /Next/ }));

    expect(
      await screen.findByText(/Age must be a positive whole number between 1 and 120/),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("statement-paragraphs-editor")).not.toBeInTheDocument();

    const ageInput = screen.getByLabelText(/Age/);
    await user.clear(ageInput);
    await user.type(ageInput, "35");
    await user.click(screen.getByRole("button", { name: /Next/ }));

    expect(await screen.findByTestId("statement-paragraphs-editor")).toBeInTheDocument();
    // BUG-006 consistency: breadcrumb buttons do not carry conflicting CSS capitalize class.
    expect(screen.getByTestId("step-deponent")).not.toHaveClass("capitalize");
  });

  it("BUG-004: classifies universal roles across string, identifier, court, numeric, date, and text fields", async () => {
    const { classifyDraftingFieldRole } = await import("@/components/drafting/DraftingStepper");
    const mk = (name: string, kind: "string" | "text" | "number" | "date" | "boolean" | "enum", label = name) => ({
      name,
      label,
      kind,
      required: true,
      placeholder: null,
      help_text: null,
      example: null,
      enum_options: null,
      step_group: "facts",
    });

    expect(classifyDraftingFieldRole(mk("petitioner_name", "string"))).toBe("name");
    expect(classifyDraftingFieldRole(mk("high_court_name", "string"))).toBe("court_or_forum");
    expect(classifyDraftingFieldRole(mk("high_court_case_number", "string"))).toBe("identifier");
    expect(classifyDraftingFieldRole(mk("fir_number", "string"))).toBe("identifier");
    expect(classifyDraftingFieldRole(mk("cheque_number", "string"))).toBe("identifier");
    expect(classifyDraftingFieldRole(mk("suit_valuation_inr", "number"))).toBe("number");
    expect(classifyDraftingFieldRole(mk("deponent_age", "number", "Age"))).toBe("age");
    expect(classifyDraftingFieldRole(mk("police_station", "string"))).toBe("meaningful_text");
    expect(classifyDraftingFieldRole(mk("governing_law", "string"))).toBe("meaningful_text");
    expect(classifyDraftingFieldRole(mk("material_facts", "text"))).toBe("meaningful_text");
    expect(classifyDraftingFieldRole(mk("sworn_place", "string"))).toBe("place");
    expect(classifyDraftingFieldRole(mk("client_address", "text"))).toBe("address");
    expect(classifyDraftingFieldRole(mk("marriage_date", "date"))).toBe("date");
    expect(classifyDraftingFieldRole(mk("slp_kind", "enum"))).toBe("enum");
    expect(classifyDraftingFieldRole(mk("is_commercial_suit", "boolean"))).toBe("boolean");
  });

  it("BUG-004: enforces trimmed required strings, schema-driven numeric bounds, and cross-field date order", async () => {
    const user = userEvent.setup({ delay: null });
    fetchDraftingTemplateMock.mockResolvedValue({
      template_type: "cheque_bounce_notice",
      display_name: "Cheque Bounce Statutory Notice",
      summary: "Section 138 NI Act demand notice.",
      statutory_basis: ["Negotiable Instruments Act s.138"],
      step_groups: ["facts"],
      fields: [
        {
          name: "drawee_name",
          label: "Drawee / payee's full name",
          kind: "string",
          required: true,
          placeholder: null,
          help_text: null,
          example: null,
          enum_options: null,
          step_group: "facts",
        },
        {
          name: "cheque_number",
          label: "Cheque number",
          kind: "string",
          required: true,
          placeholder: null,
          help_text: null,
          example: null,
          enum_options: null,
          step_group: "facts",
        },
        {
          name: "cheque_amount_inr",
          label: "Cheque amount (INR)",
          kind: "number",
          required: true,
          placeholder: null,
          help_text: null,
          example: null,
          enum_options: null,
          step_group: "facts",
        },
        {
          name: "cheque_date",
          label: "Cheque date",
          kind: "date",
          required: true,
          placeholder: null,
          help_text: null,
          example: null,
          enum_options: null,
          step_group: "facts",
        },
        {
          name: "bank_memo_date",
          label: "Bank memo date",
          kind: "date",
          required: true,
          placeholder: null,
          help_text: null,
          example: null,
          enum_options: null,
          step_group: "facts",
        },
      ],
      facts_model_json_schema: {
        properties: {
          cheque_amount_inr: { exclusiveMinimum: 0, type: "number" },
        },
      },
    });
    fetchDraftingPrefillMock.mockResolvedValue({
      matter_id: "m-1",
      template_type: "cheque_bounce_notice",
      values: {},
      sources: {},
      populated_count: 0,
      total_fields: 5,
    });

    render(withClient(<DraftingStepper matterId="m-1" templateType="cheque_bounce_notice" solo />));
    await screen.findByLabelText(/Drawee \/ payee's full name/);

    // Whitespace-only required string, bad identifier, non-positive amount, and out-of-order dates!
    await user.type(screen.getByLabelText(/Drawee \/ payee's full name/), "   ");
    await user.type(screen.getByLabelText(/Cheque number/), "@@@###");
    await user.type(screen.getByLabelText(/Cheque amount \(INR\)/), "0");
    await user.type(screen.getByLabelText(/Cheque date/), "2026-03-15");
    await user.type(screen.getByLabelText(/Bank memo date/), "2026-03-01");

    await user.click(screen.getByTestId("drafting-solo-generate"));

    expect(await screen.findByText(/Drawee \/ payee's full name is required\./)).toBeInTheDocument();
    expect(screen.getByText(/Cheque number contains unsupported special characters/)).toBeInTheDocument();
    expect(screen.getByText(/Cheque amount \(INR\) must be greater than 0\./)).toBeInTheDocument();
    expect(
      screen.getByText(/Bank memo date cannot be earlier than Cheque date\./),
    ).toBeInTheDocument();
    expect(createDraftMock).not.toHaveBeenCalled();
  });

  it("BUG-004: maps backend 422 facts validation errors onto inline field errors", async () => {
    const { ApiError } = await import("@/lib/api/config");
    const user = userEvent.setup({ delay: null });

    createDraftMock.mockRejectedValue(
      new ApiError(
        422,
        "Occupation: Occupation must be verified.",
        {
          errors: [
            {
              loc: ["body", "facts", "deponent_occupation"],
              msg: "Value error, Occupation must be verified.",
              type: "value_error",
            },
          ],
        },
        null,
      ),
    );

    render(withClient(<DraftingStepper matterId="m-1" templateType="affidavit" solo />));
    await screen.findByTestId("drafting-prefill-banner");

    await user.type(screen.getByLabelText(/Age/), "42");
    await user.type(screen.getByLabelText(/Occupation/), "Director");
    await user.type(
      screen.getByTestId("statement-paragraph-input-0"),
      "I am the authorized signatory.",
    );

    await user.click(screen.getByTestId("drafting-solo-generate"));

    expect(await screen.findByText("Occupation must be verified.")).toBeInTheDocument();
    expect(screen.getByLabelText(/Occupation/)).toHaveAttribute("aria-invalid", "true");
  });
});
