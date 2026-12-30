// @ts-check
// Run-only bodies for dec30-2026-bugs-and-enhancements.spec.ts (#729).
"use strict";

const path = require("node:path");
const { expect } = require("@playwright/test");
const {
  apiBaseUrl: defaultApiBaseUrl,
  e2eEnv,
  repoRoot,
} = require("./support/env");
const { runLocalPythonFixture } = require("./support/local-python-fixture");
const apiBaseUrl =
  (process.env.CASEOPS_API_BASE_URL || "").trim().replace(/\/+$/, "") ||
  defaultApiBaseUrl;
const { runId } = require("./support/run-id");

const LOCAL_DB_GUARD_LINES = [
  "import json, os, sys",
  "from pathlib import Path",
  "from sqlalchemy.engine import make_url",
  "url = make_url(os.environ['CASEOPS_DATABASE_URL'])",
  "assert not url.query",
  "assert ((url.drivername=='postgresql+psycopg' and url.host in {'localhost','127.0.0.1','::1'} and url.database) or (url.drivername=='sqlite+pysqlite' and Path(url.database).is_absolute() and Path(url.database).resolve().is_relative_to(Path.cwd().resolve()))) or (callable(globals().get('__caseops_is_owned_fixture_database__')) and __caseops_is_owned_fixture_database__(os.environ['CASEOPS_DATABASE_URL']))",
];

/**
 * Execute an inline Python fixture against an ephemeral loopback tenant only.
 * @param {string} script
 * @param {Record<string, string>} fixtureEnv
 * @returns {Promise<string>}
 */
async function runDec30LocalFixture(script, fixtureEnv) {
  requireLoopback(apiBaseUrl);
  const database =
    (process.env.CASEOPS_E2E_DATABASE_URL || process.env.CASEOPS_DATABASE_URL || "").trim() ||
    e2eEnv.CASEOPS_DATABASE_URL;
  const python =
    (process.env.CASEOPS_E2E_PYTHON || "").trim() ||
    path.join(
      repoRoot,
      "apps",
      "api",
      ".venv",
      process.platform === "win32" ? "Scripts/python.exe" : "bin/python",
    );
  const result = await runLocalPythonFixture(python, ["-c", script], {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 60_000,
    env: {
      ...process.env,
      ...e2eEnv,
      CASEOPS_DATABASE_URL: database,
      CASEOPS_LLM_PROVIDER: "mock",
      CASEOPS_EMBEDDING_PROVIDER: "mock",
      ...fixtureEnv,
      PYTHONPATH: path.join(repoRoot, "apps", "api", "src"),
    },
  });
  expect(result.status, `Local fixture failed: ${result.stderr}`).toBe(0);
  return (result.stdout || "").trim();
}

/** @typedef {import("@playwright/test").APIResponse} APIResponse */
/** @typedef {import("@playwright/test").Page} Page */
/**
 * @typedef {{
 *   slug: string;
 *   email: string;
 *   password: string;
 *   companyId: string;
 *   membershipId: string;
 *   headers: Record<string, string>;
 *   isLiveProd: boolean;
 * }} Tenant
 */

/** @param {string} value */
function requireLoopback(value) {
  const url = new URL(value);
  if (
    url.protocol !== "http:" ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  ) {
    throw new Error(
      "This regression spec bootstraps isolated tenants on loopback only; set CASEOPS_QA_PROD_SLUG, CASEOPS_QA_PROD_EMAIL, and CASEOPS_QA_PROD_PASSWORD for non-loopback targets.",
    );
  }
}

/**
 * @template T
 * @param {APIResponse | import("@playwright/test").Response} response
 * @param {string} label
 * @returns {Promise<T>}
 */
async function readJson(response, label) {
  expect(
    response.ok(),
    `${label} failed with status ${response.status()}: ${await response.text().catch(() => "")}`,
  ).toBe(true);
  return /** @type {Promise<T>} */ (response.json());
}

/** @param {string[]} lines */
function buildMinimalPdf(lines) {
  const commands = lines
    .map((line, index) => {
      const safe = line
        .replace(/\\/g, "\\\\")
        .replace(/\(/g, "\\(")
        .replace(/\)/g, "\\)");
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
  /** @type {Buffer[]} */
  const chunks = [Buffer.from("%PDF-1.4\n", "ascii")];
  /** @type {number[]} */
  const offsets = [];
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

/** @type {Tenant | null} */
let cachedTenant = null;

/**
 * @param {Page} page
 * @returns {Promise<Tenant>}
 */
async function bootstrapTenant(page) {
  if (cachedTenant) {
    return cachedTenant;
  }
  const envSlug = (
    process.env.CASEOPS_QA_PROD_SLUG ||
    process.env.CASEOPS_RAM_PROD_SLUG ||
    ""
  ).trim();
  const envEmail = (
    process.env.CASEOPS_QA_PROD_EMAIL ||
    process.env.CASEOPS_RAM_PROD_EMAIL ||
    ""
  ).trim();
  const envPassword = (
    process.env.CASEOPS_QA_PROD_PASSWORD ||
    process.env.CASEOPS_RAM_PROD_PASSWORD ||
    ""
  ).trim();

  if (envSlug && envEmail && envPassword) {
    const actor = /** @type {{ access_token: string; company: { id: string }; membership: { id: string } }} */ (
      await readJson(
        await page.request.post(`${apiBaseUrl}/api/auth/login`, {
          data: { company_slug: envSlug, email: envEmail, password: envPassword },
        }),
        "Login configured QA tenant",
      )
    );
    cachedTenant = {
      slug: envSlug,
      email: envEmail,
      password: envPassword,
      companyId: actor.company.id,
      membershipId: actor.membership.id,
      headers: { Authorization: `Bearer ${actor.access_token}` },
      isLiveProd: true,
    };
    return cachedTenant;
  }

  requireLoopback(apiBaseUrl);
  const tag = runId();
  const slug = `dec30-${tag}`;
  const email = `${slug}@example.com`;
  const password = `Synthetic!${tag}9`;
  const actor = /** @type {{ access_token: string; company: { id: string }; membership: { id: string } }} */ (
    await readJson(
      await page.request.post(`${apiBaseUrl}/api/bootstrap/company`, {
        data: {
          company_name: `Dec30 Regression LLP ${tag}`,
          company_slug: slug,
          company_type: "law_firm",
          owner_full_name: "Regression Counsel",
          owner_email: email,
          owner_password: password,
        },
      }),
      "Bootstrap isolated tenant",
    )
  );
  if (actor.access_token) {
    await page.request
      .patch(`${apiBaseUrl}/api/admin/tenant-ai-policy`, {
        headers: { Authorization: `Bearer ${actor.access_token}` },
        data: {
          expected_version: 1,
          workspace_assistant_enabled: true,
          assistant_retention_days: 30,
          allowed_models_assistant: ["caseops-mock-1"],
        },
      })
      .catch(() => {});
  }
  await runDec30LocalFixture(
    [
      ...LOCAL_DB_GUARD_LINES,
      "from caseops_api.db.models import BillingSubscription, Company",
      "from caseops_api.db.session import get_session_factory",
      "from caseops_api.services.private_retrieval_jobs import rebuild_private_index",
      "with get_session_factory()() as session:",
      "    company = session.get(Company, os.environ['CASEOPS_E2E_COMPANY_ID'])",
      "    assert company is not None and company.slug == os.environ['CASEOPS_E2E_COMPANY_SLUG']",
      "    session.add(BillingSubscription(company_id=company.id, status='manual_active', segment='law_firm', source='dec30_local_fixture', externally_billable=False, entitlement_overrides_json={'ip_workspace': True}))",
      "    session.commit()",
      "    rebuild_private_index(session, company_id=company.id, activate=True)",
    ].join("\n"),
    { CASEOPS_E2E_COMPANY_ID: actor.company.id, CASEOPS_E2E_COMPANY_SLUG: slug },
  );
  cachedTenant = {
    slug,
    email,
    password,
    companyId: actor.company.id,
    membershipId: actor.membership.id,
    headers: { Authorization: `Bearer ${actor.access_token}` },
    isLiveProd: false,
  };
  return cachedTenant;
}

/**
 * @param {Page} page
 * @param {Tenant} tenant
 */
async function signIn(page, tenant) {
  await page.goto("/sign-in");
  await page.locator("#company-slug").fill(tenant.slug);
  await page.locator("#email").fill(tenant.email);
  await page.locator("#password").fill(tenant.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/app(?:[/?]|$)/);
}

/**
 * @param {Page} page
 * @param {Tenant} tenant
 */
async function ensureWorkspaceAssistantEnabled(page, tenant) {
  const policyRes = await page.request.get(`${apiBaseUrl}/api/admin/tenant-ai-policy`, {
    headers: tenant.headers,
  });
  if (!policyRes.ok()) return;
  const policy = /** @type {{ workspace_assistant_enabled?: boolean; version?: number; allowed_models_assistant?: string[] }} */ (
    await policyRes.json()
  );
  if (policy.workspace_assistant_enabled) return;
  if (tenant.isLiveProd) return;
  await readJson(
    await page.request.patch(`${apiBaseUrl}/api/admin/tenant-ai-policy`, {
      headers: tenant.headers,
      data: {
        workspace_assistant_enabled: true,
        assistant_retention_days: 45,
        allowed_models_assistant:
          policy.allowed_models_assistant && policy.allowed_models_assistant.length > 0
            ? policy.allowed_models_assistant
            : ["caseops-mock-1"],
        expected_version: policy.version ?? 1,
      },
    }),
    "Enable Workspace Assistant on local tenant",
  );
}

/**
 * Bug-004 & Bug-005A: Ask Workspace completes multi-turn document follow-ups
 * without 503 unavailable errors and retains matter document citations across
 * natural follow-up questions in a whole-workspace session.
 *
 * @param {{ page: Page }} fixtures
 */
async function askWorkspaceMultiTurnDocumentGrounding({ page }) {
  const tenant = await bootstrapTenant(page);
  await ensureWorkspaceAssistantEnabled(page, tenant);
  const tag = runId();
  const uniqueCode = `DEC30-ASK-${tag}`;
  const pdfFilename = `Settlement_Deed_${tag}.pdf`;
  /** @type {string | null} */
  let createdMatterId = null;

  try {
    const matter = /** @type {{ id: string; title: string }} */ (
      await readJson(
        await page.request.post(`${apiBaseUrl}/api/matters/`, {
          headers: tenant.headers,
          data: {
            matter_code: uniqueCode,
            title: `Supply Settlement Dispute ${tag}`,
            client_name: `Narmada Logistics ${tag} Ltd`,
            opposing_party: "Meridian Freight Private Limited",
            practice_area: "Commercial Litigation",
            forum_level: "high_court",
            court_name: "Delhi High Court",
          },
        }),
        "Create matter for Ask Workspace multi-turn document check",
      )
    );
    createdMatterId = matter.id;

    const pdfBytes = buildMinimalPdf([
      `Arbitration Settlement Deed - ${uniqueCode}`,
      "Clause 7 requires respondent to remit INR 24,75,000 in three equal monthly tranches.",
      "Default interest accrues at 12 percent per annum from 15 January 2027.",
    ]);
    const uploadRes = await page.request.post(
      `${apiBaseUrl}/api/matters/${matter.id}/attachments`,
      {
        headers: tenant.headers,
        multipart: {
          file: {
            name: pdfFilename,
            mimeType: "application/pdf",
            buffer: pdfBytes,
          },
          category: "pleading",
        },
      },
    );
    const uploadedAttachment = /** @type {{ id: string; processing_status?: string }} */ (
      await readJson(uploadRes, "Upload attachment for Ask Workspace check")
    );

    // Wait for background extraction + private projection indexing before asking Turn 1.
    await expect
      .poll(
        async () => {
          const workspaceRes = await page.request.get(
            `${apiBaseUrl}/api/matters/${matter.id}/workspace`,
            { headers: tenant.headers },
          );
          if (!workspaceRes.ok()) return `fetch_error_${workspaceRes.status()}`;
          const payload = /** @type {{ attachments?: Array<{ id: string; processing_status?: string; extracted_char_count?: number }> }} */ (
            await workspaceRes.json()
          );
          const rows = payload.attachments ?? [];
          const match = rows.find((item) => item.id === uploadedAttachment.id);
          return match?.processing_status ?? "missing";
        },
        {
          message: "Uploaded PDF attachment did not finish indexing in time",
          timeout: 45_000,
          intervals: [500, 1000, 2000],
        },
      )
      .toBe("indexed");

    // Whole-workspace session (matching default Web & Mobile session creation).
    const session = /** @type {{ id: string; version: number }} */ (
      await readJson(
        await page.request.post(`${apiBaseUrl}/api/workspace-assistant/sessions`, {
          headers: tenant.headers,
          data: {
            title: `Dec30 Document Continuity ${tag}`,
            scopes: [{ scope_type: "tenant", scope_id: tenant.companyId }],
          },
        }),
        "Create whole-workspace Ask Workspace session",
      )
    );

    const turn1 = /** @type {{ session: { version: number }; assistant_turn: { status: string; content: string; citations: Array<{ source_type: string }> } }} */ (
      await readJson(
        await page.request.post(
          `${apiBaseUrl}/api/workspace-assistant/sessions/${session.id}/ask`,
          {
            headers: tenant.headers,
            data: {
              expected_version: session.version,
              question: `What does ${pdfFilename} require from the respondent?`,
              include_public_law: false,
            },
          },
        ),
        "Ask Workspace Turn 1 by filename",
      )
    );
    expect(turn1.assistant_turn.status).toBe("completed");
    expect(turn1.assistant_turn.content || "").not.toMatch(
      /could not complete this question|do not have enough permitted, verified evidence/i,
    );
    expect(
      (turn1.assistant_turn.citations ?? []).some((c) => c.source_type === "matter_document"),
    ).toBe(true);

    // Turn 2: natural >5-word follow-up without filename or rigid summary triggers.
    const turn2 = /** @type {{ session: { version: number }; assistant_turn: { status: string; content: string; citations: Array<{ source_type: string }> } }} */ (
      await readJson(
        await page.request.post(
          `${apiBaseUrl}/api/workspace-assistant/sessions/${session.id}/ask`,
          {
            headers: tenant.headers,
            data: {
              expected_version: turn1.session.version,
              question:
                "Can you outline the exact payment schedule and default interest obligations for partner review?",
              include_public_law: false,
            },
          },
        ),
        "Ask Workspace Turn 2 natural follow-up",
      )
    );
    expect(turn2.assistant_turn.status).toBe("completed");
    expect(turn2.assistant_turn.content || "").not.toMatch(
      /could not complete this question|do not have enough permitted, verified evidence/i,
    );
    expect(
      (turn2.assistant_turn.citations ?? []).some((c) => c.source_type === "matter_document"),
    ).toBe(true);

    // Verify rendered session inside the real Web /app/assistant UI too.
    await signIn(page, tenant);
    await page.goto(`/app/assistant?session=${encodeURIComponent(session.id)}`);
    await expect(page.getByTestId("assistant-turns")).toBeVisible();
    await expect(page.getByTestId("assistant-turns")).not.toContainText(
      "The workspace assistant could not complete this question",
    );
  } finally {
    if (createdMatterId && tenant.isLiveProd) {
      await page.request
        .delete(`${apiBaseUrl}/api/matters/${createdMatterId}`, {
          headers: tenant.headers,
        })
        .catch(() => {});
    }
  }
}

/**
 * Bug-005B: IP trademark docket -> Hearings and deadlines -> Your in-app alerts
 * renders inside a proper Card region, formats dates as DD-MM-YYYY, never leaks
 * raw internal /app/ip?docket=... route paths or negative renewal day counts,
 * and shows structured alert cards sorted newest-first.
 *
 * @param {{ page: Page }} fixtures
 */
async function ipDocketInAppAlertsNewestFirstAndFormatted({ page }) {
  const tenant = await bootstrapTenant(page);
  await signIn(page, tenant);

  if (!tenant.isLiveProd) {
    // Configure and enable manual IP workspace on fresh local tenants so /app/ip shows dockets.
    const readinessRes = await page.request.get(`${apiBaseUrl}/api/ip/readiness`, {
      headers: tenant.headers,
    });
    const readiness = readinessRes.ok()
      ? /** @type {{ workspace_available?: boolean; configuration?: { version?: number } | null }} */ (
          await readinessRes.json()
        )
      : {};
    if (!readiness.workspace_available) {
      const configuredRes = await page.request.put(
        `${apiBaseUrl}/api/ip/workspace/configuration`,
        {
          headers: tenant.headers,
          data: {
            expected_version: readiness.configuration?.version ?? null,
            enabled_asset_types: ["trademark"],
            jurisdictions: ["IN"],
            offices: ["IP India"],
            timezone: "Asia/Kolkata",
            holiday_calendar_key: "dec30-synthetic-calendar",
            working_day_policy: { working_weekdays: [0, 1, 2, 3, 4] },
            document_taxonomy_version: "ip-document-taxonomy-v1",
            event_catalog_version: "ip-events-v1",
            deadline_rule_versions: { IN: "2026.1" },
            notification_channels: ["in_app"],
            critical_event_policy: { escalation_after_minutes: 30 },
            escalation_owner_membership_id: tenant.membershipId,
            provider_keys: [],
            provider_terms_version: null,
            accept_provider_terms: false,
          },
        },
      );
      if (configuredRes.ok()) {
        const cfg = /** @type {{ configuration?: { version?: number } }} */ (
          await configuredRes.json()
        );
        if (cfg.configuration?.version) {
          await page.request.post(`${apiBaseUrl}/api/ip/workspace/enable`, {
            headers: tenant.headers,
            data: {
              expected_config_version: cfg.configuration.version,
              enabled_automations: [],
            },
          });
        }
      }
    }
  }

  // Locate an existing IP trademark docket on live prod or create one locally.
  const portfolioRes = await page.request.get(`${apiBaseUrl}/api/ip/portfolio?limit=10`, {
    headers: tenant.headers,
  });
  let targetDocketId = "";
  if (portfolioRes.ok()) {
    const portfolio = /** @type {{ rows?: Array<{ docket_id?: string; id?: string }>; items?: Array<{ docket_id?: string; id?: string }> }} */ (
      await portfolioRes.json()
    );
    const first = (portfolio.rows ?? portfolio.items ?? [])[0];
    targetDocketId = first?.docket_id || first?.id || "";
  }

  if (!targetDocketId) {
    const docketsRes = await page.request.get(`${apiBaseUrl}/api/ip/dockets?limit=10`, {
      headers: tenant.headers,
    });
    if (docketsRes.ok()) {
      const payload = /** @type {{ items?: Array<{ id: string }> } | Array<{ id: string }>} */ (
        await docketsRes.json()
      );
      const items = Array.isArray(payload) ? payload : payload.items ?? [];
      targetDocketId = items[0]?.id || "";
    }
  }

  if (!targetDocketId && !tenant.isLiveProd) {
    const tag = runId();
    const created = /** @type {{ id: string }} */ (
      await readJson(
        await page.request.post(`${apiBaseUrl}/api/ip/dockets`, {
          headers: tenant.headers,
          data: {
            title: `VERITAS MARK ${tag}`,
            particulars: {
              form_key: "TM-A",
              form_version: "2026.1",
              mark_kind: "word",
              representation: { text: `VERITAS MARK ${tag}` },
              classes: [
                {
                  class_number: 36,
                  specification: "Financial advisory and compliance services",
                },
              ],
              parties: [
                {
                  role: "applicant",
                  name: "VERITAS ADVISORY LLP",
                },
              ],
            },
          },
        }),
        "Create trademark docket for in-app alerts UI check",
      )
    );
    targetDocketId = created.id;
    const dueDate = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
    await readJson(
      await page.request.patch(
        `${apiBaseUrl}/api/ip/dockets/${encodeURIComponent(targetDocketId)}/portfolio-dates`,
        {
          headers: tenant.headers,
          data: {
            expected_current_version: 1,
            reason: "Record source renewal date for alert verification",
            renewal_due_date: dueDate,
          },
        },
      ),
      "Set source renewal date for local IP docket alert check",
    );
    await runDec30LocalFixture(
      [
        ...LOCAL_DB_GUARD_LINES,
        "from datetime import UTC, datetime",
        "from sqlalchemy import select",
        "from caseops_api.db.models import NotificationDeliveryIntent",
        "from caseops_api.db.session import get_session_factory",
        "from caseops_api.services import ip_renewal_tracker",
        "from caseops_api.services.notification_delivery import process_notification_delivery_intent",
        "with get_session_factory()() as session:",
        "    ip_renewal_tracker.reconcile_renewal_series(session)",
        "    intents = list(session.scalars(select(NotificationDeliveryIntent).where(NotificationDeliveryIntent.company_id == os.environ['CASEOPS_E2E_COMPANY_ID'], NotificationDeliveryIntent.ip_docket_id == os.environ['CASEOPS_E2E_DOCKET_ID'], NotificationDeliveryIntent.channel == 'in_app', NotificationDeliveryIntent.status == 'queued')).all())",
        "    now = datetime.now(UTC)",
        "    for intent in intents:",
        "        intent.scheduled_for = now",
        "    session.commit()",
        "    for intent in intents:",
        "        process_notification_delivery_intent(session, intent_id=intent.id, company_id=os.environ['CASEOPS_E2E_COMPANY_ID'])",
      ].join("\n"),
      {
        CASEOPS_E2E_COMPANY_ID: tenant.companyId,
        CASEOPS_E2E_DOCKET_ID: targetDocketId,
      },
    );
  }

  expect(targetDocketId, "An accessible IP docket is required for the alerts test.").toBeTruthy();

  await page.goto(`/app/ip?docket=${encodeURIComponent(targetDocketId)}&view=schedule`);
  const scheduleTab = page.getByRole("tab", { name: "Hearings and deadlines", exact: true });
  if (await scheduleTab.isVisible()) {
    await scheduleTab.click();
  }

  const alertsPanel = page.getByTestId("ip-recipient-notifications");
  await expect(alertsPanel).toBeVisible();
  await expect(alertsPanel).toHaveAttribute("role", "region");
  await expect(alertsPanel.getByText("Your in-app alerts")).toBeVisible();
  await expect(alertsPanel.getByRole("tab", { name: "Active alerts" })).toBeVisible();
  await expect(alertsPanel.getByRole("tab", { name: "Dismissed alerts" })).toBeVisible();

  // Verify API ordering (newest-first) and UI rendering hygiene when alerts exist.
  const apiAlerts = /** @type {{ items: Array<{ id: string; created_at: string; body: string | null }> }} */ (
    await readJson(
      await page.request.get(
        `${apiBaseUrl}/api/in-app-notifications?docket_id=${encodeURIComponent(targetDocketId)}&limit=10`,
        { headers: tenant.headers },
      ),
      "Fetch docket in-app alerts",
    )
  );
  for (let i = 1; i < apiAlerts.items.length; i += 1) {
    const prevTs = Date.parse(apiAlerts.items[i - 1].created_at);
    const currTs = Date.parse(apiAlerts.items[i].created_at);
    expect(prevTs).toBeGreaterThanOrEqual(currTs);
  }

  if (apiAlerts.items.length > 0) {
    const firstCard = alertsPanel.getByTestId(`in-app-notification-${apiAlerts.items[0].id}`);
    await expect(firstCard).toBeVisible();
    const panelText = (await alertsPanel.textContent()) ?? "";
    expect(panelText).not.toMatch(/\/app\/ip\?docket=/);
    expect(panelText).not.toMatch(/Renewal due in -\d+ days/i);
    expect(panelText).not.toMatch(/Source(?: renewal)? date \d{4}-\d{2}-\d{2}/i);
  } else {
    await expect(alertsPanel.getByText("No current alerts.")).toBeVisible();
    await expect(alertsPanel.getByRole("button", { name: "Previous alerts" })).toHaveCount(0);
    await expect(alertsPanel.getByRole("button", { name: "Next alerts" })).toHaveCount(0);
  }
}

/**
 * MOB-013/014/015 Web/API parity: Matters header menu exposes Litigant lookup,
 * Bulk upload matters, and Bulk update matters and routes cleanly to each page.
 *
 * @param {{ page: Page }} fixtures
 */
async function mattersBulkAndLitigantLookupNavigation({ page }) {
  const tenant = await bootstrapTenant(page);
  await signIn(page, tenant);

  await page.goto("/app/matters");
  const moreBtn = page.getByTestId("matters-more-actions");
  await expect(moreBtn).toBeVisible();
  await moreBtn.click();

  await expect(page.getByTestId("matters-open-company-search")).toBeVisible();
  await expect(page.getByTestId("matter-import-trigger")).toBeVisible();
  await expect(page.getByTestId("matter-bulk-update-trigger")).toBeVisible();

  await page.getByTestId("matter-bulk-update-trigger").click();
  await page.waitForURL(/\/app\/matters\/bulk-update/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  await page.goto("/app/matters/imports");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  await page.goto("/app/litigation-search");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

module.exports = {
  askWorkspaceMultiTurnDocumentGrounding,
  ipDocketInAppAlertsNewestFirstAndFormatted,
  mattersBulkAndLitigantLookupNavigation,
};
