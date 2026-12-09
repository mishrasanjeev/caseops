# Recording the language of the judgments already held

Recorded 9 December 2026. Owner decision D3 of
`docs/SALES_MEETING_PLAN_2026-12-07.md` (8 December 2026), plan step HC-7.
PRD: J05/M04, M15, US-010, FT-020B, FT-020C.

**Status on 9 December 2026: built and tested locally. Nothing has been
released, and no production row has been changed.** This is a step for the
release owner after the release that carries migration `20261209_0001`.

## What changes for a lawyer

A judgment search (Research, and the features that ground a model on judgments
retrieved by that search: research answers, drafts, recommendations, strategy
and the matter brief) leaves out two kinds of row unless asked:

- a judgment or order under 3,000 extracted characters. This takes effect
  with the release itself: the length is already stored on every row;
- a copy of a judgment in a language other than English. This takes effect
  for the judgments already held only **after the backfill below**, because
  until then their language is not recorded.

Nothing is deleted. A hidden judgment still opens by its link, and the checks
that look a citation up inside a draft or a hearing pack still find it. A
citation typed into Research is a search and follows the rule. On Research,
"All languages" brings the copies back and "Judgments and orders under 3,000
characters: Included" brings the short ones back; a search that finds nothing
says so.

## Why the migration does not fill the column

Migration `20261209_0001` adds `authority_documents.language` and nothing
else. Filling it inside the migration would hold the table's exclusive lock,
and with it every judgment search, for as long as an update of about 88,000
rows takes. The backfill instead runs after the release, in batches of 5,000
rows read, each its own short transaction.

## Steps

1. **Confirm the release.** Production runs a commit that contains
   `apps/api/src/caseops_api/scripts/backfill_authority_language.py`, and
   migration `20261209_0001` is applied.

   **Prefer to wait for the wider index read.** Today the index returns at
   most 40 chunks for a query, and a hidden row still takes one of those
   places. Once the copies are tagged, a fifth of all chunks are hidden rows.
   Pull request 763 raises the 40 to 200 (plan step HC-5). Running this
   backfill after that change is released, and after its effect on search
   time has been measured, keeps a search from coming back short. Running it
   before is not unsafe; it means some searches return fewer judgments until
   then.
2. **Report first.** It writes nothing.

   ```bash
   python -m caseops_api.scripts.backfill_authority_language
   ```

   Expected last line, from the production count of 7 December 2026 (it will
   differ only by what has been ingested since, which was nothing bulk):

   ```
   authority-language backfill: mode=report tagged=87848 left_untagged=740356 unrecognised=0 asm=330 ben=5480 en=30601 gar=8 guj=1612 hin=20424 kan=347 kha=10 kok=12 mal=1426 mar=878 nep=173 ori=441 pun=21794 san=34 tam=3160 tel=829 urd=289
   ```

   `left_untagged` counts the rows that have a stored source reference with
   no language tag in it: the 740,356 High Court judgments, give or take the
   few rows from the court-site sources. The figure is approximate. They stay
   untagged and stay in the default search.

   **Stop if `tagged` is far from 87,848, or if `unrecognised` is not 0.**
   The rule reads only the Supreme Court dataset's file-name shape
   (`<year>_<volume>_<from>_<to>_<LANG>.pdf`) and accepts only the eighteen
   tags listed above. An unrecognised tag is printed on a second line and its
   rows are left untagged and visible; add it to `KNOWN_LANGUAGE_TAGS` only
   after confirming it is a language. A very different `tagged` means the
   stored names are not what the count of 7 December saw.
3. **Apply.**

   ```bash
   python -m caseops_api.scripts.backfill_authority_language --apply
   ```

   It writes only `language`, only where it is empty, and does not change
   `updated_at`. Running it again is safe: a tagged row is not a candidate.
4. **Check.** Run the report once more; `tagged` must be 0. Then on
   Research, search a Supreme Court judgment known to have a Hindi copy: by
   default one result; with "All languages", the copies as well.

## What is not known

- **How long the apply takes in production.** Not measured. Each updated row
  rewrites its entries in the table's indexes, several of them trigram
  indexes on text. Expect minutes, not seconds; it holds no table lock and a
  search does not wait on it.
- **How many results a search loses to the rule.** The index picks its
  nearest chunks first and the rule is applied to those, so a hidden copy
  still takes one of the places. A query whose nearest chunks are mostly
  hidden copies returns fewer judgments than before. This was already true
  of copies with titles in another script, which the title check dropped
  after the fetch. Scanning further into the index is a separate change that
  must be measured on the production database first (plan step HC-5);
  removing the copies (decision D3, after HC-6) gives the places back.
- **High Court judgments in other languages.** Their file names carry no
  tag, so the stored language stays empty and only the older title check
  applies to them. Recording their language needs a read of the text and is
  not part of this step.
