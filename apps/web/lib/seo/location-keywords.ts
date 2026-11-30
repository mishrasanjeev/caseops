// Single source for the public High Court directory and the location keyword
// map (docs/marketing/LOCATION_KEYWORD_MAP_2026-11-29.csv). The High Courts,
// cities and keyword patterns are the ones listed in the 2026-11-29 SEO request;
// nothing here asserts search volume, rankings, offices or local customers.
//
// Keep this file free of imports and non-erasable TypeScript syntax:
// scripts/seo/generate-location-keywords.mjs loads it directly with Node's
// built-in type stripping to regenerate and drift-check the CSV.

export const HIGH_COURT_RESOURCE_PATH = "/resources/legal-software-indian-high-courts";
export const DELHI_NCR_ANCHOR = "delhi-ncr";
export const LOCATION_KEYWORD_CSV_PATH = "docs/marketing/LOCATION_KEYWORD_MAP_2026-11-29.csv";

export type HighCourtLocationKind = "principal-seat" | "seat" | "bench" | "circuit-bench";

export type HighCourtLocation = {
  name: string;
  kind: HighCourtLocationKind;
};

export type HighCourt = {
  /** Stable anchor id on the directory page. */
  id: string;
  name: string;
  locations: readonly HighCourtLocation[];
  /** States and union territories within the court's territorial jurisdiction. */
  jurisdiction: readonly string[];
  /** Listed in CaseOps court sync on the public law-firm page. */
  courtSync: boolean;
};

export type ListedCity = {
  name: string;
  /** Spelling variants or former names served by the same directory entry. */
  aliases: readonly string[];
  stateOrUt: string;
  highCourtId: string;
  /** Seat or bench location in this city when it differs from the city name. */
  seatLocation?: string;
  delhiNcr?: boolean;
};

export const HIGH_COURTS: readonly HighCourt[] = [
  {
    id: "allahabad-high-court",
    name: "Allahabad High Court",
    locations: [
      { name: "Prayagraj", kind: "principal-seat" },
      { name: "Lucknow", kind: "bench" },
    ],
    jurisdiction: ["Uttar Pradesh"],
    courtSync: false,
  },
  {
    id: "andhra-pradesh-high-court",
    name: "Andhra Pradesh High Court",
    locations: [{ name: "Amaravati", kind: "principal-seat" }],
    jurisdiction: ["Andhra Pradesh"],
    courtSync: false,
  },
  {
    id: "bombay-high-court",
    name: "Bombay High Court",
    locations: [
      { name: "Mumbai", kind: "principal-seat" },
      { name: "Nagpur", kind: "bench" },
      { name: "Chhatrapati Sambhajinagar", kind: "bench" },
      { name: "Goa", kind: "bench" },
      // Circuit bench sitting at Kolhapur since 18 August 2025.
      { name: "Kolhapur", kind: "circuit-bench" },
    ],
    jurisdiction: ["Maharashtra", "Goa", "Dadra and Nagar Haveli and Daman and Diu"],
    courtSync: true,
  },
  {
    id: "calcutta-high-court",
    name: "Calcutta High Court",
    locations: [
      { name: "Kolkata", kind: "principal-seat" },
      { name: "Port Blair", kind: "circuit-bench" },
      { name: "Jalpaiguri", kind: "circuit-bench" },
    ],
    jurisdiction: ["West Bengal", "Andaman and Nicobar Islands"],
    courtSync: false,
  },
  {
    id: "chhattisgarh-high-court",
    name: "Chhattisgarh High Court",
    locations: [{ name: "Bilaspur", kind: "principal-seat" }],
    jurisdiction: ["Chhattisgarh"],
    courtSync: false,
  },
  {
    id: "delhi-high-court",
    name: "Delhi High Court",
    locations: [{ name: "New Delhi", kind: "principal-seat" }],
    jurisdiction: ["National Capital Territory of Delhi"],
    courtSync: true,
  },
  {
    id: "gauhati-high-court",
    name: "Gauhati High Court",
    locations: [
      { name: "Guwahati", kind: "principal-seat" },
      { name: "Kohima", kind: "bench" },
      { name: "Aizawl", kind: "bench" },
      { name: "Itanagar", kind: "bench" },
    ],
    jurisdiction: ["Assam", "Nagaland", "Mizoram", "Arunachal Pradesh"],
    courtSync: false,
  },
  {
    id: "gujarat-high-court",
    name: "Gujarat High Court",
    locations: [{ name: "Ahmedabad", kind: "principal-seat" }],
    jurisdiction: ["Gujarat"],
    courtSync: false,
  },
  {
    id: "himachal-pradesh-high-court",
    name: "Himachal Pradesh High Court",
    locations: [{ name: "Shimla", kind: "principal-seat" }],
    jurisdiction: ["Himachal Pradesh"],
    courtSync: false,
  },
  {
    id: "jammu-and-kashmir-and-ladakh-high-court",
    name: "Jammu and Kashmir and Ladakh High Court",
    locations: [
      { name: "Jammu", kind: "seat" },
      { name: "Srinagar", kind: "seat" },
    ],
    jurisdiction: ["Jammu and Kashmir", "Ladakh"],
    courtSync: false,
  },
  {
    id: "jharkhand-high-court",
    name: "Jharkhand High Court",
    locations: [{ name: "Ranchi", kind: "principal-seat" }],
    jurisdiction: ["Jharkhand"],
    courtSync: false,
  },
  {
    id: "karnataka-high-court",
    name: "Karnataka High Court",
    locations: [
      { name: "Bengaluru", kind: "principal-seat" },
      { name: "Dharwad", kind: "bench" },
      { name: "Kalaburagi", kind: "bench" },
    ],
    jurisdiction: ["Karnataka"],
    courtSync: true,
  },
  {
    id: "kerala-high-court",
    name: "Kerala High Court",
    locations: [{ name: "Kochi", kind: "principal-seat" }],
    jurisdiction: ["Kerala", "Lakshadweep"],
    courtSync: false,
  },
  {
    id: "madhya-pradesh-high-court",
    name: "Madhya Pradesh High Court",
    locations: [
      { name: "Jabalpur", kind: "principal-seat" },
      { name: "Indore", kind: "bench" },
      { name: "Gwalior", kind: "bench" },
    ],
    jurisdiction: ["Madhya Pradesh"],
    courtSync: false,
  },
  {
    id: "madras-high-court",
    name: "Madras High Court",
    locations: [
      { name: "Chennai", kind: "principal-seat" },
      { name: "Madurai", kind: "bench" },
    ],
    jurisdiction: ["Tamil Nadu", "Puducherry"],
    courtSync: true,
  },
  {
    id: "manipur-high-court",
    name: "Manipur High Court",
    locations: [{ name: "Imphal", kind: "principal-seat" }],
    jurisdiction: ["Manipur"],
    courtSync: false,
  },
  {
    id: "meghalaya-high-court",
    name: "Meghalaya High Court",
    locations: [{ name: "Shillong", kind: "principal-seat" }],
    jurisdiction: ["Meghalaya"],
    courtSync: false,
  },
  {
    id: "orissa-high-court",
    name: "Orissa High Court",
    locations: [{ name: "Cuttack", kind: "principal-seat" }],
    jurisdiction: ["Odisha"],
    courtSync: false,
  },
  {
    id: "patna-high-court",
    name: "Patna High Court",
    locations: [{ name: "Patna", kind: "principal-seat" }],
    jurisdiction: ["Bihar"],
    courtSync: false,
  },
  {
    id: "punjab-and-haryana-high-court",
    name: "Punjab and Haryana High Court",
    locations: [{ name: "Chandigarh", kind: "principal-seat" }],
    jurisdiction: ["Punjab", "Haryana", "Chandigarh"],
    courtSync: false,
  },
  {
    id: "rajasthan-high-court",
    name: "Rajasthan High Court",
    locations: [
      { name: "Jodhpur", kind: "principal-seat" },
      { name: "Jaipur", kind: "bench" },
    ],
    jurisdiction: ["Rajasthan"],
    courtSync: false,
  },
  {
    id: "sikkim-high-court",
    name: "Sikkim High Court",
    locations: [{ name: "Gangtok", kind: "principal-seat" }],
    jurisdiction: ["Sikkim"],
    courtSync: false,
  },
  {
    id: "telangana-high-court",
    name: "Telangana High Court",
    locations: [{ name: "Hyderabad", kind: "principal-seat" }],
    jurisdiction: ["Telangana"],
    courtSync: true,
  },
  {
    id: "tripura-high-court",
    name: "Tripura High Court",
    locations: [{ name: "Agartala", kind: "principal-seat" }],
    jurisdiction: ["Tripura"],
    courtSync: false,
  },
  {
    id: "uttarakhand-high-court",
    name: "Uttarakhand High Court",
    locations: [{ name: "Nainital", kind: "principal-seat" }],
    jurisdiction: ["Uttarakhand"],
    courtSync: false,
  },
];

const city = (
  name: string,
  stateOrUt: string,
  highCourtId: string,
  extra: { aliases?: readonly string[]; seatLocation?: string; delhiNcr?: boolean } = {},
): ListedCity => ({ name, aliases: extra.aliases ?? [], stateOrUt, highCourtId, ...(extra.seatLocation ? { seatLocation: extra.seatLocation } : {}), ...(extra.delhiNcr ? { delhiNcr: true } : {}) });

/** Delhi NCR locations named in the request (section 1). */
export const DELHI_NCR_CITIES: readonly ListedCity[] = [
  city("Delhi", "National Capital Territory of Delhi", "delhi-high-court", { delhiNcr: true }),
  city("New Delhi", "National Capital Territory of Delhi", "delhi-high-court", { delhiNcr: true }),
  city("Noida", "Uttar Pradesh", "allahabad-high-court", { delhiNcr: true }),
  city("Greater Noida", "Uttar Pradesh", "allahabad-high-court", { delhiNcr: true }),
  city("Ghaziabad", "Uttar Pradesh", "allahabad-high-court", { delhiNcr: true }),
  city("Gurugram", "Haryana", "punjab-and-haryana-high-court", { aliases: ["Gurgaon"], delhiNcr: true }),
  city("Faridabad", "Haryana", "punjab-and-haryana-high-court", { delhiNcr: true }),
];

/** Other legal and commercial cities named in the request (section 2), in request order. */
export const LISTED_CITIES: readonly ListedCity[] = [
  city("Mumbai", "Maharashtra", "bombay-high-court", { aliases: ["Bombay"] }),
  city("Navi Mumbai", "Maharashtra", "bombay-high-court"),
  city("Thane", "Maharashtra", "bombay-high-court"),
  city("Pune", "Maharashtra", "bombay-high-court"),
  city("Nagpur", "Maharashtra", "bombay-high-court"),
  city("Nashik", "Maharashtra", "bombay-high-court"),
  city("Chhatrapati Sambhajinagar", "Maharashtra", "bombay-high-court", { aliases: ["Aurangabad"] }),
  city("Kolhapur", "Maharashtra", "bombay-high-court"),
  city("Solapur", "Maharashtra", "bombay-high-court"),
  city("Bengaluru", "Karnataka", "karnataka-high-court", { aliases: ["Bangalore"] }),
  city("Mysuru", "Karnataka", "karnataka-high-court", { aliases: ["Mysore"] }),
  city("Mangaluru", "Karnataka", "karnataka-high-court", { aliases: ["Mangalore"] }),
  city("Hubballi", "Karnataka", "karnataka-high-court", { aliases: ["Hubli"] }),
  city("Dharwad", "Karnataka", "karnataka-high-court"),
  city("Hyderabad", "Telangana", "telangana-high-court"),
  city("Warangal", "Telangana", "telangana-high-court"),
  city("Chennai", "Tamil Nadu", "madras-high-court", { aliases: ["Madras"] }),
  city("Madurai", "Tamil Nadu", "madras-high-court"),
  city("Coimbatore", "Tamil Nadu", "madras-high-court"),
  city("Tiruchirappalli", "Tamil Nadu", "madras-high-court", { aliases: ["Trichy"] }),
  city("Kochi", "Kerala", "kerala-high-court", { aliases: ["Cochin"] }),
  city("Kozhikode", "Kerala", "kerala-high-court", { aliases: ["Calicut"] }),
  city("Thiruvananthapuram", "Kerala", "kerala-high-court", { aliases: ["Trivandrum"] }),
  city("Kolkata", "West Bengal", "calcutta-high-court", { aliases: ["Calcutta"] }),
  city("Cuttack", "Odisha", "orissa-high-court"),
  city("Bhubaneswar", "Odisha", "orissa-high-court"),
  city("Guwahati", "Assam", "gauhati-high-court"),
  city("Ahmedabad", "Gujarat", "gujarat-high-court"),
  city("Gandhinagar", "Gujarat", "gujarat-high-court"),
  city("Surat", "Gujarat", "gujarat-high-court"),
  city("Vadodara", "Gujarat", "gujarat-high-court", { aliases: ["Baroda"] }),
  city("Rajkot", "Gujarat", "gujarat-high-court"),
  city("Jaipur", "Rajasthan", "rajasthan-high-court"),
  city("Jodhpur", "Rajasthan", "rajasthan-high-court"),
  city("Udaipur", "Rajasthan", "rajasthan-high-court"),
  city("Lucknow", "Uttar Pradesh", "allahabad-high-court"),
  city("Kanpur", "Uttar Pradesh", "allahabad-high-court"),
  city("Prayagraj", "Uttar Pradesh", "allahabad-high-court", { aliases: ["Allahabad"] }),
  city("Varanasi", "Uttar Pradesh", "allahabad-high-court"),
  city("Agra", "Uttar Pradesh", "allahabad-high-court"),
  city("Meerut", "Uttar Pradesh", "allahabad-high-court"),
  city("Bareilly", "Uttar Pradesh", "allahabad-high-court"),
  city("Gorakhpur", "Uttar Pradesh", "allahabad-high-court"),
  city("Patna", "Bihar", "patna-high-court"),
  city("Gaya", "Bihar", "patna-high-court"),
  city("Muzaffarpur", "Bihar", "patna-high-court"),
  city("Ranchi", "Jharkhand", "jharkhand-high-court"),
  city("Jamshedpur", "Jharkhand", "jharkhand-high-court"),
  city("Dhanbad", "Jharkhand", "jharkhand-high-court"),
  city("Raipur", "Chhattisgarh", "chhattisgarh-high-court"),
  city("Bilaspur", "Chhattisgarh", "chhattisgarh-high-court"),
  city("Indore", "Madhya Pradesh", "madhya-pradesh-high-court"),
  city("Bhopal", "Madhya Pradesh", "madhya-pradesh-high-court"),
  city("Jabalpur", "Madhya Pradesh", "madhya-pradesh-high-court"),
  city("Gwalior", "Madhya Pradesh", "madhya-pradesh-high-court"),
  city("Chandigarh", "Chandigarh", "punjab-and-haryana-high-court"),
  city("Ludhiana", "Punjab", "punjab-and-haryana-high-court"),
  city("Jalandhar", "Punjab", "punjab-and-haryana-high-court"),
  city("Amritsar", "Punjab", "punjab-and-haryana-high-court"),
  city("Shimla", "Himachal Pradesh", "himachal-pradesh-high-court"),
  city("Jammu", "Jammu and Kashmir", "jammu-and-kashmir-and-ladakh-high-court"),
  city("Srinagar", "Jammu and Kashmir", "jammu-and-kashmir-and-ladakh-high-court"),
  city("Dehradun", "Uttarakhand", "uttarakhand-high-court"),
  city("Nainital", "Uttarakhand", "uttarakhand-high-court"),
  city("Haridwar", "Uttarakhand", "uttarakhand-high-court"),
  city("Roorkee", "Uttarakhand", "uttarakhand-high-court"),
  city("Panaji", "Goa", "bombay-high-court", { aliases: ["Panjim"], seatLocation: "Goa" }),
  city("Imphal", "Manipur", "manipur-high-court"),
  city("Shillong", "Meghalaya", "meghalaya-high-court"),
  city("Aizawl", "Mizoram", "gauhati-high-court"),
  city("Kohima", "Nagaland", "gauhati-high-court"),
  city("Itanagar", "Arunachal Pradesh", "gauhati-high-court"),
  city("Gangtok", "Sikkim", "sikkim-high-court"),
  city("Agartala", "Tripura", "tripura-high-court"),
  city("Port Blair", "Andaman and Nicobar Islands", "calcutta-high-court", { aliases: ["Sri Vijaya Puram"] }),
  city("Jalpaiguri", "West Bengal", "calcutta-high-court"),
];

/** Exact Delhi NCR keywords from the request (section 1), in request order. */
export const DELHI_NCR_KEYWORDS: readonly { keyword: string; city: string }[] = [
  { keyword: "Legal Software in Delhi", city: "Delhi" },
  { keyword: "Law Firm Management Software in Delhi", city: "Delhi" },
  { keyword: "Case Management Software for Law Firms in Delhi", city: "Delhi" },
  { keyword: "Legal Software in New Delhi", city: "New Delhi" },
  { keyword: "Legal Software in Noida", city: "Noida" },
  { keyword: "Law Firm Management Software in Noida", city: "Noida" },
  { keyword: "Case Management Software for Law Firms in Noida", city: "Noida" },
  { keyword: "Legal Software in Greater Noida", city: "Greater Noida" },
  { keyword: "Legal Software in Ghaziabad", city: "Ghaziabad" },
  { keyword: "Legal Software in Gurugram", city: "Gurugram" },
  { keyword: "Legal Software in Gurgaon", city: "Gurgaon" },
  { keyword: "Law Firm Management Software in Gurugram", city: "Gurugram" },
  { keyword: "Corporate Legal Management Software in Gurugram", city: "Gurugram" },
  { keyword: "Legal Software in Faridabad", city: "Faridabad" },
];

/** India-wide keywords (section 4) mapped to existing canonical pages. */
export const INDIA_WIDE_KEYWORDS: readonly {
  keyword: string;
  assignedPage: string;
  supportingPage: string;
  intent: string;
  note: string;
}[] = [
  { keyword: "Indian Legal Operating System", assignedPage: "/", supportingPage: "/guide", intent: "Category and brand", note: "Home title and hero already describe the matter-native legal operating system." },
  { keyword: "Legal Management Software India", assignedPage: "/", supportingPage: "/law-firms", intent: "Broad category", note: "Broad term; the home page introduces every persona and module." },
  { keyword: "Best Legal Software in India", assignedPage: "/resources/legal-matter-management-india", supportingPage: "/pricing", intent: "Evaluation and comparison", note: "Answered with an evaluation checklist; no superlative claim is made." },
  { keyword: "Legal Case Management Software India", assignedPage: "/resources/legal-matter-management-india", supportingPage: "/law-firms", intent: "Evaluation and comparison", note: "Checklist explains case identity, hearing provenance and review." },
  { keyword: "Law Firm Management Software India", assignedPage: "/law-firms", supportingPage: "/pricing", intent: "Law-firm buyer", note: "Law-firm persona page." },
  { keyword: "Legal Practice Management Software India", assignedPage: "/law-firms", supportingPage: "/solo-lawyers", intent: "Law-firm and solo buyer", note: "Solo advocates are served by the solo-lawyer page." },
  { keyword: "Matter Management Software for Law Firms", assignedPage: "/law-firms", supportingPage: "/resources/legal-matter-management-india", intent: "Law-firm buyer", note: "Matches the law-firm page title." },
  { keyword: "AI Legal Software India", assignedPage: "/", supportingPage: "/resources/source-grounded-legal-recommendations", intent: "Category: AI-assisted legal work", note: "Home describes citation-grounded, review-first AI; the recommendations article explains the review limits." },
  { keyword: "Legal Operations Software India", assignedPage: "/general-counsels", supportingPage: "/pricing", intent: "In-house legal buyer", note: "Matches the general-counsel page title." },
  { keyword: "Legal Workflow Management Software India", assignedPage: "/", supportingPage: "/guide", intent: "Broad category", note: "Workflow overview on home; step-by-step workflows in the guide." },
];

export const CITY_KEYWORD_PATTERNS = [
  { pattern: "Legal Software in {location}", intent: "Local: legal software for advocates and firms", supportingPage: "/law-firms" },
  { pattern: "Law Firm Management Software in {location}", intent: "Local: law-firm practice management", supportingPage: "/law-firms" },
  { pattern: "Case Management Software for Law Firms in {location}", intent: "Local: law-firm case management", supportingPage: "/resources/legal-matter-management-india" },
  { pattern: "Corporate Legal Management Software in {location}", intent: "Local: in-house legal operations", supportingPage: "/general-counsels" },
] as const;

export const HIGH_COURT_KEYWORD_PATTERNS = [
  { pattern: "Legal Software for Lawyers near {high_court}", intent: "Court proximity: litigation lawyers", supportingPage: "/law-firms" },
  { pattern: "Legal Case Management Software near {high_court}", intent: "Court proximity: case management", supportingPage: "/resources/legal-matter-management-india" },
  { pattern: "Law Firm Management Software near {high_court}", intent: "Court proximity: law-firm practice management", supportingPage: "/law-firms" },
] as const;

export const HIGH_COURT_SEAT_KEYWORD_PATTERN = {
  pattern: "Legal Software for Advocates in {seat}",
  intent: "Court seat: advocates practising at this seat or bench",
  supportingPage: "/solo-lawyers",
} as const;

/** Government HRA "X" class cities: an objective proxy for the largest commercial markets. */
export const MAJOR_COMMERCIAL_MARKETS: readonly string[] = [
  "Delhi", "New Delhi", "Mumbai", "Kolkata", "Chennai", "Bengaluru", "Hyderabad", "Ahmedabad", "Pune",
];

export type KeywordGroup = "delhi-ncr" | "city" | "high-court" | "high-court-seat" | "india-wide";
export type KeywordPriority = "P1" | "P2" | "P3";

export type LocationKeywordRow = {
  keyword: string;
  group: KeywordGroup;
  pattern: string;
  location: string;
  stateOrUt: string;
  highCourt: string;
  assignedPage: string;
  supportingPage: string;
  intent: string;
  priority: KeywordPriority;
  note: string;
};

export function highCourtById(id: string): HighCourt {
  const court = HIGH_COURTS.find((candidate) => candidate.id === id);
  if (!court) throw new Error(`Unknown High Court id: ${id}`);
  return court;
}

export function highCourtAnchorPath(id: string): string {
  return `${HIGH_COURT_RESOURCE_PATH}#${highCourtById(id).id}`;
}

/** The seat or bench of the city's High Court located in that city, if any. */
export function seatInCity(listed: ListedCity): HighCourtLocation | undefined {
  const court = highCourtById(listed.highCourtId);
  const name = listed.seatLocation ?? listed.name;
  return court.locations.find((location) => location.name === name);
}

export const LOCATION_KIND_LABEL: Record<HighCourtLocationKind, string> = {
  "principal-seat": "principal seat",
  seat: "seat",
  bench: "bench",
  "circuit-bench": "circuit bench",
};

function aliasNote(listed: ListedCity): string {
  if (listed.aliases.length === 0) return "";
  return `Also written ${listed.aliases.join(", ")}; one directory entry serves every spelling, no separate page.`;
}

function priorityFor(location: string, court: HighCourt, isSeat: boolean, courtLevel: boolean): KeywordPriority {
  if (MAJOR_COMMERCIAL_MARKETS.includes(location)) return "P1";
  if (courtLevel && court.courtSync) return "P1";
  if (court.courtSync || isSeat || courtLevel) return "P2";
  return "P3";
}

const fill = (pattern: string, token: string, value: string) => pattern.replace(token, value);

export function buildLocationKeywordRows(): LocationKeywordRow[] {
  const rows: LocationKeywordRow[] = [];

  for (const item of DELHI_NCR_KEYWORDS) {
    const listed = DELHI_NCR_CITIES.find(
      (candidate) => candidate.name === item.city || candidate.aliases.includes(item.city),
    );
    if (!listed) throw new Error(`Delhi NCR keyword without a listed city: ${item.keyword}`);
    const court = highCourtById(listed.highCourtId);
    const isCorporate = item.keyword.startsWith("Corporate Legal Management Software");
    const isVariant = listed.name !== item.city;
    rows.push({
      keyword: item.keyword,
      group: "delhi-ncr",
      pattern: item.keyword.replace(item.city, "{location}"),
      location: item.city,
      stateOrUt: listed.stateOrUt,
      highCourt: court.name,
      assignedPage: `${HIGH_COURT_RESOURCE_PATH}#${DELHI_NCR_ANCHOR}`,
      supportingPage: isCorporate ? "/general-counsels" : "/law-firms",
      intent: isCorporate ? "Local: in-house legal operations" : "Local: Delhi NCR legal software",
      priority: "P1",
      note: isVariant
        ? `Spelling variant of ${listed.name}; same section, no separate page.`
        : aliasNote(listed),
    });
  }

  for (const listed of LISTED_CITIES) {
    const court = highCourtById(listed.highCourtId);
    const seat = seatInCity(listed);
    for (const template of CITY_KEYWORD_PATTERNS) {
      rows.push({
        keyword: fill(template.pattern, "{location}", listed.name),
        group: "city",
        pattern: template.pattern,
        location: listed.name,
        stateOrUt: listed.stateOrUt,
        highCourt: court.name,
        assignedPage: highCourtAnchorPath(court.id),
        supportingPage: template.supportingPage,
        intent: template.intent,
        priority: priorityFor(listed.name, court, Boolean(seat), false),
        note: aliasNote(listed),
      });
    }
  }

  for (const court of HIGH_COURTS) {
    for (const template of HIGH_COURT_KEYWORD_PATTERNS) {
      rows.push({
        keyword: fill(template.pattern, "{high_court}", court.name),
        group: "high-court",
        pattern: template.pattern,
        location: court.name,
        stateOrUt: court.jurisdiction.join("; "),
        highCourt: court.name,
        assignedPage: highCourtAnchorPath(court.id),
        supportingPage: template.supportingPage,
        intent: template.intent,
        priority: priorityFor(court.name, court, true, true),
        note: "",
      });
    }
    for (const location of court.locations) {
      rows.push({
        keyword: fill(HIGH_COURT_SEAT_KEYWORD_PATTERN.pattern, "{seat}", location.name),
        group: "high-court-seat",
        pattern: HIGH_COURT_SEAT_KEYWORD_PATTERN.pattern,
        location: location.name,
        stateOrUt: court.jurisdiction.join("; "),
        highCourt: court.name,
        assignedPage: highCourtAnchorPath(court.id),
        supportingPage: HIGH_COURT_SEAT_KEYWORD_PATTERN.supportingPage,
        intent: HIGH_COURT_SEAT_KEYWORD_PATTERN.intent,
        priority: priorityFor(location.name, court, true, false),
        note: `${court.name} ${LOCATION_KIND_LABEL[location.kind]}.`,
      });
    }
  }

  for (const item of INDIA_WIDE_KEYWORDS) {
    rows.push({
      keyword: item.keyword,
      group: "india-wide",
      pattern: item.keyword,
      location: "India",
      stateOrUt: "",
      highCourt: "",
      assignedPage: item.assignedPage,
      supportingPage: item.supportingPage,
      intent: item.intent,
      priority: "P1",
      note: item.note,
    });
  }

  return rows;
}

const CSV_COLUMNS: readonly (keyof LocationKeywordRow)[] = [
  "keyword", "group", "pattern", "location", "stateOrUt", "highCourt",
  "assignedPage", "supportingPage", "intent", "priority", "note",
];

const CSV_HEADER = [
  "keyword", "group", "pattern", "location", "state_or_ut", "high_court",
  "assigned_page", "supporting_page", "intent", "priority", "note",
];

function csvField(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function toKeywordCsv(rows: readonly LocationKeywordRow[]): string {
  const lines = [CSV_HEADER.join(",")];
  for (const row of rows) lines.push(CSV_COLUMNS.map((column) => csvField(row[column])).join(","));
  return `${lines.join("\n")}\n`;
}
