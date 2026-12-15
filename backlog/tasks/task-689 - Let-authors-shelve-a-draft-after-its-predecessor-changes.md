---
id: TASK-689
title: Let authors shelve a draft after its predecessor changes
status: Done
assignee:
  - '@codex'
created_date: '2026-12-15T18:33:23Z'
updated_date: '2026-12-15T18:37:03Z'
labels: []
dependencies: []
references:
  - https://github.com/miklschmidt/archboard/issues/183
type: bug
ordinal: 1177000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A draft left behind by a format upgrade cannot reconcile against its old predecessor. An author who recreates the work on Current needs to retain the original without editing vault files.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 An author can shelve a stale draft against its exact retained baseline and reopen the original relationships and reason.
- [x] #2 Current stays intact. Reads, edits and adoption keep their predecessor checks and invalid baselines still prevent shelving.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Restore the old draft fixture after upgrading Current and adopting a replacement. Reproduce the refusal. 2. For shelving only, read the compact changes from their exact validated baseline. Keep the existing claim, revision, archive and lifecycle checks. 3. Test reopening, refused adoption and bad baseline proof. Document the recovery path.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Model vKEsyHFk, Current tQ6Drrm0 in .archboard/vault. Canonical structure candidate vKEsyHFk/0T9enjhi#e0GTqv1k already uses Compact proposals vKEsyHFk/0T9enjhi#KJy5yYuq. Canonical checkpoint operations vKEsyHFk/0T9enjhi#Bd4GPG6d already reopen a shelved draft from its baseline. No responsibility, relationship, flow or walkthrough changes.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Shelving now reads the draft from its validated retained baseline. The upgrade regression reopens the original relationships and reason with Current unchanged. A mismatched baseline still refuses the write. All 75 focused tests, TypeScript, focused lint, formatting and the docs build passed. I read the updated CLI reference and concepts page in the browser.
<!-- SECTION:FINAL_SUMMARY:END -->
