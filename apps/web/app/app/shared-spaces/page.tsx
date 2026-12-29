"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  CheckCircle2,
  Copy,
  FileSpreadsheet,
  FileText,
  Lock,
  MessageSquarePlus,
  Plus,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { MatterPicker } from "@/components/app/MatterPicker";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { DateInput } from "@/components/ui/DateInput";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { DocumentsViews } from "@/components/app/HubViews";
import { PageHeader } from "@/components/ui/PageHeader";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage } from "@/lib/api/config";
import { fetchDraft, listDrafts } from "@/lib/api/endpoints";
import {
  addSharedSpaceComment,
  addSharedSpaceItem,
  askSharedSpace,
  createSharedSpace,
  getGcPanelDashboard,
  getSharedSpaceDetail,
  listSharedSpaces,
  type SharedActorSide,
  type SharedClientSpaceDetailResponse,
  type SharedCommentStance,
  type SharedItemType,
  type SharedSpaceAskResponse,
  type SharedSpaceCommentRecord,
  type SharedSpaceParticipantRecord,
} from "@/lib/api/enterprise-spaces";
import { getVaultDetail, listVaults } from "@/lib/api/vaults-knowledge";
import { formatLegalDate, formatLegalDateTime } from "@/lib/dates";
import { enumLabel } from "@/lib/display-labels";
import { useUrlQueryParams } from "@/lib/use-url-query-state";

function formatInrMinor(minorUnits: number, currency = "INR"): string {
  const major = minorUnits / 100;
  return `${currency} ${major.toLocaleString("en-IN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

export default function SharedClientSpacesPage() {
  const queryClient = useQueryClient();
  const [urlParams, setUrlParams] = useUrlQueryParams({
    tab: "rooms",
    space: "",
  });
  const activeTab: "rooms" | "gc-panel" =
    urlParams.tab === "gc-panel" ? "gc-panel" : "rooms";
  const setActiveTab = (next: "rooms" | "gc-panel") => {
    setUrlParams({ tab: next });
  };
  const [selectedSpaceId, setSelectedSpaceId] = useState<string | null>(null);
  const hydratedUrlSpaceRef = useRef("");
  const [copiedLink, setCopiedLink] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Create Space state
  const [newName, setNewName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newSpaceMatterId, setNewSpaceMatterId] = useState("");
  const [allowUploads, setAllowUploads] = useState(true);
  const [allowAiQa, setAllowAiQa] = useState(true);
  const [requireMfa, setRequireMfa] = useState(false);

  // Inline Participants & invitations builder state
  const [newParticipants, setNewParticipants] = useState<SharedSpaceParticipantRecord[]>([]);
  const [participantName, setParticipantName] = useState("");
  const [participantEmail, setParticipantEmail] = useState("");
  const [participantOrg, setParticipantOrg] = useState("");
  const [participantSide, setParticipantSide] = useState<SharedActorSide>("client");

  // Share Item state (firm users always share as "firm")
  const [itemType, setItemType] = useState<SharedItemType>("document");
  const [itemTitle, setItemTitle] = useState("");
  const [itemClauseRef, setItemClauseRef] = useState("");
  const [itemDueOn, setItemDueOn] = useState("");
  const [itemContent, setItemContent] = useState("");
  const [selectedVaultId, setSelectedVaultId] = useState("");
  const [selectedVaultReviewTableId, setSelectedVaultReviewTableId] = useState("");
  const [selectedMatterDraftId, setSelectedMatterDraftId] = useState("");
  const [loadingDraftBody, setLoadingDraftBody] = useState(false);

  // Inline per-item Bilateral Comment state
  const [replyingItemId, setReplyingItemId] = useState("");
  const [commentStance, setCommentStance] =
    useState<SharedCommentStance>("counter_redline");
  const [commentRedline, setCommentRedline] = useState("");
  const [commentBody, setCommentBody] = useState("");

  // Space-Scoped Grounded AI Q&A state
  const [questionText, setQuestionText] = useState("");
  const [qaResult, setQaResult] = useState<SharedSpaceAskResponse | null>(null);

  const spacesQuery = useQuery({
    queryKey: ["shared-spaces"],
    queryFn: () => listSharedSpaces(),
  });

  const gcPanelQuery = useQuery({
    queryKey: ["shared-spaces", "gc-panel"],
    queryFn: () => getGcPanelDashboard(),
  });

  const spaces = spacesQuery.data?.spaces ?? [];

  useEffect(() => {
    if (spaces.length === 0) return;
    if (urlParams.space && hydratedUrlSpaceRef.current !== urlParams.space) {
      const matched = spaces.find((sp) => sp.id === urlParams.space);
      if (matched) {
        hydratedUrlSpaceRef.current = matched.id;
        if (matched.id !== selectedSpaceId) {
          setSelectedSpaceId(matched.id);
        }
        return;
      }
    }
    if (!selectedSpaceId) {
      setSelectedSpaceId(spaces[0].id);
    }
  }, [selectedSpaceId, spaces, urlParams.space]);

  const spaceDetailQuery = useQuery({
    queryKey: ["shared-spaces", "detail", selectedSpaceId],
    queryFn: () => getSharedSpaceDetail(selectedSpaceId as string),
    enabled: Boolean(selectedSpaceId),
  });

  const activeSpace = spaceDetailQuery.data;

  useEffect(() => {
    const items = activeSpace?.items ?? [];
    if (items.length > 0 && (!replyingItemId || !items.some((it) => it.item_id === replyingItemId))) {
      setReplyingItemId(items[0].item_id);
    }
  }, [activeSpace?.items, replyingItemId]);

  // Real Vault & Review Table selector queries when sharing vault_review_table
  const vaultsForShareQuery = useQuery({
    queryKey: ["vaults", "list", "shared-spaces-picker"],
    queryFn: () => listVaults(),
    enabled: itemType === "vault_review_table",
  });

  const vaultDetailForShareQuery = useQuery({
    queryKey: ["vaults", "detail", selectedVaultId, "shared-spaces-picker"],
    queryFn: () => getVaultDetail(selectedVaultId),
    enabled: itemType === "vault_review_table" && Boolean(selectedVaultId),
  });

  // Real Matter Drafts selector query when activeSpace.matter_id is set and sharing deliverable / clause_redline
  const canLoadFromMatterDrafts =
    Boolean(activeSpace?.matter_id) &&
    (itemType === "deliverable" || itemType === "clause_redline");

  const matterDraftsQuery = useQuery({
    queryKey: ["matters", activeSpace?.matter_id, "drafts", "shared-spaces-picker"],
    queryFn: () => listDrafts(activeSpace!.matter_id!),
    enabled: canLoadFromMatterDrafts,
  });

  const handleAddParticipant = () => {
    const fullName = participantName.trim();
    const email = participantEmail.trim();
    if (!fullName || !email) {
      toast.error("Enter participant full name and email address.");
      return;
    }
    setNewParticipants((prev) => [
      ...prev.filter((p) => p.email.toLowerCase() !== email.toLowerCase()),
      {
        full_name: fullName,
        email,
        organization: participantOrg.trim() || null,
        side: participantSide,
      },
    ]);
    setParticipantName("");
    setParticipantEmail("");
    setParticipantOrg("");
  };

  const handleSelectMatterDraft = async (draftId: string) => {
    setSelectedMatterDraftId(draftId);
    if (!draftId || !activeSpace?.matter_id) return;
    setLoadingDraftBody(true);
    try {
      const fullDraft = await fetchDraft({
        matterId: activeSpace.matter_id,
        draftId,
      });
      setItemTitle(fullDraft.title);
      const currentVersion =
        fullDraft.versions?.find((v) => v.id === fullDraft.current_version_id) ??
        fullDraft.versions?.[fullDraft.versions.length - 1];
      const draftBody =
        (fullDraft as { body?: string | null }).body ??
        currentVersion?.body ??
        "";
      setItemContent(draftBody);
    } catch (err) {
      const msg = apiErrorMessage(err, "Could not load Matter draft content.");
      setErrorBanner(msg);
      toast.error(msg);
    } finally {
      setLoadingDraftBody(false);
    }
  };

  const createSpaceMutation = useMutation({
    mutationFn: () => {
      const staged = [...newParticipants];
      if (participantName.trim() && participantEmail.trim()) {
        const emailLower = participantEmail.trim().toLowerCase();
        if (!staged.some((p) => p.email.toLowerCase() === emailLower)) {
          staged.push({
            full_name: participantName.trim(),
            email: participantEmail.trim(),
            organization: participantOrg.trim() || null,
            side: participantSide,
          });
        }
      }
      return createSharedSpace({
        name: newName.trim(),
        description: newDescription.trim() || null,
        matter_id: newSpaceMatterId.trim() || null,
        allow_client_uploads: allowUploads,
        allow_shared_ai_qa: allowAiQa,
        require_portal_mfa: requireMfa,
        participants: staged,
      });
    },
    onSuccess: (created) => {
      setErrorBanner(null);
      setNewName("");
      setNewDescription("");
      setNewSpaceMatterId("");
      setNewParticipants([]);
      setParticipantName("");
      setParticipantEmail("");
      setParticipantOrg("");
      hydratedUrlSpaceRef.current = created.id;
      setSelectedSpaceId(created.id);
      setUrlParams({ space: created.id });
      void queryClient.invalidateQueries({ queryKey: ["shared-spaces"] });
    },
    onError: (err) => {
      const msg = apiErrorMessage(err, "Could not create shared space.");
      setErrorBanner(msg);
      toast.error(msg);
    },
  });

  const shareItemMutation = useMutation({
    mutationFn: () =>
      addSharedSpaceItem(selectedSpaceId as string, {
        item_type: itemType,
        title: itemTitle.trim(),
        clause_ref: itemClauseRef.trim() || null,
        vault_review_table_id:
          itemType === "vault_review_table" ? selectedVaultReviewTableId || null : null,
        shared_by_side: "firm",
        turnaround_due_on: itemDueOn || null,
        content_text: itemContent.trim(),
      }),
    onSuccess: (item) => {
      setErrorBanner(null);
      setItemTitle("");
      setItemClauseRef("");
      setItemContent("");
      setSelectedVaultReviewTableId("");
      setSelectedMatterDraftId("");
      setReplyingItemId(item.item_id);
      void queryClient.invalidateQueries({
        queryKey: ["shared-spaces", "detail", selectedSpaceId],
      });
      void queryClient.invalidateQueries({ queryKey: ["shared-spaces"] });
    },
    onError: (err) => {
      const msg = apiErrorMessage(err, "Could not share item into room.");
      setErrorBanner(msg);
      toast.error(msg);
    },
  });

  const addCommentMutation = useMutation({
    mutationFn: (targetItemId: string) =>
      addSharedSpaceComment(selectedSpaceId as string, {
        item_id: targetItemId,
        stance: commentStance,
        proposed_redline_text: commentRedline.trim() || null,
        body: commentBody.trim(),
        author_side: "firm",
      }),
    onSuccess: () => {
      setErrorBanner(null);
      setCommentBody("");
      setCommentRedline("");
      void queryClient.invalidateQueries({
        queryKey: ["shared-spaces", "detail", selectedSpaceId],
      });
    },
    onError: (err) => {
      const msg = apiErrorMessage(err, "Could not post redline comment.");
      setErrorBanner(msg);
      toast.error(msg);
    },
  });

  const askSpaceMutation = useMutation({
    mutationFn: () =>
      askSharedSpace(selectedSpaceId as string, questionText.trim()),
    onSuccess: (response) => {
      setErrorBanner(null);
      setQaResult(response);
    },
    onError: (err) => {
      const msg = apiErrorMessage(err, "Could not run Space-Scoped Grounded Q&A.");
      setErrorBanner(msg);
      toast.error(msg);
    },
  });

  const companySlug = gcPanelQuery.data?.company_slug ?? null;

  const handleCopyIntakeLink = async () => {
    if (!companySlug) return;
    const origin =
      typeof window !== "undefined" ? window.location.origin : "https://caseops.in";
    const url = `${origin}/portal/intake?workspace=${encodeURIComponent(companySlug)}`;
    setCopiedLink(url);
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(url);
        toast.success("Zero-seat business intake link copied.");
      } catch {
        toast.error("Could not access clipboard automatically. Copy the link shown below.");
      }
    }
  };

  const handleCreateSpace = (e: FormEvent) => {
    e.preventDefault();
    if (newName.trim().length < 2) return;
    createSpaceMutation.mutate();
  };

  const handleShareItem = (e: FormEvent) => {
    e.preventDefault();
    if (!selectedSpaceId || !itemTitle.trim()) return;
    if (itemType === "vault_review_table") {
      if (!selectedVaultReviewTableId && !itemContent.trim()) return;
    } else if (!itemContent.trim()) {
      return;
    }
    shareItemMutation.mutate();
  };

  const handlePostCommentForItem = (e: FormEvent, targetItemId: string) => {
    e.preventDefault();
    if (!selectedSpaceId || !targetItemId || !commentBody.trim()) return;
    addCommentMutation.mutate(targetItemId);
  };

  const handleAskQuestion = (e: FormEvent) => {
    e.preventDefault();
    if (!selectedSpaceId || questionText.trim().length < 3) return;
    askSpaceMutation.mutate();
  };

  const gcPanel = gcPanelQuery.data;
  const availableVaults = vaultsForShareQuery.data?.vaults ?? [];
  const availableReviewTables = vaultDetailForShareQuery.data?.review_tables ?? [];
  const availableMatterDrafts = matterDraftsQuery.data?.drafts ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Shared spaces"
        description="Collaborate bilaterally in walled deal & litigation rooms, exchange Vault review tables and clause redlines, run room-isolated AI Q&A, and govern outside counsel SLAs."
        actions={
          <Button
            variant="outline"
            size="sm"
            disabled={!companySlug}
            onClick={() => void handleCopyIntakeLink()}
            data-testid="copy-zero-seat-intake-link"
          >
            <Copy className="h-4 w-4" aria-hidden />
            Copy zero-seat business intake link
          </Button>
        }
      />
      <DocumentsViews current="shared-spaces" />

      {copiedLink ? (
        <div
          className="flex items-center justify-between rounded-md border border-[var(--color-success-300)] bg-[var(--color-success-50)] px-4 py-2.5 text-xs text-[var(--color-success-700)]"
          data-testid="copied-intake-link-banner"
        >
          <span>
            Zero-seat business intake URL copied:{" "}
            <code className="tabular-nums font-semibold">{copiedLink}</code>
          </span>
          <Badge tone="success">Zero lawyer seats consumed</Badge>
        </div>
      ) : null}

      {errorBanner ? (
        <div
          role="alert"
          className="rounded-md border border-[var(--color-line)] px-4 py-3 text-sm text-[var(--color-warning-700)]"
        >
          {errorBanner}
        </div>
      ) : null}

      <Tabs
        value={activeTab}
        onValueChange={(val) => setActiveTab(val as "rooms" | "gc-panel")}
      >
        <TabsList>
          <TabsTrigger
            value="rooms"
            onClick={() => setActiveTab("rooms")}
            data-testid="tab-shared-rooms"
          >
            Shared deal &amp; litigation rooms ({spaces.length})
          </TabsTrigger>
          <TabsTrigger
            value="gc-panel"
            onClick={() => setActiveTab("gc-panel")}
            data-testid="tab-gc-panel"
          >
            Cross-firm GC panel overview
          </TabsTrigger>
        </TabsList>

        <TabsContent value="rooms" className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-12">
            {/* Left column: Create Room + Room Directory */}
            <div className="space-y-4 lg:col-span-4">
              <Card boxed>
                <CardHeader>
                  <CardTitle className="text-base">
                    New shared client space
                  </CardTitle>
                  <CardDescription>
                    Inherits Matter ethical walls &amp; ACLs automatically when linked.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <form className="space-y-3" onSubmit={handleCreateSpace}>
                    <div>
                      <Label htmlFor="space-name-input">Room name</Label>
                      <Input
                        id="space-name-input"
                        data-testid="space-name-input"
                        placeholder="e.g. Project Helios SPA Deal Room"
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        required
                      />
                    </div>
                    <div>
                      <Label htmlFor="space-desc-input">Scope &amp; purpose</Label>
                      <Input
                        id="space-desc-input"
                        data-testid="space-desc-input"
                        placeholder="Bilateral SPA schedules & redline review"
                        value={newDescription}
                        onChange={(e) => setNewDescription(e.target.value)}
                      />
                    </div>
                    <MatterPicker
                      id="space-matter-input"
                      label="Linked Matter (optional)"
                      emptyOptionLabel="No linked Matter"
                      value={newSpaceMatterId}
                      onChange={(id) => setNewSpaceMatterId(id)}
                    />

                    {/* Inline Participants & invitations builder */}
                    <div
                      className="space-y-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3"
                      data-testid="space-participants-builder"
                    >
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--color-ink)]">
                        <UserPlus className="h-3.5 w-3.5" aria-hidden />
                        Participants &amp; invitations
                      </div>
                      <div className="grid gap-2">
                        <Input
                          aria-label="Participant full name"
                          placeholder="Full name (e.g. Asha Rao)"
                          value={participantName}
                          onChange={(e) => setParticipantName(e.target.value)}
                        />
                        <Input
                          aria-label="Participant email"
                          type="email"
                          placeholder="Email (e.g. asha@helioscorp.in)"
                          value={participantEmail}
                          onChange={(e) => setParticipantEmail(e.target.value)}
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <Input
                            aria-label="Participant organization"
                            placeholder="Organization"
                            value={participantOrg}
                            onChange={(e) => setParticipantOrg(e.target.value)}
                          />
                          <select
                            aria-label="Participant side"
                            className="h-10 rounded-md border border-[var(--color-line)] bg-white px-2.5 text-xs text-[var(--color-ink)]"
                            value={participantSide}
                            onChange={(e) =>
                              setParticipantSide(e.target.value as SharedActorSide)
                            }
                          >
                            <option value="client">Client</option>
                            <option value="outside_counsel">Outside counsel</option>
                            <option value="firm">Firm</option>
                          </select>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={handleAddParticipant}
                          data-testid="add-space-participant-btn"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden />
                          Add participant
                        </Button>
                      </div>

                      {newParticipants.length > 0 ? (
                        <div className="space-y-1.5 pt-1">
                          {newParticipants.map((p) => (
                            <div
                              key={p.email}
                              className="flex items-center justify-between gap-2 rounded border border-[var(--color-line)] bg-white px-2.5 py-1.5 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="truncate font-semibold text-[var(--color-ink)]">
                                  {p.full_name} ({enumLabel(p.side)})
                                </div>
                                <div className="truncate text-[var(--color-mute)]">
                                  {p.email}
                                  {p.organization ? ` · ${p.organization}` : ""}
                                </div>
                              </div>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  setNewParticipants((prev) =>
                                    prev.filter((item) => item.email !== p.email),
                                  )
                                }
                              >
                                <Trash2 className="h-3 w-3" aria-hidden />
                                Remove
                              </Button>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>

                    <div className="space-y-1.5 pt-1 text-xs text-[var(--color-ink-2)]">
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={allowUploads}
                          onChange={(e) => setAllowUploads(e.target.checked)}
                        />
                        Allow bilateral client uploads
                      </label>
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={allowAiQa}
                          onChange={(e) => setAllowAiQa(e.target.checked)}
                        />
                        Enable space-scoped grounded AI Q&amp;A
                      </label>
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={requireMfa}
                          onChange={(e) => setRequireMfa(e.target.checked)}
                        />
                        Require portal step-up MFA
                      </label>
                    </div>
                    <Button
                      type="submit"
                      size="sm"
                      className="w-full"
                      disabled={createSpaceMutation.isPending}
                      data-testid="create-space-submit"
                    >
                      <Plus className="h-4 w-4" aria-hidden />
                      Create shared space
                    </Button>
                  </form>
                </CardContent>
              </Card>

              <Card boxed>
                <CardHeader>
                  <CardTitle className="text-base">Active rooms</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {spaces.length === 0 ? (
                    <p className="text-xs text-[var(--color-mute)]">
                      No shared spaces created yet.
                    </p>
                  ) : (
                    spaces.map((sp) => (
                      <button
                        key={sp.id}
                        type="button"
                        aria-pressed={selectedSpaceId === sp.id}
                        onClick={() => {
                          hydratedUrlSpaceRef.current = sp.id;
                          setSelectedSpaceId(sp.id);
                          setUrlParams({ space: sp.id });
                          setQaResult(null);
                        }}
                        data-testid={`select-space-${sp.id}`}
                        className={`w-full rounded-md border p-3 text-left transition ${
                          selectedSpaceId === sp.id
                            ? "border-[var(--color-ink)] bg-[var(--color-bg-2)]"
                            : "border-[var(--color-line)] hover:border-[var(--color-ink-3)]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-[var(--color-ink)]">
                            {sp.name}
                          </span>
                          <Badge tone="brand">{sp.shared_item_count} items</Badge>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--color-mute)]">
                          <span>/{sp.space_slug}</span>
                          {sp.matter_code ? (
                            <Badge tone="neutral">{sp.matter_code}</Badge>
                          ) : null}
                          <span>Updated {formatLegalDate(sp.updated_at)}</span>
                        </div>
                      </button>
                    ))
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Right column: Selected Room Workspace */}
            <div className="space-y-6 lg:col-span-8">
              {!activeSpace ? (
                <EmptyState
                  title="Select or create a shared client space"
                  description="Choose a deal room or litigation room on the left to share documents, Vault review table snapshots, bilateral redlines, and run space-scoped AI Q&A."
                />
              ) : (
                <>
                  <Card boxed data-testid="active-shared-space-card">
                    <CardHeader>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <CardTitle className="text-lg">
                            {activeSpace.name}
                          </CardTitle>
                          <CardDescription>
                            {activeSpace.description ||
                              "Scoped bilateral collaboration workspace"}
                          </CardDescription>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone="success">
                            <Lock className="h-3 w-3" aria-hidden />
                            Internal notes excluded
                          </Badge>
                          {activeSpace.matter_code ? (
                            <Badge tone="brand">
                              Matter {activeSpace.matter_code}
                            </Badge>
                          ) : null}
                        </div>
                      </div>
                    </CardHeader>
                    <CardContent className="space-y-6">
                      {/* Room members roster panel */}
                      <div
                        className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3.5"
                        data-testid="room-members-panel"
                      >
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--color-ink)]">
                            <Users className="h-4 w-4" aria-hidden />
                            Room members ({activeSpace.participants.length})
                          </div>
                          <Badge tone="neutral">Bilateral roster</Badge>
                        </div>
                        {activeSpace.participants.length === 0 ? (
                          <p className="text-xs text-[var(--color-mute)]">
                            No external participants invited to this room yet.
                          </p>
                        ) : (
                          <div className="flex flex-wrap gap-2">
                            {activeSpace.participants.map((member) => (
                              <div
                                key={`${member.email}-${member.side}`}
                                className="flex items-center gap-2 rounded-md border border-[var(--color-line)] bg-white px-3 py-1.5 text-xs"
                              >
                                <div>
                                  <span className="font-semibold text-[var(--color-ink)]">
                                    {member.full_name}
                                  </span>{" "}
                                  <span className="text-[var(--color-mute)]">
                                    ({member.email}
                                    {member.organization ? ` · ${member.organization}` : ""})
                                  </span>
                                </div>
                                <Badge tone="brand">{enumLabel(member.side)}</Badge>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Space-Scoped Grounded AI Q&A */}
                      <div className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-4">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--color-ink)]">
                            <Sparkles className="h-4 w-4" aria-hidden />
                            Space-scoped grounded AI Q&amp;A
                          </div>
                          <Badge tone="neutral">
                            Answers strictly from {activeSpace.items.length} shared
                            item(s)
                          </Badge>
                        </div>
                        <form
                          className="flex flex-col gap-2 sm:flex-row"
                          onSubmit={handleAskQuestion}
                        >
                          <Input
                            data-testid="space-ask-input"
                            placeholder="Ask about shared indemnity caps, Vault review tables, or redlines..."
                            value={questionText}
                            onChange={(e) => setQuestionText(e.target.value)}
                          />
                          <Button
                            type="submit"
                            size="sm"
                            disabled={
                              askSpaceMutation.isPending ||
                              !activeSpace.allow_shared_ai_qa
                            }
                            data-testid="space-ask-submit"
                          >
                            <Send className="h-4 w-4" aria-hidden />
                            Ask room AI
                          </Button>
                        </form>

                        {qaResult ? (
                          <div
                            className="mt-4 space-y-3 rounded-md border border-[var(--color-line)] bg-white p-3 text-sm"
                            data-testid="space-ask-answer"
                          >
                            <p className="whitespace-pre-line text-[var(--color-ink)]">
                              {qaResult.answer}
                            </p>
                            {qaResult.citations.length > 0 ? (
                              <div className="space-y-1.5 border-t border-[var(--color-line)] pt-2">
                                <span className="text-xs font-semibold text-[var(--color-mute)]">
                                  Provenance citations
                                </span>
                                {qaResult.citations.map((cit) => (
                                  <div
                                    key={cit.item_id}
                                    className="rounded border border-[var(--color-line)] px-2.5 py-1.5 text-xs"
                                  >
                                    <span className="font-semibold text-[var(--color-brand-700)]">
                                      {cit.citation_label}
                                    </span>{" "}
                                    — {cit.excerpt}
                                  </div>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                      </div>

                      {/* Share Scoped Document / Vault Table / Clause Redline */}
                      <form
                        className="space-y-3 rounded-md border border-[var(--color-line)] p-4"
                        onSubmit={handleShareItem}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-sm font-semibold text-[var(--color-ink)]">
                            Share document, Vault review table snapshot, or redline
                          </div>
                          <Badge tone="neutral">Sharing as firm</Badge>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <Label htmlFor="share-item-type">Item type</Label>
                            <select
                              id="share-item-type"
                              data-testid="share-item-type"
                              className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                              value={itemType}
                              onChange={(e) => {
                                setItemType(e.target.value as SharedItemType);
                                setSelectedVaultReviewTableId("");
                                setSelectedMatterDraftId("");
                              }}
                            >
                              <option value="document">Scoped document</option>
                              <option value="vault_review_table">
                                Vault review table snapshot
                              </option>
                              <option value="clause_redline">
                                Clause redline excerpt
                              </option>
                              <option value="deliverable">
                                Outside counsel deliverable
                              </option>
                            </select>
                          </div>
                          <div>
                            <Label htmlFor="share-item-due">
                              Turnaround SLA due (DD-MM-YYYY)
                            </Label>
                            <DateInput
                              id="share-item-due"
                              value={itemDueOn}
                              onChange={(e) => setItemDueOn(e.target.value)}
                            />
                          </div>
                        </div>

                        {itemType === "vault_review_table" ? (
                          <div
                            className="grid gap-3 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3 sm:grid-cols-2"
                            data-testid="vault-review-table-selector"
                          >
                            <div>
                              <Label htmlFor="share-vault-select">Select vault</Label>
                              <select
                                id="share-vault-select"
                                data-testid="share-vault-select"
                                className="mt-1 h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                                value={selectedVaultId}
                                onChange={(e) => {
                                  setSelectedVaultId(e.target.value);
                                  setSelectedVaultReviewTableId("");
                                }}
                              >
                                <option value="">Choose a vault…</option>
                                {availableVaults.map((v) => (
                                  <option key={v.id} value={v.id}>
                                    {v.name} ({v.vault_code})
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <Label htmlFor="share-vault-table-select">
                                Select review table
                              </Label>
                              <select
                                id="share-vault-table-select"
                                data-testid="share-vault-table-select"
                                className="mt-1 h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                                value={selectedVaultReviewTableId}
                                disabled={!selectedVaultId}
                                onChange={(e) => {
                                  const nextTableId = e.target.value;
                                  setSelectedVaultReviewTableId(nextTableId);
                                  const chosenTable = availableReviewTables.find(
                                    (rt) => rt.id === nextTableId,
                                  );
                                  if (chosenTable) {
                                    setItemTitle(chosenTable.name);
                                    if (!itemContent.trim()) {
                                      setItemContent(
                                        `Vault Review Table snapshot: ${chosenTable.name} (${chosenTable.columns.length} columns)`,
                                      );
                                    }
                                  }
                                }}
                              >
                                <option value="">Choose a review table…</option>
                                {availableReviewTables.map((rt) => (
                                  <option key={rt.id} value={rt.id}>
                                    {rt.name} ({rt.columns.length} cols)
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        ) : null}

                        {canLoadFromMatterDrafts ? (
                          <div
                            className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3"
                            data-testid="load-from-matter-drafts-box"
                          >
                            <Label htmlFor="share-matter-draft-select">
                              Load from Matter drafts
                            </Label>
                            <select
                              id="share-matter-draft-select"
                              data-testid="share-matter-draft-select"
                              className="mt-1 h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                              value={selectedMatterDraftId}
                              disabled={loadingDraftBody}
                              onChange={(e) =>
                                void handleSelectMatterDraft(e.target.value)
                              }
                            >
                              <option value="">
                                {loadingDraftBody
                                  ? "Loading draft…"
                                  : "Select a Matter draft to populate title and content…"}
                              </option>
                              {availableMatterDrafts.map((dr) => (
                                <option key={dr.id} value={dr.id}>
                                  {dr.title} ({enumLabel(dr.status)})
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : null}

                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <Label htmlFor="share-item-title">Title</Label>
                            <Input
                              id="share-item-title"
                              data-testid="share-item-title"
                              placeholder="e.g. SPA Clause 14 Indemnity Cap Matrix"
                              value={itemTitle}
                              onChange={(e) => setItemTitle(e.target.value)}
                              required
                            />
                          </div>
                          <div>
                            <Label htmlFor="share-item-clause">
                              Clause reference (optional)
                            </Label>
                            <Input
                              id="share-item-clause"
                              placeholder="e.g. Clause 14.2(b)"
                              value={itemClauseRef}
                              onChange={(e) => setItemClauseRef(e.target.value)}
                            />
                          </div>
                        </div>
                        <div>
                          <Label htmlFor="share-item-content">
                            Scoped content / Vault table extract
                          </Label>
                          <Textarea
                            id="share-item-content"
                            data-testid="share-item-content"
                            rows={3}
                            placeholder="Paste scoped clause text or Vault tabular summary to share into this room..."
                            value={itemContent}
                            onChange={(e) => setItemContent(e.target.value)}
                            required={itemType !== "vault_review_table"}
                          />
                        </div>
                        <Button
                          type="submit"
                          size="sm"
                          disabled={shareItemMutation.isPending}
                          data-testid="share-item-submit"
                        >
                          <FileSpreadsheet className="h-4 w-4" aria-hidden />
                          Share into client space
                        </Button>
                      </form>

                      {/* Shared Items List + Inline Per-Item Bilateral Redline Comments */}
                      <div className="space-y-4">
                        <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                          Shared room items &amp; bilateral redline threads (
                          {activeSpace.items.length})
                        </h3>
                        {activeSpace.items.map((item) => {
                          const topLevelComments = (
                            (activeSpace as SharedClientSpaceDetailResponse & {
                              comments?: SharedSpaceCommentRecord[];
                            }).comments ?? []
                          ).filter((c) => c.item_id === item.item_id);
                          const commentsById = new Map<string, SharedSpaceCommentRecord>();
                          for (const c of [...(item.comments ?? []), ...topLevelComments]) {
                            commentsById.set(c.comment_id, c);
                          }
                          const itemComments = [...commentsById.values()];
                          const isReplyingHere = replyingItemId === item.item_id;

                          return (
                            <div
                              key={item.item_id}
                              className="space-y-3 rounded-md border border-[var(--color-line)] p-4"
                              data-testid={`shared-item-${item.item_id}`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <FileText className="h-4 w-4" aria-hidden />
                                  <span className="font-semibold text-[var(--color-ink)]">
                                    {item.title}
                                  </span>
                                  {item.clause_ref ? (
                                    <Badge tone="neutral">{item.clause_ref}</Badge>
                                  ) : null}
                                </div>
                                <div className="flex items-center gap-2">
                                  <Badge
                                    tone={
                                      item.status === "agreed" ? "success" : "brand"
                                    }
                                  >
                                    {enumLabel(item.status)}
                                  </Badge>
                                  {item.turnaround_due_on ? (
                                    <span className="text-xs text-[var(--color-mute)]">
                                      Due {formatLegalDate(item.turnaround_due_on)}
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                              <p className="whitespace-pre-line text-sm text-[var(--color-ink-2)]">
                                {item.content_text}
                              </p>
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="text-xs text-[var(--color-mute)]">
                                  Shared by {item.shared_by_name} ({item.shared_by_side})
                                  on {formatLegalDateTime(item.shared_at)}
                                </p>
                                {!isReplyingHere ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => setReplyingItemId(item.item_id)}
                                    data-testid={`open-reply-${item.item_id}`}
                                  >
                                    <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden />
                                    Reply or propose redline
                                  </Button>
                                ) : null}
                              </div>

                              {itemComments.length > 0 ? (
                                <div className="space-y-2 border-t border-[var(--color-line)] pt-3">
                                  {itemComments.map((c) => (
                                    <div
                                      key={c.comment_id}
                                      className="rounded bg-[var(--color-bg-2)] p-2.5 text-xs"
                                    >
                                      <div className="flex items-center justify-between">
                                        <span className="font-semibold">
                                          {c.author_name} ({enumLabel(c.author_side)})
                                        </span>
                                        <Badge tone="warning">{enumLabel(c.stance)}</Badge>
                                      </div>
                                      <p className="mt-1 text-[var(--color-ink)]">
                                        {c.body}
                                      </p>
                                      {c.proposed_redline_text ? (
                                        <p className="mt-1 tabular-nums text-[var(--color-brand-700)]">
                                          Proposed redline: {c.proposed_redline_text}
                                        </p>
                                      ) : null}
                                    </div>
                                  ))}
                                </div>
                              ) : null}

                              {isReplyingHere ? (
                                <form
                                  className="space-y-3 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3"
                                  onSubmit={(e) => handlePostCommentForItem(e, item.item_id)}
                                  data-testid={`inline-comment-form-${item.item_id}`}
                                >
                                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--color-ink)]">
                                    <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden />
                                    Reply or propose redline on {item.title}
                                  </div>
                                  <div className="grid gap-3 sm:grid-cols-2">
                                    <div>
                                      <Label htmlFor={`comment-stance-${item.item_id}`}>
                                        Negotiation stance
                                      </Label>
                                      <select
                                        id={`comment-stance-${item.item_id}`}
                                        data-testid="comment-stance"
                                        className="mt-1 h-9 w-full rounded-md border border-[var(--color-line)] bg-white px-2.5 text-xs"
                                        value={commentStance}
                                        onChange={(e) =>
                                          setCommentStance(
                                            e.target.value as SharedCommentStance,
                                          )
                                        }
                                      >
                                        <option value="counter_redline">
                                          Counter-redline
                                        </option>
                                        <option value="accept">Accept clause</option>
                                        <option value="comment">Comment</option>
                                        <option value="escalate">Escalate to GC</option>
                                      </select>
                                    </div>
                                    <div>
                                      <Label htmlFor={`comment-proposed-redline-${item.item_id}`}>
                                        Proposed redline wording (optional)
                                      </Label>
                                      <Input
                                        id={`comment-proposed-redline-${item.item_id}`}
                                        data-testid="comment-proposed-redline"
                                        placeholder="e.g. Cap aggregate indemnity at 100% of Consideration"
                                        value={commentRedline}
                                        onChange={(e) => setCommentRedline(e.target.value)}
                                      />
                                    </div>
                                  </div>
                                  <div>
                                    <Label htmlFor={`comment-body-input-${item.item_id}`}>
                                      Comment / rationale
                                    </Label>
                                    <Textarea
                                      id={`comment-body-input-${item.item_id}`}
                                      data-testid="comment-body-input"
                                      rows={2}
                                      placeholder="Explain commercial fallback rationale..."
                                      value={commentBody}
                                      onChange={(e) => setCommentBody(e.target.value)}
                                      required
                                    />
                                  </div>
                                  <Button
                                    type="submit"
                                    size="sm"
                                    variant="secondary"
                                    disabled={addCommentMutation.isPending}
                                    data-testid="post-comment-submit"
                                  >
                                    Post redline reply
                                  </Button>
                                </form>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    </CardContent>
                  </Card>
                </>
              )}
            </div>
          </div>
        </TabsContent>

        <TabsContent value="gc-panel" className="space-y-6">
          {gcPanel ? (
            <div className="space-y-6" data-testid="gc-panel-dashboard">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Card boxed>
                  <CardContent className="pt-4">
                    <div className="text-xs text-[var(--color-mute)]">
                      Active shared matters
                    </div>
                    <div className="mt-1 text-2xl font-bold text-[var(--color-ink)]">
                      {gcPanel.active_shared_matters_count}
                    </div>
                    <div className="mt-1 text-xs text-[var(--color-mute)]">
                      Across {gcPanel.active_shared_spaces_count} client space(s) ·
                      As of {formatLegalDate(gcPanel.as_of_date)}
                    </div>
                  </CardContent>
                </Card>

                <Card boxed>
                  <CardContent className="pt-4">
                    <div className="text-xs text-[var(--color-mute)]">
                      Outside counsel panel
                    </div>
                    <div className="mt-1 text-2xl font-bold text-[var(--color-ink)]">
                      {gcPanel.outside_counsel_firms_count} firms
                    </div>
                    <div className="mt-1 text-xs text-[var(--color-mute)]">
                      Avg turnaround: {gcPanel.avg_redline_turnaround_hours}h
                    </div>
                  </CardContent>
                </Card>

                <Card boxed>
                  <CardContent className="pt-4">
                    <div className="text-xs text-[var(--color-mute)]">
                      Deliverable turnaround SLA
                    </div>
                    <div className="mt-1 text-2xl font-bold text-[var(--color-ink)]">
                      {gcPanel.on_track_sla_pct}% on-track
                    </div>
                    <div className="mt-1 text-xs text-[var(--color-mute)]">
                      {gcPanel.pending_deliverables_count} pending ·{" "}
                      {gcPanel.overdue_deliverables_count} overdue
                    </div>
                  </CardContent>
                </Card>

                <Card boxed>
                  <CardContent className="pt-4">
                    <div className="text-xs text-[var(--color-mute)]">
                      Outside counsel spend
                    </div>
                    <div className="mt-1 text-2xl font-bold text-[var(--color-ink)]">
                      {formatInrMinor(
                        gcPanel.spend_summary.total_billed_minor,
                        gcPanel.spend_summary.currency,
                      )}
                    </div>
                    <div className="mt-1 text-xs text-[var(--color-mute)]">
                      {gcPanel.spend_summary.utilization_pct}% of{" "}
                      {formatInrMinor(
                        gcPanel.spend_summary.total_budget_minor,
                        gcPanel.spend_summary.currency,
                      )}{" "}
                      budget
                    </div>
                  </CardContent>
                </Card>
              </div>

              <div className="grid gap-6 lg:grid-cols-2">
                <Card boxed>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <Building2 className="h-4 w-4" aria-hidden />
                      Panel outside counsel firms
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {gcPanel.firms.length === 0 ? (
                      <p className="text-xs text-[var(--color-mute)]">
                        No panel outside counsel firms registered yet.
                      </p>
                    ) : (
                      gcPanel.firms.map((firm) => (
                        <div
                          key={firm.counsel_id}
                          className="flex items-center justify-between rounded-md border border-[var(--color-line)] p-3 text-sm"
                        >
                          <div>
                            <div className="font-semibold text-[var(--color-ink)]">
                              {firm.firm_name}
                            </div>
                            <div className="text-xs text-[var(--color-mute)]">
                              {firm.firm_city || "India"} ·{" "}
                              {firm.active_assignments} active matter(s)
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="font-semibold">
                              {formatInrMinor(firm.billed_minor, firm.currency)}
                            </div>
                            <Badge tone="success">{enumLabel(firm.panel_status)}</Badge>
                          </div>
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>

                <Card boxed>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <ShieldCheck className="h-4 w-4" aria-hidden />
                      Pending shared deliverables &amp; redlines
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {gcPanel.pending_deliverables.length === 0 ? (
                      <div className="flex items-center gap-2 text-xs text-[var(--color-mute)]">
                        <CheckCircle2 className="h-4 w-4" aria-hidden />
                        All shared deliverables and clause redlines are agreed.
                      </div>
                    ) : (
                      gcPanel.pending_deliverables.map((deliv) => (
                        <div
                          key={deliv.item_id}
                          className="flex items-center justify-between rounded-md border border-[var(--color-line)] p-3 text-sm"
                        >
                          <div>
                            <div className="font-semibold text-[var(--color-ink)]">
                              {deliv.title}
                            </div>
                            <div className="text-xs text-[var(--color-mute)]">
                              {deliv.space_name} · Due{" "}
                              {formatLegalDate(deliv.turnaround_due_on)}
                            </div>
                          </div>
                          <Badge
                            tone={deliv.is_overdue ? "warning" : "brand"}
                          >
                            {deliv.is_overdue ? "Overdue SLA" : enumLabel(deliv.status)}
                          </Badge>
                        </div>
                      ))
                    )}
                  </CardContent>
                </Card>
              </div>
            </div>
          ) : (
            <p className="text-sm text-[var(--color-mute)]">
              Loading cross-firm GC panel metrics...
            </p>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
