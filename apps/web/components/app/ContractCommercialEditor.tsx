"use client";

import { useMutation } from "@tanstack/react-query";
import { Pencil, Save, X } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";

import { MatterPicker, OPERATIONAL_MATTER_STATUSES } from "@/components/app/MatterPicker";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { ApiError, apiErrorMessage } from "@/lib/api/config";
import { type EditableContractCommercial, updateContractCommercial } from "@/lib/api/contracts";
import {
  CONTRACT_STATUS_OPTIONS,
  contractCurrencyOptions,
  contractValueInputValue,
  formatContractValue,
  parseContractValueInput,
} from "@/lib/contract-commercial";

export type ContractOwnerOption = { membership_id: string; full_name: string; email: string; is_active?: boolean };
export type ContractLinkedMatter = { id: string; matter_code: string; title: string; status: string };

type Draft = { status: string; currency: string; value: string; owner: string; matter: string };

const SELECT_CLASS = "mt-1 h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm";

function draftOf(contract: EditableContractCommercial): Draft {
  return {
    status: contract.status,
    currency: contract.currency,
    value: contractValueInputValue(contract.total_value_minor),
    owner: contract.owner_membership_id ?? "",
    matter: contract.linked_matter_id ?? "",
  };
}

/**
 * Status, value, currency, owner and linked Matter: written through
 * PATCH /api/contracts/{id} with the loaded version, sending only what
 * changed. Options are the server's: every ContractStatusLiteral (the server
 * allows any status to follow any other), 3-letter currencies, active
 * workspace members, and operational Matters.
 */
export function ContractCommercialEditor({
  contractId, contract, owner, availableOwners, linkedMatter, canEdit, onSaved,
}: {
  contractId: string;
  contract: EditableContractCommercial;
  owner: ContractOwnerOption | null;
  availableOwners: ContractOwnerOption[];
  linkedMatter: ContractLinkedMatter | null;
  canEdit: boolean;
  onSaved: () => Promise<unknown>;
}) {
  const id = useId();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [base, setBase] = useState(contract);
  const initial = draftOf(base);
  const parsedValue = draft ? parseContractValueInput(draft.value) : ({ ok: true, minor: null } as const);
  const validStatuses = new Set<string>(CONTRACT_STATUS_OPTIONS.map((o) => o.value));
  const statusError = draft && !validStatuses.has(draft.status) ? "Select a valid contract status." : null;
  const currencyOptions = contractCurrencyOptions(base.currency);
  const legacyCurrency = !currencyOptions.includes(base.currency);
  const currencyError =
    draft && draft.currency !== initial.currency && !/^[A-Z]{3}$/.test(draft.currency.trim().toUpperCase())
      ? "Select a valid 3-letter currency code."
      : null;
  const hasFieldError = !parsedValue.ok || Boolean(statusError) || Boolean(currencyError);

  const fields: Partial<Omit<EditableContractCommercial, "updated_at">> = {};
  if (draft) {
    if (draft.status !== initial.status) fields.status = draft.status;
    if (draft.currency !== initial.currency) fields.currency = draft.currency;
    if (parsedValue.ok && parsedValue.minor !== base.total_value_minor) fields.total_value_minor = parsedValue.minor;
    if (draft.owner !== initial.owner) fields.owner_membership_id = draft.owner || null;
    if (draft.matter !== initial.matter) fields.linked_matter_id = draft.matter || null;
  }
  const mutation = useMutation({
    mutationFn: () => updateContractCommercial(contractId, { ...fields, expected_updated_at: base.updated_at }),
    onSuccess: async () => { await onSaved(); setDraft(null); },
  });
  const stale = mutation.error instanceof ApiError && mutation.error.status === 409;
  const set = (key: keyof Draft, value: string) => setDraft((current) => current && { ...current, [key]: value });

  const ownerOptions = [...availableOwners];
  if (owner && !ownerOptions.some((o) => o.membership_id === owner.membership_id)) {
    ownerOptions.unshift({ ...owner, is_active: false });
  }

  return <section className="min-w-0" aria-labelledby={`${id}-heading`}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id={`${id}-heading`} className="text-sm font-semibold">Commercial terms</h2>
      {canEdit && !draft ? <Button size="sm" variant="outline" onClick={() => {
        setBase(contract); setDraft(draftOf(contract)); mutation.reset();
      }}><Pencil className="h-4 w-4" aria-hidden />Edit commercial terms</Button> : null}
    </div>
    {!draft || !canEdit ? <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
      <div><dt className="text-xs text-[var(--color-mute)]">Status</dt><dd><StatusBadge status={contract.status} /></dd></div>
      <div><dt className="text-xs text-[var(--color-mute)]">Value</dt>
        <dd className="tabular break-words">{formatContractValue(contract.total_value_minor, contract.currency)}</dd></div>
      <div><dt className="text-xs text-[var(--color-mute)]">Owner</dt>
        <dd className="break-words">{owner ? owner.full_name : "No owner"}</dd></div>
      <div><dt className="text-xs text-[var(--color-mute)]">Linked matter</dt>
        <dd className="break-words">{linkedMatter
          ? <Link className="underline-offset-2 hover:underline" href={`/app/matters/${linkedMatter.id}`}>
            {linkedMatter.matter_code} · {linkedMatter.title}</Link>
          : "Not linked"}</dd></div>
    </dl> : <form className="mt-4 flex min-w-0 flex-col gap-3" noValidate onSubmit={(event) => {
      event.preventDefault();
      if (!hasFieldError && Object.keys(fields).length) mutation.mutate();
    }}>
      <fieldset disabled={mutation.isPending} className="grid min-w-0 gap-3 sm:grid-cols-2">
        <div className="min-w-0"><Label htmlFor={`${id}-status`}>Status</Label>
          <select id={`${id}-status`} className={SELECT_CLASS} value={draft.status}
            aria-invalid={Boolean(statusError)} onChange={(e) => set("status", e.target.value)}>
            {CONTRACT_STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          {statusError ? <p role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">{statusError}</p> : null}
        </div>
        <div className="min-w-0"><Label htmlFor={`${id}-currency`}>Currency</Label>
          <select id={`${id}-currency`} className={SELECT_CLASS} value={draft.currency}
            aria-invalid={Boolean(currencyError)} onChange={(e) => set("currency", e.target.value)}>
            {legacyCurrency ? <option value={base.currency} disabled>{base.currency} (stored; pick a 3-letter code)</option> : null}
            {currencyOptions.map((code) => <option key={code} value={code}>{code}</option>)}
          </select>
          {currencyError ? <p role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">{currencyError}</p> : null}
        </div>
        <div className="min-w-0 sm:col-span-2"><Label htmlFor={`${id}-value`}>Contract value</Label>
          <Input id={`${id}-value`} className="mt-1 min-w-0 tabular" inputMode="decimal" autoComplete="off"
            value={draft.value} onChange={(e) => set("value", e.target.value)}
            aria-invalid={!parsedValue.ok} aria-describedby={`${id}-value-hint`} />
          <p id={`${id}-value-hint`} role={parsedValue.ok ? undefined : "alert"} className={`mt-1 text-xs ${parsedValue.ok ? "text-[var(--color-mute)]" : "text-[var(--color-danger-500)]"}`}>
            {parsedValue.ok ? "In major units, for example 2,50,000.50. Leave blank when no value is recorded." : parsedValue.error}
          </p></div>
        <div className="min-w-0"><Label htmlFor={`${id}-owner`}>Owner</Label>
          <select id={`${id}-owner`} className={SELECT_CLASS} value={draft.owner} onChange={(e) => set("owner", e.target.value)}>
            <option value="">No owner</option>
            {ownerOptions.map((o) => <option key={o.membership_id} value={o.membership_id} disabled={o.is_active === false}>
              {o.full_name} ({o.email}){o.is_active === false ? " - inactive" : ""}</option>)}
          </select></div>
        <MatterPicker
          className="min-w-0"
          id={`${id}-matter`}
          label="Linked matter"
          searchLabel="Search matters to link"
          value={draft.matter}
          emptyOptionLabel="Not linked"
          onChange={(next) => set("matter", next)}
          disabledReason={(matter) => OPERATIONAL_MATTER_STATUSES.has(matter.status)
            ? null : "disposed matters take no new contract links"}
        />
      </fieldset>
      {mutation.isError ? <div role="alert" className="text-sm text-[var(--color-danger)]">
        {apiErrorMessage(mutation.error, "Could not save commercial terms.")}
        {stale ? <Button type="button" variant="ghost" size="sm" onClick={async () => {
          await onSaved(); setDraft(null); mutation.reset();
        }}>Reload contract</Button> : null}
      </div> : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" type="submit" disabled={mutation.isPending || stale || hasFieldError || !Object.keys(fields).length}>
          <Save className="h-4 w-4" aria-hidden />{mutation.isPending ? "Saving..." : "Save commercial terms"}</Button>
        <Button size="sm" type="button" variant="ghost" disabled={mutation.isPending} onClick={() => setDraft(null)}>
          <X className="h-4 w-4" aria-hidden />Cancel</Button>
      </div>
    </form>}
  </section>;
}
