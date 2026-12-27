import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AsyncJobStatusBanner, asyncErrorHeadline } from "@/components/ui/AsyncJobStatusBanner";
import type { AsyncAiJobRecord } from "@/lib/api/ai-jobs";
import { ApiError, NetworkError, classifyAsyncError, isTimeoutError } from "@/lib/api/config";

const { listMock, getMock, cancelMock } = vi.hoisted(() => ({
  listMock: vi.fn(),
  getMock: vi.fn(),
  cancelMock: vi.fn(),
}));

vi.mock("@/lib/api/ai-jobs", async (load) => ({
  ...(await load<typeof import("@/lib/api/ai-jobs")>()),
  listAsyncAiJobs: listMock,
  getAsyncAiJob: getMock,
  cancelAsyncAiJob: cancelMock,
}));

import { useAsyncAiJob } from "@/lib/hooks/useAsyncAiJob";

function makeJob(overrides: Partial<AsyncAiJobRecord> = {}): AsyncAiJobRecord {
  const now = new Date().toISOString();
  return {
    id: "job-1",
    company_id: "comp-1",
    matter_id: "m-1",
    created_by_membership_id: "mem-1",
    kind: "recommendation_generate",
    resource_id: "m-1:forum",
    status: "queued",
    progress_stage: "queued",
    progress_pct: 5,
    stage_label: "Queued for forum selection analysis",
    result_resource_type: null,
    result_resource_id: null,
    result: null,
    error_http_status: null,
    error_code: null,
    error_problem_type: null,
    error_detail: null,
    attempt_count: 0,
    deduplicated: false,
    created_at: now,
    started_at: null,
    updated_at: now,
    completed_at: null,
    ...overrides,
  };
}

function Harness({
  enqueue,
  onCompleted,
  pollIntervalMs = 20,
}: {
  enqueue: () => Promise<AsyncAiJobRecord>;
  onCompleted?: (res: Record<string, unknown>) => void;
  pollIntervalMs?: number;
}) {
  const job = useAsyncAiJob({
    kind: "recommendation_generate",
    matterId: "m-1",
    pollIntervalMs,
    onCompleted,
  });

  return (
    <div>
      <button
        type="button"
        data-testid="start-btn"
        onClick={() => void job.start(enqueue)}
      >
        Start
      </button>
      <AsyncJobStatusBanner
        actionLabel="Forum generation"
        job={job.job}
        isActive={job.isActive}
        isCancelling={job.isCancelling}
        elapsedSeconds={job.elapsedSeconds}
        pollErrorCount={job.pollErrorCount}
        error={job.lastError}
        onCancel={() => void job.cancel()}
        onRetry={() => void job.start(enqueue)}
        onDismiss={job.clearError}
      />
    </div>
  );
}

describe("Async AI job error classification and useAsyncAiJob hook", () => {
  beforeEach(() => {
    listMock.mockReset();
    getMock.mockReset();
    cancelMock.mockReset();
    listMock.mockResolvedValue({ jobs: [] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("classifies timeout, grounding, quota, provider, and conflict errors accurately", () => {
    const netTimeout = new NetworkError(
      "The workspace API did not respond within 90 seconds. Try again.",
      new DOMException("Request deadline exceeded.", "TimeoutError"),
    );
    expect(isTimeoutError(netTimeout)).toBe(true);
    expect(classifyAsyncError(netTimeout).kind).toBe("timeout");
    expect(asyncErrorHeadline("Forum generation", classifyAsyncError(netTimeout))).toBe(
      "Forum generation took longer than expected",
    );

    const grounding = new ApiError(422, "No verified citations matched.", {}, "needs_grounding");
    expect(isTimeoutError(grounding)).toBe(false);
    expect(classifyAsyncError(grounding).kind).toBe("grounding");
    expect(asyncErrorHeadline("Forum generation", classifyAsyncError(grounding))).toBe(
      "Forum generation needs more grounding",
    );

    const quota = new ApiError(429, "Quota reached", {}, "llm_quota_exhausted");
    expect(classifyAsyncError(quota).kind).toBe("quota");

    const provider = new ApiError(503, "Upstream overloaded", {}, "provider_unavailable");
    expect(classifyAsyncError(provider).kind).toBe("provider");

    const conflict = new ApiError(409, "Matter disposed", {}, "conflict");
    expect(classifyAsyncError(conflict).kind).toBe("conflict");
  });

  it("polls through transient network blips and completes cleanly", async () => {
    const queued = makeJob({ id: "job-blip", status: "queued", progress_pct: 5 });
    const running = makeJob({
      id: "job-blip",
      status: "running",
      progress_stage: "generating",
      progress_pct: 70,
      stage_label: "Synthesizing grounded forum analysis…",
    });
    const completed = makeJob({
      id: "job-blip",
      status: "completed",
      progress_pct: 100,
      result: { id: "rec-done", type: "forum" },
    });

    const enqueue = vi.fn().mockResolvedValue(queued);
    const onCompleted = vi.fn();
    getMock
      .mockRejectedValueOnce(new NetworkError("Transient blip", new Error("offline")))
      .mockResolvedValueOnce(running)
      .mockResolvedValueOnce(completed);

    render(<Harness enqueue={enqueue} onCompleted={onCompleted} pollIntervalMs={15} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId("start-btn"));
    });

    await waitFor(() =>
      expect(onCompleted).toHaveBeenCalledWith({ id: "rec-done", type: "forum" }, completed),
    );
    expect(screen.queryByTestId("async-job-error")).not.toBeInTheDocument();
  });

  it("auto-resumes an active job on mount, formats elapsed time, and supports cancel", async () => {
    const twoMinsAgo = new Date(Date.now() - 125_000).toISOString();
    const active = makeJob({
      id: "job-resume",
      status: "running",
      progress_pct: 45,
      stage_label: "",
      created_at: twoMinsAgo,
    });
    const cancelled = makeJob({ id: "job-resume", status: "cancelled" });
    listMock.mockResolvedValueOnce({ jobs: [active] });
    getMock.mockResolvedValue(active);
    cancelMock.mockResolvedValueOnce(cancelled);

    const onCancelled = vi.fn();
    function ResumeHarness() {
      const job = useAsyncAiJob({
        kind: "recommendation_generate",
        matterId: "m-1",
        pollIntervalMs: 500,
        onCancelled,
      });
      return (
        <div>
          <button type="button" data-testid="reset-btn" onClick={job.reset}>
            Reset
          </button>
          <AsyncJobStatusBanner
            actionLabel="Forum generation"
            job={job.job}
            isActive={job.isActive}
            isCancelling={job.isCancelling}
            elapsedSeconds={job.elapsedSeconds}
            pollErrorCount={job.pollErrorCount}
            error={job.lastError}
            onCancel={() => void job.cancel()}
            onDismiss={job.clearError}
          />
        </div>
      );
    }

    render(<ResumeHarness />);
    await waitFor(() => expect(screen.getByTestId("async-job-progress")).toBeInTheDocument());
    expect(screen.getByText(/2m \d+s elapsed/)).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId("async-job-cancel"));
    });
    await waitFor(() => expect(onCancelled).toHaveBeenCalledWith(cancelled));

    await act(async () => {
      fireEvent.click(screen.getByTestId("reset-btn"));
    });
    expect(screen.queryByTestId("async-job-progress")).not.toBeInTheDocument();
  });

  it("handles enqueue failure, cancel failure, 5 consecutive poll failures, and all error banner variants", async () => {
    // 1. All asyncErrorHeadline variants + Refresh saved results + Dismiss
    expect(asyncErrorHeadline("Forum generation", { kind: "quota", problemType: null })).toBe(
      "Forum generation is temporarily unavailable",
    );
    expect(asyncErrorHeadline("Forum generation", { kind: "provider", problemType: null })).toBe(
      "Forum generation could not reach the AI service",
    );
    expect(asyncErrorHeadline("Forum generation", { kind: "conflict", problemType: null })).toBe(
      "Forum generation cannot run right now",
    );
    expect(asyncErrorHeadline("Forum generation", { kind: "cancelled", problemType: null })).toBe(
      "Forum generation was cancelled",
    );
    expect(asyncErrorHeadline("Forum generation", { kind: "unknown", problemType: null })).toBe(
      "Forum generation could not be completed",
    );

    const onRefresh = vi.fn();
    const onDismiss = vi.fn();
    const { unmount } = render(
      <AsyncJobStatusBanner
        actionLabel="Forum generation"
        job={null}
        isActive={false}
        error={{
          kind: "timeout",
          httpStatus: 504,
          problemType: "timed_out",
          message: "Timed out waiting for worker.",
          jobId: "j-to",
          resourceId: "m-1:forum",
        }}
        onRefresh={onRefresh}
        onDismiss={onDismiss}
      />,
    );
    fireEvent.click(screen.getByTestId("async-job-refresh-results"));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("async-job-dismiss"));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    unmount();

    // 2. Enqueue failure surfaces error and allows dismiss
    const failingEnqueue = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(503, "Service busy", {}, "provider_unavailable"));
    render(<Harness enqueue={failingEnqueue} pollIntervalMs={10} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId("start-btn"));
    });
    await waitFor(() => expect(screen.getByTestId("async-job-error")).toBeInTheDocument());
    expect(screen.getByText(/could not reach the AI service/i)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("async-job-dismiss"));
    expect(screen.queryByTestId("async-job-error")).not.toBeInTheDocument();

    // 3. Cancel failure + 5 consecutive poll failures
    const queued = makeJob({ id: "job-fail-poll", status: "queued", created_at: "not-a-date" });
    const enqueue2 = vi.fn().mockResolvedValue(queued);
    cancelMock.mockRejectedValueOnce(new Error("cancel denied"));
    getMock.mockRejectedValue(new NetworkError("offline", new Error("net")));

    const { unmount: unmount2 } = render(<Harness enqueue={enqueue2} pollIntervalMs={5} />);
    await act(async () => {
      fireEvent.click(screen.getAllByTestId("start-btn")[1]);
    });
    await waitFor(() => expect(screen.getByTestId("async-job-cancel")).toBeInTheDocument());
    await act(async () => {
      fireEvent.click(screen.getByTestId("async-job-cancel"));
    });
    await waitFor(() => expect(screen.getByTestId("async-job-error")).toBeInTheDocument(), {
      timeout: 3000,
    });
    unmount2();
  });
});

