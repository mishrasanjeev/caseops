"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FileText, Save, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage } from "@/lib/api/config";
import {
  type ClientListResponse,
  type ClientRecord,
  type ClientType,
  type ClientUpdateInput,
  updateClient,
} from "@/lib/api/endpoints";
import { useCapability } from "@/lib/capabilities";
import {
  CLIENT_NAME_MAX_LENGTH,
  CLIENT_NAME_MIN_LENGTH,
  CLIENT_NOTES_MAX_LENGTH,
  CLIENT_TYPE_OPTIONS,
  GSTIN_HINT,
  GSTIN_MAX_LENGTH,
  PAN_HINT,
  PAN_MAX_LENGTH,
  parseGstin,
  parsePan,
} from "@/lib/client-identifiers";
import { meaningfulTextError, personOrOrgNameError } from "@/lib/field-validation";

type Values = { name: string; client_type: ClientType; pan: string; gstin: string; internal_notes: string };

function initialValues(client: ClientRecord): Values {
  return {
    name: client.name,
    client_type: client.client_type,
    pan: client.pan ?? "",
    gstin: client.gstin ?? "",
    internal_notes: client.internal_notes ?? "",
  };
}

/**
 * Only changed fields are validated and sent, matching the server, which
 * checks PAN and GSTIN only when a request carries them: a value stored
 * before the format check existed survives an unrelated edit.
 */
function buildPatch(initial: Values, values: Values) {
  const patch: ClientUpdateInput = {};
  const errors: Partial<Record<keyof Values, string>> = {};
  const name = values.name.trim();
  if (name !== initial.name.trim()) {
    const nameErr = personOrOrgNameError(name, "Legal name", {
      required: true,
      minLength: CLIENT_NAME_MIN_LENGTH,
      maxLength: CLIENT_NAME_MAX_LENGTH,
    });
    if (nameErr) errors.name = nameErr;
    else patch.name = name;
  }
  if (values.client_type !== initial.client_type) patch.client_type = values.client_type;
  for (const [key, parse] of [["pan", parsePan], ["gstin", parseGstin]] as const) {
    const parsed = parse(values[key]);
    const before = initial[key].trim().toUpperCase() || null;
    if (!parsed.ok) {
      if (values[key].trim().toUpperCase() !== (before ?? "")) errors[key] = parsed.error;
    } else if (parsed.value !== before) {
      patch[key] = parsed.value;
    }
  }
  const notes = values.internal_notes.trim() || null;
  if (notes !== (initial.internal_notes.trim() || null)) {
    const notesErr = notes
      ? meaningfulTextError(notes, "Internal notes", {
          minLength: 2,
          maxLength: CLIENT_NOTES_MAX_LENGTH,
          allowMultiline: true,
        })
      : null;
    if (notesErr) errors.internal_notes = notesErr;
    else patch.internal_notes = notes;
  }
  return { patch, errors };
}

export function ClientIdentityEditor({ client }: { client: ClientRecord }) {
  const canEdit = useCapability("clients:edit");
  const queryClient = useQueryClient();
  const id = useId();
  const saving = useRef(false);
  const [editor, setEditor] = useState<{ initial: Values; values: Values } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: ({ clientId, patch }: { clientId: string; patch: ClientUpdateInput }) =>
      updateClient(clientId, patch),
    retry: false,
    onSuccess: async (saved, { clientId }) => {
      await queryClient.cancelQueries({ queryKey: ["clients"] });
      queryClient.setQueryData(["clients", clientId], saved);
      queryClient.setQueriesData<ClientListResponse>(
        { queryKey: ["clients", "list"] },
        (previous) => previous && {
          ...previous,
          clients: previous.clients.map((row) => row.id === clientId ? saved : row),
        },
      );
      await queryClient.invalidateQueries({ queryKey: ["clients"] });
      setEditor(null);
      toast.success("Identity and tax details updated.");
    },
    onError: (err) => setError(apiErrorMessage(err, "Could not update identity and tax details.")),
    onSettled: () => { saving.current = false; },
  });

  if (!canEdit || !client.is_active) return null;

  const { patch, errors } = editor ? buildPatch(editor.initial, editor.values) : { patch: {}, errors: {} };
  const invalid = Object.keys(errors).length > 0;
  const dirty = Object.keys(patch).length > 0;
  const set = (key: keyof Values, value: string) =>
    setEditor((current) => current && { ...current, values: { ...current.values, [key]: value } });
  const fieldError = (key: keyof Values) => errors[key]
    ? <p id={`${id}-${key}-error`} className="mt-1 text-xs text-[var(--color-danger-500)]">{errors[key]}</p>
    : null;
  const described = (key: keyof Values, hint?: boolean) =>
    [hint ? `${id}-${key}-hint` : null, errors[key] ? `${id}-${key}-error` : null].filter(Boolean).join(" ") || undefined;

  return (
    <Dialog
      open={editor !== null}
      onOpenChange={(open) => {
        if (saving.current) return;
        setError(null);
        if (open) {
          const values = initialValues(client);
          setEditor({ initial: values, values: { ...values } });
        } else {
          setEditor(null);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" data-testid="client-edit-identity">
          <FileText className="h-4 w-4 shrink-0" aria-hidden /> Edit identity and tax
        </Button>
      </DialogTrigger>
      {editor ? (
        <DialogContent className="min-w-0 max-w-xl rounded-lg p-4 sm:p-6">
          <DialogHeader className="min-w-0 pr-8">
            <DialogTitle className="text-base tracking-normal">Edit identity and tax</DialogTitle>
            <DialogDescription className="[overflow-wrap:anywhere]">
              {client.kyc_status === "verified"
                ? "KYC is verified for this client. Changing the legal name, PAN or GSTIN does not reopen verification; record the reason in internal notes."
                : client.name}
            </DialogDescription>
          </DialogHeader>
          <form
            className="flex min-w-0 flex-col gap-4"
            aria-busy={mutation.isPending}
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (saving.current || invalid || !dirty) return;
              saving.current = true;
              setError(null);
              mutation.mutate({ clientId: client.id, patch });
            }}
          >
            <fieldset disabled={mutation.isPending} className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0 sm:col-span-2">
                <Label htmlFor={`${id}-name`}>Legal name</Label>
                <Input
                  id={`${id}-name`} className="mt-1 min-w-0" maxLength={CLIENT_NAME_MAX_LENGTH}
                  value={editor.values.name} aria-invalid={Boolean(errors.name)} aria-describedby={described("name")}
                  onChange={(event) => set("name", event.target.value)}
                />
                {fieldError("name")}
              </div>
              <div className="min-w-0 sm:col-span-2">
                <Label htmlFor={`${id}-client_type`}>Client type</Label>
                <select
                  id={`${id}-client_type`}
                  className="mt-1 h-10 w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                  value={editor.values.client_type}
                  onChange={(event) => set("client_type", event.target.value)}
                >
                  {CLIENT_TYPE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </div>
              <div className="min-w-0">
                <Label htmlFor={`${id}-pan`}>PAN</Label>
                <Input
                  id={`${id}-pan`} className="mt-1 min-w-0 font-mono uppercase" autoComplete="off" spellCheck={false}
                  maxLength={PAN_MAX_LENGTH} value={editor.values.pan}
                  aria-invalid={Boolean(errors.pan)} aria-describedby={described("pan", true)}
                  onChange={(event) => set("pan", event.target.value)}
                />
                <p id={`${id}-pan-hint`} className="mt-1 text-xs text-[var(--color-mute)]">{PAN_HINT}</p>
                {fieldError("pan")}
              </div>
              <div className="min-w-0">
                <Label htmlFor={`${id}-gstin`}>GSTIN</Label>
                <Input
                  id={`${id}-gstin`} className="mt-1 min-w-0 font-mono uppercase" autoComplete="off" spellCheck={false}
                  maxLength={GSTIN_MAX_LENGTH} value={editor.values.gstin}
                  aria-invalid={Boolean(errors.gstin)} aria-describedby={described("gstin", true)}
                  onChange={(event) => set("gstin", event.target.value)}
                />
                <p id={`${id}-gstin-hint`} className="mt-1 text-xs text-[var(--color-mute)]">{GSTIN_HINT}</p>
                {fieldError("gstin")}
              </div>
              <div className="min-w-0 sm:col-span-2">
                <Label htmlFor={`${id}-internal_notes`}>Internal notes</Label>
                <Textarea
                  id={`${id}-internal_notes`} className="mt-1 min-w-0" rows={4} maxLength={CLIENT_NOTES_MAX_LENGTH}
                  value={editor.values.internal_notes}
                  aria-invalid={Boolean(errors.internal_notes)}
                  aria-describedby={described("internal_notes")}
                  onChange={(event) => set("internal_notes", event.target.value)}
                />
                {fieldError("internal_notes")}
              </div>
            </fieldset>
            {error ? <p role="alert" className="break-words text-sm text-[var(--color-danger-500)]">{error}</p> : null}
            <DialogFooter className="min-w-0 sm:flex-wrap">
              <Button type="button" variant="outline" disabled={mutation.isPending} onClick={() => {
                if (!saving.current) setEditor(null);
              }}>
                <X className="h-4 w-4 shrink-0" aria-hidden /> Cancel
              </Button>
              <Button type="submit" disabled={mutation.isPending || invalid || !dirty}>
                <Save className="h-4 w-4 shrink-0" aria-hidden />
                {mutation.isPending ? "Saving..." : "Save changes"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
