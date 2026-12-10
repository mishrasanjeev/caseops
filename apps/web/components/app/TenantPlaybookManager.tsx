"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, BookOpen, Plus, Save } from "lucide-react";
import { useId, useState } from "react";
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
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage } from "@/lib/api/config";
import {
  createTenantPlaybook,
  createTenantPlaybookRule,
  fetchTenantPlaybook,
  listAllTenantPlaybooks,
  type TenantPlaybookDetail,
  type TenantPlaybookSeverity,
  updateTenantPlaybook,
  updateTenantPlaybookRule,
} from "@/lib/api/contracts";
import { codeLabel } from "@/lib/display-labels";

/**
 * Clause types the clause extractor assigns (services/contract_intelligence.py
 * _ExtractedClause). A rule matches clauses whose type is exactly equal, so
 * these are offered as suggestions; a manually recorded clause type can still
 * be typed.
 */
export const EXTRACTED_CLAUSE_TYPES = [
  "limitation_of_liability", "indemnity", "governing_law", "arbitration", "term_and_renewal",
  "termination", "payment", "confidentiality", "intellectual_property", "data_protection",
  "force_majeure", "subcontracting", "non_solicit", "warranties", "notices", "other",
] as const;

// Server bounds: schemas/contracts.py TenantPlaybook*Request. The server
// counts characters before trimming; the form trims first, so it is never
// looser than the server.
const NAME_MAX = 255;
const DESCRIPTION_MAX = 2000;
const CLAUSE_TYPE_MAX = 120;
const POSITION_MAX = 2000;
const KEYWORD_MAX = 255;

const SEVERITIES: { value: TenantPlaybookSeverity; label: string }[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];

const PLAYBOOKS_KEY = ["contracts", "tenant-playbooks"] as const;
const SELECT_CLASS = "mt-1 h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm";

type RuleDraft = {
  rule_name: string; clause_type: string; expected_position: string;
  keyword_pattern: string; fallback_text: string; severity: TenantPlaybookSeverity;
};
const EMPTY_RULE: RuleDraft = {
  rule_name: "", clause_type: "", expected_position: "", keyword_pattern: "", fallback_text: "", severity: "medium",
};

function tooShort(value: string) {
  return value.trim().length < 2;
}

/**
 * Create, rename, describe, archive and restore tenant contract playbooks and
 * add or archive their rules. Writes need contracts:manage_rules; the caller
 * renders this only for that capability.
 */
export function TenantPlaybookManager({ triggerLabel = "Manage playbooks" }: { triggerLabel?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" data-testid="tenant-playbook-manage">
          <BookOpen className="h-4 w-4 shrink-0" aria-hidden /> {triggerLabel}
        </Button>
      </DialogTrigger>
      {open ? (
        <DialogContent className="min-w-0 max-w-3xl rounded-lg p-4 sm:p-6">
          <DialogHeader className="min-w-0 pr-8">
            <DialogTitle className="text-base tracking-normal">Tenant contract playbooks</DialogTitle>
            <DialogDescription>
              Your firm&apos;s preferred position per clause type. Contracts are compared rule by rule against
              the clauses extracted from them.
            </DialogDescription>
          </DialogHeader>
          <ManagerBody />
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

function ManagerBody() {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<string | "new" | null>(null);
  const list = useQuery({ queryKey: [...PLAYBOOKS_KEY, "all"], queryFn: listAllTenantPlaybooks });
  const playbooks = list.data ?? [];
  const current = selected ?? (list.isSuccess ? (playbooks[0]?.id ?? "new") : null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: PLAYBOOKS_KEY });

  return (
    <div className="grid min-w-0 gap-4 sm:grid-cols-[13rem_minmax(0,1fr)]">
      <nav aria-label="Playbooks" className="flex min-w-0 flex-col gap-2">
        <Button size="sm" variant={current === "new" ? "selected" : "outline"} onClick={() => setSelected("new")}>
          <Plus className="h-4 w-4 shrink-0" aria-hidden /> New playbook
        </Button>
        {list.isError ? <p role="alert" className="text-xs text-[var(--color-danger-500)]">
          {apiErrorMessage(list.error, "Could not load playbooks.")}</p> : null}
        <ul className="flex min-w-0 flex-col gap-1">
          {playbooks.map((pb) => (
            <li key={pb.id} className="min-w-0">
              <button
                type="button"
                aria-current={current === pb.id ? "true" : undefined}
                onClick={() => setSelected(pb.id)}
                className={`w-full min-w-0 rounded-md border px-2 py-1.5 text-left text-sm ${current === pb.id
                  ? "border-[var(--color-ink)] bg-[var(--color-bg-2)]" : "border-[var(--color-line)] bg-white"}`}
              >
                <span className="block break-words font-medium">{pb.name}</span>
                <span className="block text-xs text-[var(--color-mute)]">
                  {pb.is_archived ? "Archived · " : ""}{pb.active_rule_count} active rule{pb.active_rule_count === 1 ? "" : "s"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0">
        {current === "new" ? (
          <CreatePlaybookForm onCreated={async (id) => { await refresh(); setSelected(id); }} />
        ) : current ? (
          <PlaybookDetail key={current} playbookId={current} onChanged={refresh} />
        ) : null}
      </div>
    </div>
  );
}

function CreatePlaybookForm({ onCreated }: { onCreated: (id: string) => Promise<void> }) {
  const id = useId();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const mutation = useMutation({
    mutationFn: () => createTenantPlaybook({ name: name.trim(), description: description.trim() || null }),
    onSuccess: async (created) => {
      toast.success("Playbook created. Add its rules next.");
      await onCreated(created.id);
    },
  });
  return (
    <form className="flex min-w-0 flex-col gap-3" noValidate aria-label="New playbook" onSubmit={(event) => {
      event.preventDefault();
      if (!tooShort(name)) mutation.mutate();
    }}>
      <h3 className="text-sm font-semibold">New playbook</h3>
      <fieldset disabled={mutation.isPending} className="flex min-w-0 flex-col gap-3">
        <div className="min-w-0"><Label htmlFor={`${id}-name`}>Playbook name</Label>
          <Input id={`${id}-name`} className="mt-1" maxLength={NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div className="min-w-0"><Label htmlFor={`${id}-description`}>Description (optional)</Label>
          <Textarea id={`${id}-description`} className="mt-1" rows={2} maxLength={DESCRIPTION_MAX} value={description}
            onChange={(e) => setDescription(e.target.value)} /></div>
      </fieldset>
      {mutation.isError ? <p role="alert" className="text-sm text-[var(--color-danger-500)]">
        {apiErrorMessage(mutation.error, "Could not create the playbook.")}</p> : null}
      <div><Button size="sm" type="submit" disabled={mutation.isPending || tooShort(name)}>
        <Save className="h-4 w-4 shrink-0" aria-hidden />{mutation.isPending ? "Creating..." : "Create playbook"}</Button></div>
    </form>
  );
}

function PlaybookDetail({ playbookId, onChanged }: { playbookId: string; onChanged: () => Promise<unknown> }) {
  const queryClient = useQueryClient();
  const detailKey = [...PLAYBOOKS_KEY, "detail", playbookId];
  const detail = useQuery({ queryKey: detailKey, queryFn: () => fetchTenantPlaybook(playbookId) });
  const afterWrite = async () => {
    await queryClient.invalidateQueries({ queryKey: detailKey });
    await onChanged();
  };
  const archive = useMutation({
    mutationFn: (isArchived: boolean) => updateTenantPlaybook(playbookId, { is_archived: isArchived }),
    onSuccess: afterWrite,
  });
  const ruleArchive = useMutation({
    mutationFn: ({ ruleId, isArchived }: { ruleId: string; isArchived: boolean }) =>
      updateTenantPlaybookRule(playbookId, ruleId, { is_archived: isArchived }),
    onSuccess: afterWrite,
  });

  if (detail.isPending) return <p className="text-sm text-[var(--color-mute)]">Loading playbook...</p>;
  if (detail.isError) {
    return <p role="alert" className="text-sm text-[var(--color-danger-500)]">
      {apiErrorMessage(detail.error, "Could not load this playbook.")}</p>;
  }
  const playbook = detail.data;
  const rules = [...playbook.rules].sort((a, b) => Number(a.is_archived) - Number(b.is_archived));
  const writeError = archive.error ?? ruleArchive.error;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PlaybookHeaderForm key={playbook.updated_at} playbook={playbook} onSaved={afterWrite} />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" disabled={archive.isPending}
          onClick={() => archive.mutate(!playbook.is_archived)}>
          {playbook.is_archived
            ? <><ArchiveRestore className="h-4 w-4 shrink-0" aria-hidden /> Restore playbook</>
            : <><Archive className="h-4 w-4 shrink-0" aria-hidden /> Archive playbook</>}
        </Button>
        <span className="text-xs text-[var(--color-mute)]">
          {playbook.is_archived
            ? "Archived playbooks are not offered for comparison."
            : "Archiving removes it from the comparison list; it can be restored."}
        </span>
      </div>
      {writeError ? <p role="alert" className="text-sm text-[var(--color-danger-500)]">
        {apiErrorMessage(writeError, "Could not save the change.")}</p> : null}
      <section aria-label="Rules" className="flex min-w-0 flex-col gap-2">
        <h3 className="text-sm font-semibold">Rules ({playbook.active_rule_count} active)</h3>
        {rules.length === 0 ? (
          <p className="text-sm text-[var(--color-mute)]">
            No rules yet. A playbook without active rules produces no findings; add one below.
          </p>
        ) : (
          <ul className="flex min-w-0 flex-col gap-2">
            {rules.map((rule) => (
              <li key={rule.id} className={`min-w-0 rounded-md border border-[var(--color-line)] p-3 text-sm ${rule.is_archived ? "opacity-70" : ""}`}>
                <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 break-words">
                    <div className="font-medium">{rule.rule_name}</div>
                    <div className="text-xs text-[var(--color-mute)]">
                      <span className="font-mono">{rule.clause_type}</span> · {codeLabel(rule.severity)} severity
                      {rule.keyword_pattern ? <> · expects &ldquo;{rule.keyword_pattern}&rdquo;</> : null}
                      {rule.is_archived ? " · archived" : ""}
                    </div>
                  </div>
                  <Button size="sm" variant="ghost" disabled={ruleArchive.isPending}
                    aria-label={`${rule.is_archived ? "Restore" : "Archive"} rule ${rule.rule_name}`}
                    onClick={() => ruleArchive.mutate({ ruleId: rule.id, isArchived: !rule.is_archived })}>
                    {rule.is_archived ? "Restore" : "Archive"}
                  </Button>
                </div>
                <p className="mt-1 whitespace-pre-wrap break-words text-[var(--color-ink-2)]">{rule.expected_position}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
      <AddRuleForm playbookId={playbookId} onAdded={afterWrite} />
    </div>
  );
}

function PlaybookHeaderForm({ playbook, onSaved }: { playbook: TenantPlaybookDetail; onSaved: () => Promise<unknown> }) {
  const id = useId();
  const [name, setName] = useState(playbook.name);
  const [description, setDescription] = useState(playbook.description ?? "");
  const patch: { name?: string; description?: string } = {};
  if (name.trim() !== playbook.name) patch.name = name.trim();
  if (description.trim() !== (playbook.description ?? "")) patch.description = description.trim();
  const mutation = useMutation({ mutationFn: () => updateTenantPlaybook(playbook.id, patch), onSuccess: onSaved });
  return (
    <form className="flex min-w-0 flex-col gap-3" noValidate aria-label="Playbook details" onSubmit={(event) => {
      event.preventDefault();
      if (!tooShort(name) && Object.keys(patch).length) mutation.mutate();
    }}>
      <fieldset disabled={mutation.isPending} className="flex min-w-0 flex-col gap-3">
        <div className="min-w-0"><Label htmlFor={`${id}-name`}>Playbook name</Label>
          <Input id={`${id}-name`} className="mt-1" maxLength={NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div className="min-w-0"><Label htmlFor={`${id}-description`}>Description</Label>
          <Textarea id={`${id}-description`} className="mt-1" rows={2} maxLength={DESCRIPTION_MAX} value={description}
            onChange={(e) => setDescription(e.target.value)} /></div>
      </fieldset>
      {mutation.isError ? <p role="alert" className="text-sm text-[var(--color-danger-500)]">
        {apiErrorMessage(mutation.error, "Could not save the playbook.")}</p> : null}
      <div><Button size="sm" type="submit" variant="outline"
        disabled={mutation.isPending || tooShort(name) || !Object.keys(patch).length}>
        <Save className="h-4 w-4 shrink-0" aria-hidden />{mutation.isPending ? "Saving..." : "Save playbook"}</Button></div>
    </form>
  );
}

function AddRuleForm({ playbookId, onAdded }: { playbookId: string; onAdded: () => Promise<unknown> }) {
  const id = useId();
  const [draft, setDraft] = useState<RuleDraft>(EMPTY_RULE);
  const set = (key: keyof RuleDraft, value: string) => setDraft((current) => ({ ...current, [key]: value }));
  const invalid = tooShort(draft.rule_name) || tooShort(draft.clause_type) || tooShort(draft.expected_position);
  const mutation = useMutation({
    mutationFn: () => createTenantPlaybookRule(playbookId, {
      rule_name: draft.rule_name.trim(),
      clause_type: draft.clause_type.trim(),
      expected_position: draft.expected_position.trim(),
      keyword_pattern: draft.keyword_pattern.trim() || null,
      fallback_text: draft.fallback_text.trim() || null,
      severity: draft.severity,
    }),
    onSuccess: async () => {
      setDraft(EMPTY_RULE);
      toast.success("Rule added.");
      await onAdded();
    },
  });
  return (
    <form className="flex min-w-0 flex-col gap-3 rounded-md border border-[var(--color-line)] p-3" noValidate
      aria-label="Add rule" onSubmit={(event) => {
        event.preventDefault();
        if (!invalid) mutation.mutate();
      }}>
      <h3 className="text-sm font-semibold">Add rule</h3>
      <fieldset disabled={mutation.isPending} className="grid min-w-0 gap-3 sm:grid-cols-2">
        <div className="min-w-0"><Label htmlFor={`${id}-rule-name`}>Rule name</Label>
          <Input id={`${id}-rule-name`} className="mt-1" maxLength={NAME_MAX} value={draft.rule_name}
            onChange={(e) => set("rule_name", e.target.value)} /></div>
        <div className="min-w-0"><Label htmlFor={`${id}-clause-type`}>Clause type</Label>
          <Input id={`${id}-clause-type`} className="mt-1 font-mono" list={`${id}-clause-types`} maxLength={CLAUSE_TYPE_MAX}
            autoComplete="off" value={draft.clause_type} onChange={(e) => set("clause_type", e.target.value)}
            aria-describedby={`${id}-clause-type-hint`} />
          <datalist id={`${id}-clause-types`}>
            {EXTRACTED_CLAUSE_TYPES.map((type) => <option key={type} value={type} />)}
          </datalist>
          <p id={`${id}-clause-type-hint`} className="mt-1 text-xs text-[var(--color-mute)]">
            Must equal the clause type on the contract&apos;s clauses, for example indemnity.</p></div>
        <div className="min-w-0 sm:col-span-2"><Label htmlFor={`${id}-position`}>Expected position</Label>
          <Textarea id={`${id}-position`} className="mt-1" rows={2} maxLength={POSITION_MAX} value={draft.expected_position}
            onChange={(e) => set("expected_position", e.target.value)} /></div>
        <div className="min-w-0"><Label htmlFor={`${id}-keyword`}>Expected wording (optional)</Label>
          <Input id={`${id}-keyword`} className="mt-1" maxLength={KEYWORD_MAX} value={draft.keyword_pattern}
            onChange={(e) => set("keyword_pattern", e.target.value)} aria-describedby={`${id}-keyword-hint`} />
          <p id={`${id}-keyword-hint`} className="mt-1 text-xs text-[var(--color-mute)]">
            A matching clause without this text is reported as a deviation.</p></div>
        <div className="min-w-0"><Label htmlFor={`${id}-severity`}>Severity</Label>
          <select id={`${id}-severity`} className={SELECT_CLASS} value={draft.severity}
            onChange={(e) => set("severity", e.target.value)}>
            {SEVERITIES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select></div>
        <div className="min-w-0 sm:col-span-2"><Label htmlFor={`${id}-fallback`}>Fallback position (optional)</Label>
          <Textarea id={`${id}-fallback`} className="mt-1" rows={2} maxLength={POSITION_MAX} value={draft.fallback_text}
            onChange={(e) => set("fallback_text", e.target.value)} /></div>
      </fieldset>
      {mutation.isError ? <p role="alert" className="text-sm text-[var(--color-danger-500)]">
        {apiErrorMessage(mutation.error, "Could not add the rule.")}</p> : null}
      <div><Button size="sm" type="submit" disabled={mutation.isPending || invalid}>
        <Plus className="h-4 w-4 shrink-0" aria-hidden />{mutation.isPending ? "Adding..." : "Add rule"}</Button></div>
    </form>
  );
}
