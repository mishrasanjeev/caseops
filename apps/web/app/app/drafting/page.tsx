"use client";

import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowUpRight,
  ClipboardCheck,
  FileEdit,
  FileSignature,
  Plus,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import { DocumentsViews } from "@/components/app/HubViews";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PageHeader } from "@/components/ui/PageHeader";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  fetchTodayView,
  listDraftingTemplates,
  listDrafts,
  listMatters,
} from "@/lib/api/endpoints";
import type { Draft, Matter } from "@/lib/api/schemas";
import { useCapability } from "@/lib/capabilities";
import { formatLegalDate } from "@/lib/dates";
import { codeLabel, DRAFT_TYPE_LABELS } from "@/lib/display-labels";
import { NEW_MATTER_LINK } from "@/lib/new-matter-link";

const RECENT_DRAFT_MATTER_CAP = 8;
const RECENT_DRAFT_CONCURRENCY = 2;
const PICKER_PAGE_SIZE = 50;
const PICKER_DEBOUNCE_MS = 250;

type HubDraftEntry = {
  draft: Draft;
  matter: Pick<Matter, "id" | "matter_code" | "title">;
};

async function fetchRecentDraftsForMatters(
  matters: readonly Matter[],
): Promise<HubDraftEntry[]> {
  const sample = matters.slice(0, RECENT_DRAFT_MATTER_CAP);
  if (sample.length === 0) return [];
  const collected: HubDraftEntry[] = [];
  let cursor = 0;

  async function worker() {
    while (cursor < sample.length) {
      const idx = cursor++;
      const matter = sample[idx];
      try {
        const res = await listDrafts(matter.id);
        for (const item of res?.drafts ?? []) {
          collected.push({
            draft: item,
            matter: {
              id: matter.id,
              matter_code: matter.matter_code,
              title: matter.title,
            },
          });
        }
      } catch {
        // Skip matters whose drafts are unreadable for this actor without
        // hiding drafts from other accessible matters.
      }
    }
  }

  const workers = Array.from(
    { length: Math.min(RECENT_DRAFT_CONCURRENCY, sample.length) },
    () => worker(),
  );
  await Promise.all(workers);

  const seen = new Map<string, HubDraftEntry>();
  for (const entry of collected) {
    if (!seen.has(entry.draft.id)) {
      seen.set(entry.draft.id, entry);
    }
  }
  return [...seen.values()].sort((a, b) =>
    (b.draft.updated_at ?? "").localeCompare(a.draft.updated_at ?? ""),
  );
}

export default function DraftingHubPage() {
  const canCreateMatter = useCapability("matters:create");
  const canCreateDraft = useCapability("drafts:create");
  const [recentMatters, setRecentMatters] = useState<Matter[]>([]);
  const [mattersLoaded, setMattersLoaded] = useState(false);
  const [newDraftOpen, setNewDraftOpen] = useState(false);

  const handleUnfilteredMattersChange = useCallback(
    (matters: Matter[], loaded: boolean) => {
      setRecentMatters(matters);
      setMattersLoaded(loaded);
    },
    [],
  );

  const todayQuery = useQuery({
    queryKey: ["today", { horizon: 7 }],
    queryFn: () => fetchTodayView({ horizonDays: 7 }),
  });
  const draftsInReview = todayQuery.data?.drafts_in_review ?? [];

  const sampledMatterIds = useMemo(
    () => recentMatters.slice(0, RECENT_DRAFT_MATTER_CAP).map((m) => m.id),
    [recentMatters],
  );

  const recentDraftsQuery = useQuery({
    queryKey: ["drafting-hub", "recent-drafts", sampledMatterIds],
    queryFn: () => fetchRecentDraftsForMatters(recentMatters),
    enabled: mattersLoaded && sampledMatterIds.length > 0,
    staleTime: 60_000,
  });

  const recentDrafts = recentDraftsQuery.data ?? [];
  const hasMatters = recentMatters.length > 0;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Drafting"
        actions={
          canCreateDraft && hasMatters ? (
            <Button
              type="button"
              size="sm"
              onClick={() => setNewDraftOpen(true)}
              data-testid="drafting-hub-new-draft"
            >
              <Plus className="h-4 w-4" aria-hidden />
              New draft
            </Button>
          ) : undefined
        }
      />
      <DocumentsViews current="drafting" />

      <div
        className={
          hasMatters || draftsInReview.length > 0
            ? "grid gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-start"
            : "flex flex-col gap-4"
        }
      >
        {draftsInReview.length > 0 || hasMatters ? (
          <div className="flex min-w-0 flex-col gap-4">
            {draftsInReview.length > 0 ? (
              <Card data-testid="drafting-hub-awaiting-review">
                <CardHeader className="pb-2">
                  <CardTitle
                    as="h2"
                    className="flex items-center gap-2 text-base"
                  >
                    <ClipboardCheck
                      className="h-4 w-4 text-[var(--color-brand-700)]"
                      aria-hidden
                    />
                    Awaiting review ({draftsInReview.length})
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-2">
                  <CappedList
                    items={draftsInReview}
                    cap={3}
                    noun="drafts awaiting review"
                    testId="drafting-hub-awaiting-review-cap"
                  >
                    {(visibleDrafts) => (
                      <ul className="divide-y divide-[var(--color-line-2)] max-lg:max-h-32 max-lg:overflow-y-auto">
                        {visibleDrafts.map((draft) => (
                          <li
                            key={draft.id}
                            className="py-2 first:pt-0 last:pb-0"
                          >
                            <Link
                              href={`/app/matters/${encodeURIComponent(draft.matter.id)}/drafts/${encodeURIComponent(draft.id)}`}
                              data-testid={`drafting-hub-review-draft-${draft.id}`}
                              className="flex min-w-0 items-center justify-between gap-3 rounded-md px-2 py-1 transition-colors hover:bg-[var(--color-bg-2)]"
                            >
                              <div className="min-w-0">
                                <div className="truncate text-sm font-medium text-[var(--color-ink)]">
                                  {draft.title}
                                </div>
                                <div className="truncate text-xs text-[var(--color-mute)]">
                                  {draft.matter.matter_code} ·{" "}
                                  {draft.matter.title} ·{" "}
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
                                <ArrowUpRight
                                  className="h-4 w-4 text-[var(--color-mute)]"
                                  aria-hidden
                                />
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

            {hasMatters ? (
              <Card data-testid="drafting-hub-recent-drafts">
                <CardHeader className="pb-2">
                  <CardTitle as="h2" className="text-base">
                    Drafts
                  </CardTitle>
                  <CardDescription>
                    {recentMatters.length > RECENT_DRAFT_MATTER_CAP
                      ? `Most recently updated drafts across the first ${sampledMatterIds.length} of ${recentMatters.length} loaded matters; open any matter for its full draft list.`
                      : "Most recently updated drafts across your recent matters."}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {recentDraftsQuery.isPending ? (
                    <div className="flex flex-col gap-2">
                      <Skeleton className="h-10 w-full" />
                      <Skeleton className="h-10 w-full" />
                    </div>
                  ) : recentDrafts.length === 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--color-line-2)] bg-[var(--color-bg-2)] px-3 py-2.5 text-sm text-[var(--color-mute)]">
                      <span>
                        No drafts yet. Choose a matter and template to start
                        drafting.
                      </span>
                      {canCreateDraft ? (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => setNewDraftOpen(true)}
                          data-testid="drafting-hub-empty-new-draft"
                        >
                          <Plus className="h-4 w-4" aria-hidden />
                          New draft
                        </Button>
                      ) : null}
                    </div>
                  ) : (
                    <CappedList
                      items={recentDrafts}
                      cap={5}
                      noun="drafts"
                      testId="drafting-hub-recent-drafts-cap"
                    >
                      {(visibleEntries) => (
                        <ul className="divide-y divide-[var(--color-line-2)] max-lg:max-h-44 max-lg:overflow-y-auto">
                          {visibleEntries.map(({ draft, matter }) => {
                            const latestRev =
                              draft.versions.length > 0
                                ? Math.max(
                                    ...draft.versions.map((v) => v.revision),
                                  )
                                : 0;
                            return (
                              <li
                                key={draft.id}
                                className="py-2 first:pt-0 last:pb-0"
                              >
                                <Link
                                  href={`/app/matters/${encodeURIComponent(matter.id)}/drafts/${encodeURIComponent(draft.id)}`}
                                  data-testid={`drafting-hub-draft-${draft.id}`}
                                  className="flex min-w-0 items-center justify-between gap-3 rounded-md px-2 py-1 transition-colors hover:bg-[var(--color-bg-2)]"
                                >
                                  <div className="min-w-0">
                                    <div className="truncate text-sm font-medium text-[var(--color-ink)]">
                                      {draft.title}
                                    </div>
                                    <div className="truncate text-xs text-[var(--color-mute)] tabular">
                                      {matter.matter_code} · {matter.title} ·{" "}
                                      {codeLabel(
                                        draft.template_type ?? draft.draft_type,
                                        DRAFT_TYPE_LABELS,
                                      )}
                                      {latestRev > 0
                                        ? ` · Revision ${latestRev}`
                                        : " · No version yet"}
                                      {draft.updated_at
                                        ? ` · Updated ${formatLegalDate(draft.updated_at)}`
                                        : ""}
                                    </div>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-2">
                                    <StatusBadge status={draft.status} />
                                    <ArrowUpRight
                                      className="h-4 w-4 text-[var(--color-mute)]"
                                      aria-hidden
                                    />
                                  </div>
                                </Link>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </CappedList>
                  )}
                </CardContent>
              </Card>
            ) : null}
          </div>
        ) : null}

        <Card>
          <CardHeader className="pb-2">
            <CardTitle as="h2" className="text-base">
              Open a matter&apos;s drafts
            </CardTitle>
          </CardHeader>
          <CardContent>
            <MatterHubList
              scope="drafting-hub"
              testIdPrefix="drafting-hub"
              hrefFor={(matter) =>
                `/app/matters/${encodeURIComponent(matter.id)}/drafts`
              }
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
              onUnfilteredMattersChange={handleUnfilteredMattersChange}
            />
          </CardContent>
        </Card>
      </div>

      <NewDraftFlowDialog
        open={newDraftOpen}
        onOpenChange={setNewDraftOpen}
      />
    </div>
  );
}

function NewDraftFlowDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
}) {
  const [selectedMatter, setSelectedMatter] = useState<Matter | null>(null);
  const [matterSearch, setMatterSearch] = useState("");
  const [matterQuery, setMatterQuery] = useState("");
  const [templateSearch, setTemplateSearch] = useState("");

  useEffect(() => {
    const handle = window.setTimeout(
      () => setMatterQuery(matterSearch.trim()),
      PICKER_DEBOUNCE_MS,
    );
    return () => window.clearTimeout(handle);
  }, [matterSearch]);

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setSelectedMatter(null);
      setMatterSearch("");
      setMatterQuery("");
      setTemplateSearch("");
    }
    onOpenChange(next);
  };

  const mattersQuery = useInfiniteQuery({
    queryKey: ["matters", "new-draft-picker", { query: matterQuery }],
    queryFn: ({ pageParam }) =>
      listMatters({
        q: matterQuery || undefined,
        cursor: pageParam ?? undefined,
        limit: PICKER_PAGE_SIZE,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next_cursor ?? null,
    placeholderData: keepPreviousData,
    enabled: open && !selectedMatter,
  });

  const pickerMatters = useMemo(() => {
    const seen = new Map<string, Matter>();
    for (const page of mattersQuery.data?.pages ?? []) {
      for (const matter of page.matters) seen.set(matter.id, matter);
    }
    return [...seen.values()];
  }, [mattersQuery.data]);

  const templatesQuery = useQuery({
    queryKey: ["drafting", "templates"],
    queryFn: () => listDraftingTemplates(),
    enabled: open && Boolean(selectedMatter),
    staleTime: 5 * 60_000,
  });

  const filteredTemplates = useMemo(() => {
    const templates = templatesQuery.data ?? [];
    const needle = templateSearch.trim().toLowerCase();
    if (!needle) return templates;
    return templates.filter(
      (tpl) =>
        tpl.display_name.toLowerCase().includes(needle) ||
        tpl.summary.toLowerCase().includes(needle) ||
        tpl.template_type.toLowerCase().includes(needle),
    );
  }, [templatesQuery.data, templateSearch]);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {selectedMatter ? "Choose a template" : "New draft — pick a matter"}
          </DialogTitle>
          <DialogDescription>
            {selectedMatter
              ? `Step 2 of 2 · Drafting on ${selectedMatter.matter_code} — ${selectedMatter.title}.`
              : "Step 1 of 2 · Every draft stays attached to a matter for facts, citations, and review."}
          </DialogDescription>
        </DialogHeader>

        {!selectedMatter ? (
          <div
            className="flex min-w-0 flex-col gap-3"
            data-testid="new-draft-step-matter"
          >
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="new-draft-matter-search">Find a matter</Label>
              <Input
                id="new-draft-matter-search"
                type="search"
                value={matterSearch}
                onChange={(event) => setMatterSearch(event.target.value)}
                placeholder="Matter code, title, client, or case number"
                data-testid="new-draft-matter-search"
              />
            </div>

            {mattersQuery.isPending ? (
              <div className="flex flex-col gap-2">
                <Skeleton className="h-11 w-full" />
                <Skeleton className="h-11 w-full" />
              </div>
            ) : pickerMatters.length === 0 ? (
              <p className="py-4 text-center text-sm text-[var(--color-mute)]">
                No matching matters found.
              </p>
            ) : (
              <ul className="max-h-72 divide-y divide-[var(--color-line-2)] overflow-y-auto rounded-md border border-[var(--color-line)]">
                {pickerMatters.map((matter) => (
                  <li key={matter.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedMatter(matter)}
                      data-testid={`new-draft-pick-matter-${matter.matter_code}`}
                      className="flex w-full min-w-0 items-center justify-between gap-3 px-3 py-2.5 text-left transition-colors hover:bg-[var(--color-bg-2)]"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-[var(--color-ink)]">
                          {matter.title}
                        </div>
                        <div className="truncate text-xs text-[var(--color-mute)]">
                          {matter.matter_code}
                          {matter.client_name ? ` · ${matter.client_name}` : ""}
                        </div>
                      </div>
                      <StatusBadge status={matter.status} />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {mattersQuery.hasNextPage ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={mattersQuery.isFetchingNextPage}
                onClick={() => mattersQuery.fetchNextPage()}
              >
                {mattersQuery.isFetchingNextPage
                  ? "Loading more…"
                  : "Load more matters"}
              </Button>
            ) : null}
          </div>
        ) : (
          <div
            className="flex min-w-0 flex-col gap-3"
            data-testid="new-draft-step-template"
          >
            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSelectedMatter(null);
                  setTemplateSearch("");
                }}
                data-testid="new-draft-change-matter"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
                Change matter
              </Button>
              <Link
                href={`/app/matters/${encodeURIComponent(selectedMatter.id)}/drafts/new`}
                onClick={() => handleOpenChange(false)}
                className="text-xs font-medium text-[var(--color-brand-700)] hover:underline"
              >
                Open full template gallery
              </Link>
            </div>

            <Link
              href={`/app/matters/${encodeURIComponent(selectedMatter.id)}/drafts/new?mode=scratch`}
              onClick={() => handleOpenChange(false)}
              data-testid="new-draft-template-scratch"
              className="flex min-w-0 items-center justify-between gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2.5 transition-colors hover:border-[var(--color-brand-500)]"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <FileEdit
                  className="h-4 w-4 shrink-0 text-[var(--color-brand-700)]"
                  aria-hidden
                />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[var(--color-ink)]">
                    Start from scratch
                  </div>
                  <div className="truncate text-xs text-[var(--color-mute)]">
                    Blank editor for a custom pleading, memo, or reply
                  </div>
                </div>
              </div>
              <ArrowUpRight
                className="h-4 w-4 shrink-0 text-[var(--color-mute)]"
                aria-hidden
              />
            </Link>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="new-draft-template-search">
                Filter templates
              </Label>
              <Input
                id="new-draft-template-search"
                type="search"
                value={templateSearch}
                onChange={(event) => setTemplateSearch(event.target.value)}
                placeholder="Bail, writ, legal notice, written statement…"
                data-testid="new-draft-template-search"
              />
            </div>

            {templatesQuery.isPending ? (
              <div className="flex flex-col gap-2">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : filteredTemplates.length === 0 ? (
              <p className="py-3 text-center text-sm text-[var(--color-mute)]">
                No templates match that filter.
              </p>
            ) : (
              <ul className="max-h-72 divide-y divide-[var(--color-line-2)] overflow-y-auto rounded-md border border-[var(--color-line)]">
                {filteredTemplates.map((tpl) => (
                  <li key={tpl.template_type}>
                    <Link
                      href={`/app/matters/${encodeURIComponent(selectedMatter.id)}/drafts/new?type=${encodeURIComponent(tpl.template_type)}`}
                      onClick={() => handleOpenChange(false)}
                      data-testid={`new-draft-template-${tpl.template_type}`}
                      className="flex min-w-0 items-center justify-between gap-3 px-3 py-2.5 transition-colors hover:bg-[var(--color-bg-2)]"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-[var(--color-ink)]">
                          {tpl.display_name}
                        </div>
                        <div className="truncate text-xs text-[var(--color-mute)]">
                          {tpl.summary}
                        </div>
                      </div>
                      <ArrowUpRight
                        className="h-4 w-4 shrink-0 text-[var(--color-mute)]"
                        aria-hidden
                      />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
