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
	return readyBeatProblems(model, playback);
}
/**
 * Require each recorded beat to be available in the pinned reading.
 * @param model The first target and recording envelope.
 * @param playback The resolved narrative.
 * @returns Beat contract failures.
 */
function readyBeatProblems(
	model: CanonicalModel,
	playback: NonNullable<CanonicalModel["playback"]>,
): string[] {
	if (playback.beats.length !== playback.walkthrough.beats.length)
		return ["Canonical beat readiness is incomplete."];
	const unavailable = playback.beats.some(
		(beat, index) =>
			beat.id !== playback.walkthrough.beats[index]?.id ||
			beat.status !== "ready" ||
			beat.diagnostics.length > 0,
	);
	if (unavailable) return ["Every recorded beat must be available in the captured reading."];
	if (!playback.walkthrough.beats.some((beat) => beat.target !== undefined)) return [];
	const targets = [model, ...(playback.targets ?? [])];
	const pinned = playback.beats.every((beat, index) => {
		const target = targets[beat.target ?? -1];
		const selector = playback.walkthrough.beats[index]!.target ?? playback.walkthrough.target;
		return (
			target?.manifest.id === model.manifest.id && matchesPin(target, beat.checkpoint, selector)
		);
	});
	return pinned ? [] : ["Every recorded walkthrough target needs its exact checkpoint."];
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
