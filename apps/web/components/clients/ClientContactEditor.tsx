"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil, Save, X } from "lucide-react";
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
import { apiErrorMessage } from "@/lib/api/config";
import {
  type ClientListResponse,
  type ClientRecord,
  updateClient,
} from "@/lib/api/endpoints";
import { useCapability } from "@/lib/capabilities";
import {
  addressTextError,
  emailError,
  personOrOrgNameError,
  phoneError,
  placeNameError,
  postalCodeError,
} from "@/lib/field-validation";

const CONTACT_FIELDS = [
  { key: "primary_contact_name", label: "Primary contact", maxLength: 255, autoComplete: "name" },
  { key: "primary_contact_email", label: "Email", maxLength: 254, autoComplete: "email" },
  { key: "primary_contact_phone", label: "Phone", maxLength: 40, autoComplete: "tel" },
  { key: "address_line_1", label: "Address line 1", maxLength: 255, autoComplete: "address-line1" },
  { key: "address_line_2", label: "Address line 2", maxLength: 255, autoComplete: "address-line2" },
  { key: "city", label: "City", maxLength: 255, autoComplete: "address-level2" },
  { key: "state", label: "State", maxLength: 120, autoComplete: "address-level1" },
  { key: "postal_code", label: "Postal code", maxLength: 20, autoComplete: "postal-code" },
  { key: "country", label: "Country", maxLength: 120, autoComplete: "country-name" },
] as const;

type ContactField = (typeof CONTACT_FIELDS)[number]["key"];
type ContactValues = Record<ContactField, string>;
type ContactPatch = Partial<Record<ContactField, string | null>>;

function contactValues(client: ClientRecord): ContactValues {
  return Object.fromEntries(
    CONTACT_FIELDS.map(({ key }) => [key, client[key] ?? ""]),
  ) as ContactValues;
}

function validateContactPatch(
  initial: ContactValues,
  values: ContactValues,
): { patch: ContactPatch; errors: Partial<Record<ContactField, string>> } {
  const patch: ContactPatch = {};
  const errors: Partial<Record<ContactField, string>> = {};
  const countryChanged = (values.country.trim() || null) !== (initial.country.trim() || null);
  const rawEffectiveCountry = countryChanged
    ? values.country.trim()
    : values.country.trim() || initial.country.trim();
  const effectiveCountry = rawEffectiveCountry || "International";

  for (const { key, label } of CONTACT_FIELDS) {
    const value = values[key].trim() || null;
    const before = initial[key].trim() || null;
    if (value === before) continue;
    if (value !== null) {
      let err: string | null = null;
      if (key === "primary_contact_name") {
        err = personOrOrgNameError(value, label, { minLength: 2, maxLength: 255 });
      } else if (key === "primary_contact_email") {
        err = emailError(value);
      } else if (key === "primary_contact_phone") {
        err = phoneError(value);
      } else if (key === "postal_code") {
        err = postalCodeError(value, effectiveCountry);
      } else if (key === "address_line_1" || key === "address_line_2") {
        err = addressTextError(value, label);
      } else if (key === "city") {
        err = placeNameError(value, label, { minLength: 2, maxLength: 255 });
      } else if (key === "state" || key === "country") {
        err = placeNameError(value, label, { minLength: 2, maxLength: 120 });
      }
      if (err) {
        errors[key] = err;
        continue;
      }
    }
    patch[key] = value;
  }

  const currentPostal = values.postal_code.trim();
  if (countryChanged && currentPostal && !errors.postal_code) {
    const postalErr = postalCodeError(currentPostal, effectiveCountry);
    if (postalErr) {
      errors.postal_code = postalErr;
    }
  }
  return { patch, errors };
}

export function ClientContactEditor({ client }: { client: ClientRecord }) {
  const canEdit = useCapability("clients:edit");
  const queryClient = useQueryClient();
  const id = useId();
  const saving = useRef(false);
  const [editor, setEditor] = useState<{
    initial: ContactValues;
    values: ContactValues;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: ({ clientId, patch }: { clientId: string; patch: ContactPatch }) =>
      updateClient(clientId, patch),
    retry: false,
    onSuccess: async (saved, { clientId }) => {
      // An older in-flight read must not replace the acknowledged update.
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
      toast.success("Contact details updated.");
    },
    onError: (err) => {
      setError(apiErrorMessage(err, "Could not update contact details."));
    },
    onSettled: () => { saving.current = false; },
  });

  const { patch, errors } = editor
    ? validateContactPatch(editor.initial, editor.values)
    : { patch: {} as ContactPatch, errors: {} as Partial<Record<ContactField, string>> };
  const invalid = Object.keys(errors).length > 0;
  const dirty = Object.keys(patch).length > 0;

  if (!canEdit || !client.is_active) return null;

  return (
    <Dialog
      open={editor !== null}
      onOpenChange={(open) => {
        if (saving.current) return;
        setError(null);
        if (open) {
          const values = contactValues(client);
          setEditor({ initial: values, values: { ...values } });
        } else {
          setEditor(null);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" data-testid="client-edit-contact">
          <Pencil className="h-4 w-4 shrink-0" aria-hidden /> Edit contact details
        </Button>
      </DialogTrigger>
      {editor ? (
        <DialogContent className="min-w-0 max-w-xl rounded-lg p-4 sm:p-6">
          <DialogHeader className="min-w-0 pr-8">
            <DialogTitle className="text-base tracking-normal">Edit contact details</DialogTitle>
            <DialogDescription className="[overflow-wrap:anywhere]">{client.name}</DialogDescription>
          </DialogHeader>
          <form
            className="flex min-w-0 flex-col gap-4"
            aria-busy={mutation.isPending}
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (saving.current || !canEdit || !client.is_active || invalid || !dirty) return;
              saving.current = true;
              setError(null);
              mutation.mutate({ clientId: client.id, patch });
            }}
          >
            <fieldset disabled={mutation.isPending} className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
              {CONTACT_FIELDS.map(({ key, label, maxLength, autoComplete }) => (
                <div key={key} className={`min-w-0 ${key.startsWith("address_line") ? "sm:col-span-2" : ""}`}>
                  <Label htmlFor={`${id}-${key}`}>{label}</Label>
                  <Input
                    id={`${id}-${key}`}
                    name={key}
                    type={key === "primary_contact_email" ? "email" : key === "primary_contact_phone" ? "tel" : "text"}
                    autoComplete={autoComplete}
                    maxLength={maxLength}
                    className="mt-1 min-w-0"
                    value={editor.values[key]}
                    aria-invalid={Boolean(errors[key]) || undefined}
                    aria-describedby={errors[key] ? `${id}-${key}-error` : undefined}
                    onChange={(event) => {
                      const value = event.target.value;
                      setEditor((current) => current && {
                        ...current, values: { ...current.values, [key]: value },
                      });
                    }}
                  />
                  {errors[key] ? (
                    <p
                      id={`${id}-${key}-error`}
                      role="alert"
                      className="mt-1 text-xs text-[var(--color-danger-500)]"
                    >
                      {errors[key]}
                    </p>
                  ) : null}
                </div>
              ))}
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
