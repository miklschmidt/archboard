// What a narrated step tells the voice it highlights (TASK-309).
//
// What is guarded: every subject a beat names reaches the voice by name, never by id, a
// relationship by its ends and label; on a draft, each says how it stands against what the draft
// was branched from, and a changed one says what moved, naming a part it moved from even when
// the draft removed it; on a variant branched from nothing, nothing is said to have changed.

import { expect, test } from "bun:test";
import { resolve } from "node:path";

import { narratedSubjects } from "#server/semantic-context/rules/narrated-subjects.ts";
import { canonicalNarrationChange } from "#server/semantic-context/projections/canonical-narration.ts";
import { LEGACY_BOARD_SCHEMA_VERSION, LegacyBoardSchema } from "@archboard/model/legacy-board";
import { WalkthroughBeatSchema } from "@archboard/model/content";
import { readArchitectureModel } from "@archboard/model/store-read";

const GATEWAY = { id: "gw", name: "Gateway", kind: "service", order: 1000 };
const INTAKE = { id: "in", name: "Legacy intake", kind: "service", order: 2000 };
const LEDGER = { id: "ld", name: "Ledger", kind: "service", order: 3000 };

const model = LegacyBoardSchema.parse({
	schemaVersion: LEGACY_BOARD_SCHEMA_VERSION,
	kind: "semantic-board",
	id: "bd",
	name: "payments",
	level: "system",
	version: 2,
	createdAt: "2026-09-23T00:00:00.000Z",
	updatedAt: "2026-09-23T00:00:00.000Z",
	current: "v1",
	variants: [
		{
			id: "v1",
			name: "Initial",
			lifecycle: "current",
			content: {
				nodes: [GATEWAY, INTAKE],
				edges: [{ id: "e1", from: "gw", to: "in", kind: "call", label: "read", order: 1000 }],
			},
		},
		{
			id: "v2",
			name: "This pull request",
			lifecycle: "draft",
			parent: "v1",
			content: {
				nodes: [GATEWAY, LEDGER],
				edges: [{ id: "e1", from: "gw", to: "ld", kind: "call", label: "write", order: 1000 }],
			},
		},
	],
});

const beat = WalkthroughBeatSchema.parse({
	id: "b1",
	heading: "One writer",
	body: "Only the ledger writes.",
	subjects: ["ld", "e1", "gw"],
});

test("a step names what it highlights, and on a draft how each changed", () => {
	const [current, draft] = model.variants;
	expect(narratedSubjects(model, draft!, beat)).toEqual([
		{ name: "Ledger", standing: "added", moved: [] },
		{
			name: 'Gateway → Ledger "write"',
			standing: "changed",
			// Each moved field names what the other side says and which side says it.
			moved: [
				expect.stringMatching(/^to .*Legacy intake.*Initial/),
				expect.stringMatching(/^label .*read.*Initial/),
			],
		},
		{ name: "Gateway", standing: "unchanged", moved: [] },
	]);
	// Branched from nothing: named, and nothing said to have changed.
	expect(narratedSubjects(model, current!, { ...beat, subjects: ["e1", "missing"] })).toEqual([
		{ name: 'Gateway → Legacy intake "read"', standing: null, moved: [] },
	]);
});

test("a walkthrough transition names the previous endpoint when the arriving stage removes it", () => {
	const initial = readArchitectureModel(resolve("tests/fixtures/current-format-vault"));
	if (!initial.success) throw new Error(initial.error);
	const oldEndpoint = "Shop#Worker";
	const newEndpoint = "Shop#Cluster";
	const worker = initial.modules.find(({ id }) => id === oldEndpoint)!;
	const dispatch: (typeof initial.relationships)[number] = {
		id: "Shop#Dispatch",
		from: "Shop#Gateway",
		to: oldEndpoint,
		kind: "async",
		effect: "compute",
		emphasis: "normal",
		order: 1000,
	};
	const draft = { id: "ClusterStage", name: "Cluster stage", lifecycle: "draft" as const };
	const steps = [
		{ id: "Shop#Before", title: "Worker traffic", narrative: "The worker takes requests." },
		{
			id: "Shop#After",
			title: "Cluster traffic",
			narrative: "Traffic moves to the cluster.",
			target: { state: draft.id },
		},
	];
	const change = canonicalNarrationChange(
		{
			...initial,
			relationships: [dispatch],
			playback: {
				walkthrough: {
					schemaVersion: 1,
					id: "Shop#Rollout",
					file: "rollout.walkthrough.json",
					name: "Rollout",
					target: { state: "current" },
					beats: steps.map((step) => ({
						...step,
						reading: {
							grammar: "architecture",
							selection: [dispatch.id],
							focus: [],
							filters: { relationships: [], groups: [] },
						},
					})),
				},
				sourceRevision: initial.revision,
				revision: initial.revision,
				targets: [
					{
						...initial,
						selectedState: draft,
						modules: initial.modules.map((module) =>
							module === worker ? { ...worker, id: newEndpoint, name: "Cluster" } : module,
						),
						relationships: [{ ...dispatch, to: newEndpoint }],
					},
				],
				beats: [
					{ id: steps[0]!.id, target: 0, status: "ready", diagnostics: [] },
					{
						id: steps[1]!.id,
						target: 1,
						status: "ready",
						diagnostics: [],
						comparison: {
							reason: "explicit",
							against: initial.selectedState,
							revision: initial.revision,
							interfaceChanges: { changed: [], unchanged: [] },
							interfaceMeasures: { containers: [], states: [] },
							subjects: [
								{
									id: dispatch.id,
									subjectKind: "relationship",
									kind: "changed",
									fields: [{ field: "to", before: oldEndpoint, after: newEndpoint }],
								},
							],
						},
					},
				],
			},
		},
		1,
	);
	expect(change).toMatchObject({
		kind: "stepped",
		subjects: [
			{
				name: "Gateway → Cluster",
				standing: "changed",
				moved: [expect.stringMatching(/^to is Worker on /)],
			},
		],
	});
});
