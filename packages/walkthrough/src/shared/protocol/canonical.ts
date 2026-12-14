import { architectureModelReadSchema, type ArchitectureModelRead } from "@archboard/model/contract";
type CanonicalModel = Extract<ArchitectureModelRead, { success: true }>;
/**
 * Require one complete retained playback before recording or replay.
 * @param model The captured canonical reading.
 * @returns Contract failures or an empty list.
 */
function canonicalReadingProblems(model: CanonicalModel): string[] {
	const { checkpoint, playback } = model;
	if (!checkpoint || !playback) return ["Canonical playback requires one exact retained revision."];
	if (
		playback.checkpoint !== checkpoint.id ||
		playback.revision.digest !== model.revision.digest ||
		checkpoint.revision.digest !== model.revision.digest
	)
		return ["Canonical playback revisions disagree."];
	return targetProblems(model, playback);
}
/**
 * Require each recorded beat to be available in the pinned reading.
 * @param playback The resolved narrative.
 * @returns Beat contract failures.
 */
function readyBeatProblems(playback: NonNullable<CanonicalModel["playback"]>): string[] {
	if (playback.beats.length !== playback.walkthrough.beats.length)
		return ["Canonical beat readiness is incomplete."];
	const unavailable = playback.beats.some(
		(beat, index) =>
			beat.id !== playback.walkthrough.beats[index]?.id ||
			beat.status !== "ready" ||
			beat.diagnostics.length > 0,
	);
	return unavailable ? ["Every recorded beat must be available in the captured reading."] : [];
}
/**
 * Decode a recording input through the shared model authority.
 * @param input The supplied exact reading.
 * @returns Its validated canonical model.
 */
function canonicalRecordingModel(input: CanonicalModel): CanonicalModel {
	const model = architectureModelReadSchema().options[0].parse(input);
	const problems = canonicalReadingProblems(model);
	if (problems.length > 0) throw new Error(problems.join(" "));
	return model;
}
export { canonicalReadingProblems, canonicalRecordingModel };

/**
 * Verify the checkpoint behind every beat before voice or offline replay begins.
 * @param model The first target and recording envelope.
 * @param playback The authored beats and their captured readings.
 * @returns A failure if a beat cannot be replayed as recorded.
 */
function targetProblems(model: CanonicalModel, playback: NonNullable<CanonicalModel["playback"]>) {
	const issues = readyBeatProblems(playback);
	if (issues.length || !playback.walkthrough.beats.some((beat) => beat.target !== undefined))
		return issues;
	const targets = [model, ...(playback.targets ?? [])];
	const pinned = playback.beats.every((beat, index) => {
		const authored = playback.walkthrough.beats[index]!;
		const target = targets[beat.target ?? -1];
		if (!target || target.manifest.id !== model.manifest.id) return false;
		return matchesPin(target, beat.checkpoint, authored.target ?? playback.walkthrough.target);
	});
	return pinned ? [] : ["Every recorded walkthrough target needs its exact checkpoint."];
}

/**
 * Verify the retained model and the authored checkpoint when the beat names one.
 * @param target The selected architecture.
 * @param pin The checkpoint recorded on the beat.
 * @param selector The effective authored target.
 * @returns Whether the recorded reading is coherent.
 */
function matchesPin(
	target: CanonicalModel,
	pin: string | undefined,
	selector: CanonicalModel["walkthroughs"][number]["target"],
) {
	const checkpoint = target.checkpoint;
	if (!checkpoint || checkpoint.id !== pin || checkpoint.revision.digest !== target.revision.digest)
		return false;
	return "state" in selector || selector.checkpoint === checkpoint.id;
}
