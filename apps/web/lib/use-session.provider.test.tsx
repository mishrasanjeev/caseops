import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { apiRequestMock, refreshAccessTokenMock } = vi.hoisted(() => ({
  apiRequestMock: vi.fn(),
  refreshAccessTokenMock: vi.fn(() => Promise.resolve("fresh-token")),
}));

vi.mock("@/lib/api/client", () => ({
  apiRequest: apiRequestMock,
  refreshAccessToken: () => refreshAccessTokenMock(),
}));

import { useCapability, useResolvedCapabilities, useRole } from "@/lib/capabilities";
import { clearSession, storeSession } from "@/lib/session";
import { SessionProvider, useSession } from "@/lib/use-session";

function buildSession() {
  return {
    access_token: "test-token",
    token_type: "bearer" as const,
    company: {
      id: "00000000-0000-0000-0000-000000000001",
      slug: "test-co",
      name: "Test Co",
      company_type: "law_firm" as const,
      tenant_key: "tenant-test-co",
      is_active: true,
      created_at: "2026-04-01T00:00:00Z",
    },
    user: {
      id: "00000000-0000-0000-0000-000000000002",
      email: "test@test-co.in",
      full_name: "Test User",
      is_active: true,
      created_at: "2026-04-01T00:00:00Z",
    },
    membership: {
      id: "00000000-0000-0000-0000-000000000003",
      role: "admin" as const,
      is_active: true,
      created_at: "2026-04-01T00:00:00Z",
    },
    capabilities: ["matters:edit", "documents:delete"],
    mfa_required: false,
    mfa_challenge_required: false,
    mfa_enrollment_required: false,
    mfa_challenge_reason: null,
  };
}

function SessionConsumer({ id }: { id: number }) {
  const session = useSession();
  return <div data-testid={`session-${id}`}>{session.status}</div>;
}

function CapabilityConsumer({ id }: { id: number }) {
  const canEdit = useCapability("matters:edit");
  return <div data-testid={`cap-${id}`}>{String(canEdit)}</div>;
}

function RoleConsumer({ id }: { id: number }) {
  const role = useRole();
  return <div data-testid={`role-${id}`}>{role ?? "none"}</div>;
}

function ResolvedCapsConsumer() {
  const caps = useResolvedCapabilities();
  return <div data-testid="resolved-caps">{caps?.join(",") ?? "none"}</div>;
}

describe("SessionProvider", () => {
  let clock = Date.UTC(2031, 0, 1);

  beforeEach(() => {
    window.localStorage.clear();
    apiRequestMock.mockReset();
    apiRequestMock.mockResolvedValue(undefined);
    refreshAccessTokenMock.mockClear();
    vi.useFakeTimers();
    clock += 60 * 60 * 1000;
    vi.setSystemTime(clock);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    window.localStorage.clear();
  });

  it("mounts only one interval, one visibilitychange listener, and one session listener across 10 nested consumers", async () => {
    storeSession(buildSession());

    const setIntervalSpy = vi.spyOn(window, "setInterval");
    const docAddListenerSpy = vi.spyOn(document, "addEventListener");
    const winAddListenerSpy = vi.spyOn(window, "addEventListener");

    render(
      <SessionProvider>
        <SessionConsumer id={1} />
        <SessionConsumer id={2} />
        <SessionConsumer id={3} />
        <CapabilityConsumer id={4} />
        <CapabilityConsumer id={5} />
        <CapabilityConsumer id={6} />
        <RoleConsumer id={7} />
        <RoleConsumer id={8} />
        <RoleConsumer id={9} />
        <ResolvedCapsConsumer />
      </SessionProvider>,
    );

    expect(screen.getByTestId("session-1")).toHaveTextContent("authenticated");
    expect(screen.getByTestId("cap-4")).toHaveTextContent("true");
    expect(screen.getByTestId("role-7")).toHaveTextContent("admin");
    expect(screen.getByTestId("resolved-caps")).toHaveTextContent(
      "matters:edit,documents:delete",
    );

    const refreshIntervals = setIntervalSpy.mock.calls.filter(
      ([, delay]) => delay === 45 * 60 * 1000,
    );
    expect(refreshIntervals).toHaveLength(1);

    const visibilityListeners = docAddListenerSpy.mock.calls.filter(
      ([eventName]) => eventName === "visibilitychange",
    );
    expect(visibilityListeners).toHaveLength(1);

    const sessionChangeListeners = winAddListenerSpy.mock.calls.filter(
      ([eventName]) => eventName === "caseops:session-change",
    );
    expect(sessionChangeListeners).toHaveLength(1);

    const storageListeners = winAddListenerSpy.mock.calls.filter(
      ([eventName]) => eventName === "storage",
    );
    expect(storageListeners).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(45 * 60 * 1000 + 50);
    });
    expect(refreshAccessTokenMock).toHaveBeenCalledTimes(1);

    // Clearing the session propagates cleanly to all 10 consumers.
    act(() => {
      clearSession();
    });
    expect(screen.getByTestId("session-1")).toHaveTextContent("anonymous");
    expect(screen.getByTestId("cap-4")).toHaveTextContent("false");
    expect(screen.getByTestId("role-7")).toHaveTextContent("none");
  });
});
