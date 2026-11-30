import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { replaceMock } = vi.hoisted(() => ({ replaceMock: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: replaceMock }) }));
vi.mock("@/lib/use-session", () => ({
  useSession: () => ({ status: "anonymous", token: null, context: null, signOut: vi.fn() }),
}));

import { RequireAuth } from "@/components/app/RequireAuth";

describe("RequireAuth", () => {
  afterEach(() => {
    replaceMock.mockReset();
    window.history.replaceState(null, "", "/");
  });

  it("keeps the path, query and section anchor for after sign-in", () => {
    window.history.replaceState(null, "", "/app/guide?from=sidebar#research");
    render(
      <RequireAuth>
        <p>workspace</p>
      </RequireAuth>,
    );
    expect(replaceMock).toHaveBeenCalledWith(
      `/sign-in?next=${encodeURIComponent("/app/guide?from=sidebar#research")}`,
    );
  });
});
