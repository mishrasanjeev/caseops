"use client";

import { CalendarPlus, RefreshCw } from "lucide-react";
import { useCallback, useState } from "react";
import type { FormEvent } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { IconButton } from "@/components/ui/IconButton";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Textarea } from "@/components/ui/Textarea";
import { formatLegalDateTimeInZone } from "@/lib/dates";
import { consoleErrorMessage, platformApi } from "@/lib/platform/client";
import type { ConsoleTrial } from "@/lib/platform/schemas";
import { usePlatformLoad } from "@/lib/platform/use-load";

import { PlatformPagination } from "./PlatformPagination";

const EXTENSION_PRESETS = [
  { days: 14, label: "+14 days" },
  { days: 30, label: "+1 month (30 days)" },
  { days: 60, label: "+2 months (60 days)" },
  { days: 90, label: "+3 months (90 days)" },
] as const;

const formatIst = (value: string | null) =>
  value ? `${formatLegalDateTimeInZone(value, "Asia/Kolkata")} IST` : "Not recorded";

export function PlatformTrials() {
  const [search, setSearch] = useState("");
  const [submittedSearch, setSubmittedSearch] = useState("");
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const cursor = cursors[cursors.length - 1];
  const load = useCallback(
    (signal: AbortSignal) =>
      platformApi.trials({ q: submittedSearch || undefined, cursor, limit: 25 }, signal),
    [submittedSearch, cursor],
  );
  const result = usePlatformLoad(load);

  const [selected, setSelected] = useState<ConsoleTrial | null>(null);
  const [daysInput, setDaysInput] = useState("30");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  function openExtend(row: ConsoleTrial) {
    setSelected(row);
    const defaultDays = Math.min(30, Math.max(1, row.extension_days_remaining));
    setDaysInput(String(defaultDays));
    setReason("");
    setActionError(null);
    setNotice(null);
  }

  function applySearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCursors([null]);
    setSubmittedSearch(search.trim());
    setSelected(null);
  }

  async function submitExtension(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || submitting) return;
    const trimmedDays = daysInput.trim();
    const parsedDays = /^\d+$/.test(trimmedDays) ? Number(trimmedDays) : Number.NaN;
    if (
      !Number.isInteger(parsedDays) ||
      parsedDays < 1 ||
      parsedDays > selected.extension_days_remaining
    ) {
      setActionError(
        `Enter a whole number between 1 and ${selected.extension_days_remaining} days.`,
      );
      return;
    }
    const trimmedReason = reason.trim();
    if (trimmedReason.length < 3) {
      setActionError("Enter a short reason (at least 3 characters).");
      return;
    }
    setSubmitting(true);
    setActionError(null);
    setNotice(null);
    try {
      const updated = await platformApi.extendTrial(selected.company_id, {
        extension_days: parsedDays,
        reason: trimmedReason,
      });
      setNotice(
        `Extended trial for ${updated.company_name} by ${parsedDays} days (ends ${formatIst(updated.trial_end)}).`,
      );
      setSelected(null);
      setReason("");
      result.reload();
    } catch (failure) {
      setActionError(consoleErrorMessage(failure));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="min-w-0 space-y-5" aria-label="Trial workspaces">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-lg font-bold">Trial workspaces</h2>
          <p className="text-sm text-[var(--color-mute)]">
            Increase an active or expired trial period by up to 90 days (3 months) total. Available
            to all authenticated platform report managers and viewers.
          </p>
        </div>
        <IconButton
          label="Reload trial workspaces"
          type="button"
          variant="outline"
          size="sm"
          className="h-9 w-9 shrink-0 px-0"
          disabled={submitting || result.pending}
          onClick={() => {
            setSelected(null);
            result.reload();
          }}
        >
          <RefreshCw className="h-4 w-4" aria-hidden />
        </IconButton>
      </div>

      <form
        onSubmit={applySearch}
        className="flex min-w-0 flex-wrap items-end gap-3"
        aria-label="Filter trial workspaces"
      >
        <div className="min-w-[16rem] flex-1 space-y-1.5">
          <Label htmlFor="platform-trials-search">Search workspace name or address</Label>
          <Input
            id="platform-trials-search"
            type="search"
            placeholder="e.g. Mehta Chambers or mehta-law"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <Button type="submit" variant="outline" disabled={result.pending}>
          Filter
        </Button>
        {submittedSearch ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setSearch("");
              setSubmittedSearch("");
              setCursors([null]);
            }}
          >
            Clear
          </Button>
        ) : null}
      </form>

      {notice ? (
        <p role="status" className="rounded-md border border-[var(--color-line)] bg-[var(--color-bg-2)] px-3 py-2 text-sm font-medium">
          {notice}
        </p>
      ) : null}
      {actionError ? (
        <p role="alert" className="text-sm text-[var(--color-danger-500)]">
          {actionError}
        </p>
      ) : null}

      {selected ? (
        <form
          onSubmit={submitExtension}
          aria-label="Extend trial period"
          className="max-w-2xl space-y-4 rounded-lg border border-[var(--color-line)] bg-[var(--color-bg-2)] p-4"
        >
          <div className="space-y-1">
            <h3 className="text-base font-bold">
              Extend trial for {selected.company_name}
            </h3>
            <p className="text-sm text-[var(--color-mute)]">
              Current end: {formatIst(selected.trial_end)} ·{" "}
              {selected.extension_days_remaining} of {selected.max_extension_days} extension days
              remaining.
            </p>
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Quick trial duration presets">
            {EXTENSION_PRESETS.map((preset) => {
              const disabled = submitting || preset.days > selected.extension_days_remaining;
              const active = Number.parseInt(daysInput, 10) === preset.days;
              return (
                <Button
                  key={preset.days}
                  type="button"
                  size="sm"
                  variant={active ? "primary" : "outline"}
                  disabled={disabled}
                  onClick={() => setDaysInput(String(preset.days))}
                >
                  {preset.label}
                </Button>
              );
            })}
          </div>
          <div className="grid gap-4 sm:grid-cols-[12rem_minmax(0,1fr)]">
            <div className="space-y-1.5">
              <Label htmlFor="trial-extend-days">Additional days (1–{selected.extension_days_remaining})</Label>
              <Input
                id="trial-extend-days"
                type="number"
                inputMode="numeric"
                min={1}
                max={selected.extension_days_remaining}
                required
                disabled={submitting}
                value={daysInput}
                onChange={(event) => setDaysInput(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="trial-extend-reason">Reason</Label>
              <Textarea
                id="trial-extend-reason"
                required
                minLength={3}
                maxLength={500}
                rows={2}
                placeholder="e.g. Extended pilot for firm evaluation"
                disabled={submitting}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={submitting}>
              <CalendarPlus className="h-4 w-4" aria-hidden />
              {submitting ? "Extending..." : "Confirm trial extension"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={submitting}
              onClick={() => {
                setSelected(null);
                setActionError(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : null}

      {result.pending ? <p role="status" className="py-6 text-sm">Loading trial workspaces...</p> : null}
      {result.error ? (
        <div className="space-y-3">
          <p role="alert" className="text-sm">{result.error}</p>
          <Button variant="outline" onClick={result.reload}>
            Load trials again
          </Button>
        </div>
      ) : null}

      {result.data ? (
        result.data.items.length === 0 ? (
          <p className="py-6 text-sm text-[var(--color-mute)]">
            No trial workspaces match this view.
          </p>
        ) : (
          <div
            className="relative min-w-0 overflow-x-auto @container"
            tabIndex={0}
            role="region"
            aria-label="Trial workspaces table"
          >
            <table className="w-full min-w-[48rem] border-collapse text-left text-sm @max-[48rem]:min-w-0 @max-[48rem]:stacked-table">
              <caption className="sr-only">Trial workspaces eligible for extension up to 3 months</caption>
              <thead className="border-y border-[var(--color-line)]">
                <tr>
                  {["Workspace", "Status", "Trial ends (IST)", "Extensions used", "Action"].map(
                    (label) => (
                      <th key={label} scope="col" className="p-3 font-bold">
                        {label}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {result.data.items.map((row) => (
                  <tr key={row.company_id} className="border-b border-[var(--color-line)] align-top">
                    <td data-label="Workspace" className="max-w-64 p-3">
                      <div className="break-words font-medium [overflow-wrap:anywhere]">
                        {row.company_name}
                      </div>
                      <div className="mt-0.5 break-all text-xs text-[var(--color-mute)]">
                        {row.company_slug}
                      </div>
                    </td>
                    <td data-label="Status" className="p-3">
                      <Badge tone={row.trial_expired ? "warning" : "success"}>
                        {row.trial_expired ? "Expired trial" : "Active trial"}
                      </Badge>
                    </td>
                    <td data-label="Trial ends (IST)" className="p-3 tabular-nums">{formatIst(row.trial_end)}</td>
                    <td data-label="Extensions used" className="p-3 tabular-nums">
                      <div>
                        {row.extension_days_used} / {row.max_extension_days} days
                      </div>
                      <div className="text-xs text-[var(--color-mute)]">
                        {row.extension_days_remaining} days left
                      </div>
                    </td>
                    <td data-label="Action" className="p-3">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!row.can_extend || submitting}
                        onClick={() => openExtend(row)}
                      >
                        <CalendarPlus className="h-4 w-4" aria-hidden />
                        {row.can_extend ? "Extend trial" : "3-month cap reached"}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}

      <PlatformPagination
        page={cursors.length - 1}
        pending={result.pending}
        hasNext={Boolean(result.data?.next_cursor && result.data.has_more)}
        onPrevious={() => setCursors((old) => old.slice(0, -1))}
        onNext={() => {
          const next = result.data?.next_cursor;
          if (next) setCursors((old) => [...old, next]);
        }}
      />
    </section>
  );
}
