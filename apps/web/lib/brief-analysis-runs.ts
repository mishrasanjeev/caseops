"use client";

import type { BriefAnalysisResponse } from "@/lib/api/endpoints-brief-and-crosswalk";
import { getStoredContext } from "@/lib/session";

const BRIEF_RUNS_PREFIX = "caseops.brief_runs.v1:";
const MAX_PERSISTED_RUNS = 20;
const BRIEF_EXCERPT_LIMIT = 4000;

export type PersistedBriefRun = {
  id: string;
  title: string;
  createdAt: string;
  matterId: string;
  courtFilter: string;
  sourceLabel: string | null;
  briefExcerpt: string;
  response: BriefAnalysisResponse;
};

function scopedStorageKey(): string | null {
  if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
    return null;
  }
  const ctx = getStoredContext();
  if (!ctx?.company?.id || !ctx?.user?.id) {
    return null;
  }
  return `${BRIEF_RUNS_PREFIX}${ctx.company.id}:${ctx.user.id}`;
}

function generateRunId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function listPersistedBriefRuns(): PersistedBriefRun[] {
  const key = scopedStorageKey();
  if (!key) return [];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PersistedBriefRun =>
        Boolean(
          item &&
            typeof item === "object" &&
            typeof (item as PersistedBriefRun).id === "string" &&
            typeof (item as PersistedBriefRun).title === "string" &&
            typeof (item as PersistedBriefRun).createdAt === "string" &&
            (item as PersistedBriefRun).response &&
            typeof (item as PersistedBriefRun).response === "object",
        ),
    );
  } catch {
    return [];
  }
}

export function getPersistedBriefRun(runId: string): PersistedBriefRun | null {
  if (!runId) return null;
  return listPersistedBriefRuns().find((run) => run.id === runId) ?? null;
}

export function savePersistedBriefRun(input: {
  id?: string;
  title?: string;
  matterId?: string;
  courtFilter?: string;
  sourceLabel?: string | null;
  briefText: string;
  response: BriefAnalysisResponse;
}): PersistedBriefRun {
  const trimmed = input.briefText.trim();
  const firstLine =
    trimmed
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length >= 4) ?? "Opposing brief analysis";
  const computedTitle =
    input.title?.trim() ||
    input.sourceLabel?.trim() ||
    (firstLine.length > 72 ? `${firstLine.slice(0, 72)}…` : firstLine);

  const record: PersistedBriefRun = {
    id: input.id?.trim() || generateRunId(),
    title: computedTitle,
    createdAt: new Date().toISOString(),
    matterId: input.matterId ?? "",
    courtFilter: input.courtFilter ?? "",
    sourceLabel: input.sourceLabel ?? null,
    briefExcerpt: trimmed.slice(0, BRIEF_EXCERPT_LIMIT),
    response: input.response,
  };

  const key = scopedStorageKey();
  if (!key) return record;

  try {
    const existing = listPersistedBriefRuns().filter((item) => item.id !== record.id);
    const next = [record, ...existing].slice(0, MAX_PERSISTED_RUNS);
    window.localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // Storage quota full — still return the in-memory record with its generated ID.
  }

  return record;
}

export function discardPersistedBriefRun(runId: string): PersistedBriefRun[] {
  const key = scopedStorageKey();
  if (!key) return [];
  const next = listPersistedBriefRuns().filter((item) => item.id !== runId);
  try {
    if (next.length === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(next));
    }
  } catch {
    // Ignore storage errors.
  }
  return next;
}
