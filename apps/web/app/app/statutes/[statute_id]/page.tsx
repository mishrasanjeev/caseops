"use client";

/**
 * MOD-TS-017 Slice S2 (2026-04-25). One Act → list of its sections.
 *
 * Each section row shows section_number + section_label + a click-
 * through to the detail view. Section text isn't rendered here
 * (lazily fetched on the detail page) so this list stays compact.
 */
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowLeftRight, ExternalLink } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo, useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  fetchStatuteAmendmentHistory,
  listStatuteSections,
} from "@/lib/api/endpoints";
import {
  CROSSWALK_VERIFICATION_STATUS_LABELS,
  STATUTE_LEGAL_STATUS_LABELS,
  fetchStatuteCrosswalk,
  fetchStatuteSectionCrosswalk,
  type CrosswalkCodePair,
  type HydratedCrosswalkProvision,
} from "@/lib/api/endpoints-brief-and-crosswalk";
import { REPEALED_ACT_NOTE } from "@/lib/statute-status";
import { ExternalSourceLink } from "@/components/ui/ExternalSourceLink";
import { codeLabel, enumLabel } from "@/lib/display-labels";
import { formatLegalDate } from "@/lib/dates";
import { internalAppHref } from "@/lib/safe-href";

const STATUTE_TO_CODE_PAIR: Record<string, CrosswalkCodePair> = {
  "ipc-1860": "ipc_bns",
  "bns-2023": "ipc_bns",
  "crpc-1973": "crpc_bnss",
  "bnss-2023": "crpc_bnss",
  "iea-1872": "iea_bsa",
  "bsa-2023": "iea_bsa",
};

function bareSectionKey(raw: string): string {
  const cleaned = raw.trim().replace(/^(?:Sections?|Secs?\.?|Ss?\.?|§)\s*/i, "");
  const baseMatch = /^([0-9]+[A-Za-z]*)/.exec(cleaned);
  return (baseMatch ? baseMatch[1] : cleaned).toUpperCase();
}

function sectionStateLabel(state: string): string {
  if (state === "verified_selectable") return "Verified text";
  if (state === "verification_pending") return "Verification pending";
  if (state === "quarantined") return "Quarantined";
  if (state === "retired") return "Retired";
  return "Unavailable";
}

export default function StatuteDetailPage() {
  const params = useParams<{ statute_id: string }>();
  const statuteId = params.statute_id;
  const codePair = statuteId ? STATUTE_TO_CODE_PAIR[statuteId] : undefined;
  const [selectedCrosswalkSection, setSelectedCrosswalkSection] = useState<string | null>(
    null,
  );
  const [quickSectionInput, setQuickSectionInput] = useState("");

  const query = useQuery({
    queryKey: ["statutes", statuteId, "sections"],
    queryFn: () => listStatuteSections(statuteId),
    enabled: Boolean(statuteId),
    staleTime: 30 * 60_000,
  });
  const history = useQuery({
    queryKey: ["statutes", statuteId, "amendment-history"],
    queryFn: () => fetchStatuteAmendmentHistory(statuteId),
    enabled: Boolean(statuteId),
    staleTime: 5 * 60_000,
  });

  // Sequenced after mount's 2 primary queries settle so concurrent mount reads stay <= 2.
  const crosswalkIndex = useQuery({
    queryKey: ["statutes", statuteId, "crosswalk-index", codePair],
    queryFn: ({ signal }) =>
      fetchStatuteCrosswalk({ codePair, limit: 100, offset: 0, signal }),
    enabled: Boolean(codePair) && !query.isPending && !history.isPending,
    staleTime: 10 * 60_000,
  });

  const sectionCrosswalk = useQuery({
    queryKey: ["statutes", statuteId, "section-crosswalk", selectedCrosswalkSection],
    queryFn: ({ signal }) =>
      fetchStatuteSectionCrosswalk(statuteId, selectedCrosswalkSection!, { signal }),
    enabled: Boolean(statuteId && codePair && selectedCrosswalkSection),
    staleTime: 5 * 60_000,
  });

  const counterpartLabelsByBaseKey = useMemo(() => {
    const map = new Map<string, string[]>();
    if (!crosswalkIndex.data || !statuteId) return map;
    for (const entry of crosswalkIndex.data.entries) {
      const isOld = entry.old_provision.statute_id === statuteId;
      const own = isOld ? entry.old_provision : entry.new_provision;
      const other = isOld ? entry.new_provision : entry.old_provision;
      const key = own.base_section_number.toUpperCase();
      const label = `${other.statute_short_name} ${other.canonical_section}`;
      const bucket = map.get(key) ?? [];
      if (!bucket.includes(label)) {
        bucket.push(label);
      }
      map.set(key, bucket);
    }
    return map;
  }, [crosswalkIndex.data, statuteId]);

  if (query.isPending) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <QueryErrorState
        title="Could not load this Act"
        error={query.error}
        onRetry={() => query.refetch()}
      />
    );
  }
  const data = query.data;
  if (!data) return null;
  const { statute, sections } = data;
  const catalogSections = data.catalog_sections?.length
    ? data.catalog_sections
    : sections.map((section) => ({
        ...section,
        selection_state: "verified_selectable" as const,
      }));
  const verifiedCount = data.verified_section_count ?? sections.length;
  const catalogCount = data.catalog_section_count ?? catalogSections.length;

  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/app/statutes"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)]"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Back to all
        statutes
      </Link>

      <PageHeader
        eyebrow={statute.short_name}
        title={statute.long_name}
        description={
          statute.enacted_year
            ? `Enacted ${statute.enacted_year} · ${verifiedCount} of ${catalogCount} catalogued sections independently verified`
            : `${verifiedCount} of ${catalogCount} catalogued sections independently verified`
        }
        actions={
          statute.source_url ? (
            <ExternalSourceLink
              href={statute.source_url}
              fallback="Act landing page"
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--color-line)] bg-white px-3 py-1.5 text-sm font-medium text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)]"
            >
              Act landing page
              <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </ExternalSourceLink>
          ) : undefined
        }
      />
      {statute.legal_status === "repealed" ? (
        <p
          role="note"
          className="text-sm text-[var(--color-ink)]"
          data-testid="statute-repealed-note"
        >
          {REPEALED_ACT_NOTE}
        </p>
      ) : null}

      <Card data-testid="statute-amendment-history">
        <CardHeader>
          <CardTitle>Amendment history</CardTitle>
          <CardDescription>
            Source-backed legal update events and summaries for lawyer review.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {history.isLoading ? (
            <Skeleton className="h-20 w-full" />
          ) : history.isError ? (
            <p className="text-sm text-[var(--color-mute)]">
              Amendment history could not be loaded.
            </p>
          ) : history.data?.events.length ? (
            <ul className="divide-y divide-[var(--color-line-2)]">
              {history.data.events.map((event) => (
                <li key={event.id} className="space-y-2 py-3">
                  <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
                    <div>
                      <p className="text-sm font-medium text-[var(--color-ink)]">
                        {event.title}
                      </p>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        <Badge tone="brand">{enumLabel(event.change_type)}</Badge>
                        <Badge tone="neutral">Source-backed</Badge>
                      </div>
                    </div>
                    <ExternalSourceLink
                      href={event.source_url}
                      fallback="Source"
                      className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-brand-600)] hover:underline"
                    >
                      Source
                      <ExternalLink className="h-3 w-3" aria-hidden />
                    </ExternalSourceLink>
                  </div>
                  {event.summary ? (
                    <p className="text-xs text-[var(--color-ink-2)]">
                      {event.summary}
                    </p>
                  ) : null}
                  {event.sections_changed.length ? (
                    <p className="text-xs text-[var(--color-mute)]">
                      Sections: {event.sections_changed.join(", ")}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              title="No amendment history yet"
              description="Run a legal update source sync to populate Act change events."
            />
          )}
        </CardContent>
      </Card>

      {codePair ? (
        <Card data-testid="statute-section-crosswalk-card">
          <CardHeader>
            <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <ArrowLeftRight className="h-4 w-4" aria-hidden />
                  Old ↔ New Criminal Code Crosswalk
                </CardTitle>
                <CardDescription>
                  Compare any {statute.short_name} provision side-by-side against its counterpart
                  provision enacted effective 01-07-2024.
                </CardDescription>
              </div>
              {selectedCrosswalkSection ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedCrosswalkSection(null)}
                >
                  Clear selection
                </Button>
              ) : null}
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <form
              className="flex flex-col gap-2 sm:flex-row"
              onSubmit={(event) => {
                event.preventDefault();
                const cleaned = quickSectionInput.trim();
                if (!cleaned) return;
                setSelectedCrosswalkSection(cleaned);
              }}
            >
              <Input
                aria-label={`Enter ${statute.short_name} section number to compare`}
                data-testid="statute-crosswalk-section-input"
                placeholder={`Enter ${statute.short_name} section (e.g. 420, 318(4), 438, 65B)...`}
                value={quickSectionInput}
                onChange={(event) => setQuickSectionInput(event.target.value)}
              />
              <Button type="submit" variant="secondary" size="sm">
                Compare counterpart
              </Button>
            </form>

            {selectedCrosswalkSection ? (
              sectionCrosswalk.isPending ? (
                <Skeleton className="h-32 w-full" />
              ) : sectionCrosswalk.isError ? (
                <QueryErrorState
                  title="Could not load counterpart comparison"
                  error={sectionCrosswalk.error}
                  onRetry={() => sectionCrosswalk.refetch()}
                />
              ) : sectionCrosswalk.data && sectionCrosswalk.data.mappings.length > 0 ? (
                <div className="space-y-3" data-testid="statute-crosswalk-comparison-results">
                  {sectionCrosswalk.data.mappings.map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-md border border-[var(--color-line)] bg-white p-4 space-y-3"
                    >
                      <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
                        <div>
                          <div className="flex flex-wrap items-center gap-2 tabular-nums text-sm font-semibold">
                            <span className="text-[var(--color-ink)]">
                              {entry.old_provision.statute_short_name}{" "}
                              {entry.old_provision.canonical_section}
                            </span>
                            <ArrowLeftRight
                              className="h-3.5 w-3.5 text-[var(--color-mute)]"
                              aria-hidden
                            />
                            <span className="text-[var(--color-brand-700)]">
                              {entry.new_provision.statute_short_name}{" "}
                              {entry.new_provision.canonical_section}
                            </span>
                          </div>
                          <p className="text-sm font-medium text-[var(--color-ink)]">
                            {entry.topic}
                          </p>
                          <p className="text-xs text-[var(--color-mute)]">
                            Effective {formatLegalDate(entry.effective_date)}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <Badge tone="brand">{entry.change_label}</Badge>
                          {entry.word_diff ? (
                            <Badge tone="neutral">{entry.word_diff.summary_text}</Badge>
                          ) : null}
                        </div>
                      </div>

                      <p className="text-xs text-[var(--color-ink-2)]">
                        {entry.change_summary}
                      </p>

                      <div className="grid gap-3 lg:grid-cols-2">
                        <SectionSideBySidePane provision={entry.old_provision} />
                        <SectionSideBySidePane provision={entry.new_provision} />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[var(--color-mute)]">
                  No curated criminal-code counterpart mapping recorded for{" "}
                  {selectedCrosswalkSection} in {statute.short_name}.
                </p>
              )
            ) : (
              <p className="text-xs text-[var(--color-mute)]">
                Select &ldquo;Compare Old ↔ New&rdquo; on any mapped section below or enter a
                section number above to view side-by-side statutory text.
              </p>
            )}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Sections</CardTitle>
          <CardDescription>
            Browse every catalogued provision. Exact bare text and citation
            remain available only after source verification.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {catalogSections.length === 0 ? (
            <EmptyState
              title="No sections catalogued"
              description="This Act has no indexed section metadata yet. Use the Act source while cataloguing is completed."
            />
          ) : (
            <ul
              className="divide-y divide-[var(--color-line-2)]"
              data-testid="statute-sections-list"
            >
              {catalogSections.map((s) => {
                const counterparts =
                  counterpartLabelsByBaseKey.get(bareSectionKey(s.section_number)) ?? [];
                return (
                  <li
                    key={s.id}
                    className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                    data-testid={`statute-section-${s.id}`}
                  >
                    <Link
                      href={`/app/statutes/${statute.id}/sections/${encodeURIComponent(s.section_number)}`}
                      className="min-w-0 flex-1 hover:text-[var(--color-brand-600)]"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm tabular-nums font-semibold text-[var(--color-ink)]">
                          {s.section_number}
                        </span>
                        {counterparts.map((cpLabel) => (
                          <Badge key={cpLabel} tone="brand">
                            ↔ {cpLabel}
                          </Badge>
                        ))}
                      </div>
                      {s.section_label ? (
                        <div className="text-xs text-[var(--color-mute)]">
                          {s.section_label}
                        </div>
                      ) : null}
                    </Link>
                    <div className="flex flex-wrap items-center gap-2">
                      {counterparts.length > 0 ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setSelectedCrosswalkSection(s.section_number);
                            setQuickSectionInput(s.section_number);
                          }}
                          data-testid={`compare-crosswalk-${s.id}`}
                        >
                          Compare Old ↔ New
                        </Button>
                      ) : null}
                      <Badge
                        tone={s.selection_state === "verified_selectable" ? "success" : "warning"}
                      >
                        {sectionStateLabel(s.selection_state)}
                      </Badge>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function SectionSideBySidePane({
  provision,
}: {
  provision: HydratedCrosswalkProvision;
}) {
  const counterpartHref = provision.section_id
    ? internalAppHref(
        `/app/statutes/${encodeURIComponent(provision.statute_id)}/sections/${encodeURIComponent(
          provision.matched_db_section_number ?? provision.canonical_section,
        )}`,
      )
    : internalAppHref(`/app/statutes/${encodeURIComponent(provision.statute_id)}`);

  return (
    <div className="flex flex-col justify-between gap-2 rounded-md border border-[var(--color-line-2)] bg-[var(--color-bg-2)] p-3">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="tabular-nums text-xs font-semibold text-[var(--color-ink)]">
            {provision.statute_short_name} · {provision.canonical_section}
          </span>
          <div className="flex flex-wrap gap-1">
            <Badge tone={provision.era === "old" ? "neutral" : "brand"}>
              {codeLabel(provision.legal_status, STATUTE_LEGAL_STATUS_LABELS)}
            </Badge>
            <Badge tone={provision.is_verified_text ? "success" : "warning"}>
              {codeLabel(
                provision.verification_status,
                CROSSWALK_VERIFICATION_STATUS_LABELS,
              )}
            </Badge>
          </div>
        </div>
        {provision.heading ? (
          <p className="text-xs font-medium text-[var(--color-ink)]">{provision.heading}</p>
        ) : null}
        {provision.hydrated_from_parent && provision.matched_db_section_number ? (
          <p className="text-xs text-[var(--color-mute)]">
            Hydrated from parent catalog row ({provision.matched_db_section_number}).
          </p>
        ) : null}
        {provision.section_text ? (
          <p className="max-h-48 overflow-y-auto whitespace-pre-line rounded border border-[var(--color-line)] bg-white p-2.5 text-xs text-[var(--color-ink-2)]">
            {provision.section_text}
          </p>
        ) : (
          <p className="text-xs italic text-[var(--color-mute)]">
            Verified statutory text not yet loaded for this provision in the local catalog.
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
        {counterpartHref ? (
          <Link
            href={counterpartHref}
            className="font-medium text-[var(--color-brand-600)] hover:underline"
          >
            {provision.section_id ? "Open section →" : "Open Act →"}
          </Link>
        ) : null}
        {provision.section_url ? (
          <ExternalSourceLink
            href={provision.section_url}
            fallback="Official source"
            className="inline-flex items-center gap-1 text-[var(--color-mute)] hover:text-[var(--color-ink)]"
          >
            Official source
            <ExternalLink className="h-3 w-3" aria-hidden />
          </ExternalSourceLink>
        ) : null}
      </div>
    </div>
  );
}
