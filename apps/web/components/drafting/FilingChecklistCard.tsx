"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Clock,
  Coins,
  Loader2,
  Save,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { Skeleton } from "@/components/ui/Skeleton";
import { apiErrorMessage } from "@/lib/api/config";
import {
  fetchPersistedFilingChecklist,
  saveFilingChecklist,
  type PersistedFilingChecklistItem,
  type PersistedFilingChecklistResponse,
} from "@/lib/api/drafting-enhancements";
import { useCapability } from "@/lib/capabilities";
import { codeLabel } from "@/lib/display-labels";

type Props = {
  matterId: string;
  draftId: string;
  courtProfile?: string;
};

function buildInitialTicks(
  data: PersistedFilingChecklistResponse,
): Record<string, boolean> {
  const ticks: Record<string, boolean> = {};
  for (const item of data.items) {
    if (item.auto_satisfied) continue;
    const fromItem = typeof item.checked === "boolean" ? item.checked : undefined;
    const fromMap = data.checked_items?.[item.id];
    ticks[item.id] = Boolean(fromItem ?? fromMap ?? false);
  }
  return ticks;
}

/**
 * Pre-filing checklist (PG-005 Sprint 8 + BUG-095 persistence).
 *
 * Hydrates persisted ticks from the server, lets the lawyer toggle
 * manual items, and saves them explicitly via the Save checklist CTA.
 */
export function FilingChecklistCard({ matterId, draftId, courtProfile }: Props) {
  const queryKey = [
    "filing-checklist",
    matterId,
    draftId,
    courtProfile ?? "auto",
  ] as const;

  const query = useQuery({
    queryKey,
    queryFn: () =>
      fetchPersistedFilingChecklist({ matterId, draftId, courtProfile }),
  });

  return (
    <Card data-testid="filing-checklist-card">
      <CardHeader>
        <CardTitle as="h2">
          <ClipboardList className="mr-2 inline-block h-4 w-4" aria-hidden /> Pre-filing checklist
        </CardTitle>
        <CardDescription>
          {query.data
            ? `${query.data.court_display_name} · ${query.data.copies_required} cop${
                query.data.copies_required === 1 ? "y" : "ies"
              } required`
            : "Loading the filing requirements for the destination court."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {query.isLoading ? (
          <Skeleton className="h-32 w-full" />
        ) : query.error ? (
          <p className="text-sm text-[var(--color-danger-700)]">
            Failed to load checklist: {String(query.error)}
          </p>
        ) : query.data ? (
          <ChecklistBody
            matterId={matterId}
            draftId={draftId}
            courtProfile={courtProfile}
            data={query.data}
            queryKey={queryKey}
          />
        ) : null}
      </CardContent>
    </Card>
  );
}

function ChecklistBody({
  matterId,
  draftId,
  courtProfile,
  data,
  queryKey,
}: {
  matterId: string;
  draftId: string;
  courtProfile?: string;
  data: PersistedFilingChecklistResponse;
  queryKey: readonly [string, string, string, string];
}) {
  const queryClient = useQueryClient();
  const canEditDraft = useCapability("drafts:edit");
  const [manuallyTicked, setManuallyTicked] = useState<Record<string, boolean>>(
    () => buildInitialTicks(data),
  );
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  // Hydrate persisted server ticks whenever data refreshes (unless user has unsaved edits).
  const serverSignature = useMemo(
    () =>
      JSON.stringify(
        data.items.map((it) => [it.id, Boolean(it.auto_satisfied), Boolean(it.checked)]),
      ),
    [data.items],
  );
  useEffect(() => {
    setManuallyTicked(buildInitialTicks(data));
    setHasUnsavedChanges(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.court_profile_key, serverSignature]);

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload: Record<string, boolean> = {};
      for (const item of data.items) {
        if (!item.auto_satisfied) {
          payload[item.id] = manuallyTicked[item.id] === true;
        }
      }
      return saveFilingChecklist({
        matterId,
        draftId,
        items: payload,
        courtProfile,
      });
    },
    onSuccess: async (updated) => {
      queryClient.setQueryData(queryKey, updated);
      setManuallyTicked(buildInitialTicks(updated));
      setHasUnsavedChanges(false);
      setJustSaved(true);
      await queryClient.invalidateQueries({
        queryKey: ["filing-checklist", matterId, draftId],
      });
      toast.success("Pre-filing checklist saved.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not save pre-filing checklist."));
    },
  });

  const grouped = useMemo(() => {
    const groups: Record<string, PersistedFilingChecklistItem[]> = {
      document: [],
      fee: [],
      procedure: [],
      service: [],
    };
    for (const item of data.items) {
      groups[item.category]?.push(item);
    }
    return groups;
  }, [data.items]);

  const totalRequired = data.items.filter((it) => it.required).length;
  const satisfied = data.items.filter((it) => {
    if (!it.required) return false;
    if (it.auto_satisfied) return true;
    return manuallyTicked[it.id] === true;
  }).length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium tabular text-[var(--color-ink-2)]">
          {satisfied} of {totalRequired} required items ready
        </p>
        <span className="text-xs text-[var(--color-mute)]">
          ({data.items.length - totalRequired} optional)
        </span>
      </div>

      <div
        className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-3 py-2"
        data-testid="filing-checklist-required-fields"
      >
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-medium text-[var(--color-ink)]">
            Court-format required fields
          </p>
          <span className="text-xs tabular text-[var(--color-mute)]">
            {data.missing_required_field_count} missing
          </span>
        </div>
        {data.required_field_findings.length === 0 ? (
          <p className="mt-1 text-xs text-[var(--color-mute)]">
            Generic profile has no additional court-format field checks.
          </p>
        ) : (
          <ul className="mt-2 flex flex-col gap-1.5">
            {data.required_field_findings.map((finding) => (
              <li
                key={finding.key}
                className="flex items-start gap-2 text-xs text-[var(--color-ink-2)]"
                data-testid={`required-field-${finding.key}`}
              >
                {finding.satisfied ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-success-700)]" aria-hidden />
                ) : (
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-warning-700)]" aria-hidden />
                )}
                <span>
                  <span className="font-medium">{finding.label}</span>
                  {finding.satisfied ? (
                    <span className="text-[var(--color-mute)]">
                      {" "}
                      satisfied from {codeLabel(finding.source) || "matter details"}
                    </span>
                  ) : (
                    <span className="text-[var(--color-warning-800)]"> needs review</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {data.limitation_note ? (
        <div
          className="flex items-start gap-2 rounded-md border border-[var(--color-line)] px-3 py-2 text-sm text-[var(--color-warning-700)]"
          data-testid="filing-checklist-limitation"
        >
          <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{data.limitation_note}</span>
        </div>
      ) : null}

      {(["document", "fee", "procedure", "service"] as const).map((cat) => {
        const items = grouped[cat] ?? [];
        if (items.length === 0) return null;
        return (
          <div key={cat}>
            <h3 className="mb-2 text-xs font-semibold text-[var(--color-mute)]">
              {CATEGORY_LABEL[cat]}
            </h3>
            <ul className="flex flex-col gap-1.5 text-sm">
              {items.map((item) => {
                const ticked = item.auto_satisfied || manuallyTicked[item.id] === true;
                return (
                  <li
                    key={item.id}
                    className={`flex items-start gap-2 rounded-md border px-3 py-2 ${
                      ticked
                        ? "border-[var(--color-success-200)] bg-[var(--color-success-50)]"
                        : "border-[var(--color-line)] bg-white"
                    }`}
                    data-testid={`checklist-item-${item.id}`}
                  >
                    <input
                      type="checkbox"
                      className="mt-1 h-4 w-4 shrink-0"
                      checked={ticked}
                      disabled={item.auto_satisfied || !canEditDraft || saveMutation.isPending}
                      onChange={(e) => {
                        setManuallyTicked((prev) => ({
                          ...prev,
                          [item.id]: e.target.checked,
                        }));
                        setHasUnsavedChanges(true);
                        setJustSaved(false);
                      }}
                      aria-label={item.label}
                    />
                    <div className="flex-1">
                      <div className="flex items-baseline gap-2">
                        <span
                          className={`font-medium ${
                            ticked ? "text-[var(--color-success-900)]" : "text-[var(--color-ink)]"
                          }`}
                        >
                          {item.label}
                        </span>
                        {!item.required ? (
                          <span className="text-xs text-[var(--color-mute)]">
                            (optional)
                          </span>
                        ) : null}
                      </div>
                      <p className="text-xs leading-relaxed text-[var(--color-mute)]">
                        {item.description}
                      </p>
                      {item.auto_satisfied && item.auto_satisfied_reason ? (
                        <p className="mt-1 flex items-center gap-1 text-xs text-[var(--color-success-700)]">
                          <CheckCircle2 className="h-3 w-3" aria-hidden />
                          {item.auto_satisfied_reason}
                        </p>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}

      <div
        className="flex items-start gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-3 py-2 text-xs text-[var(--color-ink-2)]"
        data-testid="filing-checklist-fee-note"
      >
        <Coins className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span>{data.court_fee_note}</span>
      </div>

      {canEditDraft ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-line)] pt-3">
          <div className="text-xs text-[var(--color-mute)]">
            {hasUnsavedChanges ? (
              <span data-testid="filing-checklist-unsaved">Unsaved checklist changes</span>
            ) : justSaved ? (
              <span
                className="inline-flex items-center gap-1 text-[var(--color-success-700)]"
                data-testid="filing-checklist-saved-status"
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Checklist saved
              </span>
            ) : (
              <span>Save selections to keep them across refreshes.</span>
            )}
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() => saveMutation.mutate()}
            disabled={saveMutation.isPending}
            data-testid="filing-checklist-save"
          >
            {saveMutation.isPending ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Saving…
              </>
            ) : (
              <>
                <Save className="h-3.5 w-3.5" aria-hidden /> Save checklist
              </>
            )}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

const CATEGORY_LABEL: Record<string, string> = {
  document: "Documents",
  fee: "Court fee",
  procedure: "Procedure",
  service: "Service of process",
};
