"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Loader2, RefreshCw, Search } from "lucide-react";
import { useId, useState } from "react";
import type { FormEvent } from "react";
import { toast } from "sonner";

import { AsyncJobStatusBanner } from "@/components/ui/AsyncJobStatusBanner";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { enqueueIpOfficialFeedsSyncJob } from "@/lib/api/ai-jobs";
import { apiErrorMessage } from "@/lib/api/config";
import {
  fetchAllIndiaIpRegistryProviders,
  liveSearchAllIndiaIpRegistry,
  type IpLiveAssetType,
  type IpLiveRegistrySearchResponse,
} from "@/lib/api/ip-official-search";
import { useCapability } from "@/lib/capabilities";
import { codeLabel } from "@/lib/display-labels";
import { useAsyncAiJob } from "@/lib/hooks/useAsyncAiJob";
import { externalHref, safeExternalHttpsUrl } from "@/lib/safe-href";

const ASSET_OPTIONS: Array<{ value: IpLiveAssetType; label: string }> = [
  { value: "trademark", label: "Trademarks & Well-Known Marks" },
  { value: "patent", label: "Patents" },
  { value: "design", label: "Designs" },
  { value: "geographical_indication", label: "Geographical Indications (GI)" },
  { value: "copyright", label: "Copyrights" },
];

/**
 * Secondary All-India Live IP Registry Search panel (placed below the primary
 * assisted official search workflow so established desktop controls stay above
 * the fold). Searches lawful, CAPTCHA-free sources: CaseOps's free IP India
 * Weekly Journal archive, official Well-Known TM / GI registers, licensed
 * IndiaCos API, and free official EPO OPS.
 */
export function AllIndiaIpLiveRegistryCard() {
  const id = useId();
  const queryClient = useQueryClient();
  const canSyncFeeds = useCapability("ip:registry_sync");
  const [assetType, setAssetType] = useState<IpLiveAssetType>("trademark");
  const [queryText, setQueryText] = useState("");
  const [applicationNumber, setApplicationNumber] = useState("");
  const [classNumber, setClassNumber] = useState("");
  const [lastResult, setLastResult] = useState<IpLiveRegistrySearchResponse | null>(null);

  const providersQuery = useQuery({
    queryKey: ["all-india-ip-registry-providers"],
    queryFn: () => fetchAllIndiaIpRegistryProviders(),
  });

  const syncJob = useAsyncAiJob<{ results?: Array<{ records_stored?: number }> }>({
    kind: "ip_official_feeds_sync",
    enabled: canSyncFeeds,
    autoResume: true,
    onCompleted: (res) => {
      const results = Array.isArray(res?.results) ? res.results : [];
      const totalStored = results.reduce((sum, item) => sum + (item.records_stored ?? 0), 0);
      toast.success(
        `Synced ${results.length} official IP India feed(s) (${totalStored} record(s) indexed).`,
      );
      void queryClient.invalidateQueries({ queryKey: ["all-india-ip-registry-providers"] });
    },
    onFailed: (err) => {
      toast.error(err.message);
    },
  });

  const triggerSyncFeeds = () => {
    void syncJob.start(() =>
      enqueueIpOfficialFeedsSyncJob({
        include_well_known_tm: true,
        include_gi_register: true,
        include_gi_journal: false,
        force: false,
      }),
    );
  };

  const searchMutation = useMutation({
    mutationFn: () =>
      liveSearchAllIndiaIpRegistry({
        asset_type: assetType,
        query: queryText.trim() || null,
        application_number: applicationNumber.trim() || null,
        class_number:
          assetType === "trademark" && classNumber.trim() ? Number(classNumber.trim()) : null,
        routing_mode: "direct_first",
        include_journal_archive: true,
        include_indiacos: true,
        include_epo_ops: assetType === "patent",
        limit: 20,
      }),
    onSuccess: (res) => {
      setLastResult(res);
      toast.success(
        `Found ${res.total_results} record(s) across ${res.sources_consulted.length} lawful IP source(s).`,
      );
    },
    onError: (err) => {
      toast.error(apiErrorMessage(err, "Could not search All-India IP registries."));
    },
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!queryText.trim() && !applicationNumber.trim()) {
      toast.error("Enter a keyword/title or application number to search.");
      return;
    }
    searchMutation.mutate();
  }

  const providers = providersQuery.data?.providers ?? [];

  return (
    <Card data-testid="all-india-ip-live-registry-card">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle as="h2">
          All-India IP Registry (Trademarks, Patents, Designs, GI &amp; Copyrights)
        </CardTitle>
        {canSyncFeeds ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={syncJob.isActive}
            onClick={triggerSyncFeeds}
            data-testid="ip-live-sync-official-feeds"
          >
            {syncJob.isActive ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" aria-hidden />
            )}
            Sync official feeds
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-4">
        {syncJob.isActive || syncJob.lastError ? (
          <AsyncJobStatusBanner
            actionLabel="Official IP feed sync"
            job={syncJob.job}
            isActive={syncJob.isActive}
            isCancelling={syncJob.isCancelling}
            elapsedSeconds={syncJob.elapsedSeconds}
            pollErrorCount={syncJob.pollErrorCount}
            error={syncJob.lastError}
            onCancel={() => void syncJob.cancel()}
            onRetry={triggerSyncFeeds}
            onDismiss={syncJob.clearError}
          />
        ) : null}
        <p className="max-w-[75ch] text-sm text-[var(--color-ink-2)]">
          Direct-first search across free official IP India journals, Well-Known Trade Marks,
          Geographical Indications, and EPO Open Patent Services (IN patents &amp; INPADOC).
          Optional paid vendor APIs are consulted only as a fallback when direct official feeds miss.
        </p>

        {providers.length > 0 ? (
          <div
            className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--color-line-2)] bg-[var(--color-bg-2)]/40 px-3 py-2 text-xs"
            data-testid="ip-live-providers-strip"
          >
            <span className="font-medium text-[var(--color-ink-2)]">Sources:</span>
            {providers.map((p) => (
              <span key={p.provider_key} title={p.reason ?? `${p.coverage_summary} — ${p.cost_note}`}>
                <Badge tone={p.enabled ? "success" : p.requires_captcha ? "warning" : "neutral"}>
                  {p.display_name.split("(")[0].trim()}
                  {p.enabled ? " · Live" : p.requires_captcha ? " · CAPTCHA (manual)" : " · Standby"}
                </Badge>
              </span>
            ))}
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="grid gap-3 sm:grid-cols-4">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-asset`}>IP type</Label>
            <select
              id={`${id}-asset`}
              className="h-10 rounded-md border border-[var(--color-line)] bg-white px-3 text-sm text-[var(--color-ink)]"
              value={assetType}
              onChange={(e) => setAssetType(e.target.value as IpLiveAssetType)}
              data-testid="ip-live-asset-type"
            >
              {ASSET_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label htmlFor={`${id}-query`}>Mark / invention / work title</Label>
            <Input
              id={`${id}-query`}
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="e.g. CaseOps, solar inverter..."
              data-testid="ip-live-query-input"
            />
          </div>
          <div>
            <Label htmlFor={`${id}-app-no`}>Application / publication no.</Label>
            <Input
              id={`${id}-app-no`}
              value={applicationNumber}
              onChange={(e) => setApplicationNumber(e.target.value)}
              placeholder="e.g. 5432109 or IN202411001234"
              data-testid="ip-live-app-no-input"
            />
          </div>
          <div className="flex items-end gap-2">
            {assetType === "trademark" ? (
              <div className="w-24">
                <Label htmlFor={`${id}-class`}>Nice class</Label>
                <Input
                  id={`${id}-class`}
                  type="number"
                  min={1}
                  max={45}
                  value={classNumber}
                  onChange={(e) => setClassNumber(e.target.value)}
                  placeholder="9"
                />
              </div>
            ) : null}
            <Button
              type="submit"
              size="sm"
              disabled={searchMutation.isPending}
              data-testid="ip-live-search-submit"
            >
              {searchMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Search className="h-4 w-4" aria-hidden />
              )}
              Search
            </Button>
          </div>
        </form>

        {lastResult ? (
          <div className="space-y-2" data-testid="ip-live-search-results">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--color-mute)]">
              <span>{lastResult.total_results} result(s)</span>
              <span>Consulted: {lastResult.sources_consulted.join(", ") || "none"}</span>
              {lastResult.total_results > 0 && lastResult.vendor_fallback_used === false ? (
                <Badge tone="success">Direct official (0 vendor calls)</Badge>
              ) : null}
              {lastResult.vendor_fallback_used ? (
                <Badge tone="neutral">Vendor fallback used</Badge>
              ) : null}
              {lastResult.indiacos_from_cache ? <Badge tone="neutral">IndiaCos cached</Badge> : null}
              {lastResult.epo_ops_from_cache ? <Badge tone="neutral">EPO OPS cached</Badge> : null}
            </div>
            {lastResult.results.length === 0 ? (
              <p className="text-xs text-[var(--color-mute)]">
                No matching records found in active lawful sources for this query.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--color-line-2)] rounded-lg border border-[var(--color-line)] bg-white">
                {lastResult.results.map((hit, idx) => {
                  const href = externalHref(safeExternalHttpsUrl(hit.source_url));
                  return (
                    <li
                      key={`${hit.source_kind}-${hit.application_number ?? idx}-${idx}`}
                      className="space-y-1 p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-[var(--color-ink)]">{hit.title}</span>
                          {hit.application_number ? (
                            <Badge tone="brand">{hit.application_number}</Badge>
                          ) : null}
                          <Badge tone="neutral">{hit.source_label}</Badge>
                          {hit.status ? <Badge tone="success">{codeLabel(hit.status)}</Badge> : null}
                        </div>
                        {href ? (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-[var(--color-brand-700)] hover:underline"
                          >
                            Source <ExternalLink className="h-3 w-3" aria-hidden />
                          </a>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap gap-3 text-xs text-[var(--color-mute)]">
                        {hit.applicant_or_proprietor ? (
                          <span>Applicant/Proprietor: {hit.applicant_or_proprietor}</span>
                        ) : null}
                        {hit.classes_or_ipc.length > 0 ? (
                          <span>Classes/IPC: {hit.classes_or_ipc.join(", ")}</span>
                        ) : null}
                        {hit.journal_number ? <span>Journal: {hit.journal_number}</span> : null}
                        {hit.filing_date ? <span>Filed: {hit.filing_date}</span> : null}
                        {hit.publication_date ? <span>Published: {hit.publication_date}</span> : null}
                      </div>
                      {hit.family_members.length > 0 ? (
                        <p className="text-xs text-[var(--color-ink-2)]">
                          Patent family: {hit.family_members.slice(0, 8).join(", ")}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
