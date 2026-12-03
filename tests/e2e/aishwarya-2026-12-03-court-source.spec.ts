/**
 * Aishwarya 2026-12-03 row 5 (nova-legal): "Source Link Opens an Incorrect
 * Court Profile Page Instead of the Case Document".
 *
 * Journey (local and production, desktop and phone): Courts -> Delhi High
 * Court -> Source-backed case list -> open a listed case whose stored source
 * is a bare court PDF file name (exactly what corpus ingest writes). The case
 * must open the in-app judgment viewer for that authority id, showing the
 * case's title and readable judgment text, and never "Court not found".
 *
 * Production reads the real Delhi High Court corpus and creates nothing; the
 * only write is the viewer's own audit row. Locally one corpus-shaped Delhi
 * High Court judgment is seeded (source ecourts-hc, source_reference
 * "<CNR>_1_<date>.pdf", text with "Page N of M" footers) because a fresh local
 * database has no corpus.
 */
import fs from "node:fs";
import path from "node:path";

import { expect, test, type Page, type TestInfo } from "@playwright/test";

import { e2eEnv, repoRoot } from "./support/env";
import { runLocalPythonFixture } from "./support/local-python-fixture";
import { expectNoPageOverflow, json, markPositive, prepareTester, type TesterRuntime } from "./support/ram-bugs4";

test.use({ trace: "off", screenshot: "off", video: "off", storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: "default", retries: 0 });

const DESKTOP = { width: 1440, height: 900 };
const MOBILE = { width: 393, height: 851 };
const COURT_ID = "delhi-hc";
const VISIBLE_CASES = 6; // the court page shows the first six cases before "Show all"

type CaseRow = {
  id: string;
  title: string;
  source: string;
  source_reference: string | null;
  source_action: { state: string; open_url: string | null };
};

function apiPython(): { command: string; args: string[] } {
  const direct = path.join(repoRoot, "apps", "api", ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
  return fs.existsSync(direct) ? { command: direct, args: [] }
    : { command: "uv", args: ["--directory", "apps/api", "run", "--no-sync", "python"] };
}

/** Local only: one Delhi High Court judgment stored the way corpus ingest stores it. */
async function seedCorpusShapedJudgment(): Promise<{ id: string; title: string; fileName: string }> {
  const python = apiPython();
  const code = String.raw`
import json
from datetime import UTC, date, datetime
from uuid import uuid4

from caseops_api.db.models import AuthorityDocument, AuthorityDocumentType
from caseops_api.db.session import get_session_factory

suffix = uuid4().hex[:8].upper()
title = f"ASHOK KUMAR vs MUNICIPAL CORPORATION OF DELHI & ORS {suffix}"
file_name = f"DLHC01045{suffix}_1_{date.today().isoformat()}.pdf"
pages = [
    "IN THE HIGH COURT OF DELHI AT NEW DELHI\nW.P.(C) 4521/2019\n" + title
    + "\n1. The petitioner challenges the demolition notice issued by the respondents."
    + "\nW.P.(C) 4521/2019 Page 1 of 3",
    "2. The respondents submit that the construction was unauthorised."
    + "\n3. The sanctioned plan on record does not cover the third floor."
    + "\nW.P.(C) 4521/2019 Page 2 of 3",
    "4. The writ petition is disposed of with liberty to seek regularisation."
    + "\nW.P.(C) 4521/2019 Page 3 of 3",
]
text = "\n ".join(pages)
with get_session_factory()() as session:
    document = AuthorityDocument(
        source="ecourts-hc",
        adapter_name="corpus-ingest",
        court_name="Delhi High Court",
        forum_level="high_court",
        document_type=AuthorityDocumentType.JUDGMENT,
        title=title,
        case_reference="W.P.(C) 4521/2019",
        decision_date=date.today(),
        canonical_key=f"e2e-aishwarya-20261203-{suffix}",
        source_reference=file_name,
        summary=text[:400],
        document_text=text,
        extracted_char_count=len(text),
        ingested_at=datetime.now(UTC),
    )
    session.add(document)
    session.commit()
    print(json.dumps({"id": document.id, "title": title, "fileName": file_name}))
`;
  const result = await runLocalPythonFixture(python.command, [...python.args, "-c", code], {
    cwd: repoRoot,
    env: { ...process.env, ...e2eEnv },
    encoding: "utf8",
  });
  expect(result.status, result.stderr || result.stdout).toBe(0);
  return JSON.parse(result.stdout.trim().split("\n").pop()!);
}

async function openDelhiHighCourt(page: Page, rt: TesterRuntime): Promise<CaseRow[]> {
  await page.goto(`${rt.web.origin}/app/courts`);
  const profile = page.waitForResponse(r => new URL(r.url()).pathname === `/api/courts/${COURT_ID}`
    && r.request().method() === "GET", { timeout: 60_000 });
  const courtLink = page.locator(`a[href="/app/courts/${COURT_ID}"]`).first();
  await courtLink.scrollIntoViewIfNeeded();
  await courtLink.click();
  await page.waitForURL(new RegExp(`/app/courts/${COURT_ID}$`));
  const body = await json(await profile, "Delhi High Court profile");
  await expect(page.getByRole("heading", { level: 1, name: "Delhi High Court" })).toBeVisible();
  return body.analytics?.case_list ?? [];
}

async function journey(page: Page, rt: TesterRuntime, info: TestInfo, viewport: { width: number }) {
  const seeded = rt.local ? await seedCorpusShapedJudgment() : null;
  const cases = await openDelhiHighCourt(page, rt);
  const visible = cases.slice(0, VISIBLE_CASES);
  // The tester's class of record: corpus judgments whose stored source is a bare PDF file name.
  const target = seeded
    ? visible.find(row => row.id === seeded.id)
    : visible.find(row => row.source === "ecourts-hc" && /^[^/:\\]+\.pdf$/i.test(row.source_reference ?? ""));
  expect(target, "The court page lists a corpus judgment stored with a bare PDF file name").toBeTruthy();
  expect(target!.source_action.state).not.toBe("available");
  expect(target!.source_action.open_url).toBeNull();

  const list = page.getByTestId("court-source-case-list");
  await expect(list).toBeVisible();
  // No link on the court page may resolve a stored value relative to /app/courts/<court>.
  const hrefs = await page.locator("main a[href]").evaluateAll(anchors =>
    anchors.map(anchor => anchor.getAttribute("href") ?? ""));
  expect(hrefs.filter(href => !/^(\/(?!\/)|https?:\/\/|#|mailto:)/.test(href) || /\.pdf(?:$|[?#])/i.test(href)),
    "relative or file-name links on the court page").toEqual([]);

  const open = list.getByRole("link", { name: `Source document: ${target!.title}` });
  await open.scrollIntoViewIfNeeded();
  const viewerResponse = page.waitForResponse(r => new URL(r.url()).pathname === `/api/authorities/documents/${target!.id}`
    && r.request().method() === "GET", { timeout: 60_000 });
  await open.click();
  await page.waitForURL(url => url.pathname === `/app/research/authorities/${encodeURIComponent(target!.id)}`);
  const view = await json(await viewerResponse, "Judgment viewer");
  expect(view.id).toBe(target!.id);
  expect(view.text_state).toBe("available");

  await expect(page.getByRole("heading", { level: 1, name: target!.title })).toBeVisible();
  await expect(page.getByText(/Court not found/i)).toHaveCount(0);
  await expect(page.getByText(/Could not load court profile/i)).toHaveCount(0);
  const pages = page.getByTestId("authority-viewer-page");
  await expect(pages.first()).toBeVisible();
  const text = (await pages.allInnerTexts()).join("\n");
  expect(text.replace(/\s+/g, " ").trim().length, "readable judgment text").toBeGreaterThan(200);
  if (seeded) {
    await expect(pages).toHaveCount(3);
    await expect(pages.nth(0)).toContainText("challenges the demolition notice");
    await expect(pages.nth(2)).toContainText("disposed of with liberty");
    await expect(page.getByTestId("authority-viewer-provenance")).toContainText(seeded.fileName);
  }
  // The stored file name is shown as provenance text, never followed as a link.
  expect(await page.locator(`a[href*=".pdf"]`).count()).toBe(0);
  await expectNoPageOverflow(page);
  await markPositive(info, "aishwarya-row5-source-opens-judgment", {
    authority_id: target!.id, viewport: viewport.width, pages: view.pages.length,
  });

  // Back returns to the same court profile.
  await page.getByRole("link", { name: /Back to court profile/ }).click();
  await page.waitForURL(new RegExp(`/app/courts/${COURT_ID}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Delhi High Court" })).toBeVisible();
}

test("Aishwarya row 5: a court case's Source opens that judgment in the viewer, not a court profile", async (
  { page, request, baseURL }, info,
) => {
  test.setTimeout(300_000);
  const rt = await prepareTester(page, request, baseURL, DESKTOP);
  await journey(page, rt, info, DESKTOP);
  await rt.release();
});

test("Aishwarya row 5 [mobile]: the judgment opens readably on a phone without sideways scroll", async (
  { page, request, baseURL }, info,
) => {
  test.setTimeout(300_000);
  const rt = await prepareTester(page, request, baseURL, MOBILE);
  await journey(page, rt, info, MOBILE);
  await rt.release();
});
