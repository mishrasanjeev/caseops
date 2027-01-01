"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, CheckCircle2, ExternalLink, Loader2, Search, UserPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { apiErrorMessage } from "@/lib/api/config";
import {
  importAndAssignExternalCounsel,
  searchOutsideCounselDirectory,
  type ExternalCounselSuggestionRecord,
} from "@/lib/api/dec22-enhancements";
import { externalHref, safeExternalHttpsUrl } from "@/lib/safe-href";

/**
 * Combined Outside Counsel Directory Search (P2-002).
 *
 * Searches BOTH workspace Outside Counsel profiles and Indian external advocate /
 * law-firm suggestions (with honest LawRato directory link, never scraping Cloudflare),
 * displaying name, firm, city/state, courts, practice areas, and contact details, with
 * one-click "Add to panel" or "Import & assign to matter".
 */
export function OutsideCounselDirectorySearch({
  matterId,
  canManage = false,
  triggerLabel = "Search Indian lawyers & firms",
  onAssignedOrAdded,
}: {
  matterId?: string | null;
  canManage?: boolean;
  triggerLabel?: string;
  onAssignedOrAdded?: () => void;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [city, setCity] = useState("");
  const [practiceArea, setPracticeArea] = useState("");
  const [court, setCourt] = useState("");
  const [roleSummary, setRoleSummary] = useState("Outside Counsel");

  const searchQuery = useQuery({
    queryKey: ["outside-counsel", "directory-search", { q, city, practiceArea, court }],
    queryFn: () =>
      searchOutsideCounselDirectory({
        q: q.trim() || undefined,
        city: city.trim() || undefined,
        practice_area: practiceArea.trim() || undefined,
        court: court.trim() || undefined,
        limit: 25,
      }),
    enabled: open,
  });

  const importMutation = useMutation({
    mutationFn: (item: ExternalCounselSuggestionRecord) =>
      importAndAssignExternalCounsel({
        name: item.name,
        firm_name: item.firm_name,
        city: item.city,
        state: item.state,
        courts: item.courts,
        practice_areas: item.practice_areas,
        email: item.contact_email,
        phone: item.contact_phone,
        source_name: item.source_name,
        source_url: item.source_url,
        matter_id: matterId ?? null,
        role_summary: roleSummary.trim() || "Outside Counsel",
      }),
    onSuccess: async (resp) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["outside-counsel"] }),
        matterId
          ? queryClient.invalidateQueries({ queryKey: ["matters", matterId] })
          : Promise.resolve(),
      ]);
      toast.success(
        resp.assigned_to_matter
          ? `${resp.name} added to panel and assigned to this matter.`
          : resp.created_new
            ? `${resp.name} added to your outside counsel panel.`
            : `${resp.name} is already on your outside counsel panel.`,
      );
      onAssignedOrAdded?.();
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not add external counsel."));
    },
  });

  const data = searchQuery.data;
  const lawratoHref = externalHref(safeExternalHttpsUrl(data?.external_directory_url));

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-testid="outside-counsel-directory-open"
        >
          <Search className="h-4 w-4" aria-hidden /> {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent
        className="max-h-[90vh] max-w-4xl overflow-y-auto"
        data-testid="outside-counsel-directory-dialog"
      >
        <DialogHeader>
          <DialogTitle>Search outside counsel &amp; Indian lawyers / law firms</DialogTitle>
          <DialogDescription>
            Search your firm&apos;s saved outside counsel panel alongside external Indian advocate
            and law-firm suggestions by name, city, court, or practice area.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-2.5 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)]/60 p-3 sm:grid-cols-4">
          <div>
            <Label htmlFor="oc-dir-q">Name / firm / keyword</Label>
            <Input
              id="oc-dir-q"
              className="h-9 text-xs"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="e.g. Anand, arbitration, Mumbai"
              data-testid="oc-dir-search-input"
            />
          </div>
          <div>
            <Label htmlFor="oc-dir-city">City / state</Label>
            <Input
              id="oc-dir-city"
              className="h-9 text-xs"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="e.g. Delhi, Mumbai, Bengaluru"
              data-testid="oc-dir-city-input"
            />
          </div>
          <div>
            <Label htmlFor="oc-dir-area">Practice area</Label>
            <Input
              id="oc-dir-area"
              className="h-9 text-xs"
              value={practiceArea}
              onChange={(e) => setPracticeArea(e.target.value)}
              placeholder="e.g. Insolvency, IP, Arbitration"
              data-testid="oc-dir-area-input"
            />
          </div>
          <div>
            <Label htmlFor="oc-dir-court">Court / tribunal</Label>
            <Input
              id="oc-dir-court"
              className="h-9 text-xs"
              value={court}
              onChange={(e) => setCourt(e.target.value)}
              placeholder="e.g. Delhi High Court, NCLT"
              data-testid="oc-dir-court-input"
            />
          </div>
          {matterId && canManage ? (
            <div className="sm:col-span-4">
              <Label htmlFor="oc-dir-role">Role when assigning to this matter</Label>
              <Input
                id="oc-dir-role"
                className="h-8 text-xs"
                value={roleSummary}
                onChange={(e) => setRoleSummary(e.target.value)}
                placeholder="e.g. Arguing counsel / briefing firm"
              />
            </div>
          ) : null}
        </div>

        {data?.external_source_note ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 text-xs text-[var(--color-mute)]">
            <span className="flex-1">{data.external_source_note}</span>
            {lawratoHref ? (
              <a
                href={lawratoHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex shrink-0 items-center gap-1 font-medium text-[var(--color-brand-700)] hover:underline"
                data-testid="oc-dir-lawrato-link"
              >
                Browse LawRato directory <ExternalLink className="h-3 w-3" aria-hidden />
              </a>
            ) : null}
          </div>
        ) : null}

        {searchQuery.isPending ? (
          <p className="py-4 text-center text-xs text-[var(--color-mute)]">
            Searching workspace panel and Indian advocate directory…
          </p>
        ) : (
          <div className="space-y-5">
            {/* 1. Workspace panel results */}
            <section className="space-y-2" data-testid="oc-dir-workspace-results">
              <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                Your workspace outside counsel ({data?.workspace_results.length ?? 0})
              </h3>
              {(data?.workspace_results ?? []).length === 0 ? (
                <p className="text-xs text-[var(--color-mute)]">
                  No existing counsel on your panel match these filters.
                </p>
              ) : (
                <ul className="divide-y divide-[var(--color-line-2)] rounded-lg border border-[var(--color-line)] bg-white">
                  {(data?.workspace_results ?? []).map((ws) => (
                    <li key={ws.id} className="flex items-start justify-between gap-3 p-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-medium text-[var(--color-ink)]">
                            {ws.name}
                          </span>
                          {ws.status === "inactive" ? (
                            <Badge tone="neutral">Archived on panel</Badge>
                          ) : (
                            <Badge tone="success">On workspace panel</Badge>
                          )}
                          {ws.city ? (
                            <span className="text-xs text-[var(--color-mute)]">· {ws.city}</span>
                          ) : null}
                        </div>
                        <div className="mt-0.5 text-xs text-[var(--color-mute)]">
                          {[
                            ws.primary_contact_name,
                            ws.courts.slice(0, 3).join(", ") || null,
                            ws.practice_areas.slice(0, 3).join(", ") || null,
                            ws.email,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* 2. External Indian advocates & law firms */}
            <section className="space-y-2" data-testid="oc-dir-external-results">
              <h3 className="text-sm font-semibold text-[var(--color-ink)]">
                External Indian advocates &amp; law firms ({data?.external_suggestions.length ?? 0})
              </h3>
              {(data?.external_suggestions ?? []).length === 0 ? (
                <p className="text-xs text-[var(--color-mute)]">
                  No external suggestions match these filters. Try clearing one filter or browsing
                  LawRato directly.
                </p>
              ) : (
                <ul className="divide-y divide-[var(--color-line-2)] rounded-lg border border-[var(--color-line)] bg-white">
                  {(data?.external_suggestions ?? []).map((ext) => {
                    const extUrl = externalHref(safeExternalHttpsUrl(ext.source_url));
                    const isSaving =
                      importMutation.isPending &&
                      importMutation.variables?.directory_id === ext.directory_id;
                    return (
                      <li
                        key={ext.directory_id}
                        className="flex flex-col gap-2 p-3 sm:flex-row sm:items-start sm:justify-between"
                        data-testid={`oc-dir-ext-${ext.directory_id}`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-semibold text-[var(--color-ink)]">
                              {ext.name}
                            </span>
                            <Badge tone="neutral">
                              <Building2 className="mr-1 inline h-3 w-3" aria-hidden />
                              {ext.firm_name}
                            </Badge>
                            {ext.already_in_workspace ? (
                              <Badge tone="success">Already on panel</Badge>
                            ) : null}
                          </div>
                          <div className="mt-0.5 text-xs text-[var(--color-mute)]">
                            {[
                              `${ext.city}, ${ext.state}`,
                              ext.courts.join(", "),
                              ext.practice_areas.join(", "),
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </div>
                          <p className="mt-1 text-xs text-[var(--color-ink-2)]">
                            {ext.experience_summary}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-[var(--color-mute)]">
                            {ext.contact_email && !/\.example(?:\.[a-z]+)?$/i.test(ext.contact_email) ? (
                              <span>{ext.contact_email}</span>
                            ) : (
                              <span data-testid={`oc-dir-email-unavailable-${ext.directory_id}`}>
                                Email not available
                              </span>
                            )}
                            {ext.contact_phone ? <span>{ext.contact_phone}</span> : null}
                            {extUrl ? (
                              <a
                                href={extUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 text-[var(--color-brand-700)] hover:underline"
                              >
                                Source profile <ExternalLink className="h-3 w-3" aria-hidden />
                              </a>
                            ) : null}
                          </div>
                        </div>

                        {canManage ? (
                          <Button
                            type="button"
                            size="sm"
                            variant={ext.already_in_workspace && !matterId ? "outline" : "secondary"}
                            disabled={isSaving || (ext.already_in_workspace && !matterId)}
                            onClick={() => importMutation.mutate(ext)}
                            className="shrink-0 whitespace-nowrap"
                            data-testid={`oc-dir-import-${ext.directory_id}`}
                          >
                            {isSaving ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                            ) : ext.already_in_workspace && !matterId ? (
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                            ) : (
                              <UserPlus className="h-3.5 w-3.5" aria-hidden />
                            )}
                            {matterId
                              ? ext.already_in_workspace
                                ? "Assign to matter"
                                : "Add & assign"
                              : ext.already_in_workspace
                                ? "On panel"
                                : "Add to panel"}
                          </Button>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
