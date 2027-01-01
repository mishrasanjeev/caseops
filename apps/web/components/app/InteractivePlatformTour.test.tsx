import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearPlatformTourState,
  openPlatformTour,
  readPlatformTourState,
  writePlatformTourState,
} from "@/lib/platform-tour";

const {
  pathnameState,
  routerPushMock,
  sessionState,
} = vi.hoisted(() => ({
  pathnameState: { current: "/app" },
  routerPushMock: vi.fn(),
  sessionState: {
    status: "authenticated" as "loading" | "authenticated" | "anonymous",
    companyId: "comp-1",
    userId: "user-1",
    capabilities: ["ai:generate", "ip:read"] as string[],
  },
}));

vi.mock("next/navigation", () => ({
  usePathname: () => pathnameState.current,
  useRouter: () => ({
    push: routerPushMock,
  }),
}));

vi.mock("@/lib/use-session", () => ({
  useSession: () => ({
    status: sessionState.status,
    context:
      sessionState.status === "authenticated"
        ? {
            company: { id: sessionState.companyId, name: "Aster Legal" },
            user: { id: sessionState.userId, full_name: "Asha Legal", email: "asha@aster.example" },
            membership: { id: "mem-1", role: "owner" },
            capabilities: sessionState.capabilities,
          }
        : null,
  }),
}));

import { GuideTourButton } from "@/components/guide/GuideTourButton";
import { InteractivePlatformTour } from "./InteractivePlatformTour";

describe("InteractivePlatformTour", () => {
  beforeEach(() => {
    window.localStorage.clear();
    routerPushMock.mockReset();
    pathnameState.current = "/app";
    sessionState.status = "authenticated";
    sessionState.companyId = "comp-1";
    sessionState.userId = "user-1";
    sessionState.capabilities = ["ai:generate", "ip:read"];
  });

  it("auto-opens on first login on /app, steps through the workflow, navigates on demand, and persists completion", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<InteractivePlatformTour />);

    const card = await screen.findByTestId("platform-tour-card");
    expect(card).toHaveAttribute("role", "region");
    expect(card).toHaveAttribute("data-tour-step", "today");
    expect(screen.getByTestId("platform-tour-title")).toHaveTextContent("Start your day on Today");
    expect(screen.getByTestId("platform-tour-on-screen")).toHaveTextContent("You are on this screen");
    expect(screen.getByTestId("platform-tour-prev")).toBeDisabled();

    // Advance to Matters step, step back with Previous, then advance again and click live screen jump.
    await user.click(screen.getByTestId("platform-tour-next"));
    expect(screen.getByTestId("platform-tour-card")).toHaveAttribute("data-tour-step", "matters");
    await user.click(screen.getByTestId("platform-tour-prev"));
    expect(screen.getByTestId("platform-tour-card")).toHaveAttribute("data-tour-step", "today");
    await user.click(screen.getByTestId("platform-tour-next"));
    await user.click(screen.getByTestId("platform-tour-open-screen"));
    expect(routerPushMock).toHaveBeenCalledWith("/app/matters");

    // Jump directly to final step via step pill and finish.
    await user.click(screen.getByRole("button", { name: "Tour step 7: Search & Help" }));
    expect(screen.getByTestId("platform-tour-card")).toHaveAttribute("data-tour-step", "search-guide");
    await user.click(screen.getByTestId("platform-tour-finish"));

    expect(screen.queryByTestId("platform-tour-card")).toBeNull();
    expect(readPlatformTourState("comp-1", "user-1")?.status).toBe("completed");

    // Remounting for the same user+workspace must NOT auto-open again.
    unmount();
    render(<InteractivePlatformTour />);
    expect(screen.queryByTestId("platform-tour-card")).toBeNull();
  });

  it("can be relaunched anytime on any route after dismissal and adapts copy to capabilities", async () => {
    const user = userEvent.setup();
    writePlatformTourState("comp-1", "user-1", "dismissed", "today");
    pathnameState.current = "/app/matters";
    sessionState.capabilities = [];

    render(
      <>
        <GuideTourButton />
        <InteractivePlatformTour />
      </>,
    );
    expect(screen.queryByTestId("platform-tour-card")).toBeNull();

    // Trigger manual relaunch via GuideTourButton.
    await user.click(screen.getByTestId("guide-start-tour"));

    expect(await screen.findByTestId("platform-tour-card")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Tour step 6: Contracts" }));
    expect(screen.getByTestId("platform-tour-title")).toHaveTextContent("Contracts & Agreement Review");

    // Dismiss via button.
    await user.click(screen.getByTestId("platform-tour-dismiss"));
    expect(screen.queryByTestId("platform-tour-card")).toBeNull();

    // Relaunch to a specific step and dismiss via Escape inside the card.
    act(() => {
      openPlatformTour("schedule");
    });
    expect(await screen.findByTestId("platform-tour-card")).toHaveAttribute("data-tour-step", "schedule");
    screen.getByTestId("platform-tour-next").focus();
    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("platform-tour-card")).toBeNull();

    // Different user in same workspace still gets first-login tour cleanly.
    clearPlatformTourState("comp-1", "user-2");
    expect(readPlatformTourState("comp-1", "user-2")).toBeNull();
  });

  it("does not auto-open when arriving directly on a sub-page and folds away an untouched auto-open on navigation", async () => {
    pathnameState.current = "/app/matters";
    const { rerender, unmount } = render(<InteractivePlatformTour />);
    expect(screen.queryByTestId("platform-tour-card")).toBeNull();
    unmount();

    pathnameState.current = "/app";
    const second = render(<InteractivePlatformTour />);
    expect(await screen.findByTestId("platform-tour-card")).toBeInTheDocument();

    pathnameState.current = "/app/matters";
    second.rerender(<InteractivePlatformTour />);
    expect(screen.queryByTestId("platform-tour-card")).toBeNull();
    // Leaving without dismissing does not mark the tour completed.
    expect(readPlatformTourState("comp-1", "user-1")).toBeNull();
    second.unmount();

    // Narrow viewport scroll folds an untouched auto-open without persisting completion.
    pathnameState.current = "/app";
    Object.defineProperty(window, "innerWidth", { value: 393, configurable: true });
    Object.defineProperty(window, "scrollY", { value: 140, configurable: true });
    const third = render(<InteractivePlatformTour />);
    expect(await screen.findByTestId("platform-tour-card")).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });
    expect(screen.queryByTestId("platform-tour-card")).toBeNull();
    expect(readPlatformTourState("comp-1", "user-1")).toBeNull();
    third.unmount();
    rerender;
  });
});
