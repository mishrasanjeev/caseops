import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useDebouncedValue } from "./use-debounced-value";

describe("useDebouncedValue", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns the initial value synchronously and defaults delayMs to 250ms", () => {
    const { result, rerender } = renderHook(
      ({ value }) => useDebouncedValue(value),
      { initialProps: { value: "initial" } },
    );

    expect(result.current).toBe("initial");

    rerender({ value: "updated" });
    act(() => {
      vi.advanceTimersByTime(249);
    });
    expect(result.current).toBe("initial");

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe("updated");
  });

  it("resets the debounce timer on rapid consecutive changes and emits only the settled value", () => {
    const { result, rerender } = renderHook(
      ({ value, delayMs }) => useDebouncedValue(value, delayMs),
      { initialProps: { value: "", delayMs: 200 } },
    );

    rerender({ value: "r", delayMs: 200 });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(result.current).toBe("");

    rerender({ value: "ra", delayMs: 200 });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(result.current).toBe("");

    rerender({ value: "rao", delayMs: 200 });
    act(() => {
      vi.advanceTimersByTime(199);
    });
    expect(result.current).toBe("");

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe("rao");
  });

  it("supports generic non-string values and non-positive delays", () => {
    const first = { q: "alpha", page: 1 };
    const second = { q: "beta", page: 2 };
    const { result, rerender } = renderHook(
      ({ value, delayMs }) => useDebouncedValue(value, delayMs),
      { initialProps: { value: first as { q: string; page: number } | null, delayMs: 0 } },
    );

    expect(result.current).toBe(first);

    rerender({ value: second, delayMs: -50 });
    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(result.current).toBe(second);

    rerender({ value: null, delayMs: 100 });
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(result.current).toBeNull();
  });

  it("clears any pending timer on unmount", () => {
    const clearSpy = vi.spyOn(globalThis, "clearTimeout");
    const { rerender, unmount } = renderHook(
      ({ value }) => useDebouncedValue(value, 300),
      { initialProps: { value: "a" } },
    );

    rerender({ value: "b" });
    unmount();

    expect(clearSpy).toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(500);
    });
  });
});
