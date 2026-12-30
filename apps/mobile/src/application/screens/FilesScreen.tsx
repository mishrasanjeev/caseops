import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Alert, AppState, Linking, Text, View } from "react-native";
import type { RefObject } from "react";
import type { LeaveGuard } from "../types";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  ActionChip,
  FilterChipRow,
  FocusedInput,
  InlineBanner,
  SectionRule,
  SheetModal,
  SkeletonRows,
  StatusMarker,
  SurfaceCard,
  formatEnumLabel,
} from "../../components/BoundRegister";
import { NativeButton, NativeProgress } from "../../components/NativeControls";
import { Fact } from "../../components/Content";
import { colors, styles } from "../../components/theme";
import { dateOnly } from "../../domain/contracts";
import type { AuthorizedRequest } from "../../domain/repository";
import { createMatterFilesApi } from "../../files/api";
import { CAMERA_PERMISSION_DENIED_MESSAGE } from "../../files/camera";
import {
  MATTER_DOCUMENT_TYPES,
  MATTER_LIFECYCLE_STAGES,
  RENDITION_LANGUAGE_LABELS,
  RENDITION_LANGUAGES,
  TRANSLATION_TARGET_LANGUAGES,
  matchesSelection,
  uploadRestriction,
} from "../../files/contracts";
import type {
  AttachmentRenditionsResponse,
  FilesScope,
  MatterDocumentDeletionPreview,
  MatterDocumentType,
  MatterFile,
  MatterFileSelection,
  MatterLifecycleStage,
  RenditionDetail,
  RenditionLanguage,
  RenditionSummary,
} from "../../files/contracts";
import { createFilesController } from "../../files/controller";
import { createFilesInteractionActions } from "../../files/interaction-actions";
import {
  cleanupPickedFile,
  nativeFileStager,
  nativeFileMultipart,
} from "../../files/native";
import { uploadByteLimit, validateAsset } from "../../files/staging";
import {
  VIEWER_LIMITS,
  viewerFormat,
  attachmentViewerSource,
} from "../../viewer/contracts";
import type { RequestBytes, ViewerSource } from "../../viewer/contracts";
import type { FileSelectionState } from "../../domain/file-picker";
import type { WorkspaceConductRepository } from "../../domain/workspace-conduct";
import { WorkspaceConductGate } from "../WorkspaceConductGate";

function fileActionErrorMessage(err: unknown): string {
  if (
    err &&
    typeof err === "object" &&
    "detail" in err &&
    typeof (err as { detail?: unknown }).detail === "string"
  ) {
    return (err as { detail: string }).detail;
  }
  if (err instanceof Error && err.message.trim()) return err.message;
  return "Action could not be completed. Try again.";
}

function formatUploadDate(iso: string): string {
  return iso && iso.length >= 10 ? iso.slice(0, 10) : iso;
}

function safeViewerSource(
  scope: FilesScope,
  file: MatterFile,
): ViewerSource | null {
  try {
    return attachmentViewerSource(scope, file);
  } catch {
    return null;
  }
}

export type FilesScreenProps = {
  request: AuthorizedRequest;
  companyId: string;
  userId: string;
  sessionKey: string;
  matterId: string;
  capabilities: readonly string[];
  selectedFile: MatterFileSelection | null;
  cameraPermissionDeniedAtVersion?: number;
  onChooseFile: (expectedLifecycleVersion: number) => void;
  onCapturePhoto: (expectedLifecycleVersion: number) => void;
  selectingFile: boolean;
  selectionRevision: number;
  readFileSelection: () => FileSelectionState;
  onClearSelectedFile: () => void;
  onOpenFile: (source: ViewerSource) => void;
  onReportFile?: (itemId: string) => void;
  onReportUploader?: (itemId: string, membershipId: string) => void;
  currentMembershipId?: string;
  conduct?: WorkspaceConductRepository;
  requestBytes?: RequestBytes;
  onOpenRenditionPdf?: (payload: {
    filename: string;
    bytes: Uint8Array;
    renditionId: string;
    attachmentId: string;
  }) => Promise<void> | void;
  guard: RefObject<LeaveGuard | null>;
  reloadNonce?: number;
};

export function FilesScreen(props: FilesScreenProps) {
  // An account, sign-in generation or parent change cannot reuse private state.
  return (
    <ScopedFilesScreen
      key={JSON.stringify([
        props.companyId,
        props.userId,
        props.sessionKey,
        props.matterId,
      ])}
      {...props}
    />
  );
}

function ScopedFilesScreen(props: FilesScreenProps) {
  const {
    request,
    companyId,
    userId,
    sessionKey,
    matterId,
    capabilities,
    selectedFile,
    cameraPermissionDeniedAtVersion,
    onChooseFile,
    onCapturePhoto,
    selectingFile,
    selectionRevision,
    readFileSelection,
    onClearSelectedFile,
  } = props;
  const requestRef = useRef(request);
  requestRef.current = request;
  const capabilitiesRef = useRef(capabilities);
  capabilitiesRef.current = capabilities;
  const selectionRef = useRef(readFileSelection);
  selectionRef.current = readFileSelection;
  const scope = useMemo(
    () => ({ companyId, userId, sessionKey, matterId }),
    [companyId, userId, sessionKey, matterId],
  );
  const filesApi = useMemo(
    () =>
      createMatterFilesApi(
        (path, init) => requestRef.current(path, init),
        scope,
        nativeFileMultipart,
      ),
    [scope],
  );
  const controller = useMemo(
    () =>
      createFilesController(
        filesApi,
        nativeFileStager,
        scope,
        () => capabilitiesRef.current,
      ),
    [filesApi, scope],
  );
  const [actionBanner, setActionBanner] = useState<{
    tone: "success" | "danger" | "info";
    text: string;
  } | null>(null);
  const [metaTarget, setMetaTarget] = useState<MatterFile | null>(null);
  const [metaDocType, setMetaDocType] = useState<MatterDocumentType | "">("");
  const [metaStage, setMetaStage] = useState<MatterLifecycleStage | "">("");
  const [metaDate, setMetaDate] = useState<string | null>(null);
  const [metaSaving, setMetaSaving] = useState(false);
  const [metaErr, setMetaErr] = useState<string | null>(null);

  const [processingBusyId, setProcessingBusyId] = useState<string | null>(null);
  const processingBusyRef = useRef(false);
  const metaSavingRef = useRef(false);
  const renditionBusyRef = useRef(false);
  const deleteBusyRef = useRef(false);
  const renditionAbortRef = useRef<AbortController | null>(null);
  const renditionTargetIdRef = useRef<string | null>(null);
  const deleteAbortRef = useRef<AbortController | null>(null);
  const deleteTargetIdRef = useRef<string | null>(null);

  const [renditionTarget, setRenditionTarget] = useState<MatterFile | null>(null);
  const [renditionData, setRenditionData] =
    useState<AttachmentRenditionsResponse | null>(null);
  const [renditionLoading, setRenditionLoading] = useState(false);
  const [renditionBusy, setRenditionBusy] = useState(false);
  const [renditionErr, setRenditionErr] = useState<string | null>(null);
  const [renditionFeedback, setRenditionFeedback] = useState<{
    tone: "success" | "info";
    text: string;
  } | null>(null);
  const [ocrSourceLang, setOcrSourceLang] = useState<RenditionLanguage>("hi");
  const [ocrChainTarget, setOcrChainTarget] = useState<RenditionLanguage | "none">("en");
  const [translateTargetLang, setTranslateTargetLang] =
    useState<RenditionLanguage>("en");
  const [activeRenditionDetail, setActiveRenditionDetail] =
    useState<RenditionDetail | null>(null);
  const [showAllRenditionPages, setShowAllRenditionPages] = useState(false);
  const [expandedParagraphPages, setExpandedParagraphPages] = useState<
    Record<number, boolean>
  >({});
  const [reviewNote, setReviewNote] = useState("");

  const [deleteTarget, setDeleteTarget] = useState<MatterFile | null>(null);
  const [deletePreview, setDeletePreview] =
    useState<MatterDocumentDeletionPreview | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteErr, setDeleteErr] = useState<string | null>(null);
  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const interactions = useMemo(
    () =>
      createFilesInteractionActions(controller, () => selectionRef.current()),
    [controller],
  );
  const [visible, setVisible] = useState(25);
  const [privacyClosed, setPrivacyClosed] = useState(false);
  const clearPrivateModals = () => {
    renditionAbortRef.current?.abort();
    renditionAbortRef.current = null;
    renditionTargetIdRef.current = null;
    deleteAbortRef.current?.abort();
    deleteAbortRef.current = null;
    deleteTargetIdRef.current = null;
    processingBusyRef.current = false;
    metaSavingRef.current = false;
    renditionBusyRef.current = false;
    deleteBusyRef.current = false;
    setProcessingBusyId(null);
    setRenditionTarget(null);
    setRenditionData(null);
    setActiveRenditionDetail(null);
    setShowAllRenditionPages(false);
    setExpandedParagraphPages({});
    setRenditionErr(null);
    setRenditionFeedback(null);
    setRenditionLoading(false);
    setRenditionBusy(false);
    setMetaTarget(null);
    setMetaErr(null);
    setMetaSaving(false);
    setDeleteTarget(null);
    setDeletePreview(null);
    setDeleteReason("");
    setDeleteErr(null);
    setDeleteLoading(false);
    setDeleteBusy(false);
    setActionBanner(null);
  };
  useEffect(() => {
    if (AppState.currentState !== "active") {
      controller.dispose();
      clearPrivateModals();
      setPrivacyClosed(true);
    } else {
      setPrivacyClosed(false);
      void controller.activate();
    }
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") {
        controller.dispose();
        clearPrivateModals();
        setPrivacyClosed(true);
      } else {
        setPrivacyClosed(false);
        void controller.activate();
      }
    });
    return () => {
      subscription.remove();
      renditionAbortRef.current?.abort();
      deleteAbortRef.current?.abort();
      controller.dispose();
    };
  }, [controller]);

  const initialReloadNonceRef = useRef(props.reloadNonce);
  useEffect(() => {
    if (
      props.reloadNonce !== undefined &&
      props.reloadNonce !== initialReloadNonceRef.current
    ) {
      initialReloadNonceRef.current = props.reloadNonce;
      if (!privacyClosed) void controller.reload();
    }
  }, [props.reloadNonce, controller, privacyClosed]);

  const busy =
    snapshot.upload.state === "preparing" ||
    snapshot.upload.state === "uploading";
  const unknown = snapshot.upload.state === "unknown";
  useEffect(() => {
    const handleLeave = (leave: () => void, onCancel?: () => void) => {
      const state = controller.getSnapshot().upload.state;
      const pending = state === "preparing" || state === "uploading";
      const outcomeUnknown = state === "unknown";
      const selected = interactions.selectionState();
      if (
        !selected ||
        selected.revision !== selectionRevision ||
        !interactions.canLeave(selected.revision)
      ) {
        const title = pending ? "Upload in progress" : "File action in progress";
        const message = pending
          ? "Wait for the upload outcome, or use Stop waiting before leaving."
          : "Finish or cancel the current file action before leaving.";
        if (onCancel) {
          Alert.alert(title, message, [{ text: "OK", onPress: () => onCancel() }]);
        } else {
          Alert.alert(title, message);
        }
      } else if (outcomeUnknown || selected.hasSelection) {
        Alert.alert(
          outcomeUnknown ? "Upload outcome unknown" : "Discard file selection?",
          outcomeUnknown
            ? "The file may already be saved. Leaving does not cancel it or upload it again. Reload Files before deciding whether another upload is needed."
            : "The selected file has not been uploaded.",
          [
            { text: "Stay", style: "cancel", onPress: () => onCancel?.() },
            {
              text: "Leave Files",
              style: "destructive",
              onPress: () => {
                interactions.leave(leave, selected.revision);
              },
            },
          ],
        );
      } else interactions.leave(leave, selected.revision);
    };
    props.guard.current = handleLeave as LeaveGuard;
    return () => {
      if (props.guard.current === (handleLeave as LeaveGuard))
        props.guard.current = null;
    };
  }, [controller, interactions, selectionRevision, props.guard]);
  const workspace =
    snapshot.view.state === "ready" ? snapshot.view.workspace : null;
  const matterOperational = Boolean(
    workspace &&
      ["intake", "active", "on_hold"].includes(workspace.matter.status),
  );
  const canManageDocs =
    matterOperational && capabilities.includes("documents:manage");
  const canUploadDocs =
    matterOperational && capabilities.includes("documents:upload");
  const canDeleteDocs =
    matterOperational && capabilities.includes("documents:delete");

  const openMetadataModal = (file: MatterFile) => {
    setMetaTarget(file);
    setMetaDocType((file.document_type as MatterDocumentType) || "");
    setMetaStage((file.lifecycle_stage as MatterLifecycleStage) || "");
    setMetaDate(file.document_date ?? null);
    setMetaErr(null);
  };

  const saveMetadata = async () => {
    if (!metaTarget || metaSaving || metaSavingRef.current) return;
    let validatedDate: string | null = null;
    const rawDate = (metaDate ?? "").trim();
    if (rawDate) {
      try {
        validatedDate = dateOnly(rawDate);
      } catch {
        setMetaErr("Enter a valid document date as YYYY-MM-DD.");
        return;
      }
    }
    metaSavingRef.current = true;
    setMetaSaving(true);
    setMetaErr(null);
    try {
      await filesApi.updateMetadata(metaTarget.id, {
        document_type: metaDocType || null,
        lifecycle_stage: metaStage || null,
        document_date: validatedDate,
      });
      setMetaTarget(null);
      setActionBanner({ tone: "success", text: "Document metadata updated." });
      void controller.reload();
    } catch (err) {
      setMetaErr(fileActionErrorMessage(err));
    } finally {
      metaSavingRef.current = false;
      setMetaSaving(false);
    }
  };

  const runProcessingAction = async (
    file: MatterFile,
    action: "retry" | "reindex",
  ) => {
    if (processingBusyRef.current) return;
    processingBusyRef.current = true;
    setProcessingBusyId(`${file.id}:${action}`);
    try {
      if (action === "retry") {
        await filesApi.retryProcessing(file.id);
        setActionBanner({
          tone: "success",
          text: "Document processing queued for retry.",
        });
      } else {
        await filesApi.reindex(file.id);
        setActionBanner({
          tone: "success",
          text: "Document queued for reindexing.",
        });
      }
      void controller.reload();
    } catch (err) {
      setActionBanner({ tone: "danger", text: fileActionErrorMessage(err) });
    } finally {
      processingBusyRef.current = false;
      setProcessingBusyId(null);
    }
  };

  const loadRenditions = async (file: MatterFile) => {
    renditionAbortRef.current?.abort();
    const ctrl = new AbortController();
    renditionAbortRef.current = ctrl;
    renditionTargetIdRef.current = file.id;
    setRenditionLoading(true);
    setRenditionErr(null);
    try {
      const res = await filesApi.listRenditions(file.id, ctrl.signal);
      if (ctrl.signal.aborted || renditionTargetIdRef.current !== file.id)
        return;
      setRenditionData(res);
    } catch (err) {
      if (ctrl.signal.aborted || renditionTargetIdRef.current !== file.id)
        return;
      setRenditionErr(fileActionErrorMessage(err));
    } finally {
      if (!ctrl.signal.aborted && renditionTargetIdRef.current === file.id) {
        setRenditionLoading(false);
      }
    }
  };

  const openRenditionsModal = (file: MatterFile) => {
    renditionAbortRef.current?.abort();
    renditionTargetIdRef.current = file.id;
    setRenditionTarget(file);
    setRenditionData(null);
    setActiveRenditionDetail(null);
    setShowAllRenditionPages(false);
    setExpandedParagraphPages({});
    setReviewNote("");
    setRenditionErr(null);
    setRenditionFeedback(null);
    void loadRenditions(file);
  };

  const handleStartOcr = async () => {
    const target = renditionTarget;
    if (!target || renditionBusy || renditionBusyRef.current) return;
    renditionBusyRef.current = true;
    setRenditionBusy(true);
    setRenditionErr(null);
    setRenditionFeedback(null);
    try {
      const chainTarget =
        ocrChainTarget === "none" || ocrChainTarget === ocrSourceLang
          ? null
          : ocrChainTarget;
      const res = await filesApi.startOcrRendition(target.id, {
        source_language: ocrSourceLang,
        target_language: chainTarget,
      });
      if (renditionTargetIdRef.current !== target.id) return;
      const text = res.created
        ? "OCR job started."
        : "An OCR run is already in progress for this document.";
      setRenditionFeedback({ tone: "success", text });
      setActionBanner({ tone: "success", text });
      await loadRenditions(target);
    } catch (err) {
      if (renditionTargetIdRef.current === target.id) {
        setRenditionErr(fileActionErrorMessage(err));
      }
    } finally {
      renditionBusyRef.current = false;
      setRenditionBusy(false);
    }
  };

  const handleStartTranslation = async (
    rendition: RenditionSummary,
    targetLanguage: RenditionLanguage,
  ) => {
    const target = renditionTarget;
    if (!target || renditionBusy || renditionBusyRef.current) return;
    if (targetLanguage === rendition.source_language) {
      setRenditionErr("Choose a target language different from the document language.");
      return;
    }
    renditionBusyRef.current = true;
    setRenditionBusy(true);
    setRenditionErr(null);
    setRenditionFeedback(null);
    try {
      await filesApi.startTranslationRendition(
        target.id,
        rendition.id,
        targetLanguage,
      );
      if (renditionTargetIdRef.current !== target.id) return;
      const text = `Translation to ${RENDITION_LANGUAGE_LABELS[targetLanguage]} queued.`;
      setRenditionFeedback({ tone: "success", text });
      setActionBanner({ tone: "success", text });
      await loadRenditions(target);
    } catch (err) {
      if (renditionTargetIdRef.current === target.id) {
        setRenditionErr(fileActionErrorMessage(err));
      }
    } finally {
      renditionBusyRef.current = false;
      setRenditionBusy(false);
    }
  };

  const handleRetryRendition = async (rendition: RenditionSummary) => {
    const target = renditionTarget;
    if (!target || renditionBusy || renditionBusyRef.current) return;
    renditionBusyRef.current = true;
    setRenditionBusy(true);
    setRenditionErr(null);
    setRenditionFeedback(null);
    try {
      await filesApi.retryRendition(target.id, rendition.id);
      if (renditionTargetIdRef.current !== target.id) return;
      const text = "Rendition queued for retry.";
      setRenditionFeedback({ tone: "success", text });
      setActionBanner({ tone: "success", text });
      await loadRenditions(target);
    } catch (err) {
      if (renditionTargetIdRef.current === target.id) {
        setRenditionErr(fileActionErrorMessage(err));
      }
    } finally {
      renditionBusyRef.current = false;
      setRenditionBusy(false);
    }
  };

  const handleViewRenditionDetail = async (rendition: RenditionSummary) => {
    const target = renditionTarget;
    if (!target || renditionBusy || renditionBusyRef.current) return;
    renditionBusyRef.current = true;
    setRenditionBusy(true);
    setRenditionErr(null);
    try {
      const detail = await filesApi.getRenditionDetail(target.id, rendition.id);
      if (renditionTargetIdRef.current !== target.id) return;
      setShowAllRenditionPages(false);
      setExpandedParagraphPages({});
      setActiveRenditionDetail(detail);
    } catch (err) {
      if (renditionTargetIdRef.current === target.id) {
        setRenditionErr(fileActionErrorMessage(err));
      }
    } finally {
      renditionBusyRef.current = false;
      setRenditionBusy(false);
    }
  };

  const handleReviewRendition = async (
    rendition: RenditionSummary,
    reviewStatus: "reviewed" | "needs_correction",
  ) => {
    const target = renditionTarget;
    if (!target || renditionBusy || renditionBusyRef.current) return;
    renditionBusyRef.current = true;
    setRenditionBusy(true);
    setRenditionErr(null);
    setRenditionFeedback(null);
    try {
      await filesApi.reviewRendition(target.id, rendition.id, {
        review_status: reviewStatus,
        note: reviewNote.trim() || null,
      });
      if (renditionTargetIdRef.current !== target.id) return;
      const text =
        reviewStatus === "reviewed"
          ? "Rendition marked reviewed."
          : "Rendition flagged as needing correction.";
      setRenditionFeedback({ tone: "success", text });
      setActionBanner({ tone: "success", text });
      setReviewNote("");
      await loadRenditions(target);
      if (
        renditionTargetIdRef.current === target.id &&
        activeRenditionDetail?.id === rendition.id
      ) {
        const refreshed = await filesApi.getRenditionDetail(
          target.id,
          rendition.id,
        );
        if (renditionTargetIdRef.current === target.id) {
          setActiveRenditionDetail(refreshed);
        }
      }
    } catch (err) {
      if (renditionTargetIdRef.current === target.id) {
        setRenditionErr(fileActionErrorMessage(err));
      }
    } finally {
      renditionBusyRef.current = false;
      setRenditionBusy(false);
    }
  };

  const handleDownloadRendition = async (rendition: RenditionSummary) => {
    const target = renditionTarget;
    if (!target || renditionBusy || renditionBusyRef.current) return;
    if (!props.requestBytes || !props.onOpenRenditionPdf) {
      setRenditionErr(
        "Translated PDF export is not available in this session. Use Read pages to inspect the full text.",
      );
      return;
    }
    renditionBusyRef.current = true;
    setRenditionBusy(true);
    setRenditionErr(null);
    setRenditionFeedback(null);
    let sheetClosed = false;
    try {
      const fetched = await filesApi.downloadRenditionPdf(
        target.id,
        rendition.id,
        props.requestBytes,
      );
      if (renditionTargetIdRef.current !== target.id) return;
      const baseName = target.original_filename.replace(/\.[^.]+$/, "");
      const langTag = rendition.target_language || rendition.source_language;
      // Close the renditions modal before native PDF handoff so iOS never
      // attempts to present Quick Look or the share sheet over an active modal.
      renditionAbortRef.current?.abort();
      renditionTargetIdRef.current = null;
      setRenditionTarget(null);
      setActiveRenditionDetail(null);
      setRenditionFeedback(null);
      sheetClosed = true;
      await props.onOpenRenditionPdf({
        filename: `${baseName}-${langTag}-v${rendition.version}.pdf`,
        bytes: fetched.bytes,
        renditionId: rendition.id,
        attachmentId: target.id,
      });
    } catch (err) {
      const msg = fileActionErrorMessage(err);
      if (sheetClosed) {
        setActionBanner({ tone: "danger", text: msg });
      } else if (renditionTargetIdRef.current === target.id) {
        setRenditionErr(msg);
      }
    } finally {
      renditionBusyRef.current = false;
      setRenditionBusy(false);
    }
  };

  const openDeleteModal = async (file: MatterFile) => {
    deleteAbortRef.current?.abort();
    const ctrl = new AbortController();
    deleteAbortRef.current = ctrl;
    deleteTargetIdRef.current = file.id;
    setDeleteTarget(file);
    setDeletePreview(null);
    setDeleteReason("");
    setDeleteErr(null);
    setDeleteLoading(true);
    try {
      const preview = await filesApi.deletionPreview(file.id, ctrl.signal);
      if (ctrl.signal.aborted || deleteTargetIdRef.current !== file.id) return;
      setDeletePreview(preview);
    } catch (err) {
      if (ctrl.signal.aborted || deleteTargetIdRef.current !== file.id) return;
      setDeleteErr(fileActionErrorMessage(err));
    } finally {
      if (!ctrl.signal.aborted && deleteTargetIdRef.current === file.id) {
        setDeleteLoading(false);
      }
    }
  };

  const confirmDeleteAttachment = async () => {
    const target = deleteTarget;
    if (!target || !deletePreview || deleteBusy || deleteBusyRef.current) return;
    if (deleteReason.trim().length < 3) {
      setDeleteErr("Enter a reason of at least 3 characters.");
      return;
    }
    deleteBusyRef.current = true;
    setDeleteBusy(true);
    setDeleteErr(null);
    try {
      await filesApi.deleteAttachment(target.id, {
        reason: deleteReason.trim(),
        expected_dependency_fingerprint: deletePreview.dependency_fingerprint,
      });
      if (deleteTargetIdRef.current !== target.id) return;
      deleteTargetIdRef.current = null;
      setDeleteTarget(null);
      setDeletePreview(null);
      setDeleteReason("");
      setActionBanner({
        tone: "success",
        text: "Document deleted from active matter view.",
      });
      void controller.reload();
    } catch (err) {
      if (deleteTargetIdRef.current === target.id) {
        setDeleteErr(fileActionErrorMessage(err));
      }
    } finally {
      deleteBusyRef.current = false;
      setDeleteBusy(false);
    }
  };
  const hasProcessingAttachments = Boolean(
    workspace?.attachments.some(
      (item) => item.processing_status === "pending",
    ),
  );
  useEffect(() => {
    if (privacyClosed || busy || !hasProcessingAttachments) return;
    const timer = setTimeout(() => {
      void controller.reload();
    }, 5000);
    return () => clearTimeout(timer);
  }, [privacyClosed, busy, hasProcessingAttachments, controller, workspace?.attachments]);
  const scopedSelection =
    selectedFile && matchesSelection(selectedFile, scope) ? selectedFile : null;
  const restriction = workspace
    ? uploadRestriction(workspace, capabilities)
    : null;
  let selectionError: string | null =
    selectedFile && !scopedSelection
      ? "This file selection does not belong to the current account and matter. Clear it and choose the file again."
      : workspace &&
          !selectedFile &&
          cameraPermissionDeniedAtVersion !== undefined &&
          cameraPermissionDeniedAtVersion === workspace.matter.lifecycle_version
        ? CAMERA_PERMISSION_DENIED_MESSAGE
        : null;
  if (workspace && scopedSelection) {
    if (
      scopedSelection.expectedLifecycleVersion !==
      workspace.matter.lifecycle_version
    ) {
      selectionError =
        "The matter lifecycle changed since this file was chosen. Clear it and choose the file again.";
    } else
      try {
        validateAsset(scopedSelection.asset, workspace.storage);
      } catch {
        selectionError =
          "This file is unsupported, unavailable or exceeds the current size limit. Choose a PDF, Word, text, PNG or JPEG file within the limit.";
      }
  }
  const clearSelectionOwned = () => {
    try {
      if (selectedFile) cleanupPickedFile(selectedFile.asset);
    } catch {
      controller.recordCleanupFailure();
    } finally {
      onClearSelectedFile();
    }
  };
  const clearSelection = () =>
    interactions.clear(clearSelectionOwned, selectionRevision);
  const upload = async () => {
    if (!scopedSelection) return;
    await interactions.upload(
      scopedSelection,
      clearSelectionOwned,
      selectionRevision,
    );
  };

  const requireConduct = (children: React.ReactNode) =>
    props.conduct ? (
      <WorkspaceConductGate repository={props.conduct} action="files">
        {children}
      </WorkspaceConductGate>
    ) : (
      children
    );

  if (privacyClosed || snapshot.view.state === "inactive")
    return <View testID="files-inactive" />;
  return (
    <View testID="matter-files" style={{ gap: 16, minWidth: 0 }}>
      <Text accessibilityRole="header" style={styles.heading}>
        Files
      </Text>
      {snapshot.view.state === "loading" ? (
        <View
          testID="files-loading"
          accessibilityLiveRegion="polite"
          style={[styles.card, { gap: 12 }]}
        >
          <NativeProgress />
          <Text style={styles.muted}>Loading current files and access</Text>
        </View>
      ) : snapshot.view.state === "error" ? (
        <View
          testID={
            snapshot.view.error.kind === "restricted"
              ? "files-restricted"
              : "files-error"
          }
          style={[styles.alertDangerBox, { gap: 8 }]}
        >
          <Text
            accessibilityRole="alert"
            style={[styles.heading, { color: colors.danger }]}
          >
            {snapshot.view.error.title}
          </Text>
          <Text style={styles.body}>{snapshot.view.error.message}</Text>
        </View>
      ) : workspace ? (
        <>
          <View style={styles.card}>
            <View
              style={[
                styles.row,
                {
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  gap: 8,
                  flexWrap: "wrap",
                },
              ]}
            >
              <Text
                testID="files-matter-code"
                style={[styles.mono, { flex: 1, minWidth: 0 }]}
              >
                {workspace.matter.matter_code}
              </Text>
              <Text
                testID="files-matter-status"
                style={[styles.status, { flexShrink: 0 }]}
              >
                {formatEnumLabel(workspace.matter.status)}
              </Text>
            </View>
            <Text testID="files-matter-title" style={styles.heading}>
              {workspace.matter.title}
            </Text>
            <Text testID="files-scan-evidence" style={styles.muted}>
              The server does not expose a separate malware-scan receipt. Text
              processing status is not a clean-scan result.
            </Text>
          </View>
          {selectedFile ? (
            <NativeButton
              testID="files-selection-clear"
              label="Clear selection"
              secondary
              disabled={busy || selectingFile}
              onPress={clearSelection}
            />
          ) : null}
          {restriction ? (
            <View style={styles.surfaceInset}>
              <Text testID="files-upload-restricted" style={styles.muted}>
                {restriction}
              </Text>
            </View>
          ) : (
            requireConduct(
              <View style={[styles.card, { gap: 12 }]}>
                <Text style={styles.sectionLabel}>Upload to Matter</Text>
                <Text style={styles.mono}>
                  Current upload limit:{" "}
                  {formatBytes(uploadByteLimit(workspace.storage))}
                </Text>
                {scopedSelection ? (
                  <View
                    testID="files-selection"
                    style={[styles.surfaceInset, { gap: 8 }]}
                  >
                    <Text style={styles.heading}>
                      {scopedSelection.asset.name}
                    </Text>
                    <Text style={styles.mono}>
                      {scopedSelection.asset.size === undefined
                        ? "Size will be checked before upload"
                        : formatBytes(scopedSelection.asset.size)}
                    </Text>
                    <Text style={styles.muted}>
                      Upload to {workspace.matter.matter_code}
                    </Text>
                    <NativeButton
                      testID="files-upload"
                      label="Upload file"
                      disabled={
                        busy ||
                        selectingFile ||
                        unknown ||
                        !!selectionError ||
                        snapshot.cleanupFailed
                      }
                      onPress={() => {
                        void upload();
                      }}
                    />
                  </View>
                ) : null}
                {selectionError ? (
                  <View style={[styles.alertDangerBox, { gap: 8 }]}>
                    <Text
                      testID="files-selection-error"
                      accessibilityRole="alert"
                      style={styles.body}
                    >
                      {selectionError}
                    </Text>
                    {selectionError === CAMERA_PERMISSION_DENIED_MESSAGE ? (
                      <NativeButton
                        testID="files-camera-settings"
                        label="Open device settings"
                        secondary
                        disabled={busy || selectingFile}
                        onPress={() => {
                          void Linking.openSettings().catch(() => {});
                        }}
                      />
                    ) : null}
                  </View>
                ) : null}
                <NativeButton
                  testID="files-choose"
                  label={selectedFile ? "Choose another file" : "Choose file"}
                  secondary={!!selectedFile}
                  disabled={
                    busy || selectingFile || unknown || snapshot.cleanupFailed
                  }
                  onPress={() =>
                    interactions.choose(() => {
                      controller.clearOutcome();
                      onChooseFile(workspace.matter.lifecycle_version);
                    }, selectionRevision)
                  }
                />
                <Text testID="files-camera-privacy" style={styles.muted}>
                  Take a photo, then choose whether to upload it. Photos may
                  include details such as capture location. Those details are
                  kept when you upload. Camera access is optional; Choose file
                  remains available.
                </Text>
                <NativeButton
                  testID="files-camera"
                  label={
                    selectingFile ? "Finishing file selection" : "Take photo"
                  }
                  secondary
                  disabled={
                    busy || selectingFile || unknown || snapshot.cleanupFailed
                  }
                  onPress={() =>
                    interactions.choose(() => {
                      controller.clearOutcome();
                      onCapturePhoto(workspace.matter.lifecycle_version);
                    }, selectionRevision)
                  }
                />
              </View>,
            )
          )}
        </>
      ) : null}
      {snapshot.upload.state !== "idle" ? (
        <View
          testID={`files-upload-${snapshot.upload.state}`}
          accessibilityLiveRegion="polite"
          style={[
            snapshot.upload.state === "rejected"
              ? styles.alertDangerBox
              : unknown
                ? styles.alertBox
                : styles.card,
            { gap: 8 },
          ]}
        >
          {busy ? <NativeProgress /> : null}
          <Text
            accessibilityRole={
              snapshot.upload.state === "rejected" || unknown ? "alert" : "text"
            }
            style={styles.body}
          >
            {snapshot.upload.message}
          </Text>
          {snapshot.upload.preparationStep ? (
            <View
              collapsable={false}
              testID={`files-preparation-failure-${snapshot.upload.preparationStep}`}
              style={{ width: 1, height: 1 }}
            />
          ) : null}
          {busy ? (
            <NativeButton
              testID="files-upload-cancel"
              label={
                snapshot.upload.state === "uploading"
                  ? "Stop waiting for upload"
                  : "Cancel upload"
              }
              secondary
              onPress={controller.cancel}
            />
          ) : null}
        </View>
      ) : null}
      {snapshot.cleanupFailed ? (
        <View style={styles.alertDangerBox}>
          <Text
            testID="files-cleanup-error"
            accessibilityRole="alert"
            style={styles.body}
          >
            Temporary-file removal could not be confirmed. Further uploads are
            blocked. Sign out and restart CaseOps to run cleanup.
          </Text>
        </View>
      ) : null}
      <NativeButton
        testID="files-reload"
        label="Reload files"
        secondary
        disabled={busy}
        onPress={() => {
          setVisible(25);
          void controller.reload();
        }}
      />
      {workspace ? (
        <>
          <View
            style={[
              styles.row,
              {
                justifyContent: "space-between",
                alignItems: "center",
                gap: 8,
                flexWrap: "wrap",
              },
            ]}
          >
            <Text
              accessibilityRole="header"
              style={[styles.heading, { flex: 1, minWidth: 0 }]}
            >
              Attached files
            </Text>
            {workspace.attachments.length > 0 ? (
              <Text
                testID="files-count"
                style={[styles.mono, { flexShrink: 0 }]}
              >
                {workspace.attachments.length}{" "}
                {workspace.attachments.length === 1 ? "file" : "files"}
              </Text>
            ) : null}
          </View>
          {workspace.attachments.length === 0 ? (
            <View
              testID="files-empty"
              style={[styles.card, { paddingVertical: 20, gap: 8 }]}
            >
              <Text style={styles.heading}>No files attached</Text>
              <Text style={styles.muted}>
                No attachments were returned for this matter.
              </Text>
            </View>
          ) : (
            <View testID="files-list" style={{ gap: 12 }}>
              {workspace.attachments.slice(0, visible).map((file) => {
                const source = safeViewerSource(scope, file);
                const format = source ? viewerFormat(source) : null;
                const supported =
                  !!source &&
                  !!format &&
                  ["pdf", "image", "text", "docx-text"].includes(format.kind) &&
                  source.sizeBytes <=
                    (format.kind === "text"
                      ? VIEWER_LIMITS.textBytes
                      : VIEWER_LIMITS.maxBytes);
                return (
                  <FileRow
                    key={file.id}
                    file={file}
                    open={() => {
                      if (source) props.onOpenFile(source);
                    }}
                    canManage={canManageDocs}
                    canUpload={canUploadDocs}
                    canDelete={canDeleteDocs}
                    processingBusy={
                      processingBusyId === `${file.id}:retry` ||
                      processingBusyId === `${file.id}:reindex`
                    }
                    onEditMetadata={() => openMetadataModal(file)}
                    onRetryProcessing={() =>
                      void runProcessingAction(file, "retry")
                    }
                    onReindex={() => void runProcessingAction(file, "reindex")}
                    onOpenRenditions={() => openRenditionsModal(file)}
                    onDelete={() => void openDeleteModal(file)}
                    report={
                      props.onReportFile
                        ? () => props.onReportFile?.(file.id)
                        : undefined
                    }
                    reportUploader={
                      props.onReportUploader &&
                      file.uploaded_by_membership_id &&
                      file.uploaded_by_membership_id !==
                        props.currentMembershipId
                        ? () => {
                            const uploader = file.uploaded_by_membership_id;
                            if (uploader)
                              props.onReportUploader?.(file.id, uploader);
                          }
                        : undefined
                    }
                    supported={supported}
                  />
                );
              })}
              {workspace.attachments.length > visible ? (
                <NativeButton
                  testID="files-more"
                  label="Show more files"
                  secondary
                  onPress={() => setVisible((count) => count + 25)}
                />
              ) : null}
            </View>
          )}
        </>
      ) : null}

      {actionBanner && InlineBanner ? (
        <InlineBanner tone={actionBanner.tone} message={actionBanner.text} />
      ) : null}

      {metaTarget && SheetModal ? (
        <SheetModal
          testID="files-metadata-sheet"
          visible={Boolean(metaTarget)}
          title="Edit document metadata"
          subtitle={metaTarget?.original_filename}
          closeDisabled={metaSaving}
          onClose={() => {
            if (!metaSaving) setMetaTarget(null);
          }}
        >
          <View style={{ gap: 6 }}>
            <Text style={styles.fieldLabel}>Document type</Text>
            <FilterChipRow<MatterDocumentType | "">
              value={metaDocType}
              onChange={setMetaDocType}
              options={[
                { value: "", label: "Not set" },
                ...(MATTER_DOCUMENT_TYPES ?? []).map((t) => ({
                  value: t,
                  label: formatEnumLabel(t),
                })),
              ]}
            />
          </View>
          <View style={{ gap: 6 }}>
            <Text style={styles.fieldLabel}>Lifecycle stage</Text>
            <FilterChipRow<MatterLifecycleStage | "">
              value={metaStage}
              onChange={setMetaStage}
              options={[
                { value: "", label: "Not set" },
                ...(MATTER_LIFECYCLE_STAGES ?? []).map((st) => ({
                  value: st,
                  label: formatEnumLabel(st),
                })),
              ]}
            />
          </View>
          <FocusedInput
            testID="files-metadata-date"
            label="Document date (YYYY-MM-DD, optional)"
            value={metaDate ?? ""}
            onChangeText={(txt) => {
              setMetaDate(txt);
              if (metaErr) setMetaErr(null);
            }}
            placeholder="2026-12-29"
          />
          {metaErr ? <InlineBanner tone="danger" message={metaErr} /> : null}
          <ActionChip
            testID="files-metadata-save"
            label={metaSaving ? "Saving..." : "Save metadata"}
            icon="checkmark-outline"
            variant="primary"
            fullWidth
            disabled={metaSaving}
            onPress={() => void saveMetadata()}
          />
        </SheetModal>
      ) : null}

      {renditionTarget && SheetModal ? (
        <SheetModal
          testID="files-renditions-sheet"
          visible={Boolean(renditionTarget)}
          title="OCR & Translate"
          subtitle={renditionTarget?.original_filename}
          closeDisabled={renditionBusy}
          onClose={() => {
            if (!renditionBusy) {
              renditionAbortRef.current?.abort();
              renditionTargetIdRef.current = null;
              setRenditionTarget(null);
              setActiveRenditionDetail(null);
              setRenditionFeedback(null);
              setShowAllRenditionPages(false);
              setExpandedParagraphPages({});
            }
          }}
        >
        {renditionFeedback ? (
          <InlineBanner
            testID="files-renditions-feedback"
            tone={renditionFeedback.tone}
            message={renditionFeedback.text}
          />
        ) : null}
        {renditionErr ? (
          <InlineBanner tone="danger" message={renditionErr} />
        ) : null}
        {renditionLoading ? (
          <SkeletonRows count={3} />
        ) : renditionData ? (
          <View style={{ gap: 12 }}>
            {!renditionData.providers.ocr_provider_available &&
            renditionData.providers.ocr_unavailable_reason ? (
              <InlineBanner
                tone="info"
                message={renditionData.providers.ocr_unavailable_reason}
              />
            ) : null}
            {canUploadDocs ? (
              <SurfaceCard padding={12}>
                <Text style={styles.sectionLabel}>Start OCR / Translation</Text>
                <View style={{ gap: 6 }}>
                  <Text style={styles.fieldLabel}>Document language</Text>
                  <FilterChipRow<RenditionLanguage>
                    testID="files-ocr-source-lang"
                    value={ocrSourceLang}
                    onChange={setOcrSourceLang}
                    options={RENDITION_LANGUAGES.map((code) => ({
                      value: code,
                      label: RENDITION_LANGUAGE_LABELS[code],
                    }))}
                  />
                </View>
                <View style={{ gap: 6 }}>
                  <Text style={styles.fieldLabel}>
                    Auto-translate after OCR (optional)
                  </Text>
                  <FilterChipRow<RenditionLanguage | "none">
                    testID="files-ocr-target-lang"
                    value={
                      ocrChainTarget === ocrSourceLang ? "none" : ocrChainTarget
                    }
                    onChange={setOcrChainTarget}
                    options={[
                      { value: "none", label: "OCR only" },
                      ...TRANSLATION_TARGET_LANGUAGES.filter(
                        (code) => code !== ocrSourceLang,
                      ).map((code) => ({
                        value: code,
                        label: RENDITION_LANGUAGE_LABELS[code],
                      })),
                    ]}
                  />
                </View>
                <ActionChip
                  testID="files-ocr-start-btn"
                  label={
                    renditionBusy
                      ? "Queueing..."
                      : ocrChainTarget !== "none" &&
                          ocrChainTarget !== ocrSourceLang
                        ? "Run OCR & Translate"
                        : "Run OCR"
                  }
                  icon="scan-outline"
                  variant="primary"
                  fullWidth
                  disabled={renditionBusy}
                  onPress={() => void handleStartOcr()}
                />
              </SurfaceCard>
            ) : null}

            <SectionRule
              title="Renditions"
              count={renditionData.renditions.length}
              icon="document-text-outline"
              action={
                <ActionChip
                  testID="files-renditions-refresh"
                  label="Refresh"
                  icon="refresh-outline"
                  variant="outline"
                  disabled={renditionBusy}
                  onPress={() => void loadRenditions(renditionTarget)}
                />
              }
            />

            {renditionData.renditions.length === 0 ? (
              <Text style={styles.muted}>
                No OCR or translation versions yet for this document.
              </Text>
            ) : (
              renditionData.renditions.map((r) => {
                const availableTargets = TRANSLATION_TARGET_LANGUAGES.filter(
                  (code) => code !== r.source_language,
                );
                const effectiveTargetLang: RenditionLanguage | null =
                  availableTargets.length === 0
                    ? null
                    : availableTargets.includes(translateTargetLang)
                      ? translateTargetLang
                      : availableTargets[0];
                return (
                  <SurfaceCard
                    key={r.id}
                    testID={`files-rendition-${r.id}`}
                    accentColor={colors.info}
                  >
                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "flex-start",
                        gap: 8,
                        flexWrap: "wrap",
                      }}
                    >
                      <Text
                        style={{
                          color: colors.ink,
                          fontWeight: "700",
                          fontSize: 14.5,
                          flex: 1,
                          minWidth: 0,
                        }}
                      >
                        {formatEnumLabel(r.kind)} v{r.version} ·{" "}
                        {RENDITION_LANGUAGE_LABELS[r.source_language]}
                        {r.target_language
                          ? ` → ${RENDITION_LANGUAGE_LABELS[r.target_language]}`
                          : ""}
                      </Text>
                      <View style={{ flexShrink: 0 }}>
                        <StatusMarker status={r.status} />
                      </View>
                    </View>
                    <Text style={styles.muted}>
                      {[
                        `${r.pages_ok}/${r.page_count} pages ok`,
                        r.pages_failed > 0 ? `${r.pages_failed} failed` : null,
                        `Review: ${formatEnumLabel(r.review_status)}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                    {r.error_message ? (
                      <Text style={[styles.muted, { color: colors.danger }]}>
                        {r.error_message}
                      </Text>
                    ) : null}
                    <View style={[styles.row, { flexWrap: "wrap", gap: 8 }]}>
                      <ActionChip
                        testID={`files-rendition-view-${r.id}`}
                        label="Read pages"
                        icon="eye-outline"
                        variant="outline"
                        disabled={renditionBusy}
                        onPress={() => void handleViewRenditionDetail(r)}
                      />
                      {r.has_output_file ? (
                        <ActionChip
                          testID={`files-rendition-download-${r.id}`}
                          label="Download PDF"
                          icon="cloud-download-outline"
                          variant="secondary"
                          disabled={renditionBusy}
                          onPress={() => void handleDownloadRendition(r)}
                        />
                      ) : null}
                      {canUploadDocs && r.retry_allowed ? (
                        <ActionChip
                          testID={`files-rendition-retry-${r.id}`}
                          label="Retry"
                          icon="refresh-outline"
                          variant="outline"
                          disabled={renditionBusy}
                          onPress={() => void handleRetryRendition(r)}
                        />
                      ) : null}
                      {canManageDocs &&
                      (r.status === "ocr_completed" ||
                        r.status === "translation_completed" ||
                        r.status === "review_required") &&
                      r.review_status !== "reviewed" ? (
                        <ActionChip
                          testID={`files-rendition-review-${r.id}`}
                          label="Mark reviewed"
                          icon="checkmark-circle-outline"
                          variant="primary"
                          disabled={renditionBusy}
                          onPress={() =>
                            void handleReviewRendition(r, "reviewed")
                          }
                        />
                      ) : null}
                    </View>
                    {canUploadDocs &&
                    r.kind === "ocr" &&
                    (r.status === "ocr_completed" ||
                      r.status === "review_required") &&
                    effectiveTargetLang ? (
                      <View style={{ gap: 6, paddingTop: 6 }}>
                        <Text style={styles.fieldLabel}>
                          Translate this OCR version to
                        </Text>
                        <FilterChipRow<RenditionLanguage>
                          testID={`files-rendition-translate-lang-${r.id}`}
                          value={effectiveTargetLang}
                          onChange={setTranslateTargetLang}
                          options={availableTargets.map((code) => ({
                            value: code,
                            label: RENDITION_LANGUAGE_LABELS[code],
                          }))}
                        />
                        <ActionChip
                          testID={`files-rendition-translate-${r.id}`}
                          label={
                            renditionBusy
                              ? "Starting translation..."
                              : `Translate to ${RENDITION_LANGUAGE_LABELS[effectiveTargetLang]}`
                          }
                          icon="document-text-outline"
                          variant="secondary"
                          disabled={renditionBusy}
                          onPress={() =>
                            void handleStartTranslation(r, effectiveTargetLang)
                          }
                        />
                      </View>
                    ) : null}
                  </SurfaceCard>
                );
              })
            )}

            {activeRenditionDetail ? (
              <SurfaceCard
                testID="files-rendition-detail"
                accentColor={colors.brand}
              >
                <View
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <Text
                    style={[
                      styles.heading,
                      { flex: 1, minWidth: 0 },
                    ]}
                  >
                    Page preview ({activeRenditionDetail.pages.length} pages)
                  </Text>
                  <ActionChip
                    label="Close preview"
                    icon="close-outline"
                    variant="ghost"
                    onPress={() => {
                      setActiveRenditionDetail(null);
                      setShowAllRenditionPages(false);
                      setExpandedParagraphPages({});
                    }}
                  />
                </View>
                {(showAllRenditionPages
                  ? activeRenditionDetail.pages
                  : activeRenditionDetail.pages.slice(0, 10)
                ).map((pg) => {
                  const paragraphsExpanded = Boolean(
                    expandedParagraphPages[pg.page],
                  );
                  const visibleParagraphs = paragraphsExpanded
                    ? pg.paragraphs
                    : pg.paragraphs.slice(0, 12);
                  return (
                    <View
                      key={pg.page}
                      style={[
                        styles.surfaceInset,
                        { gap: 4, minWidth: 0 },
                      ]}
                    >
                      <View
                        style={{
                          flexDirection: "row",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 8,
                        }}
                      >
                        <Text style={styles.sectionLabel}>Page {pg.page}</Text>
                        <StatusMarker status={pg.status} />
                      </View>
                      {pg.paragraphs.length > 0 ? (
                        <>
                          {visibleParagraphs.map((par) => (
                            <Text key={par.index} selectable style={styles.body}>
                              {par.translated || par.source_text}
                            </Text>
                          ))}
                          {!paragraphsExpanded && pg.paragraphs.length > 12 ? (
                            <View style={{ gap: 6, paddingTop: 4 }}>
                              <Text
                                testID={`files-rendition-paragraphs-truncated-${pg.page}`}
                                style={styles.muted}
                              >
                                Showing 12 of {pg.paragraphs.length} paragraphs on
                                this page.
                              </Text>
                              <ActionChip
                                testID={`files-rendition-show-all-paragraphs-${pg.page}`}
                                label={`Show all ${pg.paragraphs.length} paragraphs`}
                                icon="chevron-down"
                                variant="outline"
                                onPress={() =>
                                  setExpandedParagraphPages((prev) => ({
                                    ...prev,
                                    [pg.page]: true,
                                  }))
                                }
                              />
                            </View>
                          ) : null}
                        </>
                      ) : pg.text ? (
                        <Text selectable style={styles.body}>
                          {pg.text}
                        </Text>
                      ) : (
                        <Text style={styles.muted}>
                          No text extracted on this page.
                        </Text>
                      )}
                    </View>
                  );
                })}
                {!showAllRenditionPages &&
                activeRenditionDetail.pages.length > 10 ? (
                  <View style={{ gap: 6 }}>
                    <Text
                      testID="files-rendition-pages-truncated"
                      style={styles.muted}
                    >
                      Showing first 10 of {activeRenditionDetail.pages.length}{" "}
                      pages.
                    </Text>
                    <ActionChip
                      testID="files-rendition-show-all-pages"
                      label={`Show all ${activeRenditionDetail.pages.length} pages`}
                      icon="chevron-down"
                      variant="outline"
                      fullWidth
                      onPress={() => setShowAllRenditionPages(true)}
                    />
                  </View>
                ) : null}
                {canManageDocs ? (
                  <View style={{ gap: 8, paddingTop: 6 }}>
                    <FocusedInput
                      label="Review note (optional)"
                      value={reviewNote}
                      onChangeText={setReviewNote}
                      placeholder="Add verification note..."
                    />
                    <View style={[styles.row, { flexWrap: "wrap", gap: 8 }]}>
                      <ActionChip
                        label="Mark reviewed"
                        icon="checkmark-outline"
                        variant="primary"
                        disabled={renditionBusy}
                        onPress={() =>
                          void handleReviewRendition(
                            activeRenditionDetail,
                            "reviewed",
                          )
                        }
                      />
                      <ActionChip
                        label="Needs correction"
                        icon="alert-circle-outline"
                        variant="outline"
                        disabled={renditionBusy}
                        onPress={() =>
                          void handleReviewRendition(
                            activeRenditionDetail,
                            "needs_correction",
                          )
                        }
                      />
                    </View>
                  </View>
                ) : null}
              </SurfaceCard>
            ) : null}
          </View>
        ) : null}
        </SheetModal>
      ) : null}

      {deleteTarget && SheetModal ? (
        <SheetModal
          testID="files-delete-sheet"
          visible={Boolean(deleteTarget)}
          title="Delete document?"
          subtitle={deleteTarget?.original_filename}
          closeDisabled={deleteBusy}
          onClose={() => {
            if (!deleteBusy) {
              deleteAbortRef.current?.abort();
              deleteTargetIdRef.current = null;
              setDeleteTarget(null);
              setDeletePreview(null);
            }
          }}
        >
        {deleteLoading ? (
          <SkeletonRows count={2} />
        ) : deletePreview ? (
          <View style={{ gap: 10 }}>
            <InlineBanner
              tone={deletePreview.deletable ? "warning" : "danger"}
              message={deletePreview.retention_note}
            />
            {deletePreview.blocking.length > 0 ? (
              <View style={{ gap: 6 }}>
                <Text style={[styles.sectionLabel, { color: colors.danger }]}>
                  Blocking dependencies
                </Text>
                {deletePreview.blocking.map((dep, idx) => (
                  <SurfaceCard key={`blk-${idx}`} accentColor={colors.danger}>
                    <Text style={styles.body}>{dep.label}</Text>
                    <Text style={styles.muted}>{dep.detail}</Text>
                  </SurfaceCard>
                ))}
              </View>
            ) : null}
            {deletePreview.informational.length > 0 ? (
              <View style={{ gap: 6 }}>
                <Text style={styles.sectionLabel}>Related records affected</Text>
                {deletePreview.informational.map((dep, idx) => (
                  <SurfaceCard key={`inf-${idx}`}>
                    <Text style={styles.body}>{dep.label}</Text>
                    <Text style={styles.muted}>{dep.detail}</Text>
                  </SurfaceCard>
                ))}
              </View>
            ) : null}
            {deletePreview.deletable ? (
              <>
                <FocusedInput
                  testID="files-delete-reason"
                  label="Reason for deletion *"
                  value={deleteReason}
                  onChangeText={setDeleteReason}
                  placeholder="e.g., Duplicate scan uploaded in error"
                  multiline
                  numberOfLines={2}
                />
                {deleteErr ? (
                  <InlineBanner tone="danger" message={deleteErr} />
                ) : null}
                <ActionChip
                  testID="files-delete-confirm"
                  label={deleteBusy ? "Deleting..." : "Confirm delete"}
                  icon="trash-outline"
                  variant="danger"
                  fullWidth
                  disabled={deleteBusy || deleteReason.trim().length < 3}
                  onPress={() => void confirmDeleteAttachment()}
                />
              </>
            ) : (
              <Text style={styles.muted}>
                Resolve the blocking dependencies above before deleting this
                document.
              </Text>
            )}
          </View>
        ) : deleteErr ? (
          <InlineBanner tone="danger" message={deleteErr} />
        ) : null}
        </SheetModal>
      ) : null}
    </View>
  );
}

const processingLabels: Record<MatterFile["processing_status"], string> = {
  pending: "Queued for text processing",
  indexed: "Text indexed",
  needs_ocr: "OCR needed",
  failed: "Text processing failed",
};
function FileRow({
  file,
  open,
  canManage,
  canUpload,
  canDelete,
  processingBusy,
  onEditMetadata,
  onRetryProcessing,
  onReindex,
  onOpenRenditions,
  onDelete,
  report,
  reportUploader,
  supported,
}: {
  file: MatterFile;
  open: () => void;
  canManage: boolean;
  canUpload: boolean;
  canDelete: boolean;
  processingBusy: boolean;
  onEditMetadata: () => void;
  onRetryProcessing: () => void;
  onReindex: () => void;
  onOpenRenditions: () => void;
  onDelete: () => void;
  report?: () => void;
  reportUploader?: () => void;
  supported: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <View
      testID={`files-row-${file.id}`}
      style={[styles.card, { gap: 10, minWidth: 0 }]}
    >
      <View
        style={[styles.row, { alignItems: "flex-start", flexWrap: "nowrap" }]}
      >
        <View
          style={{
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: colors.tonal,
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <Ionicons
            name="document-text-outline"
            size={20}
            color={colors.brand}
            accessibilityElementsHidden
            importantForAccessibility="no"
          />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <Text
            testID={`files-name-${file.id}`}
            style={[styles.body, { fontWeight: "600" }]}
          >
            {file.original_filename}
          </Text>
          <Text style={styles.mono}>
            {formatBytes(file.size_bytes)}
            {file.content_type
              ? ` | ${file.content_type}`
              : " | File type not supplied"}
          </Text>
          <Text testID={`files-processing-${file.id}`} style={styles.status}>
            {processingLabels[file.processing_status]}
          </Text>
          <Text style={styles.label}>
            {[
              `Uploaded ${formatUploadDate(file.created_at)}`,
              file.document_type ? formatEnumLabel(file.document_type) : null,
              file.lifecycle_stage
                ? formatEnumLabel(file.lifecycle_stage)
                : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </View>
      </View>
      <NativeButton
        testID={`files-open-${file.id}`}
        label="Open file"
        secondary
        disabled={!supported}
        onPress={open}
      />
      {ActionChip ? (
        <View style={[styles.row, { flexWrap: "wrap", gap: 8 }]}>
          {canManage ? (
            <ActionChip
              testID={`files-edit-meta-${file.id}`}
              label="Edit metadata"
              icon="create-outline"
              variant="outline"
              onPress={onEditMetadata}
            />
          ) : null}
          {canUpload || canManage ? (
            <ActionChip
              testID={`files-ocr-translate-${file.id}`}
              label="OCR & Translate"
              icon="scan-outline"
              variant="secondary"
              onPress={onOpenRenditions}
            />
          ) : null}
          {canManage &&
          (file.processing_status === "failed" ||
            file.processing_status === "needs_ocr") ? (
            <ActionChip
              testID={`files-retry-${file.id}`}
              label={processingBusy ? "Working..." : "Retry processing"}
              icon="refresh-outline"
              variant="outline"
              disabled={processingBusy}
              onPress={onRetryProcessing}
            />
          ) : null}
          {canManage && file.processing_status === "indexed" ? (
            <ActionChip
              testID={`files-reindex-${file.id}`}
              label={processingBusy ? "Working..." : "Reindex"}
              icon="refresh-outline"
              variant="outline"
              disabled={processingBusy}
              onPress={onReindex}
            />
          ) : null}
          {canDelete ? (
            <ActionChip
              testID={`files-delete-${file.id}`}
              label="Delete"
              icon="trash-outline"
              variant="danger"
              onPress={onDelete}
            />
          ) : null}
        </View>
      ) : null}
      <NativeButton
        testID={`files-source-${file.id}`}
        label={expanded ? "Hide source details" : "Source details"}
        secondary
        onPress={() => setExpanded((value) => !value)}
      />
      {report ? (
        <NativeButton
          testID={`files-report-${file.id}`}
          label="Report file"
          secondary
          onPress={report}
        />
      ) : null}
      {expanded ? (
        <View
          testID={`files-source-details-${file.id}`}
          style={[styles.surfaceInset, { gap: 4, minWidth: 0 }]}
        >
          <Fact label="Source" value="Original Matter attachment" />
          <Fact label="Attachment ID" value={file.id} mono />
          <Fact
            label="Source SHA-256"
            value={file.sha256_hex}
            testID={`files-hash-${file.id}`}
            mono
          />
          <Fact label="Uploaded by" value={file.uploaded_by_name} />
          {reportUploader ? (
            <NativeButton
              testID={`files-report-uploader-${file.id}`}
              label="Report uploader"
              secondary
              onPress={reportUploader}
            />
          ) : null}
          <Fact
            label="Document type"
            value={file.document_type ? formatEnumLabel(file.document_type) : null}
          />
          <Fact
            label="Lifecycle stage"
            value={file.lifecycle_stage ? formatEnumLabel(file.lifecycle_stage) : null}
          />
          <Fact label="Document date" value={file.document_date} />
          <Fact
            label="Linked court order ID"
            value={file.linked_court_order_id}
            mono
          />
          <Fact label="Linked hearing ID" value={file.hearing_id} mono />
          {!supported ? (
            <Text
              testID={`files-viewer-unavailable-${file.id}`}
              style={styles.muted}
            >
              This file type is not supported by the private reader. No file is
              opened or shared with another app.
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}
