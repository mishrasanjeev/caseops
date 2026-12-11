import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { createMock, updateMock, toastSuccess, toastError } = vi.hoisted(() => ({
  createMock: vi.fn(),
  updateMock: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  createOutsideCounselProfile: createMock,
  updateOutsideCounselProfile: updateMock,
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

import { EditCounselDialog, NewCounselDialog } from "@/components/app/NewCounselDialog";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("NewCounselDialog", () => {
  beforeEach(() => {
    createMock.mockReset();
    updateMock.mockReset();
    toastSuccess.mockReset();
    toastError.mockReset();
  });

  it("rejects an empty name and does not call the API", async () => {
    const user = userEvent.setup();
    render(withClient(<NewCounselDialog />));
    await user.click(screen.getByTestId("new-counsel-trigger"));
    await user.click(screen.getByTestId("new-counsel-submit"));
    expect(await screen.findByText(/Firm or individual name is required/i)).toBeInTheDocument();
    expect(createMock).not.toHaveBeenCalled();
  });

  it("BUG-066 rejects numeric-only names, invalid phone, invalid email, and ambiguous jurisdiction codes", async () => {
    const user = userEvent.setup();
    render(withClient(<NewCounselDialog />));
    await user.click(screen.getByTestId("new-counsel-trigger"));
    await user.type(screen.getByLabelText(/Firm or individual name/i), "12345");
    await user.type(screen.getByLabelText(/Primary contact/i), "9999");
    await user.type(screen.getByLabelText(/^Email/i), "bad-email");
    await user.type(screen.getByLabelText(/^Phone/i), "abc-1234");
    await user.type(screen.getByLabelText(/^City/i), "400001");
    await user.type(screen.getByLabelText(/Jurisdictions/i), "CH");
    await user.type(screen.getByLabelText(/Practice areas/i), "###");
    await user.click(screen.getByTestId("new-counsel-submit"));

    expect(await screen.findByText(/Firm or individual name must contain letters/i)).toBeInTheDocument();
    expect(screen.getByText(/Primary contact must contain letters/i)).toBeInTheDocument();
    expect(screen.getByText(/Enter a valid email address/i)).toBeInTheDocument();
    expect(screen.getByText(/Phone cannot contain letters/i)).toBeInTheDocument();
    expect(screen.getByText(/City must contain letters/i)).toBeInTheDocument();
    expect(screen.getByText(/ambiguous code "CH"/i)).toBeInTheDocument();
    expect(screen.getByText(/Practice area "###" must contain letters/i)).toBeInTheDocument();
    expect(createMock).not.toHaveBeenCalled();
  });

  it("submits with CSVs split into arrays and panel_status carried through", async () => {
    const user = userEvent.setup();
    createMock.mockResolvedValue({ id: "c1" });

    render(withClient(<NewCounselDialog />));
    await user.click(screen.getByTestId("new-counsel-trigger"));
    await user.type(
      screen.getByLabelText(/Firm or individual name/i),
      "Khaitan & Co.",
    );
    await user.type(
      screen.getByLabelText(/Jurisdictions/i),
      "Delhi High Court, Bombay High Court, United Kingdom",
    );
    await user.type(
      screen.getByLabelText(/Practice areas/i),
      "Arbitration, IP, White-collar",
    );
    await user.click(screen.getByTestId("new-counsel-submit"));

    await waitFor(() => expect(createMock).toHaveBeenCalledTimes(1));
    const call = createMock.mock.calls[0][0];
    expect(call.name).toBe("Khaitan & Co.");
    expect(call.jurisdictions).toEqual(["Delhi High Court", "Bombay High Court", "United Kingdom"]);
    expect(call.practiceAreas).toEqual(["Arbitration", "IP", "White-collar"]);
    expect(call.panelStatus).toBe("active");
  });

  it("refuses a thirteenth practice area instead of silently dropping it (B4-ADJ-19 sibling)", async () => {
    const user = userEvent.setup();
    createMock.mockResolvedValue({ id: "c1" });
    render(withClient(<NewCounselDialog />));
    await user.click(screen.getByTestId("new-counsel-trigger"));
    await user.type(screen.getByLabelText(/Firm or individual name/i), "Thirteen Areas LLP");
    const areas = screen.getByLabelText(/Practice areas/i);
    await user.type(areas, Array.from({ length: 13 }, (_, i) => `Area ${i + 1}`).join(", "));
    await user.click(screen.getByTestId("new-counsel-submit"));
    expect(await screen.findByText("Enter at most 12, separated by commas; 13 were entered.")).toBeInTheDocument();
    expect(areas).toHaveAttribute("aria-invalid", "true");
    expect(createMock).not.toHaveBeenCalled();
  });

  it("BUG-065 edits an existing counsel profile in place using the same validation rules", async () => {
    const user = userEvent.setup();
    updateMock.mockResolvedValue({ id: "c1" });
    const onOpenChange = vi.fn();
    render(
      withClient(
        <EditCounselDialog
          open
          onOpenChange={onOpenChange}
          counsel={{
            id: "c1",
            company_id: "co1",
            name: "Mehta Chambers",
            primary_contact_name: "Arjun Mehta",
            primary_contact_email: "arjun@mehta.in",
            primary_contact_phone: "+91 98765 43210",
            firm_city: "Delhi",
            jurisdictions: ["Delhi High Court"],
            practice_areas: ["Arbitration"],
            panel_status: "active",
            internal_notes: "Initial note",
            total_matters_count: 2,
            active_matters_count: 1,
            total_spend_minor: 0,
            approved_spend_minor: 0,
            created_at: "2026-12-01T00:00:00Z",
            updated_at: "2026-12-01T00:00:00Z",
          }}
        />,
      ),
    );
    const cityInput = screen.getByLabelText(/^City/i);
    await user.clear(cityInput);
    await user.type(cityInput, "Mumbai");
    await user.click(screen.getByTestId("edit-counsel-submit"));

    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        counselId: "c1",
        patch: expect.objectContaining({ firmCity: "Mumbai", name: "Mehta Chambers" }),
      }),
    );
  });
});
