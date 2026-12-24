"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  History,
  ShieldAlert,
  ShieldQuestion,
  Loader2,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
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
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { apiErrorMessage } from "@/lib/api/config";
import { formatLegalDateTime } from "@/lib/dates";
import {
  type ConflictCheckListResponse,
  type ConflictCheckRecord,
  listConflictChecks,
  resolveConflictCheck,
  runConflictCheck,
} from "@/lib/api/endpoints";
import { useCapability } from "@/lib/capabilities";
import { codeLabel } from "@/lib/display-labels";
import { useSequencedQuerySettled } from "@/lib/use-sequenced-query-settled";

/**
 * ConflictCheckCard — optional pre-engagement conflict review (PG-001) on
 * the matter cockpit. Displays the latest conflict check (if any), shows
 * candidate matches, and lets a fee-earner run a fresh scan or a partner
 * resolve a pending one (cleared / conflicted / waived). Conflict review is
 * advisory and never blocks an ordinary matter status change.
 */
export function ConflictCheckCard({
  matterId,
  matterLifecycleVersion,
  matterStatus,
  opposingParty,
  loadEnabled = true,
  onLoadSettled,
}: {
  matterId: string;
  matterLifecycleVersion: number;
  matterStatus?: string;
  opposingParty: string | null | undefined;
  loadEnabled?: boolean;
  onLoadSettled?: () => void;
}): React.JSX.Element | null {
  const canRun = useCapability("conflicts:run");
  const canResolve = useCapability("conflicts:resolve");
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["matters", matterId, "conflict-checks"],
    queryFn: ({ signal }) => listConflictChecks(matterId, { signal }),
    enabled: loadEnabled && canRun,
  });
  const { data, isLoading } = query;
  useSequencedQuerySettled({
    enabled: loadEnabled,
    identity: matterId,
    settled: !canRun || query.isFetched,
    onSettled: onLoadSettled,
  });

  if (!canRun) return null;

  const latest: ConflictCheckRecord | undefined = data?.checks?.[0];
  const historicalReasons = latest
    ? conflictCheckHistoricalReasons(
        latest,
        matterLifecycleVersion,
        opposingParty,
      )
    : [];
  const isHistorical = historicalReasons.length > 0;
  const isConflictHold =
    matterStatus === "on_hold" &&
    latest !== undefined &&
    !isHistorical &&
    (latest.status === "pending" || latest.status === "conflicted");
  const reconcileCheck = async (check: ConflictCheckRecord, refreshMatter = false) => {
    queryClient.setQueryData<ConflictCheckListResponse>(
      ["matters", matterId, "conflict-checks"],
      (current) => ({
        matter_id: matterId,
        checks: [
          check,
          ...(current?.checks ?? []).filter((item) => item.id !== check.id),
        ],
      }),
    );
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: ["matters", matterId, "conflict-checks"],
      }),
      ...(refreshMatter
        ? [
            queryClient.invalidateQueries({
              queryKey: ["matters", matterId, "workspace"],
            }),
            queryClient.invalidateQueries({
              queryKey: ["matters", "list"],
            }),
          ]
        : []),
    ]);
  };

  const tone = latest?.status ?? "untested";

  return (
    <Card data-testid="matter-conflict-card" tabIndex={-1}>
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div className="min-w-0 flex-1">
          <CardTitle>Conflict check</CardTitle>
          <CardDescription>
            Pre-engagement scan against this workspace&apos;s clients and matters.
            Potential conflicts place the matter on hold until a partner, admin,
            or owner reviews and clears it.
          </CardDescription>
        </div>
        {/* BUG-006 (2026-12-21): right-align the Run check trigger within the Conflict check header */}
        <div
          className="flex shrink-0 items-start justify-end"
          data-testid="conflict-run-action-container"
        >
          <RunCheckDialog
            matterId={matterId}
            defaultOpposingParty={opposingParty}
            onSuccess={(check) => reconcileCheck(check, true)}
          />
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="flex items-center gap-2 text-sm text-[var(--color-mute)]">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading…
          </div>
        ) : !latest ? (
          <p className="text-sm text-[var(--color-mute)]">
            No conflict check has been run yet.
          </p>
        ) : (
          <div className="flex flex-col gap-3">
            {isConflictHold ? (
              <div
                className="rounded-md border border-[var(--color-line)] px-3 py-2 text-xs text-[var(--color-warning-700)]"
                role="alert"
                data-testid="conflict-hold-banner"
              >
                <strong className="font-semibold">Matter on conflict hold.</strong>{" "}
                Potential conflict matches were detected. Only a Partner, Admin, or
                Owner can clear or waive this conflict hold to activate the matter.
              </div>
            ) : null}
            {isHistorical ? (
              <HistoricalStatusBadge status={latest.status} />
            ) : (
              <StatusBadge status={tone} />
            )}
            <p className="text-xs text-[var(--color-mute)]">
              Last scan: {formatLegalDateTime(latest.ran_at)}
            </p>
            {isHistorical ? (
              <div
                className="rounded-md border border-[var(--color-rule)] bg-[var(--color-bg-2)] px-3 py-2 text-xs text-[var(--color-ink-2)]"
                data-testid="conflict-historical-notice"
                role="note"
              >
                <p>
                  <strong className="font-semibold">
                    Historical evidence only.
                  </strong>{" "}
                  The original outcome was {conflictOutcomeLabel(latest.status)}
                  .
                </p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {historicalReasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
                <p className="mt-1">
                  This stale result does not block status changes. Run a fresh
                  check before treating the current matter as cleared.
                </p>
              </div>
            ) : null}
            {latest.candidates.length === 0 ? (
              <p className="text-sm text-[var(--color-ink-2)]">
                No overlapping clients or matters found.
              </p>
            ) : (
              <CandidatesList candidates={latest.candidates} />
            )}
            {latest.status === "pending" && canResolve && !isHistorical && !hasHiddenMatch(latest) ? (
              <ResolveBar checkId={latest.id} onResolved={(check) => reconcileCheck(check, true)} />
            ) : null}
            {latest.status === "pending" && !isHistorical && hasHiddenMatch(latest) ? (
              // The server refuses a decision from someone who cannot see every
              // match, so the decision buttons are not offered to them.
              <p
                className="rounded-md border border-[var(--color-line)] px-3 py-2 text-xs text-[var(--color-warning-700)]"
                data-testid="conflict-review-hidden-match"
              >
                Only someone who can open every matched record, such as the
                workspace owner, can clear, mark conflicted, or waive this
                result.
              </p>
            ) : null}
            {latest.status === "pending" && !canResolve && !isHistorical && !hasHiddenMatch(latest) ? (
              <p
                className="rounded-md border border-[var(--color-line)] px-3 py-2 text-xs text-[var(--color-warning-700)]"
                data-testid="conflict-review-restricted"
              >
                Only a Partner, Admin, or Owner can clear, mark conflicted, or waive
                this conflict hold.
              </p>
            ) : null}
            {latest.resolution_note ? (
              <p
                className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 text-xs text-[var(--color-mute)]"
                role="note"
              >
                <strong className="font-medium text-[var(--color-ink-2)]">
                  Partner note:
                </strong>{" "}
                {latest.resolution_note}
              </p>
            ) : null}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

type ConflictCheckStatus = ConflictCheckRecord["status"];

const CONFLICT_OUTCOME_LABELS: Record<ConflictCheckStatus, string> = {
  pending: "Pending review",
  cleared: "Cleared",
  conflicted: "Conflicted",
  waived: "Waived",
};

function conflictOutcomeLabel(status: ConflictCheckStatus): string {
  return CONFLICT_OUTCOME_LABELS[status];
}

function normalizePartyName(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function conflictCheckHistoricalReasons(
  check: ConflictCheckRecord,
  matterLifecycleVersion: number,
  opposingParty: string | null | undefined,
): string[] {
  const reasons: string[] = [];
  if (check.matter_lifecycle_version !== matterLifecycleVersion) {
    reasons.push(
      `This scan belongs to lifecycle version ${check.matter_lifecycle_version}; ` +
        `the matter is now version ${matterLifecycleVersion} after a disposal or reopen.`,
    );
  }
  if (
    normalizePartyName(check.opposing_party_name) !==
    normalizePartyName(opposingParty)
  ) {
    reasons.push(
      "The scanned opposing party no longer matches the matter's current opposing party.",
    );
  }
  return reasons;
}

function HistoricalStatusBadge({
  status,
}: {
  status: ConflictCheckStatus;
}): React.JSX.Element {
  return (
    <span
      className="inline-flex w-fit items-center gap-2 rounded-full border border-[var(--color-rule)] bg-[var(--color-bg-3)] px-3 py-1 text-xs font-medium text-[var(--color-ink-2)]"
      data-original-status={status}
      data-testid="conflict-status-historical"
    >
      <History className="h-3.5 w-3.5" aria-hidden /> Historical (stale):{" "}
      {conflictOutcomeLabel(status)}
    </span>
  );
}

function StatusBadge({
  status,
}: {
  status: ConflictCheckStatus | "untested";
}): React.JSX.Element {
  const map = {
    pending: {
      icon: ShieldQuestion,
      label: "Pending review",
      tone: "text-[var(--color-warning-700)] border-[var(--color-line)]",
    },
    cleared: {
      icon: CheckCircle2,
      label: "Cleared",
      tone: "bg-[var(--color-success-50)] text-[var(--color-success-900)] border-[var(--color-success-200)]",
    },
    conflicted: {
      icon: ShieldAlert,
      label: "Conflicted — do not proceed",
      tone: "text-[var(--color-danger-700)] border-[var(--color-line)]",
    },
    waived: {
      icon: ShieldAlert,
      label: "Waived (partner-approved)",
      tone: "bg-[var(--color-brand-50)] text-[var(--color-brand-900)] border-[var(--color-brand-200)]",
    },
    untested: {
      icon: ShieldQuestion,
      label: "Untested",
      tone: "bg-[var(--color-bg-2)] text-[var(--color-ink-2)] border-[var(--color-line)]",
    },
  } as const;
  const { icon: Icon, label, tone } = map[status];
  return (
    <span
      data-testid={`conflict-status-${status}`}
      className={`inline-flex w-fit items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium ${tone}`}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden /> {label}
    </span>
  );
}

// A match on a client or matter the reader cannot open. The server sends
// one such line in place of every hidden match, with no name, kind or
// closeness of its own (services/conflict_checks.py).
const HIDDEN_MATCH_ID = "hidden";

function hasHiddenMatch(check: ConflictCheckRecord): boolean {
  return check.candidates.some((candidate) => candidate.id === HIDDEN_MATCH_ID);
}

const INITIAL_VISIBLE_CONFLICT_CANDIDATES = 5;

function CandidatesList({
  candidates,
}: {
  candidates: ConflictCheckRecord["candidates"];
}): React.JSX.Element {
  const hasOverflow = candidates.length > INITIAL_VISIBLE_CONFLICT_CANDIDATES;
  const listRef = useRef<HTMLUListElement | null>(null);
  const [fiveRowMaxHeightPx, setFiveRowMaxHeightPx] = useState<number | null>(
    null,
  );

  useLayoutEffect(() => {
    if (!hasOverflow) {
      setFiveRowMaxHeightPx(null);
      return;
    }
    const listEl = listRef.current;
    if (!listEl) return;

    const measure = () => {
      const fifthItem = listEl.children.item(
        INITIAL_VISIBLE_CONFLICT_CANDIDATES - 1,
      ) as HTMLElement | null;
      if (!fifthItem) return;
      const bottom = fifthItem.offsetTop + fifthItem.offsetHeight;
      if (bottom > 0) {
        // Add 2px so item 5's border renders crisply while item 6 (8px below
        // via gap-2) remains strictly below the initial fold.
        setFiveRowMaxHeightPx(Math.ceil(bottom + 2));
      }
    };

    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(listEl);
    return () => observer.disconnect();
  }, [hasOverflow, candidates]);

  return (
    <div className="flex flex-col gap-1.5">
      <div
        role="region"
        aria-label="Conflict check matches"
        tabIndex={hasOverflow ? 0 : undefined}
        data-testid="conflict-candidates-scroll"
        data-overflow={hasOverflow ? "true" : "false"}
        data-total-candidates={String(candidates.length)}
        className={
          hasOverflow
            ? "max-h-[21rem] overflow-y-auto overscroll-contain scrollbar-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brand-500)]"
            : undefined
        }
        style={
          hasOverflow && fiveRowMaxHeightPx !== null
            ? { maxHeight: `${fiveRowMaxHeightPx}px` }
            : undefined
        }
      >
        <ul ref={listRef} className="relative flex flex-col gap-2">
          {candidates.map((c) =>
            c.id === HIDDEN_MATCH_ID ? (
              <li
                key="hidden"
                className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] px-3 py-2 text-xs"
                data-testid="conflict-hidden-match"
              >
                <span className="font-medium text-[var(--color-ink)]">
                  {c.name}
                </span>
                <p className="mt-0.5 text-[var(--color-mute)]">
                  {c.overlap_reason}
                </p>
              </li>
            ) : (
              <li
                key={`${c.kind}:${c.id}`}
                data-testid="conflict-candidate-item"
                className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg)] px-3 py-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[var(--color-ink)]">
                    {codeLabel(c.kind)} · {c.name}
                  </span>
                  <span className="text-[var(--color-mute-2)]">
                    similarity {Math.round(c.similarity * 100)}%
                  </span>
                </div>
                <p className="mt-0.5 text-[var(--color-mute)]">
                  {c.overlap_reason}
                </p>
              </li>
            ),
          )}
        </ul>
      </div>
      {hasOverflow ? (
        <p
          className="text-xs text-[var(--color-mute)]"
          data-testid="conflict-candidates-overflow-hint"
        >
          Showing first {INITIAL_VISIBLE_CONFLICT_CANDIDATES} of{" "}
          {candidates.length} matches. Scroll inside this list to view all
          records.
        </p>
      ) : null}
    </div>
  );
}

function RunCheckDialog({
  matterId,
  defaultOpposingParty,
  onSuccess,
}: {
  matterId: string;
  defaultOpposingParty: string | null | undefined;
  onSuccess: (check: ConflictCheckRecord) => Promise<void>;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [opposing, setOpposing] = useState(defaultOpposingParty ?? "");
  const [related, setRelated] = useState("");

  const mutation = useMutation({
    mutationFn: () =>
      runConflictCheck({
        matterId,
        opposing_party_name: opposing.trim(),
        related_party_names: related
          .split(/\n|,/)
          .map((s) => s.trim())
          .filter((s) => s.length > 0),
      }),
    onSuccess: async (check) => {
      setOpen(false);
      setOpposing(defaultOpposingParty ?? "");
      setRelated("");
      await onSuccess(check);
      toast.success("Conflict scan completed.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not run conflict check."));
    },
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (nextOpen) setOpposing(defaultOpposingParty ?? "");
      }}
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="shrink-0 whitespace-nowrap"
          data-testid="conflict-run-open"
        >
          Run check
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Run conflict check</DialogTitle>
          <DialogDescription>
            Scan existing clients and matters for overlap with the parties
            below. This optional review does not block matter activation.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            mutation.mutate();
          }}
        >
          <div>
            <Label htmlFor="opposing-party">Opposing party</Label>
            <Input
              id="opposing-party"
              type="text"
              required
              minLength={1}
              maxLength={255}
              value={opposing}
              onChange={(e) => setOpposing(e.target.value)}
              placeholder='e.g. "Acme Pvt Ltd"'
              data-testid="conflict-run-opposing"
            />
          </div>
          <div>
            <Label htmlFor="related-parties">
              Related parties (optional, one per line)
            </Label>
            <textarea
              id="related-parties"
              className="block w-full rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-sm text-[var(--color-ink)] outline-none focus-visible:border-[var(--color-brand-500)]"
              rows={3}
              maxLength={2000}
              value={related}
              onChange={(e) => setRelated(e.target.value)}
              placeholder={"Witness Co\nParent Holdings"}
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setOpen(false)}
              disabled={mutation.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={mutation.isPending || !opposing.trim()}
              data-testid="conflict-run-submit"
            >
              {mutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />{" "}
                  Running…
                </>
              ) : (
                "Run scan"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ResolveBar({
  checkId,
  onResolved,
}: {
  checkId: string;
  onResolved: (check: ConflictCheckRecord) => Promise<void>;
}): React.JSX.Element {
  const [waiverNote, setWaiverNote] = useState("");
  const [showWaiver, setShowWaiver] = useState(false);

  const resolve = useMutation({
    mutationFn: (input: {
      status: "cleared" | "conflicted" | "waived";
      resolution_note?: string;
    }) => resolveConflictCheck({ checkId, ...input }),
    onSuccess: async (check) => {
      setWaiverNote("");
      setShowWaiver(false);
      await onResolved(check);
      toast.success("Conflict check resolved.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not resolve check."));
    },
  });

  if (showWaiver) {
    return (
      <div className="flex flex-col gap-2 rounded-md border border-[var(--color-line)] p-3 text-xs">
        <Label htmlFor="waiver-note">Waiver basis (required)</Label>
        <textarea
          id="waiver-note"
          className="block w-full rounded-md border border-[var(--color-warning-300)] bg-white px-2 py-1.5 text-xs"
          rows={3}
          maxLength={4000}
          value={waiverNote}
          onChange={(e) => setWaiverNote(e.target.value)}
          placeholder="e.g. Client granted express written waiver dated 2026-04-30."
        />
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => setShowWaiver(false)}
            disabled={resolve.isPending}
          >
            Back
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={resolve.isPending || !waiverNote.trim()}
            onClick={() =>
              resolve.mutate({
                status: "waived",
                resolution_note: waiverNote.trim(),
              })
            }
          >
            Save waiver
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap gap-2">
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={resolve.isPending}
        onClick={() => resolve.mutate({ status: "cleared" })}
        data-testid="conflict-resolve-clear"
      >
        Clear (no real conflict)
      </Button>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={resolve.isPending}
        onClick={() =>
          resolve.mutate({
            status: "conflicted",
            resolution_note:
              "Confirmed conflict; escalate for risk review and record the firm's decision.",
          })
        }
        data-testid="conflict-resolve-conflict"
      >
        Mark conflicted
      </Button>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={resolve.isPending}
        onClick={() => setShowWaiver(true)}
        data-testid="conflict-resolve-waive"
      >
        Waive…
      </Button>
    </div>
  );
}
