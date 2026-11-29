# Location Keyword Strategy: High Courts, Cities and India-Wide Terms

Date: 2026-11-29 IST. Request: tester Uday, 2026-11-29 (severity High).
PRD owner: J19 / M21 / US-063; gates FT-094..096, NFT-023 / SEC-031.
Policy parent: [SEO_AEO_GROWTH_PLAN_2026-10-04.md](SEO_AEO_GROWTH_PLAN_2026-10-04.md)
("one intent gets one strong canonical page; no near-duplicate city, court or
keyword-swap pages").

## What changed

| Item | Location |
| --- | --- |
| Single data source: 25 High Courts (seats, benches, states/UTs, court-sync flag), 7 Delhi NCR locations, 76 listed cities with state/UT, covering High Court and spelling aliases | `apps/web/lib/seo/location-keywords.ts` |
| Generator (pure function `buildLocationKeywordRows`, CSV writer `toKeywordCsv`) | same module |
| CLI to regenerate or drift-check the map | `node scripts/seo/generate-location-keywords.mjs [--check]` |
| Complete keyword list with assigned page, supporting page, intent and priority | [LOCATION_KEYWORD_MAP_2026-11-29.csv](LOCATION_KEYWORD_MAP_2026-11-29.csv) |
| One new evidence-rich public resource | `/resources/legal-software-indian-high-courts` |
| Synonym sentence for "legal case management software" and "best legal software in India" (no superlative claim), plus a link to the directory | `/resources/legal-matter-management-india` |
| Sitemap, footer (Company: "High Court directory"), `llms.txt`, `llms-full.txt` | existing files |

The CSV is generated, never hand-edited. `lib/seo/location-keywords.test.ts`
fails if the committed CSV differs from the generator output, if a requested
city, High Court, seat or keyword is missing or duplicated, or if any keyword
points at a page that is not in the sitemap or an anchor that does not exist.

## Keyword counts

| Group | Pattern(s) | Count | Assigned page |
| --- | --- | ---: | --- |
| Delhi NCR (exact list) | 14 listed keywords | 14 | `/resources/legal-software-indian-high-courts#delhi-ncr` |
| Other cities | Legal Software in / Law Firm Management Software in / Case Management Software for Law Firms in / Corporate Legal Management Software in `<City>`, 76 cities x 4 | 304 | `#<high-court-id>` of the covering High Court |
| High Courts | Legal Software for Lawyers near / Legal Case Management Software near / Law Firm Management Software near `<High Court>`, 25 x 3 | 75 | `#<high-court-id>` |
| High Court seats and benches | Legal Software for Advocates in `<seat or bench>`, 42 locations (the 41 listed plus the Kolhapur circuit bench of the Bombay High Court) | 42 | `#<high-court-id>` |
| India-wide | 10 listed keywords | 10 | existing canonical pages (below) |
| **Total** | | **445** | |

India-wide mapping (no location keyword is assigned to the home page):

| Keyword | Assigned page | Supporting page |
| --- | --- | --- |
| Indian Legal Operating System | `/` | `/guide` |
| Legal Management Software India | `/` | `/law-firms` |
| Best Legal Software in India | `/resources/legal-matter-management-india` (evaluation checklist; no "best" claim) | `/pricing` |
| Legal Case Management Software India | `/resources/legal-matter-management-india` | `/law-firms` |
| Law Firm Management Software India | `/law-firms` | `/pricing` |
| Legal Practice Management Software India | `/law-firms` | `/solo-lawyers` |
| Matter Management Software for Law Firms | `/law-firms` | `/resources/legal-matter-management-india` |
| AI Legal Software India | `/` | `/resources/source-grounded-legal-recommendations` |
| Legal Operations Software India | `/general-counsels` | `/pricing` |
| Legal Workflow Management Software India | `/` | `/guide` |

Supporting pages by intent: law-firm and "lawyers near" terms -> `/law-firms`;
case-management terms -> the checklist; corporate legal terms ->
`/general-counsels`; "advocates in `<seat>`" -> `/solo-lawyers`.

## Why one directory page, not city or court pages

- Every city and court page would carry the same product facts: CaseOps is
  online software with the same features everywhere. Only the court geography
  differs, which is a directory row, not a page. 100+ city-swap pages would be
  thin, near-duplicate content and would breach the parent policy.
- The new page is useful on its own: all 25 High Courts with seats, benches,
  states/UTs and listed cities; a Delhi NCR split across the Delhi, Allahabad
  and Punjab and Haryana High Courts; five practice records for High Court
  matters (CNR vs case number vs matter code, seat/bench, sourced cause-list
  dates, order-linked compliance dates, matter-level access); and CaseOps'
  stated limits (court sync listed only for the Supreme Court and the Delhi,
  Bombay, Karnataka, Madras and Telangana High Courts; eCourts tracking is
  provider-, terms- and budget-gated; other courts use manual entry).
- Each High Court has a stable anchor (`#allahabad-high-court` ...
  `#uttarakhand-high-court`) and Delhi NCR has `#delhi-ncr`, so a keyword
  maps to the exact place that answers it.
- Spelling variants (Gurgaon/Gurugram, Bangalore/Bengaluru, Allahabad/Prayagraj,
  Aurangabad/Chhatrapati Sambhajinagar, Bombay/Mumbai, Madras/Chennai and
  others) are aliases in brackets on one entry, never separate pages.
- The page says CaseOps is offered online across India and that listing a
  place is not a claim of a physical presence, staff or existing customers
  there. Tests reject office, branch, "trusted by" and "best" language.
- Where a listed city is not itself a seat or bench, only the High Court is
  named. District-to-bench allocation follows notifications and can change;
  the page tells readers to verify against the court's own notifications.

A separate local page may be published later only when it has distinct,
verified content (for example a court-specific workflow CaseOps actually
supports there, verified customer evidence published with consent, or
measured demand that the directory section cannot satisfy). Measured demand
alone does not justify a page with no distinct content.

## Priority tiers (hypotheses, not demand data)

| Tier | Rule | Count |
| --- | --- | ---: |
| P1 | India-wide; all Delhi NCR; any keyword for an HRA "X" class city (Delhi, New Delhi, Mumbai, Kolkata, Chennai, Bengaluru, Hyderabad, Ahmedabad, Pune); "near" keywords for the five court-sync High Courts | 74 |
| P2 | Other cities under the five court-sync High Courts; cities hosting a seat or bench of any other High Court; "near" and seat keywords for the other 20 High Courts | 266 |
| P3 | Remaining 26 cities (not an X-class city, not under a court-sync High Court, not a seat or bench) | 104 |

The tiers combine product fit (court sync) with litigation and commercial
concentration. They are not search-volume or competition estimates.

## Limitation: demand and competition were not measured

The request asks to research search demand and competition before deciding
which location pages to publish. This change had no Search Console query
export, keyword-volume tool or SERP competition data available, so no volume,
difficulty or ranking claim is made. That is why no per-city or per-court
pages were published: the single directory page is the low-risk option that
is useful without demand data. Rankings cannot be guaranteed.

## Measurement plan after release

1. Confirm the page is served, canonical, in `/sitemap.xml`, and passes the
   public-content Playwright gate in production.
2. In Search Console (`https://caseops.ai/` property), inspect the URL and
   request indexing once. Do not resubmit the sitemap repeatedly.
3. After 28 mature days, export Search results filtered to page
   `/resources/legal-software-indian-high-courts` and to queries containing
   "high court", each listed city name and alias, and "near". Record
   impressions, clicks, CTR and average position in `SEO_DAILY_LOG.md` with
   the exact date window and filters.
4. Join the export to the CSV `keyword` / `location` columns. Promote a
   location to its own page only if it shows sustained impressions and the
   page would carry distinct, verified content (see above). Demote or merge
   sections that attract only irrelevant queries.
5. Track qualified demo requests that start from this page through the
   existing `/demo/resource` route; impressions are not leads.
6. Re-check every High Court seat/bench fact and court-sync claim before each
   annual refresh, and regenerate the CSV from the data module.
