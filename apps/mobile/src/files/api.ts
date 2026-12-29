import type { AuthorizedRequest } from "../domain/repository.ts";
import { ContractError } from "../domain/contracts.ts";
import type { RequestBytes } from "../viewer/contracts.ts";
import {
  decodeAttachmentRenditions,
  decodeDeletionPreview,
  decodeDeletionResult,
  decodeFilesWorkspace,
  decodeMatterFile,
  decodeRenditionDetail,
  decodeRenditionMutation,
  decodeRenditionSummary,
  identity,
  MAX_NATIVE_UPLOAD_BYTES,
  MAX_RENDITION_PDF_BYTES,
} from "./contracts.ts";
import type {
  FilesScope,
  MatterDocumentType,
  MatterLifecycleStage,
  RenditionLanguage,
} from "./contracts.ts";

export type NativeFilePart = Readonly<{
  uri: string;
  name: string;
  type: string;
}>;
export type StagedFile = {
  part: NativeFilePart;
  size: number;
  sha256: string;
  dispose: () => void;
};
export type MultipartFactory = (
  part: NativeFilePart,
  expectedLifecycleVersion: number,
  expectedSize: number,
) => FormData;

function validateLifecycleVersion(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new ContractError("upload lifecycle version");
}

export function stagedMultipartUri(value: string, rootValue: string): string {
  const root = new URL(rootValue),
    uri = new URL(value);
  if (!root.pathname.endsWith("/")) root.pathname += "/";
  if (
    [root, uri].some(
      (item) =>
        item.protocol !== "file:" ||
        item.hostname ||
        item.username ||
        item.password ||
        item.search ||
        item.hash,
    ) ||
    !uri.href.startsWith(root.href) ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.(pdf|docx|doc|txt|png|jpg|jpeg)$/.test(
      uri.href.slice(root.href.length),
    )
  )
    throw new ContractError("owned staged multipart URI");
  return uri.href;
}

export function multipartFilename(value: string): string {
  if (!value.trim() || value.length > 255 || /[\x00-\x1f\x7f/\\]/.test(value))
    throw new ContractError("native multipart filename");
  // Mirror the server's existing display-filename normalization before Expo's
  // percent-encoding, which would otherwise turn spaces into a literal _20.
  return (
    value
      .trim()
      .replace(/[^A-Za-z0-9._-]+/g, "_")
      .slice(0, 255) || "document"
  );
}

export function nativeMultipart(
  part: NativeFilePart,
  expectedLifecycleVersion: number,
  readBytes?: () => Promise<Uint8Array>,
  expectedSize?: number,
): FormData {
  validateLifecycleVersion(expectedLifecycleVersion);
  if (
    typeof readBytes !== "function" ||
    typeof expectedSize !== "number" ||
    !Number.isSafeInteger(expectedSize) ||
    expectedSize < 1 ||
    expectedSize > MAX_NATIVE_UPLOAD_BYTES
  )
    throw new ContractError("native multipart file reader and size");
  const body = new FormData();
  // Expo fetch accepts its File-like bytes interface, not RN's URI descriptor.
  // Keep the server-normalized filename/MIME and read only the staged copy.
  const file = {
    name: multipartFilename(part.name),
    type: part.type,
    bytes: async () => {
      const value = await readBytes();
      if (
        !(value instanceof Uint8Array) ||
        value.length !== expectedSize ||
        value.length > MAX_NATIVE_UPLOAD_BYTES
      )
        throw new ContractError("native multipart staged bytes");
      return value;
    },
  };
  body.append("file", file as unknown as Blob);
  body.append("expected_lifecycle_version", String(expectedLifecycleVersion));
  return body;
}
export function createMatterFilesApi(
  request: AuthorizedRequest,
  scope: FilesScope,
  multipart?: MultipartFactory,
) {
  identity(scope.companyId, "company identity");
  identity(scope.userId, "user identity");
  identity(scope.sessionKey, "session generation");
  const base = `/api/matters/${encodeURIComponent(identity(scope.matterId, "matter identity"))}`;
  return {
    workspace: async (signal?: AbortSignal) =>
      decodeFilesWorkspace(
        await request<unknown>(`${base}/workspace`, { signal }),
        scope,
      ),
    upload: async (
      file: StagedFile,
      expectedLifecycleVersion: number,
      signal: AbortSignal,
    ) => {
      validateLifecycleVersion(expectedLifecycleVersion);
      if (!multipart)
        throw new ContractError("native multipart adapter required");
      return decodeMatterFile(
        await request<unknown>(`${base}/attachments`, {
          method: "POST",
          body: multipart(file.part, expectedLifecycleVersion, file.size),
          signal,
          // Native fetch supplies the multipart boundary. No JSON or guessed fields.
        }),
        scope.matterId,
      );
    },
    updateMetadata: async (
      attachmentId: string,
      payload: {
        document_type?: MatterDocumentType | null;
        lifecycle_stage?: MatterLifecycleStage | null;
        document_date?: string | null;
      },
      signal?: AbortSignal,
    ) =>
      decodeMatterFile(
        await request<unknown>(
          `${base}/attachments/${encodeURIComponent(identity(attachmentId, "attachment identity"))}/metadata`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            signal,
          },
        ),
        scope.matterId,
      ),
    retryProcessing: async (attachmentId: string, signal?: AbortSignal) =>
      decodeMatterFile(
        await request<unknown>(
          `${base}/attachments/${encodeURIComponent(identity(attachmentId, "attachment identity"))}/retry`,
          { method: "POST", signal },
        ),
        scope.matterId,
      ),
    reindex: async (attachmentId: string, signal?: AbortSignal) =>
      decodeMatterFile(
        await request<unknown>(
          `${base}/attachments/${encodeURIComponent(identity(attachmentId, "attachment identity"))}/reindex`,
          { method: "POST", signal },
        ),
        scope.matterId,
      ),
    deletionPreview: async (attachmentId: string, signal?: AbortSignal) => {
      const aid = identity(attachmentId, "attachment identity");
      return decodeDeletionPreview(
        await request<unknown>(
          `${base}/attachments/${encodeURIComponent(aid)}/deletion-preview`,
          { signal },
        ),
        scope.matterId,
        aid,
      );
    },
    deleteAttachment: async (
      attachmentId: string,
      payload: { reason: string; expected_dependency_fingerprint: string },
      signal?: AbortSignal,
    ) => {
      const aid = identity(attachmentId, "attachment identity");
      return decodeDeletionResult(
        await request<unknown>(
          `${base}/attachments/${encodeURIComponent(aid)}`,
          {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            signal,
          },
        ),
        scope.matterId,
        aid,
      );
    },
    listRenditions: async (attachmentId: string, signal?: AbortSignal) => {
      const aid = identity(attachmentId, "attachment identity");
      return decodeAttachmentRenditions(
        await request<unknown>(
          `${base}/attachments/${encodeURIComponent(aid)}/renditions`,
          { signal },
        ),
        aid,
      );
    },
    startOcrRendition: async (
      attachmentId: string,
      payload: {
        source_language: RenditionLanguage;
        target_language?: RenditionLanguage | null;
      },
      signal?: AbortSignal,
    ) => {
      const aid = identity(attachmentId, "attachment identity");
      return decodeRenditionMutation(
        await request<unknown>(
          `${base}/attachments/${encodeURIComponent(aid)}/renditions`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              source_language: payload.source_language,
              ...(payload.target_language
                ? { target_language: payload.target_language }
                : {}),
            }),
            signal,
          },
        ),
      );
    },
    startTranslationRendition: async (
      attachmentId: string,
      renditionId: string,
      targetLanguage: RenditionLanguage,
      signal?: AbortSignal,
    ) => {
      const aid = identity(attachmentId, "attachment identity");
      const rid = identity(renditionId, "rendition identity");
      return decodeRenditionMutation(
        await request<unknown>(
          `${base}/attachments/${encodeURIComponent(aid)}/renditions/${encodeURIComponent(rid)}/translations`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ target_language: targetLanguage }),
            signal,
          },
        ),
      );
    },
    getRenditionDetail: async (
      attachmentId: string,
      renditionId: string,
      signal?: AbortSignal,
    ) => {
      const aid = identity(attachmentId, "attachment identity");
      const rid = identity(renditionId, "rendition identity");
      return decodeRenditionDetail(
        await request<unknown>(
          `${base}/attachments/${encodeURIComponent(aid)}/renditions/${encodeURIComponent(rid)}`,
          { signal },
        ),
      );
    },
    retryRendition: async (
      attachmentId: string,
      renditionId: string,
      signal?: AbortSignal,
    ) => {
      const aid = identity(attachmentId, "attachment identity");
      const rid = identity(renditionId, "rendition identity");
      return decodeRenditionMutation(
        await request<unknown>(
          `${base}/attachments/${encodeURIComponent(aid)}/renditions/${encodeURIComponent(rid)}/retry`,
          { method: "POST", signal },
        ),
      );
    },
    reviewRendition: async (
      attachmentId: string,
      renditionId: string,
      payload: {
        review_status: "reviewed" | "needs_correction";
        note?: string | null;
      },
      signal?: AbortSignal,
    ) => {
      const aid = identity(attachmentId, "attachment identity");
      const rid = identity(renditionId, "rendition identity");
      return decodeRenditionSummary(
        await request<unknown>(
          `${base}/attachments/${encodeURIComponent(aid)}/renditions/${encodeURIComponent(rid)}/review`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              review_status: payload.review_status,
              note: payload.note?.trim() || null,
            }),
            signal,
          },
        ),
      );
    },
    downloadRenditionPdf: async (
      attachmentId: string,
      renditionId: string,
      requestBytes: RequestBytes,
      signal?: AbortSignal,
    ) => {
      const aid = identity(attachmentId, "attachment identity");
      const rid = identity(renditionId, "rendition identity");
      return requestBytes(
        `${base}/attachments/${encodeURIComponent(aid)}/renditions/${encodeURIComponent(rid)}/download`,
        { maxBytes: MAX_RENDITION_PDF_BYTES, signal },
      );
    },
  };
}
export type MatterFilesApi = ReturnType<typeof createMatterFilesApi>;
