"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus, Share2, Trash2, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/Dialog";
import { Label } from "@/components/ui/Label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { apiErrorMessage } from "@/lib/api/config";
import { assignMatterTeam, listTeams, type Team } from "@/lib/api/endpoints";
import {
  bulkAssignTeamMatters,
  listMatterSharedTeams,
  removeTeamMatterAccess,
  TEAM_ACCESS_LEVEL_LABELS,
  updateTeamMatterAccess,
  type MatterSharedTeamGrant,
  type TeamAccessLevel,
} from "@/lib/api/teams-workflow";
import { useCapability } from "@/lib/capabilities";
import { codeLabel } from "@/lib/display-labels";

const NONE_VALUE = "__none__";

const ACCESS_LEVEL_OPTIONS: Array<{ value: TeamAccessLevel; label: string }> = [
  { value: "view", label: "View" },
  { value: "edit", label: "Edit" },
  { value: "manage", label: "Manage" },
];

function patchWorkspaceTeamCache(
  previous: unknown,
  teamId: string | null,
  updatedAt?: string,
): unknown {
  if (!previous || typeof previous !== "object") return previous;
  const record = previous as Record<string, unknown>;
  if (record.matter && typeof record.matter === "object") {
    const matterObj = record.matter as Record<string, unknown>;
    return {
      ...record,
      matter: {
        ...matterObj,
        team_id: teamId,
        ...(updatedAt ? { updated_at: updatedAt } : {}),
      },
    };
  }
  if ("team_id" in record) {
    return {
      ...record,
      team_id: teamId,
      ...(updatedAt ? { updated_at: updatedAt } : {}),
    };
  }
  return previous;
}

export function MatterTeamPicker({
  matterId,
  currentTeamId,
  expectedUpdatedAt,
  disabled = false,
}: {
  matterId: string;
  currentTeamId: string | null | undefined;
  expectedUpdatedAt: string;
  disabled?: boolean;
}) {
  const canManage = useCapability("matters:edit");
  const canManageTeams = useCapability("teams:manage");
  const queryClient = useQueryClient();
  const [optimisticTeamId, setOptimisticTeamId] = useState<string | null | undefined>(
    undefined,
  );
  const [latestUpdatedAt, setLatestUpdatedAt] = useState(expectedUpdatedAt);

  useEffect(() => {
    setOptimisticTeamId(undefined);
  }, [currentTeamId, matterId]);

  useEffect(() => {
    setLatestUpdatedAt(expectedUpdatedAt);
  }, [expectedUpdatedAt, matterId]);

  const { data } = useQuery({
    queryKey: ["teams", "list"],
    queryFn: ({ signal }) => listTeams({ signal }),
    enabled: canManage,
    staleTime: 5 * 60_000,
  });

  const mutation = useMutation({
    mutationFn: (teamId: string | null) =>
      assignMatterTeam({
        matterId,
        teamId,
        expectedUpdatedAt: latestUpdatedAt,
      }),
    onMutate: async (nextTeamId) => {
      const workspaceKey = ["matters", matterId, "workspace"] as const;
      const previousTeamId =
        optimisticTeamId !== undefined ? optimisticTeamId : (currentTeamId ?? null);
      const previousWorkspace = queryClient.getQueryData(workspaceKey);
      setOptimisticTeamId(nextTeamId);
      queryClient.setQueryData(workspaceKey, (prev: unknown) =>
        patchWorkspaceTeamCache(prev, nextTeamId),
      );
      return { previousTeamId, previousWorkspace };
    },
    onSuccess: (updated, selectedTeamId) => {
      const confirmedTeamId =
        updated && "team_id" in updated
          ? (updated.team_id ?? null)
          : selectedTeamId;
      const confirmedUpdatedAt =
        updated && typeof updated.updated_at === "string"
          ? updated.updated_at
          : undefined;
      setOptimisticTeamId(confirmedTeamId);
      if (confirmedUpdatedAt) {
        setLatestUpdatedAt(confirmedUpdatedAt);
      }
      queryClient.setQueryData(
        ["matters", matterId, "workspace"],
        (prev: unknown) =>
          patchWorkspaceTeamCache(prev, confirmedTeamId, confirmedUpdatedAt),
      );
      void queryClient.invalidateQueries({
        queryKey: ["matters", matterId, "workspace"],
      });
      void queryClient.invalidateQueries({ queryKey: ["matters"] });
      void queryClient.invalidateQueries({ queryKey: ["teams"] });
      const teamName =
        confirmedTeamId === null
          ? null
          : data?.teams.find((t) => t.id === confirmedTeamId)?.name;
      toast.success(
        teamName
          ? `Matter assigned to ${teamName}.`
          : confirmedTeamId === null
            ? "Matter team cleared."
            : "Matter team updated.",
      );
    },
    onError: (err, _nextTeamId, context) => {
      setOptimisticTeamId(context?.previousTeamId ?? currentTeamId ?? null);
      if (context && context.previousWorkspace !== undefined) {
        queryClient.setQueryData(
          ["matters", matterId, "workspace"],
          context.previousWorkspace,
        );
      }
      toast.error(apiErrorMessage(err, "Could not update matter team."));
    },
  });

  // Hide the picker when the workspace doesn't have team-scoping enabled
  // and there are no teams to assign — saves clutter on small tenants.
  if (!canManage) return null;
  const teams = data?.teams ?? [];
  const activeTeams = teams.filter((team) => team.is_active !== false);
  const scopingEnabled = data?.team_scoping_enabled ?? false;
  if (teams.length === 0 && !scopingEnabled) return null;

  const resolvedTeamId =
    optimisticTeamId !== undefined ? optimisticTeamId : (currentTeamId ?? null);
  const value = resolvedTeamId ?? NONE_VALUE;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex h-9 items-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-line)] bg-white pl-2.5 pr-1 text-xs text-[var(--color-mute)]">
        <Users className="h-3.5 w-3.5" aria-hidden />
        <span className="font-semibold text-[var(--color-mute)]">
          Team
        </span>
        <Select
          value={value}
          onValueChange={(next) => {
            const nextTeamId = next === NONE_VALUE ? null : next;
            if (nextTeamId === resolvedTeamId) return;
            mutation.mutate(nextTeamId);
          }}
          disabled={disabled || mutation.isPending}
        >
          <SelectTrigger
            className="h-7 w-44 border-none bg-transparent px-2 text-xs shadow-none focus-visible:ring-1"
            data-testid="matter-team-picker-trigger"
          >
            <SelectValue placeholder="Unassigned" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE_VALUE}>Unassigned</SelectItem>
            {teams.map((team) => (
              <SelectItem key={team.id} value={team.id}>
                {team.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {canManageTeams && activeTeams.length > 0 ? (
        <MatterSharedTeamsDialog
          matterId={matterId}
          teams={activeTeams}
          disabled={disabled}
        />
      ) : null}
    </div>
  );
}

function MatterSharedTeamsDialog({
  matterId,
  teams,
  disabled,
}: {
  matterId: string;
  teams: Team[];
  disabled: boolean;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [selectedTeamId, setSelectedTeamId] = useState("");
  const [selectedLevel, setSelectedLevel] = useState<TeamAccessLevel>("view");
  const [revokingGrant, setRevokingGrant] = useState<MatterSharedTeamGrant | null>(
    null,
  );

  const sharedQuery = useQuery({
    queryKey: ["matters", matterId, "shared-teams"],
    queryFn: ({ signal }) => listMatterSharedTeams(matterId, { signal }),
    enabled: open,
  });

  const invalidateAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: ["matters", matterId, "shared-teams"],
      }),
      queryClient.invalidateQueries({
        queryKey: ["matters", matterId, "workspace"],
      }),
      queryClient.invalidateQueries({ queryKey: ["teams"] }),
    ]);
  };

  const grantMutation = useMutation({
    mutationFn: () =>
      bulkAssignTeamMatters({
        teamId: selectedTeamId,
        matterIds: [matterId],
        accessLevel: selectedLevel,
      }),
    onSuccess: async () => {
      setSelectedTeamId("");
      setSelectedLevel("view");
      await invalidateAll();
      toast.success("Team access granted to matter.");
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not grant team access.")),
  });

  const updateLevelMutation = useMutation({
    mutationFn: (input: { teamId: string; accessLevel: TeamAccessLevel }) =>
      updateTeamMatterAccess({
        teamId: input.teamId,
        matterId,
        accessLevel: input.accessLevel,
      }),
    onSuccess: async () => {
      await invalidateAll();
      toast.success("Team access level updated.");
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not update team access level.")),
  });

  const revokeMutation = useMutation({
    mutationFn: (teamId: string) =>
      removeTeamMatterAccess({ teamId, matterId }),
    onSuccess: async () => {
      await invalidateAll();
      toast.success("Team access removed from matter.");
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not remove team access.")),
  });

  const grants = sharedQuery.data?.grants ?? [];
  const grantedTeamIds = new Set(grants.map((g) => g.team_id));
  const availableTeams = teams.filter((team) => !grantedTeamIds.has(team.id));

  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled}
            data-testid="matter-shared-teams-trigger"
          >
            <Share2 className="h-3.5 w-3.5" aria-hidden />
            Shared teams
          </Button>
        </DialogTrigger>
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Shared teams</DialogTitle>
            <DialogDescription>
              Grant one or more teams View, Edit, or Manage access on this matter.
              Members who belong to multiple teams receive the highest valid level.
            </DialogDescription>
          </DialogHeader>

          <div className="flex min-w-0 flex-col gap-4">
            <form
              className="grid w-full min-w-0 gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3 sm:grid-cols-[minmax(0,1fr)_130px_auto] sm:items-end"
              data-testid="shared-teams-grant-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (!selectedTeamId || grantMutation.isPending) return;
                grantMutation.mutate();
              }}
            >
              <div className="flex min-w-0 flex-col gap-1">
                <Label htmlFor="shared-team-select">Team</Label>
                <select
                  id="shared-team-select"
                  value={selectedTeamId}
                  onChange={(event) => setSelectedTeamId(event.target.value)}
                  disabled={availableTeams.length === 0 || grantMutation.isPending}
                  className="w-full min-w-0 max-w-full truncate rounded-md border border-[var(--color-border)] bg-white px-2.5 py-1.5 text-sm disabled:cursor-not-allowed disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
                  data-testid="shared-team-select"
                >
                  <option value="">
                    {availableTeams.length === 0
                      ? "All active teams already granted"
                      : "Select a team"}
                  </option>
                  {availableTeams.map((team) => (
                    <option key={team.id} value={team.id}>
                      {team.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <Label htmlFor="shared-team-level">Access level</Label>
                <select
                  id="shared-team-level"
                  value={selectedLevel}
                  onChange={(event) =>
                    setSelectedLevel(event.target.value as TeamAccessLevel)
                  }
                  disabled={availableTeams.length === 0 || grantMutation.isPending}
                  className="w-full min-w-0 rounded-md border border-[var(--color-border)] bg-white px-2.5 py-1.5 text-sm disabled:cursor-not-allowed disabled:bg-[var(--color-disabled-bg)] disabled:text-[var(--color-disabled-text)]"
                  data-testid="shared-team-level"
                >
                  {ACCESS_LEVEL_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
              <Button
                type="submit"
                size="sm"
                className="shrink-0 whitespace-nowrap"
                disabled={
                  !selectedTeamId ||
                  availableTeams.length === 0 ||
                  grantMutation.isPending
                }
                data-testid="shared-team-grant-submit"
              >
                {grantMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <Plus className="h-4 w-4" aria-hidden />
                )}
                Grant
              </Button>
            </form>

            {sharedQuery.isPending ? (
              <p className="inline-flex items-center gap-2 text-sm text-[var(--color-mute)]">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading
                shared teams…
              </p>
            ) : sharedQuery.isError ? (
              <p role="alert" className="text-sm text-[var(--color-danger-text)]">
                {apiErrorMessage(
                  sharedQuery.error,
                  "Could not load shared teams.",
                )}
              </p>
            ) : grants.length === 0 ? (
              <p className="text-sm text-[var(--color-mute)]">
                No additional teams have been granted access to this matter yet.
              </p>
            ) : (
              <ul
                className="flex flex-col divide-y divide-[var(--color-line)] rounded-lg border border-[var(--color-line)] bg-white"
                data-testid="matter-shared-teams-list"
              >
                {grants.map((grant) => (
                  <li
                    key={grant.grant_id}
                    className="flex min-w-0 flex-wrap items-center justify-between gap-2 p-3"
                    data-testid={`shared-team-row-${grant.team_id}`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="min-w-0 break-words text-sm font-medium text-[var(--color-ink)]">
                          {grant.team_name}
                        </span>
                        <Badge tone="brand">
                          {codeLabel(grant.access_level, TEAM_ACCESS_LEVEL_LABELS)}
                        </Badge>
                      </div>
                      <p className="text-xs text-[var(--color-mute)]">
                        {grant.member_count} member
                        {grant.member_count === 1 ? "" : "s"}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        aria-label={`Access level for ${grant.team_name}`}
                        value={grant.access_level}
                        disabled={updateLevelMutation.isPending}
                        onChange={(event) =>
                          updateLevelMutation.mutate({
                            teamId: grant.team_id,
                            accessLevel: event.target.value as TeamAccessLevel,
                          })
                        }
                        className="rounded-md border border-[var(--color-border)] bg-white px-2 py-1 text-xs"
                      >
                        {ACCESS_LEVEL_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                      <IconButton
                        type="button"
                        size="sm"
                        variant="ghost"
                        label={`Remove ${grant.team_name} access`}
                        onClick={() => setRevokingGrant(grant)}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden />
                      </IconButton>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {revokingGrant ? (
        <ConfirmDialog
          open
          onOpenChange={(next) => {
            if (!next) setRevokingGrant(null);
          }}
          title={`Remove "${revokingGrant.team_name}" from this matter?`}
          description="Members who only had access through this team will lose access to this matter. Direct grants and other-team access will remain unchanged."
          confirmLabel="Remove team access"
          pendingLabel="Removing…"
          onConfirm={() => revokeMutation.mutateAsync(revokingGrant.team_id)}
          errorFallback="Could not remove team access."
          testId="revoke-shared-team-confirm"
        />
      ) : null}
    </>
  );
}

