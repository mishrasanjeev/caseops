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
};

export const JOURNAL_SEARCH_PAGE_SIZE = 25;

export async function searchIpJournals(input: JournalSearchInput, signal?: AbortSignal) {
  const query = new URLSearchParams({
    q: input.q,
    source: input.source,
    limit: String(JOURNAL_SEARCH_PAGE_SIZE),
    offset: String(input.offset ?? 0),
  });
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
