import {
  array,
  ContractError,
  dateOnly,
  decodeMatter,
  object,
  reportableMembershipId,
  string,
} from "../domain/contracts.ts";
import type { Matter } from "../domain/contracts.ts";

export type MatterFileAsset = Readonly<{
  uri: string;
  name: string;
  mimeType?: string;
  size?: number;
}>;
export type MatterFileSelection = Readonly<{
  companyId: string;
  userId: string;
  matterId: string;
  sessionKey: string;
  expectedLifecycleVersion: number;
  asset: MatterFileAsset;
}>;
export type FilesScope = Readonly<{
  companyId: string;
  userId: string;
  matterId: string;
  sessionKey: string;
}>;
export type MatterFile = {
  id: string;
  matter_id: string;
  original_filename: string;
  content_type: string | null;
  size_bytes: number;
  sha256_hex: string;
  processing_status: "pending" | "indexed" | "needs_ocr" | "failed";
  extracted_char_count: number;
  extraction_error: string | null;
  processed_at: string | null;
  uploaded_by_name: string | null;
  uploaded_by_membership_id?: string;
  created_at: string;
  document_type: string | null;
  lifecycle_stage: string | null;
  document_date: string | null;
  linked_court_order_id: string | null;
  hearing_id: string | null;
};
export type UploadPolicy = {
  company_id: string;
  max_upload_size_bytes: number;
  remaining_bytes: number | null;
  state: "unlimited" | "ok" | "warning" | "hard_limit";
};
export type FilesWorkspace = {
  matter: Matter;
  attachments: MatterFile[];
  storage: UploadPolicy;
};

export function identity(value: unknown, field = "file identity"): string {
  const result = string(value, field, 200);
  if (!result.trim()) throw new ContractError(field);
  return result;
}
function integer(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new ContractError(field);
  return value;
}
function nullable(value: unknown, field: string): string | null {
  if (value === null) return null;
  return string(value, field);
}
function timestamp(value: unknown, field: string): string {
  const result = string(value, field, 100);
  if (!result || !Number.isFinite(Date.parse(result)))
    throw new ContractError(field);
  return result;
}
export function decodeMatterFile(value: unknown, matterId: string): MatterFile {
  const row = object(value, "matter attachment");
  const uploader = reportableMembershipId(row.uploaded_by_membership_id);
  if (identity(row.matter_id, "file parent") !== matterId)
    throw new ContractError("file parent");
  if (
    !["pending", "indexed", "needs_ocr", "failed"].includes(
      String(row.processing_status),
    )
  )
    throw new ContractError("file processing state");
  const hash = string(row.sha256_hex, "source hash", 64);
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new ContractError("source hash");
  const filename = string(row.original_filename, "original filename", 255);
  if (!filename.trim()) throw new ContractError("original filename");
  const optionalMetadata = (key: string) =>
    row[key] == null ? null : string(row[key], key);
  return {
    id: identity(row.id),
    matter_id: matterId,
    original_filename: filename,
    content_type: nullable(row.content_type, "content type"),
    size_bytes: integer(row.size_bytes, "file size"),
    sha256_hex: hash,
    processing_status: row.processing_status as MatterFile["processing_status"],
    extracted_char_count: integer(
      row.extracted_char_count,
      "extracted character count",
    ),
    extraction_error: nullable(row.extraction_error, "extraction error"),
    processed_at:
      row.processed_at === null
        ? null
        : timestamp(row.processed_at, "processing timestamp"),
    uploaded_by_name: nullable(row.uploaded_by_name, "uploader"),
    ...(uploader ? { uploaded_by_membership_id: uploader } : {}),
    created_at: timestamp(row.created_at, "upload timestamp"),
    document_type: optionalMetadata("document_type"),
    lifecycle_stage: optionalMetadata("lifecycle_stage"),
    document_date:
      row.document_date == null ? null : dateOnly(row.document_date),
    linked_court_order_id: optionalMetadata("linked_court_order_id"),
    hearing_id: optionalMetadata("hearing_id"),
  };
}
export function decodeFilesWorkspace(
  value: unknown,
  scope: Pick<FilesScope, "matterId" | "companyId">,
): FilesWorkspace {
  const row = object(value, "files workspace");
  const matter = decodeMatter(row.matter);
  if (matter.id !== scope.matterId) throw new ContractError("workspace parent");
  const storage = object(row.storage_governance, "storage policy");
  if (storage.company_id !== scope.companyId)
    throw new ContractError("storage workspace");
  if (
    !["unlimited", "ok", "warning", "hard_limit"].includes(
      String(storage.state),
    )
  )
    throw new ContractError("storage state");
  const attachments = array(row.attachments, "matter files", (item) =>
    decodeMatterFile(item, scope.matterId),
  );
  if (new Set(attachments.map((file) => file.id)).size !== attachments.length)
    throw new ContractError("duplicate file identity");
  return {
    matter,
    attachments,
    storage: {
      company_id: scope.companyId,
      max_upload_size_bytes: integer(
        storage.max_upload_size_bytes,
        "upload limit",
      ),
      remaining_bytes:
        storage.remaining_bytes === null
          ? null
          : integer(storage.remaining_bytes, "storage remaining"),
      state: storage.state as UploadPolicy["state"],
    },
  };
}
export function matchesSelection(
  selection: MatterFileSelection,
  scope: FilesScope,
): boolean {
  return (
    selection.companyId === scope.companyId &&
    selection.userId === scope.userId &&
    selection.sessionKey === scope.sessionKey &&
    selection.matterId === scope.matterId
  );
}
export function uploadRestriction(
  workspace: FilesWorkspace,
  capabilities: readonly string[],
): string | null {
  if (!capabilities.includes("documents:upload"))
    return "This account cannot upload documents.";
  if (!["intake", "active", "on_hold"].includes(workspace.matter.status))
    return "This matter is read-only. Uploads are unavailable.";
  if (
    workspace.storage.state === "hard_limit" ||
    workspace.storage.remaining_bytes === 0
  )
    return "Workspace storage is full. An administrator must free space before uploading.";
  if (workspace.storage.max_upload_size_bytes === 0)
    return "Uploads are unavailable under the current storage policy.";
  return null;
}
export const MAX_NATIVE_UPLOAD_BYTES = 50 * 1024 * 1024;
export const MAX_RENDITION_PDF_BYTES = 20 * 1024 * 1024;

export const MATTER_DOCUMENT_TYPES = [
  "complaint_petition",
  "notice",
  "vakalatnama",
  "pleading_reply",
  "affidavit",
  "chief_affidavit",
  "counter_affidavit",
  "evidence",
  "written_submission",
  "interim_application",
  "order_judgment",
  "correspondence",
  "research",
  "billing",
  "outside_counsel_submission",
  "other",
] as const;

export type MatterDocumentType = (typeof MATTER_DOCUMENT_TYPES)[number];

export const MATTER_LIFECYCLE_STAGES = [
  "initiation",
  "pleadings",
  "interim_applications",
  "evidence",
  "arguments",
  "orders",
  "post_order",
  "administrative",
  "other",
] as const;

export type MatterLifecycleStage = (typeof MATTER_LIFECYCLE_STAGES)[number];

export const RENDITION_LANGUAGES = [
  "en",
  "hi",
  "mr",
  "gu",
  "ta",
  "te",
  "kn",
  "bn",
  "ml",
  "pa",
  "od",
  "ur",
  "as",
] as const;

export type RenditionLanguage = (typeof RENDITION_LANGUAGES)[number];

export const RENDITION_LANGUAGE_LABELS: Record<RenditionLanguage, string> = {
  en: "English",
  hi: "Hindi",
  mr: "Marathi",
  gu: "Gujarati",
  ta: "Tamil",
  te: "Telugu",
  kn: "Kannada",
  bn: "Bengali",
  ml: "Malayalam",
  pa: "Punjabi",
  od: "Odia (OCR only)",
  ur: "Urdu (OCR only)",
  as: "Assamese (OCR only)",
};

export const TRANSLATION_TARGET_LANGUAGES: readonly RenditionLanguage[] = [
  "en",
  "hi",
  "mr",
  "gu",
  "ta",
  "te",
  "kn",
  "bn",
  "ml",
  "pa",
] as const;

export type MatterDocumentDependency = {
  kind: string;
  blocking: boolean;
  label: string;
  detail: string;
  record_id: string | null;
  count: number;
  href: string | null;
};

export type MatterDocumentDeletionPreview = {
  matter_id: string;
  attachment_id: string;
  filename: string;
  already_deleted: boolean;
  deletable: boolean;
  blocking: MatterDocumentDependency[];
  informational: MatterDocumentDependency[];
  dependency_fingerprint: string;
  retention_note: string;
};

export type MatterDocumentDeletionResult = {
  matter_id: string;
  attachment_id: string;
  filename: string;
  deleted_at: string;
  deleted_by_membership_id: string | null;
  reason: string;
  already_deleted: boolean;
  retention_note: string;
};

export type RenditionProviderReadiness = {
  ocr_provider_available: boolean;
  ocr_unavailable_reason: string | null;
  translation_available: boolean;
  translation_unavailable_reason: string | null;
  third_party_processing_permitted: boolean;
  ocr_languages: RenditionLanguage[];
  translation_pairs: { source: RenditionLanguage; target: RenditionLanguage }[];
};

export type RenditionSummary = {
  id: string;
  company_id: string;
  matter_id: string;
  attachment_id: string;
  source_rendition_id: string | null;
  kind: "ocr" | "translation";
  version: number;
  status: string;
  review_status: "unreviewed" | "reviewed" | "needs_correction";
  source_language: RenditionLanguage;
  target_language: RenditionLanguage | null;
  chain_target_language: RenditionLanguage | null;
  provider: string | null;
  model: string | null;
  page_count: number;
  pages_ok: number;
  pages_review: number;
  pages_failed: number;
  error_code: string | null;
  error_message: string | null;
  has_output_file: boolean;
  output_size_bytes: number | null;
  requested_by_name: string | null;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  retry_allowed: boolean;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
};

export type RenditionPage = {
  page: number;
  source: string;
  status: string;
  reasons: string[];
  text: string | null;
  char_count: number;
  min_confidence: number | null;
  paragraphs: {
    index: number;
    kind: string;
    source_text: string;
    translated: string | null;
    flags: string[];
  }[];
};

export type RenditionDetail = RenditionSummary & {
  attachment_filename: string;
  failed_pages: number[];
  review_pages: number[];
  pages: RenditionPage[];
};

export type AttachmentRenditionsResponse = {
  attachment_id: string;
  providers: RenditionProviderReadiness;
  renditions: RenditionSummary[];
};

export type RenditionMutationResponse = {
  created: boolean;
  rendition: RenditionSummary;
};

function optStrVal(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function optIntVal(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

function asLang(value: unknown, fallback: RenditionLanguage = "en"): RenditionLanguage {
  const s = typeof value === "string" ? value.trim() : "";
  return (RENDITION_LANGUAGES as readonly string[]).includes(s)
    ? (s as RenditionLanguage)
    : fallback;
}

function decodeDependency(value: unknown): MatterDocumentDependency {
  const row = object(value, "document dependency");
  return {
    kind: optStrVal(row.kind) ?? "processing",
    blocking: Boolean(row.blocking),
    label: optStrVal(row.label) ?? "Related record",
    detail: optStrVal(row.detail) ?? "",
    record_id: optStrVal(row.record_id),
    count: optIntVal(row.count) ?? 1,
    href: optStrVal(row.href),
  };
}

export function decodeDeletionPreview(
  value: unknown,
  matterId: string,
  attachmentId: string,
): MatterDocumentDeletionPreview {
  const row = object(value, "deletion preview");
  if (
    identity(row.matter_id, "deletion preview matter") !== matterId ||
    identity(row.attachment_id, "deletion preview attachment") !== attachmentId
  ) {
    throw new ContractError("deletion preview parent");
  }
  const fingerprint = string(
    row.dependency_fingerprint,
    "dependency fingerprint",
    128,
  );
  if (!fingerprint.trim()) throw new ContractError("dependency fingerprint");
  return {
    matter_id: matterId,
    attachment_id: attachmentId,
    filename: optStrVal(row.filename) ?? "document",
    already_deleted: Boolean(row.already_deleted),
    deletable: Boolean(row.deletable),
    blocking: Array.isArray(row.blocking)
      ? row.blocking.slice(0, 100).map(decodeDependency)
      : [],
    informational: Array.isArray(row.informational)
      ? row.informational.slice(0, 100).map(decodeDependency)
      : [],
    dependency_fingerprint: fingerprint,
    retention_note:
      optStrVal(row.retention_note) ??
      "Deleted documents are retained in workspace audit storage and hidden from active views.",
  };
}

export function decodeDeletionResult(
  value: unknown,
  matterId: string,
  attachmentId: string,
): MatterDocumentDeletionResult {
  const row = object(value, "deletion result");
  if (
    identity(row.matter_id, "deletion result matter") !== matterId ||
    identity(row.attachment_id, "deletion result attachment") !== attachmentId
  ) {
    throw new ContractError("deletion result parent");
  }
  return {
    matter_id: matterId,
    attachment_id: attachmentId,
    filename: optStrVal(row.filename) ?? "document",
    deleted_at: optStrVal(row.deleted_at) ?? "",
    deleted_by_membership_id: optStrVal(row.deleted_by_membership_id),
    reason: optStrVal(row.reason) ?? "",
    already_deleted: Boolean(row.already_deleted),
    retention_note: optStrVal(row.retention_note) ?? "",
  };
}

export function decodeRenditionSummary(value: unknown): RenditionSummary {
  const row = object(value, "rendition");
  const reviewRaw = optStrVal(row.review_status);
  const reviewStatus: RenditionSummary["review_status"] =
    reviewRaw === "reviewed" || reviewRaw === "needs_correction"
      ? reviewRaw
      : "unreviewed";
  return {
    id: identity(row.id, "rendition identity"),
    company_id: optStrVal(row.company_id) ?? "",
    matter_id: optStrVal(row.matter_id) ?? "",
    attachment_id: optStrVal(row.attachment_id) ?? "",
    source_rendition_id: optStrVal(row.source_rendition_id),
    kind: row.kind === "translation" ? "translation" : "ocr",
    version: optIntVal(row.version) ?? 1,
    status: optStrVal(row.status) ?? "queued",
    review_status: reviewStatus,
    source_language: asLang(row.source_language, "en"),
    target_language: row.target_language ? asLang(row.target_language, "en") : null,
    chain_target_language: row.chain_target_language
      ? asLang(row.chain_target_language, "en")
      : null,
    provider: optStrVal(row.provider),
    model: optStrVal(row.model),
    page_count: optIntVal(row.page_count) ?? 0,
    pages_ok: optIntVal(row.pages_ok) ?? 0,
    pages_review: optIntVal(row.pages_review) ?? 0,
    pages_failed: optIntVal(row.pages_failed) ?? 0,
    error_code: optStrVal(row.error_code),
    error_message: optStrVal(row.error_message),
    has_output_file: Boolean(row.has_output_file),
    output_size_bytes: optIntVal(row.output_size_bytes),
    requested_by_name: optStrVal(row.requested_by_name),
    reviewed_by_name: optStrVal(row.reviewed_by_name),
    reviewed_at: optStrVal(row.reviewed_at),
    review_note: optStrVal(row.review_note),
    retry_allowed: Boolean(row.retry_allowed),
    created_at: optStrVal(row.created_at) ?? "",
    updated_at: optStrVal(row.updated_at) ?? "",
    completed_at: optStrVal(row.completed_at),
  };
}

export function decodeAttachmentRenditions(
  value: unknown,
  attachmentId: string,
): AttachmentRenditionsResponse {
  const row = object(value, "attachment renditions");
  const prov =
    row.providers && typeof row.providers === "object" && !Array.isArray(row.providers)
      ? (row.providers as Record<string, unknown>)
      : {};
  const ocrLangs = Array.isArray(prov.ocr_languages)
    ? prov.ocr_languages
        .filter((l): l is string => typeof l === "string")
        .filter((l): l is RenditionLanguage =>
          (RENDITION_LANGUAGES as readonly string[]).includes(l),
        )
    : [...RENDITION_LANGUAGES];
  const pairs = Array.isArray(prov.translation_pairs)
    ? prov.translation_pairs
        .filter((p): p is Record<string, unknown> => Boolean(p) && typeof p === "object")
        .map((p) => ({
          source: asLang(p.source, "hi"),
          target: asLang(p.target, "en"),
        }))
    : [];
  return {
    attachment_id: optStrVal(row.attachment_id) ?? attachmentId,
    providers: {
      ocr_provider_available: Boolean(prov.ocr_provider_available),
      ocr_unavailable_reason: optStrVal(prov.ocr_unavailable_reason),
      translation_available: Boolean(prov.translation_available),
      translation_unavailable_reason: optStrVal(prov.translation_unavailable_reason),
      third_party_processing_permitted:
        typeof prov.third_party_processing_permitted === "boolean"
          ? prov.third_party_processing_permitted
          : true,
      ocr_languages: ocrLangs,
      translation_pairs: pairs,
    },
    renditions: Array.isArray(row.renditions)
      ? row.renditions.slice(0, 100).map(decodeRenditionSummary)
      : [],
  };
}

export function decodeRenditionDetail(value: unknown): RenditionDetail {
  const row = object(value, "rendition detail");
  const summary = decodeRenditionSummary(row);
  const pages = Array.isArray(row.pages)
    ? row.pages.slice(0, 500).map((item) => {
        const p = object(item, "rendition page");
        return {
          page: optIntVal(p.page) ?? 1,
          source: optStrVal(p.source) ?? "ocr",
          status: optStrVal(p.status) ?? "ok",
          reasons: Array.isArray(p.reasons)
            ? p.reasons.map((r) => String(r)).filter(Boolean)
            : [],
          text: typeof p.text === "string" ? p.text : null,
          char_count: optIntVal(p.char_count) ?? 0,
          min_confidence:
            typeof p.min_confidence === "number" && Number.isFinite(p.min_confidence)
              ? p.min_confidence
              : null,
          paragraphs: Array.isArray(p.paragraphs)
            ? p.paragraphs.slice(0, 200).map((par) => {
                const po = object(par, "rendition paragraph");
                return {
                  index: optIntVal(po.index) ?? 0,
                  kind: optStrVal(po.kind) ?? "paragraph",
                  source_text: typeof po.source === "string" ? po.source : "",
                  translated:
                    typeof po.translated === "string" ? po.translated : null,
                  flags: Array.isArray(po.flags)
                    ? po.flags.map((f) => String(f)).filter(Boolean)
                    : [],
                };
              })
            : [],
        };
      })
    : [];
  return {
    ...summary,
    attachment_filename: optStrVal(row.attachment_filename) ?? "document",
    failed_pages: Array.isArray(row.failed_pages)
      ? row.failed_pages.map(Number).filter((n) => Number.isSafeInteger(n))
      : [],
    review_pages: Array.isArray(row.review_pages)
      ? row.review_pages.map(Number).filter((n) => Number.isSafeInteger(n))
      : [],
    pages,
  };
}

export function decodeRenditionMutation(value: unknown): RenditionMutationResponse {
  const row = object(value, "rendition mutation");
  return {
    created: Boolean(row.created),
    rendition: decodeRenditionSummary(row.rendition),
  };
}
