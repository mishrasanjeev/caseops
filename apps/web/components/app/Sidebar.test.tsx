import { fireEvent, render, screen } from "@testing-library/react";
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

import { APP_NAV, SIDEBAR_EXPANDED_STORAGE_KEY, SidebarBody } from "@/components/app/Sidebar";

/** Open every group that starts closed, as a user would by clicking its header. */
function openAllGroups() {
  for (const toggle of screen.queryAllByTestId(/^sidebar-group-/)) {
    if (toggle.getAttribute("aria-expanded") === "false") fireEvent.click(toggle);
  }
}

describe("SidebarBody resolved capability navigation", () => {
  beforeEach(() => {
    canMock.mockReset();
    resolvedMock.mockReset();
    roleMock.mockReset();
  });

  it("hides admin navigation when server-resolved capabilities restrict a fixed owner", () => {
    roleMock.mockReturnValue("owner");
    resolvedMock.mockReturnValue([]);
    canMock.mockReturnValue(true);

    const { container } = render(<SidebarBody pathname="/app" />);

    // A closed group hides its links from everyone, so the proof is that the
    // Admin group and its link are not rendered at all, while More is.
    expect(screen.getByTestId("sidebar-group-more")).toBeInTheDocument();
    expect(screen.queryByTestId("sidebar-group-admin")).toBeNull();
    expect(container.querySelector('a[href="/app/admin"]')).toBeNull();
    expect(container.querySelector('a[href="/app/hearings"]')).not.toBeNull();
  });

  it("shows admin navigation when server-resolved capabilities allow a custom-role viewer", () => {
    roleMock.mockReturnValue("viewer");
    resolvedMock.mockReturnValue(["workspace:admin"]);
    canMock.mockReturnValue(false);

    render(<SidebarBody pathname="/app" />);
    openAllGroups();
    fireEvent.click(screen.getByTestId("sidebar-more-cluster-workspace-files"));

    expect(screen.getByRole("link", { name: "Admin" })).toHaveAttribute(
      "href",
      "/app/admin",
    );
    expect(screen.getByRole("link", { name: "Mailbox" })).toHaveAttribute(
      "href",
      "/app/mailbox",
    );
    expect(screen.getByRole("link", { name: "Notices" })).toHaveAttribute(
      "href",
      "/app/notices",
    );
    expect(screen.getByRole("link", { name: "Drive" })).toHaveAttribute(
      "href",
      "/app/drive",
    );
    expect(screen.getByRole("link", { name: "Notifications" })).toHaveAttribute(
      "href",
      "/app/notification-preferences",
    );
    expect(screen.getByRole("link", { name: "Billing" })).toHaveAttribute(
      "href",
      "/app/admin/billing",
    );
    expect(screen.getByRole("link", { name: "Microsoft 365" })).toHaveAttribute(
      "href",
      "/app/admin/microsoft365",
    );
    expect(screen.getByRole("link", { name: "Inbound email" })).toHaveAttribute(
      "href",
      "/app/admin/inbound-email",
    );
    expect(screen.getByRole("link", { name: "Judge aliases" })).toHaveAttribute(
      "href",
      "/app/admin/judge-aliases",
    );
    expect(screen.queryByRole("link", { name: "Platform admin" })).not.toBeInTheDocument();
  });

  it("shows platform admin navigation only when the server returns platform capability", () => {
    roleMock.mockReturnValue("owner");
    resolvedMock.mockReturnValue(["workspace:admin", "platform:admin"]);
    canMock.mockReturnValue(true);

    render(<SidebarBody pathname="/app/platform-admin" />);

    expect(screen.getByRole("link", { name: "Platform admin" })).toHaveAttribute(
      "href",
      "/app/platform-admin",
    );
  });

  it("shows case tracking when authority search is available", () => {
    roleMock.mockReturnValue("viewer");
    resolvedMock.mockReturnValue(["authorities:search"]);
    canMock.mockReturnValue(false);

    render(<SidebarBody pathname="/app/case-tracking" />);

    expect(screen.getByRole("link", { name: "Case tracking" })).toHaveAttribute(
      "href",
      "/app/case-tracking",
    );
  });

  it("shows registry reconciliation when IP read access is available", () => {
    roleMock.mockReturnValue("viewer");
    resolvedMock.mockReturnValue(["ip:read"]);
    canMock.mockReturnValue(false);

    render(<SidebarBody pathname="/app/ip/registry" />);

    expect(screen.getByRole("link", { name: "Registry reconciliation" })).toHaveAttribute(
      "href",
      "/app/ip/registry",
    );
    expect(screen.getByRole("link", { name: "Journal watch" })).toHaveAttribute(
      "href",
      "/app/ip/watch",
    );
    expect(screen.getByRole("link", { name: "Madrid portfolio" })).toHaveAttribute(
      "href",
      "/app/ip/madrid",
    );
    expect(screen.getByRole("link", { name: "Post-registration" })).toHaveAttribute(
      "href",
      "/app/ip/recordals",
    );
  });

  it("marks the centralized Notices destination active", () => {
    roleMock.mockReturnValue("viewer");
    resolvedMock.mockReturnValue([]);
    canMock.mockReturnValue(false);

    render(<SidebarBody pathname="/app/notices" />);

    expect(screen.getByRole("link", { name: "Notices" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it.each(APP_NAV.map(({ href, label }) => [href, label]))(
    "marks only the exact destination active at %s",
    (pathname, label) => {
      roleMock.mockReturnValue("owner");
      resolvedMock.mockReturnValue(null);
      canMock.mockReturnValue(true);

      render(<SidebarBody pathname={pathname} />);

      expect(screen.getAllByRole("link", { current: "page" })).toHaveLength(1);
      expect(screen.getByRole("link", { current: "page" })).toHaveAccessibleName(label);
    },
  );

  it.each([
    ["/app/ip/patents/applications/record-id", "Patent intake"],
    ["/app/ip/dockets/record-id", "IP docket"],
    ["/app/admin/billing/invoices/record-id", "Billing"],
    ["/app/matters/record-id/documents", "Matters"],
  ])("keeps one active owner for nested path %s", (pathname, label) => {
    roleMock.mockReturnValue("owner");
    resolvedMock.mockReturnValue(null);
    canMock.mockReturnValue(true);

    render(<SidebarBody pathname={pathname} />);

    expect(screen.getAllByRole("link", { current: "page" })).toHaveLength(1);
    expect(screen.getByRole("link", { current: "page" })).toHaveAccessibleName(label);
  });

  it("does not match a sibling path just because its prefix is shared", () => {
    roleMock.mockReturnValue("owner");
    resolvedMock.mockReturnValue(null);
    canMock.mockReturnValue(true);

    render(<SidebarBody pathname="/app/ip/patents-unrelated" />);

    expect(screen.getByRole("link", { current: "page" })).toHaveAccessibleName("IP docket");
    expect(screen.getByRole("link", { name: "Patent intake" })).not.toHaveAttribute("aria-current");
  });

  it("does not select a destination hidden by the current capabilities", () => {
    roleMock.mockReturnValue("owner");
    resolvedMock.mockReturnValue([]);
    canMock.mockReturnValue(true);

    render(<SidebarBody pathname="/app/ip/patents/applications/private-record" />);

    expect(screen.queryByRole("link", { name: "Patent intake" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { current: "page" })).not.toBeInTheDocument();
  });
});

// Nov 24 workbook row 3: a sidebar group expands and collapses its pages.
// UX rework rule R1 (4 Dec 2026): the primary links are always in view and
// every other group starts closed, so at most nine choices show at once.
describe("SidebarBody primary links and collapsible groups", () => {
  beforeEach(() => {
    window.localStorage.clear();
    roleMock.mockReturnValue("owner");
    resolvedMock.mockReturnValue(null);
    canMock.mockReturnValue(true);
  });

  it("shows the eight primary links without a header and keeps every other group closed", () => {
    render(<SidebarBody pathname="/app" />);

    const primary = screen.getByTestId("sidebar-primary");
    expect([...primary.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual([
      "/app",
      "/app/today",
      "/app/matters",
      "/app/calendar",
      "/app/notices",
      "/app/research",
      "/app/drafting",
      "/app/clients",
    ]);
    expect(screen.queryByTestId("sidebar-group-primary")).toBeNull();
    for (const key of ["ip", "more", "admin"]) {
      expect(screen.getByTestId(`sidebar-group-${key}`)).toHaveAttribute("aria-expanded", "false");
    }
    // Nothing from a closed group is offered: an owner with every capability
    // sees eight links, not forty-six.
    expect(screen.getAllByRole("link").filter((link) => link.getAttribute("href")?.startsWith("/app")))
      .toHaveLength(8);
    expect(screen.queryByRole("link", { name: "Hearings" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Trademark renewals" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Billing" })).toBeNull();
  });

  it("keeps every destination: each one is a primary link or inside exactly one group", () => {
    const { container } = render(<SidebarBody pathname="/app" />);
    openAllGroups();
    for (const item of APP_NAV) {
      expect(
        container.querySelectorAll(`a[aria-label="${item.label}"]`).length,
        item.label,
      ).toBeGreaterThan(0);
    }
  });

  it("gives every other group a disclosure that shows and hides exactly its pages", () => {
    render(<SidebarBody pathname="/app/matters" />);
    const groups = new Map<string, string[]>();
    for (const item of APP_NAV) groups.set(item.section, [...(groups.get(item.section) ?? []), item.label]);
    groups.delete("primary");
    expect([...groups.keys()].sort()).toEqual(["admin", "ip", "more"]);
    for (const [key, labels] of groups) {
      const toggle = screen.getByTestId(`sidebar-group-${key}`);
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      const list = document.getElementById(toggle.getAttribute("aria-controls")!);
      expect(list).not.toBeNull();
      for (const label of labels) {
        expect(screen.queryByRole("link", { name: label })).toBeNull();
      }
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute("aria-expanded", "true");
      if (key === "more") {
        // BUG-03: More renders 4 collapsible sub-category accordions instead of one long flat list.
        const clusterButtons = [...list!.querySelectorAll('[data-testid^="sidebar-more-cluster-"]')];
        expect(clusterButtons).toHaveLength(4);
        const seen = new Set<string>();
        for (const btn of clusterButtons) {
          fireEvent.click(btn);
          for (const link of screen.getAllByRole("link")) {
            const label = link.getAttribute("aria-label");
            if (label && labels.includes(label)) seen.add(label);
          }
        }
        expect([...seen].sort()).toEqual([...labels].sort());
      } else {
        for (const label of labels) {
          expect(screen.getAllByRole("link", { name: label }).length).toBeGreaterThan(0);
        }
      }
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute("aria-expanded", "false");
    }
  });

  it("remembers groups a person opened, and shows the current page's group only while on it", () => {
    const first = render(<SidebarBody pathname="/app" />);
    fireEvent.click(screen.getByTestId("sidebar-group-more"));
    expect(JSON.parse(window.localStorage.getItem(SIDEBAR_EXPANDED_STORAGE_KEY)!)).toEqual(["more"]);
    first.unmount();

    const second = render(<SidebarBody pathname="/app" />);
    expect(screen.getByTestId("sidebar-group-more")).toHaveAttribute("aria-expanded", "true");
    // BUG-03: Nested clusters start collapsed until expanded or active.
    expect(screen.getByTestId("sidebar-more-cluster-court-reference")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    fireEvent.click(screen.getByTestId("sidebar-more-cluster-court-reference"));
    expect(screen.getByRole("link", { name: "Hearings" })).toBeInTheDocument();
    expect(screen.getByTestId("sidebar-group-ip")).toHaveAttribute("aria-expanded", "false");

    // Opening a page inside a closed group shows that group, without
    // remembering it: leaving the page closes it again.
    second.rerender(<SidebarBody pathname="/app/ip/renewals" />);
    expect(screen.getByTestId("sidebar-group-ip")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Trademark renewals" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(JSON.parse(window.localStorage.getItem(SIDEBAR_EXPANDED_STORAGE_KEY)!)).toEqual(["more"]);
    second.rerender(<SidebarBody pathname="/app/matters" />);
    expect(screen.getByTestId("sidebar-group-ip")).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("sidebar-group-more")).toHaveAttribute("aria-expanded", "true");

    // A person can close the group they are in, and open it again to keep it.
    second.rerender(<SidebarBody pathname="/app/ip/renewals" />);
    fireEvent.click(screen.getByTestId("sidebar-group-ip"));
    expect(screen.getByTestId("sidebar-group-ip")).toHaveAttribute("aria-expanded", "false");
    expect(JSON.parse(window.localStorage.getItem(SIDEBAR_EXPANDED_STORAGE_KEY)!)).toEqual(["more"]);
    fireEvent.click(screen.getByTestId("sidebar-group-ip"));
    expect(JSON.parse(window.localStorage.getItem(SIDEBAR_EXPANDED_STORAGE_KEY)!)).toEqual([
      "more",
      "ip",
    ]);
    second.rerender(<SidebarBody pathname="/app/matters" />);
    expect(screen.getByTestId("sidebar-group-ip")).toHaveAttribute("aria-expanded", "true");
  });

  it("shows the current page's group open on the first render, so the page link is never hidden", () => {
    render(<SidebarBody pathname="/app/admin/judge-aliases" />);
    expect(screen.getByTestId("sidebar-group-admin")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Judge aliases" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByTestId("sidebar-group-more")).toHaveAttribute("aria-expanded", "false");
    expect(window.localStorage.getItem(SIDEBAR_EXPANDED_STORAGE_KEY)).toBeNull();
  });

  it("ignores unreadable or unknown stored groups", () => {
    window.localStorage.setItem(SIDEBAR_EXPANDED_STORAGE_KEY, "not json");
    const first = render(<SidebarBody pathname="/app" />);
    expect(screen.getByTestId("sidebar-group-more")).toHaveAttribute("aria-expanded", "false");
    first.unmount();

    window.localStorage.setItem(SIDEBAR_EXPANDED_STORAGE_KEY, JSON.stringify(["casework", "more"]));
    render(<SidebarBody pathname="/app" />);
    expect(screen.getByTestId("sidebar-group-more")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("sidebar-group-ip")).toHaveAttribute("aria-expanded", "false");
  });

  it("renders the sidebar brand logo as non-interactive so clicking it never exits /app (BUG-012)", () => {
    const { container } = render(<SidebarBody pathname="/app" />);
    expect(screen.getByText("CaseOps")).toBeVisible();
    expect(screen.queryByRole("link", { name: "CaseOps home" })).toBeNull();
    expect(container.querySelector('a[href="/"]')).toBeNull();
  });

  it("partitions More into four collapsible single-open sub-category accordions inside one ul with hidden scrollbar (BUG-03)", () => {
    render(<SidebarBody pathname="/app" />);

    expect(screen.queryByText("Early access")).toBeNull();
    expect(screen.queryByText(/Pilot build/i)).toBeNull();

    // BUG-03: Sidebar scroller hides the scrollbar visually while retaining overflow-y-auto.
    const scroller = screen.getByTestId("sidebar-nav-scroller");
    expect(scroller.className).toContain("overflow-y-auto");
    expect(scroller.className).toContain("scrollbar-none");

    const moreToggle = screen.getByTestId("sidebar-group-more");
    fireEvent.click(moreToggle);

    const listId = moreToggle.getAttribute("aria-controls");
    expect(listId).toBeTruthy();
    const list = document.getElementById(listId!);
    expect(list).not.toBeNull();

    const directChildren = [...list!.children];
    expect(directChildren.every((node) => node.tagName === "LI" && !node.hasAttribute("role"))).toBe(
      true,
    );

    const clusterButtons = [...list!.querySelectorAll('[data-testid^="sidebar-more-cluster-"]')];
    expect(clusterButtons.map((node) => node.textContent?.trim())).toEqual([
      "AI & Workflows",
      "Contracts & Diligence",
      "Court & Reference",
      "Workspace & Files",
    ]);

    // BUG-05 (24 Dec 2026): Main group headers and More subheaders use consistent Title Case without CSS uppercase.
    for (const [testId, expectedText] of [
      ["sidebar-group-ip", "Intellectual Property"],
      ["sidebar-group-more", "More"],
      ["sidebar-group-admin", "Admin"],
    ] as const) {
      const btn = screen.getByTestId(testId);
      expect(btn.textContent?.trim()).toBe(expectedText);
      expect(btn.className).not.toMatch(/\buppercase\b/);
    }
    for (const btn of clusterButtons) {
      expect(btn.className).not.toMatch(/\buppercase\b/);
    }

    // Single-open accordion: opening AI & Workflows reveals Ask Workspace; opening Court & Reference collapses AI & Workflows.
    fireEvent.click(screen.getByTestId("sidebar-more-cluster-ai-workflows"));
    expect(screen.getByTestId("sidebar-more-cluster-ai-workflows")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Ask Workspace" })).toBeVisible();

    fireEvent.click(screen.getByTestId("sidebar-more-cluster-court-reference"));
    expect(screen.getByTestId("sidebar-more-cluster-court-reference")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("sidebar-more-cluster-ai-workflows")).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("link", { name: "Hearings" })).toBeVisible();

    const moreLinks = [...list!.querySelectorAll("a[aria-label]")];
    const expectedMore = APP_NAV.filter((item) => item.section === "more");
    expect(moreLinks).toHaveLength(expectedMore.length);
    // Ask Workspace sits at the top of AI & Workflows inside More.
    expect(moreLinks[0]).toHaveAttribute("aria-label", "Ask Workspace");
    expect(moreLinks[0]).toHaveAttribute("href", "/app/assistant");
    // Every link resolves its closest("ul").id to the More list id (E2E sidebar helper invariant).
    for (const anchor of moreLinks) {
      expect(anchor.closest("ul")?.id).toBe(listId);
    }
  });
});

