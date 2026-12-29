"use client";

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { ChevronDown, Contact, Plus, RotateCcw } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { DataTable } from "@/components/ui/DataTable";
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
import { ClientsViews } from "@/components/app/HubViews";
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
import {
  type ClientKycStatus,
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
import { cn } from "@/lib/cn";
import { enumLabel } from "@/lib/display-labels";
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

const CLIENT_PAGE_SIZE = 50;
const CLIENT_SEARCH_DEBOUNCE_MS = 250;

const CLIENT_KYC_STATUS_META: Record<ClientKycStatus, { label: string; tone: BadgeTone }> = {
  not_required: { label: "Verification not required", tone: "neutral" },
  required: { label: "Verification required", tone: "warning" },
  requested: { label: "Verification requested", tone: "brand" },
  submitted: { label: "Verification submitted", tone: "brand" },
  under_review: { label: "Verification under review", tone: "brand" },
  verified: { label: "KYC verified", tone: "success" },
  rejected: { label: "KYC rejected", tone: "warning" },
  expired: { label: "KYC expired", tone: "warning" },
};

const CLIENT_KYC_FILTER_OPTIONS: Array<{ value: ClientKycStatus; label: string }> = (
  Object.entries(CLIENT_KYC_STATUS_META) as Array<
    [ClientKycStatus, { label: string; tone: BadgeTone }]
  >
).map(([value, meta]) => ({ value, label: meta.label }));

// Cell 0 contains only plain text and inline spans because DataTable wraps
// cell 0 in `<Link data-row-primary="">` when `rowHref` is provided.
const CLIENT_COLUMNS: ColumnDef<ClientRecord, unknown>[] = [
  {
    accessorKey: "name",
    header: "Client",
    cell: (ctx) => {
      const client = ctx.row.original;
      return (
        <span className="inline-flex flex-wrap items-center gap-2">
          <span className="font-semibold text-[var(--color-ink)]">{client.name}</span>
          {client.is_active === false ? (
            <Badge tone="neutral">Inactive</Badge>
          ) : null}
        </span>
      );
    },
  },
  {
    accessorKey: "client_type",
    header: "Type",
    cell: (ctx) => (
      <span className="text-[var(--color-ink-2)]">
        {enumLabel(ctx.row.original.client_type)}
      </span>
    ),
  },
  {
    id: "primary_contact",
    header: "Primary Contact",
    accessorFn: (client) =>
      [client.primary_contact_name, client.primary_contact_email]
        .filter(Boolean)
        .join(" "),
    cell: (ctx) => {
      const client = ctx.row.original;
      if (!client.primary_contact_name && !client.primary_contact_email) {
        return <span className="text-[var(--color-mute-2)]">—</span>;
      }
      return (
        <div className="flex flex-col">
          {client.primary_contact_name ? (
            <span className="text-[var(--color-ink-2)]">
              {client.primary_contact_name}
            </span>
          ) : null}
          {client.primary_contact_email ? (
            <span className="text-xs text-[var(--color-mute)]">
              {client.primary_contact_email}
            </span>
          ) : null}
        </div>
      );
    },
  },
  {
    id: "location",
    header: "Location",
    accessorFn: (client) => [client.city, client.state].filter(Boolean).join(", "),
    cell: (ctx) => {
      const client = ctx.row.original;
      const location = [client.city, client.state].filter(Boolean).join(", ");
      return location ? (
        <span className="text-[var(--color-ink-2)]">{location}</span>
      ) : (
        <span className="text-[var(--color-mute-2)]">—</span>
      );
    },
  },
  {
    accessorKey: "kyc_status",
    header: "KYC Status",
    cell: (ctx) => {
      const client = ctx.row.original;
      const kyc =
        CLIENT_KYC_STATUS_META[client.kyc_status] ??
        CLIENT_KYC_STATUS_META.required;
      return (
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={kyc.tone}>{kyc.label}</Badge>
          <span className="text-xs text-[var(--color-mute)]">
            {client.active_matters_count ?? 0} active ·{" "}
            {client.total_matters_count ?? 0} total
          </span>
        </div>
      );
    },
  },
];

export default function ClientsIndexPage() {
  const canCreate = useCapability("clients:create");
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | ClientType>("all");
  const [kycFilter, setKycFilter] = useState<"all" | ClientKycStatus>("all");
  const [cursorStack, setCursorStack] = useState<Array<string | null>>([null]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
      setCursorStack([null]);
    }, CLIENT_SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const pageIndex = cursorStack.length - 1;
  const currentCursor = cursorStack[pageIndex] ?? null;

  useEffect(() => {
    setCursorStack([null]);
  }, [typeFilter, kycFilter]);

  const query = useQuery({
    queryKey: [
      "clients",
      "directory",
      {
        q: debouncedQuery,
        client_type: typeFilter === "all" ? undefined : typeFilter,
        kyc_status: kycFilter === "all" ? undefined : kycFilter,
        cursor: currentCursor,
        limit: CLIENT_PAGE_SIZE,
      },
    ],
    queryFn: ({ signal }) =>
      listClients({
        q: debouncedQuery || undefined,
        client_type: typeFilter === "all" ? undefined : typeFilter,
        kyc_status: kycFilter === "all" ? undefined : kycFilter,
        limit: CLIENT_PAGE_SIZE,
        cursor: currentCursor ?? undefined,
        signal,
      }),
    placeholderData: keepPreviousData,
  });

  const loadedClients = useMemo(
    () => query.data?.clients ?? [],
    [query.data?.clients],
  );
  const nextCursor = query.data?.next_cursor ?? null;
  const hasNextPage = Boolean(nextCursor);

  const visibleClients = useMemo(
    () =>
      loadedClients.filter((client) => {
        if (typeFilter !== "all" && client.client_type !== typeFilter) {
          return false;
        }
        if (kycFilter !== "all" && client.kyc_status !== kycFilter) {
          return false;
        }
        return true;
      }),
    [kycFilter, loadedClients, typeFilter],
  );

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    Boolean(debouncedQuery) ||
    typeFilter !== "all" ||
    kycFilter !== "all";

  function resetFilters() {
    setSearchQuery("");
    setDebouncedQuery("");
    setTypeFilter("all");
    setKycFilter("all");
    setCursorStack([null]);
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Clients"
        description="The law firm's client book — individuals and companies represented on one or more matters."
        actions={canCreate ? <NewClientDialog /> : null}
      />
      <ClientsViews current="clients" />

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
      ) : loadedClients.length === 0 &&
        !hasActiveFilters &&
        pageIndex === 0 &&
        !query.isPlaceholderData ? (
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
        <div className="flex flex-col gap-4">
          <div
            className="flex flex-wrap items-end gap-3"
            role="group"
            aria-label="Client filters"
          >
            <div className="flex w-44 flex-col gap-1">
              <Label htmlFor="client-filter-type">Type</Label>
              <Select
                value={typeFilter}
                onValueChange={(value) => {
                  setTypeFilter(value as "all" | ClientType);
                  setCursorStack([null]);
                }}
              >
                <SelectTrigger id="client-filter-type" aria-label="Filter by client type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All types</SelectItem>
                  {CLIENT_TYPE_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex w-56 flex-col gap-1">
              <Label htmlFor="client-filter-kyc">KYC status</Label>
              <Select
                value={kycFilter}
                onValueChange={(value) => {
                  setKycFilter(value as "all" | ClientKycStatus);
                  setCursorStack([null]);
                }}
              >
                <SelectTrigger id="client-filter-kyc" aria-label="Filter by KYC status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All KYC statuses</SelectItem>
                  {CLIENT_KYC_FILTER_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {hasActiveFilters ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={resetFilters}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Reset filters
              </Button>
            ) : null}
          </div>

          <DataTable
            columns={CLIENT_COLUMNS}
            data={visibleClients}
            getRowId={(client) => client.id}
            rowHref={(client) => `/app/clients/${client.id}`}
            rowTestId={(client) => `client-card-${client.id}`}
            rowClassName={(client) =>
              client.is_active === false ? "opacity-65" : undefined
            }
            pinLastColumn
            filterPlaceholder="Search clients by name, contact, email, or city…"
            emptyState={
              <div className="flex flex-col items-center gap-3">
                <span>No clients match this search or these filters.</span>
                {hasActiveFilters ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={resetFilters}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Reset filters
                  </Button>
                ) : null}
              </div>
            }
            server={{
              search: searchQuery,
              onSearchChange: (value) => setSearchQuery(value),
              pageIndex,
              pageSize: CLIENT_PAGE_SIZE,
              totalCount: null,
              canPreviousPage: pageIndex > 0,
              canNextPage: hasNextPage,
              busy: query.isPlaceholderData,
              allRowsLoaded: pageIndex === 0 && !hasNextPage && !query.isPlaceholderData,
              onPreviousPage: () =>
                setCursorStack((prev) =>
                  prev.length > 1 ? prev.slice(0, -1) : prev,
                ),
              onNextPage: () => {
                if (nextCursor) {
                  setCursorStack((prev) => [...prev, nextCursor]);
                }
              },
            }}
          />
        </div>
      )}
    </div>
  );
}

function NewClientDialog(): React.JSX.Element {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsId = `new-client-details-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [clientType, setClientType] = useState<ClientType>("individual");
  const [contactName, setContactName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  // Strict Ledger #4 (BUG-022, 2026-04-22): the form captures the full Indian
  // mailing address in standard order — line_1, line_2, city, state,
  // postal_code, country.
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
  const emailErr = emailError(email);
  const phoneErr = phoneError(phone);
  const addr1Err = addressTextError(addressLine1, "Address line 1");
  const addr2Err = addressTextError(addressLine2, "Address line 2");
  const cityErr = placeNameError(city, "City", { minLength: 2, maxLength: 255 });
  const stateErr = placeNameError(stateName, "State", { minLength: 2, maxLength: 120 });
  const postalErr = postalCodeError(postalCode, country || "India");
  const countryErr = placeNameError(country, "Country", { minLength: 2, maxLength: 120 });
  const notesErr = internalNotes.trim()
    ? meaningfulTextError(internalNotes, "Internal notes", {
        minLength: 2,
        maxLength: CLIENT_NOTES_MAX_LENGTH,
        allowMultiline: true,
      })
    : null;
  const hasDetailError = Boolean(
    addr1Err ||
      addr2Err ||
      cityErr ||
      stateErr ||
      postalErr ||
      countryErr ||
      notesErr ||
      !parsedPan.ok ||
      !parsedGstin.ok,
  );
  const hasFieldError = Boolean(
    rawNameErr || contactErr || emailErr || phoneErr || hasDetailError,
  );

  // Never hide a validation error behind a collapsed "More details" section.
  useEffect(() => {
    if (hasDetailError) {
      setDetailsOpen(true);
    }
  }, [hasDetailError]);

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
      setDetailsOpen(false);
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
      await queryClient.invalidateQueries({ queryKey: ["clients"] });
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
        if (!next) {
          setNameTouched(false);
        } else {
          const hasFilledDetails = Boolean(
            addressLine1 ||
              addressLine2 ||
              city ||
              stateName ||
              postalCode ||
              (country && country !== "India") ||
              pan ||
              gstin ||
              internalNotes ||
              hasDetailError,
          );
          setDetailsOpen(hasFilledDetails);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" data-testid="new-client-open">
          <Plus className="h-4 w-4" aria-hidden /> New client
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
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
            if (hasDetailError) {
              setDetailsOpen(true);
              return;
            }
            if (canSubmit) mutation.mutate();
          }}
        >
          {/* Rule R1: 5 core fields visible immediately. */}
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
          <div className="grid gap-3 sm:grid-cols-2">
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
          </div>

          <div>
            <button
              type="button"
              aria-expanded={detailsOpen}
              aria-controls={detailsId}
              data-testid="new-client-more-details"
              onClick={() => setDetailsOpen((current) => !current)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md text-sm font-semibold text-[var(--color-ink-2)] hover:text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] max-md:min-h-11"
            >
              <ChevronDown
                aria-hidden
                className={cn("h-4 w-4 transition-transform", detailsOpen ? "" : "-rotate-90")}
              />
              More details
            </button>
            <p className="text-xs text-[var(--color-mute)]">
              Mailing address, PAN, GSTIN, and internal notes. All optional.
            </p>
          </div>

          <div
            id={detailsId}
            hidden={!detailsOpen}
            data-testid="new-client-details"
            className={cn("flex flex-col gap-3", !detailsOpen && "hidden")}
          >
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
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                <Label htmlFor="client-pan">PAN (optional)</Label>
                <Input
                  id="client-pan"
                  className="tabular-nums"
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
                  className="tabular-nums"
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
