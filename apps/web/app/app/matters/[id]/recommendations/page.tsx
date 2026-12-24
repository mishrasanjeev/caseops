"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  ClipboardCheck,
  FileQuestion,
  Loader2,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { LegalHandoffBar } from "@/components/research/LegalHandoffBar";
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
import { QueryErrorState } from "@/components/ui/QueryErrorState";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Textarea } from "@/components/ui/Textarea";
import { apiErrorMessage, isApiErrorShape } from "@/lib/api/config";
import {
  generateRecommendation,
  listRecommendations,
  recordRecommendationDecision,
} from "@/lib/api/endpoints";
import type {
  DecisionKind,
  Recommendation,
  RecommendationObjectiveContext,
  RecommendationType,
} from "@/lib/api/schemas";
import { cn } from "@/lib/cn";
import { formatLegalDateTime } from "@/lib/dates";
import { enumLabel } from "@/lib/display-labels";

const TYPE_LABEL: Record<RecommendationType, string> = {
  forum: "Forum",
  authority: "Authority",
  remedy: "Remedy",
  next_best_action: "Next-best action",
  // MOD-LSE-1 (2026-05-03) — strategy renders on its own page
  // (/strategy) but historical strategy rows show up in this list,
  // so the label must exist.
  litigation_strategy: "Strategy",
};

const CONFIDENCE_TONE: Record<string, string> = {
  high: "bg-[var(--color-success-50)] text-[var(--color-success-800)] border-[var(--color-success-200)]",
  medium: "text-[var(--color-warning-700)] border-[var(--color-line)]",
  low: "bg-[var(--color-bg-3)] text-[var(--color-ink-2)] border-[var(--color-line)]",
};

type ObjectiveSelection = RecommendationObjectiveContext | "default";

const OBJECTIVE_OPTIONS: { value: ObjectiveSelection; label: string }[] = [
  { value: "default", label: "Matter status" },
  { value: "litigation_strategy", label: "Litigation strategy" },
  { value: "settlement_strategy", label: "Settlement strategy" },
  { value: "compliance_risk", label: "Compliance risk" },
  { value: "contract_risk", label: "Contract risk" },
  { value: "case_preparation", label: "Case preparation" },
  { value: "appeal_strategy", label: "Appeal strategy" },
  { value: "custom_goal", label: "Lawyer thinking" },
];

type GenerateInput = {
  type: RecommendationType;
  recommendationContext?: RecommendationObjectiveContext | null;
  customGoal?: string | null;
  lawyerThinking?: string | null;
};

const PROGRESS_STAGES = [
  "Gathering matter facts and retrieving verified authorities…",
  "Synthesizing grounded legal options for lawyer review…",
  "Verifying every authority citation against the corpus…",
] as const;

function formatDateTime(value: string): string {
  return formatLegalDateTime(value);
}

function buildRecommendationsHandoffSummary(recs: Recommendation[]): {
  title: string;
  summaryBody: string;
  assistantPrompt: string;
} {
  const lead = recs[0];
  const title =
    recs.length === 1 && lead
      ? `AI Recommendation — ${lead.title}`
      : `AI Recommendations (${recs.length})`;
  const sections = recs.map((rec) => {
    const lines: string[] = [
      `[${TYPE_LABEL[rec.type]}] ${rec.title}`,
      rec.rationale,
    ];
    const primaryOption = rec.options[rec.primary_option_index] ?? rec.options[0];
    if (primaryOption) {
      lines.push(`Primary option: ${primaryOption.label} — ${primaryOption.rationale}`);
      if (primaryOption.supporting_citations.length > 0) {
        lines.push(`Citations: ${primaryOption.supporting_citations.join(", ")}`);
      }
    }
    if (rec.analysis?.suggested_actions && rec.analysis.suggested_actions.length > 0) {
      lines.push(`Suggested actions: ${rec.analysis.suggested_actions.join("; ")}`);
    } else if (rec.next_action) {
      lines.push(`Next action: ${rec.next_action}`);
    }
    return lines.filter(Boolean).join("\n");
  });
  const summaryBody = sections.join("\n\n");
  const assistantPrompt = lead
    ? `Review AI recommendation "${lead.title}" and outline the next procedural steps for this matter.`
    : "Review AI recommendations and outline the next procedural steps for this matter.";
  return { title, summaryBody, assistantPrompt };
}

export default function MatterRecommendationsPage() {
  const params = useParams<{ id: string }>();
  const matterId = params.id;
  const queryClient = useQueryClient();
  const [selectedType, setSelectedType] =
    useState<RecommendationType>("authority");
  const [pendingType, setPendingType] = useState<RecommendationType | null>(null);
  const [progressStage, setProgressStage] = useState(0);
  const [selectedObjective, setSelectedObjective] =
    useState<ObjectiveSelection>("default");
  const [lawyerThinking, setLawyerThinking] = useState("");

  useEffect(() => {
    if (!pendingType) {
      setProgressStage(0);
      return;
    }
    setProgressStage(0);
    const stage1 = window.setTimeout(() => setProgressStage(1), 2500);
    const stage2 = window.setTimeout(() => setProgressStage(2), 7000);
    return () => {
      window.clearTimeout(stage1);
      window.clearTimeout(stage2);
    };
  }, [pendingType]);
  // BUG-016 (Ram 2026-04-26): the backend returns actionable 422 detail
  // when citation grounding fails ("Add more detail to the matter
  // description ... or check corpus coverage before retrying.") but
  // the prior UI only flashed it as a 5-second toast. Persist the last
  // failure as a Card on the page so the user can re-read the
  // guidance and act on it.
  const [lastError, setLastError] = useState<{
    type: RecommendationType;
    message: string;
    problemType: string | null;
  } | null>(null);

  const query = useQuery({
    queryKey: ["matters", matterId, "recommendations"],
    queryFn: () => listRecommendations(matterId),
    enabled: Boolean(matterId),
  });

  const generateMutation = useMutation({
    mutationFn: (input: GenerateInput) =>
      generateRecommendation({ matterId, ...input }),
    onMutate: (input) => {
      setPendingType(input.type);
      setLastError(null); // clear stale guidance when retrying
    },
    onSettled: () => setPendingType(null),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ["matters", matterId, "recommendations"],
      });
      setLastError(null);
      toast.success("Recommendation ready for review");
    },
    onError: (err, input) => {
      // BUG-012 Hari 2026-04-21: previously we hard-coded "Refused on
      // purpose" for EVERY 422 and discarded the backend's actionable
      // detail. Surface the backend's actionable text.
      // BUG-016 Ram 2026-04-26: also persist as a Card (below) so the
      // guidance doesn't disappear with the toast.
      const message = apiErrorMessage(
        err, "Could not generate a recommendation.",
      );
      setLastError({
        type: input.type,
        message,
        problemType: isApiErrorShape(err) ? err.problemType : null,
      });
      toast.error(message);
    },
  });

  const buildGenerateInput = (type: RecommendationType): GenerateInput => {
    const trimmedThinking = lawyerThinking.trim();
    return {
      type,
      recommendationContext:
        selectedObjective === "default" ? null : selectedObjective,
      customGoal: null,
      lawyerThinking: trimmedThinking.length > 0 ? trimmedThinking : null,
    };
  };

  const handleGenerate = (type: RecommendationType) => {
    setSelectedType(type);
    if (selectedObjective === "custom_goal" && lawyerThinking.trim().length === 0) {
      toast.error("Add lawyer thinking before generating.");
      return;
    }
    generateMutation.mutate(buildGenerateInput(type));
  };

  const decisionMutation = useMutation({
    mutationFn: (input: {
      recommendationId: string;
      decision: DecisionKind;
      selectedOptionIndex?: number | null;
    }) => recordRecommendationDecision(input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ["matters", matterId, "recommendations"],
      });
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Could not record decision.")),
  });

  const recommendations = query.data?.recommendations ?? [];
  const aiRecommendations = recommendations.filter(
    (rec) => rec.type !== "litigation_strategy",
  );

  return (
    <div className="flex flex-col gap-5">
      {lastError ? (
        <Card
          className="border-[var(--color-line)]"
          data-testid="recommendation-last-error"
        >
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-[var(--color-warning-900)]">
              <XCircle className="h-4 w-4" aria-hidden />
              {lastError.problemType === "llm_quota_exhausted"
                ? `${TYPE_LABEL[lastError.type]} generation is temporarily unavailable`
                : `${TYPE_LABEL[lastError.type]} generation needs more grounding`}
            </CardTitle>
            <CardDescription className="text-[var(--color-warning-800)]">
              {lastError.message}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              data-testid="recommendation-retry-from-banner"
              onClick={() => {
                setSelectedType(lastError.type);
                generateMutation.mutate(buildGenerateInput(lastError.type));
              }}
              disabled={generateMutation.isPending}
            >
              Try again
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setLastError(null)}
              data-testid="recommendation-dismiss-banner"
            >
              Dismiss
            </Button>
          </CardContent>
        </Card>
      ) : null}
      <Card>
        <CardHeader className="flex-row items-start justify-between gap-4">
          <div>
            <CardTitle>AI recommendations</CardTitle>
            <CardDescription>
              System-generated decision support with verified citations. These
              rows are not lawyer-owned strategy work product.
            </CardDescription>
          </div>
          <div className="flex w-full flex-col gap-3 md:max-w-3xl">
            <label className="flex flex-col gap-1 text-xs font-medium text-[var(--color-mute)]">
              What are you thinking or planning for this matter?
              <Textarea
                value={lawyerThinking}
                maxLength={1200}
                onChange={(event) => setLawyerThinking(event.target.value)}
                data-testid="recommendation-lawyer-thinking"
                placeholder="Example: I am planning to skip filing a reply on the next hearing date."
                className="min-h-24"
              />
            </label>
            <div className="flex max-w-72 flex-col gap-3">
              <label className="flex flex-col gap-1 text-xs font-medium text-[var(--color-mute)]">
                Objective
                <select
                  value={selectedObjective}
                  onChange={(event) =>
                    setSelectedObjective(event.target.value as ObjectiveSelection)
                  }
                  data-testid="recommendation-objective-select"
                  className="h-10 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm text-[var(--color-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)] focus-visible:ring-offset-1"
                >
                  {OBJECTIVE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
            <GenerateButton
              type="authority"
              label="Authority"
              isActive={selectedType === "authority"}
              pendingType={pendingType}
              disabled={generateMutation.isPending}
              onClick={() => handleGenerate("authority")}
              testId="generate-authority-recommendation"
            />
            <GenerateButton
              type="forum"
              label="Forum"
              isActive={selectedType === "forum"}
              pendingType={pendingType}
              disabled={generateMutation.isPending}
              onClick={() => handleGenerate("forum")}
              testId="generate-forum-recommendation"
            />
            <GenerateButton
              type="remedy"
              label="Remedy"
              isActive={selectedType === "remedy"}
              pendingType={pendingType}
              disabled={generateMutation.isPending}
              onClick={() => handleGenerate("remedy")}
              testId="generate-remedy-recommendation"
            />
            <GenerateButton
              type="next_best_action"
              label="Next-best action"
              isActive={selectedType === "next_best_action"}
              pendingType={pendingType}
              disabled={generateMutation.isPending}
              onClick={() => handleGenerate("next_best_action")}
              testId="generate-nba-recommendation"
            />
            </div>
            {generateMutation.isPending && pendingType ? (
              <div
                role="status"
                aria-live="polite"
                data-testid="recommendation-progress"
                className="flex flex-col gap-1.5 rounded-md border border-[var(--color-brand-100)] bg-[var(--color-brand-50)] px-3 py-2.5 text-xs text-[var(--color-brand-700)]"
              >
                <div className="flex items-center justify-between gap-2 font-medium">
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    Preparing {TYPE_LABEL[pendingType].toLowerCase()} recommendation
                  </span>
                  <span className="tabular-nums">
                    Step {progressStage + 1} of {PROGRESS_STAGES.length}
                  </span>
                </div>
                <p className="text-[var(--color-ink-2)]">
                  {PROGRESS_STAGES[progressStage]}
                </p>
              </div>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="py-5 text-sm text-[var(--color-mute)]">
          {query.isPending ? (
            "Loading recommendations…"
          ) : query.isError ? (
            <QueryErrorState
              title="Could not load recommendations"
              error={query.error}
              onRetry={query.refetch}
            />
          ) : aiRecommendations.length === 0 ? (
            <EmptyState
              icon={ClipboardCheck}
              title="No AI recommendations yet"
              description="Generate citation-grounded decision support from the retrieved authorities. Outputs remain review-required until a human decision."
            />
          ) : (
            <div className="flex items-center gap-2 text-xs">
              <ShieldCheck
                className="h-4 w-4 text-[var(--color-brand-600)]"
                aria-hidden
              />
              AI support below is evidence-aware and remains separate from the Strategy Plan.
            </div>
          )}
        </CardContent>
      </Card>

      <p
        className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg)] px-3 py-2 text-xs text-[var(--color-mute)]"
        data-testid="ai-recommendations-disclaimer"
      >
        Accepting, rejecting, or editing an AI recommendation records a review
        decision; it does not create or approve a lawyer-owned strategy entry.
      </p>

      {aiRecommendations.map((rec) => (
        <RecommendationCard
          key={rec.id}
          rec={rec}
          onDecide={(decision, optionIndex) =>
            decisionMutation.mutate({
              recommendationId: rec.id,
              decision,
              selectedOptionIndex: optionIndex,
            })
          }
          isDeciding={decisionMutation.isPending}
        />
      ))}

      {!query.isPending && !query.isError && aiRecommendations.length > 0 ? (
        (() => {
          const handoff = buildRecommendationsHandoffSummary(aiRecommendations);
          return (
            <LegalHandoffBar
              fixedMatterId={matterId}
              defaultDraftType="memo"
              title={handoff.title}
              summaryBody={handoff.summaryBody}
              assistantPrompt={handoff.assistantPrompt}
            />
          );
        })()
      ) : null}
    </div>
  );
}

function RecommendationCard({
  rec,
  onDecide,
  isDeciding,
}: {
  rec: Recommendation;
  onDecide: (decision: DecisionKind, optionIndex?: number | null) => void;
  isDeciding: boolean;
}) {
  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="brand">{TYPE_LABEL[rec.type]}</Badge>
            <StatusBadge status={rec.status} />
            <ConfidenceBadge confidence={rec.confidence} />
            {rec.review_required ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--color-line)] px-2.5 py-0.5 text-xs font-medium text-[var(--color-warning-700)]">
                <FileQuestion className="h-3.5 w-3.5" aria-hidden /> Partner review
                required
              </span>
            ) : null}
          </div>
          <CardTitle className="mt-3 text-lg">{rec.title}</CardTitle>
          <CardDescription>
            Generated {formatDateTime(rec.created_at)}
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-5 py-5">
        <p
          className="w-full min-w-0 whitespace-pre-line break-words text-sm leading-relaxed text-[var(--color-ink-2)]"
          data-testid="recommendation-rationale"
        >
          {rec.rationale}
        </p>

        {rec.analysis ? <AnalysisBlock analysis={rec.analysis} /> : null}

        <ol className="flex flex-col gap-3">
          {rec.options.map((option, idx) => (
            <li
              key={option.id}
              className={cn(
                "min-w-0 rounded-xl border bg-white p-4",
                idx === rec.primary_option_index
                  ? "border-[var(--color-ink-2)] shadow-[var(--shadow-soft)]"
                  : "border-[var(--color-line)]",
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--color-bg-2)] text-xs font-semibold text-[var(--color-ink-2)]">
                      {idx + 1}
                    </span>
                    <h3 className="text-sm font-semibold text-[var(--color-ink)] break-words">
                      {option.label}
                    </h3>
                    {idx === rec.primary_option_index ? (
                      <Badge tone="brand">Primary</Badge>
                    ) : null}
                  </div>
                  <p className="mt-2 whitespace-pre-line break-words text-sm leading-relaxed text-[var(--color-ink-2)]">
                    {option.rationale}
                  </p>
                </div>
                <ConfidenceBadge confidence={option.confidence} />
              </div>
              {option.supporting_citations.length > 0 ? (
                <ul className="mt-3 flex flex-wrap gap-2">
                  {option.supporting_citations.map((citation) => (
                    <li
                      key={citation}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--color-brand-100)] bg-[var(--color-brand-50)] px-2.5 py-0.5 text-xs font-medium text-[var(--color-brand-700)]"
                    >
                      <CheckCircle2 className="h-3 w-3" aria-hidden /> {citation}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-3 text-xs italic text-[var(--color-mute-2)]">
                  No citations survived verification for this option.
                </p>
              )}
              {option.risk_notes ? (
                <p className="mt-3 rounded-md px-3 py-2 text-xs text-[var(--color-warning-700)]">
                  {option.risk_notes}
                </p>
              ) : null}
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant={
                    idx === rec.primary_option_index ? "primary" : "outline"
                  }
                  onClick={() => onDecide("accepted", idx)}
                  disabled={isDeciding || rec.status === "accepted"}
                  data-testid={`accept-option-${idx}`}
                >
                  <CheckCircle2 className="h-4 w-4" /> Accept this option
                </Button>
              </div>
            </li>
          ))}
        </ol>

        <div className="grid gap-4 md:grid-cols-2">
          {rec.assumptions.length > 0 ? (
            <Detail title="Assumptions" items={rec.assumptions} />
          ) : null}
          {rec.missing_facts.length > 0 ? (
            <Detail title="Missing facts" items={rec.missing_facts} />
          ) : null}
        </div>

        {/* PG-109 (2026-05-01) — source-used / source-ignored panel.
            Shows the full retrieved-authorities list the LLM was given,
            split by which were cited in any option vs considered but
            not cited. Builds AI-trust by making the retrieval set
            visible. Hidden when the row pre-dates PG-109 (empty list). */}
        {rec.retrieved_authorities && rec.retrieved_authorities.length > 0 ? (
          <SourcesUsedPanel
            retrieved={rec.retrieved_authorities}
            options={rec.options}
          />
        ) : null}

        {rec.next_action ? (
          <p className="rounded-md bg-[var(--color-bg)] px-3 py-2 text-xs text-[var(--color-mute)]">
            <span className="font-semibold text-[var(--color-ink-2)]">
              Next action:
            </span>{" "}
            {rec.next_action}
          </p>
        ) : null}

        <div className="flex items-center justify-between border-t border-[var(--color-line-2)] pt-4">
          <div className="text-xs text-[var(--color-mute)]">
            {rec.decisions.length > 0
              ? `Last decision: ${enumLabel(rec.decisions[rec.decisions.length - 1]?.decision)}`
              : "Not yet decided"}
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onDecide("deferred")}
              disabled={isDeciding}
            >
              Defer
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onDecide("rejected")}
              disabled={isDeciding}
              data-testid="reject-recommendation"
            >
              <XCircle className="h-4 w-4" /> Reject all
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function AnalysisBlock({
  analysis,
}: {
  analysis: NonNullable<Recommendation["analysis"]>;
}) {
  return (
    <div
      className="grid min-w-0 gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] p-4 md:grid-cols-2"
      data-testid="recommendation-analysis"
    >
      <div className="min-w-0 md:col-span-2">
        <div className="text-xs font-semibold text-[var(--color-mute-2)]">
          Recommendation
        </div>
        <p className="mt-1 whitespace-pre-line break-words text-sm leading-relaxed text-[var(--color-ink-2)]">
          {analysis.recommendation}
        </p>
      </div>
      <Detail title="Risk analysis" items={analysis.risk_analysis} />
      <Detail title="Legal impact" items={analysis.legal_impact} />
      <Detail title="Suggested actions" items={analysis.suggested_actions} />
      <div className="min-w-0">
        <div className="text-xs font-semibold text-[var(--color-mute-2)]">
          Confidence score
        </div>
        <p className="mt-2 text-sm text-[var(--color-ink-2)]">
          {enumLabel(analysis.confidence_score)}
        </p>
        <p className="mt-1 whitespace-pre-line break-words text-xs leading-relaxed text-[var(--color-mute)]">
          {analysis.confidence_explanation}
        </p>
      </div>
    </div>
  );
}

function ConfidenceBadge({ confidence }: { confidence: string }) {
  const className =
    CONFIDENCE_TONE[confidence] ??
    "bg-[var(--color-bg-3)] text-[var(--color-ink-2)] border-[var(--color-line)]";
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-xs font-medium",
        className,
      )}
    >
      {enumLabel(confidence)} confidence
    </span>
  );
}

function GenerateButton({
  type,
  label,
  isActive,
  pendingType,
  disabled,
  onClick,
  testId,
}: {
  type: RecommendationType;
  label: string;
  isActive: boolean;
  pendingType: RecommendationType | null;
  disabled: boolean;
  onClick: () => void;
  testId?: string;
}) {
  const isThisPending = pendingType === type;
  return (
    <Button
      variant={isActive ? "primary" : "outline"}
      onClick={onClick}
      disabled={disabled}
      aria-pressed={isActive}
      data-active={isActive ? "true" : "false"}
      data-testid={testId}
    >
      {isThisPending ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Generating…
        </>
      ) : (
        <>
          <Sparkles className="h-4 w-4" aria-hidden /> {label}
        </>
      )}
    </Button>
  );
}

function Detail({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <div className="text-xs font-semibold text-[var(--color-mute-2)]">
        {title}
      </div>
      <ul className="mt-2 flex flex-col gap-1 text-sm text-[var(--color-ink-2)]">
        {items.map((item) => (
          <li key={item} className="flex gap-2">
            <span
              aria-hidden
              className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--color-brand-500)]"
            />
            <span className="leading-relaxed">{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}


// PG-109 (2026-05-01) — source-used / source-ignored AI-trust panel.
// Receives the full retrieved-authorities list the LLM saw plus the
// per-option supporting_citations that survived verification. Shows
// "considered M, cited N" + a collapsible "Considered but not cited"
// list so the user can see which evidence the model passed over.
function SourcesUsedPanel({
  retrieved,
  options,
}: {
  retrieved: string[];
  options: Recommendation["options"];
}): React.JSX.Element {
  const cited = new Set<string>();
  for (const opt of options) {
    for (const citation of opt.supporting_citations) {
      cited.add(citation);
    }
  }
  const consideredButNotCited = retrieved.filter((id) => !cited.has(id));
  const citedCount = retrieved.filter((id) => cited.has(id)).length;

  return (
    <div
      data-testid="recommendations-sources-panel"
      className="rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] p-3 text-xs"
    >
      <div className="font-medium text-[var(--color-ink)]">
        Sources considered: {retrieved.length} · cited:{" "}
        <strong>{citedCount}</strong>
      </div>
      <p className="mt-1 text-[var(--color-mute)]">
        The LLM was given these authorities for grounding. Citations
        that survived verification appear in each option above.
      </p>
      {consideredButNotCited.length > 0 ? (
        <details className="mt-2">
          <summary className="cursor-pointer text-[var(--color-mute-2)]">
            Considered but not cited ({consideredButNotCited.length})
          </summary>
          <ul className="mt-2 flex flex-col gap-1">
            {consideredButNotCited.map((id) => (
              <li
                key={id}
                className="rounded border border-dashed border-[var(--color-line)] bg-white px-2 py-1 text-[var(--color-mute)]"
              >
                {id}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
