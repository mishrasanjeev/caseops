import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { capabilityMock, pathname } = vi.hoisted(() => ({
  capabilityMock: vi.fn(),
  pathname: { current: "/app/ip" },
}));

vi.mock("next/navigation", () => ({
  usePathname: () => pathname.current,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => capabilityMock(capability),
}));

import IpSectionLayout from "./layout";

describe("IpSectionLayout", () => {
  beforeEach(() => {
    capabilityMock.mockReset();
    capabilityMock.mockReturnValue(true);
    pathname.current = "/app/ip";
  });

  it("renders all 7 IP workspace section links plus the More IP trigger when ip:read is granted", () => {
    render(
      <IpSectionLayout>
        <div data-testid="ip-child">Child view</div>
      </IpSectionLayout>,
    );

    const nav = screen.getByTestId("ip-subnav");
    expect(nav.tagName).toBe("NAV");
    expect(nav).toHaveAttribute("aria-label", "IP workspace sections");
    expect(within(nav).getAllByRole("link").map((link) => [
      link.textContent?.trim(),
      link.getAttribute("href"),
    ])).toEqual([
      ["Overview", "/app/ip"],
      ["Trademarks", "/app/ip/portfolio"],
      ["Patents", "/app/ip/patents"],
      ["Deadlines", "/app/ip/docket"],
      ["Renewals", "/app/ip/renewals"],
      ["Watch", "/app/ip/watch"],
      ["Reports", "/app/ip/reports"],
    ]);
    expect(within(nav).getByTestId("ip-subnav-more")).toHaveTextContent("More IP");
    expect(within(nav).getByRole("link", { name: "Overview" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByTestId("ip-child")).toBeInTheDocument();
  });

  it("exposes all previously hidden IP sub-modules in the More IP menu and gates IP client portal on portal:manage_grants", async () => {
    const user = userEvent.setup();
    render(
      <IpSectionLayout>
        <div />
      </IpSectionLayout>,
    );

    await user.click(screen.getByTestId("ip-subnav-more"));
    const menuItems = screen.getAllByRole("menuitem");
    expect(
      menuItems.map((item) => [item.textContent?.trim(), item.getAttribute("href")]),
    ).toEqual([
      ["Madrid portfolio", "/app/ip/madrid"],
      ["Post-registration", "/app/ip/recordals"],
      ["Foreign associates", "/app/ip/foreign-associates"],
      ["Registry reconciliation", "/app/ip/registry"],
      ["Specialist IP", "/app/ip/specialist"],
      ["Journal search", "/app/ip/journal-search"],
      ["Official trade mark search", "/app/ip/official-search"],
      ["IP client portal", "/app/ip/client-portal"],
    ]);
  });

  it("hides IP client portal from More IP when portal:manage_grants is absent", async () => {
    const user = userEvent.setup();
    capabilityMock.mockImplementation((cap: string) => cap === "ip:read");
    render(
      <IpSectionLayout>
        <div />
      </IpSectionLayout>,
    );

    await user.click(screen.getByTestId("ip-subnav-more"));
    expect(screen.queryByRole("menuitem", { name: "IP client portal" })).toBeNull();
    expect(screen.getByRole("menuitem", { name: "Madrid portfolio" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Foreign associates" })).toBeInTheDocument();
  });

  it("marks nested IP sub-routes and More IP secondary routes active accurately", () => {
    pathname.current = "/app/ip/trademarks/docket-123";
    const { rerender } = render(
      <IpSectionLayout>
        <div />
      </IpSectionLayout>,
    );
    expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");

    pathname.current = "/app/ip/portfolio/imports";
    rerender(
      <IpSectionLayout>
        <div />
      </IpSectionLayout>,
    );
    expect(screen.getByRole("link", { name: /Trademarks/ })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Overview" })).not.toHaveAttribute("aria-current");

    pathname.current = "/app/ip/foreign-associates";
    rerender(
      <IpSectionLayout>
        <div />
      </IpSectionLayout>,
    );
    expect(screen.getByTestId("ip-subnav-more")).toHaveTextContent("More: Foreign associates");
  });

  it("omits the sub-nav when ip:read capability is absent", () => {
    capabilityMock.mockReturnValue(false);
    render(
      <IpSectionLayout>
        <div data-testid="ip-child">Access message</div>
      </IpSectionLayout>,
    );

    expect(screen.queryByTestId("ip-subnav")).toBeNull();
    expect(screen.getByTestId("ip-child")).toBeInTheDocument();
  });
});
