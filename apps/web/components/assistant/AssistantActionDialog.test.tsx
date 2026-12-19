import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { previewAssistantActionMock, confirmAssistantActionMock } = vi.hoisted(() => ({
  previewAssistantActionMock: vi.fn(),
  confirmAssistantActionMock: vi.fn(),
}));

vi.mock("@/lib/api/workspace-assistant", () => ({
  previewAssistantAction: previewAssistantActionMock,
  confirmAssistantAction: confirmAssistantActionMock,
}));

import { AssistantActionDialog } from "./AssistantActionDialog";

describe("AssistantActionDialog", () => {
  beforeEach(() => {
    previewAssistantActionMock.mockReset();
    confirmAssistantActionMock.mockReset();
  });

  it("previews, edits back, handles confirm error, and confirms a task action with result link", async () => {
    const onClose = vi.fn();
    const onConfirmed = vi.fn();
    const previewResp = {
      preview_id: "prev-1",
      preview_token: "tok-1",
      status: "pending" as const,
      summary: "Create task for filing counter-affidavit",
      target_label: "M-2026-001",
      changes: [
        { field: "title", before: null, after: "File counter-affidavit" },
        { field: "priority", before: "medium", after: "high" },
      ],
      warnings: ["Check court filing cutoff at 4 PM."],
      result_href: null,
    };
    const confirmedResp = {
      ...previewResp,
      status: "confirmed" as const,
      result_href: "/app/matters/m-1",
    };

    previewAssistantActionMock.mockResolvedValue(previewResp);
    confirmAssistantActionMock
      .mockRejectedValueOnce(new Error("Stale version"))
      .mockResolvedValueOnce(confirmedResp);

    render(
      <AssistantActionDialog
        sessionId="sess-1"
        sessionVersion={3}
        turnId="turn-1"
        action={{
          proposal_id: "prop-1",
          action_type: "task",
          label: "Create filing task",
          href: null,
          target_type: "matter",
          target_id: "m-1",
          target_version: "1",
          target_label: "M-2026-001",
          instruction: "File counter-affidavit",
          requires_confirmation: true,
          execution_available: true,
          unavailable_reason: null,
        }}
        onClose={onClose}
        onConfirmed={onConfirmed}
      />,
    );

    fireEvent.change(screen.getByLabelText("Task title"), {
      target: { value: "File updated counter-affidavit" },
    });
    fireEvent.change(screen.getByLabelText("Description"), {
      target: { value: "Include annexures A-C" },
    });
    fireEvent.change(screen.getByLabelText("Due date"), {
      target: { value: "25-12-2026" },
    });

    fireEvent.click(screen.getByRole("button", { name: /review changes/i }));
    expect(await screen.findByText("Create task for filing counter-affidavit")).toBeInTheDocument();
    expect(screen.getByText("Check court filing cutoff at 4 PM.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Edit details" }));
    expect(screen.getByLabelText("Task title")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /review changes/i }));
    expect(await screen.findByRole("button", { name: /confirm action/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /confirm action/i }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /confirm action/i }));
    expect(await screen.findByText("Action confirmed")).toBeInTheDocument();
    expect(onConfirmed).toHaveBeenCalledWith(confirmedResp);
    expect(screen.getByRole("link", { name: /open result/i })).toHaveAttribute(
      "href",
      "/app/matters/m-1",
    );

    fireEvent.click(screen.getByRole("button", { name: "Close action review" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("supports draft and field_update action forms and preview error handling", async () => {
    const onClose = vi.fn();
    previewAssistantActionMock.mockRejectedValueOnce(new Error("Invalid field"));

    const { rerender } = render(
      <AssistantActionDialog
        sessionId="sess-1"
        sessionVersion={1}
        turnId="turn-2"
        action={{
          proposal_id: "prop-2",
          action_type: "draft",
          label: "Draft legal notice",
          href: null,
          target_type: "matter",
          target_id: "m-1",
          target_version: "1",
          target_label: null,
          instruction: "Legal Notice",
          requires_confirmation: true,
          execution_available: true,
          unavailable_reason: null,
        }}
        onClose={onClose}
        onConfirmed={vi.fn()}
      />,
    );

    expect(screen.getByText("Selected workspace record")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Draft title"), { target: { value: "Notice v2" } });
    fireEvent.click(screen.getByRole("button", { name: /review changes/i }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();

    rerender(
      <AssistantActionDialog
        key="field-update"
        sessionId="sess-1"
        sessionVersion={1}
        turnId="turn-3"
        action={{
          proposal_id: "prop-3",
          action_type: "field_update",
          label: "Update description",
          href: null,
          target_type: "matter",
          target_id: "m-1",
          target_version: "1",
          target_label: "M-2026-002",
          instruction: null,
          requires_confirmation: true,
          execution_available: true,
          unavailable_reason: null,
        }}
        onClose={onClose}
        onConfirmed={vi.fn()}
      />,
    );

    expect(screen.getByText("Review field update")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Proposed value"), {
      target: { value: "Updated description" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
