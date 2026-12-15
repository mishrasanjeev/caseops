"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Briefcase,
  Eye,
  History,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  Search,
  Shield,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { TeamMembersDialog } from "@/components/teams/TeamMembersDialog";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { CappedList } from "@/components/ui/CappedList";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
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
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PageHeader } from "@/components/ui/PageHeader";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage, isApiErrorShape } from "@/lib/api/config";
import {
  createTeam,
  deleteTeam,
  getTeamDeletionImpact,
  listCompanyUsers,
  listTeams,
  setTeamScoping,
  type Team,
  type TeamDeletionImpact,
  type TeamKind,
} from "@/lib/api/endpoints";
import {
  assignTeamLeader,
  bulkAssignTeamMatters,
  createTeamEnhanced,
  getTeamDetail,
  listTeamAssignableMatters,
  reassignTeamMatters,
  removeTeamMatterAccess,
  TEAM_ACCESS_LEVEL_LABELS,
  TEAM_VIEWER_ROLE_LABELS,
  updateTeamDetails,
  updateTeamMatterAccess,
  type TeamAccessLevel,
  type TeamAssignedMatter,
  type TeamWithWorkflow,
} from "@/lib/api/teams-workflow";
import { useCapability } from "@/lib/capabilities";
import { formatLegalDate, formatLegalDateTime } from "@/lib/dates";
import { codeLabel } from "@/lib/display-labels";
import {
  meaningfulTextError,
  teamNameError,
  teamSlugError,
} from "@/lib/field-validation";

const KIND_LABEL: Record<TeamKind, string> = {
  team: "Team",
  department: "Department",
  practice_area: "Practice area",
};

const ASSIGNMENT_SOURCE_LABELS: Record<string, string> = {
  team_grant: "Team grant",
  primary_team: "Primary team",
  both: "Primary & grant",
};

const ACCESS_LEVEL_OPTIONS: Array<{ value: TeamAccessLevel; label: string }> = [
  { value: "view", label: "View" },
  { value: "edit", label: "Edit" },
  { value: "manage", label: "Manage" },
];

type TeamDetailTab =
  | "overview"
  | "leader"
  | "members"
  | "matters"
  | "permissions"
  | "activity";

function extractDuplicateField(err: unknown): "name" | "slug" | null {
  if (!isApiErrorShape(err)) return null;
  if (err.data && typeof err.data === "object") {
    const record = err.data as Record<string, unknown>;
    if (record.field === "name" || record.code === "duplicate_team_name") {
      return "name";
    }
    if (record.field === "slug" || record.code === "duplicate_team_slug") {
      return "slug";
    }
  }
  const lowered = err.detail.toLowerCase();
  if (lowered.includes("slug")) return "slug";
  if (lowered.includes("named") || lowered.includes("name")) return "name";
  return null;
}

function teamLeaderName(team: TeamWithWorkflow): string | null {
  if (team.leader_name) return team.leader_name;
  const lead = team.members.find((m) => m.is_lead);
  return lead ? lead.member_name : null;
}

export default function TeamsAdminPage() {
  const canManage = useCapability("teams:manage");
  const queryClient = useQueryClient();

  const [searchText, setSearchText] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [deleting, setDeleting] = useState<TeamWithWorkflow | null>(null);
  const [editing, setEditing] = useState<TeamWithWorkflow | null>(null);
  const [viewing, setViewing] = useState<{
    team: TeamWithWorkflow;
    initialTab: TeamDetailTab;
  } | null>(null);
  const [assigningMattersTeam, setAssigningMattersTeam] =
    useState<TeamWithWorkflow | null>(null);

  const teamsQuery = useQuery({
    queryKey: ["teams", "list"],
    queryFn: () => listTeams(),
    staleTime: 5 * 60_000,
  });

  const scopingMutation = useMutation({
    mutationFn: (enabled: boolean) => setTeamScoping(enabled),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ["teams", "list"] });
      toast.success(
        result.enabled
          ? "Team scoping is on — non-owners see only their team's matters."
          : "Team scoping is off — teams are metadata only.",
      );
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not update scoping.")),
  });

  const allTeams = (teamsQuery.data?.teams ?? []) as TeamWithWorkflow[];
  const myLeaderTeams = allTeams.filter(
    (team) => Boolean(team.is_current_user_lead) || Boolean(team.can_manage_members),
  );
  const myMemberTeams = allTeams.filter(
    (team) =>
      Boolean(team.is_current_user_member) ||
      Boolean(team.is_current_user_lead) ||
      Boolean(team.can_manage_members),
  );
  const hasDelegatedView = !canManage && myMemberTeams.length > 0;
  const isDelegatedLeader = !canManage && myLeaderTeams.length > 0;

  const visibleBaseTeams = canManage ? allTeams : myMemberTeams;
  const needle = searchText.trim().toLowerCase();
  const filteredTeams = visibleBaseTeams.filter((team) => {
    if (statusFilter === "active" && !team.is_active) return false;
    if (statusFilter === "inactive" && team.is_active) return false;
    if (!needle) return true;
    const leader = teamLeaderName(team) ?? "";
    const haystack = [
      team.name,
      team.slug,
      team.department ?? "",
      team.practice_area ?? "",
      leader,
      team.leader_email ?? "",
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(needle);
  });

  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/app/admin"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)]"
      >
        ← Back to admin
      </Link>
      <PageHeader
        eyebrow="Admin"
        title="Teams"
        description={
          canManage
            ? "Group your firm into teams, appoint Team Leaders, assign matters in bulk, and control team-based access."
            : isDelegatedLeader
              ? "Manage members of your assigned team(s) and review assigned matters."
              : "View the teams you belong to and their matter access."
        }
        actions={canManage ? <NewTeamDialog /> : null}
      />

      {!canManage && !teamsQuery.isPending && !hasDelegatedView ? (
        <EmptyState
          icon={Users}
          title="You don't have access to manage teams"
          description="Ask a workspace owner for access to manage teams."
        />
      ) : teamsQuery.isPending ? (
        <Skeleton className="h-64 w-full" />
      ) : teamsQuery.isError ? (
        <QueryErrorState
          title="Could not load teams"
          error={teamsQuery.error}
          onRetry={teamsQuery.refetch}
        />
      ) : (
        <>
          {canManage ? (
            <Card>
              <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
                <div>
                  <CardTitle as="h2" className="text-base">
                    Team-scoped matter visibility
                  </CardTitle>
                  <CardDescription>
                    When on, non-owners see only matters where they&apos;re on
                    the team (firm-wide matters with no team stay visible).
                    Owners always see everything.
                  </CardDescription>
                </div>
                <Button
                  variant={
                    teamsQuery.data?.team_scoping_enabled
                      ? "secondary"
                      : "outline"
                  }
                  size="sm"
                  onClick={() =>
                    scopingMutation.mutate(
                      !teamsQuery.data?.team_scoping_enabled,
                    )
                  }
                  disabled={scopingMutation.isPending}
                  data-testid="team-scoping-toggle"
                >
                  {scopingMutation.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  ) : (
                    <ShieldCheck className="h-4 w-4" aria-hidden />
                  )}
                  {teamsQuery.data?.team_scoping_enabled
                    ? "Scoping: ON"
                    : "Scoping: off"}
                </Button>
              </CardHeader>
            </Card>
          ) : null}

          {visibleBaseTeams.length > 0 ? (
            <div className="grid gap-3 sm:grid-cols-[minmax(220px,1fr)_180px]">
              <label className="relative flex flex-col gap-1">
                <span className="sr-only">Search teams</span>
                <Search
                  className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-[var(--color-mute)]"
                  aria-hidden
                />
                <Input
                  value={searchText}
                  onChange={(event) => setSearchText(event.target.value)}
                  placeholder="Search by team, department, practice area, or Team Leader"
                  className="pl-8"
                  data-testid="teams-search"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="sr-only">Filter by status</span>
                <select
                  value={statusFilter}
                  onChange={(event) =>
                    setStatusFilter(
                      event.target.value as "all" | "active" | "inactive",
                    )
                  }
                  className="rounded-md border border-[var(--color-border)] bg-white px-3 py-2 text-sm"
                  data-testid="teams-status-filter"
                  aria-label="Filter teams by status"
                >
                  <option value="all">All statuses</option>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </label>
            </div>
          ) : null}

          {visibleBaseTeams.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No teams yet"
              description="Create a team to start grouping members. Teams are metadata by default; flip scoping on to enforce visibility."
              action={canManage ? <NewTeamDialog /> : undefined}
            />
          ) : filteredTeams.length === 0 ? (
            <EmptyState
              icon={Search}
              title="No teams match your filters"
              description="Try clearing your search or choosing a different status filter."
            />
          ) : (
            <ul className="flex flex-col gap-3" data-testid="teams-list">
              {filteredTeams.map((team) => (
                <TeamRow
                  key={team.id}
                  team={team}
                  canManage={canManage}
                  onView={(tab) => setViewing({ team, initialTab: tab })}
                  onEdit={() => setEditing(team)}
                  onAssignMatters={() => setAssigningMattersTeam(team)}
                  onDelete={() => setDeleting(team)}
                />
              ))}
            </ul>
          )}
        </>
      )}

      {deleting ? (
        <DeleteTeamDialog
          key={deleting.id}
          team={deleting}
          otherActiveTeams={allTeams.filter(
            (t) => t.id !== deleting.id && t.is_active,
          )}
          onClose={() => setDeleting(null)}
        />
      ) : null}

      {editing ? (
        <EditTeamDialog
          key={editing.id}
          team={editing}
          onClose={() => setEditing(null)}
        />
      ) : null}

      {viewing ? (
        <TeamDetailsDialog
          key={viewing.team.id}
          team={
            allTeams.find((item) => item.id === viewing.team.id) ?? viewing.team
          }
          initialTab={viewing.initialTab}
          canManage={canManage}
          onClose={() => setViewing(null)}
          onOpenAssignMatters={(target) => setAssigningMattersTeam(target)}
        />
      ) : null}

      {assigningMattersTeam ? (
        <AssignMattersDialog
          key={assigningMattersTeam.id}
          team={assigningMattersTeam}
          onClose={() => setAssigningMattersTeam(null)}
        />
      ) : null}
    </div>
  );
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function DeleteTeamDialog({
  team,
  otherActiveTeams,
  onClose,
}: {
  team: TeamWithWorkflow;
  otherActiveTeams: TeamWithWorkflow[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [reassignTarget, setReassignTarget] = useState<string>("__firm_wide__");
  // Read fresh on every open: the dialog states what the DELETE will do, from
  // the impact read the server uses to refuse a delete that widens access. The
  // DELETE can still refuse (IP responsibility, or a change since the read); the
  // refusal shows in the dialog and the impact is read again.
  const impactQuery = useQuery({
    queryKey: ["teams", "deletion-impact", team.id],
    queryFn: ({ signal }) => getTeamDeletionImpact(team.id, { signal }),
    staleTime: 0,
    gcTime: 0,
  });
  const deleteMutation = useMutation({
    mutationFn: (teamId: string) => deleteTeam(teamId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["teams", "list"] });
      toast.success("Team deleted.");
    },
    onError: () => {
      void impactQuery.refetch();
    },
  });
  const reassignMutation = useMutation({
    mutationFn: () =>
      reassignTeamMatters({
        teamId: team.id,
        targetTeamId:
          reassignTarget === "__firm_wide__" ? null : reassignTarget,
      }),
    onSuccess: async (res) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["teams", "list"] }),
        impactQuery.refetch(),
      ]);
      toast.success(
        `Reassigned ${res.reassigned_primary_matter_count} scoped matter${res.reassigned_primary_matter_count === 1 ? "" : "s"}.`,
      );
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not reassign matters.")),
  });

  const impact = impactQuery.data;
  const members = impact?.member_count ?? team.member_count;
  const showReassignHelper = Boolean(
    impact &&
      impact.scoped_matter_count > 0 &&
      impact.blocked_by.includes("scoped_matters"),
  );

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`Delete team "${team.name}"?`}
      description={
        <>
          {members === 0
            ? "The team has no members. "
            : `Its ${plural(members, "member")} will be taken off the team; their accounts and other teams are not affected. `}
          This cannot be undone.
        </>
      }
      confirmLabel="Delete team"
      pendingLabel="Deleting…"
      onConfirm={() => deleteMutation.mutateAsync(team.id)}
      errorFallback="Could not delete the team."
      confirmDisabled={!impact || !impact.can_delete}
      testId="team-delete-dialog"
    >
      <TeamDeletionConsequences
        impact={impact}
        loading={impactQuery.isPending}
        failed={impactQuery.isError}
        onRetry={() => void impactQuery.refetch()}
      />
      {showReassignHelper ? (
        <div
          className="mt-3 flex flex-col gap-2 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3"
          data-testid="team-delete-reassign-box"
        >
          <p className="text-xs font-medium text-[var(--color-ink)]">
            Reassign matters before deleting
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={reassignTarget}
              onChange={(event) => setReassignTarget(event.target.value)}
              className="rounded-md border border-[var(--color-border)] bg-white px-2.5 py-1.5 text-xs"
              aria-label="Reassign matters to"
              data-testid="team-delete-reassign-select"
            >
              <option value="__firm_wide__">Firm-wide (no team)</option>
              {otherActiveTeams.map((other) => (
                <option key={other.id} value={other.id}>
                  {other.name}
                </option>
              ))}
            </select>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={reassignMutation.isPending}
              onClick={() => reassignMutation.mutate()}
              data-testid="team-delete-reassign-submit"
            >
              {reassignMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : null}
              Reassign matters
            </Button>
          </div>
        </div>
      ) : null}
    </ConfirmDialog>
  );
}

function TeamDeletionConsequences({
  impact,
  loading,
  failed,
  onRetry,
}: {
  impact: TeamDeletionImpact | undefined;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
}) {
  if (failed) {
    return (
      <p data-testid="team-delete-impact-error">
        Could not check what this team controls, so it cannot be deleted yet.{" "}
        <button
          type="button"
          className="font-medium underline"
          onClick={onRetry}
        >
          Check again
        </button>
      </p>
    );
  }
  if (loading || !impact) {
    return (
      <p className="inline-flex items-center gap-2 text-[var(--color-mute)]">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Checking what
        this team controls…
      </p>
    );
  }
  const lines: Array<{ key: string; text: string; blocks?: boolean }> = [];
  if (impact.scoped_matter_count > 0) {
    lines.push(
      impact.blocked_by.includes("scoped_matters")
        ? {
            key: "matters",
            blocks: true,
            text: `${plural(impact.scoped_matter_count, "matter")} ${impact.scoped_matter_count === 1 ? "is" : "are"} assigned to this team and team scoping is on, so only its members can see them. Deleting the team would open them to the rest of the firm. Move them to another team or firm-wide first.`,
          }
        : {
            key: "matters",
            text: `${plural(impact.scoped_matter_count, "matter")} ${impact.scoped_matter_count === 1 ? "is" : "are"} assigned to this team and will have no team. Team scoping is off, so who can see them does not change.`,
          },
    );
  }
  if (impact.live_ethical_wall_count > 0) {
    lines.push({
      key: "walls",
      blocks: true,
      text: `${plural(impact.live_ethical_wall_count, "ethical wall")} ${impact.live_ethical_wall_count === 1 ? "excludes" : "exclude"} this team. Deleting the team would lift ${impact.live_ethical_wall_count === 1 ? "it" : "them"}; revoke ${impact.live_ethical_wall_count === 1 ? "it" : "them"} first if that is intended.`,
    });
  }
  if (impact.live_access_grant_count > 0) {
    lines.push({
      key: "grants",
      text: `${plural(impact.live_access_grant_count, "access grant")} given to this team will be removed, and its members lose that access.`,
    });
  }
  const shared = [
    impact.shared_ip_queue_count > 0
      ? plural(impact.shared_ip_queue_count, "IP docket queue")
      : null,
    impact.shared_ip_view_count > 0
      ? plural(impact.shared_ip_view_count, "saved portfolio view")
      : null,
  ].filter((part): part is string => part !== null);
  if (shared.length > 0) {
    lines.push({
      key: "shared",
      text: `${shared.join(" and ")} shared with this team will be deleted.`,
    });
  }
  if (lines.length === 0) {
    return <p>No matters, access grants or ethical walls refer to this team.</p>;
  }
  return (
    <ul
      className="flex list-disc flex-col gap-1.5 pl-5"
      data-testid="team-delete-consequences"
    >
      {lines.map((line) => (
        <li
          key={line.key}
          className={
            line.blocks ? "font-medium text-[var(--color-danger-text)]" : undefined
          }
        >
          {line.text}
        </li>
      ))}
    </ul>
  );
}

function TeamRow({
  team,
  canManage,
  onView,
  onEdit,
  onAssignMatters,
  onDelete,
}: {
  team: TeamWithWorkflow;
  canManage: boolean;
  onView: (tab: TeamDetailTab) => void;
  onEdit: () => void;
  onAssignMatters: () => void;
  onDelete: () => void;
}) {
  const leader = teamLeaderName(team);
  const canManageTeamMembers =
    canManage || (team.is_active && Boolean(team.can_manage_members || team.is_current_user_lead));
  const assignedCount = team.assigned_matter_count ?? 0;

  return (
    <li
      className="rounded-xl border border-[var(--color-line)] bg-white p-4"
      data-testid={`team-card-${team.slug}`}
    >
      <div className="flex min-w-0 flex-col items-start justify-between gap-3 lg:flex-row">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-[var(--color-mute)]">
            <span className="rounded-full border border-[var(--color-line)] bg-[var(--color-bg-2)] px-2 py-0.5 font-medium text-[var(--color-ink-2)]">
              {KIND_LABEL[team.kind]}
            </span>
            {team.department ? (
              <Badge tone="neutral">Dept: {team.department}</Badge>
            ) : null}
            {team.practice_area ? (
              <Badge tone="neutral">Practice: {team.practice_area}</Badge>
            ) : null}
            <StatusBadge status={team.is_active ? "active" : "archived"} />
            <span className="min-w-0 break-all font-mono">{team.slug}</span>
          </div>
          <h3 className="mt-1.5 break-words text-sm font-semibold text-[var(--color-ink)]">
            {team.name}
          </h3>
          {team.description ? (
            <p className="mt-0.5 text-xs text-[var(--color-mute)]">
              {team.description}
            </p>
          ) : null}
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--color-mute)]">
            <span data-testid={`team-leader-${team.slug}`}>
              <strong className="font-medium text-[var(--color-ink-2)]">
                Team Leader:
              </strong>{" "}
              {leader ?? "Not appointed"}
            </span>
            <span>
              <strong className="font-medium text-[var(--color-ink-2)]">
                Members:
              </strong>{" "}
              {team.member_count}
            </span>
            <span data-testid={`team-matters-count-${team.slug}`}>
              <strong className="font-medium text-[var(--color-ink-2)]">
                Assigned matters:
              </strong>{" "}
              {assignedCount}
            </span>
          </div>
          <p className="mt-1.5 text-xs text-[var(--color-mute)]">
            {team.member_count === 0
              ? "No members yet."
              : `${team.member_count} member${team.member_count === 1 ? "" : "s"}: `}
            {team.members.map((m, i) => (
              <span key={m.id}>
                {i > 0 ? ", " : ""}
                <span className="text-[var(--color-ink-2)]">
                  {m.member_name}
                </span>
                {m.is_lead ? " (lead)" : ""}
              </span>
            ))}
          </p>
        </div>

        <div className="flex w-full shrink-0 flex-wrap items-center gap-2 lg:w-auto lg:justify-end">
          <Button
            size="sm"
            variant="outline"
            onClick={() => onView("overview")}
            data-testid={`team-view-${team.slug}`}
          >
            <Eye className="h-4 w-4" aria-hidden />
            View team
          </Button>
          {canManage ? (
            <Button
              size="sm"
              variant="outline"
              onClick={onEdit}
              data-testid={`team-edit-${team.slug}`}
            >
              <Pencil className="h-4 w-4" aria-hidden />
              Edit
            </Button>
          ) : null}
          {canManageTeamMembers ? (
            <TeamMembersDialog team={team} canManageLead={canManage} />
          ) : null}
          {canManage ? (
            <Button
              size="sm"
              variant="outline"
              disabled={!team.is_active}
              onClick={onAssignMatters}
              data-testid={`team-assign-matters-${team.slug}`}
            >
              <Briefcase className="h-4 w-4" aria-hidden />
              Assign matters
            </Button>
          ) : null}
          {canManage ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={onDelete}
              aria-haspopup="dialog"
              data-testid={`team-delete-${team.slug}`}
            >
              <Trash2 className="h-4 w-4" aria-hidden />
              Delete
            </Button>
          ) : null}
        </div>
      </div>
    </li>
  );
}

const teamFormSchema = z
  .object({
    name: z.string(),
    slug: z.string(),
    description: z
      .string()
      .max(2000, "Description must be at most 2000 characters.")
      .optional()
      .or(z.literal("")),
    kind: z.enum(["team", "department", "practice_area"]),
    department: z.string().max(120).optional().or(z.literal("")),
    practice_area: z.string().max(120).optional().or(z.literal("")),
  })
  .superRefine((values, ctx) => {
    const nameMsg = teamNameError(values.name);
    if (nameMsg) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["name"],
        message: nameMsg,
      });
    }
    if (/\s/.test(values.slug)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["slug"],
        message:
          "Team slug must contain only lowercase letters, digits, and single hyphens (no spaces).",
      });
    } else {
      const slugMsg = teamSlugError(values.slug);
      if (slugMsg) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["slug"],
          message: slugMsg,
        });
      }
    }
    const deptMsg = meaningfulTextError(values.department, "Department", {
      required: false,
      minLength: 2,
      maxLength: 120,
    });
    if (deptMsg) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["department"],
        message: deptMsg,
      });
    }
    const paMsg = meaningfulTextError(values.practice_area, "Practice area", {
      required: false,
      minLength: 2,
      maxLength: 120,
    });
    if (paMsg) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["practice_area"],
        message: paMsg,
      });
    }
  });
type TeamFormValues = z.infer<typeof teamFormSchema>;

function NewTeamDialog() {
  const [open, setOpen] = useState(false);
  const [leaderId, setLeaderId] = useState("");
  const [initialMemberIds, setInitialMemberIds] = useState<string[]>([]);
  const queryClient = useQueryClient();
  const form = useForm<TeamFormValues>({
    resolver: zodResolver(teamFormSchema),
    defaultValues: {
      name: "",
      slug: "",
      description: "",
      kind: "team",
      department: "",
      practice_area: "",
    },
  });

  const usersQuery = useQuery({
    queryKey: ["company-users"],
    queryFn: async () =>
      (await listCompanyUsers()) ?? {
        company_id: "",
        company_slug: "",
        users: [],
      },
    enabled: open,
    staleTime: 5 * 60_000,
  });

  const activeUsers = (usersQuery.data?.users ?? []).filter(
    (u) => u.membership_active && u.user_active,
  );

  const mutation = useMutation({
    mutationFn: (values: TeamFormValues) => {
      const department = values.department?.trim() || null;
      const practiceArea = values.practice_area?.trim() || null;
      const hasEnhancedFields = Boolean(
        department ||
          practiceArea ||
          leaderId ||
          initialMemberIds.length > 0,
      );
      if (!hasEnhancedFields) {
        return createTeam({
          name: values.name.trim(),
          slug: values.slug.trim(),
          description: values.description?.trim() || null,
          kind: values.kind,
        });
      }
      return createTeamEnhanced({
        name: values.name.trim(),
        slug: values.slug.trim(),
        description: values.description?.trim() || null,
        kind: values.kind,
        department,
        practice_area: practiceArea,
        leader_membership_id: leaderId || null,
        member_membership_ids: initialMemberIds,
      });
    },
    onSuccess: async () => {
      // An unresolved first read has no cached data, so invalidation alone can
      // reuse its pre-create promise instead of requesting the committed list.
      await queryClient.cancelQueries({ queryKey: ["teams", "list"] });
      await queryClient.invalidateQueries({ queryKey: ["teams", "list"] });
      toast.success("Team created.");
      form.reset();
      setLeaderId("");
      setInitialMemberIds([]);
      setOpen(false);
    },
    onError: (err) => {
      const msg = apiErrorMessage(err, "Could not create team.");
      const dupField = extractDuplicateField(err);
      if (dupField) {
        form.setError(dupField, { type: "server", message: msg });
      }
      toast.error(msg);
    },
  });

  const toggleInitialMember = (membershipId: string) => {
    setInitialMemberIds((prev) =>
      prev.includes(membershipId)
        ? prev.filter((id) => id !== membershipId)
        : [...prev, membershipId],
    );
  };

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      form.reset();
      setLeaderId("");
      setInitialMemberIds([]);
    }
    setOpen(next);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button size="sm" data-testid="new-team-trigger">
          <Plus className="h-4 w-4" aria-hidden /> New team
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Create a team</DialogTitle>
          <DialogDescription>
            Set up a team with optional department, practice area, Team Leader,
            and initial members. Department, Practice Area, and Team stay
            separate concepts.
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex flex-col gap-4"
          onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
          noValidate
          aria-label="New team"
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="team-name">Name</Label>
            <Input
              id="team-name"
              placeholder="Litigation"
              {...form.register("name")}
            />
            {form.formState.errors.name ? (
              <p
                className="text-xs text-[var(--color-danger-500,#c53030)]"
                role="alert"
              >
                {form.formState.errors.name.message}
              </p>
            ) : null}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="team-slug">Slug</Label>
            <Input
              id="team-slug"
              placeholder="litigation"
              {...form.register("slug")}
            />
            {form.formState.errors.slug ? (
              <p
                className="text-xs text-[var(--color-danger-500,#c53030)]"
                role="alert"
              >
                {form.formState.errors.slug.message}
              </p>
            ) : (
              <p className="text-xs text-[var(--color-mute)]">
                Lowercase letters, digits, and single hyphens only (e.g.
                qa-team-1).
              </p>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="team-department">Department (optional)</Label>
              <Input
                id="team-department"
                placeholder="Dispute Resolution"
                {...form.register("department")}
                data-testid="team-department-input"
              />
              {form.formState.errors.department ? (
                <p
                  className="text-xs text-[var(--color-danger-500,#c53030)]"
                  role="alert"
                >
                  {form.formState.errors.department.message}
                </p>
              ) : null}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="team-practice-area">
                Practice area (optional)
              </Label>
              <Input
                id="team-practice-area"
                placeholder="Commercial Litigation"
                {...form.register("practice_area")}
                data-testid="team-practice-area-input"
              />
              {form.formState.errors.practice_area ? (
                <p
                  className="text-xs text-[var(--color-danger-500,#c53030)]"
                  role="alert"
                >
                  {form.formState.errors.practice_area.message}
                </p>
              ) : null}
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="team-kind">Kind</Label>
            <Select
              value={form.watch("kind")}
              onValueChange={(value) => form.setValue("kind", value as TeamKind)}
            >
              <SelectTrigger id="team-kind">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="team">Team</SelectItem>
                <SelectItem value="department">Department</SelectItem>
                <SelectItem value="practice_area">Practice area</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="team-description">Description (optional)</Label>
            <Textarea
              id="team-description"
              rows={2}
              aria-invalid={form.formState.errors.description ? true : undefined}
              {...form.register("description")}
            />
            {form.formState.errors.description ? (
              <p
                className="text-xs text-[var(--color-danger-500,#c53030)]"
                role="alert"
              >
                {form.formState.errors.description.message}
              </p>
            ) : null}
          </div>

          {activeUsers.length > 0 ? (
            <>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="team-initial-leader">
                  Team Leader (optional)
                </Label>
                <select
                  id="team-initial-leader"
                  value={leaderId}
                  onChange={(event) => setLeaderId(event.target.value)}
                  className="rounded-md border border-[var(--color-border)] bg-white px-3 py-2 text-sm"
                  data-testid="team-initial-leader-select"
                >
                  <option value="">Appoint later</option>
                  {activeUsers.map((user) => (
                    <option key={user.membership_id} value={user.membership_id}>
                      {user.full_name} ({user.email})
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium text-[var(--color-ink)]">
                  Initial members (optional)
                </span>
                <div
                  className="max-h-36 overflow-y-auto overscroll-contain rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-2"
                  data-testid="team-initial-members-list"
                >
                  {activeUsers.map((user) => {
                    const isSelectedLeader = leaderId === user.membership_id;
                    const checked =
                      isSelectedLeader ||
                      initialMemberIds.includes(user.membership_id);
                    return (
                      <label
                        key={user.membership_id}
                        className="flex items-center gap-2 rounded px-2 py-1 text-xs hover:bg-white"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={isSelectedLeader}
                          onChange={() =>
                            toggleInitialMember(user.membership_id)
                          }
                        />
                        <span className="font-medium text-[var(--color-ink)]">
                          {user.full_name}
                        </span>
                        <span className="text-[var(--color-mute)]">
                          {user.email}
                        </span>
                        {isSelectedLeader ? (
                          <Badge tone="brand">Leader</Badge>
                        ) : null}
                      </label>
                    );
                  })}
                </div>
              </div>
            </>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => handleOpenChange(false)}
              disabled={mutation.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={mutation.isPending}
              data-testid="new-team-submit"
            >
              {mutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />{" "}
                  Creating…
                </>
              ) : (
                "Create team"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditTeamDialog({
  team,
  onClose,
}: {
  team: TeamWithWorkflow;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [isActive, setIsActive] = useState(team.is_active);
  const form = useForm<TeamFormValues>({
    resolver: zodResolver(teamFormSchema),
    defaultValues: {
      name: team.name,
      slug: team.slug,
      description: team.description ?? "",
      kind: team.kind,
      department: team.department ?? "",
      practice_area: team.practice_area ?? "",
    },
  });

  const mutation = useMutation({
    mutationFn: (values: TeamFormValues) =>
      updateTeamDetails({
        teamId: team.id,
        name: values.name.trim(),
        slug: values.slug.trim(),
        description: values.description?.trim() || null,
        kind: values.kind,
        department: values.department?.trim() || "",
        practice_area: values.practice_area?.trim() || "",
        is_active: isActive,
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["teams", "list"] }),
        queryClient.invalidateQueries({ queryKey: ["teams", "detail", team.id] }),
      ]);
      toast.success("Team updated.");
      onClose();
    },
    onError: (err) => {
      const msg = apiErrorMessage(err, "Could not update team.");
      const dupField = extractDuplicateField(err);
      if (dupField) {
        form.setError(dupField, { type: "server", message: msg });
      }
      toast.error(msg);
    },
  });

  return (
    <Dialog open onOpenChange={(next) => (!next && !mutation.isPending ? onClose() : undefined)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit team</DialogTitle>
          <DialogDescription>
            Update team metadata, department, practice area, or active status.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
          noValidate
          aria-label="Edit team"
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="edit-team-name">Name</Label>
            <Input
              id="edit-team-name"
              {...form.register("name")}
              data-testid="edit-team-name"
            />
            {form.formState.errors.name ? (
              <p
                className="text-xs text-[var(--color-danger-500,#c53030)]"
                role="alert"
              >
                {form.formState.errors.name.message}
              </p>
            ) : null}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="edit-team-slug">Slug</Label>
            <Input
              id="edit-team-slug"
              {...form.register("slug")}
              data-testid="edit-team-slug"
            />
            {form.formState.errors.slug ? (
              <p
                className="text-xs text-[var(--color-danger-500,#c53030)]"
                role="alert"
              >
                {form.formState.errors.slug.message}
              </p>
            ) : null}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="edit-team-department">Department</Label>
              <Input
                id="edit-team-department"
                {...form.register("department")}
                data-testid="edit-team-department"
              />
              {form.formState.errors.department ? (
                <p
                  className="text-xs text-[var(--color-danger-500,#c53030)]"
                  role="alert"
                >
                  {form.formState.errors.department.message}
                </p>
              ) : null}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="edit-team-practice-area">Practice area</Label>
              <Input
                id="edit-team-practice-area"
                {...form.register("practice_area")}
                data-testid="edit-team-practice-area"
              />
              {form.formState.errors.practice_area ? (
                <p
                  className="text-xs text-[var(--color-danger-500,#c53030)]"
                  role="alert"
                >
                  {form.formState.errors.practice_area.message}
                </p>
              ) : null}
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="edit-team-kind">Kind</Label>
            <Select
              value={form.watch("kind")}
              onValueChange={(value) => form.setValue("kind", value as TeamKind)}
            >
              <SelectTrigger id="edit-team-kind">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="team">Team</SelectItem>
                <SelectItem value="department">Department</SelectItem>
                <SelectItem value="practice_area">Practice area</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="edit-team-description">Description</Label>
            <Textarea
              id="edit-team-description"
              rows={2}
              aria-invalid={form.formState.errors.description ? true : undefined}
              {...form.register("description")}
            />
            {form.formState.errors.description ? (
              <p
                className="text-xs text-[var(--color-danger-500,#c53030)]"
                role="alert"
              >
                {form.formState.errors.description.message}
              </p>
            ) : null}
          </div>
          <label className="inline-flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(event) => setIsActive(event.target.checked)}
              data-testid="edit-team-active"
            />
            Active team (inactive teams do not grant matter access)
          </label>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={onClose}
              disabled={mutation.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={mutation.isPending}
              data-testid="edit-team-submit"
            >
              {mutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Saving…
                </>
              ) : (
                "Save changes"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AssignMattersDialog({
  team,
  onClose,
}: {
  team: TeamWithWorkflow;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [accessLevel, setAccessLevel] = useState<TeamAccessLevel>("view");
  const [reason, setReason] = useState("");

  useEffect(() => {
    const handle = window.setTimeout(() => setDebouncedQ(q), 200);
    return () => window.clearTimeout(handle);
  }, [q]);

  const mattersQuery = useQuery({
    queryKey: ["teams", team.id, "assignable-matters", debouncedQ],
    queryFn: ({ signal }) =>
      listTeamAssignableMatters(team.id, debouncedQ, { signal }),
  });

  const assignMutation = useMutation({
    mutationFn: () =>
      bulkAssignTeamMatters({
        teamId: team.id,
        matterIds: selectedIds,
        accessLevel,
        reason: reason.trim() || null,
      }),
    onSuccess: async (result) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["teams", "list"] }),
        queryClient.invalidateQueries({ queryKey: ["teams", "detail", team.id] }),
        queryClient.invalidateQueries({
          queryKey: ["teams", team.id, "assignable-matters"],
        }),
      ]);
      const total = result.assigned_count + result.updated_count;
      toast.success(
        `Applied ${codeLabel(result.access_level, TEAM_ACCESS_LEVEL_LABELS)} access to ${total} matter${total === 1 ? "" : "s"} for ${team.name}.`,
      );
      onClose();
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not assign matters to team.")),
  });

  const matters = mattersQuery.data?.matters ?? [];
  const toggleMatter = (matterId: string) => {
    setSelectedIds((prev) =>
      prev.includes(matterId)
        ? prev.filter((id) => id !== matterId)
        : [...prev, matterId],
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(next) =>
        !next && !assignMutation.isPending ? onClose() : undefined
      }
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Assign matters to {team.name}</DialogTitle>
          <DialogDescription>
            Search by matter code, title, client, or case number, select one or
            more matters, and apply View, Edit, or Manage access in one step.
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-w-0 flex-col gap-4">
          <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_160px]">
            <div className="relative min-w-0">
              <Search
                className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-[var(--color-mute)]"
                aria-hidden
              />
              <Input
                value={q}
                onChange={(event) => setQ(event.target.value)}
                placeholder="Search by code, title, client, or case number"
                className="pl-8"
                data-testid="assign-matters-search"
              />
            </div>
            <select
              value={accessLevel}
              onChange={(event) =>
                setAccessLevel(event.target.value as TeamAccessLevel)
              }
              aria-label="Access level"
              className="w-full min-w-0 rounded-md border border-[var(--color-border)] bg-white px-3 py-2 text-sm"
              data-testid="assign-matters-level"
            >
              {ACCESS_LEVEL_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-between text-xs text-[var(--color-mute)]">
            <span>
              {selectedIds.length} matter{selectedIds.length === 1 ? "" : "s"}{" "}
              selected
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="font-medium text-[var(--color-ink)] underline"
                onClick={() =>
                  setSelectedIds(matters.map((m) => m.matter_id))
                }
                disabled={matters.length === 0}
              >
                Select all visible
              </button>
              <button
                type="button"
                className="font-medium text-[var(--color-mute)] underline"
                onClick={() => setSelectedIds([])}
                disabled={selectedIds.length === 0}
              >
                Clear
              </button>
            </div>
          </div>

          {mattersQuery.isPending ? (
            <Skeleton className="h-44 w-full" />
          ) : mattersQuery.isError ? (
            <p role="alert" className="text-sm text-[var(--color-danger-text)]">
              {apiErrorMessage(mattersQuery.error, "Could not load matters.")}
            </p>
          ) : matters.length === 0 ? (
            <p className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] p-4 text-sm text-[var(--color-mute)]">
              No matching matters found.
            </p>
          ) : (
            <div
              className="max-h-72 overflow-y-auto overscroll-contain divide-y divide-[var(--color-line)] rounded-lg border border-[var(--color-line)] bg-white"
              data-testid="assign-matters-list"
            >
              {matters.map((matter) => {
                const checked = selectedIds.includes(matter.matter_id);
                return (
                  <label
                    key={matter.matter_id}
                    className="flex cursor-pointer items-start gap-3 px-3 py-2.5 hover:bg-[var(--color-bg-2)]"
                    data-testid={`assign-matter-option-${matter.matter_id}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleMatter(matter.matter_id)}
                      className="mt-1"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-[var(--color-ink)]">
                          {matter.matter_code}
                        </span>
                        <span className="text-sm font-medium text-[var(--color-ink)]">
                          {matter.matter_title}
                        </span>
                        <StatusBadge status={matter.status} />
                        {matter.current_access_level ? (
                          <Badge tone="brand">
                            Current:{" "}
                            {codeLabel(
                              matter.current_access_level,
                              TEAM_ACCESS_LEVEL_LABELS,
                            )}
                          </Badge>
                        ) : null}
                      </div>
                      <div className="mt-0.5 text-xs text-[var(--color-mute)]">
                        {matter.client_name ? `Client: ${matter.client_name}` : "No client"}
                        {matter.case_number ? ` · Case No: ${matter.case_number}` : ""}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          )}

          <div className="flex flex-col gap-1">
            <Label htmlFor="assign-matters-reason">Reason (optional)</Label>
            <Input
              id="assign-matters-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="e.g. Litigation team handling court appearances"
            />
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={assignMutation.isPending}
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={selectedIds.length === 0 || assignMutation.isPending}
            onClick={() => assignMutation.mutate()}
            data-testid="assign-matters-submit"
          >
            {assignMutation.isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />{" "}
                Assigning…
              </>
            ) : (
              `Apply ${codeLabel(accessLevel, TEAM_ACCESS_LEVEL_LABELS)} access (${selectedIds.length})`
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TeamDetailsDialog({
  team,
  initialTab,
  canManage,
  onClose,
  onOpenAssignMatters,
}: {
  team: TeamWithWorkflow;
  initialTab: TeamDetailTab;
  canManage: boolean;
  onClose: () => void;
  onOpenAssignMatters: (team: TeamWithWorkflow) => void;
}) {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<TeamDetailTab>(initialTab);
  const [selectedLeaderId, setSelectedLeaderId] = useState<string>(
    team.leader_membership_id ?? "",
  );
  const [removingMatter, setRemovingMatter] =
    useState<TeamAssignedMatter | null>(null);

  const detailQuery = useQuery({
    queryKey: ["teams", "detail", team.id],
    queryFn: ({ signal }) => getTeamDetail(team.id, { signal }),
  });

  const usersQuery = useQuery({
    queryKey: ["company-users"],
    queryFn: async () =>
      (await listCompanyUsers()) ?? {
        company_id: "",
        company_slug: "",
        users: [],
      },
    enabled: canManage && tab === "leader",
    staleTime: 5 * 60_000,
  });

  useEffect(() => {
    if (detailQuery.data?.team.leader_membership_id !== undefined) {
      setSelectedLeaderId(detailQuery.data.team.leader_membership_id ?? "");
    }
  }, [detailQuery.data?.team.leader_membership_id]);

  const leaderMutation = useMutation({
    mutationFn: (membershipId: string | null) =>
      assignTeamLeader({ teamId: team.id, membershipId }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["teams", "list"] }),
        queryClient.invalidateQueries({ queryKey: ["teams", "detail", team.id] }),
      ]);
      toast.success("Team Leader updated.");
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not update Team Leader.")),
  });

  const updateAccessMutation = useMutation({
    mutationFn: (input: { matterId: string; accessLevel: TeamAccessLevel }) =>
      updateTeamMatterAccess({
        teamId: team.id,
        matterId: input.matterId,
        accessLevel: input.accessLevel,
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["teams", "list"] }),
        queryClient.invalidateQueries({ queryKey: ["teams", "detail", team.id] }),
      ]);
      toast.success("Team matter access level updated.");
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not update access level.")),
  });

  const removeMatterMutation = useMutation({
    mutationFn: (matterId: string) =>
      removeTeamMatterAccess({ teamId: team.id, matterId }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["teams", "list"] }),
        queryClient.invalidateQueries({ queryKey: ["teams", "detail", team.id] }),
      ]);
      toast.success("Matter access removed from team.");
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not remove matter access.")),
  });

  const detail = detailQuery.data;
  const activeUsers = (usersQuery.data?.users ?? []).filter(
    (u) => u.membership_active && u.user_active,
  );

  const tabs: Array<{ id: TeamDetailTab; label: string; icon: typeof Users }> = [
    { id: "overview", label: "Overview", icon: Eye },
    { id: "leader", label: "Team leader", icon: Shield },
    { id: "members", label: "Members", icon: Users },
    { id: "matters", label: "Assigned matters", icon: Briefcase },
    { id: "permissions", label: "Permissions", icon: KeyRound },
    { id: "activity", label: "Activity history", icon: History },
  ];

  return (
    <>
      <Dialog open onOpenChange={(next) => (!next ? onClose() : undefined)}>
        <DialogContent
          className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl"
          data-testid="team-details-dialog"
        >
          <DialogHeader>
            <DialogTitle>{detail?.team.name ?? team.name}</DialogTitle>
            <DialogDescription>
              {KIND_LABEL[detail?.team.kind ?? team.kind]} ·{" "}
              {detail?.team.slug ?? team.slug}
            </DialogDescription>
          </DialogHeader>

          <div
            className="flex flex-wrap gap-1.5 border-b border-[var(--color-line)] pb-3"
            role="tablist"
            aria-label="Team detail sections"
          >
            {tabs.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(item.id)}
                  data-testid={`team-tab-${item.id}`}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? "bg-[var(--color-ink)] text-white"
                      : "bg-[var(--color-bg-2)] text-[var(--color-ink-2)] hover:bg-[var(--color-line)]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden />
                  {item.label}
                </button>
              );
            })}
          </div>

          {detailQuery.isPending ? (
            <Skeleton className="h-56 w-full" />
          ) : detailQuery.isError ? (
            <QueryErrorState
              title="Could not load team details"
              error={detailQuery.error}
              onRetry={detailQuery.refetch}
            />
          ) : detail ? (
            <div className="flex flex-col gap-4">
              {tab === "overview" ? (
                <div className="grid gap-3 sm:grid-cols-2" data-testid="team-panel-overview">
                  <Card>
                    <CardContent className="flex flex-col gap-2 p-4 text-sm">
                      <div>
                        <span className="text-xs text-[var(--color-mute)]">Status</span>
                        <div className="mt-1">
                          <StatusBadge status={detail.team.is_active ? "active" : "archived"} />
                        </div>
                      </div>
                      <div>
                        <span className="text-xs text-[var(--color-mute)]">Department</span>
                        <div className="font-medium text-[var(--color-ink)]">
                          {detail.team.department || "Not specified"}
                        </div>
                      </div>
                      <div>
                        <span className="text-xs text-[var(--color-mute)]">Practice area</span>
                        <div className="font-medium text-[var(--color-ink)]">
                          {detail.team.practice_area || "Not specified"}
                        </div>
                      </div>
                      <div>
                        <span className="text-xs text-[var(--color-mute)]">Description</span>
                        <div className="text-xs text-[var(--color-ink-2)]">
                          {detail.team.description || "No description recorded."}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                  <Card>
                    <CardContent className="flex flex-col gap-2 p-4 text-sm">
                      <div>
                        <span className="text-xs text-[var(--color-mute)]">Primary Team Leader</span>
                        <div className="font-medium text-[var(--color-ink)]">
                          {detail.team.leader_name || "Not appointed"}
                        </div>
                        {detail.team.leader_email ? (
                          <div className="text-xs text-[var(--color-mute)]">
                            {detail.team.leader_email}
                          </div>
                        ) : null}
                      </div>
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <div>
                          <span className="text-xs text-[var(--color-mute)]">Members</span>
                          <div className="text-base font-semibold text-[var(--color-ink)]">
                            {detail.team.member_count}
                          </div>
                        </div>
                        <div>
                          <span className="text-xs text-[var(--color-mute)]">Assigned matters</span>
                          <div className="text-base font-semibold text-[var(--color-ink)]">
                            {detail.assigned_matters.length}
                          </div>
                        </div>
                      </div>
                      <div className="pt-1 text-xs text-[var(--color-mute)]">
                        Created {formatLegalDateTime(detail.team.created_at)} · Updated{" "}
                        {formatLegalDateTime(detail.team.updated_at)}
                      </div>
                    </CardContent>
                  </Card>
                </div>
              ) : null}

              {tab === "leader" ? (
                <div className="flex flex-col gap-4" data-testid="team-panel-leader">
                  <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] p-4">
                    <p className="text-xs font-medium uppercase text-[var(--color-mute)]">
                      Current Primary Team Leader
                    </p>
                    <p className="mt-1 text-sm font-semibold text-[var(--color-ink)]">
                      {detail.team.leader_name || "No Team Leader appointed"}
                    </p>
                    {detail.team.leader_email ? (
                      <p className="text-xs text-[var(--color-mute)]">
                        {detail.team.leader_email}
                      </p>
                    ) : null}
                    <p className="mt-2 text-xs text-[var(--color-mute)]">
                      A Team Leader can add or remove active workspace employees in
                      this team only. Replacing the leader atomically transfers
                      delegated team-management rights from the previous leader to
                      the new leader.
                    </p>
                  </div>
                  {canManage && detail.team.is_active ? (
                    <div className="flex flex-col gap-3 rounded-lg border border-[var(--color-line)] bg-white p-4">
                      <Label htmlFor="replace-team-leader">
                        Appoint or replace primary Team Leader
                      </Label>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          id="replace-team-leader"
                          value={selectedLeaderId}
                          onChange={(event) =>
                            setSelectedLeaderId(event.target.value)
                          }
                          className="min-w-[220px] flex-1 rounded-md border border-[var(--color-border)] bg-white px-3 py-2 text-sm"
                          data-testid="replace-team-leader-select"
                        >
                          <option value="">No primary leader</option>
                          {activeUsers.map((user) => (
                            <option
                              key={user.membership_id}
                              value={user.membership_id}
                            >
                              {user.full_name} ({user.email})
                            </option>
                          ))}
                        </select>
                        <Button
                          type="button"
                          size="sm"
                          disabled={leaderMutation.isPending}
                          onClick={() =>
                            leaderMutation.mutate(selectedLeaderId || null)
                          }
                          data-testid="replace-team-leader-submit"
                        >
                          {leaderMutation.isPending ? (
                            <Loader2
                              className="h-4 w-4 animate-spin"
                              aria-hidden
                            />
                          ) : null}
                          Save Team Leader
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {tab === "members" ? (
                <div className="flex flex-col gap-3" data-testid="team-panel-members">
                  <div className="flex items-center justify-between">
                    <p className="text-xs text-[var(--color-mute)]">
                      {detail.team.member_count} member
                      {detail.team.member_count === 1 ? "" : "s"} in {detail.team.name}
                    </p>
                    {detail.permissions.can_manage_members ? (
                      <TeamMembersDialog
                        team={detail.team}
                        canManageLead={canManage}
                        triggerLabel="Manage members"
                      />
                    ) : null}
                  </div>
                  {detail.team.members.length === 0 ? (
                    <p className="text-sm text-[var(--color-mute)]">
                      No members in this team yet.
                    </p>
                  ) : (
                    <ul className="divide-y divide-[var(--color-line)] rounded-lg border border-[var(--color-line)] bg-white">
                      {detail.team.members.map((member) => (
                        <li
                          key={member.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5"
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-medium text-[var(--color-ink)]">
                                {member.member_name}
                              </span>
                              {member.is_lead ? (
                                <Badge tone="brand">Team Leader</Badge>
                              ) : null}
                            </div>
                            <p className="text-xs text-[var(--color-mute)]">
                              {member.member_email}
                            </p>
                          </div>
                          <span className="text-xs text-[var(--color-mute)]">
                            Added {formatLegalDate(member.created_at)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}

              {tab === "matters" ? (
                <div className="flex flex-col gap-3" data-testid="team-panel-matters">
                  <div className="flex items-center justify-between">
                    <p className="text-xs text-[var(--color-mute)]">
                      {detail.assigned_matters.length} assigned matter
                      {detail.assigned_matters.length === 1 ? "" : "s"}
                    </p>
                    {canManage && detail.team.is_active ? (
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => onOpenAssignMatters(detail.team)}
                        data-testid="team-details-assign-matters"
                      >
                        <Plus className="h-4 w-4" aria-hidden />
                        Assign matters
                      </Button>
                    ) : null}
                  </div>
                  {detail.assigned_matters.length === 0 ? (
                    <p className="text-sm text-[var(--color-mute)]">
                      No matters are assigned to this team yet.
                    </p>
                  ) : (
                    <ul className="max-h-72 overflow-y-auto overscroll-contain divide-y divide-[var(--color-line)] rounded-lg border border-[var(--color-line)] bg-white">
                      {detail.assigned_matters.map((matter) => (
                        <li
                          key={matter.matter_id}
                          className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5"
                          data-testid={`team-assigned-matter-${matter.matter_id}`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-xs font-semibold text-[var(--color-ink)]">
                                {matter.matter_code}
                              </span>
                              <span className="text-sm font-medium text-[var(--color-ink)]">
                                {matter.matter_title}
                              </span>
                              <StatusBadge status={matter.status} />
                              <Badge tone="neutral">
                                {codeLabel(
                                  matter.assignment_source,
                                  ASSIGNMENT_SOURCE_LABELS,
                                )}
                              </Badge>
                            </div>
                            <p className="mt-0.5 text-xs text-[var(--color-mute)]">
                              {matter.client_name || "No client"}
                              {matter.case_number
                                ? ` · Case No: ${matter.case_number}`
                                : ""}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            {canManage ? (
                              <>
                                <select
                                  aria-label={`Access level for ${matter.matter_code}`}
                                  value={matter.access_level}
                                  disabled={updateAccessMutation.isPending}
                                  onChange={(event) =>
                                    updateAccessMutation.mutate({
                                      matterId: matter.matter_id,
                                      accessLevel: event.target
                                        .value as TeamAccessLevel,
                                    })
                                  }
                                  className="rounded-md border border-[var(--color-border)] bg-white px-2 py-1 text-xs"
                                  data-testid={`team-matter-level-${matter.matter_id}`}
                                >
                                  {ACCESS_LEVEL_OPTIONS.map((opt) => (
                                    <option key={opt.value} value={opt.value}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                                {matter.grant_id ? (
                                  <IconButton
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    label={`Remove ${matter.matter_code} from ${detail.team.name}`}
                                    onClick={() => setRemovingMatter(matter)}
                                    data-testid={`team-matter-remove-${matter.matter_id}`}
                                  >
                                    <Trash2 className="h-4 w-4" aria-hidden />
                                  </IconButton>
                                ) : null}
                              </>
                            ) : (
                              <Badge tone="brand">
                                {codeLabel(
                                  matter.access_level,
                                  TEAM_ACCESS_LEVEL_LABELS,
                                )}
                              </Badge>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}

              {tab === "permissions" ? (
                <div className="flex flex-col gap-3" data-testid="team-panel-permissions">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3">
                      <p className="text-xs text-[var(--color-mute)]">Your role on this team</p>
                      <p className="mt-1 text-sm font-semibold text-[var(--color-ink)]">
                        {codeLabel(
                          detail.permissions.viewer_role,
                          TEAM_VIEWER_ROLE_LABELS,
                        )}
                      </p>
                    </div>
                    <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3">
                      <p className="text-xs text-[var(--color-mute)]">Team scoping</p>
                      <p className="mt-1 text-sm font-semibold text-[var(--color-ink)]">
                        {detail.permissions.team_scoping_enabled ? "Enabled" : "Off (metadata)"}
                      </p>
                    </div>
                    <div className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3">
                      <p className="text-xs text-[var(--color-mute)]">Matter access breakdown</p>
                      <p className="mt-1 text-xs font-medium text-[var(--color-ink)]">
                        View: {detail.permissions.access_level_counts.view ?? 0} · Edit:{" "}
                        {detail.permissions.access_level_counts.edit ?? 0} · Manage:{" "}
                        {detail.permissions.access_level_counts.manage ?? 0}
                      </p>
                    </div>
                  </div>
                  <div className="rounded-lg border border-[var(--color-line)] bg-white p-4">
                    <p className="text-xs font-semibold uppercase text-[var(--color-mute)]">
                      Access & delegation rules
                    </p>
                    <ul className="mt-2 list-disc space-y-1.5 pl-5 text-xs text-[var(--color-ink-2)]">
                      {detail.permissions.rules.map((rule) => (
                        <li key={rule}>{rule}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              ) : null}

              {tab === "activity" ? (
                <div className="flex flex-col gap-3" data-testid="team-panel-activity">
                  {detail.activity.length === 0 ? (
                    <p className="text-sm text-[var(--color-mute)]">
                      No team activity recorded yet.
                    </p>
                  ) : (
                    <CappedList
                      items={detail.activity}
                      cap={40}
                      noun="activity events"
                      testId="team-activity-cap"
                    >
                      {(visibleEvents) => (
                        <ul className="max-h-72 overflow-y-auto overscroll-contain divide-y divide-[var(--color-line)] rounded-lg border border-[var(--color-line)] bg-white">
                          {visibleEvents.map((event) => (
                            <li
                              key={event.id}
                              className="flex flex-col gap-1 px-3 py-2.5 sm:flex-row sm:items-start sm:justify-between"
                            >
                              <div className="min-w-0">
                                <p className="text-sm font-medium text-[var(--color-ink)]">
                                  {event.summary}
                                </p>
                                <p className="text-xs text-[var(--color-mute)]">
                                  By {event.actor_name || "System"}
                                  {event.matter_code ? ` · Matter ${event.matter_code}` : ""}
                                </p>
                                {event.previous_value || event.new_value ? (
                                  <p className="text-xs text-[var(--color-ink-2)]">
                                    {event.previous_value ? `Before: ${event.previous_value}` : ""}
                                    {event.previous_value && event.new_value ? " → " : ""}
                                    {event.new_value ? `After: ${event.new_value}` : ""}
                                  </p>
                                ) : null}
                              </div>
                              <span className="shrink-0 font-mono text-xs text-[var(--color-mute)]">
                                {formatLegalDateTime(event.created_at)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </CappedList>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      {removingMatter ? (
        <ConfirmDialog
          open
          onOpenChange={(next) => {
            if (!next) setRemovingMatter(null);
          }}
          title={`Remove "${removingMatter.matter_code}" from ${team.name}?`}
          description="Members who only received access to this matter through this team will lose access. Direct grants and other-team permissions remain untouched."
          confirmLabel="Remove matter access"
          pendingLabel="Removing…"
          onConfirm={() =>
            removeMatterMutation.mutateAsync(removingMatter.matter_id)
          }
          errorFallback="Could not remove matter access."
          testId="remove-team-matter-confirm"
        />
      ) : null}
    </>
  );
}

