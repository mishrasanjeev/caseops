"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, ClipboardCheck, FileSignature } from "lucide-react";
import Link from "next/link";

import { MatterHubList } from "@/components/app/MatterHubList";
import { Button } from "@/components/ui/Button";
import { CappedList } from "@/components/ui/CappedList";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { DocumentsViews } from "@/components/app/HubViews";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { fetchTodayView } from "@/lib/api/endpoints";
import { useCapability } from "@/lib/capabilities";
import { formatLegalDate } from "@/lib/dates";
import { codeLabel, DRAFT_TYPE_LABELS } from "@/lib/display-labels";
import { NEW_MATTER_LINK } from "@/lib/new-matter-link";

export default function DraftingHubPage() {
  const canCreateMatter = useCapability("matters:create");
  const todayQuery = useQuery({
    queryKey: ["today", { horizon: 7 }],
    queryFn: () => fetchTodayView({ horizonDays: 7 }),
  });
  const draftsInReview = todayQuery.data?.drafts_in_review ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Drafting"
        description="Drafts live inside a matter so every version keeps its facts, authorities, and approvals. Pick the matter you want to draft on."
      />
      <DocumentsViews current="drafting" />

      {draftsInReview.length > 0 ? (
        <Card data-testid="drafting-hub-awaiting-review">
          <CardHeader>
            <CardTitle as="h2" className="flex items-center gap-2 text-base">
              <ClipboardCheck className="h-4 w-4 text-[var(--color-brand-700)]" aria-hidden />
              Awaiting review ({draftsInReview.length})
            </CardTitle>
            <CardDescription>
              Drafts currently submitted for partner review across your matters.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <CappedList
              items={draftsInReview}
              cap={5}
              noun="drafts awaiting review"
              testId="drafting-hub-awaiting-review-cap"
            >
              {(visibleDrafts) => (
                <ul className="divide-y divide-[var(--color-line-2)]">
                  {visibleDrafts.map((draft) => (
                    <li key={draft.id} className="py-2.5 first:pt-0 last:pb-0">
                      <Link
                        href={`/app/matters/${encodeURIComponent(draft.matter.id)}/drafts/${encodeURIComponent(draft.id)}`}
                        data-testid={`drafting-hub-review-draft-${draft.id}`}
                        className="flex min-w-0 items-center justify-between gap-3 rounded-md px-2 py-1.5 transition-colors hover:bg-[var(--color-bg-2)]"
                      >
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium text-[var(--color-ink)]">
                            {draft.title}
                          </div>
                          <div className="truncate text-xs text-[var(--color-mute)]">
                            {draft.matter.matter_code} · {draft.matter.title} ·{" "}
                            {codeLabel(
                              draft.template_type ?? draft.draft_type,
                              DRAFT_TYPE_LABELS,
                            )}
                            {draft.updated_at_iso
                              ? ` · Updated ${formatLegalDate(draft.updated_at_iso)}`
                              : ""}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <StatusBadge status="submitted_for_review" />
                          <ArrowUpRight className="h-4 w-4 text-[var(--color-mute)]" aria-hidden />
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </CappedList>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle as="h2" className="text-base">
            Matters
          </CardTitle>
          <CardDescription>
            Most recently updated first. Search every matter you can see by code, title, client, or case number.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <MatterHubList
            scope="drafting-hub"
            testIdPrefix="drafting-hub"
            hrefFor={(matter) => `/app/matters/${encodeURIComponent(matter.id)}/drafts`}
            emptyIcon={FileSignature}
            noMattersText={
              canCreateMatter
                ? "Every draft belongs to a matter, so create a matter to start drafting."
                : "There is no matter you can open yet. Ask a workspace admin to create one or add you to one."
            }
            noMattersAction={
              canCreateMatter ? (
                <Button href={NEW_MATTER_LINK} size="sm">
                  New matter
                </Button>
              ) : undefined
            }
          />
        </CardContent>
      </Card>
    </div>
  );
}
