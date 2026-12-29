"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Loader2, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/Dialog";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Skeleton } from "@/components/ui/Skeleton";
import { apiErrorMessage } from "@/lib/api/config";
import {
  createMatterCourtCard,
  deleteMatterCourtCard,
  fetchMatterCourtCards,
  type MatterCourtCard,
  type MatterCourtCardCreateInput,
} from "@/lib/api/endpoints";
import { useCapability } from "@/lib/capabilities";
import { forumLevelLabel } from "@/lib/display-labels";

const COMMON_INDIAN_COURTS = [
  "Supreme Court of India",
  "Delhi High Court",
  "Bombay High Court",
  "Madras High Court",
  "Karnataka High Court",
  "Calcutta High Court",
  "High Court of Gujarat",
  "National Company Law Tribunal",
  "NCDRC",
];

function cardDrilldownHref(card: MatterCourtCard): string {
  const params = new URLSearchParams();
  if (card.court_name) {
    params.set("q", card.court_name);
  } else if (card.practice_area) {
    params.set("q", card.practice_area);
  }
  if (card.forum_level) {
    params.set("forum_level", card.forum_level);
  }
  const qs = params.toString();
  return qs ? `/app/matters?${qs}` : "/app/matters";
}

/**
 * Custom court-wise monitoring cards (MOM-002).
 *
 * Allows lawyers to create custom cards pinned to any Indian court, forum level,
 * or practice area and monitor exact actor-visible Pending, Disposed, and Intake
 * matter counts. Placed after the core portfolio KPIs so primary metrics remain
 * above the fold.
 */
export function CustomCourtCardsSection() {
  const queryClient = useQueryClient();
  const canManage = useCapability("matters:write");
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [courtName, setCourtName] = useState("");
  const [forumLevel, setForumLevel] = useState<string>("");
  const [practiceArea, setPracticeArea] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<MatterCourtCard | null>(null);

  const cardsQuery = useQuery({
    queryKey: ["matters", "court-cards"],
    queryFn: () => fetchMatterCourtCards(),
  });

  const createMutation = useMutation({
    mutationFn: (payload: MatterCourtCardCreateInput) => createMatterCourtCard(payload),
    onSuccess: async () => {
      setOpen(false);
      setTitle("");
      setCourtName("");
      setForumLevel("");
      setPracticeArea("");
      setFormError(null);
      await queryClient.invalidateQueries({ queryKey: ["matters", "court-cards"] });
      toast.success("Custom court card created.");
    },
    onError: (err) => {
      const msg = apiErrorMessage(err, "Could not create custom court card.");
      setFormError(msg);
      toast.error(msg);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (cardId: string) => deleteMatterCourtCard(cardId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["matters", "court-cards"] });
      toast.success("Custom court card removed.");
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not delete custom court card."));
    },
  });

  const quickPickCourts =
    cardsQuery.data?.available_courts && cardsQuery.data.available_courts.length > 0
      ? cardsQuery.data.available_courts
      : COMMON_INDIAN_COURTS;
  const courtOptions = Array.from(
    new Set([...(cardsQuery.data?.available_courts ?? []), ...COMMON_INDIAN_COURTS]),
  );
  const cards = cardsQuery.data?.cards ?? [];

  return (
    <Card data-testid="custom-court-cards-section">
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div>
          <CardTitle as="h2">Custom court-wise cards</CardTitle>
          <CardDescription>
            Pin courts or filter combinations you monitor regularly to track pending, disposed, intake, and total counts.
          </CardDescription>
        </div>
        {canManage ? (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button type="button" size="sm" variant="outline" data-testid="add-court-card-open">
                <Plus className="h-4 w-4" aria-hidden /> Pin card
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-md" data-testid="add-court-card-dialog">
              <DialogHeader>
                <DialogTitle>Pin a court monitoring card</DialogTitle>
                <DialogDescription>
                  Track actor-visible pending, disposed, intake, and total counts for a specific court or filter.
                </DialogDescription>
              </DialogHeader>
              <form
                className="flex flex-col gap-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  const cleanTitle = title.trim();
                  const cleanCourt = courtName.trim() || null;
                  const cleanArea = practiceArea.trim() || null;
                  const cleanForum = (forumLevel || null) as MatterCourtCardCreateInput["forum_level"];
                  if (cleanTitle.length < 2) {
                    setFormError("Enter a card title (at least 2 characters).");
                    return;
                  }
                  if (!cleanCourt && !cleanForum && !cleanArea) {
                    setFormError("Provide at least one filter (court name, forum level, or practice area).");
                    return;
                  }
                  setFormError(null);
                  createMutation.mutate({
                    title: cleanTitle,
                    court_name: cleanCourt,
                    forum_level: cleanForum,
                    practice_area: cleanArea,
                  });
                }}
              >
                {quickPickCourts.length > 0 ? (
                  <div className="space-y-1.5">
                    <span className="block text-xs font-medium text-[var(--color-mute)]">
                      Quick-pick courts
                    </span>
                    <div
                      className="flex flex-wrap gap-1.5"
                      data-testid="court-card-quick-picks"
                    >
                      {quickPickCourts.map((court) => {
                        const isPicked = courtName.trim() === court;
                        return (
                          <button
                            key={court}
                            type="button"
                            data-testid={`court-card-quick-pick-${court}`}
                            onClick={() => {
                              setCourtName(court);
                              if (!title.trim() || quickPickCourts.includes(title.trim())) {
                                setTitle(court);
                              }
                            }}
                            className={`inline-flex min-h-8 items-center rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                              isPicked
                                ? "border-[var(--color-brand-600)] bg-[var(--color-brand-50)] text-[var(--color-brand-700)]"
                                : "border-[var(--color-line)] bg-[var(--color-surface)] text-[var(--color-ink-2)] hover:border-[var(--color-brand-500)] hover:text-[var(--color-ink)]"
                            }`}
                          >
                            {court}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
                <div>
                  <Label htmlFor="court-card-title">Card title</Label>
                  <Input
                    id="court-card-title"
                    required
                    placeholder="e.g. Delhi High Court docket"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    data-testid="court-card-title"
                  />
                </div>
                <div>
                  <Label htmlFor="court-card-court">Court name</Label>
                  <Input
                    id="court-card-court"
                    list="custom-court-card-suggestions"
                    placeholder="e.g. Delhi High Court"
                    value={courtName}
                    onChange={(e) => {
                      setCourtName(e.target.value);
                      if (!title.trim() && e.target.value.trim()) {
                        setTitle(e.target.value.trim());
                      }
                    }}
                    data-testid="court-card-court"
                  />
                  <datalist id="custom-court-card-suggestions">
                    {courtOptions.map((court) => (
                      <option key={court} value={court} />
                    ))}
                  </datalist>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="court-card-forum">Forum level (optional)</Label>
                    <select
                      id="court-card-forum"
                      className="h-10 w-full rounded-md border border-[var(--color-line)] bg-white px-3 text-sm"
                      value={forumLevel}
                      onChange={(e) => setForumLevel(e.target.value)}
                      data-testid="court-card-forum"
                    >
                      <option value="">Any forum</option>
                      <option value="supreme_court">Supreme Court</option>
                      <option value="high_court">High Court</option>
                      <option value="lower_court">Lower / District Court</option>
                      <option value="tribunal">Tribunal</option>
                      <option value="arbitration">Arbitration</option>
                      <option value="advisory">Advisory</option>
                    </select>
                  </div>
                  <div>
                    <Label htmlFor="court-card-area">Practice area (optional)</Label>
                    <Input
                      id="court-card-area"
                      placeholder="e.g. Arbitration"
                      value={practiceArea}
                      onChange={(e) => setPracticeArea(e.target.value)}
                      data-testid="court-card-area"
                    />
                  </div>
                </div>
                {formError ? (
                  <p role="alert" className="text-xs text-[var(--color-danger-text)]">
                    {formError}
                  </p>
                ) : null}
                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setOpen(false)}
                    disabled={createMutation.isPending}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={createMutation.isPending}
                    data-testid="court-card-submit"
                  >
                    {createMutation.isPending ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Saving…
                      </>
                    ) : (
                      "Save card"
                    )}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        ) : null}
      </CardHeader>
      <CardContent>
        {cardsQuery.isPending ? (
          <div className="grid gap-3 md:grid-cols-3">
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-28 w-full" />
          </div>
        ) : cards.length === 0 ? (
          <p className="rounded-lg border border-dashed border-[var(--color-line)] bg-[var(--color-bg-2)]/50 px-4 py-4 text-sm text-[var(--color-mute)]">
            No custom court cards yet. Pin a card for a court such as Delhi High Court to monitor live pending, disposed, intake, and total counts at a glance.
          </p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {cards.map((card) => (
              <div
                key={card.id}
                data-testid={`court-card-${card.id}`}
                className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--color-line)] bg-white p-4 shadow-[var(--shadow-soft)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-[var(--color-ink)]">
                      {card.title}
                    </div>
                    <div className="mt-0.5 flex flex-wrap gap-1.5 text-xs text-[var(--color-mute)]">
                      {card.court_name ? <span>{card.court_name}</span> : null}
                      {card.forum_level ? <span>· {forumLevelLabel(card.forum_level)}</span> : null}
                      {card.practice_area ? <span>· {card.practice_area}</span> : null}
                    </div>
                  </div>
                  {canManage ? (
                    <IconButton
                      type="button"
                      size="sm"
                      variant="ghost"
                      label={`Remove ${card.title}`}
                      disabled={deleteMutation.isPending && deleteMutation.variables === card.id}
                      onClick={() => setPendingDelete(card)}
                      data-testid={`court-card-delete-${card.id}`}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-[var(--color-mute)]" aria-hidden />
                    </IconButton>
                  ) : null}
                </div>

                <dl className="grid grid-cols-4 gap-2 rounded-lg bg-[var(--color-bg-2)]/60 p-2.5 text-center">
                  <div>
                    <dt className="text-xs font-medium text-[var(--color-mute)]">
                      Pending
                    </dt>
                    <dd
                      className="tabular text-lg font-semibold text-[var(--color-ink)]"
                      data-testid={`court-card-pending-${card.id}`}
                    >
                      {card.pending_count}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-[var(--color-mute)]">
                      Disposed
                    </dt>
                    <dd
                      className="tabular text-lg font-semibold text-[var(--color-ink)]"
                      data-testid={`court-card-disposed-${card.id}`}
                    >
                      {card.disposed_count}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-[var(--color-mute)]">
                      Intake
                    </dt>
                    <dd
                      className="tabular text-lg font-semibold text-[var(--color-ink)]"
                      data-testid={`court-card-intake-${card.id}`}
                    >
                      {card.intake_count}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-[var(--color-mute)]">
                      Total
                    </dt>
                    <dd
                      className="tabular text-lg font-semibold text-[var(--color-ink)]"
                      data-testid={`court-card-total-${card.id}`}
                    >
                      {card.total_count}
                    </dd>
                  </div>
                </dl>

                <div className="flex items-center justify-end text-xs text-[var(--color-mute)]">
                  <Link
                    href={cardDrilldownHref(card)}
                    data-testid={`court-card-drilldown-${card.id}`}
                    className="inline-flex items-center gap-1 font-medium text-[var(--color-brand-700)] hover:underline"
                  >
                    View matching matters <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPendingDelete(null);
        }}
        title={pendingDelete ? `Remove court card “${pendingDelete.title}”?` : "Remove court card?"}
        description="This removes the monitoring card from your Portfolio view. Your underlying matters are not affected."
        confirmLabel="Remove court card"
        pendingLabel="Removing…"
        errorFallback="Could not remove custom court card."
        testId="confirm-delete-court-card"
        onConfirm={async () => {
          if (!pendingDelete) return;
          await deleteMutation.mutateAsync(pendingDelete.id);
          setPendingDelete(null);
        }}
      />
    </Card>
  );
}
