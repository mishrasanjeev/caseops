import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ApiError } from "@/lib/api/config";

afterEach(() => cleanup());

function Harness({
  onConfirm,
  confirmDisabled = false,
  onOpenChange,
}: {
  onConfirm: () => Promise<unknown>;
  confirmDisabled?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Remove grant</button>
      <ConfirmDialog
        open={open}
        onOpenChange={(next) => {
          onOpenChange?.(next);
          setOpen(next);
        }}
        title={'Revoke access for "Asha Rao"?'}
        description="Asha Rao loses access to this matter at once."
        confirmLabel="Revoke access"
        pendingLabel="Revoking…"
        onConfirm={onConfirm}
        errorFallback="Could not revoke access."
        confirmDisabled={confirmDisabled}
        testId="grant-revoke-dialog"
      >
        <p>Her open tasks stay assigned.</p>
      </ConfirmDialog>
    </>
  );
}

async function open(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Remove grant" }));
  await screen.findByText('Revoke access for "Asha Rao"?');
  return within(screen.getByRole("alertdialog", { name: 'Revoke access for "Asha Rao"?' }));
}

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((accept, refuse) => { resolve = accept; reject = refuse; });
  return { promise, resolve, reject };
}

describe("ConfirmDialog", () => {
  it("is a named alert dialog that states the consequence and focuses Cancel", async () => {
    const user = userEvent.setup();
    render(<Harness onConfirm={vi.fn()} />);
    const dialog = await open(user);
    const element = screen.getByRole("alertdialog");
    // The consequences passed as children are part of the description a screen reader hears.
    expect(element).toHaveAccessibleDescription(/loses access to this matter at once\.\s*Her open tasks stay assigned\./);
    expect(dialog.getByText("Her open tasks stay assigned.")).toBeVisible();
    expect(dialog.getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(dialog.getByRole("button", { name: "Revoke access" })).toBeEnabled();
  });

  it("Cancel and Escape close it without running the action", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<Harness onConfirm={onConfirm} />);
    let dialog = await open(user);
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    dialog = await open(user);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("runs the action once, shows it pending, cannot be dismissed meanwhile, and closes on success", async () => {
    const user = userEvent.setup();
    const action = deferred();
    const onConfirm = vi.fn(() => action.promise);
    const onOpenChange = vi.fn();
    render(<Harness onConfirm={onConfirm} onOpenChange={onOpenChange} />);
    const dialog = await open(user);
    await user.click(dialog.getByRole("button", { name: "Revoke access" }));
    const pending = await dialog.findByRole("button", { name: "Revoking…" });
    expect(pending).toBeDisabled();
    expect(pending).toHaveAttribute("aria-busy", "true");
    expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("alertdialog")).toBeVisible();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    action.resolve();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("keeps the dialog open with the server's message when the action fails, and lets the user retry", async () => {
    const user = userEvent.setup();
    const onConfirm = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new ApiError(409, "Access changed; reload and try again.", {}))
      .mockResolvedValueOnce(undefined);
    render(<Harness onConfirm={onConfirm} />);
    const dialog = await open(user);
    await user.click(dialog.getByRole("button", { name: "Revoke access" }));
    await dialog.findByText("Access changed; reload and try again.");
    expect(dialog.getByRole("alert")).toHaveTextContent("Access changed; reload and try again.");
    expect(screen.getByRole("alertdialog")).toBeVisible();
    expect(dialog.getByRole("button", { name: "Cancel" })).toBeEnabled();
    await user.click(dialog.getByRole("button", { name: "Revoke access" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });

  it("uses the fallback for a failure without a message and starts clean when reopened", async () => {
    const user = userEvent.setup();
    render(<Harness onConfirm={vi.fn().mockRejectedValue({})} />);
    let dialog = await open(user);
    await user.click(dialog.getByRole("button", { name: "Revoke access" }));
    await dialog.findByText("Could not revoke access.");
    await user.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    dialog = await open(user);
    expect(dialog.queryByRole("alert")).toBeNull();
  });

  it("offers no way to run an action the caller marked as unable to succeed", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(<Harness onConfirm={onConfirm} confirmDisabled />);
    const dialog = await open(user);
    const confirm = dialog.getByRole("button", { name: "Revoke access" });
    expect(confirm).toBeDisabled();
    await user.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
