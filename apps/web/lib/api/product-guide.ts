import { apiRequest } from "@/lib/api/client";

export type ProductGuideSearchResult = {
  kind: "guide" | "command";
  id: string;
  title: string;
  summary: string;
  href: string;
  required_capabilities: string[];
};

export type ProductGuidePermission = {
  required_capabilities: string[];
  message: string;
};

export type ProductGuideSearchResponse = {
  status: "matched" | "permission_required" | "no_match";
  version_status: "current" | "stale";
  content_version: string;
  catalog_fingerprint: string;
  query: string;
  results: ProductGuideSearchResult[];
  permission: ProductGuidePermission | null;
  suggested_queries: string[];
};

export function searchProductGuide(
  query: string,
  options: { clientVersion: string; limit?: number; signal?: AbortSignal },
): Promise<ProductGuideSearchResponse> {
  const params = new URLSearchParams({
    q: query.trim(),
    client_version: options.clientVersion,
    limit: String(options.limit ?? 8),
  });
  return apiRequest<ProductGuideSearchResponse>(`/api/product-guide/search?${params}`, {
    signal: options.signal,
    timeoutMs: 15_000,
  });
}

export type ProductGuideAskSource = {
  id: string;
  title: string;
  summary: string;
  href: string;
};

export type ProductGuideAskResponse = {
  status: "answered" | "out_of_scope_legal" | "permission_required" | "no_match";
  version_status: "current" | "stale";
  content_version: string;
  catalog_fingerprint: string;
  question: string;
  answer: string;
  steps: string[];
  sources: ProductGuideAskSource[];
  quick_actions: ProductGuideSearchResult[];
  suggested_questions: string[];
  permission: ProductGuidePermission | null;
};

export function askProductGuide(
  question: string,
  options?: { clientVersion?: string; signal?: AbortSignal },
): Promise<ProductGuideAskResponse> {
  return apiRequest<ProductGuideAskResponse>("/api/product-guide/ask", {
    method: "POST",
    body: {
      question: question.trim(),
      client_version: options?.clientVersion ?? null,
    },
    signal: options?.signal,
    timeoutMs: 15_000,
  });
}
