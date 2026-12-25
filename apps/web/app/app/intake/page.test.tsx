import { defaultScheduler, notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { checkMatterCodeAvailableMock, listIntakeMock, promoteIntakeMock, useCapabilityMock } = vi.hoisted(() => ({
  checkMatterCodeAvailableMock: vi.fn(),
  listIntakeMock: vi.fn(),
  promoteIntakeMock: vi.fn(),
  useCapabilityMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  checkMatterCodeAvailable: checkMatterCodeAvailableMock,
  listIntakeRequests: listIntakeMock,
  createIntakeRequest: vi.fn(),
  updateIntakeRequest: vi.fn(),
  promoteIntakeRequest: promoteIntakeMock,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (cap: string) => useCapabilityMock(cap),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import IntakePage, { suggestNextMatterCode } from "@/app/app/intake/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("IntakePage", () => {
  beforeEach(() => {
    checkMatterCodeAvailableMock.mockReset();
    // A debounced check can fire for a partially typed value on a loaded
    // runner; it must resolve like the real client instead of crashing.
    checkMatterCodeAvailableMock.mockImplementation(async (code: string) => ({
      available: true,
      normalised: code,
      suggestion: null,
      reason: null,
    }));
    listIntakeMock.mockReset();
    promoteIntakeMock.mockReset();
    useCapabilityMock.mockReset();
    useCapabilityMock.mockImplementation(() => true);
    listIntakeMock.mockResolvedValue({ requests: [] });
  });

  it("renders the intake heading and calls listIntakeRequests", async () => {
    render(withClient(<IntakePage />));
    expect(screen.getByRole("heading", { level: 1, name: "Intake" })).toBeInTheDocument();
    await waitFor(() => expect(listIntakeMock).toHaveBeenCalledTimes(1));
  });

  it(
    "Ram-BUG-002: status counts are derived from the unfiltered set so they don't reset when the user clicks a filter tile",
    async () => {
      // Three requests across two statuses; the unfiltered fetch
      // returns all of them once. The page should derive
      // counts.new=2 and counts.in_progress=1 from this single
      // payload — and KEEP showing 2/1 even when the user clicks
      // any filter tile (no second fetch with status param). The
      // prior bug refetched on filter click and zeroed every other
      // count.
      listIntakeMock.mockResolvedValue({
        requests: [
          { id: "r1", status: "new", title: "A", category: "other",
            requester_name: "X", description: "", priority: "low",
            submitted_by_membership_id: null, submitted_by_name: null,
            assigned_to_membership_id: null, assigned_to_name: null,
            linked_matter_id: null, linked_matter_code: null, promotable: true,
            triage_notes: null, business_unit: null,
            created_at: "2026-04-22T00:00:00Z",
            updated_at: "2026-04-22T00:00:00Z" },
          { id: "r2", status: "new", title: "B", category: "other",
            requester_name: "Y", description: "", priority: "low",
            submitted_by_membership_id: null, submitted_by_name: null,
            assigned_to_membership_id: null, assigned_to_name: null,
            linked_matter_id: null, linked_matter_code: null, promotable: true,
            triage_notes: null, business_unit: null,
            created_at: "2026-04-22T00:00:00Z",
            updated_at: "2026-04-22T00:00:00Z" },
          { id: "r3", status: "in_progress", title: "C", category: "other",
            requester_name: "Z", description: "", priority: "low",
            submitted_by_membership_id: null, submitted_by_name: null,
            assigned_to_membership_id: null, assigned_to_name: null,
            linked_matter_id: null, linked_matter_code: "M-001", promotable: false,
            triage_notes: null, business_unit: null,
            created_at: "2026-04-22T00:00:00Z",
            updated_at: "2026-04-22T00:00:00Z" },
        ],
      });

      render(withClient(<IntakePage />));
      // Single un-status'd fetch.
      await waitFor(() => {
        expect(listIntakeMock).toHaveBeenCalledTimes(1);
        expect(listIntakeMock.mock.calls[0][0]).toEqual({ status: null });
      });

      // Tile values come from the full set: All=3, New=2, InProgress=1.
      // The legible-string check looks for the count rendered
      // alongside the status label — counts are unique per tile so
      // a substring assertion is sufficient.
      await waitFor(() => {
        expect(screen.getByText("3")).toBeInTheDocument(); // All
        expect(screen.getByText("2")).toBeInTheDocument(); // New
        expect(screen.getAllByText("1").length).toBeGreaterThan(0);
      });
    },
  );

  it.each([
    ["rejected", false],
    ["completed", false],
    ["new", true],
    ["triaging", true],
    ["in_progress", true],
  ] as const)(
    "Uday 2026-11-29: a %s intake offers Promote to matter only when the server says it is promotable",
    async (status, promotable) => {
      const user = userEvent.setup();
      listIntakeMock.mockResolvedValue({
        requests: [
          {
            id: `r-${status}`, status, title: `Request ${status}`, category: "other",
            requester_name: "Uday", requester_email: null,
            description: "A request that may or may not become a matter.",
            priority: "medium", submitted_by_membership_id: null, submitted_by_name: null,
            assigned_to_membership_id: null, assigned_to_name: null,
            linked_matter_id: null, linked_matter_code: null, promotable,
            triage_notes: null, business_unit: null, desired_by: null,
            created_at: "2026-11-29T00:00:00Z", updated_at: "2026-11-29T00:00:00Z",
          },
        ],
      });
      render(withClient(<IntakePage />));
      await user.click(await screen.findByRole("button", { name: new RegExp(`Request ${status}`) }));
      // The row is expanded: its status control is on screen either way.
      expect(await screen.findByRole("combobox", { name: "Update status" })).toBeInTheDocument();
      if (promotable) {
        expect(screen.getByRole("button", { name: /Promote to matter/i })).toBeInTheDocument();
      } else {
        expect(screen.queryByRole("button", { name: /Promote to matter/i })).toBeNull();
      }
    },
  );

  // 6 December 2026. The All tile counted the list as filtered, so choosing
  // a status made "All" read that status's count. Below 1024 px the tiles
  // open from a Filters button (jsdom applies no stylesheet, so the classes
  // that do the hiding are pinned here; the browser spec proves what is seen).
  it("keeps the All count when a status is chosen, shows priority in words, and puts the tiles behind Filters", async () => {
    const user = userEvent.setup();
    const row = (id: string, status: string, priority: string) => ({
      id, status, title: `Request ${id}`, category: "other",
      requester_name: "X", requester_email: null, description: "", priority,
      submitted_by_membership_id: null, submitted_by_name: null,
      assigned_to_membership_id: null, assigned_to_name: null,
      linked_matter_id: null, linked_matter_code: null, promotable: true,
      triage_notes: null, business_unit: null, desired_by: null,
      created_at: "2026-04-22T00:00:00Z", updated_at: "2026-04-22T00:00:00Z",
    });
    listIntakeMock.mockResolvedValue({
      requests: [row("r1", "new", "urgent"), row("r2", "new", "low"), row("r3", "in_progress", "medium")],
    });
    render(withClient(<IntakePage />));

    const tile = (label: string) => screen.getByRole("button", { name: new RegExp(`^${label}\\s*\\d+$`) });
    await waitFor(() => expect(tile("All")).toHaveTextContent("3"));
    const toggle = screen.getByTestId("intake-filters-toggle");
    const tiles = document.getElementById("intake-filters") as HTMLElement;
    expect(toggle.parentElement).toHaveClass("lg:hidden");
    expect(toggle).toHaveAccessibleName("Filters");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(tiles).toHaveClass("hidden", "lg:grid");

    // A stored priority is never printed as it is stored.
    expect(screen.getByText("Urgent")).toBeInTheDocument();
    expect(screen.getByText("Low")).toBeInTheDocument();
    expect(screen.queryByText("urgent")).toBeNull();

    await user.click(toggle);
    expect(tiles).toHaveClass("grid");
    expect(tiles).not.toHaveClass("hidden");
    await user.click(tile("In progress"));
    // One request is listed, and every tile still counts the whole queue.
    expect(screen.getByTestId("intake-request-list").children).toHaveLength(1);
    expect(tile("All")).toHaveTextContent("3");
    expect(tile("New")).toHaveTextContent("2");
    expect(tile("In progress")).toHaveAttribute("aria-pressed", "true");
    // Choosing closes the tiles, counts the filter on the button, and keeps focus on it.
    expect(toggle).toHaveAccessibleName("Filters (1)");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(tiles).toHaveClass("hidden", "lg:grid");
    expect(toggle).toHaveFocus();

    await user.click(toggle);
    await user.click(tile("All"));
    expect(toggle).toHaveAccessibleName("Filters");
    expect(screen.getByTestId("intake-request-list").children).toHaveLength(3);
  });

  it("blocks promote-to-matter when the matter code contains spaces or symbols", async () => {
    const user = userEvent.setup();
    listIntakeMock.mockResolvedValue({
      requests: [
        {
          id: "r-invalid-code",
          status: "new",
          title: "Cheque bounce request",
          category: "litigation_support",
          requester_name: "Hari",
          requester_email: null,
          description: "Please open a matter for a cheque dishonour notice issue.",
          priority: "medium",
          submitted_by_membership_id: null,
          submitted_by_name: null,
          assigned_to_membership_id: null,
          assigned_to_name: null,
          linked_matter_id: null,
          linked_matter_code: null,
          promotable: true,
          triage_notes: null,
          business_unit: null,
          desired_by: null,
          created_at: "2026-06-26T00:00:00Z",
          updated_at: "2026-06-26T00:00:00Z",
        },
      ],
    });

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const notifications: Array<() => void> = [];
    notifyManager.setScheduler(callback => {
      expect(notifications.length).toBeLessThan(8);
      notifications.push(callback);
    });
    let view: Pick<ReturnType<typeof render>, "unmount"> | undefined;
    try {
      expect(vi.isFakeTimers()).toBe(false);
      view = render(<QueryClientProvider client={client}><IntakePage /></QueryClientProvider>);
      expect(listIntakeMock).toHaveBeenCalledTimes(1);
      await act(async () => { await listIntakeMock.mock.results[0].value; });
      expect(client.getQueryState(["intake", "requests", "all"])?.status).toBe("success");
      expect(screen.queryByRole("button", { name: /Cheque bounce request/i })).toBeNull();
      expect(notifications).toHaveLength(1);
      // Settling the fixture does not deliver the query observer's update.
      await act(async () => { notifications.splice(0).forEach(callback => callback()); });
      expect(notifications).toHaveLength(0);
      await user.click(screen.getByRole("button", { name: /Cheque bounce request/i }));
      await user.click(await screen.findByRole("button", { name: /Promote to matter/i }));
      // One event avoids a legitimate check for the valid intermediate "BAD".
      await user.click(screen.getByTestId("intake-promote-code"));
      await user.paste("BAD CODE/1");

      expect(await screen.findByRole("alert")).toHaveTextContent(
        /letters, numbers, and hyphens only/i,
      );
      expect(screen.getByTestId("intake-promote-confirm")).toBeDisabled();
      expect(checkMatterCodeAvailableMock).not.toHaveBeenCalled();
      expect(promoteIntakeMock).not.toHaveBeenCalled();
    } finally {
      try { view?.unmount(); } finally {
        try { client.clear(); } finally {
          notifications.length = 0;
          notifyManager.setScheduler(defaultScheduler);
        }
      }
    }
    expect(client.getQueryCache().getAll()).toHaveLength(0);
  });

  it("cancels stale in-flight availability checks when code changes or the dialog unmounts", async () => {
    vi.useFakeTimers();
    try {
      let resolveStale!: (value: {
        available: boolean;
        normalised: string;
        suggestion: string | null;
        reason: string | null;
      }) => void;
      checkMatterCodeAvailableMock.mockImplementation((code: string) => {
        if (code === "OLD-1") {
          return new Promise((resolve) => {
            resolveStale = resolve;
          });
        }
        return Promise.resolve({
          available: true,
          normalised: code,
          suggestion: null,
          reason: null,
        });
      });

      listIntakeMock.mockResolvedValue({
        requests: [
          {
            id: "r-stale-check",
            status: "new",
            title: "Stale availability check",
            category: "other",
            requester_name: "Priya",
            requester_email: null,
            description: "Check stale code cleanup",
            priority: "medium",
            submitted_by_membership_id: null,
            submitted_by_name: null,
            assigned_to_membership_id: null,
            assigned_to_name: null,
            linked_matter_id: null,
            linked_matter_code: null,
            promotable: true,
            triage_notes: null,
            business_unit: null,
            desired_by: null,
            created_at: "2026-12-01T00:00:00Z",
            updated_at: "2026-12-01T00:00:00Z",
          },
        ],
      });

      const view = render(withClient(<IntakePage />));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
      fireEvent.click(screen.getByRole("button", { name: /Stale availability check/i }));
      fireEvent.click(screen.getByRole("button", { name: /Promote to matter/i }));

      const input = screen.getByTestId("intake-promote-code");
      fireEvent.change(input, { target: { value: "OLD-1" } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(400);
      });
      expect(checkMatterCodeAvailableMock).toHaveBeenCalledWith("OLD-1");
      expect(resolveStale).toBeDefined();

      // User changes code before OLD-1 responds; cleanup must cancel OLD-1.
      fireEvent.change(input, { target: { value: "NEW-2" } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(400);
      });
      expect(checkMatterCodeAvailableMock).toHaveBeenCalledWith("NEW-2");
      expect(screen.getByTestId("intake-promote-confirm")).toBeEnabled();

      // Now the stale OLD-1 check resolves late with a conflicting unavailable
      // payload targeting NEW-2 — it MUST be ignored because cleanup cancelled it.
      await act(async () => {
        resolveStale({
          available: false,
          normalised: "NEW-2",
          suggestion: "NEW-3",
          reason: "already in use",
        });
        await Promise.resolve();
      });
      expect(screen.getByTestId("intake-promote-confirm")).toBeEnabled();
      expect(screen.queryByText(/NEW-3/)).not.toBeInTheDocument();

      // Unmounting while a check is pending also cleans up cleanly.
      let resolveAfterUnmount!: (value: {
        available: boolean;
        normalised: string;
        suggestion: string | null;
        reason: string | null;
      }) => void;
      checkMatterCodeAvailableMock.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveAfterUnmount = resolve;
          }),
      );
      fireEvent.change(input, { target: { value: "UNMOUNT-1" } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(400);
      });
      view.unmount();
      await act(async () => {
        resolveAfterUnmount({
          available: false,
          normalised: "UNMOUNT-1",
          suggestion: "UNMOUNT-2",
          reason: "taken",
        });
        await Promise.resolve();
      });
    } finally {
      vi.useRealTimers();
    }
  });
});


// BUG-017 Hari 2026-04-21: PromoteButton catches the backend's
// ``already in use`` 400 and auto-suggests a bumped code. The pure
// helper is exported so we can pin the bump logic here.
describe("suggestNextMatterCode", () => {
  it("bumps a trailing numeric segment by 1", () => {
    expect(suggestNextMatterCode("CORP-ARB-99")).toBe("CORP-ARB-100");
    expect(suggestNextMatterCode("HARI-DUP-1")).toBe("HARI-DUP-2");
  });
  it("preserves zero-padding on the bump", () => {
    expect(suggestNextMatterCode("CASE-0009")).toBe("CASE-0010");
    expect(suggestNextMatterCode("CASE-099")).toBe("CASE-100");
  });
  it("appends -2 when the code has no trailing digits", () => {
    expect(suggestNextMatterCode("BAIL-NEW")).toBe("BAIL-NEW-2");
  });
  it("returns null for empty input", () => {
    expect(suggestNextMatterCode("")).toBeNull();
    expect(suggestNextMatterCode("A")).toBeNull();
  });
});
