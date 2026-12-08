/**
 * Bug-006 (Ram, test-legal, 2026-12-02): Ask Workspace "Delete Conversation and
 * Download actions are not working as expected. Recent conversations are
 * limited: only 8 chats show, others are hidden." Expected: delete removes the
 * conversation and resets the page, download gives a readable PDF or TXT file,
 * and every conversation is reachable.
 *
 * Journey (local and production, as the reporting tester): a clock-stamped QA
 * matter is created through the UI, a conversation scoped to it is started and
 * asked a question (production uses the no-paid offline model), the
 * conversation is downloaded as text and as PDF and both files are read, the
 * Recent conversations list is paged to the end and must hold exactly the
 * server's total, and the conversation is deleted through its confirmation:
 * it leaves the list, the page resets, and the API no longer serves it. The QA
 * matter is disposed. Locally 30 extra conversations make the list cross both
 * the old 8-row cap and the 25-row page.
 */
import { readFile } from "node:fs/promises";

import { expect, test, type APIRequestContext, type Page, type TestInfo } from "@playwright/test";

import { compact, pdfText, proveBillingPdf } from "./support/billing-pdf-proof";
import { createQaMatterThroughUi, disposeQaMatterThroughUi, ensureAssistantEnabled } from "./support/ram-2026-12-02";
import { json, markPositive, prepareTester, type TesterRuntime } from "./support/ram-bugs4";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

const DESKTOP = { width: 1440, height: 900 };
const QUESTION = "What is this matter called?";
const MIN_CONTRAST = 4.5;

type SessionPage = { items: { id: string; title: string }[]; total: number; has_more: boolean };

async function sessionTotal(request: APIRequestContext, rt: TesterRuntime): Promise<number> {
  const page = await json<SessionPage>(await request.get(`${rt.api.origin}/api/workspace-assistant/sessions`, {
    headers: rt.headers, params: { limit: "1" },
  }), "Read the conversation total (oracle)");
  return page.total;
}

async function startConversationThroughUi(page: Page, rt: TesterRuntime, matter: { code: string; title: string }) {
  await page.goto(`${rt.web.origin}/app/assistant`);
  await expect(page.getByRole("heading", { name: "Ask this Workspace", exact: true })).toBeVisible();
  await page.getByRole("textbox", { name: "Find workspace records", exact: true }).fill(matter.code);
  await page.getByRole("button", { name: "Find permitted records", exact: true }).click();
  await page.getByRole("button", { name: `Add ${matter.title}`, exact: true }).click();
  const starting = page.waitForResponse(r => r.request().method() === "POST"
    && new URL(r.url()).pathname === "/api/workspace-assistant/sessions");
  await page.getByRole("button", { name: "Start conversation", exact: true }).click();
  const conversation = await json<{ id: string; title: string }>(await starting, "Start the conversation", 201);
  await page.getByRole("textbox", { name: "Ask this workspace", exact: true }).fill(QUESTION);
  const answering = page.waitForResponse(r => r.request().method() === "POST"
    && new URL(r.url()).pathname === `/api/workspace-assistant/sessions/${conversation.id}/ask`, { timeout: 120_000 });
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  const answer = await json<{ assistant_turn: { id: string; content: string } }>(await answering, "Ask the question");
  await expect(page.locator(`[data-turn-id="${answer.assistant_turn.id}"]`)).toBeVisible();
  return { ...conversation, answer: answer.assistant_turn.content };
}

async function downloadTranscript(page: Page, conversationId: string, format: "pdf" | "text") {
  const response = page.waitForResponse(r => new URL(r.url()).pathname === `/api/workspace-assistant/sessions/${conversationId}/export`,
    { timeout: 60_000 });
  const download = page.waitForEvent("download", { timeout: 60_000 });
  await page.getByRole("button", { name: `Download conversation as ${format === "pdf" ? "PDF" : "text"}` }).click();
  expect((await response).status()).toBe(200);
  const saved = await download;
  return { name: saved.suggestedFilename(), bytes: await readFile((await saved.path())!) };
}

async function journey(page: Page, request: APIRequestContext, baseURL: string | undefined, info: TestInfo) {
  const rt = await prepareTester(page, request, baseURL, DESKTOP);
  await ensureAssistantEnabled(request, rt);
  const matter = await createQaMatterThroughUi(page, rt, "Bug-006 QA assistant matter", "QA-B006");
  if (rt.local) {
    // Enough history to cross the old 8-row cap and the 25-row server page.
    for (let index = 0; index < 30; index += 1) {
      await json(await request.post(`${rt.api.origin}/api/workspace-assistant/sessions`, { headers: rt.headers, data: {
        title: `History conversation ${index + 1}`, scopes: [{ scope_type: "matter", scope_id: matter.id }],
      } }), "Seed local conversation history", 201);
    }
  }
  const conversation = await startConversationThroughUi(page, rt, matter);

  // Download: readable text and PDF transcripts, never the JSON API object.
  const text = await downloadTranscript(page, conversation.id, "text");
  expect(text.name).toMatch(/^caseops-conversation-.+\.txt$/);
  const body = text.bytes.toString("utf8");
  expect(body).toContain("Ask this Workspace conversation");
  expect(body).toContain(QUESTION);
  expect(body).toContain(conversation.answer.split("\n")[0].slice(0, 60));
  for (const machine of ["schema_version", "source_sha256", "render_status", "\"turns\""]) expect(body).not.toContain(machine);
  const pdf = await downloadTranscript(page, conversation.id, "pdf");
  expect(pdf.name).toMatch(/^caseops-conversation-.+\.pdf$/);
  expect(pdf.bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  expect(compact((await pdfText(pdf.bytes)).join(" "))).toContain(compact(QUESTION));
  const proof = await proveBillingPdf(page.context(), pdf.bytes);
  expect(proof.runs.filter(run => run.contrast < MIN_CONTRAST).map(run => run.text), "transcript text is legible").toEqual([]);
  await markPositive(info, "bug006-readable-downloads", { text: text.name, pdf: pdf.name, pages: proof.pages });

  // Every conversation is reachable: page the list to the end.
  await page.reload();
  const recent = page.getByTestId("assistant-recent-conversations");
  await expect(recent).toBeVisible();
  const total = await sessionTotal(request, rt);
  const more = recent.getByRole("button", { name: "Show more conversations" });
  const rows = recent.locator("li button");
  for (let guard = 0; guard < 200 && await more.isVisible(); guard += 1) {
    const before = await rows.count();
    const loaded = page.waitForResponse(r => new URL(r.url()).pathname === "/api/workspace-assistant/sessions");
    await more.click();
    expect((await loaded).status()).toBe(200);
    await expect.poll(() => rows.count(), { message: "Show more conversations adds rendered rows" }).toBeGreaterThan(before);
  }
  await expect(more).toHaveCount(0);
  await expect(rows).toHaveCount(total);
  await expect(recent.getByTestId("assistant-conversation-count")).toHaveText(`(${total})`);
  if (rt.local) expect(total).toBeGreaterThan(25);
  else test.info().annotations.push({ type: "production-list-size", description: String(total) });
  await markPositive(info, "bug006-all-conversations-reachable", { total });

  // Delete: confirmed, removed from the list, page reset, no longer served.
  await recent.getByRole("button", { name: conversation.title, exact: false }).first().click();
  await expect(page.getByRole("button", { name: "Delete conversation" })).toBeVisible();
  await page.getByRole("button", { name: "Delete conversation" }).click();
  const confirm = page.getByTestId("assistant-delete-dialog");
  await expect(confirm).toContainText("retained copy");
  const deleted = page.waitForResponse(r => r.request().method() === "DELETE"
    && new URL(r.url()).pathname === `/api/workspace-assistant/sessions/${conversation.id}`);
  await confirm.getByRole("button", { name: "Delete conversation" }).click();
  expect((await deleted).status()).toBe(204);
  await expect(page.getByTestId("assistant-header-message")).toContainText("Deleted");
  await expect(page.getByText("Select the records for this conversation")).toBeVisible();
  await expect(page.getByRole("button", { name: "Delete conversation" })).toHaveCount(0);
  expect(await sessionTotal(request, rt)).toBe(total - 1);
  const gone = await request.get(`${rt.api.origin}/api/workspace-assistant/sessions/${conversation.id}`, { headers: rt.headers });
  expect(gone.status()).toBe(404);
  await page.reload();
  await expect(page.getByTestId("assistant-recent-conversations").getByRole("button", { name: conversation.title, exact: true }))
    .toHaveCount(0);
  await markPositive(info, "bug006-delete-resets", { conversation_id: conversation.id });

  await disposeQaMatterThroughUi(page, rt, matter.id, "Bug-006 assistant journey complete; retiring the synthetic QA matter.");
  await rt.release();
}

test("Bug-006 conversations download as readable PDF/TXT, all are reachable, and delete removes and resets", async (
  { page, request, baseURL }, info,
) => {
  test.setTimeout(480_000);
  await journey(page, request, baseURL, info);
});
