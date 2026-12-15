---
id: TASK-688
title: Warn about added code that no part maps
status: Done
assignee:
  - '@codex'
created_date: '2026-12-15T18:26:32Z'
updated_date: '2026-12-15T18:45:52Z'
labels: []
dependencies: []
references:
  - https://github.com/miklschmidt/archboard/issues/182
type: feature
ordinal: 1177000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A container can bind a new file without any part mapping it. The pull request then gives no indication that the architecture is incomplete.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The footprint distinguishes additions for each file outside parts and each unbound file, and identifies containers.
- [x] #2 Configured roots warn in the comment and file annotations only for uncovered additions, without failing the Action.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Keep file additions from the net Git diff and report which files each binding alone covers. 2. Add optional root filtering and warnings in the Action. Use Current for unmarked requests and respect adopted plans. 3. Cover mixed edits, renames and proposal selection in tests and update the CLI and Action guides.

Review B1: Retain successful partial CLI footprint evidence for unmapped-file warnings when another repository has an unread range. Keep plan decisions unchanged and cover the Action process boundary.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Model vKEsyHFk, Current tQ6Drrm0 in .archboard/vault. History lens vKEsyHFk/HBlhIeSD#radK8osF supplies the footprint to Pull-request Action vKEsyHFk#mAh7CmuS. Both retain their responsibilities, bindings and existing exchanges. No new module, flow or walkthrough needs a proposal.

Review B1 fixed: The Action now retains successful partial footprint evidence for file warnings when the CLI exits 2 for an unread repository. Plan buckets remain unavailable, so existing plan failure behavior stays intact. The regression failed before the fix and passed afterward. All 41 scoped Action tests passed. Focused source and test lint, formatting, scoped Action types, and git diff --check passed. A broader type attempt stopped on absent generated renderer files in this prepared checkout.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The footprint now reports hasParts, ownFiles and per-file addition flags. The opt-in Action warns on unmapped additions under configured roots. All 140 focused tests passed. TypeScript, focused lint and the docs build passed. I read the guide and generated references in the browser.
<!-- SECTION:FINAL_SUMMARY:END -->
