"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, Check, ChevronDown } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { MatterLifecycleDialog } from "@/components/matters/MatterLifecycleDialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/DropdownMenu";
import { apiErrorMessage } from "@/lib/api/config";
import { updateMatter } from "@/lib/api/endpoints";
import type { Matter } from "@/lib/api/schemas";
import { useCapability } from "@/lib/capabilities";

const EDITABLE_STATUSES = [
  { value: "intake", label: "Intake" },
  { value: "active", label: "Active" },
  { value: "on_hold", label: "On hold" },
] as const;

type EditableStatus = (typeof EDITABLE_STATUSES)[number]["value"];

/**
 * The matter's own menu, in its header on every matter page. It holds status
 * changes (Intake / Active / On hold for editors) and lifecycle actions that
 * are rare and hard to undo (Dispose matter / Reopen matter for archivers),
 * keeping them off every row in the Matters list (R6).
 *
 * A person who may take none of the available actions is shown no menu.
 */
export function MatterActionsMenu({
  matter,
}: {
  matter: Pick<Matter, "id" | "matter_code" | "status" | "updated_at">;
}) {
  const canEdit = useCapability("matters:edit");
  const canArchive = useCapability("matters:archive");
  const queryClient = useQueryClient();
  const [lifecycleOpen, setLifecycleOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const isReopen = matter.status === "disposed";
  const showStatusActions = canEdit && !isReopen;
  const showLifecycleAction = canArchive;

  const statusMutation = useMutation({
    mutationFn: (nextStatus: EditableStatus) => {
      if (!matter.updated_at) {
        throw new Error("Reload the page to change this matter's status.");
      }
      return updateMatter({
        matterId: matter.id,
        status: nextStatus,
        expected_updated_at: matter.updated_at,
      });
    },
    onSuccess: async (updated) => {
      await queryClient.invalidateQueries({ queryKey: ["matters"] });
      const label =
        EDITABLE_STATUSES.find((item) => item.value === updated.status)?.label ??
        updated.status;
      toast.success(`Status updated to ${label}.`);
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not update matter status."));
    },
  });

  if (!showStatusActions && !showLifecycleAction) return null;

  return (
    <>
      {/* Not modal: the page behind a short menu stays as it is. */}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger
          ref={triggerRef}
          data-testid="matter-menu"
          className="inline-flex h-9 items-center justify-center gap-2 self-start rounded-[var(--radius-md)] border border-[var(--color-line)] bg-white px-3 text-sm font-medium text-[var(--color-ink-2)] hover:border-[var(--color-ink-3)] hover:text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] md:self-end"
        >
          Matter actions <ChevronDown className="h-4 w-4" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          {showStatusActions ? (
            <>
              <DropdownMenuLabel className="text-xs font-semibold text-[var(--color-mute)]">
                Set status
              </DropdownMenuLabel>
              {EDITABLE_STATUSES.map((option) => {
                const isCurrent = matter.status === option.value;
                return (
                  <DropdownMenuItem
                    key={option.value}
                    disabled={
                      isCurrent || !matter.updated_at || statusMutation.isPending
                    }
                    onSelect={() => {
                      if (!isCurrent) statusMutation.mutate(option.value);
                    }}
                    data-testid={`matter-menu-status-${option.value}`}
                  >
                    <Check
                      className={`h-4 w-4 ${isCurrent ? "opacity-100" : "opacity-0"}`}
                      aria-hidden
                    />
                    {option.label}
                  </DropdownMenuItem>
                );
              })}
              {showLifecycleAction ? <DropdownMenuSeparator /> : null}
            </>
          ) : null}
          {showLifecycleAction ? (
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
          ) : null}
          {matter.updated_at ? null : (
            <DropdownMenuLabel className="normal-case tracking-normal text-[var(--color-mute)]">
              Reload the page to change this matter&apos;s status.
            </DropdownMenuLabel>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {showLifecycleAction ? (
        <MatterLifecycleDialog
          matter={matter}
          open={lifecycleOpen}
          onOpenChange={setLifecycleOpen}
          returnFocusTo={triggerRef}
          onChanged={async () => {
            await queryClient.invalidateQueries({ queryKey: ["matters"] });
          }}
        />
      ) : null}
    </>
  );
}
