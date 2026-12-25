import type { ForumCatalogEntry } from "@/lib/api/schemas";

const TOKEN_ALIASES: Record<string, string[]> = {
  hc: ["high court"],
  sc: ["supreme court"],
  sci: ["supreme court of india"],
  dc: ["district court"],
  ncdrc: ["national consumer disputes redressal commission", "ncdrc"],
  scdrc: ["state consumer disputes redressal commission", "scdrc"],
  dcdrc: ["district consumer disputes redressal commission", "dcdrc"],
  nclt: ["national company law tribunal", "nclt"],
  nclat: ["national company law appellate tribunal", "nclat"],
  drt: ["debts recovery tribunal", "drt"],
  drat: ["debts recovery appellate tribunal", "drat"],
  tdsat: ["telecom disputes settlement and appellate tribunal", "tdsat"],
  bom: ["bombay", "mumbai"],
  del: ["delhi"],
  cal: ["calcutta", "kolkata"],
  mad: ["madras", "chennai"],
  blr: ["bengaluru", "bangalore", "karnataka"],
};

function normalize(value: string | null | undefined): string {
  return (value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function entryHaystack(entry: ForumCatalogEntry): string {
  return normalize(
    [
      entry.name,
      entry.lineage,
      entry.state,
      entry.district,
      entry.city,
      entry.forum_type,
    ]
      .filter(Boolean)
      .join(" "),
  );
}

/**
 * Matches Indian court catalog entries against short lawyer queries such as
 * "Delhi HC", "Bombay HC", "SC", "Dwarka", or "NCDRC".
 */
export function filterForumCatalogEntries(
  entries: readonly ForumCatalogEntry[],
  rawQuery: string,
  limit = 40,
): ForumCatalogEntry[] {
  const normalized = normalize(rawQuery);
  if (!normalized) {
    return entries.slice(0, limit);
  }
  const tokens = normalized.split(" ").filter(Boolean);
  const scored: Array<{ entry: ForumCatalogEntry; score: number }> = [];

  for (const entry of entries) {
    const haystack = entryHaystack(entry);
    const nameNorm = normalize(entry.name);
    let matchedAll = true;
    for (const token of tokens) {
      const expansions = TOKEN_ALIASES[token];
      const matchesToken =
        haystack.includes(token) ||
        (expansions ? expansions.some((phrase) => haystack.includes(phrase)) : false);
      if (!matchesToken) {
        matchedAll = false;
        break;
      }
    }
    if (!matchedAll) continue;

    let score = 0;
    if (nameNorm === normalized) score += 100;
    else if (nameNorm.startsWith(normalized)) score += 60;
    else if (nameNorm.includes(normalized)) score += 35;
    if (entry.forum_type === "supreme_court") score += 12;
    else if (entry.forum_type === "high_court") score += 10;
    scored.push({ entry, score });
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      (a.entry.display_order ?? 999_999) - (b.entry.display_order ?? 999_999) ||
      a.entry.name.localeCompare(b.entry.name),
  );
  return scored.slice(0, limit).map((item) => item.entry);
}
