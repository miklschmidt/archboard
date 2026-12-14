import { playbackReading } from "@archboard/model/content";
import { readArchitectureModel } from "@archboard/model/store-read";
import type { ArchitectureModelRead } from "@archboard/model/contract";
import type { semanticPaneContextSchema } from "@archboard/model/pane-context";
import type { z } from "zod";
import type { RealtimePresentationChange } from "#runtime/realtime/rules/presentation-mode.ts";
import { canonicalNarratedSubjects } from "#server/semantic-context/rules/narrated-subjects.ts";

type Architecture = NonNullable<
	z.infer<ReturnType<typeof semanticPaneContextSchema>>["architecture"]
>;
type Model = Extract<ArchitectureModelRead, { success: true }>;
type Capture = Model & { playback: NonNullable<Model["playback"]> };

/**
 * Resolve authored narration through the public reader and retain both revision guards.
 * @param architecture The pane's address and observed revisions.
 * @param walkthrough The requested narrative identity.
 * @returns One complete immutable capture.
 */
async function captureNarration(architecture: Architecture, walkthrough: string): Promise<Capture> {
	requireNarrativeSource(architecture, walkthrough);
	const model = await readArchitectureModel(architecture.vault, undefined, undefined, {
		...architecture.selection,
		model: architecture.model,
	});
	if (!model.success)
		throw new Error(
			`${model.code}: ${model.error} Reopen the walkthrough and start narration again.`,
		);
	if (!matchesCapture(model, architecture))
		throw new Error(
			"MODEL_CHANGED: The narrative source or a target changed. Reopen the walkthrough and start narration again.",
		);
	if (model.playback === undefined) throw new Error("The captured narrative is unavailable.");
	return { ...model, playback: model.playback };
}

/**
 * Compare a pane's address and guards to the retained public read receipt.
 * @param model The retained architecture.
 * @param architecture The pane's current report.
 * @returns Whether the pane still reports this captured architecture.
 */
function matchesCapture(model: Model, architecture: Architecture): boolean {
	const playback = model.playback;
	return (
		playback !== undefined &&
		model.manifest.id === architecture.model &&
		model.revision.digest === architecture.expectedRevision &&
		playback.sourceRevision.digest === architecture.expectedSourceRevision &&
		matchesTargetCheckpoints(playback, architecture.expectedTargetCheckpoints)
	);
}

/**
 * Check every retained stage that can change independently of the source revision.
 * @param playback The resolved narrative.
 * @param checkpoints The exact targets the pane captured, in beat order.
 * @returns Whether the capture still resolves to those checkpoints.
 */
function matchesTargetCheckpoints(
	playback: Capture["playback"],
	checkpoints: Architecture["expectedTargetCheckpoints"],
): boolean {
	if (playback.targets === undefined) return checkpoints === undefined;
	return (
		checkpoints?.length === playback.beats.length &&
		playback.beats.every((beat, index) => (beat.checkpoint ?? null) === checkpoints[index])
	);
}

/**
 * Explain only the exact available beat in the retained capture.
 * @param model The server-owned capture.
 * @param beat The arrived zero-based position.
 * @returns Authored narration or absence for an unavailable beat.
 */
function canonicalNarrationChange(model: Capture, beat: number): RealtimePresentationChange | null {
	const playback = model.playback;
	const selected = playback.walkthrough.beats[beat];
	if (
		selected === undefined ||
		playback.beats[beat]?.id !== selected.id ||
		playback.beats[beat].status !== "ready"
	)
		return null;
	const stage = playbackReading(model, beat);
	const previous = stage.comparison === undefined ? undefined : playbackReading(model, beat - 1);
	return {
		kind: "stepped",
		step: beat + 1,
		of: playback.walkthrough.beats.length,
		heading: selected.title,
		body: selected.narrative,
		subjects: canonicalNarratedSubjects(stage, selected.reading.selection, previous),
	};
}

export { captureNarration, matchesCapture, canonicalNarrationChange };

/**
 * Require the source address before resolving its authored content.
 * @param architecture The pane's address and source guard.
 * @param walkthrough The chosen stable narrative identity.
 */
function requireNarrativeSource(architecture: Architecture, walkthrough: string): void {
	if (
		architecture.selection?.walkthrough !== walkthrough ||
		architecture.expectedSourceRevision === undefined
	)
		throw new Error(
			"The pane has no captured narrative source. Reopen the walkthrough and start narration again.",
		);
}
