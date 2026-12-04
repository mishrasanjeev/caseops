import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  assignEmployeeCustomRoleMock,
  createCustomRoleMock,
  deleteCustomRoleMock,
  listCapabilityCatalogMock,
  listCustomRolesMock,
  listEmployeesMock,
  toastErrorMock,
  toastSuccessMock,
  updateCustomRoleMock,
  useCapabilityMock,
  useRoleMock,
} = vi.hoisted(() => ({
  assignEmployeeCustomRoleMock: vi.fn(),
  createCustomRoleMock: vi.fn(),
  deleteCustomRoleMock: vi.fn(),
  listCapabilityCatalogMock: vi.fn(),
  listCustomRolesMock: vi.fn(),
  listEmployeesMock: vi.fn(),
  toastErrorMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  updateCustomRoleMock: vi.fn(),
  useCapabilityMock: vi.fn(),
  useRoleMock: vi.fn(),
}));

vi.mock("@/lib/api/endpoints", () => ({
  assignEmployeeCustomRole: assignEmployeeCustomRoleMock,
  createCustomRole: createCustomRoleMock,
  deleteCustomRole: deleteCustomRoleMock,
  listCapabilityCatalog: listCapabilityCatalogMock,
  listCustomRoles: listCustomRolesMock,
  listEmployees: listEmployeesMock,
  updateCustomRole: updateCustomRoleMock,
}));

vi.mock("@/lib/capabilities", () => ({
  useCapability: (capability: string) => useCapabilityMock(capability),
  useRole: () => useRoleMock(),
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccessMock, error: toastErrorMock },
}));

import RolesAdminPage from "@/app/app/admin/roles/page";

function withClient(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

// Aishwarya 2026-12-03 (US-075, FT-135): Admin -> Roles lists
// documents:delete under Documents with a description, unchecked for a new
// role, and saves and reloads it for a custom role.
const documentRows = [
  {
    capability: "documents:delete",
    group: "Documents",
    label: "Delete documents",
    owner_only: false,
    custom_role_delegable: true,
    protected_reason: null,
    description:
      "Delete a matter document after reviewing what is linked to it. The document is hidden everywhere and retained for audit; it is never destroyed.",
  },
  {
    capability: "documents:manage",
    group: "Documents",
    label: "Manage documents",
    owner_only: false,
    custom_role_delegable: true,
    protected_reason: null,
  },
  {
    capability: "documents:upload",
    group: "Documents",
    label: "Upload documents",
    owner_only: false,
    custom_role_delegable: true,
    protected_reason: null,
  },
];

const deleterRole = {
  id: "role-9",
  company_id: "company-1",
  name: "Document cleaner",
  slug: "document-cleaner",
  description: null,
  base_role: "member" as const,
  permissions: ["documents:delete", "documents:upload"],
  is_system: false,
  is_active: true,
  assigned_count: 0,
  created_by_membership_id: "owner-membership",
  updated_by_membership_id: "owner-membership",
  created_at: "2026-12-03T00:00:00Z",
  updated_at: "2026-12-03T00:00:00Z",
};

describe("RolesAdminPage documents:delete", () => {
  beforeEach(() => {
    for (const mock of [
      assignEmployeeCustomRoleMock,
      createCustomRoleMock,
      deleteCustomRoleMock,
      listCapabilityCatalogMock,
      listCustomRolesMock,
      listEmployeesMock,
      toastErrorMock,
      toastSuccessMock,
      updateCustomRoleMock,
      useCapabilityMock,
      useRoleMock,
    ]) {
      mock.mockReset();
    }
    useCapabilityMock.mockImplementation(
      (capability: string) => capability === "company:manage_users",
    );
    useRoleMock.mockReturnValue("admin");
    listCapabilityCatalogMock.mockResolvedValue({ capabilities: documentRows });
    listCustomRolesMock.mockResolvedValue({ roles: [deleterRole] });
    listEmployeesMock.mockResolvedValue({ employees: [] });
    createCustomRoleMock.mockResolvedValue({ ...deleterRole, id: "role-10" });
  });

  it("lists Delete documents under Documents, described and unchecked for a new role", async () => {
    render(withClient(<RolesAdminPage />));
    const checkbox = await screen.findByTestId("capability-documents:delete");
    expect(checkbox).not.toBeChecked();
    expect(checkbox).toBeEnabled();
    const group = checkbox.closest("fieldset");
    expect(group?.querySelector("legend")?.textContent).toBe("Documents");
    expect(screen.getByText("Delete documents")).toBeInTheDocument();
    expect(screen.getByTestId("capability-documents:delete-description")).toHaveTextContent(
      "never destroyed",
    );
  });

  it("saves documents:delete only when the admin ticks it", async () => {
    const user = userEvent.setup();
    render(withClient(<RolesAdminPage />));
    await screen.findByTestId("capability-documents:delete");
    await user.type(screen.getByTestId("custom-role-name"), "Uploader");
    await user.click(screen.getByTestId("capability-documents:upload"));
    await user.click(screen.getByTestId("custom-role-save"));
    await waitFor(() => expect(createCustomRoleMock).toHaveBeenCalledTimes(1));
    expect(createCustomRoleMock.mock.calls[0][0].permissions).toEqual(["documents:upload"]);

    await user.type(screen.getByTestId("custom-role-name"), "Cleaner");
    await user.click(screen.getByTestId("capability-documents:delete"));
    await user.click(screen.getByTestId("custom-role-save"));
    await waitFor(() => expect(createCustomRoleMock).toHaveBeenCalledTimes(2));
    expect(createCustomRoleMock.mock.calls[1][0].permissions).toEqual(["documents:delete"]);
  });

  it("loads a saved role with documents:delete ticked", async () => {
    const user = userEvent.setup();
    render(withClient(<RolesAdminPage />));
    await user.click(await screen.findByTestId("custom-role-document-cleaner"));
    expect(screen.getByTestId("capability-documents:delete")).toBeChecked();
    expect(screen.getByTestId("capability-documents:manage")).not.toBeChecked();
  });
});
