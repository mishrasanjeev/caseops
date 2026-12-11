"use client";

import { useQuery } from "@tanstack/react-query";
import { Info, Loader2, Scale } from "lucide-react";
import Link from "next/link";

import { CitationTreatmentBadge } from "@/components/research/CitationTreatmentBadge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import {
  type AuthorityTreatmentSummary,
  fetchAuthorityTreatmentSummary,
} from "@/lib/api/citation-treatments";
import {
  CITATION_SIGNAL_SPECS,
  type CitationSignalColor,
  treatmentLabelForCode,
} from "@/lib/citation-treatment";
import { formatLegalDate } from "@/lib/dates";
import { codeLabel, FORUM_LEVEL_LABELS } from "@/lib/display-labels";
import { authorityViewerHref } from "@/lib/safe-href";

const LEGEND_ORDER: readonly CitationSignalColor[] = [
  "red",
  "orange",
  "yellow",
  "green",
  "blue_a",
  "blue_i",
  "grey",
  "light_blue",
  "mixed",
];

/**
 * Per-authority Shepard's-style citation treatment panel.
 *
 * Renders:
 * - Overall treatment badge (with explicit text label, never colour alone)
 * - Mixed-treatment breakdown when positive and negative/caution signals coexist
 * - Citing decisions grouped by treatment bucket, showing court hierarchy and
 *   bench strength separately from treatment colour
 * - Proposition/paragraph-scoped treatment signals
 * - Statutory provision outcomes (scoped strictly to the affected section)
 * - CaseOps colour legend
 */
export function CitationTreatmentPanel({
  authorityId,
  fromPath = "/app/research",
  initialSummary,
}: {
  authorityId: string;
  fromPath?: string;
  initialSummary?: AuthorityTreatmentSummary;
}) {
  const query = useQuery({
    queryKey: ["authorities", authorityId, "treatments"],
    queryFn: ({ signal }) => fetchAuthorityTreatmentSummary(authorityId, { signal }),
    enabled: Boolean(authorityId) && !initialSummary,
    initialData: initialSummary,
    retry: false,
  });

  const summary = query.data ?? null;

  return (
    <Card id="citation-treatment" data-testid="citation-treatment-panel">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-1.5 text-base">
              <Scale className="h-4 w-4 text-[var(--color-mute)]" aria-hidden />
              Citation treatment
            </CardTitle>
            <CardDescription className="mt-1">
              Subsequent judicial treatment in indexed citing decisions.
            </CardDescription>
          </div>
          {summary ? (
            <CitationTreatmentBadge
              signalColor={summary.signal_color}
              label={summary.signal_label}
              isMixed={summary.is_mixed}
              presentColors={summary.present_colors}
              count={summary.total_incoming}
              showCodePrefix
            />
          ) : !query.isPending ? (
            <CitationTreatmentBadge signalColor="grey" label="Not checked" showCodePrefix />
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        {query.isPending && !summary ? (
          <div className="flex items-center gap-2 text-xs text-[var(--color-mute)]">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            Loading citation treatment…
          </div>
        ) : !summary || summary.total_incoming === 0 ? (
          <div
            className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3 text-xs leading-relaxed text-[var(--color-ink-2)]"
            data-testid="citation-treatment-not-checked"
          >
            <p className="font-medium text-[var(--color-ink)]">
              Not checked — no subsequent citing decisions recorded yet.
            </p>
            <p className="mt-1 text-[var(--color-mute)]">
              Grey indicates an information state in CaseOps. It does not certify that this
              decision is good law or free from adverse treatment. Verify subsequent treatment
              before relying on it.
            </p>
          </div>
        ) : (
          <>
            {summary.is_mixed ? (
              <div
                className="rounded-md border border-slate-300 bg-slate-50 p-3 text-xs text-slate-900"
                data-testid="citation-treatment-mixed-notice"
              >
                <p className="font-semibold">
                  Mixed treatment across citing decisions — positive treatment never cancels
                  adverse or cautionary treatment.
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {summary.present_colors.map((color) => {
                    const spec = CITATION_SIGNAL_SPECS[color];
                    return (
                      <CitationTreatmentBadge
                        key={color}
                        signalColor={color}
                        label={spec?.defaultLabel}
                        compact
                        showCodePrefix
                      />
                    );
                  })}
                </div>
              </div>
            ) : null}

            <p className="text-xs leading-relaxed text-[var(--color-mute)]">
              Treatment colour reflects how later courts treated this authority. Court hierarchy,
              territorial jurisdiction, and bench strength are displayed separately beside each
              citing decision.
            </p>

            <div className="flex flex-col gap-3" data-testid="citation-treatment-buckets">
              {summary.buckets.map((bucket) => (
                <div
                  key={bucket.treatment}
                  className="rounded-md border border-[var(--color-line)] p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CitationTreatmentBadge
                      signalColor={bucket.signal_color}
                      label={bucket.signal_label || treatmentLabelForCode(bucket.treatment)}
                      count={bucket.count}
                      compact
                      showCodePrefix
                    />
                    <span className="text-xs text-[var(--color-mute)]">
                      {bucket.count} citing {bucket.count === 1 ? "decision" : "decisions"}
                    </span>
                  </div>
                  {bucket.samples.length > 0 ? (
                    <ul className="mt-2.5 flex flex-col gap-2">
                      {bucket.samples.map((sample, idx) => {
                        const viewerLink = sample.citing_authority_document_id
                          ? authorityViewerHref(sample.citing_authority_document_id, fromPath)
                          : null;
                        const hierarchyParts = [
                          sample.citing_forum_level
                            ? codeLabel(sample.citing_forum_level, FORUM_LEVEL_LABELS)
                            : null,
                          sample.citing_court_name,
                          sample.citing_bench_strength
                            ? `${sample.citing_bench_strength}-judge bench`
                            : sample.citing_bench_name,
                          sample.citing_decision_date
                            ? formatLegalDate(sample.citing_decision_date)
                            : null,
                        ].filter(Boolean);
                        return (
                          <li
                            key={`${bucket.treatment}-${sample.citing_authority_document_id || idx}-${idx}`}
                            className="rounded border border-[var(--color-line)] bg-[var(--color-bg-2)]/60 p-2.5 text-xs"
                          >
                            <div className="flex flex-wrap items-baseline justify-between gap-1">
                              {viewerLink ? (
                                <Link
                                  href={viewerLink}
                                  className="font-medium text-[var(--color-ink)] underline-offset-2 hover:underline"
                                >
                                  {sample.citing_title || sample.citation_text}
                                </Link>
                              ) : (
                                <span className="font-medium text-[var(--color-ink)]">
                                  {sample.citing_title || sample.citation_text}
                                </span>
                              )}
                              {sample.citing_neutral_citation ? (
                                <span className="font-mono text-[11px] text-[var(--color-mute)]">
                                  {sample.citing_neutral_citation}
                                </span>
                              ) : null}
                            </div>
                            {hierarchyParts.length > 0 ? (
                              <p
                                className="mt-1 text-[11px] text-[var(--color-ink-2)]"
                                data-testid="citation-citing-hierarchy"
                              >
                                {hierarchyParts.join(" · ")}
                              </p>
                            ) : null}
                            {sample.paragraph_ref || sample.proposition_text ? (
                              <p className="mt-1 text-[11px] text-[var(--color-ink)]">
                                <span className="font-semibold">Scope:</span>{" "}
                                {sample.paragraph_ref ? `Para ${sample.paragraph_ref}` : ""}
                                {sample.paragraph_ref && sample.proposition_text ? " — " : ""}
                                {sample.proposition_text ?? ""}
                              </p>
                            ) : null}
                            {sample.evidence_text ? (
                              <p className="mt-1 italic text-[var(--color-mute)]">
                                “{sample.evidence_text}”
                              </p>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </div>
              ))}
            </div>

            {summary.proposition_treatments.length > 0 ? (
              <div
                className="flex flex-col gap-2 border-t border-[var(--color-line)] pt-3"
                data-testid="citation-proposition-treatments"
              >
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--color-mute-2)]">
                  Proposition-level treatment
                </h3>
                <p className="text-xs text-[var(--color-mute)]">
                  Adverse or cautionary signals apply only to the specific proposition or paragraph
                  affected, not automatically to unrelated holdings in the same judgment.
                </p>
                <ul className="flex flex-col gap-2">
                  {summary.proposition_treatments.map((prop, index) => (
                    <li
                      key={`${prop.paragraph_ref ?? "prop"}-${index}`}
                      className="rounded-md border border-[var(--color-line)] p-2.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-[var(--color-ink)]">
                          {prop.paragraph_ref ? `Para ${prop.paragraph_ref}` : "Legal proposition"}
                        </span>
                        <CitationTreatmentBadge
                          signalColor={prop.signal_color}
                          label={prop.signal_label}
                          isMixed={prop.is_mixed}
                          presentColors={prop.present_colors}
                          count={prop.citing_count}
                          compact
                        />
                      </div>
                      {prop.proposition_text ? (
                        <p className="mt-1 text-[var(--color-ink-2)]">{prop.proposition_text}</p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {summary.statutory_treatments.length > 0 ? (
              <div
                className="flex flex-col gap-2 border-t border-[var(--color-line)] pt-3"
                data-testid="citation-statutory-treatments"
              >
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--color-mute-2)]">
                  Statutory provision outcomes
                </h3>
                <p className="text-xs text-[var(--color-mute)]">
                  Judicial rulings on validity or interpretation are scoped to the specific section
                  or sub-section, never the entire Act unless expressly struck down.
                </p>
                <ul className="flex flex-col gap-2">
                  {summary.statutory_treatments.map((item, index) => (
                    <li
                      key={`${item.statute_section_id ?? item.statutory_outcome}-${index}`}
                      className="rounded-md border border-[var(--color-line)] p-2.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-[var(--color-ink)]">
                          {[item.section_number, item.statute_name].filter(Boolean).join(", ") ||
                            "Statutory provision"}
                        </span>
                        <CitationTreatmentBadge
                          signalColor={item.signal_color}
                          label={item.signal_label || codeLabel(item.statutory_outcome)}
                          count={item.citing_count}
                          compact
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        )}

        <details
          className="border-t border-[var(--color-line)] pt-3 text-xs"
          data-testid="citation-treatment-legend"
        >
          <summary className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-[var(--color-ink-2)]">
            <Info className="h-3.5 w-3.5" aria-hidden />
            Citation treatment colour legend
          </summary>
          <ul className="mt-2.5 grid gap-2">
            {LEGEND_ORDER.map((color) => {
              const spec = CITATION_SIGNAL_SPECS[color];
              return (
                <li key={color} className="flex flex-col gap-0.5">
                  <div className="flex items-center gap-2">
                    <CitationTreatmentBadge
                      signalColor={color}
                      label={spec.defaultLabel}
                      presentColors={color === "mixed" ? ["red", "green"] : undefined}
                      compact
                      showCodePrefix
                    />
                  </div>
                  <span className="pl-1 text-[11px] text-[var(--color-mute)]">
                    {spec.meaning} {spec.guidance}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="mt-2.5 text-[11px] text-[var(--color-mute)]">
            CaseOps citation treatment signals are automated indicators for legal research and
            must be verified against the primary citing judgment before reliance.
          </p>
        </details>
      </CardContent>
    </Card>
  );
}
