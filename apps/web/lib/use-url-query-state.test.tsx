import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  useDebouncedValue,
  useUrlQueryParam,
  useUrlQueryParams,
} from "@/lib/use-url-query-state";

function MultiHookProbe() {
  const [params, setParams] = useUrlQueryParams({
    tab: "overview",
    run: "",
  });
  const [singleTab, setSingleTab] = useUrlQueryParam("tab", "overview");
  const debouncedRun = useDebouncedValue(params.run, 200);

  return (
    <div>
      <span data-testid="tab-val">{params.tab}</span>
      <span data-testid="single-tab-val">{singleTab}</span>
      <span data-testid="run-val">{params.run}</span>
      <span data-testid="debounced-val">{debouncedRun}</span>
      <button
        type="button"
        onClick={() => setParams({ tab: "counter", run: "run-99" })}
      >
        Set counter
      </button>
      <button
        type="button"
        onClick={() => setSingleTab("crosswalk", { history: "push" })}
      >
        Push crosswalk
      </button>
      <button
        type="button"
        onClick={() => setParams({ tab: "overview", run: "" })}
      >
        Reset defaults
      </button>
    </div>
  );
}

describe("use-url-query-state", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.history.replaceState(null, "", "/app/research/brief-analysis?tab=quotes#top");
  });

  afterEach(() => {
    vi.useRealTimers();
    window.history.replaceState(null, "", "/");
  });

  it("hydrates from window.location.search, updates URL via replaceState/pushState, syncs sibling hooks, and preserves hash", () => {
    render(<MultiHookProbe />);

    expect(screen.getByTestId("tab-val")).toHaveTextContent("quotes");
    expect(screen.getByTestId("single-tab-val")).toHaveTextContent("quotes");
    expect(screen.getByTestId("run-val")).toHaveTextContent("");

    fireEvent.click(screen.getByRole("button", { name: "Set counter" }));
    expect(window.location.search).toBe("?tab=counter&run=run-99");
    expect(window.location.hash).toBe("#top");
    expect(screen.getByTestId("tab-val")).toHaveTextContent("counter");
    expect(screen.getByTestId("single-tab-val")).toHaveTextContent("counter");
    expect(screen.getByTestId("run-val")).toHaveTextContent("run-99");

    // Debounce waits 200ms before updating debouncedRun
    expect(screen.getByTestId("debounced-val")).toHaveTextContent("");
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.getByTestId("debounced-val")).toHaveTextContent("run-99");

    // pushState option updates history and syncs both hooks
    fireEvent.click(screen.getByRole("button", { name: "Push crosswalk" }));
    expect(window.location.search).toBe("?tab=crosswalk&run=run-99");
    expect(screen.getByTestId("tab-val")).toHaveTextContent("crosswalk");

    // Browser popstate syncs hooks back
    act(() => {
      window.history.replaceState(null, "", "/app/research/brief-analysis?tab=treatments");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(screen.getByTestId("tab-val")).toHaveTextContent("treatments");
    expect(screen.getByTestId("run-val")).toHaveTextContent("");
    // Empty value clears debounced value immediately without delay
    expect(screen.getByTestId("debounced-val")).toHaveTextContent("");

    // Resetting to defaults strips default keys cleanly
    fireEvent.click(screen.getByRole("button", { name: "Reset defaults" }));
    expect(window.location.search).toBe("");
    expect(screen.getByTestId("tab-val")).toHaveTextContent("overview");
  });
});
