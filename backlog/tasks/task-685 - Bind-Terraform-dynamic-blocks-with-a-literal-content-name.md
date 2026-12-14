---
id: TASK-685
title: Bind Terraform dynamic blocks with a literal content name
status: Done
assignee:
  - '@codex'
created_date: '2026-12-14T14:44:48Z'
updated_date: '2026-12-14T14:48:23Z'
labels: []
dependencies: []
references:
  - https://github.com/miklschmidt/archboard/issues/175
ordinal: 1176000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Bind optional nested parts and their sibling anchors without evaluating HCL.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Literal names bind the whole dynamic declaration and resolve sibling links. Duplicate names remain ambiguous and computed or absent names still skip.
- [x] #2 Selectors with typos warn and the guides describe the rule.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Exercise the Terraform adapter and diagnostics, read literal names from content, then verify the check and publish updated guidance.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
The .archboard/vault model vKEsyHFk already assigns Terraform block parsing and sibling links to code-intel (vKEsyHFk/vKEsyHFk#6HYaX0mK) and check help to CLI (vKEsyHFk/vKEsyHFk#TBnOCNx2). No boundaries, relationships, flows or walkthroughs change. Three new failures reproduced before the change. All 71 Terraform tests pass after it.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The Terraform adapter reads literal content names and sibling links while retaining the whole dynamic declaration. Duplicate, skip and missing-symbol diagnostics pass their focused checks. Updated the authoring guide, check help and site.
<!-- SECTION:FINAL_SUMMARY:END -->
