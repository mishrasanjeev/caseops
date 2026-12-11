"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Settings2, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/Dialog";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/Input";
import { apiErrorMessage } from "@/lib/api/config";
import { createMatterTag, deleteMatterTag, renameMatterTag } from "@/lib/api/endpoints";

type TagOption = { id: string; name: string; slug: string };

/**
 * Rename or delete the firm's Matter tags (owners and admins:
 * PATCH/DELETE /api/matter-tags/{id} require matter_access:manage).
 */
export function ManageTagsDialog({ tags }: { tags: TagOption[] }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [newName, setNewName] = useState("");

  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["matter-tags"] }),
      queryClient.invalidateQueries({ queryKey: ["matters"] }),
    ]);
  };
  const renameMutation = useMutation({
    mutationFn: (input: { tagId: string; name: string }) => renameMatterTag(input),
    onSuccess: async () => {
      setEditingId(null);
      toast.success("Tag renamed.");
      await refresh();
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not rename the tag.")),
  });
  const deleteMutation = useMutation({
    mutationFn: (tagId: string) => deleteMatterTag(tagId),
    onSuccess: async () => {
      setConfirmDeleteId(null);
      toast.success("Tag deleted.");
      await refresh();
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not delete the tag.")),
  });
  const createMutation = useMutation({
    mutationFn: (name: string) => createMatterTag({ name }),
    onSuccess: async (tag) => {
      setNewName("");
      toast.success(`Tag “${tag.name}” created. Members can now add it to matters.`);
      await refresh();
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Could not create the tag.")),
  });
  const busy = renameMutation.isPending || deleteMutation.isPending || createMutation.isPending;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setEditingId(null);
          setConfirmDeleteId(null);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant="ghost" size="sm" data-testid="manage-tags-open">
          <Settings2 className="h-4 w-4" aria-hidden /> Manage tags
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Manage tags</DialogTitle>
          <DialogDescription>
            Create, rename or delete your firm&apos;s matter tags. Add tags to a matter
            from its overview, under Tags.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const name = newName.trim();
            if (name.length >= 2) createMutation.mutate(name);
          }}
        >
          <Input
            aria-label="New tag name"
            className="min-w-0 flex-1"
            value={newName}
            maxLength={120}
            placeholder="e.g. Consumer, Arbitration"
            onChange={(event) => setNewName(event.target.value)}
          />
          <Button type="submit" size="sm" variant="outline" disabled={busy || newName.trim().length < 2}>
            <Plus className="h-4 w-4" aria-hidden /> Create tag
          </Button>
        </form>
        {tags.length === 0 ? (
          <p className="text-sm text-[var(--color-mute)]">No tags yet.</p>
        ) : (
          <ul className="flex max-h-96 flex-col divide-y divide-[var(--color-line)] overflow-y-auto" aria-label="Firm tags">
            {tags.map((tag) => (
              <li key={tag.id} className="flex flex-wrap items-center gap-2 py-2">
                {editingId === tag.id ? (
                  <form
                    className="flex min-w-0 flex-1 flex-wrap items-center gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const name = draftName.trim();
                      if (name.length >= 2 && name !== tag.name) {
                        renameMutation.mutate({ tagId: tag.id, name });
                      }
                    }}
                  >
                    <Input
                      aria-label={`New name for ${tag.name}`}
                      className="min-w-0 flex-1"
                      value={draftName}
                      maxLength={120}
                      onChange={(event) => setDraftName(event.target.value)}
                      autoFocus
                    />
                    <Button
                      type="submit"
                      size="sm"
                      disabled={busy || draftName.trim().length < 2 || draftName.trim() === tag.name}
                    >
                      Save
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setEditingId(null)}>
                      Cancel
                    </Button>
                  </form>
                ) : confirmDeleteId === tag.id ? (
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2" role="alert">
                    <span className="min-w-0 flex-1 text-sm text-[var(--color-ink)]">
                      Delete “{tag.name}”? It is removed from every matter that has it.
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => deleteMutation.mutate(tag.id)}
                    >
                      Delete tag
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmDeleteId(null)}>
                      Keep
                    </Button>
                  </div>
                ) : (
                  <>
                    <span className="min-w-0 flex-1 break-words text-sm text-[var(--color-ink)]">{tag.name}</span>
                    <IconButton
                      type="button"
                      size="sm"
                      variant="ghost"
                      label={`Rename ${tag.name}`}
                      disabled={busy}
                      onClick={() => {
                        setConfirmDeleteId(null);
                        setEditingId(tag.id);
                        setDraftName(tag.name);
                      }}
                    >
                      <Pencil className="h-4 w-4" aria-hidden />
                    </IconButton>
                    <IconButton
                      type="button"
                      size="sm"
                      variant="ghost"
                      label={`Delete ${tag.name}`}
                      disabled={busy}
                      onClick={() => {
                        setEditingId(null);
                        setConfirmDeleteId(tag.id);
                      }}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </IconButton>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
