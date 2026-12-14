import type { z } from "zod";
import type { StateSelectionSchema } from "#shared/schemas/model-proposals.ts";
import type {
	ArchitectureModel,
	ArchitectureModelRead,
	ModelDiagnostic,
} from "#shared/canonical-contracts/schemas/model.ts";
import { readCurrentModel, failure } from "#runtime/canonical/read/operations/model-read.ts";
import { readSelectedState, withComparison } from "#runtime/canonical/proposals/operations/read.ts";
import { readingDiagnostics } from "#runtime/canonical/read/operations/reading-readiness.ts";
import { historyResult } from "#runtime/canonical/history/retained-reading/operations/result.ts";
import { retainedWalkthroughTargets } from "#runtime/canonical/history/retained-reading/operations/walkthrough-targets.ts";

type Selection = z.infer<typeof StateSelectionSchema>;
type Walk = ArchitectureModel["walkthroughs"][number];
/**
 * Resolve identity before unique names.
 * @param model The captured catalogue.
 * @param selector The narrative selector.
 * @returns One narrative or a refusal.
 */
function walkthroughOf(model: ArchitectureModel, selector: string) {
	const exact = model.walkthroughs.find((walk) => walk.id === selector);
	if (exact) return exact;
	const matches = model.walkthroughs.filter(
		(walk) => walk.name === selector || walk.formerNames?.includes(selector),
	);
	return matches.length === 1
		? matches[0]!
		: failure(matches.length === 0 ? "WALKTHROUGH_NOT_FOUND" : "WALKTHROUGH_AMBIGUOUS", [
				{
					code: "WALKTHROUGH_UNAVAILABLE",
					file: "model.json",
					subjects: matches.map((walk) => walk.id),
					message: "The walkthrough selector does not identify one narrative.",
					recovery: "Run `model read` to list the walkthroughs, then select one by its id.",
				},
			]);
}
/**
 * Resolve each authored selector once. Single-target checkpoint playback retains its original
 * meaning: the explicitly opened checkpoint supplies the entire presentation.
 * @param vault The addressed vault.
 * @param source The narrative catalogue.
 * @param walk The selected narrative.
 * @param selection The source request.
 * @returns One result per beat, shared across repeated targets.
 */
async function beatReadings(
	vault: string,
	source: ArchitectureModel,
	walk: Walk,
	selection: Selection,
) {
	const targets = new Map<string, Promise<ArchitectureModelRead>>();
	const isCurrent = source.selectedState?.lifecycle === "current";
	const overrides = walk.beats.some((beat) => beat.target !== undefined);
	if (selection.checkpoint !== undefined && !overrides) return walk.beats.map(() => source);
	const retained =
		source.checkpoint && overrides ? await retainedWalkthroughTargets(vault, source) : undefined;
	/**
	 * Read a live target or one named in the immutable source catalogue.
	 * @param target The effective selector.
	 * @returns The selected architecture.
	 */
	const resolve = async (target: Walk["target"]) => {
		if ("state" in target && retained) return retained(target.state);
		const state = "checkpoint" in target ? target.checkpoint : target.state;
		if (state === "current" && isCurrent) return source;
		return readSelectedState(vault, undefined, undefined, { state, compare: false });
	};
	return Promise.all(
		walk.beats.map((beat) => {
			const target = beat.target ?? walk.target;
			const key = JSON.stringify(target);
			const reading =
				targets.get(key) ?? historyResult("ARCHITECTURE_UNAVAILABLE", () => resolve(target));
			targets.set(key, reading);
			return reading;
		}),
	);
}
/**
 * Refuse an asynchronous capture that spans different mutable inputs.
 * @param vault The explicit vault.
 * @param source The captured catalogue.
 * @returns A refusal or absence.
 */
function changedSource(vault: string, source: ArchitectureModel) {
	if (source.checkpoint !== undefined) return undefined;
	const latest = readCurrentModel(vault);
	if (!latest.success) return latest;
	if (latest.revision.digest !== source.revision.digest)
		return failure("MODEL_CHANGED", [
			{
				code: "MODEL_CHANGED",
				file: "model.json",
				message: "Inputs changed while playback resolved its target.",
				recovery: "Read the walkthrough again.",
			},
		]);
	return undefined;
}
/**
 * Attach readiness and compare transitions without copying an architecture into every beat.
 * @param source The captured catalogue.
 * @param target The first resolved target.
 * @param walk The selected narrative.
 * @param selection The source addressing and retained-playback requirement.
 * @param readings The captured target of each beat, when resolved individually.
 * @returns The complete playback or explicit refusal.
 */
function attachPlayback(
	source: ArchitectureModel,
	target: ArchitectureModel,
	walk: Walk,
	selection: Selection,
	readings: ArchitectureModel[] = walk.beats.map(() => target),
): ArchitectureModelRead {
	if (readings.some((model) => model.manifest.id !== source.manifest.id))
		return failure("TARGET_CHANGED", [
			{
				code: "TARGET_CHANGED",
				file: walk.file,
				message: "The retained target belongs to another model.",
				recovery: "Select a checkpoint from this model.",
			},
		]);
	if (selection.shared && readings.some((model) => model.checkpoint === undefined))
		return failure("CHECKPOINT_REQUIRED", [
			{
				code: "CHECKPOINT_REQUIRED",
				file: walk.file,
				message: "Shared or recorded playback requires an exact retained checkpoint.",
				recovery: "Retain the complete reading and reopen this walkthrough with its checkpoint.",
			},
		]);

	return {
		...target,
		playback: {
			walkthrough: walk,
			sourceRevision: source.revision,
			source: capturedSource(source, walk, selection),
			revision: target.revision,
			...(target.checkpoint === undefined ? {} : { checkpoint: target.checkpoint.id }),
			...playbackBeats(walk, readings, source),
		},
	};
}

/**
 * Validate one beat against the reading that resolves its target.
 * @param model The resolved reading or its refusal.
 * @param walk The authored narrative.
 * @param beat The beat being checked.
 * @returns Target or reading diagnostics for this beat.
 */
function beatDiagnostics(model: ArchitectureModelRead, walk: Walk, beat: Walk["beats"][number]) {
	if (!model.success) return model.diagnostics;
	const imported = importedBeatDiagnostics(model, beat.id);
	const reading = readingDiagnostics(model, beat.reading, walk.file, beat.id, "WALKTHROUGH");
	return [
		...imported,
		...reading.filter((entry) => !imported.some(({ code }) => code === entry.code)),
	];
}

/**
 * Index the first encounter of each target and compare only at stage boundaries.
 * @param walk The authored steps.
 * @param readings One resolved reading per beat.
 * @param source The narrative whose state the recording receipt identifies.
 * @returns Shared target readings and readiness in narrative order.
 */
function playbackBeats(walk: Walk, readings: ArchitectureModel[], source: ArchitectureModel) {
	const keys = readings.map((model) => model.checkpoint?.id ?? model.selectedState?.id);
	const indices = new Map<string | undefined, number>();
	const distinct: ArchitectureModel[] = [];
	for (const [index, key] of keys.entries()) {
		if (indices.has(key)) continue;
		indices.set(key, distinct.length);
		distinct.push(readings[index]!);
	}
	const multiple = walk.beats.some((beat) => beat.target !== undefined);
	const beats = walk.beats.map((beat, index) => {
		const current = readings[index]!;
		const previous = readings[index - 1];
		const key = keys[index];
		const compare = previous && keys[index - 1] !== key;
		const diagnostics = beatDiagnostics(current, walk, beat);
		return {
			id: beat.id,
			...(multiple ? { target: indices.get(key), checkpoint: current.checkpoint?.id } : {}),
			...(compare
				? { comparison: withComparison({ ...current }, "explicit", previous, []).comparison }
				: {}),
			status: diagnostics.length === 0 ? ("ready" as const) : ("unavailable" as const),
			diagnostics,
		};
	});
	return multiple
		? { beats, targets: distinct.slice(1), sourceState: source.selectedState?.id ?? null }
		: { beats };
}
/**
 * Keep the narrative address distinct from a target that can predate its definition.
 * @param model The narrative source.
 * @param walk The resolved narrative identity.
 * @param selection The deliberate source request.
 * @returns Addressing metadata for an exact subsequent capture.
 */
function capturedSource(model: ArchitectureModel, walk: Walk, selection: Selection) {
	return {
		walkthrough: walk.id,
		preview: selection.preview,
		state: selection.state === undefined ? undefined : playbackSourceState(model, selection.state),
		checkpoint: selection.checkpoint,
		shared: selection.shared,
	};
}
/**
 * Preserve original coverage separately from its local legacy state ID.
 * @param model The captured narrative source.
 * @param fallback The deliberate state selector.
 * @returns Its exact source address.
 */
function playbackSourceState(model: ArchitectureModel, fallback: string) {
	return model.migrationPreview?.selected?.legacy ?? model.selectedState?.id ?? fallback;
}
/**
 * Resolve one narrative against the captured input set.
 * @param vault The explicit vault.
 * @param source The captured catalogue.
 * @param selector The requested narrative.
 * @param selection The playback request.
 * @returns The pinned playback or explicit refusal.
 */
async function resolvePlayback(
	vault: string,
	source: ArchitectureModel,
	selector: string,
	selection: Selection,
): Promise<ArchitectureModelRead> {
	const walk = walkthroughOf(source, selector);
	if ("success" in walk) return walk;
	const results = await beatReadings(vault, source, walk, selection);
	const refusal = results.find((result) => !result.success);
	if (refusal) {
		if (!walk.beats.some((beat) => beat.target !== undefined)) return refusal;
		return {
			...refusal,
			diagnostics: walk.beats.flatMap((beat, index) =>
				beatDiagnostics(results[index]!, walk, beat).map((item) => ({
					...item,
					path: beat.id,
				})),
			),
		};
	}
	const readings = results.filter((result) => result.success);
	return (
		changedSource(vault, source) ?? attachPlayback(source, readings[0]!, walk, selection, readings)
	);
}
/**
 * Prepare an ordinary state selection before narrative resolution.
 * @param selection The complete playback request.
 * @returns The state selector without implicit comparison during playback.
 */
function sourceSelection(selection: Selection): Selection {
	return {
		...selection,
		state: selection.checkpoint ?? selection.state,
		compare: selection.walkthrough === undefined ? selection.compare : false,
	};
}
/**
 * Extend the existing reader with narrative playback.
 * @param vault The addressed vault.
 * @param module The optional module selector.
 * @param flow The optional flow selector.
 * @param selection The state and playback request.
 * @returns One complete reading or actionable refusal.
 */
async function readPlayback(
	vault: string,
	module: string | undefined,
	flow: string | undefined,
	selection: Selection,
): Promise<ArchitectureModelRead> {
	return historyResult("ARCHITECTURE_UNAVAILABLE", async () => {
		if (selection.checkpoint !== undefined && selection.state !== undefined)
			return failure("CHECKPOINT_INVALID", [
				{
					code: "CHECKPOINT_INVALID",
					file: "model.json",
					message: "State and checkpoint select different readings.",
					recovery: "Select one state or one checkpoint.",
				},
			]);
		const source = await readSelectedState(vault, module, flow, sourceSelection(selection));
		if (!source.success || selection.walkthrough === undefined) return source;
		return resolvePlayback(vault, source, selection.walkthrough, selection);
	});
}
export { readPlayback, walkthroughOf, attachPlayback };

/**
 * Read preserved unavailable intent from its migration owner.
 * @param model The captured target.
 * @param id The stable beat identity.
 * @returns Its original conversion diagnostics.
 */
function importedBeatDiagnostics(model: ArchitectureModel, id: string): ModelDiagnostic[] {
	return (
		(model.migrationPreview ?? model.migration)?.readingDiagnostics?.find(
			(entry) => entry.id === id,
		)?.diagnostics ?? []
	);
}
