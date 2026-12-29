import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError, NetworkError } from "@/lib/api/config";

const { apiRequestMock, toastInfoMock, sessionContext } = vi.hoisted(() => ({
  apiRequestMock: vi.fn(),
  toastInfoMock: vi.fn(),
  sessionContext: {
    current: {
      company: { id: "co-1", name: "Aster Legal" },
      user: { id: "u-1", email: "asha@aster.example", full_name: "Asha Legal" },
      membership: { id: "mem-1", role: "owner" },
    } as Record<string, unknown> | null,
  },
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: apiRequestMock,
}));

vi.mock("@/lib/use-session", () => ({
  useSession: () => ({ context: sessionContext.current }),
}));

vi.mock("sonner", () => ({
  toast: { info: toastInfoMock, success: vi.fn(), error: vi.fn() },
}));

import {
  NOTIFICATION_BELL_IDLE_MS,
  NOTIFICATION_BELL_POLL_INTERVAL_MS,
  NotificationBell,
} from "./NotificationBell";

const SAMPLE_INBOX = {
  items: [
    {
      id: "notif-1",
      title: "Hearing tomorrow at Delhi High Court",
      body: "Item 14 before Court 3.",
      status: "unread",
      created_at: "2026-12-20T09:00:00Z",
      read_at: null,
      target: { kind: "matter", id: "matter/1" },
      target_label: "MTR-2026-014 · Rao v. Union",
    },
    {
      id: "notif-2",
      title: "Trademark renewal due in 30 days",
      body: null,
      status: "read",
      created_at: "2026-12-19T12:00:00Z",
      read_at: "2026-12-19T13:00:00Z",
      target: { kind: "ip_docket", id: "docket-42" },
      target_label: "TM-9921",
    },
  ],
  next_cursor: null,
  scope: "delivered_hearing_and_ip_renewal",
  history_exhausted: true,
};

function renderWithQuery(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return {
    client,
    ...render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>),
  };
}

describe("NotificationBell", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    toastInfoMock.mockReset();
    apiRequestMock.mockResolvedValue(SAMPLE_INBOX);
    sessionContext.current = {
      company: { id: "co-1", name: "Aster Legal" },
      user: { id: "u-1", email: "asha@aster.example", full_name: "Asha Legal" },
      membership: { id: "mem-1", role: "owner" },
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders a safe fallback link without throwing when mounted outside QueryClientProvider", () => {
    render(<NotificationBell />);

    const link = screen.getByRole("link", { name: "Notifications" });
    expect(link).toHaveAttribute("href", "/app/notification-preferences");
    expect(apiRequestMock).not.toHaveBeenCalled();
  });

  it("defers the initial fetch until mount queries finish plus the 1200ms idle timer", async () => {
    vi.useFakeTimers();
    let resolvePageQuery!: (value: string) => void;
    function PageQuerySibling() {
      useQuery({
        queryKey: ["page-mount-probe"],
        queryFn: () =>
          new Promise<string>((resolve) => {
            resolvePageQuery = resolve;
          }),
      });
      return null;
    }

    renderWithQuery(
      <>
        <PageQuerySibling />
        <NotificationBell />
      </>,
    );

    // While a page query is in flight, even after 2 seconds the bell stays idle.
    await act(async () => {
      vi.advanceTimersByTime(NOTIFICATION_BELL_IDLE_MS + 1000);
    });
    expect(apiRequestMock).not.toHaveBeenCalled();

    // Finish the page query and let React Query notify subscribers (isFetching -> 0).
    await act(async () => {
      resolvePageQuery("done");
      await vi.advanceTimersByTimeAsync(1);
    });
    // Bell still waits the full 1200ms idle window after queries finish.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(NOTIFICATION_BELL_IDLE_MS - 100);
    });
    expect(apiRequestMock).not.toHaveBeenCalled();

    // After the full 1200ms idle delay, the single inbox GET runs and paints the badge.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(apiRequestMock).toHaveBeenCalledTimes(1);
    expect(apiRequestMock).toHaveBeenCalledWith(
      "/api/recipient-inbox?view=active&limit=25",
      { signal: expect.any(AbortSignal) },
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(screen.getByTestId("notification-bell-badge")).toHaveTextContent("1");
  });

  it("fetches immediately on click, renders safe target and action_path links, auto-marks read on click, and supports dismiss", async () => {
    const user = userEvent.setup();
    apiRequestMock.mockResolvedValueOnce({
      ...SAMPLE_INBOX,
      items: [
        {
          ...SAMPLE_INBOX.items[0],
          action_path: "/app/matters/matter%2F1/hearings",
        },
        SAMPLE_INBOX.items[1],
        {
          id: "notif-3",
          title: "Prepaid wallet balance is low",
          body: "Top up your wallet to keep critical alerts running.",
          status: "unread",
          created_at: "2026-12-20T10:00:00Z",
          read_at: null,
          target: { kind: "workspace", id: "co-1" },
          target_label: "Aster Legal",
          action_path: "/app/admin/billing",
        },
      ],
    });
    renderWithQuery(<NotificationBell />);

    expect(apiRequestMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Notifications" }));

    const panel = await screen.findByTestId("notification-bell-panel");
    expect(panel).toBeVisible();
    expect(apiRequestMock).toHaveBeenCalledTimes(1);

    const matterLink = await screen.findByRole("link", {
      name: "Hearing tomorrow at Delhi High Court",
    });
    expect(matterLink).toHaveAttribute("href", "/app/matters/matter%2F1/hearings");

    const docketLink = screen.getByRole("link", {
      name: "Trademark renewal due in 30 days",
    });
    expect(docketLink).toHaveAttribute("href", "/app/ip?docket=docket-42");

    const billingLink = screen.getByRole("link", {
      name: "Prepaid wallet balance is low",
    });
    expect(billingLink).toHaveAttribute("href", "/app/admin/billing");

    expect(screen.getByTestId("notification-bell-preferences")).toHaveAttribute(
      "href",
      "/app/notification-preferences",
    );
    expect(screen.getByTestId("notification-bell-badge")).toHaveTextContent("2");

    // Mark read calls PATCH /api/recipient-inbox/:id and refreshes the list.
    apiRequestMock
      .mockResolvedValueOnce({ ...SAMPLE_INBOX.items[0], status: "read" })
      .mockResolvedValueOnce({
        ...SAMPLE_INBOX,
        items: [
          { ...SAMPLE_INBOX.items[0], status: "read" },
          SAMPLE_INBOX.items[1],
        ],
      });

    await user.click(screen.getAllByRole("button", { name: "Mark read" })[0]);
    await waitFor(() =>
      expect(apiRequestMock).toHaveBeenCalledWith("/api/recipient-inbox/notif-1", {
        method: "PATCH",
        body: { expected_status: "unread", status: "read" },
      }),
    );
    await waitFor(() =>
      expect(screen.queryByTestId("notification-bell-badge")).toBeNull(),
    );

    // Dismiss calls PATCH with status=dismissed.
    apiRequestMock
      .mockResolvedValueOnce({ ...SAMPLE_INBOX.items[1], status: "dismissed" })
      .mockResolvedValueOnce({
        ...SAMPLE_INBOX,
        items: [{ ...SAMPLE_INBOX.items[0], status: "read" }],
      });
    await user.click(
      screen.getByRole("button", { name: "Dismiss Trademark renewal due in 30 days" }),
    );
    await waitFor(() =>
      expect(apiRequestMock).toHaveBeenCalledWith("/api/recipient-inbox/notif-2", {
        method: "PATCH",
        body: { expected_status: "read", status: "dismissed" },
      }),
    );

    // Escape closes the popover cleanly.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("notification-bell-panel")).toBeNull();
  });

  it("updates cached item status from server-confirmed PATCH response so immediate dismiss sends expected_status=read", async () => {
    const user = userEvent.setup();
    apiRequestMock.mockResolvedValueOnce({
      items: [SAMPLE_INBOX.items[0]],
      next_cursor: null,
      history_exhausted: true,
    });
    renderWithQuery(<NotificationBell />);

    await user.click(screen.getByRole("button", { name: "Notifications" }));
    const link = await screen.findByRole("link", {
      name: "Hearing tomorrow at Delhi High Court",
    });

    // Clicking the unread link closes the popover (disabling inboxQuery while idleReady=false)
    // and fires PATCH expected_status=unread -> status=read.
    apiRequestMock.mockResolvedValueOnce({
      ...SAMPLE_INBOX.items[0],
      status: "read",
      read_at: "2026-12-20T10:05:00Z",
    });
    await user.click(link);
    await waitFor(() =>
      expect(apiRequestMock).toHaveBeenCalledWith("/api/recipient-inbox/notif-1", {
        method: "PATCH",
        body: { expected_status: "unread", status: "read" },
      }),
    );

    // Reopen bell immediately; cached item is already status=read so Dismiss sends expected_status=read.
    apiRequestMock.mockResolvedValueOnce({
      items: [{ ...SAMPLE_INBOX.items[0], status: "read", read_at: "2026-12-20T10:05:00Z" }],
      next_cursor: null,
      history_exhausted: true,
    });
    await user.click(screen.getByRole("button", { name: "Notifications" }));
    const dismissBtn = await screen.findByRole("button", {
      name: "Dismiss Hearing tomorrow at Delhi High Court",
    });

    apiRequestMock
      .mockResolvedValueOnce({
        ...SAMPLE_INBOX.items[0],
        status: "dismissed",
      })
      .mockResolvedValueOnce({
        items: [],
        next_cursor: null,
        history_exhausted: true,
      });
    await user.click(dismissBtn);
    await waitFor(() =>
      expect(apiRequestMock).toHaveBeenCalledWith("/api/recipient-inbox/notif-1", {
        method: "PATCH",
        body: { expected_status: "read", status: "dismissed" },
      }),
    );
    await waitFor(() =>
      expect(screen.queryByTestId("notification-bell-item-notif-1")).toBeNull(),
    );
  });

  it.each([
    ["403 forbidden", new ApiError(403, "Forbidden", null)],
    ["404 not found", new ApiError(404, "Not found", null)],
    ["network failure", new NetworkError("Offline", new Error("Offline"))],
  ])("handles %s quietly without badge or thrown error", async (_label, error) => {
    apiRequestMock.mockRejectedValueOnce(error);
    const user = userEvent.setup();
    renderWithQuery(<NotificationBell />);

    await user.click(screen.getByRole("button", { name: "Notifications" }));
    expect(await screen.findByTestId("notification-bell-empty")).toHaveTextContent(
      "Notifications are unavailable right now.",
    );
    expect(screen.queryByTestId("notification-bell-badge")).toBeNull();
    expect(screen.getByTestId("notification-bell-preferences")).toHaveAttribute(
      "href",
      "/app/notification-preferences",
    );
  });

  it("polls every 30s and surfaces a clickable live toast when a new cause-list alert arrives", async () => {
    vi.useFakeTimers();
    apiRequestMock
      .mockResolvedValueOnce(SAMPLE_INBOX)
      .mockResolvedValueOnce({
        ...SAMPLE_INBOX,
        items: [
          {
            id: "notif-cl-live",
            title: "Listed on cause list (2026-12-28): MTR-2026-041",
            body: "High Court of Delhi (daily v1): Item 14 · Court 3",
            status: "unread",
            created_at: "2026-12-28T05:30:00Z",
            read_at: null,
            target: { kind: "matter", id: "matter-41" },
            target_label: "MTR-2026-041 · Horizon Infra",
            action_path: "/app/cause-list?date=2026-12-28",
          },
          ...SAMPLE_INBOX.items,
        ],
      });

    renderWithQuery(<NotificationBell />);

    // Initial idle fetch seeds seen unread IDs silently (no startup toast).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(NOTIFICATION_BELL_IDLE_MS + 100);
    });
    expect(apiRequestMock).toHaveBeenCalledTimes(1);
    expect(toastInfoMock).not.toHaveBeenCalled();

    // After 30s background poll interval, new cause-list alert triggers live toast + badge increment.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(NOTIFICATION_BELL_POLL_INTERVAL_MS + 100);
    });
    expect(apiRequestMock).toHaveBeenCalledTimes(2);
    expect(toastInfoMock).toHaveBeenCalledWith(
      "Listed on cause list (2026-12-28): MTR-2026-041",
      expect.objectContaining({
        description: "High Court of Delhi (daily v1): Item 14 · Court 3",
        action: expect.objectContaining({
          label: "Open",
          onClick: expect.any(Function),
        }),
      }),
    );
    expect(screen.getByTestId("notification-bell-badge")).toHaveTextContent("2");
  });

  it("renders unread count with '+' suffix when next_cursor is present and preserves cached alerts across transient poll errors", async () => {
    vi.useFakeTimers();
    apiRequestMock
      .mockResolvedValueOnce({
        ...SAMPLE_INBOX,
        next_cursor: "cursor-page-2",
      })
      .mockRejectedValueOnce(new Error("Temporary 503 gateway blip"));

    renderWithQuery(<NotificationBell />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(NOTIFICATION_BELL_IDLE_MS + 100);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(screen.getByTestId("notification-bell-badge")).toHaveTextContent("1+");

    // Transient poll failure should preserve the cached unread badge instead of blanking it.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(NOTIFICATION_BELL_POLL_INTERVAL_MS + 100);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(screen.getByTestId("notification-bell-badge")).toHaveTextContent("1+");
  });
});
