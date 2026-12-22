"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { BookmarkPlus, FilePenLine, Loader2, MessageSquare } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { apiRequest } from "@/lib/api/client";
import { apiErrorMessage } from "@/lib/api/config";
import { createDraft } from "@/lib/api/endpoints-drafting";
import { listMatters } from "@/lib/api/endpoints-matters";
import type { DraftType } from "@/lib/api/schemas-drafting";
import { cn } from "@/lib/cn";
import { internalAppHref } from "@/lib/safe-href";
import { useDebouncedValue } from "@/lib/use-url-query-state";

export type LegalHandoffBarProps = {
  /** Concise title for saved note header or new pleading draft. */
  title: string;
  /** Synthesized markdown/text body saved into a Matter note or passed as drafting facts. */
  summaryBody: string;
  /** Pre-selected Matter ID when already inside a Matter-scoped workspace. */
  fixedMatterId?: string | null;
  /** Default draft type when opening in Matter Drafting Studio. */
  defaultDraftType?: DraftType;
  /** Prompt prefilled when continuing in Ask Workspace. */
  assistantPrompt?: string;
  /** Optional custom Save-to-Matter mutation (for example `saveResearchAnswerToMatter`). */
  onSaveToMatterOverride?: (matterId: string) => Promise<unknown>;
  className?: string;
  testId?: string;
};

/**
 * Standard 3-action legal handoff bar (`Save to matter`, `Open in drafting`,
 * `Ask Workspace`) across analytical, citation, statute, and workflow surfaces.
 *
 * Designed with zero `max-w-*` or `m[tby]-*` classes and zero dependency on
 * `useRouter()` or `@/lib/api/endpoints` so it renders safely inside
 * `ResearchAnswerView` and partial-mock unit test harnesses.
 */
export function LegalHandoffBar({
  title,
  summaryBody,
  fixedMatterId,
  defaultDraftType = "memo",
  assistantPrompt,
  onSaveToMatterOverride,
  className,
  testId = "legal-handoff-bar",
}: LegalHandoffBarProps) {
  const pickerId = useId();
  const [pendingAction, setPendingAction] = useState<"save" | "draft" | null>(null);
  const [chosenMatterId, setChosenMatterId] = useState<string>(fixedMatterId ?? "");
  const [matterSearch, setMatterSearch] = useState("");
  const debouncedSearch = useDebouncedValue(matterSearch.trim(), 250);
  const [savedMatterHref, setSavedMatterHref] = useState<string | null>(null);
  const [createdDraftHref, setCreatedDraftHref] = useState<string | null>(null);

  const effectiveMatterId = (fixedMatterId ?? chosenMatterId).trim();
  const needsMatterSelection = !fixedMatterId && pendingAction !== null;

  const mattersQuery = useQuery({
    queryKey: ["handoff-matters", debouncedSearch],
    queryFn: ({ signal }) =>
      listMatters(
        {
          limit: 50,
          q: debouncedSearch || undefined,
          exclude_status: "disposed",
        },
        { signal },
      ),
    enabled: needsMatterSelection,
    staleTime: 30_000,
  });

  const saveNoteMutation = useMutation({
    mutationFn: async (matterId: string) => {
      if (onSaveToMatterOverride) {
        await onSaveToMatterOverride(matterId);
        return matterId;
      }
      const noteText = `${title.trim()}\n\n${summaryBody.trim()}`.slice(0, 10_000);
      await apiRequest(`/api/matters/${encodeURIComponent(matterId)}/notes`, {
        method: "POST",
        body: { body: noteText },
      });
      return matterId;
    },
    onSuccess: (matterId) => {
      const nextHref = internalAppHref(`/app/matters/${encodeURIComponent(matterId)}`);
      setSavedMatterHref(nextHref);
      setPendingAction(null);
      toast.success("Saved to matter workspace.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not save to matter."));
    },
  });

  const createDraftMutation = useMutation({
    mutationFn: async (matterId: string) => {
      const draftTitle = title.trim().slice(0, 200) || "Research-backed draft";
      // Preserve Markdown headings, bold, backticks, bullets, and legal citations;
      // gently strip disallowed ASCII control characters only.
      const sanitizedResearchNotes = summaryBody
        .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "")
        .trim()
        .slice(0, 8_000);
      const created = await createDraft({
        matterId,
        title: draftTitle,
        draftType: defaultDraftType,
        facts: {
          research_notes: sanitizedResearchNotes,
          source_title: draftTitle,
        },
      });
      return { matterId, draftId: created.id };
    },
    onSuccess: ({ matterId, draftId }) => {
      const nextHref = internalAppHref(
        `/app/matters/${encodeURIComponent(matterId)}/drafts/${encodeURIComponent(draftId)}`,
      );
      setCreatedDraftHref(nextHref);
      setPendingAction(null);
      toast.success("Draft created in Matter Drafting Studio.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not create matter draft."));
    },
  });

  const promptText = (assistantPrompt ?? `${title}: ${summaryBody}`).trim().slice(0, 600);
  const assistantQuery = new URLSearchParams();
  if (promptText) assistantQuery.set("q", promptText);
  if (effectiveMatterId) assistantQuery.set("matterId", effectiveMatterId);
  const assistantHref =
    internalAppHref(
      assistantQuery.toString()
        ? `/app/assistant?${assistantQuery.toString()}`
        : "/app/assistant",
    ) ?? "/app/assistant";

  const busy = saveNoteMutation.isPending || createDraftMutation.isPending;

  function triggerAction(kind: "save" | "draft") {
    if (fixedMatterId) {
      if (kind === "save") saveNoteMutation.mutate(fixedMatterId);
      else createDraftMutation.mutate(fixedMatterId);
      return;
    }
    setPendingAction((current) => (current === kind ? null : kind));
  }

  function confirmMatterAction() {
    if (!effectiveMatterId || !pendingAction) return;
    if (pendingAction === "save") {
      saveNoteMutation.mutate(effectiveMatterId);
    } else {
      createDraftMutation.mutate(effectiveMatterId);
    }
  }

  const matterOptions = mattersQuery.data?.matters ?? [];

  return (
    <div
      data-testid={testId}
      className={cn(
        "flex flex-col gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3",
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-[var(--color-mute)]">
          Carry findings forward
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => triggerAction("save")}
            data-testid={`${testId}-save-to-matter`}
          >
            {saveNoteMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <BookmarkPlus className="h-3.5 w-3.5" aria-hidden />
            )}
            Save to matter
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => triggerAction("draft")}
            data-testid={`${testId}-open-in-drafting`}
          >
            {createDraftMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <FilePenLine className="h-3.5 w-3.5" aria-hidden />
            )}
            Open in drafting
          </Button>
          <Button
            size="sm"
            variant="outline"
            href={assistantHref}
            data-testid={`${testId}-ask-workspace`}
          >
            <MessageSquare className="h-3.5 w-3.5" aria-hidden />
            Ask Workspace
          </Button>
        </div>
      </div>

      {needsMatterSelection ? (
        <div
          data-testid={`${testId}-matter-picker-panel`}
          className="flex flex-col gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] p-3"
        >
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${pickerId}-search`}>Filter matters</Label>
              <Input
                id={`${pickerId}-search`}
                value={matterSearch}
                onChange={(e) => setMatterSearch(e.target.value)}
                placeholder="Search matter code, title, or client…"
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${pickerId}-select`}>Target matter</Label>
              <select
                id={`${pickerId}-select`}
                data-testid={`${testId}-matter-select`}
                value={chosenMatterId}
                onChange={(e) => setChosenMatterId(e.target.value)}
                className="flex h-10 w-full rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-3 py-2 text-sm text-[var(--color-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
              >
                <option value="">
                  {mattersQuery.isPending
                    ? "Loading matters…"
                    : matterOptions.length === 0
                      ? "No matching active matters"
                      : "Select a matter…"}
                </option>
                {matterOptions.map((matter) => (
                  <option key={matter.id} value={matter.id}>
                    {matter.matter_code} — {matter.title}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setPendingAction(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!effectiveMatterId || busy}
              onClick={confirmMatterAction}
              data-testid={`${testId}-confirm-action`}
            >
              {pendingAction === "save" ? "Confirm save to matter" : "Create matter draft"}
            </Button>
          </div>
        </div>
      ) : null}

      {savedMatterHref || createdDraftHref ? (
        <div className="flex flex-wrap items-center gap-3 text-xs">
          {savedMatterHref ? (
            <Link
              href={savedMatterHref}
              data-testid={`${testId}-saved-matter-link`}
              className="font-semibold text-[var(--color-brand-700)] underline-offset-2 hover:underline"
            >
              Open matter workspace →
            </Link>
          ) : null}
          {createdDraftHref ? (
            <Link
              href={createdDraftHref}
              data-testid={`${testId}-created-draft-link`}
              className="font-semibold text-[var(--color-brand-700)] underline-offset-2 hover:underline"
            >
              Open created draft in Drafting Studio →
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
