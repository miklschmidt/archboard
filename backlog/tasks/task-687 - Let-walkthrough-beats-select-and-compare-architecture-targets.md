---
id: TASK-687
title: Let walkthrough beats select and compare architecture targets
status: In Progress
assignee:
  - '@codex'
created_date: '2026-12-14T15:01:16Z'
updated_date: '2026-12-14T15:01:43Z'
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
- [ ] #1 Beats can override the default state or checkpoint and the check diagnoses subjects against the selected stage.
- [ ] #2 The first beat at each new target compares it with the preceding target, including removals.
- [ ] #3 Shared and recorded playback pin distinct targets and offline replay reads only the captured payload. Existing single-target walkthroughs still work.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Model the change. Extend the canonical beat schema, capture each target once, compare transitions and validate retained targets. Use the same readings for checking, the live presentation, narration and offline playback. Exercise the CLI and browser in both themes.

The proposal Walkthroughs follow the architecture of each stage (tQ6Drrm0) follows Terraform nested block bindings (qkPB3Whk) in model vKEsyHFk, .archboard/vault.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
The proposal covers Narrative playback (8nPhZJ6C), Canonical checkpoint operations (Bd4GPG6d), Model walkthrough (3IbTeWiR) and Narrative source (pZL0uxjI). Existing read and capture boundaries remain in use.
<!-- SECTION:NOTES:END -->
