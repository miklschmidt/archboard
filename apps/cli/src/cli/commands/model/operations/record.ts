import { z } from "zod";
import { architectureModelReadSchema, type ArchitectureModelRead } from "@archboard/model/contract";
import {
	diagramThemeSchema,
	layoutEngineSchema,
	defaultLayoutEngine,
} from "@archboard/model/render-reply";
import { recordingLanguageInputSchema } from "@archboard/walkthrough/recording";
import { recordWalkthrough } from "@archboard/walkthrough/recorder";
import { archboardUrl } from "@archboard/server-lifecycle/config";
import { refusal } from "#cli/contract/protocol/refusals.ts";
import type { CommandContext } from "#cli/contract/protocol/contract.ts";
import { readArchitectureModelOnServer } from "#cli/server-access/clients/architecture-model.ts";
import { defineCommand, CliUsageError } from "#cli/contract/protocol/contract.ts";
import {
	containerOf,
	talkPlaceOf,
	requireWritableDirectory,
} from "#cli/commands/model/rules/recording-output.ts";

const InputSchema = z.object({
	checkpoint: z.string(),
	walkthrough: z.string(),
	out: z.string(),
	talk: z.string().optional(),
	theme: diagramThemeSchema().default("dark"),
	layout: layoutEngineSchema().default(defaultLayoutEngine()),
	language: recordingLanguageInputSchema(),
});
type Model = Extract<ArchitectureModelRead, { success: true }>;
/**
 * Require a complete retained recording before starting voice.
 * @param model The resolved model.
 * @returns Its complete playback metadata.
 */
function recordingPlayback(model: Model) {
	const playback = model.playback;
	if (!playback || !model.checkpoint || playback.beats.some((beat) => beat.status !== "ready"))
		throw new CliUsageError(
			"Every beat must be available at its retained target. Repair the walkthrough and retain it before recording.",
		);
	return playback;
}

/**
 * Prepare the existing recorder from the exact canonical reading.
 * @param input The local recording request.
 * @param context The invocation capabilities.
 * @param architecture The complete retained playback.
 * @returns The existing recorder request.
 */
function recordingRequest(
	input: z.infer<typeof InputSchema>,
	context: CommandContext,
	architecture: Model,
): Parameters<typeof recordWalkthrough>[0] {
	if (!context.vault) throw new CliUsageError("Canonical recording requires an explicit vault.");
	const playback = recordingPlayback(architecture);
	const walkthrough = { id: playback.walkthrough.id, name: playback.walkthrough.name };
	return {
		architecture,
		vault: context.vault.path,
		serverUrl: archboardUrl(),
		policy: {
			policy: architecture.policy,
			configurationValid: true,
			configurationFile: ".archboard/config.yaml",
			fingerprint: architecture.revision.digest,
			diagnostics: [],
		},
		variant: architecture.selectedState?.id ?? null,
		against: null,
		repository: null,
		walkthrough,
		language: input.language,
		container: containerOf(input.out),
		theme: input.theme,
		layout: input.layout,
		out: context.resolvePath(input.out),
		talk: talkPlaceOf(
			input.talk === undefined ? undefined : context.resolvePath(input.talk),
			architecture.manifest.name,
		),
		signal: context.signal,
		say: context.diagnostic,
		/**
		 * Report narrative progress from the existing page driver.
		 * @param state The recording state.
		 */
		onProgress: (state) => {
			if (state.phase === "recording" && state.step !== null)
				context.diagnostic(`Recording step ${state.step} of ${state.of}.`);
		},
	};
}

const modelRecordContract = defineCommand({
	prerequisites: ["server"],
	refusals: [refusal("server")],
	output: {
		cases: [
			{
				id: "json",
				when: {},
				mode: "json",
				description: "The canonical recording receipt or structured refusal",
			},
		],
		/**
		 * Select the recording receipt.
		 * @returns The JSON output case.
		 */
		select: () => "json",
	},
	path: ["model", "record"],
	shared: ["url", "directory"],
	summary: "Record one exact retained canonical walkthrough",
	description:
		"Uses the existing local voice, talk storage, and frame renderer. Each distinct beat target uses a retained checkpoint. The talk keeps those readings for offline replay. Missing subjects refuse recording before voice starts.",
	examples: ["archboard model record --checkpoint <id> --walkthrough Tour --out tour.mp4"],
	parameters: [
		{
			kind: "option",
			key: "out",
			spellings: ["--out"],
			value: "required",
			placeholder: "file.mp4",
			required: true,
			description: "Where to write the video: a `.mp4` or `.webm` file",
		},
		{
			kind: "option",
			key: "theme",
			spellings: ["--theme"],
			value: "required",
			placeholder: "theme",
			choices: diagramThemeSchema().options,
			default: "dark",
			description: "Which palette the recording draws in",
		},
		{
			kind: "option",
			key: "layout",
			spellings: ["--layout"],
			value: "required",
			placeholder: "engine",
			choices: layoutEngineSchema().options,
			default: defaultLayoutEngine(),
			description: "Which layout engine lays the model out",
		},
		{
			kind: "option",
			key: "language",
			spellings: ["--language"],
			value: "required",
			placeholder: "tag",
			default: recordingLanguageInputSchema().parse(undefined),
			description: "The language of the narration, as a BCP 47 tag such as `en`, `da` or `pt-BR`",
		},
		{
			kind: "option",
			key: "talk",
			spellings: ["--talk"],
			value: "required",
			placeholder: "dir",
			description:
				"Where to keep the talk (its steps and voice), which `model replay` renders again; a new directory in the state directory when absent",
		},
		{
			kind: "option",
			key: "checkpoint",
			spellings: ["--checkpoint"],
			value: "required",
			placeholder: "id",
			required: true,
			description:
				"One exact retained checkpoint: list them with `model checkpoints`, or keep the current model with `model retain`",
		},
		{
			kind: "option",
			key: "walkthrough",
			spellings: ["--walkthrough"],
			value: "required",
			placeholder: "id|name",
			required: true,
			description:
				"One walkthrough in that checkpoint, by id or name; `model read` lists the walkthroughs",
		},
	],
	input: { ingress: InputSchema },
	result: z.union([
		z.object({
			success: z.literal(true),
			model: z.string(),
			state: z.string().nullable(),
			checkpoint: z.string(),
			revision: architectureModelReadSchema().options[0].shape.revision,
			walkthrough: z.object({ id: z.string(), name: z.string() }),
			steps: z.int(),
			file: z.string(),
			bytes: z.int(),
			mimeType: z.string(),
			durationMs: z.int(),
			frames: z.int(),
			theme: diagramThemeSchema(),
			layout: layoutEngineSchema(),
			talk: z.string(),
		}),
		architectureModelReadSchema().options[1],
	]),
	outcomes: [
		{
			id: "unavailable",
			exit: 2,
			stream: "stdout-and-stderr",
			presentation: ["diagnostics", "result"],
			description: "The retained walkthrough cannot be recorded",
		},
	],
	effects: ["read", "local-write", "server-state-write"],
	relationships: [
		{
			method: "GET",
			path: "/api/architecture/model",
			cardinality: "one",
			description: "Read exact retained canonical playback",
		},
	],
	/**
	 * Record one complete retained narrative through the existing recorder.
	 * @param input The checkpoint and local output paths.
	 * @param context The invocation capabilities.
	 * @returns The recording receipt or a structured refusal.
	 */
	async handler(input, context) {
		const file = context.resolvePath(input.out);
		requireWritableDirectory(input.out, file);
		await context.require("server", "model record");
		const architecture = await readArchitectureModelOnServer(
			undefined,
			input.checkpoint,
			undefined,
			{ walkthrough: input.walkthrough, shared: true },
		);
		if (!architecture.success)
			return {
				result: architecture,
				outcome: "unavailable",
				diagnostics: architecture.diagnostics.map(
					(item) => `${item.code}: ${item.message} ${item.recovery}`,
				),
			};
		const playback = recordingPlayback(architecture);
		const walkthrough = { id: playback.walkthrough.id, name: playback.walkthrough.name };
		const made = await recordWalkthrough(recordingRequest(input, context, architecture));
		return {
			result: {
				success: true as const,
				model: architecture.manifest.id,
				state:
					playback.sourceState === undefined
						? (architecture.selectedState?.id ?? null)
						: playback.sourceState,
				checkpoint: input.checkpoint,
				revision: playback.sourceRevision,
				walkthrough,
				steps: made.steps,
				file: made.file,
				bytes: made.bytes,
				mimeType: made.mimeType,
				durationMs: made.durationMs,
				frames: made.frames,
				theme: input.theme,
				layout: input.layout,
				talk: made.talk,
			},
		};
	},
});
export { modelRecordContract };
