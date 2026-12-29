import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { canMock, resolvedMock, roleMock } = vi.hoisted(() => ({
  canMock: vi.fn(),
  resolvedMock: vi.fn(),
  roleMock: vi.fn(),
}));

vi.mock("@/lib/capabilities", () => ({
  can: (role: string | null, capability: string) => canMock(role, capability),
  useResolvedCapabilities: () => resolvedMock(),
  useRole: () => roleMock(),
}));

import { SIDEBAR_NAV, SidebarBody } from "@/components/app/Sidebar";

describe("SidebarBody R5 flat navigation and capability gating", () => {
  beforeEach(() => {
    canMock.mockReset();
    resolvedMock.mockReset();
    roleMock.mockReset();
    roleMock.mockReturnValue("owner");
    resolvedMock.mockReturnValue(null);
    canMock.mockReturnValue(true);
  });

  it("shows the 7 daily links plus IP and Settings with no nested menus or collapsible groups", () => {
    render(<SidebarBody pathname="/app/today" />);

    const primary = screen.getByTestId("sidebar-primary");
    expect([...primary.querySelectorAll("a")].map((link) => [
      link.getAttribute("aria-label"),
      link.getAttribute("href"),
    ])).toEqual([
      ["Today", "/app/today"],
      ["Matters", "/app/matters"],
      ["Calendar", "/app/calendar"],
      ["Notices", "/app/notices"],
      ["Research", "/app/research"],
      ["Documents", "/app/documents"],
      ["Clients", "/app/clients"],
    ]);

    const secondary = screen.getByTestId("sidebar-secondary");
    expect([...secondary.querySelectorAll("a")].map((link) => [
      link.getAttribute("aria-label"),
      link.getAttribute("href"),
    ])).toEqual([
      ["IP", "/app/ip"],
      ["Settings", "/app/settings"],
    ]);

    expect(screen.queryAllByTestId(/^sidebar-group-/)).toHaveLength(0);
    expect(screen.queryAllByTestId(/^sidebar-more-cluster-/)).toHaveLength(0);
    expect(screen.getAllByRole("link")).toHaveLength(9);
  });

  it("hides capability-gated sidebar links when server-resolved capabilities deny them", () => {
    roleMock.mockReturnValue("owner");
    resolvedMock.mockReturnValue([]);
    canMock.mockReturnValue(true);

    render(<SidebarBody pathname="/app/matters" />);

    expect(screen.queryByRole("link", { name: "Clients" })).toBeNull();
    expect(screen.queryByRole("link", { name: "IP" })).toBeNull();
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/app/settings");
    expect(screen.getAllByRole("link")).toHaveLength(7);
  });

  it("shows IP and Clients when server-resolved capabilities allow a custom-role viewer", () => {
    roleMock.mockReturnValue("viewer");
    resolvedMock.mockReturnValue(["ip:read", "clients:view"]);
    canMock.mockReturnValue(false);

    render(<SidebarBody pathname="/app/ip/registry" />);

    expect(screen.getByRole("link", { name: "IP" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Clients" })).toHaveAttribute("href", "/app/clients");
  });

  it.each(SIDEBAR_NAV.map(({ href, label }) => [href, label]))(
    "marks only %s active at %s",
    (pathname, label) => {
      render(<SidebarBody pathname={pathname} />);

      expect(screen.getAllByRole("link", { current: "page" })).toHaveLength(1);
      expect(screen.getByRole("link", { current: "page" })).toHaveAccessibleName(label);
    },
  );

  it.each([
    ["/app", "Today"],
    ["/app/matters/record-id/documents", "Matters"],
    ["/app/intake", "Matters"],
    ["/app/portfolio", "Matters"],
    ["/app/court-reports", "Matters"],
    ["/app/case-tracking", "Matters"],
    ["/app/imports", "Matters"],
    ["/app/hearings", "Calendar"],
    ["/app/cause-list", "Calendar"],
    ["/app/mailbox", "Notices"],
    ["/app/statutes/point-in-time", "Research"],
    ["/app/courts/litigation-analytics", "Research"],
    ["/app/drafting", "Documents"],
    ["/app/contracts", "Documents"],
    ["/app/vaults", "Documents"],
    ["/app/knowledge", "Documents"],
    ["/app/drive", "Documents"],
    ["/app/shared-spaces", "Documents"],
    ["/app/outside-counsel", "Clients"],
    ["/app/ip/patents/applications/record-id", "IP"],
    ["/app/ip/dockets/record-id", "IP"],
    ["/app/admin/billing/invoices/record-id", "Settings"],
    ["/app/workflows", "Settings"],
    ["/app/notification-preferences", "Settings"],
    ["/app/account/security", "Settings"],
    ["/app/platform-admin", "Settings"],
  ])("highlights the parent hub for merged route %s -> %s", (pathname, label) => {
    render(<SidebarBody pathname={pathname} />);

    expect(screen.getAllByRole("link", { current: "page" })).toHaveLength(1);
    expect(screen.getByRole("link", { current: "page" })).toHaveAccessibleName(label);
  });

  it("does not select a hidden hub when capabilities deny it", () => {
    roleMock.mockReturnValue("owner");
    resolvedMock.mockReturnValue([]);
    canMock.mockReturnValue(true);

    render(<SidebarBody pathname="/app/ip/patents/applications/private-record" />);

    expect(screen.queryByRole("link", { name: "IP" })).toBeNull();
    expect(screen.queryByRole("link", { current: "page" })).toBeNull();
  });

  it("never duplicates User guide in the sidebar", () => {
    render(<SidebarBody pathname="/app/guide" />);

    expect(screen.queryByRole("link", { name: "User guide" })).toBeNull();
  });
});
