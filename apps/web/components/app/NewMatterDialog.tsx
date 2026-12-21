"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Loader2, Plus, Search, X } from "lucide-react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useId, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { ClientPicker } from "@/components/clients/ClientPicker";
import { Button } from "@/components/ui/Button";
import { Tooltip } from "@/components/ui/Tooltip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/Dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/DropdownMenu";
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
import {
  createMatter,
  fetchForumCatalog,
  lookupMatterDetailsFromEcourts,
} from "@/lib/api/endpoints";
import {
  CLIENT_KYC_LINK_REQUIRED_MESSAGE,
  fetchMatterTagsSafe,
} from "@/lib/api/matters-ext";
import { useCapability } from "@/lib/capabilities";
import { cn } from "@/lib/cn";
import {
  caseNumberError,
  cnrError,
  meaningfulTextError,
  personOrOrgNameError,
  placeNameError,
  validCalendarDateError,
} from "@/lib/field-validation";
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
      <div className="h-24 animate-pulse rounded-md bg-[var(--color-bg-2)]" />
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
  title: z
    .string()
    .min(3, "At least 3 characters.")
    .superRefine((value, ctx) => {
      const err = meaningfulTextError(value, "Title", {
        required: true,
        minLength: 3,
        maxLength: 255,
      });
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  matter_code: z
    .string()
    .transform((value) => normalizeMatterCodeInput(value))
    .pipe(
      z
        .string()
        .min(2, "At least 2 characters.")
        .max(40, "Keep it short and unique.")
        .refine(
          (value) => !value.includes("--"),
          "Matter code cannot contain consecutive hyphens ('--').",
        )
        .regex(/^[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])$/, MATTER_CODE_MESSAGE),
    ),
  practice_area: z
    .string()
    .min(2, "Practice area helps classify the work.")
    .superRefine((value, ctx) => {
      const err = meaningfulTextError(value, "Practice area", {
        required: true,
        minLength: 2,
        maxLength: 120,
      });
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  client_name: z
    .string()
    .optional()
    .superRefine((value, ctx) => {
      if (!value?.trim()) return;
      const err = personOrOrgNameError(value, "Client name", {
        minLength: 2,
        maxLength: 255,
      });
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  opposing_party: z
    .string()
    .optional()
    .superRefine((value, ctx) => {
      if (!value?.trim()) return;
      const err = personOrOrgNameError(value, "Opposing party", {
        minLength: 2,
        maxLength: 255,
      });
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  case_number: z
    .string()
    .max(120, "Case number is too long.")
    .optional()
    .superRefine((value, ctx) => {
      const err = caseNumberError(value, "Case number");
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  temporary_e_case_number: z
    .string()
    .max(120, "Temporary E-Case number is too long.")
    .optional()
    .superRefine((value, ctx) => {
      const err = caseNumberError(value, "Temporary E-Case number");
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  cnr_number: z
    .string()
    .max(32, "CNR number is too long.")
    .optional()
    .superRefine((value, ctx) => {
      const err = cnrError(value);
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  next_hearing_on: z
    .string()
    .optional()
    .superRefine((value, ctx) => {
      const err = validCalendarDateError(value, "Next hearing date");
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  filing_date: z
    .string()
    .optional()
    .superRefine((value, ctx) => {
      const err = validCalendarDateError(value, "Date of filing");
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
  court_forum_number: z.string().max(120, "Court number is too long.").optional(),
  item_number: z.string().max(80, "Item number is too long.").optional(),
  judge_name: z.string().max(255, "Judge name is too long.").optional(),
  claim_amount: z.string().superRefine((value, ctx) => {
    const parsed = parseClaimAmountInput(value);
    if (!parsed.ok) ctx.addIssue({ code: "custom", message: parsed.error });
  }),
  claim_currency: z.string().regex(/^[A-Z]{3}$/, "Choose a currency."),
  status: z.enum(["intake", "active", "on_hold"]),
  description: z
    .string()
    .max(4000)
    .optional()
    .superRefine((value, ctx) => {
      if (!value?.trim()) return;
      const err = meaningfulTextError(value, "Description", {
        minLength: 2,
        maxLength: 4000,
        allowMultiline: true,
      });
      if (err) ctx.addIssue({ code: "custom", message: err });
    }),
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
  "filing_date",
  "court_forum_number",
  "item_number",
  "judge_name",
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
  const [linkClientKycStatus, setLinkClientKycStatus] = useState<string | null>(null);
  const canLinkClients = useCapability("clients:edit");
  const [detailsOpen, setDetailsOpen] = useState(false);
  // BUG-010: Multi-select tags + 48th "Other" custom tag option.
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [otherTagChecked, setOtherTagChecked] = useState(false);
  const [customTagInput, setCustomTagInput] = useState("");
  const [customTagError, setCustomTagError] = useState<string | null>(null);
  const [customTags, setCustomTags] = useState<string[]>([]);
  const detailsId = `new-matter-details${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const queryClient = useQueryClient();
  const forumCatalogQuery = useQuery({
    queryKey: ["courts", "forum-catalog"],
    queryFn: fetchForumCatalog,
    enabled: open,
  });
  const tagsQuery = useQuery({
    queryKey: ["matter-tags"],
    queryFn: fetchMatterTagsSafe,
    enabled: open,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const availableTags = tagsQuery.data?.tags ?? [];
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
      filing_date: "",
      court_forum_number: "",
      item_number: "",
      judge_name: "",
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
  const unverifiedLinkedClient = Boolean(
    linkClientId && linkClientKycStatus && linkClientKycStatus !== "verified",
  );
  const forumFallbackInvalid = Boolean(
    placeNameError(forumSelection.forum_state, "State", {
      minLength: 2,
      maxLength: 120,
    }) ||
      placeNameError(forumSelection.forum_district, "District", {
        minLength: 2,
        maxLength: 120,
      }) ||
      placeNameError(forumSelection.forum_city, "City", {
        minLength: 2,
        maxLength: 120,
      }) ||
      meaningfulTextError(forumSelection.court_name, "Court / forum name", {
        minLength: 2,
        maxLength: 255,
      }),
  );
  const forumSubmissionBlocked =
    forumCatalogQuery.isPending ||
    (forumCatalogUnavailable && !legacyFallbackSelected) ||
    legacyFallbackIncomplete ||
    districtFallbackIncomplete ||
    consumerDistrictFallbackIncomplete ||
    forumFallbackInvalid ||
    unverifiedLinkedClient;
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
    setDetailsOpen(
      DETAIL_FIELDS.some((field) => getValues(field) !== (starting[field] ?? "")) ||
        selectedTagIds.length > 0 ||
        customTags.length > 0 ||
        otherTagChecked,
    );
    // Read once per opening; defaults do not change while the dialog is open.
  }, [open, getValues, selectedTagIds.length, customTags.length, otherTagChecked]);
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

  function resetDialogState() {
    form.reset();
    setLinkClientId("");
    setLinkClientName("");
    setLinkClientKycStatus(null);
    setSelectedTagIds([]);
    setOtherTagChecked(false);
    setCustomTagInput("");
    setCustomTagError(null);
    setCustomTags([]);
    setForumSelection(EMPTY_FORUM_SELECTION);
  }

  function addCustomTag() {
    const trimmed = customTagInput.trim();
    const err = meaningfulTextError(trimmed, "Custom tag", {
      required: true,
      minLength: 2,
      maxLength: 120,
    });
    if (err) {
      setCustomTagError(err);
      return;
    }
    const existingMatch = availableTags.find(
      (tag) => tag.name.trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (existingMatch) {
      setSelectedTagIds((prev) =>
        prev.includes(existingMatch.id) ? prev : [...prev, existingMatch.id],
      );
    } else if (!customTags.some((tag) => tag.toLowerCase() === trimmed.toLowerCase())) {
      setCustomTags((prev) => [...prev, trimmed]);
    }
    setCustomTagInput("");
    setCustomTagError(null);
  }

  const totalSelectedTags = selectedTagIds.length + customTags.length;
  const tagTriggerLabel =
    totalSelectedTags === 0
      ? "Select tags"
      : totalSelectedTags === 1
        ? (availableTags.find((tag) => tag.id === selectedTagIds[0])?.name ??
            customTags[0] ??
            "1 tag")
        : `${totalSelectedTags} tags selected`;

  const ecourtsLookupMutation = useMutation({
    mutationFn: () =>
      lookupMatterDetailsFromEcourts({
        cnr_number: form.getValues("cnr_number")?.trim() || null,
        case_number: form.getValues("case_number")?.trim() || null,
        court_name: forumSelection.court_name?.trim() || null,
      }),
    onSuccess: (result) => {
      if (!result.found) {
        toast.info(result.message || "No eCourts match found; enter matter details manually.");
        return;
      }
      if (result.title && !form.getValues("title")?.trim()) {
        form.setValue("title", result.title, { shouldValidate: true });
      }
      if (result.client_name && !linkClientId && !form.getValues("client_name")?.trim()) {
        form.setValue("client_name", result.client_name, { shouldValidate: true });
      }
      if (result.opposing_party && !form.getValues("opposing_party")?.trim()) {
        form.setValue("opposing_party", result.opposing_party, { shouldValidate: true });
      }
      if (result.practice_area && !form.getValues("practice_area")?.trim()) {
        form.setValue("practice_area", result.practice_area, { shouldValidate: true });
      }
      if (result.judge_name) {
        form.setValue("judge_name", result.judge_name, { shouldValidate: true });
      }
      if (result.court_forum_number) {
        form.setValue("court_forum_number", result.court_forum_number, { shouldValidate: true });
      }
      if (result.item_number) {
        form.setValue("item_number", result.item_number, { shouldValidate: true });
      }
      if (result.cnr_number) {
        form.setValue("cnr_number", result.cnr_number, { shouldValidate: true });
      }
      if (result.case_number) {
        form.setValue("case_number", result.case_number, { shouldValidate: true });
      }
      if (result.filing_date) {
        form.setValue("filing_date", result.filing_date, { shouldValidate: true });
      }
      if (result.next_hearing_on) {
        form.setValue("next_hearing_on", result.next_hearing_on, { shouldValidate: true });
      }
      setDetailsOpen(true);
      toast.success(result.message || "Populated matter details from eCourts.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not fetch case details from eCourts."));
    },
  });

  const mutation = useMutation({
    mutationFn: (values: FormValues) => {
      const payload = {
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
        filing_date: values.filing_date || undefined,
        court_forum_number: values.court_forum_number?.trim() || undefined,
        item_number: values.item_number?.trim() || undefined,
        judge_name: values.judge_name?.trim() || undefined,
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
        ...(selectedTagIds.length > 0 ? { tag_ids: selectedTagIds } : {}),
        ...(customTags.length > 0 ? { tag_names: customTags } : {}),
      };
      return createMatter(payload as Parameters<typeof createMatter>[0]);
    },
    onSuccess: (created) => {
      const wasPlacedOnHold =
        created &&
        typeof created === "object" &&
        created.status === "on_hold" &&
        form.getValues("status") !== "on_hold";
      if (wasPlacedOnHold) {
        toast.success(
          "Matter created and placed on conflict hold pending Partner/Admin/Owner review.",
        );
      } else {
        toast.success("Matter created");
      }
      const hadLinkedClient = Boolean(linkClientId);
      const hadCustomTags = customTags.length > 0;
      resetDialogState();
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["matters"] });
      if (hadCustomTags) void queryClient.invalidateQueries({ queryKey: ["matter-tags"] });
      if (hadLinkedClient) void queryClient.invalidateQueries({ queryKey: ["clients"] });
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
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>New matter</DialogTitle>
          <DialogDescription>
            Create the matter shell now — details like parties, hearings, and
            documents can be added from the cockpit.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-x-4 gap-y-3 md:grid-cols-2"
          onSubmit={form.handleSubmit(
            (values) => {
              if (unverifiedLinkedClient || forumFallbackInvalid) return;
              mutation.mutate(values);
            },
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
              requireVerifiedKyc
              onChange={(clientId, client) => {
                setLinkClientId(clientId);
                setLinkClientName(client ? client.name : "");
                setLinkClientKycStatus(client ? client.kyc_status : null);
                form.setValue("client_name", client ? client.name : "");
              }}
            />
          ) : null}
          {unverifiedLinkedClient ? (
            <p
              role="alert"
              className="text-xs text-[var(--color-danger-500)] md:col-span-2"
              data-testid="new-matter-client-kyc-error"
            >
              {CLIENT_KYC_LINK_REQUIRED_MESSAGE}
            </p>
          ) : linkClientId ? (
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
              columns={3}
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
              className="inline-flex min-h-9 items-center gap-1.5 rounded-md text-sm font-semibold text-[var(--color-ink-2)] hover:text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] max-md:min-h-11"
            >
              <ChevronDown
                aria-hidden
                className={cn("h-4 w-4 transition-transform", detailsOpen ? "" : "-rotate-90")}
              />
              More details
            </button>
            <p className="text-xs text-[var(--color-mute)]">
              Case numbers, next hearing date, claim, status, tags and description. All optional.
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
                  aria-invalid={invalid || undefined}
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
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 md:col-span-2">
              <p className="text-xs text-[var(--color-ink-2)]">
                Enter a CNR number or Case number to auto-populate judge, parties, court/item number, filing date, and next hearing from eCourts India.
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={
                  ecourtsLookupMutation.isPending ||
                  (!form.watch("cnr_number")?.trim() && !form.watch("case_number")?.trim())
                }
                onClick={() => ecourtsLookupMutation.mutate()}
                data-testid="new-matter-fetch-ecourts"
              >
                {ecourtsLookupMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : (
                  <Search className="h-3.5 w-3.5" aria-hidden />
                )}
                Fetch from eCourts
              </Button>
            </div>
            <Field
              label="Date of filing"
              error={form.formState.errors.filing_date?.message}
            >
              {({ fieldId, errorId, invalid }) => (
                <Controller
                  control={form.control}
                  name="filing_date"
                  render={({ field }) => (
                    <Input
                      id={fieldId}
                      type="date"
                      name={field.name}
                      value={field.value ?? ""}
                      onChange={(e) => field.onChange(e.target.value)}
                      onBlur={field.onBlur}
                      ref={field.ref}
                      aria-invalid={invalid || undefined}
                      aria-describedby={errorId}
                      data-testid="new-matter-filing-date"
                    />
                  )}
                />
              )}
            </Field>
            <Field
              label="Next hearing date"
              error={form.formState.errors.next_hearing_on?.message}
            >
              {({ fieldId, errorId, invalid }) => (
                <Controller
                  control={form.control}
                  name="next_hearing_on"
                  render={({ field }) => (
                    <Input
                      id={fieldId}
                      type="date"
                      name={field.name}
                      value={field.value ?? ""}
                      onChange={(e) => field.onChange(e.target.value)}
                      onBlur={field.onBlur}
                      ref={field.ref}
                      aria-invalid={invalid || undefined}
                      aria-describedby={errorId}
                      data-testid="new-matter-next-hearing-on"
                    />
                  )}
                />
              )}
            </Field>
            <Field
              label="Court / forum number"
              error={form.formState.errors.court_forum_number?.message}
            >
              {({ fieldId, errorId, invalid }) => (
                <Input
                  id={fieldId}
                  aria-invalid={invalid || undefined}
                  aria-describedby={errorId}
                  maxLength={120}
                  placeholder="e.g. Court 07"
                  data-testid="new-matter-court-forum-number"
                  {...form.register("court_forum_number")}
                />
              )}
            </Field>
            <Field
              label="Item number"
              error={form.formState.errors.item_number?.message}
            >
              {({ fieldId, errorId, invalid }) => (
                <Input
                  id={fieldId}
                  aria-invalid={invalid || undefined}
                  aria-describedby={errorId}
                  maxLength={80}
                  placeholder="e.g. 14"
                  data-testid="new-matter-item-number"
                  {...form.register("item_number")}
                />
              )}
            </Field>
            <Field
              label="Judge name"
              error={form.formState.errors.judge_name?.message}
              className="md:col-span-2"
            >
              {({ fieldId, errorId, invalid }) => (
                <Input
                  id={fieldId}
                  aria-invalid={invalid || undefined}
                  aria-describedby={errorId}
                  maxLength={255}
                  placeholder="e.g. Justice A. K. Sharma"
                  data-testid="new-matter-judge-name"
                  {...form.register("judge_name")}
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
                    New matters start Active by default. Potential conflicts
                    automatically place the matter on hold for Partner/Admin review.
                  </p>
                </div>
              )}
            </Field>
            {/* BUG-010: Multi-select Tags field positioned directly beside Status */}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="new-matter-tags-trigger">Tags</Label>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    id="new-matter-tags-trigger"
                    type="button"
                    variant="outline"
                    className="w-full min-w-0 justify-between font-normal"
                    aria-label="Matter tags"
                    data-testid="new-matter-tags-trigger"
                  >
                    <span className="truncate">{tagTriggerLabel}</span>
                    <ChevronDown className="h-4 w-4 shrink-0 opacity-60" aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="start"
                  className="w-64 bg-white p-1 text-[var(--color-ink)]"
                  data-testid="new-matter-tags-menu"
                >
                  <div
                    className="max-h-[13.5rem] overflow-y-auto overscroll-contain scrollbar-none"
                    data-testid="new-matter-tags-list"
                  >
                    {tagsQuery.isPending ? (
                      <DropdownMenuItem disabled>Loading tags…</DropdownMenuItem>
                    ) : (
                      availableTags.map((tag) => (
                        <DropdownMenuCheckboxItem
                          key={tag.id}
                          checked={selectedTagIds.includes(tag.id)}
                          onSelect={(event) => event.preventDefault()}
                          onCheckedChange={(checked) =>
                            setSelectedTagIds((prev) =>
                              checked
                                ? [...prev, tag.id]
                                : prev.filter((id) => id !== tag.id),
                            )
                          }
                        >
                          {tag.name}
                        </DropdownMenuCheckboxItem>
                      ))
                    )}
                    <DropdownMenuCheckboxItem
                      checked={otherTagChecked}
                      onSelect={(event) => event.preventDefault()}
                      onCheckedChange={(checked) => setOtherTagChecked(Boolean(checked))}
                      data-testid="new-matter-tag-other"
                    >
                      Other
                    </DropdownMenuCheckboxItem>
                  </div>
                  {totalSelectedTags > 0 ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onSelect={() => {
                          setSelectedTagIds([]);
                          setCustomTags([]);
                        }}
                      >
                        Clear tags
                      </DropdownMenuItem>
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
              {otherTagChecked ? (
                <div className="mt-1 flex flex-col gap-1.5" data-testid="new-matter-custom-tag-row">
                  <div className="flex items-center gap-1.5">
                    <Input
                      aria-label="Custom tag name"
                      value={customTagInput}
                      maxLength={120}
                      placeholder="Enter custom tag"
                      aria-invalid={Boolean(customTagError) || undefined}
                      data-testid="new-matter-custom-tag-input"
                      onChange={(event) => {
                        setCustomTagInput(event.target.value);
                        if (customTagError) setCustomTagError(null);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          addCustomTag();
                        }
                      }}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={addCustomTag}
                      data-testid="new-matter-custom-tag-add"
                    >
                      Add
                    </Button>
                  </div>
                  {customTagError ? (
                    <p role="alert" className="text-xs text-[var(--color-danger-500)]">
                      {customTagError}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {totalSelectedTags > 0 ? (
                <ul className="mt-1 flex flex-wrap gap-1.5" aria-label="Selected matter tags">
                  {selectedTagIds.map((tagId) => {
                    const tag = availableTags.find((item) => item.id === tagId);
                    if (!tag) return null;
                    return (
                      <li
                        key={tag.id}
                        className="inline-flex items-center gap-1 rounded-full border border-[var(--color-line)] bg-[var(--color-bg-2)] py-0.5 pl-2 pr-1 text-xs"
                        data-testid="new-matter-selected-tag"
                      >
                        {tag.name}
                        <Tooltip label={`Remove ${tag.name}`}>
                          <button
                            type="button"
                            aria-label={`Remove ${tag.name}`}
                            className="inline-flex h-4 w-4 items-center justify-center rounded-full hover:bg-[var(--color-line)]"
                            onClick={() =>
                              setSelectedTagIds((prev) => prev.filter((id) => id !== tag.id))
                            }
                          >
                            <X className="h-3 w-3" aria-hidden />
                          </button>
                        </Tooltip>
                      </li>
                    );
                  })}
                  {customTags.map((tagName) => (
                    <li
                      key={`custom:${tagName}`}
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--color-brand-300,#93c5fd)] bg-[var(--color-bg-2)] py-0.5 pl-2 pr-1 text-xs"
                      data-testid="new-matter-selected-tag"
                    >
                      {tagName}
                      <Tooltip label={`Remove ${tagName}`}>
                        <button
                          type="button"
                          aria-label={`Remove ${tagName}`}
                          className="inline-flex h-4 w-4 items-center justify-center rounded-full hover:bg-[var(--color-line)]"
                          onClick={() =>
                            setCustomTags((prev) => prev.filter((name) => name !== tagName))
                          }
                        >
                          <X className="h-3 w-3" aria-hidden />
                        </button>
                      </Tooltip>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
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
          <DialogFooter className="border-t border-[var(--color-line)] pt-3 md:col-span-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                resetDialogState();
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
