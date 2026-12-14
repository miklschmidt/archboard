---
id: TASK-687
title: Let walkthrough beats select and compare architecture targets
status: Done
assignee:
  - '@codex'
created_date: '2026-12-14T15:01:16Z'
updated_date: '2026-12-14T15:11:27Z'
labels: []
dependencies: []
references:
  - https://github.com/miklschmidt/archboard/issues/176
ordinal: 1176000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Explain a rollout without adopting a proposal before it is built.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Beats can override the default state or checkpoint and the check diagnoses subjects against the selected stage.
- [x] #2 The first beat at each new target compares it with the preceding target, including removals.
- [x] #3 Shared and recorded playback pin distinct targets and offline replay reads only the captured payload. Existing single-target walkthroughs still work.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Model the change. Extend the canonical beat schema, capture each target once, compare transitions and validate retained targets. Use the same readings for checking, the live presentation, narration and offline playback. Exercise the CLI and browser in both themes.

The proposal Walkthroughs follow the architecture of each stage (tQ6Drrm0) follows Terraform nested block bindings (qkPB3Whk) in model vKEsyHFk, .archboard/vault.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
The proposal covers Narrative playback (8nPhZJ6C), Canonical checkpoint operations (Bd4GPG6d), Model walkthrough (3IbTeWiR) and Narrative source (pZL0uxjI). Existing read and capture boundaries remain in use.

Tested a four-step rollout in Chromium in both themes and checked an invalid selection through check semantics. The camera fits removed and added subjects together. The public model tests exercise a draft and repeated visits. An isolated staged recording ran with the repository voice and encoder fixtures. Offline replay after deleting the source produced the same 33 frames with one and two pages. All 22 check stages passed. No preexisting additions in the draft footprint. Ten unbound parts have no source evidence. The adopted proposal changes four subjects and no container interface.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Each beat may override its default target. Playback captures distinct readings, validates subjects at the right stage and compares transitions. Shared and recorded playback require exact targets. The talk carries those readings for offline replay.
<!-- SECTION:FINAL_SUMMARY:END -->
