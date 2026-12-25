import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  bulkAssignMatterTagMock,
  listMatterTagsMock,
  listMattersMock,
  transitionMatterStatusMock,
  updateMatterMock,
  useCapabilityMock,
  useRouterMock,
} = vi.hoisted(() => ({
  bulkAssignMatterTagMock: vi.fn(),
  listMatterTagsMock: vi.fn(),
  listMattersMock: vi.fn(),
  transitionMatterStatusMock: vi.fn(),
  updateMatterMock: vi.fn(),
  useCapabilityMock: vi.fn(),
  useRouterMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  bulkAssignMatterTag: bulkAssignMatterTagMock,
  listMatterTags: listMatterTagsMock,
  listMatters: listMattersMock,
  transitionMatterStatus: transitionMatterStatusMock,
  updateMatter: updateMatterMock,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: useCapabilityMock,
}));

vi.mock("next/navigation", () => ({
  useRouter: useRouterMock,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import MattersPage from "@/app/app/matters/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("MattersPage", () => {
  beforeEach(() => {
    bulkAssignMatterTagMock.mockReset();
    listMatterTagsMock.mockReset();
    listMattersMock.mockReset();
    updateMatterMock.mockReset();
    transitionMatterStatusMock.mockReset();
    useCapabilityMock.mockReset();
    listMatterTagsMock.mockResolvedValue({
      tags: [
        { id: "tag-1", company_id: "c-1", name: "Urgent", slug: "urgent" },
      ],
    });
    bulkAssignMatterTagMock.mockResolvedValue({
      assigned_count: 1,
      skipped_count: 0,
    });
    updateMatterMock.mockResolvedValue({
      id: "m1",
      matter_code: "ACME-1",
      title: "Acme v Smith",
      status: "disposed",
      practice_area: "Commercial",
      forum_level: "high_court",
      next_hearing_on: null,
      created_at: "2026-04-01T00:00:00Z",
      updated_at: "2026-04-15T00:00:00Z",
    });
    useCapabilityMock.mockImplementation(
      (capability: string) => capability === "matters:edit",
    );
    useRouterMock.mockReturnValue({
      push: vi.fn(),
      replace: vi.fn(),
      refresh: vi.fn(),
    });
  });

  it("renders the Matters header and a row per matter", async () => {
    listMattersMock.mockResolvedValue({
      matters: [
        {
          id: "m1",
          matter_code: "ACME-1",
          title: "Acme v Smith",
          status: "active",
          practice_area: "Commercial",
          forum_level: "high_court",
          claim_amount_minor: 25000000,
          claim_currency: "INR",
          tags: [
            { id: "tag-1", company_id: "c-1", name: "Urgent", slug: "urgent" },
          ],
          has_stay: true,
          has_interim_order: true,
          next_hearing_on: null,
          created_at: "2026-04-01T00:00:00Z",
          updated_at: "2026-04-15T00:00:00Z",
        },
      ],
      next_cursor: null,
    });
    render(withClient(<MattersPage />));
    expect(screen.getByRole("heading", { level: 1, name: "Matters" })).toBeInTheDocument();
    await waitFor(() => expect(listMattersMock).toHaveBeenCalled());
    expect(await screen.findByText(/Acme v Smith/i)).toBeInTheDocument();
    expect(screen.getByText("Urgent")).toBeInTheDocument();
    expect(screen.getByText("Stay")).toBeInTheDocument();
    expect(screen.getByText("Interim")).toBeInTheDocument();
    expect(screen.getByText(/2,50,000/)).toBeInTheDocument();
  });

  it("shows bulk upload only to users with the dedicated matter-import capability", async () => {
    const push = vi.fn();
    useRouterMock.mockReturnValue({ push, replace: vi.fn(), refresh: vi.fn() });
    useCapabilityMock.mockImplementation(
      (capability: string) => capability === "matters:bulk_import",
    );
    listMattersMock.mockResolvedValue({ matters: [], next_cursor: null });

    render(withClient(<MattersPage />));

    const trigger = await screen.findByTestId("matter-import-trigger");
    fireEvent.click(trigger);
    expect(push).toHaveBeenCalledWith("/app/matters/imports");
  });

  it("separates disposal from ordinary status editing", async () => {
    useCapabilityMock.mockImplementation(
      (capability: string) =>
        capability === "matters:edit" || capability === "matters:archive",
    );
    listMattersMock.mockResolvedValue({
      matters: [
        {
          id: "m1",
          matter_code: "ACME-1",
          title: "Acme v Smith",
          status: "active",
          practice_area: "Commercial",
          forum_level: "high_court",
          next_hearing_on: null,
          created_at: "2026-04-01T00:00:00Z",
          updated_at: "2026-04-15T00:00:00Z",
        },
      ],
      next_cursor: null,
    });

    render(withClient(<MattersPage />));

    const statusSelect = await screen.findByLabelText("Status for ACME-1");
    expect(
      within(statusSelect).queryByRole("option", { name: /^Disposed?$/ }),
    ).toBeNull();
    expect(screen.getByTestId("matter-dispose-trigger")).toBeInTheDocument();

    // Clicking Dispose opens the hoisted page-level dialog for this row and submits disposal.
    transitionMatterStatusMock.mockResolvedValue({
      id: "m1",
      matter_code: "ACME-1",
      title: "Acme v Smith",
      status: "disposed",
      updated_at: "2026-04-16T00:00:00Z",
    });
    const user = userEvent.setup();
    await user.click(screen.getByTestId("matter-dispose-trigger"));
    expect(await screen.findByRole("dialog", { name: "Dispose matter" })).toBeVisible();
    await user.type(
      screen.getByTestId("matter-lifecycle-reason"),
      "Disposed by consent decree on 16 April.",
    );
    await user.click(screen.getByTestId("matter-lifecycle-confirm"));
    await waitFor(() =>
      expect(transitionMatterStatusMock).toHaveBeenCalledWith({
        matterId: "m1",
        to_status: "disposed",
        expected_from_status: "active",
        expected_updated_at: "2026-04-15T00:00:00Z",
        reason: "Disposed by consent decree on 16 April.",
      }),
    );
  });

  it("surfaces the QueryErrorState when listMatters throws", async () => {
    listMattersMock.mockRejectedValue(new Error("boom"));
    render(withClient(<MattersPage />));
    expect(
      await screen.findByText(/Could not load matters/i),
    ).toBeInTheDocument();
  });

  it("falls back when legacy matter rows contain malformed claim currency", async () => {
    listMattersMock.mockResolvedValue({
      matters: [
        {
          id: "m1",
          matter_code: "BAD-CURRENCY-1",
          title: "Legacy malformed currency",
          status: "active",
          practice_area: "Commercial",
          forum_level: "high_court",
          claim_amount_minor: 1250000,
          claim_currency: "12$",
          tags: [],
          has_stay: false,
          next_hearing_on: null,
          created_at: "2026-04-01T00:00:00Z",
          updated_at: "2026-04-15T00:00:00Z",
        },
      ],
      next_cursor: null,
    });

    render(withClient(<MattersPage />));

    expect(
      await screen.findByText(/Legacy malformed currency/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/12,500/)).toBeInTheDocument();
  });

  it("passes server-side filters to listMatters", async () => {
    listMattersMock.mockResolvedValue({
      matters: [
        {
          id: "m1",
          matter_code: "ACME-1",
          title: "Acme v Smith",
          status: "active",
          practice_area: "Commercial",
          forum_level: "high_court",
          next_hearing_on: null,
          created_at: "2026-04-01T00:00:00Z",
          updated_at: "2026-04-15T00:00:00Z",
        },
      ],
      next_cursor: null,
    });
    render(withClient(<MattersPage />));
    await waitFor(() => expect(listMattersMock).toHaveBeenCalled());
    await screen.findByText(/Acme v Smith/i);

    fireEvent.change(screen.getByLabelText("Search"), {
      target: { value: "Acme" },
    });
    fireEvent.change(screen.getByLabelText("Min claim"), {
      target: { value: "100000" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Apply/i }));

    await waitFor(() =>
      expect(listMattersMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          q: "Acme",
          min_claim_amount_minor: 10000000,
        }),
      ),
    );
  });

  // CI run 46180992090: text typed into the panel Search within 300 ms of
  // mount was wiped when the table search's first debounce fired with "", so
  // Apply applied no filter and Reset never appeared.
  it("keeps panel Search text typed before the first search debounce fires", async () => {
    listMattersMock.mockResolvedValue({ matters: [], next_cursor: null });
    vi.useFakeTimers();
    try {
      render(withClient(<MattersPage />));
      // Let the first list read resolve so the filter panel renders, while
      // staying well inside the 300 ms search debounce started on mount.
      let elapsed = 0;
      while (!document.getElementById("matter-filter-q") && elapsed < 100) {
        await act(() => vi.advanceTimersByTimeAsync(5));
        elapsed += 5;
      }
      const search = screen.getByLabelText("Search");
      expect(elapsed).toBeLessThan(300);
      fireEvent.change(search, { target: { value: "bounds-1280" } });

      await act(() => vi.advanceTimersByTimeAsync(400));
      expect(search).toHaveValue("bounds-1280");

      fireEvent.click(screen.getByRole("button", { name: /^Apply$/ }));
      await act(() => vi.advanceTimersByTimeAsync(400));

      expect(listMattersMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: "bounds-1280" }),
      );
      expect(screen.getByRole("button", { name: /^Reset$/ })).toBeVisible();
      expect(search).toHaveValue("bounds-1280");
      expect(
        screen.getByRole("searchbox", { name: "Search all rows" }),
      ).toHaveValue("bounds-1280");
    } finally {
      vi.useRealTimers();
    }
  });

  // Owner decision, 5 December 2026: below 1024 px the list comes first and
  // the filters open from a button. jsdom applies no stylesheet, so this pins
  // the classes that do the hiding; the browser spec proves what is seen.
  it("puts the filters behind a Filters button below 1024 px and counts the filters in force", async () => {
    listMattersMock.mockResolvedValue({ matters: [], next_cursor: null });
    render(withClient(<MattersPage />));

    const toggle = await screen.findByTestId("matter-filters-toggle");
    const panel = document.getElementById("matter-filters") as HTMLElement;
    expect(panel).toContainElement(screen.getByTestId("matter-filter-grid"));
    // The button exists only below 1024 px; the panel is closed there and always shown above.
    expect(toggle.parentElement).toHaveClass("lg:hidden");
    expect(toggle).toHaveAccessibleName("Filters");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveAttribute("aria-controls", "matter-filters");
    expect(panel).toHaveClass("hidden", "lg:flex");

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(panel).toHaveClass("flex");
    expect(panel).not.toHaveClass("hidden");

    // Search words are not counted: they stay on screen in the list's own search box.
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "Acme" } });
    fireEvent.change(screen.getByLabelText("Min claim"), { target: { value: "100000" } });
    fireEvent.change(screen.getByLabelText("Max claim"), { target: { value: "900000" } });
    fireEvent.click(screen.getByRole("button", { name: /^Apply$/ }));
    await waitFor(() => expect(toggle).toHaveAccessibleName("Filters (2)"));
    // Applying closes the filters, so a phone shows the answer.
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(panel).toHaveClass("hidden", "lg:flex");
    // The Apply button is hidden with the panel; focus goes to Filters, not to the top of the page.
    expect(toggle).toHaveFocus();

    // A refused range keeps the filters open on the message.
    fireEvent.click(toggle);
    fireEvent.change(screen.getByLabelText("Max claim"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: /^Apply$/ }));
    expect(await screen.findByTestId("matter-claim-filter-error")).toBeInTheDocument();
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveAccessibleName("Filters (2)");

    fireEvent.click(screen.getByRole("button", { name: /^Reset$/ }));
    await waitFor(() => expect(toggle).toHaveAccessibleName("Filters"));
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("keeps the complete filter surface shrinkable and wrapped across breakpoints", async () => {
    listMattersMock.mockResolvedValue({ matters: [], next_cursor: null });
    render(withClient(<MattersPage />));

    const grid = await screen.findByTestId("matter-filter-grid");
    expect(grid).toHaveAttribute("role", "group");
    expect(grid).toHaveAccessibleName("Matter filters");
    expect(grid).toHaveClass("min-w-0", "sm:grid-cols-2", "lg:grid-cols-3");
    // From 1280 px the six filters and their buttons share one row.
    expect(grid.className).toMatch(/(^| )xl:grid-cols-\[[^ ]+_auto\]( |$)/);
    expect(screen.getByRole("button", { name: /Apply/i }).parentElement).toHaveClass("xl:col-span-1");
    expect(screen.getByLabelText("Search")).toBeInTheDocument();
    expect(screen.getByLabelText("Matter status filter")).toBeInTheDocument();
    expect(screen.getByLabelText("Forum filter")).toBeInTheDocument();
    expect(screen.getByLabelText("Tag filter")).toBeInTheDocument();
    expect(screen.getByLabelText("Min claim")).toBeInTheDocument();
    expect(screen.getByLabelText("Max claim")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Apply/i })).toHaveClass(
      "w-full",
      "sm:w-auto",
    );

    fireEvent.change(screen.getByLabelText("Search"), {
      target: { value: "visible reset" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Apply/i }));
    expect(await screen.findByRole("button", { name: /^Reset$/i })).toHaveClass(
      "w-full",
      "sm:w-auto",
    );
  });

  it("lets matter editors activate an On-hold matter from the portfolio", async () => {
    const push = vi.fn();
    useRouterMock.mockReturnValue({
      push,
      replace: vi.fn(),
      refresh: vi.fn(),
    });
    listMattersMock.mockResolvedValue({
      matters: [
        {
          id: "m1",
          matter_code: "ACME-1",
          title: "Acme v Smith",
          status: "on_hold",
          practice_area: "Commercial",
          forum_level: "high_court",
          next_hearing_on: null,
          created_at: "2026-04-01T00:00:00Z",
          updated_at: "2026-04-15T00:00:00Z",
        },
      ],
      next_cursor: null,
    });

    render(withClient(<MattersPage />));

    const statusSelect = await screen.findByLabelText("Status for ACME-1");
    fireEvent.change(statusSelect, { target: { value: "active" } });

    await waitFor(() => expect(updateMatterMock).toHaveBeenCalledTimes(1));
    expect(updateMatterMock).toHaveBeenCalledWith({
      matterId: "m1",
      status: "active",
      expected_updated_at: "2026-04-15T00:00:00Z",
    });
    expect(push).not.toHaveBeenCalled();
  });
});

describe("MattersPage — Uday 2026-11-29 tag and claim filters", () => {
  beforeEach(() => {
    listMatterTagsMock.mockReset();
    listMattersMock.mockReset();
    useCapabilityMock.mockReset();
    // Creation dialogs are covered elsewhere; keep their catalog reads out.
    useCapabilityMock.mockImplementation(
      (capability: string) => capability !== "matters:create" && capability !== "matters:bulk_import",
    );
    useRouterMock.mockReturnValue({ push: vi.fn() });
    listMattersMock.mockResolvedValue({ matters: [], next_cursor: null });
  });

  it("filters by several tags at once and sends them on Apply", async () => {
    const user = userEvent.setup();
    listMatterTagsMock.mockResolvedValue({
      tags: [
        { id: "t-1", company_id: "c-1", name: "Consumer", slug: "consumer" },
        { id: "t-2", company_id: "c-1", name: "Arbitration", slug: "arbitration" },
      ],
    });
    render(withClient(<MattersPage />));
    await waitFor(() => expect(listMattersMock).toHaveBeenCalled());

    await user.click(await screen.findByRole("button", { name: "Tag filter" }));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "Consumer" }));
    await user.click(screen.getByRole("menuitemcheckbox", { name: "Arbitration" }));
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "Tag filter" })).toHaveTextContent("2 tags");
    await user.click(screen.getByRole("button", { name: /Apply/i }));

    await waitFor(() =>
      expect(listMattersMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ tags: ["t-1", "t-2"] }),
      ),
    );
    // Reset clears the tag selection as well.
    await user.click(screen.getByRole("button", { name: /^Reset$/i }));
    await waitFor(() =>
      expect(listMattersMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ tags: undefined }),
      ),
    );
  });

  it("tells the user how to create tags when the firm has none", async () => {
    const user = userEvent.setup();
    listMatterTagsMock.mockResolvedValue({ tags: [] });
    render(withClient(<MattersPage />));
    await waitFor(() => expect(listMatterTagsMock).toHaveBeenCalled());
    await user.click(await screen.findByRole("button", { name: "Tag filter" }));
    expect(await screen.findByTestId("matter-tag-filter-empty")).toHaveTextContent(/No tags yet/);
  });

  it("refuses an invalid or inverted claim range instead of ignoring it", async () => {
    listMatterTagsMock.mockResolvedValue({ tags: [] });
    render(withClient(<MattersPage />));
    await waitFor(() => expect(listMattersMock).toHaveBeenCalledTimes(1));

    fireEvent.change(await screen.findByLabelText("Min claim"), { target: { value: "-500" } });
    fireEvent.click(screen.getByRole("button", { name: /Apply/i }));
    expect(await screen.findByTestId("matter-claim-filter-error")).toHaveTextContent(/^Min claim:/);

    fireEvent.change(screen.getByLabelText("Min claim"), { target: { value: "5,00,000" } });
    fireEvent.change(screen.getByLabelText("Max claim"), { target: { value: "1,00,000" } });
    fireEvent.click(screen.getByRole("button", { name: /Apply/i }));
    expect(await screen.findByTestId("matter-claim-filter-error")).toHaveTextContent(
      "Min claim cannot be more than Max claim.",
    );
    expect(listMattersMock).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByLabelText("Max claim"), { target: { value: "10,00,000.50" } });
    fireEvent.click(screen.getByRole("button", { name: /Apply/i }));
    await waitFor(() =>
      expect(listMattersMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          min_claim_amount_minor: 50_000_000,
          max_claim_amount_minor: 100_000_050,
        }),
      ),
    );
    expect(screen.queryByTestId("matter-claim-filter-error")).toBeNull();
  });

  it("drops a deleted tag from the filter instead of filtering by it", async () => {
    const user = userEvent.setup();
    listMatterTagsMock.mockResolvedValueOnce({
      tags: [
        { id: "t-1", company_id: "c-1", name: "Consumer", slug: "consumer" },
        { id: "t-2", company_id: "c-1", name: "Arbitration", slug: "arbitration" },
      ],
    });
    listMatterTagsMock.mockResolvedValue({
      tags: [{ id: "t-1", company_id: "c-1", name: "Consumer", slug: "consumer" }],
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MattersPage /></QueryClientProvider>);
    await user.click(await screen.findByRole("button", { name: "Tag filter" }));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "Arbitration" }));
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: /^Apply$/ }));
    await waitFor(() =>
      expect(listMattersMock).toHaveBeenLastCalledWith(expect.objectContaining({ tags: ["t-2"] })),
    );
    // Another admin deletes "Arbitration"; the refreshed tag list no longer has it.
    await client.invalidateQueries({ queryKey: ["matter-tags"] });
    await waitFor(() =>
      expect(listMattersMock).toHaveBeenLastCalledWith(expect.objectContaining({ tags: undefined })),
    );
    expect(screen.getByRole("button", { name: "Tag filter" })).toHaveTextContent("All tags");
  });

  it("BUG-11: renders huge claim amounts compactly with full-value tooltip and constrains lengthy matter columns", async () => {
    listMatterTagsMock.mockResolvedValue({ tags: [] });
    listMattersMock.mockResolvedValue({
      matters: [
        {
          id: "m-trident",
          matter_code: "TRIDENT-CONSUMER-2026-000200",
          title: "Consumer matter - Trident 200 with an unusually long descriptive dispute caption",
          status: "active",
          practice_area: "Consumer",
          forum_level: "tribunal",
          court_name: "National Consumer Disputes Redressal Commission, New Delhi",
          client_name: "Trident Consumer Holdings Pvt. Ltd.",
          opposing_party: "Apex Retail Corporation",
          claim_amount_minor: 2_500_000_000_000_000,
          claim_currency: "INR",
          tags: [],
          has_stay: false,
          has_interim_order: false,
          next_hearing_on: null,
          created_at: "2026-04-01T00:00:00Z",
          updated_at: "2026-04-15T00:00:00Z",
        },
        {
          id: "m-normal",
          matter_code: "NORM-1",
          title: "Ordinary civil recovery",
          status: "active",
          practice_area: "Civil",
          forum_level: "lower_court",
          court_name: "Saket District Court",
          client_name: "Normal Client",
          opposing_party: "Other Party",
          claim_amount_minor: 25_000_000,
          claim_currency: "INR",
          tags: [],
          has_stay: false,
          has_interim_order: false,
          next_hearing_on: null,
          created_at: "2026-04-01T00:00:00Z",
          updated_at: "2026-04-15T00:00:00Z",
        },
      ],
      total_count: 2,
      next_cursor: null,
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MattersPage /></QueryClientProvider>);

    const bigClaim = await screen.findByTestId("matter-claim-m-trident");
    expect(bigClaim).toHaveTextContent("₹25L Cr");
    expect(bigClaim).toHaveAttribute("data-full-claim", "₹2,50,00,00,00,00,000");
    expect(bigClaim).toHaveAttribute("title", "₹2,50,00,00,00,00,000");
    expect(bigClaim).toHaveClass("whitespace-nowrap", "tabular-nums");

    const normalClaim = screen.getByTestId("matter-claim-m-normal");
    expect(normalClaim).toHaveTextContent("₹2,50,000");
    expect(normalClaim).toHaveAttribute("data-full-claim", "₹2,50,000");
    expect(normalClaim).not.toHaveAttribute("title");

    const titleSpan = screen.getByText(
      "Consumer matter - Trident 200 with an unusually long descriptive dispute caption",
    );
    expect(titleSpan).toHaveClass("truncate");
    expect(titleSpan).toHaveAttribute(
      "title",
      "Consumer matter - Trident 200 with an unusually long descriptive dispute caption",
    );
    expect(titleSpan.parentElement).toHaveClass("max-w-[220px]");

    const codeSpan = screen.getByText("TRIDENT-CONSUMER-2026-000200");
    expect(codeSpan).toHaveClass("max-w-[120px]", "truncate");
    expect(codeSpan).toHaveAttribute("title", "TRIDENT-CONSUMER-2026-000200");
  });

  it("BUG-08: separates Active matters from Disposed matters via tabs using server-side exclude_status and status filters", async () => {
    const user = userEvent.setup();
    listMatterTagsMock.mockResolvedValue({ tags: [] });
    listMattersMock.mockImplementation(
      async (params?: { status?: string; exclude_status?: string }) => {
        if (params?.status === "disposed") {
          return {
            matters: [
              {
                id: "m-disposed",
                matter_code: "DISP-01",
                title: "Disposed Arbitration Award",
                status: "disposed",
                practice_area: "Arbitration",
                forum_level: "high_court",
                tags: [],
                has_stay: false,
                next_hearing_on: null,
                created_at: "2026-04-01T00:00:00Z",
                updated_at: "2026-04-20T00:00:00Z",
              },
            ],
            total_count: 1,
            next_cursor: null,
          };
        }
        return {
          matters: [
            {
              id: "m-active",
              matter_code: "ACT-01",
              title: "Active Writ Petition",
              status: "active",
              practice_area: "Constitutional",
              forum_level: "high_court",
              tags: [],
              has_stay: false,
              next_hearing_on: null,
              created_at: "2026-04-01T00:00:00Z",
              updated_at: "2026-04-15T00:00:00Z",
            },
          ],
          total_count: 1,
          next_cursor: null,
        };
      },
    );

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MattersPage />
      </QueryClientProvider>,
    );

    // Default Active matters tab excludes disposed matters.
    expect(await screen.findByText("Active Writ Petition")).toBeInTheDocument();
    expect(screen.queryByText("Disposed Arbitration Award")).toBeNull();
    expect(listMattersMock).toHaveBeenCalledWith(
      expect.objectContaining({ exclude_status: "disposed", status: undefined }),
    );
    expect(screen.getByTestId("matters-tab-active")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("matters-tab-disposed")).toHaveAttribute("aria-selected", "false");

    // Switching to Disposed matters tab loads only disposed matters.
    await user.click(screen.getByTestId("matters-tab-disposed"));
    expect(await screen.findByText("Disposed Arbitration Award")).toBeInTheDocument();
    expect(screen.queryByText("Active Writ Petition")).toBeNull();
    expect(listMattersMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: "disposed", exclude_status: undefined }),
    );
    expect(screen.getByTestId("matters-tab-disposed")).toHaveAttribute("aria-selected", "true");

    // Switching back to Active matters restores non-disposed list.
    await user.click(screen.getByTestId("matters-tab-active"));
    expect(await screen.findByText("Active Writ Petition")).toBeInTheDocument();
    expect(listMattersMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ exclude_status: "disposed", status: undefined }),
    );
  });

  it("applies server-side filters when pressing Enter in the filter search input", async () => {
    listMatterTagsMock.mockResolvedValue({ tags: [] });
    listMattersMock.mockResolvedValue({ matters: [], next_cursor: null });
    render(withClient(<MattersPage />));
    await waitFor(() => expect(listMattersMock).toHaveBeenCalledTimes(1));

    const searchInput = await screen.findByLabelText("Search");
    fireEvent.change(searchInput, { target: { value: "Delhi HC" } });
    fireEvent.keyDown(searchInput, { key: "Enter" });

    await waitFor(() =>
      expect(listMattersMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: "Delhi HC" }),
      ),
    );
  });
});
