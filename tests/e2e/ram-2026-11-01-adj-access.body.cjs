// @ts-check
// Run-only bodies for ram-2026-11-01-adj-access.spec.ts. Its declarations, titles and fixtures stay in the spec;
// this module loads only when a test runs (see the spec's body() loader).
"use strict";

const { test, expect, request: playwrightRequest } = require("@playwright/test");
const { prepareTester, expectOnScreen, expectNoPageOverflow, markPositive, stamp, json, addLocalColleague, signIn, deadSelects } = require("./support/ram-bugs4");
const { noPaidProviderHeaders } = require("./support/cost-controls");
const { diagnosticTransport } = require("./support/prod-failure-diagnostics");
const { writeFileSync } = require("node:fs");

/** @typedef {import("@playwright/test").Locator} Locator */
/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").Response} Response */
/** @typedef {import("./support/ram-bugs4").TesterRuntime} TesterRuntime */
/** @typedef {import("@playwright/test").APIRequestContext} APIRequestContext */
/** @typedef {import("./support/ram-bugs4").TesterCredentials} TesterCredentials */
/** @typedef {import("@playwright/test").Request} Request */

const MOBILE = { width: 393, height: 851 };

/** @typedef {{ id: string; matter_code: string; title: string; status: string; updated_at: string }} Matter */

/** @typedef {{ docketId: string; applicationId: string; otherApplicationId: string }} RegistryTarget */

/** @typedef {{
  id: string; key: string; status: string; name: string; version: number; jurisdiction: string; timezone: string;
  weekend_days: number[]; holidays: string[]; exceptional_working_days: string[]; source_reference: string; source_hash: string;
}} Calendar */

/** @param {string} label @returns {string} */ function code(label) {
  return stamp(label).replace(/[^A-Za-z0-9]+/g, "-").toUpperCase().slice(0, 40);
}

/** @param {Page} page @param {RegExp} path @param {string} method @returns {Promise<Response>} */ function responseTo(page, path, method) {
  return page.waitForResponse((row) => path.test(new URL(row.url()).pathname) && row.request().method() === method);
}

/** @typedef {{ credentials: TesterCredentials; membershipId: string; api: APIRequestContext }} Colleague */

/** @param {TesterRuntime} rt @param {"admin" | "partner"} role @param {string} name @returns {Promise<Colleague>} */ async function colleague(rt, role, name) {
  const isolated = await playwrightRequest.newContext();
  /** @type {{ credentials: TesterCredentials; membershipId: string }} */ let added;
  /** @type {string} */ let token;
  try {
    added = await addLocalColleague(rt, isolated, role, name);
    token = (await /** @type {Promise<{ access_token: string; }>} */ (json(await isolated.post(`${rt.api.origin}/api/auth/login`, {
      headers: noPaidProviderHeaders,
      data: { company_slug: added.credentials.slug, email: added.credentials.email, password: added.credentials.password },
    }), `${role} oracle login`))).access_token;
  } finally {
    await isolated.dispose();
  }
  const api = await playwrightRequest.newContext({
    storageState: { cookies: [], origins: [] },
    extraHTTPHeaders: { ...noPaidProviderHeaders, Authorization: `Bearer ${token}` },
  });
  const me = await /** @type {Promise<{ membership: { id: string; }; }>} */ (json(await api.get(`${rt.api.origin}/api/auth/me`), `${role} identity`));
  expect(me.membership.id, "The colleague context acts as the colleague, not as Ram").toBe(added.membershipId);
  return { ...added, api };
}

/** @param {Page} page @param {TesterRuntime} rt @param {TesterCredentials} credentials */ async function switchUser(page, rt, credentials) {
  await page.context().clearCookies();
  await signIn(page, rt, credentials);
}

/** @param {TesterRuntime} rt @param {APIRequestContext} request @returns {Promise<RegistryTarget>} */ async function registryTarget(rt, request) {
  if (rt.local) {
    /** @type {string[][]} */ const created = [];
    for (const label of ["B4-ADJ12 TARGET", "B4-ADJ12 OTHER"]) {
      const mark = stamp(label);
      const row = await json(await request.post(`${rt.api.origin}/api/ip/trademark-applications/manual`, {
        headers: rt.headers,
        data: {
          title: mark, restricted: false, asset_title: mark, jurisdiction: "IN", office: "IP India", filing_phase: "draft",
          source_pending_identifier_allocation: false,
          application_number: { raw_value: `${Date.now()}`.slice(-9), source: "local fixture", effective_from: "2026-10-01", is_primary: true },
          particulars: {
            form_key: "TM-A", form_version: "2026.1", mark_kind: "word",
            representation: { text: mark, evidence_reference: "fixture:adj12" },
            classes: [{ class_number: 9, specification: "Downloadable legal software" }],
            use_priority: null, parties: [{ role: "applicant", name: "Test Legal Clients LLP" }], agent: null,
            filing_manifest: [{ key: "representation", label: "Mark representation", required: true, evidence_reference: "fixture:adj12" }],
          },
        },
      }), "Local docket prerequisite", 201);
      created.push([row.docket.id, row.application.id]);
    }
    return { docketId: created[0][0], applicationId: created[0][1], otherApplicationId: created[1][1] };
  }
  /** @type {string[][]} */ const found = [];
  /** @type {string | null} */ let cursor = null;
  for (let pages = 0; pages < 5 && found.length < 2; pages += 1) {
    /** @type {URLSearchParams} */ const search = new URLSearchParams({ record_type: "trademark", limit: "50", ...(cursor ? { cursor } : {}) });
    /** @type {{ dockets: Array<{ id: string; restricted: boolean }>; next_cursor: string | null }} */ const page = await json(
      await request.get(`${rt.api.origin}/api/ip/dockets?${search}`, { headers: rt.headers }), "Docket oracle");
    for (const docket of page.dockets) {
      if (found.length === 2) break;
      if (docket.restricted) continue;
      const core = await json(await request.get(`${rt.api.origin}/api/ip/dockets/${docket.id}/core-records`, { headers: rt.headers }),
        "Core records oracle");
      if (core.applications.length) found.push([docket.id, core.applications[0].id]);
    }
    cursor = page.next_cursor;
    if (!cursor) break;
  }
  expect(found.length, "test-legal holds two national dockets with an application").toBe(2);
  return { docketId: found[0][0], applicationId: found[0][1], otherApplicationId: found[1][1] };
}

/** @param {RegistryTarget} target @param {Record<string, unknown>} overrides */ function registryBody(target, overrides) {
  return {
    application_id: target.applicationId, proceeding_id: null, provider_key: "ipindia-registry", office: "IP India",
    jurisdiction: "IN", identifier_kind: "application", raw_identifier: stamp("B4-ADJ12-REFUSED"),
    source_url: "https://tmrsearch.ipindia.gov.in/eregister/", match_confidence: 0.95, match_evidence: { capture: "manual" },
    terms_version: null, capability_version: "manual-evidence-v1", ...overrides,
  };
}

/** @param {TesterRuntime} rt @param {APIRequestContext} request @param {string} docketId @returns {Promise<number>} */ async function linkCount(rt, request, docketId) {
  const page = await /** @type {Promise<{ total: number; }>} */ (json(await request.get(
    `${rt.api.origin}/api/ip/registry-links?docket_id=${docketId}&limit=1`, { headers: rt.headers }), "Registry link oracle"));
  return page.total;
}

/** @param {TesterRuntime} rt @param {APIRequestContext} request @param {RegistryTarget} target */ async function registryRefusals(rt, request, target) {
  const before = await linkCount(rt, request, target.docketId);
  /** @type {Array<[Record<string, unknown>, string, string]>} */ const cases = [
    [{ application_id: target.otherApplicationId }, "application_id", "registry_target_not_in_docket"],
    [{ identifier_kind: "opposition" }, "identifier_kind", "registry_identifier_kind_mismatch"],
    [{ identifier_kind: "trademark_number" }, "identifier_kind", "literal_error"],
  ];
  for (const [overrides, field, type] of cases) {
    const refused = await request.post(`${rt.api.origin}/api/ip/dockets/${target.docketId}/registry-links`, {
      headers: rt.headers, data: registryBody(target, overrides),
    });
    expect(refused.status(), `${type} is a 422, not a 404`).toBe(422);
    const error = (await refused.json()).errors[0];
    expect(error.loc).toEqual(["body", field]);
    expect(error.type).toBe(type);
  }
  expect(await linkCount(rt, request, target.docketId), "No refused identity was written").toBe(before);
}

/** @param {Page} page @param {TesterRuntime} rt @param {RegistryTarget} target @returns {Promise<Locator>} */ async function registryPicker(page, rt, target) {
  const core = page.waitForResponse((row) => row.url().endsWith(`/api/ip/dockets/${target.docketId}/core-records`));
  await page.goto(`${rt.web.origin}/app/ip/registry?docket=${target.docketId}`);
  expect((await core).status()).toBe(200);
  const main = page.locator("main");
  const record = main.getByRole("combobox", { name: "Legal record" });
  await expect(record).toBeEnabled();
  await record.selectOption(`application:${target.applicationId}`);
  const kind = main.getByRole("combobox", { name: "Identifier type" });
  await expect(kind).toBeEnabled();
  const offered = await kind.locator("option").evaluateAll((rows) => rows.map((row) => (/** @type {HTMLOptionElement} */ (row)).value));
  expect(offered.sort(), "An application carries only application and registration numbers").toEqual(["application", "registration"]);
  expect(await deadSelects(page, main)).toEqual([]);
  return kind;
}

/** @param {TesterRuntime} rt @param {APIRequestContext} request @param {string} label @returns {Promise<Matter>} */ async function createMatter(rt, request, label) {
  const matterCode = code(label);
  return /** @type {Promise<Matter>} */ (json(await request.post(`${rt.api.origin}/api/matters/`, {
    headers: rt.headers,
    data: { title: `${stamp(label)} portal access check`, matter_code: matterCode, practice_area: "Commercial",
      forum_level: "high_court", status: "intake" },
  }), "Matter prerequisite"));
}

/** @param {TesterRuntime} rt @param {APIRequestContext} request @param {string} matterId @param {string} membershipId @returns {Promise<string>} */ async function wall(rt, request, matterId, membershipId) {
  const created = await /** @type {Promise<{ id: string; }>} */ (json(await request.post(`${rt.api.origin}/api/matters/${matterId}/access/walls`, {
    headers: rt.headers, data: { excluded_membership_id: membershipId, reason: "Conflict with the client (acceptance check)." },
  }), "Ethical wall"));
  return created.id;
}

/** @param {TesterRuntime} rt @param {APIRequestContext} request @param {Array<[string, string]>} walls @param {Matter[]} matters */ async function cleanUpMatters(rt, request, walls, matters) {
  for (const [matterId, wallId] of walls) {
    const removed = await request.delete(`${rt.api.origin}/api/matters/${matterId}/access/walls/${wallId}`, { headers: rt.headers });
    expect(removed.status(), "Acceptance wall removed").toBe(204);
  }
  for (const matter of matters) {
    const current = await /** @type {Promise<Matter>} */ (json(await request.get(`${rt.api.origin}/api/matters/${matter.id}`, { headers: rt.headers }), "Matter read"));
    await json(await request.patch(`${rt.api.origin}/api/matters/${matter.id}/lifecycle/status`, { headers: rt.headers,
      data: { to_status: "disposed", expected_from_status: current.status, expected_updated_at: current.updated_at,
        reason: "B4-ADJ-01 acceptance cleanup" } }), "Matter disposal");
  }
}

/** @param {Page} page @param {TesterRuntime} rt @param {Locator} search @param {string} code @param {"hidden" | "chosen"} stage */ async function searchPortalMatters(page, rt, search, code, stage) {
  const start = performance.now();
  const elapsed = () => Math.min(300_000, Math.round(performance.now() - start));
  const matches = /** @param {Request} req */ (req) => {
    const url = new URL(req.url());
    return req.method() === "GET" && [rt.api.origin, rt.web.origin].includes(url.origin)
      && /^\/api\/matters\/?$/.test(url.pathname) && url.searchParams.get("q") === code;
  };
  const requests = /** @type {WeakMap<Request, { atMs: number; failed?: string }>} */ (new WeakMap());
  /** @type {Array<{ atMs: number; failed?: string }>} */ const records = [];
  let omitted = 0;
  const started = /** @param {Request} req */ (req) => {
    if (!matches(req)) return;
    if (records.length === 4) { omitted = Math.min(65_535, omitted + 1); return; }
    const row = { atMs: elapsed() };
    records.push(row);
    requests.set(req, row);
  };
  const failed = /** @param {Request} req */ (req) => {
    const row = requests.get(req);
    if (row) row.failed = diagnosticTransport(req.failure()?.errorText);
  };
  /** @type {Response | undefined} */ let response;
  /** @type {number | undefined} */ let status;
  /** @type {number | undefined} */ let responseMs;
  let bodyFinished = false;
  page.on("request", started);
  page.on("requestfailed", failed);
  try {
    [response] = await Promise.all([
      page.waitForResponse((row) => {
        if (!matches(row.request())) return false;
        status = row.status();
        responseMs = elapsed();
        return true;
      }),
      (async () => {
        await search.fill(code);
        await expect(search).toHaveValue(code);
        await search.press("Enter");
      })(),
    ]);
    expect(await response.finished(), "The picker response finished before its body is used").toBeNull();
    bodyFinished = true;
    return await /** @type {Promise<{ matters: Matter[]; }>} */ (json(response, "Matter grant picker read"));
  } finally {
    page.off("request", started);
    page.off("requestfailed", failed);
    try {
      const report = test.info().outputPath(`b4-adj-01-matter-picker-${stage}.json`);
      writeFileSync(report, JSON.stringify({ route: "GET /api/matters/", stage, records, omitted, status, responseMs, bodyFinished }) + "\n",
        { flag: "wx", mode: 0o600 });
    } catch { /* Do not replace the original browser outcome with diagnostic failure. */ }
  }
}

/** @param {Page} page @param {APIRequestContext} request @param {TesterRuntime} rt @param {boolean} mobile */ async function portalWallJourney(page, request, rt, mobile) {
  expect(rt.local, "Needs a second admin and an ethical wall; Ram is alone on test-legal").toBe(true);
  const admin = await colleague(rt, "admin", "Walled Admin");
  const hidden = await createMatter(rt, request, "ADJ01-HIDDEN");
  const chosen = await createMatter(rt, request, "ADJ01-CHOSEN");
  /** @type {Array<[string, string]>} */ const walls = [[hidden.id, await wall(rt, request, hidden.id, admin.membershipId)]];
  /** @type {unknown[]} */ const failures = [];
  try {
    await switchUser(page, rt, admin.credentials);
    await page.goto(`${rt.web.origin}/app/admin`);
    const select = page.getByRole("combobox", { name: "Matter grant", exact: true });
    const search = page.getByRole("searchbox", { name: "Search Matters to grant", exact: true });
    await page.getByTestId("portal-invite-name").fill("Acceptance Client");
    await page.getByTestId("portal-invite-email").fill(`adj01-${rt.run.replace(/\W+/g, "").slice(-10)}@example.com`);
    await expect(select).toBeVisible();

    // The picker never offers the walled Matter.
    const hiddenRows = await searchPortalMatters(page, rt, search, hidden.matter_code, "hidden");
    expect(hiddenRows.matters.map(/** @param {Matter} row */ (row) => row.id)).not.toContain(hidden.id);
    await expect(select.locator(`option[value="${hidden.id}"]`)).toHaveCount(0);

    // The API refuses it too, exactly like a Matter that does not exist.
    const direct = await admin.api.post(`${rt.api.origin}/api/admin/portal/invitations`, {
      data: { email: "walled-direct@example.com", full_name: "Direct Client", role: "client", matter_ids: [hidden.id] },
    });
    expect(direct.status()).toBe(404);
    expect((await direct.json()).detail).toBe("Matter not found.");

    // A Matter walled after it was chosen is refused at the Matter field.
    const chosenRows = await searchPortalMatters(page, rt, search, chosen.matter_code, "chosen");
    expect(chosenRows.matters.map((row) => row.id)).toContain(chosen.id);
    await select.selectOption(chosen.id);
    await expect(select).toHaveValue(chosen.id);
    walls.push([chosen.id, await wall(rt, request, chosen.id, admin.membershipId)]);
    const submit = page.getByTestId("portal-invite-submit");
    await expect(submit).toBeEnabled();
    const invited = responseTo(page, /\/api\/admin\/portal\/invitations$/, "POST");
    if (mobile) await submit.tap(); else await submit.click();
    expect((await invited).status(), "The walled Matter is refused").toBe(404);
    await expect(select).toHaveAttribute("aria-invalid", "true");
    await expect(select).toHaveAccessibleDescription(/This Matter is no longer available to you/);
    const error = page.getByText(/This Matter is no longer available to you/).first();
    await error.scrollIntoViewIfNeeded();
    await expectOnScreen(error, "The refusal sits under the Matter field");
    if (mobile) await expectNoPageOverflow(page);

    // Positive control: the owner, who is never walled, can invite to the same Matter.
    const owner = await request.post(`${rt.api.origin}/api/admin/portal/invitations`, {
      headers: rt.headers,
      data: { email: `adj01-owner-${rt.run.replace(/\W+/g, "").slice(-10)}@example.com`, full_name: "Owner Client",
        role: "client", matter_ids: [chosen.id] },
    });
    expect(owner.status()).toBe(201);
    await markPositive(test.info(), mobile ? "b4-adj-01-portal-wall-mobile" : "b4-adj-01-portal-wall", { hidden: hidden.id, chosen: chosen.id });
  } catch (error) {
    failures.push(error);
  } finally {
    try { await admin.api.dispose(); } catch (error) { failures.push(error); }
    try { await cleanUpMatters(rt, request, walls, [hidden, chosen]); } catch (error) { failures.push(error); }
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, "Portal wall journey and cleanup reported separate failures");
}

/** @typedef {{ id: string; ip_docket_record_id: string; docket_title: string; portal_user_email: string; row_version: number; active: boolean }} IpGrant */

/** @param {TesterRuntime} rt @param {APIRequestContext} request @param {string} docketId @param {Record<string, unknown>} change */ async function ipAccessChange(rt, request, docketId, change) {
  const panel = await /** @type {Promise<{ access_policy_version: number; }>} */ (json(await request.get(
    `${rt.api.origin}/api/ip/dockets/${docketId}/access`, { headers: rt.headers }), "IP access panel"));
  const body = { ...change, expected_access_policy_version: panel.access_policy_version, reason: "Conflict with the client (acceptance check)." };
  const preview = await /** @type {Promise<{ preview_token: string; }>} */ (json(await request.post(
    `${rt.api.origin}/api/ip/dockets/${docketId}/access/preview`, { headers: rt.headers, data: body }), "IP access preview"));
  return /** @type {Promise<{ panel: { walls: { id: string; subject_id: string; revoked_at: string | null; }[]; }; }>} */ (json(await request.post(
    `${rt.api.origin}/api/ip/dockets/${docketId}/access/apply`, { headers: rt.headers, data: { ...body, preview_token: preview.preview_token } }),
  "IP access change"));
}

/** @param {TesterRuntime} rt @param {APIRequestContext} request @param {string} docketId @returns {Promise<IpGrant[]>} */ async function ownerIpGrants(rt, request, docketId) {
  const listed = await /** @type {Promise<{ grants: IpGrant[]; }>} */ (json(await request.get(`${rt.api.origin}/api/admin/portal/ip-grants`, { headers: rt.headers }),
    "Owner grant oracle"));
  return listed.grants.filter((row) => row.ip_docket_record_id === docketId);
}

/** @param {string} email @param {string} fullName @param {string} docketId */ function ipInvitation(email, fullName, docketId) {
  return { email, full_name: fullName, role: "client", ip_docket_ids: [docketId], event_kinds: ["registry_snapshot_accepted"],
    deadline_kinds: ["opposition_evidence"], document_categories: ["evidence"], can_submit_instructions: true };
}

/** @param {Page} page @param {APIRequestContext} request @param {TesterRuntime} rt @param {boolean} mobile */ async function ipPortalWallJourney(page, request, rt, mobile) {
  expect(rt.local, "Needs a second admin and an IP wall; Ram is alone on test-legal").toBe(true);
  const admin = await colleague(rt, "admin", "Walled IP Admin");
  const docket = await localTrademark(rt, request, "ADJ01 IP WALLED");
  const tag = rt.run.replace(/\W+/g, "").slice(-10).toLowerCase();
  const ownerClient = `Owner IP Client ${tag}`;
  let walled = false;
  try {
    // Ram's own grant on the docket, which the walled admin must stop seeing.
    const ownerGrant = await /** @type {Promise<{ grants: { id: string; }[]; }>} */ (json(await request.post(`${rt.api.origin}/api/admin/portal/invitations`, {
      headers: rt.headers, data: ipInvitation(`adj01-ip-owner-${tag}@example.com`, ownerClient, docket.id),
    }), "Owner IP grant", 201));
    const ownerGrantId = ownerGrant.grants[0].id;

    await switchUser(page, rt, admin.credentials);
    const firstList = responseTo(page, /\/api\/admin\/portal\/ip-grants$/, "GET");
    await page.goto(`${rt.web.origin}/app/ip/client-portal`);
    const firstResponse = await firstList;
    expect(firstResponse.status()).toBe(200);
    const before = /** @type {{ grants: IpGrant[] }} */ (await firstResponse.json());
    expect(before.grants.map((row) => row.id), "Before the wall the admin manages Ram's grant").toContain(ownerGrantId);
    // Ram's grant is in the grant list and in the publication grant choice.
    const grantRow = page.getByRole("textbox", { name: `Revocation reason for ${ownerClient}`, exact: true });
    const grantOption = page.getByRole("combobox", { name: "Client grant" }).locator(`option[value="${ownerGrantId}"]`);
    await expect(grantRow).toHaveCount(1);
    await expect(grantOption).toHaveCount(1);

    await page.getByLabel("Client name").fill("Walled IP Client");
    await page.getByLabel("Work email").fill(`adj01-ip-walled-${tag}@example.com`);
    const searched = page.waitForResponse((row) => new URL(row.url()).pathname === "/api/ip/dockets"
      && new URL(row.url()).searchParams.get("query") === docket.title);
    await page.getByLabel("Find the client's docket").fill(docket.title);
    expect((await searched).status()).toBe(200);
    const select = page.getByRole("combobox", { name: "IP docket" });
    await expect(select.locator(`option[value="${docket.id}"]`)).toHaveCount(1);
    await select.selectOption(docket.id);
    await expect(page.getByRole("checkbox", { name: "Evidence" })).toBeChecked();

    // Ram walls the admin off the docket after it was chosen.
    const wall = await ipAccessChange(rt, request, docket.id, { action: "add_wall", subject_type: "membership", subject_id: admin.membershipId });
    walled = true;
    expect(wall.panel.walls.some((row) => row.subject_id === admin.membershipId && !row.revoked_at)).toBe(true);
    const grantsBefore = (await ownerIpGrants(rt, request, docket.id)).map((row) => row.id);

    const submit = page.getByRole("button", { name: "Grant access" });
    await expect(submit).toBeEnabled();
    const invited = responseTo(page, /\/api\/admin\/portal\/invitations$/, "POST");
    if (mobile) await submit.tap(); else await submit.click();
    const refusal = await invited;
    expect(refusal.status(), "The walled docket is refused like a missing one").toBe(404);
    expect((await refusal.json()).detail).toBe("IP record not found.");
    await expect(select).toHaveAttribute("aria-invalid", "true");
    await expect(select).toHaveAccessibleDescription(/This docket is no longer available to you/);
    const error = page.locator("#ip-client-docket-error");
    await error.scrollIntoViewIfNeeded();
    await expectOnScreen(error, "The refusal sits under the docket field");
    if (mobile) await expectNoPageOverflow(page);
    expect((await ownerIpGrants(rt, request, docket.id)).map((row) => row.id), "Nothing was written").toEqual(grantsBefore);

    // After a refresh the walled admin no longer sees Ram's grant or the docket title.
    const secondList = responseTo(page, /\/api\/admin\/portal\/ip-grants$/, "GET");
    await page.getByRole("button", { name: "Refresh" }).click();
    const secondResponse = await secondList;
    expect(secondResponse.status()).toBe(200);
    const after = /** @type {{ grants: IpGrant[] }} */ (await secondResponse.json());
    expect(after.grants.map((row) => row.id)).not.toContain(ownerGrantId);
    expect(JSON.stringify(after)).not.toContain(docket.title);
    await expect(grantRow).toHaveCount(0);
    await expect(grantOption).toHaveCount(0);
    await expect(page.getByText(`${ownerClient} · ${docket.title}`)).toHaveCount(0);
    const revoke = await admin.api.post(`${rt.api.origin}/api/admin/portal/ip-grants/${ownerGrantId}/revoke`, {
      data: { expected_row_version: 1, reason: "Walled admin must not reach this grant." },
    });
    expect(revoke.status()).toBe(404);
    expect((await revoke.json()).detail).toBe("Portal grant not found.");

    // Positive control: Ram, who is not walled, can still grant the same docket.
    const owner = await request.post(`${rt.api.origin}/api/admin/portal/invitations`, {
      headers: rt.headers, data: ipInvitation(`adj01-ip-owner2-${tag}@example.com`, "Second Owner IP Client", docket.id),
    });
    expect(owner.status()).toBe(201);
    await markPositive(test.info(), mobile ? "b4-adj-01-ip-portal-wall-mobile" : "b4-adj-01-ip-portal-wall", { docket: docket.id });
  } finally {
    await admin.api.dispose();
    for (const grant of (await ownerIpGrants(rt, request, docket.id)).filter((row) => row.active)) {
      const revoked = await request.post(`${rt.api.origin}/api/admin/portal/ip-grants/${grant.id}/revoke`, {
        headers: rt.headers, data: { expected_row_version: grant.row_version, reason: "B4-ADJ-01 acceptance cleanup" },
      });
      expect(revoked.status(), "Acceptance grant revoked").toBe(200);
    }
    if (walled) {
      const panel = await /** @type {Promise<{ walls: { id: string; subject_id: string; revoked_at: string | null; }[]; }>} */ (json(await request.get(
        `${rt.api.origin}/api/ip/dockets/${docket.id}/access`, { headers: rt.headers }), "IP access panel"));
      for (const row of panel.walls.filter((item) => item.subject_id === admin.membershipId && !item.revoked_at)) {
        await ipAccessChange(rt, request, docket.id, { action: "revoke_wall", wall_id: row.id });
      }
    }
  }
}

/** @param {TesterRuntime} rt @param {APIRequestContext} request @returns {Promise<string>} */ async function localDocket(rt, request) {
  return (await localTrademark(rt, request, "B4-ADJ08 MARK")).id;
}

/** @param {TesterRuntime} rt @param {APIRequestContext} request @param {string} label @returns {Promise<{ id: string; title: string }>} */ async function localTrademark(rt, request, label) {
  const mark = stamp(label);
  const created = await json(await request.post(`${rt.api.origin}/api/ip/trademark-applications/manual`, {
    headers: rt.headers,
    data: {
      title: mark, restricted: false, asset_title: mark, jurisdiction: "IN", office: "Trade Marks Registry Delhi", filing_phase: "draft",
      source_pending_identifier_allocation: false,
      application_number: { raw_value: `${Date.now()}`.slice(-9), source: "local fixture", effective_from: "2026-10-01", is_primary: true },
      particulars: {
        form_key: "TM-A", form_version: "2026.1", mark_kind: "word",
        representation: { text: mark, evidence_reference: "fixture:adj08" },
        classes: [{ class_number: 9, specification: "Downloadable legal software" }],
        use_priority: null, parties: [{ role: "applicant", name: "Applicant Industries Private Limited" }], agent: null,
        filing_manifest: [{ key: "representation", label: "Mark representation", required: true, evidence_reference: "fixture:adj08" }],
      },
    },
  }), "Local docket prerequisite", 201);
  return { id: /** @type {string} */ (created.docket.id), title: /** @type {string} */ (created.docket.title) };
}

const DELHI_CALENDAR = "b4-adj08-delhi";

const MUMBAI_CALENDAR = "b4-adj08-mumbai";

const UK_CALENDAR = "b4-adj08-uk";

/** @param {TesterRuntime} rt @param {APIRequestContext} request @param {APIRequestContext} approver @param {string} key @param {string} name @returns {Promise<Calendar>} */ async function activeCalendar(
  rt, request, approver, key, name,
  jurisdiction = "IN",
) {
  const proposed = await /** @type {Promise<Calendar>} */ (json(await request.post(`${rt.api.origin}/api/ip/working-calendars`, {
    headers: rt.headers,
    data: {
      key, name, jurisdiction, office: jurisdiction === "IN" ? "IP India" : "UK IPO",
      timezone: jurisdiction === "IN" ? "Asia/Kolkata" : "Europe/London", weekend_days: [5, 6], holidays: [],
      exceptional_working_days: [], source_priority: ["official_gazette"], source_reference: `https://ipindia.gov.in/${key}`,
      source_hash: "c".repeat(64), effective_from: "2026-01-01",
    },
  }), "Calendar proposal", 201));
  return /** @type {Promise<Calendar>} */ (json(await approver.post(`${rt.api.origin}/api/ip/working-calendars/${proposed.id}/activate`, {
    data: { reason: "Checked against the gazetted holiday list.", conflict_reviewed: true },
  }), "Independent calendar activation"));
}

/** @param {Locator} form @param {string} seed */ async function fillRule(form, seed) {
  await form.getByLabel("Period (months)").fill("4");
  await form.getByLabel("Rule citation").fill("Trade Marks Act 1999, s.21(1) (firm-authored test rule)");
  await form.getByLabel("Effective from").fill("2026-01-01");
  await form.getByLabel("Rule source reference").fill("https://ipindia.gov.in/trade-marks-act-1999");
  await form.getByTestId("rule-source-hash-file").setInputFiles({
    name: "official-source.pdf", mimeType: "application/pdf", buffer: Buffer.from(`Trade Marks Act 1999 s.21 ${seed}`),
  });
  await expect(form.locator("#rule-source-hash-result")).toContainText("computed in this browser; the file was not uploaded.");
  await form.getByLabel("Fixture trigger date").fill("2026-01-13");
  await form.getByLabel("Expected fixture deadline").fill("2026-05-13");
}

/** @param {Page} page @param {TesterRuntime} rt @param {string} docketId @returns {Promise<Locator>} */ async function openRuleForm(page, rt, docketId) {
  const loaded = page.waitForResponse((row) => row.url().endsWith(`/api/ip/dockets/${docketId}/deadline-workspace`));
  await page.goto(`${rt.web.origin}/app/ip?docket=${docketId}&view=schedule&rule_scope=opponent_notice`);
  expect((await loaded).status()).toBe(200);
  const form = page.getByTestId("ip-deadline-governance").getByTestId("ip-rule-proposal");
  await expect(form.getByLabel("Applies to")).toHaveValue("opponent_notice");
  return form;
}

/**
 * "B4-ADJ-12 a registry identity outside the docket or of the wrong kind is refused at its field and nothing is written"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page" | "request" | "baseURL">} fixtures
 * @param {import("@playwright/test").TestInfo} info
 */
async function b4Adj12ARegistryIdentity({
  page, request, baseURL,
}, info) {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  const rt = await prepareTester(page, request, baseURL);
  try {
    const target = await registryTarget(rt, request);
    await registryRefusals(rt, request, target);
    const kind = await registryPicker(page, rt, target);
    await expectOnScreen(kind, "The identifier type is on screen beside its record");
    for (const width of [639, 640, 641, 767, 768, 769, 1279, 1280, 1281, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await kind.scrollIntoViewIfNeeded();
      await expectOnScreen(kind, `The identifier type remains usable at ${width}px`);
      const box = await kind.boundingBox();
      expect(box).not.toBeNull();
      expect(/** @type {NonNullable<typeof box>} */ (box).width).toBeGreaterThan(100);
      expect(/** @type {NonNullable<typeof box>} */ (box).x).toBeGreaterThanOrEqual(0);
      expect(/** @type {NonNullable<typeof box>} */ (box).x + /** @type {NonNullable<typeof box>} */ (box).width).toBeLessThanOrEqual(width + 1);
      await expectNoPageOverflow(page);
    }
    await markPositive(info, "b4-adj-12-registry-contract", { local: rt.local, docketId: target.docketId });
  } finally {
    await rt.release();
  }
}

/**
 * "B4-ADJ-12 [mobile] the registry identity picker offers only valid kinds at 393px and the server refuses the rest"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page" | "request" | "baseURL">} fixtures
 * @param {import("@playwright/test").TestInfo} info
 */
async function b4Adj12MobileTheRegistry({
  page, request, baseURL,
}, info) {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  const rt = await prepareTester(page, request, baseURL, page.viewportSize() ?? MOBILE);
  try {
    const target = await registryTarget(rt, request);
    await registryRefusals(rt, request, target);
    const kind = await registryPicker(page, rt, target);
    await kind.scrollIntoViewIfNeeded();
    await expectOnScreen(kind, "The identifier type fits a phone");
    await expectNoPageOverflow(page);
    await markPositive(info, "b4-adj-12-registry-contract-mobile", { local: rt.local, docketId: target.docketId });
  } finally {
    await rt.release();
  }
}

/**
 * "B4-ADJ-01 [local-only] a walled admin cannot grant portal access to a Matter they cannot see"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page" | "request" | "baseURL">} fixtures
 */
async function b4Adj01LocalOnlyA({
  page, request, baseURL,
}) {
  test.setTimeout(300_000);
  page.setDefaultTimeout(30_000);
  const rt = await prepareTester(page, request, baseURL);
  try {
    await portalWallJourney(page, request, rt, false);
  } finally {
    await rt.release();
  }
}

/**
 * "B4-ADJ-01 [mobile] [local-only] the walled-Matter refusal is anchored to the Matter field at 393px"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page" | "request" | "baseURL">} fixtures
 */
async function b4Adj01MobileLocalOnly({
  page, request, baseURL,
}) {
  test.setTimeout(300_000);
  page.setDefaultTimeout(30_000);
  const rt = await prepareTester(page, request, baseURL, page.viewportSize() ?? MOBILE);
  try {
    await portalWallJourney(page, request, rt, true);
  } finally {
    await rt.release();
  }
}

/**
 * "B4-ADJ-01 [local-only] a walled admin cannot grant IP portal access to a docket walled after it was chosen"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page" | "request" | "baseURL">} fixtures
 */
async function b4Adj01LocalOnlyA2({
  page, request, baseURL,
}) {
  test.setTimeout(300_000);
  page.setDefaultTimeout(30_000);
  const rt = await prepareTester(page, request, baseURL);
  try {
    await ipPortalWallJourney(page, request, rt, false);
  } finally {
    await rt.release();
  }
}

/**
 * "B4-ADJ-01 [mobile] [local-only] the walled-docket refusal is anchored to the docket field at 393px"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page" | "request" | "baseURL">} fixtures
 */
async function b4Adj01MobileLocalOnly2({
  page, request, baseURL,
}) {
  test.setTimeout(300_000);
  page.setDefaultTimeout(30_000);
  const rt = await prepareTester(page, request, baseURL, page.viewportSize() ?? MOBILE);
  try {
    await ipPortalWallJourney(page, request, rt, true);
  } finally {
    await rt.release();
  }
}

/**
 * "B4-ADJ-08 [local-only] the rule form picks no calendar for you and the server refuses a calendar that is no longer active"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page" | "request" | "baseURL">} fixtures
 * @param {import("@playwright/test").TestInfo} info
 */
async function b4Adj08LocalOnlyThe({
  page, request, baseURL,
}, info) {
  test.setTimeout(420_000);
  page.setDefaultTimeout(30_000);
  const rt = await prepareTester(page, request, baseURL);
  expect(rt.local, "Calendar activation needs a second approver; Ram is alone on test-legal").toBe(true);
  const approver = await colleague(rt, "admin", "Calendar Approver");
  const docketId = await localDocket(rt, request);
  const delhi = await activeCalendar(rt, request, approver.api, DELHI_CALENDAR, stamp("Delhi registry calendar"));
  const mumbai = await activeCalendar(rt, request, approver.api, MUMBAI_CALENDAR, stamp("Mumbai registry calendar"));
  const uk = await activeCalendar(rt, request, approver.api, UK_CALENDAR, stamp("UK IPO calendar"), "GB");
  const offeredCalendars = /** @param {Locator} select */ (select) => select.locator("option").evaluateAll(
    (rows) => rows.map((row) => (/** @type {HTMLOptionElement} */ (row)).value).filter(Boolean).sort());
  try {
    const form = await openRuleForm(page, rt, docketId);
    const calendar = form.getByLabel("Fixture working calendar");
    await expect(calendar, "With two active IN calendars nothing is preselected").toHaveValue("");
    await expect(calendar.locator("option[value='']")).toHaveText("Choose a working calendar");
    // The active GB calendar is never offered for an IN rule: the API would refuse it.
    expect(await offeredCalendars(calendar)).toEqual([delhi.id, mumbai.id].sort());
    await fillRule(form, rt.run);
    /** @type {string[]} */ const sent = [];
    page.on("request", (row) => { if (/\/api\/ip\/deadline-rules$/.test(new URL(row.url()).pathname)) sent.push(row.method()); });
    await form.getByRole("button", { name: "Propose rule and fixture" }).click();
    await expect(calendar).toHaveAttribute("aria-invalid", "true");
    await expect(calendar).toHaveAccessibleDescription(/Choose the active working calendar the fixture is calculated on/);
    expect(sent, "No proposal is sent without a calendar").toEqual([]);

    // Ram chooses Mumbai; another approver supersedes it before he submits.
    await calendar.selectOption(mumbai.id);
    await expect(calendar).not.toHaveAttribute("aria-invalid", "true");
    const superseding = await activeCalendar(rt, request, approver.api, MUMBAI_CALENDAR, stamp("Mumbai registry calendar v2"));
    expect(superseding.version).toBe(2);
    const refused = responseTo(page, /\/api\/ip\/deadline-rules$/, "POST");
    await form.getByRole("button", { name: "Propose rule and fixture" }).click();
    const refusal = await refused;
    expect(refusal.status(), "The server refuses a fixture on a superseded calendar").toBe(422);
    expect((await refusal.json()).errors[0].type).toBe("ip_rule_fixture_calendar_not_active");
    await expect(calendar).toHaveAttribute("aria-invalid", "true");
    await expect(calendar).toHaveAccessibleDescription(/it was replaced, withdrawn or never activated/);
    await expectOnScreen(calendar, "The refusal is anchored to the calendar field");

    // Without a page reload the picker now lists exactly the active IN calendars:
    // the superseded version is gone and no stale choice is kept.
    await expect.poll(() => offeredCalendars(calendar), { message: "The refused form reloads its calendars" })
      .toEqual([delhi.id, superseding.id].sort());
    await expect(calendar).toHaveValue("");
    await calendar.selectOption(superseding.id);
    await expect(calendar).not.toHaveAttribute("aria-invalid", "true");
    const proposed = responseTo(page, /\/api\/ip\/deadline-rules$/, "POST");
    await form.getByRole("button", { name: "Propose rule and fixture" }).click();
    const created = await proposed;
    expect(created.status()).toBe(201);
    const rule = await created.json();
    expect(rule.fixtures[0].calculation.calendar.calendar_version_id).toBe(superseding.id);

    // A later supersession is named on the rule itself as a reason it cannot activate.
    const third = await activeCalendar(rt, request, approver.api, MUMBAI_CALENDAR, stamp("Mumbai registry calendar v3"));
    expect(third.version).toBe(3);
    await openRuleForm(page, rt, docketId);
    const blocked = page.getByTestId(`ip-rule-activation-blocked-${rule.id}`);
    await expect(blocked).toContainText("Its fixtures were calculated on a working calendar that is no longer active.");
    const workspace = await json(await approver.api.get(`${rt.api.origin}/api/ip/dockets/${docketId}/deadline-workspace`),
      "Deadline workspace oracle");
    const record = (/** @type {Array<{ id: string; can_activate: boolean; activation_blocked_reasons: string[] }>} */ (workspace.rules))
      .find((row) => row.id === rule.id);
    expect(record?.can_activate).toBe(false);
    expect(record?.activation_blocked_reasons).toContain("fixture_calendar_not_active");

    // A made-up calendar is refused by the API exactly as the stale one was.
    const forged = await request.post(`${rt.api.origin}/api/ip/deadline-rules`, {
      headers: rt.headers,
      data: { key: "in-tm-opponent-notice", rule_kind: "deadline", jurisdiction: "IN", office: rule.office,
        right_kind: "trademark", proceeding_kind: rule.proceeding_kind, role: rule.role, stage: rule.stage,
        source_record_id: rule.source_record_id, source_hash: rule.source_hash, source_reference: rule.source_reference,
        effective_from: rule.effective_from, engine_compatibility: rule.engine_compatibility, definition: rule.definition,
        fixtures: [{ ...rule.fixtures[0], calculation: { ...rule.fixtures[0].calculation,
          calendar: { ...rule.fixtures[0].calculation.calendar, calendar_version_id: "made-up-calendar" } } }] },
    });
    expect(forged.status()).toBe(422);
    expect((await forged.json()).errors[0].type).toBe("ip_rule_fixture_calendar_not_active");

    // An active calendar of another jurisdiction, embedded exactly as stored, is refused at the same field.
    const foreign = await request.post(`${rt.api.origin}/api/ip/deadline-rules`, {
      headers: rt.headers,
      data: { key: "in-tm-opponent-notice", rule_kind: "deadline", jurisdiction: "IN", office: rule.office,
        right_kind: "trademark", proceeding_kind: rule.proceeding_kind, role: rule.role, stage: rule.stage,
        source_record_id: rule.source_record_id, source_hash: rule.source_hash, source_reference: rule.source_reference,
        effective_from: rule.effective_from, engine_compatibility: rule.engine_compatibility, definition: rule.definition,
        fixtures: [{ ...rule.fixtures[0], calculation: { ...rule.fixtures[0].calculation, calendar: {
          calendar_version_id: uk.id, timezone: uk.timezone, weekend_days: uk.weekend_days, holidays: uk.holidays,
          exceptional_working_days: uk.exceptional_working_days, source_reference: uk.source_reference, source_hash: uk.source_hash,
        } } }] },
    });
    expect(foreign.status()).toBe(422);
    const foreignError = (await foreign.json()).errors[0];
    expect(foreignError.type).toBe("ip_rule_fixture_calendar_jurisdiction_mismatch");
    expect(foreignError.loc).toEqual(["body", "fixtures", 0, "calculation", "calendar", "calendar_version_id"]);
    await markPositive(info, "b4-adj-08-rule-calendar", { rule_version_id: rule.id });
  } finally {
    await approver.api.dispose();
    await rt.release();
  }
}

/**
 * "B4-ADJ-08 [mobile] [local-only] choosing the fixture calendar is required and readable at 393px"
 * @param {Pick<import("./support/run-only-bodies").TestArgs<typeof import("@playwright/test").test>, "page" | "request" | "baseURL">} fixtures
 * @param {import("@playwright/test").TestInfo} info
 */
async function b4Adj08MobileLocalOnly({
  page, request, baseURL,
}, info) {
  test.setTimeout(420_000);
  page.setDefaultTimeout(30_000);
  const rt = await prepareTester(page, request, baseURL, page.viewportSize() ?? MOBILE);
  expect(rt.local, "Calendar activation needs a second approver; Ram is alone on test-legal").toBe(true);
  const approver = await colleague(rt, "admin", "Calendar Approver");
  const docketId = await localDocket(rt, request);
  const delhi = await activeCalendar(rt, request, approver.api, DELHI_CALENDAR, stamp("Delhi registry calendar"));
  const mumbai = await activeCalendar(rt, request, approver.api, MUMBAI_CALENDAR, stamp("Mumbai registry calendar"));
  await activeCalendar(rt, request, approver.api, UK_CALENDAR, stamp("UK IPO calendar"), "GB");
  try {
    const form = await openRuleForm(page, rt, docketId);
    const calendar = form.getByLabel("Fixture working calendar");
    await expect(calendar).toHaveValue("");
    const offered = await calendar.locator("option").evaluateAll((rows) => rows.map((row) => (/** @type {HTMLOptionElement} */ (row)).value).filter(Boolean));
    expect(offered.sort(), "Only the IN calendars are offered for an IN rule").toEqual([delhi.id, mumbai.id].sort());
    await fillRule(form, rt.run);
    const submit = form.getByRole("button", { name: "Propose rule and fixture" });
    await submit.scrollIntoViewIfNeeded();
    await submit.tap();
    await expect(calendar).toHaveAttribute("aria-invalid", "true");
    const error = form.locator("#rule-fixture-calendar-error");
    await error.scrollIntoViewIfNeeded();
    await expectOnScreen(error, "The calendar error is readable on a phone");
    await expectNoPageOverflow(page);
    await calendar.selectOption(delhi.id);
    const proposed = responseTo(page, /\/api\/ip\/deadline-rules$/, "POST");
    await submit.tap();
    const created = await proposed;
    expect(created.status()).toBe(201);
    expect((await created.json()).fixtures[0].calculation.calendar.calendar_version_id).toBe(delhi.id);
    await expectNoPageOverflow(page);
    await markPositive(info, "b4-adj-08-rule-calendar-mobile", { docketId });
  } finally {
    await approver.api.dispose();
    await rt.release();
  }
}

module.exports = {
  b4Adj12ARegistryIdentity,
  b4Adj12MobileTheRegistry,
  b4Adj01LocalOnlyA,
  b4Adj01MobileLocalOnly,
  b4Adj01LocalOnlyA2,
  b4Adj01MobileLocalOnly2,
  b4Adj08LocalOnlyThe,
  b4Adj08MobileLocalOnly,
};
