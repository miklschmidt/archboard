import type { ArchitectureModel } from "#shared/canonical-contracts/schemas/model.ts";
import {
	ArchiveError,
	archiveContext,
	type ArchiveContext,
} from "#runtime/canonical/archive/store/model-archive.ts";
import {
	completedCatalogue,
	modelRecords,
	stateCatalogue,
} from "#runtime/canonical/history/retained-reading/operations/states.ts";
import { stateMetadata } from "#runtime/canonical/proposals/operations/read.ts";
import { exactReading } from "#runtime/canonical/history/retained-reading/operations/read.ts";

/**
 * Every authored checkpoint must survive export and retention, including overrides.
 * @param model The captured catalogue.
 * @returns The exact dependencies of its narratives.
 */
function walkthroughCheckpoints(model: ArchitectureModel) {
	return model.walkthroughs.flatMap((walk) =>
		[walk.target, ...walk.beats.map((beat) => beat.target)].flatMap((target) =>
			target && "checkpoint" in target ? [target.checkpoint] : [],
		),
	);
}

/**
 * Resolve exact targets before retaining their dependency closure.
 * @param context The archive owner.
 * @param model The complete candidate.
 * @returns Required retained targets.
 */
async function walkthroughDependencies(
	context: ArchiveContext,
	model: ArchitectureModel,
): Promise<string[]> {
	const dependencies = [
		...new Set([
			...(model.migration === undefined ? [] : [model.migration.checkpoint]),
			...walkthroughCheckpoints(model),
		]),
	];
	await Promise.all(
		dependencies.map(async (checkpoint) => {
			const target = await exactReading(context, checkpoint, undefined, undefined, false);
			if (!target.success)
				throw new ArchiveError(target.code, target.diagnostics[0]!.message, checkpoint);
			if (target.manifest.id !== model.manifest.id)
				throw new ArchiveError(
					"CHECKPOINT_INVALID",
					"The walkthrough target belongs to another model.",
					checkpoint,
				);
		}),
	);
	return dependencies;
}
export { walkthroughDependencies, walkthroughCheckpoints };

/**
 * A draft is its retained patch and immutable baseline. Current is the rest of the inputs.
 * A later edit to another draft does not change either reading.
 * @param model The narrative source.
 * @param state The resolved state identity.
 * @returns A predicate for a checkpoint of exactly those inputs.
 */
function sameInputs(model: ArchitectureModel, state: string) {
	const proposal = model.proposals.find((p) => p.id === state);
	/**
	 * Which authored files determine the target.
	 * @param path The vault-relative path.
	 * @returns Whether this input belongs to the target.
	 */
	const relevant = (path: string) =>
		proposal === undefined
			? !path.endsWith(".proposal.json")
			: path === proposal.file || path === ".archboard/config.yaml";
	/**
	 * Compare only files owned by the selected reading.
	 * @param revision A complete catalogue revision.
	 * @returns The selected fingerprints.
	 */
	const files = (revision: ArchitectureModel["revision"]) =>
		JSON.stringify(revision.files.filter((file) => relevant(file.path)));
	const expected = files(model.revision);
	return (revision: ArchitectureModel["revision"]) => files(revision) === expected;
}

/**
 * Pin state names within the narrative checkpoint's own ancestry, independent of later edits.
 * @param vault The addressed vault.
 * @param source The exact narrative source.
 * @returns A resolver sharing one immutable catalogue across all beats.
 */
async function retainedWalkthroughTargets(vault: string, source: ArchitectureModel) {
	const context = await archiveContext(vault);
	const records = await modelRecords(context, source.manifest.id, [source.checkpoint!.id]);
	const catalogue = { ...source, states: stateCatalogue(source, completedCatalogue(records)) };
	const current = source.manifest.current?.id;
	const selectedId = source.selectedState?.id;
	return async (selector: string) => {
		const state = selector === "current" ? current : selector;
		if (state === undefined)
			throw new ArchiveError("STATE_NOT_FOUND", "This walkthrough requires a Current state.");
		const selected = await stateMetadata(context, catalogue, state);
		if (selected.id === selectedId) return source;
		if (selected.checkpoint !== undefined) return exactReading(context, selected.checkpoint);
		const matches = sameInputs(source, selected.id);
		const pin = records.find(
			({ record }) => record.selection?.id === selected.id && matches(record.revision),
		);
		if (!pin)
			throw new ArchiveError(
				"CHECKPOINT_REQUIRED",
				`Retain the target of ${selected.name} or name its exact checkpoint on the beat.`,
			);
		return exactReading(context, pin.id);
	};
}
export { retainedWalkthroughTargets };
