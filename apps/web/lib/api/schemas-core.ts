import { z } from "zod";


export const sourceActionContract = z
  .object({
    state: z.enum(["available", "missing", "unverified", "blocked", "quarantined"]),
    label: z.string(),
    open_url: z.string().nullable(),
    source_reference: z.string().nullable(),
    reason: z.string().nullable(),
    opens_new_tab: z.boolean(),
    target_type: z
      .enum([
        "authority_document",
        "statute_section",
        "judge_appointment",
        "matter_attachment",
        "ip_document_version",
      ])
      .nullable()
      .optional(),
    target_id: z.string().nullable().optional(),
  })
  .strict();


export const companyType = z.enum(["law_firm", "corporate_legal", "solo"]);


export const companySummary = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  company_type: companyType,
  tenant_key: z.string(),
  is_active: z.boolean(),
  created_at: z.string(),
});


export const userSummary = z.object({
  id: z.string(),
  email: z.string(),
  full_name: z.string(),
  is_active: z.boolean(),
  created_at: z.string(),
});


export const membershipSummary = z.object({
  id: z.string(),
  role: z.enum(["owner", "admin", "partner", "member", "paralegal", "viewer"]),
  is_active: z.boolean(),
  created_at: z.string(),
});


export const authSession = z.object({
  access_token: z.string(),
  token_type: z.literal("bearer"),
  company: companySummary,
  user: userSummary,
  membership: membershipSummary,
  capabilities: z.array(z.string()).optional(),
  mfa_required: z.boolean().optional().default(false),
  mfa_challenge_required: z.boolean().optional().default(false),
  mfa_enrollment_required: z.boolean().optional().default(false),
  mfa_challenge_reason: z.string().nullable().optional(),
});


export const authContext = z.object({
  company: companySummary,
  user: userSummary,
  membership: membershipSummary,
  capabilities: z.array(z.string()).optional(),
});


export type CompanySummary = z.infer<typeof companySummary>;

export type UserSummary = z.infer<typeof userSummary>;

export type MembershipSummary = z.infer<typeof membershipSummary>;

export type AuthSession = z.infer<typeof authSession>;

export type AuthContext = z.infer<typeof authContext>;
