/**
 * Row 1 (Aishwarya, nova-legal, 3 Dec 2026): "User Must Scroll Through the
 * Entire Conversation to Reach the Question Input Field" (Ask Workspace).
 * Expected: "The question input field should remain fixed or sticky at the
 * bottom of the conversation panel and should always be easily accessible while
 * viewing previous messages. When an existing conversation is reopened, the
 * application should automatically position the conversation at the latest
 * message ... The conversation history should remain accessible through
 * independent scrolling."
 *
 * Journey (local and production as the test-legal tester; production answers
 * with the no-paid offline model; desktop and phone): a clock-stamped QA matter
 * is created through the UI, a conversation scoped to it is started and asked
 * six questions (twelve messages, taller than the window), the tester leaves for
 * the Matters page and reopens the conversation from Recent conversations. The
 * whole question box must be inside the window with the latest answer directly
 * above it; after scrolling up to the first message the box is still inside
 * the window; a seventh question asked from there lands in view. The
 * conversation is deleted through its confirmation and the QA matter disposed.
 */
import { expect, test, type APIRequestContext, type Locator, type Page, type TestInfo } from "@playwright/test";

import { createQaMatterThroughUi, disposeQaMatterThroughUi, ensureAssistantEnabled } from "./support/ram-2026-12-02";
import { expectNoPageOverflow, json, markPositive, prepareTester, type TesterRuntime } from "./support/ram-bugs4";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 393, height: 851 };
const QUESTIONS = [
  "What is this matter called?",
  "Who is the client on this matter?",
  "Who is the opposing party?",
  "What is the practice area of this matter?",
  "What is the matter code?",
  "What is the status of this matter?",
];

async function ask(page: Page, sessionId: string, question: string) {
  await page.getByRole("textbox", { name: "Ask this workspace", exact: true }).fill(question);
  const answering = page.waitForResponse(r => r.request().method() === "POST"
    && new URL(r.url()).pathname === `/api/workspace-assistant/sessions/${sessionId}/ask`, { timeout: 120_000 });
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  const answer = await json<{ assistant_turn: { id: string } }>(await answering, "Ask the question");
  return answer.assistant_turn.id;
}

/** The whole element lies inside the window. */
async function insideWindow(page: Page, locator: Locator, what: string) {
  const box = await locator.boundingBox();
  const viewport = page.viewportSize()!;
  expect(box, `${what} is rendered`).not.toBeNull();
  expect(box!.y, `${what} top is inside the window`).toBeGreaterThanOrEqual(-1);
  expect(box!.y + box!.height, `${what} bottom is inside the window`).toBeLessThanOrEqual(viewport.height + 1);
  return box!;
}

async function journey(page: Page, request: APIRequestContext, baseURL: string | undefined, info: TestInfo,
  viewport: { width: number; height: number }) {
  const rt: TesterRuntime = await prepareTester(page, request, baseURL, viewport);
  await ensureAssistantEnabled(request, rt);
  const matter = await createQaMatterThroughUi(page, rt, "Row1 QA assistant composer matter", "QA-R1");
  let sessionId: string | null = null;
  try {
    await page.goto(`${rt.web.origin}/app/assistant`);
    await expect(page.getByRole("heading", { name: "Ask this Workspace", exact: true })).toBeVisible();
    await page.getByRole("textbox", { name: "Find workspace records", exact: true }).fill(matter.code);
    await page.getByRole("button", { name: "Find permitted records", exact: true }).click();
    await page.getByRole("button", { name: `Add ${matter.title}`, exact: true }).click();
    const starting = page.waitForResponse(r => r.request().method() === "POST"
      && new URL(r.url()).pathname === "/api/workspace-assistant/sessions");
    await page.getByRole("button", { name: "Start conversation", exact: true }).click();
    const conversation = await json<{ id: string; title: string }>(await starting, "Start the conversation", 201);
    sessionId = conversation.id;
    for (const question of QUESTIONS) await ask(page, conversation.id, question);

    // Leave, come back, reopen the conversation from Recent conversations.
    await page.goto(`${rt.web.origin}/app/matters`);
    await page.goto(`${rt.web.origin}/app/assistant`);
    const recent = page.getByTestId("assistant-recent-conversations");
    const reopened = page.waitForResponse(r => new URL(r.url()).pathname === `/api/workspace-assistant/sessions/${conversation.id}/turns`);
    await recent.getByRole("button", { name: conversation.title, exact: false }).first().click();
    expect((await reopened).status()).toBe(200);
    const turns = page.getByTestId("assistant-turns").locator("article[data-turn-id]");
    await expect(turns).toHaveCount(QUESTIONS.length * 2);
    // Desktop (xl, 1280px and wider): the history scrolls in its own panel.
    // Phones: one page scroll with the question box pinned to the window.
    const desktop = viewport.width >= 1280;
    const history = page.getByTestId("assistant-turns");
    if (desktop) {
      const panel = await history.evaluate(node => ({ scroll: node.scrollHeight, client: node.clientHeight }));
      expect(panel.scroll, "The history is taller than its own panel").toBeGreaterThan(panel.client + 200);
    } else {
      const scrollHeight = await page.evaluate(() => document.documentElement.scrollHeight);
      expect(scrollHeight, "The conversation is taller than the window").toBeGreaterThan(viewport.height + 200);
    }

    // Reopened at the latest message, with the whole question box in view.
    const composer = page.getByTestId("assistant-composer");
    const box = page.getByRole("textbox", { name: "Ask this workspace", exact: true });
    await expect(async () => {
      await insideWindow(page, composer, "The question box (reopened)");
    }).toPass({ timeout: 10_000 });
    const composerBox = await insideWindow(page, composer, "The question box (reopened)");
    const latest = await turns.last().boundingBox();
    expect(latest!.y + latest!.height, "The latest message ends above the question box").toBeLessThanOrEqual(composerBox.y + 2);
    expect(latest!.y + latest!.height, "The latest message is on screen").toBeGreaterThan(0);
    await insideWindow(page, page.getByRole("button", { name: "Ask", exact: true }), "The Ask button");

    // Scroll back to the first message: the box stays in view.
    const pageScrollBefore = await page.evaluate(() => window.scrollY);
    if (desktop) {
      // Independent scrolling: the history panel scrolls, the page does not.
      await history.evaluate(node => { node.scrollTop = 0; });
      await expect.poll(() => history.evaluate(node => node.scrollTop)).toBe(0);
      expect(await page.evaluate(() => window.scrollY), "Reading history does not scroll the page").toBe(pageScrollBefore);
    } else {
      await turns.first().evaluate(node => node.scrollIntoView({ block: "start" }));
    }
    const first = await turns.first().boundingBox();
    expect(first!.y, "The first message is on screen").toBeLessThan(viewport.height);
    expect(first!.y + first!.height, "The first message is on screen").toBeGreaterThan(0);
    await insideWindow(page, composer, "The question box (reading the first message)");
    await expect(box).toBeEditable();

    // Ask from there without scrolling; the new answer lands in view.
    const seventh = await ask(page, conversation.id, "Summarise this matter in one line.");
    const answer = page.locator(`[data-turn-id="${seventh}"]`);
    await expect(answer).toBeVisible();
    await expect(async () => {
      const answerBox = (await answer.boundingBox())!;
      const after = await insideWindow(page, composer, "The question box (after asking)");
      expect(answerBox.y + answerBox.height).toBeLessThanOrEqual(after.y + 2);
      expect(answerBox.y + answerBox.height).toBeGreaterThan(0);
    }).toPass({ timeout: 10_000 });
    await expectNoPageOverflow(page);
    await markPositive(info, "row1-composer-reachable", { viewport: viewport.width, turns: QUESTIONS.length * 2 + 2 });

    // Clean up through the confirmation dialog.
    await page.getByRole("button", { name: "Delete conversation" }).click();
    const confirm = page.getByTestId("assistant-delete-dialog");
    const deleted = page.waitForResponse(r => r.request().method() === "DELETE"
      && new URL(r.url()).pathname === `/api/workspace-assistant/sessions/${conversation.id}`);
    await confirm.getByRole("button", { name: "Delete conversation" }).click();
    expect((await deleted).status()).toBe(204);
    sessionId = null;
  } finally {
    if (sessionId) {
      await request.delete(`${rt.api.origin}/api/workspace-assistant/sessions/${sessionId}`, { headers: rt.headers });
    }
    await disposeQaMatterThroughUi(page, rt, matter.id, "Row 1 assistant journey complete; retiring the synthetic QA matter.");
    await rt.release();
  }
}

test("row 1: reopened conversation shows the latest message and a reachable question box", async (
  { page, request, baseURL }, info,
) => {
  test.setTimeout(600_000);
  await journey(page, request, baseURL, info, DESKTOP);
});

test("row 1 [mobile]: reopened conversation shows the latest message and a reachable question box on a phone", async (
  { page, request, baseURL }, info,
) => {
  test.setTimeout(600_000);
  await journey(page, request, baseURL, info, MOBILE);
});
