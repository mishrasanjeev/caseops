"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Loader2, Plus } from "lucide-react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useId, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { ClientPicker } from "@/components/clients/ClientPicker";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import type {
  ForumCategory,
  ForumSelection,
} from "@/components/matters/ForumSelector";
import type { ForumCatalogEntry } from "@/lib/api/schemas";
import { apiErrorMessage } from "@/lib/api/config";
import { createMatter, fetchForumCatalog } from "@/lib/api/endpoints";
import { useCapability } from "@/lib/capabilities";
import { cn } from "@/lib/cn";
import { CLAIM_CURRENCIES, parseClaimAmountInput } from "@/lib/matter-claim";
import {
  MATTER_CODE_MESSAGE,
  normalizeMatterCodeInput,
} from "@/lib/matter-code";

const ForumSelector = dynamic(
  () => import("@/components/matters/ForumSelector").then((m) => m.ForumSelector),
  {
    ssr: false,
    loading: () => (
      <div className="h-24 animate-pulse rounded-md bg-[var(--color-surface-subtle)]" />
    ),
  },
);

const EMPTY_FORUM_SELECTION: ForumSelection = {
  forum_category: "high_court",
  forum_level: "high_court",
  court_id: null,
  court_name: null,
  forum_catalog_entry_id: null,
  forum_state: null,
  forum_district: null,
  forum_city: null,
  forum_consumer_level: null,
};

function isLegacyForumSelection(value: ForumSelection): boolean {
  return (
    value.forum_category === "legacy" ||
    (value.forum_category === undefined &&
      !value.forum_catalog_entry_id &&
      !value.court_id &&
      Boolean(value.court_name?.trim()))
  );
}

function isDistrictFallbackForumSelection(value: ForumSelection): boolean {
  return (
    value.forum_category === "district_court" &&
    value.forum_level === "lower_court" &&
    !value.forum_catalog_entry_id &&
    !value.court_id
  );
}

function isConsumerDistrictFallbackForumSelection(
  value: ForumSelection,
): boolean {
  return (
    ["consumer_forum", "district_commission"].includes(
      value.forum_category ?? "",
    ) &&
    value.forum_level === "tribunal" &&
    value.forum_consumer_level === "district" &&
    !value.forum_catalog_entry_id &&
    !value.court_id
  );
}

function categoryFromEntry(entry: ForumCatalogEntry): ForumCategory {
  if (entry.forum_type !== "consumer_forum") {
    return entry.forum_type as ForumCategory;
  }
  if (entry.consumer_level === "national") return "ncdrc";
  if (entry.consumer_level === "state") return "state_commission";
  return "district_commission";
}

function forumSelectionFromEntry(entry: ForumCatalogEntry): ForumSelection {
  return {
    forum_category: categoryFromEntry(entry),
    forum_level: entry.forum_level,
    court_id: entry.court_id ?? null,
    court_name: entry.name,
    forum_catalog_entry_id: entry.id,
    forum_state: entry.state ?? null,
    forum_district: entry.district ?? null,
    forum_city: entry.city ?? null,
    forum_consumer_level: entry.consumer_level ?? null,
  };
}

const schema = z.object({
  title: z.string().min(3, "At least 3 characters."),
  matter_code: z
    .string()
    .transform((value) => normalizeMatterCodeInput(value))
    .pipe(
      z
        .string()
        .min(2, "At least 2 characters.")
        .max(40, "Keep it short and unique.")
        .regex(/^[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])$/, MATTER_CODE_MESSAGE),
    ),
  practice_area: z.string().min(2, "Practice area helps classify the work."),
  client_name: z.string().optional(),
  opposing_party: z.string().optional(),
  case_number: z.string().max(120, "Case number is too long.").optional(),
  temporary_e_case_number: z
    .string()
    .max(120, "Temporary E-Case number is too long.")
    .optional(),
  cnr_number: z.string().max(32, "CNR number is too long.").optional(),
  next_hearing_on: z.string().optional(),
  claim_amount: z.string().superRefine((value, ctx) => {
    const parsed = parseClaimAmountInput(value);
    if (!parsed.ok) ctx.addIssue({ code: "custom", message: parsed.error });
  }),
  claim_currency: z.string().regex(/^[A-Z]{3}$/, "Choose a currency."),
  status: z.enum(["intake", "active", "on_hold"]),
  description: z.string().max(2000).optional(),
});

type FormValues = z.infer<typeof schema>;

/** The claim part of the create payload; nothing when no amount was typed. */
function claimPayload(values: FormValues): {
  claim_amount_minor?: number;
  claim_currency?: string;
} {
  const parsed = parseClaimAmountInput(values.claim_amount);
  if (!parsed.ok || parsed.minor === null) return {};
  return { claim_amount_minor: parsed.minor, claim_currency: values.claim_currency };
}

const STATUSES: { value: FormValues["status"]; label: string }[] = [
  { value: "active", label: "Active" },
  { value: "intake", label: "Intake" },
  { value: "on_hold", label: "On hold" },
];

/** The optional fields kept under "More details". */
const DETAIL_FIELDS = [
  "temporary_e_case_number",
  "case_number",
  "cnr_number",
  "next_hearing_on",
  "claim_amount",
  "claim_currency",
  "status",
  "description",
] as const satisfies readonly (keyof FormValues)[];

/**
 * Arriving by the New matter link opens the form once. The marker is then
 * taken out of the address, so a reload or the back button does not open the
 * form again on someone who has closed it.
 *
 * The link can also be followed while this page is already open (the search
 * box offers "New matter" everywhere), so the address is read again whenever
 * the router reports a change to it, not only when the page first appears.
 */
function OpenFromLink({ onOpen }: { onOpen: () => void }) {
  const marker = useSearchParams()?.get("new") ?? null;
  useEffect(() => {
    const address = new URL(window.location.href);
    if (address.searchParams.get("new") !== "1") return;
    address.searchParams.delete("new");
    // A null state, as Next.js documents for the native history calls: the
    // router then takes the new address as its own. Handing back the
    // router's state object would leave it believing the marker is still there.
    window.history.replaceState(null, "", `${address.pathname}${address.search}${address.hash}`);
    onOpen();
  }, [marker, onOpen]);
  return null;
}

export function NewMatterDialog({ opensFromLink = false }: { opensFromLink?: boolean }) {
  const [open, setOpen] = useState(false);
  const openFromLink = useCallback(() => setOpen(true), []);
  const [forumSelection, setForumSelection] = useState<ForumSelection>(
    EMPTY_FORUM_SELECTION,
  );
  // An existing client to link as the primary client (same validation as
  // linking from the Matter overview); empty keeps the typed name.
  const [linkClientId, setLinkClientId] = useState("");
  const [linkClientName, setLinkClientName] = useState("");
  const canLinkClients = useCapability("clients:edit");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsId = `new-matter-details${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const queryClient = useQueryClient();
  const forumCatalogQuery = useQuery({
    queryKey: ["courts", "forum-catalog"],
    queryFn: fetchForumCatalog,
    enabled: open,
  });
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      title: "",
      matter_code: "",
      client_name: "",
      opposing_party: "",
      case_number: "",
      temporary_e_case_number: "",
      cnr_number: "",
      next_hearing_on: "",
      claim_amount: "",
      claim_currency: "INR",
      practice_area: "",
      status: "active",
      description: "",
    },
  });
  const forumCatalogEntries = forumCatalogQuery.data?.entries ?? [];
  const forumCatalogEmpty =
    forumCatalogQuery.isSuccess && forumCatalogEntries.length === 0;
  const forumCatalogFailed = forumCatalogQuery.isError;
  const forumCatalogUnavailable = forumCatalogFailed || forumCatalogEmpty;
  const legacyFallbackSelected = isLegacyForumSelection(forumSelection);
  const legacyFallbackIncomplete =
    forumCatalogUnavailable &&
    legacyFallbackSelected &&
    !forumSelection.court_name?.trim();
  const districtFallbackIncomplete =
    isDistrictFallbackForumSelection(forumSelection) &&
    (!forumSelection.forum_district?.trim() ||
      !forumSelection.court_name?.trim());
  const consumerDistrictFallbackIncomplete =
    isConsumerDistrictFallbackForumSelection(forumSelection) &&
    (!forumSelection.forum_district?.trim() ||
      !forumSelection.court_name?.trim());
  const forumSubmissionBlocked =
    forumCatalogQuery.isPending ||
    (forumCatalogUnavailable && !legacyFallbackSelected) ||
    legacyFallbackIncomplete ||
    districtFallbackIncomplete ||
    consumerDistrictFallbackIncomplete;
  const forumCatalogStatusMessage = forumCatalogQuery.isPending
    ? "Loading forum catalog before matter creation."
    : forumCatalogFailed
      ? "Forum catalog could not be loaded. Select Other / uncatalogued and enter a court or forum name to use the legacy fallback."
      : forumCatalogEmpty
        ? "Forum catalog is empty. Select Other / uncatalogued and enter a court or forum name to use the legacy fallback."
        : null;
  const forumCatalogStatusTone = forumCatalogFailed
    ? "error"
    : forumCatalogEmpty
      ? "warning"
      : "info";
  const shouldApplyDefaultForumSelection =
    forumSelection.forum_category === "high_court" &&
    forumSelection.forum_level === "high_court" &&
    !forumSelection.forum_catalog_entry_id &&
    !forumSelection.court_id &&
    !forumSelection.court_name &&
    !forumSelection.forum_state &&
    !forumSelection.forum_district &&
    !forumSelection.forum_city &&
    !forumSelection.forum_consumer_level;

  useEffect(() => {
    if (!open || !shouldApplyDefaultForumSelection) return;
    const entries = forumCatalogQuery.data?.entries ?? [];
    const defaultEntry =
      entries.find((entry) => entry.id === "hc:delhi") ??
      entries.find((entry) => entry.forum_type === "high_court") ??
      entries[0];
    if (defaultEntry) setForumSelection(forumSelectionFromEntry(defaultEntry));
  }, [forumCatalogQuery.data?.entries, open, shouldApplyDefaultForumSelection]);

  // Nothing under More details is ever saved unseen. Closing the dialog with
  // Escape or a click outside keeps what was typed (only Cancel and a
  // successful save clear it), so on opening the section starts open whenever
  // one of its fields holds something other than its starting value.
  const getValues = form.getValues;
  useEffect(() => {
    if (!open) return;
    const starting = form.formState.defaultValues ?? {};
    setDetailsOpen(DETAIL_FIELDS.some((field) => getValues(field) !== (starting[field] ?? "")));
    // Read once per opening; defaults do not change while the dialog is open.
  }, [open, getValues]);
  // A mistake in an optional field must never be hidden behind a closed
  // section. This runs on every refused save, not only the first: the section
  // is opened and the cursor is put in the first field that needs fixing.
  const [focusDetail, setFocusDetail] = useState<(typeof DETAIL_FIELDS)[number] | null>(null);
  const setFocus = form.setFocus;
  useEffect(() => {
    if (!focusDetail || !detailsOpen) return;
    // The section has rendered by now, so the field can take the cursor.
    setFocus(focusDetail);
    setFocusDetail(null);
  }, [focusDetail, detailsOpen, setFocus]);

  const mutation = useMutation({
    mutationFn: (values: FormValues) =>
      createMatter({
        title: values.title.trim(),
        matter_code: normalizeMatterCodeInput(values.matter_code),
        ...(linkClientId
          ? { client_id: linkClientId }
          : { client_name: values.client_name?.trim() || undefined }),
        opposing_party: values.opposing_party?.trim() || undefined,
        case_number: values.case_number?.trim() || undefined,
        temporary_e_case_number:
          values.temporary_e_case_number?.trim() || undefined,
        cnr_number: values.cnr_number?.trim() || undefined,
        next_hearing_on: values.next_hearing_on || undefined,
        ...claimPayload(values),
        practice_area: values.practice_area?.trim() || undefined,
        description: values.description?.trim() || undefined,
        forum_level: forumSelection.forum_level,
        court_id: forumSelection.court_id,
        court_name: forumSelection.court_name || undefined,
        forum_catalog_entry_id: forumSelection.forum_catalog_entry_id,
        forum_state: forumSelection.forum_state,
        forum_district: forumSelection.forum_district,
        forum_city: forumSelection.forum_city,
        forum_consumer_level: forumSelection.forum_consumer_level,
        status: values.status,
      }),
    onSuccess: () => {
      toast.success("Matter created");
      form.reset();
      setLinkClientId("");
      setForumSelection(EMPTY_FORUM_SELECTION);
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["matters"] });
      if (linkClientId) void queryClient.invalidateQueries({ queryKey: ["clients"] });
    },
    onError: (err) => {
      const message = apiErrorMessage(err, "Could not create matter.");
      toast.error(message);
    },
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {opensFromLink ? (
        // Reading the address suspends while a page is prepared ahead of time;
        // the boundary keeps that to this one reader.
        <Suspense fallback={null}>
          <OpenFromLink onOpen={openFromLink} />
        </Suspense>
      ) : null}
      <DialogTrigger asChild>
        <Button size="md" data-testid="new-matter-trigger">
          <Plus className="h-4 w-4" /> New matter
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>New matter</DialogTitle>
          <DialogDescription>
            Create the matter shell now — details like parties, hearings, and
            documents can be added from the cockpit.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4 md:grid-cols-2"
          onSubmit={form.handleSubmit(
            (values) => mutation.mutate(values),
            (errors) => {
              const first = DETAIL_FIELDS.find((field) => errors[field]);
              if (!first) return;
              setDetailsOpen(true);
              setFocusDetail(first);
            },
          )}
          noValidate
        >
          <Field
            label="Title"
            error={form.formState.errors.title?.message}
            className="md:col-span-2"
          >
            {({ fieldId, errorId, invalid }) => (
              <Input
                id={fieldId}
                aria-invalid={invalid || undefined}
                aria-describedby={errorId}
                placeholder="State v. Rao — Bail Appeal"
                autoFocus
                {...form.register("title")}
              />
            )}
          </Field>
          <Field
            label="Matter code"
            error={form.formState.errors.matter_code?.message}
          >
            {({ fieldId, errorId, invalid }) => (
              <Input
                id={fieldId}
                aria-invalid={invalid || undefined}
                aria-describedby={errorId}
                placeholder="BLR-2026-001"
                {...form.register("matter_code")}
              />
            )}
          </Field>
          <Field
            label="Practice area"
            error={form.formState.errors.practice_area?.message}
          >
            {({ fieldId, errorId, invalid }) => (
              <Input
                id={fieldId}
                aria-invalid={invalid || undefined}
                aria-describedby={errorId}
                placeholder="Criminal / Commercial"
                {...form.register("practice_area")}
              />
            )}
          </Field>
          <Field
            label="Client name"
            error={form.formState.errors.client_name?.message}
          >
            {({ fieldId, errorId, invalid }) => (
              <Input
                id={fieldId}
                aria-invalid={invalid || undefined}
                aria-describedby={errorId}
                placeholder="Rao Family Office"
                disabled={Boolean(linkClientId)}
                data-testid="new-matter-client-name"
                {...form.register("client_name")}
              />
            )}
          </Field>
          <Field
            label="Opposing party"
            error={form.formState.errors.opposing_party?.message}
          >
            {({ fieldId, errorId, invalid }) => (
              <Input
                id={fieldId}
                aria-invalid={invalid || undefined}
                aria-describedby={errorId}
                placeholder="State of Karnataka"
                {...form.register("opposing_party")}
              />
            )}
          </Field>
          {canLinkClients ? (
            <ClientPicker
              className="md:col-span-2"
              id="new-matter-client-link"
              label="Or link an existing client"
              emptyOptionLabel="None — use the typed client name"
              value={linkClientId}
              enabled={open}
              onChange={(clientId, client) => {
                setLinkClientId(clientId);
                setLinkClientName(client ? client.name : "");
                form.setValue("client_name", client ? client.name : "");
              }}
            />
          ) : null}
          {linkClientId ? (
            <p
              className="break-words text-xs text-[var(--color-mute)] md:col-span-2"
              data-testid="new-matter-client-link-caption"
            >
              {linkClientName} becomes the new matter&apos;s primary client; its name is used
              as the client name.
            </p>
          ) : null}
          <div className="md:col-span-2">
            <ForumSelector
              entries={forumCatalogEntries}
              value={forumSelection}
              onChange={setForumSelection}
              disabled={forumCatalogQuery.isPending}
              idPrefix="new-matter-forum"
              statusMessage={forumCatalogStatusMessage}
              statusTone={forumCatalogStatusTone}
              showCourtSearch={false}
            />
          </div>
          {/* The fields above are the ones every matter needs. The rest are
              optional and can be added from the matter later, so they stay
              out of the way until asked for. They are still part of the form:
              what is typed there is saved, and a mistake there opens them. */}
          <div className="md:col-span-2">
            <button
              type="button"
              aria-expanded={detailsOpen}
              aria-controls={detailsId}
              onClick={() => setDetailsOpen((current) => !current)}
              data-testid="new-matter-more-details"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-md text-sm font-medium text-[var(--color-ink-2)] hover:text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]"
            >
              <ChevronDown
                aria-hidden
                className={cn("h-4 w-4 transition-transform", detailsOpen ? "" : "-rotate-90")}
              />
              More details
            </button>
            <p className="text-xs text-[var(--color-mute)]">
              Case numbers, next hearing date, claim, status and description. All optional.
            </p>
          </div>
          <div
            id={detailsId}
            hidden={!detailsOpen}
            data-testid="new-matter-details"
            className="grid gap-4 md:col-span-2 md:grid-cols-2"
          >
            <Field
              label="Temporary E-Case number"
              error={form.formState.errors.temporary_e_case_number?.message}
            >
              {({ fieldId, errorId, invalid }) => (
                <Input
                  id={fieldId}
                  aria-describedby={errorId}
                  aria-invalid={invalid}
                  maxLength={120}
                  placeholder="TEMP/2026/00125"
                  data-testid="new-matter-temporary-e-case-number"
                  {...form.register("temporary_e_case_number")}
                />
              )}
            </Field>
            <Field
              label="Case number"
              error={form.formState.errors.case_number?.message}
            >
              {({ fieldId, errorId, invalid }) => (
                <Input
                  id={fieldId}
                  aria-invalid={invalid || undefined}
                  aria-describedby={errorId}
                  placeholder="WP(C) 1/2026"
                  {...form.register("case_number")}
                />
              )}
            </Field>
            <Field
              label="CNR number"
              error={form.formState.errors.cnr_number?.message}
            >
              {({ fieldId, errorId, invalid }) => (
                <Input
                  id={fieldId}
                  aria-invalid={invalid || undefined}
                  aria-describedby={errorId}
                  placeholder="DLHC010012342026"
                  {...form.register("cnr_number")}
                />
              )}
            </Field>
            <Field label="Next hearing date" className="md:col-span-2">
              {({ fieldId }) => (
                <Input
                  id={fieldId}
                  type="date"
                  data-testid="new-matter-next-hearing-on"
                  {...form.register("next_hearing_on")}
                />
              )}
            </Field>
            <Field label="Claim amount (optional)" error={form.formState.errors.claim_amount?.message}>
              {({ fieldId, errorId, invalid }) => (
                <Input
                  id={fieldId}
                  inputMode="decimal"
                  placeholder="e.g. 2,50,000"
                  aria-invalid={invalid || undefined}
                  aria-describedby={errorId}
                  data-testid="new-matter-claim-amount"
                  {...form.register("claim_amount")}
                />
              )}
            </Field>
            <Field label="Claim currency">
              {({ fieldId }) => (
                <select
                  id={fieldId}
                  className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                  data-testid="new-matter-claim-currency"
                  {...form.register("claim_currency")}
                >
                  {CLAIM_CURRENCIES.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Status">
              {({ fieldId }) => (
                <div className="space-y-1.5">
                  <Select
                    value={form.watch("status")}
                    onValueChange={(v) =>
                      form.setValue("status", v as FormValues["status"])
                    }
                  >
                    <SelectTrigger id={fieldId} data-testid="new-matter-status">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {STATUSES.map((s) => (
                        <SelectItem key={s.value} value={s.value}>
                          {s.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-[var(--color-mute)]">
                    New matters start Active by default. Conflict checks remain
                    available but are not an intake gate.
                  </p>
                </div>
              )}
            </Field>
            <Field
              label="Description"
              error={form.formState.errors.description?.message}
              className="md:col-span-2"
            >
              {({ fieldId, errorId, invalid }) => (
                <Textarea
                  id={fieldId}
                  aria-invalid={invalid || undefined}
                  aria-describedby={errorId}
                  rows={3}
                  placeholder="One-paragraph summary that an associate could brief a partner from."
                  {...form.register("description")}
                />
              )}
            </Field>
          </div>
          <DialogFooter className="md:col-span-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                form.reset();
                setLinkClientId("");
                setOpen(false);
              }}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={mutation.isPending || forumSubmissionBlocked}
            >
              {mutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Creating…
                </>
              ) : (
                "Create matter"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field({
  label,
  error,
  children,
  className,
}: {
  label: string;
  error?: string;
  children: (state: {
    fieldId: string;
    errorId: string | undefined;
    invalid: boolean;
  }) => React.ReactNode;
  className?: string;
}) {
  const generated = useId();
  const fieldId = `field-${generated}`;
  const errorId = error ? `${fieldId}-error` : undefined;
  return (
    <div className={`flex flex-col gap-1.5 ${className ?? ""}`}>
      <Label htmlFor={fieldId}>{label}</Label>
      {children({ fieldId, errorId, invalid: Boolean(error) })}
      {error ? (
        <p
          id={errorId}
          className="text-xs text-[var(--color-danger-500,#c53030)]"
          role="alert"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
