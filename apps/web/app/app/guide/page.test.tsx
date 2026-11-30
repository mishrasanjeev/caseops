import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PRODUCT_GUIDE_CATALOG } from "@/lib/product-guide";

import WorkspaceGuidePage, { metadata } from "./page";

// Uday 2026-11-29: the sidebar "User guide" left the signed-in workspace for
// the public /guide. /app/guide renders the same guide body inside the
// workspace shell (app/app/layout.tsx owns <main>, the skip link and auth).
describe("workspace user guide", () => {
  afterEach(() => {
    window.history.replaceState(null, "", "/");
    vi.restoreAllMocks();
  });

  it("renders every catalog section in order under the guide heading", () => {
    render(<WorkspaceGuidePage />);

    expect(
      screen.getByRole("heading", { level: 1, name: "How to run your practice on CaseOps." }),
    ).toBeInTheDocument();
    expect(document.querySelector("[data-guide-version]")).toHaveAttribute(
      "data-guide-version",
      PRODUCT_GUIDE_CATALOG.content_version,
    );
    const ids = Array.from(document.querySelectorAll("article > section[id]")).map(
      (node) => node.id,
    );
    expect(ids).toHaveLength(28);
    expect(ids).toEqual(PRODUCT_GUIDE_CATALOG.sections.map((section) => section.id));
  });

  it("leaves the workspace shell to the layout: no second main landmark or skip link", () => {
    render(<WorkspaceGuidePage />);

    expect(document.querySelectorAll("main")).toHaveLength(0);
    expect(screen.queryByRole("link", { name: "Skip to main content" })).not.toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: /primary/i })).not.toBeInTheDocument();
  });

  it("offers no sign-in or demo-request links to a signed-in reader", () => {
    render(<WorkspaceGuidePage />);

    const hrefs = Array.from(document.querySelectorAll("a[href]")).map(
      (link) => link.getAttribute("href") ?? "",
    );
    expect(hrefs).not.toContain("/sign-in");
    expect(hrefs).not.toContain("/account/forgot-password");
    expect(hrefs.filter((href) => href.startsWith("/demo/"))).toEqual([]);
    expect(hrefs.filter((href) => href === "/guide" || href.startsWith("/guide#"))).toEqual([]);
    expect(screen.queryByText(/conversation request/i)).not.toBeInTheDocument();
    // The steps still name the signed-out entry points as text.
    expect(document.getElementById("getting-started")).toHaveTextContent("/sign-in");
  });

  it("keeps every contents link on this page", () => {
    render(<WorkspaceGuidePage />);

    for (const toc of [
      screen.getByRole("navigation", { name: "Contents" }),
      document.querySelector("details") as HTMLElement,
    ]) {
      const links = within(toc).getAllByRole("link");
      expect(links).toHaveLength(PRODUCT_GUIDE_CATALOG.sections.length);
      expect(links.map((link) => link.getAttribute("href"))).toEqual(
        PRODUCT_GUIDE_CATALOG.sections.map((section) => `#${section.id}`),
      );
    }
  });

  it("scrolls a deep-linked section into view once the workspace renders it", () => {
    const scrolled: string[] = [];
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value(this: HTMLElement) {
        scrolled.push(this.id);
      },
    });
    window.history.replaceState(null, "", "/app/guide#research");

    render(<WorkspaceGuidePage />);

    expect(scrolled).toEqual(["research"]);
    expect(document.getElementById("research")?.className).toContain("scroll-mt-24");
  });

  it("names the public guide as the single canonical URL", () => {
    expect(metadata.title).toBe("User guide");
    expect(metadata.alternates?.canonical).toBe("/guide");
  });
});
