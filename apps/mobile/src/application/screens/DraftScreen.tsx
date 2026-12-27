import { useState } from "react";
import { RefreshControl, ScrollView, Text, TextInput, View } from "react-native";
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
  const canApproveDraft = hasCap(capabilities, "drafts:review", Boolean(canWrite));
  const canFinalizeDraft = hasCap(capabilities, "drafts:finalize", Boolean(canWrite));

  const [editOpen, setEditOpen] = useState(Boolean(initialEditBody));
  const [editBody, setEditBodyState] = useState(initialEditBody);
  const setEditBody = (next: string) => {
    setEditBodyState(next);
    onEditBodyChange?.(next);
  };
  const [editErr, setEditErr] = useState<string | null>(null);
  const [changesOpen, setChangesOpen] = useState(false);
  const [changeNotes, setChangeNotes] = useState("");
  const [changeErr, setChangeErr] = useState<string | null>(null);
  const [confirmApproveZero, setConfirmApproveZero] = useState(false);
  const [confirmFinalize, setConfirmFinalize] = useState(false);

  const [busy, setBusy] = useState<string | null>(null);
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
    if (!parity || busy || draftJob.isActive || draftJob.submitting) return;
    setFeedback(null);
    if (asyncJobs) {
      await draftJob.start((r) => r.enqueueDraftGenerate(matterId, draftId));
      return;
    }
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
      setBusy(null);
    }
  };

  const runTransition = async (
    action: "submit" | "request-changes" | "approve" | "finalize",
    label: string,
    notes?: string,
  ): Promise<boolean> => {
    if (!parity || busy) return false;
    setBusy(action);
    setFeedback(null);
    try {
      await parity.transitionDraft(matterId, draftId, action, notes);
      const msg = `Draft ${label}.`;
      setFeedback({ tone: "success", text: msg });
      toast.show(msg, "success");
      draft.reload();
      return true;
    } catch (err) {
      setFeedback({ tone: "danger", text: mutationFailureMessage(err) });
      return false;
    } finally {
      setBusy(null);
    }
  };

  return (
    <ScrollView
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
                      setEditBody(value.current?.body ?? "");
                      setEditErr(null);
                      setEditOpen(true);
                    }}
                  />
                ) : null}
                {parity && canEditDraft && !isLocked ? (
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
                        label={busy === "approve" ? "Approving..." : "Approve"}
                        icon="checkmark-outline"
                        variant="primary"
                        disabled={Boolean(busy)}
                        onPress={() => {
                          if (verifiedCount === 0) {
                            setConfirmApproveZero(true);
                          } else {
                            void runTransition("approve", "approved");
                          }
                        }}
                      />
                      <ActionChip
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
                      label={busy === "finalize" ? "Finalizing..." : "Finalize draft"}
                      icon="lock-closed-outline"
                      variant="primary"
                      disabled={Boolean(busy)}
                      onPress={() => setConfirmFinalize(true)}
                    />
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
                onClose={() => {
                  if (busy !== "save") {
                    setEditOpen(false);
                    onEditBodyChange?.("");
                  }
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
                    if (!parity) return;
                    const bodyErr = meaningfulTextError(editBody, "Draft content", 3, true);
                    if (bodyErr) {
                      setEditErr(bodyErr);
                      return;
                    }
                    setBusy("save");
                    setEditErr(null);
                    try {
                      await parity.updateDraftBody(matterId, draftId, editBody);
                      setEditOpen(false);
                      onEditBodyChange?.("");
                      const msg = "Manual draft revision saved.";
                      setFeedback({ tone: "success", text: msg });
                      toast.show(msg, "success");
                      draft.reload();
                    } catch (err) {
                      setEditErr(mutationFailureMessage(err));
                    } finally {
                      setBusy(null);
                    }
                  }}
                />
              </SheetModal>

              <SheetModal
                visible={changesOpen}
                title="Request changes"
                subtitle="Explain what needs revision before this draft returns for review."
                onClose={() => {
                  if (busy !== "request-changes") setChangesOpen(false);
                }}
              >
                <FocusedInput
                  label="Review comments *"
                  value={changeNotes}
                  onChangeText={setChangeNotes}
                  placeholder="Specify missing facts, citation corrections, or arguments to revise..."
                  multiline
                  numberOfLines={4}
                />
                {changeErr ? (
                  <InlineBanner tone="danger" message={changeErr} />
                ) : null}
                <ActionChip
                  label={busy === "request-changes" ? "Returning..." : "Send back for changes"}
                  variant="danger"
                  fullWidth
                  disabled={Boolean(busy) || changeNotes.trim().length < 3}
                  onPress={async () => {
                    setChangeErr(null);
                    const ok = await runTransition(
                      "request-changes",
                      "returned for changes",
                      changeNotes.trim(),
                    );
                    if (ok) {
                      setChangesOpen(false);
                      setChangeNotes("");
                    } else {
                      setChangeErr("Could not return this draft for changes.");
                    }
                  }}
                />
              </SheetModal>

              <ConfirmSheet
                visible={confirmApproveZero}
                title="Approve draft with 0 verified citations?"
                message="No citations on this revision are server-verified. Confirm that you have independently checked every authority and fact before approving."
                confirmLabel="Approve anyway"
                busy={busy === "approve"}
                onCancel={() => setConfirmApproveZero(false)}
                onConfirm={async () => {
                  const ok = await runTransition("approve", "approved");
                  if (ok) setConfirmApproveZero(false);
                }}
              />

              <ConfirmSheet
                visible={confirmFinalize}
                title="Finalize this draft?"
                message="Finalizing locks the draft against further text edits or AI regeneration. Confirm it is ready for filing or service."
                confirmLabel="Finalize draft"
                busy={busy === "finalize"}
                onCancel={() => setConfirmFinalize(false)}
                onConfirm={async () => {
                  const ok = await runTransition("finalize", "finalized");
                  if (ok) setConfirmFinalize(false);
                }}
              />
            </>
          );
        }}
      </ResourceView>
    </ScrollView>
  );
}
