import fs from "node:fs";
import path from "node:path";

import { defineConfig, devices } from "@playwright/test";

import { localTransportHeaders } from "./tests/e2e/support/cost-controls";
import { RUN_ONLY_BODY_FILES } from "./tests/e2e/support/run-only-bodies";
import { apiBaseUrl, apiPort, e2eEnv, repoRoot } from "./tests/e2e/support/env";

const browserExecutableCandidates = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
];

const browserExecutablePath = browserExecutableCandidates.find((candidate) =>
  fs.existsSync(candidate),
);

const webBaseUrl = process.env.CASEOPS_WEB_BASE_URL ?? "http://localhost:3100";
// Parallel worktrees set CASEOPS_WEB_BASE_URL and this port together.
const webPort = process.env.CASEOPS_E2E_WEB_PORT ?? "3100";

export default defineConfig({
  testDir: path.join("tests", "e2e"),
  build: { external: RUN_ONLY_BODY_FILES },
  // This production-only acceptance owns real QA credentials and exact-release
  // gates. It runs only through its dedicated config/workflow, never app CI.
  testIgnore: /iplf-027b-a0-quiescence-2026-08-14-prod\.spec\.ts$/,
  testMatch: [
    /marketing\.spec\.ts/,
    /public-content\.spec\.ts/,
    /seo_demo_\d{8}\.spec\.ts$/,
    /prod-failure-diagnostics\.spec\.ts$/,
    /control-crawl-contract\.spec\.ts$/,
    /ip-list-pagination-\d{4}-\d{2}-\d{2}\.spec\.ts$/,
    /release-identity-transport\.spec\.ts$/,
    /app-spine\.spec\.ts/,
    /functional-qa-regression\.spec\.ts/,
    /a11y\.spec\.ts/,
    /query-states\.spec\.ts/,
    /personas\.spec\.ts/,
    /drafting\.spec\.ts/,
    /baad-appeal\.spec\.ts/,
    /oc-portal\.spec\.ts/,
    /portal-invite-access\.spec\.ts/,
    /platform-report-admin-\d{4}-\d{2}-\d{2}\.spec\.ts$/,
    /platform-report-admin-2026-10-21\.prod\.spec\.ts$/,
    /platform-leads-2026-10-21(?:\.prod)?\.spec\.ts$/,
    /bootstrap-and-upload\.spec\.ts/,
    /m2-polish\.spec\.ts/,
    /intake\.spec\.ts/,
    /teams-admin\.spec\.ts/,
    /matter-ethical-walls-admin-\d{4}-\d{2}-\d{2}\.spec\.ts$/,
    /contracts-detail\.spec\.ts/,
    /matter-hearings\.spec\.ts/,
    /bulk-matter-creation\.spec\.ts/,
    /all-modules-regression\.spec\.ts/,
    /research\.spec\.ts/,
    /provider-spend-forum-statute-2026-09-04\.spec\.ts/,
    /forum-alias-admin-2026-09-04\.spec\.ts/,
    /billing-payment\.spec\.ts/,
    /hari-ii-bugs\.spec\.ts/,
    // Dated tester batches must be discovered automatically. Manual entries
    // allowed committed regressions to silently fall out of the normal suite.
    /(?:hari|ram)-\d{4}-\d{2}-\d{2}-bugs\.spec\.ts/,
    /ram-2026-10-22-drafting\.spec\.ts$/,
    /ram-\d{4}-\d{2}-\d{2}-(?:statutes|hearings)\.spec\.ts$/,
    /case-tracking-summary-\d{4}-\d{2}-\d{2}\.spec\.ts$/,
    /ram-2026-09-07-statute-source-data\.spec\.ts/,
    /google-workspace-oauth-reauthorization-2026-10-07\.spec\.ts/,
    /ram-2026-09-21-bugfixes\.spec\.ts/,
    /ram-2026-09-24-prod\.spec\.ts/,
    /ram-2026-10-08-prod\.spec\.ts$/,
    /ram-2026-10-10-prod\.spec\.ts$/,
    /ram-2026-10-12-prod\.spec\.ts$/,
    /ram-2026-10-22-prod\.spec\.ts$/,
    /ram-2026-10-13-(?:hearings|ip-portfolio)\.spec\.ts$/,
    /ram-\d{4}-\d{2}-\d{2}-ip-(?:controls|renewal-tracker)\.spec\.ts$/,
    /ram-2026-10-17-ip-(?:tracker|reminders)\.spec\.ts$/,
    /ram-2026-10-17-calendar-integration\.spec\.ts$/,
    /ram-2026-10-17-calendar-readiness\.spec\.ts$/,
    /ram-2026-10-08-notices\.spec\.ts$/,
    /ram-2026-10-08-drive\.spec\.ts$/,
    // Batch 4 (CaseOps_Bugs (4).xlsx): the same specs run here against a
    // fresh test-legal-shaped tenant and in prod-ram against test-legal.
    /ram-2026-10-31-[a-z0-9-]+\.spec\.ts$/,
    /ram-2026-11-01-[a-z0-9-]+\.spec\.ts$/,
    /ram-2026-11-07-(?:assistant|contracts|teams)\.spec\.ts$/,
    /ram-2026-11-11-(?:statutes|drafting|contracts|bugs)\.spec\.ts$/,
    /ram-2026-11-24-bugs\.spec\.ts$/,
    /ram-2026-11-27-case-tracking\.spec\.ts$/,
    /nova-2026-11-25-(?:statutes|client-links|ask-workspace)\.spec\.ts$/,
    // Uday workbook 2026-11-29: guide, intake, tags, claim and API-only fields.
    /uday-2026-11-29-(?:guide|bugs|api-only-fields)\.spec\.ts$/,
    /research-answer-layout-2026-11-26\.spec\.ts$/,
    /research-answer-2026-11-26\.spec\.ts$/,
    /ram-2026-11-27-ocr-images\.spec\.ts$/,
    /bugs7-2026-11-27-bench-statutes\.spec\.ts$/,
    /notice-validation-2026-11-27\.spec\.ts$/,
    /ram-2026-11-27-invoice-branding\.spec\.ts$/,
    /nova-2026-11-27-matter\.spec\.ts$/,
    // Nov 27 workbook BUG-003 (test-legal): KYC documents are uploaded files.
    /ram-2026-11-27-kyc-documents\.spec\.ts$/,
    // Ram workbook 2026-12-02 (test-legal): OCR tables, Ask Workspace modules,
    // cause list, invoice View and Ask Workspace conversations.
    /ram-2026-12-02-(?:ocr-tables|ask-workspace-modules|cause-list|invoice-view|assistant-conversations)\.spec\.ts$/,
    // Aishwarya workbook 2026-12-03 (reported in nova-legal; production runs
    // as the test-legal tester): every row, desktop and phone.
    /aishwarya-2026-12-03-[a-z0-9-]+\.spec\.ts$/,
    // Bugs (6) workbook + Outside Counsel, Team Management & Shepard's
    // Enhancement regression suites (2026-12-10), desktop and phone.
    /bugs6-2026-12-10-[a-z0-9-]+\.spec\.ts$/,
    // Bugs (7) workbook: IP trademark, portfolio, and patent validation & UX regression suites (2026-12-13).
    /bugs7-2026-12-13-[a-z0-9-]+\.spec\.ts$/,
    // BugsRam workbook: Draft court profiles & auto-fill, OC docs, Courts, Client & Matter validation, Sentence case (2026-12-14).
    /bugsram-2026-12-14\.spec\.ts$/,
    // Bugs (8) workbooks (Uday & Aishwarya 2026-12-14): core workflows, global DD-MM-YYYY dates, drafting, multilingual research, and legacy parity.
    /bugs8-2026-12-14-[a-z0-9-]+\.spec\.ts$/,
    // Calendar Enhancement (15 Dec 2026): Agenda view, time slots, quick filters/views, side panel, date suggestions, daily briefing, availability, history.
    /calendar-enhancement-2026-12-15\.spec\.ts$/,
    // Aishwarya Bug List (15 Dec 2026): IP lifecycle/templates/exports/validation/evidence, Research modes & OCR hygiene, Draft client-name sync, Matter compact claims, Shared Teams layout.
    /aishwarya-2026-12-15-bugs\.spec\.ts$/,
    // Aishwarya Bug List (16 Dec 2026): Indic OCR hygiene, Back-navigation filter retention, Citation/Party/Court/Act-Section accuracy, Matters Active/Disposed tabs, Mailbox sorting & attachments, Draft multi-entity sync.
    /aishwarya-2026-12-16-bugs\.spec\.ts$/,
    // Aishwarya Bug List (17 Dec 2026): Indic OCR notices, number-only partial case-number classification, multi-HC caption resolution, Employee Add/Edit/Bulk CSV+XLSX validation, Trademark search clear reset, Conflict Check 5-record hidden scrollbar.
    /aishwarya-2026-12-17-bugs\.spec\.ts$/,
    // Aishwarya Bug List, Requirements & Provakil MoM (21 Dec 2026): Hybrid Legal Mode, automatic billing client emails, eCourts hearing sync, split Cause List Court/Item & hearing notes PDF, Matter Date of Filing/Item Number, Conflict Check alignment, Court same-tab link, scratch drafts, Custom Court Cards, Active Alerts, Cross-India related matters search, and Hearing VC/Webex links.
    /aishwarya-2026-12-21-bugs\.spec\.ts$/,
    // Aishwarya Bug List, Bulk Order Import, Court Enhancements & Player2 MoM (22 Dec 2026): Cause List Action header & Notes PDF, Official Cause List sync, collapsible More sidebar accordions, Bulk Upload Status alignment, Workflows inline validation, Related Matters cascading search/import, Active Alerts Centre, Courtroom VC links, Case Tracking bulk order import, Outside Counsel Indian directory, and Matter Portfolio Report customisable columns.
    /aishwarya-2026-12-22-bugs\.spec\.ts$/,
    // Aishwarya Bug List (23 Dec 2026): BUG-01..BUG-15 across Outside Counsel, Cause List, Active Alerts, Related Matters, Portfolio PDF, Drafts, Notices, Vaults, and Clause Bank.
    /aishwarya-2026-12-23-bugs\.spec\.ts$/,
    // Aishwarya Bug List (24 Dec 2026): BUG-01..BUG-06 across Cause List dynamic Notes height, global Title Case table headers, IP Client Portal & Madrid Intake validation, Title Case sidebar headers, and single User guide navigation.
    /aishwarya-2026-12-24-bugs\.spec\.ts$/,
    // Async AI Jobs & Timeout Resilience (26 Dec 2026): Durable 202 Accepted async enqueue, reload auto-resume, cancel, accurate timeout vs grounding classification, and /api/ai-jobs tracking.
    /async-ai-jobs-timeout-resilience\.spec\.ts$/,
    // Dec 28 Bugs & Enhancements (Aishwarya, Ram, Uday): hover tooltips, assistant action titles & persistent session attachments, User Guide help mode, Research Auto Polish, Contracts Archived + Restore + History, Draft title edit & court-rules finalize confirmation, clickable tasks & assignee filter, Case Tracking independent search, and Notices audited email dispatch.
    /dec28-2026-bugs-and-enhancements\.spec\.ts$/,
    // Alerts, Action Links & Prepaid Wallet Billing (29 Dec 2026): NotificationBell direct action-link navigation, auto-mark-read, dismiss, /sign-in?next= preservation, and prepaid INR wallet passbook.
    /alerts-action-links-wallet-2026-12-29\.spec\.ts$/,
    // Dec 29 Bugs & Enhancements (Ram Web, Ram Mobile & Uday Mobile): User Guide clean steps & trailing-slash mode sync, /app/court-reports Pin Cards, Case Tracking partial search & Ready to search bookmarks, and Ask Workspace matter scope continuity & async insights jobs.
    /dec29-2026-bugs-and-enhancements\.spec\.ts$/,
    // Dec 30 Bugs & Enhancements (Web & Mobile): Ask Workspace multi-turn document continuity & fallback resilience, IP docket in-app alerts newest-first formatting, and Matters bulk/litigant lookup parity.
    /dec30-2026-bugs-and-enhancements\.spec\.ts$/,
    // Dec 31 Bugs & Enhancements (Web & Mobile): IP More IP dropdown desktop/phone navigation, DateInput manual DD-MM-YYYY formatting & New Matter eCourts lookup, and Cause List auto-retrieval/PDF + Contracts AI endpoints.
    /dec31-2026-bugs-and-enhancements\.spec\.ts$/,
    // Jan 1 2027 Public /pricing Talk to sales fragment anchors & Web interactive first-login platform tour.
    /platform-tour-2027-01-01\.spec\.ts$/,
    // UX rework Phase 1 (4 Dec 2026): hearing day and calendar sync, desktop and phone.
    /ux-rework-2026-12-04-hearings\.spec\.ts$/,
    // UX rework Phase 2 (5 Dec 2026): sidebar, landing page and search, desktop and phone.
    /ux-rework-2026-12-05-navigation\.spec\.ts$/,
    // UX rework: Phase 3 (5 Dec 2026): matter tabs, overview order and the phone header.
    /ux-rework-2026-12-05-matter\.spec\.ts$/,
    // UX rework: Phase 4 (5 Dec 2026): the short New matter form, the Cause list on arrival, tax rates as percentages and the one-click assistant start.
    /ux-rework-2026-12-05-forms\.spec\.ts$/,
    // UX rework: Phases 5 and 6 (5 Dec 2026): first steps on an empty workspace, sign-in wording and accessibility of the changed surfaces.
    /ux-rework-2026-12-05-first-run\.spec\.ts$/,
    // UX rework: the owner-approved follow-ups: a wall also hides the client, Earlier conversations, the Filters button, the New matter search action, Matter actions, and the Admin pages
    /ux-rework-2026-12-05-followups\.spec\.ts$/,
    // UX rework follow-up (5 Dec 2026): the text contrast of every kind of notice (toast) and its keyboard focus outline.
    /ux-rework-2026-12-05-toast-contrast\.spec\.ts$/,
    // UX rework: the closing items: notices in search and the New notice action, the Filters button on Hearings and Intake, one-button empty states, and the latest-documents card
    /ux-rework-2026-12-06-closing\.spec\.ts$/,
    /ram-2026-11-14-prod\.spec\.ts$/,
    /draft-quality20261114\.spec\.ts$/,
    /drafting-formats20261115\.spec\.ts$/,
    /watch-acl-query-states\.spec\.ts$/,
    /iplf-\d{3}[a-z]-[a-z0-9-]+-\d{4}-\d{2}-\d{2}\.spec\.ts/,
    /hari-2026-05-09-bugs\.spec\.ts/,
    /hari-2026-05-09-bug-033\.spec\.ts/,
    /hari-2026-05-09-outlook-sync\.spec\.ts/,
    /hari-2026-05-09-bug-032\.spec\.ts/,
    /hari-2026-05-11-bugs\.spec\.ts/,
    /hari-2026-05-30-bugs\.spec\.ts/,
    /hari-2026-05-31-bugs\.spec\.ts/,
    /hari-2026-06-08-bugs\.spec\.ts/,
    /hari-2026-06-09-bugs\.spec\.ts/,
    /hari-2026-06-23-bugs\.spec\.ts/,
    /hari-2026-06-24-bugs\.spec\.ts/,
    /hari-2026-06-25-bugs\.spec\.ts/,
    /hari-2026-06-26-bugs\.spec\.ts/,
    /hari-2026-06-27-bugs\.spec\.ts/,
    /hari-2026-06-29-bugs\.spec\.ts/,
    /hari-2026-06-30-bugs\.spec\.ts/,
    /hari-2026-07-02-bugs\.spec\.ts/,
    /hari-2026-07-03-bugs\.spec\.ts/,
    /hari-2026-07-07-bugs\.spec\.ts/,
    /ram-2026-09-03-prod\.spec\.ts/,
    /notice-module\.spec\.ts/,
    /matter-outside-counsel\.spec\.ts/,
    /matter-compact-cards\.spec\.ts$/,
    /mobile-responsive\.spec\.ts/,
  ],
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  globalSetup: path.join("tests", "e2e", "global-setup.ts"),
  reporter: [["list"]],
  use: {
    // Do not retain stale Next.js sockets across slow local fixture processes.
    extraHTTPHeaders: localTransportHeaders(webBaseUrl),
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    baseURL: webBaseUrl,
    headless: true,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "app-chromium",
      // Exclude the mobile-only specs (tagged `[mobile]`) — those run
      // in the `app-mobile` project below with the right viewport +
      // touch emulation. Without this, the desktop project would
      // double-run them on a 1280-wide viewport with no touch and
      // (correctly) fail tap()s + hidden-hamburger assertions.
      grepInvert: /\[mobile\]/,
      use: {
        browserName: "chromium",
        ...(browserExecutablePath
          ? { launchOptions: { executablePath: browserExecutablePath } }
          : {}),
      },
    },
    // Strict Ledger #6 (2026-04-22): mobile-responsive bugs (Ram-004,
    // Ram-005, Ram-006) had only desktop coverage; the bug-fixing
    // skill rejects desktop-only proof for mobile bugs. This project
    // runs the dedicated `mobile-responsive.spec.ts` against a
    // Pixel-5 emulated viewport (393x851, touch, Mobile Chrome UA).
    // Pixel-5 is Chromium-based so we can re-use the same browser
    // pool the desktop project uses; iPhone-13 is WebKit and would
    // need a separate browser binary. Note we DO NOT pass the
    // browserExecutablePath override here — system Edge/Chrome
    // doesn't emulate touch the way Playwright's bundled Chromium
    // does.
    {
      name: "app-mobile",
      grep: /\[mobile\]/,
      testMatch: [
        /mobile-responsive\.spec\.ts/,
        /matter-compact-cards\.spec\.ts$/,
        /ram-2026-10-22-bugs\.spec\.ts$/,
        /ram-2026-10-22-drafting\.spec\.ts$/,
        /platform-report-admin-\d{4}-\d{2}-\d{2}\.spec\.ts$/,
        /platform-leads-2026-10-21\.spec\.ts$/,
        /ram-2026-10-31-[a-z0-9-]+\.spec\.ts$/,
        /ram-2026-11-01-[a-z0-9-]+\.spec\.ts$/,
        /ram-2026-11-07-teams\.spec\.ts$/,
        /matter-ethical-walls-admin-\d{4}-\d{2}-\d{2}\.spec\.ts$/,
        /ram-2026-11-07-contracts\.spec\.ts$/,
        /ram-2026-11-11-(?:statutes|drafting|contracts|bugs)\.spec\.ts$/,
        /ram-2026-11-24-bugs\.spec\.ts$/,
        /nova-2026-11-25-(?:statutes|client-links)\.spec\.ts$/,
        /uday-2026-11-29-(?:guide|bugs|api-only-fields)\.spec\.ts$/,
        /research-answer-layout-2026-11-26\.spec\.ts$/,
        /research-answer-2026-11-26\.spec\.ts$/,
        /bugs7-2026-11-27-bench-statutes\.spec\.ts$/,
        /ram-2026-11-27-invoice-branding\.spec\.ts$/,
        /nova-2026-11-27-matter\.spec\.ts$/,
        /ram-2026-12-02-invoice-view\.spec\.ts$/,
        /aishwarya-2026-12-03-[a-z0-9-]+\.spec\.ts$/,
        /bugs6-2026-12-10-[a-z0-9-]+\.spec\.ts$/,
        /ux-rework-2026-12-04-hearings\.spec\.ts$/,
        /ux-rework-2026-12-05-navigation\.spec\.ts$/,
        /ux-rework-2026-12-05-matter\.spec\.ts$/,
        /ux-rework-2026-12-05-forms\.spec\.ts$/,
        /ux-rework-2026-12-05-first-run\.spec\.ts$/,
        /ux-rework-2026-12-05-followups\.spec\.ts$/,
        /ux-rework-2026-12-06-closing\.spec\.ts$/,
        /ram-2026-11-14-prod\.spec\.ts$/,
        /draft-quality20261114\.spec\.ts$/,
        /drafting-formats20261115\.spec\.ts$/,
      ],
      use: {
        ...devices["Pixel 5"],
      },
    },
  ],
  webServer: [
    {
      // Invoke uvicorn directly from the venv — bypasses `uv run`'s
      // implicit sync step, which fails on Windows when another
      // long-running process (the corpus backfill, see Sprint 11
      // bucket scripts) holds a lock on a .venv/Scripts/*.exe.
      command:
        process.platform === "win32"
          ? `apps\\api\\.venv\\Scripts\\python.exe -m uvicorn oauth_emulator_api:app --no-proxy-headers --host 127.0.0.1 --port ${apiPort} --header Connection:close --app-dir tests/e2e/support/oauth`
          : `apps/api/.venv/bin/uvicorn oauth_emulator_api:app --no-proxy-headers --host 127.0.0.1 --port ${apiPort} --header Connection:close --app-dir tests/e2e/support/oauth`,
      cwd: repoRoot,
      env: {
        ...e2eEnv,
        CASEOPS_PUBLIC_APP_URL: webBaseUrl,
        CASEOPS_E2E_OAUTH_EMULATOR: "calendar-20261008",
        PYTHONPATH: path.join(repoRoot, "apps", "api", "src"),
      },
      url: `${apiBaseUrl}/api/health`,
      timeout: 120_000,
      // Playwright creates and disposes many APIRequestContexts. Uvicorn's
      // timeout closes an idle socket without advertising `Connection: close`;
      // setting the timeout to zero made that race immediate. Explicitly tell
      // clients not to pool the loopback connection, so Uvicorn closes it only
      // after the complete response body. Mutation requests stay single-attempt
      // instead of hiding transport loss behind retries.
      // Always start a fresh API for the e2e suite. Reusing an existing
      // local dev server reuses ITS env (notably CASEOPS_CORS_ORIGINS),
      // which silently breaks the prod-build browser flow on port 3100
      // because the dev .env only allows :3000. Forcing fresh-start
      // keeps the e2e CORS list authoritative; if port 8000 is already
      // taken, Playwright errors loudly and the operator stops their
      // local dev API first — both behaviours we want.
      reuseExistingServer: false,
    },
    {
      command: `npx next start --hostname 127.0.0.1 --port ${webPort}`,
      cwd: path.join(repoRoot, "apps", "web"),
      env: {
        ...e2eEnv,
        NEXT_PUBLIC_API_BASE_URL: apiBaseUrl,
        // Tests assert the canonical URL + OG tags on the prod domain;
        // force the prod site URL so a local `.env.local` that points
        // NEXT_PUBLIC_SITE_URL at localhost doesn't leak into the
        // marketing spec.
        NEXT_PUBLIC_SITE_URL: "https://caseops.ai",
        NEXT_PUBLIC_APP_URL: "https://caseops.ai/app",
      },
      url: webBaseUrl,
      timeout: 120_000,
      reuseExistingServer: false,
    },
  ],
});
