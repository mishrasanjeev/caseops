export const reportedDraftTarget = {
  matterId: "7771c86f-a6d6-442f-a675-4be40622dc05",
  draftId: "3e81e0ec-e193-4be1-9f3f-b5fee1dcb4f5",
  versionId: "cc114a40-7bb5-422d-9499-988b69c0f4d4",
  bodySha256: "71cf6b959c63e107c46d84b93e736ed8f98418e95fbbf892dd6614490bf1f074",
} as const;

export function assertReportedDraftSource<T extends { id: string; body: string }>(
  draft: { id: string; matter_id: string | null; current_version_id: string | null; versions: T[] },
  digest: (body: string) => string,
): T {
  if (draft.id !== reportedDraftTarget.draftId || draft.matter_id !== reportedDraftTarget.matterId
    || draft.current_version_id !== reportedDraftTarget.versionId) {
    throw new Error("Reported draft identity/version differs; retained source was not changed.");
  }
  const versions = draft.versions.filter(row => row.id === reportedDraftTarget.versionId);
  if (versions.length !== 1 || digest(versions[0].body) !== reportedDraftTarget.bodySha256) {
    throw new Error("Reported draft source digest differs or version is absent/ambiguous; retained source was not changed.");
  }
  return versions[0];
}

export function productionDraftSettings(baseURL: string, env: Record<string, string | undefined>) {
  const required = (key: string) => {
    const value = env[key]?.trim();
    if (!value) throw new Error(`BUG001 production requires ${key}.`);
    return value;
  };
  const canonical = (value: string, expected: string) => {
    let url: URL;
    try { url = new URL(value); } catch { throw new Error("BUG001 production origin is invalid."); }
    if (url.origin !== expected || url.pathname !== "/" || url.username || url.password || url.search || url.hash) {
      throw new Error("BUG001 production requires canonical HTTPS origins.");
    }
    return url.origin;
  };
  const web = canonical(baseURL, "https://caseops.ai");
  const api = canonical(required("PROD_API_BASE_URL"), "https://api.caseops.ai");
  const sha = required("CASEOPS_EXPECTED_RELEASE_SHA");
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error("BUG001 production requires an exact 40-hex serving SHA.");
  if ((env.CASEOPS_B5_DRAFT_MATTER_ID ?? reportedDraftTarget.matterId) !== reportedDraftTarget.matterId
    || (env.CASEOPS_B5_DRAFT_ID ?? reportedDraftTarget.draftId) !== reportedDraftTarget.draftId) {
    throw new Error("BUG001 production may only read the owner-reported retained draft.");
  }
  const slug = required("CASEOPS_RAM_PROD_SLUG"), email = required("CASEOPS_RAM_PROD_EMAIL");
  if (slug !== "test-legal" || email.toLowerCase() !== "ram@testfirm.com") {
    throw new Error("BUG001 production requires the actual reporting QA account.");
  }
  return { web, api, sha, slug, email, password: required("CASEOPS_RAM_PROD_PASSWORD"), ...reportedDraftTarget };
}

export function allowedProductionDraftRead(pathname: string): boolean {
  const matter = `/api/matters/${reportedDraftTarget.matterId}`;
  const draft = `${matter}/drafts/${reportedDraftTarget.draftId}`;
  const draftingDraft = `/api/drafting/matters/${reportedDraftTarget.matterId}/drafts/${reportedDraftTarget.draftId}`;
  return ["/api/auth/me", "/api/build", "/api/ai-jobs", "/api/drafting/court-profiles", "/api/recipient-inbox", "/api/teams/", matter, `${matter}/workspace`, `${matter}/drafts`, `${matter}/drafting-data`,
    draft, `${draft}/compare`, `${draft}/filing-checklist`, `${draft}/export.pdf`,
    `${draftingDraft}/filing-checklist`, `${draftingDraft}/court-profile`].includes(pathname);
}

export function productionDraftRequestPolicy(value: string, method: string, marker: string | undefined, settings: { web: string; api: string }) {
  const url = new URL(value);
  if (url.protocol === "blob:") return "read";
  if (![settings.web, settings.api].includes(url.origin)) return "external";
  if (method !== "OPTIONS" && marker !== "no-paid-providers") return "blocked";
  const loginPath = url.origin === settings.api && url.pathname === "/api/auth/login";
  if (loginPath && method === "POST") return "login";
  if (loginPath && method === "OPTIONS") return "read";
  const recentViewPath =
    url.origin === settings.api &&
    url.pathname === `/api/matters/${reportedDraftTarget.matterId}/recent-view`;
  if (recentViewPath && (method === "POST" || method === "OPTIONS")) return "telemetry";
  return ["GET", "HEAD", "OPTIONS"].includes(method)
    && (url.origin === settings.web || allowedProductionDraftRead(url.pathname)) ? "read" : "blocked";
}

export function citationReviewExportGuard(status: number, problem: unknown, draftStatus: string, verifiedCount: number) {
  const detail = problem && typeof problem === "object" && "detail" in problem ? problem.detail : null;
  return status === 422 && verifiedCount <= 0 && !["approved", "finalized"].includes(draftStatus)
    && typeof detail === "string" && detail.includes("zero verified citations") && detail.includes("PDF export is refused");
}

// Observe the real application's blob download handoff, but cancel native saving.
// Only a digest/size receipt leaves page memory; no PDF bytes or filename do.
export function capturePdfDownloadsInMemory() {
  const state = window as unknown as { __bug001Download: { count: number; hash: string | null; bytes: number; invalid: boolean } };
  state.__bug001Download = { count: 0, hash: null, bytes: 0, invalid: false };
  const blobs = new Map<string, Blob>();
  const create = URL.createObjectURL, revoke = URL.revokeObjectURL;
  const remember = (value: Blob | MediaSource) => {
    const url = create.call(URL, value);
    if (value instanceof Blob) blobs.set(url, value);
    return url;
  };
  const forget = (url: string) => { blobs.delete(url); revoke.call(URL, url); };
  URL.createObjectURL = remember;
  URL.revokeObjectURL = forget;
  const capture = (event: MouseEvent) => {
    const anchor = event.target instanceof Element ? event.target.closest("a[download]") as HTMLAnchorElement | null : null;
    if (!anchor) return;
    event.preventDefault();
    state.__bug001Download.count++;
    state.__bug001Download.hash = null;
    const file = blobs.get(anchor.href);
    if (!anchor.href.startsWith("blob:") || !anchor.download.endsWith(".pdf") || !file || file.type !== "application/pdf") {
      state.__bug001Download.invalid = true;
      return;
    }
    void file.arrayBuffer().then(async bytes => {
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      state.__bug001Download.bytes = bytes.byteLength;
      state.__bug001Download.hash = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
    }).catch(() => { state.__bug001Download.invalid = true; });
  };
  document.addEventListener("click", capture, true);
  return () => {
    document.removeEventListener("click", capture, true);
    if (URL.createObjectURL === remember) URL.createObjectURL = create;
    if (URL.revokeObjectURL === forget) URL.revokeObjectURL = revoke;
    blobs.clear();
  };
}
