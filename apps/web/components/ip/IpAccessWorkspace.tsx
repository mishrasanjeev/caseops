"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import {
  applyIpAccessChange,
  fetchIpAccessPanel,
  listCompanyUsers,
  listTeams,
  previewIpAccessChange,
  type IpAccessChangeInput,
  type IpAccessGrant,
  type IpAccessPreview,
  type IpAccessSubjectType,
  type IpDocket,
} from "@/lib/api/endpoints";
import { apiErrorMessage } from "@/lib/api/config";
import { formatLegalDateTime } from "@/lib/dates";
import { datetimeLocalError, meaningfulTextError } from "@/lib/field-validation";

function toIso(value: string): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function toDateTimeLocal(iso: string | null): string {
  if (!iso) return "";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}T${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`;
}

function accessWindowOrderError(effectiveFrom: string, expiresAt: string): string | null {
  if (!effectiveFrom.trim() || !expiresAt.trim()) return null;
  const start = new Date(effectiveFrom);
  const end = new Date(expiresAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  if (end.getTime() <= start.getTime()) {
    return "Expires at must be later than Effective from.";
  }
  return null;
}

export function IpAccessWorkspace({
  docket,
  onChanged,
  canManage = true,
}: {
  docket: IpDocket;
  onChanged: () => Promise<void>;
  canManage?: boolean;
}) {
  const queryClient = useQueryClient();
  const panel = useQuery({
    queryKey: ["ip", "access", docket.id],
    queryFn: () => fetchIpAccessPanel(docket.id),
  });
  const companyUsers = useQuery({
    queryKey: ["company-users"],
    queryFn: () => listCompanyUsers(),
    staleTime: 5 * 60_000,
  });
  const teams = useQuery({
    queryKey: ["teams", "list"],
    queryFn: () => listTeams(),
    staleTime: 5 * 60_000,
  });
  const [subjectType, setSubjectType] = useState<IpAccessSubjectType>("membership");
  const [subjectId, setSubjectId] = useState("");
  const [changeKind, setChangeKind] = useState<"grant" | "add_wall">("grant");
  const [reason, setReason] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [editingGrantId, setEditingGrantId] = useState<string | null>(null);
  const [editReason, setEditReason] = useState("");
  const [editEffectiveFrom, setEditEffectiveFrom] = useState("");
  const [editExpiresAt, setEditExpiresAt] = useState("");
  const [editReasonTouched, setEditReasonTouched] = useState(false);
  const [pending, setPending] = useState<{
    input: IpAccessChangeInput;
    preview: IpAccessPreview;
  } | null>(null);

  const subjectOptions = useMemo(() => {
    if (subjectType === "team") {
      return (teams.data?.teams ?? [])
        .filter((team) => team.is_active)
        .map((team) => ({ id: team.id, label: `${team.name} (${team.member_count})` }));
    }
    return (companyUsers.data?.users ?? [])
      .filter((user) => user.membership_active && user.user_active)
      .map((user) => ({
        id: user.membership_id,
        label: `${user.full_name} · ${user.email}`,
      }));
  }, [companyUsers.data?.users, subjectType, teams.data?.teams]);

  const preview = useMutation({
    mutationFn: (input: IpAccessChangeInput) =>
      previewIpAccessChange(docket.id, input).then((result) => ({ input, result })),
    onSuccess: ({ input, result }) => setPending({ input, preview: result }),
    onError: (error) =>
      toast.error(apiErrorMessage(error, "The access preview was rejected.")),
  });
  const apply = useMutation({
    mutationFn: ({ input, result }: { input: IpAccessChangeInput; result: IpAccessPreview }) =>
      applyIpAccessChange(docket.id, input, result.preview_token),
    onSuccess: async () => {
      setPending(null);
      setEditingGrantId(null);
      setReason("");
      toast.success("IP access policy updated and invalidation checks scheduled.");
      await queryClient.invalidateQueries({ queryKey: ["ip", "access", docket.id] });
      await onChanged();
    },
    onError: (error) =>
      toast.error(
        apiErrorMessage(
          error,
          "The access change failed. Refresh the preview and complete MFA step-up if required.",
        ),
      ),
  });

  const current = panel.data;
  const reasonError = meaningfulTextError(reason, "Reason for change", { required: true, minLength: 5, maxLength: 500 });
  const windowOrderError = accessWindowOrderError(effectiveFrom, expiresAt);
  const reasonReady = reasonError === null;
  const startEditingGrant = (grant: IpAccessGrant) => {
    if (editingGrantId === grant.id) {
      setEditingGrantId(null);
      return;
    }
    setEditingGrantId(grant.id);
    setEditReason(grant.reason ?? "");
    setEditEffectiveFrom(toDateTimeLocal(grant.effective_from));
    setEditExpiresAt(toDateTimeLocal(grant.expires_at));
    setEditReasonTouched(false);
    setPending(null);
  };
  const editReasonErr = meaningfulTextError(editReason, "Reason for change", {
    required: true,
    minLength: 5,
    maxLength: 500,
  });
  const editEffectiveErr = datetimeLocalError(editEffectiveFrom, "Effective from", { required: false });
  const editExpiresErr = datetimeLocalError(editExpiresAt, "Expires at", { required: false });
  const editWindowOrderErr = accessWindowOrderError(editEffectiveFrom, editExpiresAt);
  const editValid = !editReasonErr && !editEffectiveErr && !editExpiresErr && !editWindowOrderErr;

  const previewPolicy = (restricted: boolean) => {
    if (!current || !reasonReady || !canManage) return;
    preview.mutate({
      action: "set_restricted",
      expectedAccessPolicyVersion: current.access_policy_version,
      reason: reason.trim(),
      restricted,
    });
  };
  const previewSubjectChange = () => {
    if (!current || !reasonReady || !subjectId || windowOrderError || !canManage) return;
    preview.mutate({
      action: changeKind,
      expectedAccessPolicyVersion: current.access_policy_version,
      reason: reason.trim(),
      subjectType,
      subjectId,
      effectiveFrom: toIso(effectiveFrom),
      expiresAt: toIso(expiresAt),
    });
  };
  const previewGrantUpdate = (grantId: string) => {
    setEditReasonTouched(true);
    if (!current || !editValid || !canManage) return;
    preview.mutate({
      action: "update_grant",
      expectedAccessPolicyVersion: current.access_policy_version,
      reason: editReason.trim(),
      grantId,
      effectiveFrom: toIso(editEffectiveFrom),
      expiresAt: toIso(editExpiresAt),
    });
  };
  const previewRevocation = (input: { grantId?: string; wallId?: string }) => {
    if (!current || !reasonReady || !canManage) return;
    preview.mutate({
      action: input.grantId ? "revoke_grant" : "revoke_wall",
      expectedAccessPolicyVersion: current.access_policy_version,
      reason: reason.trim(),
      grantId: input.grantId,
      wallId: input.wallId,
    });
  };

  return (
    <Card className="min-w-0 xl:col-span-2" data-testid="ip-access-workspace">
      <CardHeader>
        <CardTitle as="h3">Internal access and ethical walls</CardTitle>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-5">
        <p className="text-sm text-[var(--color-mute)]">
          IP access is independent from a linked Matter. Every change is previewed, version
          checked, step-up protected, and audited; portal access is managed separately. Linked
          Matter permissions are never copied.
        </p>
        {panel.isPending ? <p className="text-sm">Loading access policy…</p> : null}
        {panel.isError ? (
          <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
            <p className="min-w-0 flex-1 break-words text-sm text-[var(--color-danger-700)]">
              {apiErrorMessage(panel.error, "The access policy could not be loaded.")}
            </p>
            <Button className="w-full sm:w-auto" onClick={() => panel.refetch()}>
              Retry
            </Button>
          </div>
        ) : null}
        {current ? (
          <>
            <div className="grid min-w-0 gap-3 sm:grid-cols-3">
              <AccessMetric
                label="Policy"
                value={current.restricted ? "Restricted" : "Default internal"}
              />
              <AccessMetric
                label="Visible memberships"
                value={String(current.active_internal_membership_count)}
              />
              <AccessMetric
                label="Policy version"
                value={`v${current.access_policy_version}`}
              />
            </div>

            <div className="rounded-lg border border-[var(--color-line)] p-3 text-sm text-[var(--color-warning-700)]">
              Portal grants, access-review campaigns, and emergency access are not created by
              this workflow. Matter and portal access remain separate.
            </div>

            <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <div className="min-w-0 sm:col-span-2 xl:col-span-4">
                <Label htmlFor={`ip-access-reason-${docket.id}`}>Reason for change</Label>
                <Input
                  id={`ip-access-reason-${docket.id}`}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="Conflict cleared, review assignment ended…"
                />
              </div>
              <div className="min-w-0">
                <Label htmlFor={`ip-access-change-${docket.id}`}>Change</Label>
                <select
                  id={`ip-access-change-${docket.id}`}
                  className="h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                  value={changeKind}
                  onChange={(event) =>
                    setChangeKind(event.target.value as "grant" | "add_wall")
                  }
                >
                  <option value="grant">Grant access</option>
                  <option value="add_wall">Add ethical wall</option>
                </select>
              </div>
              <div className="min-w-0">
                <Label htmlFor={`ip-access-subject-type-${docket.id}`}>Subject type</Label>
                <select
                  id={`ip-access-subject-type-${docket.id}`}
                  className="h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                  value={subjectType}
                  onChange={(event) => {
                    setSubjectType(event.target.value as IpAccessSubjectType);
                    setSubjectId("");
                  }}
                >
                  <option value="membership">Person</option>
                  <option value="team">Team</option>
                </select>
              </div>
              <div className="min-w-0 sm:col-span-2">
                <Label htmlFor={`ip-access-subject-${docket.id}`}>Person or team</Label>
                <select
                  id={`ip-access-subject-${docket.id}`}
                  className="h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                  value={subjectId}
                  onChange={(event) => setSubjectId(event.target.value)}
                >
                  <option value="">Select…</option>
                  {subjectOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="min-w-0 sm:col-span-2">
                <Label htmlFor={`ip-access-effective-${docket.id}`}>Effective from</Label>
                <Input
                  id={`ip-access-effective-${docket.id}`}
                  type="datetime-local"
                  value={effectiveFrom}
                  onChange={(event) => setEffectiveFrom(event.target.value)}
                />
              </div>
              <div className="min-w-0 sm:col-span-2">
                <Label htmlFor={`ip-access-expires-${docket.id}`}>Expires at</Label>
                <Input
                  id={`ip-access-expires-${docket.id}`}
                  type="datetime-local"
                  value={expiresAt}
                  aria-invalid={windowOrderError ? true : undefined}
                  aria-describedby={windowOrderError ? `ip-access-expires-error-${docket.id}` : undefined}
                  onChange={(event) => setExpiresAt(event.target.value)}
                />
                {windowOrderError ? (
                  <p id={`ip-access-expires-error-${docket.id}`} role="alert" className="mt-1 text-xs text-[var(--color-danger-text)]">
                    {windowOrderError}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="flex min-w-0 w-full flex-col gap-2 sm:flex-row sm:flex-wrap">
              <Button
                className="w-full sm:w-auto"
                onClick={previewSubjectChange}
                disabled={!canManage || !reasonReady || !subjectId || Boolean(windowOrderError) || preview.isPending}
              >
                {preview.isPending
                  ? "Previewing access change..."
                  : `Preview ${changeKind === "grant" ? "grant" : "ethical wall"}`}
              </Button>
              <Button
                className="w-full sm:w-auto"
                variant="secondary"
                onClick={() => previewPolicy(!current.restricted)}
                disabled={!canManage || !reasonReady || preview.isPending}
              >
                {preview.isPending
                  ? "Previewing access change..."
                  : `Preview ${current.restricted ? "default access" : "restricted access"}`}
              </Button>
            </div>

            {preview.isPending ? (
              <p className="text-sm text-[var(--color-mute)]" role="status">
                Calculating the affected people, documents, and queued deliveries...
              </p>
            ) : null}

            <AccessHistory
              title="Grant history"
              canManage={canManage}
              rows={current.grants.map((row) => ({
                id: row.id,
                label: row.subject_label,
                detail: `${row.subject_type} · ${row.reason ?? "No reason recorded"}`,
                revokedAt: row.revoked_at,
                effectiveFrom: row.effective_from,
                expiresAt: row.expires_at,
              }))}
              reasonReady={reasonReady}
              onRevoke={(id) => previewRevocation({ grantId: id })}
              editingId={editingGrantId}
              onEdit={(id) => {
                const grant = current.grants.find((item) => item.id === id);
                if (grant) startEditingGrant(grant);
              }}
              renderEditForm={(row) => (
                <form
                  aria-label={`Edit grant for ${row.label}`}
                  data-testid={`ip-access-grant-edit-${row.id}`}
                  noValidate
                  className="mt-3 grid min-w-0 gap-3 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3 sm:grid-cols-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    previewGrantUpdate(row.id);
                  }}
                >
                  <div className="min-w-0 sm:col-span-2">
                    <Label htmlFor={`ip-grant-edit-reason-${row.id}`}>Reason for change</Label>
                    <Input
                      id={`ip-grant-edit-reason-${row.id}`}
                      value={editReason}
                      maxLength={500}
                      aria-invalid={editReasonErr && (editReasonTouched || editReason.length > 0) ? true : undefined}
                      aria-describedby={editReasonErr && (editReasonTouched || editReason.length > 0) ? `ip-grant-edit-reason-error-${row.id}` : undefined}
                      onBlur={() => setEditReasonTouched(true)}
                      onChange={(event) => setEditReason(event.target.value)}
                    />
                    {editReasonErr && (editReasonTouched || editReason.length > 0) ? (
                      <p id={`ip-grant-edit-reason-error-${row.id}`} className="mt-1 text-xs text-[var(--color-danger-text)]">
                        {editReasonErr}
                      </p>
                    ) : null}
                  </div>
                  <div className="min-w-0">
                    <Label htmlFor={`ip-grant-edit-effective-${row.id}`}>Effective from</Label>
                    <Input
                      id={`ip-grant-edit-effective-${row.id}`}
                      type="datetime-local"
                      value={editEffectiveFrom}
                      aria-invalid={editEffectiveErr ? true : undefined}
                      onChange={(event) => setEditEffectiveFrom(event.target.value)}
                    />
                    {editEffectiveErr ? (
                      <p className="mt-1 text-xs text-[var(--color-danger-text)]">{editEffectiveErr}</p>
                    ) : null}
                  </div>
                  <div className="min-w-0">
                    <Label htmlFor={`ip-grant-edit-expires-${row.id}`}>Expires at</Label>
                    <Input
                      id={`ip-grant-edit-expires-${row.id}`}
                      type="datetime-local"
                      value={editExpiresAt}
                      aria-invalid={editExpiresErr || editWindowOrderErr ? true : undefined}
                      aria-describedby={editExpiresErr || editWindowOrderErr ? `ip-grant-edit-expires-error-${row.id}` : undefined}
                      onChange={(event) => setEditExpiresAt(event.target.value)}
                    />
                    {editExpiresErr || editWindowOrderErr ? (
                      <p id={`ip-grant-edit-expires-error-${row.id}`} role="alert" className="mt-1 text-xs text-[var(--color-danger-text)]">
                        {editExpiresErr ?? editWindowOrderErr}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex min-w-0 flex-wrap gap-2 sm:col-span-2">
                    <Button
                      type="submit"
                      size="sm"
                      disabled={!editValid || preview.isPending}
                    >
                      {preview.isPending ? "Previewing update..." : "Preview grant update"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={preview.isPending}
                      onClick={() => setEditingGrantId(null)}
                    >
                      Cancel
                    </Button>
                  </div>
                </form>
              )}
            />
            <AccessHistory
              title="Ethical-wall history"
              canManage={canManage}
              rows={current.walls.map((row) => ({
                id: row.id,
                label: row.subject_label,
                detail: `${row.subject_type} · ${row.reason ?? "No reason recorded"}`,
                revokedAt: row.revoked_at,
                effectiveFrom: row.effective_from,
                expiresAt: row.expires_at,
              }))}
              reasonReady={reasonReady}
              onRevoke={(id) => previewRevocation({ wallId: id })}
            />
          </>
        ) : null}

        {pending ? (
          <div
            className="min-w-0 rounded-lg border border-[var(--color-brand-500)] bg-[var(--color-brand-50)] p-4"
            data-testid="ip-access-preview"
          >
            <div className="font-semibold">Confirm previewed access change</div>
            <div className="mt-2 grid min-w-0 gap-2 text-sm sm:grid-cols-4">
              <span>Gains: {pending.preview.visibility_gain_count}</span>
              <span>Losses: {pending.preview.visibility_loss_count}</span>
              <span>Documents: {pending.preview.document_count}</span>
              <span>
                Queued deliveries: {pending.preview.queued_delivery_recheck_count}
              </span>
            </div>
            {pending.preview.affected_memberships.length ? (
              <ul className="mt-3 list-disc space-y-1 pl-5 text-sm">
                {pending.preview.affected_memberships.map((row) => (
                  <li key={row.membership_id} className="break-words">
                    {row.label}: {row.before_visible ? "visible" : "hidden"} →{" "}
                    {row.after_visible ? "visible" : "hidden"}
                  </li>
                ))}
              </ul>
            ) : null}
            {pending.preview.warnings.map((warning) => (
              <p key={warning} className="mt-2 break-words text-sm text-[var(--color-warning-900)]">
                {warning}
              </p>
            ))}
            <p className="mt-2 text-xs text-[var(--color-mute)]">
              MFA step-up is required when your tenant policy or enrollment requires it.
            </p>
            <div className="mt-3 flex min-w-0 w-full flex-col gap-2 sm:flex-row sm:flex-wrap">
              <Button
                className="w-full sm:w-auto"
                onClick={() => apply.mutate({ input: pending.input, result: pending.preview })}
                disabled={apply.isPending}
              >
                Apply access change
              </Button>
              <Button
                className="w-full sm:w-auto"
                variant="secondary"
                onClick={() => setPending(null)}
                disabled={apply.isPending}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function AccessMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-md bg-[var(--color-bg-2)] p-3">
      <div className="text-xs font-semibold text-[var(--color-mute)]">
        {label}
      </div>
      <div className="mt-1 break-words font-semibold">{value}</div>
    </div>
  );
}

function AccessHistory({
  title,
  canManage,
  rows,
  reasonReady,
  onRevoke,
  editingId,
  onEdit,
  renderEditForm,
}: {
  title: string;
  canManage: boolean;
  rows: Array<{
    id: string;
    label: string;
    detail: string;
    revokedAt: string | null;
    effectiveFrom?: string | null;
    expiresAt: string | null;
  }>;
  reasonReady: boolean;
  onRevoke: (id: string) => void;
  editingId?: string | null;
  onEdit?: (id: string) => void;
  renderEditForm?: (row: {
    id: string;
    label: string;
    detail: string;
    revokedAt: string | null;
    effectiveFrom?: string | null;
    expiresAt: string | null;
  }) => React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <div className="text-sm font-semibold">{title}</div>
      <div className="mt-2 flex min-w-0 flex-col gap-2">
        {rows.length === 0 ? (
          <p className="text-sm text-[var(--color-mute)]">No history yet.</p>
        ) : (
          rows.map((row) => (
            <div
              key={row.id}
              className="flex min-w-0 flex-col gap-2 rounded-md border border-[var(--color-line)] p-3"
            >
              <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="break-words text-sm font-semibold">{row.label}</div>
                  <div className="mt-1 break-words text-xs text-[var(--color-mute)]">
                    {row.detail}
                    {row.effectiveFrom ? ` · effective ${formatLegalDateTime(row.effectiveFrom)}` : ""}
                    {row.expiresAt ? ` · expires ${formatLegalDateTime(row.expiresAt)}` : ""}
                  </div>
                </div>
                {row.revokedAt ? (
                  <span className="text-xs font-semibold text-[var(--color-mute)]">Revoked</span>
                ) : canManage ? (
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    {onEdit ? (
                      <IconButton
                        type="button"
                        label={`Edit grant for ${row.label}`}
                        size="sm"
                        variant="outline"
                        className="h-8 w-8 shrink-0 p-0"
                        onClick={() => onEdit(row.id)}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden />
                      </IconButton>
                    ) : null}
                    <Button
                      className="w-full sm:w-auto"
                      size="sm"
                      variant="secondary"
                      onClick={() => onRevoke(row.id)}
                      disabled={!reasonReady}
                      aria-label={`Preview revoke access for ${row.label}`}
                    >
                      Preview revoke
                    </Button>
                  </div>
                ) : null}
              </div>
              {canManage && !row.revokedAt && editingId === row.id && renderEditForm ? renderEditForm(row) : null}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
