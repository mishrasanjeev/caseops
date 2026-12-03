import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  EmployeeOffboardingPreview,
  EmployeeRecord,
} from "@/lib/api/endpoints";

const {
  listCompanyUsersMock,
  listEmployeeAuditMock,
  listEmployeesMock,
  previewEmployeeOffboardingMock,
} = vi.hoisted(() => ({
  listCompanyUsersMock: vi.fn(),
  listEmployeeAuditMock: vi.fn(),
  listEmployeesMock: vi.fn(),
  previewEmployeeOffboardingMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  cancelEmployeeImport: vi.fn(),
  commitEmployeeOffboarding: vi.fn(),
  commitEmployeeImport: vi.fn(),
  createEmployee: vi.fn(),
  downloadEmployeeImportTemplate: vi.fn(),
  listEmployeeAudit: listEmployeeAuditMock,
  listCompanyUsers: listCompanyUsersMock,
  listEmployees: listEmployeesMock,
  previewEmployeeOffboarding: previewEmployeeOffboardingMock,
  previewEmployeeImport: vi.fn(),
  resendEmployeeSetup: vi.fn(),
  resetEmployeePassword: vi.fn(),
  updateEmployee: vi.fn(),
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => capability === "company:manage_users",
  useRole: () => "owner",
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import EmployeesAdminPage from "@/app/app/admin/employees/page";

function employee(overrides: Partial<EmployeeRecord> = {}): EmployeeRecord {
  return {
    company_id: "c1",
    membership_id: "m1",
    user_id: "u1",
    email: "asha@example.com",
    full_name: "Asha Rao",
    role: "member",
    custom_role_id: null,
    custom_role_name: null,
    membership_active: true,
    user_active: true,
    mobile: null,
    designation: "Associate",
    department: "Litigation",
    employee_code: "EMP-1",
    manager_membership_id: null,
    manager_name: null,
    joined_on: "2026-05-06",
    employment_status: "active",
    last_login_at: null,
    setup_sent_at: "2026-05-06T00:00:00Z",
    setup_completed_at: "2026-05-06T01:00:00Z",
    password_reset_sent_at: null,
    force_password_change: false,
    created_at: "2026-05-06T00:00:00Z",
    updated_at: "2026-05-06T00:00:00Z",
    ...overrides,
  };
}

const REPLACEMENT = employee({
  membership_id: "m2",
  user_id: "u2",
  email: "dev@example.com",
  full_name: "Dev Mehta",
  role: "admin",
});

const pad = (value: number) => String(value).padStart(2, "0");

// Cap (40) + 5: the panel header said "45 events" while only 40 rendered.
const EVENTS = Array.from({ length: 45 }, (_, index) => ({
  id: `audit-${index + 1}`,
  action: `employee.step_${pad(index + 1)}`,
  actor_membership_id: "m-owner",
  actor_label: "Owner S8",
  target_type: "employee",
  target_id: "m1",
  result: "success",
  metadata: {},
  created_at: "2026-05-06T00:00:00Z",
}));

// Cap (80) + 5: the preview listed 80 objects and the rest were unreachable.
const SUPPORTED: EmployeeOffboardingPreview["supported_objects"] = Array.from(
  { length: 85 },
  (_, index) => ({
    object_type: "matters",
    id: `matter-${index + 1}`,
    label: `Offboarding object ${pad(index + 1)}`,
    relation: "assignee",
    supported: true,
    matter_id: `matter-${index + 1}`,
  }),
);

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("EmployeesAdminPage list caps", () => {
  beforeEach(() => {
    listEmployeesMock.mockReset().mockResolvedValue({ employees: [employee(), REPLACEMENT] });
    listCompanyUsersMock.mockReset().mockResolvedValue({
      company_id: "c1",
      company_slug: "firm",
      users: [],
    });
    listEmployeeAuditMock.mockReset().mockResolvedValue({ employee: employee(), events: EVENTS });
    previewEmployeeOffboardingMock.mockReset().mockResolvedValue({
      employee: employee(),
      reassign_to: REPLACEMENT,
      supported_objects: SUPPORTED,
      unsupported_objects: [],
      supported_counts: { matters: SUPPORTED.length },
      unsupported_counts: {},
      blockers: [],
      can_commit: true,
    } satisfies EmployeeOffboardingPreview);
  });

  it("states the employee history count and reaches every event", async () => {
    const user = userEvent.setup();
    render(withClient(<EmployeesAdminPage />));
    await screen.findByText("Asha Rao");

    await user.click(screen.getByTestId("employee-edit-asha@example.com"));
    expect(await screen.findByText("step 01")).toBeInTheDocument();
    expect(screen.getByTestId("employee-history-cap-count")).toHaveTextContent(
      "Showing 40 of 45 events.",
    );
    expect(screen.queryByText("step 41")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Show all 45" }));

    for (const event of EVENTS) {
      expect(screen.getByText(event.action.replace("employee.step_", "step "))).toBeInTheDocument();
    }
    expect(screen.getByTestId("employee-history-cap-count")).toHaveTextContent(
      "Showing 45 of 45 events.",
    );
  });

  it("states the offboarding object count and reaches every object before commit", async () => {
    const user = userEvent.setup();
    render(withClient(<EmployeesAdminPage />));
    await screen.findByText("Asha Rao");

    await user.click(screen.getByTestId("employee-offboard-asha@example.com"));
    await waitFor(() => expect(screen.getByTestId("offboard-replacement")).toHaveValue("m2"));
    await user.click(screen.getByTestId("offboard-preview"));

    expect(await screen.findByText("Offboarding object 01")).toBeInTheDocument();
    const cap = screen.getByTestId("offboarding-objects-cap");
    expect(within(cap).getByTestId("offboarding-objects-cap-count")).toHaveTextContent(
      "Showing 80 of 85 objects.",
    );
    expect(screen.queryByText("Offboarding object 81")).not.toBeInTheDocument();

    await user.click(within(cap).getByRole("button", { name: "Show all 85" }));

    for (const row of SUPPORTED) expect(screen.getByText(row.label)).toBeInTheDocument();
  });
});
