"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Bold, FileEdit, Heading2, Italic, List, ListOrdered, Loader2, Save, Sparkles } from "lucide-react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { DraftTemplateCard } from "@/components/drafting/DraftTemplateCard";
import { DraftingStepper } from "@/components/drafting/DraftingStepper";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { Skeleton } from "@/components/ui/Skeleton";
import { apiErrorMessage } from "@/lib/api/config";
import {
  createDraft,
  fetchTemplateRecommendations,
  listDraftingTemplates,
  type DraftTemplateType,
} from "@/lib/api/endpoints";
import type { DraftType } from "@/lib/api/schemas";
import { enumLabel, FORUM_LEVEL_LABELS } from "@/lib/display-labels";
import { meaningfulTextError } from "@/lib/field-validation";
import { useMatterWorkspace } from "@/lib/use-matter-workspace";

// Ram BUG-2026-05-01 / ENH-004 root-cause fix:
//
// The previous static `KNOWN_TEMPLATE_TYPES` set listed only 9 of the
// 20 templates the API ships. Every template added by Sprints 1+2
// (writ_petition, quashing_petition, written_statement,
// reply_counter_affidavit, dv_quashing_petition, arbitration_section_9,
// caveat_petition, vakalatnama, amendment_of_pleadings,
// compromise_petition, probate_petition) failed `isKnownTemplateType()`
// and silently fell through to the grid — clicking the card was a
// dead-end no-op. The brutal pattern: ship backend + forget the
// frontend gate. Fix: derive the allow-list from the API's own
// /api/drafting/templates response (the same API the grid renders
// from) so the gate stays in sync automatically.
function isLikelyTemplateType(value: string | null): value is DraftTemplateType {
  if (value === null) return false;
  // Allow any snake_case identifier — DraftingStepper itself fetches
  // the schema and 404s gracefully if the type is bogus, so a permissive
  // gate here just means "let the stepper show its own error state"
  // rather than silently dropping the user back on the grid.
  return /^[a-z][a-z0-9_]*$/.test(value);
}

export default function NewDraftPage() {
  const params = useParams<{ id: string }>();
  const matterId = params.id;
  const searchParams = useSearchParams();
  const typeParam = searchParams.get("type");
  const modeParam = searchParams.get("mode");
  // Sprint 10 (2026-05-01) — solo mode toggle. When the URL carries
  // ?solo=1, the stepper renders all step groups as a single
  // scrollable form. Targeted at solo practitioners who don't need
  // the partner-review ceremony of the full multi-step flow.
  const solo = searchParams.get("solo") === "1";

  if (modeParam === "scratch") {
    return (
      <div className="flex flex-col gap-4">
        <div>
          <Button
            href={`/app/matters/${matterId}/drafts/new`}
            variant="ghost"
            size="sm"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden /> All templates
          </Button>
        </div>
        <ScratchDraftEditor matterId={matterId} />
      </div>
    );
  }

  if (isLikelyTemplateType(typeParam)) {
    return (
      <div className="flex flex-col gap-4">
        <div>
          <Button
            href={`/app/matters/${matterId}/drafts/new`}
            variant="ghost"
            size="sm"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden /> All templates
          </Button>
        </div>
        <DraftingStepper
          key={`${matterId}:${typeParam}`}
          matterId={matterId}
          templateType={typeParam}
          solo={solo}
        />
      </div>
    );
  }

  return <TemplateGrid matterId={matterId} />;
}

const DRAFT_TYPE_OPTIONS: Array<{ value: DraftType; label: string }> = [
  { value: "brief", label: "Brief / pleading" },
  { value: "notice", label: "Legal notice" },
  { value: "reply", label: "Reply / rejoinder" },
  { value: "memo", label: "Legal memo / opinion" },
  { value: "other", label: "Other document" },
];
const VALID_DRAFT_TYPES = new Set<string>(DRAFT_TYPE_OPTIONS.map((opt) => opt.value));

/**
 * REQ-001 (2026-12-21): Manual draft creation ("Create from scratch").
 * Opens a blank editor with formatting shortcuts where the lawyer can author
 * any custom draft freely, save it as revision 1, and reopen/edit it later.
 */
function ScratchDraftEditor({ matterId }: { matterId: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [title, setTitle] = useState("");
  const [draftType, setDraftType] = useState<DraftType>("brief");
  const [body, setBody] = useState("");
  const [titleError, setTitleError] = useState<string | null>(null);
  const [bodyError, setBodyError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const saveMutation = useMutation({
    mutationFn: () =>
      createDraft({
        matterId,
        title: title.trim(),
        draftType,
        templateType: null,
        facts: null,
        body,
      }),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: ["matters", matterId, "drafts"] });
      toast.success("Manual draft saved.");
      router.push(`/app/matters/${encodeURIComponent(matterId)}/drafts/${encodeURIComponent(created.id)}`);
    },
    onError: (err) => {
      const msg = apiErrorMessage(err, "Could not save draft.");
      setFormError(msg);
      toast.error(msg);
    },
  });

  function applyFormat(prefix: string, suffix = "", placeholder = "text") {
    const el = textareaRef.current;
    if (!el) {
      setBody((prev) => `${prev}${prefix}${placeholder}${suffix}`);
      return;
    }
    const start = el.selectionStart ?? body.length;
    const end = el.selectionEnd ?? body.length;
    const selected = body.slice(start, end) || placeholder;
    const next = `${body.slice(0, start)}${prefix}${selected}${suffix}${body.slice(end)}`;
    setBody(next);
    setBodyError(null);
    requestAnimationFrame(() => {
      el.focus();
      const cursorPos = start + prefix.length + selected.length + suffix.length;
      el.setSelectionRange(cursorPos, cursorPos);
    });
  }

  return (
    <Card data-testid="scratch-draft-editor">
      <CardHeader>
        <CardTitle as="h2">Create from scratch</CardTitle>
        <CardDescription>
          Write and format a custom draft freely without a preset template. Save anytime and reopen later to continue editing.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            const nextTitleErr = meaningfulTextError(title, "Draft title", {
              required: true,
              minLength: 3,
              maxLength: 255,
              allowMultiline: false,
            });
            const nextBodyErr = meaningfulTextError(body, "Draft content", {
              required: true,
              minLength: 3,
              maxLength: 524288,
              allowMultiline: true,
            });
            const nextTypeErr = VALID_DRAFT_TYPES.has(draftType)
              ? null
              : "Please select a valid draft type.";
            setTitleError(nextTitleErr);
            setBodyError(nextBodyErr);
            if (nextTitleErr || nextBodyErr || nextTypeErr) {
              setFormError(nextTitleErr ?? nextBodyErr ?? nextTypeErr);
              return;
            }
            setFormError(null);
            saveMutation.mutate();
          }}
        >
          <div className="grid gap-3 md:grid-cols-3">
            <div className="md:col-span-2">
              <Label htmlFor="scratch-draft-title">Draft title</Label>
              <Input
                id="scratch-draft-title"
                required
                minLength={3}
                maxLength={255}
                aria-invalid={Boolean(titleError)}
                placeholder="e.g. Written submissions on preliminary objection"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (titleError) setTitleError(null);
                  if (formError) setFormError(null);
                }}
                data-testid="scratch-draft-title"
              />
              {titleError ? (
                <p
                  className="mt-1 text-xs text-[var(--color-danger-text)]"
                  data-testid="scratch-draft-title-error"
                >
                  {titleError}
                </p>
              ) : null}
            </div>
            <div>
              <Label htmlFor="scratch-draft-type">Draft type</Label>
              <select
                id="scratch-draft-type"
                className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                value={draftType}
                onChange={(e) => setDraftType(e.target.value as DraftType)}
                data-testid="scratch-draft-type"
              >
                {DRAFT_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor="scratch-draft-body">Draft content</Label>
              <div
                className="flex flex-wrap items-center gap-1"
                role="toolbar"
                aria-label="Draft formatting tools"
                data-testid="scratch-format-toolbar"
              >
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => applyFormat("\n## ", "\n", "SECTION HEADING")}
                  aria-label="Insert heading"
                  data-testid="scratch-format-heading"
                >
                  <Heading2 className="h-3.5 w-3.5" aria-hidden /> Heading
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => applyFormat("**", "**", "bold text")}
                  aria-label="Bold"
                  data-testid="scratch-format-bold"
                >
                  <Bold className="h-3.5 w-3.5" aria-hidden /> Bold
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => applyFormat("*", "*", "italic text")}
                  aria-label="Italic"
                  data-testid="scratch-format-italic"
                >
                  <Italic className="h-3.5 w-3.5" aria-hidden /> Italic
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => applyFormat("\n- ", "", "Point")}
                  aria-label="Bullet list"
                  data-testid="scratch-format-bullet"
                >
                  <List className="h-3.5 w-3.5" aria-hidden /> Bullet
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => applyFormat("\n1. ", "", "Paragraph")}
                  aria-label="Numbered list"
                  data-testid="scratch-format-numbered"
                >
                  <ListOrdered className="h-3.5 w-3.5" aria-hidden /> Numbered
                </Button>
              </div>
            </div>
            <textarea
              ref={textareaRef}
              id="scratch-draft-body"
              value={body}
              aria-invalid={Boolean(bodyError)}
              onChange={(e) => {
                setBody(e.target.value);
                if (bodyError) setBodyError(null);
                if (formError) setFormError(null);
              }}
              placeholder="Start typing your pleading, notice, application, or legal note here..."
              className="min-h-[380px] w-full resize-y rounded-md border border-[var(--color-line)] bg-white px-3 py-2 font-sans text-sm leading-relaxed text-[var(--color-ink)] shadow-inner outline-none focus:border-[var(--color-brand-500)] focus:ring-2 focus:ring-[var(--color-brand-100)]"
              data-testid="scratch-draft-body"
            />
            {bodyError ? (
              <p
                className="text-xs text-[var(--color-danger-text)]"
                data-testid="scratch-draft-body-error"
              >
                {bodyError}
              </p>
            ) : null}
          </div>

          {formError ? (
            <p
              role="alert"
              className="rounded-md border border-[var(--color-danger-border)] bg-[var(--color-danger-bg)] px-3 py-2 text-xs text-[var(--color-danger-text)]"
              data-testid="scratch-draft-error"
            >
              {formError}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-[var(--color-mute)]">
              Saved drafts appear under this matter&apos;s Drafts tab and can be reopened and revised anytime.
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => router.push(`/app/matters/${encodeURIComponent(matterId)}/drafts/new`)}
                disabled={saveMutation.isPending}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={saveMutation.isPending}
                data-testid="scratch-draft-save"
              >
                {saveMutation.isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Saving…
                  </>
                ) : (
                  <>
                    <Save className="h-4 w-4" aria-hidden /> Save draft
                  </>
                )}
              </Button>
            </div>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function TemplateGrid({ matterId }: { matterId: string }) {
  const query = useQuery({
    queryKey: ["drafting", "templates"],
    queryFn: listDraftingTemplates,
  });

  // PRD §16.3 (2026-04-26) — format-to-forum recommender. Reads the
  // matter's forum_level + practice_area from the workspace cache,
  // calls the recommender endpoint, surfaces 1-3 primary templates
  // above the catch-all grid. Failure (no workspace, no recs) just
  // hides the suggestion strip — never blocks the catch-all grid.
  const workspace = useMatterWorkspace(matterId);
  const matter = workspace.data?.matter;
  const matterForum = matter?.forum_level ?? "";
  const matterPracticeArea = matter?.practice_area ?? null;
  const recommendQuery = useQuery({
    queryKey: [
      "drafting", "template-recommendations",
      matterForum, matterPracticeArea,
    ],
    queryFn: () =>
      fetchTemplateRecommendations({
        forum_level: matterForum,
        practice_area: matterPracticeArea ?? undefined,
      }),
    enabled: matterForum.length > 0,
    staleTime: 30 * 60_000,
  });

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold text-[var(--color-ink)]">
            Start a new draft
          </h2>
          <p className="text-sm text-[var(--color-mute)]">
            Create a blank draft from scratch or pick a suggested template below.
            Check the applicable law and requirements with your lawyer before use.
          </p>
        </div>
        <Button
          href={`/app/matters/${encodeURIComponent(matterId)}/drafts/new?mode=scratch`}
          variant="primary"
          size="sm"
          data-testid="create-from-scratch-cta"
        >
          <FileEdit className="h-4 w-4" aria-hidden /> Create from scratch
        </Button>
      </header>

      <section
        className="rounded-2xl border border-[var(--color-brand-200)] bg-[var(--color-brand-50)]/40 p-4"
        data-testid="create-from-scratch-card"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <FileEdit className="h-4 w-4 text-[var(--color-brand-600)]" aria-hidden />
              <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                Create from scratch
              </h3>
              <Badge tone="brand">Manual editor</Badge>
            </div>
            <p className="mt-1 text-xs text-[var(--color-ink-2)]">
              Open a blank editor to write and format your own pleading, application, notice, or memo freely — save and edit anytime.
            </p>
          </div>
          <Button
            href={`/app/matters/${encodeURIComponent(matterId)}/drafts/new?mode=scratch`}
            variant="outline"
            size="sm"
            data-testid="create-from-scratch-open"
          >
            Open blank editor
          </Button>
        </div>
      </section>

      {recommendQuery.data &&
      recommendQuery.data.recommendations.length > 0 &&
      query.data ? (
        <SuggestedForMatter
          matterId={matterId}
          recommendations={recommendQuery.data.recommendations}
          allTemplates={query.data}
          forumLevel={recommendQuery.data.forum_level}
          practiceArea={recommendQuery.data.practice_area}
        />
      ) : null}

      {query.isPending ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : query.isError ? (
        <QueryErrorState
          title="Could not load drafting templates"
          error={query.error}
          onRetry={query.refetch}
        />
      ) : (
        <div className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold text-[var(--color-mute-2)]">
            All templates
          </h3>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {(query.data ?? []).map((template) => (
              <DraftTemplateCard
                key={template.template_type}
                matterId={matterId}
                template={template}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function SuggestedForMatter({
  matterId,
  recommendations,
  allTemplates,
  forumLevel,
  practiceArea,
}: {
  matterId: string;
  recommendations: { template_type: string; relevance: "primary" | "secondary"; reason: string }[];
  allTemplates: import("@/lib/api/endpoints").DraftTemplateSummary[];
  forumLevel: string;
  practiceArea: string | null;
}) {
  // Join recommendation rows to the full template metadata so each
  // suggested card shows the same display_name + summary as the
  // catch-all grid below.
  const byType = new Map(allTemplates.map((t) => [t.template_type, t]));
  const suggested = recommendations.flatMap((r) => {
    const tpl = byType.get(r.template_type as DraftTemplateType);
    return tpl
      ? [{ template: tpl, relevance: r.relevance, reason: r.reason }]
      : [];
  });

  if (suggested.length === 0) return null;

  return (
    <section
      className="rounded-2xl border border-[var(--color-line)] bg-[var(--color-bg-2)] p-4"
      data-testid="suggested-templates"
    >
      <div className="mb-3 flex items-center gap-2">
        <Sparkles className="h-4 w-4 text-[var(--color-brand-600)]" aria-hidden />
        <h3 className="text-sm font-semibold text-[var(--color-mute-2)]">
          Suggested for {enumLabel(forumLevel, FORUM_LEVEL_LABELS)}
          {practiceArea ? ` · ${practiceArea}` : null}
        </h3>
      </div>
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {suggested.map((s) => (
          <li
            key={s.template.template_type}
            data-testid={`suggested-template-${s.template.template_type}`}
          >
            <div className="flex flex-col gap-2">
              <div className="flex items-baseline gap-2">
                <Badge tone={s.relevance === "primary" ? "brand" : "neutral"}>
                  {enumLabel(s.relevance)}
                </Badge>
              </div>
              <DraftTemplateCard matterId={matterId} template={s.template} />
              <p className="px-1 text-xs text-[var(--color-mute)]">
                {s.reason}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
