"use client";

import { useMutation } from "@tanstack/react-query";
import { Plus, Save, X } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PersonPicker } from "@/components/ui/PersonPicker";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage } from "@/lib/api/config";
import { updateContractObligation } from "@/lib/api/contracts";
import {
  createContractObligation,
  type ContractObligationRecord,
} from "@/lib/api/endpoints";
import { meaningfulTextError, validCalendarDateError } from "@/lib/field-validation";

type Priority = ContractObligationRecord["priority"];
type Status = ContractObligationRecord["status"];

const VALID_PRIORITIES = new Set<Priority>(["low", "medium", "high"]);
const VALID_STATUSES = new Set<Status>(["pending", "in_progress", "completed", "waived"]);

export function ContractObligationEntry({
  contractId,
  onSaved,
  original,
  onClose,
}: {
  contractId: string;
  onSaved: () => Promise<unknown>;
  original?: ContractObligationRecord;
  onClose?: () => void;
}) {
  const [open, setOpen] = useState(Boolean(original));

  if (!open) {
    return (
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Plus className="h-4 w-4" aria-hidden /> Add obligation
      </Button>
    );
  }

  return (
    <ObligationForm
      contractId={contractId}
      original={original}
      onSaved={onSaved}
      close={() => {
        setOpen(false);
        onClose?.();
      }}
    />
  );
}

function ObligationForm({
  contractId,
  original,
  onSaved,
  close,
}: {
  contractId: string;
  original?: ContractObligationRecord;
  onSaved: () => Promise<unknown>;
  close: () => void;
}) {
  const [title, setTitle] = useState(original?.title ?? "");
  const [description, setDescription] = useState(original?.description ?? "");
  const [dueOn, setDueOn] = useState(original?.due_on ?? "");
  const [owner, setOwner] = useState(original?.owner_membership_id ?? "");
  const [status, setStatus] = useState<Status>(original?.status ?? "pending");
  const [priority, setPriority] = useState<Priority>(original?.priority ?? "medium");
  const [submitted, setSubmitted] = useState(false);
  const [touched, setTouched] = useState<{
    title?: boolean;
    description?: boolean;
    dueOn?: boolean;
  }>({});

  const titleError = meaningfulTextError(title, "Obligation title", {
    required: true,
    minLength: 2,
    maxLength: 255,
  });
  const descriptionError = meaningfulTextError(description, "Obligation details", {
    minLength: 2,
    maxLength: 4000,
  });
  const dueOnError = validCalendarDateError(dueOn, "Due date");
  const statusError = VALID_STATUSES.has(status) ? null : "Select a valid status.";
  const priorityError = VALID_PRIORITIES.has(priority) ? null : "Select a valid priority.";

  const hasErrors = Boolean(
    titleError || descriptionError || dueOnError || statusError || priorityError,
  );
  const visibleTitleError = (submitted || touched.title || title.length > 0) ? titleError : null;
  const visibleDescriptionError =
    (submitted || touched.description || description.length > 0) ? descriptionError : null;
  const visibleDueOnError = (submitted || touched.dueOn || dueOn.length > 0) ? dueOnError : null;

  const isEdit = Boolean(original);
  const fieldId = (suffix: string) =>
    original ? `obligation-${original.id}-${suffix}` : `obligation-${suffix}`;

  const save = useMutation({
    mutationFn: () => {
      const payload = {
        title: title.trim(),
        description: description.trim() || null,
        due_on: dueOn || null,
        owner_membership_id: owner || null,
        priority,
        status,
      };
      if (original) {
        return updateContractObligation(contractId, original.id, payload);
      }
      return createContractObligation(contractId, payload);
    },
    onSuccess: async () => {
      await onSaved();
      close();
    },
  });

  return (
    <form
      aria-label={isEdit ? "Edit obligation" : "Add obligation"}
      className="space-y-4 rounded-lg border border-[var(--color-line)] p-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setSubmitted(true);
        if (!save.isPending && !hasErrors) save.mutate();
      }}
    >
      <fieldset disabled={save.isPending} className="grid min-w-0 gap-4 sm:grid-cols-2">
        <div className="min-w-0 sm:col-span-2">
          <Label htmlFor={fieldId("title")}>Obligation title</Label>
          <Input
            id={fieldId("title")}
            required
            minLength={2}
            maxLength={255}
            value={title}
            aria-invalid={Boolean(visibleTitleError)}
            onBlur={() => setTouched((prev) => ({ ...prev, title: true }))}
            onChange={(event) => setTitle(event.target.value)}
          />
          {visibleTitleError ? (
            <p role="alert" className="mt-1 text-xs text-[var(--color-danger-500,#c53030)]">
              {visibleTitleError}
            </p>
          ) : null}
        </div>
        <div className="min-w-0 sm:col-span-2">
          <Label htmlFor={fieldId("description")}>Obligation details</Label>
          <Textarea
            id={fieldId("description")}
            rows={3}
            maxLength={4000}
            value={description}
            aria-invalid={Boolean(visibleDescriptionError)}
            onBlur={() => setTouched((prev) => ({ ...prev, description: true }))}
            onChange={(event) => setDescription(event.target.value)}
          />
          {visibleDescriptionError ? (
            <p role="alert" className="mt-1 text-xs text-[var(--color-danger-500,#c53030)]">
              {visibleDescriptionError}
            </p>
          ) : null}
        </div>
        <div className="min-w-0">
          <Label htmlFor={fieldId("due-on")}>Due date</Label>
          <Input
            id={fieldId("due-on")}
            type="date"
            value={dueOn}
            aria-invalid={Boolean(visibleDueOnError)}
            onBlur={() => setTouched((prev) => ({ ...prev, dueOn: true }))}
            onChange={(event) => setDueOn(event.target.value)}
          />
          {visibleDueOnError ? (
            <p role="alert" className="mt-1 text-xs text-[var(--color-danger-500,#c53030)]">
              {visibleDueOnError}
            </p>
          ) : null}
        </div>
        <div className="min-w-0">
          <Label htmlFor={fieldId("priority")}>Priority</Label>
          <select
            id={fieldId("priority")}
            value={priority}
            aria-invalid={Boolean(priorityError)}
            onChange={(event) => setPriority(event.target.value as Priority)}
            className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
          >
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
          {priorityError ? (
            <p role="alert" className="mt-1 text-xs text-[var(--color-danger-500,#c53030)]">
              {priorityError}
            </p>
          ) : null}
        </div>
        <div className="min-w-0">
          <Label htmlFor={fieldId("status")}>Status</Label>
          <select
            id={fieldId("status")}
            value={status}
            aria-invalid={Boolean(statusError)}
            onChange={(event) => setStatus(event.target.value as Status)}
            className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
          >
            <option value="pending">Pending</option>
            <option value="in_progress">In progress</option>
            <option value="completed">Completed</option>
            <option value="waived">Waived</option>
          </select>
          {statusError ? (
            <p role="alert" className="mt-1 text-xs text-[var(--color-danger-500,#c53030)]">
              {statusError}
            </p>
          ) : null}
        </div>
        <div className="min-w-0">
          <Label htmlFor={fieldId("owner")}>Owner</Label>
          <PersonPicker
            id={fieldId("owner")}
            value={owner}
            onChange={setOwner}
            placeholder="Unassigned"
            disabled={save.isPending}
          />
        </div>
      </fieldset>
      {save.isError ? (
        <p role="alert" className="text-sm text-[var(--color-danger)]">
          {apiErrorMessage(save.error, "Could not save the obligation.")}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={save.isPending || hasErrors}>
          <Save className="h-4 w-4" aria-hidden />
          {save.isPending ? "Saving…" : "Save obligation"}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={save.isPending} onClick={close}>
          <X className="h-4 w-4" aria-hidden /> Cancel
        </Button>
      </div>
    </form>
  );
}
