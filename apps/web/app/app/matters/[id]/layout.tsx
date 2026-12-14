"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useParams } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";

import { MatterCockpitNav } from "@/components/app/MatterCockpitNav";
import { MatterHeader } from "@/components/app/MatterHeader";
import { Button } from "@/components/ui/Button";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { isApiErrorShape } from "@/lib/api/config";
import { recordMatterOpened } from "@/lib/api/endpoints-matters";
import type { Matter, MatterDashboardSummary } from "@/lib/api/schemas";
import { useMatterWorkspace } from "@/lib/use-matter-workspace";

export default function MatterCockpitLayout({ children }: { children: ReactNode }) {
  const params = useParams<{ id: string }>();
  const matterId = params.id;
  const queryClient = useQueryClient();
  const recordedMatterIdRef = useRef<string | null>(null);
  const { data, isPending, isError, error, refetch } = useMatterWorkspace(matterId);
  const loadedMatter = data?.matter;

  useEffect(() => {
    if (!loadedMatter?.id) return;
    if (recordedMatterIdRef.current === loadedMatter.id) return;
    recordedMatterIdRef.current = loadedMatter.id;

    queryClient.setQueryData<MatterDashboardSummary>(
      ["matters", "dashboard-summary"],
      (prev) => {
        if (!prev) return prev;
        const existing =
          prev.recent_matters.find((m) => m.id === loadedMatter.id) ??
          prev.upcoming_hearings.find((m) => m.id === loadedMatter.id);
        const promoted = {
          ...(existing ?? {}),
          created_at: existing?.created_at ?? loadedMatter.updated_at,
          ...loadedMatter,
        } as Matter;
        const limit = prev.recent_matters_limit || 5;
        const nextRecent = [
          promoted,
          ...prev.recent_matters.filter((m) => m.id !== loadedMatter.id),
        ].slice(0, limit);
        return { ...prev, recent_matters: nextRecent };
      },
    );

    void recordMatterOpened(loadedMatter.id).finally(() => {
      void queryClient.invalidateQueries({
        queryKey: ["matters", "dashboard-summary"],
      });
    });
  }, [loadedMatter, queryClient]);

  if (isPending) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center text-sm text-[var(--color-mute)]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> Loading matter…
      </div>
    );
  }
  if (isError || !data) {
    // 404 = no such matter / not authorized; retrying won't help, so we
    // offer the "back to portfolio" out instead of a retry button.
    const notFound = isApiErrorShape(error) && error.status === 404;
    return (
      <QueryErrorState
        title={notFound ? "Matter not found" : "Could not load this matter"}
        error={
          notFound
            ? new Error("The matter may no longer exist, or you don't have access to it.")
            : error
        }
        onRetry={notFound ? undefined : refetch}
        secondaryAction={
          <Button href="/app/matters" variant={notFound ? "primary" : "outline"}>
            Back to matter portfolio
          </Button>
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <MatterHeader matter={data.matter} />
      <MatterCockpitNav matterId={matterId} />
      <div>{children}</div>
    </div>
  );
}
