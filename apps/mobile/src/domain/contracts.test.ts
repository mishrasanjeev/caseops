import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canAddNote,
  ContractError,
  dateOnly,
  decodeAgenda,
  decodeDraft,
  decodeMatter,
  decodeMatterPage,
  decodeToday,
  decodeWorkspace,
  displayDay,
  localDay,
  shiftDay,
} from "./contracts.ts";
import {
  draftFixture,
  matterFixture,
  noteFixture,
  todayFixture,
  workspaceFixture,
} from "./test-fixtures.ts";

test("matter claim and tags preserve exact returned read facts without sharing mutable tags", () => {
  const tags = [
    { id: "tag-first", company_id: "company-test", name: "Urgent – न्याय" },
    { id: "tag-last", company_id: "company-test", name: "界".repeat(120) },
  ];
  const raw = matterFixture({
    company_id: "company-test",
    claim_amount_minor: Number.MAX_SAFE_INTEGER,
    claim_currency: "KWD",
    claim_amount_notes: "Recorded amount; no currency exponent inferred",
    tags,
  });
  const result = decodeMatter(raw);
  assert.deepEqual(result.claim, {
    amountMinor: Number.MAX_SAFE_INTEGER,
    currency: "KWD",
    notes: "Recorded amount; no currency exponent inferred",
  });
  assert.deepEqual(result.tags, tags.map(({ id, name }) => ({ id, name })));
  tags[0].name = "Changed transport object";
  tags.pop();
  assert.equal(result.tags?.length, 2);
  assert.equal(result.tags?.[0].name, "Urgent – न्याय");
});

test("matter absent additive facts differ from null zero and an explicitly empty tag list", () => {
  const old = decodeMatter(matterFixture());
  assert.equal(old.claim, null);
  assert.equal(old.tags, null);
  for (const amount of [null, 0]) {
    const result = decodeMatter(matterFixture({
      company_id: "company-test",
      claim_amount_minor: amount, claim_currency: "JPY",
      claim_amount_notes: null, tags: [],
    }));
    assert.deepEqual(result.claim, { amountMinor: amount, currency: "JPY", notes: null });
    assert.deepEqual(result.tags, []);
  }
});

test("matter supplied malformed or partial claim facts cannot masquerade as unavailable", () => {
  const base = {
    claim_amount_minor: 123, claim_currency: "INR", claim_amount_notes: null,
  };
  const bad = [
    { claim_amount_minor: undefined }, { claim_amount_minor: -1 },
    { claim_amount_minor: 0.5 }, { claim_amount_minor: NaN },
    { claim_amount_minor: Infinity }, { claim_amount_minor: Number.MAX_SAFE_INTEGER + 1 },
    { claim_amount_minor: "123" }, { claim_currency: null },
    { claim_currency: "inr" }, { claim_currency: "INRR" },
    { claim_currency: "I R" }, { claim_amount_notes: 1 },
    { claim_amount_notes: "x".repeat(20001) },
  ];
  for (const delta of bad)
    assert.throws(() => decodeMatter(matterFixture({ ...base, ...delta })), ContractError);
  for (const field of Object.keys(base)) {
    const partial: Record<string, unknown> = { ...base };
    delete partial[field];
    assert.throws(() => decodeMatter(matterFixture(partial)), ContractError);
  }
});

test("matter tags reject foreign duplicate malformed and oversized lists rather than truncate", () => {
  const tag = { id: "tag-test", company_id: "company-test", name: "Recorded tag" };
  for (const tags of [
    null, undefined, {}, [null], [{ ...tag, company_id: "foreign-company" }],
    [{ ...tag, id: "" }], [{ ...tag, name: " " }], [{ ...tag, name: 5 }],
    [{ ...tag, name: "x".repeat(121) }], [tag, { ...tag, name: "A second label" }],
    Array.from({ length: 1001 }, (_, i) => ({ ...tag, id: "tag-" + i })),
  ])
    assert.throws(() => decodeMatter(matterFixture({ company_id: "company-test", tags })), ContractError);
  assert.throws(() => decodeMatter(matterFixture({ tags: [tag] })), ContractError);
  const all = Array.from({ length: 1000 }, (_, i) => ({ ...tag, id: "tag-" + i, name: "Tag " + i }));
  assert.deepEqual(
    decodeMatter(matterFixture({ company_id: "company-test", tags: all })).tags,
    all.map(({ id, name }) => ({ id, name })),
  );
});

test("matter Unicode tag boundaries and retained notes follow storage and bounded read semantics", () => {
  const tag = { id: "tag-test", company_id: "company-test", name: "😀".repeat(120) };
  const base = {
    company_id: "company-test", claim_amount_minor: null,
    claim_currency: "INR", tags: [tag],
  };
  for (const notes of ["😀".repeat(2000), "😀".repeat(2001), "x".repeat(2500), "😀".repeat(10000)]) {
    const raw = matterFixture({ ...base, claim_amount_notes: notes });
    const page = decodeMatterPage({ matters: [raw, matterFixture()], next_cursor: null });
    assert.equal(page.matters.length, 2);
    assert.equal(page.matters[0].claim?.notes, notes);
    assert.equal(page.matters[0].tags?.[0].name, tag.name);
    assert.equal(page.matters[1].claim, null);
  }
  assert.throws(() => decodeMatter(matterFixture({ ...base, claim_amount_notes: null,
    tags: [{ ...tag, name: "😀".repeat(121) }],
  })), ContractError);
  // Existing string() bounds the total UTF16 read extent; no write-form cap is reused.
  assert.throws(() => decodeMatter(matterFixture({ ...base,
    claim_amount_notes: "😀".repeat(10001),
  })), ContractError);
});

test("matter read facts survive the actual list and workspace projections with exact parent checks", () => {
  const raw = matterFixture({
    company_id: "company-test", claim_amount_minor: 1,
    claim_currency: "XTS", claim_amount_notes: "",
    tags: [{ id: "tag-one", name: "A recorded label", company_id: "company-test" }],
  });
  const direct = decodeMatter(raw);
  assert.deepEqual(decodeMatterPage({ matters: [raw], next_cursor: null }).matters[0], direct);
  assert.deepEqual(decodeWorkspace(workspaceFixture({ matter: raw }), raw.id).matter, direct);
  assert.throws(() => decodeWorkspace(workspaceFixture({ matter: raw }), "foreign-parent"), ContractError);
});


test("date-only legal dates reject impossible values without normalizing them", () => {
  assert.equal(dateOnly("2028-02-29"), "2028-02-29");
  for (const date of [
    "2026-02-29",
    "2026-04-31",
    "2026-13-01",
    "0000-01-01",
    "2026-10-24T00:00:00Z",
    "2026-1-02",
    null,
  ])
    assert.throws(() => dateOnly(date), ContractError);
});
test("day and week arithmetic preserve leap, year and DST boundaries", () => {
  assert.equal(shiftDay("2028-02-28", 1), "2028-02-29");
  assert.equal(shiftDay("2026-12-31", 1), "2027-01-01");
  assert.equal(shiftDay("2026-03-08", 7), "2026-03-15");
  assert.equal(shiftDay("2026-11-01", -1), "2026-10-31");
  assert.throws(() => shiftDay("2026-10-24", Infinity), ContractError);
  assert.throws(() => shiftDay("2026-10-24", 0.5), ContractError);
});
test("displayed day does not shift between distant device timezones", () => {
  const original = process.env.TZ;
  try {
    process.env.TZ = "Pacific/Honolulu";
    const west = displayDay("2026-10-24");
    process.env.TZ = "Pacific/Kiritimati";
    const east = displayDay("2026-10-24");
    assert.equal(west, east);
    assert.match(east, /24/);
  } finally {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  }
});
test("local Today default uses device day, not a truncated UTC instant", () => {
  const date = new Date(2026, 9, 24, 0, 1);
  assert.equal(localDay(date), "2026-10-24");
});
test("matter projection keeps additive identifiers and nullable legacy fields", () => {
  const matter = decodeMatter(
    matterFixture({
      temporary_e_case_number: "temp-1",
      filing_number: "filing-1",
      cnr_number: "CNR-test",
      court_name: null,
    }),
  );
  assert.equal(matter.temporary_e_case_number, "temp-1");
  assert.equal(matter.filing_number, "filing-1");
  assert.equal(matter.cnr_number, "CNR-test");
  assert.equal(matter.court_name, null);
});
test("missing lifecycle fact is not defaulted to an operational matter", () => {
  assert.throws(
    () => decodeMatter(matterFixture({ lifecycle_version: undefined })),
    ContractError,
  );
  for (const status of ["disposed", "closed", "unexpected-status"])
    assert.equal(canAddNote(decodeMatter(matterFixture({ status }))), false);
  for (const status of ["active", "intake", "on_hold"])
    assert.equal(canAddNote(decodeMatter(matterFixture({ status }))), true);
});
test("matter pagination validates actual rows and never fabricates a count", () => {
  const page = decodeMatterPage({
    matters: [matterFixture()],
    next_cursor: "signed-cursor",
    additive: "ignored",
  });
  assert.equal(page.matters.length, 1);
  assert.equal(page.next_cursor, "signed-cursor");
  assert.equal("total" in page, false);
  assert.throws(
    () =>
      decodeMatterPage({
        matters: Array.from({ length: 26 }, () => matterFixture()),
      }),
    ContractError,
  );
  assert.throws(() => decodeMatterPage({ matters: null }), ContractError);
});
test("Today absent streams are a contract failure, not a successful empty day", () => {
  assert.throws(
    () => decodeToday(todayFixture({ hearings_next_7d: undefined })),
    ContractError,
  );
  assert.throws(
    () => decodeToday(todayFixture({ tasks_due_or_overdue: "unavailable" })),
    ContractError,
  );
});
test("Today retains exact parent identities, date and undated work without invented scope", () => {
  const today = decodeToday(
    todayFixture({
      hearings_next_7d: [
        {
          id: "hearing-test",
          matter: matterFixture(),
          hearing_on: "2026-10-25",
          forum_name: "Synthetic court",
          purpose: "Test hearing",
        },
      ],
      tasks_due_or_overdue: [
        {
          id: "task-test",
          matter: matterFixture(),
          title: "Synthetic task",
          due_on: null,
          status: "todo",
          priority: "high",
        },
      ],
    }),
  );
  assert.equal(today.streams[0].items[0].matter.id, "matter-test");
  assert.equal(today.streams[0].items[0].due_on, "2026-10-25");
  assert.equal(today.streams[1].items[0].due_on, null);
  assert.equal(today.streams[0].returnedCount, null);
  assert.equal(today.streams[0].truncated, null);
  assert.equal("scope" in today, false);
});
test("Today counts cannot silently contradict the returned inventory", () => {
  const metadata = {
    hearings_next_7d: 0,
    tasks_due_or_overdue: 3,
    drafts_in_review: 0,
    deadlines_next_7d: 0,
  };
  const truncated = {
    hearings_next_7d: false,
    tasks_due_or_overdue: true,
    drafts_in_review: false,
    deadlines_next_7d: false,
  };
  const today = decodeToday(
    todayFixture({
      tasks_due_or_overdue: Array.from({ length: 3 }, (_, index) => ({
        id: `returned-task-${index}`,
        matter: matterFixture(),
        title: "Returned task",
        due_on: null,
      })),
      stream_counts: metadata,
      stream_truncated: truncated,
    }),
  );
  assert.equal(today.streams[1].returnedCount, 3);
  assert.equal(today.streams[1].truncated, true);
  assert.throws(
    () =>
      decodeToday(
        todayFixture({ stream_counts: { ...metadata, hearings_next_7d: -1 } }),
      ),
    ContractError,
  );
  assert.throws(
    () =>
      decodeToday(
        todayFixture({
          stream_truncated: { ...truncated, tasks_due_or_overdue: "false" },
        }),
      ),
    ContractError,
  );
});
test("workspace fails closed on wrong parent or malformed siblings", () => {
  assert.throws(
    () => decodeWorkspace(workspaceFixture(), "other-matter"),
    ContractError,
  );
  assert.throws(
    () =>
      decodeWorkspace(
        workspaceFixture({
          notes: [noteFixture({ matter_id: "other-matter" })],
        }),
        "matter-test",
      ),
    ContractError,
  );
  assert.throws(
    () =>
      decodeWorkspace(
        workspaceFixture({ notes: [noteFixture({ body: 3 })] }),
        "matter-test",
      ),
    ContractError,
  );
});
test("oversized workspace is explicit unsupported data, not a partial empty result", () => {
  assert.throws(
    () =>
      decodeWorkspace(
        workspaceFixture({
          notes: Array.from({ length: 1001 }, () => noteFixture()),
        }),
        "matter-test",
      ),
    /response limit/,
  );
  assert.throws(
    () =>
      decodeWorkspace(
        workspaceFixture({ attachments: undefined }),
        "matter-test",
      ),
    ContractError,
  );
});
test("current draft is selected only by current_version_id, never array position", () => {
  const draft = decodeDraft(draftFixture(), "matter-test", "draft-test");
  assert.equal(draft.current?.id, "version-current");
  assert.equal(draft.current?.revision, 2);
  assert.equal(draft.current?.body, "Current synthetic version");
});
test("draft current identity and every version parent remain strict", () => {
  assert.throws(
    () =>
      decodeDraft(
        draftFixture({ current_version_id: "not-in-versions" }),
        "matter-test",
        "draft-test",
      ),
    ContractError,
  );
  assert.throws(
    () =>
      decodeDraft(
        draftFixture({ matter_id: "wrong-parent" }),
        "matter-test",
        "draft-test",
      ),
    ContractError,
  );
  assert.equal(
    decodeDraft(
      draftFixture({ ip_docket_id: "ip-test" }),
      "matter-test",
      "draft-test",
    ).ip_docket_id,
    "ip-test",
  );
  const duplicate = draftFixture();
  duplicate.versions = [duplicate.versions[0], duplicate.versions[0]];
  assert.throws(
    () => decodeDraft(duplicate, "matter-test", "draft-test"),
    ContractError,
  );
  assert.equal(
    decodeDraft(
      draftFixture({ current_version_id: null, versions: [] }),
      "matter-test",
      "draft-test",
    ).current,
    null,
  );
});
test("MOB-007 decodeDraft tolerates ip_docket_id, >100 versions, and verified_citation_count exceeding citations array", () => {
  const manyVersions = Array.from({ length: 105 }, (_, i) => ({
    id: `ver-${i + 1}`,
    draft_id: "draft-test",
    revision: i + 1,
    body: `Revision ${i + 1} content`,
    citations: [`Citation ${i + 1}`],
    verified_citation_count: 5,
    created_at: "2026-12-20T00:00:00Z",
  }));
  const draft = decodeDraft(
    draftFixture({
      ip_docket_id: "ip-docket-1",
      draft_type: "written_statement",
      template_type: "litigation_reply",
      review_required: true,
      updated_at: "2026-12-28T10:00:00Z",
      created_at: "2026-12-01T10:00:00Z",
      current_version_id: "ver-105",
      versions: manyVersions,
    }),
    "matter-test",
    "draft-test",
  );
  assert.equal(draft.ip_docket_id, "ip-docket-1");
  assert.equal(draft.draft_type, "written_statement");
  assert.equal(draft.template_type, "litigation_reply");
  assert.equal(draft.review_required, true);
  assert.equal(draft.updated_at, "2026-12-28T10:00:00Z");
  assert.equal(draft.current?.revision, 105);
  assert.equal(draft.current?.verified_citation_count, 5);
});
test("agenda honors exact requested day and preserves date-only/timezone facts", () => {
  const events = decodeAgenda(
    {
      range_from: "2026-10-24",
      range_to: "2026-10-24",
      events: [
        {
          id: "event-test",
          kind: "hearing",
          occurs_on: "2026-10-24",
          title: "Synthetic hearing",
          matter_id: "matter-test",
          matter_title: "Synthetic matter",
          matter_code: "SYNTHETIC-TEST",
          hearing_time: "09:30:00",
          time_status: "exact",
          timezone: "Asia/Kolkata",
        },
      ],
    },
    "2026-10-24",
  );
  assert.equal(events[0].occurs_on, "2026-10-24");
  assert.equal(events[0].hearing_time, "09:30:00");
  assert.equal(events[0].timezone, "Asia/Kolkata");
  assert.throws(
    () =>
      decodeAgenda(
        { range_from: "2026-10-24", range_to: "2026-10-25", events: [] },
        "2026-10-24",
      ),
    ContractError,
  );
});
test("malformed or out-of-range agenda entries cannot masquerade as no events", () => {
  const base = { range_from: "2026-10-24", range_to: "2026-10-24" };
  assert.throws(
    () =>
      decodeAgenda(
        {
          ...base,
          events: [{ id: "e", kind: "hearing", occurs_on: "2026-10-23" }],
        },
        "2026-10-24",
      ),
    ContractError,
  );
  assert.throws(
    () =>
      decodeAgenda(
        {
          ...base,
          events: [{ id: "e", kind: "invented", occurs_on: "2026-10-24" }],
        },
        "2026-10-24",
      ),
    ContractError,
  );
});

test("Today decodes overdue invoices and IP coverage actions cleanly", () => {
  const m = matterFixture();
  const today = decodeToday(
    todayFixture({
      overdue_invoices: [
        {
          id: "inv-1",
          invoice_number: "INV-2026-01",
          status: "overdue",
          due_on: "2026-10-10",
          days_overdue: 14,
          currency: "INR",
          total_amount_minor: 500000,
          matter: m,
        },
      ],
      ip_coverage_actions: [
        {
          coverage_id: "cov-1",
          docket_id: "ip-1",
          docket_title: "TM 98765",
          kind: "acknowledge",
          critical: true,
          due_on: "2026-10-30",
          deadline_title: "FER Reply",
          reason: "Unacknowledged deadline",
        },
      ],
    }),
  );
  assert.equal(today.overdueInvoices.length, 1);
  assert.equal(today.overdueInvoices[0].invoice_number, "INV-2026-01");
  assert.equal(today.overdueInvoices[0].days_overdue, 14);
  assert.equal(today.ipCoverageActions.length, 1);
  assert.equal(today.ipCoverageActions[0].critical, true);
  assert.equal(today.ipActions, 1);
});

test("Workspace decodes attachments, tasks, and activity rows and rejects mismatched parent ids", () => {
  const m = matterFixture();
  const ws = decodeWorkspace(
    workspaceFixture({
      matter: m,
      attachments: [
        {
          id: "att-1",
          matter_id: m.id,
          original_filename: "Plaint.pdf",
          processing_status: "ready",
          created_at: "2026-10-24T10:00:00Z",
        },
      ],
      tasks: [
        {
          id: "tsk-1",
          matter_id: m.id,
          title: "File rejoinder",
          status: "todo",
          due_on: "2026-10-29",
          owner_name: "Asha",
        },
      ],
      activity: [
        {
          id: "act-1",
          title: "Note recorded",
          detail: "Hearing adjourned",
          created_at: "2026-10-24T11:00:00Z",
          actor_name: "Asha",
        },
      ],
    }),
    m.id,
  );
  assert.equal(ws.attachments[0].filename, "Plaint.pdf");
  assert.equal(ws.tasks[0].owner_name, "Asha");
  assert.equal(ws.activity[0].detail, "Hearing adjourned");

  assert.throws(
    () =>
      decodeWorkspace(
        workspaceFixture({
          matter: m,
          tasks: [
            {
              id: "tsk-foreign",
              matter_id: "other-matter",
              title: "Leak",
              status: "todo",
              due_on: null,
              owner_name: null,
            },
          ],
        }),
        m.id,
      ),
    ContractError,
  );
});

test("decodeNote bounds body by 4000 Unicode codepoints (up to 8000 UTF-16 code units)", async () => {
  const { decodeNote } = await import("./contracts.ts");
  const emojiMax = "😀".repeat(4000);
  assert.equal(emojiMax.length, 8000);
  assert.equal([...emojiMax].length, 4000);
  assert.equal(decodeNote(noteFixture({ body: emojiMax })).body, emojiMax);
  assert.equal(
    decodeNote(noteFixture({ body: "a".repeat(4000) })).body.length,
    4000,
  );
  for (const oversized of [
    "a".repeat(4001),
    "😀".repeat(4001),
    "a".repeat(2000) + "😀".repeat(2001),
  ]) {
    assert.throws(() => decodeNote(noteFixture({ body: oversized })), ContractError);
  }
});


