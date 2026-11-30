import { render, screen, within } from "@testing-library/react";
import { headers } from "next/headers";
import { describe, expect, it, vi } from "vitest";

import sitemap from "@/app/sitemap";
import {
  DELHI_NCR_CITIES,
  HIGH_COURTS,
  LISTED_CITIES,
  buildLocationKeywordRows,
} from "@/lib/seo/location-keywords";
import { siteConfig } from "@/lib/site";

import LegalSoftwareIndianHighCourtsPage, { metadata } from "./page";

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers({ "x-nonce": "high-courts-nonce" })),
}));

const path = "/resources/legal-software-indian-high-courts";
const title = "Legal software for lawyers near India's High Courts";

describe("High Court directory resource", () => {
  it("has its own canonical, article metadata and a description of the page's actual content", () => {
    expect(metadata.title).toBe(title);
    expect(metadata.alternates).toEqual({ canonical: path });
    expect(metadata.description).toMatch(/All 25 Indian High Courts.*seats, benches.*cities/);
    expect(metadata.openGraph).toMatchObject({ type: "article", url: `${siteConfig.url}${path}`, title });
    expect(metadata).not.toHaveProperty("keywords");
  });

  it("publishes Article and BreadcrumbList JSON-LD with the request nonce", async () => {
    render(await LegalSoftwareIndianHighCourtsPage());
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeInTheDocument();
    const article = document.querySelector("#high-courts-article-jsonld");
    const breadcrumb = document.querySelector("#high-courts-breadcrumb-jsonld");
    expect(article).toHaveAttribute("nonce", "high-courts-nonce");
    expect(breadcrumb).toHaveAttribute("nonce", "high-courts-nonce");
    expect(JSON.parse(article!.textContent!)).toMatchObject({
      "@type": "Article",
      headline: title,
      description: metadata.description,
      mainEntityOfPage: `${siteConfig.url}${path}`,
      inLanguage: "en-IN",
    });
    expect(JSON.parse(breadcrumb!.textContent!)).toMatchObject({
      "@type": "BreadcrumbList",
      itemListElement: [
        { position: 1, item: siteConfig.url },
        { position: 2, name: title, item: `${siteConfig.url}${path}` },
      ],
    });
  });

  it("lists all 25 High Courts with seats, jurisdiction and every listed city", async () => {
    render(await LegalSoftwareIndianHighCourtsPage());
    const entries = document.querySelectorAll("#directory section[data-high-court]");
    expect(entries).toHaveLength(25);
    for (const court of HIGH_COURTS) {
      const entry = document.getElementById(court.id)!;
      expect(entry, court.id).not.toBeNull();
      expect(within(entry).getByRole("heading", { level: 3, name: court.name })).toBeInTheDocument();
      for (const location of court.locations) expect(entry).toHaveTextContent(location.name);
      for (const state of court.jurisdiction) expect(entry).toHaveTextContent(state);
    }
    for (const listed of [...LISTED_CITIES, ...DELHI_NCR_CITIES]) {
      const items = document.querySelectorAll(`#${listed.highCourtId} [data-city="${listed.name}"]`);
      expect(items, listed.name).toHaveLength(1);
      for (const alias of listed.aliases) expect(items[0]).toHaveTextContent(alias);
    }
    expect(document.querySelector("#bombay-high-court [data-city=\"Panaji\"]")).toHaveTextContent("Goa bench");
  });

  it("has a unique element for every anchor the keyword map assigns", async () => {
    render(await LegalSoftwareIndianHighCourtsPage());
    const anchors = new Set(
      buildLocationKeywordRows()
        .map((row) => row.assignedPage)
        .filter((page) => page.startsWith(`${path}#`))
        .map((page) => page.split("#")[1]),
    );
    expect(anchors.size).toBe(26);
    for (const anchor of anchors) expect(document.querySelectorAll(`[id="${anchor}"]`), anchor).toHaveLength(1);
    const ids = Array.from(document.querySelectorAll("main [id]"), (element) => element.id);
    expect(new Set(ids).size).toBe(ids.length);

    const contents = within(screen.getByRole("navigation", { name: "On this page" })).getAllByRole("link");
    const sections = Array.from(screen.getByRole("article").querySelectorAll(":scope > section[id]"), (section) => section.id);
    expect(contents.map((link) => link.getAttribute("href"))).toEqual(sections.map((id) => `#${id}`));
  });

  it("splits Delhi NCR across the three High Courts that cover it", async () => {
    render(await LegalSoftwareIndianHighCourtsPage());
    const ncr = document.querySelector("#delhi-ncr")!;
    expect(ncr).toHaveTextContent(/Delhi High Court\s*Delhi, New Delhi/);
    expect(ncr).toHaveTextContent(/Allahabad High Court\s*Noida, Greater Noida, Ghaziabad/);
    expect(ncr).toHaveTextContent(/Punjab and Haryana High Court\s*Gurugram \(Gurgaon\), Faridabad/);
  });

  it("states product limits consistent with the law-firm page and claims no local presence", async () => {
    render(await LegalSoftwareIndianHighCourtsPage());
    const caseops = document.querySelector("#caseops")!;
    expect(caseops).toHaveTextContent(
      "Court sync is listed for the Supreme Court of India and the Delhi, Bombay, Karnataka, Madras and Telangana High Courts.",
    );
    expect(caseops).toHaveTextContent("Other courts use eCourts case tracking or manual entry.");
    expect(caseops).toHaveTextContent("not a guarantee that every bench, case type or listing returns a record");
    expect(document.querySelector("#availability")).toHaveTextContent(
      "not a claim that CaseOps has a physical presence, staff or existing customers there",
    );
    const synced = HIGH_COURTS.filter((court) => court.courtSync).map((court) => court.id);
    for (const court of HIGH_COURTS) {
      expect(document.getElementById(court.id), court.id).toHaveTextContent(
        synced.includes(court.id) ? "Listed for court sync." : "Not in court sync.",
      );
    }

    const copy = `${screen.getByRole("main").textContent} ${JSON.stringify(metadata)}`;
    expect(copy).not.toMatch(/offices? (?:in|at|near)|branch(?:es)? in|our (?:clients|customers|team) in|trusted by|clients across|\bbest\b|leading legal software|number one|#1/i);
    expect(copy).not.toMatch(/\b(?:gpt[\w.-]*|claude|gemini|llama|mistral|voyage[\w.-]*)\b/i);
  });

  it("links the persona pages, checklist and pricing, and is registered once in sitemap and footer", async () => {
    render(await LegalSoftwareIndianHighCourtsPage());
    const article = screen.getByRole("article");
    const hrefs = Array.from(article.querySelectorAll("a[href^='/']"), (link) => link.getAttribute("href"));
    for (const href of ["/law-firms", "/general-counsels", "/solo-lawyers", "/resources/legal-matter-management-india", "/pricing"]) {
      expect(hrefs, href).toContain(href);
    }
    expect(sitemap().filter((entry) => entry.url === `${siteConfig.url}${path}`)).toHaveLength(1);
    expect(siteConfig.nav.footer.Company.filter((entry) => entry.href === path)).toHaveLength(1);
    expect(article.querySelectorAll("form, input, textarea")).toHaveLength(0);
  });

  it("does not invent a nonce when the request header is absent", async () => {
    vi.mocked(headers).mockResolvedValueOnce(new Headers());
    render(await LegalSoftwareIndianHighCourtsPage());
    expect(document.querySelector("#high-courts-article-jsonld")).not.toHaveAttribute("nonce");
  });
});
