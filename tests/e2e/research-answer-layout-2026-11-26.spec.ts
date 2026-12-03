/**
 * Research answer layout, two tester rows on the same surface:
 *
 * - BUG-001 (Ram, 2026-11-26): the answer page showed the content on the left
 *   with unused space on the right and uneven spacing between parts.
 * - BUG-002 (Ram, 2026-12-02): the fix for that row centred the answer in a
 *   70ch column, which left wide empty margins on BOTH sides while the question
 *   card above it used the full width ("too narrow, needs more width").
 *
 * The contract the tester actually asked for (superseding the centred 70ch
 * column of 2026-11-26): the answer uses the available width and stays
 * aligned. Its column shares the question card's and the page header's two
 * edges; on wide screens (>= 1280px) the authorities sit in a rail beside the
 * short answer and detailed research, so the width is used while prose keeps a
 * readable line length; below that the parts stack in reading order. Every
 * block shares its column's edges, spacing is uniform, headings step down and
 * nothing scrolls sideways, at 1280/1366/1440/1920, at 1440 under 80-150%
 * browser zoom, and at 375 on a phone.
 *
 * Production runs as the test-legal tester with the no-paid marker, so the
 * model call is the deterministic offline provider. Local runs seed the
 * Section 138 sources into the fresh e2e database first, because retrieval
 * needs an indexed statute and judgment to answer at all.
 */
import { expect, test, type Page } from "@playwright/test";

import { prepareTester, type TesterRuntime } from "./support/ram-bugs4";
import { seedLocalResearchSources } from "./support/research-local-sources";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });

const QUESTION =
  "A cheque of Rs 5 lakh was dishonoured due to insufficient funds. What are the legal requirements, "
  + "notice period and procedure for filing a case under Section 138 of the Negotiable Instruments Act, 1881?";

// Browser zoom is emulated as the CSS viewport the zoomed window would have:
// a 1440px window at 125% lays out a 1152px viewport.
const DESKTOP_WIDTHS: { label: string; width: number }[] = [
  { label: "1280px", width: 1280 },
  { label: "1366px", width: 1366 },
  { label: "1440px", width: 1440 },
  { label: "1920px", width: 1920 },
  ...[0.8, 0.9, 1.1, 1.25, 1.5].map((zoom) => ({
    label: `1440px at ${Math.round(zoom * 100)}%`, width: Math.round(1440 / zoom),
  })),
];

/** Ask the benchmark question through the UI and open the answer's permanent page. */
async function answerThroughTheUi(page: Page, runtime: TesterRuntime, phone = false): Promise<string> {
  if (runtime.local) await seedLocalResearchSources();
  await page.goto(`${runtime.web.origin}/app/research?tab=answer`);
  await expect(page.getByTestId("research-tool-answer")).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("Legal question").fill(QUESTION);
  await page.getByRole("button", { name: "Get research answer" }).click();
  const answer = page.getByTestId("research-answer");
  const unavailable = page.getByTestId("research-answer-unavailable");
  await expect(answer.or(unavailable)).toBeVisible({ timeout: 180_000 });
  await expect(unavailable, "the benchmark must be answered from indexed sources").toHaveCount(0);
  await expectAnswerLayout(page, "/app/research", { phone });
  // On /app/research the answer is a document below the question card, not a card inside it.
  await expect.soft(page.getByTestId("research-answer-panel").getByTestId("research-answer")).toHaveCount(0);

  const permalink = page.getByTestId("research-answer-actions").getByRole("link", { name: "Permanent link" });
  const href = await permalink.getAttribute("href");
  expect(href).toMatch(/^\/app\/research\/answers\/[^/]+$/);
  await permalink.click();
  await expect(page).toHaveURL(new RegExp(`${href!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
  await expect(page.getByTestId("research-answer")).toBeVisible();
  return href!;
}

type Box = { name: string; left: number; right: number; top: number; bottom: number };
type Layout = {
  columnTestId: string | null;
  viewport: number;
  scrollWidth: number;
  mainContent: { left: number; right: number };
  column: Box;
  card: Box | null;
  answerMain: Box;
  rail: Box;
  proseWidth: number;
  columnBlocks: Box[];
  mainBlocks: Box[];
  railBlocks: Box[];
  groups: { name: string; gaps: number[] }[];
  headingSizes: { part: number[]; subSection: number[]; authority: number[] };
  timelineRows: { cells: { top: number; bottom: number }[] }[];
};

// gap-8 between parts, in CSS pixels.
const PART_GAP = 32;
// Wide screens put the authorities beside the prose (Tailwind `xl`).
const RAIL_BREAKPOINT = 1280;

async function measure(page: Page): Promise<Layout> {
  return page.evaluate(() => {
    const box = (name: string, element: Element) => {
      const rect = element.getBoundingClientRect();
      return { name, left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    };
    const one = (selector: string, root: ParentNode = document) => {
      const found = root.querySelector(selector);
      if (!found) throw new Error(`Missing ${selector}`);
      return found;
    };
    const label = (element: Element) => element.getAttribute("data-testid")
      ?? `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}`;
    const children = (element: Element) => [...element.children].filter((child) => child.getBoundingClientRect().height > 0);
    const gaps = (element: Element) => {
      const kids = children(element).map((child) => child.getBoundingClientRect());
      return kids.slice(1).map((rect, index) => rect.top - kids[index].bottom);
    };
    const main = one("main#main");
    const style = getComputedStyle(main);
    const mainBox = box("main", main);
    // The column is whatever directly holds the answer document, so the
    // geometry (not a test id) decides whether the page is laid out right.
    const article = one('[data-testid="research-answer"]');
    const column = article.parentElement!;
    const card = document.querySelector('[data-testid="research-answer-panel"]');
    const answerMain = one('[data-testid="research-answer-main"]', article);
    const rail = one('[data-testid="research-authorities"]', article);
    const parts = ["research-short-answer", "research-detailed"].map((id) => one(`[data-testid="${id}"]`, answerMain));
    const subSections = [...answerMain.querySelectorAll('[data-testid^="research-section-"]')];
    const cards = [...rail.querySelectorAll('[data-testid="research-authority-card"]')];
    const prose = answerMain.querySelector('[data-testid="research-detailed"] p') ?? answerMain.querySelector("p");
    const size = (element: Element) => parseFloat(getComputedStyle(element).fontSize);
    return {
      columnTestId: column.getAttribute("data-testid"),
      viewport: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      mainContent: {
        left: mainBox.left + parseFloat(style.paddingLeft),
        right: mainBox.right - parseFloat(style.paddingRight),
      },
      column: box("column", column),
      card: card ? box("question-card", card) : null,
      answerMain: box("research-answer-main", answerMain),
      rail: box("research-authorities", rail),
      proseWidth: prose ? prose.getBoundingClientRect().width : 0,
      columnBlocks: children(column).map((element, index) => box(`${index}:${label(element)}`, element)),
      mainBlocks: [
        ...children(answerMain),
        ...parts.flatMap(children),
        ...subSections.flatMap(children),
      ].map((element, index) => box(`${index}:${label(element)}`, element)),
      railBlocks: [...children(rail), ...cards].map((element, index) => box(`${index}:${label(element)}`, element)),
      groups: [
        { name: "column", gaps: gaps(column) },
        { name: "research-answer-main", gaps: gaps(answerMain) },
        ...parts.map((part) => ({ name: label(part), gaps: gaps(part) })),
        ...subSections.map((section) => ({ name: label(section), gaps: gaps(section) })),
        { name: "research-authorities", gaps: gaps(rail) },
      ],
      headingSizes: {
        part: [...parts, rail].map((part) => size(one("h3", part))),
        subSection: subSections.map((section) => size(one("h4", section))),
        authority: cards.map((authorityCard) => size(one("h4", authorityCard))),
      },
      timelineRows: [...article.querySelectorAll('[data-testid="research-timeline"] [role="row"]')]
        .filter((row) => row.getBoundingClientRect().height > 0 && row.querySelector('[role="cell"]'))
        .map((row) => ({ cells: [...row.querySelectorAll('[role="cell"]')].map((cell) => {
          const rect = cell.getBoundingClientRect();
          return { top: rect.top, bottom: rect.bottom };
        }) })),
    };
  });
}

function offEdges(blocks: Box[], edges: { left: number; right: number }): string[] {
  return blocks
    .filter((block) => Math.abs(block.left - edges.left) > 1 || Math.abs(block.right - edges.right) > 1)
    .map((block) => `${block.name} [${block.left.toFixed(1)}, ${block.right.toFixed(1)}]`);
}

/** Soft assertions: one run reports every geometric defect, and any of them fails the test. */
async function expectAnswerLayout(page: Page, at: string, options: { phone?: boolean } = {}) {
  await expect(page.getByTestId("research-answer")).toBeVisible();
  const layout = await measure(page);
  const detail = `${at} (viewport ${layout.viewport}px)`;

  // BUG-002: the answer uses the available width. Its column is exactly
  // <main>'s content box: no centred cap, no empty margins on either side.
  expect.soft(Math.abs(layout.column.left - layout.mainContent.left), `${detail}: column starts at main's content edge`).toBeLessThanOrEqual(1);
  expect.soft(Math.abs(layout.column.right - layout.mainContent.right), `${detail}: column ends at main's content edge`).toBeLessThanOrEqual(1);
  // ...and stays aligned with the question card above it (on /app/research).
  if (layout.card) {
    expect.soft(Math.abs(layout.card.left - layout.column.left), `${detail}: answer and question card share the left edge`).toBeLessThanOrEqual(1);
    expect.soft(Math.abs(layout.card.right - layout.column.right), `${detail}: answer and question card share the right edge`).toBeLessThanOrEqual(1);
  }

  // Everything held by the column (header, document, actions) shares its edges.
  const offColumn = offEdges(layout.columnBlocks, layout.column);
  expect.soft(offColumn, `${detail}: blocks off the column edges`).toEqual([]);
  for (const required of ["research-answer", "research-answer-actions"]) {
    expect.soft(layout.columnBlocks.some((block) => block.name.endsWith(`:${required}`)), `${detail}: measured ${required}`).toBe(true);
  }

  const { answerMain, rail } = layout;
  if (layout.viewport >= RAIL_BREAKPOINT) {
    // Wide: prose on the left, authorities rail on the right, top-aligned.
    expect.soft(Math.abs(answerMain.left - layout.column.left), `${detail}: prose starts at the column edge`).toBeLessThanOrEqual(1);
    expect.soft(Math.abs(rail.right - layout.column.right), `${detail}: rail ends at the column edge`).toBeLessThanOrEqual(1);
    expect.soft(Math.abs(rail.left - answerMain.right - PART_GAP), `${detail}: one part gap between prose and rail`).toBeLessThanOrEqual(1.5);
    expect.soft(Math.abs(rail.top - answerMain.top), `${detail}: prose and rail start together`).toBeLessThanOrEqual(2);
    expect.soft(rail.right - rail.left, `${detail}: rail is wide enough for authority cards`).toBeGreaterThanOrEqual(319);
    expect.soft(answerMain.right - answerMain.left, `${detail}: prose column keeps a usable width`).toBeGreaterThanOrEqual(560);
  } else {
    // Narrower: the parts stack in reading order and share the column edges.
    expect.soft(offEdges([answerMain, rail], layout.column), `${detail}: stacked parts share the column edges`).toEqual([]);
    expect.soft(Math.abs(rail.top - answerMain.bottom - PART_GAP), `${detail}: one part gap before the authorities`).toBeLessThanOrEqual(1.5);
  }
  // Prose never runs the full width of a very wide screen.
  expect.soft(layout.proseWidth, `${detail}: prose line length stays bounded`).toBeLessThanOrEqual(1100);

  // One left and one right edge for every block inside the prose column and the rail.
  expect.soft(offEdges(layout.mainBlocks, answerMain), `${detail}: blocks off the prose column edges`).toEqual([]);
  expect.soft(offEdges(layout.railBlocks, rail), `${detail}: blocks off the rail edges`).toEqual([]);
  for (const required of ["research-timeline", "research-law-checked"]) {
    expect.soft(layout.mainBlocks.some((block) => block.name.endsWith(`:${required}`)), `${detail}: measured ${required}`).toBe(true);
  }
  expect.soft(layout.railBlocks.some((block) => block.name.endsWith(":research-authority-card")), `${detail}: measured authority cards`).toBe(true);

  // Consistent spacing inside every part and every numbered sub-section.
  for (const group of layout.groups) {
    if (group.gaps.length < 2) continue;
    const spread = Math.max(...group.gaps) - Math.min(...group.gaps);
    expect.soft(spread, `${detail}: ${group.name} sibling gaps ${group.gaps.map((gap) => gap.toFixed(1)).join(", ")}`)
      .toBeLessThanOrEqual(1);
  }

  // Part headings > numbered sub-sections > authority titles.
  const { part, subSection, authority } = layout.headingSizes;
  expect.soft(subSection.length && authority.length, `${detail}: sub-sections and authorities rendered`).toBeTruthy();
  expect.soft(Math.min(...part), `${detail}: part headings outrank sub-sections`).toBeGreaterThan(Math.max(...subSection));
  expect.soft(Math.min(...subSection), `${detail}: sub-sections outrank authority titles`).toBeGreaterThan(Math.max(...authority));

  // The timeline stacks on a phone instead of squeezing three columns.
  if (options.phone) {
    expect.soft(layout.timelineRows.length, `${detail}: timeline rows rendered`).toBeGreaterThan(0);
    for (const row of layout.timelineRows) {
      for (let index = 1; index < row.cells.length; index += 1) {
        expect.soft(row.cells[index].top, `${detail}: timeline cells stack`).toBeGreaterThanOrEqual(row.cells[index - 1].bottom - 1);
      }
    }
  }

  expect.soft(layout.scrollWidth - layout.viewport, `${detail}: no horizontal page scroll`).toBeLessThanOrEqual(1);
  // The holder is the shared reading column primitive, not a one-off wrapper.
  expect.soft(layout.columnTestId, `${detail}: the answer sits in the shared reading column`).toBe("research-answer-column");
}

test("BUG-001/BUG-002 research answer uses the full width, aligned with the question card, with even spacing at 1280-1920px and 80-150% zoom", async ({ page, request, baseURL }) => {
  test.setTimeout(300_000);
  const runtime = await prepareTester(page, request, baseURL, { width: 1440, height: 900 });
  const href = await answerThroughTheUi(page, runtime);
  for (const { label, width } of DESKTOP_WIDTHS) {
    await test.step(label, async () => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${runtime.web.origin}${href}`);
      await expect(page.getByTestId("research-answer")).toBeVisible();
      await expectAnswerLayout(page, `${href} at ${label}`);
    });
  }
});

test("[mobile] BUG-001/BUG-002 research answer fills a 375px phone with shared edges, a stacked timeline and no sideways scroll", async ({ page, request, baseURL }) => {
  test.setTimeout(300_000);
  const runtime = await prepareTester(page, request, baseURL, { width: 375, height: 812 });
  const href = await answerThroughTheUi(page, runtime, true);
  await page.goto(`${runtime.web.origin}${href}`);
  await expect(page.getByTestId("research-answer")).toBeVisible();
  await expectAnswerLayout(page, `${href} at 375px`, { phone: true });
});
