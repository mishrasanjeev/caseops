// Regenerates the complete location keyword map from the single data source in
// apps/web/lib/seo/location-keywords.ts (loaded with Node's type stripping).
//
//   node scripts/seo/generate-location-keywords.mjs          # write the CSV
//   node scripts/seo/generate-location-keywords.mjs --check  # fail on drift
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  LOCATION_KEYWORD_CSV_PATH,
  buildLocationKeywordRows,
  toKeywordCsv,
} from "../../apps/web/lib/seo/location-keywords.ts";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const target = `${repoRoot}${LOCATION_KEYWORD_CSV_PATH}`;
const rows = buildLocationKeywordRows();
const csv = toKeywordCsv(rows);

if (process.argv.includes("--check")) {
  let current = "";
  try {
    current = readFileSync(target, "utf8").replace(/\r\n/g, "\n");
  } catch {
    current = "";
  }
  if (current !== csv) {
    console.error(`${LOCATION_KEYWORD_CSV_PATH} is stale; run node scripts/seo/generate-location-keywords.mjs`);
    process.exit(1);
  }
  console.log(`${LOCATION_KEYWORD_CSV_PATH} is current (${rows.length} keywords).`);
} else {
  writeFileSync(target, csv);
  const counts = rows.reduce((acc, row) => ({ ...acc, [row.group]: (acc[row.group] ?? 0) + 1 }), {});
  console.log(`Wrote ${rows.length} keywords to ${LOCATION_KEYWORD_CSV_PATH}`, counts);
}
