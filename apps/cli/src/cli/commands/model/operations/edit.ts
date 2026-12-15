import { z } from "zod";
import {
	architectureModuleEditSchema,
	architectureModuleEditResultSchema,
	architectureClaimRequestSchema,
	architectureClaimResultSchema,
	architectureClaimReleaseSchema,
	architectureClaimListSchema,
	architectureRecoveryResultSchema,
	type ArchitectureModelRead,
} from "@archboard/model/contract";
import {
	editArchitectureModuleOnServer,
	claimArchitectureSubjectsOnServer,
	readArchitectureClaimsOnServer,
	releaseArchitectureClaimOnServer,
	recoverArchitectureModelOnServer,
} from "#cli/server-access/clients/architecture-model.ts";
import { statedInvocation } from "@archboard/server-lifecycle/server-client";
import { defineCommand, type OutputPolicy } from "#cli/contract/protocol/contract.ts";
import { refusal } from "#cli/contract/protocol/refusals.ts";
import { statedJson } from "#cli/commands/model/operations/input.ts";

/**
 * Keep runtime refusals intact through CLI output and exit status.
 * @param result The result derived from the signed record.
 * @returns The CLI result and declared refusal outcome.
 */
function presented<
	T extends { success: true } | Extract<ArchitectureModelRead, { success: false }>,
>(result: T) {
	return {
		result,
		...(result.success
			? {}
			: {
					outcome: "unavailable",
					diagnostics: result.diagnostics.map(
						(diagnostic) =>
							`${diagnostic.code} ${diagnostic.file}: ${diagnostic.message} ${diagnostic.recovery}`,
					),
				}),
	};
}
/**
 * The one JSON answer of a model operation.
 * @param description What the answer holds.
 * @returns The output of the command.
 */
function jsonAnswer(description: string): OutputPolicy<unknown> {
	return {
		cases: [{ id: "json", when: {}, mode: "json", description }],
		/**
		 * Select the structured result.
		 * @returns The JSON result case.
		 */
		select: () => "json",
	};
}
const modelClaimContract = defineCommand({
	path: ["model", "claim"],
	shared: ["url", "directory"],
	summary: "Claim canonical subjects and proposal states",
	description:
		"Reads `target`, `writer`, `reason` and `subjects` from JSON. Include the affected descendant states and existing subjects. A claim leaves the installation lock free between operations.",
	examples: ["archboard model claim --input claim.json -C /tmp/shop"],
	parameters: [
		{
			kind: "option",
			key: "input",
			spellings: ["--input"],
			value: "required",
			placeholder: "file.json",
			description: "Read a JSON request from this file, or from standard input when absent",
		},
	],
	input: { ingress: z.object({ input: z.string().optional() }) },
	result: architectureClaimResultSchema(),
	output: jsonAnswer(
		"The claim: its identity, its subjects and when it ends. A refusal carries diagnostics that say what to do.",
	),
	prerequisites: ["server"],
	effects: ["local-read", "server-state-write"],
	refusals: [refusal("server")],
	outcomes: [
		{
			id: "unavailable",
			exit: 2,
			stream: "stdout-and-stderr",
			presentation: ["diagnostics", "result"],
			description: "The runtime refused the operation and supplies recovery instructions",
		},
	],
	relationships: [
		{
			method: "POST",
			path: "/api/architecture/claims",
			cardinality: "one",
			description: "Claim the explicit module scope",
		},
	],
	/**
	 * Claim the requested module identities.
	 * @param input The complete caller input.
	 * @param context The caller checkout or invocation context.
	 * @returns The shared runtime result and CLI outcome.
	 */
	async handler(input, context) {
		await context.require("server", "model claim");
		return presented(
			await claimArchitectureSubjectsOnServer(
				context.parse(architectureClaimRequestSchema(), await statedJson(input, context)),
			),
		);
	},
});
const modelEditContract = defineCommand({
	...modelClaimContract,
	path: ["model", "edit"],
	output: jsonAnswer(
		"The edit: the subjects it changed, the model revision before and after, and the checkpoint it made. A refusal carries diagnostics that say what to do.",
	),
	shared: ["url", "directory", "doing"],
	summary: "Edit canonical modules and independent flow behavior durably",
	description: [
		"Reads `expectedRevision`, `target`, `operationId`, `writer`, `claim` and `changes` from JSON. Changes can edit modules, flows, or walkthroughs.",
		"",
		"Proposal intents create, edit, reconcile, settle, adopt, or shelve states. Shelving preserves the draft and its original baseline even when the predecessor changed. The baseline must still be available and match the draft. Corrections name the previous checkpoint and immutable source revisions.",
		"",
		"Deliberate inheritance removal or module recreation uses `proposal.confirm`. Forced adoption requires a fresh explicit comparison with current.",
		"",
		"Supply the doing line through `--doing`. Retry the exact request after a lost response.",
	].join("\n"),
	examples: [
		'archboard model edit --input edit.json --doing "explaining request routing" -C /tmp/shop',
	],
	result: architectureModuleEditResultSchema(),
	prerequisites: ["server", "doing"],
	refusals: [refusal("server"), refusal("doing")],
	relationships: [
		{
			method: "POST",
			path: "/api/architecture/module",
			cardinality: "one",
			description: "Apply or recover one durable architecture batch",
		},
	],
	/**
	 * Apply one explicit architecture intent through the shared runtime.
	 * @param input The complete caller input.
	 * @param context The caller checkout or invocation context.
	 * @returns The shared runtime result and CLI outcome.
	 */
	async handler(input, context) {
		await context.require("server", "model edit");
		const request = context.parse(
			z.object({ doing: z.never().optional() }).catchall(z.unknown()),
			await statedJson(input, context),
		);
		return presented(
			await editArchitectureModuleOnServer(
				context.parse(architectureModuleEditSchema(), {
					...request,
					doing: statedInvocation().doing,
				}),
			),
		);
	},
});
const modelReleaseContract = defineCommand({
	...modelClaimContract,
	path: ["model", "release"],
	output: jsonAnswer("The claims that remain. A refusal carries diagnostics that say what to do."),
	summary: "Release a canonical subject claim",
	description:
		"Reads `claim` and `writer` from JSON. Only the writer that holds a claim can release it.",
	examples: ["archboard model release --input release.json -C /tmp/shop"],
	result: architectureClaimListSchema(),
	relationships: [
		{
			method: "POST",
			path: "/api/architecture/claims/release",
			cardinality: "one",
			description: "Release the caller's explicit scope",
		},
	],
	/**
	 * Release a claim owned by this writer.
	 * @param input The complete caller input.
	 * @param context The caller checkout or invocation context.
	 * @returns The shared runtime result and CLI outcome.
	 */
	async handler(input, context) {
		await context.require("server", "model release");
		return presented(
			await releaseArchitectureClaimOnServer(
				context.parse(architectureClaimReleaseSchema(), await statedJson(input, context)),
			),
		);
	},
});
const modelClaimsContract = defineCommand({
	...modelClaimContract,
	path: ["model", "claims"],
	output: jsonAnswer(
		"The active claims of this checkout. A refusal carries diagnostics that say what to do.",
	),
	summary: "Read canonical subject claims",
	description:
		"Returns the active claims of this checkout, including their writer, reason and start time.",
	examples: ["archboard model claims -C /tmp/shop"],
	parameters: [],
	input: { ingress: z.object({}) },
	result: architectureClaimListSchema(),
	effects: ["read"],
	relationships: [
		{
			method: "GET",
			path: "/api/architecture/claims",
			cardinality: "one",
			description: "Read visible canonical claims",
		},
	],
	/**
	 * Read standing scopes without changing architecture.
	 * @param _input The empty command input.
	 * @param context The caller checkout or invocation context.
	 * @returns The shared runtime result and CLI outcome.
	 */
	async handler(_input, context) {
		await context.require("server", "model claims");
		return presented(await readArchitectureClaimsOnServer());
	},
});
const modelRecoverContract = defineCommand({
	...modelClaimsContract,
	path: ["model", "recover"],
	output: jsonAnswer(
		"The operation that it finished, when one was pending. A refusal carries diagnostics that say what to do.",
	),
	summary: "Recover the checkout's durable canonical edit",
	description:
		"Resumes the recorded operation without creating another intent. Foreign inputs and a changed branch block replay. Keep those bytes and restore the logged context before retrying.",
	examples: ["archboard model recover -C /tmp/shop"],
	result: architectureRecoveryResultSchema(),
	effects: ["server-state-write"],
	relationships: [
		{
			method: "POST",
			path: "/api/architecture/recover",
			cardinality: "one",
			description: "Resume or finish the one pending journal",
		},
	],
	/**
	 * Finish the durable operation recorded in this checkout.
	 * @param _input The empty command input.
	 * @param context The caller checkout or invocation context.
	 * @returns The shared runtime result and CLI outcome.
	 */
	async handler(_input, context) {
		await context.require("server", "model recover");
		return presented(await recoverArchitectureModelOnServer());
	},
});
export {
	modelClaimContract,
	modelEditContract,
	modelReleaseContract,
	modelClaimsContract,
	modelRecoverContract,
};
