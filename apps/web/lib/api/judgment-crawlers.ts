import { apiRequest } from "./client";
import { apiGetRequest, type EndpointRequestOptions } from "./endpoints-shared";
import type {
  AuthorityDocumentType,
  AuthorityForumLevel,
} from "./endpoints-research";

export type JudgmentCrawlerSourceRecord = {
  source_key: string;
  display_name: string;
  court_name: string;
  forum_level: AuthorityForumLevel;
  document_type: AuthorityDocumentType;
  issuing_body: string;
  source_domain: string;
  zero_captcha: boolean;
  robots_compliant: boolean;
  ingested_count: number;
  latest_decision_date: string | null;
  last_ingested_at: string | null;
};

export type JudgmentCrawlerSourcesResponse = {
  sources: JudgmentCrawlerSourceRecord[];
  total_crawler_documents: number;
  policy_note: string;
};

export type JudgmentCrawlerSyncSourceResult = {
  source_key: string;
  display_name: string;
  status:
    | "synced"
    | "no_new_documents"
    | "refused_captcha_or_robots"
    | "budget_capped"
    | "time_budget_reached"
    | "error";
  pages_fetched: number;
  discovered_count: number;
  ingested_count: number;
  skipped_existing_count: number;
  deferred_ocr_count: number;
  failed_count: number;
  chunks_created: number;
  served_listing_from_cache: boolean;
  detail: string | null;
};

export type JudgmentCrawlerSyncResponse = {
  started_at: string;
  completed_at: string;
  sources_requested: string[];
  total_discovered: number;
  total_ingested: number;
  total_skipped_existing: number;
  total_deferred_ocr: number;
  total_failed: number;
  total_chunks_created: number;
  results: JudgmentCrawlerSyncSourceResult[];
};

export async function fetchJudgmentCrawlerSources(
  options?: EndpointRequestOptions,
): Promise<JudgmentCrawlerSourcesResponse> {
  return apiGetRequest("/api/authorities/crawlers/sources", options);
}

export async function syncJudgmentCrawlers(
  input: {
    sources?: string[] | null;
    maxPerSource?: number;
    maxPages?: number;
    forceRefresh?: boolean;
    embedDocuments?: boolean;
    allowOcr?: boolean;
  },
  options?: EndpointRequestOptions,
): Promise<JudgmentCrawlerSyncResponse> {
  return apiRequest("/api/authorities/crawlers/sync", {
    method: "POST",
    signal: options?.signal,
    body: {
      sources: input.sources ?? null,
      max_per_source: input.maxPerSource ?? 3,
      max_pages: input.maxPages ?? 1,
      force_refresh: input.forceRefresh ?? false,
      embed_documents: input.embedDocuments ?? true,
      allow_ocr: input.allowOcr ?? false,
    },
  });
}
