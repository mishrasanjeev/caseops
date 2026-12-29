import { test } from "node:test";
import assert from "node:assert/strict";
import { ContractError } from "../domain/contracts.ts";
import {
  decodeAttachmentRenditions,
  decodeDeletionPreview,
  decodeDeletionResult,
  decodeFilesWorkspace,
  decodeMatterFile,
  decodeRenditionDetail,
  decodeRenditionMutation,
  matchesSelection,
  uploadRestriction,
} from "./contracts.ts";
import {
  attachmentFixture,
  filesWorkspaceFixture,
  scope,
  selection,
} from "./test-fixtures.ts";
import { matterFixture } from "../domain/test-fixtures.ts";

test("MOB-21 exact workspace attachments retain original source metadata without inventing versions or scan facts", () => {
  const file = attachmentFixture({
    original_filename: "x".repeat(251) + ".txt",
    document_type: "notice",
    document_date: "2026-10-25",
    lifecycle_stage: "pre_litigation",
    linked_court_order_id: "order-test",
  });
  const result = decodeFilesWorkspace(
    filesWorkspaceFixture({ attachments: [file] }),
    scope,
  );
  assert.equal(result.attachments[0].original_filename, file.original_filename);
  assert.equal(result.attachments[0].document_date, "2026-10-25");
  assert.equal(result.attachments[0].linked_court_order_id, "order-test");
  assert.equal(result.attachments[0].processing_status, "pending");
  assert.equal("scan_status" in result.attachments[0], false);
  assert.equal("current_version_id" in result.attachments[0], false);
  assert.deepEqual(
    decodeFilesWorkspace(filesWorkspaceFixture(), scope).attachments,
    [],
  );
});

test("MOB-21 missing, duplicate, foreign and malformed canonical file fields are errors, not empty lists", () => {
  const invalid = [
    { attachments: undefined },
    { attachments: null },
    { documents: [], attachments: undefined },
    { matter: matterFixture({ id: "other-matter" }) },
    { storage_governance: { company_id: "other-company" } },
    { attachments: [attachmentFixture(), attachmentFixture()] },
    ...[
      { matter_id: "other-matter" },
      { original_filename: 1 },
      { original_filename: "" },
      { content_type: undefined },
      { processing_status: "clean" },
      { processing_status: null },
      { size_bytes: -1 },
      { size_bytes: "42" },
      { sha256_hex: "unknown" },
      { uploaded_by_name: undefined },
      { processed_at: undefined },
      { created_at: "not a date" },
      { document_date: "2026-02-30" },
    ].map((change) => ({ attachments: [attachmentFixture(change)] })),
  ];
  for (const change of invalid)
    assert.throws(
      () => decodeFilesWorkspace(filesWorkspaceFixture(change), scope),
      ContractError,
    );
  assert.throws(
    () =>
      decodeFilesWorkspace(
        filesWorkspaceFixture({
          attachments: Array.from({ length: 1001 }, (_, i) =>
            attachmentFixture({ id: `synthetic-${i}` }),
          ),
        }),
        scope,
      ),
    ContractError,
  );
});

test("MOB-22..23 processing failures are retained metadata, never a clean malware verdict", () => {
  for (const processing_status of [
    "pending",
    "indexed",
    "needs_ocr",
    "failed",
  ]) {
    const file = decodeMatterFile(
      attachmentFixture({
        processing_status,
        extraction_error: "Synthetic extraction failure",
      }),
      scope.matterId,
    );
    assert.equal(file.processing_status, processing_status);
    assert.equal(file.extraction_error, "Synthetic extraction failure");
  }
});

test("MOB-23 terminal, unknown lifecycle, capability and quota states block upload while preserving retained list reads", () => {
  for (const status of ["disposed", "archived", "unknown", "Active"]) {
    const workspace = decodeFilesWorkspace(
      filesWorkspaceFixture({
        matter: matterFixture({ status }),
        attachments: [attachmentFixture()],
      }),
      scope,
    );
    assert.match(
      uploadRestriction(workspace, ["documents:upload"])!,
      /read-only/,
    );
    assert.equal(workspace.attachments.length, 1);
  }
  const workspace = decodeFilesWorkspace(filesWorkspaceFixture(), scope);
  assert.match(
    uploadRestriction(workspace, ["matters:write"])!,
    /cannot upload/,
  );
  assert.match(
    uploadRestriction(
      { ...workspace, storage: { ...workspace.storage, state: "hard_limit" } },
      ["documents:upload"],
    )!,
    /storage is full/,
  );
  for (const status of ["intake", "active", "on_hold"])
    assert.equal(
      uploadRestriction(
        { ...workspace, matter: { ...workspace.matter, status } },
        ["documents:upload"],
      ),
      null,
    );
});

test("MOB-26 selected asset must match all externally coordinated account and Matter identities", () => {
  assert.equal(matchesSelection(selection, scope), true);
  for (const change of [
    { userId: "other-user" },
    { companyId: "other-company" },
    { matterId: "other-matter" },
    { sessionKey: "other-sign-in-generation" },
  ])
    assert.equal(matchesSelection({ ...selection, ...change }, scope), false);
});

test("MOB-002 decodes deletion preview, delete result, and OCR/translation renditions cleanly", () => {
  const preview = decodeDeletionPreview(
    {
      attachment_id: "att-1",
      matter_id: scope.matterId,
      filename: "affidavit.pdf",
      already_deleted: false,
      deletable: true,
      dependency_fingerprint: "fp-abc",
      blocking: [{ kind: "draft_citation", blocking: true, label: "Cited in Reply Draft", detail: "Draft v2", count: 1 }],
      informational: [{ kind: "rendition", blocking: false, label: "2 OCR renditions", detail: "Will be hidden", count: 2 }],
      retention_note: "Retained in audit storage.",
    },
    scope.matterId,
    "att-1",
  );
  assert.equal(preview.dependency_fingerprint, "fp-abc");
  assert.equal(preview.blocking.length, 1);
  assert.equal(preview.informational.length, 1);
  assert.throws(() => decodeDeletionPreview({ attachment_id: "" }, scope.matterId, "att-1"), ContractError);

  const deleted = decodeDeletionResult(
    {
      matter_id: scope.matterId,
      attachment_id: "att-1",
      filename: "affidavit.pdf",
      deleted_at: "2026-12-29T10:00:00Z",
      deleted_by_membership_id: "mem-1",
      reason: "Duplicate upload",
      already_deleted: false,
      retention_note: "Retained in audit storage.",
    },
    scope.matterId,
    "att-1",
  );
  assert.equal(deleted.reason, "Duplicate upload");
  assert.equal(deleted.already_deleted, false);

  const list = decodeAttachmentRenditions(
    {
      attachment_id: "att-1",
      providers: {
        ocr_provider_available: true,
        translation_available: true,
        third_party_processing_permitted: true,
        ocr_languages: ["hi", "en"],
        translation_pairs: [{ source: "hi", target: "en" }],
      },
      renditions: [
        {
          id: "ren-1",
          attachment_id: "att-1",
          kind: "ocr",
          status: "completed",
          source_language: "hi",
          target_language: "hi",
          page_count: 3,
          review_status: "unreviewed",
          has_output_file: true,
          updated_at: "2026-12-29T09:00:00Z",
        },
        {
          id: "ren-2",
          attachment_id: "att-1",
          kind: "translation",
          status: "processing",
          source_rendition_id: "ren-1",
          source_language: "hi",
          target_language: "en",
          has_output_file: false,
        },
      ],
    },
    "att-1",
  );
  assert.equal(list.renditions.length, 2);
  assert.equal(list.renditions[0].has_output_file, true);
  assert.equal(list.renditions[1].source_rendition_id, "ren-1");
  assert.equal(list.providers.ocr_provider_available, true);

  const detail = decodeRenditionDetail({
    id: "ren-2",
    attachment_id: "att-1",
    attachment_filename: "affidavit.pdf",
    kind: "translation",
    status: "completed",
    source_language: "hi",
    target_language: "en",
    review_status: "reviewed",
    has_output_file: true,
    failed_pages: [],
    review_pages: [1],
    pages: [
      {
        page: 1,
        source: "translation",
        status: "ok",
        reasons: [],
        text: "Translated petition text",
        char_count: 24,
        min_confidence: 0.92,
        paragraphs: [
          { index: 0, kind: "paragraph", source: "मूल याचिका", translated: "Original petition", flags: [] },
        ],
      },
    ],
  });
  assert.equal(detail.pages.length, 1);
  assert.equal(detail.pages[0].paragraphs[0].source_text, "मूल याचिका");
  assert.equal(detail.pages[0].paragraphs[0].translated, "Original petition");

  const mut = decodeRenditionMutation({
    created: true,
    rendition: {
      id: "ren-1",
      attachment_id: "att-1",
      kind: "ocr",
      status: "queued",
      source_language: "hi",
      chain_target_language: "en",
      has_output_file: false,
    },
  });
  assert.equal(mut.created, true);
  assert.equal(mut.rendition.id, "ren-1");
  assert.equal(mut.rendition.chain_target_language, "en");

  // Sparse & error branches for deletion and rendition decoders
  assert.throws(
    () =>
      decodeDeletionPreview(
        { matter_id: "other-matter", attachment_id: "att-1", dependency_fingerprint: "fp" },
        scope.matterId,
        "att-1",
      ),
    ContractError,
  );
  assert.throws(
    () =>
      decodeDeletionPreview(
        { matter_id: scope.matterId, attachment_id: "att-1", dependency_fingerprint: "   " },
        scope.matterId,
        "att-1",
      ),
    ContractError,
  );
  const sparsePrev = decodeDeletionPreview(
    {
      matter_id: scope.matterId,
      attachment_id: "att-1",
      dependency_fingerprint: "fp-sparse",
      blocking: [{}],
    },
    scope.matterId,
    "att-1",
  );
  assert.equal(sparsePrev.filename, "document");
  assert.equal(sparsePrev.blocking[0].label, "Related record");
  assert.throws(
    () => decodeDeletionResult({ matter_id: "other", attachment_id: "att-1" }, scope.matterId, "att-1"),
    ContractError,
  );
  const sparseDel = decodeDeletionResult(
    { matter_id: scope.matterId, attachment_id: "att-1" },
    scope.matterId,
    "att-1",
  );
  assert.equal(sparseDel.filename, "document");

  const sparseList = decodeAttachmentRenditions({}, "att-sparse");
  assert.equal(sparseList.attachment_id, "att-sparse");
  assert.equal(sparseList.providers.third_party_processing_permitted, true);

  const sparseDetail = decodeRenditionDetail({
    id: "ren-sparse",
    review_status: "needs_correction",
    source_language: "xx",
    pages: [{ paragraphs: [{}] }],
  });
  assert.equal(sparseDetail.review_status, "needs_correction");
  assert.equal(sparseDetail.source_language, "en");
  assert.equal(sparseDetail.pages[0].paragraphs[0].source_text, "");
});
