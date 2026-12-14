"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Contact, Plus, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/Card";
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
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage } from "@/lib/api/config";
import { cn } from "@/lib/cn";
import {
  type ClientRecord,
  type ClientType,
  createClient,
  listClients,
} from "@/lib/api/endpoints";
import { useCapability } from "@/lib/capabilities";
import {
  CLIENT_NOTES_MAX_LENGTH,
  CLIENT_TYPE_OPTIONS,
  GSTIN_HINT,
  GSTIN_MAX_LENGTH,
  PAN_HINT,
  PAN_MAX_LENGTH,
  parseGstin,
  parsePan,
} from "@/lib/client-identifiers";
import { codeLabel } from "@/lib/display-labels";
import {
  addressTextError,
  emailError,
  meaningfulTextError,
  personOrOrgNameError,
  phoneError,
  placeNameError,
  postalCodeError,
} from "@/lib/field-validation";

type BadgeTone = "neutral" | "brand" | "success" | "warning";

const KYC_LABEL: Record<string, { label: string; tone: BadgeTone }> = {
  not_required: { label: "Verification not required", tone: "neutral" },
  required: { label: "Verification required", tone: "warning" },
  requested: { label: "Verification requested", tone: "brand" },
  submitted: { label: "Verification submitted", tone: "brand" },
  under_review: { label: "Verification under review", tone: "brand" },
  verified: { label: "KYC verified", tone: "success" },
  rejected: { label: "KYC rejected", tone: "warning" },
  expired: { label: "KYC expired", tone: "warning" },
};


export default function ClientsIndexPage() {
  const canCreate = useCapability("clients:create");
  const query = useQuery({
    queryKey: ["clients", "list"],
    queryFn: () => listClients(),
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        eyebrow="Clients"
        title="Clients & engagements"
        description="The law firm's client book — individuals and companies represented on one or more matters."
        actions={canCreate ? <NewClientDialog /> : null}
      />

      {query.isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : query.isError ? (
        <QueryErrorState
          title="Could not load clients"
          error={query.error}
          onRetry={query.refetch}
        />
      ) : query.data.clients.length === 0 ? (
        <EmptyState
          icon={Contact}
          title="No clients yet"
          description={
            canCreate
              ? "Add the first client. Once created you can assign them to any matter."
              : "A fee-earner on your team can add the first client."
          }
          action={canCreate ? <NewClientDialog /> : undefined}
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {query.data.clients.map((c) => (
            <ClientCard key={c.id} client={c} />
          ))}
        </div>
      )}
    </div>
  );
}


function ClientCard({ client }: { client: ClientRecord }): React.JSX.Element {
  const kyc = KYC_LABEL[client.kyc_status] ?? KYC_LABEL.required;
  return (
    <Link
      href={`/app/clients/${client.id}`}
      className="block"
      data-testid={`client-card-${client.id}`}
    >
      <Card boxed className={cn("h-full transition-colors hover:border-[var(--color-ink-3)]", !client.is_active && "opacity-60")}>
        <CardContent className="flex flex-col gap-3 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-[var(--color-ink)]">
                {client.name}
              </div>
              <div className="mt-0.5 text-xs text-[var(--color-mute)]">
                {codeLabel(client.client_type)}
                {client.city ? ` · ${client.city}` : ""}
                {!client.is_active ? " · archived" : ""}
              </div>
            </div>
            {client.kyc_status === "verified" ? (
              <ShieldCheck
                className="h-5 w-5 shrink-0 text-[var(--color-brand-600)]"
                aria-label="KYC verified"
              />
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-mute)]">
            <Badge tone={kyc.tone}>{kyc.label}</Badge>
            <span>
              {client.active_matters_count} active ·{" "}
              {client.total_matters_count} total
            </span>
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}


function NewClientDialog(): React.JSX.Element {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [clientType, setClientType] = useState<ClientType>("individual");
  const [contactName, setContactName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  // Strict Ledger #4 (BUG-022, 2026-04-22): the form now captures
  // the full mailing address — line_1, line_2, city, state,
  // postal_code, country. The backend gained address_line_1 +
  // address_line_2 + postal_code columns in migration 20260422_0002
  // so what the user types round-trips end-to-end.
  const [addressLine1, setAddressLine1] = useState("");
  const [addressLine2, setAddressLine2] = useState("");
  const [city, setCity] = useState("");
  const [stateName, setStateName] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [country, setCountry] = useState("India");
  const [pan, setPan] = useState("");
  const [gstin, setGstin] = useState("");
  const [internalNotes, setInternalNotes] = useState("");
  const parsedPan = parsePan(pan);
  const parsedGstin = parseGstin(gstin);
  const rawNameErr = personOrOrgNameError(name, "Name", {
    required: true,
    minLength: 2,
    maxLength: 255,
  });
  const nameErr = name.length > 0 || nameTouched ? rawNameErr : null;
  const contactErr = personOrOrgNameError(contactName, "Contact name", {
    minLength: 2,
    maxLength: 255,
  });
  const cityErr = placeNameError(city, "City", { minLength: 2, maxLength: 255 });
  const emailErr = emailError(email);
  const phoneErr = phoneError(phone);
  const stateErr = placeNameError(stateName, "State", { minLength: 2, maxLength: 120 });
  const countryErr = placeNameError(country, "Country", { minLength: 2, maxLength: 120 });
  const postalErr = postalCodeError(postalCode, country || "India");
  const addr1Err = addressTextError(addressLine1, "Address line 1");
  const addr2Err = addressTextError(addressLine2, "Address line 2");
  const notesErr = internalNotes.trim()
    ? meaningfulTextError(internalNotes, "Internal notes", {
        minLength: 2,
        maxLength: CLIENT_NOTES_MAX_LENGTH,
        allowMultiline: true,
      })
    : null;
  const hasFieldError = Boolean(
    rawNameErr ||
      contactErr ||
      cityErr ||
      emailErr ||
      phoneErr ||
      stateErr ||
      countryErr ||
      postalErr ||
      addr1Err ||
      addr2Err ||
      notesErr ||
      !parsedPan.ok ||
      !parsedGstin.ok,
  );

  const mutation = useMutation({
    mutationFn: () =>
      createClient({
        name: name.trim(),
        client_type: clientType,
        primary_contact_name: contactName.trim() || null,
        primary_contact_email: email.trim() || null,
        primary_contact_phone: phone.trim() || null,
        address_line_1: addressLine1.trim() || null,
        address_line_2: addressLine2.trim() || null,
        city: city.trim() || null,
        state: stateName.trim() || null,
        postal_code: postalCode.trim() || null,
        country: country.trim() || null,
        pan: parsedPan.ok ? parsedPan.value : null,
        gstin: parsedGstin.ok ? parsedGstin.value : null,
        internal_notes: internalNotes.trim() || null,
      }),
    onSuccess: async () => {
      toast.success("Client added.");
      setOpen(false);
      setName("");
      setNameTouched(false);
      setContactName("");
      setEmail("");
      setPhone("");
      setAddressLine1("");
      setAddressLine2("");
      setCity("");
      setStateName("");
      setPostalCode("");
      setCountry("India");
      setPan("");
      setGstin("");
      setInternalNotes("");
      setClientType("individual");
      await queryClient.invalidateQueries({ queryKey: ["clients", "list"] });
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not add client."));
    },
  });

  const canSubmit = !hasFieldError && !mutation.isPending;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setNameTouched(false);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" data-testid="new-client-open">
          <Plus className="h-4 w-4" aria-hidden /> New client
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add a client</DialogTitle>
          <DialogDescription>
            Clients are reusable across matters. New clients start with KYC verification required.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setNameTouched(true);
            if (canSubmit) mutation.mutate();
          }}
        >
          <div>
            <Label htmlFor="client-name">Name</Label>
            <Input
              id="client-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => setNameTouched(true)}
              placeholder="Acme Industries Pvt Ltd"
              required
              minLength={2}
              maxLength={255}
              aria-invalid={Boolean(nameErr) || undefined}
              aria-describedby={nameErr ? "client-name-error" : undefined}
              data-testid="new-client-name"
            />
            {nameErr ? (
              <p id="client-name-error" role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                {nameErr}
              </p>
            ) : null}
          </div>
          <div>
            <Label htmlFor="client-type">Type</Label>
            <Select
              value={clientType}
              onValueChange={(value) => setClientType(value as ClientType)}
            >
              <SelectTrigger id="client-type" data-testid="new-client-type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CLIENT_TYPE_OPTIONS.map((t) => (
                  <SelectItem key={t.value} value={t.value}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="client-contact">Contact name</Label>
              <Input
                id="client-contact"
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                maxLength={255}
                aria-invalid={Boolean(contactErr) || undefined}
                aria-describedby={contactErr ? "client-contact-error" : undefined}
              />
              {contactErr ? (
                <p id="client-contact-error" role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                  {contactErr}
                </p>
              ) : null}
            </div>
            <div>
              <Label htmlFor="client-city">City</Label>
              <Input
                id="client-city"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                maxLength={255}
                aria-invalid={Boolean(cityErr) || undefined}
                aria-describedby={cityErr ? "client-city-error" : undefined}
              />
              {cityErr ? (
                <p id="client-city-error" role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                  {cityErr}
                </p>
              ) : null}
            </div>
            <div>
              <Label htmlFor="client-email">Email</Label>
              <Input
                id="client-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                maxLength={254}
                aria-invalid={Boolean(emailErr) || undefined}
                aria-describedby={emailErr ? "client-email-error" : undefined}
              />
              {emailErr ? (
                <p id="client-email-error" role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                  {emailErr}
                </p>
              ) : null}
            </div>
            <div>
              <Label htmlFor="client-phone">Phone</Label>
              <Input
                id="client-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                maxLength={40}
                aria-invalid={Boolean(phoneErr) || undefined}
                aria-describedby={phoneErr ? "client-phone-error" : undefined}
              />
              {phoneErr ? (
                <p id="client-phone-error" role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                  {phoneErr}
                </p>
              ) : null}
            </div>
            <div>
              <Label htmlFor="client-state">State</Label>
              <Input
                id="client-state"
                value={stateName}
                onChange={(e) => setStateName(e.target.value)}
                maxLength={120}
                aria-invalid={Boolean(stateErr) || undefined}
                aria-describedby={stateErr ? "client-state-error" : undefined}
              />
              {stateErr ? (
                <p id="client-state-error" role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                  {stateErr}
                </p>
              ) : null}
            </div>
            <div>
              <Label htmlFor="client-postal">Postal code</Label>
              <Input
                id="client-postal"
                value={postalCode}
                onChange={(e) => setPostalCode(e.target.value)}
                maxLength={20}
                aria-invalid={Boolean(postalErr) || undefined}
                aria-describedby={postalErr ? "client-postal-error" : undefined}
              />
              {postalErr ? (
                <p id="client-postal-error" role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                  {postalErr}
                </p>
              ) : null}
            </div>
            <div>
              <Label htmlFor="client-country">Country</Label>
              <Input
                id="client-country"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                maxLength={120}
                aria-invalid={Boolean(countryErr) || undefined}
                aria-describedby={countryErr ? "client-country-error" : undefined}
              />
              {countryErr ? (
                <p id="client-country-error" role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                  {countryErr}
                </p>
              ) : null}
            </div>
          </div>
          {/* Strict Ledger #4 (BUG-022): full street address. */}
          <div>
            <Label htmlFor="client-address-1">Address line 1</Label>
            <Input
              id="client-address-1"
              value={addressLine1}
              onChange={(e) => setAddressLine1(e.target.value)}
              maxLength={255}
              placeholder="Door no., street"
              aria-invalid={Boolean(addr1Err) || undefined}
              aria-describedby={addr1Err ? "client-address-1-error" : undefined}
            />
            {addr1Err ? (
              <p id="client-address-1-error" role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                {addr1Err}
              </p>
            ) : null}
          </div>
          <div>
            <Label htmlFor="client-address-2">Address line 2 (optional)</Label>
            <Input
              id="client-address-2"
              value={addressLine2}
              onChange={(e) => setAddressLine2(e.target.value)}
              maxLength={255}
              placeholder="Locality, landmark"
              aria-invalid={Boolean(addr2Err) || undefined}
              aria-describedby={addr2Err ? "client-address-2-error" : undefined}
            />
            {addr2Err ? (
              <p id="client-address-2-error" role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                {addr2Err}
              </p>
            ) : null}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0">
              <Label htmlFor="client-pan">PAN (optional)</Label>
              <Input
                id="client-pan"
                className="font-mono uppercase"
                value={pan}
                onChange={(e) => setPan(e.target.value)}
                maxLength={PAN_MAX_LENGTH}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={!parsedPan.ok}
                aria-describedby="client-pan-hint"
                data-testid="new-client-pan"
              />
              <p id="client-pan-hint" className={`mt-1 text-xs ${parsedPan.ok ? "text-[var(--color-mute)]" : "text-[var(--color-danger-500)]"}`}>
                {parsedPan.ok ? PAN_HINT : parsedPan.error}
              </p>
            </div>
            <div className="min-w-0">
              <Label htmlFor="client-gstin">GSTIN (optional)</Label>
              <Input
                id="client-gstin"
                className="font-mono uppercase"
                value={gstin}
                onChange={(e) => setGstin(e.target.value)}
                maxLength={GSTIN_MAX_LENGTH}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={!parsedGstin.ok}
                aria-describedby="client-gstin-hint"
                data-testid="new-client-gstin"
              />
              <p id="client-gstin-hint" className={`mt-1 text-xs ${parsedGstin.ok ? "text-[var(--color-mute)]" : "text-[var(--color-danger-500)]"}`}>
                {parsedGstin.ok ? GSTIN_HINT : parsedGstin.error}
              </p>
            </div>
          </div>
          <div>
            <Label htmlFor="client-internal-notes">Internal notes (optional)</Label>
            <Textarea
              id="client-internal-notes"
              rows={3}
              value={internalNotes}
              onChange={(e) => setInternalNotes(e.target.value)}
              maxLength={CLIENT_NOTES_MAX_LENGTH}
              aria-invalid={Boolean(notesErr) || undefined}
              aria-describedby={notesErr ? "client-notes-error" : undefined}
            />
            {notesErr ? (
              <p id="client-notes-error" role="alert" className="mt-1 text-xs text-[var(--color-danger-500)]">
                {notesErr}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!canSubmit}
              data-testid="new-client-submit"
            >
              {mutation.isPending ? "Adding…" : "Add client"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
