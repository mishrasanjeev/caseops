"use client";

import {
  QueryClientContext,
  useIsFetching,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Bell, Check, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useContext, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { Tooltip } from "@/components/ui/Tooltip";
import { apiRequest } from "@/lib/api/client";
import { apiErrorMessage, isApiErrorShape } from "@/lib/api/config";
import { cn } from "@/lib/cn";
import { formatLegalDateTime } from "@/lib/dates";
import { internalAppHref } from "@/lib/safe-href";
import { useSession } from "@/lib/use-session";

import { parseAlertCardDetails } from "./InAppNotificationCenter";

export const NOTIFICATION_BELL_IDLE_MS = 1200;
export const NOTIFICATION_BELL_POLL_INTERVAL_MS = 30_000;
const NOTIFICATION_BELL_LIMIT = 25;
const LIVE_COURT_ALERT_RE =
  /(cause list|supplementary|display board|approaching|on board|removed from cause list|stay status|hearing (?:cancelled|rescheduled))/i;

const inboxTargetSchema = z.object({
  kind: z.enum(["matter", "ip_docket", "workspace"]),
  id: z.string(),
});

const inboxRecordSchema = z.object({
  id: z.string(),
  title: z.string(),
  body: z.string().nullable().optional(),
  status: z.enum(["unread", "read", "dismissed"]),
  created_at: z.string(),
  read_at: z.string().nullable().optional(),
  target: inboxTargetSchema,
  target_label: z.string().nullable().optional(),
  action_path: z.string().nullable().optional(),
  action_url: z.string().nullable().optional(),
  event_type: z.string().nullable().optional(),
});

const inboxPageSchema = z.object({
  items: z.array(inboxRecordSchema),
  next_cursor: z.string().nullable().optional(),
  history_exhausted: z.boolean().optional(),
});

export type RecipientInboxItem = z.infer<typeof inboxRecordSchema>;

type RecipientInboxFetchResult = {
  items: RecipientInboxItem[];
  nextCursor: string | null;
  unavailable: boolean;
};

function recipientTargetHref(target: RecipientInboxItem["target"]): string | null {
  const encodedId = encodeURIComponent(target.id);
  if (target.kind === "matter") {
    return internalAppHref(`/app/matters/${encodedId}`);
  }
  if (target.kind === "ip_docket") {
    return internalAppHref(`/app/ip?docket=${encodedId}`);
  }
  return "/app";
}

function recipientDestinationHref(item: RecipientInboxItem): string | null {
  if (item.action_path) {
    const safeAction = internalAppHref(item.action_path);
    if (safeAction) {
      return safeAction;
    }
  }
  return recipientTargetHref(item.target);
}

async function fetchRecipientInbox(
  signal?: AbortSignal,
  previous?: RecipientInboxFetchResult,
): Promise<RecipientInboxFetchResult> {
  try {
    const raw = await apiRequest<unknown>(
      `/api/recipient-inbox?view=active&limit=${NOTIFICATION_BELL_LIMIT}`,
      signal ? { signal } : undefined,
    );
    const parsed = inboxPageSchema.parse(raw);
    return {
      items: parsed.items,
      nextCursor: parsed.next_cursor ?? null,
      unavailable: false,
    };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    const authDenied =
      isApiErrorShape(error) && (error.status === 401 || error.status === 403);
    if (!authDenied && previous && !previous.unavailable && previous.items.length > 0) {
      return previous;
    }
    // Keep the topbar quiet on 401/403/404/503 or transient network failures.
    return { items: [], nextCursor: null, unavailable: true };
  }
}

async function updateInboxNotificationStatus(
  item: RecipientInboxItem,
  nextStatus: "read" | "dismissed",
): Promise<RecipientInboxItem> {
  const raw = await apiRequest<unknown>(
    `/api/recipient-inbox/${encodeURIComponent(item.id)}`,
    {
      method: "PATCH",
      body: { expected_status: item.status, status: nextStatus },
    },
  );
  return inboxRecordSchema.parse(raw);
}

const TRIGGER_BUTTON_CLASS =
  "relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[var(--color-line)] bg-[var(--color-surface)] text-[var(--color-ink-2)] transition-colors hover:bg-[var(--color-bg-2)] hover:text-[var(--color-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-brand-500)]";

function StaticNotificationBell() {
  return (
    <Tooltip label="Notifications">
      <Link
        href="/app/notification-preferences"
        data-testid="notification-bell-trigger"
        className={TRIGGER_BUTTON_CLASS}
      >
        <Bell className="h-4 w-4" aria-hidden />
      </Link>
    </Tooltip>
  );
}

function LiveNotificationBell() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { context } = useSession();
  const isFetching = useIsFetching();
  const panelId = `notification-bell-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const containerRef = useRef<HTMLDivElement>(null);
  const seenUnreadIdsRef = useRef<Set<string> | null>(null);
  const [open, setOpen] = useState(false);
  const [idleReady, setIdleReady] = useState(false);

  const companyId = context?.company?.id ?? "current";
  const scopeActorId = context?.membership?.id ?? context?.user?.id ?? "current";
  const hasSession = Boolean(context);

  // Defer the initial unread read until the active page finishes its mount
  // queries plus an idle window, preserving the <= 2 concurrent GET budget on
  // Cloud Run. Clicking the bell opens and fetches immediately.
  useEffect(() => {
    if (!hasSession || idleReady || open) return;
    if (isFetching > 0) return;
    const timer = window.setTimeout(() => {
      setIdleReady(true);
    }, NOTIFICATION_BELL_IDLE_MS);
    return () => window.clearTimeout(timer);
  }, [hasSession, idleReady, open, isFetching]);

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: PointerEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const queryKey = ["recipient-inbox", "bell", companyId, scopeActorId] as const;
  const inboxQuery = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      fetchRecipientInbox(
        signal,
        queryClient.getQueryData<RecipientInboxFetchResult>(queryKey),
      ),
    enabled: hasSession && (idleReady || open),
    staleTime: 25_000,
    refetchInterval: NOTIFICATION_BELL_POLL_INTERVAL_MS,
    refetchIntervalInBackground: false,
    retry: false,
    refetchOnWindowFocus: false,
  });

  // Reset seen unread set when switching tenant or actor.
  useEffect(() => {
    seenUnreadIdsRef.current = null;
  }, [companyId, scopeActorId]);

  const statusMutation = useMutation({
    mutationFn: ({
      item,
      nextStatus,
    }: {
      item: RecipientInboxItem;
      nextStatus: "read" | "dismissed";
    }) => updateInboxNotificationStatus(item, nextStatus),
    onSuccess: async (updatedItem) => {
      queryClient.setQueryData<RecipientInboxFetchResult>(queryKey, (current) => {
        if (!current) return current;
        const nextItems =
          updatedItem.status === "dismissed"
            ? current.items.filter((entry) => entry.id !== updatedItem.id)
            : current.items.map((entry) =>
                entry.id === updatedItem.id ? updatedItem : entry,
              );
        return { ...current, items: nextItems };
      });
      await queryClient.invalidateQueries({ queryKey });
    },
    onError: (error) => {
      toast.error(apiErrorMessage(error, "Could not update notification status."));
      void queryClient.invalidateQueries({ queryKey });
    },
  });

  // Surface a live clickable toast when a critical court or cause-list alert
  // arrives during background polling (never noisy on initial mount).
  useEffect(() => {
    const data = inboxQuery.data;
    if (!data || data.unavailable) return;
    const unreadItems = data.items.filter((item) => item.status === "unread");
    if (seenUnreadIdsRef.current === null) {
      seenUnreadIdsRef.current = new Set(unreadItems.map((item) => item.id));
      return;
    }
    for (const item of unreadItems) {
      if (seenUnreadIdsRef.current.has(item.id)) continue;
      seenUnreadIdsRef.current.add(item.id);
      if (LIVE_COURT_ALERT_RE.test(item.title)) {
        const destination = recipientDestinationHref(item);
        toast.info(item.title, {
          description: item.body ?? item.target_label ?? undefined,
          ...(destination
            ? {
                action: {
                  label: "Open",
                  onClick: () => {
                    if (item.status === "unread") {
                      statusMutation.mutate({ item, nextStatus: "read" });
                    }
                    router.push(destination);
                  },
                },
              }
            : {}),
        });
      }
    }
  }, [inboxQuery.data, router]);

  const items = inboxQuery.data?.items ?? [];
  const unreadCount = items.filter((item) => item.status === "unread").length;
  const hasMoreUnread = Boolean(inboxQuery.data?.nextCursor);
  const badgeText = hasMoreUnread
    ? `${unreadCount}+`
    : unreadCount > 99
      ? "99+"
      : String(unreadCount);

  return (
    <div ref={containerRef} className="relative">
      <Tooltip label="Notifications">
        <button
          type="button"
          data-testid="notification-bell-trigger"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={() => setOpen((current) => !current)}
          className={TRIGGER_BUTTON_CLASS}
        >
          <Bell className="h-4 w-4" aria-hidden />
          {unreadCount > 0 ? (
            <span
              data-testid="notification-bell-badge"
              aria-hidden
              className="pointer-events-none absolute -right-1 -top-1 inline-flex min-h-4 min-w-4 items-center justify-center rounded-full bg-[var(--color-danger-700)] px-1 text-xs font-semibold leading-none text-white"
            >
              {badgeText}
            </span>
          ) : null}
        </button>
      </Tooltip>

      {open ? (
        <div
          id={panelId}
          role="region"
          aria-label="Notifications"
          data-testid="notification-bell-panel"
          className="absolute right-0 top-full z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] shadow-[var(--shadow-raised)]"
        >
          <div className="flex items-center justify-between border-b border-[var(--color-line)] px-3 py-2.5">
            <span className="text-xs font-semibold text-[var(--color-ink-2)]">
              Notifications
            </span>
            {unreadCount > 0 ? (
              <span className="text-xs font-medium text-[var(--color-brand-700)]">
                {unreadCount} unread
              </span>
            ) : null}
          </div>

          <div className="max-h-80 overflow-y-auto">
            {inboxQuery.isPending ? (
              <p
                role="status"
                className="px-3 py-4 text-xs text-[var(--color-mute)]"
              >
                Loading notifications…
              </p>
            ) : items.length === 0 ? (
              <p
                className="px-3 py-4 text-xs text-[var(--color-mute)]"
                data-testid="notification-bell-empty"
              >
                {inboxQuery.data?.unavailable
                  ? "Notifications are unavailable right now."
                  : "You are all caught up."}
              </p>
            ) : (
              <ul className="divide-y divide-[var(--color-line-2)]">
                {items.map((item) => {
                  const safeDestination = recipientDestinationHref(item);
                  const isUnread = item.status === "unread";
                  return (
                    <li
                      key={item.id}
                      data-testid={`notification-bell-item-${item.id}`}
                      className={cn(
                        "px-3 py-2.5 text-sm",
                        isUnread && "bg-[var(--color-brand-50)]/60",
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          {safeDestination ? (
                            <Link
                              href={internalAppHref(safeDestination) ?? "/app"}
                              onClick={() => {
                                setOpen(false);
                                if (isUnread && !statusMutation.isPending) {
                                  statusMutation.mutate({ item, nextStatus: "read" });
                                }
                              }}
                              className="block font-medium text-[var(--color-ink)] hover:text-[var(--color-brand-700)] hover:underline"
                            >
                              {item.title}
                            </Link>
                          ) : (
                            <p className="font-medium text-[var(--color-ink)]">
                              {item.title}
                            </p>
                          )}
                          {item.target_label ? (
                            <p className="mt-0.5 truncate text-xs text-[var(--color-ink-2)]">
                              {item.target_label}
                            </p>
                          ) : null}
                          {item.body ? (
                            <p className="mt-1 line-clamp-2 text-xs text-[var(--color-mute)]">
                              {parseAlertCardDetails(item.body).cleanedBody || item.body}
                            </p>
                          ) : null}
                        </div>
                        {isUnread ? (
                          <span
                            aria-label="Unread"
                            className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[var(--color-brand-700)]"
                          />
                        ) : null}
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-[var(--color-mute)]">
                        <time dateTime={item.created_at}>
                          {formatLegalDateTime(item.created_at)}
                        </time>
                        <div className="flex items-center gap-2.5">
                          {isUnread ? (
                            <button
                              type="button"
                              disabled={statusMutation.isPending}
                              onClick={() =>
                                statusMutation.mutate({ item, nextStatus: "read" })
                              }
                              className="inline-flex items-center gap-1 font-medium text-[var(--color-brand-700)] hover:underline disabled:text-[var(--color-disabled-text)]"
                            >
                              <Check className="h-3 w-3" aria-hidden />
                              Mark read
                            </button>
                          ) : null}
                          <button
                            type="button"
                            disabled={statusMutation.isPending}
                            onClick={() =>
                              statusMutation.mutate({ item, nextStatus: "dismissed" })
                            }
                            aria-label={`Dismiss ${item.title}`}
                            className="inline-flex items-center gap-0.5 text-[var(--color-mute)] hover:text-[var(--color-ink)] hover:underline disabled:text-[var(--color-disabled-text)]"
                          >
                            <X className="h-3 w-3" aria-hidden />
                            Dismiss
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="border-t border-[var(--color-line)] px-3 py-2">
            <Link
              href="/app/notification-preferences"
              data-testid="notification-bell-preferences"
              onClick={() => setOpen(false)}
              className="block text-xs font-medium text-[var(--color-brand-700)] hover:underline"
            >
              Notification preferences
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function NotificationBell() {
  const queryClient = useContext(QueryClientContext);
  if (!queryClient) {
    return <StaticNotificationBell />;
  }
  return <LiveNotificationBell />;
}
