import { modelBoundaryFailure } from "#runtime/canonical/installation/store/model-state.ts";
import {
	captureWalkthroughPins,
	walkthroughDependencies,
} from "#runtime/canonical/history/retained-reading/operations/walkthrough-targets.ts";
import { createHash } from "node:crypto";
import { StateMetadataSchema } from "#shared/schemas/model-definitions.ts";
import {
	ArchitectureCheckpointRequestSchema,
	type ArchitectureCheckpointRequest,
	type ArchitectureCheckpointRetain,
	type ArchitectureModel,
} from "#shared/canonical-contracts/schemas/model.ts";
import { readModelFiles } from "#runtime/store/model-files.ts";
import { readArchitectureModel } from "#runtime/canonical/read/operations/model-read.ts";
import {
	ArchiveError,
	archiveContext,
	archiveTip,
	retainOperation,
	assertArchiveWritable,
	appendCheckpoint,
	archiveCommit,
	tree,
	readRecord,
	captureSource,
	settledValues,
	type ArchiveContext,
} from "#runtime/canonical/archive/store/model-archive.ts";
import {
	CheckpointRecordSchema,
	RECORD_FORMAT,
} from "#runtime/canonical/archive/store/model-archive-record.ts";
import { readArchitectureCheckpoint } from "#runtime/canonical/history/retained-reading/operations/read.ts";
import {
	historyResult,
	checkpointMetadata,
} from "#runtime/canonical/history/retained-reading/operations/result.ts";
import { checkpointPublication } from "#runtime/canonical/history/store/model-publication.ts";
import { captureReferencePins } from "#runtime/canonical/history/operations/reference-pins.ts";

/**
 * Prepare an immutable checkpoint from exactly the revision the caller read.
 * @param context The caller's checkout.
 * @param vault The explicitly addressed vault.
 * @param current The coherent current reading.
 * @param request The retention intent and its dependency identities.
 * @returns The prepared commit identity, before any archive ref update.
 */
async function prepareCheckpoint(
	context: ArchiveContext,
	vault: string,
	current: ArchitectureModel,
	request: ArchitectureCheckpointRequest,
): Promise<string> {
	if (current.manifest.current === null)
		throw new ArchiveError(
			"CHECKPOINT_REQUIRED",
			"There is no current architectural state to retain.",
		);
	const captured = readModelFiles(vault);
	if (captured.diagnostics.length > 0 || captured.revision.digest !== request.expectedRevision)
		throw new ArchiveError("STALE_REVISION", "Inputs changed before retention.");
	const tip = await archiveTip(context);
	const pins = await captureWalkthroughPins(
		vault,
		current,
		captured,
		request,
		await walkthroughDependencies(context, current),
	);
	const references = await captureReferencePins(vault, current, request);
	const record = CheckpointRecordSchema.parse({
		schemaVersion: RECORD_FORMAT,
		kind: "checkpoint",
		vault: context.vault,
		model: current.manifest.id,
		state: StateMetadataSchema.strip().parse(current.manifest.current),
		selection: current.selectedState,
		revision: captured.revision,
		createdAt: new Date().toISOString(),
		request,
		...pins,
		sources: await captureSource(context, current, vault),
		...references,
	});
	const inputs = new Map([...captured.inputs].map(([file, bytes]) => [`inputs/${file}`, bytes]));
	inputs.set("record.json", Buffer.from(JSON.stringify(record)));
	const rootTree = await tree(context, inputs);
	return archiveCommit(
		context,
		rootTree,
		[
			...new Set([
				...(tip === undefined ? [] : [tip]),
				...request.dependencies,
				...references.referenceDependencies,
				...(pins.narrativeDependencies ?? []),
			]),
		],
		"archboard: retain architecture checkpoint",
	);
}

/**
 * Finish a retained operation without reading mutable current inputs.
 * @param context The caller's checkout.
 * @param id The retained checkpoint identity.
 * @param request The original retention intent.
 * @returns The same saved checkpoint after a retry.
 */
async function resumeRetention(
	context: ArchiveContext,
	id: string,
	request: ArchitectureCheckpointRequest,
): Promise<ArchitectureCheckpointRetain> {
	const record = await readRecord(context, id);
	if (
		record.kind !== "checkpoint" ||
		record.edit !== undefined ||
		record.vault !== context.vault ||
		JSON.stringify(record.request) !== JSON.stringify(request)
	)
		throw new ArchiveError(
			"OPERATION_REUSED",
			"This operation identity already names a different retention request.",
			id,
		);
	await appendCheckpoint(context, id, await archiveTip(context));
	return {
		success: true,
		checkpoint: checkpointMetadata(
			id,
			record,
			(await checkpointPublication(context, id)).publication,
		),
	};
}

/**
 * Retain exact architecture without changing current files, index, HEAD or checkout.
 * @param vault The explicitly addressed vault.
 * @param input The current target, expected revision and writer intent.
 * @returns The locally retained checkpoint or actionable diagnostics.
 */
async function retainArchitectureCheckpoint(
	vault: string,
	input: ArchitectureCheckpointRequest,
): Promise<ArchitectureCheckpointRetain> {
	const request = ArchitectureCheckpointRequestSchema.parse(input);
	return historyResult("ARCHIVE_WRITE_FAILED", async () => {
		const blocked = modelBoundaryFailure(vault);
		if (blocked !== undefined) return blocked;
		const context = await archiveContext(vault);
		const operationRef = `refs/archboard/retained/${createHash("sha256").update(`${context.vault}\0${request.operationId}`).digest("hex")}`;
		const existing = await archiveTip(context, operationRef);
		if (existing !== undefined) return resumeRetention(context, existing, request);
		await assertArchiveWritable(context);
		const checkpoint = await prepareRetention(context, vault, request);
		return resumeRetention(
			context,
			await retainOperation(context, operationRef, checkpoint),
			request,
		);
	});
}

/**
 * Prepare the selected retention format after proving its dependency closure.
 * @param context The existing archive owner.
 * @param vault The explicitly addressed vault.
 * @param request The validated exact retention intent.
 * @returns The prepared immutable checkpoint identity.
 */
async function prepareRetention(
	context: ArchiveContext,
	vault: string,
	request: ArchitectureCheckpointRequest,
) {
	const required = await settledValues(
		request.dependencies.map((dependency) => readArchitectureCheckpoint(vault, dependency)),
	);
	const missing = required.find((result) => !result.success);
	if (missing !== undefined) throw new ArchiveError(missing.code, missing.error);
	if (request.target === "migration")
		return (
			await import("#runtime/legacy-boards/reading/inventory/operations/retain.ts")
		).prepareMigrationCheckpoint(context, vault, request);
	const current = readArchitectureModel(vault);
	if (!current.success) throw new ArchiveError(current.code, current.error);
	if (current.revision.digest !== request.expectedRevision)
		throw new ArchiveError(
			"STALE_REVISION",
			"The current input revision differs from the requested revision.",
		);
	return prepareCheckpoint(context, vault, current, request);
}
export { retainArchitectureCheckpoint, prepareCheckpoint };
