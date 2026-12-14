import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	readArchitectureModel,
	readArchitectureCheckpoint,
	listArchitectureCheckpoints,
} from "@archboard/model/store-read";
import { editArchitectureModule, retainArchitectureCheckpoint } from "@archboard/model/store-write";
import { fixture, disposeFixtures } from "#tests/runtime/canonical/edit/operations/fixture.ts";
import {
	request,
	proposal,
	selected,
} from "#tests/runtime/canonical/proposals/operations/fixture.ts";

afterEach(disposeFixtures);

test.each(["adopt", "shelve"] as const)(
	"staged walkthroughs reopen the state completed by %s and its preceding Current",
	async (type) => {
		const { vault } = fixture();
		const created = await proposal(vault, "Queued routing");
		const walkthrough = await editArchitectureModule(vault, {
			...(await request(vault)),
			changes: [
				{
					type: "add-walkthrough",
					walkthrough: {
						name: "Rollout",
						target: { state: "Current" },
						beats: [
							{
								title: "Built",
								narrative: "The original route.",
								reading: { grammar: "architecture" },
							},
							{
								title: "Queued",
								narrative: "The queued route.",
								target: { state: "Queued routing" },
								reading: { grammar: "architecture" },
							},
						],
					},
				},
			],
		});
		if (!walkthrough.success) throw new Error(JSON.stringify(walkthrough));
		const completed = await editArchitectureModule(vault, {
			...(await request(vault, created.target.state)),
			proposal: { type, reason: "Record the decision on the queued route." },
			changes: [],
		});
		if (!completed.success) throw new Error(JSON.stringify(completed));
		const playback = await readArchitectureModel(vault, undefined, undefined, {
			checkpoint: completed.checkpoint.id,
			walkthrough: "Rollout",
			shared: true,
		});
		expect(playback).toMatchObject({
			success: true,
			selectedState: { id: "Current" },
			playback: {
				targets: [{ selectedState: { id: created.target.state } }],
				beats: [{ status: "ready" }, { status: "ready", checkpoint: completed.checkpoint.id }],
			},
		});
	},
);

test("shelving pins a walkthrough stage that follows the shelved proposal", async () => {
	const { vault } = fixture();
	const walkthrough = await editArchitectureModule(vault, {
		...(await request(vault)),
		changes: [
			{
				type: "add-walkthrough",
				walkthrough: {
					name: "Rollout",
					target: { state: "Queued routing" },
					beats: [
						{
							title: "Queue",
							narrative: "Queue requests before dispatch.",
							reading: { grammar: "architecture" },
						},
						{
							title: "Retry",
							narrative: "Retry requests from the queue.",
							target: { state: "Retry routing" },
							reading: { grammar: "architecture" },
						},
					],
				},
			},
		],
	});
	if (!walkthrough.success) throw new Error(JSON.stringify(walkthrough));
	const queued = await proposal(vault, "Queued routing");
	const retry = await proposal(vault, "Retry routing", queued.target.state!);
	const shelved = await editArchitectureModule(vault, {
		...(await request(vault, queued.target.state)),
		proposal: { type: "shelve", reason: "Park the queue design." },
		changes: [],
	});
	if (!shelved.success) throw new Error(JSON.stringify(shelved));
	expect(
		await readArchitectureModel(vault, undefined, undefined, {
			checkpoint: shelved.checkpoint.id,
			walkthrough: "Rollout",
			shared: true,
		}),
	).toMatchObject({
		success: true,
		selectedState: { id: queued.target.state, lifecycle: "shelved" },
		playback: {
			targets: [{ selectedState: { id: retry.target.state } }],
			beats: [{ status: "ready", checkpoint: shelved.checkpoint.id }, { status: "ready" }],
		},
	});
});

test("adoption installs the settled complete draft and retains both lasting states with one lifecycle event", async () => {
	const { vault } = fixture();
	const created = await proposal(vault, "Queued routing", "Current", [
		{
			type: "edit-module",
			subject: "Shop#Gateway",
			set: { description: "Queues accepted requests." },
		},
	]);
	const draft = await selected(vault, created.target.state!);
	const file = draft.proposals.find((entry) => entry.id === created.target.state)!.file;
	const input = {
		...(await request(vault, created.target.state!)),
		proposal: { type: "adopt" as const, reason: "The queue is implemented." },
		changes: [],
	};
	const adopted = await editArchitectureModule(vault, input);
	expect(adopted).toMatchObject({
		success: true,
		selectedState: { id: created.target.state, lifecycle: "current", previousCurrent: "Current" },
	});
	if (!adopted.success) throw new Error(JSON.stringify(adopted));
	expect(existsSync(join(vault, file))).toBe(false);
	const current = readArchitectureModel(vault);
	if (!current.success) throw new Error(JSON.stringify(current));
	expect(current.manifest.current?.id).toBe(created.target.state!);
	expect(current.proposals).toEqual([]);
	expect(current.modules.find((module) => module.id === "Shop#Gateway")?.description).toBe(
		"Queues accepted requests.",
	);
	const previous = await selected(vault, "Current");
	expect(previous.selectedState).toMatchObject({ id: "Current", lifecycle: "historical" });
	expect(previous.modules.find((module) => module.id === "Shop#Gateway")?.description).not.toBe(
		"Queues accepted requests.",
	);
	const exact = await readArchitectureCheckpoint(vault, adopted.checkpoint.id);
	expect(exact).toMatchObject({
		success: true,
		selectedState: { id: created.target.state, lifecycle: "historical" },
	});
	const original = await readArchitectureCheckpoint(vault, created.checkpoint.id);
	expect(original).toMatchObject({
		success: true,
		selectedState: { id: created.target.state, lifecycle: "draft" },
	});
	const bytes = readFileSync(join(vault, "model.json"));
	expect(await editArchitectureModule(vault, input)).toEqual(adopted);
	expect(readFileSync(join(vault, "model.json"))).toEqual(bytes);
	const retained = await retainArchitectureCheckpoint(vault, {
		target: "current",
		operationId: "retain-adopted-current",
		writer: "agent",
		doing: "retain implemented architecture",
		expectedRevision: current.revision.digest,
		dependencies: [],
	});
	expect(retained).toMatchObject({ success: true });
	if (!retained.success) throw new Error(JSON.stringify(retained));
	expect(
		await readArchitectureCheckpoint(vault, retained.checkpoint.id, undefined, undefined, {
			compare: false,
		}),
	).toMatchObject({
		success: true,
		selectedState: {
			id: created.target.state,
			lifecycle: "historical",
			adoptedAt: adopted.selectedState!.adoptedAt,
			reason: "The queue is implemented.",
		},
	});
	const history = await listArchitectureCheckpoints(vault);
	if (!history.success) throw new Error(JSON.stringify(history));
	expect(
		history.checkpoints.filter((checkpoint) => checkpoint.lifecycle?.type === "adopt"),
	).toHaveLength(1);
	rmSync(join(vault, "model.json"));
	expect(
		await readArchitectureModel(vault, undefined, undefined, { state: "Current", compare: false }),
	).toMatchObject({ success: true, selectedState: { id: "Current", lifecycle: "historical" } });
	expect(await editArchitectureModule(vault, input)).toEqual(adopted);
}, 15_000);

test("a planning root receives its first current designation without an invented prior state", async () => {
	const { vault } = fixture();
	const initial = readArchitectureModel(vault);
	if (!initial.success) throw new Error(JSON.stringify(initial));
	for (const module of initial.modules) rmSync(join(vault, module.file));
	writeFileSync(join(vault, "model.json"), JSON.stringify({ ...initial.manifest, current: null }));
	const created = await editArchitectureModule(vault, {
		...(await request(vault, null)),
		proposal: { type: "create", name: "First design" },
		changes: [{ type: "add-module", module: { name: "First service", kind: "service", order: 0 } }],
	});
	if (!created.success) throw new Error(JSON.stringify(created));
	const adopted = await editArchitectureModule(vault, {
		...(await request(vault, created.target.state)),
		proposal: { type: "adopt", reason: "The first service is implemented." },
		changes: [],
	});
	expect(adopted).toMatchObject({
		success: true,
		selectedState: { id: created.target.state, lifecycle: "current", previousCurrent: null },
		checkpoint: { lifecycle: { previous: null } },
	});
	const current = await readArchitectureModel(vault, undefined, undefined, {});
	if (!current.success) throw new Error(JSON.stringify(current));
	expect(current.modules.map((module) => module.name)).toEqual(["First service"]);
	expect(current.states?.filter((state) => state.lifecycle === "historical")).toEqual([]);
}, 15_000);

test("a completed state still compares with Current after another state replaces it", async () => {
	const { vault } = fixture();
	const adopt = async (name: string, predecessor: string) => {
		const created = await proposal(vault, name, predecessor);
		const adopted = await editArchitectureModule(vault, {
			...(await request(vault, created.target.state!)),
			proposal: { type: "adopt", reason: "The implementation shipped." },
			changes: [],
		});
		if (!adopted.success) throw new Error(JSON.stringify(adopted));
		return created.target.state!;
	};
	const first = await adopt("First implementation", "Current");
	const current = await adopt("Next implementation", first);
	expect(await readArchitectureModel(vault, undefined, undefined, { state: first })).toMatchObject({
		success: true,
		selectedState: { id: first, lifecycle: "historical" },
		comparison: { reason: "current", against: { id: current } },
	});
});

test("shelving retains the final compact patch and metadata without changing current inputs", async () => {
	const { vault } = fixture();
	const created = await proposal(vault, "Alternate routing", "Current", [
		{
			type: "edit-module",
			subject: "Shop#Gateway",
			set: { description: "Uses the alternate route." },
		},
	]);
	const renamed = await editArchitectureModule(vault, {
		...(await request(vault, created.target.state!)),
		proposal: {
			type: "edit",
			set: {
				name: "Parked routing",
				summary: "Keep this alternative.",
				documents: [{ repo: "github.com/acme/shop", path: "design.md" }],
			},
		},
		changes: [],
	});
	if (!renamed.success) throw new Error(JSON.stringify(renamed));
	const draft = await selected(vault, created.target.state!);
	const final = draft.proposals.find((entry) => entry.id === created.target.state)!;
	const manifest = readFileSync(join(vault, "model.json"));
	const gateway = readFileSync(join(vault, "gateway.module.json"));
	const shelved = await editArchitectureModule(vault, {
		...(await request(vault, created.target.state!)),
		proposal: { type: "shelve", reason: "The team chose another route." },
		changes: [],
	});
	expect(shelved).toMatchObject({
		success: true,
		selectedState: {
			lifecycle: "shelved",
			name: "Parked routing",
			formerNames: ["Alternate routing"],
			reason: "The team chose another route.",
		},
	});
	if (!shelved.success) throw new Error(JSON.stringify(shelved));
	expect(readFileSync(join(vault, "model.json"))).toEqual(manifest);
	expect(readFileSync(join(vault, "gateway.module.json"))).toEqual(gateway);
	expect(existsSync(join(vault, final.file))).toBe(false);
	const reopened = await selected(vault, "Alternate routing");
	expect(reopened.selectedState).toMatchObject({
		id: created.target.state,
		lifecycle: "shelved",
		shelvedAt: shelved.checkpoint.lifecycle?.at,
	});
	expect(reopened.modules.find((module) => module.id === "Shop#Gateway")?.description).toBe(
		"Uses the alternate route.",
	);
	expect(shelved.checkpoint.lifecycle?.proposal).toMatchObject({
		changes: final.changes,
		baseline: final.baseline,
		documents: final.documents,
		predecessor: "Current",
	});
	const exact = await readArchitectureCheckpoint(vault, shelved.checkpoint.id);
	expect(exact).toMatchObject({ success: true, selectedState: { lifecycle: "shelved" } });
	if (!exact.success) throw new Error(JSON.stringify(exact));
	expect(exact.modules).toEqual(reopened.modules);
}, 15_000);
