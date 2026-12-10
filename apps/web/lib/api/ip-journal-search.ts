import { z } from "zod";

import { apiRequest } from "./client";

export const JOURNAL_SOURCES = ["patent_design", "trademark"] as const;
export type JournalSource = (typeof JOURNAL_SOURCES)[number];

export const PATENT_DESIGN_KINDS = [
  "patent_publication",
  "patent_examination_report",
  "patent_grant",
  "design_registration",
] as const;
export type PatentDesignKind = (typeof PATENT_DESIGN_KINDS)[number];

const isoDate = z.string().date();

export const journalSearchItemSchema = z.object({
  id: z.string(),
  source: z.enum(JOURNAL_SOURCES),
  notice_kind: z.enum([...PATENT_DESIGN_KINDS, "trade_mark_advertisement"]),
  application_number: z.string().nullable(),
  patent_number: z.string().nullable(),
  design_number: z.string().nullable(),
  title: z.string().nullable(),
  parties: z.array(z.string()).default([]),
  office: z.string().nullable(),
  event_date: isoDate.nullable(),
  classification: z.string().nullable(),
  summary: z.string().nullable(),
  journal_number: z.string(),
  journal_date: isoDate,
  journal_page: z.string().nullable(),
  pdf_page_start: z.number().int().positive(),
  pdf_page_end: z.number().int().positive(),
  source_url: z.string(),
});

export const journalSearchResponseSchema = z.object({
  items: z.array(journalSearchItemSchema).max(50),
  has_more: z.boolean(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
  next_cursor: z.string().nullable().optional(),
  coverage: z.object({
    files_read: z.number().int().nonnegative(),
    earliest_journal_date: isoDate.nullable(),
    latest_journal_date: isoDate.nullable(),
    files_pending: z.number().int().nonnegative(),
  }),
});

export type JournalSearchItem = z.infer<typeof journalSearchItemSchema>;
export type JournalSearchResponse = z.infer<typeof journalSearchResponseSchema>;

export type JournalSearchInput = {
  q: string;
  source: JournalSource;
  kind?: PatentDesignKind | null;
  publishedFrom?: string | null;
  publishedTo?: string | null;
  offset?: number;
  cursor?: string | null;
};

export const JOURNAL_SEARCH_PAGE_SIZE = 25;

export async function searchIpJournals(input: JournalSearchInput, signal?: AbortSignal) {
  const query = new URLSearchParams({
    q: input.q,
    source: input.source,
    limit: String(JOURNAL_SEARCH_PAGE_SIZE),
  });
  if (input.cursor) {
    query.set("cursor", input.cursor);
    if (input.offset !== undefined) query.set("offset", String(input.offset));
  } else {
    query.set("offset", String(input.offset ?? 0));
  }
  if (input.source === "patent_design" && input.kind) query.set("kind", input.kind);
  if (input.publishedFrom) query.set("published_from", input.publishedFrom);
  if (input.publishedTo) query.set("published_to", input.publishedTo);
  return journalSearchResponseSchema.parse(
    await apiRequest<unknown>(`/api/ip/journal-search?${query}`, { signal }),
  );
}

const IP_INDIA_JOURNAL_ORIGIN = "https://search.ipindia.gov.in";

/**
 * The journal file's address, only when it is IP India's own journal portal.
 * The browser opens the PDF at the notice's page.
 */
export function journalFileHref(item: Pick<JournalSearchItem, "source_url" | "pdf_page_start">): string | null {
  try {
    const url = new URL(item.source_url);
    if (url.origin !== IP_INDIA_JOURNAL_ORIGIN || !url.pathname.startsWith("/IPOJournal/Journal/")) {
      return null;
    }
    url.hash = `page=${item.pdf_page_start}`;
    return url.toString();
  } catch {
    return null;
  }
}

export const JOURNAL_MATCH_SCOPES = ["patent", "design"] as const;
export type JournalMatchScope = (typeof JOURNAL_MATCH_SCOPES)[number];

export const journalMatchResponseSchema = z.object({
  items: z.array(z.object({
    record_kind: z.enum(["patent_application", "design"]),
    record_id: z.string(),
    docket_id: z.string(),
    record_title: z.string(),
    matched_on: z.enum(["application_number", "patent_number", "design_number"]),
    matched_value: z.string(),
    notice: journalSearchItemSchema,
  })).max(200),
  has_more: z.boolean(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
  next_cursor: z.string().nullable().optional(),
  tracked_numbers: z.number().int().nonnegative(),
  records_truncated: z.boolean(),
});

export type JournalMatchResponse = z.infer<typeof journalMatchResponseSchema>;
export type JournalMatch = JournalMatchResponse["items"][number];

export type JournalMatchPageOptions = {
  offset?: number;
  cursor?: string | null;
  limit?: number;
};

export async function fetchIpJournalMatches(
  scope: JournalMatchScope,
  offsetOrOptions: number | JournalMatchPageOptions = 0,
  signal?: AbortSignal,
) {
  const options: JournalMatchPageOptions =
    typeof offsetOrOptions === "number"
      ? { offset: offsetOrOptions }
      : offsetOrOptions;
  const query = new URLSearchParams({
    scope,
    limit: String(options.limit ?? JOURNAL_SEARCH_PAGE_SIZE),
  });
  if (options.cursor) {
    query.set("cursor", options.cursor);
    if (options.offset !== undefined) query.set("offset", String(options.offset));
  } else {
    query.set("offset", String(options.offset ?? 0));
  }
  return journalMatchResponseSchema.parse(
    await apiRequest<unknown>(`/api/ip/journal-matches?${query}`, { signal }),
  );
}

/** The record's own page in CaseOps. */
export function journalMatchRecordHref(match: Pick<JournalMatch, "record_kind" | "record_id">): string {
  return match.record_kind === "patent_application"
    ? `/app/ip/patents/applications/${encodeURIComponent(match.record_id)}`
    : `/app/ip/specialist/${encodeURIComponent(match.record_id)}`;
}
