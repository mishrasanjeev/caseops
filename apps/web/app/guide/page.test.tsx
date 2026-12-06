import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { formatGuideDate, PRODUCT_GUIDE_CATALOG } from "@/lib/product-guide";

import GuidePage from "./page";

const here = path.dirname(fileURLToPath(import.meta.url));

function section(id: string): HTMLElement {
  return document.getElementById(id) as HTMLElement;
}

describe("public guide current-product content", () => {
  it("shows the refreshed guide version and keeps one rendered section per catalog entry", () => {
    render(<GuidePage />);
    expect(PRODUCT_GUIDE_CATALOG.content_version).toBe("2026.12.05.1");
    expect(screen.getByText("User guide · v7 · 2026")).toBeInTheDocument();
    expect(document.querySelectorAll("article > section[id]")).toHaveLength(
      PRODUCT_GUIDE_CATALOG.sections.length,
    );
  });

  it("shows the catalog's date, the same one the browser spec expects", () => {
    // The browser spec repeats the date as a literal. When the catalog moved to
    // 5 December 2026 the spec still said 2 December, and only the browser
    // suite could tell.
    const shown = formatGuideDate(PRODUCT_GUIDE_CATALOG.updated_on);
    render(<GuidePage />);
    expect(document.querySelector("main > header")).toHaveTextContent(`Updated ${shown}`);
    const spec = readFileSync(
      path.resolve(here, "../../../../tests/e2e/public-content.spec.ts"),
      "utf8",
    );
    expect(spec).toContain(`toContainText(/Updated\\s+${shown}/)`);
  });

  it("keeps the public shell and signed-out calls to action that /app/guide omits", () => {
    render(<GuidePage />);
    expect(document.querySelectorAll("main")).toHaveLength(1);
    expect(document.querySelector("main > header h1")).toHaveTextContent(
      "How to run your practice on CaseOps.",
    );
    const hrefs = Array.from(document.querySelectorAll("main a[href]")).map(
      (link) => link.getAttribute("href"),
    );
    expect(hrefs).toContain("/sign-in");
    expect(hrefs).toContain("/account/forgot-password");
    expect(hrefs.filter((href) => href === "/demo/guide")).toHaveLength(2);
    expect(screen.getByText(/Email contact is not a saved demo request/)).toBeInTheDocument();
  });

  it("documents teams, IP availability, retirement, court sync, redlines, the assistant and mobile status", () => {
    render(<GuidePage />);
    expect(section("getting-started")).toHaveTextContent("The Android app is on Google Play");
    expect(section("getting-started")).toHaveTextContent("The iOS app is not yet in the App Store");
    expect(within(section("getting-started")).getByRole("link", { name: "Google Play" })).toHaveAttribute(
      "href",
      "https://play.google.com/store/apps/details?id=ai.caseops.mobile",
    );
    expect(section("workspace")).toHaveTextContent("Teams and team leads");
    expect(section("workspace")).toHaveTextContent("It does not yet give the lead extra permissions");
    expect(section("documents")).toHaveTextContent("The IP workspace is included in every CaseOps plan");
    expect(section("documents")).toHaveTextContent("there is no live IP India or WIPO feed");
    expect(section("documents")).toHaveTextContent("Retire an IP document");
    expect(section("documents")).toHaveTextContent("a document already published to a client cannot be retired");
    expect(section("case-tracking")).toHaveTextContent("Madras and Telangana High Courts");
    expect(section("contracts")).toHaveTextContent("moved passages (counted once");
    expect(section("contracts")).toHaveTextContent("It does not compare two separate files");
    expect(section("contracts")).not.toHaveTextContent("suggests an edit per deviation");
    expect(section("research")).toHaveTextContent("Opening a citation rechecks your access");
  });
});
