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

import {
  classifyDraftingFieldRole,
  DraftingStepper,
} from "@/components/drafting/DraftingStepper";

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
    expect(screen.getByLabelText(/Date of swearing/)).toHaveValue("01-05-2026");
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
  });

  it("UDAY-03 classifies identifier, court_or_place, numeric_bounded, and default meaningful_text roles across templates", () => {
    const spec = (name: string, kind: "string" | "text" | "number" | "date" | "enum" | "boolean" = "string") => ({
      name,
      label: name,
      kind,
      required: true,
      placeholder: null,
      help_text: null,
      example: null,
      enum_options: null,
      step_group: "general",
    });

    expect(classifyDraftingFieldRole(spec("case_number"))).toBe("identifier");
    expect(classifyDraftingFieldRole(spec("fir_number"))).toBe("identifier");
    expect(classifyDraftingFieldRole(spec("cheque_number"))).toBe("identifier");
    expect(classifyDraftingFieldRole(spec("high_court_case_number"))).toBe("identifier");
    expect(classifyDraftingFieldRole(spec("pwdva_application_number"))).toBe("identifier");
    expect(classifyDraftingFieldRole(spec("main_proceeding_number"))).toBe("identifier");
    expect(classifyDraftingFieldRole(spec("related_matter_reference"))).toBe("identifier");
    expect(classifyDraftingFieldRole(spec("impugned_judgment_citation"))).toBe("identifier");
    expect(classifyDraftingFieldRole(spec("main_filing_court"))).toBe("court_or_place");
    expect(classifyDraftingFieldRole(spec("transferee_court_proposed"))).toBe("court_or_place");
    expect(classifyDraftingFieldRole(spec("police_station"))).toBe("court_or_place");
    expect(classifyDraftingFieldRole(spec("suit_valuation_inr", "number"))).toBe("numeric_bounded");
    expect(classifyDraftingFieldRole(spec("prior_bail_applications", "number"))).toBe("numeric_bounded");
    expect(classifyDraftingFieldRole(spec("cheque_amount_inr", "number"))).toBe("numeric_bounded");
    expect(classifyDraftingFieldRole(spec("response_deadline_days", "number"))).toBe("numeric_bounded");
    expect(classifyDraftingFieldRole(spec("material_facts", "text"))).toBe("meaningful_text");
    expect(classifyDraftingFieldRole(spec("governing_law", "string"))).toBe("meaningful_text");
    expect(classifyDraftingFieldRole(spec("deponent_age", "number"))).toBe("age");
  });

  it("UDAY-03 closes whitespace-only bypass on required fields in affidavit Solo Mode", async () => {
    const user = userEvent.setup({ delay: null });
    render(withClient(<DraftingStepper matterId="m-1" templateType="affidavit" solo />));
    await screen.findByTestId("drafting-prefill-banner");

    await user.type(screen.getByLabelText(/Age/), "40");
    await user.type(screen.getByLabelText(/Occupation/), "   ");
    await user.type(screen.getByTestId("statement-paragraph-input-0"), "Valid sworn fact.");
    await user.click(screen.getByTestId("drafting-solo-generate"));

    expect(await screen.findByText(/Occupation is required\./)).toBeInTheDocument();
    expect(createDraftMock).not.toHaveBeenCalled();
  });

  it("UDAY-03 validates civil_suit numeric valuation, meaningful prose, and [...] placeholders in Solo Mode", async () => {
    const user = userEvent.setup({ delay: null });
    fetchDraftingPrefillMock.mockResolvedValue({
      matter_id: "m-1",
      template_type: "civil_suit",
      values: {},
      sources: {},
      populated_count: 0,
      total_fields: 4,
    });
    fetchDraftingTemplateMock.mockResolvedValue({
      template_type: "civil_suit",
      display_name: "Civil Suit Plaint",
      summary: "Plaint for civil recovery.",
      statutory_basis: ["CPC Order VII"],
      step_groups: ["case"],
      fields: [
        {
          name: "plaintiff_name",
          label: "Plaintiff",
          kind: "string",
          required: true,
          placeholder: null,
          help_text: null,
          example: null,
          enum_options: null,
          step_group: "case",
        },
        {
          name: "suit_valuation_inr",
          label: "Suit valuation (INR)",
          kind: "number",
          required: true,
          placeholder: null,
          help_text: null,
          example: null,
          enum_options: null,
          step_group: "case",
        },
        {
          name: "material_facts",
          label: "Material facts",
          kind: "text",
          required: true,
          placeholder: null,
          help_text: null,
          example: null,
          enum_options: null,
          step_group: "case",
        },
        {
          name: "governing_law",
          label: "Governing law",
          kind: "string",
          required: true,
          placeholder: null,
          help_text: null,
          example: null,
          enum_options: null,
          step_group: "case",
        },
      ],
      facts_model_json_schema: {},
    });

    render(withClient(<DraftingStepper matterId="m-1" templateType="civil_suit" solo />));
    const valuationInput = await screen.findByLabelText(/Suit valuation \(INR\)/);
    const factsInput = screen.getByLabelText(/Material facts/);
    const lawInput = screen.getByLabelText(/Governing law/);
    await user.type(screen.getByLabelText(/Plaintiff/), "Aster Logistics Pvt Ltd");

    // Rejects zero, negative, alphabets, special chars, numeric-only text, and symbol-only text
    await user.type(valuationInput, "0");
    await user.type(factsInput, "123456");
    await user.type(lawInput, "@@@###");
    await user.click(screen.getByTestId("drafting-solo-generate"));

    expect(
      await screen.findByText(/Suit valuation \(INR\) must be greater than 0\./),
    ).toBeInTheDocument();
    expect(screen.getByText(/Material facts must contain letters/)).toBeInTheDocument();
    expect(screen.getByText(/Governing law must contain letters/)).toBeInTheDocument();
    expect(createDraftMock).not.toHaveBeenCalled();

    // Rejects alphabets in numeric field
    await user.clear(valuationInput);
    await user.type(valuationInput, "abc");
    await user.click(screen.getByTestId("drafting-solo-generate"));
    expect(
      await screen.findByText(/Suit valuation \(INR\) must be a valid number\./),
    ).toBeInTheDocument();

    // Accepts valid valuation, legal prose, and [...] placeholder
    await user.clear(valuationInput);
    await user.type(valuationInput, "250000.50");
    await user.clear(factsInput);
    await user.type(factsInput, "Defendant defaulted on invoice dated 01-04-2026.");
    await user.clear(lawInput);
    await user.click(lawInput);
    await user.paste("[Law confirmed by reviewing counsel]");
    await user.click(screen.getByTestId("drafting-solo-generate"));

    await waitFor(() => expect(createDraftMock).toHaveBeenCalledTimes(1));
    expect(createDraftMock.mock.calls[0][0].facts.suit_valuation_inr).toBe(250000.5);
    expect(createDraftMock.mock.calls[0][0].facts.governing_law).toBe(
      "[Law confirmed by reviewing counsel]",
    );
  });

  it("UDAY-03 validates bail identifiers, police_station, and prior_bail_applications bounds in Start Drafting flow", async () => {
    const user = userEvent.setup({ delay: null });
    fetchDraftingPrefillMock.mockResolvedValue({
      matter_id: "m-1",
      template_type: "bail",
      values: {},
      sources: {},
      populated_count: 0,
      total_fields: 4,
    });
    fetchDraftingTemplateMock.mockResolvedValue({
      template_type: "bail",
      display_name: "Regular Bail Application",
      summary: "Bail under BNSS s.483.",
      statutory_basis: ["BNSS s.483"],
      step_groups: ["fir", "grounds"],
      fields: [
        {
          name: "fir_number",
          label: "FIR number",
          kind: "string",
          required: true,
          placeholder: null,
          help_text: null,
          example: null,
          enum_options: null,
          step_group: "fir",
        },
        {
          name: "police_station",
          label: "Police station",
          kind: "string",
          required: true,
          placeholder: null,
          help_text: null,
          example: null,
          enum_options: null,
          step_group: "fir",
        },
        {
          name: "prior_bail_applications",
          label: "Prior bail applications filed",
          kind: "number",
          required: false,
          placeholder: null,
          help_text: null,
          example: null,
          enum_options: null,
          step_group: "fir",
        },
        {
          name: "grounds_brief",
          label: "Grounds",
          kind: "text",
          required: true,
          placeholder: null,
          help_text: null,
          example: null,
          enum_options: null,
          step_group: "grounds",
        },
      ],
      facts_model_json_schema: {},
    });

    render(withClient(<DraftingStepper matterId="m-1" templateType="bail" />));
    const firInput = await screen.findByLabelText(/FIR number/);
    const psInput = screen.getByLabelText(/Police station/);
    const priorInput = screen.getByLabelText(/Prior bail applications filed/);

    await user.type(firInput, "@@@###");
    await user.type(psInput, "12345");
    await user.type(priorInput, "25");
    await user.click(screen.getByRole("button", { name: /Next/ }));

    expect(
      await screen.findByText(/FIR number cannot contain only special characters\./),
    ).toBeInTheDocument();
    expect(screen.getByText(/Police station must contain letters/)).toBeInTheDocument();
    expect(
      screen.getByText(/Prior bail applications filed must be between 0 and 20\./),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/Grounds/)).not.toBeInTheDocument();

    // Fix inputs — accepts 145/2026 identifier, valid police station, valid integer count
    await user.clear(firInput);
    await user.type(firInput, "145/2026");
    await user.clear(psInput);
    await user.type(psInput, "Connaught Place PS");
    await user.clear(priorInput);
    await user.type(priorInput, "1");
    await user.click(screen.getByRole("button", { name: /Next/ }));

    expect(await screen.findByLabelText(/Grounds/)).toBeInTheDocument();
  });

  it("UDAY-03 validates cheque_bounce_notice numeric amount, cheque identifier, and response deadline bounds", async () => {
    const user = userEvent.setup({ delay: null });
    fetchDraftingPrefillMock.mockResolvedValue({
      matter_id: "m-1",
      template_type: "cheque_bounce_notice",
      values: {},
      sources: {},
      populated_count: 0,
      total_fields: 3,
    });
    fetchDraftingTemplateMock.mockResolvedValue({
      template_type: "cheque_bounce_notice",
      display_name: "Cheque Bounce Statutory Notice",
      summary: "Notice under NI Act s.138.",
      statutory_basis: ["NI Act s.138"],
      step_groups: ["cheque"],
      fields: [
        {
          name: "cheque_number",
          label: "Cheque number",
          kind: "string",
          required: true,
          placeholder: null,
          help_text: null,
          example: null,
          enum_options: null,
          step_group: "cheque",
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
          step_group: "cheque",
        },
        {
          name: "response_deadline_days",
          label: "Response deadline (days)",
          kind: "number",
          required: true,
          placeholder: null,
          help_text: null,
          example: null,
          enum_options: null,
          step_group: "cheque",
        },
      ],
      facts_model_json_schema: {},
    });

    render(withClient(<DraftingStepper matterId="m-1" templateType="cheque_bounce_notice" solo />));
    const chequeInput = await screen.findByLabelText(/Cheque number/);
    const amountInput = screen.getByLabelText(/Cheque amount \(INR\)/);
    const deadlineInput = screen.getByLabelText(/Response deadline \(days\)/);

    await user.type(chequeInput, "123@@@");
    await user.type(amountInput, "-500");
    await user.type(deadlineInput, "3");
    await user.click(screen.getByTestId("drafting-solo-generate"));

    expect(
      await screen.findByText(/Cheque number contains unsupported special characters\./),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Cheque amount \(INR\) must be greater than 0\./),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Response deadline \(days\) must be between 7 and 60\./),
    ).toBeInTheDocument();
    expect(createDraftMock).not.toHaveBeenCalled();

    // Accepts numeric cheque number "001234", positive amount, and 15-day deadline
    await user.clear(chequeInput);
    await user.type(chequeInput, "001234");
    await user.clear(amountInput);
    await user.type(amountInput, "75000");
    await user.clear(deadlineInput);
    await user.type(deadlineInput, "15");
    await user.click(screen.getByTestId("drafting-solo-generate"));

    await waitFor(() => expect(createDraftMock).toHaveBeenCalledTimes(1));
    expect(createDraftMock.mock.calls[0][0].facts).toEqual({
      cheque_number: "001234",
      cheque_amount_inr: 75000,
      response_deadline_days: 15,
    });
  });
});
