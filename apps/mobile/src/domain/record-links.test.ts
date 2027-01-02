import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildRecordShareUrl,
  createRecordLinkInbox,
  navigateRecordLink,
  parseRecordLink,
  type RecordLinkRoute,
} from "./record-links.ts";
import type { LocalSessionBinding, SessionIdentity } from "../auth/types.ts";
import type { NativeLinkPolicy } from "../../../web/lib/native-link-policy.cjs";

const company = "10000000-0000-4000-8000-000000000001";
const matter = "20000000-0000-4000-8000-000000000002";
const record = "30000000-0000-4000-8000-000000000003";
const https: NativeLinkPolicy = {
  mode: "https",
  redirectUri: "https://native.example.test/native/oauth/callback",
  configSha256: "a".repeat(64),
};
const local: NativeLinkPolicy = {
  mode: "local",
  redirectUri: "caseops://oauth/callback",
};
const root = `workspaces/${company}`;
const prefix = "https://native.example.test/native/open/";
const url = `${prefix}${root}/matters/${matter}`;
const binding: LocalSessionBinding = {
  companyId: company,
  userId: "synthetic-user",
  membershipId: "synthetic-member",
  sessionId: "synthetic-server-session",
  sessionKey: "synthetic-local-epoch",
};
const identity: SessionIdentity = {
  company: { id: company, name: "Synthetic workspace", slug: "synthetic" },
  user: {
    id: binding.userId,
    full_name: "Synthetic User",
    email: "synthetic@example.test",
  },
  membership: { id: binding.membershipId, role: "admin" },
  capabilities: [],
};

const supported: [string, RecordLinkRoute][] = [
  [
    `matters/${matter}`,
    { type: "matter", matterId: matter, section: "Summary" },
  ],
  [
    `matters/${matter}/files`,
    { type: "matter", matterId: matter, section: "Files" },
  ],
  [
    `matters/${matter}/drafts`,
    { type: "matter", matterId: matter, section: "Drafts" },
  ],
  [
    `matters/${matter}/activity`,
    { type: "matter", matterId: matter, section: "Activity" },
  ],
  [
    `matters/${matter}/work`,
    { type: "matter", matterId: matter, section: "Work" },
  ],
  [`matters/${matter}/counsel`, { type: "counsel", matterId: matter }],
  [
    `matters/${matter}/drafts/${record}`,
    { type: "draft", matterId: matter, draftId: record },
  ],
  [
    `sources/contracts/${record}`,
    { type: "source", source: { kind: "contract", id: record } },
  ],
  [
    `sources/ip-dockets/${record}`,
    { type: "source", source: { kind: "ip_docket", id: record } },
  ],
];
for (const [path, route] of supported) {
  test(`canonical HTTPS and explicit local link retain exact ${path
    .split("/")
    .filter((v) => !v.includes("-"))
    .join("/")} identity`, () => {
    assert.deepEqual(parseRecordLink(`${prefix}${root}/${path}`, https), {
      companyId: company,
      route,
    });
    assert.deepEqual(parseRecordLink(`caseops://open/${root}/${path}`, local), {
      companyId: company,
      route,
    });
    assert.equal(
      parseRecordLink(`caseops://open/${root}/${path}`, https),
      null,
    );
    assert.equal(parseRecordLink(`${prefix}${root}/${path}`, local), null);
  });
}

test("unsafe URLs, callback credentials and unsupported paths never become record locators", () => {
  for (const value of [
    undefined,
    null,
    1,
    {},
    "",
    url + "/",
    url + "?token=synthetic-secret",
    url + "#synthetic-secret",
    url.replace("https:", "http:"),
    url.replace("https:", "HTTPS:"),
    url.replace("native.example.test", "other.example.test"),
    url.replace("native.example.test", "user@native.example.test"),
    url.replace("native.example.test", "native.example.test:443"),
    url.replace("native.example.test", "native.example.test.evil.test"),
    url.replace("/matters/", "/matters/%2f"),
    url.replace(matter, matter.toUpperCase().replace("2", "A")),
    url.replace("/matters/", "/../matters/"),
    url.replace("/matters/", "/./matters/"),
    url.replace("/matters/", "//matters/"),
    url.replace("/matters/", "\\matters/"),
    url + "/notes/new",
    url + "/drafts/not-a-uuid",
    url.replace(company, "not-a-uuid"),
    url.replace("workspaces", "tenants"),
    `${prefix}${root}/sources/attachments/${record}`,
    `https://native.example.test/native/oauth/callback?code=synthetic-secret&state=synthetic-state`,
    `caseops://oauth/callback?code=synthetic-secret`,
    " " + url,
    url + "\n",
    url + "x".repeat(513),
  ])
    assert.equal(parseRecordLink(value, https), null);
});

test("disabled or incomplete domain policy refuses links and frozen locators cannot be rewritten", () => {
  assert.equal(parseRecordLink(url, { mode: "disabled" }), null);
  assert.equal(
    parseRecordLink(url, { ...https, configSha256: "invalid" }),
    null,
  );
  const target = parseRecordLink(
    `${prefix}${root}/sources/contracts/${record}`,
    https,
  )!;
  assert.ok(Object.isFrozen(target) && Object.isFrozen(target.route));
  assert.equal(target.route.type, "source");
  if (target.route.type !== "source") assert.fail("Expected source");
  const source = target.route.source;
  assert.ok(Object.isFrozen(source));
  assert.throws(
    () => Object.assign(source, { id: matter }),
    TypeError,
  );
});

function fixture(initial: LocalSessionBinding | null = binding) {
  const state = { binding: initial, allowed: initial !== null };
  let changes = 0;
  const inbox = createRecordLinkInbox(
    https,
    () => state,
    () => changes++,
  );
  return { state, inbox, changes: () => changes };
}

test("a cold link stays in memory until the real session and unlock admit it", () => {
  const { state, inbox } = fixture(null);
  assert.equal(inbox.receive(url), true);
  const pending = inbox.snapshot.pending!;
  assert.equal(inbox.claim(pending.id, binding), null);
  state.binding = binding;
  assert.equal(inbox.claim(pending.id, binding), null);
  state.allowed = true;
  assert.deepEqual(inbox.claim(pending.id, binding), {
    type: "matter",
    matterId: matter,
    section: "Summary",
  });
  assert.equal(inbox.snapshot.pending, null);
  assert.equal(inbox.claim(pending.id, binding), null);
});

test("warm duplicate events share one pending intent and never open a second route", () => {
  const { inbox, changes } = fixture();
  assert.equal(inbox.receive(url), true);
  assert.equal(inbox.receive(url), false);
  assert.equal(changes(), 1);
  const calls: RecordLinkRoute[] = [];
  navigateRecordLink(
    inbox,
    binding,
    identity,
    binding.sessionKey,
    (f) => f(),
    (r) => calls.push(r),
  );
  navigateRecordLink(
    inbox,
    binding,
    identity,
    binding.sessionKey,
    (f) => f(),
    (r) => calls.push(r),
  );
  assert.deepEqual(calls, [
    { type: "matter", matterId: matter, section: "Summary" },
  ]);
});

test("foreign workspace intent never switches authority or exposes record labels", () => {
  const { state, inbox } = fixture();
  inbox.receive(url.replace(company, "40000000-0000-4000-8000-000000000004"));
  assert.equal(inbox.claim(inbox.snapshot.pending!.id, binding), null);
  assert.equal(state.binding, binding);
  assert.equal(inbox.snapshot.pending, null);
  assert.equal(
    inbox.snapshot.message,
    "Sign in to the matching workspace, then open this link again.",
  );
  assert.ok(
    !inbox.snapshot.message.includes(company) &&
      !inbox.snapshot.message.includes(matter),
  );
});

for (const field of [
  "companyId",
  "userId",
  "membershipId",
  "sessionId",
  "sessionKey",
] as const) {
  test(`a retained leave callback cannot open after live ${field} changes`, () => {
    const { state, inbox } = fixture();
    inbox.receive(url);
    const leave: (() => void)[] = [];
    const calls: RecordLinkRoute[] = [];
    navigateRecordLink(
      inbox,
      binding,
      identity,
      binding.sessionKey,
      (f) => {
        leave.push(f);
      },
      (r) => calls.push(r),
    );
    assert.equal(leave.length, 1);
    state.binding = { ...binding, [field]: "different" };
    leave[0]();
    assert.deepEqual(calls, []);
    assert.ok(inbox.snapshot.pending); // A stale expected principal cannot consume it.
    assert.equal(inbox.claim(inbox.snapshot.pending!.id, state.binding), null);
    assert.equal(inbox.snapshot.pending, null); // The new principal discards the old owner's intent.
  });
}

test("background or update/local-lock cover fences an already retained callback", () => {
  const { state, inbox } = fixture();
  inbox.receive(url);
  let leave: (() => void) | undefined;
  navigateRecordLink(
    inbox,
    binding,
    identity,
    binding.sessionKey,
    (f) => {
      leave = f;
    },
    () => assert.fail("Covered navigation"),
  );
  state.allowed = false;
  leave!();
  assert.ok(inbox.snapshot.pending);
  state.allowed = true;
  let count = 0;
  navigateRecordLink(
    inbox,
    binding,
    identity,
    binding.sessionKey,
    (f) => f(),
    () => count++,
  );
  assert.equal(count, 1);
});

test("unsaved-work refusal leaves the intent for explicit retry without a navigation", () => {
  const { inbox } = fixture();
  inbox.receive(url);
  navigateRecordLink(
    inbox,
    binding,
    identity,
    binding.sessionKey,
    () => {},
    () => assert.fail("Leave was refused"),
  );
  assert.ok(inbox.snapshot.pending);
  const calls: RecordLinkRoute[] = [];
  navigateRecordLink(
    inbox,
    binding,
    identity,
    binding.sessionKey,
    (f) => f(),
    (r) => calls.push(r),
  );
  assert.equal(calls.length, 1);
});

test("a stale leave callback cannot consume a later link in the same session", () => {
  const { inbox } = fixture();
  inbox.receive(url);
  let leave: (() => void) | undefined;
  const calls: RecordLinkRoute[] = [];
  navigateRecordLink(
    inbox,
    binding,
    identity,
    binding.sessionKey,
    (f) => {
      leave = f;
    },
    (r) => calls.push(r),
  );
  inbox.receive(`${url}/drafts/${record}`);
  const latest = inbox.snapshot.pending!.id;
  leave!();
  assert.equal(calls.length, 0);
  assert.equal(inbox.snapshot.pending!.id, latest);
  navigateRecordLink(
    inbox,
    binding,
    identity,
    binding.sessionKey,
    (f) => f(),
    (r) => calls.push(r),
  );
  assert.deepEqual(calls, [
    { type: "draft", matterId: matter, draftId: record },
  ]);
});

test("logout invalidation clears all memory and retained callbacks, with no durable storage or request port", () => {
  const { inbox } = fixture();
  inbox.receive(url);
  let leave: (() => void) | undefined;
  navigateRecordLink(
    inbox,
    binding,
    identity,
    binding.sessionKey,
    (f) => {
      leave = f;
    },
    () => assert.fail("Cleared intent"),
  );
  inbox.invalidate();
  leave!();
  assert.deepEqual(inbox.snapshot, { pending: null, message: "" });
});

test("displayed identity must match the validated binding before navigation", () => {
  const { inbox } = fixture();
  inbox.receive(url);
  navigateRecordLink(
    inbox,
    binding,
    { ...identity, user: { ...identity.user, id: "other" } },
    binding.sessionKey,
    (f) => f(),
    () => assert.fail("Wrong identity"),
  );
  navigateRecordLink(
    inbox,
    binding,
    identity,
    "other-local-session",
    (f) => f(),
    () => assert.fail("Wrong local session"),
  );
  assert.ok(inbox.snapshot.pending);
});

const extendedRoutes: [string, string, RecordLinkRoute][] = [
  ["vaults index", "vaults", { type: "vaults" }],
  ["vaults detail", `vaults/${record}`, { type: "vaults", vaultId: record }],
  ["research index", "research", { type: "research" }],
  [
    "research authority",
    `research/${record}`,
    { type: "research", authorityId: record },
  ],
  ["workflows index", "workflows", { type: "workflows" }],
  [
    "workflows detail",
    `workflows/${record}`,
    { type: "workflows", workflowId: record },
  ],
  ["shared-spaces index", "shared-spaces", { type: "shared-spaces" }],
  [
    "shared-spaces detail",
    `shared-spaces/${record}`,
    { type: "shared-spaces", spaceId: record },
  ],
  ["notices index", "notices", { type: "notices" }],
  ["notices detail", `notices/${record}`, { type: "notices", noticeId: record }],
  ["cause-list", "cause-list", { type: "cause-list" }],
  ["assistant index", "assistant", { type: "assistant" }],
  [
    "assistant session",
    `assistant/${record}`,
    { type: "assistant", sessionId: record },
  ],
];

for (const [label, path, route] of extendedRoutes) {
  test(`extended universal deep link route parses and freezes ${label}`, () => {
    const httpsParsed = parseRecordLink(`${prefix}${root}/${path}`, https);
    assert.deepEqual(httpsParsed, { companyId: company, route });
    assert.ok(httpsParsed && Object.isFrozen(httpsParsed) && Object.isFrozen(httpsParsed.route));

    const localParsed = parseRecordLink(`caseops://open/${root}/${path}`, local);
    assert.deepEqual(localParsed, { companyId: company, route });
    assert.ok(localParsed && Object.isFrozen(localParsed) && Object.isFrozen(localParsed.route));

    assert.equal(parseRecordLink(`caseops://open/${root}/${path}`, https), null);
    assert.equal(parseRecordLink(`${prefix}${root}/${path}`, local), null);
  });
}

test("extended deep link routes enforce strict UUID, path-depth and query/fragment rejections", () => {
  const upper = record.toUpperCase().replace("3", "A");
  for (const bad of [
    `${prefix}${root}/vaults/`,
    `${prefix}${root}/vaults/not-a-uuid`,
    `${prefix}${root}/vaults/${upper}`,
    `${prefix}${root}/vaults/${record}/documents`,
    `${prefix}${root}/vaults/${record}?token=synthetic-secret`,
    `${prefix}${root}/vaults/${record}#synthetic-secret`,
    `${prefix}${root}/research/not-a-uuid`,
    `${prefix}${root}/research/${record}/extra`,
    `${prefix}${root}/workflows/${upper}`,
    `${prefix}${root}/shared-spaces/..`,
    `${prefix}${root}/shared-spaces/${record}%2fextra`,
    `${prefix}${root}/notices/not-a-uuid`,
    `${prefix}${root}/cause-list/`,
    `${prefix}${root}/cause-list/${record}`,
    `${prefix}${root}/assistant/not-a-uuid`,
    `${prefix}${root}/assistant/${record}/messages`,
    `https://other.example.test/native/open/${root}/vaults/${record}`,
  ]) {
    assert.equal(parseRecordLink(bad, https), null, `Expected rejection for ${bad}`);
  }
});

test("buildRecordShareUrl constructs canonical HTTPS and local URLs that round-trip through parseRecordLink", () => {
  const allRoutes: [string, RecordLinkRoute][] = [
    ...supported,
    ...extendedRoutes.map(([, path, route]): [string, RecordLinkRoute] => [path, route]),
  ];

  for (const [path, route] of allRoutes) {
    const httpsUrl = buildRecordShareUrl(https, company, route);
    assert.equal(httpsUrl, `${prefix}${root}/${path}`);
    assert.deepEqual(parseRecordLink(httpsUrl, https), {
      companyId: company,
      route,
    });

    const localUrl = buildRecordShareUrl(local, company, route);
    assert.equal(localUrl, `caseops://open/${root}/${path}`);
    assert.deepEqual(parseRecordLink(localUrl, local), {
      companyId: company,
      route,
    });
  }
});

test("buildRecordShareUrl refuses disabled policies, invalid company IDs and malformed route locators", () => {
  const upper = record.toUpperCase().replace("3", "A");
  const validRoute: RecordLinkRoute = { type: "vaults", vaultId: record };

  assert.equal(buildRecordShareUrl({ mode: "disabled" }, company, validRoute), null);
  assert.equal(
    buildRecordShareUrl({ ...https, configSha256: "invalid" }, company, validRoute),
    null,
  );
  assert.equal(buildRecordShareUrl(https, "not-a-uuid", validRoute), null);
  assert.equal(buildRecordShareUrl(https, upper, validRoute), null);

  for (const invalidRoute of [
    { type: "matter", matterId: "not-a-uuid", section: "Summary" },
    { type: "matter", matterId: upper, section: "Summary" },
    { type: "matter", matterId: matter, section: "Invalid" as "Summary" },
    { type: "draft", matterId: matter, draftId: "bad" },
    { type: "counsel", matterId: "../escape" },
    { type: "source", source: { kind: "contract", id: upper } },
    { type: "source", source: { kind: "other" as "contract", id: record } },
    { type: "vaults", vaultId: "not-a-uuid" },
    { type: "vaults", vaultId: upper },
    { type: "research", authorityId: `${record}?token=x` },
    { type: "workflows", workflowId: `${record}#frag` },
    { type: "shared-spaces", spaceId: "" },
    { type: "notices", noticeId: "123" },
    { type: "assistant", sessionId: upper },
    { type: "unknown" } as unknown as RecordLinkRoute,
  ] as RecordLinkRoute[]) {
    assert.equal(buildRecordShareUrl(https, company, invalidRoute), null);
    assert.equal(buildRecordShareUrl(local, company, invalidRoute), null);
  }
});

test("universal /app/* action links open exact native screens and reject unsafe paths", async () => {
  const { parseAppActionPath } = await import("./record-links.ts");
  assert.deepEqual(
    parseRecordLink(`https://native.example.test/app/matters/${matter}/hearings`, https),
    {
      companyId: null,
      route: { type: "matter", matterId: matter, section: "Hearings" },
    },
  );
  assert.deepEqual(
    parseRecordLink(`https://native.example.test/app/matters/${matter}/tasks?task=${record}`, https),
    {
      companyId: null,
      route: { type: "matter", matterId: matter, section: "Work" },
    },
  );
  assert.deepEqual(
    parseRecordLink(`https://native.example.test/app/matters/${matter}/outside-counsel`, https),
    {
      companyId: null,
      route: { type: "counsel", matterId: matter },
    },
  );
  assert.deepEqual(
    parseRecordLink(`https://native.example.test/app/matters/${matter}/drafts`, https),
    {
      companyId: null,
      route: { type: "matter", matterId: matter, section: "Drafts" },
    },
  );
  assert.deepEqual(
    parseRecordLink(`https://native.example.test/app/matters/${matter}/drafts/${record}`, https),
    {
      companyId: null,
      route: { type: "draft", matterId: matter, draftId: record },
    },
  );
  assert.deepEqual(
    parseRecordLink(`https://native.example.test/app/cause-list?date=2026-12-29`, https),
    {
      companyId: null,
      route: { type: "cause-list", initialDate: "2026-12-29" },
    },
  );
  assert.deepEqual(
    parseRecordLink(`https://native.example.test/app/admin/billing`, https),
    {
      companyId: null,
      route: { type: "billing-checkout" },
    },
  );
  assert.deepEqual(
    parseRecordLink(`caseops://app/matters/${matter}/billing`, local),
    {
      companyId: null,
      route: { type: "matter", matterId: matter, section: "Billing" },
    },
  );
  assert.deepEqual(parseAppActionPath(`/app/notices?notice=${record}`), {
    type: "notices",
    noticeId: record,
  });
  assert.deepEqual(parseAppActionPath(`/app/ip/${record}`), {
    type: "ip-hub",
    docketId: record,
  });
  assert.deepEqual(parseAppActionPath("/app/knowledge"), { type: "knowledge" });
  assert.deepEqual(parseAppActionPath("/app/guide"), { type: "product-guide" });
  assert.deepEqual(parseAppActionPath("/app/courts"), {
    type: "litigation-analytics",
  });
  assert.deepEqual(parseAppActionPath("/app/account"), { type: "account" });
  assert.deepEqual(parseAppActionPath("/app/research/brief-analysis"), {
    type: "brief-analyzer",
  });
  assert.deepEqual(parseAppActionPath("/app/statutes/point-in-time"), {
    type: "pit-statutes",
  });
  assert.deepEqual(
    parseAppActionPath(`/app/matters/${matter}/documents/${record}/view`),
    { type: "matter", matterId: matter, section: "Files" },
  );
  assert.equal(parseAppActionPath("https://evil.example/app/matters"), null);
  assert.equal(parseAppActionPath("//evil.example/app/matters"), null);
  assert.equal(parseAppActionPath("/portal/matters/123"), null);
  assert.equal(
    parseRecordLink(`https://other.example.test/app/matters/${matter}/hearings`, https),
    null,
  );

  // Full route coverage across all canonical /app/* action paths
  assert.deepEqual(parseAppActionPath("/app"), { type: "today" });
  assert.deepEqual(parseAppActionPath("/app/today"), { type: "today" });
  assert.deepEqual(parseAppActionPath("/app/matters"), { type: "matters" });
  assert.deepEqual(parseAppActionPath("/app/matters/not-a-uuid"), { type: "matters" });
  assert.deepEqual(parseAppActionPath(`/app/matters/${matter}`), { type: "matter", matterId: matter, section: "Summary" });
  assert.deepEqual(parseAppActionPath(`/app/matters/${matter}/documents`), { type: "matter", matterId: matter, section: "Files" });
  assert.deepEqual(parseAppActionPath(`/app/matters/${matter}/recommendations`), { type: "matter", matterId: matter, section: "Insights" });
  assert.deepEqual(parseAppActionPath(`/app/matters/${matter}/strategy`), { type: "matter", matterId: matter, section: "Insights" });
  assert.deepEqual(parseAppActionPath(`/app/matters/${matter}/timeline`), {
    type: "matter",
    matterId: matter,
    section: "Activity",
    activitySub: "timeline",
  });
  assert.deepEqual(parseAppActionPath(`/app/matters/${matter}/notices`), {
    type: "matter",
    matterId: matter,
    section: "Activity",
    activitySub: "notices",
  });
  assert.deepEqual(parseAppActionPath(`/app/matters/${matter}/communications`), {
    type: "matter",
    matterId: matter,
    section: "Activity",
    activitySub: "comms",
  });
  assert.deepEqual(parseAppActionPath(`/app/matters/${matter}/unknown-tab`), { type: "matter", matterId: matter, section: "Summary" });
  assert.deepEqual(parseAppActionPath(`/app/matters/${matter}/drafts/not-a-uuid`), { type: "matter", matterId: matter, section: "Summary" });
  assert.deepEqual(parseAppActionPath("/app/cause-list"), { type: "cause-list" });
  assert.deepEqual(parseAppActionPath("/app/calendar"), { type: "calendar" });
  assert.deepEqual(parseAppActionPath("/app/hearings"), { type: "calendar" });
  assert.deepEqual(parseAppActionPath("/app/clients"), { type: "clients" });
  assert.deepEqual(parseAppActionPath(`/app/clients/${record}`), { type: "clients", clientId: record });
  assert.deepEqual(parseAppActionPath("/app/contracts"), { type: "contracts-hub" });
  assert.deepEqual(parseAppActionPath(`/app/contracts/${record}`), { type: "contracts-hub", contractId: record });
  assert.deepEqual(parseAppActionPath("/app/ip"), { type: "ip-hub" });
  assert.deepEqual(parseAppActionPath(`/app/ip/trademarks/${record}`), { type: "ip-hub", docketId: record });
  assert.deepEqual(parseAppActionPath(`/app/ip?docket=${record}`), { type: "ip-hub", docketId: record });
  assert.deepEqual(parseAppActionPath("/app/notices"), { type: "notices" });
  assert.deepEqual(parseAppActionPath(`/app/notices/${record}`), { type: "notices", noticeId: record });
  assert.deepEqual(parseAppActionPath(`/app/notices?find=${record}`), { type: "notices", noticeId: record });
  assert.deepEqual(parseAppActionPath("/app/workflows"), { type: "workflows" });
  assert.deepEqual(parseAppActionPath(`/app/workflows/${record}`), { type: "workflows", workflowId: record });
  assert.deepEqual(parseAppActionPath("/app/vaults"), { type: "vaults" });
  assert.deepEqual(parseAppActionPath(`/app/vaults/${record}`), { type: "vaults", vaultId: record });
  assert.deepEqual(parseAppActionPath("/app/research"), { type: "research", tab: "search" });
  assert.deepEqual(parseAppActionPath(`/app/research/${record}`), { type: "research", authorityId: record, tab: "search" });
  assert.deepEqual(parseAppActionPath(`/app/research/authorities/${record}`), { type: "research", authorityId: record, tab: "search" });
  assert.deepEqual(parseAppActionPath("/app/statutes"), { type: "research", tab: "statutes" });
  assert.deepEqual(parseAppActionPath("/app/shared-spaces"), { type: "shared-spaces" });
  assert.deepEqual(parseAppActionPath(`/app/shared-spaces/${record}`), { type: "shared-spaces", spaceId: record });
  assert.deepEqual(parseAppActionPath("/app/assistant"), { type: "assistant" });
  assert.deepEqual(parseAppActionPath(`/app/assistant/${record}`), { type: "assistant", sessionId: record });
  assert.deepEqual(parseAppActionPath("/app/case-tracking"), { type: "case-tracking" });
  assert.deepEqual(parseAppActionPath("/app/intake"), { type: "intake" });
  assert.deepEqual(parseAppActionPath("/app/outside-counsel"), { type: "outside-counsel-hub" });
  assert.deepEqual(parseAppActionPath("/app/notification-preferences"), { type: "notification-prefs" });
  assert.deepEqual(parseAppActionPath("/app/alerts"), { type: "active-alerts" });
  assert.deepEqual(parseAppActionPath("/app/active-alerts"), { type: "active-alerts" });
  assert.deepEqual(parseAppActionPath("/app/inbox"), { type: "inbox" });
  assert.deepEqual(parseAppActionPath("/app/notifications"), { type: "inbox" });
  assert.deepEqual(parseAppActionPath("/app/admin"), { type: "admin-hub" });
  assert.deepEqual(parseAppActionPath("/app/drafting"), { type: "matters" });
  assert.deepEqual(parseAppActionPath("/app/documents"), { type: "matters" });
  assert.equal(parseAppActionPath("/app/nonexistent-route"), null);
  assert.equal(parseAppActionPath(""), null);
  assert.equal(parseAppActionPath("/app/matters/../escape"), null);
  assert.equal(parseAppActionPath("/app/matters#frag"), null);
  assert.equal(parseAppActionPath(123), null);

  // Billing checkout deep link with optional validated checkout_session and return_status
  assert.deepEqual(parseAppActionPath("/app/admin/billing"), {
    type: "billing-checkout",
  });
  assert.deepEqual(
    parseAppActionPath(
      "/app/admin/billing?checkout_session=chk_session-2026_01&return_status=completed",
    ),
    {
      type: "billing-checkout",
      checkoutSessionId: "chk_session-2026_01",
      returnStatus: "completed",
    },
  );
  assert.deepEqual(
    parseAppActionPath(
      "/app/admin/billing?checkout_session=chk_only_1&return_status=FAILED",
    ),
    {
      type: "billing-checkout",
      checkoutSessionId: "chk_only_1",
      returnStatus: "failed",
    },
  );
  // Invalid session IDs (<4 chars, >80 chars, bad chars) and invalid statuses are stripped
  assert.deepEqual(
    parseAppActionPath("/app/admin/billing?checkout_session=abc&return_status=bad!status"),
    { type: "billing-checkout" },
  );
  assert.deepEqual(
    parseAppActionPath(
      `/app/admin/billing?checkout_session=${"a".repeat(81)}&return_status=${"s".repeat(33)}`,
    ),
    { type: "billing-checkout" },
  );
  assert.deepEqual(
    parseRecordLink(
      "https://native.example.test/app/admin/billing?checkout_session=chk_return_9&return_status=cancelled",
      https,
    ),
    {
      companyId: null,
      route: {
        type: "billing-checkout",
        checkoutSessionId: "chk_return_9",
        returnStatus: "cancelled",
      },
    },
  );

  // Research ?doc=<uuid> query deep link alongside path forms
  assert.deepEqual(parseAppActionPath(`/app/research?doc=${record}`), {
    type: "research",
    authorityId: record,
    tab: "search",
  });
  assert.deepEqual(parseAppActionPath(`/app/research?doc=${record.toUpperCase()}`), {
    type: "research",
    authorityId: record,
    tab: "search",
  });
  assert.deepEqual(parseAppActionPath("/app/research?doc=not-a-uuid"), {
    type: "research",
    tab: "search",
  });

  // Cause-list court filter, court-reports route, and web IP sub-tab parity
  assert.deepEqual(
    parseAppActionPath("/app/cause-list?date=2027-01-05&court=Delhi+High+Court"),
    {
      type: "cause-list",
      initialDate: "2027-01-05",
      initialCourt: "Delhi High Court",
    },
  );
  assert.deepEqual(parseAppActionPath("/app/court-reports"), {
    type: "court-cards",
  });
  assert.deepEqual(parseAppActionPath("/app/ip/madrid"), {
    type: "ip-hub",
    initialTab: "madrid",
  });
  assert.deepEqual(parseAppActionPath("/app/ip/recordals"), {
    type: "ip-hub",
    initialTab: "post_registration",
  });
  assert.deepEqual(parseAppActionPath("/app/ip/client-portal"), {
    type: "ip-hub",
    initialTab: "client_portal",
  });
  assert.deepEqual(parseAppActionPath("/app/ip/portfolio"), {
    type: "ip-hub",
    initialTab: "portfolio",
  });
  assert.deepEqual(parseAppActionPath("/app/ip/reports"), {
    type: "ip-hub",
    initialTab: "portfolio",
  });
});


