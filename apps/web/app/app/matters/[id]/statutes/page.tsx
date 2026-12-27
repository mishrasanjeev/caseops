"use client";

/**
 * MOD-TS-017 Slice S4 (2026-04-25). Matter cockpit Statutes sub-tab.
 *
 * Lists statute sections attached to this matter (cited / opposing /
 * context). 'Add reference' opens a 2-step picker: Act → Section.
 * Each row clicks through to the bare-acts browser. Delete removes
 * the link.
 *
 * The drafting flow reads these references and injects bare section
 * text into the appeal-memorandum prompt for verbatim quoting (per
 * PRD §16.2).
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpenCheck,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useId, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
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
import { EmptyState } from "@/components/ui/EmptyState";
import { enumLabel } from "@/lib/display-labels";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import {
  Select,
  SelectContent,
  SelectEmpty,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { Skeleton } from "@/components/ui/Skeleton";
import { IconButton } from "@/components/ui/IconButton";
import {
  addMatterStatuteReference,
  deleteMatterStatuteReference,
  listMatterStatuteReferences,
  listStatuteSections,
  listStatutes,
  type MatterStatuteReferenceRecord,
} from "@/lib/api/endpoints";
import { REPEALED_ACT_NOTE } from "@/lib/statute-status";
import { ExternalSourceLink } from "@/components/ui/ExternalSourceLink";

type Relevance = "cited" | "opposing" | "context";

const RELEVANCE_TONE: Record<Relevance, "brand" | "warning" | "neutral"> = {
  cited: "brand",
  opposing: "warning",
  context: "neutral",
};

// Disabled rows stay listed so coverage is honest, but they follow every
// attachable row under their own label instead of interleaving with it.
// The disabled state is deliberate (citation-grounded outputs only quote text
// matched to an official edition), so every disabled row is described by a
// visible explanation that says why and what happens next; testers read an
// unexplained disabled Act as a defect (Nov 26 row 1, re-reported Nov 27 row 4).
const PENDING_GROUP_LABEL = "Not attachable until official text is verified";
const WITHDRAWN_GROUP_LABEL = "Omitted or withheld — cannot be attached";
const GROUP_DIVIDER = "mt-1 border-t border-[var(--color-line)]";
const REPEALED_REFERENCE_NOTE =
  "Repealed law. Check the repeal and savings provisions for the relevant date before relying on this provision.";
const PENDING_ACT_NAMES_SHOWN = 5;

function pendingActsExplanation(names: string[], total: number): string {
  const shown = names.slice(0, PENDING_ACT_NAMES_SHOWN).join(", ");
  const more = names.length > PENDING_ACT_NAMES_SHOWN
    ? ` and ${names.length - PENDING_ACT_NAMES_SHOWN} more`
    : "";
  const count = names.length === 1 ? "1 of" : `${names.length} of`;
  return (
    `${count} ${total} Acts (${shown}${more}) ${names.length === 1 ? "has" : "have"} no ` +
    "provision whose text has been verified against an official edition yet. This is " +
    "intentional: CaseOps attaches, quotes and cites only verified statutory text, so " +
    `${names.length === 1 ? "this Act is" : "these Acts are"} listed but disabled. ` +
    `${names.length === 1 ? "It becomes" : "They become"} selectable automatically once the ` +
    "official text is verified; nothing is needed from you. To rely on one meanwhile, " +
    "cite it in your own drafting text; CaseOps will not quote unverified text."
  );
}

function sourceHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "Official source";
  }
}

export default function MatterStatutesPage() {
  const params = useParams<{ id: string }>();
  const matterId = params.id;
  const queryClient = useQueryClient();
  const [removingId, setRemovingId] = useState<string | null>(null);
  const refsQuery = useQuery({
    queryKey: ["matter", matterId, "statute-references"],
    queryFn: () => listMatterStatuteReferences(matterId),
    enabled: Boolean(matterId),
  });

  const deleteMutation = useMutation({
    mutationFn: (referenceId: string) =>
      deleteMatterStatuteReference(matterId, referenceId),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["matter", matterId, "statute-references"],
      });
      toast.success("Statute reference removed.");
    },
  });

  if (refsQuery.isPending) {
    return <Skeleton className="h-64 w-full" />;
  }
  if (refsQuery.isError) {
    return (
      <QueryErrorState
        title="Could not load statute references"
        error={refsQuery.error}
        onRetry={() => refsQuery.refetch()}
      />
    );
  }
  const refs = refsQuery.data?.references ?? [];
  const removing = refs.find((reference) => reference.id === removingId) ?? null;

  return (
    <Card>
      <CardHeader className="flex flex-col items-start justify-between gap-3 space-y-0 sm:flex-row">
        <div className="min-w-0">
          <CardTitle>Statutes referenced</CardTitle>
          <CardDescription>
            Sections this matter relies on or distinguishes. The drafting flow
            injects bare text from these into the appeal-memorandum prompt for
            verbatim quoting.
          </CardDescription>
        </div>
        <AddReferenceDialog matterId={matterId} />
      </CardHeader>
      <CardContent>
        {refs.length === 0 ? (
          <EmptyState
            icon={BookOpenCheck}
            title="No statutes attached yet"
            description="Click 'Add reference' to link the sections this matter cites — they'll feed the drafting prompt automatically."
          />
        ) : (
          <ul
            className="flex flex-col gap-2"
            data-testid="matter-statute-refs-list"
          >
            {refs.map((r) => (
              <RefRow
                key={r.id}
                ref={r}
                onDelete={() => setRemovingId(r.id)}
                disabled={deleteMutation.isPending}
              />
            ))}
          </ul>
        )}
        {removing ? (
          <ConfirmDialog
            open
            onOpenChange={(open) => {
              if (!open) setRemovingId(null);
            }}
            title={`Remove ${removing.statute_short_name} ${removing.section_number} from this matter?`}
            description="It stops feeding the drafting prompt and leaves this list, with its relevance and notes. The statute itself is not changed; add it again from Add reference if needed."
            confirmLabel="Remove reference"
            pendingLabel="Removing…"
            onConfirm={() => deleteMutation.mutateAsync(removing.id)}
            errorFallback="Could not remove the statute reference."
            testId="matter-statute-ref-remove-dialog"
          />
        ) : null}
      </CardContent>
    </Card>
  );
}

function RefRow({
  ref,
  onDelete,
  disabled,
}: {
  ref: MatterStatuteReferenceRecord;
  onDelete: () => void;
  disabled: boolean;
}) {
  return (
    <li
      className="flex items-start justify-between gap-3 rounded-md border border-[var(--color-line)] bg-white p-3"
      data-testid={`matter-statute-ref-${ref.id}`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-2">
          <Link
            href={`/app/statutes/${ref.statute_id}/sections/${encodeURIComponent(ref.section_number)}`}
            className="tabular-nums text-sm font-semibold text-[var(--color-ink)] hover:text-[var(--color-brand-600)] hover:underline"
          >
            {ref.statute_short_name} {ref.section_number}
          </Link>
          <Badge tone={RELEVANCE_TONE[ref.relevance as Relevance]}>
            {enumLabel(ref.relevance)}
          </Badge>
          {ref.legal_status === "repealed" ? (
            <Badge tone="neutral">Repealed</Badge>
          ) : null}
        </div>
        {ref.section_label ? (
          <div className="mt-0.5 text-xs text-[var(--color-mute)]">
            {ref.section_label}
          </div>
        ) : null}
        {ref.legal_status === "repealed" ? (
          <p
            role="note"
            className="mt-1 text-xs text-[var(--color-ink)]"
            data-testid={`matter-statute-ref-repealed-${ref.id}`}
          >
            {REPEALED_REFERENCE_NOTE}
          </p>
        ) : null}
        {ref.section_url ? (
          <ExternalSourceLink
            href={ref.section_url}
            fallback="Section source"
            className="mt-1 inline-flex items-center gap-1 text-xs text-[var(--color-brand-600)] hover:underline"
          >
            {sourceHost(ref.section_url)}
            <ExternalLink className="h-3 w-3" aria-hidden />
          </ExternalSourceLink>
        ) : null}
      </div>
      <IconButton label={`Remove ${ref.statute_short_name} ${ref.section_number}`}
        variant="ghost"
        size="sm"
        onClick={onDelete}
        disabled={disabled}
      >
        <Trash2 className="h-4 w-4" aria-hidden />
      </IconButton>
    </li>
  );
}

function AddReferenceDialog({ matterId }: { matterId: string }) {
  const fieldId = useId();
  const pendingActsNoteId = `${fieldId}-pending-acts-note`;
  const sectionCoverageId = `${fieldId}-section-coverage`;
  const [open, setOpen] = useState(false);
  const [statuteId, setStatuteId] = useState<string>("");
  const [sectionId, setSectionId] = useState<string>("");
  const [relevance, setRelevance] = useState<Relevance>("cited");
  const queryClient = useQueryClient();
  const setDialogOpen = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) {
      setStatuteId("");
      setSectionId("");
      setRelevance("cited");
    }
  };

  const statutesQuery = useQuery({
    queryKey: ["statutes", "list"],
    queryFn: listStatutes,
    enabled: open,
    staleTime: 30 * 60_000,
  });
  const sectionsQuery = useQuery({
    queryKey: ["statutes", statuteId, "sections"],
    queryFn: async ({ signal }) => {
      const result = await listStatuteSections(statuteId);
      // The client has no transport cancellation; do not admit abandoned reads.
      signal.throwIfAborted();
      return result;
    },
    enabled: open && Boolean(statuteId),
    staleTime: 30 * 60_000,
  });
  const selectableStatutes = (statutesQuery.data?.statutes ?? []).filter(
    (statute) => statute.section_count > 0,
  );
  const allStatutes = statutesQuery.data?.statutes ?? [];
  const pendingStatutes = allStatutes.filter((statute) => statute.section_count === 0);
  const catalogReady = statutesQuery.isSuccess && statutesQuery.fetchStatus === "idle";
  const sectionsReady = sectionsQuery.isSuccess && sectionsQuery.fetchStatus === "idle";
  const sections = sectionsReady ? sectionsQuery.data.sections : [];
  const selectableSectionIds = new Set(sections.map((section) => section.id));
  const catalogSections = sectionsReady ? sectionsQuery.data.catalog_sections ?? sections : [];
  const isWithdrawn = (sec: (typeof catalogSections)[number]) =>
    "selection_state" in sec
    && (sec.selection_state === "retired" || sec.selection_state === "quarantined");
  const sectionGroups = [
    {
      key: "attachable",
      label: null,
      items: catalogSections.filter((sec) => selectableSectionIds.has(sec.id)),
    },
    {
      key: "pending",
      label: PENDING_GROUP_LABEL,
      items: catalogSections.filter(
        (sec) => !selectableSectionIds.has(sec.id) && !isWithdrawn(sec),
      ),
    },
    {
      key: "withdrawn",
      label: WITHDRAWN_GROUP_LABEL,
      items: catalogSections.filter(
        (sec) => !selectableSectionIds.has(sec.id) && isWithdrawn(sec),
      ),
    },
  ];
  const selectedActRepealed = allStatutes.some(
    (statute) => statute.id === statuteId && statute.legal_status === "repealed",
  );
  const canAttach = catalogReady
    && selectableStatutes.some((statute) => statute.id === statuteId)
    && selectableSectionIds.has(sectionId);
  const sectionPlaceholder = !statuteId
    ? "Select an Act first"
    : sectionsQuery.isPaused
      ? "Waiting for connection…"
      : sectionsQuery.isPending || sectionsQuery.isFetching
        ? "Loading sections…"
        : sectionsQuery.isError
          ? "Could not load verified sections"
          : sections.length === 0
            ? "No verified sections available"
            : "Select a section…";

  const addMutation = useMutation({
    mutationFn: () =>
      addMatterStatuteReference(matterId, {
        section_id: sectionId,
        relevance,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["matter", matterId, "statute-references"],
      });
      toast.success("Statute reference attached.");
      setDialogOpen(false);
    },
    onError: (e: unknown) =>
      toast.error(
        e instanceof Error ? e.message : "Could not attach the statute.",
      ),
  });

  return (
    <Dialog open={open} onOpenChange={setDialogOpen}>
      <DialogTrigger asChild>
        <Button className="w-full shrink-0 sm:w-auto" data-testid="matter-statute-add-trigger">
          <Plus className="h-4 w-4" aria-hidden /> Add reference
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add statute reference</DialogTitle>
          <DialogDescription>
            Pick the Act → Section, then how this matter relates to it.
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex min-w-0 flex-col gap-1 text-sm">
            <label htmlFor={`${fieldId}-act`} className="font-medium">
              Act
            </label>
            <Select
              value={statuteId}
              onValueChange={(value) => {
                setStatuteId(value);
                setSectionId("");
              }}
              disabled={!catalogReady}
            >
              <SelectTrigger
                id={`${fieldId}-act`}
                data-testid="matter-statute-act-select"
              >
                <SelectValue
                  placeholder={statutesQuery.isPaused
                    ? "Waiting for connection…"
                    : statutesQuery.isPending || statutesQuery.isFetching
                      ? "Loading verified Acts…"
                      : statutesQuery.isError
                        ? "Could not load verified Acts"
                        : selectableStatutes.length === 0
                          ? "No verified Acts available"
                          : "Select an Act…"}
                />
              </SelectTrigger>
              <SelectContent aria-label="Act">
                {allStatutes.length === 0 ? (
                  <SelectEmpty>No verified Acts available</SelectEmpty>
                ) : null}
                {[
                  { key: "attachable", label: null, items: selectableStatutes },
                  { key: "pending", label: PENDING_GROUP_LABEL, items: pendingStatutes },
                ].map((group) =>
                  group.items.length === 0 ? null : (
                    <SelectGroup
                      key={group.key}
                      data-testid={`matter-statute-act-group-${group.key}`}
                    >
                      {group.label ? (
                        <SelectLabel
                          className={selectableStatutes.length > 0 ? GROUP_DIVIDER : undefined}
                        >
                          {group.label}
                        </SelectLabel>
                      ) : null}
                      {group.key === "pending" ? (
                        <p
                          className="px-2 pb-1 text-xs text-[var(--color-mute)]"
                          data-testid="matter-statute-act-group-pending-reason"
                        >
                          Disabled on purpose: no provision of these Acts has verified
                          official text yet. They become selectable once it is verified.
                        </p>
                      ) : null}
                      {group.items.map((s) => (
                        <SelectItem
                          key={s.id}
                          value={s.id}
                          data-value={s.id}
                          disabled={s.section_count === 0}
                          aria-describedby={s.section_count === 0 ? pendingActsNoteId : undefined}
                        >
                          {s.short_name} — {s.long_name}
                          {s.legal_status === "repealed" ? " — repealed" : ""} ({s.section_count} verified of{" "}
                          {s.catalog_section_count ?? s.section_count} catalogued
                          {s.section_count === 0 ? "; not attachable until verified" : ""})
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ),
                )}
              </SelectContent>
            </Select>
            {catalogReady && selectedActRepealed ? (
              <p
                role="note"
                className="text-xs text-[var(--color-ink)]"
                data-testid="matter-statute-act-repealed-note"
              >
                {REPEALED_ACT_NOTE}
              </p>
            ) : null}
            {catalogReady ? (
              <span
                className="text-xs text-[var(--color-mute)]"
                data-testid="matter-statute-catalog-coverage"
              >
                {statutesQuery.data?.total_section_count ?? 0} verified of{" "}
                {statutesQuery.data?.total_catalog_section_count ?? 0}{" "}
                catalogued sections across {allStatutes.length} Acts.{" "}
                {selectableStatutes.length} attachable{" "}
                {selectableStatutes.length === 1 ? "Act is" : "Acts are"} listed first.
              </span>
            ) : null}
            {catalogReady && pendingStatutes.length > 0 ? (
              <p
                id={pendingActsNoteId}
                role="note"
                className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-3 py-2 text-xs text-[var(--color-ink-2)]"
                data-testid="matter-statute-pending-acts-note"
              >
                <span className="font-semibold text-[var(--color-ink)]">
                  Why some Acts are disabled.
                </span>{" "}
                {pendingActsExplanation(
                  pendingStatutes.map((statute) => statute.short_name),
                  allStatutes.length,
                )}
              </p>
            ) : null}
            {statutesQuery.isPaused ? (
              <span role="status" className="text-xs text-[var(--color-mute)]" data-testid="matter-statute-catalog-paused">
                The Act catalog is waiting for a connection. Reconnect to continue.
              </span>
            ) : statutesQuery.isError ? (
              <span
                className="text-xs text-[var(--color-danger-700)]"
                data-testid="matter-statute-catalog-error"
              >
                The verified statute catalog could not be loaded. Retry by
                reopening this dialog.
              </span>
            ) : catalogReady && selectableStatutes.length === 0 ? (
              <span
                className="text-xs text-[var(--color-warn-700)]"
                data-testid="matter-statute-no-selectable-acts"
              >
                No Acts currently have source-verified sections available to
                attach.
              </span>
            ) : null}
          </div>
          <div className="flex min-w-0 flex-col gap-1 text-sm">
            <label htmlFor={`${fieldId}-section`} className="font-medium">
              Section
            </label>
            <Select
              value={sectionsReady ? sectionId : ""}
              onValueChange={setSectionId}
              disabled={!statuteId || !sectionsReady}
            >
              <SelectTrigger
                id={`${fieldId}-section`}
                data-testid="matter-statute-section-select"
              >
                <SelectValue placeholder={sectionPlaceholder} />
              </SelectTrigger>
              <SelectContent aria-label="Section">
                {catalogSections.length === 0 ? (
                  <SelectEmpty>
                    {sectionPlaceholder}
                  </SelectEmpty>
                ) : null}
                {sectionGroups.map((group, index) =>
                  group.items.length === 0 ? null : (
                    <SelectGroup
                      key={group.key}
                      data-testid={`matter-statute-section-group-${group.key}`}
                    >
                      {group.label ? (
                        <SelectLabel
                          className={
                            sectionGroups.slice(0, index).some((prior) => prior.items.length > 0)
                              ? GROUP_DIVIDER
                              : undefined
                          }
                        >
                          {group.label}
                        </SelectLabel>
                      ) : null}
                      {group.items.map((sec) => (
                        <SelectItem
                          key={sec.id}
                          value={sec.id}
                          data-value={sec.id}
                          disabled={group.key !== "attachable"}
                          aria-describedby={
                            group.key !== "attachable" ? sectionCoverageId : undefined
                          }
                        >
                          {sec.section_number}
                          {sec.section_label ? ` — ${sec.section_label}` : ""}
                          {sec.legal_status === "repealed" && group.key === "attachable"
                            ? " (historical repealed-law edition)" : ""}
                          {group.key === "pending"
                            ? " — verification pending; not attachable"
                            : group.key === "withdrawn"
                              ? " — not attachable"
                              : ""}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ),
                )}
              </SelectContent>
            </Select>
            {statuteId && sectionsReady ? (
              <span
                id={sectionCoverageId}
                className="text-xs text-[var(--color-mute)]"
                data-testid="matter-statute-section-coverage"
              >
                {sectionsQuery.data?.verified_section_count ?? sections.length}{" "}
                verified of{" "}
                {sectionsQuery.data?.catalog_section_count ??
                  catalogSections.length}{" "}
                catalogued sections. Unverified provisions cannot be attached
                through the UI or API.
                {sectionGroups[1].items.length + sectionGroups[2].items.length > 0
                  ? " Disabled provisions are intentional: pending ones have no verified official text yet and become attachable once verified; omitted, repealed-by-omission or withheld ones (such as unreconciled tables) are never attachable."
                  : ""}
              </span>
            ) : null}
            {statuteId && sectionsQuery.isPaused ? (
              <span role="status" className="text-xs text-[var(--color-mute)]" data-testid="matter-statute-sections-paused">
                Sections are waiting for a connection. Reconnect to continue.
              </span>
            ) : sectionsQuery.isError ? (
              <div className="flex min-w-0 flex-col items-start gap-2">
                <span
                  role="alert"
                  className="text-xs text-[var(--color-danger-700)]"
                  data-testid="matter-statute-sections-error"
                >
                  Verified sections could not be loaded for this Act. Use Retry
                  sections to try again.
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={sectionsQuery.fetchStatus !== "idle"}
                  onClick={() => {
                    setSectionId("");
                    void sectionsQuery.refetch({ cancelRefetch: false });
                  }}
                >
                  <RefreshCw className="h-4 w-4" aria-hidden /> Retry sections
                </Button>
              </div>
            ) : null}
          </div>
          <div className="flex min-w-0 flex-col gap-1 text-sm">
            <label htmlFor={`${fieldId}-relevance`} className="font-medium">
              Relevance
            </label>
            <Select
              value={relevance}
              onValueChange={(value) => setRelevance(value as Relevance)}
            >
              <SelectTrigger
                id={`${fieldId}-relevance`}
                data-testid="matter-statute-relevance-select"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent aria-label="Relevance">
                <SelectItem value="cited">Cited (we rely on it)</SelectItem>
                <SelectItem value="opposing">
                  Opposing (other side relies on it)
                </SelectItem>
                <SelectItem value="context">
                  Context (in scope but not load-bearing)
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setDialogOpen(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => addMutation.mutate()}
            disabled={!canAttach || addMutation.isPending}
            data-testid="matter-statute-add-submit"
          >
            {addMutation.isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Adding…
              </>
            ) : (
              "Attach reference"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
