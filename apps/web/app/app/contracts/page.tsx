"use client";

import { keepPreviousData, useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { Archive, RotateCcw, Scale } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { NewContractDialog } from "@/components/app/NewContractDialog";
import { Button } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
import { EmptyState } from "@/components/ui/EmptyState";
import { DocumentsViews } from "@/components/app/HubViews";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { apiErrorMessage } from "@/lib/api/config";
import { listContracts } from "@/lib/api/endpoints";
import { restoreContract } from "@/lib/api/endpoints-contracts";
import type { Contract } from "@/lib/api/schemas";
import { useCapability } from "@/lib/capabilities";
import { formatContractValue } from "@/lib/contract-commercial";
import { formatLegalDate } from "@/lib/dates";
import { useServerPages } from "@/lib/use-server-pages";

// Search and paging run on the server; see components/ui/DataTable server mode.
const PAGE_SIZE = 50;
const SEARCH_DEBOUNCE_MS = 300;

function formatDate(value: string | null | undefined): string {
  // Contract effective_on / expires_on are SQL Date values —
  // render in local calendar to prevent off-by-one in US timezones.
  return formatLegalDate(value);
}

export default function ContractsPage() {
  const queryClient = useQueryClient();
  const [archiveScope, setArchiveScope] = useState<"active" | "archived">("active");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const handle = window.setTimeout(() => setQuery(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [search]);
  const {
    data,
    isPending,
    isError,
    error,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isPlaceholderData,
    refetch,
  } = useInfiniteQuery({
    queryKey: ["contracts", "list", { query, archiveScope }],
    queryFn: ({ pageParam }) =>
      listContracts({
        limit: PAGE_SIZE,
        cursor: pageParam ?? null,
        q: query || undefined,
        include_total: pageParam === null,
        ...(archiveScope === "archived" ? { archive_scope: "archived" as const } : {}),
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
    placeholderData: keepPreviousData,
  });
  const pager = useServerPages({
    listKey: `${archiveScope}:${query}`,
    data,
    hasNextPage: Boolean(hasNextPage),
    fetchNextPage,
    errorMessage: "Could not load the next page of contracts.",
  });
  const canCreateContract = useCapability("contracts:create");
  const canEditContract = useCapability("contracts:edit");
  const [restoringId, setRestoringId] = useState<string | null>(null);

  const restoreMutation = useMutation({
    mutationFn: (contractId: string) => restoreContract(contractId),
    onMutate: (contractId) => setRestoringId(contractId),
    onSuccess: async (restored) => {
      toast.success(`Restored “${restored.title}” back to Active contracts.`);
      await queryClient.invalidateQueries({ queryKey: ["contracts"] });
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not restore contract."));
    },
    onSettled: () => setRestoringId(null),
  });

  const archivedCount = pager.firstPage?.archived_count ?? null;

  const columns = useMemo<ColumnDef<Contract>[]>(
    () => [
      {
        accessorKey: "contract_code",
        header: "Code",
        cell: (ctx) => (
          <Link
            href={`/app/contracts/${ctx.row.original.id}`}
            className="tabular tabular-nums text-xs font-medium text-[var(--color-brand-700)] hover:underline"
          >
            {ctx.getValue<string>()}
          </Link>
        ),
      },
      {
        accessorKey: "title",
        header: "Contract",
        cell: (ctx) => (
          <div className="flex flex-col">
            <Link
              href={`/app/contracts/${ctx.row.original.id}`}
              title={ctx.getValue<string>()}
              className="font-medium text-[var(--color-ink)] hover:underline"
            >
              {ctx.getValue<string>()}
            </Link>
            {ctx.row.original.counterparty_name ? (
              <span
                title={ctx.row.original.counterparty_name}
                className="text-xs text-[var(--color-mute)]"
              >
                with {ctx.row.original.counterparty_name}
              </span>
            ) : null}
          </div>
        ),
      },
      {
        accessorKey: "contract_type",
        header: "Type",
        cell: (ctx) => (
          <span className="text-xs text-[var(--color-mute)]">
            {ctx.getValue<string>()}
          </span>
        ),
      },
      {
        accessorKey: "effective_on",
        header: "Effective",
        cell: (ctx) => (
          <span className="tabular">{formatDate(ctx.getValue<string | null>())}</span>
        ),
      },
      {
        accessorKey: "expires_on",
        header: "Expires",
        cell: (ctx) => (
          <span className="tabular">{formatDate(ctx.getValue<string | null>())}</span>
        ),
      },
      {
        accessorKey: "total_value_minor",
        header: "Value",
        cell: (ctx) => (
          <span className="tabular">
            {formatContractValue(ctx.getValue<number | null>(), ctx.row.original.currency)}
          </span>
        ),
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: (ctx) => <StatusBadge status={ctx.getValue<string>()} />,
      },
      ...(archiveScope === "archived" && canEditContract
        ? [
            {
              id: "restore_action",
              header: "Restore",
              cell: (ctx: { row: { original: Contract } }) => (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-testid={`contract-row-restore-${ctx.row.original.id}`}
                  disabled={restoringId === ctx.row.original.id}
                  onClick={() => restoreMutation.mutate(ctx.row.original.id)}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                  <span>{restoringId === ctx.row.original.id ? "Restoring…" : "Restore"}</span>
                </Button>
              ),
            } satisfies ColumnDef<Contract>,
          ]
        : []),
    ],
    [archiveScope, canEditContract, restoringId, restoreMutation],
  );

  const contracts = pager.page?.contracts ?? [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Contracts"
        description="Every contract under your workspace. Terminated contracts move automatically to Archived while keeping documents, clauses, redlines, and history intact."
        actions={canCreateContract ? <NewContractDialog /> : null}
      />
      <DocumentsViews current="contracts" />

      <div
        className="flex flex-wrap items-center gap-2 border-b border-[var(--color-line)] pb-3"
        role="tablist"
        aria-label="Contract archive view"
        data-testid="contracts-archive-tabs"
      >
        <Button
          type="button"
          size="sm"
          role="tab"
          aria-selected={archiveScope === "active"}
          variant={archiveScope === "active" ? "primary" : "outline"}
          data-testid="contracts-scope-active"
          onClick={() => setArchiveScope("active")}
        >
          Active contracts
        </Button>
        <Button
          type="button"
          size="sm"
          role="tab"
          aria-selected={archiveScope === "archived"}
          variant={archiveScope === "archived" ? "primary" : "outline"}
          data-testid="contracts-scope-archived"
          onClick={() => setArchiveScope("archived")}
        >
          <Archive className="h-3.5 w-3.5" aria-hidden />
          <span>
            Archived{typeof archivedCount === "number" ? ` (${archivedCount})` : ""}
          </span>
        </Button>
      </div>

      {isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : isError ? (
        <div className="flex flex-col gap-3">
          <QueryErrorState
            title={query ? "Could not search contracts" : "Could not load contracts"}
            error={error}
            onRetry={refetch}
          />
          {query ? (
            <Button type="button" variant="outline" className="self-start" onClick={() => setSearch("")}>
              <RotateCcw className="h-4 w-4" /> Clear search
            </Button>
          ) : null}
        </div>
      ) : contracts.length === 0 && !query && !search.trim() && !isPlaceholderData ? (
        archiveScope === "archived" ? (
          <EmptyState
            icon={Archive}
            title="No archived contracts"
            description="When a contract is marked as Terminated, it automatically moves here so your active list stays focused while all documents, clauses, redlines, and history remain preserved."
          />
        ) : (
          <EmptyState
            icon={Scale}
            title="No contracts yet"
            description={
              canCreateContract
                ? "Create the first contract to upload its draft, extract clauses and obligations, and compare it with a playbook."
                : "Ask a team member with contract-create access to add the first contract."
            }
            action={canCreateContract ? <NewContractDialog /> : undefined}
          />
        )
      ) : (
        <DataTable
          data={contracts}
          columns={columns}
          filterPlaceholder={
            archiveScope === "archived"
              ? "Search archived contracts, codes, counterparties…"
              : "Search contracts, codes, counterparties…"
          }
          getRowId={(c) => c.id}
          emptyState={
            <div className="flex flex-col items-center gap-3">
              <span>No contracts match this search.</span>
              <Button type="button" variant="outline" onClick={() => setSearch("")}>
                <RotateCcw className="h-4 w-4" /> Clear search
              </Button>
            </div>
          }
          server={{
            search,
            onSearchChange: setSearch,
            pageIndex: pager.pageIndex,
            pageSize: PAGE_SIZE,
            totalCount: pager.firstPage?.total_count ?? null,
            canPreviousPage: pager.canPreviousPage,
            canNextPage: pager.canNextPage,
            busy: isFetchingNextPage || isPlaceholderData,
            allRowsLoaded: (data?.pages.length ?? 0) === 1 && !hasNextPage && !isPlaceholderData,
            searchMaxLength: 200,
            onPreviousPage: pager.goToPreviousPage,
            onNextPage: () => void pager.goToNextPage(),
          }}
        />
      )}
    </div>
  );
}
