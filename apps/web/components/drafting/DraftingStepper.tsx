"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Loader2, Plus, Sparkles, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import type { FieldValues, Resolver } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { AppealStrengthPanel } from "@/components/drafting/AppealStrengthPanel";
import { BenchContextCard } from "@/components/drafting/BenchContextCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { CappedList } from "@/components/ui/CappedList";
import { Card, CardContent } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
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
import {
  apiErrorMessage,
  apiValidationIssues,
  isApiErrorShape,
  type ApiValidationIssue,
} from "@/lib/api/config";
import {
  fetchDraftingPrefill,
  type TemplatePrefillResponse,
} from "@/lib/api/drafting-enhancements";
import { enumLabel } from "@/lib/display-labels";
import {
  createDraft,
  fetchDraftingSuggestions,
  fetchDraftingTemplate,
  previewDraft,
  type DraftTemplateSchema,
  type DraftTemplateType,
  type DraftingFieldSpec,
  type TemplateSuggestions,
} from "@/lib/api/endpoints";
import { cn } from "@/lib/cn";
import { todayLocalDateInput } from "@/lib/dates";
import {
  addressTextError,
  caseNumberError,
  cnrError,
  dateOrderError,
  ipIdentifierError,
  meaningfulTextError,
  personOrOrgNameError,
  placeNameError,
  validCalendarDateError,
} from "@/lib/field-validation";
import { internalAppHref } from "@/lib/safe-href";
import {
  UnsavedDraftBanner,
  UnsavedNavigationDialog,
  useUnsavedChangesGuard,
} from "@/lib/use-unsaved-changes-guard";

const PREVIEW_STEP = "preview";
const PREVIEW_DEBOUNCE_MS = 800;

const ALNUM_UNICODE_RE = /[\p{L}\p{N}]/u;

const NAME_VALIDATION_EXCLUDE = new Set([
  "address",
  "age",
  "occupation",
  "designation",
  "enrollment",
  "relationship",
  "role",
  "count",
  "consent",
  "date",
  "place",
  "religion",
  "residence",
  "summary",
  "details",
  "number",
  "kind",
  "type",
  "status",
  "court",
  "forum",
  "citation",
  "format",
  "title",
  "basis",
  "law",
  "terms",
  "facts",
  "grounds",
  "relief",
  "reply",
  "response",
  "objections",
  "documents",
  "schedule",
  "chronology",
  "paragraphs",
  "notes",
  "explanation",
  "narrative",
  "undertaking",
  "particulars",
  "witnesses",
]);

const NAME_VALIDATION_HINTS = [
  "name",
  "deponent",
  "petitioner",
  "respondent",
  "plaintiff",
  "defendant",
  "applicant",
  "appellant",
  "counsel",
  "advocate",
  "complainant",
  "accused",
  "client",
  "sender",
  "recipient",
  "drawer",
  "drawee",
  "caveator",
  "contemnor",
  "deceased",
  "aggrieved_person",
];

const IDENTIFIER_EXACT_NAMES = new Set([
  "cnr_number",
  "cheque_number",
  "fir_number",
  "case_number",
  "suit_number",
  "petition_number",
  "high_court_case_number",
  "case_number_in_transferor_court",
  "main_proceeding_number",
  "pwdva_application_number",
  "counsel_enrollment_number",
]);

const HISTORICAL_DATE_FIELDS = new Set([
  "incident_date",
  "custody_since",
  "marriage_date",
  "separation_date",
  "cause_of_action_date",
  "impugned_order_date",
  "impugned_action_date",
  "impugned_judgment_date",
  "review_dismissed_date",
  "underlying_order_date",
  "deceased_date_of_death",
  "will_date",
  "cheque_date",
  "bank_memo_date",
]);

const CROSS_FIELD_DATE_PAIRS: ReadonlyArray<{
  earlier: string;
  later: string;
  attachTo: string;
}> = [
  { earlier: "marriage_date", later: "separation_date", attachTo: "separation_date" },
  { earlier: "cheque_date", later: "bank_memo_date", attachTo: "bank_memo_date" },
  { earlier: "will_date", later: "deceased_date_of_death", attachTo: "will_date" },
  {
    earlier: "impugned_order_date",
    later: "review_dismissed_date",
    attachTo: "review_dismissed_date",
  },
];

export type SemanticFieldRole =
  | "age"
  | "name"
  | "court_or_forum"
  | "identifier"
  | "occupation"
  | "address"
  | "place"
  | "date"
  | "statement_paragraphs"
  | "number"
  | "enum"
  | "boolean"
  | "meaningful_text";

type SchemaPropertyConstraints = {
  isInteger: boolean;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  minLength?: number;
  maxLength?: number;
};

function tokenize(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[a-z0-9]+/g) ?? []);
}

export function classifyDraftingFieldRole(field: DraftingFieldSpec): SemanticFieldRole {
  const lower = field.name.toLowerCase();
  const labelLower = (field.label || "").toLowerCase().trim();
  const tokens = tokenize(lower);

  if (field.kind === "boolean") return "boolean";
  if (field.kind === "enum") return "enum";
  if (field.kind === "date" || lower.endsWith("_date") || lower === "custody_since") return "date";
  if (tokens.has("age") || labelLower === "age") return "age";
  if (field.kind === "number") return "number";
  if (lower === "statement_paragraphs") return "statement_paragraphs";
  if (tokens.has("occupation")) return "occupation";
  if (tokens.has("address") || tokens.has("residence")) return "address";
  if ((tokens.has("place") || tokens.has("city") || tokens.has("jurisdiction")) && !tokens.has("date")) {
    return "place";
  }
  if (
    field.kind === "string" &&
    (IDENTIFIER_EXACT_NAMES.has(lower) ||
      (tokens.has("number") &&
        !tokens.has("pages") &&
        !tokens.has("children") &&
        !tokens.has("witness") &&
        !tokens.has("days")))
  ) {
    return "identifier";
  }
  if (field.kind === "string" && (tokens.has("court") || tokens.has("forum"))) {
    return "court_or_forum";
  }
  const hasExcluded = Array.from(tokens).some((t) => NAME_VALIDATION_EXCLUDE.has(t));
  if (
    field.kind === "string" &&
    (lower.endsWith("_name") || NAME_VALIDATION_HINTS.some((hint) => lower.includes(hint))) &&
    !hasExcluded
  ) {
    return "name";
  }
  return "meaningful_text";
}

function extractPropertyConstraints(
  jsonSchema: Record<string, unknown> | undefined,
  fieldName: string,
): SchemaPropertyConstraints {
  const props = jsonSchema?.properties;
  if (!props || typeof props !== "object") {
    return { isInteger: false };
  }
  const rawProp = (props as Record<string, unknown>)[fieldName];
  if (!rawProp || typeof rawProp !== "object") {
    return { isInteger: false };
  }
  let effective = rawProp as Record<string, unknown>;
  if (Array.isArray(effective.anyOf)) {
    const nonNull = effective.anyOf.find(
      (branch): branch is Record<string, unknown> =>
        Boolean(branch && typeof branch === "object" && (branch as Record<string, unknown>).type !== "null"),
    );
    if (nonNull) {
      effective = { ...effective, ...nonNull };
    }
  }
  return {
    isInteger: effective.type === "integer",
    minimum: typeof effective.minimum === "number" ? effective.minimum : undefined,
    maximum: typeof effective.maximum === "number" ? effective.maximum : undefined,
    exclusiveMinimum:
      typeof effective.exclusiveMinimum === "number" ? effective.exclusiveMinimum : undefined,
    exclusiveMaximum:
      typeof effective.exclusiveMaximum === "number" ? effective.exclusiveMaximum : undefined,
    minLength: typeof effective.minLength === "number" ? effective.minLength : undefined,
    maxLength: typeof effective.maxLength === "number" ? effective.maxLength : undefined,
  };
}

function validateAgeValue(raw: unknown, label: string, required: boolean): string | null {
  const str = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
  if (!str) return required ? `${label} is required.` : null;
  if (!/^[+-]?\d+$/.test(str)) {
    return `${label} must be a whole number between 1 and 120.`;
  }
  const parsed = Number.parseInt(str, 10);
  if (Number.isNaN(parsed) || parsed < 1 || parsed > 120) {
    return `${label} must be a positive whole number between 1 and 120.`;
  }
  return null;
}

function validateNumericValue(
  raw: unknown,
  field: DraftingFieldSpec,
  constraints: SchemaPropertyConstraints,
): string | null {
  if (raw === undefined || raw === null || raw === "") {
    return field.required ? `${field.label} is required.` : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) {
      return field.required ? `${field.label} is required.` : `${field.label} must be a valid number.`;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      return `${field.label} must be a valid number.`;
    }
    return checkNumericBounds(parsed, field.label, constraints);
  }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) {
      return `${field.label} must be a valid number.`;
    }
    return checkNumericBounds(raw, field.label, constraints);
  }
  return `${field.label} must be a valid number.`;
}

function checkNumericBounds(
  num: number,
  label: string,
  constraints: SchemaPropertyConstraints,
): string | null {
  if (constraints.isInteger && !Number.isInteger(num)) {
    return `${label} must be a whole number.`;
  }
  if (constraints.exclusiveMinimum !== undefined && num <= constraints.exclusiveMinimum) {
    return `${label} must be greater than ${constraints.exclusiveMinimum}.`;
  }
  if (constraints.minimum !== undefined && num < constraints.minimum) {
    return `${label} must be at least ${constraints.minimum}.`;
  }
  if (constraints.exclusiveMaximum !== undefined && num >= constraints.exclusiveMaximum) {
    return `${label} must be less than ${constraints.exclusiveMaximum}.`;
  }
  if (constraints.maximum !== undefined && num > constraints.maximum) {
    return `${label} must be at most ${constraints.maximum}.`;
  }
  return null;
}

function validateIdentifierValue(
  raw: string,
  field: DraftingFieldSpec,
  maxLength: number,
): string | null {
  const lower = field.name.toLowerCase();
  if (lower === "cnr_number") {
    return cnrError(raw);
  }
  if (lower === "cheque_number") {
    return ipIdentifierError(raw, field.label, {
      required: field.required,
      minLength: 2,
      maxLength: Math.min(maxLength, 64),
    });
  }
  const segments = raw.includes("+") ? raw.split("+") : [raw];
  for (const seg of segments) {
    const segClean = seg.trim();
    if (!segClean) {
      return `${field.label} must contain letters or digits and permitted separators (/, -, ., (, )).`;
    }
    const err = caseNumberError(segClean, field.label);
    if (err) return err;
  }
  return null;
}

function validateDraftDateValue(
  raw: string | null | undefined,
  field: DraftingFieldSpec,
): string | null {
  const baseErr = validCalendarDateError(raw, field.label, { required: field.required });
  if (baseErr) return baseErr;
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  const year = Number(trimmed.slice(0, 4));
  if (year < 1900 || year > 2100) {
    return `${field.label} must have a realistic year between 1900 and 2100.`;
  }
  const todayIso = todayLocalDateInput();
  if (HISTORICAL_DATE_FIELDS.has(field.name.toLowerCase()) && trimmed > todayIso) {
    return `${field.label} cannot be a future date.`;
  }
  if (field.name.toLowerCase() === "sworn_date" || field.name.toLowerCase() === "execution_date") {
    if (trimmed < "1950-01-01") {
      return `${field.label} is too far in the past.`;
    }
    const [ty, tm, td] = todayIso.split("-").map(Number);
    const maxDate = new Date(ty, tm - 1, td + 30);
    const maxIso = `${maxDate.getFullYear()}-${String(maxDate.getMonth() + 1).padStart(2, "0")}-${String(maxDate.getDate()).padStart(2, "0")}`;
    if (trimmed > maxIso) {
      return `${field.label} cannot be more than 30 days in the future.`;
    }
  }
  return null;
}

function validateStatementParagraphsValue(
  raw: string | null | undefined,
  field: DraftingFieldSpec,
): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) {
    return field.required ? `${field.label} is required.` : null;
  }
  const lines = trimmed
    .split(/\r?\n/)
    .map((ln) => ln.replace(/^\d+\.\s*/, "").trim())
    .filter(Boolean);
  if (lines.length === 0) {
    return `${field.label} must contain at least one statement paragraph.`;
  }
  for (const line of lines) {
    const err = meaningfulTextError(line, field.label, {
      required: true,
      minLength: 2,
      maxLength: 4000,
      allowMultiline: true,
    });
    if (err) return err;
  }
  return null;
}

function extractFactsServerIssues(err: unknown): Array<{ fieldName: string; message: string }> {
  if (!isApiErrorShape(err) || err.status !== 422) return [];
  const fromErrors = apiValidationIssues(err.data);
  const fromDetail =
    err.data &&
    typeof err.data === "object" &&
    Array.isArray((err.data as Record<string, unknown>).detail)
      ? ((err.data as Record<string, unknown>).detail as unknown[]).filter(
          (item): item is ApiValidationIssue =>
            Boolean(
              item &&
                typeof item === "object" &&
                Array.isArray((item as Record<string, unknown>).loc) &&
                typeof (item as Record<string, unknown>).msg === "string",
            ),
        )
      : [];
  const issues = fromErrors.length > 0 ? fromErrors : fromDetail;
  const mapped: Array<{ fieldName: string; message: string }> = [];
  for (const issue of issues) {
    const factsIdx = issue.loc.indexOf("facts");
    const candidate =
      factsIdx >= 0 && typeof issue.loc[factsIdx + 1] === "string"
        ? String(issue.loc[factsIdx + 1])
        : null;
    if (!candidate) continue;
    const message = issue.msg.replace(/^(Value error|Assertion failed),\s*/i, "").trim();
    if (message) {
      mapped.push({ fieldName: candidate, message });
    }
  }
  return mapped;
}

// ---------------------------------------------------------------
// Runtime Zod schema builder with universal field-wise validation
// across all 46 drafting templates (BUG-078, BUG-113, BUG-004).
// ---------------------------------------------------------------
function buildFormSchema(
  fields: DraftingFieldSpec[],
  jsonSchema?: Record<string, unknown>,
) {
  const shape: Record<string, z.ZodTypeAny> = {};
  const fieldByName = new Map(fields.map((f) => [f.name, f]));

  for (const f of fields) {
    const role = classifyDraftingFieldRole(f);
    const constraints = extractPropertyConstraints(jsonSchema, f.name);
    let leaf: z.ZodTypeAny;

    if (role === "age") {
      leaf = z.any().superRefine((val, ctx) => {
        const err = validateAgeValue(val, f.label, f.required);
        if (err) {
          ctx.addIssue({ code: "custom", message: err });
        }
      });
      shape[f.name] = leaf;
      continue;
    }

    switch (f.kind) {
      case "number":
        leaf = z.any().superRefine((val, ctx) => {
          const err = validateNumericValue(val, f, constraints);
          if (err) {
            ctx.addIssue({ code: "custom", message: err });
          }
        });
        break;
      case "boolean":
        leaf = z.boolean();
        break;
      case "enum":
        if (f.enum_options && f.enum_options.length > 0) {
          const allowed = new Set(f.enum_options);
          leaf = z.string().optional().superRefine((val, ctx) => {
            const trimmed = (val ?? "").trim();
            if (!trimmed) {
              if (f.required) {
                ctx.addIssue({ code: "custom", message: `${f.label} is required.` });
              }
              return;
            }
            if (!allowed.has(trimmed)) {
              ctx.addIssue({
                code: "custom",
                message: `Choose a supported option for ${f.label.toLowerCase()}.`,
              });
            }
          });
        } else {
          leaf = z.string().optional();
        }
        break;
      case "date":
        leaf = z.string().optional().superRefine((val, ctx) => {
          const rawVal = val ?? "";
          if (rawVal.length > 0 && !rawVal.trim()) {
            ctx.addIssue({
              code: "custom",
              message: f.required
                ? `${f.label} is required.`
                : `${f.label} cannot be blank or spaces only.`,
            });
            return;
          }
          const err = validateDraftDateValue(val, f);
          if (err) ctx.addIssue({ code: "custom", message: err });
        });
        break;
      case "text":
      case "string":
      default: {
        leaf = z.string().optional().superRefine((val, ctx) => {
          const rawVal = val ?? "";
          const trimmed = rawVal.trim();
          if (!trimmed) {
            if (f.required) {
              ctx.addIssue({ code: "custom", message: `${f.label} is required.` });
            } else if (rawVal.length > 0) {
              ctx.addIssue({
                code: "custom",
                message: `${f.label} cannot be blank or spaces only.`,
              });
            }
            return;
          }
          let err: string | null = null;
          if (role === "name") {
            err = personOrOrgNameError(trimmed, f.label, {
              required: f.required,
              minLength: 2,
              maxLength: constraints.maxLength ?? 500,
            });
          } else if (role === "place") {
            err = placeNameError(trimmed, f.label, {
              required: f.required,
              minLength: 2,
              maxLength: constraints.maxLength ?? 500,
            });
          } else if (role === "address") {
            if (!ALNUM_UNICODE_RE.test(trimmed)) {
              err = `${f.label} cannot contain only special characters.`;
            } else {
              err = addressTextError(trimmed, f.label, {
                required: f.required,
                minLength: 2,
                maxLength: constraints.maxLength ?? 2000,
              });
            }
          } else if (role === "identifier") {
            err = validateIdentifierValue(trimmed, f, constraints.maxLength ?? 120);
          } else if (role === "statement_paragraphs") {
            err = validateStatementParagraphsValue(trimmed, f);
          } else if (role === "occupation" || role === "court_or_forum") {
            err = meaningfulTextError(trimmed, f.label, {
              required: f.required,
              minLength: 2,
              maxLength: constraints.maxLength ?? 500,
              allowMultiline: false,
            });
          } else {
            err = meaningfulTextError(trimmed, f.label, {
              required: f.required,
              minLength: 2,
              maxLength: constraints.maxLength ?? (f.kind === "text" ? 12000 : 4000),
              allowMultiline: f.kind === "text" || trimmed.includes("\n"),
            });
          }
          if (err) ctx.addIssue({ code: "custom", message: err });
        });
        break;
      }
    }
    shape[f.name] = leaf;
  }

  return z.object(shape).superRefine((values, ctx) => {
    for (const pair of CROSS_FIELD_DATE_PAIRS) {
      const earlierSpec = fieldByName.get(pair.earlier);
      const laterSpec = fieldByName.get(pair.later);
      if (!earlierSpec || !laterSpec) continue;
      const rawEarlier = values[pair.earlier];
      const rawLater = values[pair.later];
      const earlierVal = typeof rawEarlier === "string" ? rawEarlier : null;
      const laterVal = typeof rawLater === "string" ? rawLater : null;
      const err = dateOrderError(earlierVal, laterVal, earlierSpec.label, laterSpec.label);
      if (err) {
        ctx.addIssue({
          code: "custom",
          path: [pair.attachTo],
          message: err,
        });
      }
    }
  });
}

function buildDefaults(fields: DraftingFieldSpec[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    switch (f.kind) {
      case "boolean":
        out[f.name] = false;
        break;
      case "number":
        out[f.name] = "";
        break;
      case "enum":
        // A transaction must not silently become a sale because it happens to
        // be the first supported instrument. Other existing enums keep their defaults.
        out[f.name] = f.name === "instrument_type" ? "" : f.enum_options?.[0] ?? "";
        break;
      default:
        out[f.name] = "";
    }
  }
  return out;
}

// Strip empty strings and coerce numeric fields cleanly for preview/create payloads.
function pruneFacts(
  raw: Record<string, unknown>,
  fields?: DraftingFieldSpec[],
): Record<string, unknown> {
  const kindByName = new Map((fields ?? []).map((f) => [f.name, f.kind]));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v === "" || v === undefined || v === null) continue;
    if (kindByName.get(k) === "number" && typeof v === "string") {
      const parsed = Number(v.trim());
      out[k] = Number.isFinite(parsed) ? parsed : v;
      continue;
    }
    out[k] = v;
  }
  return out;
}

type Props = {
  matterId: string;
  templateType: DraftTemplateType;
  /**
   * PG-005 Sprint 10 (2026-05-01) — solo-mode toggle. When `true`,
   * the stepper renders all step groups as a single scrollable form
   * with one "Generate draft" CTA at the bottom.
   */
  solo?: boolean;
};

function normalizeFieldForBaseline(
  raw: unknown,
  field: DraftingFieldSpec,
): unknown {
  if (field.kind === "boolean") return Boolean(raw);
  if (raw === undefined || raw === null) return "";
  return String(raw);
}

export function DraftingStepper({ matterId, templateType, solo = false }: Props) {
  const router = useRouter();

  const templateQuery = useQuery({
    queryKey: ["drafting", "templates", templateType],
    queryFn: () => fetchDraftingTemplate(templateType),
  });

  const suggestionsQuery = useQuery({
    queryKey: ["drafting", "templates", templateType, "suggestions"],
    queryFn: () => fetchDraftingSuggestions(templateType),
    // Suggestions are nice-to-have; a failure here must not block the form.
    retry: false,
  });

  const prefillQuery = useQuery({
    queryKey: ["drafting", "prefill", matterId, templateType],
    queryFn: () => fetchDraftingPrefill({ matterId, templateType }),
    enabled: Boolean(matterId),
    // Prefill is additive; never block the stepper if unavailable.
    retry: false,
  });

  if (templateQuery.isPending) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (templateQuery.isError || !templateQuery.data) {
    return (
      <QueryErrorState
        title="Could not load drafting template"
        error={templateQuery.error}
        onRetry={templateQuery.refetch}
      />
    );
  }

  return (
    <StepperInner
      matterId={matterId}
      template={templateQuery.data}
      suggestions={suggestionsQuery.data ?? null}
      prefill={prefillQuery.data ?? null}
      solo={solo}
      onNavigate={(href) => {
        const safeHref = internalAppHref(href);
        if (safeHref) {
          router.push(safeHref);
        }
      }}
      onSubmitted={(draftId) => {
        const safeHref = internalAppHref(`/app/matters/${matterId}/drafts/${draftId}`);
        if (safeHref) {
          router.push(safeHref);
        }
      }}
    />
  );
}

type InnerProps = {
  matterId: string;
  template: DraftTemplateSchema;
  suggestions: TemplateSuggestions | null;
  prefill: TemplatePrefillResponse | null;
  solo?: boolean;
  onNavigate?: (href: string) => void;
  onSubmitted: (draftId: string) => void;
};

function StepperInner({
  matterId,
  template,
  suggestions,
  prefill,
  solo = false,
  onNavigate,
  onSubmitted,
}: InnerProps) {
  const schema = useMemo(
    () => buildFormSchema(template.fields, template.facts_model_json_schema),
    [template.fields, template.facts_model_json_schema],
  );
  const defaults = useMemo(() => buildDefaults(template.fields), [template.fields]);
  const steps = useMemo(
    () => [...template.step_groups, PREVIEW_STEP],
    [template.step_groups],
  );

  const form = useForm<FieldValues>({
    resolver: zodResolver(schema) as unknown as Resolver<FieldValues>,
    defaultValues: defaults,
    mode: "onChange",
  });

  // BUG-078 & BUG-113: dynamically merge Matter & Workspace prefill into form
  // without ever overwriting values the user has already edited (dirtyFields).
  const appliedPrefillKey = useRef<string | null>(null);
  const restoredFieldsRef = useRef<Set<string>>(new Set());
  const [autoPopulatedFields, setAutoPopulatedFields] = useState<Set<string>>(new Set());
  const [hydratedBaseline, setHydratedBaseline] = useState<Record<string, unknown>>(
    () => ({ ...defaults }),
  );
  const [hasRestoredDraft, setHasRestoredDraft] = useState(false);
  const [submittedDraft, setSubmittedDraft] = useState(false);

  const prevTemplateTypeRef = useRef(template.template_type);
  useEffect(() => {
    if (prevTemplateTypeRef.current === template.template_type) return;
    prevTemplateTypeRef.current = template.template_type;
    appliedPrefillKey.current = null;
    restoredFieldsRef.current = new Set();
    setAutoPopulatedFields(new Set());
    setHydratedBaseline({ ...defaults });
    setHasRestoredDraft(false);
    setSubmittedDraft(false);
    form.reset(defaults);
  }, [defaults, form, template.template_type]);

  useEffect(() => {
    if (!prefill || !prefill.values) return;
    const key = `${prefill.matter_id}:${prefill.template_type}:${prefill.populated_count}`;
    if (appliedPrefillKey.current === key) return;
    const fieldByName = new Map(template.fields.map((f) => [f.name, f]));
    const dirty = form.formState.dirtyFields as Record<string, boolean | undefined>;
    const filled = new Set<string>();
    const baselinePatch: Record<string, unknown> = {};

    for (const [fieldName, rawVal] of Object.entries(prefill.values)) {
      const spec = fieldByName.get(fieldName);
      if (!spec) continue;
      if (dirty[fieldName] || restoredFieldsRef.current.has(fieldName)) continue;
      if (rawVal === undefined || rawVal === null || rawVal === "") continue;
      const currentVal = form.getValues(fieldName);
      const isUnfilled =
        currentVal === "" ||
        currentVal === undefined ||
        currentVal === null ||
        (spec.kind === "enum" && currentVal === (spec.enum_options?.[0] ?? "")) ||
        (spec.kind === "boolean" && currentVal === false);
      if (!isUnfilled) continue;

      const normalized =
        spec.kind === "number"
          ? String(rawVal)
          : spec.kind === "boolean"
            ? Boolean(rawVal)
            : String(rawVal);
      form.setValue(fieldName, normalized, {
        shouldDirty: false,
        shouldTouch: false,
        shouldValidate: false,
      });
      filled.add(fieldName);
      baselinePatch[fieldName] = normalized;
    }

    appliedPrefillKey.current = key;
    if (filled.size > 0) {
      setAutoPopulatedFields(filled);
      setHydratedBaseline((prev) => ({ ...prev, ...baselinePatch }));
    }
  }, [prefill, template.fields, form]);

  const [stepIndex, setStepIndex] = useState(0);
  const currentStep = steps[stepIndex];
  const isPreviewStep = currentStep === PREVIEW_STEP;

  const suggestionLookup = useMemo(() => {
    const map = new Map<string, string[]>();
    if (!suggestions) return map;
    for (const f of suggestions.fields) {
      map.set(f.field_name, f.options);
    }
    return map;
  }, [suggestions]);

  const allValues = form.watch();
  const currentFieldEntriesJson = JSON.stringify(
    template.fields.map((field) => [
      field.name,
      allValues[field.name] ?? defaults[field.name],
    ]),
  );
  const currentFieldValues = useMemo<Record<string, unknown>>(
    () =>
      Object.fromEntries(
        JSON.parse(currentFieldEntriesJson) as Array<[string, unknown]>,
      ),
    [currentFieldEntriesJson],
  );

  const extractSavedFieldMap = useCallback(
    (candidate: unknown): Record<string, unknown> | null => {
      if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
        return null;
      }
      const record = candidate as Record<string, unknown>;
      if (
        "values" in record &&
        record.values &&
        typeof record.values === "object" &&
        !Array.isArray(record.values)
      ) {
        return record.values as Record<string, unknown>;
      }
      return record;
    },
    [],
  );

  const hasMeaningfulDiffFromBaseline = useCallback(
    (candidate: unknown): boolean => {
      const source = extractSavedFieldMap(candidate);
      if (!source) return false;
      return template.fields.some(
        (field) =>
          field.name in source &&
          normalizeFieldForBaseline(source[field.name], field) !==
            normalizeFieldForBaseline(hydratedBaseline[field.name], field),
      );
    },
    [extractSavedFieldMap, hydratedBaseline, template.fields],
  );

  const hasDirtyFields = Object.values(
    form.formState.dirtyFields as Record<string, unknown>,
  ).some(Boolean);
  const isDirty =
    (hasDirtyFields || hasRestoredDraft) &&
    hasMeaningfulDiffFromBaseline(currentFieldValues) &&
    !submittedDraft;

  const guard = useUnsavedChangesGuard<Record<string, unknown>>({
    storageKey: `drafting-stepper:${matterId || "global"}`,
    isDirty,
    value: currentFieldValues,
    equalsBaseline: (candidate) => {
      const source = extractSavedFieldMap(candidate);
      if (!source) return true;
      const fieldNames = new Set(template.fields.map((f) => f.name));
      const sourceKeys = Object.keys(source);
      if (sourceKeys.length === 0) return true;
      const hasForeignKeys = sourceKeys.some((k) => !fieldNames.has(k));
      if (hasForeignKeys && !hasMeaningfulDiffFromBaseline(source)) {
        return false;
      }
      return !hasMeaningfulDiffFromBaseline(source);
    },
    onRestore: (restored) => {
      const source = extractSavedFieldMap(restored);
      if (!source) return;
      for (const field of template.fields) {
        if (!(field.name in source)) continue;
        const rawVal = source[field.name];
        const normalized =
          field.kind === "boolean"
            ? Boolean(rawVal)
            : rawVal === undefined || rawVal === null
              ? ""
              : String(rawVal);
        restoredFieldsRef.current.add(field.name);
        form.setValue(field.name, normalized, {
          shouldDirty: true,
          shouldTouch: true,
          shouldValidate: true,
        });
      }
      setHasRestoredDraft(true);
    },
    onNavigate,
  });

  const stepFields = useMemo(
    () =>
      isPreviewStep
        ? []
        : template.fields.filter((f) => f.step_group === currentStep),
    [template.fields, currentStep, isPreviewStep],
  );

  const goNext = async () => {
    if (isPreviewStep) return;
    const ok = await form.trigger(stepFields.map((f) => f.name));
    if (!ok) return;
    setStepIndex((i) => Math.min(i + 1, steps.length - 1));
  };
  const goPrev = () => setStepIndex((i) => Math.max(i - 1, 0));

  const createMutation = useMutation({
    mutationFn: async (values: FieldValues) => {
      const title = template.template_type === "conveyancing_deed"
        && typeof values.instrument_type === "string"
        ? values.instrument_type
        : deriveTitle(template.display_name, values);
      return createDraft({
        matterId,
        title,
        draftType: template.template_type === "conveyancing_deed" ? "other"
          : template.template_type === "government_suit_notice" ? "notice"
          : template.template_type === "legal_notice_reply" ? "reply" : "brief",
        templateType: template.template_type,
        facts: pruneFacts(values, template.fields),
      });
    },
    onSuccess: (draft) => {
      setSubmittedDraft(true);
      guard.clearSavedDraft();
      toast.success("Draft saved — click Generate to draft the first version.");
      onSubmitted(draft.id);
    },
    onError: (err) => {
      const fieldIssues = extractFactsServerIssues(err);
      const fieldByName = new Map(template.fields.map((f) => [f.name, f]));
      let firstErroredStep: number | null = null;
      for (const issue of fieldIssues) {
        const spec = fieldByName.get(issue.fieldName);
        if (!spec) continue;
        form.setError(issue.fieldName, {
          type: "server",
          message: issue.message,
        });
        if (!solo && firstErroredStep === null) {
          const idx = steps.indexOf(spec.step_group);
          if (idx >= 0) firstErroredStep = idx;
        }
      }
      if (!solo && firstErroredStep !== null) {
        setStepIndex(firstErroredStep);
      }
      toast.error(apiErrorMessage(err, "Could not create draft."));
    },
  });

  return (
    <div className="flex flex-col gap-5">
      <UnsavedNavigationDialog
        open={guard.pendingHref !== null}
        onCancel={guard.cancelPendingNavigation}
        onConfirmLeave={guard.confirmPendingNavigation}
        recordLabel={`your ${template.display_name.toLowerCase()} draft inputs`}
      />
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold text-[var(--color-ink)]">
            {template.display_name}
          </h2>
          {template.statutory_basis.map((basis) => (
            <Badge key={basis} tone="neutral">
              {basis}
            </Badge>
          ))}
        </div>
        <p className="text-sm text-[var(--color-mute)]">{template.summary}</p>
        {autoPopulatedFields.size > 0 ? (
          <p
            className="inline-flex w-fit items-center gap-1.5 rounded-md border border-[var(--color-brand-500)]/30 bg-[var(--color-brand-50)] px-3 py-1.5 text-xs text-[var(--color-brand-700)]"
            data-testid="drafting-prefill-banner"
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden />
            Auto-populated {autoPopulatedFields.size} field
            {autoPopulatedFields.size === 1 ? "" : "s"} from Matter &amp; Workspace details — all
            values remain editable.
          </p>
        ) : null}
      </header>

      {template.template_type === "appeal_memorandum" && matterId ? (
        <>
          <BenchContextCard matterId={matterId} />
          <AppealStrengthPanel matterId={matterId} />
        </>
      ) : null}

      {!solo && (
        <StepperBreadcrumbs
          steps={steps}
          stepIndex={stepIndex}
          onSelect={(i) => {
            if (i <= stepIndex) setStepIndex(i);
          }}
        />
      )}

      {guard.restorableDraft &&
      hasMeaningfulDiffFromBaseline(guard.restorableDraft.value) ? (
        <UnsavedDraftBanner
          savedAt={guard.restorableDraft.savedAt}
          onRestore={guard.restoreSavedDraft}
          onDiscard={guard.discardSavedDraft}
        />
      ) : null}

      <form
        className="flex flex-col gap-5"
        onSubmit={form.handleSubmit((values) => createMutation.mutate(values))}
        noValidate
        data-testid={solo ? "drafting-stepper-solo-form" : "drafting-stepper-form"}
      >
        {solo ? (
          template.step_groups.map((group) => {
            const groupFields = template.fields.filter((f) => f.step_group === group);
            return (
              <Card key={group}>
                <CardContent className="flex flex-col gap-4">
                  <h3 className="text-xs font-semibold text-[var(--color-mute-2)]">
                    {enumLabel(group)}
                  </h3>
                  {groupFields.length === 0 ? (
                    <p className="text-sm text-[var(--color-mute)]">
                      No fields in this section.
                    </p>
                  ) : (
                    groupFields.map((f) => (
                      <FieldRow
                        key={f.name}
                        field={f}
                        form={form}
                        suggestions={suggestionLookup.get(f.name) ?? null}
                        autoFilled={autoPopulatedFields.has(f.name)}
                      />
                    ))
                  )}
                </CardContent>
              </Card>
            );
          })
        ) : isPreviewStep ? (
          <PreviewPane
            templateType={template.template_type}
            facts={pruneFacts(allValues, template.fields)}
          />
        ) : (
          <Card>
            <CardContent className="flex flex-col gap-4">
              {stepFields.length === 0 ? (
                <p className="text-sm text-[var(--color-mute)]">
                  No fields in this step.
                </p>
              ) : (
                stepFields.map((f) => (
                  <FieldRow
                    key={f.name}
                    field={f}
                    form={form}
                    suggestions={suggestionLookup.get(f.name) ?? null}
                    autoFilled={autoPopulatedFields.has(f.name)}
                  />
                ))
              )}
            </CardContent>
          </Card>
        )}

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          {solo ? null : (
            <Button
              type="button"
              variant="outline"
              onClick={goPrev}
              disabled={stepIndex === 0}
              className="min-h-11 w-full sm:w-auto"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden /> Previous
            </Button>
          )}
          {solo ? (
            <Button
              type="submit"
              disabled={createMutation.isPending}
              className="min-h-11 w-full sm:ml-auto sm:w-auto"
              data-testid="drafting-solo-generate"
            >
              {createMutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Generating draft…
                </>
              ) : (
                "Generate draft"
              )}
            </Button>
          ) : isPreviewStep ? (
            <Button
              type="submit"
              disabled={createMutation.isPending}
              className="min-h-11 w-full sm:w-auto"
            >
              {createMutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Creating draft…
                </>
              ) : (
                "Submit for full draft"
              )}
            </Button>
          ) : (
            <Button
              type="button"
              onClick={goNext}
              className="min-h-11 w-full sm:w-auto"
            >
              Next <ArrowRight className="h-4 w-4" aria-hidden />
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}

function deriveTitle(displayName: string, values: FieldValues): string {
  const candidateKeys = [
    "accused_name",
    "applicant_name",
    "petitioner_name",
    "plaintiff_name",
    "defendant_name",
    "complainant_name",
    "deponent_name",
    "drawee_name",
    "drawer_name",
    "sender_name",
    "client_name",
    "case_title",
  ];
  for (const k of candidateKeys) {
    const v = values[k];
    if (typeof v === "string" && v.trim()) {
      return `${displayName} — ${v.trim()}`;
    }
  }
  return displayName;
}

function StepperBreadcrumbs({
  steps,
  stepIndex,
  onSelect,
}: {
  steps: string[];
  stepIndex: number;
  onSelect: (i: number) => void;
}) {
  return (
    <ol className="flex flex-wrap items-center gap-2" aria-label="Drafting steps">
      {steps.map((s, i) => {
        const state =
          i === stepIndex ? "active" : i < stepIndex ? "done" : "upcoming";
        return (
          <li key={s} className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onSelect(i)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                state === "active" &&
                  "border-[var(--color-brand-500)] bg-[var(--color-brand-50)] text-[var(--color-brand-700)]",
                state === "done" &&
                  "border-[var(--color-line)] bg-white text-[var(--color-ink-2)] hover:bg-[var(--color-bg-2)]",
                state === "upcoming" &&
                  "cursor-not-allowed border-[var(--color-line)] bg-[var(--color-bg-2)] text-[var(--color-mute)]",
              )}
              disabled={state === "upcoming"}
              aria-current={state === "active" ? "step" : undefined}
              data-testid={`step-${s}`}
            >
              {i + 1}. {enumLabel(s)}
            </button>
            {i < steps.length - 1 ? (
              <span className="text-[var(--color-mute-2)]" aria-hidden>
                ›
              </span>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * BUG-113: Structured auto-numbered paragraph list editor for Affidavit
 * `statement_paragraphs`. Displays each statement on its own numbered row
 * (`1.`, `2.`, `3.`, ...) with Add/Edit/Remove controls and serializes into
 * cleanly numbered newline-separated lines.
 */
function parseStatementParagraphs(value: unknown): string[] {
  if (typeof value !== "string" || !value.trim()) return [""];
  const lines = value.split(/\r?\n/).map((line) => line.replace(/^\d+\.\s*/, ""));
  return lines.length > 0 ? lines : [""];
}

function serializeStatementParagraphs(paragraphs: string[]): string {
  const cleaned = paragraphs.map((p) => p.replace(/^\d+\.\s*/, "").trim()).filter(Boolean);
  return cleaned.map((text, idx) => `${idx + 1}. ${text}`).join("\n");
}

function StatementParagraphsEditor({
  fieldId,
  value,
  placeholder,
  describedBy,
  invalid,
  onChange,
}: {
  fieldId: string;
  value: unknown;
  placeholder?: string | null;
  describedBy?: string;
  invalid?: boolean;
  onChange: (serialized: string) => void;
}) {
  const [rows, setRows] = useState<string[]>(() => parseStatementParagraphs(value));
  const lastEmittedRef = useRef<string>(
    typeof value === "string" ? value : "",
  );

  // Sync only genuine external updates (e.g. prefill hydration), never local edits.
  useEffect(() => {
    const incoming = typeof value === "string" ? value : "";
    if (incoming !== lastEmittedRef.current) {
      lastEmittedRef.current = incoming;
      setRows(parseStatementParagraphs(incoming));
    }
  }, [value]);

  const updateRows = (next: string[]) => {
    const safeNext = next.length > 0 ? next : [""];
    const serialized = serializeStatementParagraphs(safeNext);
    lastEmittedRef.current = serialized;
    setRows(safeNext);
    onChange(serialized);
  };

  return (
    <div className="flex flex-col gap-2" data-testid="statement-paragraphs-editor">
      {rows.map((text, idx) => (
        <div
          key={idx}
          className="flex items-start gap-2"
          data-testid={`statement-paragraph-row-${idx}`}
        >
          <span
            className="mt-2.5 w-7 shrink-0 text-right text-sm font-semibold tabular text-[var(--color-mute)]"
            data-testid={`statement-paragraph-number-${idx}`}
          >
            {idx + 1}.
          </span>
          <Textarea
            id={idx === 0 ? fieldId : `${fieldId}-${idx}`}
            rows={2}
            value={text}
            placeholder={
              idx === 0
                ? placeholder ?? "Enter sworn statement paragraph…"
                : `Enter paragraph ${idx + 1}…`
            }
            aria-label={`Sworn statement paragraph ${idx + 1}`}
            aria-invalid={invalid ? true : undefined}
            aria-describedby={describedBy}
            data-testid={`statement-paragraph-input-${idx}`}
            onChange={(e) => {
              const next = [...rows];
              next[idx] = e.target.value;
              updateRows(next);
            }}
          />
          <IconButton
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              if (rows.length === 1) {
                updateRows([""]);
              } else {
                updateRows(rows.filter((_, i) => i !== idx));
              }
            }}
            label={`Remove paragraph ${idx + 1}`}
            data-testid={`statement-paragraph-remove-${idx}`}
            className="mt-1 shrink-0"
          >
            <Trash2 className="h-4 w-4" aria-hidden />
          </IconButton>
        </div>
      ))}
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => updateRows([...rows, ""])}
          data-testid="statement-paragraph-add"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden /> Add paragraph
        </Button>
      </div>
    </div>
  );
}

function FieldRow({
  field,
  form,
  suggestions,
  autoFilled = false,
}: {
  field: DraftingFieldSpec;
  form: ReturnType<typeof useForm<FieldValues>>;
  suggestions: string[] | null;
  autoFilled?: boolean;
}) {
  const errMessage = form.formState.errors[field.name]?.message as string | undefined;
  const describedBy = errMessage ? `${field.name}-error` : undefined;
  const semanticRole = classifyDraftingFieldRole(field);

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor={field.name}>
          {field.label}
          {field.required ? (
            <span className="ml-1 text-[var(--color-mute)]" aria-hidden>
              *
            </span>
          ) : null}
        </Label>
        {autoFilled ? (
          <Badge tone="neutral" data-testid={`autofilled-badge-${field.name}`}>
            Auto-filled
          </Badge>
        ) : null}
      </div>
      {field.help_text ? (
        <p className="text-xs text-[var(--color-mute)]">{field.help_text}</p>
      ) : null}

      {field.name === "statement_paragraphs" ? (
        <Controller
          control={form.control}
          name={field.name}
          render={({ field: rf }) => (
            <StatementParagraphsEditor
              fieldId={field.name}
              value={rf.value}
              placeholder={field.placeholder}
              describedBy={describedBy}
              invalid={Boolean(errMessage)}
              onChange={(serialized) => rf.onChange(serialized)}
            />
          )}
        />
      ) : semanticRole === "age" ? (
        <Input
          id={field.name}
          type="text"
          inputMode="numeric"
          className="min-h-11"
          placeholder={field.placeholder ?? "Enter age (1-120)"}
          aria-invalid={errMessage ? true : undefined}
          aria-describedby={describedBy}
          {...form.register(field.name)}
        />
      ) : field.kind === "text" ? (
        <Textarea
          id={field.name}
          placeholder={field.placeholder ?? undefined}
          aria-invalid={errMessage ? true : undefined}
          aria-describedby={describedBy}
          rows={4}
          {...form.register(field.name)}
        />
      ) : field.kind === "boolean" ? (
        <Controller
          control={form.control}
          name={field.name}
          render={({ field: rf }) => (
            <label className="inline-flex items-center gap-2 text-sm text-[var(--color-ink-2)]">
              <input
                id={field.name}
                type="checkbox"
                checked={Boolean(rf.value)}
                onChange={(e) => rf.onChange(e.target.checked)}
                className="h-4 w-4 rounded border-[var(--color-line)]"
              />
              Yes
            </label>
          )}
        />
      ) : field.kind === "enum" && field.enum_options ? (
        <Controller
          control={form.control}
          name={field.name}
          render={({ field: rf }) => (
            <Select
              value={(rf.value as string) || undefined}
              onValueChange={rf.onChange}
            >
              <SelectTrigger
                id={field.name}
                className="min-h-11"
                aria-invalid={errMessage ? true : undefined}
                aria-describedby={describedBy}
              >
                <SelectValue placeholder="Select…" />
              </SelectTrigger>
              <SelectContent>
                {field.enum_options!.map((opt) => (
                  <SelectItem key={opt} value={opt} className="min-h-11">
                    {opt}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
      ) : field.kind === "date" ? (
        <Controller
          control={form.control}
          name={field.name}
          render={({ field: ctrl }) => (
            <Input
              id={field.name}
              type="date"
              className="min-h-11"
              placeholder={field.placeholder ?? undefined}
              aria-invalid={errMessage ? true : undefined}
              aria-describedby={describedBy}
              name={ctrl.name}
              value={typeof ctrl.value === "string" ? ctrl.value : ""}
              onChange={(e) => ctrl.onChange(e.target.value)}
              onBlur={ctrl.onBlur}
              ref={ctrl.ref}
            />
          )}
        />
      ) : field.kind === "number" ? (
        <Input
          id={field.name}
          type="number"
          className="min-h-11"
          placeholder={field.placeholder ?? undefined}
          aria-invalid={errMessage ? true : undefined}
          aria-describedby={describedBy}
          {...form.register(field.name)}
        />
      ) : (
        <Input
          id={field.name}
          type="text"
          className="min-h-11"
          placeholder={field.placeholder ?? undefined}
          aria-invalid={errMessage ? true : undefined}
          aria-describedby={describedBy}
          {...form.register(field.name)}
        />
      )}

      {suggestions && suggestions.length > 0 ? (
        <SuggestionsRow
          fieldName={field.name}
          options={suggestions}
          onPick={(v) =>
            form.setValue(field.name, v, {
              shouldValidate: true,
              shouldDirty: true,
            })
          }
        />
      ) : null}

      {errMessage ? (
        <p
          id={describedBy}
          role="alert"
          className="text-xs text-[var(--color-danger-500,#c53030)]"
        >
          {errMessage}
        </p>
      ) : null}
    </div>
  );
}

function SuggestionsRow({
  fieldName,
  options,
  onPick,
}: {
  fieldName: string;
  options: string[];
  onPick: (value: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="inline-flex items-center gap-1 text-xs text-[var(--color-mute)]">
        <Sparkles className="h-3 w-3" aria-hidden /> Suggestions:
      </span>
      <CappedList items={options} cap={8} noun="suggestions" testId={`suggest-${fieldName}-cap`} className="w-full">
        {(visibleOptions) => visibleOptions.map((opt) => (
        <button
          key={opt}
          type="button"
          onClick={() => onPick(opt)}
          className="rounded-full border border-[var(--color-line)] bg-white px-2.5 py-0.5 text-xs text-[var(--color-ink-2)] transition-colors hover:border-[var(--color-ink-3)] hover:bg-[var(--color-bg-2)]"
          data-testid={`suggest-${fieldName}-${opt}`}
        >
          {opt}
        </button>
      ))}
      </CappedList>
    </div>
  );
}

function PreviewPane({
  templateType,
  facts,
}: {
  templateType: DraftTemplateType;
  facts: Record<string, unknown>;
}) {
  const [debouncedFacts, setDebouncedFacts] = useState(facts);
  useEffect(() => {
    const handle = setTimeout(() => setDebouncedFacts(facts), PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(handle);
  }, [facts]);

  const previewQuery = useQuery({
    queryKey: ["drafting", "preview", templateType, debouncedFacts],
    queryFn: () =>
      previewDraft({ template_type: templateType, facts: debouncedFacts }),
    retry: 0,
    staleTime: 30_000,
  });

  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[var(--color-ink)]">
            Partial preview
          </h3>
          {previewQuery.isFetching ? (
            <span className="inline-flex items-center gap-1 text-xs text-[var(--color-mute)]">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              Refreshing…
            </span>
          ) : null}
        </div>
        <p className="text-xs text-[var(--color-mute)]">
          Fields left blank render as <code>[not yet specified]</code>. This is a
          partial preview, not the final draft.
        </p>
        {previewQuery.isError ? (
          <p className="text-sm text-[var(--color-danger-500,#c53030)]">
            Could not generate a preview right now — you can still submit for
            the full draft.
          </p>
        ) : previewQuery.isPending || !previewQuery.data ? (
          <Skeleton className="h-40 w-full" />
        ) : (
          <div
            className="whitespace-pre-wrap rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-4 text-sm leading-relaxed text-[var(--color-ink-2)]"
            data-testid="drafting-preview-text"
          >
            {previewQuery.data.preview_text}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
