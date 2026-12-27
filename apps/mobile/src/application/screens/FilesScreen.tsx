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
import { formatEnumLabel } from "../../components/BoundRegister";
import { NativeButton, NativeProgress } from "../../components/NativeControls";
import { Fact } from "../../components/Content";
import { colors, styles } from "../../components/theme";
import type { AuthorizedRequest } from "../../domain/repository";
import { createMatterFilesApi } from "../../files/api";
import { CAMERA_PERMISSION_DENIED_MESSAGE } from "../../files/camera";
import { matchesSelection, uploadRestriction } from "../../files/contracts";
import type {
  FilesScope,
  MatterFile,
  MatterFileSelection,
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
import type { ViewerSource } from "../../viewer/contracts";
import type { FileSelectionState } from "../../domain/file-picker";
import type { WorkspaceConductRepository } from "../../domain/workspace-conduct";
import { WorkspaceConductGate } from "../WorkspaceConductGate";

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
  guard: RefObject<LeaveGuard | null>;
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
  const controller = useMemo(
    () =>
      createFilesController(
        createMatterFilesApi(
          (path, init) => requestRef.current(path, init),
          scope,
          nativeFileMultipart,
        ),
        nativeFileStager,
        scope,
        () => capabilitiesRef.current,
      ),
    [scope],
  );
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
  useEffect(() => {
    if (AppState.currentState !== "active") {
      controller.dispose();
      setPrivacyClosed(true);
    } else {
      setPrivacyClosed(false);
      void controller.activate();
    }
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") {
        controller.dispose();
        setPrivacyClosed(true);
      } else {
        setPrivacyClosed(false);
        void controller.activate();
      }
    });
    return () => {
      subscription.remove();
      controller.dispose();
    };
  }, [controller]);

  const busy =
    snapshot.upload.state === "preparing" ||
    snapshot.upload.state === "uploading";
  const unknown = snapshot.upload.state === "unknown";
  useEffect(() => {
    props.guard.current = (leave) => {
      const state = controller.getSnapshot().upload.state;
      const pending = state === "preparing" || state === "uploading";
      const outcomeUnknown = state === "unknown";
      const selected = interactions.selectionState();
      if (
        !selected ||
        selected.revision !== selectionRevision ||
        !interactions.canLeave(selected.revision)
      ) {
        Alert.alert(
          pending ? "Upload in progress" : "File action in progress",
          pending
            ? "Wait for the upload outcome, or use Stop waiting before leaving."
            : "Finish or cancel the current file action before leaving.",
        );
      } else if (outcomeUnknown || selected.hasSelection) {
        Alert.alert(
          outcomeUnknown ? "Upload outcome unknown" : "Discard file selection?",
          outcomeUnknown
            ? "The file may already be saved. Leaving does not cancel it or upload it again. Reload Files before deciding whether another upload is needed."
            : "The selected file has not been uploaded.",
          [
            { text: "Stay", style: "cancel" },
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
    return () => {
      props.guard.current = null;
    };
  }, [controller, interactions, selectionRevision, props.guard]);
  const workspace =
    snapshot.view.state === "ready" ? snapshot.view.workspace : null;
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
            <View style={[styles.row, { justifyContent: "space-between" }]}>
              <Text testID="files-matter-code" style={styles.mono}>
                {workspace.matter.matter_code}
              </Text>
              <Text testID="files-matter-status" style={styles.status}>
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
          <View style={[styles.row, { justifyContent: "space-between" }]}>
            <Text accessibilityRole="header" style={styles.heading}>
              Attached files
            </Text>
            {workspace.attachments.length > 0 ? (
              <Text testID="files-count" style={styles.mono}>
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
  report,
  reportUploader,
  supported,
}: {
  file: MatterFile;
  open: () => void;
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
          <Text style={styles.label}>Uploaded {file.created_at}</Text>
        </View>
      </View>
      <NativeButton
        testID={`files-open-${file.id}`}
        label="Open file"
        secondary
        disabled={!supported}
        onPress={open}
      />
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
