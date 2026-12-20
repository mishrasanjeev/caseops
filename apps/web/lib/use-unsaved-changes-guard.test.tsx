import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AuthSession } from "@/lib/api/schemas";
import { clearSession, storeSession } from "@/lib/session";
import {
  UnsavedDraftBanner,
  UnsavedNavigationDialog,
  useUnsavedChangesGuard,
} from "@/lib/use-unsaved-changes-guard";

function mockSession(companyId: string, userId: string): AuthSession {
  return {
    company: {
      id: companyId,
      name: "Aster Chambers",
      slug: "aster",
      company_type: "law_firm",
    },
    user: {
      id: userId,
      email: "counsel@aster.in",
      full_name: "Asha Rao",
    },
    membership: {
      id: `mem-${userId}`,
      role: "partner",
    },
    capabilities: ["drafts:edit"],
  } as unknown as AuthSession;
}

function Harness({
  baseline = "Server text",
  onNavigate,
}: {
  baseline?: string;
  onNavigate?: (href: string) => void;
}) {
  const [text, setText] = useState(baseline);
  const isDirty = text !== baseline;
  const guard = useUnsavedChangesGuard({
    storageKey: "draft:d-1",
    isDirty,
    value: { text },
    equalsBaseline: (candidate) => candidate.text === baseline,
    onRestore: (restored) => setText(restored.text),
    onNavigate,
  });

  return (
    <div>
      {guard.restorableDraft ? (
        <UnsavedDraftBanner
          savedAt={guard.restorableDraft.savedAt}
          onRestore={guard.restoreSavedDraft}
          onDiscard={guard.discardSavedDraft}
        />
      ) : null}
      <input
        aria-label="Draft text"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <button type="button" onClick={guard.clearSavedDraft}>
        Mark saved
      </button>
      <a href="/app/matters">Back to matters</a>
      <a href="#section-2">Jump to section</a>
      <a href="https://sci.gov.in" target="_blank" rel="noreferrer">
        External court
      </a>
      <UnsavedNavigationDialog
        open={Boolean(guard.pendingHref)}
        onCancel={guard.cancelPendingNavigation}
        onConfirmLeave={guard.confirmPendingNavigation}
        recordLabel="this pleading draft"
      />
    </div>
  );
}

describe("useUnsavedChangesGuard", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, "", "/app/matters/m-1/drafts/d-1");
  });

  afterEach(() => {
    vi.useRealTimers();
    window.history.replaceState(null, "", "/");
  });

  it("autosaves under company:user scope, offers opt-in restore without auto-overwriting mount inputs, and purges on clearSession", () => {
    vi.useFakeTimers();
    storeSession(mockSession("co-1", "u-1"));

    const first = render(<Harness />);
    fireEvent.change(screen.getByLabelText("Draft text"), {
      target: { value: "Edited prayer clause" },
    });
    act(() => {
      vi.advanceTimersByTime(450);
    });
    first.unmount();

    // Remounting shows server baseline intact (never auto-overwritten!) + opt-in restore banner
    const second = render(<Harness />);
    expect(screen.getByLabelText("Draft text")).toHaveValue("Server text");
    expect(screen.getByTestId("unsaved-draft-restore-banner")).toBeInTheDocument();

    // Different user in another workspace sees NO banner from co-1:u-1
    second.unmount();
    storeSession(mockSession("co-2", "u-2"));
    const foreign = render(<Harness />);
    expect(screen.queryByTestId("unsaved-draft-restore-banner")).toBeNull();
    foreign.unmount();

    // Original user restores draft on click, then discards/clears on save
    storeSession(mockSession("co-1", "u-1"));
    const third = render(<Harness />);
    fireEvent.click(screen.getByTestId("unsaved-draft-restore-button"));
    expect(screen.getByLabelText("Draft text")).toHaveValue("Edited prayer clause");
    expect(screen.queryByTestId("unsaved-draft-restore-banner")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Mark saved" }));
    third.unmount();

    // Clear on save removed the key
    const fourth = render(<Harness />);
    expect(screen.queryByTestId("unsaved-draft-restore-banner")).toBeNull();
    fireEvent.change(screen.getByLabelText("Draft text"), {
      target: { value: "Second draft" },
    });
    act(() => {
      vi.advanceTimersByTime(450);
    });
    fourth.unmount();

    // Discard button removes the banner and stored key
    const fifth = render(<Harness />);
    fireEvent.click(screen.getByTestId("unsaved-draft-discard-button"));
    expect(screen.queryByTestId("unsaved-draft-restore-banner")).toBeNull();
    fifth.unmount();

    // Sign-out purges all autosave entries
    window.localStorage.setItem(
      "caseops.autosave.v1:co-1:u-1:draft:d-9",
      JSON.stringify({ savedAt: "2026-12-20T10:00:00Z", value: { text: "secret" } }),
    );
    clearSession();
    expect(
      Object.keys(window.localStorage).filter((k) =>
        k.startsWith("caseops.autosave.v1:"),
      ),
    ).toEqual([]);
  });

  it("registers beforeunload and intercepts internal link navigation with ConfirmDialog while dirty", async () => {
    storeSession(mockSession("co-1", "u-1"));
    const navigated: string[] = [];
    render(<Harness onNavigate={(href) => navigated.push(href)} />);

    // Clean state: beforeunload is not prevented
    const cleanUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(cleanUnload);
    expect(cleanUnload.defaultPrevented).toBe(false);

    // Dirty state: beforeunload is prevented
    fireEvent.change(screen.getByLabelText("Draft text"), {
      target: { value: "Unsaved argument" },
    });
    const dirtyUnload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirtyUnload);
    expect(dirtyUnload.defaultPrevented).toBe(true);

    // Same-page hash and external _blank links are NOT intercepted
    fireEvent.click(screen.getByRole("link", { name: "Jump to section" }));
    expect(screen.queryByTestId("unsaved-navigation-confirm-dialog")).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: "External court" }));
    expect(screen.queryByTestId("unsaved-navigation-confirm-dialog")).toBeNull();

    // Internal link opens ConfirmDialog; Stay keeps user on page; Leave invokes onNavigate
    fireEvent.click(screen.getByRole("link", { name: "Back to matters" }));
    expect(
      await screen.findByTestId("unsaved-navigation-confirm-dialog"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Stay on page" }));
    await waitFor(() =>
      expect(screen.queryByTestId("unsaved-navigation-confirm-dialog")).toBeNull(),
    );
    expect(navigated).toEqual([]);

    fireEvent.click(screen.getByRole("link", { name: "Back to matters" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Leave without saving" }),
    );
    await waitFor(() => expect(navigated).toEqual(["/app/matters"]));
  });
});
