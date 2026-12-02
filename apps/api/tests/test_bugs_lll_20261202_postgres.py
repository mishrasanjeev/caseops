"""Ram 2026-12-02 workbook journeys on independently isolated PostgreSQL.

The SQLite runs cannot prove the PostgreSQL dialect: the Ask Workspace module
sources use window functions, the cause list joins memberships to users, and
the conversation list counts through a subquery. These wrappers run the same
journeys against an isolated, fully migrated PostgreSQL database.
"""

from __future__ import annotations

import pytest

from tests import test_cause_list_matter_fields_20261202 as cause_list
from tests import test_workspace_assistant_conversations_20261202 as conversations
from tests import test_workspace_assistant_matter_modules_20261202 as modules
from tests.test_postgres_validation import _ensure_migrations  # noqa: F401

pytestmark = pytest.mark.postgres


@pytest.fixture
def client(isolated_postgres_client):
    return isolated_postgres_client


modules_case = modules.modules_case

test_pg_every_matter_tab_reaches_the_prompt = (
    modules.test_every_matter_tab_reaches_the_prompt_in_its_own_fenced_source
)
test_pg_tester_strategy_question = (
    modules.test_tester_question_is_answered_from_the_cited_strategy_plan
)
test_pg_walled_and_other_tenant_module_data = (
    modules.test_walled_and_other_tenant_module_data_never_reach_the_prompt
)
test_pg_local_only_documents = modules.test_local_only_documents_never_reach_any_module_source
test_pg_two_asks_without_edits = (
    modules.test_two_asks_without_edits_never_conflict_even_while_tabs_are_viewed
)
test_pg_parties_source = modules.test_parties_source_names_who_handles_the_matter

test_pg_cause_list_reads_matter_fields = (
    cause_list.test_hearing_row_prints_the_matters_court_number_and_responsible_lawyer
)
test_pg_cause_list_precedence = cause_list.test_lawyer_precedence_filter_and_sort_follow_one_rule
test_pg_cause_list_edits = cause_list.test_edits_apply_to_this_list_only_and_never_change_the_matter
test_pg_cause_list_tenant_label = cause_list.test_lawyer_label_never_crosses_tenants

test_pg_conversation_delete = (
    conversations.test_delete_hides_the_conversation_and_retains_every_record
)
test_pg_conversation_list_total = conversations.test_list_states_the_total_and_pages_to_the_end
test_pg_conversation_transcripts = (
    conversations.test_transcripts_are_readable_documents_not_the_json_api_object
)
test_pg_scope_search_cuts = conversations.test_scope_search_reports_every_per_type_cut
