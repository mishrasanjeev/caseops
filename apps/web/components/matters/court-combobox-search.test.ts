import { describe, expect, it } from "vitest";

import { filterForumCatalogEntries } from "@/components/matters/court-combobox-search";
import type { ForumCatalogEntry } from "@/lib/api/schemas";

const ENTRIES: ForumCatalogEntry[] = [
  {
    id: "sc:india",
    parent_id: null,
    court_id: "supreme-court-india",
    name: "Supreme Court of India",
    forum_type: "supreme_court",
    forum_level: "supreme_court",
    state: null,
    district: null,
    city: "New Delhi",
    consumer_level: null,
    source_name: "Baseline",
    source_url: null,
    lineage: "Supreme Court > India",
    display_order: 10,
  },
  {
    id: "hc:delhi",
    parent_id: null,
    court_id: "delhi-hc",
    name: "Delhi High Court",
    forum_type: "high_court",
    forum_level: "high_court",
    state: "Delhi",
    district: null,
    city: "New Delhi",
    consumer_level: null,
    source_name: "Baseline",
    source_url: null,
    lineage: "High Court > Delhi > Delhi High Court",
    display_order: 24,
  },
  {
    id: "hc:bombay",
    parent_id: null,
    court_id: "bombay-hc",
    name: "Bombay High Court",
    forum_type: "high_court",
    forum_level: "high_court",
    state: "Maharashtra",
    district: null,
    city: "Mumbai",
    consumer_level: null,
    source_name: "Baseline",
    source_url: null,
    lineage: "High Court > Maharashtra > Bombay High Court",
    display_order: 25,
  },
  {
    id: "district:delhi:dwarka",
    parent_id: null,
    court_id: null,
    name: "Dwarka Courts Complex",
    forum_type: "district_court",
    forum_level: "lower_court",
    state: "Delhi",
    district: "South-West",
    city: "Dwarka",
    consumer_level: null,
    source_name: "Baseline",
    source_url: null,
    lineage: "District Court > Delhi > South-West > Dwarka",
    display_order: 104,
  },
  {
    id: "consumer:ncdrc",
    parent_id: null,
    court_id: null,
    name: "National Consumer Disputes Redressal Commission",
    forum_type: "consumer_forum",
    forum_level: "tribunal",
    state: null,
    district: null,
    city: "New Delhi",
    consumer_level: "national",
    source_name: "e-Jagriti",
    source_url: null,
    lineage: "Consumer Forum > NCDRC",
    display_order: 200,
  },
];

describe("filterForumCatalogEntries", () => {
  it("matches shorthand 'Delhi HC' to Delhi High Court", () => {
    const results = filterForumCatalogEntries(ENTRIES, "Delhi HC");
    expect(results[0]?.id).toBe("hc:delhi");
  });

  it("matches 'Mumbai HC' and 'Bom HC' to Bombay High Court", () => {
    expect(filterForumCatalogEntries(ENTRIES, "Mumbai HC")[0]?.id).toBe("hc:bombay");
    expect(filterForumCatalogEntries(ENTRIES, "Bom HC")[0]?.id).toBe("hc:bombay");
  });

  it("matches 'SC' to Supreme Court of India and 'NCDRC' to the National Commission", () => {
    expect(filterForumCatalogEntries(ENTRIES, "SC")[0]?.id).toBe("sc:india");
    expect(filterForumCatalogEntries(ENTRIES, "NCDRC")[0]?.id).toBe("consumer:ncdrc");
  });

  it("matches district courts by complex or district name", () => {
    expect(filterForumCatalogEntries(ENTRIES, "Dwarka")[0]?.id).toBe("district:delhi:dwarka");
    expect(filterForumCatalogEntries(ENTRIES, "South-West DC")[0]?.id).toBe(
      "district:delhi:dwarka",
    );
  });
});
