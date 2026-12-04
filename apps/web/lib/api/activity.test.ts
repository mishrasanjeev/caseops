import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { trackApiRequest, whenApiQuiet } from "./activity";

describe("API activity", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits for in-flight reads to finish and stay quiet before resolving", async () => {
    let finish: () => void = () => undefined;
    const pending = trackApiRequest(() => new Promise<void>((resolve) => { finish = resolve; }));
    let quiet: boolean | undefined;
    void whenApiQuiet(2_000, new AbortController().signal).then((value) => { quiet = value; });

    await vi.advanceTimersByTimeAsync(10_000);
    expect(quiet).toBeUndefined();

    finish();
    await pending;
    await vi.advanceTimersByTimeAsync(1_900);
    expect(quiet).toBeUndefined();
    await vi.advanceTimersByTimeAsync(200);
    expect(quiet).toBe(true);
  });

  it("restarts the quiet window when a read starts and ends during the wait", async () => {
    let quiet: boolean | undefined;
    void whenApiQuiet(2_000, new AbortController().signal).then((value) => { quiet = value; });
    await vi.advanceTimersByTimeAsync(1_500);
    await trackApiRequest(async () => undefined);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(quiet).toBeUndefined();
    await vi.advanceTimersByTimeAsync(600);
    expect(quiet).toBe(true);
  });

  it("resolves false when the caller aborts first", async () => {
    const controller = new AbortController();
    let quiet: boolean | undefined;
    void whenApiQuiet(2_000, controller.signal).then((value) => { quiet = value; });
    controller.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(quiet).toBe(false);
  });

  it("counts a failed read as finished", async () => {
    await expect(trackApiRequest(async () => { throw new Error("offline"); })).rejects.toThrow("offline");
    let quiet: boolean | undefined;
    void whenApiQuiet(2_000, new AbortController().signal).then((value) => { quiet = value; });
    await vi.advanceTimersByTimeAsync(2_100);
    expect(quiet).toBe(true);
  });
});
