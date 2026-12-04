"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  Edit3,
  FolderArchive,
  Lock,
  Loader2,
  RefreshCcw,
  Save,
  Send,
  ShieldCheck,
  Undo2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { DraftCompareView } from "@/components/drafting/DraftCompareView";
import { FilingChecklistCard } from "@/components/drafting/FilingChecklistCard";
import { DraftPdfPreview, downloadDraftPdf, useDraftPdfArtifact } from "@/components/drafting/DraftPdfPreview";
import { DraftFindings, parseDraftSummary } from "@/components/app/DraftFindings";
import { Button } from "@/components/ui/Button";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { apiErrorMessage, isApiErrorShape } from "@/lib/api/config";
import {
  approveDraft,
  draftDocxUrl,
  draftFilingBundleUrl,
  draftPdfUrl,
  fetchDraft,
  finalizeDraft,
  generateDraftVersion,
  listCourtFormatProfiles,
  requestDraftChanges,
  saveDraftEdits,
  submitDraft,
  type CourtFormatProfile,
} from "@/lib/api/endpoints";
import type { Draft, DraftStatus } from "@/lib/api/schemas";
import { useCapability } from "@/lib/capabilities";
import { codeLabel, DRAFT_TYPE_LABELS } from "@/lib/display-labels";

const ACTION_LABEL: Record<string, string> = {
  edit: "Edited",
  submit: "Submitted for review",
  request_changes: "Requested changes",
  approve: "Approved",
  finalize: "Finalized",
};

export default function MatterDraftDetailPage() {
  const params = useParams<{ id: string; draftId: string }>();
  const matterId = params.id;
  const draftId = params.draftId;
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ["matters", matterId, "drafts", draftId],
    queryFn: () => fetchDraft({ matterId, draftId }),
  });

  const refreshCaches = async () => {
    await queryClient.invalidateQueries({
      queryKey: ["matters", matterId, "drafts"],
    });
    await query.refetch();
  };

  const makeError = (fallback: string) => (err: unknown) => {
    toast.error(apiErrorMessage(err, fallback));
  };
  const makeSuccess = (label: string) => async () => {
    await refreshCaches();
    toast.success(label);
  };

  const generate = useMutation({
    mutationFn: (focusNote: string | undefined) =>
      generateDraftVersion({ matterId, draftId, focusNote }),
    onSuccess: makeSuccess("New version drafted"),
    onError: makeError("Could not generate a new version."),
  });
  const submit = useMutation({
    mutationFn: () => submitDraft(matterId, draftId),
    onSuccess: makeSuccess("Submitted for review"),
    onError: makeError("Could not submit draft."),
  });
  const requestChanges = useMutation({
    mutationFn: () => requestDraftChanges(matterId, draftId),
    onSuccess: makeSuccess("Changes requested"),
    onError: makeError("Could not request changes."),
  });
  const approve = useMutation({
    mutationFn: () => approveDraft(matterId, draftId),
    onSuccess: makeSuccess("Draft approved"),
    onError: async (err) => {
      // RFC 7807 `type` lets us render a precise recovery message for
      // the fail-closed approve gate.
      if (isApiErrorShape(err) && err.problemType === "verified_citations_required") {
        toast.error(
          "Approval requires a verified citation in the current revision. Review the matter context and regenerate before submitting the new revision.",
        );
      } else {
        makeError("Could not approve the draft.")(err);
      }
      // Another reviewer may have replaced the displayed revision.
      await query.refetch();
    },
  });
  const finalize = useMutation({
    mutationFn: () => finalizeDraft(matterId, draftId),
    onSuccess: makeSuccess("Draft finalized"),
    onError: makeError("Could not finalize draft."),
  });
  const saveEdit = useMutation({
    mutationFn: (body: string) => saveDraftEdits({ matterId, draftId, body }),
    onSuccess: makeSuccess("Draft edits saved as a new revision"),
    onError: makeError("Could not save draft edits."),
  });

  return (
    <div className="flex flex-col gap-5">
      <Link
        href={`/app/matters/${matterId}/drafts`}
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--color-mute)] hover:text-[var(--color-ink)]"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Back to drafts
      </Link>

      {query.isPending ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-8 w-72" />
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-96 w-full" />
        </div>
      ) : query.isError ? (
        <QueryErrorState
          title="Could not load this draft"
          error={query.error}
          onRetry={query.refetch}
        />
      ) : query.data ? (
        <DraftBody
          draft={query.data}
          matterId={matterId}
          onGenerate={(focusNote) => generate.mutate(focusNote)}
          onSubmit={() => submit.mutate()}
          onRequestChanges={() => requestChanges.mutate()}
          onApprove={() => approve.mutate()}
          onFinalize={() => finalize.mutate()}
          onSaveEdit={(body) => saveEdit.mutateAsync(body)}
          generating={generate.isPending}
          savingEdit={saveEdit.isPending}
          transitioning={
            generate.isPending ||
            submit.isPending ||
            requestChanges.isPending ||
            approve.isPending ||
            finalize.isPending ||
            saveEdit.isPending
          }
        />
      ) : null}
    </div>
  );
}

function CourtProfileSelector({
  profiles,
  selectedProfile,
  value,
  loading,
  onChange,
}: {
  profiles: CourtFormatProfile[];
  selectedProfile: CourtFormatProfile | undefined;
  value: string;
  loading: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex w-full min-w-0 flex-col gap-1 sm:w-56">
      <label
        htmlFor="court-profile-select"
        className="text-xs font-medium text-[var(--color-mute)]"
      >
        Court profile
      </label>
      <select
        id="court-profile-select"
        className="w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-2 py-1.5 text-sm text-[var(--color-ink)]"
        value={value}
        disabled={loading}
        onChange={(event) => onChange(event.target.value)}
        data-testid="court-profile-select"
      >
        <option value="">Auto</option>
        {profiles.map((profile) => (
          <option key={profile.key} value={profile.key}>
            {profile.display_name}
          </option>
        ))}
      </select>
      {selectedProfile ? (
        <p
          className="text-xs text-[var(--color-mute)]"
          data-testid="court-profile-details"
        >
          {CATEGORY_LABEL[selectedProfile.category] ?? selectedProfile.category}
          {" · "}
          {selectedProfile.body_font_size_pt}pt
          {" · "}
          {selectedProfile.page_number_position} page numbers
        </p>
      ) : null}
    </div>
  );
}

const CATEGORY_LABEL: Record<string, string> = {
  district_court: "District Court",
  high_court: "High Court",
  supreme_court: "Supreme Court",
  tribunal: "Tribunal",
  generic: "Generic",
};

function DraftBody({
  draft,
  matterId,
  onGenerate,
  onSubmit,
  onRequestChanges,
  onApprove,
  onFinalize,
  onSaveEdit,
  generating,
  savingEdit,
  transitioning,
}: {
  draft: Draft;
  matterId: string;
  onGenerate: (focusNote?: string) => void;
  onSubmit: () => void;
  onRequestChanges: () => void;
  onApprove: () => void;
  onFinalize: () => void;
  onSaveEdit: (body: string) => Promise<Draft>;
  generating: boolean;
  savingEdit: boolean;
  transitioning: boolean;
}) {
  const currentVersion = draft.versions.find(
    (v) => v.id === draft.current_version_id,
  );
  const canEditDraft = useCapability("drafts:edit");
  const canGenerateDraft = useCapability("drafts:generate");
  const canReviewDraft = useCapability("drafts:review");
  const canFinalizeDraft = useCapability("drafts:finalize");
  const [editing, setEditing] = useState(false);
  const [editBody, setEditBody] = useState(currentVersion?.body ?? "");
  const [focusNote, setFocusNote] = useState("");
  const [bodyView, setBodyView] = useState<"text" | "pdf">("text");
  const pdfIdentity = JSON.stringify([currentVersion?.id, draft.status, draft.review_required, draft.title]);
  const [pdfRequestedIdentity, setPdfRequestedIdentity] = useState<string | null>(null);
  const pdfCompletionEpoch = useRef(0);
  const selectBodyView = (view: "text" | "pdf") => {
    pdfCompletionEpoch.current++;
    setBodyView(view);
    setPdfRequestedIdentity(view === "pdf" ? pdfIdentity : null);
  };
  useEffect(() => {
    setEditBody(currentVersion?.body ?? "");
    setEditing(false);
    setFocusNote("");
  }, [currentVersion?.id, currentVersion?.body]);
  useEffect(() => {
    pdfCompletionEpoch.current++;
    setBodyView("text");
    setPdfRequestedIdentity(null);
  }, [pdfIdentity, currentVersion?.body]);
  useEffect(() => () => { pdfCompletionEpoch.current++; }, []);

  const status: DraftStatus = draft.status;
  const isLocked = status === "finalized" || status === "filed" || status === "served";
  const canRegenerate = canGenerateDraft && !isLocked;
  const canEdit = canEditDraft && !!currentVersion && !isLocked;
  const canSubmit =
    canReviewDraft && (status === "draft" || status === "changes_requested");
  const canRequestChanges = canReviewDraft && status === "in_review";
  const canApprove = canReviewDraft && status === "in_review";
  const canFinalize = canFinalizeDraft && status === "approved";
  const canExport = !!currentVersion;
  const isConveyancingDeed = draft.template_type === "conveyancing_deed";
  const presentationReference = currentVersion?.template_manifest?.presentation_reference;
  const hasNonCourtReference = typeof presentationReference === "object"
    && presentationReference !== null
    && "family" in presentationReference
    && typeof presentationReference.family === "string"
    && ["notice", "correspondence_reply", "deed"].includes(presentationReference.family);
  const isNewNonCourtType = isConveyancingDeed
    || draft.template_type === "government_suit_notice"
    || draft.template_type === "legal_notice_reply";
  const isNonCourtDocument = hasNonCourtReference || (!currentVersion && isNewNonCourtType);
  const [courtProfileKey, setCourtProfileKey] = useState("");
  const profilesQuery = useQuery({
    queryKey: ["drafting", "court-profiles"],
    queryFn: listCourtFormatProfiles,
    enabled: canExport && !isNonCourtDocument,
  });
  const exportCourtProfile = isNonCourtDocument ? "generic" : courtProfileKey || undefined;
  const selectedProfile = profilesQuery.data?.find(
    (profile) => profile.key === courtProfileKey,
  );
  const pdfSource = currentVersion && !editing && bodyView === "pdf" && pdfRequestedIdentity === pdfIdentity
    ? (() => {
        const url = new URL(draftPdfUrl(matterId, draft.id, exportCourtProfile));
        url.searchParams.set("version_id", currentVersion.id);
        return url.toString();
      })()
    : null;
  const pdfArtifact = useDraftPdfArtifact(pdfSource, `${draft.status}:${draft.review_required}:${draft.title}`);
  const currentPdfSource = useRef(pdfSource);
  currentPdfSource.current = pdfSource;

  const verifiedCount = currentVersion?.verified_citation_count ?? 0;

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-semibold text-[var(--color-ink)]">
            {draft.title}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--color-mute)]">
            <span className="capitalize">{isConveyancingDeed ? "Conveyancing deed" : codeLabel(draft.draft_type, DRAFT_TYPE_LABELS)}</span>
            <span>·</span>
            <span data-testid="draft-current-revision">
              {currentVersion
                ? `Revision ${currentVersion.revision}`
                : "No version generated yet"}
            </span>
            <span>·</span>
            <StatusBadge status={status} />
            {draft.review_required ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--color-warning-500)]/40 bg-[var(--color-warning-500)]/10 px-2 py-0.5 text-[var(--color-ink)]">
                <ShieldCheck className="h-3 w-3" aria-hidden /> Review required
              </span>
            ) : null}
          </div>
        </div>
        <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">
          <Button
            variant="outline"
            onClick={() => onGenerate(focusNote.trim() || undefined)}
            disabled={!canRegenerate || generating || transitioning || editing}
            data-testid="draft-generate"
          >
            {generating ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Generating…
              </>
            ) : (
              <>
                <RefreshCcw className="h-4 w-4" aria-hidden />
                {currentVersion ? "Regenerate" : "Generate"}
              </>
            )}
          </Button>
          {canSubmit ? (
            <Button
              onClick={onSubmit}
              disabled={transitioning || !currentVersion || editing}
              data-testid="draft-submit"
            >
              <Send className="h-4 w-4" aria-hidden /> Submit for review
            </Button>
          ) : null}
          {canRequestChanges ? (
            <Button
              variant="outline"
              onClick={onRequestChanges}
              disabled={transitioning || editing}
              data-testid="draft-request-changes"
            >
              <Undo2 className="h-4 w-4" aria-hidden /> Request changes
            </Button>
          ) : null}
          {canApprove ? (
            <Button
              onClick={onApprove}
              disabled={transitioning || !currentVersion || verifiedCount <= 0 || generating || editing}
              aria-describedby={verifiedCount <= 0 ? "draft-citation-status" : undefined}
              data-testid="draft-approve"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden /> Approve
            </Button>
          ) : null}
          {canFinalize ? (
            <Button
              onClick={onFinalize}
              disabled={transitioning || editing}
              data-testid="draft-finalize"
            >
              <Lock className="h-4 w-4" aria-hidden /> Finalize
            </Button>
          ) : null}
          {canEdit ? (
            <Button
              variant="outline"
              onClick={() => {
                selectBodyView("text");
                setEditing((value) => !value);
              }}
              disabled={transitioning}
              data-testid="draft-edit-toggle"
            >
              {editing ? (
                <>
                  <X className="h-4 w-4" aria-hidden /> Cancel edit
                </>
              ) : (
                <>
                  <Edit3 className="h-4 w-4" aria-hidden /> Edit
                </>
              )}
            </Button>
          ) : null}
          {canExport ? (
            <>
              {!isNonCourtDocument ? <CourtProfileSelector
                profiles={profilesQuery.data ?? []}
                selectedProfile={selectedProfile}
                value={courtProfileKey}
                loading={profilesQuery.isLoading}
                onChange={(value) => { pdfCompletionEpoch.current++; setCourtProfileKey(value); }}
              /> : null}
              <Button
                variant="outline"
                href={draftDocxUrl(matterId, draft.id)}
                data-testid="draft-download-docx"
              >
                <Download className="h-4 w-4" aria-hidden /> Download DOCX
              </Button>
              <Button
                variant="outline"
                disabled={!pdfArtifact.url || editing || pdfArtifact.validating}
                onClick={async () => {
                  const epoch = pdfCompletionEpoch.current, source = pdfSource;
                  const url = await pdfArtifact.revalidate();
                  if (!source || epoch !== pdfCompletionEpoch.current || source !== currentPdfSource.current) return;
                  if (url && currentVersion) downloadDraftPdf(url, draft.title, currentVersion.revision);
                }}
                data-testid="draft-download-pdf"
              >
                <Download className="h-4 w-4" aria-hidden /> Download PDF
              </Button>
              {!isNonCourtDocument ? (
                <Button
                  variant="outline"
                  href={draftFilingBundleUrl(matterId, draft.id, {
                    courtProfile: exportCourtProfile,
                  })}
                  data-testid="draft-download-filing-bundle"
                >
                  <FolderArchive className="h-4 w-4" aria-hidden /> Filing bundle
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
      </header>

      {(() => {
        const parsed = parseDraftSummary(currentVersion?.summary);
        if (!parsed.findings.length && !parsed.prose) return null;
        return (
          <Card data-testid="draft-review-findings">
            <CardHeader>
              <CardTitle as="h2">Review notes</CardTitle>
              <CardDescription>
                {parsed.findings.length > 0
                  ? "Validator findings the reviewing partner must resolve before approval."
                  : "Model-generated summary of this version."}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {parsed.prose ? (
                <p className="text-sm leading-relaxed text-[var(--color-ink-2)]">
                  {parsed.prose}
                </p>
              ) : null}
              <DraftFindings findings={parsed.findings} />
            </CardContent>
          </Card>
        );
      })()}

      {/* One bounded column below lg: an implicit grid track grows to its
          widest item and pushed Save revision off a phone screen. */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle as="h2">Draft body</CardTitle>
            <CardDescription>
              {currentVersion
                ? `Generated ${new Date(currentVersion.created_at).toLocaleString()}`
                : "No version yet — generate one to populate the editor."}
            </CardDescription>
            {currentVersion && !editing ? <div role="tablist" aria-label="Draft view" className="flex flex-wrap gap-2"
              onKeyDown={(event) => {
                if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
                event.preventDefault();
                const next = event.key === "Home" ? "text" : event.key === "End" ? "pdf" : bodyView === "text" ? "pdf" : "text";
                selectBodyView(next);
                document.getElementById(`draft-${next}-tab`)?.focus();
              }}>
              <button type="button" role="tab" id="draft-text-tab" aria-controls="draft-text-panel"
                aria-selected={bodyView === "text"} tabIndex={bodyView === "text" ? 0 : -1} className="px-3 py-2 text-sm underline-offset-4 aria-selected:underline"
                onClick={() => selectBodyView("text")}>Draft text</button>
              <button type="button" role="tab" id="draft-pdf-tab" aria-controls="draft-pdf-panel"
                aria-selected={bodyView === "pdf"} tabIndex={bodyView === "pdf" ? 0 : -1} className="px-3 py-2 text-sm underline-offset-4 aria-selected:underline"
                onClick={() => selectBodyView("pdf")}>PDF preview</button>
            </div> : null}
          </CardHeader>
          <CardContent>
            {currentVersion ? (
              editing ? (
                <form
                  className="flex flex-col gap-3"
                  onSubmit={async (event) => {
                    event.preventDefault();
                    await onSaveEdit(editBody);
                    setEditing(false);
                  }}
                >
                  <textarea
                    value={editBody}
                    onChange={(event) => setEditBody(event.target.value)}
                    className="min-h-[460px] w-full resize-y rounded-md border border-[var(--color-line)] bg-white px-3 py-2 font-sans text-sm leading-relaxed text-[var(--color-ink)] shadow-inner outline-none focus:border-[var(--color-brand-500)] focus:ring-2 focus:ring-[var(--color-brand-100)]"
                    data-testid="draft-body-editor"
                    aria-label="Draft body editor"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-[var(--color-mute)]">
                      Saving creates a new revision and requires review again.
                    </p>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => {
                          setEditBody(currentVersion.body);
                          setEditing(false);
                        }}
                        disabled={savingEdit}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="submit"
                        disabled={
                          savingEdit ||
                          editBody.trim().length === 0 ||
                          editBody === currentVersion.body
                        }
                        data-testid="draft-save-edit"
                      >
                        {savingEdit ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                            Saving...
                          </>
                        ) : (
                          <>
                            <Save className="h-4 w-4" aria-hidden />
                            Save revision
                          </>
                        )}
                      </Button>
                    </div>
                  </div>
                </form>
              ) : bodyView === "pdf" ? (
                <div id="draft-pdf-panel" role="tabpanel" aria-labelledby="draft-pdf-tab" className="min-w-0">
                  <p className="mb-3 text-xs text-[var(--color-mute)]">{isNonCourtDocument
                    ? "Lawyer review is required before signing, registration or service."
                    : "Court-profile rules are unverified for filing. Lawyer review is required."}</p>
                  <DraftPdfPreview url={pdfArtifact.url} file={pdfArtifact.file} error={pdfArtifact.error} retry={pdfArtifact.retry} />
                </div>
              ) : (
                <div id="draft-text-panel" role="tabpanel" aria-labelledby="draft-text-tab"><pre
                  className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-[var(--color-ink-2)]"
                  data-testid="draft-body-readonly"
                >
                  {currentVersion.body}
                </pre></div>
              )
            ) : (
              <p className="text-sm text-[var(--color-mute)]">
                Click <em>Generate</em> to draft the first version using the
                matter context + retrieved authorities.
              </p>
            )}
          </CardContent>
        </Card>

        <div className="flex flex-col gap-5">
          <Card>
            <CardHeader>
              <CardTitle as="h2">Citations</CardTitle>
              <CardDescription>
                {verifiedCount > 0
                  ? `${verifiedCount} verified citation${verifiedCount === 1 ? "" : "s"}.`
                  : "No verified citations in the current revision."}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex min-w-0 flex-col gap-3">
              {currentVersion && verifiedCount <= 0 ? (
                <p
                  id="draft-citation-status"
                  role="status"
                  data-testid="draft-citation-status"
                  className="text-sm text-[var(--color-ink)]"
                >
                  Revision {currentVersion.revision} has no verified citations. Approval is unavailable.
                </p>
              ) : null}
              {currentVersion && currentVersion.citations.length > 0 ? (
                <ul className="flex flex-col gap-1.5 text-sm tabular">
                  {currentVersion.citations.map((c) => (
                    <li
                      key={c}
                      className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-2.5 py-1.5 font-mono text-xs"
                    >
                      {c}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-[var(--color-mute)]">
                  No catalogue-verified authorities are recorded for this revision.
                </p>
              )}
              <p className="text-xs text-[var(--color-mute)]">
                Citation verification confirms catalogue records, not the correctness of legal propositions.
              </p>
              {canRegenerate ? (
                <div className="flex min-w-0 flex-col gap-2">
                  <Link
                    href={`/app/matters/${matterId}`}
                    className="inline-flex min-h-9 w-fit items-center text-sm font-medium underline underline-offset-4"
                  >
                    Matter context
                  </Link>
                  <label htmlFor="draft-regeneration-focus" className="text-sm font-medium">
                    Regeneration focus
                  </label>
                  <textarea
                    id="draft-regeneration-focus"
                    value={focusNote}
                    onChange={(event) => setFocusNote(event.target.value)}
                    maxLength={4000}
                    disabled={generating || transitioning}
                    rows={3}
                    className="w-full min-w-0 resize-y rounded-md border border-[var(--color-line)] bg-white px-3 py-2 text-sm text-[var(--color-ink)]"
                  />
                </div>
              ) : null}
            </CardContent>
          </Card>

          <DraftCompareView
            matterId={matterId}
            draftId={draft.id}
            revisions={draft.versions.map((v) => v.revision)}
          />

          {!isNonCourtDocument ? <FilingChecklistCard
            matterId={matterId}
            draftId={draft.id}
            courtProfile={exportCourtProfile}
          /> : null}

          <Card>
            <CardHeader>
              <CardTitle as="h2">Review history</CardTitle>
              <CardDescription>
                Every transition is audited.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {draft.reviews.length === 0 ? (
                <p className="text-sm text-[var(--color-mute)]">
                  No review actions yet.
                </p>
              ) : (
                <ol className="flex flex-col gap-2 text-sm">
                  {draft.reviews.map((r) => (
                    <li
                      key={r.id}
                      className="rounded-md border border-[var(--color-line-2)] bg-[var(--color-bg)] px-2.5 py-1.5"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-[var(--color-ink)]">
                          {ACTION_LABEL[r.action] ?? codeLabel(r.action)}
                        </span>
                        <span className="tabular text-[var(--color-mute)]">
                          {new Date(r.created_at).toLocaleString(undefined, {
                            day: "2-digit",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                      {r.notes ? (
                        <p className="mt-1 text-xs text-[var(--color-mute)]">
                          {r.notes}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
