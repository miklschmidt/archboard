import {
	GitObjectIdSchema,
	type ArchitectureCheckpoint,
	type ArchitectureCheckpointRequest,
	type ArchitectureModel,
} from "#shared/canonical-contracts/schemas/model.ts";
import {
	ArchiveError,
	archiveContext,
	readRecord,
	type ArchiveContext,
} from "#runtime/canonical/archive/store/model-archive.ts";
import { decodeModel } from "#runtime/canonical/read/operations/model-read.ts";
import {
	resolveState,
	requireModel,
	stateMetadata,
} from "#runtime/canonical/proposals/operations/read.ts";
import { exactReading } from "#runtime/canonical/history/retained-reading/operations/read.ts";
import {
	retainedStates,
	stateCatalogue,
} from "#runtime/canonical/history/retained-reading/operations/states.ts";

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
 * A staged narrative needs the states its beats actually use, including the default.
 * @param model The narrative source.
 * @returns Each distinct state selector in authored order.
 */
function stageSelectors(model: ArchitectureModel) {
	return new Set(
		model.walkthroughs.flatMap((walk) => {
			if (!walk.beats.some((beat) => beat.target !== undefined)) return [];
			return walk.beats.flatMap((beat) => {
				const target = beat.target ?? walk.target;
				return "state" in target ? [target.state] : [];
			});
		}),
	);
}

type CapturedInputs = {
	inputs: Map<string, Buffer>;
	revision: ArchitectureModel["revision"];
	lifecycle?: ArchitectureCheckpoint["lifecycle"];
};
type Capture = Pick<ArchitectureCheckpointRequest, "operationId" | "writer" | "doing">;

/**
 * Save each stage from the final catalogue. Editing Current can rebase all its drafts,
 * so their earlier edit receipts do not necessarily describe the stages being saved.
 * @param vault The addressed vault.
 * @param source The selected narrative source.
 * @param captured The final inputs after reconciliation.
 * @param request The writer's intent.
 * @param dependencies Explicit checkpoint targets already validated by the caller.
 * @returns Exact pins, with null for the enclosing checkpoint itself.
 */
async function captureWalkthroughPins(
	vault: string,
	source: ArchitectureModel,
	captured: CapturedInputs,
	request: Capture,
	dependencies: string[] = [],
) {
	const selectors = stageSelectors(source);
	const walkthroughPins = selectors.size
		? await pinStages(vault, source, captured, request, selectors)
		: [];
	const narrativeDependencies = [
		...new Set([...dependencies, ...walkthroughPins.flatMap((pin) => pin.checkpoint ?? [])]),
	];
	return {
		...(walkthroughPins.length ? { walkthroughPins } : {}),
		...(narrativeDependencies.length ? { narrativeDependencies } : {}),
	};
}

/**
 * Sign only one reading per state, including when a name and ID select the same state.
 * @param vault The addressed vault.
 * @param source The narrative source.
 * @param captured The reconciled inputs.
 * @param request The writer's intent.
 * @param selectors All states used by staged walks.
 * @returns One pin per selector.
 */
async function pinStages(
	vault: string,
	source: ArchitectureModel,
	captured: CapturedInputs,
	request: Capture,
	selectors: Set<string>,
) {
	const context = await archiveContext(vault);
	const catalogue = await stageCatalogue(context, captured, source);
	const pins = new Map<string | undefined, string | null>([[source.selectedState?.id, null]]);
	const result = [];
	for (const selector of selectors) {
		// oxlint-disable-next-line no-await-in-loop -- aliases share one signed checkpoint
		const stage = await stageReading(context, catalogue, selector, source);
		if (!stage?.selectedState) continue;
		const id = stage.selectedState.id;
		let checkpoint = pins.get(id);
		if (checkpoint === undefined) {
			// oxlint-disable-next-line no-await-in-loop -- sign each selected state once
			checkpoint = await stageCheckpoint(vault, stage, request);
			pins.set(id, checkpoint);
		}
		result.push({ selector, checkpoint });
	}
	return result;
}

/**
 * Recognize the shelved state whose checkpoint is being signed.
 * @param context The archive owner.
 * @param catalogue The reconciled input set.
 * @param selector One authored state.
 * @param selected The enclosing checkpoint's selected state.
 * @returns Whether the selector resolves to the newly shelved stage.
 */
async function selectsNewShelf(
	context: ArchiveContext,
	catalogue: ArchitectureModel,
	selector: string,
	selected: ArchitectureModel["selectedState"],
) {
	if (
		selected?.lifecycle !== "shelved" ||
		selector === "current" ||
		GitObjectIdSchema.safeParse(selector).success
	)
		return false;
	const state = await stateMetadata(context, catalogue, selector);
	return state.id === selected.id && state.checkpoint === undefined;
}

/**
 * Include the state entering history in this operation before its record is published.
 * @param context The archive owner.
 * @param captured The reconciled inputs and any pending lifecycle event.
 * @param source The selected narrative source.
 * @returns The state catalogue as of the enclosing checkpoint.
 */
async function stageCatalogue(
	context: ArchiveContext,
	captured: CapturedInputs,
	source: ArchitectureModel,
) {
	const catalogue = requireModel(decodeModel({ ...captured, diagnostics: [] }));
	const previous = captured.lifecycle?.previous;
	const completed =
		captured.lifecycle?.type === "shelve"
			? source.selectedState
			: previous && {
					...previous.state,
					lifecycle: "historical" as const,
					checkpoint: previous.checkpoint,
				};
	if (completed == null) return catalogue;
	const retained = await retainedStates(context, catalogue.manifest.id);
	return {
		...catalogue,
		states: stateCatalogue(catalogue, [
			completed,
			...retained.filter((state) => state.id !== completed.id),
		]),
	};
}

/**
 * A narrative can be authored before its proposal. Leave unresolved stages to the beat check.
 * @param context The archive owner.
 * @param catalogue The reconciled input set.
 * @param selector One authored state.
 * @param source The selected narrative source.
 * @returns An available target or no pin.
 */
async function stageReading(
	context: ArchiveContext,
	catalogue: ArchitectureModel,
	selector: string,
	source: ArchitectureModel,
) {
	try {
		if (await selectsNewShelf(context, catalogue, selector, source.selectedState)) return source;
		const result = await resolveState(context, catalogue, selector);
		return result.success ? result : undefined;
	} catch (error) {
		if (
			error instanceof ArchiveError &&
			["STATE_NOT_FOUND", "STATE_AMBIGUOUS"].includes(error.code)
		)
			return undefined;
		throw error;
	}
}

/**
 * Reuse exact history or sign the same complete reading used for proposal baselines.
 * @param vault The addressed vault.
 * @param stage The resolved target.
 * @param request The enclosing operation.
 * @returns Its retained identity.
 */
async function stageCheckpoint(vault: string, stage: ArchitectureModel, request: Capture) {
	if (stage.checkpoint) return stage.checkpoint.id;
	const { retainBaseline } = await import("#runtime/canonical/proposals/operations/candidate.ts");
	return retainBaseline(
		vault,
		{
			writer: request.writer,
			doing: request.doing,
			operationId: `${request.operationId}:stage:${stage.selectedState!.id}`,
			expectedRevision: stage.revision,
		},
		stage,
		stage.selectedState!,
	);
}

/**
 * Resolve a state only through the pins signed with this narrative.
 * @param vault The addressed vault.
 * @param source The exact narrative source.
 * @returns The resolver shared across this presentation.
 */
async function retainedWalkthroughTargets(vault: string, source: ArchitectureModel) {
	const context = await archiveContext(vault);
	const record = await readRecord(context, source.checkpoint!.id);
	const pins = record.kind === "checkpoint" ? record.walkthroughPins : undefined;
	return async (selector: string) => {
		const pin = pins?.find((entry) => entry.selector === selector);
		if (!pin)
			throw new ArchiveError(
				"CHECKPOINT_REQUIRED",
				`The narrative has no retained target for ${selector}. Retain it again with that stage available.`,
			);
		return pin.checkpoint === null ? source : exactReading(context, pin.checkpoint);
	};
}
export { captureWalkthroughPins, retainedWalkthroughTargets };
