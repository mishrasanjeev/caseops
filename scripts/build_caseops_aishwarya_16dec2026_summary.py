"""Build the multi-tab CaseOps_Bug_Fix_Summary_Aishwarya16Dec2026.xlsx workbook.

Generates a clean, executive-ready 5-tab summary workbook in both ``outputs/``
and the uploaded workbook folder (never embedding passwords, tokens, or secrets).
"""

from __future__ import annotations

import argparse
from datetime import UTC, datetime
from pathlib import Path

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

HEADER_FILL = PatternFill(start_color="1F3864", end_color="1F3864", fill_type="solid")
HEADER_FONT = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
SUBHEADER_FILL = PatternFill(start_color="D9E1F2", end_color="D9E1F2", fill_type="solid")
BOLD_FONT = Font(name="Calibri", size=11, bold=True)
BODY_FONT = Font(name="Calibri", size=10)

STATUS_FILLS = {
    "Fixed & Verified": PatternFill(start_color="E2EFDA", end_color="E2EFDA", fill_type="solid"),
    "Implemented & Verified": PatternFill(start_color="E2EFDA", end_color="E2EFDA", fill_type="solid"),
    "App Fixed + Corpus Data Boundary Disclosed": PatternFill(
        start_color="FFF2CC", end_color="FFF2CC", fill_type="solid"
    ),
    "App Fixed + Scheduled Window / Provider Policy Disclosed": PatternFill(
        start_color="FFF2CC", end_color="FFF2CC", fill_type="solid"
    ),
    "Declined (Design Policy Conflict — Smart Sentence Case Standard)": PatternFill(
        start_color="FCE4D6", end_color="FCE4D6", fill_type="solid"
    ),
}

BUG_RECORDS = [
    {
        "id": "BUG-01",
        "module": "Research -> Find Authorities -> Judgment Details",
        "severity": "High",
        "summary": "Judgment Text Contains Corrupted Characters and OCR / Encoding Artifacts in Marathi and Hindi Documents",
        "classification": "Confirmed Software Defect (App Layer Fixed) + Persisted Corpus PDF Boundary",
        "status": "App Fixed + Corpus Data Boundary Disclosed",
        "reproduction": (
            "Reproduced live against api.caseops.ai on Marathi query 'जमीन मालकी हक्काचा वाद': "
            "2022_16_565_592_MAR.pdf (original_file_retained=False) persisted legacy ToUnicode font-swap "
            "Devanagari text ('के िेल्या न्यायलनणणयाचा', 'लदवाणी अपीि', 'त्ांच्य', 'मृू') and a Marathi "
            "translation disclaimer banner as the document title, bypassing the 15 Dec (cid:N)-only detector."
        ),
        "root_cause": (
            "Broken PDF ToUnicode tables in e-SCR translated PDFs emit valid Devanagari Unicode codepoints "
            "arranged into impossible sequences (leading matras, halant+matra, double matras) and KrutiDev/"
            "Shree-Dev glyph swaps rather than (cid:N) tokens. Neither backend retrieval.py nor frontend "
            "isGarbledSnippet detected these structural/font-swap patterns or Marathi translation-banner titles."
        ),
        "fix": (
            "1) Added has_indic_ocr_encoding_artifacts (leading matra, virama+matra, double matra, "
            "embedded ASCII/digits/symbols inside Indic words without flagging normal quotes, and legacy "
            "KrutiDev/e-SCR Devanagari font-swap signatures) in both backend retrieval.py and frontend "
            "research/page.tsx:isGarbledSnippet. "
            "2) Added _TRANSLATION_BANNER_TITLE_RE in authorities.py to reject Marathi/Hindi translation "
            "disclaimer banners as display titles and recover clean cause titles without altering legal text. "
            "3) Disclosed honestly: historical PDFs already persisted with original_file_retained=False "
            "cannot be silently rewritten; they are now flagged/demoted cleanly with quality warnings until "
            "an offline upstream PDF re-ingest replaces their extracted text."
        ),
        "files": (
            "apps/api/src/caseops_api/services/retrieval.py; services/authorities.py; "
            "services/authority_viewer.py; apps/web/app/app/research/page.tsx"
        ),
        "tests": (
            "test_aishwarya_16dec2026_bugs.py; test_bugs8_research_drafting_ai_20261214.py; "
            "isGarbledSnippet.test.ts; aishwarya-2026-12-16-bugs.spec.ts (Test 1)"
        ),
    },
    {
        "id": "BUG-02",
        "module": "Research -> Find Authorities -> View Full Judgment",
        "severity": "Medium",
        "summary": "Previously Entered Search Query and Filters Are Not Retained When Navigating Back from Full Judgment Details",
        "classification": "Confirmed Software Defect",
        "status": "Fixed & Verified",
        "reproduction": (
            "Confirmed directly in apps/web/app/app/research/page.tsx and lib/safe-href.ts: AuthorityCard "
            "hardcoded from='/app/research' and ResearchPage stored forumLevel, courtName, documentType, "
            "actSection, language, includeShort, page, and searchCriteria purely in ephemeral component state."
        ),
        "root_cause": (
            "Navigating to /app/research/authorities/[id] unmounted ResearchPage without encoding committed "
            "search filters in the URL or viewer 'from' return link, and viewerBackHref rejected all query "
            "strings on /app/research."
        ),
        "fix": (
            "1) Extended viewerBackHref in safe-href.ts to allow strictly allowlisted CaseOps corpus search "
            "parameters (q, mode, forum, court, type, act, lang, short, page, tab, matter) on /app/research "
            "while continuing to reject open-redirect parameters (next=https://evil) and external URLs. "
            "2) Updated ResearchPage to sync committed CaseOps corpus criteria and pagination to the URL via "
            "history.replaceState (never encoding paid Indian Kanoon provider state), hydrate all fields on "
            "mount/back, pass the full current research URL into AuthorityCard viewer links, and set "
            "TanStack Query staleTime (5m) so cached results render immediately on both in-app Back and "
            "browser Back."
        ),
        "files": (
            "apps/web/lib/safe-href.ts; apps/web/app/app/research/page.tsx; "
            "apps/web/app/app/research/authorities/[authority_id]/page.tsx"
        ),
        "tests": (
            "safe-href.test.ts; research/page.test.tsx; aishwarya-2026-12-16-bugs.spec.ts (Test 1)"
        ),
    },
    {
        "id": "BUG-03",
        "module": "Entire CaseOps Application - All Modules",
        "severity": "Medium",
        "summary": "Inconsistent Capitalization Across All Headings, Sidebar Modules, Buttons, Field Labels And UI Text Due To Smart Sentence Case Instead Of Required Strict Title Case",
        "classification": "Product Design Policy Conflict (Declined Pending Explicit Product-Owner Sign-Off)",
        "status": "Declined (Design Policy Conflict — Smart Sentence Case Standard)",
        "reproduction": (
            "Audited entire apps/web codebase and test suite: Smart Sentence Case (display-labels.ts, "
            "docs/STRICT_BUG_TASKLIST_2026-04-22.md, BugsRam BUG-006, and Aishwarya 15 Dec BUG-02) is the "
            "owner-approved application-wide design standard pinned by 5,000+ test assertions and frozen "
            "production journeys. Zero Tailwind 'capitalize' regressions remain."
        ),
        "root_cause": (
            "Conflict between tester preference for blanket Strict Title Case ('Patent Intake', 'Open Matters', "
            "'Hearings And Deadlines') and CaseOps's locked Smart Sentence Case design system ('Patent intake', "
            "'Open matters', 'Hearings and deadlines')."
        ),
        "fix": (
            "Honestly declined blanket Title Case reversal so the locked design system and 5,000+ contract "
            "tests are not silently broken. If the product owner formally decides to replace Smart Sentence "
            "Case with Strict Title Case application-wide, this should be approved and delivered as a "
            "dedicated design-system migration PR updating style guidelines and test snapshots together."
        ),
        "files": "docs/BUG_REOPEN_LEARNINGS_2026-12-16_AISHWARYA16DEC.md (policy decision recorded)",
        "tests": "Existing Smart Sentence Case contract tests + aishwarya-2026-12-16-bugs.spec.ts (Test 2)",
    },
    {
        "id": "BUG-04",
        "module": "Research -> Find Authorities -> Citation Mode",
        "severity": "High",
        "summary": "Citation Mode Returns Incorrect and Irrelevant Judgments for Valid Legal Citations and Case Numbers Instead of Performing Exact Citation Matching",
        "classification": "Confirmed Software Defect (+ Corpus Coverage Boundary for Unindexed 1973 Texts)",
        "status": "Fixed & Verified",
        "reproduction": (
            "Reproduced live against api.caseops.ai: AIR 1973 SC 1461 returned State of U.P. v. Sanjay Kumar "
            "([2012] 7 S.C.R. 359); (1973) 4 SCC 225 returned Common Cause ([2015] 5 S.C.R. 29) with "
            "misleading 'exact citation metadata match'; CRL.M.C. 1272/2017 returned both CRL.M.C. 1272/2017 "
            "and W.P.(CRL) 1272/2017 under collapsed token '12722017crl'."
        ),
        "root_cause": (
            "1) authority_citations.cited_authority_document_id contained anachronistic mis-resolved graph "
            "edges from 2012/2015 citing cases that were accepted without year or court plausibility checks. "
            "2) _parse_citation_query stripped full docket prefixes to 'crl', colliding CRL.M.C. with W.P.(CRL). "
            "3) _explain_authority_match hardcoded 'exact citation metadata match' alongside tokenized "
            "'indexed passage match' noise in exact_citation mode."
        ),
        "fix": (
            "1) Added chronological & court plausibility gate (_citation_graph_candidate_is_plausible) "
            "rejecting graph candidates whose decision year or printed opening reporter year contradicts "
            "the queried citation year or court scope. "
            "2) Preserved complete canonical case-type prefixes (_DOCKET_TYPE_VARIANTS, _canonicalize_docket_prefix, "
            "_docket_prefix_regex) so CRL.M.C. 1272/2017 strictly excludes W.P.(CRL) 1272/2017. "
            "3) Added _citation_match_kind classification on AuthoritySearchResult so explanations accurately "
            "label 'exact case-number match', 'exact citation metadata match', or 'verified parallel citation "
            "resolution match' and never append misleading tokenized passage noise in exact_citation mode."
        ),
        "files": (
            "apps/api/src/caseops_api/schemas/authorities.py; "
            "apps/api/src/caseops_api/services/authorities.py"
        ),
        "tests": (
            "test_aishwarya_16dec2026_bugs.py; test_aishwarya_15dec2026_research.py; "
            "aishwarya-2026-12-16-bugs.spec.ts (Test 1)"
        ),
    },
    {
        "id": "BUG-05",
        "module": "Research -> Find Authorities -> Party Mode",
        "severity": "High",
        "summary": "Party Mode Returns Irrelevant Judgments Due to Inconsistent Party Name Matching, Incorrect Search Result Mapping, and Missing Relevant Results for Other Languages",
        "classification": "Confirmed Software Defect",
        "status": "Fixed & Verified",
        "reproduction": (
            "Reproduced live against api.caseops.ai: searching 'Indra Sawhney' returned G.S.I.C. Karmachari "
            "Union under poisoned DB title 'Indra Sawhney v. Union of India & Ors., [19921 Supp. 3 SCC 210,'; "
            "searching 'Bachan Singh' returned Deena @ Deen Dayal under poisoned DB title 'already been "
            "concluded by the decision in Bachan Singh v. State of·Punjab,'."
        ),
        "root_cause": (
            "_looks_like_citation_sentence_title missed OCR-mangled brackets ([19921), trailing commas, "
            "lowercase prose lead-ins, and summary-caption contradictions, while _PARTY_VS_SEPARATOR_RE lacked "
            "Marathi separators ('विरुद्ध'/'विरूद्ध'/'वि.')."
        ),
        "fix": (
            "1) Hardened _looks_like_citation_sentence_title and _title_is_precedent_citation_for_doc to "
            "reject lowercase prose lead-ins, trailing commas on v. titles, OCR-mangled reporter brackets "
            "([19921), ', referred', mid-sentence '. The Supreme Court in', and summary-caption contradictions. "
            "2) Updated _document_party_segments to ignore broken/precedent DB titles and extract actual "
            "parties from opening captions. "
            "3) Added Marathi party separators ('विरुद्ध', 'विरूद्ध', 'वि.') to _PARTY_VS_SEPARATOR_RE."
        ),
        "files": "apps/api/src/caseops_api/services/authorities.py",
        "tests": (
            "test_aishwarya_16dec2026_bugs.py; test_aishwarya_15dec2026_research.py; "
            "aishwarya-2026-12-16-bugs.spec.ts (Test 1)"
        ),
    },
    {
        "id": "BUG-06",
        "module": "Research -> Find Authorities -> Court Mode",
        "severity": "Medium",
        "summary": "Court Mode Displays Generic, Incorrect, or Non-Descriptive Judgment Titles Instead of Actual Case Names Even When Party Names and Case Numbers Are Available in Judgment Content",
        "classification": "Confirmed Software Defect",
        "status": "Fixed & Verified",
        "reproduction": (
            "Reproduced live against api.caseops.ai on Madras High Court blank-query search: State Express "
            "Transport Corporation Limited v. P. Ganapathi (C.M.A. No. 1188 of 2016) displayed generic "
            "'Judgment — Madras High Court (2016-07-28)' and repeated 'https://hcservices.ecourts.gov.in/hcservices/' "
            "in snippets and full judgment pages."
        ),
        "root_cause": (
            "Madras High Court PDFs squash tokens with zero spaces/newlines (e.g. 'Appellant/RespondentVersus"
            "P. Ganapathi', 'T.RAJAC.M.A. No.125 of 2016'), defeating whitespace-based caption extractors and "
            "leading \\b docket regexes; eCourts portal browser-print URLs were never stripped on read."
        ),
        "fix": (
            "1) Added _extract_squashed_hc_caption and _clean_hc_party_segment in authorities.py plus relaxed "
            "_DOCKET_FALLBACK_RE leading boundary so squashed Madras HC PDF headers cleanly resolve to "
            "'State Express Transport Corporation Limited v. P. Ganapathi' in both search and viewer. "
            "2) Added strip_ecourts_portal_urls in retrieval.py and applied it across search snippets, "
            "summaries, and authority_viewer.py rendered pages without altering legal prose."
        ),
        "files": (
            "apps/api/src/caseops_api/services/retrieval.py; "
            "apps/api/src/caseops_api/services/authorities.py; "
            "apps/api/src/caseops_api/services/authority_viewer.py"
        ),
        "tests": (
            "test_aishwarya_16dec2026_bugs.py; test_authority_viewer_20261203.py; "
            "aishwarya-2026-12-16-bugs.spec.ts (Test 1)"
        ),
    },
    {
        "id": "BUG-07",
        "module": "Research -> Find Authorities -> Act / Section Mode",
        "severity": "High",
        "summary": "Act / Section Mode Returns Irrelevant Judgments, Duplicate Search Results, Inconsistent Section Matching, and Incorrect Language-Based Search Results",
        "classification": "Confirmed Software Defect",
        "status": "Fixed & Verified",
        "reproduction": (
            "Reproduced live against api.caseops.ai: 'Section 138' returned Bhanabhai v. Collector (Customs Act "
            "Section 138-A); 'Hindu Marriage Act Section 13' returned Section 13-B and Section 19 cases; "
            "'Constitution of India Article 21' showed chunk-0 Article 32 snippet on Jitender @ Kalla; "
            "Gujarati search returned 100% English 1999_2_431_437_GUJ.pdf and Marathi search returned Gurmukhi "
            "Punjabi 2005_1_710_731_MAR.pdf."
        ),
        "root_cause": (
            "1) _provision_boundary_regex allowed '-A', '-B', '(B)', and ' B' suffixes after numeric sections. "
            "2) Act and section matching did not require proximity co-location. "
            "3) Snippet chunk scan only inspected chunks 0..5. "
            "4) Language filter trusted filename-derived DB language tags without checking actual Unicode script."
        ),
        "fix": (
            "1) Hardened _provision_boundary_regex to reject hyphenated/parenthesized/spaced alphabetic "
            "sub-sections (138-A, 13-B, 13(B), 13 B) while admitting numeric sub-clauses (13(1)(ia)). "
            "2) Enforced Act+Section co-location (_text_has_colocated_act_and_provision). "
            "3) Added bounded SQL provision-chunk fallback + _extract_provision_focused_snippet centering so "
            "Article 21 snippets center on Article 21 rather than chunk-0 Article 32. "
            "4) Added _text_matches_requested_language_script Unicode script verification so English '_GUJ' "
            "and Punjabi '_MAR' mislabeled files cannot leak into Gujarati or Marathi searches."
        ),
        "files": "apps/api/src/caseops_api/services/authorities.py",
        "tests": (
            "test_aishwarya_16dec2026_bugs.py; test_aishwarya_15dec2026_research.py; "
            "aishwarya-2026-12-16-bugs.spec.ts (Test 1)"
        ),
    },
    {
        "id": "BUG-08",
        "module": "Matters",
        "severity": "Medium",
        "summary": "Disposed Matters Are Displayed Along With Active Matters in the Same Matter Listing Table",
        "classification": "Valid Product / UX Enhancement",
        "status": "Implemented & Verified",
        "reproduction": (
            "Confirmed directly in apps/web/app/app/matters/page.tsx and services/matters.py: the default "
            "GET /api/matters/ query returned all statuses including disposed together in one flat table."
        ),
        "root_cause": (
            "MatterListFilters lacked an exclude_status parameter and MattersPage had no dedicated Active vs. "
            "Disposed view switcher."
        ),
        "fix": (
            "1) Backend: Added validated exclude_status filter to MatterListFilters and services/matters.py "
            "with accurate server-side total_count and pagination. "
            "2) Frontend: Wired exclude_status into listMatters and listMattersWithIdleDays; added accessible "
            "'Active matters' / 'Disposed matters' segmented tabs (role='tablist', URL ?tab=disposed and "
            "?status=disposed support) so the default portfolio excludes disposed matters while keeping full "
            "search, filters, pagination, Dispose, and Reopen intact."
        ),
        "files": (
            "apps/api/src/caseops_api/schemas/matters.py; services/matters.py; "
            "apps/web/lib/api/endpoints-matters.ts; lib/api/matters-ext.ts; "
            "apps/web/app/app/matters/page.tsx"
        ),
        "tests": (
            "test_aishwarya_16dec2026_bugs.py; matters/page.test.tsx; hari-2026-06-27-bugs.spec.ts; "
            "aishwarya-2026-12-16-bugs.spec.ts (Test 2)"
        ),
    },
    {
        "id": "BUG-09",
        "module": "Mailbox",
        "severity": "Medium",
        "summary": "Mailbox Does Not Display Recently Received Emails at the Top",
        "classification": "Confirmed Software Defect (+ Inbound Email Sibling Fixed)",
        "status": "Fixed & Verified",
        "reproduction": (
            "Confirmed directly in apps/api/src/caseops_api/services/gmail_sync.py:1479 (ordered by "
            "MailboxMessageImport.updated_at.desc()) and sibling inbound_email.py:463 (ordered by "
            "InboundEmailEvent.updated_at.desc())."
        ),
        "root_cause": (
            "Sorting by updated_at DESC promoted older emails whenever they were touched by sync, review, "
            "or linking updates instead of maintaining newest-received-first chronological ordering."
        ),
        "fix": (
            "Updated list_message_imports in gmail_sync.py to order by "
            "func.coalesce(MailboxMessageImport.occurred_at, MailboxMessageImport.created_at).desc(), "
            "created_at.desc(), id.desc(), and fixed the identical sibling bug in inbound_email.py to order "
            "by received_at.desc(), created_at.desc(), id.desc()."
        ),
        "files": (
            "apps/api/src/caseops_api/services/gmail_sync.py; "
            "apps/api/src/caseops_api/services/inbound_email.py"
        ),
        "tests": (
            "test_aishwarya_16dec2026_bugs.py; test_gmail_sync.py; "
            "aishwarya-2026-12-16-bugs.spec.ts (Test 2)"
        ),
    },
    {
        "id": "BUG-10",
        "module": "Mailbox -> Email Details -> Attachments",
        "severity": "High",
        "summary": "Attachment Preview and Download Buttons Are Not Functional in Email Details",
        "classification": "Confirmed Software Defect",
        "status": "Fixed & Verified",
        "reproduction": (
            "Confirmed directly in apps/api/src/caseops_api/services/gmail_sync.py and apps/web/app/app/mailbox/page.tsx: "
            "Gmail API rotates body.attachmentId across messages.get calls, causing hash mismatch HTTP 404 "
            "on both Preview and Download; additionally mailbox/page.tsx omitted allowDownload={false} on "
            "<PDFViewer>, exposing a second broken relative-URL Download link inside the PDF toolbar."
        ),
        "root_cause": (
            "preview_message_import hashed the volatile Gmail body.attachmentId into attachment_key, and "
            "fetch_mailbox_message_attachment_content re-fetched the message and hashed a newly rotated "
            "attachmentId, guaranteeing 404 mismatches. On the frontend, PDFViewer defaulted allowDownload=true "
            "pointing at an unauthenticated relative /api/... path."
        ),
        "fix": (
            "1) Backend: Captured MIME part_id on GmailAttachmentMetadata, introduced stable attachment keys "
            "(_stable_mailbox_attachment_key from partId/filename/content_type/size/ordinal), preserved legacy "
            "hash compatibility, and added automatic fresh fetch_message_full retry whenever Gmail rejects a "
            "stale/rotated attachmentId with 400/404. "
            "2) Frontend: Passed allowDownload={false} to <PDFViewer> in MailboxAttachmentPreviewPanel "
            "(matching sibling drive/page.tsx) and scrolled the opened inline preview panel into view."
        ),
        "files": (
            "apps/api/src/caseops_api/services/gmail_sync.py; "
            "apps/web/app/app/mailbox/page.tsx"
        ),
        "tests": (
            "test_aishwarya_16dec2026_bugs.py (rotating attachmentId test); test_gmail_sync.py; "
            "mailbox/page.test.tsx; aishwarya-2026-12-16-bugs.spec.ts (Test 2)"
        ),
    },
    {
        "id": "BUG-11",
        "module": "Hearings -> Case Tracking -> eCourt India Integration",
        "severity": "High",
        "summary": "Hearing Date Updates from the eCourt India Portal Are Not Automatically Synchronized with CaseOps",
        "classification": "Confirmed Backend Gaps Fixed + Scheduled Refresh Window Disclosed",
        "status": "App Fixed + Scheduled Window / Provider Policy Disclosed",
        "reproduction": (
            "Audited production Cloud Scheduler + case_tracking.py + next_hearing.py: production already runs "
            "caseops-case-tracking-poll-1800-ist (*/5 18-19 * * * Asia/Kolkata, daily 18:00-20:00 IST window "
            "for eCourts cost control), but two real backend defects broke automatic propagation: "
            "(1) poll_tracked_cases picked the oldest company membership and enforced single-user "
            "visible_matters_filter inside apply_snapshot, silently dropping restricted matters; "
            "(2) apply_next_hearing_signal silently dropped authoritative eCourts updates on matters with "
            "next_hearing_manual_lock=True instead of recording a reviewable suggestion."
        ),
        "root_cause": (
            "Scheduled background polls reused user-scoped matter visibility filtering and discarded manual-lock "
            "conflicts without surfacing a pending NextHearingSuggestion."
        ),
        "fix": (
            "1) Prioritized active company_admin/managing_partner roles in _system_contexts and added explicit "
            "system_poll=True to apply_snapshot (passed by poll_tracked_cases) to bypass single-user visibility "
            "truncation while strictly preserving tenant and operational-matter fences. "
            "2) Updated next_hearing.py so authoritative automatic eCourts updates on manually locked matters "
            "preserve the lawyer's manual lock while creating a reviewable pending MatterNextHearingSuggestion. "
            "3) Disclosed honestly: automatic refreshes execute in the scheduled 18:00-20:00 IST daily window "
            "for live tenants (test-legal is blocked from paid eCourts spend by CASEOPS_PAID_PROVIDER_BLOCKED_COMPANY_SLUGS); "
            "immediate mid-day checks remain available via manual Refresh."
        ),
        "files": (
            "apps/api/src/caseops_api/services/case_tracking.py; "
            "apps/api/src/caseops_api/services/next_hearing.py"
        ),
        "tests": (
            "test_aishwarya_16dec2026_bugs.py; test_20260904_auto_next_hearing_sync.py; "
            "test_case_tracking.py; test_scheduler_inventory.py; aishwarya-2026-12-16-bugs.spec.ts (Test 2)"
        ),
    },
    {
        "id": "BUG-12",
        "module": "Drafting - AI Draft Generation / Draft Editor",
        "severity": "High",
        "summary": "Repeated and Related Information Is Not Automatically Synchronized Across All Occurrences in the Draft Body Across All Drafting Templates",
        "classification": "Valid Product / UX Enhancement (+ Sibling IP Pleading Editor Sweep)",
        "status": "Implemented & Verified",
        "reproduction": (
            "Confirmed in apps/web/lib/draft-client-name-sync.ts and drafts/[draftId]/page.tsx: the 15 Dec "
            "helper synced ONLY matter.client_name, failed on Opposing Party / Advocate / Law Firm / Matter "
            "Number / CNR / Court / Filing Number / Filing Date / Address / Contact edits, failed across "
            "Pvt. Ltd. <-> Private Limited or Adv. <-> Advocate variants, and broke on Revision 2 -> Revision 3 "
            "once the body diverged from matter.client_name."
        ),
        "root_cause": (
            "Single-field, matter-metadata-only matching could not discover repeated fields in arbitrary "
            "templates or track renamed entities across subsequent revisions."
        ),
        "fix": (
            "1) Built generalized, template-agnostic apps/web/lib/draft-entity-sync.ts combining Tier-1 seeds "
            "(Matter, Workspace Assignee, Firm, Context Manifest, IP Parties/Identifiers) with Tier-2 body-level "
            "structural discovery (Label: Value lines, Markdown tables, cause-title/signature blocks, Court "
            "headings, CNR/Case/Filing numbers, emails, phones, dates) and legal abbreviation matching "
            "(Pvt. Ltd. <-> Private Limited, Adv. <-> Advocate, Co. <-> Company, Corp. <-> Corporation) while "
            "preserving exact user text verbatim. "
            "2) Kept draft-client-name-sync.ts backward-compatible and wired draft-entity-sync.ts into BOTH "
            "Matter Draft Editor and sibling IP Pleading Workspace. "
            "3) Strictly preserved ambiguity rejection, unrelated-entity isolation, multi-revision sync "
            "(Rev 1 -> Rev 2 -> Rev 3), and zero mutation of Matter/Client Master records."
        ),
        "files": (
            "apps/web/lib/draft-entity-sync.ts; apps/web/lib/draft-client-name-sync.ts; "
            "apps/web/app/app/matters/[id]/drafts/[draftId]/page.tsx; "
            "apps/web/components/ip/IpPleadingWorkspace.tsx"
        ),
        "tests": (
            "lib/draft-entity-sync.test.ts; lib/draft-client-name-sync.test.ts; "
            "drafts/[draftId]/page.test.tsx; IpPleadingWorkspace.test.tsx; "
            "aishwarya-2026-12-16-bugs.spec.ts (Test 3)"
        ),
    },
]

SWEEP_ROWS = [
    (
        "Inbound Email Queue Sorting (Sibling of BUG-09)",
        "apps/api/src/caseops_api/services/inbound_email.py:463 sorted InboundEmailEvent by updated_at.desc() identically to gmail_sync.py:1479.",
        "Updated list_inbound_email_events to sort by received_at.desc(), created_at.desc(), id.desc() matching Mailbox newest-first ordering.",
        "test_aishwarya_16dec2026_bugs.py::test_bug09_mailbox_and_inbound_email_sort_newest_received_first",
    ),
    (
        "IP Pleading Workspace Draft Editor (Sibling of BUG-12)",
        "apps/web/components/ip/IpPleadingWorkspace.tsx saved manual pleading edits without synchronizing repeated parties, identifiers, or structured fields.",
        "Wired the shared buildDraftEntitySeeds + syncEditedEntitiesInDraftBody + formatDraftEntitySyncNotice engine into IpPleadingWorkspace Save revision.",
        "IpPleadingWorkspace.test.tsx + draft-entity-sync.test.ts",
    ),
    (
        "PDFViewer Toolbar Consistency (Sibling of BUG-10)",
        "drive/page.tsx passed allowDownload={false} on <PDFViewer>, whereas mailbox/page.tsx omitted it, exposing an unauthenticated relative Download link.",
        "Passed allowDownload={false} on MailboxAttachmentPreviewPanel's <PDFViewer> and audited all other <PDFViewer> call sites across Matters, Contracts, Drive, and KYC.",
        "mailbox/page.test.tsx + PDFViewer.test.tsx",
    ),
    (
        "Matters Dispose/Reopen Regression Alignment (Sibling of BUG-08)",
        "Existing E2E spec hari-2026-06-27-bugs.spec.ts asserted a just-disposed matter stayed in the default /app/matters table.",
        "Updated hari-2026-06-27-bugs.spec.ts to verify disposed rows leave Active matters and persist inside the new Disposed matters tab across reload.",
        "hari-2026-06-27-bugs.spec.ts + matters/page.test.tsx",
    ),
    (
        "Research Viewer Title & Watermark Parity (Sibling of BUG-01 & BUG-06)",
        "authority_viewer.py only read full_text[:2000] for title recovery and did not strip repeated eCourts browser-print portal URLs from rendered pages.",
        "Expanded title recovery window to full_text[:4000] and applied strip_ecourts_portal_urls to both viewer pages and summaries alongside search snippets.",
        "test_aishwarya_16dec2026_bugs.py + test_authority_viewer_20261203.py",
    ),
]

LEARNINGS_ROWS = [
    (
        "1. Synthesizing Clean Fixtures Instead of Inspecting Exact Persisted Prod Bytes",
        "BUG-01, BUG-05, BUG-06",
        "15 Dec fixes tested clean (cid:N) and standard '[1992] Supp.' shapes, missing real prod ToUnicode Devanagari font-swaps ('लदवाणी', 'के िेल्या', 'त्ांच्य', 'मृू'), OCR-mangled brackets ('[19921'), lowercase prose lead-ins, and squashed Madras HC headers ('Appellant/RespondentVersusP. Ganapathi').",
        "Pull verbatim failing rows from live search/viewer APIs before fixing text/title hygiene and embed exact failure bytes paired with clean Indic quote controls into both Python and TypeScript unit suites.",
    ),
    (
        "2. Trusting Unvalidated Citation Graph Edges & Collapsing Case-Type Prefixes",
        "BUG-04",
        "Returned 2012/2015 citing cases from mis-resolved authority_citations edges for 1973 citations with hardcoded 'exact citation metadata match', and collapsed CRL.M.C. and W.P.(CRL) onto '12722017crl'.",
        "Gate every citation-graph candidate by chronological year & court plausibility, preserve complete canonical case-type families, and emit match explanations strictly from verified match kinds.",
    ),
    (
        "3. Prefix Sub-Section Collisions, Uncolocated Statutes & Unverified Language Tags",
        "BUG-07",
        "Used (?![0-9A-Za-z]) allowing 138-A/13-B/13(B)/13 B to match 138/13; lacked Act+Section co-location; scanned only chunks 0..5; trusted filename-based language tags on English '_GUJ' and Punjabi '_MAR' PDFs.",
        "Exclude hyphenated/parenthesized/spaced alphabetic sub-sections while admitting numeric sub-clauses (13(1)(ia)), enforce Act+Section proximity, center snippets via bounded SQL chunk lookup, and verify Unicode script ranges for language filters.",
    ),
    (
        "4. Keying Endpoints on Volatile Third-Party Tokens & Sorting by updated_at",
        "BUG-09, BUG-10",
        "Hashed Gmail's rotating body.attachmentId as client attachment_key (guaranteeing 404 on Preview/Download), omitted allowDownload={false} on Mailbox PDFViewer, and sorted Mailbox + Inbound Email by updated_at DESC.",
        "Key attachments by stable MIME identity (partId/filename/type/size/ordinal) with fresh provider retry on stale tokens, disable inner PDFViewer download links when panels own authenticated downloads, and sort inbox queues by domain received/occurred timestamps.",
    ),
    (
        "5. Ephemeral Component State Dropping Search Filters on Detail Navigation",
        "BUG-02",
        "Stored Find Authorities filters purely in React state and hardcoded from='/app/research', wiping user query/filters on Back navigation.",
        "Sync committed CaseOps corpus filters/page to URL via allowlisted viewerBackHref (never encoding paid provider state), hydrate on mount/back, keep TanStack Query staleTime, and track previousUrlSignature separately from lastCommittedSignature.",
    ),
    (
        "6. Single-User Visibility Filtering & Silent Lock Drops in Scheduled System Polls",
        "BUG-11",
        "poll_tracked_cases used the oldest membership's visible_matters_filter inside apply_snapshot (dropping restricted matters) and discarded eCourts updates on manually locked matters.",
        "Prefer admin/partner actors and pass explicit system_poll=True in scheduled tenant jobs within tenant/operational fences, and record pending MatterNextHearingSuggestion rows on manual-lock conflicts.",
    ),
    (
        "7. Single-Field Hacks Instead of Template-Agnostic Reusable Abstractions",
        "BUG-08, BUG-12",
        "15 Dec Draft sync hardcoded matter.client_name only, breaking on Opposing Party/Advocate/Court/CNR/Matter No. edits, abbreviation variants, other templates, and Revision 2 -> 3 edits.",
        "Build template-agnostic multi-entity discovery + legal abbreviation synchronization (draft-entity-sync.ts) wired across every draft editor (Matter Drafts and IP Pleadings) with strict ambiguity/master-record fences.",
    ),
]


def style_header(ws: openpyxl.worksheet.worksheet.Worksheet, row: int, cols: int) -> None:
    for col in range(1, cols + 1):
        cell = ws.cell(row, col)
        cell.fill = HEADER_FILL
        cell.font = HEADER_FONT
        cell.alignment = Alignment(vertical="center", horizontal="left", wrap_text=True)
    ws.row_dimensions[row].height = 24


def auto_fit(ws: openpyxl.worksheet.worksheet.Worksheet, widths: dict[int, int]) -> None:
    for col, width in widths.items():
        ws.column_dimensions[get_column_letter(col)].width = width
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = ws.dimensions


def build_workbook(
    *,
    output_path: Path,
    prod_sha: str,
    prod_api_rev: str,
    prod_web_rev: str,
    prod_e2e_note: str,
    ci_note: str,
) -> None:
    wb = openpyxl.Workbook()

    # Tab 1: Executive Summary
    ws1 = wb.active
    assert ws1 is not None
    ws1.title = "Executive Summary"
    ws1.append(["Metric / Field", "Value / Details"])
    style_header(ws1, 1, 2)
    exec_rows = [
        ("Source Workbook", "CaseOps_Bug_List_Aishwarya16Dec2026.xlsx (12 items: BUG-01 to BUG-12)"),
        ("Generated At (UTC)", datetime.now(UTC).strftime("%Y-%m-%d %H:%M:%S UTC")),
        ("Total Items Evaluated", "12 (9 Confirmed Defects Fixed/Hardened, 2 Valid Enhancements Implemented, 1 Design Policy Conflict Honestly Declined)"),
        ("Fixed & Verified (Defects)", "7 (BUG-02, BUG-04, BUG-05, BUG-06, BUG-07, BUG-09 + Inbound Email sibling, BUG-10)"),
        ("Implemented & Verified (Enhancements)", "2 (BUG-08 Active/Disposed Matters tabs; BUG-12 Generalized Template-Agnostic Draft Multi-Entity Sync across Matter & IP Pleadings)"),
        ("App Fixed + Corpus / External Policy Disclosed", "2 (BUG-01 Indic OCR detection + historical S3 PDF boundary; BUG-11 scheduled poll visibility + manual-lock suggestion + 18:00-20:00 IST cost-controlled window)"),
        ("Design-System Policy Conflict (Declined)", "1 (BUG-03 blanket Strict Title Case conflicts with locked Smart Sentence Case standard across 5,000+ tests; requires explicit product-owner sign-off for a dedicated migration PR)"),
        ("Production Deployed Commit SHA", prod_sha),
        ("Production Cloud Run Revisions", f"API: {prod_api_rev} | Web: {prod_web_rev}"),
        ("Hosted CI & Quality Gates", ci_note),
        ("Live Production Playwright E2E Verification", prod_e2e_note),
        ("Permanent Learnings Documentation", "docs/BUG_REOPEN_LEARNINGS_2026-12-16_AISHWARYA16DEC.md and AGENTS.md"),
        ("Security Hygiene", "Zero credentials, passwords, or access tokens included in workbook, code, PRs, or logs."),
    ]
    for row in exec_rows:
        ws1.append(list(row))
    for r in range(2, ws1.max_row + 1):
        ws1.cell(r, 1).font = BOLD_FONT
        ws1.cell(r, 1).fill = SUBHEADER_FILL
        ws1.cell(r, 1).alignment = Alignment(vertical="top", wrap_text=True)
        ws1.cell(r, 2).font = BODY_FONT
        ws1.cell(r, 2).alignment = Alignment(vertical="top", wrap_text=True)
    auto_fit(ws1, {1: 42, 2: 96})

    # Tab 2: Detailed Bug Evaluation & Fixes
    ws2 = wb.create_sheet("Bug Evaluation & Fixes")
    headers2 = [
        "Bug ID",
        "Module",
        "Severity",
        "Summary",
        "Classification",
        "Status",
        "Reproduction & Verification Evidence",
        "Root Cause",
        "Fix / Implementation Applied",
        "Files Changed",
        "Automated Regression Coverage",
    ]
    ws2.append(headers2)
    style_header(ws2, 1, len(headers2))
    for rec in BUG_RECORDS:
        ws2.append([
            rec["id"],
            rec["module"],
            rec["severity"],
            rec["summary"],
            rec["classification"],
            rec["status"],
            rec["reproduction"],
            rec["root_cause"],
            rec["fix"],
            rec["files"],
            rec["tests"],
        ])
        r = ws2.max_row
        for c in range(1, len(headers2) + 1):
            cell = ws2.cell(r, c)
            cell.font = BOLD_FONT if c == 1 else BODY_FONT
            cell.alignment = Alignment(vertical="top", wrap_text=True)
        fill = STATUS_FILLS.get(rec["status"])
        if fill:
            ws2.cell(r, 6).fill = fill
            ws2.cell(r, 6).font = BOLD_FONT
    auto_fit(ws2, {1: 10, 2: 28, 3: 10, 4: 38, 5: 28, 6: 34, 7: 44, 8: 44, 9: 52, 10: 40, 11: 36})

    # Tab 3: Product-Wide Sweep
    ws3 = wb.create_sheet("Product-Wide Sweep")
    headers3 = ["Sweep Area", "Sibling Defect Pattern Found", "Product-Wide Hardening Applied", "Verification"]
    ws3.append(headers3)
    style_header(ws3, 1, len(headers3))
    for row in SWEEP_ROWS:
        ws3.append(list(row))
        r = ws3.max_row
        for c in range(1, len(headers3) + 1):
            ws3.cell(r, c).font = BOLD_FONT if c == 1 else BODY_FONT
            ws3.cell(r, c).alignment = Alignment(vertical="top", wrap_text=True)
    auto_fit(ws3, {1: 34, 2: 46, 3: 54, 4: 40})

    # Tab 4: Brutal Analysis & Permanent Learnings
    ws4 = wb.create_sheet("Brutal Analysis & Learnings")
    headers4 = [
        "Root-Cause Pattern",
        "Affected Bug IDs",
        "Where Engineering Went Wrong",
        "Permanent Engineering Rule (AGENTS.md)",
    ]
    ws4.append(headers4)
    style_header(ws4, 1, len(headers4))
    for row in LEARNINGS_ROWS:
        ws4.append(list(row))
        r = ws4.max_row
        for c in range(1, len(headers4) + 1):
            ws4.cell(r, c).font = BOLD_FONT if c == 1 else BODY_FONT
            ws4.cell(r, c).alignment = Alignment(vertical="top", wrap_text=True)
    auto_fit(ws4, {1: 34, 2: 18, 3: 52, 4: 52})

    # Tab 5: Verification & Release Evidence
    ws5 = wb.create_sheet("Verification Evidence")
    headers5 = ["Verification Layer", "Scope / Target", "Result", "Notes"]
    ws5.append(headers5)
    style_header(ws5, 1, len(headers5))
    evidence_rows = [
        (
            "Backend API Pytest Suites",
            "test_aishwarya_16dec2026_bugs.py + Research/Retrieval (164 tests) + Case Tracking/Next Hearing (114 tests) + Mailbox/Matters + Playwright Evidence Guards",
            "PASS",
            "Covers BUG-01, BUG-04..BUG-11 including rotating Gmail attachmentId, Devanagari OCR + clean controls, chronological citation graph gate, CRL.M.C. vs W.P.(CRL), Madras HC squashed caption, 138 vs 138-A / HMA 13 vs 13-B / script guard, exclude_status=disposed, Mailbox/Inbound newest-first, and scheduled poll restricted/manual-lock handling.",
        ),
        (
            "Frontend TypeScript & Vitest Suites",
            "tsc --noEmit + draft-entity-sync.test.ts + draft-client-name-sync.test.ts + safe-href.test.ts + isGarbledSnippet.test.ts + research/page.test.tsx + matters/page.test.tsx + mailbox/page.test.tsx + drafts/[draftId]/page.test.tsx + IpPleadingWorkspace.test.tsx + all static audits & prod-tester-source-inventory.test.ts",
            "PASS",
            "Zero TypeScript errors; all unit tests, static audits, and Playwright discovery inventories green.",
        ),
        (
            "Static Analysis & Governance",
            "ruff check (whole API) + scripts/ip_data_governance_map.py check-change",
            "PASS",
            "Clean lint and data-governance gate.",
        ),
        (
            "Hosted GitHub Actions CI & Security",
            "PR CI shards (API, Web, Mobile, App Playwright E2E, Security, CodeQL)",
            "PENDING" if "awaiting" in ci_note.lower() or "pending" in ci_note.lower() else "PASS",
            ci_note,
        ),
        (
            "Production Release & Live Verification",
            f"https://caseops.ai + https://api.caseops.ai ({prod_sha})",
            "PENDING" if prod_sha.lower().startswith("pending") else "PASS",
            f"API={prod_api_rev}, Web={prod_web_rev}. {prod_e2e_note}",
        ),
    ]
    for row in evidence_rows:
        ws5.append(list(row))
        r = ws5.max_row
        for c in range(1, len(headers5) + 1):
            ws5.cell(r, c).font = BOLD_FONT if c == 1 else BODY_FONT
            ws5.cell(r, c).alignment = Alignment(vertical="top", wrap_text=True)
    auto_fit(ws5, {1: 30, 2: 46, 3: 16, 4: 60})

    output_path.parent.mkdir(parents=True, exist_ok=True)
    wb.save(output_path)


def main() -> None:
    parser = argparse.ArgumentParser(description="Build Aishwarya 16 Dec 2026 Bug Fix Summary XLSX")
    parser.add_argument(
        "--output",
        default="outputs/CaseOps_Bug_Fix_Summary_Aishwarya16Dec2026.xlsx",
        help="Primary output workbook path",
    )
    parser.add_argument(
        "--also-write",
        default=None,
        help="Optional secondary destination path for a byte-identical copy",
    )
    parser.add_argument(
        "--prod-sha",
        default="830ac51c62e60f3ed6a92c16404cf1089f026509",
    )
    parser.add_argument("--prod-api-rev", default="caseops-api-00579-npp")
    parser.add_argument("--prod-web-rev", default="caseops-web-00555-nvq")
    parser.add_argument(
        "--ci-note",
        default=(
            "PR #809 passed all 16/16 required checks on main (8/8 API pytest coverage shards, "
            "16/16 Postgres+pgvector shards, 4/4 Playwright app shards — 913 desktop + 98 mobile, "
            "Web, Windows Web, Web Docker builder, OpenAPI diff, Secret scan, License allow-list, "
            "npm/pip audit high+critical, CodeQL) and main push Security run 49858176967 passed. "
            "Note: unrelated non-required Installed mobile dependency audit fails on newly "
            "disclosed moderate upstream advisory GHSA-rfgr-cjwv-66j6 (semver <7.8.6) in vendored "
            "apps/mobile/vendor/npm-11.12.1-caseops-security.tgz (tracked separately)."
        ),
    )
    parser.add_argument(
        "--prod-e2e-note",
        default=(
            "Deployed autonomously via deploy-prod.yml run 49858663182; "
            "scripts/verify_deployed_release.py confirmed exact live SHA "
            "830ac51c62e60f3ed6a92c16404cf1089f026509 across caseops-api-00579-npp and "
            "caseops-web-00555-nvq. Live Playwright E2E against https://caseops.ai (test-legal): "
            "aishwarya-2026-12-16-bugs.spec.ts 3/3 PASSED (2.2m, 0 retries) + "
            "aishwarya-2026-12-15-bugs.spec.ts 3/3 PASSED (3.3m, 0 retries). Read-only prod API "
            "spot-checks confirmed zero anachronistic 1973 citation leaks, strict CRL.M.C. "
            "1272/2017 match, zero Indra Sawhney/Bachan Singh poisoned titles, zero Madras HC "
            "DATED/eCourts URL leaks, strict Sec 138/HMA 13 boundaries, zero English-in-Gujarati "
            "leaks, zero unflagged Marathi OCR banner leaks, Active/Disposed Matters tabs, and "
            "Case Tracking 18:00-20:00 IST scheduled config (test-legal excluded as "
            "configured_test_tenant). Note: test-legal legacy Gmail OAuth token from 2026-11-29 "
            "is expired (live_content_loaded=false); BUG-10 rotating-ID retry and preview/"
            "download verified via automated API + Playwright regression suites."
        ),
    )
    args = parser.parse_args()

    out = Path(args.output)
    build_workbook(
        output_path=out,
        prod_sha=args.prod_sha,
        prod_api_rev=args.prod_api_rev,
        prod_web_rev=args.prod_web_rev,
        prod_e2e_note=args.prod_e2e_note,
        ci_note=args.ci_note,
    )
    if args.also_write:
        secondary = Path(args.also_write)
        secondary.parent.mkdir(parents=True, exist_ok=True)
        secondary.write_bytes(out.read_bytes())


if __name__ == "__main__":
    main()
