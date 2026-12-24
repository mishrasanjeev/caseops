import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/config";

const {
  capabilities,
  routerPushMock,
  routerReplaceMock,
  signOutMock,
  toastErrorMock,
  toastSuccessMock,
} = vi.hoisted(() => ({
  capabilities: { current: ["workspace:admin"] as string[] },
  routerPushMock: vi.fn(),
  routerReplaceMock: vi.fn(),
  signOutMock: vi.fn(),
  toastErrorMock: vi.fn(),
  toastSuccessMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/app",
  useRouter: () => ({
    push: routerPushMock,
    replace: routerReplaceMock,
  }),
}));

vi.mock("@/components/app/Sidebar", () => ({
  SidebarBody: () => null,
}));

// The search box has its own tests (WorkspaceSearch.test.tsx).
vi.mock("@/components/app/WorkspaceSearch", () => ({
  WorkspaceSearch: () => null,
}));

vi.mock("@/lib/use-session", () => ({
  useSession: () => ({
    context: {
      company: { name: "Aster Legal" },
      user: {
        email: "asha@aster.example",
        full_name: "Asha Legal",
      },
      membership: { role: "owner" },
      capabilities: capabilities.current,
    },
    signOut: signOutMock,
  }),
}));

vi.mock("sonner", () => ({
  toast: {
    error: toastErrorMock,
    success: toastSuccessMock,
  },
}));

import { Topbar } from "./Topbar";

describe("Topbar", () => {
  beforeEach(() => {
    routerPushMock.mockReset();
    routerReplaceMock.mockReset();
    signOutMock.mockReset();
    toastErrorMock.mockReset();
    toastSuccessMock.mockReset();
    capabilities.current = ["workspace:admin"];
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("offers notifications, account security and admin under the user's name without duplicating User guide", async () => {
    const user = userEvent.setup();
    render(<Topbar />);

    // NotificationBell mounts in the topbar right cluster without requiring QueryClientProvider.
    expect(screen.getByTestId("notification-bell-trigger")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Open user menu" }));

    expect(await screen.findByRole("menuitem", { name: "Notifications" })).toHaveAttribute(
      "href",
      "/app/notification-preferences",
    );
    expect(screen.getByTestId("user-menu-security")).toHaveAttribute(
      "href",
      "/app/account/security",
    );
    expect(screen.getByRole("menuitem", { name: "Account security" })).toHaveAttribute(
      "href",
      "/app/account/security",
    );
    // BUG-06 (24 Dec 2026): User guide lives solely in the main sidebar, never duplicated in the profile dropdown.
    expect(screen.queryByRole("menuitem", { name: "User guide" })).toBeNull();
    expect(screen.queryByTestId("user-menu-guide")).toBeNull();
    expect(screen.getByRole("menuitem", { name: "Admin" })).toHaveAttribute("href", "/app/admin");
    // One action that changes anything; the rest are plain links.
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent?.trim())).toEqual([
      "Notifications",
      "Account security",
      "Admin",
      "Sign out",
    ]);
  });

  it("does not offer the admin shortcut to a person who cannot open Admin", async () => {
    capabilities.current = [];
    const user = userEvent.setup();
    render(<Topbar />);
    await user.click(screen.getByRole("button", { name: "Open user menu" }));

    expect(await screen.findByRole("menuitem", { name: "Account security" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "User guide" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Admin" })).toBeNull();
    expect(screen.queryByTestId("user-menu-admin")).toBeNull();
  });

  it("does not report success when server logout is rejected", async () => {
    const user = userEvent.setup();
    const rejection = Promise.reject(
      new ApiError(
        403,
        "CSRF token did not match.",
        { type: "csrf_failed" },
        "csrf_failed",
      ),
    );
    void rejection.catch(() => undefined);
    signOutMock.mockReturnValue(rejection);

    render(<Topbar />);
    await user.click(
      screen.getByRole("button", { name: "Open user menu" }),
    );
    await user.click(await screen.findByTestId("sign-out"));

    await waitFor(() =>
      expect(toastErrorMock).toHaveBeenCalledWith(
        "CSRF token did not match.",
      ),
    );
    expect(toastSuccessMock).not.toHaveBeenCalled();
    expect(routerReplaceMock).toHaveBeenCalledWith("/sign-in");
  });
});
