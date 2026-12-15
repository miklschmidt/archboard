// The answer of a footprint, `archboard semantic footprint` and
// `GET /api/architecture/footprint` (ADR 0045).
//
// A footprint reads the commits from the merge base of a named ref and HEAD up
// to HEAD, or up to a named head ref that need not be checked out, or up to the
// working tree, in each checkout, and says which parts of a document's current variant those commits
// changed through their bound declarations or paths. With a proposal it sets
// that against the parts the proposal names, in three lists: named and
// changed, changed but not named, and named but not changed. The proposal
// names a part by what it changes from the variant it is read against: the
// current variant, else its parent, else nothing, which names every part. A part the lens
// skipped is in none of the three lists, and it is listed with the reason, so
// a part that was not read never looks like a part that no commit changed.
//
// It also lists the changed files that no binding holds, because no part shows
// their change. With a proposal it lists the parts the proposal adds whose
// bound source the range does not add: their code was there before, or their
// binding names code that exists nowhere.
//
// It is information: it carries no severity and changes no exit status. It is
// derived on request and never stored.

import { z } from "zod";
import { HistoryAttributionSchema } from "#shared/schemas/history-attribution.ts";
import {
	BehindCommitSchema,
	BehindPartSchema,
	BehindSkipSchema,
} from "#shared/protocol/code-check.ts";
import { subjectStandingSchema } from "@archboard/model/render-reply";

/** How the comparison marks a part, relationship or step that it names. */
const NamedStatusSchema = subjectStandingSchema().exclude(["unchanged"]);

/** One end of a relationship or a step. */
const FootprintEndSchema = z.object({ id: z.string(), name: z.string() }).strict();

/**
 * Why a proposal names a part. A part the comparison marks is named for itself.
 * A part at either end of a relationship or a step that the comparison marks
 * is named for that relationship or step: its code changes at that end,
 * though the comparison does not badge it (ADR 0023). Both ends count,
 * because the direction of a relationship does not say which end's code
 * changes.
 */
const NamedReasonSchema = z.discriminatedUnion("by", [
	z.object({ by: z.literal("part"), status: NamedStatusSchema }).strict(),
	z
		.object({
			by: z.literal("relationship"),
			status: NamedStatusSchema,
			relationship: z.string(),
			from: FootprintEndSchema,
			to: FootprintEndSchema,
		})
		.strict(),
	z
		.object({
			by: z.literal("step"),
			status: NamedStatusSchema,
			step: z.string(),
			flow: z.string(),
			from: FootprintEndSchema,
			to: FootprintEndSchema,
		})
		.strict(),
]);

/**
 * One part the footprint read, and the commits of the answer's `commits` that
 * changed it, newest first: none for a part that nothing changed.
 */
const FootprintPartSchema = BehindPartSchema.extend({
	attribution: HistoryAttributionSchema.optional(),
	/** Why the proposal names it; none for a part it does not name. */
	named: z.array(NamedReasonSchema),
	/**
	 * The ids of the other changed parts that its binding holds: a part bound to a directory
	 * changes with each part bound inside it. It lists them only when they bind each file that the
	 * commits changed in its own binding, else none. None for an unchanged part (TASK-622).
	 */
	holds: z.array(z.string()),
	/** Whether the selected model gives this module children, even if none changed. */
	hasParts: z.boolean(),
	/** Changed files inside this binding outside narrower bindings in the repository. */
	ownFiles: z.array(z.object({ path: z.string(), added: z.boolean() }).strict()),
	/**
	 * Whether the range adds source to it: a file inside its binding that the merge base lacks, or,
	 * for a binding to a declaration that the lens reads, the declaration. A rename moves source and
	 * adds none. False for an unchanged part (TASK-637).
	 */
	newSource: z.boolean(),
});

/** Why a checkout's range was not read. */
const UNREAD_REASONS = ["base-unresolved", "head-unresolved", "no-merge-base"] as const;

/**
 * Why a part was not read: one of behind's reasons, or the range of its
 * repository was not read.
 */
const FootprintSkipSchema = BehindSkipSchema.extend({
	reason: z.enum([...BehindSkipSchema.shape.reason.options, ...UNREAD_REASONS]),
	/** Why the proposal names it; a skipped part is never listed as changed or unchanged. */
	named: z.array(NamedReasonSchema),
});

/**
 * What one repository's checkout was read for: the commit the ref resolved to,
 * the merge base with HEAD, HEAD, and how many commits lie between. Or why it
 * was not read: the ref does not resolve there, the head the caller named does not, or the
 * two share no history.
 */
const FootprintRepositorySchema = z.discriminatedUnion("status", [
	z
		.object({
			status: z.literal("read"),
			repo: z.string(),
			base: z.string(),
			mergeBase: z.string(),
			head: z.string(),
			/** The commits after the merge base up to HEAD, merges left out, whether or not they changed a part. */
			commits: z.int().nonnegative(),
		})
		.strict(),
	z
		.object({
			status: z.literal("unread"),
			repo: z.string(),
			reason: z.enum(UNREAD_REASONS),
			detail: z.string(),
		})
		.strict(),
]);

/**
 * A file that the commits changed and that no binding holds, so that no part
 * shows the change (TASK-621). It lists the commits that changed it, newest first.
 */
const UnboundFileSchema = z
	.object({ repo: z.string(), path: z.string(), added: z.boolean(), commits: z.array(z.string()) })
	.strict();

/** What every footprint says, whether or not a proposal was named. */
const footprintBase = {
	model: z.string(),
	version: z.int().nonnegative(),
	/** The ref as the caller named it. */
	base: z.string(),
	/** The head ref as the caller named it; absent when the commits run up to each checkout's HEAD. */
	head: z.string().optional(),
	/**
	 * Present when the commits run up to each checkout's working tree: its uncommitted changes,
	 * untracked files included, read as one commit on top of HEAD.
	 */
	workingTree: z.literal(true).optional(),
	/**
	 * The variant the proposal is read against, or the variant itself when no
	 * proposal is named: the current variant, else the proposal's parent. Null
	 * for a proposal with no parent on a document with no current variant, which
	 * is read against nothing, so every part it holds is named.
	 */
	against: z.object({ id: z.string(), name: z.string() }).strict().nullable(),
	repositories: z.array(FootprintRepositorySchema),
	/** Every commit that changed a part it read, newest first. Large commits are kept and marked. */
	commits: z.array(BehindCommitSchema),
	skipped: z.array(FootprintSkipSchema),
	/**
	 * The changed files that no binding holds, in each repository read up to the
	 * head. A file of the vault is never listed. A file in a repository that holds
	 * no bound part is never read, so it is never listed either.
	 */
	unboundFiles: z.array(UnboundFileSchema),
};

/** A footprint with no proposal named: the parts the commits changed. */
const UnproposedFootprintSchema = z
	.object({ ...footprintBase, proposal: z.null(), changed: z.array(FootprintPartSchema) })
	.strict();

/** A footprint set against a proposal: the three lists of ADR 0045. */
const ProposedFootprintSchema = z
	.object({
		...footprintBase,
		proposal: z.object({ id: z.string(), name: z.string() }).strict(),
		namedAndChanged: z.array(FootprintPartSchema),
		changedNotNamed: z.array(FootprintPartSchema),
		namedNotChanged: z.array(FootprintPartSchema),
		/**
		 * The parts the proposal adds whose bound source the range does not add (TASK-637). Their
		 * code was there at the merge base, or their binding names code that exists nowhere. Each is also in `namedAndChanged` or `namedNotChanged`.
		 * A directory part that the range adds a file to is not listed.
		 */
		preexisting: z.array(FootprintPartSchema),
	})
	.strict();

/** One footprint. */
const FootprintAnswerSchema = z.union([UnproposedFootprintSchema, ProposedFootprintSchema]);

type FootprintAnswer = z.infer<typeof FootprintAnswerSchema>;
type FootprintPart = z.infer<typeof FootprintPartSchema>;
type FootprintSkip = z.infer<typeof FootprintSkipSchema>;
type UnboundFile = z.infer<typeof UnboundFileSchema>;
type FootprintRepository = z.infer<typeof FootprintRepositorySchema>;
type NamedReason = z.infer<typeof NamedReasonSchema>;

export {
	FootprintAnswerSchema,
	type FootprintAnswer,
	type FootprintPart,
	type FootprintRepository,
	type FootprintSkip,
	type NamedReason,
	type UnboundFile,
};
