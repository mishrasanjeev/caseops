"""Partition the complete marked collection and reconcile every executed node."""

from __future__ import annotations

import argparse
import json
import os
import re
from datetime import datetime
from pathlib import Path
from xml.etree import ElementTree

import pytest

# Source685 hosted run40634043720 measured complete phase costs. Retain this
# sixteen-parent inventory, including these four routes, when splitting32 jobs.
_MEASURED_SIXTEEN_SHARD_DESTINATIONS = {
    (
        "tests/test_ip_import_review_gaps_20261013.py::"
        "test_thousand_same_mark_distinct_applicants_commit_has_linear_materialization"
    ): 10,
    (
        "tests/test_matter_readthrough_page_worker_20261028_postgres.py::"
        "test_named_0008_waits_for_acknowledged_historical_source_writer_"
        "before_current_head[hearing_pack_items]"
    ): 3,
    (
        "tests/test_matter_readthrough_page_worker_20261028_postgres.py::"
        "test_named_0008_waits_for_acknowledged_historical_source_writer_"
        "before_current_head[hearing_packs]"
    ): 6,
    (
        "tests/test_matter_readthrough_page_worker_20261028_postgres.py::"
        "test_named_0008_waits_for_acknowledged_historical_source_writer_"
        "before_current_head[recommendation_decisions]"
    ): 16,
}

# Position alone decided every other child, so one new case re-dealt every heavy case
# sorted after it and a measured sibling exchange stopped applying: on the collection of
# CI47704115148 four of the five recorded exchanges no longer fired, and child 2 ran a
# 714-second job (CI47648590476) against the unchanged twelve-minute bound.
# A heavy case therefore runs in a literal child that position cannot change. The heavy
# case of each of those exchanges (parents 3, 6, 12 and 16; CI43916301900, 44993022903,
# 46993837181 and 47639806623) is listed below.
# CI47467423743, 47594263582, 47639806623, 47661765247, 47686530158 and 47704115148
# ran one 4,337-case collection. A case's measure is its median setup, call and teardown
# seconds over those runs, to one decimal. Setup is left out for the first forty cases of a
# job: they build the fixtures the whole job shares (by position 34 in all 192 jobs), and
# that time stays with whichever cases run first.
# Every case of 20 seconds or more is listed, largest first (node identity on a tie)
# onto the child with the fewest listed seconds (the lower child on a tie). That leaves
# every child between 83 and 106 listed seconds.
# A listed case keeps its position in its sixteen-shard parent, so every other case keeps
# the parent and child its position gives it. Every collected case still runs exactly once,
# and no test body or timeout changes.
# Give a new heavy case the child with the fewest listed seconds.
_MEASURED_HEAVY_CASE_SHARDS = {
    # Child 1: 105.4 s.
    (
        "tests/test_matter_readthrough_page_worker_20261028_postgres.py::"
        "test_named_0008_waits_for_acknowledged_historical_source_writer_before_current_"
        "head[hearing_packs]"
    ): 1,
    # Child 2: 102.4 s.
    (
        "tests/test_matter_readthrough_page_worker_20261028_postgres.py::"
        "test_named_0008_waits_for_acknowledged_historical_source_writer_before_current_"
        "head[recommendations]"
    ): 2,
    # Child 3: 101.1 s.
    (
        "tests/test_matter_readthrough_page_worker_20261028_postgres.py::"
        "test_named_0008_waits_for_acknowledged_historical_source_writer_before_current_"
        "head[recommendation_options]"
    ): 3,
    # Child 4: 100.5 s.
    (
        "tests/test_matter_readthrough_page_worker_20261028_postgres.py::"
        "test_named_0008_waits_for_acknowledged_historical_source_writer_before_current_"
        "head[recommendation_decisions]"
    ): 4,
    # Child 5: 98.7 s.
    (
        "tests/test_matter_task_queue_migration_20261028.py::"
        "test_seeded_0005_to_named_0006_old_writes_and_retained_downgrade_refusal[postgres]"
    ): 5,
    # Child 6: 95.9 s.
    (
        "tests/test_ip_renewal_tracker_postgres_20261015.py::"
        "test_dense_retained_history_bounds_actual_current_reads_and_catchup"
    ): 6,
    # Child 7: 84.9 s.
    (
        "tests/test_matter_readthrough_page_migration_20261028.py::"
        "test_named_0007_to_0008_backfill_old_column_crud_and_restart_preserve_every_"
        "source[postgres]"
    ): 7,
    # Child 8: 82.0 + 20.4 = 102.4 s.
    (
        "tests/test_matter_readthrough_page_worker_20261028_postgres.py::"
        "test_named_0008_waits_for_acknowledged_historical_source_writer_before_current_"
        "head[hearing_pack_items]"
    ): 8,
    (
        "tests/test_ip_patent_party_postgres.py::"
        "test_patent_party_migration_recovers_interrupted_owner_index_without_changing_parties"
    ): 8,
    # Child 9: 80.3 + 20.8 = 101.1 s.
    (
        "tests/test_ip_portfolio_export_projection_20261026.py::"
        "test_retained_width_date_category_projection_keeps_existing_work_bounds[fresh]"
    ): 9,
    (
        "tests/test_version_identity_contract_20261112.py::"
        "test_postgres_health_rejects_missing_and_same_name_wrong_identity_indexes"
    ): 9,
    # Child 10: 78.8 + 21.1 = 99.9 s.
    (
        "tests/test_ip_tracker_retained_scale_postgres_20261017.py::"
        "test_retained_width_tracker_bounds_source_fact_work_and_visible_latency"
    ): 10,
    "tests/test_statute_catalogue_postgres.py::test_constitution_articles_attach_on_postgres": 10,
    # Child 11: 77.6 + 21.3 = 98.9 s.
    (
        "tests/test_ip_portfolio_export_projection_20261026.py::"
        "test_retained_width_date_category_projection_keeps_existing_work_bounds[analyzed]"
    ): 11,
    (
        "tests/test_matter_readthrough_indexes_20261028.py::"
        "test_actual_current_head_has_five_read_indexes_and_complete_global_index_health[postgres]"
    ): 11,
    # Child 12: 72.4 + 22.0 = 94.4 s.
    (
        "tests/test_ip_patent_postgres.py::"
        "test_patent_family_list_retained_grants_bound_authorization_work"
    ): 12,
    (
        "tests/test_ip_materialization_proof_index_20261029.py::"
        "test_actual_current_head_source_proof_index_and_complete_index_health[postgres]"
    ): 12,
    # Child 13: 62.2 + 23.6 = 85.8 s.
    (
        "tests/test_ip_active_team_candidates_postgres.py::"
        "test_stale_team_catalog_cannot_expand_specialist_page_work[hidden_next_page-unrefreshed_"
        "bulk]"
    ): 13,
    (
        "tests/test_ip_patent_prosecution_postgres.py::"
        "test_patent_work_fresh_migration_roundtrip_and_retained_downgrade"
    ): 13,
    # Child 14: 61.2 + 23.7 = 84.9 s.
    (
        "tests/test_matter_readthrough_page_migration_20261028.py::"
        "test_actual_current_head_restore_refusal_preserves_rows_classifications_catalog_and_"
        "revision[postgres]"
    ): 14,
    (
        "tests/test_ip_portfolio_jit_off_postgres_20261106.py::"
        "test_portfolio_reads_do_not_jit_compile_under_forced_server_jit"
    ): 14,
    # Child 15: 61.1 + 25.8 = 86.9 s.
    (
        "tests/test_ip_specialist_postgres.py::"
        "test_ten_thousand_records_list_bounds_queries_and_omits_ungranted_rows[balanced-analyzed]"
    ): 15,
    (
        "tests/test_patent_disclosure_hydration_planning_20261112.py::"
        "test_stale_53_version_statistics_bound_first_and_cursor_disclosure_work[index_after_"
        "cohort-default]"
    ): 15,
    # Child 16: 60.9 + 26.6 = 87.5 s.
    (
        "tests/test_ip_specialist_postgres.py::"
        "test_ten_thousand_records_list_bounds_queries_and_omits_ungranted_rows[hidden_next_"
        "page-unrefreshed_bulk]"
    ): 16,
    (
        "tests/test_teams_work_bound_20261114_postgres.py::"
        "test_negative_dependency_exists_uses_real_indexes_amid_other_team_history"
    ): 16,
    # Child 17: 59.0 + 27.0 = 86.0 s.
    (
        "tests/test_ip_active_team_candidates_postgres.py::"
        "test_stale_team_catalog_cannot_expand_specialist_page_work[balanced-analyzed]"
    ): 17,
    (
        "tests/test_statute_catalogue_postgres.py::"
        "test_complete_release_inventory_and_idempotence_on_postgres"
    ): 17,
    # Child 18: 57.6 + 27.3 = 84.9 s.
    (
        "tests/test_patent_disclosure_seek_negatives_20261112.py::"
        "test_missing_current_disclosure_bounds_all_composite_successor_plans_on_postgres"
    ): 18,
    (
        "tests/test_ip_import_preflight_plan_20261030.py::"
        "test_thousand_candidate_preflight_has_bounded_default_physical_plan[after-analyze]"
    ): 18,
    # Child 19: 57.0 + 27.9 = 84.9 s.
    (
        "tests/test_ip_specialist_postgres.py::"
        "test_ten_thousand_records_list_bounds_queries_and_omits_ungranted_rows[hidden_next_"
        "page-analyzed]"
    ): 19,
    (
        "tests/test_ip_patent_postgres.py::"
        "test_patent_family_list_default_join_scale_profiles[stale_unique]"
    ): 19,
    # Child 20: 55.9 + 28.5 = 84.4 s.
    (
        "tests/test_ip_active_team_candidates_postgres.py::"
        "test_stale_team_catalog_cannot_expand_specialist_page_work[balanced-unrefreshed_bulk]"
    ): 20,
    (
        "tests/test_ip_patent_postgres.py::"
        "test_patent_family_list_10000_rows_has_bounded_queries_and_acl_on_postgres"
    ): 20,
    # Child 21: 53.7 + 28.8 + 20.2 = 102.7 s.
    (
        "tests/test_ip_import_review_gaps_20261013.py::"
        "test_thousand_same_mark_distinct_applicants_commit_has_linear_materialization"
    ): 21,
    (
        "tests/test_patent_disclosure_hydration_planning_20261112.py::"
        "test_stale_53_version_statistics_bound_first_and_cursor_disclosure_work[index_before_"
        "cohort-default]"
    ): 21,
    (
        "tests/test_ip_patent_priority_postgres.py::"
        "test_priority_migration_recovers_interrupted_index_and_preserves_legacy_relationships"
    ): 21,
    # Child 22: 53.0 + 30.0 = 83.0 s.
    (
        "tests/test_counsel_page_migration_20261027.py::"
        "test_restore_forward_refusal_preserves_complete_catalog_rows_and_"
        "revision[retained-postgres]"
    ): 22,
    (
        "tests/test_ip_patent_postgres.py::"
        "test_patent_family_list_default_join_scale_profiles[stale_mixed]"
    ): 22,
    # Child 23: 52.9 + 30.2 = 83.1 s.
    (
        "tests/test_ip_portfolio_registry_freshness_estimate_postgres_20261122.py::"
        "test_registry_freshness_filters_never_rescan_per_docket"
    ): 23,
    (
        "tests/test_patent_disclosure_hydration_planning_20261112.py::"
        "test_stale_53_version_statistics_bound_first_and_cursor_disclosure_work[index_before_"
        "cohort-adverse]"
    ): 23,
    # Child 24: 52.4 + 30.9 = 83.3 s.
    (
        "tests/test_ip_active_team_candidates_postgres.py::"
        "test_stale_team_catalog_cannot_expand_specialist_page_work[hidden_next_page-analyzed]"
    ): 24,
    (
        "tests/test_ip_patent_postgres.py::"
        "test_patent_family_list_default_join_scale_profiles[fresh]"
    ): 24,
    # Child 25: 52.1 + 31.1 = 83.2 s.
    (
        "tests/test_ip_specialist_postgres.py::"
        "test_ten_thousand_records_list_bounds_queries_and_omits_ungranted_"
        "rows[balanced-unrefreshed_bulk]"
    ): 25,
    (
        "tests/test_ip_import_preflight_plan_20261030.py::"
        "test_thousand_candidate_preflight_has_bounded_default_physical_plan[stale-64-row-stats]"
    ): 25,
    # Child 26: 50.6 + 32.0 + 20.0 = 102.6 s.
    (
        "tests/test_counsel_page_migration_20261027.py::"
        "test_historical_0004_upgrade_backfills_both_kinds_and_preserves_sources_outboxes[postgres]"
    ): 26,
    (
        "tests/test_ip_patent_postgres.py::"
        "test_patent_family_list_stale_unique_tenant_statistics_bound_docket_work"
    ): 26,
    (
        "tests/test_ip_portfolio_export_projection_20261026.py::"
        "test_typed_proof_prefix_bounds_foreign_same_target_histories"
    ): 26,
    # Child 27: 50.3 + 35.9 = 86.2 s.
    (
        "tests/test_ip_portfolio_policy_estimate_postgres_20261106.py::"
        "test_fact_filtered_portfolio_reads_never_rescan_per_docket"
    ): 27,
    (
        "tests/test_patent_application_hydration_planning_20261112.py::"
        "test_stale_53_version_statistics_bound_application_list_and_detail_hydration[index_after_"
        "cohort-default]"
    ): 27,
    # Child 28: 49.4 + 36.2 = 85.6 s.
    (
        "tests/test_counsel_page_migration_20261027.py::"
        "test_restore_forward_refusal_preserves_complete_catalog_rows_and_revision[empty-postgres]"
    ): 28,
    (
        "tests/test_ip_patent_postgres.py::"
        "test_patent_family_list_stale_mixed_tenant_statistics_bound_outer_family_work"
    ): 28,
    # Child 29: 48.6 + 36.8 = 85.4 s.
    (
        "tests/test_ip_portfolio_policy_estimate_postgres_20261106.py::"
        "test_portfolio_reads_never_rescan_the_portfolio_per_docket"
    ): 29,
    (
        "tests/test_ip_patent_postgres.py::"
        "test_patent_family_list_fresh_mixed_tenant_statistics_bound_outer_family_work"
    ): 29,
    # Child 30: 45.3 + 38.0 = 83.3 s.
    (
        "tests/test_patent_application_hydration_planning_20261112.py::"
        "test_stale_53_version_statistics_bound_application_list_and_detail_hydration[index_before_"
        "cohort-adverse]"
    ): 30,
    (
        "tests/test_patent_disclosure_hydration_planning_20261112.py::"
        "test_stale_53_version_statistics_bound_first_and_cursor_disclosure_work[index_after_"
        "cohort-adverse]"
    ): 30,
    # Child 31: 44.4 + 38.0 + 20.4 = 102.8 s.
    (
        "tests/test_patent_application_hydration_planning_20261112.py::"
        "test_stale_53_version_statistics_bound_application_list_and_detail_hydration[index_after_"
        "cohort-adverse]"
    ): 31,
    (
        "tests/test_ip_patent_postgres.py::"
        "test_patent_family_list_default_join_scale_profiles[fresh_mixed]"
    ): 31,
    (
        "tests/test_statute_catalogue_postgres.py::"
        "test_constitution_withheld_entries_reject_on_postgres"
    ): 31,
    # Child 32: 41.1 + 38.3 + 20.8 = 100.2 s.
    (
        "tests/test_patent_application_hydration_planning_20261112.py::"
        "test_stale_53_version_statistics_bound_application_list_and_detail_hydration[index_before_"
        "cohort-default]"
    ): 32,
    "tests/test_hearing_backfill_postgres.py::test_ten_thousand_row_backfill_bound_on_postgres": 32,
    (
        "tests/test_ip_import_preflight_plan_20261030.py::"
        "test_thousand_candidate_preflight_has_bounded_default_physical_plan[fresh-no-stats]"
    ): 32,
}

# Sixteen-shard heavy-case routing derived from the exact same 61 measured >=20 s
# cases above via largest-first greedy LPT (tiebreak: node identity, then lowest
# shard). Every shard holds 175.4 to 195.2 listed seconds, so consolidating CI
# from 32 shards (@max-parallel 4) to 16 shards (@max-parallel 8) preserves
# literal growth-immune heavy-case balancing across all 16 shards.
_MEASURED_SIXTEEN_HEAVY_CASE_SHARDS = {
    # Shard 1: 105.4 + 41.1 + 28.5 + 20.2 = 195.2 s.
    (
        "tests/test_matter_readthrough_page_worker_20261028_postgres.py::"
        "test_named_0008_waits_for_acknowledged_historical_source_writer_before_current_"
        "head[hearing_packs]"
    ): 1,
    (
        "tests/test_patent_application_hydration_planning_20261112.py::"
        "test_stale_53_version_statistics_bound_application_list_and_detail_hydration["
        "index_before_cohort-default]"
    ): 1,
    (
        "tests/test_ip_patent_postgres.py::"
        "test_patent_family_list_10000_rows_has_bounded_queries_and_acl_on_postgres"
    ): 1,
    (
        "tests/test_ip_patent_priority_postgres.py::"
        "test_priority_migration_recovers_interrupted_index_and_preserves_legacy_relationships"
    ): 1,
    # Shard 2: 102.4 + 44.4 + 27.9 + 20.4 = 195.1 s.
    (
        "tests/test_matter_readthrough_page_worker_20261028_postgres.py::"
        "test_named_0008_waits_for_acknowledged_historical_source_writer_before_current_"
        "head[recommendations]"
    ): 2,
    (
        "tests/test_patent_application_hydration_planning_20261112.py::"
        "test_stale_53_version_statistics_bound_application_list_and_detail_hydration["
        "index_after_cohort-adverse]"
    ): 2,
    (
        "tests/test_ip_patent_postgres.py::"
        "test_patent_family_list_default_join_scale_profiles[stale_unique]"
    ): 2,
    (
        "tests/test_statute_catalogue_postgres.py::"
        "test_constitution_withheld_entries_reject_on_postgres"
    ): 2,
    # Shard 3: 101.1 + 45.3 + 28.8 + 20.0 = 195.2 s.
    (
        "tests/test_matter_readthrough_page_worker_20261028_postgres.py::"
        "test_named_0008_waits_for_acknowledged_historical_source_writer_before_current_"
        "head[recommendation_options]"
    ): 3,
    (
        "tests/test_patent_application_hydration_planning_20261112.py::"
        "test_stale_53_version_statistics_bound_application_list_and_detail_hydration["
        "index_before_cohort-adverse]"
    ): 3,
    (
        "tests/test_patent_disclosure_hydration_planning_20261112.py::"
        "test_stale_53_version_statistics_bound_first_and_cursor_disclosure_work["
        "index_before_cohort-default]"
    ): 3,
    (
        "tests/test_ip_portfolio_export_projection_20261026.py::"
        "test_typed_proof_prefix_bounds_foreign_same_target_histories"
    ): 3,
    # Shard 4: 100.5 + 48.6 + 27.0 = 176.1 s.
    (
        "tests/test_matter_readthrough_page_worker_20261028_postgres.py::"
        "test_named_0008_waits_for_acknowledged_historical_source_writer_before_current_"
        "head[recommendation_decisions]"
    ): 4,
    (
        "tests/test_ip_portfolio_policy_estimate_postgres_20261106.py::"
        "test_portfolio_reads_never_rescan_the_portfolio_per_docket"
    ): 4,
    (
        "tests/test_statute_catalogue_postgres.py::"
        "test_complete_release_inventory_and_idempotence_on_postgres"
    ): 4,
    # Shard 5: 98.7 + 49.4 + 27.3 = 175.4 s.
    (
        "tests/test_matter_task_queue_migration_20261028.py::"
        "test_seeded_0005_to_named_0006_old_writes_and_retained_downgrade_refusal[postgres]"
    ): 5,
    (
        "tests/test_counsel_page_migration_20261027.py::"
        "test_restore_forward_refusal_preserves_complete_catalog_rows_and_revision[empty-postgres]"
    ): 5,
    (
        "tests/test_ip_import_preflight_plan_20261030.py::"
        "test_thousand_candidate_preflight_has_bounded_default_physical_plan[after-analyze]"
    ): 5,
    # Shard 6: 95.9 + 50.3 + 30.0 = 176.2 s.
    (
        "tests/test_ip_renewal_tracker_postgres_20261015.py::"
        "test_dense_retained_history_bounds_actual_current_reads_and_catchup"
    ): 6,
    (
        "tests/test_ip_portfolio_policy_estimate_postgres_20261106.py::"
        "test_fact_filtered_portfolio_reads_never_rescan_per_docket"
    ): 6,
    (
        "tests/test_ip_patent_postgres.py::"
        "test_patent_family_list_default_join_scale_profiles[stale_mixed]"
    ): 6,
    # Shard 7: 84.9 + 50.6 + 30.2 + 20.8 = 186.5 s.
    (
        "tests/test_matter_readthrough_page_migration_20261028.py::"
        "test_named_0007_to_0008_backfill_old_column_crud_and_restart_preserve_every_"
        "source[postgres]"
    ): 7,
    (
        "tests/test_counsel_page_migration_20261027.py::"
        "test_historical_0004_upgrade_backfills_both_kinds_and_preserves_sources_outboxes[postgres]"
    ): 7,
    (
        "tests/test_patent_disclosure_hydration_planning_20261112.py::"
        "test_stale_53_version_statistics_bound_first_and_cursor_disclosure_work["
        "index_before_cohort-adverse]"
    ): 7,
    (
        "tests/test_version_identity_contract_20261112.py::"
        "test_postgres_health_rejects_missing_and_same_name_wrong_identity_indexes"
    ): 7,
    # Shard 8: 82.0 + 52.1 + 30.9 + 20.8 = 185.8 s.
    (
        "tests/test_matter_readthrough_page_worker_20261028_postgres.py::"
        "test_named_0008_waits_for_acknowledged_historical_source_writer_before_current_"
        "head[hearing_pack_items]"
    ): 8,
    (
        "tests/test_ip_specialist_postgres.py::"
        "test_ten_thousand_records_list_bounds_queries_and_omits_ungranted_"
        "rows[balanced-unrefreshed_bulk]"
    ): 8,
    (
        "tests/test_ip_patent_postgres.py::"
        "test_patent_family_list_default_join_scale_profiles[fresh]"
    ): 8,
    (
        "tests/test_ip_import_preflight_plan_20261030.py::"
        "test_thousand_candidate_preflight_has_bounded_default_physical_plan[fresh-no-stats]"
    ): 8,
    # Shard 9: 80.3 + 52.4 + 31.1 + 21.1 = 184.9 s.
    (
        "tests/test_ip_portfolio_export_projection_20261026.py::"
        "test_retained_width_date_category_projection_keeps_existing_work_bounds[fresh]"
    ): 9,
    (
        "tests/test_ip_active_team_candidates_postgres.py::"
        "test_stale_team_catalog_cannot_expand_specialist_page_work[hidden_next_page-analyzed]"
    ): 9,
    (
        "tests/test_ip_import_preflight_plan_20261030.py::"
        "test_thousand_candidate_preflight_has_bounded_default_physical_plan[stale-64-row-stats]"
    ): 9,
    "tests/test_statute_catalogue_postgres.py::test_constitution_articles_attach_on_postgres": 9,
    # Shard 10: 78.8 + 52.9 + 32.0 + 21.3 = 185.0 s.
    (
        "tests/test_ip_tracker_retained_scale_postgres_20261017.py::"
        "test_retained_width_tracker_bounds_source_fact_work_and_visible_latency"
    ): 10,
    (
        "tests/test_ip_portfolio_registry_freshness_estimate_postgres_20261122.py::"
        "test_registry_freshness_filters_never_rescan_per_docket"
    ): 10,
    (
        "tests/test_ip_patent_postgres.py::"
        "test_patent_family_list_stale_unique_tenant_statistics_bound_docket_work"
    ): 10,
    (
        "tests/test_matter_readthrough_indexes_20261028.py::"
        "test_actual_current_head_has_five_read_indexes_and_complete_global_index_health[postgres]"
    ): 10,
    # Shard 11: 77.6 + 53.0 + 35.9 + 20.4 = 186.9 s.
    (
        "tests/test_ip_portfolio_export_projection_20261026.py::"
        "test_retained_width_date_category_projection_keeps_existing_work_bounds[analyzed]"
    ): 11,
    (
        "tests/test_counsel_page_migration_20261027.py::"
        "test_restore_forward_refusal_preserves_complete_catalog_rows_and_"
        "revision[retained-postgres]"
    ): 11,
    (
        "tests/test_patent_application_hydration_planning_20261112.py::"
        "test_stale_53_version_statistics_bound_application_list_and_detail_hydration["
        "index_after_cohort-default]"
    ): 11,
    (
        "tests/test_ip_patent_party_postgres.py::"
        "test_patent_party_migration_recovers_interrupted_owner_index_without_changing_parties"
    ): 11,
    # Shard 12: 72.4 + 53.7 + 36.2 + 22.0 = 184.3 s.
    (
        "tests/test_ip_patent_postgres.py::"
        "test_patent_family_list_retained_grants_bound_authorization_work"
    ): 12,
    (
        "tests/test_ip_import_review_gaps_20261013.py::"
        "test_thousand_same_mark_distinct_applicants_commit_has_linear_materialization"
    ): 12,
    (
        "tests/test_ip_patent_postgres.py::"
        "test_patent_family_list_stale_mixed_tenant_statistics_bound_outer_family_work"
    ): 12,
    (
        "tests/test_ip_materialization_proof_index_20261029.py::"
        "test_actual_current_head_source_proof_index_and_complete_index_health[postgres]"
    ): 12,
    # Shard 13: 62.2 + 55.9 + 38.3 + 25.8 = 182.2 s.
    (
        "tests/test_ip_active_team_candidates_postgres.py::"
        "test_stale_team_catalog_cannot_expand_specialist_page_work[hidden_next_page-unrefreshed_"
        "bulk]"
    ): 13,
    (
        "tests/test_ip_active_team_candidates_postgres.py::"
        "test_stale_team_catalog_cannot_expand_specialist_page_work[balanced-unrefreshed_bulk]"
    ): 13,
    "tests/test_hearing_backfill_postgres.py::test_ten_thousand_row_backfill_bound_on_postgres": 13,
    (
        "tests/test_patent_disclosure_hydration_planning_20261112.py::"
        "test_stale_53_version_statistics_bound_first_and_cursor_disclosure_work[index_after_"
        "cohort-default]"
    ): 13,
    # Shard 14: 61.2 + 57.0 + 38.0 + 26.6 = 182.8 s.
    (
        "tests/test_matter_readthrough_page_migration_20261028.py::"
        "test_actual_current_head_restore_refusal_preserves_rows_classifications_catalog_and_"
        "revision[postgres]"
    ): 14,
    (
        "tests/test_ip_specialist_postgres.py::"
        "test_ten_thousand_records_list_bounds_queries_and_omits_ungranted_rows[hidden_next_"
        "page-analyzed]"
    ): 14,
    (
        "tests/test_ip_patent_postgres.py::"
        "test_patent_family_list_default_join_scale_profiles[fresh_mixed]"
    ): 14,
    (
        "tests/test_teams_work_bound_20261114_postgres.py::"
        "test_negative_dependency_exists_uses_real_indexes_amid_other_team_history"
    ): 14,
    # Shard 15: 61.1 + 57.6 + 38.0 + 23.7 = 180.4 s.
    (
        "tests/test_ip_specialist_postgres.py::"
        "test_ten_thousand_records_list_bounds_queries_and_omits_ungranted_rows[balanced-analyzed]"
    ): 15,
    (
        "tests/test_patent_disclosure_seek_negatives_20261112.py::"
        "test_missing_current_disclosure_bounds_all_composite_successor_plans_on_postgres"
    ): 15,
    (
        "tests/test_patent_disclosure_hydration_planning_20261112.py::"
        "test_stale_53_version_statistics_bound_first_and_cursor_disclosure_work[index_after_"
        "cohort-adverse]"
    ): 15,
    (
        "tests/test_ip_portfolio_jit_off_postgres_20261106.py::"
        "test_portfolio_reads_do_not_jit_compile_under_forced_server_jit"
    ): 15,
    # Shard 16: 60.9 + 59.0 + 36.8 + 23.6 = 180.3 s.
    (
        "tests/test_ip_specialist_postgres.py::"
        "test_ten_thousand_records_list_bounds_queries_and_omits_ungranted_rows[hidden_next_"
        "page-unrefreshed_bulk]"
    ): 16,
    (
        "tests/test_ip_active_team_candidates_postgres.py::"
        "test_stale_team_catalog_cannot_expand_specialist_page_work[balanced-analyzed]"
    ): 16,
    (
        "tests/test_ip_patent_postgres.py::"
        "test_patent_family_list_fresh_mixed_tenant_statistics_bound_outer_family_work"
    ): 16,
    (
        "tests/test_ip_patent_prosecution_postgres.py::"
        "test_patent_work_fresh_migration_roundtrip_and_retained_downgrade"
    ): 16,
}

_POSTGRES_MARKER_PATTERN = re.compile(
    r"\bmark\s*\.\s*postgres\b|pytest_generate_tests|MarkDecorator|"
    r"pytest\.mark\[|getattr\s*\(\s*pytest\.mark"
)
_DYNAMIC_TEST_IMPORT_PATTERN = re.compile(
    r"(?:import_module|__import__)\s*\([^)]*tests"
)
_FROM_TESTS_IMPORT_PATTERN = re.compile(
    r"^\s*from\s+(tests(?:\.[A-Za-z0-9_]+)*|\.+[A-Za-z0-9_.]*)\s+import\s+"
    r"(?:\(([^)]*)\)|([^\n#\\]+(?:\\\r?\n[^\n#\\]+)*))",
    re.MULTILINE,
)
_IMPORT_TESTS_PATTERN = re.compile(
    r"^\s*import\s+(tests\.[A-Za-z0-9_.]+)",
    re.MULTILINE,
)


def discover_postgres_candidate_files(tests_root: Path) -> frozenset[Path]:
    """Return every file below *tests_root* that can define or import a postgres marker.

    Computes the transitive import closure over ``tests.*`` modules so files that
    acquire ``pytest.mark.postgres`` via imported parameter lists (e.g. ``KINDS``)
    are always collected, while unrelated SQLite-only test modules are skipped
    before import. Any unreadable file is conservatively retained (fail-closed).
    """
    resolved_root = tests_root.resolve()
    all_py = sorted(p.resolve() for p in resolved_root.rglob("*.py") if p.is_file())
    module_to_path: dict[str, Path] = {}
    path_to_imports: dict[Path, set[str]] = {}
    seed: set[Path] = set()

    for path in all_py:
        rel = path.relative_to(resolved_root.parent).with_suffix("")
        module_to_path[".".join(rel.parts)] = path
        try:
            text = path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            seed.add(path)
            path_to_imports[path] = set()
            continue
        if (
            path.name == "conftest.py"
            or _POSTGRES_MARKER_PATTERN.search(text)
            or _DYNAMIC_TEST_IMPORT_PATTERN.search(text)
        ):
            seed.add(path)
        imports: set[str] = set()
        for match in _IMPORT_TESTS_PATTERN.finditer(text):
            imports.add(match.group(1))
        for match in _FROM_TESTS_IMPORT_PATTERN.finditer(text):
            source = match.group(1)
            body = match.group(2) if match.group(2) is not None else match.group(3)
            names = [
                part.strip().split(" as ")[0].strip()
                for part in re.split(r"[,\s\\]+", body)
                if part.strip() and part.strip() != "as"
            ]
            if source.startswith("tests"):
                imports.add(source)
                for name in names:
                    imports.add(f"{source}.{name}")
            elif source.startswith("."):
                dots = len(source) - len(source.lstrip("."))
                rest = source.lstrip(".")
                pkg_parts = list(rel.parts[:-dots])
                if rest:
                    pkg_parts.extend(rest.split("."))
                base = ".".join(pkg_parts)
                imports.add(base)
                for name in names:
                    imports.add(f"{base}.{name}")
        path_to_imports[path] = imports

    candidates = set(seed)
    changed = True
    while changed:
        changed = False
        for path, imports in path_to_imports.items():
            if path in candidates:
                continue
            if any(module_to_path.get(item) in candidates for item in imports):
                candidates.add(path)
                changed = True
    return frozenset(candidates)


def _partition_sixteen_legacy_parents(ordered: list[str], parent: int) -> list[str]:
    return [
        node
        for index, node in enumerate(ordered)
        if _MEASURED_SIXTEEN_SHARD_DESTINATIONS.get(node, index % 16 + 1) == parent
    ]


def partition(nodeids: list[str], shard: int, total: int) -> list[str]:
    if type(shard) is not int or type(total) is not int or not 1 <= shard <= total <= 32:
        raise ValueError("Require 1 <= shard <= total <= 32")
    if (
        type(nodeids) is not list
        or not nodeids
        or any(type(node) is not str or not node for node in nodeids)
        or len(set(nodeids)) != len(nodeids)
    ):
        raise ValueError("The complete PostgreSQL collection must be nonempty and unique")
    ordered = sorted(nodeids)
    if total == 32:
        parent = (shard - 1) % 16 + 1
        child = int(shard > 16)
        # ABBA remains the split of each frozen sixteen-shard parent. A measured heavy case
        # keeps its position there but runs only in its literal child.
        selected = sorted(
            [node for index, node in enumerate(_partition_sixteen_legacy_parents(ordered, parent))
             if (index + 1) // 2 % 2 == child and node not in _MEASURED_HEAVY_CASE_SHARDS]
            + [node for node in ordered if _MEASURED_HEAVY_CASE_SHARDS.get(node) == shard]
        )
    elif total == 16:
        # Every measured >=20 s case keeps its positional slot so collection growth
        # never shifts other cases, while executing in its balanced literal shard.
        selected = sorted(
            [
                node
                for index, node in enumerate(ordered)
                if index % 16 + 1 == shard and node not in _MEASURED_SIXTEEN_HEAVY_CASE_SHARDS
            ]
            + [
                node
                for node in ordered
                if _MEASURED_SIXTEEN_HEAVY_CASE_SHARDS.get(node) == shard
            ]
        )
    else:
        selected = ordered[shard - 1 :: total]
    if not selected:
        raise ValueError("A PostgreSQL shard may not be empty")
    return selected


def pytest_addoption(parser):
    group = parser.getgroup("postgres-sharding")
    group.addoption("--postgres-shard", type=int, required=True)
    group.addoption("--postgres-shards", type=int, required=True)
    group.addoption("--postgres-inventory", required=True)


def pytest_ignore_collect(collection_path: Path, config):
    if collection_path.is_dir():
        return False
    if collection_path.suffix != ".py" or not collection_path.name.startswith("test_"):
        return False
    tests_root = (Path(str(config.rootpath)) / "tests").resolve()
    if not tests_root.is_dir():
        return False
    resolved = collection_path.resolve()
    if not resolved.is_relative_to(tests_root):
        return False
    candidates = getattr(config, "_caseops_postgres_candidates", None)
    if candidates is None:
        candidates = discover_postgres_candidate_files(tests_root)
        config._caseops_postgres_candidates = candidates
    return resolved not in candidates


@pytest.hookimpl(trylast=True)
def pytest_collection_modifyitems(config, items):
    if any(item.get_closest_marker("postgres") is None for item in items):
        raise pytest.UsageError("PostgreSQL sharding requires the complete -m postgres selection")
    nodeids = sorted(item.nodeid for item in items)
    shard, total = config.getoption("--postgres-shard"), config.getoption("--postgres-shards")
    try:
        selected = partition(nodeids, shard, total)
    except ValueError as exc:
        raise pytest.UsageError(str(exc)) from exc
    target = Path(config.getoption("--postgres-inventory"))
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps({"shard": shard, "total": total, "nodeids": nodeids,
                                  "selected": selected}, indent=2), encoding="utf-8")
    selected_set = set(selected)
    config.hook.pytest_deselected(items=[item for item in items if item.nodeid not in selected_set])
    items[:] = [item for item in items if item.nodeid in selected_set]


def _junit_identity(nodeid: str) -> tuple[str, str]:
    module, *parts = nodeid.split("::")
    return ".".join([module.removesuffix(".py").replace("/", "."), *parts[:-1]]), parts[-1]


def _verify_native_exit(folder: Path, shard: int, source_sha: str) -> None:
    row = json.loads((folder / f"postgres-native-exit-{shard}.json").read_text(encoding="utf-8"))
    if type(row) is not dict or set(row) != {
        "schema_version", "stage", "source_sha", "launcher_pid", "child_pid", "planned_at",
        "started_at", "finished_at", "native_returncode", "native_signal", "exit_code",
        "publication_errors", "runtime",
    }:
        raise ValueError("PostgreSQL native exit receipt schema is not current")
    runtime = row.get("runtime", {})
    if (
        type(row.get("schema_version")) is not int or row["schema_version"] != 1
        or row.get("stage") != "exited" or row.get("source_sha") != source_sha
        or type(row.get("launcher_pid")) is not int or row["launcher_pid"] <= 0
        or type(row.get("child_pid")) is not int or row["child_pid"] <= 0
        or row["child_pid"] == row["launcher_pid"]
        or type(row.get("native_returncode")) is not int or row["native_returncode"] != 0
        or row.get("native_signal", "missing") is not None
        or type(row.get("exit_code")) is not int or row["exit_code"] != 0
        or row.get("publication_errors") != []
        or type(runtime) is not dict or set(runtime) != {
            "executable", "resolved", "sha256", "bytes", "device", "inode",
        }
        or type(runtime.get("bytes")) is not int or runtime["bytes"] <= 0
        or type(runtime.get("sha256")) is not str
        or not re.fullmatch(r"[0-9a-f]{64}", runtime["sha256"])
        or any(type(runtime.get(key)) is not int or runtime[key] < 0
               for key in ("device", "inode"))
        or any(type(runtime.get(key)) is not str or not Path(runtime[key]).is_absolute()
               for key in ("executable", "resolved"))
    ):
        raise ValueError("PostgreSQL native exit receipt is incomplete or unsuccessful")
    try:
        values = [row[key] for key in ("planned_at", "started_at", "finished_at")]
        if any(type(value) is not str or not value.endswith("+00:00") for value in values):
            raise ValueError("Require explicit UTC observations")
        times = [datetime.fromisoformat(value) for value in values]
        if not times[0] <= times[1] <= times[2]:
            raise ValueError("Native observations are not ordered")
        journal = [json.loads(line) for line in
                   (folder / f"postgres-shard-{shard}.jsonl").read_text().splitlines()]
        if journal[0] != {"event": "session_started", "pid": row["child_pid"]}:
            raise ValueError("Native child does not own the recorded pytest session")
        if (type(journal[-1]) is not dict or type(journal[-1].get("exitstatus")) is not int
                or journal[-1] != {"event": "session_finished", "exitstatus": 0}):
            raise ValueError("The native pytest session did not complete")
    except (OSError, KeyError, IndexError, TypeError, ValueError) as error:
        raise ValueError("PostgreSQL native exit observations do not reconcile") from error


def verify_reports(
    folder: Path, total: int, *, require_native_exit: bool = False, source_sha: str | None = None,
) -> dict:
    if require_native_exit:
        source_sha = os.getenv("GITHUB_SHA") if source_sha is None else source_sha
        expected = {folder / f"postgres-native-exit-{shard}.json"
                    for shard in range(1, total + 1)}
        if (type(source_sha) is not str or not re.fullmatch(r"[0-9a-f]{40}", source_sha)
                or set(folder.glob("postgres-native-exit-*.json")) != expected):
            raise ValueError("Missing, unexpected or unbound PostgreSQL native exit receipts")
    inventories = sorted(folder.glob("postgres-shard-*.json"))
    reports = sorted(folder.glob("postgres-shard-*.xml"))
    if len(inventories) != total or len(reports) != total:
        raise ValueError("Missing or unexpected PostgreSQL shard artifacts")
    complete = None
    seen_shards: set[int] = set()
    executed: set[str] = set()
    for path in inventories:
        row = json.loads(path.read_text(encoding="utf-8"))
        shard = row["shard"]
        if row["total"] != total or shard in seen_shards:
            raise ValueError("Conflicting or duplicate PostgreSQL shard identity")
        seen_shards.add(shard)
        if complete is None:
            complete = row["nodeids"]
        if row["nodeids"] != complete or row["selected"] != partition(complete, shard, total):
            raise ValueError("PostgreSQL shard collection or partition drifted")
        report = folder / f"postgres-shard-{shard}.xml"
        cases = list(ElementTree.parse(report).iter("testcase"))
        expected = {_junit_identity(nodeid) for nodeid in row["selected"]}
        actual = {(case.get("classname"), case.get("name")) for case in cases}
        if len(cases) != len(expected) or actual != expected:
            raise ValueError("Executed PostgreSQL identities do not match the shard inventory")
        if any(
            case.find(tag) is not None
            for case in cases for tag in ("skipped", "failure", "error")
        ):
            raise ValueError("PostgreSQL acceptance contains a skipped, failed or errored node")
        executed.update(row["selected"])
        if require_native_exit:
            _verify_native_exit(folder, shard, source_sha)
    if seen_shards != set(range(1, total + 1)) or executed != set(complete or []):
        raise ValueError("PostgreSQL acceptance did not execute the entire collection")
    result = {"status": "passed", "shards": total, "collected": len(executed), "skipped": 0}
    if require_native_exit:
        result.update(native_exit_receipts=total, source_sha=source_sha)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    parser.add_argument("--total", type=int, required=True)
    parser.add_argument("--require-native-exit", action="store_true")
    args = parser.parse_args()
    print(json.dumps(verify_reports(args.folder, args.total,
                                    require_native_exit=args.require_native_exit)))
