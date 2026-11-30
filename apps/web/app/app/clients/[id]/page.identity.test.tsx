/**
 * Uday 29 Nov 2026: the client profile shows "PAN / GSTIN" and internal notes,
 * but no form could write them after creation. The identity editor writes
 * legal name, client type, PAN, GSTIN and internal notes, validates PAN and
 * GSTIN exactly as the server does, and sends only changed fields.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ClientRecord } from "@/lib/api/endpoints";

const { fetchClientMock, updateClientMock, useCapabilityMock } = vi.hoisted(() => ({
  fetchClientMock: vi.fn(),
  updateClientMock: vi.fn(),
  useCapabilityMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "client-1" }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => useCapabilityMock(capability),
}));
vi.mock("@/lib/api/endpoints", () => ({
  archiveClient: vi.fn(),
  assignClientToMatter: vi.fn(),
  fetchClient: fetchClientMock,
  rejectClientKyc: vi.fn(),
  submitClientKyc: vi.fn(),
  unarchiveClient: vi.fn(),
  unassignClientFromMatter: vi.fn(),
  updateClient: updateClientMock,
  verifyClientKyc: vi.fn(),
}));

import ClientProfilePage from "@/app/app/clients/[id]/page";

function clientRecord(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return {
    id: "client-1", company_id: "company-1", name: "Synthetic Traders Pvt Ltd", client_type: "corporate",
    primary_contact_name: null, primary_contact_email: null, primary_contact_phone: null,
    address_line_1: null, address_line_2: null, city: "Mumbai", state: null, postal_code: null, country: "India",
    pan: null, gstin: null, internal_notes: null, kyc_status: "not_required",
    kyc_submitted_at: null, kyc_verified_at: null, kyc_verified_by_membership_id: null,
    kyc_rejection_reason: null, kyc_documents: [], is_active: true,
    active_matters_count: 0, total_matters_count: 0, matters: [],
    created_at: "2026-11-29T09:00:00Z", updated_at: "2026-11-29T09:00:00Z",
    ...overrides,
  };
}

async function openEditor(record: ClientRecord) {
  fetchClientMock.mockResolvedValue(record);
  const user = userEvent.setup();
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const view = render(<QueryClientProvider client={cache}><ClientProfilePage /></QueryClientProvider>);
  await within(view.container).findByRole("heading", { name: record.name });
  await user.click(within(view.container).getByRole("button", { name: "Edit identity and tax" }));
  const dialog = screen.getByRole("dialog", { name: "Edit identity and tax" });
  return { ...view, user, form: within(dialog) };
}

describe("client identity and tax editor", () => {
  beforeEach(() => {
    fetchClientMock.mockReset();
    updateClientMock.mockReset();
    useCapabilityMock.mockReset();
    useCapabilityMock.mockReturnValue(true);
  });

  it("prefills the stored identity and refuses a malformed PAN or GSTIN before calling the server", async () => {
    const { form } = await openEditor(clientRecord({ internal_notes: "Retainer on file" }));
    expect(form.getByLabelText("Legal name")).toHaveValue("Synthetic Traders Pvt Ltd");
    expect(form.getByLabelText("Client type")).toHaveValue("corporate");
    expect(form.getByLabelText("PAN")).toHaveValue("");
    expect(form.getByLabelText("GSTIN")).toHaveValue("");
    expect(form.getByLabelText("Internal notes")).toHaveValue("Retainer on file");
    const save = form.getByRole("button", { name: "Save changes" });
    expect(save).toBeDisabled();

    for (const bad of ["ABCDE1234", "ABCD12345F", "abcde-123f"]) {
      fireEvent.change(form.getByLabelText("PAN"), { target: { value: bad } });
      expect(form.getByLabelText("PAN")).toHaveAttribute("aria-invalid", "true");
      expect(form.getByText(/PAN must be 10 characters/)).toBeInTheDocument();
      expect(save).toBeDisabled();
    }
    fireEvent.change(form.getByLabelText("PAN"), { target: { value: "" } });
    for (const bad of ["27ABCDE1234F1Z", "AAABCDE1234F1Z5", "27ABCDE 1234F1Z"]) {
      fireEvent.change(form.getByLabelText("GSTIN"), { target: { value: bad } });
      expect(form.getByText(/GSTIN must be 15 characters/)).toBeInTheDocument();
      expect(save).toBeDisabled();
    }
    fireEvent.change(form.getByLabelText("Legal name"), { target: { value: " X " } });
    expect(form.getByText(/at least 2 characters/)).toBeInTheDocument();
    expect(updateClientMock).not.toHaveBeenCalled();
  });

  it("sends only the changed, normalised fields and shows the saved PAN / GSTIN on the profile", async () => {
    const record = clientRecord();
    const saved = {
      ...record, name: "Synthetic Traders LLP", client_type: "individual" as const,
      pan: "PQRST6789Z", gstin: "07PQRST6789Z1ZQ", internal_notes: "Bills quarterly",
    };
    updateClientMock.mockImplementation(async () => {
      fetchClientMock.mockResolvedValue(saved);
      return saved;
    });
    const { form, user, container } = await openEditor(record);
    fireEvent.change(form.getByLabelText("Legal name"), { target: { value: "  Synthetic Traders LLP " } });
    await user.selectOptions(form.getByLabelText("Client type"), "individual");
    fireEvent.change(form.getByLabelText("PAN"), { target: { value: " pqrst6789z " } });
    fireEvent.change(form.getByLabelText("GSTIN"), { target: { value: "07pqrst6789z1zq" } });
    fireEvent.change(form.getByLabelText("Internal notes"), { target: { value: "Bills quarterly\n" } });
    await user.click(form.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(updateClientMock).toHaveBeenCalledExactlyOnceWith("client-1", {
      name: "Synthetic Traders LLP", client_type: "individual",
      pan: "PQRST6789Z", gstin: "07PQRST6789Z1ZQ", internal_notes: "Bills quarterly",
    });
    const profile = within(container);
    expect(await profile.findByText("PQRST6789Z · 07PQRST6789Z1ZQ")).toBeInTheDocument();
    expect(profile.getByText("Bills quarterly")).toBeInTheDocument();
  });

  it("clears an identifier with null and leaves a legacy stored value alone when it is not edited", async () => {
    const record = clientRecord({ pan: "LEGACY-PAN", gstin: "27ABCDE1234F1Z5" });
    updateClientMock.mockResolvedValue({ ...record, gstin: null, internal_notes: "Checked" });
    const { form, user } = await openEditor(record);
    expect(form.getByLabelText("PAN")).toHaveValue("LEGACY-PAN");
    expect(form.getByLabelText("PAN")).not.toHaveAttribute("aria-invalid", "true");
    fireEvent.change(form.getByLabelText("GSTIN"), { target: { value: "   " } });
    fireEvent.change(form.getByLabelText("Internal notes"), { target: { value: "Checked" } });
    await user.click(form.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateClientMock).toHaveBeenCalledTimes(1));
    expect(updateClientMock).toHaveBeenCalledWith("client-1", { gstin: null, internal_notes: "Checked" });
  });

  it("keeps the dialog open with the server's reason when the save is refused", async () => {
    const { ApiError } = await import("@/lib/api/config");
    updateClientMock.mockRejectedValue(new ApiError(409, "That (name, client_type) pair is already in use.", null));
    const { form, user } = await openEditor(clientRecord());
    fireEvent.change(form.getByLabelText("Legal name"), { target: { value: "Taken name" } });
    await user.click(form.getByRole("button", { name: "Save changes" }));
    expect(await form.findByRole("alert")).toHaveTextContent("already in use");
    expect(form.getByLabelText("Legal name")).toHaveValue("Taken name");
  });

  it("is not offered without clients:edit or for an archived client", async () => {
    useCapabilityMock.mockImplementation((capability: string) => capability !== "clients:edit");
    fetchClientMock.mockResolvedValue(clientRecord());
    const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const first = render(<QueryClientProvider client={cache}><ClientProfilePage /></QueryClientProvider>);
    await within(first.container).findByRole("heading", { name: "Synthetic Traders Pvt Ltd" });
    expect(within(first.container).queryByRole("button", { name: "Edit identity and tax" })).toBeNull();
    first.unmount();

    useCapabilityMock.mockReturnValue(true);
    fetchClientMock.mockResolvedValue(clientRecord({ is_active: false }));
    const second = render(<QueryClientProvider client={new QueryClient()}><ClientProfilePage /></QueryClientProvider>);
    await within(second.container).findByRole("heading", { name: "Synthetic Traders Pvt Ltd" });
    expect(within(second.container).queryByRole("button", { name: "Edit identity and tax" })).toBeNull();
  });
});
