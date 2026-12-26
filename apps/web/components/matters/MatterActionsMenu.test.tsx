import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { capability, transitionMatterStatusMock, updateMatterMock, toastSuccess, toastError } =
  vi.hoisted(() => ({
    capability: { archive: true, edit: true },
    transitionMatterStatusMock: vi.fn(),
    updateMatterMock: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
  }));

vi.mock("@/lib/api/endpoints", () => ({
  transitionMatterStatus: transitionMatterStatusMock,
  updateMatter: updateMatterMock,
}));
vi.mock("@/lib/capabilities", () => ({
  useCapability: (name: string) =>
    name === "matters:archive"
      ? capability.archive
      : name === "matters:edit"
        ? capability.edit
        : true,
}));
vi.mock("sonner", () => ({ toast: { success: toastSuccess, error: toastError } }));

import { MatterActionsMenu } from "@/components/matters/MatterActionsMenu";

const ACTIVE = { id: "m-1", matter_code: "CASE-1", status: "active", updated_at: "2026-07-15T08:30:00Z" } as const;

function renderMenu(matter: Parameters<typeof MatterActionsMenu>[0]["matter"]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const view = render(
    <QueryClientProvider client={client}>
      <MatterActionsMenu matter={matter} />
    </QueryClientProvider>,
  );
  return { ...view, invalidate };
}

describe("MatterActionsMenu", () => {
  beforeEach(() => {
    capability.archive = true;
    capability.edit = true;
    transitionMatterStatusMock.mockReset();
    updateMatterMock.mockReset();
    toastSuccess.mockReset();
    toastError.mockReset();
  });

  it("keeps status changes and Dispose matter one deliberate step away in the menu", async () => {
    const user = userEvent.setup();
    renderMenu(ACTIVE);

    const menu = screen.getByRole("button", { name: "Matter actions" });
    expect(menu).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("matter-dispose-trigger")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(menu);
    expect(screen.getByTestId("matter-menu-status-active")).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByTestId("matter-menu-status-on_hold")).not.toHaveAttribute("aria-disabled", "true");
    const item = await screen.findByRole("menuitem", { name: "Dispose matter" });
    expect(item).toHaveAttribute("data-testid", "matter-dispose-trigger");
    expect(screen.queryByRole("menuitem", { name: "Reopen matter" })).toBeNull();

    // Choosing it opens the same reasoned confirmation as before; nothing is disposed yet.
    await user.click(item);
    expect(await screen.findByRole("dialog", { name: "Dispose matter" })).toBeVisible();
    expect(screen.getByTestId("matter-lifecycle-confirm")).toBeDisabled();
    expect(transitionMatterStatusMock).not.toHaveBeenCalled();
  });

  it("lets editors change an active matter's status from the matter menu", async () => {
    const user = userEvent.setup();
    capability.archive = false;
    capability.edit = true;
    updateMatterMock.mockResolvedValue({ ...ACTIVE, status: "on_hold" });
    const { invalidate } = renderMenu(ACTIVE);

    await user.click(screen.getByRole("button", { name: "Matter actions" }));
    expect(screen.queryByTestId("matter-dispose-trigger")).toBeNull();
    await user.click(screen.getByTestId("matter-menu-status-on_hold"));

    await waitFor(() =>
      expect(updateMatterMock).toHaveBeenCalledExactlyOnceWith({
        matterId: "m-1",
        status: "on_hold",
        expected_updated_at: "2026-07-15T08:30:00Z",
      }),
    );
    expect(invalidate).toHaveBeenCalledExactlyOnceWith({ queryKey: ["matters"] });
    expect(toastSuccess).toHaveBeenCalledWith("Status updated to On hold.");
  });

  it("disposes with a reason, refreshes the matter everywhere, and hands focus back to the menu", async () => {
    const user = userEvent.setup();
    transitionMatterStatusMock.mockResolvedValue({ ...ACTIVE, title: "x", status: "disposed" });
    const { invalidate } = renderMenu(ACTIVE);

    await user.click(screen.getByRole("button", { name: "Matter actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Dispose matter" }));
    await user.type(screen.getByTestId("matter-lifecycle-reason"), "Final order received on 15 July.");
    await user.click(screen.getByTestId("matter-lifecycle-confirm"));

    await waitFor(() =>
      expect(transitionMatterStatusMock).toHaveBeenCalledExactlyOnceWith({
        matterId: "m-1",
        to_status: "disposed",
        expected_from_status: "active",
        expected_updated_at: "2026-07-15T08:30:00Z",
        reason: "Final order received on 15 July.",
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(invalidate).toHaveBeenCalledExactlyOnceWith({ queryKey: ["matters"] });
    // The item that opened the dialog is gone with the menu; focus is not lost to the page.
    await waitFor(() => expect(screen.getByRole("button", { name: "Matter actions" })).toHaveFocus());
  });

  it("offers Reopen matter, and only that, on a disposed matter", async () => {
    const user = userEvent.setup();
    renderMenu({ ...ACTIVE, status: "disposed" });

    await user.click(screen.getByRole("button", { name: "Matter actions" }));
    const item = await screen.findByRole("menuitem", { name: "Reopen matter" });
    expect(item).toHaveAttribute("data-testid", "matter-reopen-trigger");
    expect(screen.queryByRole("menuitem", { name: "Dispose matter" })).toBeNull();
    expect(screen.queryByTestId("matter-menu-status-active")).toBeNull();
    await user.click(item);
    expect(await screen.findByRole("dialog", { name: "Reopen matter" })).toBeVisible();
  });

  it("shows no menu to a person who may neither edit nor dispose a matter", () => {
    capability.archive = false;
    capability.edit = false;
    const { container } = renderMenu(ACTIVE);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByRole("button", { name: "Matter actions" })).toBeNull();
  });

  it("says why the action cannot be taken when the matter has no change stamp, instead of failing on a click", async () => {
    const user = userEvent.setup();
    renderMenu({ ...ACTIVE, updated_at: "" });

    await user.click(screen.getByRole("button", { name: "Matter actions" }));
    const item = await screen.findByRole("menuitem", { name: "Dispose matter" });
    expect(item).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText("Reload the page to change this matter's status.")).toBeVisible();
  });
});
