/**
 * BUG-003 (Ram, test-legal, High, 2 Dec 2026): a conversation scoped to a
 * Matter was asked "What is the current litigation strategy recorded in this
 * matter?" and answered that only hearings, tasks, documents and linked
 * statutes were recorded, although the Strategy Plan tab held a strategy.
 *
 * The journey signs in as the reporting tester, creates its own clock-stamped
 * Matter through the New matter dialog, records a strategy-plan entry on the
 * Matter's Strategy Plan tab and a draft invoice on its Billing tab, scopes an
 * Ask Workspace conversation to that Matter and asks the tester's question. The
 * answer must quote the recorded strategy and cite the Strategy plan source,
 * whose chip opens the Matter's Strategy Plan tab. A billing question must
 * cite the Billing source, whose chip opens the Billing tab. Every request
 * carries the no-paid-provider marker, so the assistant answers with the
 * deterministic offline provider in every environment. API calls are oracles
 * and cleanup only.
 *
 * Production runs need CASEOPS_EXPECTED_RELEASE_SHA and the tester's
 * credentials in CASEOPS_RAM_PROD_EMAIL / CASEOPS_RAM_PROD_PASSWORD (never
 * committed). Missing setup fails; nothing here skips. The tester's AI policy
 * is only read. Cleanup deletes the strategy entry, voids the draft invoice,
 * archives the conversation and disposes the Matter.
 */
import { expect, test, type APIRequestContext, type Locator, type Page, type Response } from "@playwright/test";

import { json, markPositive, prepareTester, stamp, type TesterRuntime } from "./support/ram-bugs4";
import { disposeMatter } from "./support/retire-records";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

const GENERIC_REFUSAL = "I do not have enough permitted, verified evidence to answer that safely.";
const TESTER_QUESTION = "What is the current litigation strategy recorded in this matter?";
const BILLING_QUESTION = "Which invoices are recorded in billing for this matter?";
/** Matter codes and invoice numbers accept letters, digits and hyphens only. */
const stampedCode = (prefix: string) => stamp(prefix).replace(/[^A-Za-z0-9]+/g, "-").toUpperCase();

type Citation = { id: string; source_type: string; source_id: string; source_url: string | null; label: string; excerpt: string | null };
type AssistantTurn = {
  id: string;
  status: string;
  content: string;
  render_status: string;
  citations: Citation[];
  model: { provider: string } | null;
};
type AssistantSession = { id: string; title: string; version: number; scopes: { scope_type: string; scope_id: string }[] };
type AskResponse = { session: AssistantSession; assistant_turn: AssistantTurn };

/** Production never rewrites the tester's AI policy; loopback enables its fresh tenant. */
async function assistantPolicy(request: APIRequestContext, rt: TesterRuntime) {
  const policy = await json<{ policy_version: number; workspace_assistant_enabled: boolean;
    assistant_retention_days: number }>(await request.get(`${rt.api.origin}/api/admin/tenant-ai-policy`,
    { headers: rt.headers }), "Read the assistant policy");
  if (policy.workspace_assistant_enabled) return;
  if (!rt.local) throw new Error("Ask Workspace must already be enabled in test-legal; this spec never rewrites it.");
  await json(await request.patch(`${rt.api.origin}/api/admin/tenant-ai-policy`, { headers: rt.headers, data: {
    expected_version: policy.policy_version, workspace_assistant_enabled: true,
    allowed_models_assistant: ["caseops-mock-1"], assistant_retention_days: policy.assistant_retention_days,
  } }), "Enable the loopback tenant's assistant");
}

async function pageJson<T>(response: Response, operation: string, accepted = [200]): Promise<T> {
  expect(accepted, `${operation} returned ${response.status()}; body intentionally not logged.`)
    .toContain(response.status());
  return response.json() as Promise<T>;
}

async function createMatterThroughUi(page: Page, rt: TesterRuntime, matter: { title: string; code: string }) {
  await page.goto(`${rt.web.origin}/app/matters`);
  await page.locator("main").getByTestId("new-matter-trigger").first().click();
  const dialog = page.getByRole("dialog", { name: "New matter" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("new-matter-court-combobox")).toHaveValue(/.+/, { timeout: 15_000 });
  await dialog.getByLabel("Title", { exact: true }).fill(matter.title);
  await dialog.getByLabel("Matter code", { exact: true }).fill(matter.code);
  await dialog.getByLabel("Practice area", { exact: true }).fill("Family Law");
  await dialog.getByLabel("Client", { exact: true }).fill("Synthetic BUG-003 client");
  const moreToggle = dialog.getByTestId("new-matter-more-details");
  if ((await moreToggle.getAttribute("aria-expanded")) !== "true") await moreToggle.click();
  await dialog.getByLabel("Opposing party", { exact: true }).fill("Synthetic BUG-003 respondent");
  const created = page.waitForResponse((r) => r.request().method() === "POST"
    && new URL(r.url()).pathname === "/api/matters/");
  await dialog.getByRole("button", { name: "Create matter", exact: true }).click();
  const record = await pageJson<{ id: string; matter_code: string }>(await created,
    "Create the journey's Matter through the New matter dialog");
  expect(record.matter_code).toBe(matter.code);
  await expect(dialog).toBeHidden();
  return record.id;
}

async function recordStrategyThroughUi(page: Page, rt: TesterRuntime, matterId: string, entry: { title: string; body: string }) {
  await page.goto(`${rt.web.origin}/app/matters/${matterId}/strategy`);
  const form = page.getByTestId("strategy-entry-form");
  await expect(form).toBeVisible();
  await form.getByTestId("strategy-entry-title").fill(entry.title);
  await form.getByTestId("strategy-entry-type").selectOption("plan");
  await form.getByTestId("strategy-entry-status").selectOption("active");
  await form.getByTestId("strategy-entry-body").fill(entry.body);
  const saved = page.waitForResponse((r) => r.request().method() === "POST"
    && new URL(r.url()).pathname === `/api/matters/${matterId}/strategy-entries`);
  await form.getByTestId("strategy-entry-save").click();
  const record = await pageJson<{ id: string; body: string }>(await saved,
    "Record the strategy entry on the Strategy Plan tab", [200, 201]);
  expect(record.body).toBe(entry.body);
  await expect(page.getByTestId("strategy-entry-row").filter({ hasText: entry.title })).toBeVisible();
  return record.id;
}

async function createDraftInvoiceThroughUi(page: Page, rt: TesterRuntime, matterId: string, invoiceNumber: string) {
  await page.goto(`${rt.web.origin}/app/matters/${matterId}/billing`);
  const trigger = page.getByTestId("new-invoice-trigger");
  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Create a draft invoice" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Invoice number (optional)").fill(invoiceNumber);
  await dialog.getByLabel("Include uninvoiced billable time on this matter.").uncheck();
  await dialog.getByTestId("new-invoice-add-item").click();
  await dialog.getByLabel("Line 1 description").fill(stamp("BUG003 drafting charges"));
  await dialog.getByLabel("Line 1 amount").fill("175000");
  const submit = dialog.getByTestId("new-invoice-submit");
  await submit.scrollIntoViewIfNeeded();
  const created = page.waitForResponse((r) => r.request().method() === "POST"
    && new URL(r.url()).pathname === `/api/matters/${matterId}/invoices`);
  await submit.click();
  const invoice = await pageJson<{ id: string; status: string; invoice_number: string }>(await created,
    "Create the draft invoice on the Billing tab");
  expect(invoice.status).toBe("draft");
  expect(invoice.invoice_number).toBe(invoiceNumber);
  return invoice.id;
}

test("BUG-003 Ask Workspace answers the recorded litigation strategy and billing from the cited Matter tabs", async (
  { page, request, baseURL }, info,
) => {
  test.setTimeout(300_000);
  const rt = await prepareTester(page, request, baseURL, { width: 1365, height: 900 });
  await assistantPolicy(request, rt);
  const matter = { title: stamp("BUG003 Ask Workspace modules"), code: stampedCode("BUG003-AW") };
  const strategy = {
    title: stamp("BUG003 strategy plan"),
    body: `Seek court-annexed mediation first then press the interim maintenance application ${rt.run}`,
  };
  const invoiceNumber = stampedCode("BUG003-INV");

  let matterId: string | undefined;
  let strategyId: string | undefined;
  let invoiceId: string | undefined;
  let conversationId: string | undefined;
  try {
    matterId = await createMatterThroughUi(page, rt, matter);
    const id = matterId;
    strategyId = await recordStrategyThroughUi(page, rt, id, strategy);
    invoiceId = await createDraftInvoiceThroughUi(page, rt, id, invoiceNumber);

    // Scope a new conversation to the Matter in Ask Workspace.
    await page.goto(`${rt.web.origin}/app/assistant`);
    await expect(page.getByRole("heading", { name: "Ask this Workspace", exact: true })).toBeVisible();
    await page.getByRole("textbox", { name: "Find workspace records", exact: true }).fill(matter.code);
    await page.getByRole("button", { name: "Find permitted records", exact: true }).click();
    await page.getByRole("button", { name: `Add ${matter.title}`, exact: true }).click();
    const starting = page.waitForResponse((r) => r.request().method() === "POST"
      && new URL(r.url()).pathname === "/api/workspace-assistant/sessions");
    await page.getByRole("button", { name: "Start conversation", exact: true }).click();
    const conversation = await pageJson<AssistantSession>(await starting,
      "Start the Matter-scoped conversation", [201]);
    conversationId = conversation.id;
    expect(conversation.scopes).toEqual([expect.objectContaining({ scope_type: "matter", scope_id: id })]);

    async function ask(question: string) {
      await page.getByRole("textbox", { name: "Ask this workspace", exact: true }).fill(question);
      const answering = page.waitForResponse((r) => r.request().method() === "POST"
        && new URL(r.url()).pathname === `/api/workspace-assistant/sessions/${conversationId}/ask`);
      await page.getByRole("button", { name: "Ask", exact: true }).click();
      const turn = (await pageJson<AskResponse>(await answering, `Ask: ${question}`)).assistant_turn;
      const article = page.locator(`[data-turn-id="${turn.id}"][data-turn-role="assistant"]`);
      await expect(article).toBeVisible();
      await expect(article).toContainText(turn.content.slice(0, 60));
      expect(turn.render_status).toBe("visible");
      expect(turn.content).not.toBe(GENERIC_REFUSAL);
      expect(turn.status, `${question} is answered from the Matter record`).toBe("completed");
      expect(turn.model?.provider, "the no-paid marker selects the offline provider").toBe("mock");
      for (const citation of turn.citations) expect(citation.source_id).toBe(id);
      return { turn, article };
    }

    async function openChip(article: Locator, citation: Citation, tab: string) {
      const opening = page.waitForResponse((r) => r.request().method() === "POST"
        && new URL(r.url()).pathname.endsWith(`/citations/${citation.id}/open`));
      await article.getByRole("button", { name: `Open source: ${citation.label}`, exact: true }).click();
      expect((await pageJson<{ source_url: string }>(await opening, `Open the ${tab} citation`)).source_url)
        .toBe(`/app/matters/${id}/${tab}`);
      await expect(page).toHaveURL(new RegExp(`/app/matters/${id}/${tab}(?:[?#]|$)`));
    }

    // The tester's exact question.
    const answer = await ask(TESTER_QUESTION);
    expect(answer.turn.content, "the answer quotes the recorded strategy").toContain(strategy.body);
    expect(answer.turn.content).not.toContain("do not contain any explicit entry");
    const strategySource = answer.turn.citations.find((citation) => citation.source_type === "matter_strategy");
    expect(strategySource, "the strategy answer cites the Strategy plan source").toBeTruthy();
    expect(strategySource!.label).toBe(`${matter.code} · Strategy plan`);
    expect(strategySource!.source_url).toBe(`/app/matters/${id}/strategy`);
    await openChip(answer.article, strategySource!, "strategy");
    await expect(page.getByTestId("strategy-entry-row").filter({ hasText: strategy.body })).toBeVisible();
    await markPositive(info, "bug003-strategy-answer-cited", { matter_id: id, turn_id: answer.turn.id });

    // A second Matter tab: billing.
    await page.goto(`${rt.web.origin}/app/assistant`);
    await page.getByRole("button", { name: conversation.title, exact: true }).click();
    const billing = await ask(BILLING_QUESTION);
    expect(billing.turn.content).toContain(invoiceNumber);
    const billingSource = billing.turn.citations.find((citation) => citation.source_type === "matter_billing");
    expect(billingSource, "the billing answer cites the Billing source").toBeTruthy();
    expect(billingSource!.label).toBe(`${matter.code} · Billing`);
    expect(billingSource!.source_url).toBe(`/app/matters/${id}/billing`);
    await openChip(billing.article, billingSource!, "billing");
    await expect(page.getByText(invoiceNumber).first()).toBeVisible();
    await markPositive(info, "bug003-billing-answer-cited", { matter_id: id, turn_id: billing.turn.id });
  } finally {
    // Retire what this run created, each step independently.
    const failures: string[] = [];
    const attempt = async (label: string, step: () => Promise<void>) => {
      try {
        await step();
      } catch (error) {
        failures.push(`${label}: ${(error as Error).message.split("\n")[0]}`);
      }
    };
    if (conversationId) {
      await attempt(`conversation ${conversationId}`, async () => {
        const current = await json<AssistantSession>(await request.get(
          `${rt.api.origin}/api/workspace-assistant/sessions/${conversationId}`, { headers: rt.headers }),
        "Read the journey's conversation");
        await json(await request.post(`${rt.api.origin}/api/workspace-assistant/sessions/${conversationId}/archive`,
          { headers: rt.headers, data: { expected_version: current.version } }), "Archive the journey's conversation");
      });
    }
    if (matterId && invoiceId) {
      await attempt(`invoice ${invoiceId}`, async () => {
        const voided = await json<{ status: string }>(await request.post(
          `${rt.api.origin}/api/matters/${matterId}/invoices/${invoiceId}/void`, { headers: rt.headers }),
        "Void the journey's draft invoice");
        expect(voided.status).toBe("void");
      });
    }
    if (matterId && strategyId) {
      await attempt(`strategy entry ${strategyId}`, async () => {
        const deleted = await request.delete(
          `${rt.api.origin}/api/matters/${matterId}/strategy-entries/${strategyId}`, { headers: rt.headers });
        expect(deleted.status(), "delete the journey's strategy entry").toBe(204);
      });
    }
    if (matterId) {
      await attempt(`matter ${matterId}`, () => disposeMatter(request, rt.api.origin, rt.headers, matterId!,
        "BUG-003 Ask Workspace acceptance cleanup; synthetic Matter created by this run."));
    }
    if (failures.length) throw new Error(`Could not retire created records: ${failures.join("; ")}`);
  }
  await rt.release();
});
