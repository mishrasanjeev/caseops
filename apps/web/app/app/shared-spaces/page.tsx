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
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { enumLabel } from "@/lib/display-labels";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { PageHeader } from "@/components/ui/PageHeader";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage } from "@/lib/api/config";
import {
  addSharedSpaceComment,
  addSharedSpaceItem,
  askSharedSpace,
  createSharedSpace,
  getGcPanelDashboard,
  getSharedSpaceDetail,
  listSharedSpaces,
  type SharedActorSide,
  type SharedCommentStance,
  type SharedItemType,
  type SharedSpaceAskResponse,
} from "@/lib/api/enterprise-spaces";
import { formatLegalDate, formatLegalDateTime } from "@/lib/dates";

function formatInrMinor(minorUnits: number, currency = "INR"): string {
  const major = minorUnits / 100;
  return `${currency} ${major.toLocaleString("en-IN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

export default function SharedClientSpacesPage() {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<"rooms" | "gc-panel">("rooms");
  const [selectedSpaceId, setSelectedSpaceId] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Create Space state
  const [newName, setNewName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newMatterId, setNewMatterId] = useState("");
  const [allowUploads, setAllowUploads] = useState(true);
  const [allowAiQa, setAllowAiQa] = useState(true);
  const [requireMfa, setRequireMfa] = useState(false);

  // Share Item state
  const [itemType, setItemType] = useState<SharedItemType>("document");
  const [itemTitle, setItemTitle] = useState("");
  const [itemClauseRef, setItemClauseRef] = useState("");
  const [itemSide, setItemSide] = useState<SharedActorSide>("firm");
  const [itemDueOn, setItemDueOn] = useState("");
  const [itemContent, setItemContent] = useState("");

  // Bilateral Comment state
  const [commentItemId, setCommentItemId] = useState("");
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
    if (!selectedSpaceId && spaces.length > 0) {
      setSelectedSpaceId(spaces[0].id);
    }
  }, [selectedSpaceId, spaces]);

  const spaceDetailQuery = useQuery({
    queryKey: ["shared-spaces", "detail", selectedSpaceId],
    queryFn: () => getSharedSpaceDetail(selectedSpaceId as string),
    enabled: Boolean(selectedSpaceId),
  });

  useEffect(() => {
    const firstItem = spaceDetailQuery.data?.items?.[0];
    if (firstItem && !commentItemId) {
      setCommentItemId(firstItem.item_id);
    }
  }, [spaceDetailQuery.data, commentItemId]);

  const createSpaceMutation = useMutation({
    mutationFn: () =>
      createSharedSpace({
        name: newName.trim(),
        description: newDescription.trim() || null,
        matter_id: newMatterId.trim() || null,
        allow_client_uploads: allowUploads,
        allow_shared_ai_qa: allowAiQa,
        require_portal_mfa: requireMfa,
      }),
    onSuccess: (created) => {
      setErrorBanner(null);
      setNewName("");
      setNewDescription("");
      setNewMatterId("");
      setSelectedSpaceId(created.id);
      void queryClient.invalidateQueries({ queryKey: ["shared-spaces"] });
    },
    onError: (err) => {
      setErrorBanner(apiErrorMessage(err, "Could not create shared space."));
    },
  });

  const shareItemMutation = useMutation({
    mutationFn: () =>
      addSharedSpaceItem(selectedSpaceId as string, {
        item_type: itemType,
        title: itemTitle.trim(),
        clause_ref: itemClauseRef.trim() || null,
        shared_by_side: itemSide,
        turnaround_due_on: itemDueOn || null,
        content_text: itemContent.trim(),
      }),
    onSuccess: (item) => {
      setErrorBanner(null);
      setItemTitle("");
      setItemClauseRef("");
      setItemContent("");
      setCommentItemId(item.item_id);
      void queryClient.invalidateQueries({
        queryKey: ["shared-spaces", "detail", selectedSpaceId],
      });
      void queryClient.invalidateQueries({ queryKey: ["shared-spaces"] });
    },
    onError: (err) => {
      setErrorBanner(apiErrorMessage(err, "Could not share item into room."));
    },
  });

  const addCommentMutation = useMutation({
    mutationFn: () =>
      addSharedSpaceComment(selectedSpaceId as string, {
        item_id: commentItemId,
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
      setErrorBanner(apiErrorMessage(err, "Could not post redline comment."));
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
      setErrorBanner(
        apiErrorMessage(err, "Could not run Space-Scoped Grounded Q&A."),
      );
    },
  });

  const handleCopyIntakeLink = () => {
    const slug = gcPanelQuery.data?.company_slug ?? "workspace";
    const origin =
      typeof window !== "undefined" ? window.location.origin : "https://caseops.in";
    const url = `${origin}/portal/intake?workspace=${encodeURIComponent(slug)}`;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(url);
    }
    setCopiedLink(url);
  };

  const handleCreateSpace = (e: FormEvent) => {
    e.preventDefault();
    if (newName.trim().length < 2) return;
    createSpaceMutation.mutate();
  };

  const handleShareItem = (e: FormEvent) => {
    e.preventDefault();
    if (!selectedSpaceId || !itemTitle.trim() || !itemContent.trim()) return;
    shareItemMutation.mutate();
  };

  const handlePostComment = (e: FormEvent) => {
    e.preventDefault();
    if (!selectedSpaceId || !commentItemId || !commentBody.trim()) return;
    addCommentMutation.mutate();
  };

  const handleAskQuestion = (e: FormEvent) => {
    e.preventDefault();
    if (!selectedSpaceId || questionText.trim().length < 3) return;
    askSpaceMutation.mutate();
  };

  const activeSpace = spaceDetailQuery.data;
  const gcPanel = gcPanelQuery.data;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Phase 5 · Bilateral Collaboration & GC Operations"
        title="Shared Client Spaces & Cross-Firm GC Panel"
        description="Collaborate bilaterally in walled deal & litigation rooms, exchange Vault Review Tables and clause redlines, run room-isolated AI Q&A, and govern outside counsel SLAs."
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={handleCopyIntakeLink}
            data-testid="copy-zero-seat-intake-link"
          >
            <Copy className="h-4 w-4" aria-hidden />
            Copy Zero-Seat Business Intake Link
          </Button>
        }
      />

      {copiedLink ? (
        <div
          className="flex items-center justify-between rounded-md border border-green-200 bg-green-50 px-4 py-2.5 text-xs text-green-900"
          data-testid="copied-intake-link-banner"
        >
          <span>
            Zero-Seat Business Intake URL copied:{" "}
            <code className="font-mono font-semibold">{copiedLink}</code>
          </span>
          <Badge tone="success">Zero Lawyer Seats Consumed</Badge>
        </div>
      ) : null}

      {errorBanner ? (
        <div
          role="alert"
          className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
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
            Shared Deal & Litigation Rooms ({spaces.length})
          </TabsTrigger>
          <TabsTrigger
            value="gc-panel"
            onClick={() => setActiveTab("gc-panel")}
            data-testid="tab-gc-panel"
          >
            Cross-Firm GC Panel Overview
          </TabsTrigger>
        </TabsList>

        <TabsContent value="rooms" className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-12">
            {/* Left column: Create Room + Room Directory */}
            <div className="space-y-4 lg:col-span-4">
              <Card boxed>
                <CardHeader>
                  <CardTitle className="text-base">
                    New Shared Client Space
                  </CardTitle>
                  <CardDescription>
                    Inherits Matter ethical walls & ACLs automatically when linked.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <form className="space-y-3" onSubmit={handleCreateSpace}>
                    <div>
                      <Label htmlFor="space-name-input">Room Name</Label>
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
                      <Label htmlFor="space-desc-input">Scope & Purpose</Label>
                      <Input
                        id="space-desc-input"
                        data-testid="space-desc-input"
                        placeholder="Bilateral SPA schedules & redline review"
                        value={newDescription}
                        onChange={(e) => setNewDescription(e.target.value)}
                      />
                    </div>
                    <div>
                      <Label htmlFor="space-matter-input">
                        Linked Matter ID (optional)
                      </Label>
                      <Input
                        id="space-matter-input"
                        data-testid="space-matter-input"
                        placeholder="Matter UUID for ACL & wall inheritance"
                        value={newMatterId}
                        onChange={(e) => setNewMatterId(e.target.value)}
                      />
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
                        Enable Space-Scoped Grounded AI Q&A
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
                      Create Shared Space
                    </Button>
                  </form>
                </CardContent>
              </Card>

              <Card boxed>
                <CardHeader>
                  <CardTitle className="text-base">Active Rooms</CardTitle>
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
                        onClick={() => {
                          setSelectedSpaceId(sp.id);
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
                  title="Select or create a Shared Client Space"
                  description="Choose a deal room or litigation room on the left to share documents, Vault Review Table snapshots, bilateral redlines, and run Space-Scoped AI Q&A."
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
                            Internal Notes Excluded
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
                      {/* Space-Scoped Grounded AI Q&A */}
                      <div className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] p-4">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--color-ink)]">
                            <Sparkles className="h-4 w-4" aria-hidden />
                            Space-Scoped Grounded AI Q&A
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
                            Ask Room AI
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
                                <span className="text-xs font-semibold uppercase tracking-wider text-[var(--color-mute)]">
                                  Provenance Citations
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
                        <div className="text-sm font-semibold text-[var(--color-ink)]">
                          Share Document, Vault Review Table Snapshot, or Redline
                        </div>
                        <div className="grid gap-3 sm:grid-cols-3">
                          <div>
                            <Label htmlFor="share-item-type">Item Type</Label>
                            <select
                              id="share-item-type"
                              data-testid="share-item-type"
                              className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                              value={itemType}
                              onChange={(e) =>
                                setItemType(e.target.value as SharedItemType)
                              }
                            >
                              <option value="document">Scoped Document</option>
                              <option value="vault_review_table">
                                Vault Review Table Snapshot
                              </option>
                              <option value="clause_redline">
                                Clause Redline Excerpt
                              </option>
                              <option value="deliverable">
                                Outside Counsel Deliverable
                              </option>
                            </select>
                          </div>
                          <div>
                            <Label htmlFor="share-item-side">Shared By</Label>
                            <select
                              id="share-item-side"
                              className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                              value={itemSide}
                              onChange={(e) =>
                                setItemSide(e.target.value as SharedActorSide)
                              }
                            >
                              <option value="firm">Law Firm / In-House</option>
                              <option value="client">Client Counterparty</option>
                              <option value="outside_counsel">
                                Panel Outside Counsel
                              </option>
                            </select>
                          </div>
                          <div>
                            <Label htmlFor="share-item-due">
                              Turnaround SLA Due
                            </Label>
                            <Input
                              id="share-item-due"
                              type="date"
                              value={itemDueOn}
                              onChange={(e) => setItemDueOn(e.target.value)}
                            />
                          </div>
                        </div>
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
                              Clause Reference (optional)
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
                            Scoped Content / Vault Table Extract
                          </Label>
                          <Textarea
                            id="share-item-content"
                            data-testid="share-item-content"
                            rows={3}
                            placeholder="Paste scoped clause text or Vault tabular summary to share into this room..."
                            value={itemContent}
                            onChange={(e) => setItemContent(e.target.value)}
                            required
                          />
                        </div>
                        <Button
                          type="submit"
                          size="sm"
                          disabled={shareItemMutation.isPending}
                          data-testid="share-item-submit"
                        >
                          <FileSpreadsheet className="h-4 w-4" aria-hidden />
                          Share Into Client Space
                        </Button>
                      </form>

                      {/* Shared Items List + Bilateral Redline Comments */}
                      <div className="space-y-4">
                        <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                          Shared Room Items & Bilateral Redline Threads (
                          {activeSpace.items.length})
                        </h3>
                        {activeSpace.items.map((item) => (
                          <div
                            key={item.item_id}
                            className="space-y-2 rounded-md border border-[var(--color-line)] p-4"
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
                            <p className="text-xs text-[var(--color-mute)]">
                              Shared by {item.shared_by_name} ({item.shared_by_side})
                              on {formatLegalDateTime(item.shared_at)}
                            </p>

                            {item.comments.length > 0 ? (
                              <div className="mt-3 space-y-2 border-t border-[var(--color-line)] pt-3">
                                {item.comments.map((c) => (
                                  <div
                                    key={c.comment_id}
                                    className="rounded bg-[var(--color-bg-2)] p-2.5 text-xs"
                                  >
                                    <div className="flex items-center justify-between">
                                      <span className="font-semibold">
                                        {c.author_name} ({c.author_side})
                                      </span>
                                      <Badge tone="warning">{c.stance}</Badge>
                                    </div>
                                    <p className="mt-1 text-[var(--color-ink)]">
                                      {c.body}
                                    </p>
                                    {c.proposed_redline_text ? (
                                      <p className="mt-1 font-mono text-[var(--color-brand-700)]">
                                        Proposed Redline: {c.proposed_redline_text}
                                      </p>
                                    ) : null}
                                  </div>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        ))}

                        {activeSpace.items.length > 0 ? (
                          <form
                            className="space-y-3 rounded-md border border-[var(--color-line)] p-4"
                            onSubmit={handlePostComment}
                          >
                            <div className="flex items-center gap-2 text-sm font-semibold">
                              <MessageSquarePlus className="h-4 w-4" aria-hidden />
                              Post Bilateral Redline Comment
                            </div>
                            <div className="grid gap-3 sm:grid-cols-2">
                              <div>
                                <Label htmlFor="comment-target-item">
                                  Target Shared Item
                                </Label>
                                <select
                                  id="comment-target-item"
                                  data-testid="comment-target-item"
                                  className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                                  value={commentItemId}
                                  onChange={(e) => setCommentItemId(e.target.value)}
                                >
                                  {activeSpace.items.map((it) => (
                                    <option key={it.item_id} value={it.item_id}>
                                      {it.title}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <Label htmlFor="comment-stance">
                                  Negotiation Stance
                                </Label>
                                <select
                                  id="comment-stance"
                                  data-testid="comment-stance"
                                  className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                                  value={commentStance}
                                  onChange={(e) =>
                                    setCommentStance(
                                      e.target.value as SharedCommentStance,
                                    )
                                  }
                                >
                                  <option value="counter_redline">
                                    Counter-Redline
                                  </option>
                                  <option value="accept">Accept Clause</option>
                                  <option value="comment">Comment</option>
                                  <option value="escalate">Escalate to GC</option>
                                </select>
                              </div>
                            </div>
                            <div>
                              <Label htmlFor="comment-proposed-redline">
                                Proposed Redline Wording (optional)
                              </Label>
                              <Input
                                id="comment-proposed-redline"
                                data-testid="comment-proposed-redline"
                                placeholder="e.g. Cap aggregate indemnity at 100% of Consideration"
                                value={commentRedline}
                                onChange={(e) => setCommentRedline(e.target.value)}
                              />
                            </div>
                            <div>
                              <Label htmlFor="comment-body-input">
                                Comment / Rationale
                              </Label>
                              <Textarea
                                id="comment-body-input"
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
                              Post Redline Thread Update
                            </Button>
                          </form>
                        ) : null}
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
                    <div className="text-xs uppercase text-[var(--color-mute)]">
                      Active Shared Matters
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
                    <div className="text-xs uppercase text-[var(--color-mute)]">
                      Outside Counsel Panel
                    </div>
                    <div className="mt-1 text-2xl font-bold text-[var(--color-ink)]">
                      {gcPanel.outside_counsel_firms_count} Firms
                    </div>
                    <div className="mt-1 text-xs text-[var(--color-mute)]">
                      Avg turnaround: {gcPanel.avg_redline_turnaround_hours}h
                    </div>
                  </CardContent>
                </Card>

                <Card boxed>
                  <CardContent className="pt-4">
                    <div className="text-xs uppercase text-[var(--color-mute)]">
                      Deliverable Turnaround SLA
                    </div>
                    <div className="mt-1 text-2xl font-bold text-[var(--color-ink)]">
                      {gcPanel.on_track_sla_pct}% On-Track
                    </div>
                    <div className="mt-1 text-xs text-[var(--color-mute)]">
                      {gcPanel.pending_deliverables_count} pending ·{" "}
                      {gcPanel.overdue_deliverables_count} overdue
                    </div>
                  </CardContent>
                </Card>

                <Card boxed>
                  <CardContent className="pt-4">
                    <div className="text-xs uppercase text-[var(--color-mute)]">
                      Outside Counsel Spend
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
                      Panel Outside Counsel Firms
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
                      Pending Shared Deliverables & Redlines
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
              Loading Cross-Firm GC Panel metrics...
            </p>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
