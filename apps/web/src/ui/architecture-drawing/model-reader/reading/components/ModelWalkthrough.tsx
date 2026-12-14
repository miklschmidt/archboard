import {
	lazy,
	Suspense,
	useCallback,
	useMemo,
	useState,
	type ComponentProps,
	type JSX,
	type ReactNode,
} from "react";
import {
	SemanticPresentation,
	type SemanticPresentationProps,
} from "#ui/architecture-drawing/canvas/presentation/components/SemanticPresentation.tsx";
import { PictureOverlay } from "#ui/architecture-drawing/canvas/presentation/components/SemanticStagePresentation.tsx";
import { ModelLegend } from "#ui/architecture-drawing/model-reader/reading/components/ModelLegend.tsx";
import { useSceneAppearances } from "#ui/architecture-drawing/model-reader/reading/hooks/use-scene-appearances.ts";
import { kindLookOf } from "#ui/architecture-drawing/canvas/picture/rules/kind-look.ts";
import { allLens, playbackReading, projectModel, type Model } from "@archboard/model/content";
import { useAcceptedScene } from "#ui/architecture-drawing/model-reader/hooks/use-accepted-scene.ts";
import { usePictureCamera } from "#ui/architecture-drawing/canvas/picture/camera/hooks/use-picture-camera.ts";
import {
	drawableGrammar,
	type AcceptedScene,
} from "#ui/architecture-drawing/model-reader/rules/scene.ts";
import { projectFlow } from "#ui/architecture-drawing/model-reader/rules/flow-reading.ts";
import { useModelSelection } from "#ui/architecture-drawing/model-reader/hooks/use-model-selection.ts";
import { useModelExplanation } from "#ui/architecture-drawing/model-reader/reading/hooks/use-model-explanation.ts";
import type { DrivenPlace } from "#ui/architecture-drawing/canvas/picture/transitions/hooks/use-walkthrough.ts";
import { useWalkthroughBeat } from "#ui/architecture-drawing/model-reader/reading/hooks/use-walkthrough-beat.ts";
import type { PaneReading } from "#ui/panes/pane-session/state/pane-reading.ts";

const ModelDiagram = lazy(async () => {
	const module =
		await import("#ui/architecture-drawing/model-reader/reading/components/ModelDiagram.tsx");
	return { default: module.ModelDiagram };
});
const NO_MISSING_SUBJECTS: readonly string[] = Object.freeze([]);
type Playback = NonNullable<Model["playback"]>;
type Reading = Playback["walkthrough"]["beats"][number]["reading"];

/**
 * What a beat's picture shows. A beat keeps no lens: its author saw every relationship, so it
 * reads through all, with the kinds it hid.
 * @param reading The beat's reading.
 * @returns Its filters.
 */
function beatFilters(reading: Reading) {
	return { lens: allLens(), hideKinds: reading.filters.relationships, hideEffects: [] };
}
type Picture = Parameters<NonNullable<ComponentProps<typeof ModelDiagram>["onPresentation"]>>[0];

interface WalkthroughProps {
	vault: string;
	model: Model;
	reducedMotion: boolean;
	onLeave: () => void;
	driven?: DrivenPlace | null | undefined;
	/** The step a presentation opens at, counted from zero. */
	beat?: number | undefined;
	onReading?: (reading: PaneReading | null) => void;
	/** What the shell lays over the picture, such as the voice and its words. */
	overlay?: ReactNode;
	narration?: SemanticPresentationProps["narration"];
}

/**
 * Present complete authored readings through the existing diagram and caption owners.
 * @param props The captured architecture and its resolved narrative.
 * @returns A single beat without changing the ordinary reading address.
 */
function ModelWalkthrough(props: WalkthroughProps): JSX.Element {
	const playback = props.model.playback;
	if (playback === undefined)
		return (
			<output role="alert">The walkthrough is unavailable. Reopen its retained reading.</output>
		);
	return <NarrativePresentation {...props} playback={playback} />;
}

/**
 * Share manual, recorded, and replayed positions through the existing walkthrough owner.
 * @param props The resolved playback and immutable model.
 * @returns The authored beat or its explicit recovery.
 */
function NarrativePresentation(props: WalkthroughProps & { playback: Playback }): JSX.Element {
	const { model: capture, playback } = props;
	const [picture, setPicture] = useState<Picture>(null);
	const { caption, position, reading, key, unavailable } = useWalkthroughBeat(
		capture,
		playback,
		props.driven,
		props.beat,
	);
	const index = position.beatIndex;
	const available = unavailable === null;
	const model = useMemo(() => playbackReading(capture, index), [capture, index]);
	const projection = useMemo(
		() => projectionOf(model, reading, model.comparison && playbackReading(capture, index - 1)),
		[model, reading, capture, index],
	);
	const selection = useModelSelection(projection, reading.selection, key);
	const location = useMemo(
		() => ({
			state: null,
			checkpoint: model.checkpoint?.id ?? null,
			against: null,
			subject: null,
			scope: reading.scope ?? null,
			focus: reading.focus,
			expand: [],
			filters: beatFilters(reading),
			grammar: reading.grammar,
			flow: reading.flow ?? null,
		}),
		[reading, model.checkpoint?.id],
	);
	const request = useMemo(
		() => ({
			model,
			projection,
			reading: location,
			grammar: available ? drawableGrammar(reading.grammar, projection) : null,
			settled: true,
			presentation: { key, subjects: beatSubjects(reading, model) },
		}),
		[model, projection, location, available, reading, key],
	);
	const accepted = useAcceptedScene(request, selection.ids);
	const presentation = useMemo(
		() =>
			index < 0
				? null
				: {
						walkthrough: playback.walkthrough.id,
						beat: index,
						of: caption.beats.length,
						arrived: picture?.key === key && picture.arrived,
						answering: position.answering,
					},
		[index, playback.walkthrough.id, caption.beats.length, picture, key, position.answering],
	);
	const reporting = useMemo(
		() => ({
			ready: picture?.key === key || !available,
			presentation: audiblePresentation(presentation, props.narration),
			onReading: props.onReading,
		}),
		[picture, key, available, presentation, props.narration, props.onReading],
	);
	useModelExplanation(props.vault, capture, location, accepted.selected, reporting);
	const ignore = useCallback((): void => {}, []);
	const { scene } = accepted;
	const legend = useMemo(
		() => (available && scene !== null ? <BeatLegend scene={scene} /> : null),
		[available, scene],
	);
	return (
		<div
			data-slot="model-walkthrough"
			data-revision={model.revision.digest}
			data-scope={reading.scope ?? ""}
			data-grammar={reading.grammar}
			className="flex min-h-0 flex-1"
		>
			<div className="relative flex min-w-0 flex-1 flex-col">
				<BeatStage
					accepted={accepted}
					selection={selection}
					reducedMotion={props.reducedMotion}
					onPresentation={setPicture}
					onOpen={ignore}
				/>
				{!available && <UnavailableBeat status={unavailable} />}
				<PictureOverlay overlay={props.overlay} clearOfSidebar={false} />
			</div>
			{index >= 0 && (
				<SemanticPresentation
					walkthrough={caption}
					index={index}
					missing={NO_MISSING_SUBJECTS}
					onGo={position.goTo}
					onLeave={props.onLeave}
					narration={drawnNarration(props.narration, presentation, available)}
					legend={legend}
				/>
			)}
		</div>
	);
}

/**
 * Keep both sides of a change in view, even when the beat selects just the new endpoint.
 * @param reading The authored focus.
 * @param model The target with this transition's comparison.
 * @returns Subjects the camera should frame.
 */
function beatSubjects(reading: Reading, model: Model) {
	if (!model.comparison || !reading.selection.length) return reading.selection;
	const changes = model.comparison.subjects.filter((subject) => subject.kind !== "unchanged");
	return [...reading.selection, ...changes.map((subject) => subject.id)];
}

/**
 * One surface and one camera for a whole presentation, so each beat glides from the last.
 * @param props The accepted beat and what the diagram reports.
 * @param props.accepted The beat on screen and the beat on its way.
 * @param props.selection The beat's selection.
 * @param props.reducedMotion Whether the person asked for no motion.
 * @param props.onPresentation Told whether the beat has arrived.
 * @param props.onOpen Ignored: a presentation stays on its beats.
 * @returns The diagram, once a beat is drawn, and any failure to draw one.
 */
function BeatStage(
	props: Pick<ComponentProps<typeof ModelDiagram>, "onPresentation" | "onOpen"> & {
		accepted: ReturnType<typeof useAcceptedScene>;
		selection: ReturnType<typeof useModelSelection>;
		reducedMotion: boolean;
	},
): JSX.Element {
	const { accepted, selection, reducedMotion } = props;
	const { scene, failure } = accepted;
	const camera = usePictureCamera(reducedMotion);
	return (
		<>
			<Suspense fallback={null}>
				{scene !== null && (
					<ModelDiagram
						scene={scene}
						camera={camera}
						pending={accepted.pending}
						leaving={null}
						selected={accepted.selected}
						onSelect={selection.select}
						onSelectMany={selection.selectMany}
						onOpen={props.onOpen}
						reducedMotion={reducedMotion}
						onPresentation={props.onPresentation}
					/>
				)}
			</Suspense>
			{failure !== null && (
				<output role="alert" className="text-body absolute inset-x-0 top-0 z-10 p-8">
					{failure.message}
				</output>
			)}
		</>
	);
}

/**
 * Explain the marks of the accepted beat using the appearances from its picture.
 * @param props The accepted beat.
 * @param props.scene The beat on screen.
 * @returns The read-only legend.
 */
function BeatLegend(props: { readonly scene: AcceptedScene }): JSX.Element {
	const { scene } = props;
	const { model, projection, picture, reading } = scene;
	const appearances = useSceneAppearances(scene);
	const look = useMemo(() => kindLookOf(model.policy, appearances), [model.policy, appearances]);
	return (
		<ModelLegend
			model={model}
			projection={projection}
			picture={picture.legend}
			look={look}
			filters={reading.filters}
		/>
	);
}

/**
 * Project one complete beat through the existing architecture and flow readers.
 * @param model The immutable captured architecture.
 * @param reading The authored reading instructions.
 * @param previous The preceding reading when this beat switches targets.
 * @returns The diagram content for that beat.
 */
function projectionOf(model: Model, reading: Reading, previous?: Model) {
	const structural = projectModel(
		model,
		reading.scope ?? null,
		reading.focus.length === 0 ? null : reading.focus,
		beatFilters(reading),
		previous,
		reading.visibility,
	);
	const flow = structural.depicted.flows.find((entry) => entry.id === reading.flow);
	return reading.grammar === "architecture" || flow === undefined
		? structural
		: projectFlow(structural, flow);
}

/**
 * Keep a missing beat explicit without drawing another reading in its place.
 * @param props The unavailable beat diagnostics.
 * @param props.status The resolved beat status.
 * @returns Recovery instructions while the stepping controls remain available.
 */
function UnavailableBeat({ status }: { status: Playback["beats"][number] }): JSX.Element {
	const diagnostics = new Map(status.diagnostics.map((entry) => [JSON.stringify(entry), entry]));
	return (
		<div
			role="alert"
			data-slot="model-walkthrough-unavailable"
			className="text-body bg-background absolute inset-0 z-10 space-y-4 p-8"
		>
			<h3 className="text-title font-semibold">This step is unavailable</h3>
			{[...diagnostics].map(([key, diagnostic]) => (
				<p key={key}>
					{diagnostic.message} {diagnostic.recovery}
				</p>
			))}
		</div>
	);
}

export { ModelWalkthrough };

/**
 * Hold a step's arrival while voice connects. The server hands a step to the voice model once the
 * pane says that it arrived, and a step handed over before the voice can be heard is lost.
 * @param presentation The beat on screen and its arrival.
 * @param narration What the shell offers this pane.
 * @returns The position to report.
 */
function audiblePresentation(
	presentation: PaneReading["presentation"],
	narration: WalkthroughProps["narration"],
): PaneReading["presentation"] {
	return presentation == null || narration?.starting !== true
		? presentation
		: { ...presentation, arrived: false };
}

/**
 * Offer narration only when the pane can publish its captured architecture.
 * @param narration The existing voice action and availability.
 * @param presentation The reported beat and its arrival.
 * @param available Whether the authored beat can be drawn.
 * @returns The same action with a visible drawing hold when needed.
 */
function drawnNarration(
	narration: WalkthroughProps["narration"],
	presentation: PaneReading["presentation"],
	available: boolean,
): WalkthroughProps["narration"] {
	if (narration === undefined || (presentation?.arrived === true && available)) return narration;
	return { ...narration, held: "Wait for this step to finish drawing." };
}
