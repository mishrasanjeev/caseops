import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, type RenderResult, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { createMatterMock, fetchForumCatalogMock, toastSuccess, toastError, searchParams } =
  vi.hoisted(() => ({
    createMatterMock: vi.fn(),
    fetchForumCatalogMock: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
    searchParams: { current: null as URLSearchParams | null },
  }));

vi.mock("next/navigation", () => ({ useSearchParams: () => searchParams.current }));

vi.mock("@/lib/api/endpoints", () => ({
  createMatter: createMatterMock,
  fetchForumCatalog: fetchForumCatalogMock,
  listClients: vi.fn().mockResolvedValue({ clients: [], next_cursor: null }),
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

import { NewMatterDialog } from "@/components/app/NewMatterDialog";

function createTestClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

function withClient(children: ReactNode, client = createTestClient()) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function renderDialog(client = createTestClient()) {
  const view = render(withClient(<NewMatterDialog />, client));
  return { view, page: within(view.container) };
}

async function controlledBy(view: RenderResult, trigger: HTMLElement) {
  const id = trigger.getAttribute("aria-controls");
  expect(id).toBeTruthy();
  return waitFor(() => {
    expect(view.container).toBeInTheDocument();
    const element = document.getElementById(id as string);
    expect(element).not.toBeNull();
    return element as HTMLElement;
  });
}

function mountedWithin(view: RenderResult, element: HTMLElement) {
  const queries = within(element);
  return new Proxy(queries, {
    get(target, key) {
      const query = Reflect.get(target, key);
      if (typeof query !== "function") return query;
      return (...args: unknown[]) => {
        expect(view.container).toBeInTheDocument();
        expect(element).toBeInTheDocument();
        return query(...args);
      };
    },
  });
}

async function openDialog(user: UserEvent, view: RenderResult) {
  const trigger = within(view.container).getByTestId("new-matter-trigger");
  await user.click(trigger);
  const element = await controlledBy(view, trigger);
  expect(element).toHaveAttribute("role", "dialog");
  return { element, dialog: mountedWithin(view, element) };
}

async function enterText(user: UserEvent, field: HTMLElement, value: string) {
  await user.click(field);
  expect(field).toHaveFocus();
  await user.paste(value);
  expect(field).toHaveDisplayValue(value);
}

type Dialog = ReturnType<typeof mountedWithin>;

async function fillRequiredMatterFields(user: UserEvent, dialog: Dialog) {
  await enterText(user, await dialog.findByLabelText("Title"), "Spine matter");
  await enterText(user, dialog.getByLabelText("Matter code"), "blr-001");
  await enterText(user, dialog.getByLabelText("Practice area"), "Commercial");
}

function createButton(dialog: Dialog) {
  return dialog.getByRole("button", { name: /Create matter/i });
}

const detailsButton = (dialog: Dialog) => dialog.getByRole("button", { name: "More details" });

async function openDetails(user: UserEvent, dialog: Dialog) {
  if (detailsButton(dialog).getAttribute("aria-expanded") !== "true") {
    await user.click(detailsButton(dialog));
  }
  expect(detailsButton(dialog)).toHaveAttribute("aria-expanded", "true");
}

const DELHI_HIGH_COURT = {
  forum_level: "high_court",
  court_id: "delhi-hc",
  court_name: "Delhi High Court",
  forum_catalog_entry_id: "hc:delhi",
  forum_state: "Delhi",
  forum_district: null,
  forum_city: "New Delhi",
  forum_consumer_level: null,
};

function matterPayload(overrides: Record<string, unknown>) {
  return {
    title: "Spine matter",
    matter_code: "BLR-001",
    client_name: undefined,
    opposing_party: undefined,
    case_number: undefined,
    temporary_e_case_number: undefined,
    cnr_number: undefined,
    filing_date: undefined,
    court_forum_number: undefined,
    item_number: undefined,
    judge_name: undefined,
    next_hearing_on: undefined,
    practice_area: "Commercial",
    description: undefined,
    ...DELHI_HIGH_COURT,
    status: "active",
    ...overrides,
  };
}

async function expectCreatedAndClosed(dialogElement: HTMLElement) {
  await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Matter created"));
  expect(toastSuccess).toHaveBeenCalledTimes(1);
  expect(toastError).not.toHaveBeenCalled();
  await waitFor(() => expect(dialogElement).not.toBeInTheDocument());
}

describe("NewMatterDialog (R6)", () => {
  beforeEach(() => {
    createMatterMock.mockReset();
    fetchForumCatalogMock.mockReset();
    fetchForumCatalogMock.mockResolvedValue({
      entries: [
        {
          id: "sc:india",
          parent_id: null,
          court_id: "supreme-court-india",
          name: "Supreme Court of India",
          forum_type: "supreme_court",
          forum_level: "supreme_court",
          state: null,
          district: null,
          city: "New Delhi",
          consumer_level: null,
          source_name: "CaseOps LW-S4 baseline forum catalog",
          source_url: null,
          lineage: "Supreme Court > India",
          display_order: 10,
        },
        {
          id: "hc:delhi",
          parent_id: null,
          court_id: "delhi-hc",
          name: "Delhi High Court",
          forum_type: "high_court",
          forum_level: "high_court",
          state: "Delhi",
          district: null,
          city: "New Delhi",
          consumer_level: null,
          source_name: "CaseOps LW-S4 baseline forum catalog",
          source_url: null,
          lineage: "High Court > Delhi > Delhi High Court",
          display_order: 24,
        },
        {
          id: "district:delhi:dwarka",
          parent_id: null,
          court_id: null,
          name: "Dwarka Courts Complex",
          forum_type: "district_court",
          forum_level: "lower_court",
          state: "Delhi",
          district: "South-West",
          city: "Dwarka",
          consumer_level: null,
          source_name: "CaseOps LW-S4 baseline forum catalog",
          source_url: null,
          lineage: "District Court > Delhi > South-West > Dwarka",
          display_order: 104,
        },
        {
          id: "consumer:dcdrc:11080086",
          parent_id: "consumer:scdrc:11080000",
          court_id: null,
          name: "Ajmer District Consumer Disputes Redressal Commission",
          forum_type: "consumer_forum",
          forum_level: "tribunal",
          state: "Rajasthan",
          district: "Ajmer",
          city: null,
          consumer_level: "district",
          source_name: "e-Jagriti master commission directory",
          source_url: null,
          lineage: "Consumer Forum > DCDRC > Rajasthan > Ajmer",
          display_order: 108001,
        },
      ],
    });
    toastSuccess.mockReset();
    toastError.mockReset();
  });

  it("shows 5 initial fields with required markers and keeps optional fields under More details", async () => {
    const user = userEvent.setup();
    const { view } = renderDialog();
    const { element, dialog } = await openDialog(user, view);
    await waitFor(() =>
      expect(dialog.getByTestId("new-matter-court-combobox")).toHaveValue(
        "Delhi High Court",
      ),
    );

    // 5 visible fields: Title, Matter code, Practice area, Client, Court
    for (const label of ["Title", "Matter code", "Practice area"]) {
      const field = dialog.getByLabelText(label);
      expect(field).toBeVisible();
      expect(field).toHaveAttribute("aria-required", "true");
    }
    expect(dialog.getByLabelText("Client")).toBeVisible();
    expect(dialog.getByLabelText("Court")).toBeVisible();
    // Never renders the old "Loading forum catalog" notice.
    expect(dialog.queryByText(/Loading forum catalog/i)).toBeNull();
    expect(element.querySelectorAll("[required], [aria-required='true']")).toHaveLength(3);

    expect(detailsButton(dialog)).toHaveAttribute("aria-expanded", "false");
    expect(dialog.getByTestId("new-matter-details")).not.toBeVisible();
    expect(dialog.queryByRole("textbox", { name: "Opposing party" })).toBeNull();
    expect(dialog.queryByRole("textbox", { name: "Case number" })).toBeNull();

    await openDetails(user, dialog);
    expect(dialog.getByTestId("new-matter-details")).toBeVisible();
    for (const label of [
      "Opposing party",
      "Temporary E-Case number",
      "Case number",
      "CNR number",
      "Claim amount (optional)",
      "Description",
    ]) {
      expect(dialog.getByRole("textbox", { name: label })).toBeVisible();
    }
    expect(dialog.getByLabelText("Next hearing date")).toBeVisible();
    expect(dialog.getByRole("combobox", { name: "Status" })).toBeVisible();
  });

  it("shows a DisabledReason beside Create without a 'Loading forum catalog' banner while loading, and allows uncatalogued fallback when empty or failed", async () => {
    const user = userEvent.setup();
    let resolveCatalog: (value: { entries: [] }) => void = () => {};
    fetchForumCatalogMock.mockReturnValue(
      new Promise<{ entries: [] }>((resolve) => {
        resolveCatalog = resolve;
      }),
    );
    const { view } = renderDialog();

    const { element, dialog } = await openDialog(user, view);
    expect(dialog.queryByText(/Loading forum catalog/i)).toBeNull();
    expect(createButton(dialog)).toBeDisabled();
    const reasonId = createButton(dialog).getAttribute("aria-describedby");
    expect(reasonId).toBeTruthy();
    expect(element.querySelector(`[id="${reasonId}"]`)).toHaveTextContent(/Loading courts/i);

    resolveCatalog({ entries: [] });
    await waitFor(() =>
      expect(element.querySelector(`[data-disabled-reason]`)).toHaveTextContent(
        /Other \/ uncatalogued court/i,
      ),
    );
    expect(createButton(dialog)).toBeDisabled();
  });

  it("keeps user-typed court search without snapping back to Delhi High Court and avoids opening an empty client listbox over More details", async () => {
    const user = userEvent.setup();
    const { view } = renderDialog();
    const { dialog } = await openDialog(user, view);

    const courtBox = dialog.getByTestId("new-matter-court-combobox");
    await waitFor(() => expect(courtBox).toHaveValue("Delhi High Court"));
    await user.clear(courtBox);
    await user.type(courtBox, "Bombay HC");
    expect(courtBox).toHaveValue("Bombay HC");

    const clientBox = dialog.getByTestId("new-matter-client-name");
    await user.click(clientBox);
    await user.type(clientBox, "Brand New Petitioner");
    expect(dialog.queryByTestId("new-matter-client-listbox")).toBeNull();
  });

  it("supports choosing an uncatalogued court when the catalog fails", async () => {
    const user = userEvent.setup();
    fetchForumCatalogMock.mockRejectedValue(new Error("catalog down"));
    createMatterMock.mockResolvedValue({
      id: "m-1",
      matter_code: "BLR-001",
      title: "Spine matter",
      created_at: "2026-04-17T10:00:00Z",
      status: "active",
    });
    const { view } = renderDialog();

    const { element, dialog } = await openDialog(user, view);
    await fillRequiredMatterFields(user, dialog);
    expect(createButton(dialog)).toBeDisabled();

    const courtBox = dialog.getByTestId("new-matter-court-combobox");
    await user.click(courtBox);
    await user.type(courtBox, "SIAC");
    await user.click(await dialog.findByTestId("new-matter-court-uncatalogued-option"));
    expect(createButton(dialog)).toBeEnabled();

    await user.click(createButton(dialog));
    await expectCreatedAndClosed(element);
    expect(createMatterMock).toHaveBeenCalledTimes(1);
    expect(createMatterMock.mock.calls[0]).toStrictEqual([
      matterPayload({
        forum_level: "high_court",
        court_id: null,
        court_name: "SIAC",
        forum_catalog_entry_id: null,
        forum_state: null,
        forum_district: null,
        forum_city: null,
        forum_consumer_level: null,
      }),
    ]);
  });

  it("matches shorthand court queries like 'Delhi HC', 'Dwarka', and 'Ajmer' in the single Court combobox", async () => {
    const user = userEvent.setup();
    createMatterMock.mockResolvedValue({
      id: "m-dwarka",
      matter_code: "BLR-001",
      title: "Spine matter",
      created_at: "2026-06-23T10:00:00Z",
      status: "active",
    });
    const { view } = renderDialog();

    const { element, dialog } = await openDialog(user, view);
    await waitFor(() =>
      expect(dialog.getByTestId("new-matter-court-combobox")).toHaveValue(
        "Delhi High Court",
      ),
    );
    await fillRequiredMatterFields(user, dialog);

    const courtBox = dialog.getByTestId("new-matter-court-combobox");
    await user.clear(courtBox);
    await user.type(courtBox, "Dwarka");
    const listbox = await dialog.findByTestId("new-matter-court-listbox");
    await user.click(
      await within(listbox).findByRole("option", { name: /Dwarka Courts Complex/ }),
    );
    expect(courtBox).toHaveValue("Dwarka Courts Complex");

    await user.click(createButton(dialog));
    await expectCreatedAndClosed(element);
    expect(createMatterMock.mock.calls[0]).toStrictEqual([
      matterPayload({
        forum_level: "lower_court",
        court_id: null,
        court_name: "Dwarka Courts Complex",
        forum_catalog_entry_id: "district:delhi:dwarka",
        forum_state: "Delhi",
        forum_district: "South-West",
        forum_city: "Dwarka",
        forum_consumer_level: null,
      }),
    ]);
  });

  it("announces validation errors with aria-invalid + aria-describedby wired to the error id", async () => {
    const user = userEvent.setup();
    const { view } = renderDialog();

    const { element, dialog } = await openDialog(user, view);
    await waitFor(() => expect(createButton(dialog)).toBeEnabled());
    await user.click(createButton(dialog));

    const titleInput = await dialog.findByLabelText("Title");
    await waitFor(() => expect(titleInput).toHaveAttribute("aria-invalid", "true"));
    const errorId = titleInput.getAttribute("aria-describedby");
    expect(errorId).toBeTruthy();
    const errorNode = element.querySelector(`[id="${errorId}"]`);
    expect(errorNode).toHaveAttribute("role", "alert");
    expect(errorNode?.textContent).toMatch(/At least 3 characters/i);
    expect(createMatterMock).not.toHaveBeenCalled();
  });

  it("uppercases the matter code, trims whitespace, and preserves More details even when collapsed", async () => {
    const user = userEvent.setup();
    createMatterMock.mockResolvedValue({
      id: "m-1",
      matter_code: "BLR-001",
      title: "Spine matter",
      created_at: "2026-04-17T10:00:00Z",
      status: "active",
    });
    const { view } = renderDialog();
    const { element, dialog } = await openDialog(user, view);
    await waitFor(() => expect(createButton(dialog)).toBeEnabled());

    await enterText(user, dialog.getByLabelText("Title"), "  Spine matter  ");
    await enterText(user, dialog.getByLabelText("Matter code"), "  blr-001  ");
    await enterText(user, dialog.getByLabelText("Practice area"), "Commercial");
    await openDetails(user, dialog);
    await enterText(user, dialog.getByLabelText("Case number"), " WP(C) 1/2026 ");
    await user.click(detailsButton(dialog));
    expect(dialog.getByTestId("new-matter-details")).not.toBeVisible();
    await user.click(createButton(dialog));

    await expectCreatedAndClosed(element);
    expect(createMatterMock.mock.calls[0]).toStrictEqual([
      matterPayload({ case_number: "WP(C) 1/2026" }),
    ]);
  });

  it("opens More details automatically when an optional field fails validation", async () => {
    const user = userEvent.setup();
    const { view } = renderDialog();
    const { dialog } = await openDialog(user, view);
    await waitFor(() => expect(createButton(dialog)).toBeEnabled());
    await fillRequiredMatterFields(user, dialog);
    await openDetails(user, dialog);
    await enterText(user, dialog.getByTestId("new-matter-claim-amount"), "12.345");
    await user.click(detailsButton(dialog));
    expect(detailsButton(dialog)).toHaveAttribute("aria-expanded", "false");

    await user.click(createButton(dialog));
    expect(await dialog.findByText(/at most two decimals/)).toBeVisible();
    expect(detailsButton(dialog)).toHaveAttribute("aria-expanded", "true");
    await waitFor(() => expect(dialog.getByTestId("new-matter-claim-amount")).toHaveFocus());
    expect(createMatterMock).not.toHaveBeenCalled();
  });

  it("opens once when reached by the New matter link and removes the marker", async () => {
    window.history.replaceState(null, "", "/app/matters?new=1&status=active");
    const view = render(withClient(<NewMatterDialog opensFromLink />));

    const dialog = await within(view.baseElement).findByRole("dialog", { name: "New matter" });
    expect(dialog).toBeVisible();
    expect(window.location.pathname + window.location.search).toBe("/app/matters?status=active");
    expect(window.history.state).toBeNull();
  });
});
