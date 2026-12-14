---
id: TASK-686
title: Draw one mutation imprint at a shared arrowhead
status: Done
assignee:
  - '@codex'
created_date: '2026-12-14T14:50:25Z'
updated_date: '2026-12-14T14:57:51Z'
labels: []
dependencies: []
references:
  - https://github.com/miklschmidt/archboard/issues/177
ordinal: 1176000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Shared HTTP mutation lines must match their separate arrowheads and the effect legend.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A shared mutation tip has one bar and glow, spaced from other tips.
- [x] #2 The reported reading and renderer corpus confirm that layout is preserved.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Reproduce the SVG, test the imprint per tip, reuse trunk ownership in the scene painter, then inspect both themes and compare the corpus.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Architecture painter vKEsyHFk/gbyqW4H3#J7mPrUeP still owns the marks on settled routes. No model boundary, flow or relationship changed. The new SVG test first found zero marks where two were expected. The core now uses existing shared ink priority. All 236 shared mutation endpoints in 1,084 corpus drawings gained one bar and glow, with no other SVG changes or scorecard changes. Inspected both themes, the web shop and site demos. Regenerated site drawings had only fresh flow IDs, so kept their tracked bytes.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
The line that paints the shared arrowhead now paints its imprint. All 10 effect tests and 73 native scene tests pass. Route selection stays the same.
<!-- SECTION:FINAL_SUMMARY:END -->
