import { apiRequest } from "./client";
import { matterBillingRate, type MatterBillingRate } from "./schemas";

export async function updateMatterBillingRate(input: {
  profileId: string;
  rateId: string;
  body: {
    rate_scope?: "user" | "role" | "practice_area" | "default";
    membership_id?: string | null;
    role?: string | null;
    practice_area?: string | null;
    currency?: string;
    amount_minor_per_hour?: number;
    effective_from?: string | null;
    effective_to?: string | null;
    is_active?: boolean;
  };
}): Promise<MatterBillingRate> {
  const data = await apiRequest<unknown>(
    `/api/admin/matter-billing/${encodeURIComponent(input.profileId)}/rates/${encodeURIComponent(input.rateId)}`,
    {
      method: "PATCH",
      body: input.body,
    },
  );
  return matterBillingRate.parse(data);
}

export async function deleteMatterBillingRate(input: {
  profileId: string;
  rateId: string;
}): Promise<{ deleted: boolean; rate_id: string; billing_profile_id: string }> {
  return apiRequest<{ deleted: boolean; rate_id: string; billing_profile_id: string }>(
    `/api/admin/matter-billing/${encodeURIComponent(input.profileId)}/rates/${encodeURIComponent(input.rateId)}`,
    {
      method: "DELETE",
    },
  );
}
