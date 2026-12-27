"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, BookOpen, Pencil, Plus, Save, X } from "lucide-react";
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
  type TenantPlaybookRule,
  type TenantPlaybookSeverity,
  updateTenantPlaybook,
  updateTenantPlaybookRule,
} from "@/lib/api/contracts";
import { CONTRACT_TYPE_OPTIONS } from "@/lib/api/endpoints";
import { codeLabel, CONTRACT_TYPE_LABELS, enumLabel } from "@/lib/display-labels";
import { meaningfulTextError } from "@/lib/field-validation";

/**
 * Clause types the clause extractor assigns (services/contract_intelligence.py
 * _ExtractedClause). A rule matches clauses whose type is exactly equal.
 */
export const EXTRACTED_CLAUSE_TYPES = [
  "limitation_of_liability", "indemnity", "governing_law", "arbitration", "term_and_renewal",
  "termination", "payment", "confidentiality", "intellectual_property", "data_protection",
  "force_majeure", "subcontracting", "non_solicit", "warranties", "notices", "other",
] as const;

const EXTRACTED_CLAUSE_TYPE_SET = new Set<string>(EXTRACTED_CLAUSE_TYPES);

// Server bounds: schemas/contracts.py TenantPlaybook*Request and models.py
// (keyword_pattern column is VARCHAR(255)).
const NAME_MAX = 255;
const DESCRIPTION_MAX = 2000;
const POSITION_MAX = 2000;
const KEYWORD_MAX = 255;

const SEVERITIES: { value: TenantPlaybookSeverity; label: string }[] = [
  { value: "high", label: "High" },
  { value: "medium", label: "Medium" },
  { value: "low", label: "Low" },
];

const SEVERITY_RANK: Record<TenantPlaybookSeverity, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

const PLAYBOOKS_KEY = ["contracts", "tenant-playbooks"] as const;
const SELECT_CLASS =
  "mt-1 h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm text-[var(--color-ink)]";

function contractTypeScopeLabel(key: string | null | undefined): string {
  if (!key) return "All contract types";
  const option = CONTRACT_TYPE_OPTIONS.find((item) => item.value === key);
  return option ? option.label : codeLabel(key, CONTRACT_TYPE_LABELS);
}

type RuleDraft = {
  rule_name: string;
  clause_type: string;
  expected_position: string;
  keyword_pattern: string;
  fallback_text: string;
  severity: TenantPlaybookSeverity;
};

type RuleFieldErrors = Partial<Record<keyof RuleDraft, string>>;

const EMPTY_RULE: RuleDraft = {
  rule_name: "",
  clause_type: "",
  expected_position: "",
  keyword_pattern: "",
  fallback_text: "",
  severity: "medium",
};

function sortPlaybookRules(rules: TenantPlaybookRule[]): TenantPlaybookRule[] {
  return [...rules].sort(
    (a, b) =>
      Number(a.is_archived) - Number(b.is_archived) ||
      (SEVERITY_RANK[a.severity] ?? 1) - (SEVERITY_RANK[b.severity] ?? 1) ||
      a.created_at.localeCompare(b.created_at) ||
      a.id.localeCompare(b.id),
  );
}

function validatePlaybookName(value: string): string | null {
  return meaningfulTextError(value, "Playbook name", {
    required: true,
    minLength: 2,
    maxLength: NAME_MAX,
  });
}

function validatePlaybookDescription(value: string): string | null {
  return meaningfulTextError(value, "Description", {
    minLength: 2,
    maxLength: DESCRIPTION_MAX,
  });
}

function validateRuleDraft(draft: RuleDraft): RuleFieldErrors {
  const errors: RuleFieldErrors = {};

  const ruleNameErr = meaningfulTextError(draft.rule_name, "Rule name", {
    required: true,
    minLength: 2,
    maxLength: NAME_MAX,
  });
  if (ruleNameErr) errors.rule_name = ruleNameErr;

  const trimmedType = draft.clause_type.trim();
  if (!trimmedType) {
    errors.clause_type = "Select a valid clause type.";
  } else if (!EXTRACTED_CLAUSE_TYPE_SET.has(trimmedType)) {
    errors.clause_type = "Clause type must match a valid extracted contract clause type.";
  }

  const positionErr = meaningfulTextError(draft.expected_position, "Expected position", {
    required: true,
    minLength: 2,
    maxLength: POSITION_MAX,
  });
  if (positionErr) errors.expected_position = positionErr;

  const wordingErr = meaningfulTextError(draft.keyword_pattern, "Expected wording", {
    minLength: 2,
    maxLength: KEYWORD_MAX,
  });
  if (wordingErr) errors.keyword_pattern = wordingErr;

  const fallbackErr = meaningfulTextError(draft.fallback_text, "Fallback position", {
    minLength: 2,
    maxLength: POSITION_MAX,
  });
  if (fallbackErr) errors.fallback_text = fallbackErr;

  if (!["high", "medium", "low"].includes(draft.severity)) {
    errors.severity = "Select a valid severity.";
  }

  return errors;
}

/**
 * Create, rename, describe, archive and restore tenant contract playbooks and
 * add, edit or archive their rules. Writes need contracts:manage_rules; the
 * caller renders this only for that capability.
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
        <DialogContent className="min-w-0 max-h-[90vh] max-w-3xl overflow-y-auto rounded-lg p-4 sm:p-6">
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
    <div className="flex min-w-0 flex-col gap-4">
      <div
        role="note"
        data-testid="tenant-playbook-scope-banner"
        className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 text-xs leading-relaxed text-[var(--color-ink-2)]"
      >
        Workspace-wide playbooks are shared across contracts in your firm. Changes here apply
        workspace-wide; use a contract&apos;s Playbook tab for contract-specific rules.
      </div>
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
                <span className="mt-0.5 inline-block rounded border border-[var(--color-line)] bg-[var(--color-bg)] px-1.5 py-0.5 text-xs text-[var(--color-ink-2)]" data-testid={`tenant-playbook-scope-${pb.id}`}>
                  {contractTypeScopeLabel(pb.contract_type_key)}
                </span>
                <span className="mt-0.5 block text-xs text-[var(--color-mute)]">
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
    </div>
  );
}

function CreatePlaybookForm({ onCreated }: { onCreated: (id: string) => Promise<void> }) {
  const id = useId();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [contractTypeKey, setContractTypeKey] = useState("");
  const [touched, setTouched] = useState<{ name?: boolean; description?: boolean }>({});
  const [submitted, setSubmitted] = useState(false);

  const nameError = validatePlaybookName(name);
  const descriptionError = validatePlaybookDescription(description);
  const visibleNameError = (submitted || touched.name || name.length > 0) ? nameError : null;
  const visibleDescriptionError =
    (submitted || touched.description || description.length > 0) ? descriptionError : null;
  const invalid = Boolean(nameError || descriptionError);

  const mutation = useMutation({
    mutationFn: () => {
      const payload: {
        name: string;
        description: string | null;
        contract_type_key?: string | null;
      } = {
        name: name.trim(),
        description: description.trim() || null,
      };
      if (contractTypeKey) {
        payload.contract_type_key = contractTypeKey;
      }
      return createTenantPlaybook(payload);
    },
    onSuccess: async (created) => {
      toast.success("Playbook created. Add its rules next.");
      await onCreated(created.id);
    },
  });
  return (
    <form className="flex min-w-0 flex-col gap-3" noValidate aria-label="New playbook" onSubmit={(event) => {
      event.preventDefault();
      setSubmitted(true);
      if (!invalid) mutation.mutate();
    }}>
      <h3 className="text-sm font-semibold">New playbook</h3>
      <fieldset disabled={mutation.isPending} className="flex min-w-0 flex-col gap-3">
        <div className="min-w-0">
          <Label htmlFor={`${id}-name`}>Playbook name</Label>
          <Input
            id={`${id}-name`}
            className="mt-1"
            maxLength={NAME_MAX}
            value={name}
            aria-invalid={Boolean(visibleNameError)}
            onBlur={() => setTouched((prev) => ({ ...prev, name: true }))}
            onChange={(e) => setName(e.target.value)}
          />
          {visibleNameError ? (
            <p role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
              {visibleNameError}
            </p>
          ) : null}
        </div>
        <div className="min-w-0">
          <Label htmlFor={`${id}-contract-type`}>Contract type (optional)</Label>
          <select
            id={`${id}-contract-type`}
            className={SELECT_CLASS}
            value={contractTypeKey}
            onChange={(e) => setContractTypeKey(e.target.value)}
          >
            <option className="bg-white text-[var(--color-ink)]" value="">
              All contract types
            </option>
            {CONTRACT_TYPE_OPTIONS.map((opt) => (
              <option className="bg-white text-[var(--color-ink)]" key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <Label htmlFor={`${id}-description`}>Description (optional)</Label>
          <Textarea
            id={`${id}-description`}
            className="mt-1"
            rows={2}
            maxLength={DESCRIPTION_MAX}
            value={description}
            aria-invalid={Boolean(visibleDescriptionError)}
            onBlur={() => setTouched((prev) => ({ ...prev, description: true }))}
            onChange={(e) => setDescription(e.target.value)}
          />
          {visibleDescriptionError ? (
            <p role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
              {visibleDescriptionError}
            </p>
          ) : null}
        </div>
      </fieldset>
      {mutation.isError ? <p role="alert" className="text-sm text-[var(--color-danger-500)]">
        {apiErrorMessage(mutation.error, "Could not create the playbook.")}</p> : null}
      <div>
        <Button size="sm" type="submit" disabled={mutation.isPending || invalid}>
          <Save className="h-4 w-4 shrink-0" aria-hidden />{mutation.isPending ? "Creating..." : "Create playbook"}
        </Button>
      </div>
    </form>
  );
}

function PlaybookDetail({ playbookId, onChanged }: { playbookId: string; onChanged: () => Promise<unknown> }) {
  const queryClient = useQueryClient();
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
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
  const rules = sortPlaybookRules(playbook.rules);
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
          <ul
            data-testid="tenant-playbook-rules-list"
            className="flex min-w-0 max-h-[26rem] flex-col gap-2 overflow-y-auto overscroll-contain scrollbar-none"
          >
            {rules.map((rule) => (
              <li key={rule.id} className={`min-w-0 rounded-md border border-[var(--color-line)] p-3 text-sm ${rule.is_archived ? "opacity-70" : ""}`}>
                {editingRuleId === rule.id && !rule.is_archived ? (
                  <RuleEditorForm
                    mode="edit"
                    playbookId={playbookId}
                    initialRule={rule}
                    onSaved={async () => {
                      setEditingRuleId(null);
                      await afterWrite();
                    }}
                    onCancel={() => setEditingRuleId(null)}
                  />
                ) : (
                  <>
                    <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 break-words">
                        <div className="font-medium">{rule.rule_name}</div>
                        <div className="text-xs text-[var(--color-mute)]">
                          <span className="tabular-nums">{rule.clause_type}</span> · {enumLabel(rule.severity)} severity
                          {rule.keyword_pattern ? <> · expects &ldquo;{rule.keyword_pattern}&rdquo;</> : null}
                          {rule.is_archived ? " · archived" : ""}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {!rule.is_archived ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={ruleArchive.isPending}
                            aria-label={`Edit rule ${rule.rule_name}`}
                            onClick={() => setEditingRuleId(rule.id)}
                          >
                            <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden /> Edit
                          </Button>
                        ) : null}
                        <Button size="sm" variant="ghost" disabled={ruleArchive.isPending}
                          aria-label={`${rule.is_archived ? "Restore" : "Archive"} rule ${rule.rule_name}`}
                          onClick={() => ruleArchive.mutate({ ruleId: rule.id, isArchived: !rule.is_archived })}>
                          {rule.is_archived ? "Restore" : "Archive"}
                        </Button>
                      </div>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap break-words text-[var(--color-ink-2)]">{rule.expected_position}</p>
                    {rule.fallback_text ? (
                      <p className="mt-1 whitespace-pre-wrap break-words text-xs text-[var(--color-mute)]">
                        Fallback: {rule.fallback_text}
                      </p>
                    ) : null}
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <RuleEditorForm mode="create" playbookId={playbookId} onSaved={afterWrite} />
    </div>
  );
}

function PlaybookHeaderForm({ playbook, onSaved }: { playbook: TenantPlaybookDetail; onSaved: () => Promise<unknown> }) {
  const id = useId();
  const [name, setName] = useState(playbook.name);
  const [description, setDescription] = useState(playbook.description ?? "");
  const [contractTypeKey, setContractTypeKey] = useState(playbook.contract_type_key ?? "");
  const [submitted, setSubmitted] = useState(false);

  const nameError = validatePlaybookName(name);
  const descriptionError = validatePlaybookDescription(description);
  const visibleNameError = (submitted || name !== playbook.name) ? nameError : null;
  const visibleDescriptionError =
    (submitted || description !== (playbook.description ?? "")) ? descriptionError : null;
  const invalid = Boolean(nameError || descriptionError);

  const patch: { name?: string; description?: string | null; contract_type_key?: string | null } = {};
  if (name.trim() !== playbook.name) patch.name = name.trim();
  if (description.trim() !== (playbook.description ?? "")) {
    patch.description = description.trim() || null;
  }
  if (contractTypeKey !== (playbook.contract_type_key ?? "")) {
    patch.contract_type_key = contractTypeKey || null;
  }
  const mutation = useMutation({
    mutationFn: () => updateTenantPlaybook(playbook.id, patch),
    onSuccess: async () => {
      setSubmitted(false);
      await onSaved();
    },
  });
  return (
    <form className="flex min-w-0 flex-col gap-3" noValidate aria-label="Playbook details" onSubmit={(event) => {
      event.preventDefault();
      setSubmitted(true);
      if (!invalid && Object.keys(patch).length) mutation.mutate();
    }}>
      <fieldset disabled={mutation.isPending} className="flex min-w-0 flex-col gap-3">
        <div className="min-w-0">
          <Label htmlFor={`${id}-name`}>Playbook name</Label>
          <Input
            id={`${id}-name`}
            className="mt-1"
            maxLength={NAME_MAX}
            value={name}
            aria-invalid={Boolean(visibleNameError)}
            onChange={(e) => setName(e.target.value)}
          />
          {visibleNameError ? (
            <p role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
              {visibleNameError}
            </p>
          ) : null}
        </div>
        <div className="min-w-0">
          <Label htmlFor={`${id}-contract-type`}>Contract type</Label>
          <select
            id={`${id}-contract-type`}
            className={SELECT_CLASS}
            value={contractTypeKey}
            onChange={(e) => setContractTypeKey(e.target.value)}
          >
            <option className="bg-white text-[var(--color-ink)]" value="">
              All contract types
            </option>
            {CONTRACT_TYPE_OPTIONS.map((opt) => (
              <option className="bg-white text-[var(--color-ink)]" key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <Label htmlFor={`${id}-description`}>Description</Label>
          <Textarea
            id={`${id}-description`}
            className="mt-1"
            rows={2}
            maxLength={DESCRIPTION_MAX}
            value={description}
            aria-invalid={Boolean(visibleDescriptionError)}
            onChange={(e) => setDescription(e.target.value)}
          />
          {visibleDescriptionError ? (
            <p role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
              {visibleDescriptionError}
            </p>
          ) : null}
        </div>
      </fieldset>
      {mutation.isError ? <p role="alert" className="text-sm text-[var(--color-danger-500)]">
        {apiErrorMessage(mutation.error, "Could not save the playbook.")}</p> : null}
      <div>
        <Button size="sm" type="submit" variant="outline"
          disabled={mutation.isPending || invalid || !Object.keys(patch).length}>
          <Save className="h-4 w-4 shrink-0" aria-hidden />{mutation.isPending ? "Saving..." : "Save playbook"}
        </Button>
      </div>
    </form>
  );
}

function RuleEditorForm({
  mode,
  playbookId,
  initialRule,
  onSaved,
  onCancel,
}: {
  mode: "create" | "edit";
  playbookId: string;
  initialRule?: TenantPlaybookRule;
  onSaved: () => Promise<unknown>;
  onCancel?: () => void;
}) {
  const id = useId();
  const initialDraft: RuleDraft = initialRule
    ? {
        rule_name: initialRule.rule_name,
        clause_type: initialRule.clause_type,
        expected_position: initialRule.expected_position,
        keyword_pattern: initialRule.keyword_pattern ?? "",
        fallback_text: initialRule.fallback_text ?? "",
        severity: initialRule.severity,
      }
    : EMPTY_RULE;

  const [draft, setDraft] = useState<RuleDraft>(initialDraft);
  const [touched, setTouched] = useState<Partial<Record<keyof RuleDraft, boolean>>>({});
  const [submitted, setSubmitted] = useState(false);

  const set = <K extends keyof RuleDraft>(key: K, value: RuleDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setTouched((prev) => ({ ...prev, [key]: true }));
  };

  const errors = validateRuleDraft(draft);
  const invalid = Object.keys(errors).length > 0;
  const visibleError = (key: keyof RuleDraft): string | undefined => {
    if (!errors[key]) return undefined;
    if (submitted || touched[key] || draft[key].length > 0) return errors[key];
    return undefined;
  };

  const isDirty =
    mode === "create" ||
    draft.rule_name.trim() !== initialDraft.rule_name ||
    draft.clause_type.trim() !== initialDraft.clause_type ||
    draft.expected_position.trim() !== initialDraft.expected_position ||
    draft.keyword_pattern.trim() !== initialDraft.keyword_pattern ||
    draft.fallback_text.trim() !== initialDraft.fallback_text ||
    draft.severity !== initialDraft.severity;

  const legacyClauseType =
    Boolean(draft.clause_type.trim()) && !EXTRACTED_CLAUSE_TYPE_SET.has(draft.clause_type.trim());

  const mutation = useMutation({
    mutationFn: () => {
      const payload = {
        rule_name: draft.rule_name.trim(),
        clause_type: draft.clause_type.trim(),
        expected_position: draft.expected_position.trim(),
        keyword_pattern: draft.keyword_pattern.trim() || null,
        fallback_text: draft.fallback_text.trim() || null,
        severity: draft.severity,
      };
      if (mode === "edit" && initialRule) {
        return updateTenantPlaybookRule(playbookId, initialRule.id, payload);
      }
      return createTenantPlaybookRule(playbookId, payload);
    },
    onSuccess: async () => {
      if (mode === "create") {
        setDraft(EMPTY_RULE);
        setTouched({});
        setSubmitted(false);
        toast.success("Rule added.");
      } else {
        toast.success("Rule updated.");
      }
      await onSaved();
    },
  });

  return (
    <form
      className={
        mode === "create"
          ? "flex min-w-0 flex-col gap-3 rounded-md border border-[var(--color-line)] p-3"
          : "flex min-w-0 flex-col gap-3"
      }
      noValidate
      aria-label={mode === "edit" ? "Edit rule" : "Add rule"}
      onSubmit={(event) => {
        event.preventDefault();
        setSubmitted(true);
        if (!invalid && isDirty) mutation.mutate();
      }}
    >
      <h3 className="text-sm font-semibold">{mode === "edit" ? "Edit rule" : "Add rule"}</h3>
      <fieldset disabled={mutation.isPending} className="grid min-w-0 gap-3 sm:grid-cols-2">
        <div className="min-w-0">
          <Label htmlFor={`${id}-rule-name`}>Rule name</Label>
          <Input
            id={`${id}-rule-name`}
            className="mt-1"
            maxLength={NAME_MAX}
            value={draft.rule_name}
            aria-invalid={Boolean(visibleError("rule_name"))}
            onBlur={() => setTouched((prev) => ({ ...prev, rule_name: true }))}
            onChange={(e) => set("rule_name", e.target.value)}
          />
          {visibleError("rule_name") ? (
            <p role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
              {visibleError("rule_name")}
            </p>
          ) : null}
        </div>

        <div className="min-w-0">
          <Label htmlFor={`${id}-clause-type`}>Clause type</Label>
          <select
            id={`${id}-clause-type`}
            className={SELECT_CLASS}
            value={draft.clause_type}
            aria-invalid={Boolean(visibleError("clause_type"))}
            aria-describedby={`${id}-clause-type-hint`}
            onBlur={() => setTouched((prev) => ({ ...prev, clause_type: true }))}
            onChange={(e) => set("clause_type", e.target.value)}
          >
            <option className="bg-white text-[var(--color-ink)]" value="">
              Select a clause type…
            </option>
            {legacyClauseType ? (
              <option className="bg-white text-[var(--color-ink)]" value={draft.clause_type} disabled>
                {codeLabel(draft.clause_type)} (legacy — select a valid type)
              </option>
            ) : null}
            {EXTRACTED_CLAUSE_TYPES.map((type) => (
              <option className="bg-white text-[var(--color-ink)]" key={type} value={type}>
                {enumLabel(type)}
              </option>
            ))}
          </select>
          <p id={`${id}-clause-type-hint`} className="mt-1 text-xs text-[var(--color-mute)]">
            Must match a valid extracted contract clause type.
          </p>
          {visibleError("clause_type") ? (
            <p role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
              {visibleError("clause_type")}
            </p>
          ) : null}
        </div>

        <div className="min-w-0 sm:col-span-2">
          <Label htmlFor={`${id}-position`}>Expected position</Label>
          <Textarea
            id={`${id}-position`}
            className="mt-1"
            rows={2}
            maxLength={POSITION_MAX}
            value={draft.expected_position}
            aria-invalid={Boolean(visibleError("expected_position"))}
            onBlur={() => setTouched((prev) => ({ ...prev, expected_position: true }))}
            onChange={(e) => set("expected_position", e.target.value)}
          />
          {visibleError("expected_position") ? (
            <p role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
              {visibleError("expected_position")}
            </p>
          ) : null}
        </div>

        <div className="min-w-0 sm:col-span-2">
          <Label htmlFor={`${id}-keyword`}>Expected wording (optional)</Label>
          <Textarea
            id={`${id}-keyword`}
            className="mt-1 resize-y"
            rows={3}
            maxLength={KEYWORD_MAX}
            value={draft.keyword_pattern}
            aria-invalid={Boolean(visibleError("keyword_pattern"))}
            aria-describedby={`${id}-keyword-hint`}
            onBlur={() => setTouched((prev) => ({ ...prev, keyword_pattern: true }))}
            onChange={(e) => set("keyword_pattern", e.target.value)}
          />
          <p id={`${id}-keyword-hint`} className="mt-1 text-xs text-[var(--color-mute)]">
            A matching clause without this text is reported as a deviation (up to {KEYWORD_MAX} characters).
          </p>
          {visibleError("keyword_pattern") ? (
            <p role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
              {visibleError("keyword_pattern")}
            </p>
          ) : null}
        </div>

        <div className="min-w-0">
          <Label htmlFor={`${id}-severity`}>Severity</Label>
          <select
            id={`${id}-severity`}
            className={SELECT_CLASS}
            value={draft.severity}
            aria-invalid={Boolean(visibleError("severity"))}
            onChange={(e) => set("severity", e.target.value as TenantPlaybookSeverity)}
          >
            {SEVERITIES.map((s) => (
              <option className="bg-white text-[var(--color-ink)]" key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          {visibleError("severity") ? (
            <p role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
              {visibleError("severity")}
            </p>
          ) : null}
        </div>

        <div className="min-w-0 sm:col-span-2">
          <Label htmlFor={`${id}-fallback`}>Fallback position (optional)</Label>
          <Textarea
            id={`${id}-fallback`}
            className="mt-1"
            rows={2}
            maxLength={POSITION_MAX}
            value={draft.fallback_text}
            aria-invalid={Boolean(visibleError("fallback_text"))}
            onBlur={() => setTouched((prev) => ({ ...prev, fallback_text: true }))}
            onChange={(e) => set("fallback_text", e.target.value)}
          />
          {visibleError("fallback_text") ? (
            <p role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
              {visibleError("fallback_text")}
            </p>
          ) : null}
        </div>
      </fieldset>
      {mutation.isError ? (
        <p role="alert" className="text-sm text-[var(--color-danger-500)]">
          {apiErrorMessage(
            mutation.error,
            mode === "edit" ? "Could not update the rule." : "Could not add the rule.",
          )}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" type="submit" disabled={mutation.isPending || invalid || !isDirty}>
          {mode === "edit" ? (
            <>
              <Save className="h-4 w-4 shrink-0" aria-hidden />
              {mutation.isPending ? "Saving..." : "Save rule"}
            </>
          ) : (
            <>
              <Plus className="h-4 w-4 shrink-0" aria-hidden />
              {mutation.isPending ? "Adding..." : "Add rule"}
            </>
          )}
        </Button>
        {mode === "edit" && onCancel ? (
          <Button size="sm" type="button" variant="ghost" disabled={mutation.isPending} onClick={onCancel}>
            <X className="h-4 w-4 shrink-0" aria-hidden /> Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}
