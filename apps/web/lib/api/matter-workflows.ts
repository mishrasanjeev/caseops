import { apiRequest } from "@/lib/api/client";
import type { MatterTaskListResponse, MatterTaskRecord } from "@/lib/api/endpoints";
import type { WorkspaceCourtOrder, WorkspaceHearing } from "@/lib/api/workspace-types";

export type HearingDetailsUpdateInput = {
  matterId: string;
  hearingId: string;
  hearing_on?: string;
  forum_name?: string;
  judge_name?: string | null;
  purpose?: string;
  status?: "scheduled" | "completed" | "adjourned" | "cancelled";
  outcome_summary?: string | null;
  hearing_mode?: "physical" | "virtual" | "hybrid" | "unknown";
  location_text?: string | null;
  meeting_url?: string | null;
  court_number?: string | null;
  item_number?: string | null;
  cause_list_notes?: string | null;
};

export async function updateMatterHearingDetails(
  input: HearingDetailsUpdateInput,
): Promise<WorkspaceHearing> {
  const { matterId, hearingId, ...body } = input;
  return apiRequest<WorkspaceHearing>(
    `/api/matters/${encodeURIComponent(matterId)}/hearings/${encodeURIComponent(hearingId)}/details`,
    {
      method: "PATCH",
      body,
    },
  );
}

export async function completeMatterHearing(input: {
  matterId: string;
  hearingId: string;
  outcome_summary?: string | null;
}): Promise<WorkspaceHearing> {
  const { matterId, hearingId, outcome_summary } = input;
  return apiRequest<WorkspaceHearing>(
    `/api/matters/${encodeURIComponent(matterId)}/hearings/${encodeURIComponent(hearingId)}/complete`,
    {
      method: "POST",
      body: outcome_summary ? { outcome_summary } : {},
    },
  );
}

export type ValidatedCourtOrderCreateInput = {
  matterId: string;
  order_date: string;
  title: string;
  summary: string;
  order_text?: string | null;
  source?: string;
  source_reference?: string | null;
  order_kind?: "daily_order" | "interim_order" | "stay_order" | "final_judgment" | "other" | null;
  is_interim_order?: boolean;
  stay_status?: "none" | "granted" | "continued" | "modified" | "vacated" | "unknown" | null;
  stay_effective_until?: string | null;
  bench_name?: string | null;
  judge_names?: string[] | null;
  order_attachment_id?: string | null;
};

export type ValidatedCourtOrderCreateResponse = {
  order: WorkspaceCourtOrder;
  proceeding_signals_count: number;
  compliance_items_count: number;
};

export async function createValidatedCourtOrderAndExtract(
  input: ValidatedCourtOrderCreateInput,
): Promise<ValidatedCourtOrderCreateResponse> {
  const { matterId, ...body } = input;
  return apiRequest<ValidatedCourtOrderCreateResponse>(
    `/api/matters/${encodeURIComponent(matterId)}/orders/create-and-extract`,
    {
      method: "POST",
      body,
    },
  );
}

export async function listManagedMatterTasks(
  matterId: string,
  includeCompleted = true,
): Promise<MatterTaskListResponse> {
  const query = includeCompleted ? "" : "?include_completed=false";
  return apiRequest<MatterTaskListResponse>(
    `/api/matters/${encodeURIComponent(matterId)}/tasks/managed${query}`,
  );
}

export type ManageMatterTaskInput = {
  title?: string;
  description?: string | null;
  due_on?: string | null;
  priority?: MatterTaskRecord["priority"];
  status?: MatterTaskRecord["status"];
  owner_membership_id?: string | null;
  assigned_to_membership_id?: string | null;
};

export async function manageMatterTask(
  matterId: string,
  taskId: string,
  body: ManageMatterTaskInput,
): Promise<MatterTaskRecord> {
  return apiRequest<MatterTaskRecord>(
    `/api/matters/${encodeURIComponent(matterId)}/tasks/${encodeURIComponent(taskId)}/manage`,
    {
      method: "PATCH",
      body,
    },
  );
}

export async function deleteMatterTask(
  matterId: string,
  taskId: string,
): Promise<{ deleted: boolean; task_id: string }> {
  return apiRequest<{ deleted: boolean; task_id: string }>(
    `/api/matters/${encodeURIComponent(matterId)}/tasks/${encodeURIComponent(taskId)}`,
    {
      method: "DELETE",
    },
  );
}

export type CurrentCompanyUserRecord = {
  membership_id: string;
  role: string;
  membership_active: boolean;
  user_id: string;
  email: string;
  full_name: string;
  user_active: boolean;
  created_at: string;
};

export type CurrentCompanyUsersResponse = {
  company_id: string;
  company_slug: string;
  users: CurrentCompanyUserRecord[];
};

export async function listCurrentCompanyUsers(): Promise<CurrentCompanyUsersResponse> {
  return apiRequest<CurrentCompanyUsersResponse>("/api/companies/current/users");
}
