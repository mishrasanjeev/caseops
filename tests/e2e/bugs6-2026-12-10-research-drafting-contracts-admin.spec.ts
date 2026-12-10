/**
 * Bugs (6) E2E regression suite — Research, Drafting, Contracts & Admin (2026-12-10).
 *
 * Covers Contracts validation, no internal model names, Playbook rules,
 * Obligations, Term Suggestions & Clauses scroll (BUG-050..063), Legal Research
 * Back to matter, full-width Answer, clickable Source, 18-language selector,
 * Employment termination accuracy & Shepard citation signals desktop + mobile
 * (BUG-046, BUG-079..087), Courts details & judges search, Case Tracking without
 * support matrix, Ask Workspace search/scroll/no-model-names & Global Search
 * direct navigation (BUG-069..071, BUG-074..077, BUG-093, BUG-106), Billing
 * profile validation, rate rules CRUD, Usage Report hidden scroll, no Public
 * Pricing button, Inbound Email alias management, Mailbox/Drive previews &
 * Workspace registration Email OTP step (BUG-048..049, BUG-088..092, BUG-107),
 * and Drafting prefill/validation, Compare Revision scroll, Pre-filing Checklist
 * save persistence, High Court profile filtering/regeneration, Predictive
 * Intelligence regenerate & risk context, and Knowledge Graph interactive SVG
 * canvas (BUG-078, BUG-094..096, BUG-100..105, BUG-111..115).
 */
import { test } from "@playwright/test";
// Loaded with the spec so failures inside it keep source maps when the body calls it.
import "./support/cost-controls";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

// Run-only bodies load when a test runs, never while tests are listed (#729).
// A literal require keeps Playwright's native CommonJS worker loader.
const body = (): typeof import("./bugs6-2026-12-10-research-drafting-contracts-admin.body.cjs") =>
  require("./bugs6-2026-12-10-research-drafting-contracts-admin.body.cjs");

test(
  "Contracts validation, no internal model names, Playbook rules severity sort, Edit, and Clause Type select, Obligation priority and Edit, Term Suggestion full Edit, and Clauses hidden scroll",
  async ({ page, request }) => body().contractsPlaybookObligationsTermsAndClauses({ page, request }),
);

test(
  "Legal Research Back to matter, full-width Answer layout, clickable Source replacing Blocked, 18-language selector, Employment termination accuracy, and Shepard citation colour signals [mobile]",
  async ({ page, request }) => body().legalResearchLanguagesAndShepardSignals({ page, request }),
);

test(
  "Courts details performance and judges search, Case Tracking without Court Support Matrix, Ask Workspace search and hidden scroll without model names, and Global Search direct module navigation",
  async ({ page, request }) => body().courtsCaseTrackingAssistantAndGlobalSearch({ page, request }),
);

test(
  "Billing profile validation, individual rate rules CRUD, Usage Report 7-row hidden scrollbars, no Public Pricing button, Inbound Email alias management, and Workspace registration Email OTP step",
  async ({ page, browser, request }) => body().billingUsageInboundEmailAndWorkspaceOtp({ page, browser, request }),
);

test(
  "Drafting dynamic template prefill and validation, Compare Revision internal scroll, Pre-filing Checklist save persistence, High Court profile filtering and regeneration, Predictive Intelligence Regenerate and Matter Risk Context, and Knowledge Graph visual SVG canvas",
  async ({ page, request }) => body().draftingPredictiveIntelligenceAndKnowledgeGraph({ page, request }),
);
