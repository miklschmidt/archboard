import type { ArchitectureModel } from "#shared/canonical-contracts/schemas/model.ts";
import { SelectedStateSchema } from "#shared/schemas/model-proposals.ts";
import {
	archiveRecords,
	type ArchiveContext,
} from "#runtime/canonical/archive/store/model-archive.ts";
import { type CheckpointRecordSchema } from "#runtime/canonical/archive/store/model-archive-record.ts";
import { retainedRoots } from "#runtime/canonical/history/store/model-publication.ts";

type Record = ReturnType<typeof CheckpointRecordSchema.parse>;
type States = NonNullable<ArchitectureModel["states"]>;

/**
 * Read the explicit completed state from one lifecycle event.
 * @param record The retained checkpoint metadata.
 * @param id Its exact checkpoint identity.
 * @returns The completed state, when this is a lifecycle event.
 */
function completedStates(record: Record, id: string): States {
	if (record.lifecycle === undefined || record.selection == null) return [];
	return [
		{
			...record.selection,
			lifecycle: record.lifecycle.type === "shelve" ? "shelved" : "historical",
			checkpoint: id,
		},
	];
}

/**
 * Read a displaced current state from an explicit adoption.
 * @param record The retained checkpoint metadata.
 * @returns The prior current state, when this adoption displaced one.
 */
function displacedStates(record: Record): States {
	if (record.lifecycle?.type !== "adopt") return [];
	const previous = record.lifecycle.previous;
	if (previous === null) return [];
	return [{ ...previous.state, lifecycle: "historical", checkpoint: previous.checkpoint }];
}

/**
 * Read only checkpoint records owned by the addressed vault and model.
 * @param context The addressed archive.
 * @param model The optional model identity guard.
 * @param roots Restrict the catalogue to these immutable histories.
 * @returns Their retained record identities and metadata.
 */
async function modelRecords(context: ArchiveContext, model?: string, roots?: string[]) {
	return (await archiveRecords(context, roots ?? (await retainedRoots(context)))).flatMap(
		({ id, record }) => {
			if (record.kind !== "checkpoint") return [];
			if (record.vault !== context.vault) return [];
			if (model !== undefined && record.model !== model) return [];
			return [{ id, record }];
		},
	);
}

/**
 * Derive completed states from explicit lifecycle records rather than archive order.
 * @param context The addressed archive.
 * @param model The optional model identity guard.
 * @returns Retained logical states and their exact checkpoints.
 */
async function retainedStates(context: ArchiveContext, model?: string) {
	return completedCatalogue(await modelRecords(context, model));
}

/**
 * Derive names and checkpoints from only the lifecycle events a capture can see.
 * @param records The addressed archive records.
 * @returns The completed states in that history.
 */
function completedCatalogue(records: Awaited<ReturnType<typeof modelRecords>>) {
	const completed = records.flatMap(({ id, record }) => completedStates(record, id));
	const previous = records.flatMap(({ record }) => displacedStates(record));
	const displaced = new Set(previous.map((state) => state.id));
	const corrections = records.flatMap(({ id, record }) =>
		record.correction === undefined || record.selection == null
			? []
			: [{ ...record.selection, checkpoint: id }],
	);
	const replaced = new Set(
		records.flatMap(({ record }) =>
			record.correction === undefined ? [] : [record.correction.previous],
		),
	);
	return [
		...new Map(
			[...completed.filter((state) => !displaced.has(state.id)), ...previous, ...corrections]
				.filter((state) => !replaced.has(state.checkpoint!))
				.map((state) => [JSON.stringify([state.id, state.checkpoint]), state]),
		).values(),
	].toSorted((a, b) => a.id.localeCompare(b.id) || a.checkpoint!.localeCompare(b.checkpoint!));
}

/**
 * Keep completed state and subject identities reserved through the existing mint.
 * @param context The addressed archive.
 * @param model The stable model identity.
 * @returns Derived reservations, never another identity authority or persisted ledger.
 */
async function retainedReservations(context: ArchiveContext, model: string) {
	const records = await modelRecords(context, model);
	return new Set(
		records.flatMap(({ record }) => {
			const lifecycle = record.lifecycle;
			if (record.correction !== undefined)
				return [
					record.state!.id,
					...record.correction.changes.map((change) => change.subject),
					...(record.correction.retiredIds ?? []),
				];
			if (lifecycle === undefined) return [];
			return [
				lifecycle.proposal.id,
				...lifecycle.proposal.changes.map((change) => change.subject),
				...(lifecycle.proposal.retiredIds ?? []),
				...(lifecycle.previous === null ? [] : [lifecycle.previous.state.id]),
			];
		}),
	);
}

/**
 * Combine authored designations with derived retained states without copying history into inputs.
 * @param model The complete addressed current reading.
 * @param retained The derived completed states.
 * @returns The complete state catalogue.
 */
function stateCatalogue(
	model: ArchitectureModel,
	retained: NonNullable<ArchitectureModel["states"]>,
) {
	const authored = [
		...(model.manifest.current === null
			? []
			: [{ ...model.manifest.current, lifecycle: "current" as const }]),
		...model.proposals.map((proposal) => SelectedStateSchema.strip().parse(proposal)),
	];
	const live = new Set(authored.map((state) => state.id));
	return [...authored, ...retained.filter((state) => !live.has(state.id))];
}

export { completedCatalogue, modelRecords, retainedStates, retainedReservations, stateCatalogue };
