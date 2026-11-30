import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import sitemap from "@/app/sitemap";
import { siteConfig } from "@/lib/site";

import {
  DELHI_NCR_ANCHOR,
  DELHI_NCR_CITIES,
  DELHI_NCR_KEYWORDS,
  HIGH_COURT_RESOURCE_PATH,
  HIGH_COURTS,
  INDIA_WIDE_KEYWORDS,
  LISTED_CITIES,
  LOCATION_KEYWORD_CSV_PATH,
  buildLocationKeywordRows,
  toKeywordCsv,
} from "./location-keywords";

const repoRoot = path.resolve(__dirname, "../../../..");

// Literal copies of the 2026-11-29 request, kept independent of the data module.
const REQUESTED_CITIES =
  "Mumbai, Navi Mumbai, Thane, Pune, Nagpur, Nashik, Chhatrapati Sambhajinagar, Kolhapur, Solapur, Bengaluru, Mysuru, Mangaluru, Hubballi, Dharwad, Hyderabad, Warangal, Chennai, Madurai, Coimbatore, Tiruchirappalli, Kochi, Kozhikode, Thiruvananthapuram, Kolkata, Cuttack, Bhubaneswar, Guwahati, Ahmedabad, Gandhinagar, Surat, Vadodara, Rajkot, Jaipur, Jodhpur, Udaipur, Lucknow, Kanpur, Prayagraj, Varanasi, Agra, Meerut, Bareilly, Gorakhpur, Patna, Gaya, Muzaffarpur, Ranchi, Jamshedpur, Dhanbad, Raipur, Bilaspur, Indore, Bhopal, Jabalpur, Gwalior, Chandigarh, Ludhiana, Jalandhar, Amritsar, Shimla, Jammu, Srinagar, Dehradun, Nainital, Haridwar, Roorkee, Panaji, Imphal, Shillong, Aizawl, Kohima, Itanagar, Gangtok, Agartala, Port Blair, Jalpaiguri"
    .split(", ");

const REQUESTED_HIGH_COURTS: [string, string[]][] = [
  ["Allahabad High Court", ["Prayagraj", "Lucknow"]],
  ["Andhra Pradesh High Court", ["Amaravati"]],
  // The tester listed four Bombay locations; the Kolhapur circuit bench (sitting
  // since 18 August 2025) is added so the directory is complete.
  ["Bombay High Court", ["Mumbai", "Nagpur", "Chhatrapati Sambhajinagar", "Goa", "Kolhapur"]],
  ["Calcutta High Court", ["Kolkata", "Port Blair", "Jalpaiguri"]],
  ["Chhattisgarh High Court", ["Bilaspur"]],
  ["Delhi High Court", ["New Delhi"]],
  ["Gauhati High Court", ["Guwahati", "Kohima", "Aizawl", "Itanagar"]],
  ["Gujarat High Court", ["Ahmedabad"]],
  ["Himachal Pradesh High Court", ["Shimla"]],
  ["Jammu and Kashmir and Ladakh High Court", ["Jammu", "Srinagar"]],
  ["Jharkhand High Court", ["Ranchi"]],
  ["Karnataka High Court", ["Bengaluru", "Dharwad", "Kalaburagi"]],
  ["Kerala High Court", ["Kochi"]],
  ["Madhya Pradesh High Court", ["Jabalpur", "Indore", "Gwalior"]],
  ["Madras High Court", ["Chennai", "Madurai"]],
  ["Manipur High Court", ["Imphal"]],
  ["Meghalaya High Court", ["Shillong"]],
  ["Orissa High Court", ["Cuttack"]],
  ["Patna High Court", ["Patna"]],
  ["Punjab and Haryana High Court", ["Chandigarh"]],
  ["Rajasthan High Court", ["Jodhpur", "Jaipur"]],
  ["Sikkim High Court", ["Gangtok"]],
  ["Telangana High Court", ["Hyderabad"]],
  ["Tripura High Court", ["Agartala"]],
  ["Uttarakhand High Court", ["Nainital"]],
];

const REQUESTED_NCR_KEYWORDS = [
  "Legal Software in Delhi",
  "Law Firm Management Software in Delhi",
  "Case Management Software for Law Firms in Delhi",
  "Legal Software in New Delhi",
  "Legal Software in Noida",
  "Law Firm Management Software in Noida",
  "Case Management Software for Law Firms in Noida",
  "Legal Software in Greater Noida",
  "Legal Software in Ghaziabad",
  "Legal Software in Gurugram",
  "Legal Software in Gurgaon",
  "Law Firm Management Software in Gurugram",
  "Corporate Legal Management Software in Gurugram",
  "Legal Software in Faridabad",
];

const REQUESTED_INDIA_WIDE = [
  "Indian Legal Operating System",
  "Legal Management Software India",
  "Best Legal Software in India",
  "Legal Case Management Software India",
  "Law Firm Management Software India",
  "Legal Practice Management Software India",
  "Matter Management Software for Law Firms",
  "AI Legal Software India",
  "Legal Operations Software India",
  "Legal Workflow Management Software India",
];

const COURT_SYNC_HIGH_COURTS = ["Delhi", "Bombay", "Karnataka", "Madras", "Telangana"].map(
  (name) => `${name} High Court`,
);

describe("location keyword source data", () => {
  it("holds exactly the requested High Courts, seats and benches", () => {
    expect(HIGH_COURTS.map((court) => [court.name, court.locations.map((location) => location.name)]))
      .toEqual(REQUESTED_HIGH_COURTS);
    expect(new Set(HIGH_COURTS.map((court) => court.id)).size).toBe(25);
    for (const court of HIGH_COURTS) {
      expect(court.id).toMatch(/^[a-z]+(?:-[a-z]+)*-high-court$/);
      expect(court.locations.filter((location) => location.kind === "principal-seat").length).toBeLessThanOrEqual(1);
    }
  });

  it("marks court sync only for the High Courts the law-firm page lists", () => {
    expect(HIGH_COURTS.filter((court) => court.courtSync).map((court) => court.name).sort())
      .toEqual([...COURT_SYNC_HIGH_COURTS].sort());
    const lawFirms = fs.readFileSync(path.join(repoRoot, "apps/web/app/law-firms/page.tsx"), "utf8");
    expect(lawFirms).toContain("Supreme Court of India and the Delhi, Bombay, Karnataka, Madras and Telangana High Courts");
  });

  it("holds every requested city once, in request order, with its covering High Court", () => {
    expect(LISTED_CITIES.map((listed) => listed.name)).toEqual(REQUESTED_CITIES);
    const ids = new Set(HIGH_COURTS.map((court) => court.id));
    for (const listed of [...LISTED_CITIES, ...DELHI_NCR_CITIES]) {
      expect(ids.has(listed.highCourtId), listed.name).toBe(true);
    }
    const byName = Object.fromEntries(
      [...LISTED_CITIES, ...DELHI_NCR_CITIES].map((listed) => [listed.name, listed.highCourtId]),
    );
    expect(byName).toMatchObject({
      Delhi: "delhi-high-court",
      "New Delhi": "delhi-high-court",
      Noida: "allahabad-high-court",
      "Greater Noida": "allahabad-high-court",
      Ghaziabad: "allahabad-high-court",
      Gurugram: "punjab-and-haryana-high-court",
      Faridabad: "punjab-and-haryana-high-court",
      Panaji: "bombay-high-court",
      "Port Blair": "calcutta-high-court",
      Kohima: "gauhati-high-court",
      Aizawl: "gauhati-high-court",
      Itanagar: "gauhati-high-court",
      Raipur: "chhattisgarh-high-court",
      Bilaspur: "chhattisgarh-high-court",
      Lucknow: "allahabad-high-court",
      Chandigarh: "punjab-and-haryana-high-court",
    });
  });

  it("treats spelling variants as aliases, never as separate cities", () => {
    const all = [...LISTED_CITIES, ...DELHI_NCR_CITIES];
    const names = all.map((listed) => listed.name.toLowerCase());
    const aliases = all.flatMap((listed) => listed.aliases.map((alias) => alias.toLowerCase()));
    expect(new Set(names).size).toBe(names.length);
    expect(aliases.filter((alias) => names.includes(alias))).toEqual([]);
    expect(DELHI_NCR_CITIES.find((listed) => listed.name === "Gurugram")?.aliases).toContain("Gurgaon");
    expect(LISTED_CITIES.find((listed) => listed.name === "Bengaluru")?.aliases).toContain("Bangalore");
  });
});

describe("generated location keyword map", () => {
  const rows = buildLocationKeywordRows();

  it("emits the complete requested combinations with no placeholders or duplicates", () => {
    const counts = rows.reduce<Record<string, number>>(
      (acc, row) => ({ ...acc, [row.group]: (acc[row.group] ?? 0) + 1 }), {},
    );
    expect(counts).toEqual({
      "delhi-ncr": 14,
      city: REQUESTED_CITIES.length * 4,
      "high-court": 25 * 3,
      "high-court-seat": REQUESTED_HIGH_COURTS.flatMap(([, seats]) => seats).length,
      "india-wide": 10,
    });
    expect(rows).toHaveLength(14 + 76 * 4 + 75 + 42 + 10);
    const keywords = rows.map((row) => row.keyword);
    expect(new Set(keywords.map((keyword) => keyword.toLowerCase())).size).toBe(keywords.length);
    expect(keywords.filter((keyword) => /[[\]{}]/.test(keyword))).toEqual([]);

    expect(rows.filter((row) => row.group === "delhi-ncr").map((row) => row.keyword)).toEqual(REQUESTED_NCR_KEYWORDS);
    expect(DELHI_NCR_KEYWORDS.map((item) => item.keyword)).toEqual(REQUESTED_NCR_KEYWORDS);
    expect(INDIA_WIDE_KEYWORDS.map((item) => item.keyword)).toEqual(REQUESTED_INDIA_WIDE);
    for (const cityName of REQUESTED_CITIES) {
      for (const keyword of [
        `Legal Software in ${cityName}`,
        `Law Firm Management Software in ${cityName}`,
        `Case Management Software for Law Firms in ${cityName}`,
        `Corporate Legal Management Software in ${cityName}`,
      ]) expect(keywords, keyword).toContain(keyword);
    }
    for (const [court, seats] of REQUESTED_HIGH_COURTS) {
      expect(keywords).toContain(`Legal Software for Lawyers near ${court}`);
      expect(keywords).toContain(`Legal Case Management Software near ${court}`);
      expect(keywords).toContain(`Law Firm Management Software near ${court}`);
      for (const seat of seats) expect(keywords).toContain(`Legal Software for Advocates in ${seat}`);
    }
  });

  it("assigns every keyword to a canonical sitemap page and an anchor that exists in the data", () => {
    const base = siteConfig.url.replace(/\/$/, "");
    const sitemapPaths = new Set(sitemap().map((entry) => entry.url.slice(base.length) || "/"));
    const anchors = new Set([DELHI_NCR_ANCHOR, ...HIGH_COURTS.map((court) => court.id)]);
    for (const row of rows) {
      const [assignedPath, anchor] = row.assignedPage.split("#");
      expect(sitemapPaths.has(assignedPath), row.keyword).toBe(true);
      expect(sitemapPaths.has(row.supportingPage), row.keyword).toBe(true);
      if (row.group === "india-wide") {
        expect(anchor, row.keyword).toBeUndefined();
        expect(assignedPath, row.keyword).not.toBe(HIGH_COURT_RESOURCE_PATH);
      } else {
        expect(assignedPath, row.keyword).toBe(HIGH_COURT_RESOURCE_PATH);
        expect(anchors.has(anchor), row.keyword).toBe(true);
      }
    }
    expect(rows.filter((row) => row.group === "delhi-ncr").every((row) => row.assignedPage.endsWith(`#${DELHI_NCR_ANCHOR}`))).toBe(true);
    expect(rows.find((row) => row.keyword === "Legal Software in Pune")?.assignedPage)
      .toBe(`${HIGH_COURT_RESOURCE_PATH}#bombay-high-court`);
    expect(rows.find((row) => row.keyword === "Best Legal Software in India")?.assignedPage)
      .toBe("/resources/legal-matter-management-india");
    expect(rows.find((row) => row.keyword === "Legal Software in Gurgaon")?.note).toMatch(/Spelling variant of Gurugram/);
  });

  it("never assigns a location keyword to the home page", () => {
    expect(rows.filter((row) => row.group !== "india-wide" && row.assignedPage === "/")).toEqual([]);
  });

  it("keeps the committed CSV identical to the generator output", () => {
    const committed = fs.readFileSync(path.join(repoRoot, LOCATION_KEYWORD_CSV_PATH), "utf8").replace(/\r\n/g, "\n");
    expect(committed).toBe(toKeywordCsv(rows));
    expect(committed.trimEnd().split("\n")).toHaveLength(rows.length + 1);
  });
});
