import { defaultScheduler, notifyManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/config";

const {
  capabilityMock,
  coreMock,
  createHandoffMock,
  createProfileMock,
  decideHitMock,
  docketMock,
  docketsMock,
  feedStatusMock,
  feedUpdateMock,
  ingestMock,
  readinessMock,
  searchMock,
  statusMock,
  toastError,
  toastSuccess,
  usersMock,
  workspaceMock,
} = vi.hoisted(() => ({
  capabilityMock: vi.fn(),
  coreMock: vi.fn(),
  createHandoffMock: vi.fn(),
  createProfileMock: vi.fn(),
  decideHitMock: vi.fn(),
  docketMock: vi.fn(),
  docketsMock: vi.fn(),
  feedStatusMock: vi.fn(),
  feedUpdateMock: vi.fn(),
  ingestMock: vi.fn(),
  readinessMock: vi.fn(),
  searchMock: vi.fn(),
  statusMock: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  usersMock: vi.fn(),
  workspaceMock: vi.fn(),
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => capabilityMock(capability),
}));

vi.mock("@/lib/use-session", () => ({
  useSession: () => ({
    status: "authenticated",
    token: null,
    context: { membership: { id: "member-1" } },
    signOut: vi.fn(),
  }),
}));

vi.mock("sonner", () => ({ toast: { success: toastSuccess, error: toastError } }));

vi.mock("@/lib/api/endpoints", () => ({
  createIpWatchHandoff: createHandoffMock,
  createIpWatchProfile: createProfileMock,
  decideIpWatchHit: decideHitMock,
  fetchIpCoreRecords: coreMock,
  fetchIpDocket: docketMock,
  fetchIpDockets: docketsMock,
  fetchIpJournalFeedStatus: feedStatusMock,
  fetchIpWatchWorkspace: workspaceMock,
  fetchIpWorkspaceReadiness: readinessMock,
  ingestIpJournal: ingestMock,
  listCompanyUsers: usersMock,
  searchIpJournalPublications: searchMock,
  updateIpJournalFeedSetting: feedUpdateMock,
  updateIpWatchProfileStatus: statusMock,
}));

import IpJournalWatchPage from "@/app/app/ip/watch/page";

const PROFILE = {
  id: "profile-1",
  docket_id: "docket-1",
  name: "ASTER publication watch",
  provider_key: "manual-journal",
  word_terms_json: ["ASTER"],
  phonetic_terms_json: ["ASTER"],
  device_references_json: [],
  class_numbers_json: [9, 42],
  proprietor_terms_json: [],
  jurisdictions_json: ["IN"],
  frequency: "publication",
  recipient_membership_ids_json: ["member-1"],
  max_cost_minor_per_period: 500,
  spent_cost_minor_in_period: 20,
  cost_currency: "INR",
  poll_status: "active",
  pause_reason: null,
  last_polled_at: "2026-08-24T08:00:00Z",
  next_poll_at: "2026-08-25T08:00:00Z",
  version: 1,
};

const PUBLICATION = {
  id: "publication-1",
  application_id: "application-1",
  provider_key: "ipindia-journal-manual",
  journal_number: "TMJ-2248",
  journal_date: "2026-08-21",
  publication_kind: "readvertisement",
  application_number: "TM-9876543",
  mark_text: "ASTER PRIME",
  proprietor_name: "Aster Legal Technologies",
  class_numbers_json: [9, 42],
  goods_services_json: { "9": ["downloadable software"], "42": ["SaaS"] },
  publication_scope_json: { scope_kind: "partial", published_classes: [9] },
  source_url: "https://ipindia.gov.in/journal/2248/page/412",
  source_page: "412",
  source_status: "unavailable",
  source_retrieved_at: "2026-08-24T08:00:00Z",
  attribution_json: { publisher: "IP India" },
  raw_evidence_json: { extract_text: "ASTER PRIME, class 9 and 42, advertised before acceptance.", capture_method: "manual" },
};

// A capture that matched no profile: listed for correction, never in the hit queue.
const ZERO_HIT_PUBLICATION = {
  ...PUBLICATION,
  id: "publication-zero",
  publication_kind: "advertisement",
  journal_number: "2187",
  journal_date: "2026-10-27",
  application_number: "BUG014-TRIAGE-20261031",
  mark_text: "ZQXV TRIAGE PROBE",
  class_numbers_json: [45],
  goods_services_json: { "45": ["Legal services"] },
  publication_scope_json: { scope_kind: "full" },
  source_status: "available",
  raw_evidence_json: { page_text: "Journal 2187 page 45", captured_by: "BUG-014 triage" },
};

const HIT = {
  id: "hit-1",
  profile_id: PROFILE.id,
  publication_id: PUBLICATION.id,
  duplicate_of_hit_id: "hit-original",
  candidate_mark_json: { mark_text: "ASTER PRIME" },
  classes_goods_json: { scope: { scope_kind: "partial" } },
  similarity_evidence_json: {
    version: "watch-similarity-v1",
    matched: true,
    word: [{ term: "ASTER", score: 0.87, contains: true }],
    phonetic: [{ term: "ASTER", term_code: "A236", candidate_code: "A236", matched: true }],
    device: { matched: false, profile_references: [], candidate_reference: null, supplied_evidence: null },
    class_overlap: [9, 42],
    proprietor_matches: [],
    jurisdiction_match: true,
    ai_advisory: true,
  },
  ai_advisory: true,
  advisory_notice: "Similarity scoring is advisory. Verify the official source.",
  source_url: PUBLICATION.source_url,
  source_status: "unavailable",
  hit_date: "2026-08-21",
  stale_source_alert: true,
  deadline_confirmation_state: "pending",
  disposition: "reviewing",
  disposition_reason: "Awaiting source",
  version: 2,
};

const WORKSPACE = {
  limit: 100,
  offset: 0,
  profiles: [PROFILE],
  profile_total: 1,
  paused_profile_total: 0,
  publications: [PUBLICATION, ZERO_HIT_PUBLICATION],
  publication_total: 2,
  hits: [HIT],
  hit_total: 1,
  hit_profiles: [],
  ingestion_runs: [],
  ingestion_run_total: 0,
  ingestion_run_limit: 20,
  handoffs: [],
  intake_profile_count: 1,
};

const DOCKET = { id: "docket-1", title: "ASTER mark", primary_identifier: "TM-9876543", record_type: "trademark" };

const USERS = {
  company_id: "company-1",
  company_slug: "aster",
  users: [
    { membership_id: "member-1", role: "owner", membership_active: true, user_id: "u-1", email: "ram@aster.example", full_name: "Ram Gupta", user_active: true, created_at: "2026-01-01" },
    { membership_id: "member-2", role: "member", membership_active: true, user_id: "u-2", email: "hari@aster.example", full_name: "Hari Rao", user_active: true, created_at: "2026-01-01" },
  ],
};

function readiness(blocked: string[]) {
  return {
    timezone: "Asia/Kolkata",
    workspace_available: true,
    manual_docketing_available: true,
    features: [{
      feature_id: "watch_operations",
      available: blocked.length === 0,
      reason: blocked[0] ?? "available",
      blocked_reasons: blocked,
      owner: "product-ip",
      required_capabilities: ["ip:watch_manage"],
      missing_capabilities: [],
      entitlement_key: "ip_watch",
      entitled: !blocked.includes("missing_entitlement"),
      rollout_flag: "ip_watch_enabled",
      rollout_enabled: !blocked.includes("rollout_disabled"),
      rollout_expires_at: null,
      manual_fallback_feature_id: "manual_docketing",
      blocked_by_incident_id: null,
    }],
  };
}

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

// Mutation tests query only inside their own render container. If a test ever
// overruns its deadline, cleanup() empties that container and the abandoned
// user flow fails on its next query instead of driving the next test's page.
function feedStatus(overrides: Record<string, unknown> = {}) {
  return {
    source_key: "ipindia-tm-journal",
    listing_url: "https://search.ipindia.gov.in/IPOJournal/Journal/Trademark",
    attribution: "Office of the Controller General of Patents, Designs and Trade Marks, Government of India (ipindia.gov.in)",
    global_enabled: true,
    setting: null,
    last_check: null,
    documents: [],
    review_items: [],
    review_total: 0,
    ...overrides,
  };
}

const FEED_PDF = "https://search.ipindia.gov.in/IPOJournal/Journal/ViewJournal?FileName=ipo-docs%5CTMR%5C2287%5CClass%201-9.pdf";

function renderWatchPage() {
  const view = render(<IpJournalWatchPage />, { wrapper: wrapper() });
  return within(view.container);
}

// One paste per field: the field still receives focus and a real input event,
// but the page re-renders once per field instead of once per character.
async function enterText(user: UserEvent, field: HTMLElement, value: string) {
  await user.click(field);
  await user.paste(value);
  expect(field).toHaveDisplayValue(value);
}

async function chooseScopeDocket(user: UserEvent, page: ReturnType<typeof renderWatchPage>) {
  const scope = await page.findByRole<HTMLSelectElement>("combobox", { name: "Docket scope" });
  await waitFor(() => expect(scope).toBeEnabled());
  await user.selectOptions(scope, "docket-1");
  return scope;
}

async function fillLawyerCapture(user: UserEvent, page: ReturnType<typeof renderWatchPage>, classes: string) {
  await enterText(user, page.getByLabelText("Journal number"), "2187");
  await user.type(page.getByLabelText("Journal date"), "2026-10-27");
  await enterText(user, page.getByLabelText("Registry application number"), "BUG014-CAPTURE-1");
  await enterText(user, page.getByLabelText("Published word mark"), "ZQXV CAPTURE");
  await enterText(user, page.getByLabelText("Published Nice classes"), classes);
  await enterText(user, page.getByLabelText("Official source URL"), "https://search.ipindia.gov.in/IPOJournal/Journal/ViewJournal");
  await enterText(user, page.getByLabelText("Source page"), "45");
}

describe("IP journal watch page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capabilityMock.mockReturnValue(true);
    docketsMock.mockResolvedValue({ dockets: [DOCKET], count: 1, has_more: false, next_cursor: null, total_count: 1 });
    docketMock.mockResolvedValue(DOCKET);
    coreMock.mockResolvedValue({
      assets: [{ id: "asset-1", title: "ASTER" }],
      applications: [{ id: "application-1", asset_id: "asset-1", office: "IP India", jurisdiction: "IN", filing_phase: "filed" }],
      proceedings: [],
      identifiers: [{ application_id: "application-1", identifier_kind: "application", raw_value: "TM-9876543", effective_until: null }],
    });
    workspaceMock.mockResolvedValue(WORKSPACE);
    searchMock.mockResolvedValue({ publications: [ZERO_HIT_PUBLICATION, PUBLICATION] });
    readinessMock.mockResolvedValue(readiness(["rollout_disabled"]));
    usersMock.mockResolvedValue(USERS);
    feedStatusMock.mockResolvedValue(feedStatus());
  });

  it("IPLF-052C turns the public journal feed on for the workspace and reports it honestly", async () => {
    const user = userEvent.setup();
    readinessMock.mockResolvedValue(readiness([]));
    feedUpdateMock.mockResolvedValue(feedStatus({
      setting: { enabled: true, version: 1, run_as_membership_id: "member-1", updated_by_membership_id: "member-1", updated_at: "2026-11-22T06:00:00Z" },
    }));
    const page = renderWatchPage();
    const panel = await page.findByTestId("journal-feed");
    expect(await within(panel).findByText("Off")).toBeVisible();
    expect(within(panel).getByText(/require a CAPTCHA and are not automated/)).toBeVisible();
    const automated = page.getByTestId("watch-readiness-automated");
    expect(within(automated).getByText("No journal source connected")).toBeVisible();
    await user.click(within(panel).getByRole("button", { name: "Turn on for this workspace" }));
    await waitFor(() => expect(feedUpdateMock).toHaveBeenCalledWith({ enabled: true, expectedVersion: null }));
    expect(await within(panel).findByText("On")).toBeVisible();
    expect(within(panel).getByRole("button", { name: "Turn off for this workspace" })).toBeVisible();
    expect(await within(automated).findByText("Public Trade Marks Journal feed on")).toBeVisible();
  });

  it("IPLF-052C lists journal files and review spans with their official pages", async () => {
    capabilityMock.mockImplementation((capability: string) => capability !== "ip:watch_manage");
    feedStatusMock.mockResolvedValue(feedStatus({
      global_enabled: false,
      setting: { enabled: true, version: 2, run_as_membership_id: "member-1", updated_by_membership_id: "member-1", updated_at: "2026-11-22T06:00:00Z" },
      last_check: { status: "refused", reason_code: "challenge_detected", http_status: 200, issues_listed: 0, documents_discovered: 0, checked_at: "2026-11-22T06:00:00Z" },
      documents: [{
        id: "doc-1", journal_number: "2287", journal_date: "2026-11-16", available_on: "2026-11-16",
        file_name: "ipo-docs/IPIndia_Docs/TMR/2026/2287/Class 1-9.pdf", source_url: FEED_PDF, status: "needs_review",
        attempts: 1, content_sha256: "a".repeat(64), byte_size: 1024, page_count: 1129, entry_count: 1102,
        review_count: 1, parser_version: "ipindia-tmj-pdf-v1", error_code: null, retrieved_at: "2026-11-22T06:00:00Z",
        workspace_status: "completed", workspace_entries_compared: 1102,
      }],
      review_items: [{
        id: "entry-1", document_id: "doc-1", journal_number: "2287", journal_date: "2026-11-16", page_start: 282,
        page_end: 283, journal_page: "5693", review_reason: "mark_text_unreliable", application_number: "6500001",
        source_url: `${FEED_PDF}#page=282`,
      }],
      review_total: 1,
    }));
    const page = renderWatchPage();
    const panel = await page.findByTestId("journal-feed");
    expect(await within(panel).findByText("On, paused by CaseOps")).toBeVisible();
    expect(within(panel).getByTestId("journal-feed-paused")).toHaveTextContent("no journal is downloaded");
    expect(within(panel).getByTestId("journal-feed-last-check")).toHaveTextContent("CAPTCHA or bot check");
    expect(within(panel).queryByRole("button", { name: /Turn (on|off)/ })).toBeNull();
    expect(within(panel).getByText("Compared with your profiles")).toBeVisible();
    expect(within(panel).getByRole("link", { name: /Official PDF/ })).toHaveAttribute("href", FEED_PDF);
    const review = within(panel).getByTestId("journal-feed-review");
    expect(within(review).getByRole("link", { name: "Journal 2287, PDF pages 282-283" })).toHaveAttribute("href", `${FEED_PDF}#page=282`);
    expect(review).toHaveTextContent("mark text unreliable");
  });

  it("B4-ADJ-05 states each list's total and reads the next page of hits, profiles and entries", async () => {
    const user = userEvent.setup();
    const hit = (index: number) => ({ ...HIT, id: `hit-${index}`, duplicate_of_hit_id: null, candidate_mark_json: { mark_text: `CANDIDATE ${index}` } });
    const profile = (index: number) => ({ ...PROFILE, id: `profile-${index}`, name: `Profile ${index}` });
    // Pages of 5 over 8 rows: the reader must cross into the second page.
    workspaceMock.mockImplementation(async (_docket: string | null, { offset }: { offset: number }) => ({
      ...WORKSPACE,
      limit: 5,
      offset,
      profiles: Array.from({ length: offset ? 3 : 5 }, (_, index) => profile(offset + index)),
      profile_total: 8,
      paused_profile_total: 0,
      hits: Array.from({ length: offset ? 3 : 5 }, (_, index) => hit(offset + index)),
      hit_total: 8,
      // The hits' profile is not on the loaded profile page; it comes with them.
      hit_profiles: offset ? [] : [PROFILE],
      publications: [PUBLICATION, ZERO_HIT_PUBLICATION],
      publication_total: 2,
      ingestion_runs: Array.from({ length: 20 }, (_, index) => ({ id: `run-${index}`, idempotency_key: `manual-${index}`, provider_key: "ipindia-journal-manual", status: "succeeded", publications_created: 1, publications_seen: 1, duplicate_hits: 0, hits_created: 0, stale_source_alert: false, cost_minor: 0, currency: "INR", error_redacted: null, started_at: "2026-10-01T00:00:00Z" })),
      ingestion_run_total: 45,
    }));
    const page = renderWatchPage();
    expect(await page.findByText("Showing 5 of 8 hits.")).toBeVisible();
    expect(page.queryByTestId("watch-hit-hit-7")).toBeNull();
    expect(page.queryByText("Profile not visible to you")).toBeNull();
    await user.click(page.getByRole("button", { name: "Load more hits" }));
    await waitFor(() => expect(workspaceMock).toHaveBeenLastCalledWith(null, { offset: 5 }));
    expect(await page.findByText("8 hits.")).toBeVisible();
    expect(page.getByTestId("watch-hit-hit-7")).toBeVisible();
    expect(page.queryByRole("button", { name: "Load more hits" })).toBeNull();

    await user.click(page.getByRole("button", { name: "Profiles" }));
    expect(await page.findByText("8 watch profiles.")).toBeVisible();
    expect(page.getByTestId("watch-profile-profile-7")).toBeVisible();
    await user.click(page.getByRole("button", { name: "Runs" }));
    expect(await page.findByTestId("watch-runs-cap")).toHaveTextContent("The 20 most recent of 45 runs are shown.");
  });

  it("fails closed without IP read access", () => {
    capabilityMock.mockReturnValue(false);
    render(<IpJournalWatchPage />, { wrapper: wrapper() });
    expect(screen.getByText("IP access required")).toBeVisible();
    expect(workspaceMock).not.toHaveBeenCalled();
  });

  it("shows correction lineage, source failure blocking, captured evidence and advisory evidence", async () => {
    render(<IpJournalWatchPage />, { wrapper: wrapper() });
    expect(await screen.findByRole("heading", { name: "ASTER PRIME" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Open source" })).toHaveAttribute("href", PUBLICATION.source_url);
    expect(screen.getByText(/Final source-dependent dispositions are blocked/)).toBeVisible();
    expect(screen.getByText("An earlier hit on this application is outside the current docket scope.")).toBeVisible();
    expect(screen.getByText("AI assistance is advisory.")).toBeVisible();
    // BUG-014: the comparison is labelled fields, never the stored JSON or an internal id.
    const similarity = screen.getByTestId("similarity-evidence");
    expect(within(similarity).getByText("ASTER: 87% similar, contained in the mark")).toBeVisible();
    expect(within(similarity).getByText("Class 9, 42")).toBeVisible();
    expect(within(similarity).getByText("Device similarity was suggested by AI (advisory only)")).toBeVisible();
    expect(document.body.textContent).not.toMatch(/class_overlap|hit-original|\{"/);
    // IP-WATCH-02: the evidence the lawyer captured is shown with the hit, not hidden.
    expect(screen.getByText(PUBLICATION.raw_evidence_json.extract_text)).toBeVisible();
    expect(screen.getByText("Only classes 9")).toBeVisible();
  });

  it("BUG-014 keeps All accessible dockets selected and never picks a docket by itself", async () => {
    const user = userEvent.setup();
    const page = renderWatchPage();
    const scope = await chooseScopeDocket(user, page);
    await waitFor(() => expect(workspaceMock).toHaveBeenLastCalledWith("docket-1", { offset: 0 }));
    await user.selectOptions(scope, "");
    await waitFor(() => expect(workspaceMock).toHaveBeenLastCalledWith(null, { offset: 0 }));
    expect(scope).toHaveValue("");
    expect(scope.selectedOptions[0]).toHaveTextContent("All accessible dockets");
  });

  it("names each automation gate instead of one generic sentence", async () => {
    readinessMock.mockResolvedValue(readiness(["missing_entitlement", "rollout_disabled"]));
    const page = renderWatchPage();
    const automated = await page.findByTestId("watch-readiness-automated");
    expect(await within(automated).findByText("Not in your plan")).toBeVisible();
    expect(within(automated).getByText("Paused by CaseOps")).toBeVisible();
    expect(within(automated).getByText(/CaseOps has not switched automated journal polling on yet\./)).toBeVisible();
    // Each closed gate says who can act on it.
    expect(within(automated).getByText(/A workspace owner can ask CaseOps to add journal watch to the plan\./)).toBeVisible();
    const manual = page.getByTestId("watch-readiness-manual");
    expect(within(manual).getByText("Available")).toBeVisible();
    expect(within(manual).getByText(/This is the manual path/)).toBeVisible();
  });

  it("BUG-014 never claims automated polling works when every readiness gate passes", async () => {
    readinessMock.mockResolvedValue(readiness([]));
    const page = renderWatchPage();
    const automated = await page.findByTestId("watch-readiness-automated");
    expect(await within(automated).findByText("No journal source connected")).toBeVisible();
    expect(within(automated).getByText(/No automated journal source is connected to CaseOps/)).toBeVisible();
    expect(within(automated).queryByText("Available")).toBeNull();
    expect(automated.textContent).not.toMatch(/polling is available|until it is available/i);
  });

  it("labels a linked journal application by mark and number and really selects the no-link option", async () => {
    const user = userEvent.setup();
    const page = renderWatchPage();
    await chooseScopeDocket(user, page);
    await user.click(page.getByRole("button", { name: "Journal intake" }));
    const application = await page.findByRole<HTMLSelectElement>("combobox", { name: "Linked trademark application" });
    await user.selectOptions(application, "application-1");
    expect(application).toHaveAccessibleDescription("ASTER · Application TM-9876543 · IP India · Filed");
    expect(document.getElementById(application.getAttribute("aria-describedby")!))
      .toHaveAttribute("data-selected-option-value", "application-1");
    await user.selectOptions(application, "");
    expect(application.value).toBe("");
    expect(application).not.toHaveAttribute("aria-describedby");
  });

  it("BUG-014 records the reported lawyer inputs ('Class 45', a goods row, an extract) with the exact API shape", async () => {
    const user = userEvent.setup();
    ingestMock.mockImplementation(async ({ publication }) => ({
      run: { id: "run-1", status: "succeeded", duplicate_hits: 0 },
      publications: [{ ...ZERO_HIT_PUBLICATION, id: "publication-new", ...publication, class_numbers_json: [45], raw_evidence_json: publication.raw_evidence }],
      hits: [],
      idempotent_replay: false,
    }));
    const page = renderWatchPage();
    await user.click(await page.findByRole("button", { name: "Journal intake" }));
    await fillLawyerCapture(user, page, "Class 45");
    await enterText(user, await page.findByLabelText("Class 45 goods/services as published"), "Legal services");
    await enterText(user, page.getByLabelText("Journal entry as published"), "Journal 2187 page 45: ZQXV CAPTURE, class 45.");
    await user.click(page.getByRole("button", { name: "Record and compare" }));
    await waitFor(() => expect(ingestMock).toHaveBeenCalledTimes(1));
    const call = ingestMock.mock.calls[0][0];
    expect(call.providerKey).toBe("ipindia-journal-manual");
    expect(call.costMinor).toBe(0);
    expect(call.publication).toEqual({
      application_id: null,
      journal_number: "2187",
      journal_date: "2026-10-27",
      publication_kind: "advertisement",
      application_number: "BUG014-CAPTURE-1",
      mark_text: "ZQXV CAPTURE",
      device_reference: null,
      proprietor_name: null,
      office: "IP India",
      jurisdiction: "IN",
      class_numbers: [45],
      goods_services: { "45": ["Legal services"] },
      publication_scope: { scope_kind: "full" },
      source_url: "https://search.ipindia.gov.in/IPOJournal/Journal/ViewJournal",
      source_page: "45",
      source_status: "available",
      source_retrieved_at: null,
      parser_version: "manual-journal-v1",
      attribution: { publisher: "IP India", capture_method: "manual" },
      raw_evidence: { capture_method: "manual", extract_text: "Journal 2187 page 45: ZQXV CAPTURE, class 45." },
      supersedes_publication_id: null,
      correction_reason: null,
    });
    const result = await page.findByTestId("journal-intake-result");
    expect(result).toHaveTextContent("Recorded: Journal 2187 · Application BUG014-CAPTURE-1 · ZQXV CAPTURE");
    expect(result).toHaveTextContent("journal extract captured · 0 new watch hits");
    // The form is submitted from its foot; the outcome is brought to the user.
    await waitFor(() => expect(result).toHaveFocus());
    expect(toastError).not.toHaveBeenCalled();
  });

  it("BUG-014 blocks a bad class token and empty evidence next to their fields without calling the API", async () => {
    const user = userEvent.setup();
    const page = renderWatchPage();
    await user.click(await page.findByRole("button", { name: "Journal intake" }));
    await fillLawyerCapture(user, page, "Class 30 - Biscuits");
    await user.click(page.getByRole("button", { name: "Record and compare" }));
    const classes = page.getByLabelText("Published Nice classes");
    await waitFor(() => expect(classes).toHaveAttribute("aria-invalid", "true"));
    expect(classes).toHaveAccessibleDescription(expect.stringContaining("\"Biscuits\" is not a Nice class number"));
    expect(classes).toHaveFocus();
    const extract = page.getByLabelText("Journal entry as published");
    expect(extract).toHaveAttribute("aria-invalid", "true");
    expect(extract).toHaveAccessibleDescription(expect.stringContaining("Capture the source evidence"));
    expect(page.getByTestId("journal-intake-error")).toHaveTextContent("Published Nice classes, Captured source evidence");
    expect(ingestMock).not.toHaveBeenCalled();
  });

  it("BUG-014 anchors the API's 422 errors under the fields that caused them", async () => {
    const user = userEvent.setup();
    ingestMock.mockRejectedValue(new ApiError(422, "Publications › Class numbers: List should have at least 1 item", {
      detail: "Publications › Class numbers: ...",
      errors: [
        { loc: ["body", "publications", 0, "goods_services", "45"], msg: "Input should be a valid list", type: "list_type" },
        { loc: ["body", "publications", 0, "raw_evidence"], msg: "Value error, Capture the source evidence: the journal entry as published.", type: "value_error" },
      ],
    }));
    const page = renderWatchPage();
    await user.click(await page.findByRole("button", { name: "Journal intake" }));
    await fillLawyerCapture(user, page, "45");
    await enterText(user, await page.findByLabelText("Class 45 goods/services as published"), "Legal services");
    await enterText(user, page.getByLabelText("Saved page reference"), "DMS 4410 / Journal 2187.pdf");
    await user.click(page.getByRole("button", { name: "Record and compare" }));
    const goods = page.getByLabelText("Class 45 goods/services as published");
    await waitFor(() => expect(goods).toHaveAttribute("aria-invalid", "true"));
    expect(goods).toHaveAccessibleDescription(expect.stringContaining("Input should be a valid list"));
    const extract = page.getByLabelText("Journal entry as published");
    expect(extract).toHaveAccessibleDescription(expect.stringContaining("Capture the source evidence: the journal entry as published."));
    expect(extract).not.toHaveAccessibleDescription(expect.stringContaining("Value error"));
    expect(toastError).not.toHaveBeenCalled();
  });

  it("BUG-014 offers the profile form instead of an intake that can only fail without an active profile", async () => {
    const user = userEvent.setup();
    workspaceMock.mockResolvedValue({ ...WORKSPACE, profiles: [], profile_total: 0, hits: [], hit_total: 0, intake_profile_count: 0 });
    const page = renderWatchPage();
    await user.click(await page.findByRole("button", { name: "Journal intake" }));
    expect(await page.findByText("No active watch profile to compare with")).toBeVisible();
    expect(page.queryByRole("button", { name: "Record and compare" })).toBeNull();
    // Recorded entries stay visible while the capture form is gated.
    expect(page.getByTestId("journal-entry-publication-zero")).toHaveTextContent("ZQXV TRIAGE PROBE");
    await user.click(page.getByRole("button", { name: "Create a watch profile" }));
    expect(await page.findByRole("button", { name: "Create profile" })).toBeVisible();
  });

  it.each([
    { action: "Pause", before: "active", after: "paused", beforeCount: 1, confirmedCount: 0 },
    { action: "Resume", before: "paused", after: "active", beforeCount: 0, confirmedCount: 3 },
  ])("keeps $action intake availability stable while the authoritative refetch notification is pending", async scenario => {
    const user = userEvent.setup();
    const initial = { ...WORKSPACE, limit: 1, profile_total: 6,
      profiles: [{ ...PROFILE, poll_status: scenario.before }], intake_profile_count: scenario.beforeCount };
    const confirmed = { ...initial,
      profiles: [{ ...PROFILE, poll_status: scenario.after, version: 2 }], intake_profile_count: scenario.confirmedCount };
    let finishRead!: (value: typeof confirmed) => void;
    const held = new Promise<typeof confirmed>(resolve => { finishRead = resolve; });
    workspaceMock.mockReset().mockResolvedValueOnce(initial).mockImplementation(() => held);
    statusMock.mockResolvedValue({ ...PROFILE, poll_status: scenario.after, version: 2,
      intake_profile_count: scenario.confirmedCount });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const notifications: Array<() => void> = [];
    const view = render(<QueryClientProvider client={client}><IpJournalWatchPage /></QueryClientProvider>);
    const page = within(view.container);
    try {
      await user.click(await page.findByRole("button", { name: /^Profiles$/ }));
      const card = await page.findByTestId("watch-profile-profile-1");
      await user.click(within(card).getByRole("button", { name: new RegExp(`^${scenario.action}$`) }));
      const expectedBadge = scenario.after.charAt(0).toUpperCase() + scenario.after.slice(1);
      await waitFor(() => expect(within(card).getByText(expectedBadge, { exact: true })).toBeVisible());
      expect(workspaceMock).toHaveBeenCalledTimes(2);
      const key = ["ip", "watch", ""];
      expect(client.getQueryState(key)?.fetchStatus).toBe("fetching");
      await user.click(page.getByRole("button", { name: /^Journal intake$/ }));
      const assertAvailability = () => {
        expect(page.getByTestId("journal-entry-publication-zero")).toHaveTextContent("ZQXV TRIAGE PROBE");
        if (scenario.confirmedCount === 0) {
          expect(page.getByText("No active watch profile to compare with")).toBeVisible();
          expect(page.queryByRole("button", { name: /^Record and compare$/ })).toBeNull();
        } else {
          expect(page.getByRole("heading", { name: /^Manual official-journal intake$/ })).toBeVisible();
          expect(page.getByText(/compared with 3 active watch profiles across every docket/)).toBeVisible();
        }
      };
      assertAvailability();
      const query = client.getQueryCache().find({ queryKey: key, exact: true });
      expect(query?.promise).toBeDefined();
      notifyManager.setScheduler(callback => {
        expect(notifications.length).toBeLessThan(8);
        notifications.push(callback);
      });
      await act(async () => { finishRead(confirmed); await query!.promise; });
      expect(client.getQueryState(key)?.status).toBe("success");
      expect(client.getQueryState(key)?.fetchStatus).toBe("idle");
      expect(notifications.length).toBeGreaterThan(0);
      assertAvailability();
      await act(async () => { notifications.splice(0).forEach(callback => callback()); });
      assertAvailability();
    } finally {
      try { view.unmount(); } finally {
        finishRead(confirmed);
        try { client.clear(); } finally {
          notifications.length = 0;
          notifyManager.setScheduler(defaultScheduler);
        }
      }
    }
    expect(client.getQueryCache().getAll()).toHaveLength(0);
  });

  it("BUG-014 shows recorded entries to a reader whose role cannot capture", async () => {
    const user = userEvent.setup();
    capabilityMock.mockImplementation((capability: string) => capability !== "ip:watch_manage");
    const page = renderWatchPage();
    await user.click(await page.findByRole("button", { name: "Journal intake" }));
    expect(await page.findByText("Your role cannot record journal entries")).toBeVisible();
    expect(page.getByTestId("journal-entry-publication-zero")).toHaveTextContent("ZQXV TRIAGE PROBE");
    expect(page.getByTestId("journal-entry-publication-1")).toHaveTextContent("ASTER PRIME");
    expect(page.queryByRole("button", { name: "Record and compare" })).toBeNull();
    expect(searchMock).not.toHaveBeenCalled();
  });

  it("BUG-014 lists a zero-hit capture as a correctable entry", async () => {
    const user = userEvent.setup();
    const page = renderWatchPage();
    await user.click(await page.findByRole("button", { name: "Journal intake" }));
    expect(await page.findByTestId("journal-entry-publication-zero")).toHaveTextContent("ZQXV TRIAGE PROBE");
    await user.selectOptions(page.getByLabelText("Publication kind"), "correction");
    const predecessor = page.getByRole<HTMLSelectElement>("combobox", { name: "Journal entry being corrected" });
    // Options come from the server-side search (every entry the user may see), not the workspace page.
    await waitFor(() => expect(predecessor).toBeEnabled());
    expect(searchMock).toHaveBeenLastCalledWith("");
    expect(Array.from(predecessor.options, (option) => option.value)).toEqual(["", "publication-zero", "publication-1"]);
    await user.selectOptions(predecessor, "publication-zero");
    expect(predecessor).toHaveValue("publication-zero");
    // The API refuses a correction with another application number, so it is filled in and locked.
    const applicationNumber = page.getByLabelText("Registry application number");
    expect(applicationNumber).toHaveValue("BUG014-TRIAGE-20261031");
    expect(applicationNumber).toHaveAttribute("readonly");
    expect(applicationNumber).toHaveAccessibleDescription(expect.stringContaining("Kept from the entry being corrected"));
    searchMock.mockResolvedValue({ publications: [] });
    await enterText(user, page.getByLabelText("Find the entry being corrected"), "nothing like it");
    await waitFor(() => expect(searchMock).toHaveBeenLastCalledWith("nothing like it"));
    // The chosen entry stays an option even when the new search does not return it.
    await waitFor(() => expect(Array.from(predecessor.options, (option) => option.value)).toEqual(["", "publication-zero"]));
    expect(predecessor).toHaveValue("publication-zero");
  });

  it("BUG-014 says when nothing visible can be corrected and keeps the submit disabled", async () => {
    const user = userEvent.setup();
    searchMock.mockResolvedValue({ publications: [] });
    const page = renderWatchPage();
    await user.click(await page.findByRole("button", { name: "Journal intake" }));
    await user.selectOptions(await page.findByLabelText("Publication kind"), "correction");
    expect(await page.findByText(/No journal entry you can see is recorded yet/)).toBeVisible();
    expect(page.getByRole("combobox", { name: "Journal entry being corrected" })).toBeDisabled();
    expect(page.getByRole("button", { name: "Record and compare" })).toBeDisabled();
  });

  it("BUG-014 points a conflicting re-capture at the recorded entry instead of advising a correction", async () => {
    const user = userEvent.setup();
    ingestMock.mockRejectedValue(new ApiError(
      409,
      "Journal 2187, application BUG014-TRIAGE-20261031 is already recorded with different details or evidence. The first capture is kept unchanged. Review the recorded entry; record a correction or re-advertisement only if the journal itself published one.",
      { type: "journal_entry_already_recorded", publication_id: "publication-zero" },
      "journal_entry_already_recorded",
    ));
    const page = renderWatchPage();
    await user.click(await page.findByRole("button", { name: "Journal intake" }));
    await fillLawyerCapture(user, page, "45");
    await enterText(user, page.getByLabelText("Journal entry as published"), "A different extract.");
    await user.click(page.getByRole("button", { name: "Record and compare" }));
    expect(await page.findByTestId("journal-intake-error")).toHaveTextContent("is already recorded");
    const recorded = await page.findByTestId("journal-already-recorded");
    expect(await within(recorded).findByText(/Journal 2187 · .* · Application BUG014-TRIAGE-20261031 · ZQXV TRIAGE PROBE/)).toBeVisible();
    expect(searchMock).toHaveBeenCalledWith("BUG014-CAPTURE-1");
  });

  it("B4-ADJ-20 shows a manual-only profile as unscheduled, never as checked by a scheduler", async () => {
    const user = userEvent.setup();
    const page = renderWatchPage();
    await user.click(await page.findByRole("button", { name: "Profiles" }));
    const card = await page.findByTestId("watch-profile-profile-1");
    expect(within(card).getByText("Scheduled check")).toBeVisible();
    expect(within(card).getByText("None: manual intake only")).toBeVisible();
    expect(within(card).getByText("Last journal entry compared")).toBeVisible();
    expect(within(card).queryByText("Next check")).not.toBeInTheDocument();
    expect(within(card).queryByText("Last checked")).not.toBeInTheDocument();
  });

  it("BUG-014 shows a confirmed review and pause at once, ignores a read begun before the pause, and resumes with the returned version", async () => {
    // Production: a workspace read takes about 5 s, and a read started by the
    // review finished after the pause with the profile still active, so the
    // card said "active" for about 12 s after the server had paused it.
    const user = userEvent.setup();
    const hit = { ...HIT, source_status: "available" };
    const loaded = { ...WORKSPACE, hits: [hit], publications: [{ ...PUBLICATION, source_status: "available" }] };
    let finishReadBegunBeforePause: (value: unknown) => void = () => {};
    workspaceMock
      .mockResolvedValueOnce(loaded)
      .mockImplementationOnce(() => new Promise((resolve) => { finishReadBegunBeforePause = resolve; }))
      .mockImplementation(() => new Promise(() => {}));
    decideHitMock.mockResolvedValue({ ...hit, disposition: "not_relevant", disposition_reason: "Different goods.", version: 3 });
    const paused = { ...PROFILE, poll_status: "paused", pause_reason: "Paused by an authorized journal-watch operator.", version: 2 };
    statusMock
      .mockResolvedValueOnce({ ...paused, intake_profile_count: 0 })
      .mockResolvedValueOnce({ ...paused, poll_status: "active", pause_reason: null, version: 3, intake_profile_count: 1 });
    const page = renderWatchPage();

    await user.selectOptions(await page.findByLabelText("Disposition"), "not_relevant");
    await user.clear(page.getByLabelText("Reason"));
    await enterText(user, page.getByLabelText("Reason"), "Different goods.");
    await user.click(page.getByLabelText(/I opened and confirmed/));
    await user.click(page.getByRole("button", { name: "Record review" }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Attorney review recorded."));
    expect(within(page.getByTestId(`watch-hit-${HIT.id}`)).getByText("Not relevant")).toBeVisible();
    expect(workspaceMock).toHaveBeenCalledTimes(2);

    await user.click(page.getByRole("button", { name: "Profiles" }));
    const card = await page.findByTestId("watch-profile-profile-1");
    await user.click(within(card).getByRole("button", { name: "Pause" }));
    await waitFor(() => expect(within(card).getByText("Paused", { exact: true })).toBeVisible());
    expect(statusMock.mock.calls[0][0]).toMatchObject({ profileId: PROFILE.id, expectedVersion: 1, pollStatus: "paused" });

    // The read begun before the pause now returns the profile as active; it must not land.
    finishReadBegunBeforePause(loaded);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(within(card).getByText("Paused", { exact: true })).toBeVisible();
    expect(within(card).queryByText("Active", { exact: true })).not.toBeInTheDocument();

    // Resume is enabled at once and sends the version the server returned.
    await user.click(within(card).getByRole("button", { name: "Resume" }));
    await waitFor(() => expect(statusMock).toHaveBeenCalledTimes(2));
    expect(statusMock.mock.calls[1][0]).toMatchObject({ profileId: PROFILE.id, expectedVersion: 2, pollStatus: "active" });
    await waitFor(() => expect(within(card).getByText("Active", { exact: true })).toBeVisible());
    expect(toastError).not.toHaveBeenCalled();
  });

  it("creates criteria, frequency, recipients chosen by name, and cost policy", async () => {
    const user = userEvent.setup();
    createProfileMock.mockResolvedValue(PROFILE);
    const page = renderWatchPage();
    await user.click(await page.findByRole("button", { name: "Profiles" }));
    const docket = await page.findByRole<HTMLSelectElement>("combobox", { name: "Docket" });
    await waitFor(() => expect(docket).toBeEnabled());
    await user.selectOptions(docket, "docket-1");
    await enterText(user, page.getByLabelText("Profile name"), "ACME class and word watch");
    await enterText(user, page.getByLabelText("Word terms"), "ACME, ACME PRIME");
    await enterText(user, page.getByLabelText("Nice classes"), "Class 9, 42");
    expect(page.queryByLabelText(/membership/i)).toBeNull();
    const chosen = page.getByRole("list", { name: "Chosen recipients" });
    expect(await within(chosen).findByText("Ram Gupta — ram@aster.example")).toBeVisible();
    const picker = page.getByRole<HTMLSelectElement>("combobox", { name: "Add a recipient" });
    await waitFor(() => expect(picker).toBeEnabled());
    expect(Array.from(picker.options, (option) => option.value)).toEqual(["", "member-2"]);
    await user.selectOptions(picker, "member-2");
    await user.click(page.getByRole("button", { name: "Add recipient" }));
    expect(await within(chosen).findByText("Hari Rao — hari@aster.example")).toBeVisible();
    await user.selectOptions(page.getByLabelText("Frequency"), "daily");
    await user.clear(page.getByLabelText("Max cost per period (paise)"));
    await enterText(user, page.getByLabelText("Max cost per period (paise)"), "250");
    await user.click(page.getByRole("button", { name: "Create profile" }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Watch profile created."));
    expect(createProfileMock).toHaveBeenCalledTimes(1);
    expect(createProfileMock.mock.calls[0][0]).toEqual({
      docketId: "docket-1",
      name: "ACME class and word watch",
      providerKey: "manual-journal",
      wordTerms: ["ACME", "ACME PRIME"],
      phoneticTerms: [],
      deviceReferences: [],
      classNumbers: [9, 42],
      proprietorTerms: [],
      jurisdictions: ["IN"],
      frequency: "daily",
      recipientMembershipIds: ["member-1", "member-2"],
      maxCostMinorPerPeriod: 250,
      costCurrency: "INR",
    });
    expect(toastError).not.toHaveBeenCalled();
    await waitFor(() => expect(page.getByRole("button", { name: "Create profile" })).toBeEnabled());
  });

  it("disables adding a recipient when every active colleague already is one", async () => {
    const user = userEvent.setup();
    usersMock.mockResolvedValue({ ...USERS, users: [USERS.users[0]] });
    const page = renderWatchPage();
    await user.click(await page.findByRole("button", { name: "Profiles" }));
    expect(await within(page.getByRole("list", { name: "Chosen recipients" })).findByText("Ram Gupta — ram@aster.example")).toBeVisible();
    await waitFor(() => expect(page.getByRole("combobox", { name: "Add a recipient" })).toBeDisabled());
    expect(page.getByRole("button", { name: "Add recipient" })).toBeDisabled();
    expect(page.getByText("No other colleague is available to choose.")).toBeVisible();
  });

  it("BUG-014 refuses an unknown jurisdiction at the field and sends canonical codes", async () => {
    const user = userEvent.setup();
    createProfileMock.mockResolvedValue(PROFILE);
    const page = renderWatchPage();
    await user.click(await page.findByRole("button", { name: "Profiles" }));
    const docket = await page.findByRole<HTMLSelectElement>("combobox", { name: "Docket" });
    await waitFor(() => expect(docket).toBeEnabled());
    await user.selectOptions(docket, "docket-1");
    await enterText(user, page.getByLabelText("Profile name"), "Jurisdiction watch");
    await enterText(user, page.getByLabelText("Word terms"), "ZQXV");
    const jurisdictions = page.getByLabelText("Jurisdictions");
    await user.clear(jurisdictions);
    await enterText(user, jurisdictions, "India, Narnia");
    await user.click(page.getByRole("button", { name: "Create profile" }));
    await waitFor(() => expect(jurisdictions).toHaveAttribute("aria-invalid", "true"));
    expect(jurisdictions).toHaveAccessibleDescription(expect.stringContaining("\"Narnia\" is not a recognised jurisdiction"));
    expect(createProfileMock).not.toHaveBeenCalled();
    await user.clear(jurisdictions);
    await enterText(user, jurisdictions, "UK");
    expect(page.getByTestId("profile-jurisdiction-note")).toHaveTextContent("will not match those entries");
    await user.clear(jurisdictions);
    await enterText(user, jurisdictions, "India");
    await user.click(page.getByRole("button", { name: "Create profile" }));
    await waitFor(() => expect(createProfileMock).toHaveBeenCalledTimes(1));
    expect(createProfileMock.mock.calls[0][0].jurisdictions).toEqual(["IN"]);
  });

  it("BUG-014 never drops a profile class token silently", async () => {
    const user = userEvent.setup();
    const page = renderWatchPage();
    await user.click(await page.findByRole("button", { name: "Profiles" }));
    const docket = await page.findByRole<HTMLSelectElement>("combobox", { name: "Docket" });
    await waitFor(() => expect(docket).toBeEnabled());
    await user.selectOptions(docket, "docket-1");
    await enterText(user, page.getByLabelText("Profile name"), "Biscuit watch");
    await enterText(user, page.getByLabelText("Nice classes"), "Class 30, 4x");
    await user.click(page.getByRole("button", { name: "Create profile" }));
    const classes = page.getByLabelText("Nice classes");
    await waitFor(() => expect(classes).toHaveAttribute("aria-invalid", "true"));
    expect(classes).toHaveAccessibleDescription(expect.stringContaining("\"4x\" is not a Nice class number"));
    expect(createProfileMock).not.toHaveBeenCalled();
  });

  it("records source-confirmed review and creates a canonical opposition handoff", async () => {
    const user = userEvent.setup();
    const relevant = { ...HIT, source_status: "available", disposition: "relevant", version: 3 };
    workspaceMock.mockResolvedValue({ ...WORKSPACE, hits: [relevant], publications: [{ ...PUBLICATION, source_status: "available" }] });
    decideHitMock.mockResolvedValue(relevant);
    createHandoffMock.mockResolvedValue({ id: "handoff-1", hit_id: HIT.id, handoff_kind: "opposition", status: "completed", target_type: "ip_proceeding" });
    const page = renderWatchPage();
    await chooseScopeDocket(user, page);
    await user.selectOptions(await page.findByLabelText("Disposition"), "relevant");
    await user.clear(page.getByLabelText("Reason"));
    await enterText(user, page.getByLabelText("Reason"), "Official journal confirms overlapping classes.");
    await user.click(page.getByLabelText(/I opened and confirmed/));
    await user.click(page.getByRole("button", { name: "Record review" }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Attorney review recorded."));
    expect(decideHitMock).toHaveBeenCalledTimes(1);
    expect(decideHitMock.mock.calls[0][0]).toEqual({
      hitId: HIT.id,
      expectedVersion: 3,
      disposition: "relevant",
      reason: "Official journal confirms overlapping classes.",
      sourceConfirmed: true,
    });
    await waitFor(() => expect(page.getByRole("button", { name: "Record review" })).toBeEnabled());
    const application = await page.findByRole<HTMLSelectElement>("combobox", { name: "Application" });
    await waitFor(() => expect(application).toHaveValue("application-1"));
    expect(application).toHaveAccessibleDescription("ASTER · Application TM-9876543 · IP India · Filed");
    await user.click(page.getByRole("button", { name: "Create opposition" }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Opposition created without re-entry."));
    expect(createHandoffMock).toHaveBeenCalledTimes(1);
    expect(createHandoffMock.mock.calls[0][0]).toEqual({
      hitId: HIT.id,
      handoffKind: "opposition",
      applicationId: "application-1",
      title: "Review ASTER PRIME",
      matterCode: null,
      dueOn: null,
      assigneeMembershipId: "member-1",
      notes: null,
    });
    expect(toastError).not.toHaveBeenCalled();
    await waitFor(() => expect(page.getByRole("button", { name: "Create opposition" })).toBeEnabled());
  });

  it("B4-ADJ-02 starts an opposition handoff with no linked application when the journal entry names none", async () => {
    const user = userEvent.setup();
    const relevant = { ...HIT, source_status: "available", disposition: "relevant", version: 3 };
    workspaceMock.mockResolvedValue({
      ...WORKSPACE, hits: [relevant],
      publications: [{ ...PUBLICATION, application_id: null, source_status: "available" }],
    });
    createHandoffMock.mockResolvedValue({ id: "handoff-1", hit_id: HIT.id, handoff_kind: "opposition", status: "completed", target_type: "ip_proceeding" });
    const page = renderWatchPage();
    await chooseScopeDocket(user, page);
    const application = await page.findByRole<HTMLSelectElement>("combobox", { name: "Application" });
    // The docket's application is offered, never chosen for the lawyer.
    expect(Array.from(application.options, (option) => option.value)).toEqual(["", "application-1"]);
    expect(application).toHaveValue("");
    await user.click(page.getByRole("button", { name: "Create opposition" }));
    await waitFor(() => expect(createHandoffMock).toHaveBeenCalledTimes(1));
    expect(createHandoffMock.mock.calls[0][0]).toMatchObject({ handoffKind: "opposition", applicationId: null });
  });
});
