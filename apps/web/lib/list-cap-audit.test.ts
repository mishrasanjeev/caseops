import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

// Bug-006 (Ask Workspace showed 8 conversations and hid the rest): a list must
// page to the end or state its cap. This audit walks the shipped web source and
// fails on any `.slice(0, <number or CONST>)` whose result is rendered with
// `.map(` / `.flatMap(` (directly, through a local variable, or as a JSX prop)
// unless the list goes through CappedList, which states "N of M" and reveals
// the rest, or the line is in the reviewed allowlist below with its reason.

const webRoot = path.resolve(__dirname, "..");

function shippedSource(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === ".next") return [];
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return shippedSource(full);
    return /\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

const sources = ["app", "components"]
  .flatMap((dir) => shippedSource(path.join(webRoot, dir)))
  .map((file) => ({
    file: path.relative(webRoot, file).split(path.sep).join("/"),
    text: readFileSync(file, "utf8"),
  }));

type Hit = { line: number; code: string };

const LIMIT = String.raw`(?:\d+|[A-Z][A-Z0-9_]*)`;
const SLICE = String.raw`\.slice\(\s*0\s*,\s*${LIMIT}\s*\)`;

function findListCaps(text: string): Hit[] {
  const lines = text.split(/\r?\n/);
  const hits = new Map<number, Hit>();
  const add = (index: number) => {
    const line = text.slice(0, index).split("\n").length;
    hits.set(line, { line, code: lines[line - 1].trim() });
  };
  const sliceIndex = (match: RegExpMatchArray) => match.index! + match[0].search(/\.slice\(/);
  // rows.slice(0, 8).map(...), including a chain split across lines.
  for (const match of text.matchAll(new RegExp(String.raw`${SLICE}\s*\)?\s*\.(?:map|flatMap)\(`, "g"))) {
    add(sliceIndex(match));
  }
  // const visible = rows.slice(0, 8); ... visible.map(...) or <List items={visible} />
  const assigned = new RegExp(
    String.raw`\b(?:const|let)\s+(\w+)\s*=\s*[^;]*?${SLICE}\s*(?:\?\?\s*\[\s*\])?\s*;`,
    "g",
  );
  for (const match of text.matchAll(assigned)) {
    // A React `key` is a string, never a rendered list.
    const used = new RegExp(
      String.raw`\b${match[1]}\s*\.(?:map|flatMap)\(|\s(?!key=)[A-Za-z][\w-]*=\{\s*${match[1]}\s*\}`,
    );
    if (used.test(text)) add(sliceIndex(match));
  }
  // <List items={rows.slice(0, 8)} />
  for (const match of text.matchAll(new RegExp(String.raw`=\{[^{};]*?${SLICE}\s*\}`, "g"))) {
    add(sliceIndex(match));
  }
  return [...hits.values()].sort((a, b) => a.line - b.line);
}

// Each entry names the exact trimmed source line and why the cap is acceptable.
const REVIEWED: Array<{ file: string; code: string; reason: string }> = [
  {
    file: "components/app/WorkspaceSearch.tsx",
    code: "const shownPages = pageMatches.slice(0, PER_GROUP);",
    reason: "Search results window: the group states 'First 5 of N shown' and typing more reaches every page.",
  },
  {
    file: "components/app/WorkspaceSearch.tsx",
    code: "const shownClients = clientMatches.slice(0, PER_GROUP);",
    reason: "Search results window: the group states 'First 5 of N shown' and typing more reaches every client.",
  },
  {
    file: "app/app/calendar/page.tsx",
    code: "const showCount = events.slice(0, 3);",
    reason: "Month cell summary: states +N more and the day dialog lists every event.",
  },
  {
    file: "app/app/calendar/page.tsx",
    code: "{DISPLAY_ORDER.filter((type) => (byType[type] ?? 0) > 0).slice(0, 4).map((type) => (",
    reason: "Decorative type dots beside the stated event total; screen readers get the per-type counts.",
  },
  {
    file: "app/app/calendar/YearView.tsx",
    code: "{types.slice(0, MAX_DOTS).map((type) => (",
    reason: "Decorative type dots beside the stated day total; the day opens its full event list.",
  },
  {
    file: "app/app/matters/page.tsx",
    code: "{tags.slice(0, 2).map((tag) => (",
    reason: "Table-cell chip summary: states +N; the row opens the Matter, whose Tags section lists every tag.",
  },
  {
    file: "app/app/matters/[id]/audit/page.tsx",
    code: ".slice(0, 4)",
    reason: "One-line truncated text preview of audit metadata, not a rendered list; the CSV export carries it all.",
  },
  {
    file: "app/app/matters/[id]/communications/ComposeEmailForm.tsx",
    code: "const customVariables = tokens.filter((v) => !known.has(v) && declared.has(v)).slice(0, 40);",
    reason: "Form inputs bounded by the API contract (EmailRenderRequest.variables max_length=40), not a display list.",
  },
  {
    file: "app/app/matters/[id]/page.tsx",
    code: "const activeTasks = openTasks.slice(0, 5);",
    reason: "Overview summary: states 'Showing N of M open tasks' and links to the Tasks tab.",
  },
  {
    file: "app/app/matters/[id]/page.tsx",
    code: "const latestDocuments = allDocuments.slice(0, 3);",
    reason: "Overview summary: states 'Showing N of M documents' and links to the Documents tab.",
  },
  {
    file: "app/app/matters/[id]/page.tsx",
    code: "const upcomingHearings = scheduledHearings.slice(0, 4);",
    reason: "Overview summary: states 'Showing N of M upcoming hearings' and links to the Hearings tab.",
  },
  {
    file: "app/app/drafting/page.tsx",
    code: "() => recentMatters.slice(0, RECENT_DRAFT_MATTER_CAP).map((m) => m.id),",
    reason:
      "Bounded fan-out query key for the recent-drafts summary card (never rendered directly; the card renders through CappedList and discloses when older matters are browsed in the full list below).",
  },
  {
    file: "app/app/platform-admin/forum-aliases/page.tsx",
    code: "const catalogOptions = catalogMatches.slice(0, FORUM_OPTION_CAP);",
    reason: "Search-bounded option window: states 'Showing N of M matching forums' and search reaches every forum.",
  },
];

const audit = (text: string) => findListCaps(text).map((hit) => hit.code);

describe("list cap audit", () => {
  it("flags a sliced list rendered directly, through a variable, or as a prop", () => {
    const probe = `
      export function Probe({ rows, notes, cases }) {
        const visible = rows.filter(Boolean).slice(0, 5);
        const runs = data?.runs.slice(0, 4) ?? [];
        const recent = data?.history.slice(0, 2) ?? [];
        return <>
          <History rows={recent} />
          {rows.slice(0, 8).map((row) => <p key={row}>{row}</p>)}
          {(notes.slice(0, LIMIT)).map((note) => <p key={note}>{note}</p>)}
          {[...a, ...b]
            .slice(0, 3)
            .map((item) => <p key={item}>{item}</p>)}
          {visible.map((row) => <p key={row}>{row}</p>)}
          {runs.flatMap((run) => [run])}
          <CaseList items={cases.slice(0, 6)} />
        </>;
      }`;
    expect(audit(probe)).toEqual([
      "const visible = rows.filter(Boolean).slice(0, 5);",
      "const runs = data?.runs.slice(0, 4) ?? [];",
      "const recent = data?.history.slice(0, 2) ?? [];",
      "{rows.slice(0, 8).map((row) => <p key={row}>{row}</p>)}",
      "{(notes.slice(0, LIMIT)).map((note) => <p key={note}>{note}</p>)}",
      ".slice(0, 3)",
      "<CaseList items={cases.slice(0, 6)} />",
    ]);
  });

  it("ignores string truncation, joined previews and CappedList", () => {
    const probe = `
      export function Probe({ rows, title }) {
        const short = title.slice(0, 80);
        const preview = rows.slice(0, 3).join(", ");
        const day = iso.slice(0, 10);
        return <>
          <section key={day} />
          <input onChange={(e) => setQuery(e.target.value.slice(0, MAX_CHARS))} />
          <CappedList items={rows} cap={8} noun="rows">
            {(visible) => visible.map((row) => <p key={row}>{row}</p>)}
          </CappedList>
        </>;
      }`;
    expect(audit(probe)).toEqual([]);
  });

  it("covers the shipped web source", () => {
    expect(sources.length).toBeGreaterThan(250);
    expect(sources.some((source) => source.file === "app/app/admin/billing/page.tsx")).toBe(true);
  });

  it("leaves no silently capped list outside CappedList and the reviewed allowlist", () => {
    const offenders = sources.flatMap((source) =>
      findListCaps(source.text)
        .filter((hit) => !REVIEWED.some((entry) => entry.file === source.file && entry.code === hit.code))
        .map((hit) => `${source.file}:${hit.line} ${hit.code}`),
    );
    expect(offenders).toEqual([]);
  });

  it("keeps every allowlist entry tied to a line that still exists", () => {
    const stale = REVIEWED.filter(
      (entry) =>
        !sources.some(
          (source) =>
            source.file === entry.file && findListCaps(source.text).some((hit) => hit.code === entry.code),
        ),
    ).map((entry) => `${entry.file} ${entry.code}`);
    expect(stale).toEqual([]);
    expect(REVIEWED.every((entry) => entry.reason.length > 20)).toBe(true);
  });
});
