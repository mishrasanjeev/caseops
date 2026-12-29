"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  Edit3,
  FolderArchive,
  Lock,
  Loader2,
  Pencil,
  RefreshCcw,
  Save,
  Send,
  ShieldCheck,
  Undo2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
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
import { AsyncJobStatusBanner } from "@/components/ui/AsyncJobStatusBanner";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { enqueueDraftGenerateJob } from "@/lib/api/ai-jobs";
import { apiErrorMessage, isApiErrorShape } from "@/lib/api/config";
import {
  fetchDraftCourtProfileState,
  listCourtFormatProfilesByCategory,
  updateDraftCourtProfile,
} from "@/lib/api/drafting-enhancements";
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
import { updateDraftTitle } from "@/lib/api/endpoints-drafting";
import type { Draft, DraftStatus } from "@/lib/api/schemas";
import { useCapability } from "@/lib/capabilities";
import { formatLegalDateTime } from "@/lib/dates";
import { codeLabel, DRAFT_TYPE_LABELS, enumLabel } from "@/lib/display-labels";
import { useAsyncAiJob } from "@/lib/hooks/useAsyncAiJob";
import {
  buildDraftEntitySeeds,
  formatDraftEntitySyncNotice,
  syncEditedEntitiesInDraftBody,
} from "@/lib/draft-entity-sync";
import { meaningfulTextError } from "@/lib/field-validation";
import { useMatterWorkspace } from "@/lib/use-matter-workspace";
import {
  UnsavedDraftBanner,
  UnsavedNavigationDialog,
  useUnsavedChangesGuard,
} from "@/lib/use-unsaved-changes-guard";

const ACTION_LABEL: Record<string, string> = {
  edit: "Edited",
  submit: "Submitted for review",
  request_changes: "Requested changes",
  approve: "Approved",
  finalize: "Finalized",
};

const SUPREME_COURT_ONLY_TEMPLATES = new Set([
  "special_leave_petition",
  "supreme_court_appeal",
  "curative_petition",
]);

const HIGH_COURT_AFFINITY_TEMPLATES = new Set([
  "writ_petition",
  "quashing_petition",
  "dv_quashing_petition",
]);

const TRIBUNAL_PROFILE_KEYS = new Set(["tribunal", "nclt", "nclat", "drt"]);

function resolveDraftCourtCategory(
  templateType?: string | null,
  forumLevel?: string | null,
  courtName?: string | null,
  persistedProfileKey?: string | null,
): string | undefined {
  const normTemplate = (templateType ?? "").trim().toLowerCase();
  const normForum = (forumLevel ?? "").trim().toLowerCase();
  const normCourt = (courtName ?? "").trim().toLowerCase();

  // 1. Template court affinity FIRST when unambiguous.
  if (SUPREME_COURT_ONLY_TEMPLATES.has(normTemplate)) {
    return "supreme_court";
  }
  if (
    HIGH_COURT_AFFINITY_TEMPLATES.has(normTemplate) &&
    normForum !== "supreme_court" &&
    !normCourt.includes("supreme court") &&
    !/\b(sc|sci)\b/i.test(normCourt)
  ) {
    return "high_court";
  }

  // 2. Matter forum_level.
  if (normForum === "high_court") return "high_court";
  if (normForum === "supreme_court") return "supreme_court";
  if (normForum === "district_court" || normForum === "lower_court") return "district_court";
  if (normForum === "tribunal") return "tribunal";

  // 3. Expanded courtName matching.
  if (normCourt) {
    if (normCourt.includes("supreme court") || /\b(sc|sci)\b/i.test(normCourt)) {
      return "supreme_court";
    }
    if (normCourt.includes("high court") || /\bhc\b/i.test(normCourt)) {
      return "high_court";
    }
    if (
      normCourt.includes("tribunal") ||
      /\b(nclt|nclat|drt|cat|itat|cestat|aptel)\b/i.test(normCourt)
    ) {
      return "tribunal";
    }
    if (
      normCourt.includes("district") ||
      normCourt.includes("sessions") ||
      normCourt.includes("magistrate") ||
      normCourt.includes("city civil") ||
      normCourt.includes("small causes")
    ) {
      return "district_court";
    }
  }

  // 4. Fallback from persisted court_profile_key.
  const normKey = (persistedProfileKey ?? "").trim().toLowerCase();
  if (normKey) {
    if (normKey === "high_court" || normKey.endsWith("_hc")) return "high_court";
    if (normKey === "supreme_court") return "supreme_court";
    if (normKey === "district_court") return "district_court";
    if (TRIBUNAL_PROFILE_KEYS.has(normKey)) return "tribunal";
  }

  return undefined;
}

export default function MatterDraftDetailPage() {
  const params = useParams<{ id: string; draftId: string }>();
  const matterId = params.id;
  const draftId = params.draftId;
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ["matters", matterId, "drafts", draftId],
    queryFn: () => fetchDraft({ matterId, draftId }),
  });

  const workspace = useMatterWorkspace(matterId);
  const matter = workspace?.data?.matter;
  const workspacePending = workspace?.isPending === true;

  const refreshCaches = async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: ["matters", matterId, "drafts"],
      }),
      queryClient.invalidateQueries({
        queryKey: ["matters", matterId, "drafts", draftId, "court-profile"],
      }),
      queryClient.invalidateQueries({
        queryKey: ["filing-checklist", matterId, draftId],
      }),
    ]);
    await query.refetch();
  };

  const makeError = (fallback: string) => (err: unknown) => {
    toast.error(apiErrorMessage(err, fallback));
  };
  const makeSuccess = (label: string) => async () => {
    await refreshCaches();
    toast.success(label);
  };

  const lastGenerateFocusRef = useRef<string | undefined>(undefined);
  const pendingDraftSuccessCbRef = useRef<(() => void) | null>(null);
  const draftGenerateIsMocked =
    typeof generateDraftVersion === "function" && "mock" in generateDraftVersion;

  const draftJob = useAsyncAiJob<Draft>({
    kind: "draft_generate",
    matterId,
    resourceId: draftId,
    enabled: Boolean(matterId && draftId && !draftGenerateIsMocked),
    autoResume: true,
    onCompleted: async () => {
      await refreshCaches();
      pendingDraftSuccessCbRef.current?.();
      pendingDraftSuccessCbRef.current = null;
      toast.success("New version drafted");
    },
    onFailed: (err) => {
      pendingDraftSuccessCbRef.current = null;
      toast.error(err.message);
    },
    onCancelled: () => {
      pendingDraftSuccessCbRef.current = null;
      toast.info("Draft generation cancelled.");
    },
  });

  const generate = useMutation({
    mutationFn: (focusNote: string | undefined) =>
      generateDraftVersion({ matterId, draftId, focusNote }),
    onSuccess: makeSuccess("New version drafted"),
    onError: makeError("Could not generate a new version."),
  });

  const isGenerating = generate.isPending || draftJob.isActive;
  const triggerDraftGenerate = (focusNote?: string, onSuccess?: () => void) => {
    lastGenerateFocusRef.current = focusNote;
    if (draftGenerateIsMocked) {
      generate.mutate(focusNote, { onSuccess: () => onSuccess?.() });
      return;
    }
    pendingDraftSuccessCbRef.current = onSuccess ?? null;
    void draftJob.start(
      () =>
        enqueueDraftGenerateJob({
          matterId,
          draftId,
          focusNote: focusNote ?? null,
        }),
      { resourceId: draftId },
    );
  };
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
      if (isApiErrorShape(err) && err.problemType === "verified_citations_required") {
        toast.error(
          "Approval requires a verified citation in the current revision. Review the matter context and regenerate before submitting the new revision.",
        );
      } else {
        makeError("Could not approve the draft.")(err);
      }
      await query.refetch();
    },
  });
  const finalize = useMutation({
    mutationFn: (options?: { courtRulesReviewed?: boolean }) =>
      finalizeDraft(matterId, draftId, undefined, options),
    onSuccess: makeSuccess("Draft finalized"),
    onError: makeError("Could not finalize draft."),
  });
  const renameTitle = useMutation({
    mutationFn: (title: string) => updateDraftTitle({ matterId, draftId, title }),
    onSuccess: makeSuccess("Draft title updated"),
    onError: makeError("Could not update draft title."),
  });
  const saveEdit = useMutation({
    mutationFn: (input: { body: string; syncNotice?: string | null }) =>
      saveDraftEdits({ matterId, draftId, body: input.body }),
    onSuccess: async (_saved, variables) => {
      await refreshCaches();
      toast.success(
        variables.syncNotice
          ? `Draft edits saved. ${variables.syncNotice}`
          : "Draft edits saved as a new revision",
      );
    },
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

      {draftJob.isActive || draftJob.lastError ? (
        <AsyncJobStatusBanner
          actionLabel="Draft generation"
          job={draftJob.job}
          isActive={draftJob.isActive}
          isCancelling={draftJob.isCancelling}
          elapsedSeconds={draftJob.elapsedSeconds}
          pollErrorCount={draftJob.pollErrorCount}
          error={draftJob.lastError}
          onCancel={() => void draftJob.cancel()}
          onRetry={() => triggerDraftGenerate(lastGenerateFocusRef.current)}
          onRefresh={() => {
            void refreshCaches();
            draftJob.clearError();
          }}
          onDismiss={draftJob.clearError}
          progressTestId="draft-generate-progress"
        />
      ) : null}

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
          draftId={draftId}
          matterId={matterId}
          matter={matter}
          assignee={workspace?.data?.assignee}
          matterClientName={matter?.client_name}
          matterForumLevel={matter?.forum_level}
          matterCourtName={matter?.court_name}
          workspacePending={workspacePending}
          onRefreshAll={refreshCaches}
          onGenerate={(focusNote, onSuccess) =>
            triggerDraftGenerate(focusNote, onSuccess)
          }
          onSubmit={() => submit.mutate()}
          onRequestChanges={() => requestChanges.mutate()}
          onApprove={() => approve.mutate()}
          onFinalize={(courtRulesReviewed) =>
            finalize.mutateAsync({ courtRulesReviewed })
          }
          onRenameTitle={(title) => renameTitle.mutateAsync(title)}
          onSaveEdit={(body, syncNotice) =>
            saveEdit.mutateAsync({ body, syncNotice })
          }
          generating={isGenerating}
          savingEdit={saveEdit.isPending}
          renamingTitle={renameTitle.isPending}
          transitioning={
            isGenerating ||
            submit.isPending ||
            requestChanges.isPending ||
            approve.isPending ||
            finalize.isPending ||
            renameTitle.isPending ||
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
  disabled,
  categoryHint,
  onChange,
}: {
  profiles: CourtFormatProfile[];
  selectedProfile: CourtFormatProfile | undefined;
  value: string;
  loading: boolean;
  disabled?: boolean;
  categoryHint?: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex w-full min-w-0 flex-col gap-1 sm:w-64">
      <label
        htmlFor="court-profile-select"
        className="text-xs font-medium text-[var(--color-mute)]"
      >
        Court profile
        {categoryHint ? ` (${CATEGORY_LABEL[categoryHint] ?? enumLabel(categoryHint)})` : ""}
      </label>
      <select
        id="court-profile-select"
        className="w-full min-w-0 rounded-md border border-[var(--color-line)] bg-white px-2 py-1.5 text-sm text-[var(--color-ink)]"
        value={value}
        disabled={loading || disabled}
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
          {CATEGORY_LABEL[selectedProfile.category] ?? enumLabel(selectedProfile.category)}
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
  draftId,
  matterId,
  matter,
  assignee,
  matterClientName,
  matterForumLevel,
  matterCourtName,
  workspacePending,
  onRefreshAll,
  onGenerate,
  onSubmit,
  onRequestChanges,
  onApprove,
  onFinalize,
  onRenameTitle,
  onSaveEdit,
  generating,
  savingEdit,
  renamingTitle,
  transitioning,
}: {
  draft: Draft;
  draftId: string;
  matterId: string;
  matter?: {
    client_name?: string | null;
    opposing_party?: string | null;
    court_name?: string | null;
    case_number?: string | null;
    matter_code?: string | null;
    temporary_e_case_number?: string | null;
    cnr_number?: string | null;
    responsible_lawyer_name?: string | null;
    responsible_lawyer_email?: string | null;
  } | null;
  assignee?: {
    full_name?: string | null;
    email?: string | null;
  } | null;
  matterClientName?: string | null;
  matterForumLevel?: string | null;
  matterCourtName?: string | null;
  workspacePending: boolean;
  onRefreshAll: () => Promise<void>;
  onGenerate: (focusNote?: string, onSuccess?: () => void) => void;
  onSubmit: () => void;
  onRequestChanges: () => void;
  onApprove: () => void;
  onFinalize: (courtRulesReviewed: boolean) => Promise<Draft>;
  onRenameTitle: (title: string) => Promise<Draft>;
  onSaveEdit: (body: string, syncNotice?: string | null) => Promise<Draft>;
  generating: boolean;
  savingEdit: boolean;
  renamingTitle: boolean;
  transitioning: boolean;
}) {
  const currentVersion = draft.versions.find(
    (v) => v.id === draft.current_version_id,
  );
  const entitySeeds = useMemo(
    () =>
      buildDraftEntitySeeds({
        matter: {
          ...matter,
          client_name: matter?.client_name ?? matterClientName,
          court_name: matter?.court_name ?? matterCourtName,
        },
        assignee,
        contextManifest: currentVersion?.context_manifest ?? null,
      }),
    [
      assignee,
      currentVersion?.context_manifest,
      matter,
      matterClientName,
      matterCourtName,
    ],
  );
  const canEditDraft = useCapability("drafts:edit");
  const canGenerateDraft = useCapability("drafts:generate");
  const canReviewDraft = useCapability("drafts:review");
  const canFinalizeDraft = useCapability("drafts:finalize");
  const [editing, setEditing] = useState(false);
  const [editBody, setEditBody] = useState(currentVersion?.body ?? "");
  const [editingTitle, setEditingTitle] = useState(false);
  const [editTitleValue, setEditTitleValue] = useState(draft.title);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [finalizeDialogOpen, setFinalizeDialogOpen] = useState(false);
  const [courtRulesConfirmed, setCourtRulesConfirmed] = useState(false);
  const [clientNameSyncNotice, setClientNameSyncNotice] = useState<string | null>(
    null,
  );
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
    setEditingTitle(false);
    setEditTitleValue(draft.title);
    setTitleError(null);
  }, [draft.id, draft.title]);
  useEffect(() => {
    setClientNameSyncNotice(null);
  }, [draft.id]);
  useEffect(() => {
    pdfCompletionEpoch.current++;
    setBodyView("text");
    setPdfRequestedIdentity(null);
  }, [pdfIdentity, currentVersion?.body]);
  useEffect(() => () => { pdfCompletionEpoch.current++; }, []);

  const status: DraftStatus = draft.status;
  const isLocked = status === "finalized" || status === "filed" || status === "served";
  const canRegenerate = canGenerateDraft && !isLocked;
  const canEdit = canEditDraft && !isLocked;
  const serverBody = currentVersion?.body ?? "";
  const isDirty = Boolean(!isLocked && editing && editBody !== serverBody);
  const guard = useUnsavedChangesGuard<string>({
    storageKey: `draft-editor:${matterId}:${draftId}`,
    isDirty,
    value: editBody,
    equalsBaseline: (candidate) =>
      typeof candidate !== "string" ||
      (Boolean(currentVersion) && candidate === serverBody),
    onRestore: (restoredBody) => {
      if (typeof restoredBody !== "string") return;
      selectBodyView("text");
      setEditing(true);
      setEditBody(restoredBody);
    },
  });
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

  // BUG-112 & BUG-114: fetch persisted court profile state & missing-facts advisory.
  const profileStateQuery = useQuery({
    queryKey: ["matters", matterId, "drafts", draft.id, "court-profile"],
    queryFn: () => fetchDraftCourtProfileState({ matterId, draftId: draft.id }),
    enabled: !isNonCourtDocument,
    retry: false,
  });

  const [courtProfileKey, setCourtProfileKey] = useState("");
  const [needsRegenRetry, setNeedsRegenRetry] = useState(false);
  const hydratedProfileRef = useRef<string | null>(null);

  useEffect(() => {
    const serverKey = profileStateQuery.data?.court_profile_key ?? null;
    if (serverKey && hydratedProfileRef.current !== serverKey) {
      hydratedProfileRef.current = serverKey;
      setCourtProfileKey(serverKey);
    }
  }, [profileStateQuery.data?.court_profile_key]);

  // BUG-001 & BUG-115: resolve court category from template affinity, matter forum/court,
  // and persisted profile key; wait for pending workspace / profile-state queries so
  // unfiltered mixed profiles never flash on High Court or Supreme Court drafts.
  const categoryFromMatterOrTemplate = resolveDraftCourtCategory(
    draft.template_type,
    matterForumLevel,
    matterCourtName,
    null,
  );
  const effectiveCourtCategory = resolveDraftCourtCategory(
    draft.template_type,
    matterForumLevel,
    matterCourtName,
    profileStateQuery.data?.court_profile_key ?? null,
  );
  const waitingForCourtCategory =
    workspacePending || (profileStateQuery.isPending && !categoryFromMatterOrTemplate);

  const profilesQuery = useQuery({
    queryKey: ["drafting", "court-profiles", effectiveCourtCategory ?? "all"],
    queryFn: () =>
      effectiveCourtCategory
        ? listCourtFormatProfilesByCategory(effectiveCourtCategory)
        : listCourtFormatProfiles(),
    enabled: canExport && !isNonCourtDocument && !waitingForCourtCategory,
  });

  const visibleProfiles = useMemo(() => {
    if (waitingForCourtCategory) return [];
    const all = profilesQuery.data ?? [];
    if (!effectiveCourtCategory) return all;
    return all.filter((profile) => profile.category === effectiveCourtCategory);
  }, [profilesQuery.data, effectiveCourtCategory, waitingForCourtCategory]);

  // BUG-114: update court profile & auto-regenerate draft body preserving matter facts.
  const profileRegenMutation = useMutation({
    mutationFn: (input: { courtProfile: string | null; regenerate: boolean }) =>
      updateDraftCourtProfile({
        matterId,
        draftId: draft.id,
        courtProfile: input.courtProfile,
        regenerate: input.regenerate,
        focusNote: focusNote.trim() || undefined,
      }),
    onSuccess: async (_updated, variables) => {
      setNeedsRegenRetry(false);
      await onRefreshAll();
      if (variables.regenerate) {
        guard.clearSavedDraft();
        toast.success("Draft regenerated for the updated court profile.");
      } else {
        toast.success("Court profile updated.");
      }
    },
    onError: (err, variables) => {
      if (variables.regenerate) {
        setNeedsRegenRetry(true);
      }
      toast.error(
        apiErrorMessage(
          err,
          variables.regenerate
            ? "Could not regenerate draft for the updated court profile."
            : "Could not update court profile.",
        ),
      );
    },
  });

  const [pendingCourtProfileKey, setPendingCourtProfileKey] = useState<string | null>(null);

  const canAutoRegenOnProfileSwitch =
    (status === "draft" || status === "changes_requested") && bodyView === "text";
  const hasManualEditsOnCurrentVersion =
    Boolean(currentVersion) && currentVersion?.model_run_id === null;

  const applyCourtProfileChange = (nextKey: string, shouldRegenerate: boolean) => {
    pdfCompletionEpoch.current++;
    setCourtProfileKey(nextKey);
    hydratedProfileRef.current = nextKey || null;

    if (shouldRegenerate || status === "draft" || status === "changes_requested") {
      profileRegenMutation.mutate({
        courtProfile: nextKey || null,
        regenerate: shouldRegenerate,
      });
    }
  };

  const handleCourtProfileChange = (nextKey: string) => {
    const shouldRegen = Boolean(
      currentVersion && canRegenerate && canAutoRegenOnProfileSwitch && !editing,
    );
    if (shouldRegen && hasManualEditsOnCurrentVersion && nextKey !== courtProfileKey) {
      setPendingCourtProfileKey(nextKey);
      return;
    }
    applyCourtProfileChange(nextKey, shouldRegen);
  };

  const generatedProfileKey = profileStateQuery.data?.generated_court_profile_key ?? null;
  const needsProfileRegeneration =
    !isNonCourtDocument &&
    (status === "draft" || status === "changes_requested") &&
    Boolean(currentVersion) &&
    (needsRegenRetry ||
      Boolean(profileStateQuery.data?.needs_profile_regeneration) ||
      Boolean(
        courtProfileKey &&
          generatedProfileKey &&
          courtProfileKey !== generatedProfileKey,
      ));
  const missingFacts = profileStateQuery.data?.missing_facts ?? [];

  const exportCourtProfile = isNonCourtDocument ? "generic" : courtProfileKey || undefined;
  const selectedProfile = visibleProfiles.find(
    (profile) => profile.key === courtProfileKey,
  );
  const pendingProfile = visibleProfiles.find(
    (profile) => profile.key === pendingCourtProfileKey,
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
  const busyGenerating = generating || profileRegenMutation.isPending;
  const busyTransitioning = transitioning || profileRegenMutation.isPending;

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <UnsavedNavigationDialog
        open={guard.pendingHref !== null}
        onCancel={guard.cancelPendingNavigation}
        onConfirmLeave={guard.confirmPendingNavigation}
        recordLabel={`your edits to "${draft.title}"`}
      />
      <ConfirmDialog
        open={pendingCourtProfileKey !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPendingCourtProfileKey(null);
        }}
        title="Regenerate over manual edits?"
        description={
          <>
            Revision {currentVersion?.revision} includes manual edits. Switching to{" "}
            <strong>{pendingProfile?.display_name ?? "the selected court profile"}</strong>{" "}
            will generate a new revision formatted for that court while keeping earlier revisions in history.
          </>
        }
        confirmLabel="Regenerate revision"
        pendingLabel="Regenerating…"
        errorFallback="Could not regenerate draft for the updated court profile."
        testId="confirm-court-profile-regen"
        onConfirm={async () => {
          const nextKey = pendingCourtProfileKey ?? "";
          pdfCompletionEpoch.current++;
          setCourtProfileKey(nextKey);
          hydratedProfileRef.current = nextKey || null;
          await profileRegenMutation.mutateAsync({
            courtProfile: nextKey || null,
            regenerate: true,
          });
          setPendingCourtProfileKey(null);
        }}
      />
      <Dialog
        open={finalizeDialogOpen}
        onOpenChange={(nextOpen) => {
          if (!busyTransitioning) setFinalizeDialogOpen(nextOpen);
        }}
      >
        <DialogContent className="max-w-lg" data-testid="draft-finalize-dialog">
          <DialogHeader>
            <DialogTitle>Finalize draft</DialogTitle>
            <DialogDescription>
              Finalizing locks &ldquo;{draft.title}&rdquo; so no further edits can be made.
              Confirm your lawyer review before exporting the filing-ready PDF without internal draft banners.
            </DialogDescription>
          </DialogHeader>
          <label className="flex min-h-11 cursor-pointer items-start gap-2.5 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3 text-sm text-[var(--color-ink)]">
            <input
              type="checkbox"
              className="mt-1"
              checked={courtRulesConfirmed}
              onChange={(event) => setCourtRulesConfirmed(event.target.checked)}
              disabled={busyTransitioning}
              data-testid="draft-finalize-court-rules-checkbox"
            />
            <span>
              {isNonCourtDocument
                ? "I confirm a lawyer has reviewed this document for signing, registration, or service, and authorize removing internal draft-review banners from the finalized PDF."
                : "I confirm I have reviewed the court format preset and applicable local court filing rules for this matter, and authorize removing internal draft-review banners from the finalized PDF."}
            </span>
          </label>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setFinalizeDialogOpen(false)}
              disabled={busyTransitioning}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={!courtRulesConfirmed || busyTransitioning}
              onClick={async () => {
                try {
                  await onFinalize(true);
                  setFinalizeDialogOpen(false);
                } catch {
                  // Mutation onError already notifies the user.
                }
              }}
              data-testid="draft-finalize-confirm"
            >
              {busyTransitioning ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  Finalizing…
                </>
              ) : (
                <>
                  <Lock className="h-4 w-4" aria-hidden />
                  Confirm &amp; finalize
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          {editingTitle ? (
            <form
              className="flex flex-wrap items-start gap-2"
              onSubmit={async (event) => {
                event.preventDefault();
                const err = meaningfulTextError(editTitleValue, "Draft title", {
                  required: true,
                  minLength: 3,
                  maxLength: 300,
                });
                if (err) {
                  setTitleError(err);
                  return;
                }
                setTitleError(null);
                try {
                  await onRenameTitle(editTitleValue.trim());
                  setEditingTitle(false);
                } catch {
                  // Mutation onError already notifies the user.
                }
              }}
            >
              <div className="min-w-0 flex-1 space-y-1">
                <Input
                  aria-label="Draft title"
                  value={editTitleValue}
                  onChange={(event) => {
                    setEditTitleValue(event.target.value);
                    setTitleError(null);
                  }}
                  disabled={renamingTitle}
                  className="min-w-[16rem] max-w-xl"
                  data-testid="draft-title-input"
                />
                {titleError ? (
                  <p role="alert" className="text-xs text-[var(--color-danger)]" data-testid="draft-title-error">
                    {titleError}
                  </p>
                ) : null}
              </div>
              <Button
                type="submit"
                size="sm"
                disabled={renamingTitle || editTitleValue.trim() === draft.title}
                data-testid="draft-title-save"
              >
                {renamingTitle ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : (
                  <Save className="h-3.5 w-3.5" aria-hidden />
                )}
                Save title
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={renamingTitle}
                onClick={() => {
                  setEditingTitle(false);
                  setEditTitleValue(draft.title);
                  setTitleError(null);
                }}
                data-testid="draft-title-cancel"
              >
                Cancel
              </Button>
            </form>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <h1
                className="break-words text-2xl font-semibold text-[var(--color-ink)]"
                data-testid="draft-title-heading"
              >
                {draft.title}
              </h1>
              {canEdit ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busyTransitioning}
                  onClick={() => {
                    setEditTitleValue(draft.title);
                    setTitleError(null);
                    setEditingTitle(true);
                  }}
                  data-testid="draft-edit-title-trigger"
                >
                  <Pencil className="h-3.5 w-3.5" aria-hidden />
                  Edit title
                </Button>
              ) : null}
            </div>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--color-mute)]">
            <span>{isConveyancingDeed ? "Conveyancing deed" : codeLabel(draft.draft_type, DRAFT_TYPE_LABELS)}</span>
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
            variant={currentVersion ? "outline" : "primary"}
            onClick={() =>
              onGenerate(focusNote.trim() || undefined, () => guard.clearSavedDraft())
            }
            disabled={!canRegenerate || busyGenerating || busyTransitioning || editing}
            data-testid="draft-generate"
          >
            {busyGenerating ? (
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
              disabled={busyTransitioning || !currentVersion || editing}
              data-testid="draft-submit"
            >
              <Send className="h-4 w-4" aria-hidden /> Submit for review
            </Button>
          ) : null}
          {canRequestChanges ? (
            <Button
              variant="outline"
              onClick={onRequestChanges}
              disabled={busyTransitioning || editing}
              data-testid="draft-request-changes"
            >
              <Undo2 className="h-4 w-4" aria-hidden /> Request changes
            </Button>
          ) : null}
          {canApprove ? (
            <Button
              onClick={onApprove}
              disabled={busyTransitioning || !currentVersion || verifiedCount <= 0 || busyGenerating || editing}
              aria-describedby={verifiedCount <= 0 ? "draft-citation-status" : undefined}
              data-testid="draft-approve"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden /> Approve
            </Button>
          ) : null}
          {canFinalize ? (
            <Button
              onClick={() => {
                setCourtRulesConfirmed(false);
                setFinalizeDialogOpen(true);
              }}
              disabled={busyTransitioning || editing}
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
                setEditing((value) => {
                  if (value && currentVersion) {
                    setEditBody(currentVersion.body);
                  }
                  return !value;
                });
              }}
              disabled={busyTransitioning}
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
                profiles={visibleProfiles}
                selectedProfile={selectedProfile}
                value={courtProfileKey}
                loading={profilesQuery.isLoading || waitingForCourtCategory}
                disabled={busyTransitioning || editing}
                categoryHint={effectiveCourtCategory}
                onChange={handleCourtProfileChange}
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
                title={
                  !pdfArtifact.url
                    ? "Open PDF preview below first to verify and download PDF"
                    : undefined
                }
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

      {profileRegenMutation.isPending ? (
        <div
          className="flex items-center gap-2 rounded-md border border-[var(--color-brand-500)]/40 bg-[var(--color-brand-50)] px-4 py-3 text-sm text-[var(--color-brand-700)]"
          role="status"
          data-testid="court-profile-regenerating"
        >
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden />
          <span>
            Court profile changed — regenerating draft body to match{" "}
            <strong>{selectedProfile?.display_name ?? "the selected court profile"}</strong>{" "}
            while preserving all matter facts and inputs…
          </span>
        </div>
      ) : needsProfileRegeneration && canRegenerate ? (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--color-line)] px-4 py-3 text-sm text-[var(--color-warning-700)]"
          role="status"
          data-testid="court-profile-regen-banner"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>
              Court profile changed — regenerate the draft body so headers, cause title, and
              court formatting match{" "}
              <strong>{selectedProfile?.display_name ?? "the selected court profile"}</strong>.
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busyTransitioning || editing}
            onClick={() =>
              profileRegenMutation.mutate({
                courtProfile: courtProfileKey || null,
                regenerate: true,
              })
            }
            data-testid="court-profile-regenerate-btn"
          >
            <RefreshCcw className="h-3.5 w-3.5" aria-hidden /> Regenerate draft
          </Button>
        </div>
      ) : null}

      {missingFacts.length > 0 ? (
        <Card data-testid="draft-missing-facts">
          <CardHeader>
            <CardTitle as="h2">Missing facts needing clarification</CardTitle>
            <CardDescription>
              These required particulars were not present in the matter record or stepper facts.
              Supply them in Matter context or Regeneration focus before finalising.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="list-disc space-y-1 pl-5 text-sm text-[var(--color-ink-2)]">
              {missingFacts.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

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
                ? `Generated ${formatLegalDateTime(currentVersion.created_at)}`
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
            {clientNameSyncNotice && !editing ? (
              <div
                className="mb-3 flex items-start justify-between gap-3 rounded-md border border-[var(--color-brand-500)]/40 bg-[var(--color-brand-50)] px-3 py-2 text-xs text-[var(--color-brand-700)]"
                role="status"
                data-testid="draft-client-name-sync-notice"
              >
                <span>{clientNameSyncNotice}</span>
                <button
                  type="button"
                  className="shrink-0 font-medium underline underline-offset-2"
                  onClick={() => setClientNameSyncNotice(null)}
                >
                  Dismiss
                </button>
              </div>
            ) : null}
            {canEdit &&
            guard.restorableDraft &&
            typeof guard.restorableDraft.value === "string" &&
            guard.restorableDraft.value !== serverBody ? (
              <div className="mb-3">
                <UnsavedDraftBanner
                  savedAt={guard.restorableDraft.savedAt}
                  onRestore={guard.restoreSavedDraft}
                  onDiscard={guard.discardSavedDraft}
                />
              </div>
            ) : null}
            {editing ? (
              <form
                className="flex flex-col gap-3"
                onSubmit={async (event) => {
                  event.preventDefault();
                  const bodyErr = meaningfulTextError(editBody, "Draft content", {
                    required: true,
                    minLength: 3,
                    maxLength: 524288,
                    allowMultiline: true,
                  });
                  if (bodyErr) {
                    toast.error(bodyErr);
                    return;
                  }
                  const synced = syncEditedEntitiesInDraftBody(
                    currentVersion?.body ?? "",
                    editBody,
                    entitySeeds,
                  );
                  const syncNotice = formatDraftEntitySyncNotice(synced);
                  try {
                    await onSaveEdit(synced.body, syncNotice);
                    guard.clearSavedDraft();
                    if (synced.replacementsApplied > 0) {
                      setEditBody(synced.body);
                    }
                    setClientNameSyncNotice(syncNotice);
                    setEditing(false);
                  } catch {
                    // Mutation onError already notifies the user; keep editor open.
                  }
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
                        setEditBody(currentVersion?.body ?? "");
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
                        (currentVersion !== undefined && editBody === currentVersion.body)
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
            ) : currentVersion ? (
              bodyView === "pdf" ? (
                <div id="draft-pdf-panel" role="tabpanel" aria-labelledby="draft-pdf-tab" className="min-w-0">
                  <p className="mb-3 text-xs text-[var(--color-mute)]" data-testid="draft-pdf-rules-notice">
                    {isLocked && !draft.review_required
                      ? "Lawyer review confirmed on finalization. Finalized PDF omits internal draft-review banners."
                      : isNonCourtDocument
                        ? "Lawyer review is required before signing, registration or service."
                        : "Court-profile rules are unverified for filing. Lawyer review is required."}
                  </p>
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
              <div className="flex flex-col items-start gap-3">
                <p className="text-sm text-[var(--color-mute)]">
                  Click <em>Generate</em> to draft the first version using the
                  matter context + retrieved authorities, or start writing manually.
                </p>
                {canEdit ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setEditBody("");
                      setEditing(true);
                    }}
                    data-testid="draft-write-manually"
                  >
                    Write manually
                  </Button>
                ) : null}
              </div>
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
                      className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-2.5 py-1.5 tabular-nums text-xs"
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
                    disabled={busyGenerating || busyTransitioning}
                    rows={3}
                    className="w-full min-w-0 resize-y scroll-my-6 rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] px-3 py-2 text-sm text-[var(--color-ink)]"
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
                          {ACTION_LABEL[r.action] ?? enumLabel(r.action)}
                        </span>
                        <span className="tabular text-[var(--color-mute)]">
                          {formatLegalDateTime(r.created_at)}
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
