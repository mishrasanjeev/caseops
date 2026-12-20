"use client";

import {
  QueryClient,
  QueryClientContext,
  QueryClientProvider,
} from "@tanstack/react-query";
import { ArrowUp, ExternalLink, FileText, ScanSearch } from "lucide-react";
import Link from "next/link";
import { useContext, useRef, useState } from "react";
import type { ReactNode } from "react";

import { SourceAction } from "@/components/app/SourceAction";
import { CitationTreatmentBadge } from "@/components/research/CitationTreatmentBadge";
import { LegalHandoffBar } from "@/components/research/LegalHandoffBar";
import {
  SourceVerificationDrawer,
  type SourceVerificationTarget,
} from "@/components/research/SourceVerificationDrawer";
import { Button } from "@/components/ui/Button";
import { formatLegalDate } from "@/lib/dates";
import {
  saveResearchAnswerToMatter,
  type ResearchAnswerRecord,
  type ResearchAuthorityEntry,
  type ResearchCitedText,
  type ResearchSource,
} from "@/lib/api/research-answers";
import { internalAppHref } from "@/lib/safe-href";

const MARKER = /\[(\d{1,2})\]/g;

export const REPEALED_SOURCE_STATUS =
  "Repealed law. This is a retained historical edition: rely on it only for matters governed by the earlier law, and check the successor Act, its savings and commencement for the relevant date.";

export function sourceAnchorId(answerId: string, number: number): string {
  return `research-${answerId}-source-${number}`;
}

function dateLabel(value: string | null | undefined): string | null {
  return value ? formatLegalDate(value.slice(0, 10)) : null;
}

function resolveSourceVerificationTarget(
  source: ResearchSource,
  entry: ResearchAuthorityEntry,
): SourceVerificationTarget | null {
  const quote = entry.passage ?? entry.proposition ?? null;
  if (source.kind === "statute_section") {
    const safeHref = internalAppHref(source.in_app_href);
    const match = safeHref?.match(/^\/app\/statutes\/([^/]+)\/sections\/([^/?#]+)/);
    if (match) {
      return {
        kind: "statute_section",
        statuteId: decodeURIComponent(match[1]),
        sectionNumber: decodeURIComponent(match[2]),
        quote,
      };
    }
    return null;
  }

  const explicitAuthorityId =
    (source as { authority_id?: string | null }).authority_id ||
    (source.source_action?.target_type === "authority_document"
      ? source.source_action.target_id
      : null) ||
    (() => {
      const safeHref = internalAppHref(source.in_app_href);
      const match = safeHref?.match(/^\/app\/research\/authorities\/([^/?#]+)/);
      return match ? decodeURIComponent(match[1]) : null;
    })() ||
    (source.kind === "judgment" ? source.id : null);

  if (!explicitAuthorityId) return null;
  return {
    kind: "authority",
    authorityId: explicitAuthorityId,
    quote,
  };
}

/** Answer text with every [n] marker rendered as a link to source n. */
function CitedText({
  text,
  answerId,
  sources,
  onCite,
}: {
  text: ResearchCitedText;
  answerId: string;
  sources: Map<number, ResearchSource>;
  onCite: (number: number, origin: HTMLElement) => void;
}) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of text.text.matchAll(MARKER)) {
    const number = Number(match[1]);
    const source = sources.get(number);
    parts.push(text.text.slice(last, match.index));
    parts.push(
      source ? (
        <a
          key={`${match.index}-${number}`}
          href={`#${sourceAnchorId(answerId, number)}`}
          className="align-super text-[0.7em] font-semibold text-[var(--color-brand-600)] underline-offset-2 hover:underline"
          aria-label={`Source ${number}: ${source.title}`}
          data-testid="research-citation-marker"
          onClick={(event) => {
            event.preventDefault();
            onCite(number, event.currentTarget);
          }}
        >
          [{number}]
        </a>
      ) : (
        <span key={`${match.index}-${number}`}>[{number}]</span>
      ),
    );
    last = (match.index ?? 0) + match[0].length;
  }
  parts.push(text.text.slice(last));
  return (
    <>
      {parts}
      {text.unsupported ? (
        <span
          className="ml-1.5 inline-flex items-center rounded-full border border-[var(--color-line)] bg-[var(--color-bg-2)] px-1.5 py-0.5 font-sans text-[0.68rem] font-medium text-[var(--color-mute)]"
          title="Citation pending: verify this statement against the listed sources before relying on it."
          data-testid="research-citation-pending"
        >
          Citation pending
        </span>
      ) : null}
    </>
  );
}

function AuthorityCard({
  answerId,
  source,
  entry,
  onBack,
  onVerifyInline,
}: {
  answerId: string;
  source: ResearchSource;
  entry: ResearchAuthorityEntry;
  onBack: () => void;
  onVerifyInline: (target: SourceVerificationTarget) => void;
}) {
  const facts = [
    source.citation,
    source.court,
    source.bench,
    dateLabel(source.decision_date),
  ].filter(Boolean);
  const verificationTarget = resolveSourceVerificationTarget(source, entry);
  return (
    <li
      id={sourceAnchorId(answerId, source.number)}
      tabIndex={-1}
      className="@container flex flex-col gap-3 rounded-md border border-[var(--color-line)] bg-white p-4 text-sm outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
      data-testid="research-authority-card"
    >
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="font-mono font-semibold text-[var(--color-ink)]">[{source.number}]</span>
          <span className="text-[0.7rem] font-semibold uppercase tracking-wide text-[var(--color-mute-2)]">
            {source.kind === "statute_section" ? "Statute" : "Judgment"} ·{" "}
            {entry.disposition === "contrary" ? "Contrary" : entry.disposition === "context" ? "Context" : "Supporting"}
          </span>
          {source.repealed ? (
            <span
              className="rounded-sm bg-[var(--color-warn-50)] px-1.5 py-0.5 text-[0.7rem] font-semibold uppercase tracking-wide text-[var(--color-warn-700)]"
              data-testid="research-source-repealed"
            >
              Repealed law
            </span>
          ) : null}
        </div>
        <h4 className="text-sm font-semibold text-[var(--color-ink)]">{source.title}</h4>
        {source.kind === "judgment" && source.focus_engagement ? (
          <p
            className={
              source.focus_engagement === "context_only"
                ? "text-xs font-medium text-[var(--color-warn-700)]"
                : "text-xs text-[var(--color-ink-2)]"
            }
            data-testid="research-focus-engagement"
            data-engagement={source.focus_engagement}
          >
            {source.focus_engagement === "cites"
              ? "Cites the provision researched"
              : source.focus_engagement === "names"
                ? "Names the provision researched in the retrieved text"
                : "Related context only: does not cite the provision researched"}
          </p>
        ) : null}
        {facts.length ? <p className="text-[var(--color-ink-2)]">{facts.join(" · ")}</p> : null}
      </div>
      <dl className="grid gap-x-4 gap-y-2 @md:grid-cols-[10rem_1fr]">
        <dt className="font-medium text-[var(--color-mute-2)]">Weight</dt>
        <dd>{source.weight}</dd>
        {source.repealed ? (
          <>
            <dt className="font-medium text-[var(--color-mute-2)]">Status</dt>
            <dd className="text-[var(--color-warn-700)]">{REPEALED_SOURCE_STATUS}</dd>
          </>
        ) : null}
        {source.kind === "judgment" ? (
          <>
            <dt className="font-medium text-[var(--color-mute-2)]">Paragraph</dt>
            <dd>{entry.paragraph ? `Para ${entry.paragraph} (located in the source text)` : "Not verified"}</dd>
          </>
        ) : null}
        {entry.proposition ? (
          <>
            <dt className="font-medium text-[var(--color-mute-2)]">Proposition</dt>
            <dd>{entry.proposition}</dd>
          </>
        ) : null}
        {entry.relevance ? (
          <>
            <dt className="font-medium text-[var(--color-mute-2)]">Relevance</dt>
            <dd>{entry.relevance}</dd>
          </>
        ) : null}
        {source.kind === "judgment" ? (
          <>
            <dt className="font-medium text-[var(--color-mute-2)]">Treatment</dt>
            <dd className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <CitationTreatmentBadge
                  treatment={source.treatment_signal?.worst_treatment ?? null}
                  count={source.treatment_signal?.adverse_count ?? null}
                  compact
                  href={
                    internalAppHref(source.in_app_href)
                      ? `${internalAppHref(source.in_app_href)}#citation-treatment`
                      : null
                  }
                />
                <span className="text-xs text-[var(--color-mute)]">
                  Treatment history not verified in full.
                </span>
              </div>
              {source.treatment_signal?.adverse_count ? (
                <span className="block text-xs text-[var(--color-warn-700)]">
                  Automated citator signal: {source.treatment_signal.adverse_count} citing judgment(s) may treat it
                  adversely. Check before relying.
                </span>
              ) : null}
            </dd>
          </>
        ) : null}
      </dl>
      {entry.passage ? (
        <blockquote className="flex flex-col gap-1 border-l-2 border-[var(--color-line)] pl-3 text-[var(--color-ink-2)]">
          <span className="text-[0.7rem] font-semibold uppercase tracking-wide text-[var(--color-mute-2)]">
            Verified passage
          </span>
          <span className="font-serif text-[1.02rem] leading-[1.8] text-[var(--color-ink)]">
            {entry.passage}
          </span>
        </blockquote>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        {verificationTarget ? (
          <Button
            size="sm"
            variant="outline"
            type="button"
            data-testid={`research-verify-inline-${source.number}`}
            onClick={() => onVerifyInline(verificationTarget)}
          >
            <ScanSearch className="h-3.5 w-3.5" aria-hidden />
            Verify inline
          </Button>
        ) : null}
        {source.source_action?.state === "available" ? (
          <>
            <SourceAction action={source.source_action} compact originSurface="research" />
            {internalAppHref(source.in_app_href) ? (
              <a
                href={internalAppHref(source.in_app_href) ?? undefined}
                target="_blank"
                rel="noopener"
                className="inline-flex items-center gap-1 underline"
              >
                {source.kind === "statute_section" ? "Open section in CaseOps" : "View full judgment"}{" "}
                <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              </a>
            ) : null}
          </>
        ) : internalAppHref(source.in_app_href) ? (
          <Link
            href={internalAppHref(source.in_app_href) ?? "/app/research"}
            data-testid="research-authority-source-link"
          >
            <Button size="sm" variant="outline" type="button">
              <FileText className="h-3.5 w-3.5" aria-hidden />
              Source
            </Button>
          </Link>
        ) : (
          <SourceAction action={source.source_action ?? null} compact={false} originSurface="research" />
        )}
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1 underline">
          <ArrowUp className="h-3.5 w-3.5" aria-hidden /> Back to the answer
        </button>
      </div>
    </li>
  );
}

/** Part A, B and C headings: the top of the document's heading hierarchy. */
function PartHeading({ id, children }: { id: string; children: ReactNode }) {
  return (
    <h3
      id={id}
      className="border-b border-[var(--color-line)] pb-2 text-xl font-semibold tracking-tight text-[var(--color-ink)]"
    >
      {children}
    </h3>
  );
}

/**
 * The answer document. It spans the full width of the page's ReadingColumn
 * in a clean single-column layout across all breakpoints (BUG-079): Short
 * answer, Detailed research, then Relevant judicial authorities & sources
 * stacked directly underneath with no compressed sidebar rail.
 */
export function ResearchAnswerView({ record }: { record: ResearchAnswerRecord }) {
  const answer = record.answer;
  const lastMarker = useRef<HTMLElement | null>(null);
  const top = useRef<HTMLDivElement | null>(null);
  const [verificationTarget, setVerificationTarget] =
    useState<SourceVerificationTarget | null>(null);
  if (!answer) return null;
  const sources = new Map(record.sources.map((source) => [source.number, source]));
  const onCite = (number: number, origin: HTMLElement) => {
    lastMarker.current = origin;
    const target = document.getElementById(sourceAnchorId(record.id, number));
    if (!target) return;
    target.scrollIntoView({ block: "start", behavior: "smooth" });
    // A hash scroll alone does not move keyboard focus.
    target.focus({ preventScroll: true });
  };
  const onBack = () => {
    const origin = lastMarker.current ?? top.current;
    origin?.scrollIntoView({ block: "center", behavior: "smooth" });
    origin?.focus({ preventScroll: true });
  };
  const cite = (text: ResearchCitedText) => (
    <CitedText text={text} answerId={record.id} sources={sources} onCite={onCite} />
  );
  const retrievedFrom = dateLabel(answer.sources_retrieved_from);
  const retrievedTo = dateLabel(answer.sources_retrieved_to);
  const fixedMatterId =
    (record as { context_matter_id?: string | null }).context_matter_id ??
    record.context_matter?.id ??
    record.saved_matter?.id ??
    null;

  return (
    <>
      <article
        className="grid grid-cols-1 gap-8"
        data-testid="research-answer"
        aria-label="Research answer"
      >
        <div className="flex min-w-0 flex-col gap-8" data-testid="research-answer-main">
          <div ref={top} tabIndex={-1} className="text-xs text-[var(--color-mute-2)] outline-none" data-testid="research-law-checked">
            Law checked as of {formatLegalDate(answer.law_checked_as_of)}
            {retrievedFrom ? ` · Sources as indexed ${retrievedFrom === retrievedTo ? retrievedFrom : `${retrievedFrom} to ${retrievedTo}`}` : ""}
            {" · Question: "}
            <span className="text-[var(--color-ink-2)]">{record.query}</span>
          </div>
          {(answer.question_focus ?? []).length ? (
            <p className="text-sm text-[var(--color-ink-2)]" data-testid="research-question-focus">
              <span className="font-medium text-[var(--color-ink)]">Researched as: </span>
              {(answer.question_focus ?? []).join("; ")}
            </p>
          ) : null}

          <section className="flex flex-col gap-4" aria-labelledby={`${record.id}-short`} data-testid="research-short-answer">
            <PartHeading id={`${record.id}-short`}>Short answer</PartHeading>
            <p className="font-serif text-[1.02rem] leading-[1.8] text-[var(--color-ink)]">
              {cite(answer.short_answer)}
            </p>
            {answer.key_points.length ? (
              <ul className="flex list-disc flex-col gap-1.5 pl-5 font-serif text-[1.02rem] leading-[1.8] text-[var(--color-ink)]">
                {answer.key_points.map((point, index) => <li key={index}>{cite(point)}</li>)}
              </ul>
            ) : null}
            {answer.facts_insufficient || answer.missing_facts.length ? (
              <div className="flex flex-col gap-1 rounded-md border border-[var(--color-warn-600)]/30 bg-[var(--color-warn-50)] p-3 text-sm" data-testid="research-missing-facts">
                <p className="font-semibold text-[var(--color-warn-700)]">
                  Facts needed before this can be applied to a specific case or deadline
                </p>
                <ul className="flex list-disc flex-col gap-0.5 pl-5">
                  {answer.missing_facts.map((fact, index) => <li key={index}>{fact}</li>)}
                </ul>
              </div>
            ) : null}
            {(answer.coverage_gaps ?? []).length ? (
              <div className="flex flex-col gap-1 text-sm" data-testid="research-coverage-gaps">
                <p className="font-medium text-[var(--color-mute-2)]">
                  This answer does not cover
                </p>
                <ul className="flex list-disc flex-col gap-0.5 pl-5">
                  {(answer.coverage_gaps ?? []).map((gap, index) => <li key={index}>{gap}</li>)}
                </ul>
              </div>
            ) : null}
            {answer.assumptions.length ? (
              <div className="flex flex-col gap-1 text-sm" data-testid="research-assumptions">
                <p className="font-medium text-[var(--color-mute-2)]">Assumptions (not stated in the question)</p>
                <ul className="flex list-disc flex-col gap-0.5 pl-5">
                  {answer.assumptions.map((item, index) => <li key={index}>{item}</li>)}
                </ul>
              </div>
            ) : null}
            {answer.matter_facts.length ? (
              <div className="flex flex-col gap-1 rounded-md border border-[var(--color-line)] p-3 text-sm" data-testid="research-matter-facts">
                <p className="font-medium">Matter facts used (from the matter record, not legal authority)</p>
                <dl className="grid gap-x-3 gap-y-1 sm:grid-cols-[9rem_1fr]">
                  {answer.matter_facts.map((fact) => (
                    <div key={fact.label} className="contents">
                      <dt className="text-[var(--color-mute-2)]">{fact.label}</dt>
                      <dd>{fact.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ) : null}
          </section>

          <section className="flex flex-col gap-4" aria-labelledby={`${record.id}-detail`} data-testid="research-detailed">
            <PartHeading id={`${record.id}-detail`}>Detailed research</PartHeading>
            {answer.sections.map((section, index) => (
              <div key={section.key} className="flex flex-col gap-2" data-testid={`research-section-${section.key}`}>
                <h4 className="text-base font-semibold text-[var(--color-ink)]">
                  {index + 1}. {section.title}
                </h4>
                {section.paragraphs.map((paragraph, i) => (
                  <p key={i} className="font-serif text-[1.02rem] leading-[1.8] text-[var(--color-ink)]">
                    {cite(paragraph)}
                  </p>
                ))}
                {section.timeline.length ? (
                  <div className="divide-y divide-[var(--color-line)] rounded-md border border-[var(--color-line)] text-sm" role="table" aria-label={`${section.title} timeline`} data-testid="research-timeline">
                    <div role="row" className="hidden bg-[var(--color-bg-2)] px-3 py-1.5 font-medium sm:grid sm:grid-cols-[1fr_1fr_2fr] sm:gap-3">
                      <span role="columnheader">Period</span>
                      <span role="columnheader">Starts</span>
                      <span role="columnheader">Detail</span>
                    </div>
                    {section.timeline.map((row, i) => (
                      <div key={i} role="row" className="grid gap-1 px-3 py-2 sm:grid-cols-[1fr_1fr_2fr] sm:gap-3">
                        <span role="cell" className="font-medium">{row.period}</span>
                        <span role="cell">{row.starts}</span>
                        <span role="cell">{cite(row.detail)}</span>
                      </div>
                    ))}
                  </div>
                ) : null}
                {section.steps.length ? (
                  <ol className="flex list-decimal flex-col gap-1.5 pl-5 font-serif text-[1.02rem] leading-[1.8] text-[var(--color-ink)]">
                    {section.steps.map((step, i) => <li key={i}>{cite(step)}</li>)}
                  </ol>
                ) : null}
              </div>
            ))}
            {answer.verification.notes.length ? (
              <div className="flex flex-col gap-1 text-xs text-[var(--color-mute-2)]" data-testid="research-verification-notes">
                <p className="font-semibold">Verification</p>
                <ul className="flex list-disc flex-col gap-0.5 pl-4">
                  {answer.verification.notes.map((note, index) => <li key={index}>{note}</li>)}
                </ul>
              </div>
            ) : null}
          </section>
        </div>

        <section className="flex min-w-0 flex-col gap-4" aria-labelledby={`${record.id}-sources`} data-testid="research-authorities">
          <PartHeading id={`${record.id}-sources`}>Relevant judicial authorities &amp; sources</PartHeading>
          <ol className="flex flex-col gap-4">
            {answer.authorities.map((entry) => {
              const source = sources.get(entry.source);
              return source ? (
                <AuthorityCard
                  key={entry.source}
                  answerId={record.id}
                  source={source}
                  entry={entry}
                  onBack={onBack}
                  onVerifyInline={(target) => setVerificationTarget(target)}
                />
              ) : null;
            })}
          </ol>
          <p className="text-xs text-[var(--color-mute-2)]" data-testid="research-disclaimer">{answer.disclaimer}</p>
        </section>
      </article>
      <OptionalQueryClientBoundary>
        {record.status === "answered" ? (
          <LegalHandoffBar
            title={record.query}
            summaryBody={answer.short_answer.text}
            fixedMatterId={fixedMatterId}
            onSaveToMatterOverride={
              record.id
                ? async (mId) => {
                    await saveResearchAnswerToMatter(record.id, mId);
                  }
                : undefined
            }
          />
        ) : null}
        <SourceVerificationDrawer
          target={verificationTarget}
          onClose={() => setVerificationTarget(null)}
        />
      </OptionalQueryClientBoundary>
    </>
  );
}

function OptionalQueryClientBoundary({ children }: { children: ReactNode }) {
  const existing = useContext(QueryClientContext);
  const [fallback] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
      }),
  );
  if (existing) return <>{children}</>;
  return <QueryClientProvider client={fallback}>{children}</QueryClientProvider>;
}

/** Plain text in the on-screen order, for Copy. */
export function researchAnswerToText(record: ResearchAnswerRecord): string {
  const answer = record.answer;
  if (!answer) return "";
  const sources = new Map(record.sources.map((source) => [source.number, source]));
  const lines: string[] = [`Research question: ${record.query}`, `Law checked as of ${answer.law_checked_as_of}`];
  if (answer.question_focus?.length) lines.push(`Researched as: ${answer.question_focus.join("; ")}`);
  lines.push("");
  lines.push("A. SHORT ANSWER", answer.short_answer.text);
  answer.key_points.forEach((point) => lines.push(`- ${point.text}`));
  if (answer.missing_facts.length) {
    lines.push("", "Facts needed:");
    answer.missing_facts.forEach((fact) => lines.push(`- ${fact}`));
  }
  if (answer.coverage_gaps?.length) {
    lines.push("", "This answer does not cover:");
    (answer.coverage_gaps ?? []).forEach((gap) => lines.push(`- ${gap}`));
  }
  if (answer.assumptions.length) {
    lines.push("", "Assumptions:");
    answer.assumptions.forEach((item) => lines.push(`- ${item}`));
  }
  lines.push("", "B. DETAILED RESEARCH");
  answer.sections.forEach((section, index) => {
    lines.push("", `${index + 1}. ${section.title}`);
    section.paragraphs.forEach((paragraph) => lines.push(paragraph.text + (paragraph.unsupported ? " [no source attached]" : "")));
    section.timeline.forEach((row) => lines.push(`- ${row.period} | ${row.starts} | ${row.detail.text}`));
    section.steps.forEach((step, i) => lines.push(`${i + 1}) ${step.text}`));
  });
  lines.push("", "C. RELEVANT JUDICIAL AUTHORITIES & SOURCES");
  answer.authorities.forEach((entry) => {
    const source = sources.get(entry.source);
    if (!source) return;
    lines.push(
      "",
      `[${source.number}] ${source.title}`,
      [source.citation, source.court, source.decision_date].filter(Boolean).join(" | "),
      `Weight: ${source.weight}`,
    );
    if (source.repealed) lines.push(`Status: ${REPEALED_SOURCE_STATUS}`);
    if (source.kind === "judgment") lines.push(`Paragraph: ${entry.paragraph ? `para ${entry.paragraph}` : "not verified"}`);
    if (entry.proposition) lines.push(`Proposition: ${entry.proposition}`);
    if (entry.relevance) lines.push(`Relevance: ${entry.relevance}`);
    if (entry.passage) lines.push(`Verified passage: "${entry.passage}"`);
    const link = source.source_action?.open_url ?? source.source_action?.source_reference;
    if (link) lines.push(`Source: ${link}`);
  });
  lines.push("", answer.disclaimer);
  return lines.join("\n");
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] as string);
}

/** A standalone, readable HTML document in the same section order, for Download. */
export function researchAnswerToHtml(record: ResearchAnswerRecord): string {
  const body = researchAnswerToText(record)
    .split("\n")
    .map((line) => {
      if (/^[ABC]\. /.test(line)) return `<h2>${escapeHtml(line)}</h2>`;
      if (/^\d+\. /.test(line)) return `<h3>${escapeHtml(line)}</h3>`;
      if (/^\[\d+\] /.test(line)) return `<h4>${escapeHtml(line)}</h4>`;
      return line ? `<p>${escapeHtml(line)}</p>` : "";
    })
    .join("\n");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>CaseOps research</title>
<style>body{font-family:Georgia,serif;max-width:46rem;margin:2rem auto;padding:0 1rem;line-height:1.55;color:#1d1d1f}h2{margin-top:2rem;border-bottom:1px solid #ccc}h4{margin-bottom:.2rem}</style>
</head><body>${body}</body></html>`;
}
