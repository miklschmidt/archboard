import { InstalledMigrationSchema } from "#shared/schemas/migration-installation.ts";
import { WalkthroughSchema } from "#shared/schemas/model-walkthroughs.ts";
import {
	ExplanationRequestSchema,
	ReadingSelectionSchema,
} from "#shared/schemas/model-explanation.ts";
import { z } from "zod";
import { codeBindingSchema } from "@archboard/code-binding/bindings";
import { SemanticIdSchema } from "#shared/schemas/primitives.ts";
import {
	GitObjectIdSchema,
	ModelReferenceSchema,
	StateMetadataSchema,
	ModelRevisionSchema,
	ArchitectureManifestSchema,
	ArchitectureModuleSchema,
	MigrationPreviewSchema,
} from "#shared/schemas/model-definitions.ts";
import {
	ProposalSchema,
	SelectedStateSchema,
	ComparisonSchema,
	LifecycleSchema,
	CorrectionSchema,
} from "#shared/schemas/model-proposals.ts";
import { QualifiedSubjectIdSchema } from "#shared/schemas/primitives.ts";
import { FlowCollectionSchema } from "#shared/canonical-contracts/schemas/model-flows.ts";
import { SemanticPolicySchema } from "#shared/schemas/semantic-policy.ts";

const ModelReferenceAddressSchema = z.strictObject({
	vault: z.string(),
	model: SemanticIdSchema,
	subject: QualifiedSubjectIdSchema,
	state: ModelReferenceSchema.shape.state,
	preview: SemanticIdSchema.optional(),
	checkpoint: GitObjectIdSchema.optional(),
});

import { ModelDiagnosticSchema } from "#shared/schemas/model-diagnostic.ts";
const PublicationStateSchema = z.enum([
	"saved-locally",
	"publication-pending",
	"published",
	"unavailable",
]);
const ArchitecturePublicationDestinationSchema = z
	.object({
		remote: z
			.string()
			.min(1)
			.regex(/^[^-\s][^\s]*$/u),
		ref: z.string().startsWith("refs/heads/"),
	})
	.strict();
const ArchitecturePublicationRequestSchema = ArchitecturePublicationDestinationSchema.extend({
	checkpoint: GitObjectIdSchema,
});
const RetentionPolicySchema = z
	.object({ protected: z.literal(false), limitation: z.string(), recovery: z.string() })
	.strict();
const ModelRecoverySchema = z
	.object({
		operationId: z.string(),
		checkpoint: GitObjectIdSchema,
		phase: z.enum(["prepared", "installing", "installed", "completed"]),
		subjects: z.array(QualifiedSubjectIdSchema),
		before: ModelRevisionSchema,
		after: ModelRevisionSchema,
		checkout: z.object({ branch: z.string(), head: GitObjectIdSchema.nullable() }).strict(),
	})
	.strict();
const ArchitectureCheckpointRequestSchema = z
	.object({
		target: z.enum(["current", "migration"]),
		origin: SemanticIdSchema.optional(),
		expectedPlan: z
			.string()
			.regex(/^[a-f0-9]{64}$/u)
			.nullable()
			.optional(),
		operationId: z.string().min(1),
		writer: z.string().min(1),
		doing: z.string().min(1),
		expectedRevision: z.string().regex(/^[a-f0-9]{64}$/u),
		dependencies: z.array(GitObjectIdSchema).default([]),
	})
	.strict()
	.superRefine((request, ctx) => {
		const migration = request.target === "migration";
		const supplied = [request.origin, request.expectedPlan].filter(
			(value) => value !== undefined,
		).length;
		if (migration ? supplied !== 2 : supplied !== 0)
			ctx.addIssue({
				code: "custom",
				path: ["target"],
				message: migration
					? "Migration retention requires origin and expectedPlan, including null for an absent plan."
					: "Current retention accepts no migration selectors.",
			});
	});
const ArchitectureCheckpointSchema = z
	.object({
		id: GitObjectIdSchema,
		model: SemanticIdSchema,
		state: StateMetadataSchema.nullable(),
		selection: SelectedStateSchema.nullable().optional(),
		lifecycle: LifecycleSchema.optional(),
		correction: CorrectionSchema.optional(),
		revision: ModelRevisionSchema,
		createdAt: z.iso.datetime(),
		request: ArchitectureCheckpointRequestSchema,
		sources: z.array(
			z
				.object({
					repo: z.string().min(1),
					commit: GitObjectIdSchema.nullable(),
					uncommitted: z.boolean(),
				})
				.strict(),
		),
		publication: PublicationStateSchema,
		migration: z
			.strictObject({
				origin: SemanticIdSchema,
				source: ModelRevisionSchema,
				planRevision: z.string().nullable(),
			})
			.optional(),
		references: z
			.array(
				z.strictObject({
					module: QualifiedSubjectIdSchema,
					index: z.number().int().nonnegative(),
					reference: ModelReferenceSchema,
					checkpoint: GitObjectIdSchema,
				}),
			)
			.optional(),
	})
	.strict();

const CapturedReadingSchema = z
	.object({
		success: z.literal(true),
		manifest: ArchitectureManifestSchema,
		migrationPreview: MigrationPreviewSchema.optional(),
		migration: InstalledMigrationSchema.optional(),
		policy: SemanticPolicySchema,
		/**
		 * Why this live vault opens read-only: it is in the old format, and every
		 * write is refused until it is upgraded (TASK-663). Absent on a vault in
		 * the current format and on retained history, which is read-only anyway.
		 */
		readOnly: ModelDiagnosticSchema.optional(),
		modules: z.array(ArchitectureModuleSchema.extend({ file: z.string() })),
		collections: z.array(FlowCollectionSchema.extend({ file: z.string() })),
		walkthroughs: z.array(WalkthroughSchema.extend({ file: z.string() })).default([]),
		relationships: z.array(
			ArchitectureModuleSchema.shape.outgoing.element.extend({ from: QualifiedSubjectIdSchema }),
		),
		roots: z.array(QualifiedSubjectIdSchema),
		selectedState: SelectedStateSchema.nullable(),
		proposals: z.array(ProposalSchema.extend({ file: z.string() })),
		states: z
			.array(SelectedStateSchema.extend({ checkpoint: GitObjectIdSchema.optional() }))
			.optional(),
		comparison: ComparisonSchema.optional(),

		explanation: z
			.strictObject({
				request: ExplanationRequestSchema,
				modelName: ArchitectureManifestSchema.shape.name,
				selection: ReadingSelectionSchema,
				comparison: ComparisonSchema.optional(),
				state: SelectedStateSchema.nullable(),
				checkpoint: GitObjectIdSchema.optional(),
				revision: ModelRevisionSchema,
				investigate: z.boolean(),
			})
			.optional(),
		selectedModule: QualifiedSubjectIdSchema.optional(),
		selectedSubject: QualifiedSubjectIdSchema.optional(),
		selectedFlow: QualifiedSubjectIdSchema.optional(),
		revision: ModelRevisionSchema,
		checkpoint: ArchitectureCheckpointSchema.optional(),
		// A branch reading: the vault as the vault's repository holds it at this commit.
		sourceRef: z.strictObject({ ref: z.string().min(1), commit: GitObjectIdSchema }).optional(),
		location: ModelReferenceAddressSchema.optional(),
		codeBinding: codeBindingSchema().optional(),
		resolvedReferences: z
			.array(
				z.strictObject({
					module: QualifiedSubjectIdSchema,
					index: z.number().int().nonnegative(),
					reference: ModelReferenceSchema,
					status: z.enum(["available", "unavailable"]),
					name: z.string().optional(),
					modelName: ArchitectureManifestSchema.shape.name.optional(),
					stateName: SelectedStateSchema.shape.name.optional(),
					lifecycle: SelectedStateSchema.shape.lifecycle.optional(),
					address: ModelReferenceAddressSchema.optional(),
					diagnostics: z.array(ModelDiagnosticSchema),
				}),
			)
			.optional(),
		codeTarget: z
			.discriminatedUnion("ok", [
				z.strictObject({
					ok: z.literal(true),
					repository: z.string(),
					root: z.string(),
					target: z.string(),
					path: z.string(),
					kind: z.enum(["file", "directory"]),
					otherRef: z.strictObject({ named: z.string(), checkedOut: z.string() }).optional(),
				}),
				z.strictObject({ ok: z.literal(false), code: z.string(), error: z.string() }),
			])
			.optional(),
		sourceEvidence: z
			.array(
				ArchitectureCheckpointSchema.shape.sources.element.extend({
					status: z.enum(["available", "uncommitted", "unavailable"]),
					recovery: z.string().optional(),
				}),
			)
			.optional(),
	})
	.strict();
const ArchitectureModelSchema = CapturedReadingSchema.extend({
	playback: z
		.strictObject({
			walkthrough: WalkthroughSchema.extend({ file: z.string() }),
			sourceRevision: ModelRevisionSchema,
			sourceState: SemanticIdSchema.nullable().optional(),
			source: ReadingSelectionSchema.optional(),
			revision: ModelRevisionSchema,
			checkpoint: GitObjectIdSchema.optional(),
			// Target zero is the enclosing reading. Only additional targets need a copy.
			targets: z.array(CapturedReadingSchema).optional(),
			beats: z.array(
				z.strictObject({
					id: QualifiedSubjectIdSchema,
					status: z.enum(["ready", "unavailable"]),
					target: z.number().int().nonnegative().optional(),
					checkpoint: GitObjectIdSchema.optional(),
					comparison: ComparisonSchema.optional(),
					diagnostics: z.array(ModelDiagnosticSchema),
				}),
			),
		})
		.optional(),
});
const ArchitectureModelFailureSchema = z
	.object({
		success: z.literal(false),
		code: z.enum([
			"UPGRADE_REQUIRED",
			"UPGRADE_NOT_NEEDED",
			"INVENTORY_INCOMPLETE",
			"WALKTHROUGH_NOT_FOUND",
			"BOOKMARK_NOT_FOUND",
			"BOOKMARK_AMBIGUOUS",
			"LEGACY_ADDRESS_NOT_FOUND",
			"LEGACY_ADDRESS_AMBIGUOUS",
			"WALKTHROUGH_AMBIGUOUS",
			"STATE_NOT_FOUND",
			"SOURCE_REF_NOT_FOUND",
			"STATE_AMBIGUOUS",
			"PREDECESSOR_CHANGED",
			"PROPOSAL_BLOCKED",
			"MAPPING_REQUIRED",
			"MAPPING_INVALID",
			"MAPPING_STALE",
			"MAPPING_UNRESOLVED",
			"PROPOSAL_SUPERSEDED",
			"COMPARISON_REQUIRED",
			"SOURCE_EVIDENCE_UNAVAILABLE",
			"MODEL_INVALID",
			"MODEL_NOT_FOUND",
			"MODEL_UNREADABLE",
			"MODEL_CHANGED",
			"LEGACY_AUTHORITY",
			"MODULE_NOT_FOUND",
			"LENS_NOT_FOUND",
			"FLOW_REQUIRED",
			"FLOW_NOT_FOUND",
			"FLOW_AMBIGUOUS",
			"FLOW_SUMMARY_REQUIRED",
			"RELATIONSHIP_NOT_FOUND",
			"NODE_HAS_CHILDREN",
			"INHERITANCE_DROPPED",
			"PART_RECREATED",
			"MODULE_AMBIGUOUS",
			"REFERENCE_UNAVAILABLE",
			"ARCHIVE_NOT_INITIALIZED",
			"ARCHIVE_UNREADABLE",
			"ARCHIVE_NEWER",
			"ARCHIVE_IN_USE",
			"ARCHITECTURE_UNAVAILABLE",
			"CHECKPOINT_INVALID",
			"CHECKPOINT_REQUIRED",
			"STALE_REVISION",
			"ARCHIVE_WRITE_FAILED",
			"ARCHIVE_COMMIT_FAILED",
			"ARCHIVE_BUSY",
			"OPERATION_REUSED",
			"PUBLICATION_NOT_CONFIGURED",
			"PUBLICATION_DESTINATION_CHANGED",
			"PUBLICATION_INVALID",
			"ARCHIVE_NETWORK_FAILED",
			"ARCHIVE_NOT_PORTABLE",
			"MODEL_BUSY",
			"TARGET_CHANGED",
			"CLAIM_REQUIRED",
			"CLAIM_HELD",
			"CLAIM_REVOKED",
			"RECOVERY_REQUIRED",
			"RECOVERY_CONTEXT_CHANGED",
			"RECOVERY_CONFLICT",
			"MODEL_WRITE_FAILED",
		]),
		error: z.string(),
		diagnostics: z.array(ModelDiagnosticSchema).min(1),
		publication: PublicationStateSchema.optional(),
		checkpoint: GitObjectIdSchema.optional(),
		destination: ArchitecturePublicationDestinationSchema.optional(),
		retention: RetentionPolicySchema.optional(),
		applied: z.union([z.literal(false), z.literal("unknown")]).optional(),
		reconciliation: z.literal(false).optional(),
		recovery: ModelRecoverySchema.optional(),
	})
	.strict();
const ArchitectureModelReadSchema = z.discriminatedUnion("success", [
	ArchitectureModelSchema,
	ArchitectureModelFailureSchema,
]);
// What a follower hears on subscribing: the identity of the coherent reading or its refusal.
// Content stays with the one HTTP reader, so a socket and a read never disagree about a resource.
const ArchitectureSummarySchema = z.discriminatedUnion("success", [
	z.strictObject({
		success: z.literal(true),
		manifest: ArchitectureManifestSchema.pick({ id: true, name: true }).strict(),
		digest: ModelRevisionSchema.shape.digest,
	}),
	ArchitectureModelFailureSchema,
]);
const ArchitectureCheckpointRetainSchema = z.discriminatedUnion("success", [
	z.object({ success: z.literal(true), checkpoint: ArchitectureCheckpointSchema }).strict(),
	ArchitectureModelFailureSchema,
]);
const ArchitectureCheckpointListSchema = z.discriminatedUnion("success", [
	z
		.object({ success: z.literal(true), checkpoints: z.array(ArchitectureCheckpointSchema) })
		.strict(),
	ArchitectureModelFailureSchema,
]);
// The rows of a history list: what a person chooses a reading by, and no revision or source evidence.
const ArchitectureCheckpointRowsSchema = z.discriminatedUnion("success", [
	z.strictObject({
		success: z.literal(true),
		checkpoints: z.array(
			ArchitectureCheckpointSchema.pick({ id: true, createdAt: true }).extend({
				state: StateMetadataSchema.pick({ id: true, name: true, summary: true })
					.strict()
					.nullable(),
				doing: ArchitectureCheckpointRequestSchema.shape.doing,
			}),
		),
	}),
	ArchitectureModelFailureSchema,
]);
// One module's navigation details: the identity of the reading they belong to and nothing else of it.
const ReadingIdentitySchema = z.strictObject({
	model: ArchitectureManifestSchema.shape.id,
	state: SelectedStateSchema.shape.id.optional(),
	checkpoint: GitObjectIdSchema.optional(),
	ref: z.string().min(1).optional(),
	preview: z.string().optional(),
	previewState: z.string().optional(),
	digest: ModelRevisionSchema.shape.digest,
});
const ModuleNavigationReadSchema = z.discriminatedUnion("success", [
	z.strictObject({
		success: z.literal(true),
		reading: ReadingIdentitySchema,
		module: QualifiedSubjectIdSchema,
		resolvedReferences: ArchitectureModelSchema.shape.resolvedReferences.unwrap(),
		codeTarget: ArchitectureModelSchema.shape.codeTarget,
	}),
	ArchitectureModelFailureSchema,
]);
const ArchitectureRetainedModuleSchema = z.discriminatedUnion("success", [
	z
		.object({
			success: z.literal(true),
			retained: z
				.object({
					checkpoint: GitObjectIdSchema,
					name: z.string().min(1),
					createdAt: z.iso.datetime(),
				})
				.strict()
				.nullable(),
		})
		.strict(),
	ArchitectureModelFailureSchema,
]);
const ArchitectureArchiveInitializationSchema = z.discriminatedUnion("success", [
	z
		.object({
			success: z.literal(true),
			archive: z.string().min(1),
		})
		.strict(),
	ArchitectureModelFailureSchema,
]);
const ArchitecturePublicationSchema = z.discriminatedUnion("success", [
	z
		.object({
			success: z.literal(true),
			publication: PublicationStateSchema,
			checkpoint: GitObjectIdSchema.optional(),
			destination: ArchitecturePublicationDestinationSchema.optional(),
			publishedTip: GitObjectIdSchema.optional(),
			retention: RetentionPolicySchema,
		})
		.strict(),
	ArchitectureModelFailureSchema,
]);
type ArchitectureCheckpointRequest = z.infer<typeof ArchitectureCheckpointRequestSchema>;
type ArchitectureSummary = z.infer<typeof ArchitectureSummarySchema>;
type ArchitectureCheckpointRows = z.infer<typeof ArchitectureCheckpointRowsSchema>;
type ReadingIdentity = z.infer<typeof ReadingIdentitySchema>;
type ModuleNavigationRead = z.infer<typeof ModuleNavigationReadSchema>;
type ArchitectureCheckpoint = z.infer<typeof ArchitectureCheckpointSchema>;
type ArchitectureCheckpointRetain = z.infer<typeof ArchitectureCheckpointRetainSchema>;
type ArchitectureCheckpointList = z.infer<typeof ArchitectureCheckpointListSchema>;
type ArchitectureRetainedModule = z.infer<typeof ArchitectureRetainedModuleSchema>;
type ArchitectureModelRead = z.infer<typeof ArchitectureModelReadSchema>;
type ArchitectureModel = z.infer<typeof ArchitectureModelSchema>;
type ModelDiagnostic = z.infer<typeof ModelDiagnosticSchema>;

export {
	ArchitectureArchiveInitializationSchema,
	ArchitecturePublicationDestinationSchema,
	ArchitecturePublicationRequestSchema,
	ArchitecturePublicationSchema,
	GitObjectIdSchema,
	ModelRevisionSchema,
	ModelRecoverySchema,
	ModelDiagnosticSchema,
	ArchitectureModelFailureSchema,
	ArchitectureCheckpointRequestSchema,
	ArchitectureCheckpointSchema,
	ArchitectureCheckpointRetainSchema,
	ArchitectureCheckpointListSchema,
	ArchitectureCheckpointRowsSchema,
	ArchitectureSummarySchema,
	ModuleNavigationReadSchema,
	ArchitectureRetainedModuleSchema,
	type ArchitectureCheckpointRequest,
	type ArchitectureCheckpointRows,
	type ArchitectureSummary,
	type ModuleNavigationRead,
	type ReadingIdentity,
	type ArchitectureCheckpoint,
	type ArchitectureCheckpointRetain,
	type ArchitectureCheckpointList,
	type ArchitectureRetainedModule,
	QualifiedSubjectIdSchema,
	ArchitectureManifestSchema,
	ArchitectureModuleSchema,
	ArchitectureModelSchema,
	ArchitectureModelReadSchema,
	type ArchitectureModelRead,
	type ArchitectureModel,
	type ModelDiagnostic,
};

/**
 * The schema `ArchitectureArchiveInitializationSchema`, for callers that parse it or build on it.
 * @returns The schema.
 */
export function architectureArchiveInitializationSchema(): typeof ArchitectureArchiveInitializationSchema {
	return ArchitectureArchiveInitializationSchema;
}

/**
 * The schema `ArchitectureModelReadSchema`, for callers that parse it or build on it.
 * @returns The schema.
 */
export function architectureModelReadSchema(): typeof ArchitectureModelReadSchema {
	return ArchitectureModelReadSchema;
}

/**
 * The schema `ArchitecturePublicationDestinationSchema`, for callers that parse it or build on it.
 * @returns The schema.
 */
export function architecturePublicationDestinationSchema(): typeof ArchitecturePublicationDestinationSchema {
	return ArchitecturePublicationDestinationSchema;
}

/**
 * The schema `ArchitecturePublicationRequestSchema`, for callers that parse it or build on it.
 * @returns The schema.
 */
export function architecturePublicationRequestSchema(): typeof ArchitecturePublicationRequestSchema {
	return ArchitecturePublicationRequestSchema;
}

/**
 * The schema `ArchitecturePublicationSchema`, for callers that parse it or build on it.
 * @returns The schema.
 */
export function architecturePublicationSchema(): typeof ArchitecturePublicationSchema {
	return ArchitecturePublicationSchema;
}

/**
 * The schema `ArchitectureCheckpointRequestSchema`, for callers that parse it or build on it.
 * @returns The schema.
 */
export function architectureCheckpointRequestSchema(): typeof ArchitectureCheckpointRequestSchema {
	return ArchitectureCheckpointRequestSchema;
}

/**
 * The schema `ArchitectureCheckpointRetainSchema`, for callers that parse it or build on it.
 * @returns The schema.
 */
export function architectureCheckpointRetainSchema(): typeof ArchitectureCheckpointRetainSchema {
	return ArchitectureCheckpointRetainSchema;
}

/**
 * The schema `ArchitectureCheckpointListSchema`, for callers that parse it or build on it.
 * @returns The schema.
 */
export function architectureCheckpointListSchema(): typeof ArchitectureCheckpointListSchema {
	return ArchitectureCheckpointListSchema;
}

/**
 * The schema `ArchitectureCheckpointRowsSchema`, for callers that parse it or build on it.
 * @returns The schema.
 */
export function architectureCheckpointRowsSchema(): typeof ArchitectureCheckpointRowsSchema {
	return ArchitectureCheckpointRowsSchema;
}

/**
 * The schema `ModuleNavigationReadSchema`, for callers that parse it or build on it.
 * @returns The schema.
 */
export function moduleNavigationReadSchema(): typeof ModuleNavigationReadSchema {
	return ModuleNavigationReadSchema;
}

/**
 * The schema `ArchitectureRetainedModuleSchema`, for callers that parse it or build on it.
 * @returns The schema.
 */
export function architectureRetainedModuleSchema(): typeof ArchitectureRetainedModuleSchema {
	return ArchitectureRetainedModuleSchema;
}
