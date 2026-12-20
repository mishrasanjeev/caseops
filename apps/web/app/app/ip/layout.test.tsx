import { render, screen, within } from "@testing-library/react";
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

  it("renders all 8 IP workspace section links when ip:read is granted", () => {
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
      ["Portfolio", "/app/ip/portfolio"],
      ["Deadline control", "/app/ip/docket"],
      ["Patents", "/app/ip/patents"],
      ["Renewals", "/app/ip/renewals"],
      ["Journal watch", "/app/ip/watch"],
      ["Registry", "/app/ip/registry"],
      ["Reports", "/app/ip/reports"],
    ]);
    expect(within(nav).getByRole("link", { name: "Overview" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByTestId("ip-child")).toBeInTheDocument();
  });

  it("marks nested IP sub-routes active accurately", () => {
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
    expect(screen.getByRole("link", { name: /Portfolio/ })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Overview" })).not.toHaveAttribute("aria-current");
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
