import { useRef, useState } from "react";
import { Alert, RefreshControl, ScrollView, Text, TextInput, View } from "react-native";
import { ResourceView } from "../../components/Content";
import {
  ActionChip,
  ConfirmSheet,
  FocusedInput,
  formatEnumLabel,
  InlineBanner,
  RegisterHeader,
  SectionRule,
  SheetModal,
  StatusMarker,
  SurfaceCard,
  useToast,
} from "../../components/BoundRegister";
import { AsyncJobBanner } from "../../components/AsyncJobBanner";
import { colors, styles } from "../../components/theme";
import type { AsyncAiJobsRepository } from "../../domain/ai-jobs";
import { meaningfulTextError } from "../../domain/dec22-parity";
import { mutationFailureMessage, type Repository } from "../../domain/repository";
import type { WorkspaceParityRepository } from "../../domain/workspace-parity";
import { useMobileAsyncAiJob } from "../useAsyncAiJob";
import { useResource } from "../useResource";

const LOCKED_STATUSES = new Set(["finalized", "filed", "served"]);

function hasCap(capabilities: string[] | undefined, cap: string, fallback: boolean): boolean {
  if (!capabilities) return fallback;
  return capabilities.includes(cap);
}

export function DraftScreen({
  repository,
  parity,
  asyncJobs,
  canWrite,
  capabilities,
  matterId,
  draftId,
  initialEditBody = "",
  onEditBodyChange,
}: {
  repository: Repository;
  parity?: WorkspaceParityRepository;
  asyncJobs?: AsyncAiJobsRepository;
  canWrite?: boolean;
  capabilities?: string[];
  matterId: string;
  draftId: string;
  initialEditBody?: string;
  onEditBodyChange?: (value: string) => void;
}) {
  const toast = useToast();
  const canEditDraft =
    hasCap(capabilities, "drafts:edit", Boolean(canWrite)) ||
    hasCap(capabilities, "drafts:create", false);
  const canGenerateDraft = hasCap(capabilities, "drafts:generate", Boolean(canWrite));
  const canApproveDraft = hasCap(capabilities, "drafts:review", Boolean(canWrite));
  const canFinalizeDraft = hasCap(capabilities, "drafts:finalize", Boolean(canWrite));

  const [editOpen, setEditOpen] = useState(Boolean(initialEditBody));
  const [editBody, setEditBodyState] = useState(initialEditBody);
  const editBaselineRef = useRef("");
  const setEditBody = (next: string) => {
    setEditBodyState(next);
    onEditBodyChange?.(next);
  };
  const [editErr, setEditErr] = useState<string | null>(null);
  const [changesOpen, setChangesOpen] = useState(false);
  const [changeNotes, setChangeNotes] = useState("");
  const [changeErr, setChangeErr] = useState<string | null>(null);
  const [confirmFinalize, setConfirmFinalize] = useState(false);
  const [finalizeErr, setFinalizeErr] = useState<string | null>(null);

  const [busy, setBusy] = useState<string | null>(null);
  const busyRef = useRef(false);
  const [feedback, setFeedback] = useState<{
    tone: "success" | "danger" | "info";
    text: string;
  } | null>(null);

  const draft = useResource(`draft:${matterId}:${draftId}`, (signal) =>
    repository.draft(matterId, draftId, signal),
  );

  const draftJob = useMobileAsyncAiJob({
    repo: asyncJobs,
    autoResume: asyncJobs
      ? { matterId, kind: "draft_generate", resourceId: draftId }
      : undefined,
    onCompleted: () => {
      const msg = "Generated a new AI revision for lawyer review.";
      setFeedback({ tone: "success", text: msg });
      toast.show(msg, "success");
      draft.reload();
    },
  });

  const triggerGenerate = async () => {
    if (!parity || busy || busyRef.current || draftJob.isActive || draftJob.submitting) return;
    setFeedback(null);
    if (asyncJobs) {
      await draftJob.start((r) => r.enqueueDraftGenerate(matterId, draftId));
      return;
    }
    busyRef.current = true;
    setBusy("generate");
    try {
      await parity.generateDraftVersion(matterId, draftId);
      const msg = "Generated a new AI revision for lawyer review.";
      setFeedback({ tone: "success", text: msg });
      toast.show(msg, "success");
      draft.reload();
    } catch (err) {
      setFeedback({
        tone: "danger",
        text: mutationFailureMessage(err),
      });
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const runTransition = async (
    action: "submit" | "request-changes" | "approve" | "finalize",
    label: string,
    notes?: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    if (!parity || busy || busyRef.current) {
      return { ok: false, error: "Another draft action is already in progress." };
    }
    busyRef.current = true;
    setBusy(action);
    setFeedback(null);
    try {
      await parity.transitionDraft(matterId, draftId, action, notes);
      const msg = `Draft ${label}.`;
      setFeedback({ tone: "success", text: msg });
      toast.show(msg, "success");
      draft.reload();
      return { ok: true };
    } catch (err) {
      const msg = mutationFailureMessage(err);
      setFeedback({ tone: "danger", text: msg });
      return { ok: false, error: msg };
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={draft.resource.state === "loading"}
          onRefresh={draft.reload}
          tintColor={colors.brand}
        />
      }
      contentContainerStyle={styles.content}
    >
      <ResourceView resource={draft.resource} reload={draft.reload}>
        {(value) => {
          const isLocked = LOCKED_STATUSES.has(value.status.toLowerCase());
          const verifiedCount = value.current?.verified_citation_count ?? 0;
          const generating =
            busy === "generate" || draftJob.submitting || draftJob.isActive;

          return (
            <>
              <RegisterHeader
                title={value.title}
                editorial
                subtitle={
                  value.current
                    ? `Revision ${value.current.revision}`
                    : "No revisions yet"
                }
              />
              <View style={styles.row}>
                <StatusMarker status={value.status} />
                {parity && canEditDraft && !isLocked ? (
                  <ActionChip
                    testID="draft-edit-btn"
                    label={value.current ? "Edit text" : "Write manually"}
                    icon="create-outline"
                    variant={value.current ? "outline" : "primary"}
                    disabled={Boolean(busy) || generating}
                    onPress={() => {
                      const baseline = value.current?.body ?? "";
                      editBaselineRef.current = baseline;
                      setEditBody(baseline);
                      setEditErr(null);
                      setEditOpen(true);
                    }}
                  />
                ) : null}
                {parity && canGenerateDraft && !isLocked ? (
                  <ActionChip
                    testID="draft-ai-revision-btn"
                    label={generating ? "Generating..." : "AI revision"}
                    icon="sparkles-outline"
                    variant="secondary"
                    disabled={Boolean(busy) || generating}
                    onPress={() => void triggerGenerate()}
                  />
                ) : null}
              </View>

              <AsyncJobBanner
                testID="draft-async-job-banner"
                subjectLabel="Draft revision"
                job={draftJob.job}
                submitting={draftJob.submitting}
                cancelling={draftJob.cancelling}
                elapsedSeconds={draftJob.elapsedSeconds}
                error={draftJob.error}
                pollWarning={draftJob.pollWarning}
                onCancel={() => void draftJob.cancel()}
                onRefreshStatus={() => void draftJob.refresh()}
                onRefreshSaved={() => {
                  draftJob.reset();
                  draft.reload();
                }}
                onRetry={() => void triggerGenerate()}
                onDismiss={draftJob.reset}
              />

              {isLocked ? (
                <InlineBanner
                  tone="info"
                  message={`This draft is ${formatEnumLabel(value.status).toLowerCase()} and locked from further editing or AI regeneration.`}
                />
              ) : null}

              {feedback ? (
                <InlineBanner tone={feedback.tone} message={feedback.text} />
              ) : null}

              <InlineBanner
                tone="accent"
                message="Draft output requires independent lawyer verification of facts, citations, and court formatting before filing."
              />

              {parity ? (
                <View style={{ gap: 8 }}>
                  <View style={styles.row}>
                    {canEditDraft &&
                    ["draft", "changes_requested"].includes(value.status) ? (
                      <ActionChip
                        label={busy === "submit" ? "Submitting..." : "Submit for review"}
                        icon="send-outline"
                        variant="primary"
                        disabled={Boolean(busy)}
                        onPress={() =>
                          void runTransition("submit", "submitted for review")
                        }
                      />
                    ) : null}
                    {canApproveDraft && value.status === "in_review" ? (
                      <>
                        <ActionChip
                          testID="draft-approve-btn"
                          label={busy === "approve" ? "Approving..." : "Approve"}
                          icon="checkmark-outline"
                          variant="primary"
                          disabled={Boolean(busy) || verifiedCount <= 0}
                          onPress={() => {
                            if (verifiedCount <= 0) {
                              setFeedback({
                                tone: "danger",
                                text: "Add and verify at least one citation before approving this draft.",
                              });
                            } else {
                              void runTransition("approve", "approved");
                            }
                          }}
                        />
                        <ActionChip
                          testID="draft-request-changes-btn"
                          label="Request changes"
                          variant="danger"
                          disabled={Boolean(busy)}
                          onPress={() => {
                            setChangeNotes("");
                            setChangeErr(null);
                            setChangesOpen(true);
                          }}
                        />
                      </>
                    ) : null}
                    {canFinalizeDraft && value.status === "approved" ? (
                      <ActionChip
                        testID="draft-finalize-btn"
                        label={busy === "finalize" ? "Finalizing..." : "Finalize draft"}
                        icon="lock-closed-outline"
                        variant="primary"
                        disabled={Boolean(busy)}
                        onPress={() => {
                          setFinalizeErr(null);
                          setConfirmFinalize(true);
                        }}
                      />
                    ) : null}
                  </View>
                  {canApproveDraft &&
                  value.status === "in_review" &&
                  verifiedCount <= 0 ? (
                    <Text
                      testID="draft-approve-disabled-reason"
                      style={styles.muted}
                    >
                      Approve is disabled until at least one citation is verified
                      for this revision.
                    </Text>
                  ) : null}
                </View>
              ) : null}

              {value.current ? (
                <>
                  <SurfaceCard accentColor={colors.brand}>
                    <Text selectable style={styles.readingBody}>
                      {value.current.body}
                    </Text>
                  </SurfaceCard>
                  <SectionRule
                    title="Citations"
                    count={value.current.citations.length}
                    icon="library-outline"
                  />
                  {value.current.citations.length ? (
                    <SurfaceCard accentColor={colors.brand}>
                      {value.current.citations.map((citation, index) => (
                        <Text selectable key={index} style={styles.body}>
                          {index + 1}. {citation}
                        </Text>
                      ))}
                    </SurfaceCard>
                  ) : (
                    <Text style={styles.muted}>
                      No citations supplied for this version.
                    </Text>
                  )}
                  <Text style={styles.label}>
                    {verifiedCount} server-marked verified citation
                    {verifiedCount === 1 ? "" : "s"}. This is not certification
                    of legal accuracy.
                  </Text>
                </>
              ) : (
                <SurfaceCard testID="draft-empty-shell-card" accentColor={colors.brand}>
                  <Text style={styles.heading}>No draft body yet</Text>
                  <Text style={styles.muted}>
                    Write this document manually from scratch or generate an AI-assisted first revision.
                  </Text>
                </SurfaceCard>
              )}

              <SheetModal
                testID="draft-edit-sheet"
                visible={editOpen}
                title={value.current ? "Edit draft revision" : "Write draft manually"}
                subtitle="Saves a manual revision to this draft. Markdown headings, bold, italics, and lists are supported."
                closeDisabled={busy === "save"}
                onClose={() => {
                  if (busy === "save") return;
                  if (editBody !== editBaselineRef.current) {
                    Alert.alert(
                      "Discard unsaved edits?",
                      "Your edits to this draft have not been saved.",
                      [
                        { text: "Keep editing", style: "cancel" },
                        {
                          text: "Discard edits",
                          style: "destructive",
                          onPress: () => {
                            setEditOpen(false);
                            setEditBodyState("");
                            onEditBodyChange?.("");
                          },
                        },
                      ],
                    );
                    return;
                  }
                  setEditOpen(false);
                  onEditBodyChange?.("");
                }}
              >
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {[
                    { key: "h2", label: "Heading", snippet: "\n## " },
                    { key: "bold", label: "Bold", snippet: "**bold text**" },
                    { key: "italic", label: "Italic", snippet: "*italic text*" },
                    { key: "bullet", label: "Bullet", snippet: "\n- " },
                    { key: "num", label: "Numbered", snippet: "\n1. " },
                  ].map((chip) => (
                    <ActionChip
                      key={chip.key}
                      testID={`draft-md-${chip.key}`}
                      label={chip.label}
                      variant="outline"
                      onPress={() =>
                        setEditBody(
                          editBody
                            ? `${editBody}${chip.snippet}`
                            : chip.snippet.trimStart(),
                        )
                      }
                    />
                  ))}
                </View>
                <TextInput
                  testID="draft-edit-body-input"
                  value={editBody}
                  onChangeText={setEditBody}
                  multiline
                  placeholder="Enter legal pleading, notice, or memorandum text..."
                  style={[
                    styles.field,
                    { minHeight: 240, textAlignVertical: "top" },
                  ]}
                />
                {editErr ? <InlineBanner tone="danger" message={editErr} /> : null}
                <ActionChip
                  testID="draft-save-manual-btn"
                  label={busy === "save" ? "Saving..." : "Save manual revision"}
                  icon="checkmark-outline"
                  variant="primary"
                  fullWidth
                  disabled={Boolean(busy) || !editBody.trim()}
                  onPress={async () => {
                    if (!parity || busyRef.current) return;
                    const bodyErr = meaningfulTextError(editBody, "Draft content", 3, true);
                    if (bodyErr) {
                      setEditErr(bodyErr);
                      return;
                    }
                    busyRef.current = true;
                    setBusy("save");
                    setEditErr(null);
                    try {
                      await parity.updateDraftBody(matterId, draftId, editBody);
                      editBaselineRef.current = editBody;
                      setEditOpen(false);
                      onEditBodyChange?.("");
                      const msg = "Manual draft revision saved.";
                      setFeedback({ tone: "success", text: msg });
                      toast.show(msg, "success");
                      draft.reload();
                    } catch (err) {
                      setEditErr(mutationFailureMessage(err));
                    } finally {
                      busyRef.current = false;
                      setBusy(null);
                    }
                  }}
                />
              </SheetModal>

              <SheetModal
                testID="draft-request-changes-sheet"
                visible={changesOpen}
                title="Request changes"
                subtitle="Explain what needs revision before this draft returns for review."
                closeDisabled={busy === "request-changes"}
                onClose={() => {
                  if (busy !== "request-changes") setChangesOpen(false);
                }}
              >
                <FocusedInput
                  testID="draft-change-notes-input"
                  label="Review comments *"
                  value={changeNotes}
                  onChangeText={setChangeNotes}
                  placeholder="Specify missing facts, citation corrections, or arguments to revise..."
                  multiline
                  numberOfLines={4}
                />
                {changeErr ? (
                  <InlineBanner
                    testID="draft-change-error"
                    tone="danger"
                    message={changeErr}
                  />
                ) : null}
                <ActionChip
                  testID="draft-request-changes-submit"
                  label={busy === "request-changes" ? "Returning..." : "Send back for changes"}
                  variant="danger"
                  fullWidth
                  disabled={Boolean(busy) || changeNotes.trim().length < 3}
                  onPress={async () => {
                    setChangeErr(null);
                    const res = await runTransition(
                      "request-changes",
                      "returned for changes",
                      changeNotes.trim(),
                    );
                    if (res.ok) {
                      setChangesOpen(false);
                      setChangeNotes("");
                    } else {
                      setChangeErr(res.error);
                    }
                  }}
                />
              </SheetModal>

              <ConfirmSheet
                testID="draft-finalize-confirm"
                visible={confirmFinalize}
                title="Finalize this draft?"
                message="Finalizing locks the draft against further text edits or AI regeneration. Confirm it is ready for filing or service."
                confirmLabel="Finalize draft"
                busy={busy === "finalize"}
                error={finalizeErr}
                onCancel={() => {
                  setFinalizeErr(null);
                  setConfirmFinalize(false);
                }}
                onConfirm={async () => {
                  setFinalizeErr(null);
                  const res = await runTransition("finalize", "finalized");
                  if (res.ok) setConfirmFinalize(false);
                  else setFinalizeErr(res.error);
                }}
              />
            </>
          );
        }}
      </ResourceView>
    </ScrollView>
  );
}
