import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  createMatterBillingProfileMock,
  createMatterBillingRateMock,
  deleteMatterBillingRateMock,
  fetchMatterBillingProfilesMock,
  fetchMatterInvoiceNumberPreviewMock,
  toastSuccess,
  updateMatterBillingProfileMock,
  updateMatterBillingRateMock,
  useCapabilityMock,
} = vi.hoisted(() => ({
  createMatterBillingProfileMock: vi.fn(),
  createMatterBillingRateMock: vi.fn(),
  deleteMatterBillingRateMock: vi.fn(),
  fetchMatterBillingProfilesMock: vi.fn(),
  fetchMatterInvoiceNumberPreviewMock: vi.fn(),
  toastSuccess: vi.fn(),
  updateMatterBillingProfileMock: vi.fn(),
  updateMatterBillingRateMock: vi.fn(),
  useCapabilityMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  createMatterBillingProfile: createMatterBillingProfileMock,
  createMatterBillingRate: createMatterBillingRateMock,
  fetchMatterBillingProfiles: fetchMatterBillingProfilesMock,
  fetchMatterInvoiceNumberPreview: fetchMatterInvoiceNumberPreviewMock,
  updateMatterBillingProfile: updateMatterBillingProfileMock,
}));

vi.mock("@/lib/api/matter-billing-rates", () => ({
  updateMatterBillingRate: updateMatterBillingRateMock,
  deleteMatterBillingRate: deleteMatterBillingRateMock,
}));

// ENH-001: the branding card on this page has its own test; keep it inert here.
vi.mock("@/components/billing/DocumentBrandingCard", () => ({
  DocumentBrandingCard: () => null,
  documentBrandingKey: ["admin", "document-branding"],
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: useCapabilityMock,
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: vi.fn() },
}));

import AdminMatterBillingPage from "./page";

function makeClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

function withClient(node: ReactNode, client = makeClient()): ReactNode {
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const defaultProfile = {
  id: "profile-1",
  company_id: "company-1",
  name: "GBA Law Office",
  is_default: true,
  currency: "INR",
  firm_legal_name: "GBA Law Office",
  firm_address: "Delhi",
  firm_gstin: "07ABCDE1234F1Z5",
  firm_pan: "ABCDE1234F",
  default_place_of_supply: "Delhi",
  default_sac_hsn: "9982",
  gst_applicable: true,
  gstin_state_code: "07",
  cgst_rate_bps: 900,
  sgst_rate_bps: 900,
  igst_rate_bps: 1800,
  tax_rate_bps: 1800,
  invoice_prefix: "GBA",
  next_invoice_sequence: 7,
  payment_terms_days: 30,
  billing_mode: "hourly",
  default_rate_minor_per_hour: 250000,
  fixed_fee_minor: null,
  milestone_templates: [],
  expense_categories: ["court_fee"],
  retainer_adjustments_enabled: true,
  invoice_footer: null,
  logo_attachment_id: null,
  created_at: "2026-06-06T10:00:00Z",
  updated_at: "2026-06-06T10:00:00Z",
  rates: [],
};

describe("AdminMatterBillingPage", () => {
  beforeEach(() => {
    createMatterBillingProfileMock.mockReset();
    createMatterBillingRateMock.mockReset();
    deleteMatterBillingRateMock.mockReset();
    fetchMatterBillingProfilesMock.mockReset();
    fetchMatterInvoiceNumberPreviewMock.mockReset();
    toastSuccess.mockReset();
    updateMatterBillingProfileMock.mockReset();
    updateMatterBillingRateMock.mockReset();
    useCapabilityMock.mockReset();
    useCapabilityMock.mockReturnValue(true);
    fetchMatterBillingProfilesMock.mockResolvedValue({ profiles: [defaultProfile] });
    fetchMatterInvoiceNumberPreviewMock.mockResolvedValue({
      invoice_number: "GBA-0007",
      next_invoice_sequence: 7,
      profile_id: "profile-1",
    });
    createMatterBillingProfileMock.mockResolvedValue(defaultProfile);
    updateMatterBillingProfileMock.mockResolvedValue(defaultProfile);
    createMatterBillingRateMock.mockResolvedValue({
      id: "rate-1",
      company_id: "company-1",
      billing_profile_id: "profile-1",
      rate_scope: "default",
      membership_id: null,
      role: null,
      practice_area: null,
      currency: "INR",
      amount_minor_per_hour: 300000,
      effective_from: null,
      effective_to: null,
      is_active: true,
      created_at: "2026-06-06T10:00:00Z",
      updated_at: "2026-06-06T10:00:00Z",
    });
    updateMatterBillingRateMock.mockResolvedValue({
      id: "rate-1",
      company_id: "company-1",
      billing_profile_id: "profile-1",
      rate_scope: "role",
      membership_id: null,
      role: "Senior Partner",
      practice_area: null,
      currency: "INR",
      amount_minor_per_hour: 550000,
      effective_from: null,
      effective_to: null,
      is_active: true,
      created_at: "2026-06-06T10:00:00Z",
      updated_at: "2026-06-06T10:00:00Z",
    });
    deleteMatterBillingRateMock.mockResolvedValue({
      deleted: true,
      rate_id: "rate-1",
      billing_profile_id: "profile-1",
    });
  });

  it("blocks non-admin users from billing configuration", () => {
    useCapabilityMock.mockReturnValue(false);
    render(withClient(<AdminMatterBillingPage />));

    expect(screen.getByText("Matter billing is admin-only")).toBeInTheDocument();
    expect(fetchMatterBillingProfilesMock).not.toHaveBeenCalled();
  });

  it("renders invoice numbering preview and configured GST profile fields", async () => {
    render(withClient(<AdminMatterBillingPage />));

    expect(await screen.findByText("GBA-0007")).toBeInTheDocument();
    expect(screen.getByText("07ABCDE1234F1Z5")).toBeInTheDocument();
    expect(screen.getByText("9982")).toBeInTheDocument();
  });

  it("updates the existing default billing profile with Indian invoice fields", async () => {
    const user = userEvent.setup();
    render(withClient(<AdminMatterBillingPage />));

    const save = screen.getByRole("button", { name: /Save default profile/i });
    await waitFor(() => expect(save).toBeEnabled());
    await user.clear(screen.getByLabelText("GSTIN"));
    await user.type(screen.getByLabelText("GSTIN"), "07XYZDE1234F1Z5");
    await user.clear(screen.getByLabelText("PAN"));
    await user.type(screen.getByLabelText("PAN"), "XYZDE1234F");
    await user.selectOptions(screen.getByLabelText("Place of supply"), "Maharashtra");
    await user.clear(screen.getByLabelText("Default SAC/HSN"));
    await user.type(screen.getByLabelText("Default SAC/HSN"), "9983");
    await screen.findByText("GBA-0007");
    await user.click(screen.getByRole("button", { name: /Save default profile/i }));

    await waitFor(() => expect(updateMatterBillingProfileMock).toHaveBeenCalledTimes(1));
    expect(createMatterBillingProfileMock).not.toHaveBeenCalled();
    expect(updateMatterBillingProfileMock).toHaveBeenCalledWith({
      profileId: "profile-1",
      body: expect.objectContaining({
        firm_gstin: "07XYZDE1234F1Z5",
        firm_pan: "XYZDE1234F",
        default_place_of_supply: "Maharashtra",
        default_sac_hsn: "9983",
      }),
    });
    expect(updateMatterBillingProfileMock.mock.calls[0][0].body).not.toHaveProperty(
      "next_invoice_sequence",
    );
  });

  it("ENH-001 refreshes the invoice letterhead after the firm name is saved", async () => {
    const client = makeClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const user = userEvent.setup();
    render(withClient(<AdminMatterBillingPage />, client));
    const save = screen.getByRole("button", { name: /Save default profile/i });
    await waitFor(() => expect(save).toBeEnabled());
    await user.clear(screen.getByLabelText("Firm legal name"));
    await user.type(screen.getByLabelText("Firm legal name"), "Gupta Legal Chambers LLP");
    await user.click(save);
    await waitFor(() => expect(updateMatterBillingProfileMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["admin", "document-branding"], exact: true,
    }));
  });

  it("creates a default billing profile when none exists yet", async () => {
    const user = userEvent.setup();
    fetchMatterBillingProfilesMock.mockResolvedValue({ profiles: [] });
    render(withClient(<AdminMatterBillingPage />));

    await screen.findByText("No billing profiles");
    await user.click(screen.getByRole("button", { name: /Save default profile/i }));

    await waitFor(() => expect(createMatterBillingProfileMock).toHaveBeenCalledTimes(1));
    expect(updateMatterBillingProfileMock).not.toHaveBeenCalled();
    expect(createMatterBillingProfileMock).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Default",
        is_default: true,
        currency: "INR",
      }),
    );
  });

  it("waits for initial profiles and updates the discovered default instead of creating a duplicate", async () => {
    const initial = deferred<{ profiles: typeof defaultProfile[] }>();
    fetchMatterBillingProfilesMock.mockReturnValueOnce(initial.promise);
    const user = userEvent.setup();
    render(withClient(<AdminMatterBillingPage />));
    const save = screen.getByRole("button", { name: /Save default profile/i });
    expect(save).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Loading billing profiles");
    expect(screen.queryByText("No billing profiles")).not.toBeInTheDocument();
    await user.click(save);
    expect(createMatterBillingProfileMock).not.toHaveBeenCalled();
    await act(async () => initial.resolve({ profiles: [defaultProfile] }));
    await waitFor(() => expect(save).toBeEnabled());
    await user.click(save);
    await waitFor(() => expect(updateMatterBillingProfileMock).toHaveBeenCalledTimes(1));
    expect(createMatterBillingProfileMock).not.toHaveBeenCalled();
  });

  it("keeps writes disabled after a failed initial load and recovers through retry", async () => {
    fetchMatterBillingProfilesMock.mockRejectedValueOnce(new Error("Network unavailable"));
    const user = userEvent.setup();
    render(withClient(<AdminMatterBillingPage />));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Save default profile/i })).toBeDisabled();
    expect(screen.queryByText("No billing profiles")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry loading profiles" }));
    await screen.findByText("07ABCDE1234F1Z5");
    expect(screen.getByRole("button", { name: /Save default profile/i })).toBeEnabled();
    expect(createMatterBillingProfileMock).not.toHaveBeenCalled();
  });

  it.each(["profile", "rate"])("does not let a stale background read erase a saved %s", async (kind) => {
    const stale = deferred<{ profiles: typeof defaultProfile[] }>();
    const fresh = deferred<{ profiles: typeof defaultProfile[] }>();
    const client = makeClient();
    const user = userEvent.setup();
    render(withClient(<AdminMatterBillingPage />, client));
    await screen.findByText("07ABCDE1234F1Z5");
    fetchMatterBillingProfilesMock.mockReturnValueOnce(stale.promise).mockReturnValueOnce(fresh.promise);
    let background!: Promise<void>;
    act(() => {
      background = client.invalidateQueries({ queryKey: ["admin", "matter-billing"], exact: true });
    });
    await waitFor(() => expect(fetchMatterBillingProfilesMock).toHaveBeenCalledTimes(2));
    if (kind === "profile") {
      updateMatterBillingProfileMock.mockResolvedValueOnce({ ...defaultProfile, firm_gstin: "07SAVED1234F1Z5" });
      await user.click(screen.getByRole("button", { name: /Save default profile/i }));
      await screen.findByText("07SAVED1234F1Z5");
    } else {
      await user.type(screen.getByLabelText("Rate INR/hr"), "3000");
      await user.click(screen.getByRole("button", { name: /Add rate/i }));
      await waitFor(() => expect(client.getQueryData<{ profiles: { rates: unknown[] }[] }>(["admin", "matter-billing"])?.profiles[0].rates).toHaveLength(1));
    }
    await waitFor(() => expect(fetchMatterBillingProfilesMock).toHaveBeenCalledTimes(3));
    const committed = client.getQueryData<{ profiles: typeof defaultProfile[] }>(["admin", "matter-billing"])!;
    await act(async () => {
      stale.resolve({ profiles: [] });
      await background;
    });
    expect(screen.queryByText("No billing profiles")).not.toBeInTheDocument();
    expect(client.getQueryData(["admin", "matter-billing"])).toEqual(committed);
    await act(async () => fresh.resolve(committed));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
    expect(client.getQueryData(["admin", "matter-billing"])).toEqual(committed);
  });

  it("hydrates saved fields and sends only the edited field without resetting billing policy", async () => {
    const profile = { ...defaultProfile, name: "Client Firm", firm_legal_name: "Client Firm LLP", invoice_prefix: "CLIENT", billing_mode: "mixed", payment_terms_days: 90, gst_applicable: false };
    fetchMatterBillingProfilesMock.mockResolvedValue({ profiles: [profile] });
    updateMatterBillingProfileMock.mockResolvedValue({ ...profile, firm_address: "New address" });
    const client = makeClient();
    const user = userEvent.setup();
    render(withClient(<AdminMatterBillingPage />, client));
    await waitFor(() => expect(screen.getByLabelText("Firm legal name")).toHaveValue("Client Firm LLP"));
    expect(screen.getByLabelText("Profile name")).toHaveValue("Client Firm");
    expect(screen.getByLabelText("Invoice prefix")).toHaveValue("CLIENT");
    expect(screen.getByLabelText("Firm address")).toHaveValue("Delhi");
    await user.clear(screen.getByLabelText("Firm address"));
    await user.type(screen.getByLabelText("Firm address"), "New address");
    await act(async () => client.invalidateQueries({ queryKey: ["admin", "matter-billing"], exact: true }));
    expect(screen.getByLabelText("Firm address")).toHaveValue("New address");
    await user.click(screen.getByRole("button", { name: /Save default profile/i }));
    await waitFor(() => expect(updateMatterBillingProfileMock).toHaveBeenCalledWith({
      profileId: "profile-1", body: { firm_address: "New address" },
    }));
  });

  it("BUG-016 corrects GST, terms and billing mode on the existing default profile", async () => {
    const profile = { ...defaultProfile, gst_applicable: false, payment_terms_days: 47 };
    fetchMatterBillingProfilesMock.mockResolvedValue({ profiles: [profile] });
    const user = userEvent.setup();
    render(withClient(<AdminMatterBillingPage />));
    const terms = screen.getByLabelText("Payment terms (days)");
    await waitFor(() => expect(terms).toHaveValue("47"));
    const gst = screen.getByRole("checkbox", { name: /GST applicable/ });
    expect(gst).not.toBeChecked();
    // Stored as 900 and 1800 basis points; shown as the percentages a person types.
    expect(screen.getByLabelText("CGST (%)")).toHaveValue("9");
    expect(screen.getByLabelText("SGST (%)")).toHaveValue("9");
    expect(screen.getByLabelText("IGST (%)")).toHaveValue("18");
    expect(screen.queryByLabelText(/bps/i)).toBeNull();
    expect(screen.getByLabelText("Billing mode")).toHaveValue("hourly");
    expect(
      Array.from((screen.getByLabelText("Billing mode") as HTMLSelectElement).options).map((option) => option.value),
    ).toEqual(["hourly", "fixed_fee", "milestone", "mixed"]);
    await user.click(gst);
    await user.clear(terms);
    await user.type(terms, "30");
    await user.selectOptions(screen.getByLabelText("Billing mode"), "mixed");
    await user.click(screen.getByRole("button", { name: /Save default profile/i }));
    await waitFor(() => expect(updateMatterBillingProfileMock).toHaveBeenCalledWith({
      profileId: "profile-1",
      body: { gst_applicable: true, payment_terms_days: 30, billing_mode: "mixed" },
    }));
  });

  it("BUG-016 anchors an invalid rate or term to its field and does not save", async () => {
    const user = userEvent.setup();
    render(withClient(<AdminMatterBillingPage />));
    await waitFor(() => expect(screen.getByRole("button", { name: /Save default profile/i })).toBeEnabled());
    const terms = screen.getByLabelText("Payment terms (days)");
    expect(terms).toHaveValue("30");
    await user.clear(terms);
    await user.type(terms, "400");
    const cgst = screen.getByLabelText("CGST (%)");
    await user.clear(cgst);
    await user.type(cgst, "9%");
    const igst = screen.getByLabelText("IGST (%)");
    await user.clear(igst);
    await user.type(igst, "101");
    await user.click(screen.getByRole("button", { name: /Save default profile/i }));
    expect(terms).toHaveAttribute("aria-invalid", "true");
    expect(terms).toHaveAccessibleDescription("Payment terms (days) must be 365 or less.");
    expect(cgst).toHaveAttribute("aria-invalid", "true");
    expect(cgst).toHaveAccessibleDescription(
      "CGST (%) must be a number with at most two decimals, such as 9 or 12.5.",
    );
    expect(igst).toHaveAccessibleDescription("IGST (%) must be 100 or less.");
    expect(screen.getByLabelText("SGST (%)")).not.toHaveAttribute("aria-invalid");
    expect(updateMatterBillingProfileMock).not.toHaveBeenCalled();
    expect(createMatterBillingProfileMock).not.toHaveBeenCalled();
  });

  it("sends a typed percentage as basis points, and sends nothing for a rate left as loaded", async () => {
    fetchMatterBillingProfilesMock.mockResolvedValue({ profiles: [defaultProfile] });
    updateMatterBillingProfileMock.mockResolvedValue(defaultProfile);
    const user = userEvent.setup();
    render(withClient(<AdminMatterBillingPage />));
    const cgst = screen.getByLabelText("CGST (%)");
    await waitFor(() => expect(cgst).toHaveValue("9"));
    await waitFor(() => expect(screen.getByRole("button", { name: /Save default profile/i })).toBeEnabled());
    // Retyping the same rate another way changes nothing that is stored.
    await user.clear(screen.getByLabelText("SGST (%)"));
    await user.type(screen.getByLabelText("SGST (%)"), "9.00");
    await user.clear(cgst);
    await user.type(cgst, "12.5");
    await user.click(screen.getByRole("button", { name: /Save default profile/i }));

    await waitFor(() => expect(updateMatterBillingProfileMock).toHaveBeenCalledTimes(1));
    expect(updateMatterBillingProfileMock.mock.calls[0][0]).toEqual({
      profileId: defaultProfile.id,
      body: { cgst_rate_bps: 1250 },
    });
  });

  it("BUG-016 creates a new profile with the policy shown on the form", async () => {
    const user = userEvent.setup();
    fetchMatterBillingProfilesMock.mockResolvedValue({ profiles: [] });
    render(withClient(<AdminMatterBillingPage />));
    await screen.findByText("No billing profiles");
    await user.click(screen.getByRole("checkbox", { name: /GST applicable/ }));
    await user.clear(screen.getByLabelText("Payment terms (days)"));
    await user.type(screen.getByLabelText("Payment terms (days)"), "15");
    await user.click(screen.getByRole("button", { name: /Save default profile/i }));
    await waitFor(() => expect(createMatterBillingProfileMock).toHaveBeenCalledWith(
      expect.objectContaining({
        gst_applicable: false, cgst_rate_bps: 900, sgst_rate_bps: 900,
        payment_terms_days: 15, billing_mode: "hourly",
      }),
    ));
  });

  it("does not invent a firm identity for a new tenant", async () => {
    fetchMatterBillingProfilesMock.mockResolvedValue({ profiles: [] });
    render(withClient(<AdminMatterBillingPage />));
    await screen.findByText("No billing profiles");
    // B4-ADJ-22 sibling: no profile means no enabled, empty Profile select.
    const rateProfile = screen.getByLabelText<HTMLSelectElement>("Profile");
    expect(rateProfile).toBeDisabled();
    expect(rateProfile).toHaveAccessibleDescription(/Save the default profile above first/);
    expect(screen.getByRole("button", { name: /Add rate/i })).toBeDisabled();
    expect(screen.getByLabelText("Profile name")).toHaveValue("Default");
    expect(screen.getByLabelText("Firm legal name")).toHaveValue("");
    expect(screen.getByLabelText("Invoice prefix")).toHaveValue("INV");
  });

  it("adds a rate rule to the selected profile", async () => {
    const user = userEvent.setup();
    render(withClient(<AdminMatterBillingPage />));

    await screen.findByText("GBA-0007");
    await user.type(screen.getByLabelText("Rate INR/hr"), "3000");
    await user.click(screen.getByRole("button", { name: /Add rate/i }));

    await waitFor(() => expect(createMatterBillingRateMock).toHaveBeenCalledTimes(1));
    expect(createMatterBillingRateMock).toHaveBeenCalledWith({
      profileId: "profile-1",
      body: expect.objectContaining({
        rate_scope: "default",
        amount_minor_per_hour: 300000,
        currency: "INR",
      }),
    });
  });

  it("BUG-088 validates Profile name, PAN, GSTIN, state code, SAC/HSN, hourly rate, and address inline", async () => {
    const user = userEvent.setup();
    render(withClient(<AdminMatterBillingPage />));
    const save = screen.getByRole("button", { name: /Save default profile/i });
    await waitFor(() => expect(save).toBeEnabled());

    await user.clear(screen.getByLabelText("Profile name"));
    await user.type(screen.getByLabelText("Profile name"), "123456");
    await user.clear(screen.getByLabelText("PAN"));
    await user.type(screen.getByLabelText("PAN"), "BADPAN");
    await user.clear(screen.getByLabelText("GSTIN"));
    await user.type(screen.getByLabelText("GSTIN"), "NOTAGSTIN");
    await user.clear(screen.getByLabelText("GST state code"));
    await user.type(screen.getByLabelText("GST state code"), "90");
    await user.clear(screen.getByLabelText("Default SAC/HSN"));
    await user.type(screen.getByLabelText("Default SAC/HSN"), "ABC");
    await user.clear(screen.getByLabelText("Default hourly rate INR"));
    await user.type(screen.getByLabelText("Default hourly rate INR"), "abc");
    await user.clear(screen.getByLabelText("Firm address"));
    await user.type(screen.getByLabelText("Firm address"), "@@@@");

    await user.click(save);

    expect(screen.getByLabelText("Profile name")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("PAN")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("GSTIN")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("GST state code")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Default SAC/HSN")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Default hourly rate INR")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Firm address")).toHaveAttribute("aria-invalid", "true");
    expect(updateMatterBillingProfileMock).not.toHaveBeenCalled();
  });

  it("BUG-089 displays individual rate rules under Configured profiles with Edit and ConfirmDialog-backed Delete", async () => {
    const profileWithRates = {
      ...defaultProfile,
      rates: [
        {
          id: "rate-1",
          company_id: "company-1",
          billing_profile_id: "profile-1",
          rate_scope: "role",
          membership_id: null,
          role: "Partner",
          practice_area: null,
          currency: "INR",
          amount_minor_per_hour: 500000,
          effective_from: null,
          effective_to: null,
          is_active: true,
          created_at: "2026-06-06T10:00:00Z",
          updated_at: "2026-06-06T10:00:00Z",
        },
      ],
    };
    fetchMatterBillingProfilesMock.mockResolvedValue({ profiles: [profileWithRates] });

    const user = userEvent.setup();
    render(withClient(<AdminMatterBillingPage />));

    const row = await screen.findByTestId("rate-rule-row-rate-1");
    expect(row).toHaveTextContent("Role");
    expect(row).toHaveTextContent("Partner");
    expect(screen.getByTestId("profile-rates-count-profile-1")).toHaveTextContent("1");

    // Edit rate rule
    await user.click(screen.getByTestId("rate-rule-edit-rate-1"));
    const dialog = await screen.findByTestId("edit-rate-rule-dialog");
    expect(dialog).toBeInTheDocument();
    const roleInputs = screen.getAllByLabelText("Role");
    const dialogRole = roleInputs[roleInputs.length - 1];
    await user.clear(dialogRole);
    await user.type(dialogRole, "Senior Partner");
    const rateInputs = screen.getAllByLabelText("Rate INR/hr");
    const dialogRate = rateInputs[rateInputs.length - 1];
    await user.clear(dialogRate);
    await user.type(dialogRate, "5500");
    await user.click(screen.getByTestId("edit-rate-rule-save"));

    await waitFor(() => expect(updateMatterBillingRateMock).toHaveBeenCalledWith({
      profileId: "profile-1",
      rateId: "rate-1",
      body: {
        rate_scope: "role",
        role: "Senior Partner",
        practice_area: null,
        amount_minor_per_hour: 550000,
      },
    }));

    // Delete rate rule via ConfirmDialog
    fetchMatterBillingProfilesMock.mockResolvedValue({ profiles: [{ ...defaultProfile, rates: [] }] });
    await user.click(screen.getByTestId("rate-rule-delete-rate-1"));
    expect(await screen.findByTestId("delete-rate-rule-dialog")).toBeInTheDocument();
    await user.click(screen.getByTestId("delete-rate-rule-dialog-confirm"));

    await waitFor(() => expect(deleteMatterBillingRateMock).toHaveBeenCalledWith({
      profileId: "profile-1",
      rateId: "rate-1",
    }));
    await waitFor(() => expect(screen.getByTestId("profile-rates-count-profile-1")).toHaveTextContent("0"));
  });
});
