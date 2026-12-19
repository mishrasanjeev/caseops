import { z } from "zod";

import {
  addressTextError,
  ipIdentifierError,
  isoJurisdictionCodeError,
  meaningfulTextError,
  postalCodeError,
} from "../field-validation";
import { apiRequest } from "./client";

const hash = z.string().regex(/^[a-f0-9]{64}$/, "Source content hash is invalid.");
const isoCodeFormat = z.string().regex(/^[A-Z]{2}$/);
const text = (max: number) => z.string().min(1).max(max).regex(/\S/)
  .refine((value) => !value.includes("\0"), "Text cannot contain a null character.");
const optionalPersistedText = (max: number) => z.string().max(max)
  .refine((value) => !value.includes("\0"), "Text cannot contain a null character.");
const meaningfulText = (label: string, minLength: number, maxLength: number) =>
  z.string().superRefine((value, ctx) => {
    const error = meaningfulTextError(value, label, { required: true, minLength, maxLength });
    if (error) ctx.addIssue({ code: "custom", message: error });
  });
const optionalMeaningfulText = (label: string, minLength: number, maxLength: number) =>
  z.string().superRefine((value, ctx) => {
    const error = meaningfulTextError(value, label, { required: false, minLength, maxLength });
    if (error) ctx.addIssue({ code: "custom", message: error });
  });
const addressLineText = z.string().superRefine((value, ctx) => {
  const error = addressTextError(value, "Address line", { required: true, maxLength: 255 });
  if (error) ctx.addIssue({ code: "custom", message: error });
});
const identifierText = z.string().superRefine((value, ctx) => {
  const error = ipIdentifierError(value, "Identifier value", { required: true, minLength: 1, maxLength: 120 });
  if (error) ctx.addIssue({ code: "custom", message: error });
});
const jurisdictionCode = (label = "Jurisdiction code") =>
  z.string().superRefine((value, ctx) => {
    if (value !== value.toUpperCase()) {
      ctx.addIssue({
        code: "custom",
        message: `${label} must be an uppercase 2-letter ISO country or WIPO office code (for example IN, US, EP, WO).`,
      });
      return;
    }
    const error = isoJurisdictionCodeError(value, label, true);
    if (error) ctx.addIssue({ code: "custom", message: error });
  });
const documentSource = z.object({
  kind: z.literal("document_version"), document_id: z.string().uuid(),
  document_version_id: z.string().uuid(), content_sha256: hash,
}).strict();
const registrySource = z.object({
  kind: z.literal("registry_snapshot"), snapshot_id: z.string().uuid(),
  raw_sha256: hash, normalized_sha256: hash,
}).strict();
export const patentSourceSchema = z.discriminatedUnion("kind", [documentSource, registrySource]);
const persistedPatentFamilyFactsSchema = z.object({
  title: text(255),
  client_id: z.string().uuid("Select a valid client."),
  disclosure_date: z.string().date("Enter a valid disclosure date."),
  disclosure_narrative: text(30_000),
  confidentiality: z.literal("restricted"),
  source: patentSourceSchema.nullable().optional(),
}).strict();
export const patentFamilyFactsSchema = z.object({
  title: meaningfulText("Invention title", 2, 255),
  client_id: z.string().uuid("Select a valid client."),
  disclosure_date: z.string().date("Enter a valid disclosure date."),
  disclosure_narrative: meaningfulText("Invention disclosure", 5, 30_000),
  confidentiality: z.literal("restricted"),
  source: patentSourceSchema.nullable().optional(),
}).strict();
export const patentFamilySchema = z.object({
  id: z.string().uuid(), docket_id: z.string().uuid(), asset_id: z.string().uuid(),
  record_kind: z.literal("patent_family"), version: z.number().int().positive(),
  lifecycle_version: z.number().int().nonnegative(), lifecycle_status: z.string().max(32),
  is_active: z.boolean(), created_at: z.string().datetime({ offset: true }),
  updated_at: z.string().datetime({ offset: true }), facts: persistedPatentFamilyFactsSchema,
}).strict();
const familyListSchema = z.object({
  families: z.array(patentFamilySchema).max(100), next_cursor: z.string().max(512).nullable(),
}).strict();

export type PatentFamily = z.infer<typeof patentFamilySchema>;
export type PatentFamilyFacts = z.infer<typeof patentFamilyFactsSchema>;
export type PatentFamilyStatusScope = "active" | "terminal" | "all";

export async function fetchPatentFamilies(q: string, cursor?: string, signal?: AbortSignal, statusScope: PatentFamilyStatusScope = "active") {
  const query = new URLSearchParams({ limit: "50" });
  query.set("status_scope", statusScope);
  if (q) query.set("q", q);
  if (cursor) query.set("cursor", cursor);
  return familyListSchema.parse(await apiRequest<unknown>(`/api/ip/patents/families?${query}`, { signal }));
}

const lifecycleHistorySchema = z.object({
  events: z.array(z.object({
    id: z.string().uuid(), sequence: z.number().int().positive(),
    from_status: z.string().nullable(), to_status: z.string().nullable(),
    effective_at: z.string().datetime({ offset: true }), entered_at: z.string().datetime({ offset: true }),
    reason: z.string().nullable(), evidence_refs: z.array(z.string()).max(100),
  }).strict()).max(100),
  next_cursor: z.number().int().positive().nullable(),
}).strict();

export async function fetchPatentFamilyLifecycleHistory(id: string, cursor?: number, signal?: AbortSignal) {
  const query = new URLSearchParams({ limit: "25" });
  if (cursor !== undefined) query.set("cursor", String(cursor));
  return lifecycleHistorySchema.parse(await apiRequest<unknown>(
    `/api/ip/patents/families/${encodeURIComponent(id)}/lifecycle-history?${query}`, { signal },
  ));
}

export async function fetchPatentFamily(id: string, version?: number, signal?: AbortSignal) {
  const path = `/api/ip/patents/families/${encodeURIComponent(id)}`;
  return patentFamilySchema.parse(await apiRequest<unknown>(
    version ? `${path}/versions/${version}` : path, { signal },
  ));
}

export async function createPatentFamily(facts: PatentFamilyFacts, idempotencyKey: string) {
  return patentFamilySchema.parse(await apiRequest<unknown>("/api/ip/patents/families", {
    method: "POST", body: patentFamilyFactsSchema.parse(facts),
    headers: { "Idempotency-Key": idempotencyKey },
  }));
}

export async function correctPatentFamily(family: PatentFamily, facts: PatentFamilyFacts, reason: string) {
  return patentFamilySchema.parse(await apiRequest<unknown>(
    `/api/ip/patents/families/${encodeURIComponent(family.id)}/corrections`, {
      method: "POST", body: {
        expected_version: family.version, expected_lifecycle_version: family.lifecycle_version,
        reason: meaningfulText("Correction reason", 8, 1000).parse(reason),
        facts: patentFamilyFactsSchema.parse(facts),
      },
    },
  ));
}

export const patentApplicationKinds = [
  "provisional", "complete", "convention", "pct_international", "national_phase",
  "divisional", "patent_of_addition",
] as const;
const persistedPatentIdentifierSchema = z.object({
  identifier_kind: z.enum(["application", "publication", "grant"]),
  raw_value: text(120), source: patentSourceSchema,
}).strict();
export const patentIdentifierSchema = z.object({
  identifier_kind: z.enum(["application", "publication", "grant"]),
  raw_value: identifierText, source: patentSourceSchema,
}).strict();
const persistedPatentApplicationFactsSchema = z.object({
  title: text(255),
  application_kind: z.enum(patentApplicationKinds),
  jurisdiction: isoCodeFormat,
  office: text(80),
  filing_date: z.string().date("Enter a valid filing date.").nullable(),
  publication_date: z.string().date("Enter a valid publication date.").nullable(),
  identifiers: z.array(persistedPatentIdentifierSchema).max(20, "At most 20 identifiers can be recorded."),
  source_pending_identifier_allocation: z.boolean(),
  source: patentSourceSchema,
}).strict().superRefine((facts, context) => {
  if (facts.filing_date && facts.publication_date && facts.publication_date < facts.filing_date) {
    context.addIssue({ code: "custom", path: ["publication_date"], message: "Recorded publication date cannot be earlier than Recorded filing date." });
  }
  if (facts.source_pending_identifier_allocation && facts.identifiers.some((row) => row.identifier_kind === "application")) {
    context.addIssue({ code: "custom", path: ["identifiers"], message: "An allocated application number cannot also be pending allocation." });
  }
  if (new Set(facts.identifiers.map((row) => JSON.stringify([row.identifier_kind, row.raw_value]))).size !== facts.identifiers.length) {
    context.addIssue({ code: "custom", path: ["identifiers"], message: "An identifier fact may appear only once." });
  }
});
export const patentApplicationFactsSchema = z.object({
  title: meaningfulText("Application title", 2, 255),
  application_kind: z.enum(patentApplicationKinds),
  jurisdiction: jurisdictionCode("Jurisdiction code"),
  office: meaningfulText("Office", 2, 80),
  filing_date: z.string().date("Enter a valid filing date.").nullable(),
  publication_date: z.string().date("Enter a valid publication date.").nullable(),
  identifiers: z.array(patentIdentifierSchema).max(20, "At most 20 identifiers can be recorded."),
  source_pending_identifier_allocation: z.boolean(),
  source: patentSourceSchema,
}).strict().superRefine((facts, context) => {
  if (facts.filing_date && facts.publication_date && facts.publication_date < facts.filing_date) {
    context.addIssue({ code: "custom", path: ["publication_date"], message: "Recorded publication date cannot be earlier than Recorded filing date." });
  }
  if (facts.source_pending_identifier_allocation && facts.identifiers.some((row) => row.identifier_kind === "application")) {
    context.addIssue({ code: "custom", path: ["identifiers"], message: "An allocated application number cannot also be pending allocation." });
  }
  if (new Set(facts.identifiers.map((row) => JSON.stringify([row.identifier_kind, row.raw_value.trim().toUpperCase()]))).size !== facts.identifiers.length) {
    context.addIssue({ code: "custom", path: ["identifiers"], message: "An identifier fact may appear only once." });
  }
});
export const patentApplicationSchema = z.object({
  id: z.string().uuid(), docket_id: z.string().uuid(), family_id: z.string().uuid(),
  record_kind: z.literal("patent_application"), version: z.number().int().positive(),
  lifecycle_version: z.number().int().nonnegative(), lifecycle_status: text(32), is_active: z.boolean(),
  created_at: z.string().datetime({ offset: true }), updated_at: z.string().datetime({ offset: true }),
  prosecution_phase: z.enum(["disclosure", "filing_preparation", "filed", "published", "examination_requested",
    "examination", "response_filed", "hearing", "granted", "refused", "withdrawn", "abandoned", "closed"]),
  facts: persistedPatentApplicationFactsSchema,
}).strict();
const applicationListSchema = z.object({
  applications: z.array(patentApplicationSchema).max(100), next_cursor: z.string().max(512).nullable(),
}).strict();
export type PatentApplication = z.infer<typeof patentApplicationSchema>;
export type PatentApplicationFacts = z.infer<typeof patentApplicationFactsSchema>;
export type PatentSource = z.infer<typeof patentSourceSchema>;

export async function fetchPatentApplications(familyId: string, cursor?: string, signal?: AbortSignal,
  statusScope: PatentFamilyStatusScope = "active", queryText = "") {
  const query = new URLSearchParams({ limit: "50", status_scope: statusScope });
  if (familyId) query.set("family_id", familyId);
  if (cursor) query.set("cursor", cursor);
  if (queryText) query.set("q", queryText);
  return applicationListSchema.parse(await apiRequest<unknown>(`/api/ip/patents/applications?${query}`, { signal }));
}

export async function fetchPatentApplication(id: string, version?: number, signal?: AbortSignal) {
  const path = `/api/ip/patents/applications/${encodeURIComponent(id)}`;
  return patentApplicationSchema.parse(await apiRequest<unknown>(version ? `${path}/versions/${version}` : path, { signal }));
}

export async function createPatentApplication(family: PatentFamily, facts: PatentApplicationFacts, idempotencyKey: string) {
  return patentApplicationSchema.parse(await apiRequest<unknown>("/api/ip/patents/applications", {
    method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: {
      family_id: family.id, expected_family_version: family.version,
      expected_family_lifecycle_version: family.lifecycle_version, facts: patentApplicationFactsSchema.parse(facts),
    },
  }));
}

export async function correctPatentApplication(application: PatentApplication, facts: PatentApplicationFacts, reason: string) {
  return patentApplicationSchema.parse(await apiRequest<unknown>(
    `/api/ip/patents/applications/${encodeURIComponent(application.id)}/corrections`, {
      method: "POST", body: { expected_version: application.version,
        expected_lifecycle_version: application.lifecycle_version,
        reason: meaningfulText("Correction reason", 8, 1000).parse(reason),
        facts: patentApplicationFactsSchema.parse(facts) },
    },
  ));
}

export async function fetchPatentApplicationLifecycleHistory(id: string, cursor?: number, signal?: AbortSignal) {
  const query = new URLSearchParams({ limit: "25" });
  if (cursor !== undefined) query.set("cursor", String(cursor));
  return lifecycleHistorySchema.parse(await apiRequest<unknown>(
    `/api/ip/patents/applications/${encodeURIComponent(id)}/lifecycle-history?${query}`, { signal },
  ));
}

export const patentPartyRoles = ["inventor", "applicant", "proprietor", "agent", "licensee"] as const;
const persistedPatentPartyFactSchema = z.object({
  role: z.enum(patentPartyRoles),
  name: text(255),
  client_id: z.string().uuid("Select a valid client.").nullable(),
  address: z.object({
    address_lines: z.array(text(255)).min(1, "At least one address line is required.").max(5, "Address can have at most 5 lines."),
    city: text(120),
    region: optionalPersistedText(120).nullable(),
    postal_code: optionalPersistedText(40).nullable(),
    country_code: isoCodeFormat,
  }).strict(),
  effective_from: z.string().date("Enter a valid effective start date."),
  effective_until: z.string().date("Enter a valid effective end date.").nullable(),
  source: patentSourceSchema,
}).strict().superRefine((fact, context) => {
  if (fact.effective_until && fact.effective_until < fact.effective_from) {
    context.addIssue({
      code: "custom",
      path: ["effective_until"],
      message: "Effective until cannot be earlier than Effective from.",
    });
  }
});
export const patentPartyFactSchema = z.object({
  role: z.enum(patentPartyRoles),
  name: meaningfulText("Party name", 2, 255),
  client_id: z.string().uuid("Select a valid client.").nullable(),
  address: z.object({
    address_lines: z.array(addressLineText).min(1, "At least one address line is required.").max(5, "Address can have at most 5 lines."),
    city: meaningfulText("City", 2, 120),
    region: optionalMeaningfulText("State or region", 2, 120).nullable(),
    postal_code: text(40).nullable(),
    country_code: jurisdictionCode("Country code"),
  }).strict(),
  effective_from: z.string().date("Enter a valid effective start date."),
  effective_until: z.string().date("Enter a valid effective end date.").nullable(),
  source: patentSourceSchema,
}).strict().superRefine((fact, context) => {
  if (fact.effective_until && fact.effective_until < fact.effective_from) {
    context.addIssue({
      code: "custom",
      path: ["effective_until"],
      message: "Effective until cannot be earlier than Effective from.",
    });
  }
  if (fact.address.postal_code) {
    const postalErr = postalCodeError(fact.address.postal_code, fact.address.country_code, "Postal code");
    if (postalErr) {
      context.addIssue({ code: "custom", path: ["address", "postal_code"], message: postalErr });
    }
  }
});
export const patentPartySchema = z.object({
  id: z.string().uuid(), docket_id: z.string().uuid(), sequence: z.number().int().positive(),
  anchor_version: z.number().int().positive(), lifecycle_version: z.number().int().nonnegative(),
  supersedes_party_id: z.string().uuid().nullable(), is_current: z.boolean(),
  fact: persistedPatentPartyFactSchema, reason: text(1000).refine((value) => value.length >= 8),
  created_at: z.string().datetime({ offset: true }),
}).strict();
export const patentPartyPageSchema = z.object({
  docket_id: z.string().uuid(), collection_sequence: z.number().int().nonnegative(),
  parties: z.array(patentPartySchema).max(100), next_cursor: z.number().int().positive().nullable(),
}).strict();
export type PatentPartyFact = z.infer<typeof patentPartyFactSchema>;
export type PatentParty = z.infer<typeof patentPartySchema>;
export type PatentPartyPage = z.infer<typeof patentPartyPageSchema>;

export async function fetchPatentParties(docketId: string, history = false,
  continuation?: { cursor: number; sequence: number }, signal?: AbortSignal) {
  const id = z.string().uuid().parse(docketId);
  const query = new URLSearchParams({ limit: "25", history: String(history) });
  if (continuation) {
    query.set("cursor", String(z.number().int().positive().parse(continuation.cursor)));
    query.set("snapshot_sequence", String(z.number().int().nonnegative().parse(continuation.sequence)));
  }
  return patentPartyPageSchema.parse(await apiRequest<unknown>(
    `/api/ip/patents/dockets/${id}/parties?${query}`, { signal },
  ));
}

export async function createPatentParty(record: PatentFamily | PatentApplication, sequence: number,
  fact: PatentPartyFact, reason: string, supersedesId: string | null, idempotencyKey: string) {
  const request = z.object({
    expected_version: z.number().int().positive(), expected_lifecycle_version: z.number().int().nonnegative(),
    expected_party_sequence: z.number().int().nonnegative(),
    fact: patentPartyFactSchema, reason: meaningfulText("Party change reason", 8, 1000),
    supersedes_party_id: z.string().uuid().nullable(),
  }).strict().parse({
    expected_version: record.version, expected_lifecycle_version: record.lifecycle_version,
    expected_party_sequence: sequence, fact, reason, supersedes_party_id: supersedesId,
  });
  return patentPartySchema.parse(await apiRequest<unknown>(
    `/api/ip/patents/dockets/${z.string().uuid().parse(record.docket_id)}/parties`, {
      method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: request,
    },
  ));
}

export const patentPriorityKinds = ["priority", "divisional_parent", "addition_parent", "national_phase_parent"] as const;
export const patentPrioritySchema = z.object({
  id: z.string().uuid(), canonical_relationship_id: z.string().uuid(),
  application_id: z.string().uuid(), parent_application_id: z.string().uuid(),
  current_application_title: text(255), current_parent_title: text(255),
  sequence: z.number().int().positive(), application_version: z.number().int().positive(),
  parent_version: z.number().int().positive(), lifecycle_version: z.number().int().nonnegative(),
  parent_lifecycle_version: z.number().int().nonnegative(), supersedes_priority_id: z.string().uuid().nullable(),
  withdrawn: z.boolean(), is_current: z.boolean(),
  review_flags: z.array(z.enum(["office_names_differ", "jurisdictions_differ", "filing_dates_incomplete",
    "priority_date_precedes_parent_filing"])).max(4),
  relation_kind: z.enum(patentPriorityKinds), priority_date: z.string().date(), source: patentSourceSchema,
  reason: text(1000).refine((value) => value.length >= 8), created_at: z.string().datetime({ offset: true }),
}).strict().refine((row) => row.application_id !== row.parent_application_id, "An application cannot link to itself.");
export const patentPriorityPageSchema = z.object({
  application_id: z.string().uuid(), collection_sequence: z.number().int().nonnegative(),
  priorities: z.array(patentPrioritySchema).max(100), next_cursor: z.number().int().positive().nullable(),
}).strict();
export const patentFamilyGraphSchema = z.object({
  family_id: z.string().uuid(), applications: z.array(patentApplicationSchema).max(100),
  priorities: z.array(patentPrioritySchema).max(500),
  applications_next_cursor: text(512).nullable(), priorities_next_cursor: text(512).nullable(),
  has_more_applications: z.boolean(), has_more_relationships: z.boolean(),
}).strict().refine((page) => page.has_more_applications === (page.applications_next_cursor !== null)
  && page.has_more_relationships === (page.priorities_next_cursor !== null), "Graph cursors must match continuation flags.")
  .refine((page) => page.applications.every((application) => application.family_id === page.family_id), "Graph applications must belong to this family.")
  .refine((page) => new Set(page.applications.map((application) => application.id)).size === page.applications.length
    && new Set(page.priorities.map((priority) => priority.id)).size === page.priorities.length, "Graph records cannot repeat identities.");
export type PatentPriority = z.infer<typeof patentPrioritySchema>;
export type PatentPriorityPage = z.infer<typeof patentPriorityPageSchema>;
export const patentPriorityCommandSchema = z.object({
  parent_application_id: z.string().uuid(), relation_kind: z.enum(patentPriorityKinds),
  priority_date: z.string().date(), source: patentSourceSchema,
  expected_application_version: z.number().int().positive(), expected_parent_version: z.number().int().positive(),
  expected_lifecycle_version: z.number().int().nonnegative(), expected_parent_lifecycle_version: z.number().int().nonnegative(),
  expected_priority_sequence: z.number().int().nonnegative(), supersedes_priority_id: z.string().uuid().nullable(),
  withdrawn: z.boolean(), reason: text(1000).refine((value) => value.length >= 8),
}).strict().refine((command) => !command.withdrawn || command.supersedes_priority_id !== null,
  "A withdrawal must identify the recorded relationship.");
export type PatentPriorityCommand = z.infer<typeof patentPriorityCommandSchema>;

export async function fetchPatentPriorities(applicationId: string, history = false,
  continuation?: { cursor: number; sequence: number }, signal?: AbortSignal) {
  const query = new URLSearchParams({ limit: "25", history: String(history) });
  if (continuation) {
    query.set("cursor", String(z.number().int().positive().parse(continuation.cursor)));
    query.set("snapshot_sequence", String(z.number().int().nonnegative().parse(continuation.sequence)));
  }
  return patentPriorityPageSchema.parse(await apiRequest<unknown>(
    `/api/ip/patents/applications/${z.string().uuid().parse(applicationId)}/priorities?${query}`, { signal },
  ));
}

export async function createPatentPriority(applicationId: string, command: PatentPriorityCommand, idempotencyKey: string) {
  return patentPrioritySchema.parse(await apiRequest<unknown>(
    `/api/ip/patents/applications/${z.string().uuid().parse(applicationId)}/priorities`, {
      method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: patentPriorityCommandSchema.parse(command),
    },
  ));
}

export async function fetchPatentFamilyGraph(familyId: string, applicationsCursor?: string, prioritiesCursor?: string,
  signal?: AbortSignal) {
  const query = new URLSearchParams({ application_limit: "25", priority_limit: "25" });
  if (applicationsCursor) query.set("applications_cursor", applicationsCursor);
  if (prioritiesCursor) query.set("priorities_cursor", prioritiesCursor);
  return patentFamilyGraphSchema.parse(await apiRequest<unknown>(
    `/api/ip/patents/families/${z.string().uuid().parse(familyId)}/graph?${query}`, { signal },
  ));
}
