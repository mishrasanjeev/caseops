import { z } from "zod";
import { draftType } from "./schemas-drafting";


export const ipPleadingTemplate = z.object({
  key: z.string(),
  label: z.string(),
  version: z.string(),
  draft_type: draftType,
  allowed_sides: z.array(z.string()),
  allowed_stages: z.array(z.string()),
  jurisdictions: z.array(z.string()),
  format_profile: z.string(),
});


export const ipPleadingTemplateList = z.object({
  templates: z.array(ipPleadingTemplate),
});


export const ipDraftValidationFinding = z.object({
  code: z.string(),
  severity: z.enum(["warning", "blocker"]),
  message: z.string(),
  references: z.array(z.string()),
});


export const ipDraftValidationReport = z.object({
  draft_id: z.string(),
  version_id: z.string(),
  revision: z.number().int(),
  evaluated_at: z.string(),
  blocker_count: z.number().int(),
  warning_count: z.number().int(),
  placeholder_count: z.number().int(),
  source_count: z.number().int(),
  source_anchor_count: z.number().int(),
  exhibit_anchor_count: z.number().int(),
  can_approve: z.boolean(),
  can_file: z.boolean(),
  findings: z.array(ipDraftValidationFinding),
});


// BUG-002: WIPO Nice class catalogue served by GET /api/ip/nice-classes. The
// picker refuses a partial catalogue rather than offering a subset of classes.
export const ipNiceClass = z.object({
  number: z.number().int().min(1).max(45),
  kind: z.enum(["goods", "services"]),
  heading: z.string().min(1),
  note: z.string().nullable().optional(),
});


export const ipNiceClassCatalogue = z
  .object({
    edition: z.string().min(1),
    in_force_from: z.string(),
    source_url: z.string(),
    source_data_url: z.string(),
    retrieved_on: z.string(),
    headings_sha256: z.string(),
    attribution: z.string().min(1),
    classes: z.array(ipNiceClass).length(45),
  })
  .superRefine((catalogue, context) => {
    catalogue.classes.forEach((row, index) => {
      if (row.number !== index + 1) {
        context.addIssue({
          code: "custom",
          message: "Nice classes must run 1 to 45 in order",
          path: ["classes", index, "number"],
        });
      }
    });
  });

export type IpPleadingTemplate = z.infer<typeof ipPleadingTemplate>;

export type IpPleadingTemplateList = z.infer<typeof ipPleadingTemplateList>;

export type IpDraftValidationFinding = z.infer<typeof ipDraftValidationFinding>;

export type IpDraftValidationReport = z.infer<typeof ipDraftValidationReport>;

export type IpNiceClass = z.infer<typeof ipNiceClass>;

export type IpNiceClassCatalogue = z.infer<typeof ipNiceClassCatalogue>;
