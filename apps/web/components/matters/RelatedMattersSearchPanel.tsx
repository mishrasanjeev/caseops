"use client";

import { useMutation } from "@tanstack/react-query";
import { ArrowUpRight, Globe2, Loader2, Search } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { apiErrorMessage } from "@/lib/api/config";
import {
  searchRelatedMattersAcrossIndia,
  type RelatedMattersSearchResponse,
} from "@/lib/api/endpoints";
import { formatLegalDate } from "@/lib/dates";
import { internalAppHref } from "@/lib/safe-href";

/**
 * Cross-India related matters keyword search dialog (MOM-004).
 *
 * Searches a case or party keyword across:
 *   1. Actor-visible workspace matters (direct hits + connected matters sharing client/party/CNR),
 *   2. Tenant-tracked eCourts bookmarks, and
 *   3. CaseOps's verified Indian court judgments/orders corpus across India.
 */
export function RelatedMattersSearchPanel({
  initialQuery = "",
}: {
  initialQuery?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(initialQuery);
  const [result, setResult] = useState<RelatedMattersSearchResponse | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  const searchMutation = useMutation({
    mutationFn: (q: string) => searchRelatedMattersAcrossIndia(q, 20),
    onSuccess: (data) => {
      setResult(data);
      setErrorText(null);
    },
    onError: (err) => {
      setErrorText(apiErrorMessage(err, "Could not search related matters."));
    },
  });

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen && initialQuery.trim().length >= 2 && !query.trim()) {
      const seed = initialQuery.trim();
      setQuery(seed);
      searchMutation.mutate(seed);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" data-testid="related-matters-search-open">
          <Globe2 className="h-4 w-4" aria-hidden /> Related matters across India
        </Button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[88vh] max-w-3xl overflow-y-auto"
        data-testid="related-matters-search-dialog"
      >
        <DialogHeader>
          <DialogTitle>Search related matters across India</DialogTitle>
          <DialogDescription>
            Find connected matters in your workspace, tracked eCourts cases, and Indian court records by case name, party, CNR, or case number.
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            const cleaned = query.trim();
            if (cleaned.length < 2) {
              setErrorText("Enter at least 2 characters to search.");
              return;
            }
            setErrorText(null);
            searchMutation.mutate(cleaned);
          }}
        >
          <div className="flex-1">
            <Label htmlFor="related-matters-keyword">Case name, party, CNR, or keyword</Label>
            <Input
              id="related-matters-keyword"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. Perkins Eastman, Northstar, DLHC010012342026"
              data-testid="related-matters-keyword"
            />
          </div>
          <Button
            type="submit"
            disabled={searchMutation.isPending}
            data-testid="related-matters-search-submit"
          >
            {searchMutation.isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Searching…
              </>
            ) : (
              <>
                <Search className="h-4 w-4" aria-hidden /> Search
              </>
            )}
          </Button>
        </form>

        {errorText ? (
          <p
            role="alert"
            className="rounded-md border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] px-3 py-2 text-xs text-[var(--color-danger-text)]"
          >
            {errorText}
          </p>
        ) : null}

        {result ? (
          <div className="flex flex-col gap-5" data-testid="related-matters-results">
            <p className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 text-xs text-[var(--color-mute)]">
              {result.ecourts_portal_note}
            </p>

            {/* 1. Workspace matters (direct & connected) */}
            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                Workspace matters ({result.workspace_matters.length})
              </h3>
              {result.workspace_matters.length === 0 ? (
                <p className="text-xs text-[var(--color-mute)]">
                  No visible workspace matters match “{result.query}”.
                </p>
              ) : (
                <ul className="divide-y divide-[var(--color-line-2)] rounded-lg border border-[var(--color-line)] bg-white">
                  {result.workspace_matters.map((item) => (
                    <li key={item.matter_id} className="p-3">
                      <Link
                        href={`/app/matters/${encodeURIComponent(item.matter_id)}`}
                        onClick={() => setOpen(false)}
                        className="flex items-start justify-between gap-3 hover:text-[var(--color-brand-700)]"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs font-medium text-[var(--color-ink)]">
                              {item.matter_code}
                            </span>
                            <Badge tone="neutral">{item.match_reason}</Badge>
                            {item.court_name ? (
                              <span className="text-xs text-[var(--color-mute)]">{item.court_name}</span>
                            ) : null}
                          </div>
                          <div className="mt-0.5 text-sm font-medium text-[var(--color-ink)]">
                            {item.title}
                          </div>
                          <div className="mt-0.5 text-xs text-[var(--color-mute)]">
                            {[item.client_name, item.opposing_party ? `vs ${item.opposing_party}` : null, item.cnr_number]
                              .filter(Boolean)
                              .join(" · ")}
                          </div>
                        </div>
                        <ArrowUpRight className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-mute)]" aria-hidden />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* 2. Tracked eCourts cases */}
            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                Tracked eCourts cases ({result.tracked_cases.length})
              </h3>
              {result.tracked_cases.length === 0 ? (
                <p className="text-xs text-[var(--color-mute)]">
                  No tracked eCourts bookmarks match “{result.query}”.
                </p>
              ) : (
                <ul className="divide-y divide-[var(--color-line-2)] rounded-lg border border-[var(--color-line)] bg-white">
                  {result.tracked_cases.map((tc) => (
                    <li key={tc.tracked_case_id} className="flex items-start justify-between gap-3 p-3">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[var(--color-ink)]">
                          {tc.case_title}
                        </div>
                        <div className="mt-0.5 text-xs text-[var(--color-mute)]">
                          {[tc.case_number, tc.cnr_number, tc.court_name, tc.current_status]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      </div>
                      <Link
                        href={
                          tc.linked_matter_id
                            ? `/app/matters/${encodeURIComponent(tc.linked_matter_id)}`
                            : "/app/case-tracking"
                        }
                        onClick={() => setOpen(false)}
                        className="shrink-0 text-xs font-medium text-[var(--color-brand-700)] hover:underline"
                      >
                        {tc.linked_matter_id ? "Open matter" : "Case tracking"}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* 3. Indian court records across India */}
            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                Indian court records across India ({result.indian_court_records.length})
              </h3>
              {result.indian_court_records.length === 0 ? (
                <p className="text-xs text-[var(--color-mute)]">
                  No verified Indian court judgments or orders in the catalog match “{result.query}”.
                </p>
              ) : (
                <ul className="divide-y divide-[var(--color-line-2)] rounded-lg border border-[var(--color-line)] bg-white">
                  {result.indian_court_records.map((rec, idx) => {
                    const targetHref = internalAppHref(rec.href) ?? `/app/research?q=${encodeURIComponent(result.query)}`;
                    return (
                      <li key={rec.authority_id ?? `rec-${idx}`} className="p-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-[var(--color-ink)]">
                              {rec.title}
                            </div>
                            <div className="mt-0.5 text-xs text-[var(--color-mute)]">
                              {[
                                rec.court_name,
                                rec.citation,
                                rec.decision_date ? formatLegalDate(rec.decision_date) : null,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </div>
                            {rec.summary ? (
                              <p className="mt-1 line-clamp-2 text-xs text-[var(--color-ink-2)]">
                                {rec.summary}
                              </p>
                            ) : null}
                          </div>
                          <Link
                            href={targetHref}
                            onClick={() => setOpen(false)}
                            className="shrink-0 text-xs font-medium text-[var(--color-brand-700)] hover:underline"
                          >
                            Research
                          </Link>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
