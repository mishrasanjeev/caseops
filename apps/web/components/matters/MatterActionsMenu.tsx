"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, ChevronDown } from "lucide-react";
import { useRef, useState } from "react";

import { MatterLifecycleDialog } from "@/components/matters/MatterLifecycleDialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/DropdownMenu";
import type { Matter } from "@/lib/api/schemas";
import { useCapability } from "@/lib/capabilities";

/**
 * The matter's own menu, in its header on every matter page. It holds the
 * actions on the matter as a whole that are rare and hard to undo, so they
 * are one deliberate step away and not beside the everyday buttons: today
 * that is Dispose matter, or Reopen matter once it is disposed.
 *
 * A person who may do none of them is shown no menu.
 */
export function MatterActionsMenu({
  matter,
}: {
  matter: Pick<Matter, "id" | "matter_code" | "status" | "updated_at">;
}) {
  const canArchive = useCapability("matters:archive");
  const queryClient = useQueryClient();
  const [lifecycleOpen, setLifecycleOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  if (!canArchive) return null;
  const isReopen = matter.status === "disposed";

  return (
    <>
      {/* Not modal: the page behind a one-item menu stays as it is. */}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger
          ref={triggerRef}
          data-testid="matter-menu"
          className="inline-flex h-9 items-center justify-center gap-2 self-start rounded-[var(--radius-md)] border border-[var(--color-line)] bg-white px-3 text-sm font-medium text-[var(--color-ink-2)] hover:border-[var(--color-ink-3)] hover:text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] md:self-end"
        >
          Matter actions <ChevronDown className="h-4 w-4" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem
            disabled={!matter.updated_at}
            onSelect={() => setLifecycleOpen(true)}
            data-testid={isReopen ? "matter-reopen-trigger" : "matter-dispose-trigger"}
          >
            {isReopen ? (
              <ArchiveRestore className="h-4 w-4" aria-hidden />
            ) : (
              <Archive className="h-4 w-4" aria-hidden />
            )}
            {isReopen ? "Reopen matter" : "Dispose matter"}
          </DropdownMenuItem>
          {matter.updated_at ? null : (
            <DropdownMenuLabel className="normal-case tracking-normal text-[var(--color-mute)]">
              Reload the page to change this matter&apos;s status.
            </DropdownMenuLabel>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <MatterLifecycleDialog
        matter={matter}
        open={lifecycleOpen}
        onOpenChange={setLifecycleOpen}
        returnFocusTo={triggerRef}
        onChanged={async () => {
          await queryClient.invalidateQueries({ queryKey: ["matters", matter.id, "workspace"] });
          await queryClient.invalidateQueries({ queryKey: ["matters"] });
        }}
      />
    </>
  );
}
