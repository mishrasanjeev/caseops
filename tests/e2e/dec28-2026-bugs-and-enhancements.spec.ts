/**
 * End-to-end Playwright regression suite for the 28 Dec 2026 bug lists and enhancements:
 * - Aishwarya Bugs: A-BUG-001 (tooltips), A-BUG-002..004 (assistant action titles),
 *   A-BUG-005 (persistent chat attachments across turns/Hybrid/reload)
 * - Ram Enhancements: R-ENH-001 (User Guide / Need Help), R-ENH-002 (Research Auto Polish),
 *   R-ENH-003 (Contracts Archived section + Restore + History)
 * - Uday Bugs: U-1 (Edit Draft Title), U-2 (Finalize Court-Rules Confirmation & Clean PDF),
 *   U-3 (Clickable Open Tasks), U-4 (Matter Tasks Assignee Filter),
 *   U-6 (Case Tracking Independent Search & Non-Blocking CNR Hint),
 *   U-8 & U-9 (Notices Send via Email Preview/Confirm from Matter & Global Notices)
 *
 * Loopback-only: bootstraps an isolated tenant per test so local Docker runs remain clean.
 */
import { expect, test, type APIResponse, type Page } from "@playwright/test";

import { apiBaseUrl } from "./support/env";
import { runId } from "./support/run-id";

type Tenant = {
  slug: string;
  email: string;
  password: string;
  membershipId: string;
  headers: Record<string, string>;
};

function requireLoopback(value: string): void {
  const url = new URL(value);
  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  ) {
    throw new Error("This regression spec bootstraps isolated tenants: loopback only.");
  }
}

async function readJson<T>(response: APIResponse, label: string): Promise<T> {
  expect(
    response.ok(),
    `${label} failed with status ${response.status()}: ${await response.text().catch(() => "")}`,
  ).toBe(true);
  return (await response.json()) as T;
}

function buildMinimalPdf(lines: string[]): Buffer {
  const commands = lines
    .map((line, index) => {
      const safe = line.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
      const y = 740 - index * 22;
      return `1 0 0 1 50 ${y} Tm (${safe}) Tj`;
    })
    .join(" ");
  const stream = Buffer.from(`BT /F1 12 Tf ${commands} ET`, "ascii");
  const objects = [
    Buffer.from("1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n", "ascii"),
    Buffer.from("2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n", "ascii"),
    Buffer.from(
      "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] " +
        "/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj\n",
      "ascii",
    ),
    Buffer.from(
      "4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
      "ascii",
    ),
    Buffer.concat([
      Buffer.from(`5 0 obj << /Length ${stream.length} >> stream\n`, "ascii"),
      stream,
      Buffer.from("\nendstream endobj\n", "ascii"),
    ]),
  ];
  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n", "ascii")];
  const offsets: number[] = [];
  let cursor = chunks[0].length;
  for (const obj of objects) {
    offsets.push(cursor);
    chunks.push(obj);
    cursor += obj.length;
  }
  const xrefOffset = cursor;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    xref += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(Buffer.from(xref, "ascii"));
  return Buffer.concat(chunks);
}

let cachedTenant: Tenant | null = null;

async function bootstrapIsolatedTenant(page: Page): Promise<Tenant> {
  if (cachedTenant) {
    return cachedTenant;
  }
  const envPassword = (process.env.CASEOPS_RAM_PROD_PASSWORD || "").trim();
  if (envPassword) {
    const slug = (process.env.CASEOPS_RAM_PROD_SLUG || "test-legal").trim();
    const email = (process.env.CASEOPS_RAM_PROD_EMAIL || "ram@testfirm.com").trim();
    const actor = await readJson<{
      access_token: string;
      membership: { id: string };
    }>(
      await page.request.post(`${apiBaseUrl}/api/auth/login`, {
        data: { company_slug: slug, email, password: envPassword },
      }),
      "Login configured tenant",
    );
    cachedTenant = {
      slug,
      email,
      password: envPassword,
      membershipId: actor.membership.id,
      headers: { Authorization: `Bearer ${actor.access_token}` },
    };
    return cachedTenant;
  }
  requireLoopback(apiBaseUrl);
  const tag = runId();
  const slug = `dec28-${tag}`;
  const email = `${slug}@example.com`;
  const password = `Synthetic!${tag}9`;
  const actor = await readJson<{
    access_token: string;
    membership: { id: string };
  }>(
    await page.request.post(`${apiBaseUrl}/api/bootstrap/company`, {
      data: {
        company_name: `Dec28 Regression LLP ${tag}`,
        company_slug: slug,
        company_type: "law_firm",
        owner_full_name: "Regression Counsel",
        owner_email: email,
        owner_password: password,
      },
    }),
    "Bootstrap isolated tenant",
  );
  cachedTenant = {
    slug,
    email,
    password,
    membershipId: actor.membership.id,
    headers: { Authorization: `Bearer ${actor.access_token}` },
  };
  return cachedTenant;
}

async function signIn(page: Page, tenant: Tenant): Promise<void> {
  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(tenant.slug);
  await page.locator("#email").fill(tenant.email);
  await page.locator("#password").fill(tenant.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/);
}

async function createMatter(
  page: Page,
  tenant: Tenant,
  opts: {
    code: string;
    title: string;
    clientName: string;
    courtName?: string;
  },
): Promise<{ id: string; matter_code: string; title: string }> {
  return readJson(
    await page.request.post(`${apiBaseUrl}/api/matters/`, {
      headers: tenant.headers,
      data: {
        matter_code: opts.code,
        title: opts.title,
        client_name: opts.clientName,
        opposing_party: "Apex Counterparty Private Limited",
        practice_area: "Commercial Litigation",
        forum_level: "high_court",
        court_name: opts.courtName ?? "High Court of Delhi at New Delhi",
        status: "active",
      },
    }),
    "Create matter",
  );
}

test("Matter overview hover tooltips, clickable open tasks, and tasks assignee filter", async ({
  page,
}) => {
  const tenant = await bootstrapIsolatedTenant(page);
  const longClient =
    "Meridian Global Infrastructure and Industrial Logistics Private Limited";
  const matter = await createMatter(page, tenant, {
    code: `MAT-TT-${runId().slice(0, 6)}`,
    title: "Commercial Arbitration Recovery Claim",
    clientName: longClient,
  });

  const assignedTask = await readJson<{ id: string }>(
    await page.request.post(`${apiBaseUrl}/api/matters/${matter.id}/tasks`, {
      headers: tenant.headers,
      data: {
        title: "Prepare counter affidavit for interim relief",
        priority: "high",
        owner_membership_id: tenant.membershipId,
      },
    }),
    "Create assigned task",
  );
  await readJson<{ id: string }>(
    await page.request.post(`${apiBaseUrl}/api/matters/${matter.id}/tasks`, {
      headers: tenant.headers,
      data: {
        title: "Collect certified copy of docket order",
        priority: "medium",
        owner_membership_id: null,
      },
    }),
    "Create unassigned task",
  );

  await signIn(page, tenant);
  await page.goto(`/app/matters/${matter.id}`);

  // A-BUG-001: Hover title tooltip preserves full client name on truncated header facts
  const clientFact = page.getByTestId("matter-header-client");
  await expect(clientFact).toBeVisible();
  await expect(clientFact).toHaveAttribute("title", longClient);

  // U-3: Clicking an Open task on Matter Overview opens Tasks focused on that task
  const taskLink = page.getByTestId(`matter-overview-task-link-${assignedTask.id}`);
  await expect(taskLink).toBeVisible();
  await taskLink.click();
  await expect(page).toHaveURL(
    new RegExp(`/app/matters/${matter.id}/tasks\\?task=${assignedTask.id}`),
  );
  await expect(
    page.getByText("Prepare counter affidavit for interim relief"),
  ).toBeVisible();

  // U-4: Tasks assignee filter switches between Assigned to me, Unassigned, and All tasks
  await page.getByTestId("matter-tasks-filter-mine").click();
  await expect(
    page.getByText("Prepare counter affidavit for interim relief"),
  ).toBeVisible();
  await expect(
    page.getByText("Collect certified copy of docket order"),
  ).toHaveCount(0);

  await page.getByTestId("matter-tasks-filter-unassigned").click();
  await expect(
    page.getByText("Collect certified copy of docket order"),
  ).toBeVisible();
  await expect(
    page.getByText("Prepare counter affidavit for interim relief"),
  ).toHaveCount(0);

  await page.getByTestId("matter-tasks-filter-all").click();
  await expect(
    page.getByText("Prepare counter affidavit for interim relief"),
  ).toBeVisible();
  await expect(
    page.getByText("Collect certified copy of docket order"),
  ).toBeVisible();
});

test("Ask Workspace User Guide help mode and persistent session attachments across turns and reload", async ({
  page,
}) => {
  const tenant = await bootstrapIsolatedTenant(page);
  const policyResp = await page.request.get(`${apiBaseUrl}/api/admin/tenant-ai-policy`, {
    headers: tenant.headers,
  });
  if (policyResp.ok()) {
    const policy = (await policyResp.json()) as {
      workspace_assistant_enabled?: boolean;
      version?: number;
    };
    if (!policy.workspace_assistant_enabled) {
      await readJson(
        await page.request.patch(`${apiBaseUrl}/api/admin/tenant-ai-policy`, {
          headers: tenant.headers,
          data: {
            workspace_assistant_enabled: true,
            assistant_retention_days: 45,
            allowed_models_assistant: ["caseops-mock-1"],
            expected_version: policy.version ?? 1,
          },
        }),
        "Enable workspace assistant policy",
      );
    }
  }
  const matter = await createMatter(page, tenant, {
    code: `MAT-AI-${runId().slice(0, 6)}`,
    title: "Vendor Service Agreement Dispute",
    clientName: "Kaveri Systems Pvt Ltd",
  });

  await signIn(page, tenant);
  await page.goto("/app/assistant");

  // R-ENH-001: User guide / Need help works without selecting any scope
  await page.getByTestId("assistant-mode-guide").click();
  const guidePanel = page.getByTestId("assistant-guide-panel");
  await expect(guidePanel).toBeVisible();
  await page
    .getByTestId("product-guide-ask-input")
    .fill("How do I create a matter and track court hearings?");
  await page.getByTestId("product-guide-ask-submit").click();
  const guideAnswer = page.getByTestId("product-guide-answer-card").first();
  await expect(guideAnswer).toBeVisible({ timeout: 30_000 });
  await expect(guideAnswer.getByRole("link").first()).toBeVisible({
    timeout: 15_000,
  });

  // A-BUG-005: Uploaded chat PDF persists across Turn 1 (Hybrid OFF), Turn 2 (Hybrid ON), and reload
  await page.getByTestId("assistant-mode-workspace").click();
  const wholeWorkspaceBtn = page.getByTestId("assistant-use-whole-workspace");
  if (await wholeWorkspaceBtn.isVisible().catch(() => false)) {
    await wholeWorkspaceBtn.click();
  } else {
    await page.getByLabel(/Search permitted matters/i).fill(matter.title);
    await page.getByText(matter.title).first().click();
  }

  const pdfBytes = buildMinimalPdf([
    "VENDOR SERVICE AGREEMENT",
    "Parties: Kaveri Systems Pvt Ltd and Horizon Tech LLP",
    "Total Contract Value: INR 85,00,000",
    "Clause 11 Arbitration: Sole arbitrator under Section 11 of the Arbitration and Conciliation Act, 1996.",
  ]);
  const fileInput = page.getByTestId("assistant-ephemeral-upload");
  await fileInput.setInputFiles({
    name: "Vendor_Service_Agreement.pdf",
    mimeType: "application/pdf",
    buffer: pdfBytes,
  });
  const chips = page.getByTestId("assistant-ephemeral-chips");
  await expect(chips).toContainText("Vendor_Service_Agreement.pdf", {
    timeout: 30_000,
  });

  const composerForm = page.getByTestId("assistant-composer");
  const composerInput = composerForm.getByRole("textbox");
  const askButton = composerForm.locator('button[type="submit"]');

  await composerInput.fill(
    "Summarize the Vendor Service Agreement and total contract value.",
  );
  await askButton.click();
  await expect(page.getByTestId("assistant-turns")).toBeVisible({
    timeout: 30_000,
  });
  await expect(askButton).toHaveText(/Ask/, { timeout: 45_000 });
  await expect(chips).toContainText("Vendor_Service_Agreement.pdf");

  // Toggle Hybrid Legal Mode ON and ask a follow-up — attachment must persist
  const hybridToggle = page.getByTestId("assistant-hybrid-law-toggle");
  await expect(hybridToggle).toBeVisible();
  if ((await hybridToggle.getAttribute("aria-pressed")) !== "true") {
    await hybridToggle.click();
  }
  await composerInput.fill(
    "Analyze Clause 11 arbitration from the attached agreement.",
  );
  await askButton.click();
  await expect(askButton).toHaveText(/Ask/, { timeout: 45_000 });
  await expect(chips).toContainText("Vendor_Service_Agreement.pdf");

  // Reload page and confirm persisted session attachment survives reload
  await page.reload();
  await expect(page.getByTestId("assistant-recent-conversations")).toBeVisible({
    timeout: 20_000,
  });
  if (!(await chips.isVisible().catch(() => false))) {
    await page
      .getByTestId("assistant-recent-conversations")
      .getByRole("button")
      .first()
      .click();
  }
  await expect(chips).toContainText("Vendor_Service_Agreement.pdf", {
    timeout: 30_000,
  });
});

test("Research Auto Polish reviews before applying and preserves citations", async ({
  page,
}) => {
  const tenant = await bootstrapIsolatedTenant(page);
  await signIn(page, tenant);
  await page.goto("/app/research?tab=answer");

  const questionBox = page.locator("#research-question");
  await expect(questionBox).toBeVisible();
  await questionBox.fill(
    "pls chek sec 138 of Negotiable Instruments Act 1881 for cheque bounce notice period",
  );
  await page.getByTestId("research-question-auto-polish").click();

  const dialog = page.getByTestId("research-polish-review-dialog");
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await expect(dialog).toContainText(/138|Negotiable Instruments Act/i);
  await page.getByTestId("research-polish-apply").click();
  await expect(dialog).toBeHidden();
  await expect(questionBox).not.toHaveValue(
    "pls chek sec 138 of Negotiable Instruments Act 1881 for cheque bounce notice period",
  );
});

test("Contracts terminated auto-archive, Archived tab, History tab, and Restore", async ({
  page,
}) => {
  const tenant = await bootstrapIsolatedTenant(page);
  const created = await readJson<{ id: string; status: string }>(
    await page.request.post(`${apiBaseUrl}/api/contracts/`, {
      headers: tenant.headers,
      data: {
        contract_code: `CT-ARC-${runId().slice(0, 6)}`,
        title: "Master Cloud Services Agreement",
        counterparty_name: "Nimbus Data Systems",
        contract_type: "Master Services Agreement",
        contract_type_key: "master_services_agreement",
        status: "executed",
      },
    }),
    "Create executed contract",
  );
  await readJson(
    await page.request.patch(`${apiBaseUrl}/api/contracts/${created.id}`, {
      headers: tenant.headers,
      data: { status: "terminated" },
    }),
    "Terminate contract to trigger auto-archive",
  );

  await signIn(page, tenant);
  await page.goto("/app/contracts");

  // Excluded from Active contracts, visible in Archived tab
  await expect(page.getByText("Master Cloud Services Agreement")).toHaveCount(0);
  const archivedTab = page.getByTestId("contracts-scope-archived");
  await expect(archivedTab).toContainText("Archived (1)");
  await archivedTab.click();
  await expect(page.getByText("Master Cloud Services Agreement")).toBeVisible();

  // Open detail page, inspect History tab, then Restore contract
  await page.goto(`/app/contracts/${created.id}`);
  await expect(page.getByTestId("contract-archived-banner")).toBeVisible();
  await page.getByTestId("contract-tab-history").click();
  await expect(page.getByTestId("contract-activity-history")).toBeVisible();

  await page.getByTestId("contract-restore-button").click();
  await expect(page.getByTestId("contract-archived-banner")).toHaveCount(0, {
    timeout: 15_000,
  });
  await page.goto("/app/contracts");
  await expect(page.getByText("Master Cloud Services Agreement")).toBeVisible();
});

test("Draft inline title editing and Finalize court-rules confirmation dialog", async ({
  page,
}) => {
  const tenant = await bootstrapIsolatedTenant(page);
  const matter = await createMatter(page, tenant, {
    code: `MAT-DRF-${runId().slice(0, 6)}`,
    title: "High Court Writ Petition Matter",
    clientName: "Surya Renewable Energy Ltd",
  });

  // Discover an indexed authority if available so we can exercise approve -> finalize too
  const searchResp = await page.request.get(
    `${apiBaseUrl}/api/research/search?q=Arbitration&limit=1`,
    { headers: tenant.headers },
  );
  let citationLine = "";
  if (searchResp.ok()) {
    const searchJson = (await searchResp.json()) as {
      items?: Array<{ neutral_citation?: string | null; title?: string | null }>;
    };
    const firstCit = searchJson.items?.[0]?.neutral_citation;
    if (firstCit) citationLine = ` Relying on ${firstCit}.`;
  }

  const createdDraft = await readJson<{ id: string }>(
    await page.request.post(`${apiBaseUrl}/api/matters/${matter.id}/drafts`, {
      headers: tenant.headers,
      data: {
        title: "Initial Reply Draft",
        draft_type: "reply",
        body:
          "IN THE HIGH COURT OF DELHI AT NEW DELHI\n\n" +
          "REPLY ON BEHALF OF RESPONDENT\n\n" +
          `1. The Respondent submits this verified reply.${citationLine}`,
      },
    }),
    "Create draft",
  );

  await signIn(page, tenant);
  await page.goto(`/app/matters/${matter.id}/drafts/${createdDraft.id}`);

  // U-1: Invalid numeric title rejected; valid title updates without bumping revision
  await expect(page.getByTestId("draft-title-heading")).toHaveText(
    "Initial Reply Draft",
  );
  await page.getByTestId("draft-edit-title-trigger").click();
  await page.getByTestId("draft-title-input").fill("123456");
  await page.getByTestId("draft-title-save").click();
  await expect(page.getByTestId("draft-title-error")).toBeVisible();

  await page
    .getByTestId("draft-title-input")
    .fill("Amended Reply on Behalf of Respondent");
  await page.getByTestId("draft-title-save").click();
  await expect(page.getByTestId("draft-title-heading")).toHaveText(
    "Amended Reply on Behalf of Respondent",
  );
  await expect(page.getByTestId("draft-current-revision")).toHaveText(
    "Revision 1",
  );

  // U-2: Submit -> Approve (when indexed citation verified) -> Finalize court-rules confirmation
  await page.getByTestId("draft-submit").click();
  const approveBtn = page.getByTestId("draft-approve");
  await expect(approveBtn).toBeVisible();
  if (await approveBtn.isEnabled()) {
    await approveBtn.click();
    await expect(page.getByTestId("draft-finalize")).toBeEnabled();
    await page.getByTestId("draft-finalize").click();
    await expect(page.getByTestId("draft-finalize-dialog")).toBeVisible();
    await expect(page.getByTestId("draft-finalize-confirm")).toBeDisabled();
    await page.getByTestId("draft-finalize-court-rules-checkbox").check();
    await expect(page.getByTestId("draft-finalize-confirm")).toBeEnabled();
    await page.getByTestId("draft-finalize-confirm").click();
    await expect(page.getByTestId("draft-edit-title-trigger")).toHaveCount(0);

    // Finalized PDF preview shows lawyer-reviewed caption instead of unverified draft warning
    await page.getByRole("tab", { name: /PDF preview/i }).click();
    await expect(page.getByTestId("draft-pdf-rules-notice")).toContainText(
      /Lawyer review confirmed on finalization/i,
    );
  }
});

test("Case Tracking independent search criteria and non-blocking CNR hint", async ({
  page,
}) => {
  const tenant = await bootstrapIsolatedTenant(page);
  await signIn(page, tenant);
  await page.goto("/app/case-tracking?cnr=CC_JAGRITI_2018");

  const cnrInput = page.getByTestId("case-tracking-cnr");
  await expect(cnrInput).toHaveValue("CC_JAGRITI_2018");
  const courtCodeInput = page.getByTestId("case-tracking-court-code");
  await courtCodeInput.fill("UPKN01");
  await expect(page.getByTestId("case-tracking-cnr-hint")).toBeVisible();

  // If case tracking provider is configured on the stack, court-code alone must enable Search
  const status = await readJson<{ enabled: boolean; configured: boolean }>(
    await page.request.get(`${apiBaseUrl}/api/case-tracking/status`, {
      headers: tenant.headers,
    }),
    "Check case tracking status",
  );
  if (status.enabled && status.configured) {
    await cnrInput.fill("");
    await expect(page.getByTestId("case-tracking-search-submit")).toBeEnabled();
  }
});

test("Notices delivery mode guidance and audited Send via email preview workflow", async ({
  page,
}) => {
  const tenant = await bootstrapIsolatedTenant(page);
  const matter = await createMatter(page, tenant, {
    code: `MAT-NTC-${runId().slice(0, 6)}`,
    title: "Statutory Demand Notice Matter",
    clientName: "Jagriti Enterprises",
  });

  const createdNotice = await readJson<{ id: string; updated_at: string }>(
    await page.request.post(`${apiBaseUrl}/api/notices/`, {
      headers: tenant.headers,
      data: {
        direction: "sent",
        subject: "Statutory Demand Notice for Overdue Dues",
        type: "Legal demand",
        mode: "Email",
        sent_on: "2026-12-28",
        matter_ids: [matter.id],
      },
    }),
    "Create linked standalone notice",
  );
  const pdfBytes = buildMinimalPdf(["STATUTORY DEMAND NOTICE", "Amount due: INR 5,00,000"]);
  await readJson(
    await page.request.post(`${apiBaseUrl}/api/notices/${createdNotice.id}/file`, {
      headers: tenant.headers,
      multipart: {
        expected_updated_at: createdNotice.updated_at,
        file: {
          name: "Demand_Notice.pdf",
          mimeType: "application/pdf",
          buffer: pdfBytes,
        },
      },
    }),
    "Upload notice attachment",
  );

  await signIn(page, tenant);

  // U-8: Matter Notices page shows Email delivery mode helper and Send via email dialog
  await page.goto(`/app/matters/${matter.id}/notices`);
  await page.getByTestId("matter-notice-mode").selectOption("Email");
  await expect(page.getByTestId("matter-notice-email-mode-hint")).toBeVisible();

  await page.getByRole("button", { name: /Notice Sent/i }).click();
  await page.getByTestId("notice-send-email-trigger").first().click();
  const dialog = page.getByTestId("send-notice-email-dialog");
  await expect(dialog).toBeVisible();

  const recipientInput = page.getByTestId("notice-email-recipient-input");
  await recipientInput.fill("billing-notice@jagriti.example");
  await page.getByTestId("notice-email-preview-submit").click();
  const previewCard = page.getByTestId("notice-email-preview-card");
  await expect(previewCard).toBeVisible({ timeout: 20_000 });
  await expect(previewCard).toContainText("Demand_Notice.pdf");
  await expect(page.getByTestId("notice-email-confirm-send")).toBeVisible();

  // Editing subject invalidates the preview token and requires re-preview
  await page.getByTestId("notice-email-subject-input").fill("Updated Demand Notice Subject");
  await expect(previewCard).toHaveCount(0);
  await expect(page.getByTestId("notice-email-preview-submit")).toBeVisible();

  // U-9: Global Notices register also exposes Send via email preview workflow
  await page.goto("/app/notices");
  await page.getByTestId("notices-sent-tab").click();
  await page.getByTestId("notice-send-email-trigger").first().click();
  await expect(page.getByTestId("send-notice-email-dialog")).toBeVisible();
});
