import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

const {
  fetchPersistedFilingChecklistMock,
  saveFilingChecklistMock,
  useCapabilityMock,
} = vi.hoisted(() => ({
  fetchPersistedFilingChecklistMock: vi.fn(),
  saveFilingChecklistMock: vi.fn(),
  useCapabilityMock: vi.fn(),
}));

vi.mock("@/lib/api/drafting-enhancements", () => ({
  fetchPersistedFilingChecklist: fetchPersistedFilingChecklistMock,
  saveFilingChecklist: saveFilingChecklistMock,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: useCapabilityMock,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { FilingChecklistCard } from "@/components/drafting/FilingChecklistCard";

function makeChecklist(checkedMap: Record<string, boolean> = {}) {
  return {
    matter_id: "m-1",
    draft_id: "d-1",
    template_type: "bail",
    court_profile_key: "delhi_hc",
    court_display_name: "High Court of Delhi",
    copies_required: 3,
    court_fee_note: "Fixed court fee applies.",
    limitation_note: null,
    required_field_findings: [],
    missing_required_field_count: 0,
    checked_items: {
      memorandum: Boolean(checkedMap.memorandum),
      vakalatnama: true,
      court_fee: Boolean(checkedMap.court_fee),
    },
    items: [
      {
        id: "memorandum",
        label: "Main pleading / petition",
        description: "Cause-titled pleading.",
        category: "document" as const,
        required: true,
        auto_satisfied: false,
        auto_satisfied_reason: null,
        checked: Boolean(checkedMap.memorandum),
      },
      {
        id: "vakalatnama",
        label: "Vakalatnama",
        description: "Executed power of attorney.",
        category: "document" as const,
        required: true,
        auto_satisfied: true,
        auto_satisfied_reason: "Vakalatnama draft found on this matter.",
        checked: true,
      },
      {
        id: "court_fee",
        label: "Court fee",
        description: "E-stamp or challan.",
        category: "fee" as const,
        required: true,
        auto_satisfied: false,
        auto_satisfied_reason: null,
        checked: Boolean(checkedMap.court_fee),
      },
    ],
  };
}

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("FilingChecklistCard (BUG-095)", () => {
  beforeEach(() => {
    fetchPersistedFilingChecklistMock.mockReset();
    saveFilingChecklistMock.mockReset();
    useCapabilityMock.mockReset();
    useCapabilityMock.mockReturnValue(true);
  });

  it("BUG-095: hydrates saved ticks, saves updated selections via PUT, and retains state across reload", async () => {
    const user = userEvent.setup();
    let persisted = { memorandum: true, court_fee: false };

    fetchPersistedFilingChecklistMock.mockImplementation(async () => makeChecklist(persisted));
    saveFilingChecklistMock.mockImplementation(async ({ items }: { items: Record<string, boolean> }) => {
      persisted = {
        memorandum: Boolean(items.memorandum),
        court_fee: Boolean(items.court_fee),
      };
      return makeChecklist(persisted);
    });

    const first = render(
      withClient(<FilingChecklistCard matterId="m-1" draftId="d-1" courtProfile="delhi_hc" />),
    );

    const memoBox = await screen.findByRole("checkbox", { name: "Main pleading / petition" });
    const feeBox = screen.getByRole("checkbox", { name: "Court fee" });
    expect(memoBox).toBeChecked();
    expect(feeBox).not.toBeChecked();

    // Toggle court fee on and save.
    await user.click(feeBox);
    expect(feeBox).toBeChecked();
    expect(screen.getByTestId("filing-checklist-unsaved")).toBeInTheDocument();

    await user.click(screen.getByTestId("filing-checklist-save"));

    await waitFor(() =>
      expect(saveFilingChecklistMock).toHaveBeenCalledWith({
        matterId: "m-1",
        draftId: "d-1",
        courtProfile: "delhi_hc",
        items: { memorandum: true, court_fee: true },
      }),
    );
    expect(await screen.findByTestId("filing-checklist-saved-status")).toHaveTextContent(
      "Checklist saved",
    );
    expect(toast.success).toHaveBeenCalledWith("Pre-filing checklist saved.");

    // Simulate full page reload by unmounting and mounting with a fresh QueryClient.
    first.unmount();
    render(
      withClient(<FilingChecklistCard matterId="m-1" draftId="d-1" courtProfile="delhi_hc" />),
    );
    expect(
      await screen.findByRole("checkbox", { name: "Main pleading / petition" }),
    ).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Court fee" })).toBeChecked();
  });

  it("BUG-095: hides save button and disables manual checkboxes for read-only viewers", async () => {
    useCapabilityMock.mockReturnValue(false);
    fetchPersistedFilingChecklistMock.mockResolvedValue(makeChecklist({ memorandum: true }));

    render(withClient(<FilingChecklistCard matterId="m-1" draftId="d-1" />));

    const memoBox = await screen.findByRole("checkbox", { name: "Main pleading / petition" });
    expect(memoBox).toBeDisabled();
    expect(screen.queryByTestId("filing-checklist-save")).not.toBeInTheDocument();
  });
});
