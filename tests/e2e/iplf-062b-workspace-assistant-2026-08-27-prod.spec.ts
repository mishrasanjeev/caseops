import { expect, test } from "@playwright/test";

import { expectStatus } from "./support/iplf058b";
import { disposeMatter } from "./support/retire-records";

const WEB = (process.env.PROD_BASE_URL ?? "https://caseops.ai").trim();
const API = (process.env.PROD_API_BASE_URL ?? "https://api.caseops.ai").trim();
const SLUG = (process.env.CASEOPS_IP_QA_SLUG ?? "caseops-ip-qa").trim();
const EMAIL = (
  process.env.CASEOPS_IP_QA_EMAIL ?? "ip-qa-bot@caseops.ai"
).trim();

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

test("IPLF-062B production proves the exact scoped-assistant release", async ({
  page,
}) => {
  const expectedSha = required("CASEOPS_EXPECTED_RELEASE_SHA");
  const [apiIdentity, webIdentity] = await Promise.all([
    page.request.get(`${API}/api/build`),
    page.request.get(`${WEB}/api/release-identity`),
  ]);
  await expectStatus(apiIdentity, 200, "API release identity");
  await expectStatus(webIdentity, 200, "web release identity");
  expect((await apiIdentity.json()).release_sha).toBe(expectedSha);
  expect((await webIdentity.json()).release_sha).toBe(expectedSha);

  const login = await page.request.post(`${API}/api/auth/login`, {
    data: {
      company_slug: SLUG,
      email: EMAIL,
      password: required("CASEOPS_IP_QA_PASSWORD"),
    },
  });
  await expectStatus(login, 200, "IP QA sign-in");
  const identity = await login.json();
  const headers = { Authorization: `Bearer ${identity.access_token}` };
  const originalPolicyResponse = await page.request.get(
    `${API}/api/admin/tenant-ai-policy`,
    {
      headers,
    },
  );
  await expectStatus(
    originalPolicyResponse,
    200,
    "read production assistant policy",
  );
  const originalPolicy = await originalPolicyResponse.json();

  const enabledResponse = await page.request.patch(
    `${API}/api/admin/tenant-ai-policy`,
    {
      headers,
      data: {
        expected_version: originalPolicy.policy_version,
        workspace_assistant_enabled: true,
        assistant_retention_days: originalPolicy.assistant_retention_days,
        allowed_models_assistant: [],
      },
    },
  );
  await expectStatus(
    enabledResponse,
    200,
    "enable production QA assistant policy",
  );
  const enabledPolicy = await enabledResponse.json();

  let createdMatterId: string | undefined;
  try {
    const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const matter = await page.request.post(`${API}/api/matters/`, {
      headers,
      data: {
        matter_code: `AI-PROD-${runId}`,
        title: `Production assistant ${runId}`,
        practice_area: "Intellectual Property",
        forum_level: "high_court",
      },
    });
    await expectStatus(matter, 200, "production assistant matter fixture");
    const matterRecord = await matter.json();
    createdMatterId = matterRecord.id;

    await page.goto(WEB);
    await page.evaluate(
      (context) =>
        window.localStorage.setItem(
          "caseops.session.context",
          JSON.stringify(context),
        ),
      {
        company: identity.company,
        user: identity.user,
        membership: identity.membership,
        capabilities: identity.capabilities,
      },
    );
    await page.goto(`${WEB}/app/assistant`);
    await expect(
      page.getByRole("heading", { name: "Ask this Workspace" }),
    ).toBeVisible();
    await page
      .getByRole("textbox", { name: "Find workspace records" })
      .fill(`AI-PROD-${runId}`);
    await page.getByRole("button", { name: "Find permitted records" }).click();
    await page
      .getByRole("button", { name: `Add Production assistant ${runId}` })
      .click();
    await page.getByRole("button", { name: "Start conversation" }).click();
    await page
      .getByRole("textbox", { name: "Ask this workspace" })
      .fill("What is this matter's status and practice area?");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    const opened = page.waitForResponse((response) =>
      /\/api\/workspace-assistant\/sessions\/[^/]+\/citations\/[^/]+\/open$/.test(new URL(response.url()).pathname)
      && response.request().method() === "POST");
    await page.getByRole("button", { name: new RegExp(`AI-PROD-${runId}`, "i") }).click();
    const openResponse = await opened;
    expect(openResponse.status(), "Production source opening must reauthorize and audit").toBe(200);
    expect((await openResponse.json()).source_url).toBe(`/app/matters/${matterRecord.id}`);
    await expect(page).toHaveURL(`${WEB}/app/matters/${matterRecord.id}`);
    await page.goBack();
    await page.getByRole("button", { name: new RegExp(`Ask.*Production assistant ${runId}`) }).click();
    await expect(page.getByText(/What is this matter's status and practice area\?/)).toBeVisible();
    await expect(page.getByText(/tokens$/)).toHaveCount(0);

    await page.setViewportSize({ width: 360, height: 800 });
    await expect(
      page.getByRole("textbox", { name: "Ask this workspace" }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth + 1,
      ),
    ).toBe(false);
  } finally {
    // Every run's synthetic Matter is disposed, pass or fail; the policy is
    // restored even when disposal fails, and the disposal failure is reported.
    let disposalError: unknown;
    if (createdMatterId) {
      try {
        await disposeMatter(page.request, API, headers, createdMatterId,
          "IPLF-062B production assistant fixture disposed after the run.");
      } catch (error) {
        disposalError = error;
      }
    }
    const restore = await page.request.patch(
      `${API}/api/admin/tenant-ai-policy`,
      {
        headers,
        data: {
          expected_version: enabledPolicy.policy_version,
          workspace_assistant_enabled:
            originalPolicy.workspace_assistant_enabled,
          assistant_retention_days: originalPolicy.assistant_retention_days,
          allowed_models_assistant: originalPolicy.allowed_models_assistant,
        },
      },
    );
    await expectStatus(restore, 200, "restore production QA assistant policy");
    if (disposalError) throw disposalError;
  }
});
