import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { InAppNotificationCenter } from "./InAppNotificationCenter";

const { list, update } = vi.hoisted(() => ({ list: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/api/in-app-notifications", () => ({
  listRecipientNotifications: list, updateRecipientNotification: update,
}));
let state: "unread" | "read" | "dismissed";
const note = () => ({ id: "note-1", docket_id: "docket-1", title: "Renewal reminder",
  body: "Current mark <strong>not HTML</strong>\nDue tomorrow", status: state,
  created_at: "2026-10-17T04:00:00Z", read_at: null });
function mount(membershipId = "member-1") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}><InAppNotificationCenter docketId="docket-1" membershipId={membershipId} /></QueryClientProvider>);
}
beforeEach(() => {
  vi.clearAllMocks(); state = "unread";
  list.mockImplementation(async ({ dismissed }) => ({ items: (state === "dismissed") === dismissed ? [note()] : [], next_cursor: null }));
  update.mockImplementation(async ({ status }) => { state = status; return note(); });
});

it("dismisses and restores the exact retained receipt without HTML interpretation", async () => {
  const first = mount();
  const row = await screen.findByTestId("in-app-notification-note-1");
  expect(within(row).getByTestId("in-app-notification-body-note-1")).toHaveTextContent("<strong>not HTML</strong>");
  expect(row.querySelector("strong")).toBeNull();
  fireEvent.click(within(row).getByRole("button", { name: "Dismiss alert" }));
  await screen.findByText("No current alerts.");
  expect(update).toHaveBeenCalledWith({ docketId: "docket-1", notificationId: "note-1", expectedStatus: "unread", status: "dismissed" });
  first.unmount();
  mount();
  await screen.findByText("No current alerts.");
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Dismissed alerts" }), { button: 0, ctrlKey: false });
  const restoredRow = await screen.findByTestId("in-app-notification-note-1");
  fireEvent.click(within(restoredRow).getByRole("button", { name: "Restore alert" }));
  await screen.findByText("No dismissed alerts.");
  expect(update).toHaveBeenLastCalledWith({ docketId: "docket-1", notificationId: "note-1", expectedStatus: "dismissed", status: "unread" });
});

it("retains the current alert and reports rejected mutation without success or retry", async () => {
  update.mockRejectedValue(new Error("Notification changed; reload its current state."));
  mount();
  const row = await screen.findByTestId("in-app-notification-note-1");
  fireEvent.click(within(row).getByRole("button", { name: "Dismiss alert" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Notification changed");
  expect(screen.getByTestId("in-app-notification-note-1")).toBeVisible();
  expect(state).toBe("unread");
  expect(update).toHaveBeenCalledTimes(1);
});

it("marks a receipt read and disables another action while awaiting the server", async () => {
  let complete!: (value: ReturnType<typeof note>) => void;
  update.mockImplementation(() => new Promise((resolve) => { complete = resolve; }));
  mount();
  const row = await screen.findByTestId("in-app-notification-note-1");
  fireEvent.click(within(row).getByRole("button", { name: "Mark read" }));
  await waitFor(() => expect(within(row).getByRole("button", { name: "Dismiss alert" })).toBeDisabled());
  expect(row).toHaveTextContent("Unread");
  state = "read"; complete(note());
  await waitFor(() => expect(within(row).queryByRole("button", { name: "Mark read" })).toBeNull());
});

it("does not fetch a recipient body without an authenticated membership and does not stick on loading", async () => {
  mount("");
  expect(list).not.toHaveBeenCalled();
  expect(screen.queryByTestId("in-app-notification-note-1")).not.toBeInTheDocument();
  expect(screen.queryByText("Loading alerts...")).not.toBeInTheDocument();
  expect(screen.getByText("Sign in to view your in-app alerts.")).toBeVisible();
});

it("formats historical renewal alerts cleanly, normalizes ISO dates, strips raw paths, and flags unverified source dates", async () => {
  const historicalRenewal = {
    id: "note-historical",
    docket_id: "docket-1",
    title: "PLUTUS SMART renewal reminder (source date)",
    body: "PLUTUS SMART; application 3451756; classes 36; applicant M/S. PLUTUS CAPITAL MANAGEMENT LLP. Renewal due in -3 days. Source date 2027-01-05 (not a verified legal deadline). /app/ip?docket=78465108-80f6-43dd-b7a7-2eb6491f884a",
    status: "unread" as const,
    created_at: "2026-12-22T05:30:00Z",
    read_at: null,
  };
  list.mockResolvedValue({ items: [historicalRenewal], next_cursor: null });

  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const invalidateSpy = vi.spyOn(client, "invalidateQueries");
  render(
    <QueryClientProvider client={client}>
      <InAppNotificationCenter docketId="docket-1" membershipId="member-1" />
    </QueryClientProvider>,
  );

  const row = await screen.findByTestId("in-app-notification-note-historical");
  const meta = within(row).getByTestId("in-app-notification-meta-note-historical");
  expect(meta).toHaveTextContent("Record:PLUTUS SMART");
  expect(meta).toHaveTextContent("Application:3451756");
  expect(meta).toHaveTextContent("Class:36");
  expect(meta).toHaveTextContent("Applicant:M/S. PLUTUS CAPITAL MANAGEMENT LLP");
  expect(meta).toHaveTextContent("Source date:05-01-2027");

  const body = within(row).getByTestId("in-app-notification-body-note-historical");
  expect(body).toHaveTextContent("Renewal overdue by 3 days.");
  expect(body).toHaveTextContent("Source date 05-01-2027");
  expect(body).not.toHaveTextContent("2027-01-05");
  expect(body).not.toHaveTextContent("/app/ip?docket=");
  expect(within(row).getByText("Source date only — not a verified legal deadline")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Previous alerts" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Next alerts" })).not.toBeInTheDocument();

  fireEvent.click(within(row).getByRole("button", { name: "Mark read" }));
  await waitFor(() =>
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["recipient-inbox", "bell"] }),
  );
});

it("enriches legacy generic hearing reminder stubs with docketContext when available", async () => {
  const legacyHearing = {
    id: "note-hearing",
    docket_id: "docket-1",
    title: "Hearing reminder",
    body: "A hearing reminder is due. Open CaseOps for the details.",
    status: "unread" as const,
    created_at: "2026-12-28T09:00:00Z",
    read_at: null,
  };
  list.mockResolvedValue({ items: [legacyHearing], next_cursor: null });

  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <InAppNotificationCenter
        docketId="docket-1"
        membershipId="member-1"
        docketContext={{
          markName: "PINE LABS",
          docketTitle: "PINE LABS (TM)",
          applicationNumber: "1234567",
          classes: [9, 36],
        }}
      />
    </QueryClientProvider>,
  );

  const row = await screen.findByTestId("in-app-notification-note-hearing");
  const meta = within(row).getByTestId("in-app-notification-meta-note-hearing");
  expect(meta).toHaveTextContent("Record:PINE LABS");
  expect(meta).toHaveTextContent("Application:1234567");
  expect(meta).toHaveTextContent("Classes:9, 36");
  expect(within(row).getByTestId("in-app-notification-body-note-hearing")).toHaveTextContent(
    "PINE LABS; Application 1234567; Classes 9, 36. A hearing reminder is due. Open CaseOps for the details.",
  );
});

