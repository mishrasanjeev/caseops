import { apiRequest } from "./client";

export type AssistedCapturePortalKind =
  | "ecourts_district_portal"
  | "ecourts_high_court_portal"
  | "ipindia_patent_status"
  | "ipindia_design_status";

export type AssistedCapturePortalRecord = {
  portal_kind: AssistedCapturePortalKind;
  display_name: string;
  domain_scope: "ecourts" | "ipindia";
  official_url: string;
  requires_captcha: boolean;
  instructions: string[];
  supported_inputs: string[];
};

export type AssistedCapturePortalsResponse = {
  portals: AssistedCapturePortalRecord[];
};

export type AssistedCaptureOrderRecord = {
  order_number: string | null;
  order_date: string | null;
  summary: string;
};

export type AssistedCaptureMatterCandidate = {
  matter_id: string;
  matter_code: string | null;
  title: string;
  cnr_number: string | null;
  case_number: string | null;
  court_name: string | null;
  match_reason: string;
};

export type AssistedCaptureIpDocketCandidate = {
  docket_id: string;
  title: string;
  asset_family: string;
  identifier_value: string;
  match_reason: string;
};

export type AssistedCaptureParseResponse = {
  portal_kind: AssistedCapturePortalKind;
  domain_scope: "ecourts" | "ipindia";
  official_url: string;
  attribution: string;
  input_kind: "html" | "pdf" | "text";
  original_filename: string | null;
  byte_size: number;
  capture_sha256: string;
  parser_version: string;
  parse_status: "parsed" | "needs_review" | "unreadable";
  extracted_fields: Record<string, unknown>;
  orders: AssistedCaptureOrderRecord[];
  review_items: Array<{ field: string; reason: string }>;
  candidate_matters: AssistedCaptureMatterCandidate[];
  candidate_ip_dockets: AssistedCaptureIpDocketCandidate[];
  parsed_at: string;
};

export type AssistedCaptureApplyPayload = {
  portal_kind: AssistedCapturePortalKind;
  capture_sha256: string;
  matter_id?: string | null;
  ip_docket_id?: string | null;
  cnr_number?: string | null;
  case_number?: string | null;
  case_title?: string | null;
  court_name?: string | null;
  court_number?: string | null;
  judge_name?: string | null;
  case_status?: string | null;
  case_stage?: string | null;
  next_hearing_on?: string | null;
  filing_date?: string | null;
  application_number?: string | null;
  ip_status?: string | null;
  ip_title?: string | null;
  orders?: AssistedCaptureOrderRecord[];
  apply_next_hearing?: boolean;
  create_tracked_case_bookmark?: boolean;
  notes?: string | null;
};

export type AssistedCaptureApplyResponse = {
  applied: boolean;
  portal_kind: AssistedCapturePortalKind;
  official_url: string;
  capture_sha256: string;
  target_kind: "matter" | "ip_docket";
  matter_id: string | null;
  tracked_case_id: string | null;
  bookmark_id: string | null;
  tracked_update_id: string | null;
  next_hearing_outcome: string | null;
  ip_docket_id: string | null;
  ip_docket_event_id: string | null;
  updated_fields: string[];
  applied_at: string;
};

export async function listAssistedCapturePortals(): Promise<AssistedCapturePortalsResponse> {
  return apiRequest("/api/case-tracking/assisted-capture/portals");
}

export async function parseAssistedOfficialCapture(input: {
  portal_kind: AssistedCapturePortalKind;
  pasted_text?: string | null;
  file?: File | null;
}): Promise<AssistedCaptureParseResponse> {
  const form = new FormData();
  form.append("portal_kind", input.portal_kind);
  if (input.file) {
    form.append("file", input.file, input.file.name);
  } else if (input.pasted_text) {
    form.append("pasted_text", input.pasted_text);
  }
  return apiRequest("/api/case-tracking/assisted-capture/parse", {
    method: "POST",
    body: form,
  });
}

export async function applyAssistedOfficialCapture(
  payload: AssistedCaptureApplyPayload,
): Promise<AssistedCaptureApplyResponse> {
  return apiRequest("/api/case-tracking/assisted-capture/apply", {
    method: "POST",
    body: payload,
  });
}
