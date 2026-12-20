import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { capabilityMock, pathname } = vi.hoisted(() => ({
  capabilityMock: vi.fn(),
  pathname: { current: "/app/admin" },
}));

vi.mock("next/navigation", () => ({
  usePathname: () => pathname.current,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => capabilityMock(capability),
}));

import AdminSectionLayout from "./layout";

describe("AdminSectionLayout", () => {
  beforeEach(() => {
    capabilityMock.mockReset();
    capabilityMock.mockReturnValue(true);
    pathname.current = "/app/admin";
  });

  it("omits admin-subnav on the /app/admin overview root so hub cards are not duplicated", () => {
    pathname.current = "/app/admin";
    render(
      <AdminSectionLayout>
        <section data-testid="admin-people">People</section>
      </AdminSectionLayout>,
    );

    expect(screen.queryByTestId("admin-subnav")).toBeNull();
    expect(screen.getByTestId("admin-people")).toBeInTheDocument();
  });

  it("renders a compact nav (never a section) with all 11 admin links on sub-pages and no SSO / SCIM text", () => {
    pathname.current = "/app/admin/employees";
    const { container } = render(
      <AdminSectionLayout>
        <section data-testid="admin-people">People</section>
      </AdminSectionLayout>,
    );

    const nav = screen.getByTestId("admin-subnav");
    expect(nav.tagName).toBe("NAV");
    expect(nav).toHaveAttribute("aria-label", "Admin sections");
    expect(container.querySelector("section[data-testid='admin-subnav']")).toBeNull();
    expect(nav.textContent).not.toContain("SSO / SCIM");

    expect(within(nav).getAllByRole("link").map((link) => [
      link.textContent?.trim(),
      link.getAttribute("href"),
    ])).toEqual([
      ["Overview", "/app/admin"],
      ["Employees", "/app/admin/employees"],
      ["Roles", "/app/admin/roles"],
      ["Teams", "/app/admin/teams"],
      ["Billing", "/app/admin/billing"],
      ["Integrations", "/app/admin/integrations"],
      ["Enterprise Security", "/app/admin/enterprise-security"],
      ["DMS & Add-in", "/app/admin/enterprise-connectors"],
      ["Audit Export", "/app/admin/audit-export"],
      ["Storage", "/app/admin/storage"],
      ["Readiness", "/app/admin/readiness"],
    ]);
    expect(within(nav).getByRole("link", { name: "Employees" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("highlights active nested admin routes", () => {
    pathname.current = "/app/admin/billing/usage";
    render(
      <AdminSectionLayout>
        <div />
      </AdminSectionLayout>,
    );
    expect(screen.getByRole("link", { name: "Billing" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Overview" })).not.toHaveAttribute("aria-current");
  });

  it("omits admin-subnav when the user holds no admin capabilities", () => {
    pathname.current = "/app/admin/employees";
    capabilityMock.mockReturnValue(false);
    render(
      <AdminSectionLayout>
        <div data-testid="child">Restricted</div>
      </AdminSectionLayout>,
    );

    expect(screen.queryByTestId("admin-subnav")).toBeNull();
    expect(screen.getByTestId("child")).toBeInTheDocument();
  });
});
