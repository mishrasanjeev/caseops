/**
 * Uday 29 Nov 2026: the New client form now records PAN, GSTIN and internal
 * notes (the create half of the create/edit parity), with the server's
 * PAN / GSTIN rules applied before submit.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { createClientMock, listClientsMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(),
  listClientsMock: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/api/endpoints", () => ({ listClients: listClientsMock, createClient: createClientMock }));
vi.mock("@/lib/capabilities", () => ({ useCapability: () => true }));

import ClientsIndexPage from "@/app/app/clients/page";

async function openDialog() {
  listClientsMock.mockResolvedValue({ clients: [], next_cursor: null });
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ClientsIndexPage />
    </QueryClientProvider>,
  );
  await user.click((await screen.findAllByTestId("new-client-open"))[0]);
  const dialog = within(screen.getByRole("dialog", { name: "Add a client" }));
  return { user, dialog };
}

describe("New client form tax identifiers", () => {
  beforeEach(() => {
    createClientMock.mockReset();
    listClientsMock.mockReset();
  });

  it("blocks submit on a malformed PAN or GSTIN and says what the format is", async () => {
    const { user, dialog } = await openDialog();
    fireEvent.change(dialog.getByLabelText("Name"), { target: { value: "Synthetic Traders Pvt Ltd" } });
    const submit = dialog.getByRole("button", { name: "Add client" });
    expect(submit).toBeEnabled();
    await user.click(dialog.getByTestId("new-client-more-details"));
    fireEvent.change(dialog.getByLabelText("PAN (optional)"), { target: { value: "ABCDE12345" } });
    expect(dialog.getByText(/PAN must be 10 characters/)).toBeInTheDocument();
    expect(submit).toBeDisabled();
    fireEvent.change(dialog.getByLabelText("PAN (optional)"), { target: { value: "ABCDE1234F" } });
    fireEvent.change(dialog.getByLabelText("GSTIN (optional)"), { target: { value: "27ABCDE1234F1Z" } });
    expect(dialog.getByText(/GSTIN must be 15 characters/)).toBeInTheDocument();
    expect(submit).toBeDisabled();
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it("sends normalised PAN, GSTIN and internal notes with the new client", async () => {
    createClientMock.mockResolvedValue({ id: "client-1" });
    const { user, dialog } = await openDialog();
    fireEvent.change(dialog.getByLabelText("Name"), { target: { value: "Synthetic Traders Pvt Ltd" } });
    await user.click(dialog.getByTestId("new-client-more-details"));
    fireEvent.change(dialog.getByLabelText("PAN (optional)"), { target: { value: " abcde1234f" } });
    fireEvent.change(dialog.getByLabelText("GSTIN (optional)"), { target: { value: "27abcde1234f1z5 " } });
    fireEvent.change(dialog.getByLabelText("Internal notes (optional)"), { target: { value: " Retainer on file " } });
    await user.click(dialog.getByRole("button", { name: "Add client" }));
    await waitFor(() => expect(createClientMock).toHaveBeenCalledTimes(1));
    expect(createClientMock.mock.calls[0][0]).toMatchObject({
      name: "Synthetic Traders Pvt Ltd", pan: "ABCDE1234F", gstin: "27ABCDE1234F1Z5", internal_notes: "Retainer on file",
    });
  });

  it("sends null identifiers when they are left blank", async () => {
    createClientMock.mockResolvedValue({ id: "client-2" });
    const { user, dialog } = await openDialog();
    fireEvent.change(dialog.getByLabelText("Name"), { target: { value: "Synthetic Person" } });
    await user.click(dialog.getByRole("button", { name: "Add client" }));
    await waitFor(() => expect(createClientMock).toHaveBeenCalledTimes(1));
    expect(createClientMock.mock.calls[0][0]).toMatchObject({ pan: null, gstin: null, internal_notes: null });
  });
});
