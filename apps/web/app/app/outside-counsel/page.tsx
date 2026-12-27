"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Archive,
  Banknote,
  ClipboardCheck,
  Clock,
  Eye,
  Pencil,
  RotateCcw,
  Users,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { toast } from "sonner";

import {
  CounselCurrencyTotals,
  formatCounselAmount,
  sumCounselAmounts,
} from "@/components/app/CounselCurrencyTotals";
import { EditCounselDialog, NewCounselDialog } from "@/components/app/NewCounselDialog";
import { OutsideCounselDirectorySearch } from "@/components/app/OutsideCounselDirectorySearch";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DataTable } from "@/components/ui/DataTable";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { ClientsViews } from "@/components/app/HubViews";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { apiErrorMessage } from "@/lib/api/config";
import {
  fetchOutsideCounselWorkspace,
  updateOutsideCounselProfile,
} from "@/lib/api/endpoints";
import {
  fetchOutsideCounselProfileDetail,
  type OutsideCounselSummaryExtended,
} from "@/lib/api/outside-counsel-workflow";
import type { OutsideCounsel, OutsideCounselWorkspace } from "@/lib/api/schemas";
import { useCapability } from "@/lib/capabilities";
import { formatLegalDate } from "@/lib/dates";
import { enumLabel, INVOICE_STATUS_LABELS } from "@/lib/display-labels";

type SpendRecord = OutsideCounselWorkspace["spend_records"][number];

function approvedByCurrency(records: SpendRecord[], recordedTotal: number) {
  if (sumCounselAmounts(records, (row) => row.approved_amount_minor) !== recordedTotal) {
    return "Unavailable";
  }
  return (
    <CounselCurrencyTotals
      rows={records}
      renderAmount={(group, code) =>
        formatCounselAmount(
          sumCounselAmounts(group, (row) => row.approved_amount_minor),
          code,
        )
      }
    />
  );
}

export default function OutsideCounselPage() {
  const queryClient = useQueryClient();
  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: ["outside-counsel", "workspace"],
    queryFn: () => fetchOutsideCounselWorkspace(),
  });
  const canManage = useCapability("outside_counsel:manage");

  const [viewTab, setViewTab] = useState<"active" | "archive">("active");
  const [viewingCounselId, setViewingCounselId] = useState<string | null>(null);
  const [editingCounsel, setEditingCounsel] = useState<OutsideCounsel | null>(null);
  const [archivingCounsel, setArchivingCounsel] = useState<OutsideCounsel | null>(null);

  const summary = data?.summary as OutsideCounselSummaryExtended | undefined;
  const currency = summary?.currency ?? "INR";
  const allProfiles = data?.profiles ?? [];
  const activeProfiles = useMemo(
    () => allProfiles.filter((p) => p.panel_status !== "inactive"),
    [allProfiles],
  );
  const archivedProfiles = useMemo(
    () => allProfiles.filter((p) => p.panel_status === "inactive"),
    [allProfiles],
  );
  const visibleProfiles = viewTab === "active" ? activeProfiles : archivedProfiles;

  const hasMultipleCurrencies = summary?.multi_currency ?? false;
  const records = data?.spend_records;
  const spendByCounsel = useMemo(() => {
    const grouped = new Map<string, SpendRecord[]>();
    for (const record of records ?? []) {
      const current = grouped.get(record.counsel_id);
      if (current) current.push(record);
      else grouped.set(record.counsel_id, [record]);
    }
    return grouped;
  }, [records]);

  const statusMutation = useMutation({
    mutationFn: ({
      counselId,
      panelStatus,
    }: {
      counselId: string;
      panelStatus: "active" | "inactive";
    }) =>
      updateOutsideCounselProfile({
        counselId,
        patch: { panelStatus },
      }),
    onSuccess: async (_result, variables) => {
      await queryClient.invalidateQueries({ queryKey: ["outside-counsel"] });
      toast.success(
        variables.panelStatus === "inactive"
          ? "Counsel moved to Archive. All linked matters and financial history are preserved."
          : "Counsel reactivated and restored to the active panel.",
      );
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not update counsel status."));
    },
  });

  const columns = useMemo<ColumnDef<OutsideCounsel>[]>(
    () => [
      {
        accessorKey: "name",
        header: "Counsel",
        cell: (ctx) => {
          const row = ctx.row.original;
          return (
            <div className="flex flex-col">
              <button
                type="button"
                className="text-left font-medium text-[var(--color-brand-700)] hover:underline"
                onClick={() => setViewingCounselId(row.id)}
                data-testid={`counsel-open-${row.id}`}
              >
                {ctx.getValue<string>()}
              </button>
              {row.primary_contact_name || row.firm_city ? (
                <span className="text-xs text-[var(--color-mute)]">
                  {[row.primary_contact_name, row.firm_city].filter(Boolean).join(" · ")}
                </span>
              ) : null}
            </div>
          );
        },
      },
      {
        id: "practice_areas",
        header: "Practice",
        accessorFn: (row) => row.practice_areas.join(", "),
        cell: (ctx) => (
          <span className="text-xs text-[var(--color-mute)]">
            {ctx.getValue<string>() || "—"}
          </span>
        ),
      },
      {
        accessorKey: "active_matters_count",
        header: "Active Matters",
        cell: (ctx) => <span className="tabular">{ctx.getValue<number>()}</span>,
      },
      {
        accessorKey: "approved_spend_minor",
        header: "Approved Spend",
        enableSorting: !hasMultipleCurrencies,
        cell: (ctx) => (
          <div className="tabular">
            {hasMultipleCurrencies
              ? approvedByCurrency(
                  spendByCounsel.get(ctx.row.original.id) ?? [],
                  ctx.getValue<number>(),
                )
              : formatCounselAmount(ctx.getValue<number>(), currency)}
          </div>
        ),
      },
      {
        accessorKey: "panel_status",
        header: "Panel",
        cell: (ctx) => <StatusBadge status={ctx.getValue<string>()} />,
      },
      {
        id: "actions",
        header: "Actions",
        enableSorting: false,
        cell: (ctx) => {
          const row = ctx.row.original;
          const isInactive = row.panel_status === "inactive";
          return (
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setViewingCounselId(row.id)}
                data-testid={`counsel-view-${row.id}`}
              >
                <Eye className="h-3.5 w-3.5" aria-hidden />
                View
              </Button>
              {canManage ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setEditingCounsel(row)}
                    data-testid={`counsel-edit-${row.id}`}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden />
                    Edit
                  </Button>
                  {isInactive ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={statusMutation.isPending}
                      onClick={() =>
                        statusMutation.mutate({ counselId: row.id, panelStatus: "active" })
                      }
                      data-testid={`counsel-reactivate-${row.id}`}
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                      Reactivate
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={statusMutation.isPending}
                      onClick={() => setArchivingCounsel(row)}
                      data-testid={`counsel-archive-${row.id}`}
                    >
                      <Archive className="h-3.5 w-3.5" aria-hidden />
                      Set inactive
                    </Button>
                  )}
                </>
              ) : null}
            </div>
          );
        },
      },
    ],
    [canManage, currency, hasMultipleCurrencies, spendByCounsel, statusMutation],
  );

  // BUG-064 & OC Enhancement §9-10: real DB-backed KPI values
  const activeCounselCount = summary?.active_counsel_count ?? activeProfiles.length;
  const archivedCounselCount = summary?.inactive_counsel_count ?? archivedProfiles.length;
  const activeTaskCount = summary?.active_task_count ?? 0;
  const submittedForReviewCount = summary?.submitted_for_review_count ?? 0;
  const overdueTaskCount = summary?.overdue_task_count ?? 0;
  const pendingClaims = summary?.pending_claims_minor ?? 0;
  const approved = summary?.approved_spend_minor ?? 0;
  const paid = summary?.total_paid_minor ?? 0;
  const outstanding = summary?.outstanding_minor ?? summary?.total_pending_minor ?? 0;
  const paymentRecords = records ?? [];
  const paidMatches =
    sumCounselAmounts(paymentRecords, (record) => record.paid_amount_minor) === paid;
  const pendingMatches =
    sumCounselAmounts(paymentRecords, (record) => record.pending_amount_minor) === outstanding;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Outside counsel"
        description="Active panel counsel, assigned tasks, pending claims, approved spend, and payment tracking."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <OutsideCounselDirectorySearch canManage={canManage} />
            {canManage ? <NewCounselDialog /> : null}
          </div>
        }
      />
      <ClientsViews current="outside-counsel" />

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <KpiCard
          icon={Users}
          label="Active counsel"
          value={String(activeCounselCount)}
          sublabel={
            archivedCounselCount > 0 ? `${archivedCounselCount} archived` : undefined
          }
          testId="kpi-active-counsel"
        />
        <KpiCard
          icon={ClipboardCheck}
          label="Active tasks"
          value={String(activeTaskCount)}
          sublabel={
            `${submittedForReviewCount} awaiting review` +
            (overdueTaskCount > 0 ? ` · ${overdueTaskCount} overdue` : "")
          }
          testId="kpi-active-tasks"
        />
        <KpiCard
          icon={Clock}
          label="Pending claims"
          value={formatCounselAmount(pendingClaims, currency)}
          sublabel="Submitted, not yet approved"
          testId="kpi-pending-claims"
        />
        <KpiCard
          icon={Banknote}
          label="Approved spend"
          value={
            hasMultipleCurrencies
              ? approvedByCurrency(paymentRecords, approved)
              : formatCounselAmount(approved, currency)
          }
          testId="kpi-approved-spend"
        />
        <KpiCard
          icon={Banknote}
          label="Paid / outstanding"
          value={
            hasMultipleCurrencies ? (
              <CounselCurrencyTotals
                rows={paymentRecords}
                empty={paidMatches && pendingMatches ? "No amounts recorded" : "Unavailable"}
                renderAmount={(group, code) =>
                  `${formatCounselAmount(
                    paidMatches
                      ? sumCounselAmounts(group, (row) => row.paid_amount_minor)
                      : null,
                    code,
                  )} / ${formatCounselAmount(
                    pendingMatches
                      ? sumCounselAmounts(group, (row) => row.pending_amount_minor)
                      : null,
                    code,
                  )}`
                }
              />
            ) : (
              `${formatCounselAmount(paid, currency)} / ${formatCounselAmount(outstanding, currency)}`
            )
          }
          testId="kpi-paid-outstanding"
        />
      </section>

      {hasMultipleCurrencies ? (
        <p className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-3 py-2 text-xs text-[var(--color-ink-2)]">
          Recorded amounts are grouped by currency.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="inline-flex rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-1"
          role="tablist"
          aria-label="Outside counsel status view"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewTab === "active"}
            onClick={() => setViewTab("active")}
            data-testid="oc-tab-active"
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
              viewTab === "active"
                ? "bg-white text-[var(--color-ink)] shadow-sm"
                : "text-[var(--color-mute)] hover:text-[var(--color-ink)]"
            }`}
          >
            Active ({activeProfiles.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewTab === "archive"}
            onClick={() => setViewTab("archive")}
            data-testid="oc-tab-archive"
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              viewTab === "archive"
                ? "bg-white text-[var(--color-ink)] shadow-sm"
                : "text-[var(--color-mute)] hover:text-[var(--color-ink)]"
            }`}
          >
            <Archive className="h-3.5 w-3.5" aria-hidden />
            Archive ({archivedProfiles.length})
          </button>
        </div>
        {viewTab === "archive" ? (
          <p className="text-xs text-[var(--color-mute)]">
            Inactive counsel profiles retain all historical matters, tasks, invoices, and spend records.
          </p>
        ) : null}
      </div>

      {isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : isError ? (
        <QueryErrorState
          title="Could not load counsel"
          error={error}
          onRetry={refetch}
        />
      ) : visibleProfiles.length === 0 ? (
        viewTab === "archive" ? (
          <EmptyState
            icon={Archive}
            title="No archived counsel"
            description="Counsel profiles marked Inactive move here while preserving every assignment, task, invoice, and spend record."
          />
        ) : (
          <EmptyState
            icon={Users}
            title="No active counsel on panel yet"
            description={
              canManage
                ? "Add outside counsel or reactivate an archived profile to log assignments, tasks, and spend."
                : "A team member with outside-counsel management access can add counsel to the panel."
            }
            action={canManage ? <NewCounselDialog /> : undefined}
          />
        )
      ) : (
        <DataTable
          key={viewTab}
          data={visibleProfiles}
          completeData
          columns={columns}
          filterPlaceholder={
            viewTab === "active"
              ? "Search active counsel, contact, practice…"
              : "Search archived counsel, contact, practice…"
          }
          getRowId={(p) => p.id}
        />
      )}

      <CounselDetailDialog
        counselId={viewingCounselId}
        canManage={canManage}
        onClose={() => setViewingCounselId(null)}
        onEdit={(profile) => {
          setViewingCounselId(null);
          setEditingCounsel(profile);
        }}
      />

      <EditCounselDialog
        counsel={editingCounsel}
        open={editingCounsel !== null}
        onOpenChange={(open) => {
          if (!open) setEditingCounsel(null);
        }}
      />

      {archivingCounsel ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setArchivingCounsel(null);
          }}
          title={`Move "${archivingCounsel.name}" to Archive?`}
          description="Setting this counsel to Inactive moves them out of Active Counsel and stops them appearing in new recommendations. All linked matters, tasks, invoices, spend records, and audit history remain intact."
          confirmLabel="Move to Archive"
          pendingLabel="Archiving…"
          onConfirm={() =>
            statusMutation.mutateAsync({
              counselId: archivingCounsel.id,
              panelStatus: "inactive",
            })
          }
          errorFallback="Could not move counsel to Archive."
          testId="counsel-archive-confirm-dialog"
        />
      ) : null}
    </div>
  );
}

function CounselDetailDialog({
  counselId,
  canManage,
  onClose,
  onEdit,
}: {
  counselId: string | null;
  canManage: boolean;
  onClose: () => void;
  onEdit: (profile: OutsideCounsel) => void;
}) {
  const detailQuery = useQuery({
    queryKey: ["outside-counsel", "detail", counselId],
    queryFn: () => fetchOutsideCounselProfileDetail(counselId!),
    enabled: Boolean(counselId),
  });
  const detail = detailQuery.data;

  return (
    <Dialog open={counselId !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="sm:max-w-2xl max-h-[88vh] overflow-y-auto"
        data-testid="oc-profile-detail-dialog"
      >
        <DialogHeader>
          <DialogTitle>{detail?.profile.name ?? "Counsel profile"}</DialogTitle>
          <DialogDescription>
            Contact details, jurisdictions, linked matters, tasks, and invoices.
          </DialogDescription>
        </DialogHeader>

        {detailQuery.isPending ? (
          <div className="flex flex-col gap-2">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : detailQuery.isError ? (
          <QueryErrorState
            title="Could not load counsel profile"
            error={detailQuery.error}
            onRetry={detailQuery.refetch}
          />
        ) : detail ? (
          <div className="flex flex-col gap-5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <StatusBadge status={detail.profile.panel_status} />
                {detail.profile.firm_city ? (
                  <span className="text-xs text-[var(--color-mute)]">
                    {detail.profile.firm_city}
                  </span>
                ) : null}
              </div>
              {canManage ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onEdit(detail.profile as OutsideCounsel)}
                  data-testid="oc-detail-edit-button"
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden />
                  Edit profile
                </Button>
              ) : null}
            </div>

            <div className="grid gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] p-3 sm:grid-cols-2">
              <div>
                <div className="text-xs text-[var(--color-mute)]">Primary contact</div>
                <div className="font-medium text-[var(--color-ink)]">
                  {detail.profile.primary_contact_name ?? "—"}
                </div>
              </div>
              <div>
                <div className="text-xs text-[var(--color-mute)]">Email</div>
                <div className="font-medium text-[var(--color-ink)]">
                  {detail.profile.primary_contact_email ?? "—"}
                </div>
              </div>
              <div>
                <div className="text-xs text-[var(--color-mute)]">Phone</div>
                <div className="font-medium text-[var(--color-ink)]">
                  {detail.profile.primary_contact_phone ?? "—"}
                </div>
              </div>
              <div>
                <div className="text-xs text-[var(--color-mute)]">Jurisdictions</div>
                <div className="font-medium text-[var(--color-ink)]">
                  {detail.profile.jurisdictions.join(", ") || "—"}
                </div>
              </div>
              <div className="sm:col-span-2">
                <div className="text-xs text-[var(--color-mute)]">Practice areas</div>
                <div className="font-medium text-[var(--color-ink)]">
                  {detail.profile.practice_areas.join(", ") || "—"}
                </div>
              </div>
              {detail.profile.internal_notes ? (
                <div className="sm:col-span-2">
                  <div className="text-xs text-[var(--color-mute)]">Internal notes</div>
                  <div className="whitespace-pre-wrap text-[var(--color-ink-2)]">
                    {detail.profile.internal_notes}
                  </div>
                </div>
              ) : null}
            </div>

            <div>
              <h3 className="mb-2 text-xs font-semibold text-[var(--color-mute)]">
                Linked matters ({detail.assignments.length})
              </h3>
              {detail.assignments.length === 0 ? (
                <p className="text-xs text-[var(--color-mute)]">No matter assignments yet.</p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {detail.assignments.map((a) => (
                    <li
                      key={a.id}
                      className="flex items-center justify-between gap-2 rounded-md border border-[var(--color-line)] px-3 py-2"
                    >
                      <div>
                        <div className="font-medium text-[var(--color-ink)]">
                          {a.matter_code} · {a.matter_title}
                        </div>
                        {a.role_summary ? (
                          <div className="text-xs text-[var(--color-mute)]">{a.role_summary}</div>
                        ) : null}
                      </div>
                      <StatusBadge status={a.status} />
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <h3 className="mb-2 text-xs font-semibold text-[var(--color-mute)]">
                Assigned tasks ({detail.tasks.length})
              </h3>
              {detail.tasks.length === 0 ? (
                <p className="text-xs text-[var(--color-mute)]">No tasks assigned yet.</p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {detail.tasks.map((t) => (
                    <li
                      key={t.id}
                      className="flex items-center justify-between gap-2 rounded-md border border-[var(--color-line)] px-3 py-2"
                    >
                      <div>
                        <div className="font-medium text-[var(--color-ink)]">{t.title}</div>
                        <div className="text-xs text-[var(--color-mute)]">
                          {t.matter_code ?? "Matter"} · Due{" "}
                          {t.due_on ? formatLegalDate(t.due_on) : "—"}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {t.is_overdue ? (
                          <Badge tone="warning" className="border-[var(--color-line)] text-[var(--color-danger-700)]">
                            Overdue
                          </Badge>
                        ) : null}
                        <Badge tone="neutral">{t.firm_status_label}</Badge>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <h3 className="mb-2 text-xs font-semibold text-[var(--color-mute)]">
                Invoices ({detail.invoices.length})
              </h3>
              {detail.invoices.length === 0 ? (
                <p className="text-xs text-[var(--color-mute)]">No outside-counsel invoices yet.</p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {detail.invoices.map((inv) => (
                    <li
                      key={inv.id}
                      className="flex items-center justify-between gap-2 rounded-md border border-[var(--color-line)] px-3 py-2"
                    >
                      <div>
                        <div className="font-medium text-[var(--color-ink)]">
                          {inv.invoice_number} · {formatCounselAmount(inv.total_amount_minor, inv.currency)}
                        </div>
                        <div className="text-xs text-[var(--color-mute)]">
                          Issued {formatLegalDate(inv.issued_on)} · Paid{" "}
                          {formatCounselAmount(inv.amount_received_minor, inv.currency)}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {inv.is_superseded ? <Badge tone="warning">Superseded</Badge> : null}
                        <Badge tone="neutral">{enumLabel(inv.status, INVOICE_STATUS_LABELS)}</Badge>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function KpiCard({
  icon: Icon,
  label,
  value,
  sublabel,
  testId,
}: {
  icon: typeof Users;
  label: string;
  value: ReactNode;
  sublabel?: string;
  testId?: string;
}) {
  return (
    <Card>
      <CardContent className="flex items-start gap-3 py-5">
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--color-bg)] text-[var(--color-ink-3)]">
          <Icon className="h-5 w-5" aria-hidden />
        </span>
        <div className="min-w-0">
          <div className="text-xs font-semibold text-[var(--color-mute-2)]">
            {label}
          </div>
          <div
            className="tabular text-xl font-semibold tracking-tight text-[var(--color-ink)]"
            data-testid={testId}
          >
            {value}
          </div>
          {sublabel ? (
            <div className="mt-0.5 text-xs text-[var(--color-mute)]">{sublabel}</div>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
