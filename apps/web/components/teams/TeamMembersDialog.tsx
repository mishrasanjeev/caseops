"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Search, Shield, Trash2, UserPlus, Users } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PersonPicker } from "@/components/ui/PersonPicker";
import { apiErrorMessage, isApiErrorShape } from "@/lib/api/config";
import {
  addTeamMember,
  listCompanyUsers,
  removeTeamMember,
  updateTeamMemberLead,
  type Team,
  type TeamListResult,
} from "@/lib/api/endpoints";
import { listTeamEligibleMembers } from "@/lib/api/teams-workflow";
import { useCapability } from "@/lib/capabilities";

type MembershipChange =
  | { action: "add"; membershipId: string; isLead: boolean }
  | { action: "lead"; teamMembershipId: string; isLead: boolean }
  | { action: "remove"; membershipId: string; teamMembershipId: string };

export function TeamMembersDialog({
  team,
  canManageLead: canManageLeadProp,
  triggerLabel = "Members",
}: {
  team: Team;
  canManageLead?: boolean;
  triggerLabel?: string;
}) {
  const hasTeamsManage = useCapability("teams:manage");
  const canManageLead = canManageLeadProp ?? hasTeamsManage;
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [membershipId, setMembershipId] = useState("");
  const [isLead, setIsLead] = useState(false);
  const [memberSearch, setMemberSearch] = useState("");
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [leadIntent, setLeadIntent] = useState<{ teamMembershipId: string; isLead: boolean } | null>(null);
  const fieldId = `team-member-${team.id}`;

  const directory = useQuery({
    queryKey: ["company-users"],
    queryFn: () => listCompanyUsers(),
    enabled: open && canManageLead,
    staleTime: 5 * 60_000,
  });

  const eligibleDirectory = useQuery({
    queryKey: ["teams", team.id, "eligible-members", memberSearch.trim()],
    queryFn: ({ signal }) =>
      listTeamEligibleMembers(team.id, memberSearch.trim(), { signal }),
    enabled: open && !canManageLead,
    staleTime: 60_000,
  });

  const eligibleCandidates = (eligibleDirectory.data?.members ?? []).filter(
    (candidate) =>
      !candidate.is_already_member &&
      !team.members.some((member) => member.membership_id === candidate.membership_id),
  );

  const selectedIsValid = canManageLead
    ? !directory.isError &&
      Boolean(
        directory.data?.users.some(
          (user) =>
            user.membership_id === membershipId &&
            user.membership_active &&
            user.user_active &&
            !team.members.some((member) => member.membership_id === user.membership_id),
        ),
      )
    : !eligibleDirectory.isError &&
      eligibleCandidates.some((candidate) => candidate.membership_id === membershipId);

  const change = useMutation({
    retry: false,
    mutationFn: (input: MembershipChange) => {
      switch (input.action) {
        case "remove":
          return removeTeamMember({
            teamId: team.id,
            membershipId: input.membershipId,
            expectedTeamMembershipId: input.teamMembershipId,
          });
        case "lead":
          return updateTeamMemberLead({
            teamId: team.id,
            teamMembershipId: input.teamMembershipId,
            isLead: input.isLead,
          });
        case "add":
          return addTeamMember({
            teamId: team.id,
            membershipId: input.membershipId,
            isLead: canManageLead ? input.isLead : false,
          });
      }
    },
    onSuccess: async (updated, input) => {
      queryClient.setQueryData<TeamListResult>(["teams", "list"], (current) =>
        current
          ? { ...current, teams: current.teams.map((row) => row.id === updated.id ? updated : row) }
          : current,
      );
      if (input.action === "add") {
        setMembershipId("");
        setIsLead(false);
        toast.success("Member added to team.");
      } else if (input.action === "remove") {
        toast.success("Member removed from team.");
      } else {
        toast.success(
          input.isLead ? "Member promoted to Team Leader." : "Team Leader role removed.",
        );
      }
      setRemoveId(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["teams", "list"] }),
        queryClient.invalidateQueries({ queryKey: ["teams", "detail", team.id] }),
        queryClient.invalidateQueries({ queryKey: ["teams", team.id, "eligible-members"] }),
      ]);
    },
    onError: async (error, input) => {
      setLeadIntent(null);
      if (
        input.action !== "add" && isApiErrorShape(error) &&
        (error.status === 409 || error.status === 404)
      ) {
        setRemoveId(null);
        await queryClient.invalidateQueries({ queryKey: ["teams", "list"] });
      }
    },
    onSettled: () => setLeadIntent(null),
  });
  const busy = change.isPending || leadIntent !== null;
  const writesDisabled = busy || !team.is_active;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        setOpen(next);
        if (!next) {
          setMembershipId("");
          setIsLead(false);
          setMemberSearch("");
          setRemoveId(null);
          change.reset();
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={!team.is_active} aria-label={`Manage members of ${team.name}`}>
          <Users className="h-4 w-4" aria-hidden />
          {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Members of {team.name}</DialogTitle>
          <DialogDescription>
            {canManageLead
              ? "Membership changes automatically update access to this team's assigned matters."
              : "As Team Leader, you can add or remove active workspace employees in your team. Matter access follows team membership automatically."}
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-w-0 flex-col gap-5" aria-busy={busy}>
          {change.isError ? (
            <p role="alert" className="break-words text-sm text-[var(--color-danger-text)]">
              {apiErrorMessage(change.error, "The membership change could not be saved.")}
            </p>
          ) : null}
          <form
            className="flex min-w-0 flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!selectedIsValid || writesDisabled) return;
              change.mutate({
                action: "add",
                membershipId,
                isLead: canManageLead ? isLead : false,
              });
            }}
          >
            {canManageLead ? (
              <div className="flex min-w-0 flex-col gap-2">
                <Label htmlFor={fieldId}>Colleague</Label>
                <PersonPicker
                  id={fieldId}
                  value={membershipId}
                  onChange={setMembershipId}
                  excludeMembershipIds={team.members.map((member) => member.membership_id)}
                  emptyText="All active colleagues are already members."
                  disabled={writesDisabled}
                />
              </div>
            ) : (
              <div className="flex min-w-0 flex-col gap-2">
                <Label htmlFor={`${fieldId}-search`}>Search active workspace employees</Label>
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-[var(--color-mute)]"
                    aria-hidden
                  />
                  <Input
                    id={`${fieldId}-search`}
                    value={memberSearch}
                    onChange={(event) => setMemberSearch(event.target.value)}
                    placeholder="Search by name, email, or department"
                    className="pl-8"
                    disabled={writesDisabled}
                    data-testid="team-leader-member-search"
                  />
                </div>
                <Label htmlFor={fieldId}>Colleague</Label>
                <select
                  id={fieldId}
                  value={membershipId}
                  onChange={(event) => setMembershipId(event.target.value)}
                  disabled={writesDisabled || eligibleDirectory.isPending}
                  className="w-full min-w-0 max-w-full truncate rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm"
                  data-testid="team-leader-member-select"
                >
                  <option value="">
                    {eligibleDirectory.isPending
                      ? "Loading active employees…"
                      : eligibleCandidates.length === 0
                        ? "No matching active employees available"
                        : "Select an active employee"}
                  </option>
                  {eligibleCandidates.map((candidate) => (
                    <option key={candidate.membership_id} value={candidate.membership_id}>
                      {candidate.full_name} ({candidate.email})
                      {candidate.department ? ` — ${candidate.department}` : ""}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
              {canManageLead ? (
                <label className="inline-flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={isLead} disabled={writesDisabled} onChange={(event) => setIsLead(event.target.checked)} />
                  Team lead
                </label>
              ) : (
                <span className="text-xs text-[var(--color-mute)]">
                  Only workspace owners can appoint or replace Team Leaders.
                </span>
              )}
              <Button type="submit" className="w-full sm:w-auto" disabled={!selectedIsValid || writesDisabled}>
                {busy && change.variables?.action === "add" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <UserPlus className="h-4 w-4" aria-hidden />}
                Add member
              </Button>
            </div>
          </form>
          {team.members.length === 0 ? <p className="text-sm text-[var(--color-mute)]">No members yet.</p> : (
            <ul className="flex min-w-0 flex-col divide-y divide-[var(--color-line)]" aria-label="Team members">
              {team.members.map((member) => (
                <li key={member.id} className="flex min-w-0 flex-col gap-3 py-3" data-testid={`team-member-${member.membership_id}`}>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="break-words text-sm font-medium">{member.member_name}</p>
                      {member.is_lead ? (
                        <Badge tone="brand">
                          <Shield className="mr-1 inline h-3 w-3" aria-hidden />
                          Team Leader
                        </Badge>
                      ) : null}
                    </div>
                    <p className="break-all text-xs text-[var(--color-mute)]">{member.member_email}</p>
                  </div>
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
                    {canManageLead ? (
                      <label className="inline-flex min-w-0 items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={leadIntent?.teamMembershipId === member.id ? leadIntent.isLead : member.is_lead}
                          disabled={writesDisabled}
                          aria-label={`Team lead for ${member.member_name}`}
                          onChange={(event) => {
                            if (writesDisabled) return;
                            const nextLead = event.target.checked;
                            setLeadIntent({ teamMembershipId: member.id, isLead: nextLead });
                            change.mutate({ action: "lead", teamMembershipId: member.id, isLead: nextLead });
                          }}
                        />
                        Team lead
                      </label>
                    ) : (
                      <span className="text-xs text-[var(--color-mute)]">
                        {member.is_lead ? "Primary Team Leader" : "Team Member"}
                      </span>
                    )}
                    {canManageLead || !member.is_lead ? (
                      <Button type="button" variant="ghost" size="sm" disabled={writesDisabled} onClick={() => setRemoveId(member.id)} aria-label={`Remove ${member.member_name} from team`}>
                        <Trash2 className="h-4 w-4" aria-hidden />
                        Remove
                      </Button>
                    ) : null}
                  </div>
                  {removeId === member.id ? (
                    <div role="group" aria-label={`Confirm removal of ${member.member_name}`} className="flex min-w-0 flex-col gap-2">
                      <p className="text-sm">
                        Remove {member.member_name} from {team.name}? Access inherited only from this team will be withdrawn; direct and other-team access remains.
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" size="sm" disabled={writesDisabled} onClick={() => change.mutate({ action: "remove", membershipId: member.membership_id, teamMembershipId: member.id })}>Remove member</Button>
                        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setRemoveId(null)}>Cancel</Button>
                      </div>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

