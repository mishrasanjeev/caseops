import { expect, test, type Page } from "@playwright/test";
import { expectProvisionedDocumentTaxonomy } from "./support/ip-document-taxonomy";

const PROD_BASE_URL = process.env.PROD_BASE_URL ?? "https://caseops.ai";
const PROD_API_BASE_URL =
  process.env.PROD_API_BASE_URL ?? "https://api.caseops.ai";
const COMPANY_SLUG = process.env.CASEOPS_RAM_PROD_SLUG ?? "legal";
const TESTER_EMAIL = process.env.CASEOPS_RAM_PROD_EMAIL ?? "hari.gupta@gmail.com";
const CANARY_DOCKET_IDENTIFIER = "TM-IPLF-024B-PROD";
// The readiness reasons a tenant clears itself in Workspace configuration.
const TENANT_SETUP_REASONS = ["workspace_not_configured", "tenant_disabled", "readiness_test_failed"];

function requiredPassword(): string {
  const password = process.env.CASEOPS_RAM_PROD_PASSWORD?.trim() ?? "";
  if (!password) throw new Error("CASEOPS_RAM_PROD_PASSWORD is required for production proof.");
  return password;
}

async function signIn(page: Page): Promise<void> {
  await page.goto(`${PROD_BASE_URL}/sign-in`);
  await page.locator("#company-slug").fill(COMPANY_SLUG);
  await page.locator("#email").fill(TESTER_EMAIL);
  await page.locator("#password").fill(requiredPassword());
  const login = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/auth/login" &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: /^Sign in$/ }).click();
  expect((await login).status()).toBe(200);
  await page.waitForURL(new RegExp(`${PROD_BASE_URL}/app(?:[/?]|$)`));
}

async function csrfHeaders(page: Page): Promise<Record<string, string>> {
  const cookies = await page.context().cookies();
  const csrf = cookies.find((cookie) => cookie.name === "caseops_csrf")?.value;
  expect(csrf, "caseops_csrf cookie must exist after sign-in").toBeTruthy();
  return { "X-CSRF-Token": csrf! };
}

// December 3, 2026: every plan includes the IP workspace, so this QA tenant is
// held back only by its own unfinished IP setup, never by its plan.
test("IPLF-023B production keeps legal automation and records closed until IP setup at 360px", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await signIn(page);
  const protectedRequests: string[] = [];
  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname;
    if (
      pathname.includes("/deadline-workspace") ||
      pathname.includes("/deadline-rules") ||
      pathname.includes("/working-calendars")
    ) {
      protectedRequests.push(pathname);
    }
  });
  const readinessResponse = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/ip/readiness" &&
      response.request().method() === "GET",
  );
  await page.setViewportSize({ width: 360, height: 900 });
  await page.goto(`${PROD_BASE_URL}/app/ip`);
  const readiness = await readinessResponse;
  expect(readiness.status()).toBe(200);
  const body = (await readiness.json()) as {
    workspace_available: boolean;
    features: Array<{ feature_id: string; entitled: boolean; blocked_reasons: string[] }>;
  };
  expect(body.workspace_available).toBe(false);
  for (const feature of body.features) {
    expect(feature.entitled, `${feature.feature_id} is included in every plan`).toBe(true);
    expect(feature.blocked_reasons, `${feature.feature_id} has no plan gate`).not.toContain("missing_entitlement");
  }
  const core = body.features.find((feature) => feature.feature_id === "workspace_core");
  expect(core, "readiness lists workspace_core").toBeDefined();
  expect(core!.blocked_reasons.length).toBeGreaterThan(0);
  for (const reason of core!.blocked_reasons) {
    expect(TENANT_SETUP_REASONS, `workspace_core waits only on the tenant's own setup, not ${reason}`).toContain(reason);
  }
  await expect(page.getByRole("heading", { name: "IP workspace setup" })).toBeVisible();
  await expect(page.getByText(/not in your plan/i)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Legal deadline control" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Rule and calendar governance" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Calculate deadline proposal" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Confirm legal deadline" })).toHaveCount(0);
  expect(protectedRequests).toEqual([]);

  const setup = page.getByRole("heading", { name: "IP workspace setup" });
  const box = await setup.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(360);
});

test("IPLF-024A production serves the exact document contract to the entitled QA tenant", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const unauthenticated = await fetch(
    `${PROD_API_BASE_URL}/api/ip/documents/foundation-contract`,
  );
  expect(unauthenticated.status).toBe(401);

  await signIn(page);
  const foundation = await page.request.get(
    `${PROD_API_BASE_URL}/api/ip/documents/foundation-contract`,
  );
  expect(foundation.status(), await foundation.text()).toBe(200);
  expect(await foundation.json()).toEqual({
    identity_owner: "ip_documents",
    version_owner: "ip_document_versions",
    link_owner: "ip_document_links",
    binary_storage_owner: "shared_document_storage",
    processing_queue_owner: "document_processing_jobs",
    processing_target_type: "ip_document_version",
    taxonomy_version: "ip-document-taxonomy-v1",
    naming_pattern:
      "[ClientCode]_[AssetType]_[Mark]_[Jurisdiction]_[ApplicationNo]_[ProceedingType]_[ProceedingNo]_[DocumentType]_[YYYY-MM-DD]_[Version]",
    supported_link_targets: ["docket", "application", "proceeding", "event", "deadline"],
  });

  const taxonomy = await page.request.get(`${PROD_API_BASE_URL}/api/ip/document-taxonomy`);
  expect(taxonomy.status(), await taxonomy.text()).toBe(200);
  const taxonomyBody = (await taxonomy.json()) as {
    taxonomy_version: string;
    entries: unknown[];
  };
  expect(taxonomyBody.taxonomy_version).toBe("ip-document-taxonomy-v1");
  expect(Array.isArray(taxonomyBody.entries)).toBe(true);
});

test("IPLF-024B production runs the reusable, locked, fail-closed document journey", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await signIn(page);
  const headers = await csrfHeaders(page);

  await expectProvisionedDocumentTaxonomy(page.request, PROD_API_BASE_URL, headers);

  const aliasPreview = await page.request.post(
    `${PROD_API_BASE_URL}/api/ip/document-taxonomy/import-aliases`,
    {
      headers,
      data: {
        dry_run: true,
        entries: [{
          taxonomy_key: "evidence",
          aliases: ["Production QA Evidence Affidavit"],
        }],
      },
    },
  );
  expect(aliasPreview.status(), await aliasPreview.text()).toBe(200);
  const aliasPreviewBody = await aliasPreview.json();
  expect(aliasPreviewBody.conflicts).toEqual([]);
  // Preview only: the shared tester tenant's taxonomy is configuration, and
  // this journey must not change it to pass.
  expect(aliasPreviewBody.imported_count + aliasPreviewBody.unchanged_count).toBe(1);

  // The canary docket is selected by its own identifier, never as whatever
  // docket happens to be first: the tenant is shared and retains every run.
  const listedDockets = await page.request.get(`${PROD_API_BASE_URL}/api/ip/dockets`, {
    params: { query: CANARY_DOCKET_IDENTIFIER, limit: 200 },
  });
  expect(listedDockets.status(), await listedDockets.text()).toBe(200);
  const docketListing = (await listedDockets.json()) as {
    dockets?: Array<{ id: string; primary_identifier: string | null }>;
    count?: number;
    next_cursor?: string | null;
  };
  expect(Array.isArray(docketListing.dockets), JSON.stringify(docketListing)).toBe(true);
  expect(docketListing.count, JSON.stringify(docketListing)).toBe(docketListing.dockets?.length);
  expect(docketListing.next_cursor ?? null, "every canary match is on this page").toBeNull();
  let docketId = (docketListing.dockets ?? [])
    .filter((docket) => docket.primary_identifier === CANARY_DOCKET_IDENTIFIER)
    .map((docket) => docket.id)
    .sort()[0];
  if (!docketId) {
    const createdDocket = await page.request.post(`${PROD_API_BASE_URL}/api/ip/dockets`, {
      headers,
      data: {
        title: "IPLF-024B production document canary",
        primary_identifier: CANARY_DOCKET_IDENTIFIER,
        particulars: {
          form_key: "TM-A",
          form_version: "2026.1",
          mark_kind: "word",
          representation: {
            text: "DOCUMENT CANARY",
            evidence_reference: "attachment:iplf-024b-production-canary",
          },
          classes: [{ class_number: 42, specification: "Legal workflow software" }],
          use_priority: null,
          parties: [{ role: "applicant", name: "CaseOps QA Bot LLP" }],
          agent: null,
          filing_manifest: [{
            key: "representation",
            label: "Mark representation",
            required: true,
            evidence_reference: "attachment:iplf-024b-production-canary",
          }],
        },
      },
    });
    expect(createdDocket.status(), await createdDocket.text()).toBe(201);
    docketId = (await createdDocket.json()).id as string;
  }

  const bytes = Buffer.from("IPLF-024B stable production QA evidence. ".repeat(30));
  const uploadDocument = (filename: string, privileged = false) =>
    page.request.post(`${PROD_API_BASE_URL}/api/ip/documents/upload`, {
      headers,
      multipart: {
        metadata_json: JSON.stringify({
          taxonomy_key: "evidence",
          title: privileged
            ? "IPLF-024B privileged production canary"
            : "IPLF-024B production document canary",
          confidentiality: privileged ? "restricted" : "internal",
          is_privileged: privileged,
          client_code: "CASEOPS-QA",
          asset_type: "Trademark",
          mark: privileged ? "PRIVILEGED CANARY" : "DOCUMENT CANARY",
          jurisdiction: "IN",
          document_date: "2026-08-09",
          links: [{ target_type: "docket", target_id: docketId }],
        }),
        upload: {
          name: filename,
          mimeType: "text/plain",
          buffer: privileged
            ? Buffer.from("Privileged IPLF-024B production QA advice. ".repeat(30))
            : bytes,
        },
      },
    });

  const uploaded = await uploadDocument("=iplf-024b-production-canary.txt");
  expect(uploaded.status(), await uploaded.text()).toBe(200);
  const uploadedBody = await uploaded.json();
  const documentId = (uploadedBody.outcome === "created"
    ? uploadedBody.document.id
    : uploadedBody.duplicate_candidates[0].document_id) as string;

  await expect.poll(async () => {
    const response = await page.request.get(`${PROD_API_BASE_URL}/api/ip/documents/${documentId}`);
    expect(response.status(), await response.text()).toBe(200);
    return (await response.json()).versions[0].processing_status as string;
  }, { timeout: 45_000 }).toBe("indexed");
  let documentResponse = await page.request.get(
    `${PROD_API_BASE_URL}/api/ip/documents/${documentId}`,
  );
  let documentBody = await documentResponse.json();
  expect(documentBody.versions[0].original_filename).toBe(
    "=iplf-024b-production-canary.txt",
  );
  expect(documentBody.versions[0].display_name).not.toBe(
    documentBody.versions[0].original_filename,
  );
  expect(documentBody.versions[0].ai_eligible).toBe(true);

  const duplicate = await uploadDocument("different-production-name.txt");
  expect(duplicate.status(), await duplicate.text()).toBe(200);
  const duplicateBody = await duplicate.json();
  expect(duplicateBody.outcome).toBe("duplicate_found");
  expect(duplicateBody.duplicate_candidates[0].document_id).toBe(documentId);

  const transitionTargets: Record<string, string> = {
    draft: "review",
    review: "approved",
    approved: "filed",
    filed: "served",
    served: "accepted",
    rejected: "draft",
  };
  while (documentBody.versions[0].state !== "accepted") {
    const version = documentBody.versions[0];
    const targetState = transitionTargets[version.state];
    expect(targetState, `Unexpected production document state ${version.state}`).toBeTruthy();
    const transition = await page.request.post(
      `${PROD_API_BASE_URL}/api/ip/documents/${documentId}/versions/${version.version}/transition`,
      {
        headers,
        data: {
          expected_current_version: documentBody.current_version,
          expected_state: version.state,
          target_state: targetState,
        },
      },
    );
    expect(transition.status(), await transition.text()).toBe(200);
    documentBody = await transition.json();
  }
  expect(documentBody.versions[0].locked_by_membership_id).toBeTruthy();
  expect(documentBody.versions[0].locked_at).toBeTruthy();

  const downloaded = await page.request.get(
    `${PROD_API_BASE_URL}/api/ip/documents/${documentId}/versions/${documentBody.current_version}/download`,
  );
  expect(downloaded.status(), await downloaded.text()).toBe(200);
  expect(Buffer.from(await downloaded.body())).toEqual(bytes);

  const privilegedUpload = await uploadDocument("iplf-024b-privileged-canary.txt", true);
  expect(privilegedUpload.status(), await privilegedUpload.text()).toBe(200);
  const privilegedBody = await privilegedUpload.json();
  const privilegedDocumentId = (privilegedBody.outcome === "created"
    ? privilegedBody.document.id
    : privilegedBody.duplicate_candidates[0].document_id) as string;
  const policy = await page.request.get(
    `${PROD_API_BASE_URL}/api/ip/documents/${privilegedDocumentId}/policy`,
  );
  expect(policy.status(), await policy.text()).toBe(200);
  expect(await policy.json()).toMatchObject({
    ai_retrieval_allowed: false,
    portal_share_allowed: false,
    export_allowed: false,
    notification_content_allowed: false,
  });
  const denied = await page.request.post(
    `${PROD_API_BASE_URL}/api/ip/documents/${privilegedDocumentId}/authorize-action`,
    { headers, data: { action: "portal_share" } },
  );
  expect(denied.status()).toBe(403);
});
