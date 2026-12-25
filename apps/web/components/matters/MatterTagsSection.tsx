"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus, Tags, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Tooltip } from "@/components/ui/Tooltip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { apiErrorMessage } from "@/lib/api/config";
import {
  assignMatterTag,
  createMatterTag,
  listMatterTags,
  removeMatterTag,
} from "@/lib/api/endpoints";
import { useCapability } from "@/lib/capabilities";
import { meaningfulTextError } from "@/lib/field-validation";

// services/matter_operational_guard.py: tag writes on any other lifecycle
// state answer 409, so the controls are not offered there.
const OPERATIONAL_STATUSES = new Set(["intake", "active", "on_hold"]);

type MatterTagChip = { id: string; name: string; slug: string };

/** The tag was created, then attaching it to this Matter failed. */
class TagCreatedNotAttachedError extends Error {
  constructor(
    readonly tagName: string,
    readonly reason: string,
  ) {
    super(reason);
  }
}

/** Why the signed-in user cannot change this Matter's tags, or null. */
export function matterTagsBlockedReason(canEdit: boolean, matterStatus: string): string | null {
  if (!canEdit) return "Your role can view tags but cannot add or remove them.";
  if (!OPERATIONAL_STATUSES.has(matterStatus)) {
    return "This matter is disposed, so its tags can no longer change.";
  }
  return null;
}

type MatterTagsSectionProps = {
  matter: { id: string; status: string; tags?: MatterTagChip[] };
  /** BUG-010: false renders read-only tag pills on Matter Overview; true renders tag management inside Edit Matter. */
  editable?: boolean;
};

export function MatterTagsSection({ matter, editable = true }: MatterTagsSectionProps) {
  const queryClient = useQueryClient();
  const canEdit = useCapability("matters:edit");
  // Creating a tag adds to the firm-wide list, which only owners and admins
  // curate (POST /api/matter-tags/ requires matter_access:manage).
  const canCreate = useCapability("matter_access:manage");
  const blockedReason = matterTagsBlockedReason(canEdit, matter.status);
  const assigned = matter.tags ?? [];
  const assignedIds = new Set(assigned.map((tag) => tag.id));
  const catalog = useQuery({
    queryKey: ["matter-tags"],
    queryFn: listMatterTags,
    enabled: editable && !blockedReason,
    staleTime: 5 * 60_000,
  });
  const available = (catalog.data?.tags ?? []).filter((tag) => !assignedIds.has(tag.id));
  const [pickerValue, setPickerValue] = useState("");
  const [newName, setNewName] = useState("");
  const [newNameError, setNewNameError] = useState<string | null>(null);

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["matters"] }),
      queryClient.invalidateQueries({ queryKey: ["matter-tags"] }),
    ]);
  };

  const assignMutation = useMutation({
    mutationFn: (tagId: string) => assignMatterTag({ matterId: matter.id, tagId }),
    onSuccess: async () => {
      setPickerValue("");
      await refresh();
    },
    onError: (err) => {
      setPickerValue("");
      toast.error(apiErrorMessage(err, "Could not add the tag."));
    },
  });
  const removeMutation = useMutation({
    mutationFn: (tagId: string) => removeMatterTag({ matterId: matter.id, tagId }),
    onSuccess: refresh,
    onError: (err) => toast.error(apiErrorMessage(err, "Could not remove the tag.")),
  });
  const createMutation = useMutation({
    mutationFn: async (name: string) => {
      const tag = await createMatterTag({ name });
      try {
        await assignMatterTag({ matterId: matter.id, tagId: tag.id });
      } catch (err) {
        throw new TagCreatedNotAttachedError(tag.name, apiErrorMessage(err, "Request failed."));
      }
      return tag;
    },
    onSuccess: async (tag) => {
      setNewName("");
      setNewNameError(null);
      toast.success(`Tag “${tag.name}” created and added to this matter.`);
      await refresh();
    },
    onError: async (err) => {
      if (err instanceof TagCreatedNotAttachedError) {
        // The tag exists now: offer it in the picker instead of a retry that
        // would answer "already exists".
        setNewName("");
        setNewNameError(null);
        toast.error(`Tag “${err.tagName}” was created but not added to this matter: ${err.reason}`);
        await refresh();
        return;
      }
      toast.error(apiErrorMessage(err, "Could not create the tag."));
    },
  });

  const trimmedName = newName.trim();
  const busy = assignMutation.isPending || removeMutation.isPending || createMutation.isPending;

  return (
    <section
      className="flex flex-col gap-3 border-t border-[var(--color-line)] pt-4"
      aria-labelledby="matter-tags-heading"
      data-testid="matter-tags-section"
    >
      <div className="flex items-center gap-2">
        <Tags className="h-4 w-4 text-[var(--color-mute)]" aria-hidden />
        <h3 id="matter-tags-heading" className="text-sm font-semibold text-[var(--color-ink)]">
          Tags
        </h3>
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--color-mute)]" aria-hidden /> : null}
      </div>

      {assigned.length > 0 ? (
        <ul className="flex flex-wrap gap-2" aria-label="Tags on this matter">
          {assigned.map((tag) => (
            <li
              key={tag.id}
              className="inline-flex items-center gap-1 rounded-full border border-[var(--color-line)] bg-[var(--color-bg-2)] py-0.5 pl-2.5 pr-2 text-xs font-medium text-[var(--color-ink-2)]"
              data-testid="matter-tag-chip"
            >
              {tag.name}
              {!editable || blockedReason ? null : (
                <Tooltip label={`Remove tag ${tag.name}`}>
                  <button
                    type="button"
                    className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[var(--color-mute)] hover:bg-[var(--color-line)] hover:text-[var(--color-ink)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-brand-600)] disabled:text-[var(--color-disabled-text)]"
                    disabled={busy}
                    onClick={() => removeMutation.mutate(tag.id)}
                  >
                    <X className="h-3 w-3" aria-hidden />
                  </button>
                </Tooltip>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-[var(--color-mute)]">No tags on this matter.</p>
      )}

      {!editable ? null : blockedReason ? (
        <p className="text-xs text-[var(--color-mute)]" data-testid="matter-tags-blocked">
          {blockedReason}
        </p>
      ) : (
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <div className="flex min-w-0 flex-col gap-1.5 sm:w-60">
            <Label htmlFor="matter-tag-picker">Add an existing tag</Label>
            {catalog.isError ? (
              <p className="text-xs text-[var(--color-danger-500)]" role="alert">
                Could not load your firm&apos;s tags.{" "}
                <button type="button" className="underline" onClick={() => catalog.refetch()}>
                  Try again
                </button>
              </p>
            ) : (
              <Select
                value={pickerValue}
                onValueChange={(value) => {
                  setPickerValue(value);
                  assignMutation.mutate(value);
                }}
                disabled={busy || catalog.isPending || available.length === 0}
              >
                <SelectTrigger id="matter-tag-picker" aria-label="Add an existing tag">
                  <SelectValue
                    placeholder={
                      catalog.isPending
                        ? "Loading tags…"
                        : available.length === 0
                          ? "No other tags yet"
                          : "Choose a tag"
                    }
                  />
                </SelectTrigger>
                <SelectContent className="max-h-[13.5rem] overflow-y-auto overscroll-contain scrollbar-none bg-white">
                  {available.map((tag) => (
                    <SelectItem key={tag.id} value={tag.id}>
                      {tag.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          {canCreate ? (
            <div className="flex min-w-0 flex-col gap-1.5 sm:flex-row sm:items-end sm:gap-2">
              <div className="flex min-w-0 flex-col gap-1.5 sm:w-56">
                <Label htmlFor="matter-tag-new">New tag</Label>
                <Input
                  id="matter-tag-new"
                  value={newName}
                  maxLength={120}
                  placeholder="e.g. Consumer, Arbitration"
                  aria-invalid={Boolean(newNameError) || undefined}
                  aria-describedby={newNameError ? "matter-tag-new-error" : undefined}
                  onChange={(event) => {
                    setNewName(event.target.value);
                    if (newNameError) setNewNameError(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      const err = meaningfulTextError(trimmedName, "Tag name", {
                        required: true,
                        minLength: 2,
                        maxLength: 120,
                      });
                      setNewNameError(err);
                      if (!err) createMutation.mutate(trimmedName);
                    }
                  }}
                />
                {newNameError ? (
                  <p id="matter-tag-new-error" role="alert" className="text-xs text-[var(--color-danger-500)]">
                    {newNameError}
                  </p>
                ) : null}
              </div>
              <Button
                type="button"
                variant="outline"
                disabled={busy || trimmedName.length < 2}
                onClick={() => {
                  const err = meaningfulTextError(trimmedName, "Tag name", {
                    required: true,
                    minLength: 2,
                    maxLength: 120,
                  });
                  setNewNameError(err);
                  if (!err) createMutation.mutate(trimmedName);
                }}
              >
                <Plus className="h-4 w-4" aria-hidden /> Create and add
              </Button>
            </div>
          ) : (
            <p className="max-w-sm text-xs text-[var(--color-mute)]">
              Owners and admins create new tags; ask one to add the tag you need.
              New tags and tags used on matters you can see are listed here.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
