import type { InfiniteData } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const toastErrorMock = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({
  toast: { error: toastErrorMock, success: vi.fn() },
}));

import { useServerPages } from "@/lib/use-server-pages";

type Page = { items: string[] };

describe("useServerPages", () => {
  beforeEach(() => {
    toastErrorMock.mockReset();
  });

  it("navigates across already-loaded pages, fetches remote next pages, reports fetch errors, and resets on listKey change", async () => {
    const initialData: InfiniteData<Page, unknown> = {
      pages: [{ items: ["a"] }, { items: ["b"] }],
      pageParams: [null, "p2"],
    };
    const fetchNextPage = vi.fn();

    const { result, rerender } = renderHook(
      (props: { listKey: string; data: InfiniteData<Page, unknown> | undefined; hasNextPage: boolean }) =>
        useServerPages({
          ...props,
          fetchNextPage,
          errorMessage: "Could not load next page.",
        }),
      { initialProps: { listKey: "k1", data: initialData, hasNextPage: true } },
    );

    expect(result.current.pageIndex).toBe(0);
    expect(result.current.page).toEqual({ items: ["a"] });
    expect(result.current.firstPage).toEqual({ items: ["a"] });
    expect(result.current.canPreviousPage).toBe(false);
    expect(result.current.canNextPage).toBe(true);

    // Move to already-loaded page 2 without invoking fetchNextPage
    await act(async () => {
      await result.current.goToNextPage();
    });
    expect(result.current.pageIndex).toBe(1);
    expect(result.current.page).toEqual({ items: ["b"] });
    expect(result.current.canPreviousPage).toBe(true);
    expect(fetchNextPage).not.toHaveBeenCalled();

    // Fetch next page failure emits error toast and stays on page 2
    fetchNextPage.mockResolvedValueOnce({ isError: true, error: new Error("Server busy") });
    await act(async () => {
      await result.current.goToNextPage();
    });
    expect(toastErrorMock).toHaveBeenCalledWith("Server busy");
    expect(result.current.pageIndex).toBe(1);

    // Fetch next page success advances to page 3
    const extendedData: InfiniteData<Page, unknown> = {
      pages: [{ items: ["a"] }, { items: ["b"] }, { items: ["c"] }],
      pageParams: [null, "p2", "p3"],
    };
    fetchNextPage.mockResolvedValueOnce({ isError: false, error: null, data: extendedData });
    await act(async () => {
      await result.current.goToNextPage();
    });
    rerender({ listKey: "k1", data: extendedData, hasNextPage: false });
    expect(result.current.pageIndex).toBe(2);
    expect(result.current.canNextPage).toBe(false);

    // Calling goToNextPage when !hasNextPage is a no-op
    fetchNextPage.mockClear();
    await act(async () => {
      await result.current.goToNextPage();
    });
    expect(fetchNextPage).not.toHaveBeenCalled();

    // Previous page
    act(() => {
      result.current.goToPreviousPage();
    });
    expect(result.current.pageIndex).toBe(1);

    // Changing listKey resets pageIndex to 0
    rerender({ listKey: "k2", data: extendedData, hasNextPage: false });
    expect(result.current.pageIndex).toBe(0);
  });
});
