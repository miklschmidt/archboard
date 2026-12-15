// The entry of the pull request action. It reads the architecture at the base and at the head of
// the pull request, then the proposal, its plan and its footprint, keeps one text comment on the
// pull request up to date, or writes the comment's text to the report file instead, and fails the
// step when the configuration says changes outside the plan block. Only existing CLI commands read
// the architecture: `model proposals`, `model read` and `model footprint`. Node runs this file as
// it is.

/* oxlint-disable archboard/absolute-imports -- actions/ has no # imports; sibling imports stay relative */
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { noVaultComment, planProblem, pullRequestComment } from "./comment.ts";
import type { PullRequestReport } from "./comment.ts";
import { addWorktree, archboard, firstLine, readContext } from "./context.ts";
import type { Context } from "./context.ts";
import { readFootprint, unmappedFiles } from "./footprint.ts";
import { upsertComment } from "./github.ts";
import type { PostResult } from "./github.ts";
import { folderUrl } from "./links.ts";
import { mermaidCharts, parseBodyMarker } from "./marker.ts";
import { chooseState, decideOutOfPlan } from "./plan.ts";
import type { ModelState, OutOfPlanStatus, StateChoice } from "./plan.ts";
import { proposalPlan } from "./proposal-plan.ts";
import type { Buckets, ModelReading, ProposalPlan } from "./proposal-plan.ts";
import { input, parseJson, run } from "../shared/process.ts";
import { annotationLine, outputLines } from "../shared/workflow-commands.ts";

/** A diagnostic of a refusal of `model proposals`. */
interface ProposalsDiagnostic {
	readonly code?: string;
	readonly file?: string;
	readonly message?: string;
}

/** What `model proposals` says that this action reads. */
interface ProposalsReading {
	readonly success?: boolean;
	readonly code?: string;
	readonly error?: string;
	readonly diagnostics?: readonly ProposalsDiagnostic[];
	readonly states?: readonly ModelState[];
	readonly vault?: { readonly path: string };
}

/** Where the base's and the head's vaults are. */
interface Trees {
	/** The vault at the base commit. */
	readonly baseDir: string;
	/** The root of the checkout of the base commit. */
	readonly baseRoot: string;
	/** The vault at the head commit. */
	readonly headDir: string;
	/** The root of the checkout of the head commit. */
	readonly headRoot: string;
}

/** The plan of a pull request with no proposal. */
const NO_PLAN: ProposalPlan = {
	comparison: [],
	named: new Map(),
	baseOnlyBindings: new Set(),
	added: new Map(),
};

/**
 * Whether a checkout holds a vault. A checkout uses only the vault at its root.
 * @param root The root of the checkout.
 * @returns True when it holds one.
 */
function holdsVault(root: string): boolean {
	return existsSync(join(root, ".archboard", "vault"));
}

/**
 * Read one complete model, keeping a refusal distinct from an empty architecture.
 * @param context The run.
 * @param directory The vault to read.
 * @param state The state, or Current when absent.
 * @returns The model when the command succeeded with a model reading, else why it did not.
 */
function readModel(
	context: Context,
	directory: string,
	state?: ModelState,
): { model: ModelReading } | { reason: string } {
	const result = archboard(context, directory, [
		"model",
		"read",
		...(state === undefined ? [] : ["--state", state.id]),
	]);
	const answer: (ModelReading & ProposalsReading) | undefined = parseJson(result.stdout);
	return result.exitCode === 0 && answer?.modules !== undefined
		? { model: answer }
		: { reason: refusalOf(answer, result.stderr) };
}

/**
 * The plan of the proposal: what it changes against the base's Current. A base without a vault,
 * such as that of the pull request that adds the first vault, has an empty Current.
 * @param context The run.
 * @param trees Where the base's and the head's vaults are.
 * @param state The proposal, if the pull request carries one.
 * @returns The plan, empty for no proposal, or why the comparison could not be read.
 */
function readPlan(
	context: Context,
	trees: Trees,
	state: ModelState | undefined,
): { plan: ProposalPlan; note?: string } {
	if (state === undefined) return { plan: NO_PLAN };
	const base = holdsVault(trees.baseRoot) ? readModel(context, trees.baseDir) : { model: {} };
	if ("reason" in base) return uncompared("base", base.reason);
	const head = readModel(context, trees.headDir, state);
	if ("reason" in head) return uncompared("head", head.reason);
	return { plan: proposalPlan(base.model, head.model) };
}

/**
 * The plan of a proposal that could not be compared, and why.
 * @param side The commit whose model could not be read.
 * @param reason What the CLI said.
 * @returns An empty plan and the note that says why.
 */
function uncompared(side: "base" | "head", reason: string): { plan: ProposalPlan; note: string } {
	const note = `The proposal could not be compared, because the model at the ${side} could not be read: ${reason}.`;
	return { plan: NO_PLAN, note };
}

/**
 * Put the plan check in the log as an annotation.
 * @param report The report.
 */
function annotatePlan(report: PullRequestReport): void {
	annotateUnavailable(report);
	annotateCharts(report);
	annotateUnmapped(report.unmapped ?? []);
	const outside = report.buckets?.outsidePlan ?? [];
	annotateFound(
		report.outOfPlan.status,
		"Archboard plan",
		`${String(outside.length)} module(s) changed outside the plan: ${outside.join(", ")}.`,
	);
	const preexisting = report.buckets?.preexisting ?? [];
	annotateFound(
		report.preexisting.status,
		"Archboard preexisting",
		`${String(preexisting.length)} module(s) that the proposal adds bind no code that the pull request adds: ${preexisting.join(", ")}.`,
	);
}

/**
 * Annotate each unmapped addition without changing the plan decision.
 * @param files Repository-relative paths.
 */
function annotateUnmapped(files: readonly string[]): void {
	for (const file of files) {
		const warning = annotationLine(
			"warning",
			{ file, title: "Archboard unmapped code" },
			"No part maps this new file. Review its binding or name its container in the proposal.",
		);
		process.stdout.write(`${warning}\n`);
	}
}

/**
 * Warn in the log about Mermaid charts in the `archboard-pr` section of the description.
 * @param report The report.
 */
function annotateCharts(report: PullRequestReport): void {
	if (report.mermaidCharts === 0) return;
	const text = `The archboard-pr section of the description draws ${String(report.mermaidCharts)} Mermaid chart(s). Model each flow and draw it with archboard model render --flow.`;
	process.stdout.write(`${annotationLine("warning", { title: "Archboard charts" }, text)}\n`);
}

/**
 * Put what a check found in the log, at the level its decision gives.
 * @param status The check's decision.
 * @param title The annotation's title.
 * @param text What the check found.
 */
function annotateFound(status: OutOfPlanStatus, title: string, text: string): void {
	const levels = { warn: "warning", fail: "error", overridden: "notice" } as const;
	if (status === "warn" || status === "fail" || status === "overridden") {
		process.stdout.write(`${annotationLine(levels[status], { title }, text)}\n`);
	}
}

/**
 * Whether a check fails the step.
 * @param report The report.
 * @returns True when the plan check or the check of added modules fails.
 */
function failed(report: PullRequestReport): boolean {
	return report.outOfPlan.failed || report.preexisting.failed;
}

/**
 * Why the plan could not be checked, first reason first.
 * @param report The report.
 * @returns A sentence.
 */
function uncheckedReason(report: PullRequestReport): string {
	return (
		planProblem(report.choice) ??
		report.comparisonNote ??
		report.footprintNote ??
		"The plan could not be checked."
	);
}

/**
 * Make an unavailable plan check visible in the workflow log.
 * @param report The report.
 */
function annotateUnavailable(report: PullRequestReport): void {
	const unjudged = new Set(["unjudged", "unjudged-overridden"]);
	if (!unjudged.has(report.outOfPlan.status) && !unjudged.has(report.preexisting.status)) return;
	const level = failed(report) ? "error" : "warning";
	process.stdout.write(
		`${annotationLine(level, { title: "Archboard plan" }, uncheckedReason(report))}\n`,
	);
}

/**
 * Write the comment to the job summary, where it stays when the comment cannot be posted.
 * @param markdown The comment.
 */
function writeSummary(markdown: string): void {
	const summary = input("GITHUB_STEP_SUMMARY", "");
	if (summary !== "") appendFileSync(summary, `${markdown}\n`);
}

/**
 * Register the checkouts that the vault's bindings name.
 * @param context The run.
 * @returns A message when a checkout could not be registered.
 */
function registerCheckouts(context: Context): string | undefined {
	for (const directory of [context.directory, ...context.extraCheckouts]) {
		const result = run(context.cli, ["repo", "add", directory]);
		if (result.exitCode !== 0) {
			return `archboard repo add ${directory} failed: ${firstLine(result.stderr)}`;
		}
	}
	return undefined;
}

/**
 * Judge the footprint against the plan: the modules changed outside it, and the modules it adds
 * whose bound code the pull request does not add.
 * @param context The run.
 * @param choice The proposal, or why there is none.
 * @param buckets The footprint, if it was read.
 * @returns Both decisions.
 */
function judge(context: Context, choice: StateChoice, buckets: Buckets | undefined) {
	// A proposal that the pull request names and the model lacks, several drafts and no name, or
	// proposals that cannot be read: each is a plan that cannot be checked.
	const unchecked = planProblem(choice) !== undefined;
	const lists = buckets ?? { outsidePlan: [], preexisting: [] };
	const facts = {
		hasProposal: choice.state !== undefined || unchecked,
		judgeable: buckets !== undefined && !unchecked,
		labels: context.labels,
		overrideLabel: context.overrideLabel,
	};
	return {
		outOfPlan: decideOutOfPlan({
			...facts,
			mode: context.mode,
			outside: lists.outsidePlan,
		}),
		preexisting: decideOutOfPlan({
			...facts,
			mode: context.preexistingMode,
			outside: lists.preexisting,
		}),
	};
}

/**
 * The address of the vault folder on GitHub at the head commit.
 * @param context The run.
 * @param trees Where the head's vault is.
 * @param vault The vault's path in the head checkout, as `model proposals` names it.
 * @returns The address, or undefined when the answer named no vault.
 */
function vaultAddress(
	context: Context,
	trees: Trees,
	vault: string | undefined,
): string | undefined {
	return vault === undefined
		? undefined
		: folderUrl(context.hosting, context.headSha, relative(trees.headRoot, vault));
}

/**
 * Build the report of a pull request.
 * @param context The run.
 * @param trees Where the base's and the head's vaults are.
 * @param proposals What `model proposals` said at the head.
 * @returns The report.
 */
function buildReport(
	context: Context,
	trees: Trees,
	proposals: ProposalsReading,
): PullRequestReport {
	const choice = chooseState(
		context.stateInput,
		parseBodyMarker(context.body),
		proposals.states ?? [],
	);
	const { plan, note } = readPlan(context, trees, choice.state);
	const footprint =
		note !== undefined
			? {
					answer: undefined,
					buckets: undefined,
					note: "The footprint was not judged because the proposal could not be compared.",
				}
			: readFootprint(context, trees.headDir, choice.state, plan);
	// A lone draft can belong to another branch. Keep its normal plan report, but
	// use Current and any adoption since the merge base for the opt-in warning.
	const implicit = choice.source === "only-draft" && context.unmappedCodeRoots.length > 0;
	const unmapped = implicit
		? unmappedFiles(
				context,
				readFootprint(context, trees.headDir, undefined, NO_PLAN).answer,
				NO_PLAN,
			)
		: unmappedFiles(context, footprint.answer, plan);
	return {
		choice,
		unmapped,
		comparison: plan.comparison,
		comparisonNote: note,
		buckets: footprint.buckets,
		footprintNote: footprint.note,
		...judge(context, choice, footprint.buckets),
		overrideLabel: context.overrideLabel,
		mermaidCharts: mermaidCharts(context.body),
		vaultUrl: vaultAddress(context, trees, proposals.vault?.path),
	};
}

/**
 * Hand the report over. With a report file, write the report there and name the file in the
 * `report` output, and touch no comment. Otherwise write it to the job summary and post it as
 * the comment, unless a later push moved the pull request on, and say so when it cannot be posted.
 * @param context The run.
 * @param markdown The comment's Markdown, which carries the marker.
 * @param create False to only update an earlier comment, and create none.
 */
async function publish(context: Context, markdown: string, create: boolean): Promise<void> {
	if (context.reportFile !== undefined) {
		mkdirSync(dirname(context.reportFile), { recursive: true });
		writeFileSync(context.reportFile, markdown);
		const outputs = input("GITHUB_OUTPUT", "");
		if (outputs !== "") appendFileSync(outputs, outputLines({ report: context.reportFile }));
		return;
	}
	writeSummary(markdown);
	reportPost(
		await upsertComment(context.access, context.number, markdown, context.headSha, create),
	);
}

/**
 * Say what came of the comment when it was not posted.
 * @param result What posting it came to.
 */
function reportPost(result: PostResult): void {
	if ("failure" in result) warnUnposted(result.failure);
	if ("stopped" in result) process.stdout.write(`::notice::${result.stopped}\n`);
}

/**
 * Say that GitHub refused the comment.
 * @param failure Why.
 */
function warnUnposted(failure: string): void {
	const text = `The comment was not posted: ${failure}. The report is in the job summary.`;
	process.stdout.write(`${annotationLine("warning", { title: "Archboard" }, text)}\n`);
}

/**
 * Remove the commits checked out beside the workspace, and the checkouts the CLI registered for them.
 * @param context The run.
 */
function cleanUp(context: Context): void {
	for (const name of ["base", "head"]) {
		const folder = join(context.scratch, name);
		run(context.cli, ["repo", "forget", folder], { cwd: context.directory });
		run("git", ["-C", context.directory, "worktree", "remove", "--force", folder]);
	}
	run(context.cli, ["stop"], { cwd: context.directory });
	rmSync(context.scratch, { recursive: true, force: true });
}

/**
 * The report of a pull request whose proposals at the head could not be read. It replaces an
 * earlier comment, so a report of an older head never stands for this one, and in fail mode it
 * fails the step, as any plan that cannot be checked does.
 * @param context The run.
 * @param reason Why the proposals could not be read.
 * @returns The report.
 */
function unreadableReport(context: Context, reason: string): PullRequestReport {
	const choice = { source: "unreadable", reason } as const;
	return {
		choice,
		comparison: [],
		...judge(context, choice, undefined),
		overrideLabel: context.overrideLabel,
		mermaidCharts: mermaidCharts(context.body),
	};
}

/**
 * Why `model proposals` gave no usable answer: the refusal it printed with its first diagnostic,
 * else its first line on standard error.
 * @param answer The answer, when it printed one.
 * @param stderr What it wrote on standard error.
 * @returns The reason, without a closing period.
 */
function refusalOf(answer: ProposalsReading | undefined, stderr: string): string {
	if (answer?.code === undefined) return withoutPeriod(firstLine(stderr));
	const error = answer.error === undefined ? "" : `: ${withoutPeriod(answer.error)}`;
	return `${answer.code}${error}${diagnosticDetail(answer.diagnostics?.[0])}`;
}

/**
 * A diagnostic of a refusal, in brackets.
 * @param diagnostic The diagnostic, if any.
 * @returns Its code, file and first line of message, or an empty string.
 */
function diagnosticDetail(diagnostic: ProposalsDiagnostic | undefined): string {
	if (diagnostic?.message === undefined) return "";
	const where = [diagnostic.code, diagnostic.file].filter(Boolean).join(" in ");
	return ` (${where === "" ? "" : `${where}: `}${withoutPeriod(firstLine(diagnostic.message))})`;
}

/**
 * A text without its closing period, to be placed inside a sentence.
 * @param text The text.
 * @returns The text.
 */
function withoutPeriod(text: string): string {
	return text.replace(/\.$/u, "");
}

/**
 * Say that the head holds no vault, and replace an earlier comment so that its report of an older
 * head never stands for this one.
 * @param context The run.
 */
async function reportNoVault(context: Context): Promise<void> {
	process.stdout.write(
		"::notice::The head commit holds no Archboard vault, so there is nothing to report.\n",
	);
	await publish(context, noVaultComment(context.headSha), false);
}

/**
 * Report on the pull request, with the commits checked out.
 * @param context The run.
 * @param trees Where the base's and the head's vaults are.
 * @returns The exit status of this step.
 */
async function reportOn(context: Context, trees: Trees): Promise<number> {
	if (!holdsVault(trees.headRoot)) {
		await reportNoVault(context);
		return 0;
	}
	const result = archboard(context, trees.headDir, ["model", "proposals"]);
	const answer: ProposalsReading | undefined = parseJson(result.stdout);
	const report =
		result.exitCode !== 0 || answer === undefined || answer.success === false
			? unreadableReport(context, refusalOf(answer, result.stderr))
			: buildReport(context, trees, answer);
	annotatePlan(report);
	await publish(context, pullRequestComment(report), true);
	return failed(report) ? 1 : 0;
}

/**
 * Report on the pull request.
 * @returns The exit status of this step.
 */
async function main(): Promise<number> {
	const context = await readContext();
	const refusal = registerCheckouts(context);
	if (refusal !== undefined) throw new Error(refusal);
	try {
		return await reportOn(context, {
			baseDir: addWorktree(context, "base", context.baseSha),
			baseRoot: join(context.scratch, "base"),
			headDir: addWorktree(context, "head", context.headSha),
			headRoot: join(context.scratch, "head"),
		});
	} finally {
		cleanUp(context);
	}
}

try {
	process.exitCode = await main();
} catch (error) {
	const text = error instanceof Error ? error.message : String(error);
	process.stdout.write(`${annotationLine("error", { title: "Archboard" }, text)}\n`);
	process.exitCode = 2;
}
