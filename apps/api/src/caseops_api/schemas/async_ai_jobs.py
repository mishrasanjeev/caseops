"""Schemas for durable tenant-scoped async AI and external sync jobs."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict

AsyncAiJobKind = Literal[
    "recommendation_generate",
    "draft_generate",
    "hearing_pack_generate",
    "matter_file_qa",
    "contract_clauses_extract",
    "contract_obligations_extract",
    "contract_playbook_compare",
    "brief_analysis",
    "matter_summary_regenerate",
    "official_cause_list_sync",
    "ip_official_feeds_sync",
    "legal_update_source_sync",
    "bulk_order_import",
]

AsyncAiJobStatus = Literal["queued", "running", "completed", "failed", "cancelled"]


class AsyncAiJobRecord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    company_id: str
    matter_id: str | None = None
    created_by_membership_id: str | None = None
    kind: AsyncAiJobKind
    resource_id: str | None = None
    status: AsyncAiJobStatus
    progress_stage: str
    progress_pct: int
    stage_label: str
    result_resource_type: str | None = None
    result_resource_id: str | None = None
    result: dict[str, Any] | None = None
    error_http_status: int | None = None
    error_code: str | None = None
    error_problem_type: str | None = None
    error_detail: str | None = None
    attempt_count: int = 0
    deduplicated: bool = False
    created_at: datetime
    started_at: datetime | None = None
    updated_at: datetime
    completed_at: datetime | None = None


class AsyncAiJobListResponse(BaseModel):
    jobs: list[AsyncAiJobRecord]
