import { useState } from "react";
import { RefreshControl, ScrollView, Text, TextInput, View } from "react-native";
import { NativeButton } from "../../components/NativeControls";
import { Fact, ResourceView } from "../../components/Content";
import {
  ActionChip,
  InlineBanner,
  RegisterHeader,
  SectionRule,
  SheetModal,
  StatusMarker,
  SurfaceCard,
} from "../../components/BoundRegister";
import { colors, styles } from "../../components/theme";
import { readFailure, type Repository } from "../../domain/repository";
import type { WorkspaceParityRepository } from "../../domain/workspace-parity";
import { useResource } from "../useResource";

export function DraftScreen({
  repository,
  parity,
  canWrite,
  matterId,
  draftId,
}: {
  repository: Repository;
  parity?: WorkspaceParityRepository;
  canWrite?: boolean;
  matterId: string;
  draftId: string;
}) {
  const [editOpen, setEditOpen] = useState(false);
  const [editBody, setEditBody] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const draft = useResource(`draft:${matterId}:${draftId}`, (signal) =>
    repository.draft(matterId, draftId, signal),
  );

  const runTransition = async (
    action: "submit" | "request-changes" | "approve" | "finalize",
    label: string,
  ) => {
    if (!parity || busy) return;
    setBusy(action);
    setFeedback(null);
    try {
      await parity.transitionDraft(matterId, draftId, action);
      setFeedback(`Draft ${label}.`);
      draft.reload();
    } catch (err) {
      setFeedback(readFailure(err).message);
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
        {(value) => (
          <>
            <RegisterHeader
              eyebrow="Draft Workspace"
              title={value.title}
              subtitle={
                value.current
                  ? `Revision ${value.current.revision}`
                  : "No revisions yet"
              }
            />
            <View style={styles.row}>
              <StatusMarker status={value.status} />
              {parity && canWrite && value.current ? (
                <ActionChip
                  label="Edit text"
                  icon="create-outline"
                  variant="outline"
                  disabled={Boolean(busy)}
                  onPress={() => {
                    setEditBody(value.current?.body ?? "");
                    setEditOpen(true);
                  }}
                />
              ) : null}
              {parity && canWrite ? (
                <ActionChip
                  label={busy === "generate" ? "Generating..." : "AI revision"}
                  icon="sparkles-outline"
                  variant="secondary"
                  disabled={Boolean(busy)}
                  onPress={async () => {
                    setBusy("generate");
                    setFeedback(null);
                    try {
                      await parity.generateDraftVersion(matterId, draftId);
                      setFeedback("Generated a new AI revision for lawyer review.");
                      draft.reload();
                    } catch (err) {
                      setFeedback(readFailure(err).message);
                    } finally {
                      setBusy(null);
                    }
                  }}
                />
              ) : null}
            </View>

            {feedback ? <InlineBanner tone="info" message={feedback} /> : null}

            <InlineBanner
              tone="accent"
              message="Draft output requires independent lawyer verification of facts, citations, and court formatting before filing."
            />

            {parity && canWrite ? (
              <View style={styles.row}>
                {["draft", "changes_requested"].includes(value.status) ? (
                  <ActionChip
                    label={busy === "submit" ? "Submitting..." : "Submit for review"}
                    icon="send-outline"
                    variant="primary"
                    disabled={Boolean(busy)}
                    onPress={() => runTransition("submit", "submitted for review")}
                  />
                ) : null}
                {value.status === "in_review" ? (
                  <>
                    <ActionChip
                      label={busy === "approve" ? "Approving..." : "Approve"}
                      icon="checkmark-outline"
                      variant="primary"
                      disabled={Boolean(busy)}
                      onPress={() => runTransition("approve", "approved")}
                    />
                    <ActionChip
                      label="Request changes"
                      variant="danger"
                      disabled={Boolean(busy)}
                      onPress={() =>
                        runTransition("request-changes", "returned for changes")
                      }
                    />
                  </>
                ) : null}
                {value.status === "approved" ? (
                  <ActionChip
                    label={busy === "finalize" ? "Finalizing..." : "Finalize draft"}
                    icon="lock-closed-outline"
                    variant="primary"
                    disabled={Boolean(busy)}
                    onPress={() => runTransition("finalize", "finalized")}
                  />
                ) : null}
              </View>
            ) : null}

            <SurfaceCard>
              <Fact
                label="Current version"
                value={
                  value.current
                    ? `Revision ${value.current.revision}`
                    : "No current version"
                }
                mono
              />
            </SurfaceCard>

            {value.current ? (
              <>
                <SurfaceCard accentColor={colors.brand}>
                  <Text selectable style={styles.body}>
                    {value.current.body}
                  </Text>
                </SurfaceCard>
                <SectionRule
                  title="Citations"
                  count={value.current.citations.length}
                  icon="library-outline"
                />
                {value.current.citations.length ? (
                  <SurfaceCard accentColor={colors.accent}>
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
                  {value.current.verified_citation_count} server-marked verified
                  citations. This is not certification of legal accuracy.
                </Text>
              </>
            ) : null}

            <NativeButton
              label="Reload current version"
              onPress={draft.reload}
              secondary
            />

            <SheetModal
              visible={editOpen}
              title="Edit draft revision"
              subtitle="Saves a manual revision to this draft."
              onClose={() => setEditOpen(false)}
            >
              <TextInput
                value={editBody}
                onChangeText={setEditBody}
                multiline
                style={[styles.field, { minHeight: 240, textAlignVertical: "top" }]}
              />
              <ActionChip
                label={busy === "save" ? "Saving..." : "Save manual revision"}
                icon="checkmark-outline"
                variant="primary"
                fullWidth
                disabled={Boolean(busy) || !editBody.trim()}
                onPress={async () => {
                  if (!parity) return;
                  setBusy("save");
                  try {
                    await parity.updateDraftBody(matterId, draftId, editBody);
                    setEditOpen(false);
                    setFeedback("Manual draft revision saved.");
                    draft.reload();
                  } catch (err) {
                    setFeedback(readFailure(err).message);
                  } finally {
                    setBusy(null);
                  }
                }}
              />
            </SheetModal>
          </>
        )}
      </ResourceView>
    </ScrollView>
  );
}
