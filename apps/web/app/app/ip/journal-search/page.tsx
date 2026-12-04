"use client";

import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Search } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import type { FormEvent } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  JOURNAL_SEARCH_PAGE_SIZE,
  PATENT_DESIGN_KINDS,
  fetchIpJournalMatches,
  journalFileHref,
  journalMatchRecordHref,
  searchIpJournals,
  type JournalMatch,
  type JournalMatchScope,
  type JournalSearchItem,
  type JournalSearchResponse,
  type JournalSource,
  type PatentDesignKind,
} from "@/lib/api/ip-journal-search";
import { useCapability } from "@/lib/capabilities";

const SELECT_CLASS =
  "h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm";
const DAY = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });

const SOURCE_LABEL: Record<JournalSource, string> = {
  patent_design: "Patent and Design Journal",
  trademark: "Trade Marks Journal",
};

const KIND_LABEL: Record<JournalSearchItem["notice_kind"], string> = {
  patent_publication: "Application published",
  patent_examination_report: "Examination report issued",
  patent_grant: "Patent granted",
  design_registration: "Design registered",
  trade_mark_advertisement: "Trade mark advertised",
};

const EVENT_LABEL: Record<JournalSearchItem["notice_kind"], string> = {
  patent_publication: "Published",
  patent_examination_report: "Report dated",
  patent_grant: "Grant published",
  design_registration: "Registered",
  trade_mark_advertisement: "Advertised",
};

type Submitted = {
  q: string;
  source: JournalSource;
  kind: PatentDesignKind | null;
  publishedFrom: string | null;
  publishedTo: string | null;
  offset: number;
};

function day(value: string | null): string {
  return value ? DAY.format(new Date(`${value}T00:00:00Z`)) : "Not printed";
}

function numbers(item: JournalSearchItem): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  if (item.application_number) rows.push(["Application", item.application_number]);
  if (item.patent_number) rows.push(["Patent", item.patent_number]);
  if (item.design_number) rows.push(["Design", item.design_number]);
  return rows;
}

function coverageText(source: JournalSource, coverage: JournalSearchResponse["coverage"]): string {
  if (!coverage.files_read) {
    return `No ${SOURCE_LABEL[source]} issue has been read into the archive yet, so nothing can be found here.`;
  }
  const range = `${day(coverage.earliest_journal_date)} to ${day(coverage.latest_journal_date)}`;
  const pending = coverage.files_pending
    ? ` ${coverage.files_pending} journal ${coverage.files_pending === 1 ? "file is" : "files are"} still waiting to be read.`
    : "";
  return `Searches ${SOURCE_LABEL[source]} issues dated ${range}.${pending}`;
}

const MATCHED_ON: Record<JournalMatch["matched_on"], string> = {
  application_number: "application number",
  patent_number: "patent number",
  design_number: "design number",
};

function NoticeBody({ item }: { item: JournalSearchItem }) {
  const href = journalFileHref(item);
  const pages =
    item.pdf_page_start === item.pdf_page_end
      ? `PDF page ${item.pdf_page_start}`
      : `PDF pages ${item.pdf_page_start} to ${item.pdf_page_end}`;
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Badge tone="neutral">{KIND_LABEL[item.notice_kind]}</Badge>
        {numbers(item).map(([label, value]) => (
          <span key={label} className="text-sm">
            <span className="text-[var(--color-mute)]">{label} </span>
            <span className="font-mono tabular-nums">{value}</span>
          </span>
        ))}
      </div>
      {item.title ? <h3 className="break-words text-base font-semibold">{item.title}</h3> : null}
      {item.parties.length ? (
        <p className="break-words text-sm">{item.parties.join("; ")}</p>
      ) : null}
      {item.summary ? (
        <p className="max-w-[75ch] break-words text-sm text-[var(--color-mute)]">{item.summary}</p>
      ) : null}
      <dl className="grid min-w-0 grid-cols-1 gap-x-6 gap-y-1 text-xs text-[var(--color-mute)] sm:grid-cols-[repeat(auto-fit,minmax(12rem,max-content))]">
        <div className="flex gap-1"><dt>{EVENT_LABEL[item.notice_kind]}</dt><dd className="tabular-nums">{day(item.event_date)}</dd></div>
        {item.office ? <div className="flex gap-1"><dt>Office</dt><dd>{item.office}</dd></div> : null}
        {item.classification ? (
          <div className="flex min-w-0 gap-1"><dt>Class</dt><dd className="break-words">{item.classification}</dd></div>
        ) : null}
        <div className="flex gap-1">
          <dt>Journal</dt>
          <dd className="tabular-nums">
            {item.journal_number}, {day(item.journal_date)}
            {item.journal_page ? `, page ${item.journal_page}` : ""} ({pages})
          </dd>
        </div>
      </dl>
      {href ? (
        <a
          className="inline-flex w-fit items-center gap-1 text-sm font-semibold text-[var(--color-brand-700)] underline"
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          referrerPolicy="no-referrer"
        >
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
          Open the journal file on IP India
        </a>
      ) : null}
    </>
  );
}

function ResultRow({ item }: { item: JournalSearchItem }) {
  return (
    <li className="flex min-w-0 flex-col gap-2 py-4" data-testid={`journal-result-${item.id}`}>
      <NoticeBody item={item} />
    </li>
  );
}

function YourRecords() {
  const id = useId();
  const [scope, setScope] = useState<JournalMatchScope>("patent");
  const [offset, setOffset] = useState(0);
  const matches = useQuery({
    queryKey: ["ip-journal-matches", scope, offset],
    queryFn: ({ signal }) => fetchIpJournalMatches(scope, offset, signal),
  });
  const data = matches.data;
  const noun = scope === "patent" ? "patent applications" : "design records";
  return (
    <Card data-testid="journal-your-records">
      <CardHeader><CardTitle as="h2">Your records in the journals</CardTitle></CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-3">
        <p className="max-w-[75ch] break-words text-sm text-[var(--color-mute)]">
          Stored journal notices that print an official number held on a record you can see. Only an identical number
          is shown. Nothing is recorded on the record: read the notice, then record the event on the record with its
          source.
        </p>
        <div className="flex min-w-0 max-w-xs flex-col gap-1">
          <Label htmlFor={`${id}-scope`}>Records</Label>
          <select
            id={`${id}-scope`}
            className={SELECT_CLASS}
            value={scope}
            onChange={(event) => { setScope(event.target.value as JournalMatchScope); setOffset(0); }}
          >
            <option value="patent">Patent applications</option>
            <option value="design">Design records</option>
          </select>
        </div>
        {matches.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : matches.isError ? (
          <QueryErrorState error={matches.error} onRetry={() => void matches.refetch()} />
        ) : data ? (
          <>
            {data.records_truncated ? (
              <p role="status" className="break-words text-sm text-amber-800">
                This workspace holds more {noun} than one pass compares, so this list is incomplete.
              </p>
            ) : null}
            {data.items.length ? (
              <>
                <ul className="min-w-0 divide-y divide-[var(--color-line)]">
                  {data.items.map((match) => (
                    <li
                      key={`${match.record_id}:${match.notice.id}`}
                      className="flex min-w-0 flex-col gap-2 py-4"
                      data-testid={`journal-match-${match.notice.id}`}
                    >
                      <p className="break-words text-sm">
                        <Link href={journalMatchRecordHref(match)} className="font-semibold text-brand-700 underline">
                          {match.record_title}
                        </Link>
                        <span className="text-[var(--color-mute)]">
                          {" "}matched on {MATCHED_ON[match.matched_on]} {match.matched_value}
                        </span>
                      </p>
                      <NoticeBody item={match.notice} />
                    </li>
                  ))}
                </ul>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Button variant="secondary" size="sm" disabled={offset === 0 || matches.isFetching}
                    onClick={() => setOffset(Math.max(0, offset - JOURNAL_SEARCH_PAGE_SIZE))}>
                    Previous notices
                  </Button>
                  <Button variant="secondary" size="sm" disabled={!data.has_more || matches.isFetching}
                    onClick={() => setOffset(offset + JOURNAL_SEARCH_PAGE_SIZE)}>
                    More notices
                  </Button>
                </div>
              </>
            ) : (
              <p className="break-words text-sm" data-testid="journal-your-records-empty">
                {data.tracked_numbers
                  ? `No stored journal notice prints any of the ${data.tracked_numbers} official ${data.tracked_numbers === 1 ? "number" : "numbers"} on your ${noun}.`
                  : `None of your ${noun} carries an Indian official number to compare yet.`}
              </p>
            )}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}

export default function IpJournalSearchPage() {
  const id = useId();
  const canRead = useCapability("ip:read");
  const [q, setQ] = useState("");
  const [source, setSource] = useState<JournalSource>("patent_design");
  const [kind, setKind] = useState<PatentDesignKind | "">("");
  const [publishedFrom, setPublishedFrom] = useState("");
  const [publishedTo, setPublishedTo] = useState("");
  const [submitted, setSubmitted] = useState<Submitted | null>(null);

  const results = useQuery({
    queryKey: ["ip-journal-search", submitted],
    queryFn: ({ signal }) => searchIpJournals(submitted as Submitted, signal),
    enabled: canRead && submitted !== null,
  });

  if (!canRead) {
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <PageHeader title="Journal search" />
        <EmptyState title="IP access required" description="Ask an owner or admin for the IP read capability." />
      </div>
    );
  }

  const trimmed = q.trim();
  const datesReversed = Boolean(publishedFrom && publishedTo && publishedFrom > publishedTo);
  const canSearch = trimmed.length >= 2 && !datesReversed;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSearch) return;
    setSubmitted({
      q: trimmed,
      source,
      kind: source === "patent_design" && kind ? kind : null,
      publishedFrom: publishedFrom || null,
      publishedTo: publishedTo || null,
      offset: 0,
    });
  };
  const page = (offset: number) => setSubmitted((current) => (current ? { ...current, offset } : current));
  const data = results.data;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <PageHeader
        eyebrow="IP operations"
        title="Journal search"
        description="Search the official IP India journals CaseOps has stored. Every result cites the journal issue and page it was printed on."
      />
      <nav aria-label="Related IP work" className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
        <Link href="/app/ip" className="w-fit text-sm text-brand-700 underline">IP docket</Link>
        <Link href="/app/ip/official-search" className="w-fit text-sm text-brand-700 underline">Official trade mark search</Link>
      </nav>

      <YourRecords />

      <Card>
        <CardHeader><CardTitle as="h2">Search</CardTitle></CardHeader>
        <CardContent>
          <form className="flex min-w-0 flex-col gap-4" onSubmit={submit} role="search" aria-label="Journal search">
            <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-3">
              <div className="flex min-w-0 flex-col gap-1 sm:col-span-2">
                <Label htmlFor={`${id}-q`}>Number, name or title</Label>
                <Input
                  id={`${id}-q`}
                  value={q}
                  onChange={(event) => setQ(event.target.value)}
                  maxLength={200}
                  autoComplete="off"
                  aria-describedby={`${id}-q-help`}
                />
                <span id={`${id}-q-help`} className="break-words text-xs text-[var(--color-mute)]">
                  An application, patent or design number is matched exactly. Words must all appear in the title, the party names or the printed entry.
                </span>
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <Label htmlFor={`${id}-source`}>Journal</Label>
                <select
                  id={`${id}-source`}
                  className={SELECT_CLASS}
                  value={source}
                  onChange={(event) => setSource(event.target.value as JournalSource)}
                >
                  <option value="patent_design">{SOURCE_LABEL.patent_design}</option>
                  <option value="trademark">{SOURCE_LABEL.trademark}</option>
                </select>
              </div>
              {source === "patent_design" ? (
                <div className="flex min-w-0 flex-col gap-1">
                  <Label htmlFor={`${id}-kind`}>Notice</Label>
                  <select
                    id={`${id}-kind`}
                    className={SELECT_CLASS}
                    value={kind}
                    onChange={(event) => setKind(event.target.value as PatentDesignKind | "")}
                  >
                    <option value="">Any notice</option>
                    {PATENT_DESIGN_KINDS.map((value) => (
                      <option key={value} value={value}>{KIND_LABEL[value]}</option>
                    ))}
                  </select>
                </div>
              ) : null}
              <div className="flex min-w-0 flex-col gap-1">
                <Label htmlFor={`${id}-from`}>Journal dated from</Label>
                <Input id={`${id}-from`} type="date" value={publishedFrom} onChange={(event) => setPublishedFrom(event.target.value)} />
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <Label htmlFor={`${id}-to`}>Journal dated to</Label>
                <Input
                  id={`${id}-to`}
                  type="date"
                  value={publishedTo}
                  onChange={(event) => setPublishedTo(event.target.value)}
                  aria-invalid={datesReversed}
                  aria-describedby={datesReversed ? `${id}-dates` : undefined}
                />
                {datesReversed ? (
                  <span id={`${id}-dates`} role="alert" className="text-xs text-amber-800">
                    The end date is before the start date.
                  </span>
                ) : null}
              </div>
            </div>
            <div>
              <Button type="submit" disabled={!canSearch || results.isFetching} className="w-full sm:w-auto">
                <Search className="h-4 w-4" aria-hidden="true" />
                Search journals
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <section aria-label="Results" aria-live="polite" className="flex min-w-0 flex-col gap-3">
        {submitted === null ? (
          <EmptyState
            title="Search the stored journals"
            description="Results come from journal issues CaseOps has already read. They show what an issue printed on its date, not the record's status on the register today."
          />
        ) : results.isPending ? (
          <Skeleton className="h-40 w-full" />
        ) : results.isError ? (
          <QueryErrorState error={results.error} onRetry={() => void results.refetch()} />
        ) : data ? (
          <>
            <p className="break-words text-sm text-[var(--color-mute)]" data-testid="journal-coverage">
              {coverageText(submitted.source, data.coverage)}
            </p>
            {data.items.length ? (
              <>
                <ul className="min-w-0 divide-y divide-[var(--color-line)]">
                  {data.items.map((item) => <ResultRow key={item.id} item={item} />)}
                </ul>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={submitted.offset === 0 || results.isFetching}
                    onClick={() => page(Math.max(0, submitted.offset - JOURNAL_SEARCH_PAGE_SIZE))}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!data.has_more || results.isFetching}
                    onClick={() => page(submitted.offset + JOURNAL_SEARCH_PAGE_SIZE)}
                  >
                    Next
                  </Button>
                  <span className="text-xs tabular-nums text-[var(--color-mute)]">
                    Results {submitted.offset + 1} to {submitted.offset + data.items.length}
                  </span>
                </div>
              </>
            ) : (
              <EmptyState
                title="Nothing found in the stored journals"
                description="No stored issue prints this. That does not mean it was never published: check the range of issues covered above, or search IP India directly."
              />
            )}
          </>
        ) : null}
      </section>
    </div>
  );
}
