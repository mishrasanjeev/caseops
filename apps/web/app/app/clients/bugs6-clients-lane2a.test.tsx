import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ClientRecord } from "@/lib/api/endpoints";

const {
  createClientMock,
  listClientsMock,
  updateClientMock,
  assignClientToMatterMock,
  fetchMatterClientVerificationMock,
  useCapabilityMock,
} = vi.hoisted(() => ({
  createClientMock: vi.fn(),
  listClientsMock: vi.fn(),
  updateClientMock: vi.fn(),
  assignClientToMatterMock: vi.fn(),
  fetchMatterClientVerificationMock: vi.fn(),
  useCapabilityMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => useCapabilityMock(capability),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/api/endpoints", () => ({
  assignClientToMatter: assignClientToMatterMock,
  createClient: createClientMock,
  fetchMatterClientVerification: fetchMatterClientVerificationMock,
  listClients: listClientsMock,
  unassignClientFromMatter: vi.fn(),
  updateClient: updateClientMock,
}));

import ClientsPage from "@/app/app/clients/page";
import { ClientContactEditor } from "@/components/clients/ClientContactEditor";
import { ClientIdentityEditor } from "@/components/clients/ClientIdentityEditor";
import { MatterClientsCard } from "@/components/matters/MatterClientsCard";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function makeClient(overrides: Partial<ClientRecord> = {}): ClientRecord {
  return {
    id: "client-1",
    company_id: "company-1",
    name: "Aster Holdings Pvt Ltd",
    client_type: "corporate",
    primary_contact_name: "Ananya Rao",
    primary_contact_email: "ananya@aster.example",
    primary_contact_phone: "+91 98200 12345",
    address_line_1: "12 MG Road",
    address_line_2: null,
    city: "Bengaluru",
    state: "Karnataka",
    postal_code: "560001",
    country: "India",
    pan: "ABCDE1234F",
    gstin: "27ABCDE1234F1Z5",
    internal_notes: "Commercial retainer",
    kyc_status: "required",
    kyc_submitted_at: null,
    kyc_verified_at: null,
    kyc_verified_by_membership_id: null,
    kyc_rejection_reason: null,
    kyc_documents: [],
    is_active: true,
    active_matters_count: 0,
    total_matters_count: 0,
    matters: [],
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

describe("BUG-013 & BUG-047 Client KYC and validation UI", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useCapabilityMock.mockReturnValue(true);
    listClientsMock.mockResolvedValue({ clients: [makeClient()], next_cursor: null });
    fetchMatterClientVerificationMock.mockResolvedValue({ matter_id: "m-1", clients: [] });
  });

  it("BUG-013 / U-5: ClientsPage displays Verification required and MatterClientsCard allows linking unverified clients with KYC notice", async () => {
    const user = userEvent.setup();
    render(withClient(<ClientsPage />));
    expect(await screen.findByText("Verification required")).toBeInTheDocument();

    render(
      withClient(
        <MatterClientsCard
          matter={{ id: "m-1", status: "active", client_name: null }}
        />,
      ),
    );
    await user.click(await screen.findByTestId("matter-clients-link-open"));
    const select = await screen.findByLabelText("Client to link");
    await waitFor(() => expect(select).toBeEnabled());
    const opt = screen.getByRole("option", { name: /Aster Holdings Pvt Ltd.*Verification required/i });
    expect(opt).toBeEnabled();
    await user.selectOptions(select, opt);
    expect(screen.getByTestId("matter-clients-kyc-notice")).toHaveTextContent(
      /KYC status: Verification required/i,
    );
    expect(screen.getByTestId("matter-clients-link-submit")).toBeEnabled();
  });

  it("BUG-047: Add Client dialog blocks invalid name, email, phone, and Indian postal code inline", async () => {
    const user = userEvent.setup();
    render(withClient(<ClientsPage />));
    await user.click(await screen.findByTestId("new-client-open"));

    fireEvent.change(screen.getByTestId("new-client-name"), { target: { value: "123456" } });
    expect(screen.getByText(/Name must contain letters/i)).toBeInTheDocument();
    expect(screen.getByTestId("new-client-submit")).toBeDisabled();

    fireEvent.change(screen.getByTestId("new-client-name"), { target: { value: "Valid Corp LLP" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "not-an-email" } });
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "abc123" } });
    await user.click(screen.getByTestId("new-client-more-details"));
    fireEvent.change(screen.getByLabelText("Postal code"), { target: { value: "12345" } });
    expect(screen.getByText(/valid email/i)).toBeInTheDocument();
    expect(screen.getByText(/Phone cannot contain letters/i)).toBeInTheDocument();
    expect(screen.getByText(/6-digit Indian PIN/i)).toBeInTheDocument();
    expect(screen.getByTestId("new-client-submit")).toBeDisabled();
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it("BUG-047: ClientIdentityEditor and ClientContactEditor block invalid edits without calling API", async () => {
    const user = userEvent.setup();
    const record = makeClient({ kyc_status: "verified" });
    render(
      withClient(
        <>
          <ClientIdentityEditor client={record} />
          <ClientContactEditor client={record} />
        </>,
      ),
    );

    await user.click(screen.getByTestId("client-edit-identity"));
    fireEvent.change(screen.getByLabelText("Legal name"), { target: { value: "999999" } });
    expect(screen.getByText(/Legal name must contain letters/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Save changes/i })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: /Cancel/i }));

    await user.click(screen.getByTestId("client-edit-contact"));
    fireEvent.change(screen.getByLabelText("Postal code"), { target: { value: "123" } });
    expect(screen.getByText(/6-digit Indian PIN/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Save changes/i })).toBeDisabled();
    expect(updateClientMock).not.toHaveBeenCalled();
  });
});
