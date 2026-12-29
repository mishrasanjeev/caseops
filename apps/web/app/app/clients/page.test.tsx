import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { listClientsMock, useCapabilityMock } = vi.hoisted(() => ({
  listClientsMock: vi.fn(),
  useCapabilityMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  listClients: listClientsMock,
  // NewClientDialog calls these but isn't exercised in the
  // empty/error/list paths under test, so a stub is enough.
  createClient: vi.fn(),
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: useCapabilityMock,
}));

import ClientsIndexPage from "@/app/app/clients/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("ClientsIndexPage", () => {
  beforeEach(() => {
    listClientsMock.mockReset();
    useCapabilityMock.mockReset();
    useCapabilityMock.mockReturnValue(true);
  });

  it("renders the Clients header and a DataTable row per client with contact, location, and KYC status", async () => {
    const user = userEvent.setup();
    listClientsMock.mockResolvedValue({
      clients: [
        {
          id: "c1",
          name: "Acme Industries",
          client_type: "corporate",
          primary_contact_name: "Rohan Mehta",
          primary_contact_email: "rohan@acme.example",
          city: "Mumbai",
          state: "Maharashtra",
          is_active: true,
          kyc_status: "verified",
          active_matters_count: 2,
          total_matters_count: 5,
        },
        {
          id: "c2",
          name: "Dormant Ventures",
          client_type: "individual",
          primary_contact_name: null,
          primary_contact_email: null,
          city: "Bengaluru",
          state: null,
          is_active: false,
          kyc_status: "required",
          active_matters_count: 0,
          total_matters_count: 1,
        },
      ],
      next_cursor: null,
    });
    render(withClient(<ClientsIndexPage />));
    expect(screen.getByRole("heading", { level: 1, name: "Clients" })).toBeInTheDocument();
    await waitFor(() => expect(listClientsMock).toHaveBeenCalled());

    const row1 = await screen.findByTestId("client-card-c1");
    expect(within(row1).getByRole("link", { name: "Acme Industries" })).toHaveAttribute(
      "href",
      "/app/clients/c1",
    );
    expect(row1).toHaveTextContent("Rohan Mehta");
    expect(row1).toHaveTextContent("rohan@acme.example");
    expect(row1).toHaveTextContent("Mumbai, Maharashtra");
    expect(row1).toHaveTextContent("KYC verified");

    const row2 = screen.getByTestId("client-card-c2");
    expect(row2).toHaveTextContent("Dormant Ventures");
    expect(row2).toHaveTextContent("Inactive");
    expect(row2).toHaveTextContent("Bengaluru");
    expect(row2).toHaveTextContent("Verification required");

    // Type and KYC status filters narrow the table and Reset restores all rows.
    await user.click(screen.getByLabelText("Filter by KYC status"));
    await user.click(await screen.findByRole("option", { name: "KYC verified" }));
    expect(screen.getByTestId("client-card-c1")).toBeInTheDocument();
    expect(screen.queryByTestId("client-card-c2")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Reset filters/i }));
    expect(screen.getByTestId("client-card-c2")).toBeInTheDocument();
  });

  it("supports server search and cursor pagination across client pages", async () => {
    listClientsMock.mockImplementation(
      async ({ q, cursor }: { q?: string; cursor?: string } = {}) => {
        if (q === "Zenith") {
          return {
            clients: [
              {
                id: "c-zen",
                name: "Zenith Chambers",
                client_type: "corporate",
                city: "New Delhi",
                state: "Delhi",
                is_active: true,
                kyc_status: "verified",
                active_matters_count: 1,
                total_matters_count: 1,
              },
            ],
            next_cursor: null,
          };
        }
        if (cursor === "cursor-page-2") {
          return {
            clients: [
              {
                id: "c-page-2",
                name: "Page Two Client",
                client_type: "government",
                city: "Chennai",
                state: "Tamil Nadu",
                is_active: true,
                kyc_status: "required",
                active_matters_count: 0,
                total_matters_count: 0,
              },
            ],
            next_cursor: null,
          };
        }
        return {
          clients: [
            {
              id: "c-page-1",
              name: "Page One Client",
              client_type: "corporate",
              city: "Pune",
              state: "Maharashtra",
              is_active: true,
              kyc_status: "verified",
              active_matters_count: 1,
              total_matters_count: 2,
            },
          ],
          next_cursor: "cursor-page-2",
        };
      },
    );

    render(withClient(<ClientsIndexPage />));
    expect(await screen.findByText("Page One Client", {}, { timeout: 5000 })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(await screen.findByText("Page Two Client", {}, { timeout: 5000 })).toBeInTheDocument();
    expect(listClientsMock).toHaveBeenCalledWith(
      expect.objectContaining({ cursor: "cursor-page-2", limit: 50 }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    expect(await screen.findByText("Page One Client", {}, { timeout: 5000 })).toBeInTheDocument();

    fireEvent.change(screen.getByRole("searchbox", { name: "Search all rows" }), {
      target: { value: "Zenith" },
    });
    expect(await screen.findByText("Zenith Chambers", {}, { timeout: 5000 })).toBeInTheDocument();
    expect(listClientsMock).toHaveBeenCalledWith(
      expect.objectContaining({ q: "Zenith", limit: 50 }),
    );
  });

  it("discloses optional address and tax fields progressively in Indian address order", async () => {
    listClientsMock.mockResolvedValue({ clients: [], next_cursor: null });
    render(withClient(<ClientsIndexPage />));

    fireEvent.click((await screen.findAllByTestId("new-client-open"))[0]);
    const dialog = screen.getByRole("dialog", { name: "Add a client" });
    expect(dialog.className).toContain("max-h-[90vh]");
    expect(dialog.className).toContain("overflow-y-auto");

    const toggle = within(dialog).getByTestId("new-client-more-details");
    const details = within(dialog).getByTestId("new-client-details");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(details).toHaveAttribute("hidden");

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(details).not.toHaveAttribute("hidden");

    const detailLabels = Array.from(details.querySelectorAll("label")).map((el) =>
      el.textContent?.trim(),
    );
    expect(detailLabels).toEqual([
      "Address line 1",
      "Address line 2 (optional)",
      "City",
      "State",
      "Postal code",
      "Country",
      "PAN (optional)",
      "GSTIN (optional)",
      "Internal notes (optional)",
    ]);
    expect(within(dialog).getByLabelText("Country")).toHaveValue("India");

    // Collapsing More details and introducing a detail field error auto-expands it.
    fireEvent.click(toggle);
    expect(details).toHaveAttribute("hidden");
    fireEvent.change(within(dialog).getByLabelText("Postal code"), {
      target: { value: "123" },
    });
    await waitFor(() => expect(toggle).toHaveAttribute("aria-expanded", "true"));
    expect(details).not.toHaveAttribute("hidden");
  });

  it("shows the empty state when the firm has no clients", async () => {
    listClientsMock.mockResolvedValue({ clients: [], next_cursor: null });
    render(withClient(<ClientsIndexPage />));
    expect(await screen.findByText(/No clients yet/i)).toBeInTheDocument();
  });

  it("surfaces an error state when listClients fails", async () => {
    listClientsMock.mockRejectedValue(new Error("network"));
    render(withClient(<ClientsIndexPage />));
    expect(
      await screen.findByText(/Could not load clients/i),
    ).toBeInTheDocument();
  });
});
