/**
 * Uday 29 Nov 2026: the contracts list shows Value and Status, but the detail
 * page only wrote the /metadata fields, so value, status, currency, owner and
 * linked matter could not be set from the UI. The commercial editor writes
 * them through PATCH /api/contracts/{id} with the loaded version.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import { ContractCommercialEditor } from "./ContractCommercialEditor";
import { ApiError } from "@/lib/api/config";
import type { EditableContractCommercial } from "@/lib/api/contracts";

const { save, listMattersMock } = vi.hoisted(() => ({ save: vi.fn(), listMattersMock: vi.fn() }));
vi.mock("@/lib/api/contracts", () => ({ updateContractCommercial: save }));
vi.mock("@/lib/api/endpoints", () => ({ listMatters: listMattersMock }));
vi.mock("@/lib/capabilities", () => ({ useCapability: () => true }));

const contract: EditableContractCommercial = {
  status: "draft", currency: "INR", total_value_minor: 25_000_050, owner_membership_id: "m1",
  linked_matter_id: null, updated_at: "2026-11-29T10:00:00Z",
};
const owners = [
  { membership_id: "m1", full_name: "Asha Owner", email: "asha@example.test" },
  { membership_id: "m2", full_name: "Ravi Counsel", email: "ravi@example.test" },
];

beforeEach(() => {
  save.mockReset();
  listMattersMock.mockReset();
  listMattersMock.mockResolvedValue({ matters: [], next_cursor: null });
});

function setup(overrides: Partial<EditableContractCommercial> = {}, canEdit = true) {
  const onSaved = vi.fn().mockResolvedValue(undefined);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const view = render(<QueryClientProvider client={client}>
    <ContractCommercialEditor contractId="c1" contract={{ ...contract, ...overrides }} owner={owners[0]}
      availableOwners={owners} linkedMatter={null} canEdit={canEdit} onSaved={onSaved} />
  </QueryClientProvider>);
  return { ...view, onSaved, user: userEvent.setup() };
}

it("shows the recorded status, value, owner and link", () => {
  setup();
  expect(screen.getByText("₹2,50,000.50")).toBeInTheDocument();
  expect(screen.getByText("Draft")).toBeInTheDocument();
  expect(screen.getByText("Asha Owner")).toBeInTheDocument();
  expect(screen.getByText("Not linked")).toBeInTheDocument();
});

it("offers exactly the server's statuses and sends only changed fields with the loaded version", async () => {
  save.mockResolvedValue({});
  const { user, onSaved } = setup();
  await user.click(screen.getByRole("button", { name: "Edit commercial terms" }));
  const status = screen.getByLabelText("Status");
  expect([...status.querySelectorAll("option")].map((o) => o.getAttribute("value"))).toEqual([
    "draft", "under_review", "negotiation", "executed", "expired", "terminated",
  ]);
  expect(screen.getByLabelText("Contract value")).toHaveValue("250000.50");
  expect(screen.getByRole("button", { name: "Save commercial terms" })).toBeDisabled();
  await user.selectOptions(status, "executed");
  await user.selectOptions(screen.getByLabelText("Currency"), "USD");
  fireEvent.change(screen.getByLabelText("Contract value"), { target: { value: "1,20,00,000" } });
  await user.selectOptions(screen.getByLabelText("Owner"), "m2");
  await user.click(screen.getByRole("button", { name: "Save commercial terms" }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenCalledExactlyOnceWith("c1", {
    status: "executed", currency: "USD", total_value_minor: 1_200_000_000, owner_membership_id: "m2",
    expected_updated_at: contract.updated_at,
  });
});

it("refuses a value the server would reject and clears a value with null", async () => {
  save.mockResolvedValue({});
  const { user } = setup();
  await user.click(screen.getByRole("button", { name: "Edit commercial terms" }));
  const input = screen.getByLabelText("Contract value");
  const saveButton = screen.getByRole("button", { name: "Save commercial terms" });
  for (const bad of ["-5", "12.345", "abc", "90071992547409.92"]) {
    fireEvent.change(input, { target: { value: bad } });
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(saveButton).toBeDisabled();
  }
  expect(screen.getByText("That contract value is larger than CaseOps can store.")).toBeInTheDocument();
  fireEvent.change(input, { target: { value: "90071992547409.91" } });
  expect(input).toHaveAttribute("aria-invalid", "false");
  expect(saveButton).toBeEnabled();
  fireEvent.change(input, { target: { value: "" } });
  await user.click(saveButton);
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenCalledWith("c1", { total_value_minor: null, expected_updated_at: contract.updated_at });
});

it("saves a Rs 5,000 crore value exactly", async () => {
  save.mockResolvedValue({});
  const { user, onSaved } = setup();
  await user.click(screen.getByRole("button", { name: "Edit commercial terms" }));
  fireEvent.change(screen.getByLabelText("Contract value"), { target: { value: "50,00,00,00,000" } });
  await user.click(screen.getByRole("button", { name: "Save commercial terms" }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenCalledExactlyOnceWith("c1", {
    total_value_minor: 5_000_000_000_000, expected_updated_at: contract.updated_at,
  });
});

it("shows a stored value above Rs 2.1 crore and offers it for editing unchanged", async () => {
  const { user } = setup({ total_value_minor: 5_000_000_000_099 });
  expect(screen.getByText("₹50,00,00,00,000.99")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Edit commercial terms" }));
  expect(screen.getByLabelText("Contract value")).toHaveValue("50000000000.99");
  expect(screen.getByLabelText("Contract value")).toHaveAttribute("aria-invalid", "false");
  expect(screen.getByRole("button", { name: "Save commercial terms" })).toBeDisabled();
});

it("keeps a legacy non-ISO currency unless the user picks a valid one", async () => {
  save.mockResolvedValue({});
  const { user } = setup({ currency: "RUPEES" });
  expect(screen.getByText("RUPEES 2,50,000.50")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Edit commercial terms" }));
  expect(screen.getByLabelText("Currency")).toHaveValue("RUPEES");
  await user.selectOptions(screen.getByLabelText("Status"), "negotiation");
  await user.click(screen.getByRole("button", { name: "Save commercial terms" }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(save).toHaveBeenCalledWith("c1", { status: "negotiation", expected_updated_at: contract.updated_at });
});

it("exposes a stale-version reload instead of overwriting a newer save", async () => {
  save.mockRejectedValue(new ApiError(409, "Reload before saving your changes.", null));
  const { user, onSaved } = setup();
  await user.click(screen.getByRole("button", { name: "Edit commercial terms" }));
  await user.selectOptions(screen.getByLabelText("Status"), "terminated");
  await user.click(screen.getByRole("button", { name: "Save commercial terms" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Reload before saving");
  expect(screen.getByRole("button", { name: "Save commercial terms" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Reload contract" }));
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
});

it("offers no edit without contracts:edit", () => {
  setup({}, false);
  expect(screen.queryByRole("button", { name: "Edit commercial terms" })).toBeNull();
});
