"use client";

import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Gavel } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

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
import { ResearchViews } from "@/components/app/HubViews";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { listCourts } from "@/lib/api/endpoints";
import { forumLevelLabel } from "@/lib/display-labels";
import { useUrlQueryParams } from "@/lib/use-url-query-state";

const FORUM_FILTER_OPTIONS = [
  { value: "", label: "All forums" },
  { value: "supreme_court", label: forumLevelLabel("supreme_court") },
  { value: "high_court", label: forumLevelLabel("high_court") },
  { value: "tribunal", label: forumLevelLabel("tribunal") },
  { value: "lower_court", label: forumLevelLabel("lower_court") },
] as const;

export default function CourtsIndexPage() {
  const [urlParams, setUrlParams] = useUrlQueryParams({ forum: "", q: "" });
  const [forumFilter, setForumFilter] = useState(urlParams.forum);
  const [filter, setFilter] = useState(urlParams.q);
  useEffect(() => {
    setForumFilter(urlParams.forum);
  }, [urlParams.forum]);
  useEffect(() => {
    setFilter(urlParams.q);
  }, [urlParams.q]);

  const courtsQuery = useQuery({
    queryKey: ["courts", "list"],
    queryFn: () => listCourts(),
    staleTime: 10 * 60 * 1000,
  });

  const normalizedForum =
    forumFilter && forumFilter !== "all" ? forumFilter : "";

  const filtered = useMemo(() => {
    const courts = courtsQuery.data?.courts ?? [];
    const needle = filter.trim().toLowerCase();
    return courts.filter((court) => {
      if (normalizedForum && court.forum_level !== normalizedForum) {
        return false;
      }
      if (needle.length === 0) return true;
      return `${court.name} ${court.short_name} ${court.jurisdiction ?? ""} ${court.seat_city ?? ""}`
        .toLowerCase()
        .includes(needle);
    });
  }, [courtsQuery.data, filter, normalizedForum]);

  const grouped = useMemo(() => {
    const bucket = new Map<string, typeof filtered>();
    for (const court of filtered) {
      const list = bucket.get(court.forum_level) ?? [];
      list.push(court);
      bucket.set(court.forum_level, list);
    }
    const order = ["supreme_court", "high_court", "tribunal", "lower_court"];
    return order
      .map((k) => [k, bucket.get(k) ?? []] as const)
      .filter(([, items]) => items.length > 0);
  }, [filtered]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Courts"
        description="Browse courts in CaseOps. Open a court for its judges, recent authorities, and your matters there."
        actions={
          <a
            className="inline-flex min-h-11 items-center gap-2 rounded-md border border-[var(--color-line)] px-3 py-2 text-sm font-medium hover:bg-[var(--color-bg-2)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
            href="https://ecourts.gov.in/ecourts2.0/?p=dist_court"
            target="_blank"
            rel="noreferrer"
          >
            Official district court websites
            <ExternalLink className="h-4 w-4 shrink-0" aria-hidden />
          </a>
        }
      />
      <ResearchViews current="courts" />

      <div className="flex flex-col gap-3">
        <div
          className="flex flex-wrap items-center gap-2"
          role="group"
          aria-label="Filter by forum level"
          data-testid="courts-forum-filter"
        >
          {FORUM_FILTER_OPTIONS.map((option) => {
            const selected = normalizedForum === option.value;
            return (
              <Button
                key={option.value || "all"}
                type="button"
                size="sm"
                variant={selected ? "selected" : "outline"}
                aria-pressed={selected}
                data-testid={`courts-forum-${option.value || "all"}`}
                onClick={() => {
                  setForumFilter(option.value);
                  setUrlParams({ forum: option.value });
                }}
              >
                {option.label}
              </Button>
            );
          })}
        </div>
        <Input
          value={filter}
          onChange={(event) => {
            const next = event.target.value;
            setFilter(next);
            setUrlParams({ q: next });
          }}
          placeholder="Filter by name, city, or jurisdiction…"
          data-testid="courts-filter"
        />
      </div>

      {courtsQuery.isPending ? (
        <Skeleton className="h-64 w-full" />
      ) : courtsQuery.isError ? (
        <QueryErrorState
          title="Could not load courts"
          error={courtsQuery.error}
          onRetry={courtsQuery.refetch}
        />
      ) : grouped.length === 0 ? (
        <EmptyState
          icon={Gavel}
          title="No matches"
          description="Clear the filter or try a different search term."
        />
      ) : (
        <div className="flex flex-col gap-5">
          {grouped.map(([forum, courts]) => (
            <Card key={forum}>
              <CardHeader>
                <CardTitle as="h2" className="text-base">
                  {forumLevelLabel(forum)} ({courts.length})
                </CardTitle>
                <CardDescription>
                  {forum === "supreme_court"
                    ? "Apex court of India."
                    : forum === "high_court"
                      ? "Constitutional courts at the state level."
                      : forum === "tribunal"
                        ? "Specialised forums."
                        : "Lower / subordinate courts."}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="grid gap-2 md:grid-cols-2">
                  {courts.map((court) => (
                    <li key={court.id}>
                      <Link
                        href={`/app/courts/${court.id}`}
                        className="flex items-center justify-between gap-3 rounded-md border border-[var(--color-line)] px-3 py-2 transition-colors hover:bg-[var(--color-bg-2)]"
                      >
                        <div>
                          <div className="text-sm font-semibold text-[var(--color-ink)]">
                            {court.name}
                          </div>
                          <div className="text-xs text-[var(--color-mute)]">
                            {court.seat_city ?? court.jurisdiction ?? court.short_name}
                          </div>
                        </div>
                        <span className="text-xs tabular-nums text-[var(--color-mute)]">
                          {court.short_name}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
