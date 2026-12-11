import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createContract: vi.fn(),
  updateContractDetails: vi.fn(),
  createTermSuggestion: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  routerPush: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  CONTRACT_TYPE_OPTIONS: [
    { value: "agreement", label: "Agreement" },
    { value: "master_services_agreement", label: "Master services agreement" },
    { value: "other", label: "Other" },
  ],
  createContract: mocks.createContract,
  createContractTermSuggestion: mocks.createTermSuggestion,
}));

vi.mock("@/lib/api/contracts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/contracts")>()),
  updateContractDetails: mocks.updateContractDetails,
}));

vi.mock("sonner", () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.routerPush, replace: vi.fn(), refresh: vi.fn() }),
}));

import { ContractMetadataEditor } from "./ContractMetadataEditor";
import { ContractTermEntry } from "./ContractTermEntry";
import { NewContractDialog } from "./NewContractDialog";
import type { EditableContractMetadata } from "@/lib/api/contracts";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("BUG-051 and BUG-062 contract field-level validation", { timeout: 20_000 }, () => {
  beforeEach(() => {
    Object.values(mocks).forEach((fn) => fn.mockReset());
  });

  it("rejects numeric-only/symbol-only inputs and reversed dates in NewContractDialog (BUG-051)", async () => {
    const user = userEvent.setup();
    render(withClient(<NewContractDialog />));

    await user.click(screen.getByTestId("new-contract-trigger"));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "123456789" } });
    fireEvent.change(screen.getByLabelText("Code"), { target: { value: "987654" } });
    fireEvent.change(screen.getByLabelText("Counterparty (optional)"), { target: { value: "@@@###" } });
    fireEvent.change(screen.getByLabelText("Effective on"), { target: { value: "2027-06-01" } });
    fireEvent.change(screen.getByLabelText("Expires on"), { target: { value: "2027-01-01" } });
    fireEvent.change(screen.getByLabelText("Jurisdiction"), { target: { value: "12345" } });
    fireEvent.change(screen.getByLabelText("Summary (optional)"), { target: { value: "$$$$$" } });

    await user.click(screen.getByTestId("new-contract-submit"));

    expect(await screen.findByText(/Title must contain letters/i)).toBeInTheDocument();
    expect(screen.getByText(/Contract code must include at least one letter/i)).toBeInTheDocument();
    expect(screen.getByText(/Counterparty must contain letters/i)).toBeInTheDocument();
    expect(screen.getByText(/Expiry date cannot be before the effective date/i)).toBeInTheDocument();
    expect(screen.getByText(/Jurisdiction must contain letters/i)).toBeInTheDocument();
    expect(screen.getByText(/Summary must contain letters/i)).toBeInTheDocument();
    expect(mocks.createContract).not.toHaveBeenCalled();
  });

  it("validates fields and edits Jurisdiction in ContractMetadataEditor (BUG-051)", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn().mockResolvedValue(undefined);
    const contract: EditableContractMetadata = {
      title: "Vendor MSA",
      counterparty_name: "Acme India",
      jurisdiction: "New Delhi",
      contract_type: "Agreement",
      contract_type_key: "agreement",
      contract_type_notes: null,
      effective_on: "2026-06-01",
      expires_on: "2027-06-01",
      renewal_on: null,
      auto_renewal: false,
      summary: "Commercial agreement.",
      updated_at: "2026-12-01T10:00:00Z",
    };

    render(
      withClient(
        <ContractMetadataEditor contractId="c1" contract={contract} canEdit onSaved={onSaved} />,
      ),
    );
    expect(screen.getByText("New Delhi")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Edit contract" }));
    fireEvent.change(screen.getByLabelText("Contract title"), { target: { value: "@@@@####" } });
    fireEvent.change(screen.getByLabelText("Jurisdiction"), { target: { value: "123456" } });
    fireEvent.change(screen.getByLabelText("Expiry date"), { target: { value: "2026-05-01" } });

    expect(screen.getByText(/Contract title must contain letters/i)).toBeInTheDocument();
    expect(screen.getByText(/Jurisdiction must contain letters/i)).toBeInTheDocument();
    expect(screen.getByText(/Expiry date cannot be before the effective date/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save contract" })).toBeDisabled();

    // Fix fields and save edited jurisdiction
    mocks.updateContractDetails.mockResolvedValue({});
    fireEvent.change(screen.getByLabelText("Contract title"), { target: { value: "Vendor MSA" } });
    fireEvent.change(screen.getByLabelText("Jurisdiction"), { target: { value: "Mumbai, India" } });
    fireEvent.change(screen.getByLabelText("Expiry date"), { target: { value: "2027-06-01" } });

    await user.click(screen.getByRole("button", { name: "Save contract" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(mocks.updateContractDetails).toHaveBeenCalledWith("c1", {
      jurisdiction: "Mumbai, India",
      expected_updated_at: contract.updated_at,
    });
  });

  it("rejects duration-only, invalid duration, reversed dates, and invalid evidence in ContractTermEntry (BUG-062)", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn().mockResolvedValue(undefined);
    render(
      withClient(
        <ContractTermEntry
          contractId="c1"
          attachments={[{ id: "a1", original_filename: "msa.pdf" }]}
          onSaved={onSaved}
        />,
      ),
    );

    await user.click(screen.getByRole("button", { name: "Add term suggestion" }));

    // Duration-only without any date is blocked
    fireEvent.change(screen.getByLabelText("Suggested duration (months)"), { target: { value: "12" } });
    expect(screen.getByText(/Enter at least one suggested date/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save suggestion" })).toBeDisabled();

    // Reversed expiry < effective, invalid durations (0, -5, 12.5, abc), and numeric-only evidence
    fireEvent.change(screen.getByLabelText("Suggested effective date"), { target: { value: "2027-06-01" } });
    fireEvent.change(screen.getByLabelText("Suggested expiry date"), { target: { value: "2027-01-01" } });
    expect(
      screen.getByText(/Suggested expiry date cannot be before the suggested effective date/i),
    ).toBeInTheDocument();

    for (const bad of ["0", "-5", "12.5", "abc"]) {
      fireEvent.change(screen.getByLabelText("Suggested duration (months)"), { target: { value: bad } });
      expect(screen.getByText(/positive whole number/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Save suggestion" })).toBeDisabled();
    }

    fireEvent.change(screen.getByLabelText("Source evidence"), { target: { value: "@@@@####" } });
    expect(screen.getByText(/Source evidence must contain letters/i)).toBeInTheDocument();
    expect(mocks.createTermSuggestion).not.toHaveBeenCalled();
  });
});
