// Which other changed parts each changed part holds (TASK-622). A part bound to a directory, or to
// a .csproj project, changes with every part bound inside it. When the parts inside bind each file
// that it changed, its own change says nothing that theirs does not, and `model footprint
// --fail-outside` and the pull-request Action judge the parts inside instead. When it changed a
// file that only it binds, it changed in its own right and holds nothing. Pure.

import { bindingPathOf, filesOfBinding } from "@archboard/code-binding/bindings";
import { normalizeBoundPath } from "#runtime/history-lens/operations/commits.ts";
import type { FootprintPart } from "#shared/protocol/footprint.ts";

/** A binding's location, whether its module changed or not. */
type BoundPart = Pick<FootprintPart, "repo" | "path">;

/**
 * The scope of a binding: its path in one spelling, or a project file's directory.
 * @param path The binding path as the footprint lists it.
 * @returns The scope, or undefined when the path leaves the repository.
 */
function scopeOf(path: string): string | undefined {
	const normalized = normalizeBoundPath(path);
	return normalized === undefined ? undefined : bindingPathOf(normalized);
}

/**
 * Whether one binding's scope holds another binding strictly below it.
 * @param outer The part that may be bound to a directory.
 * @param inner The other part.
 * @returns True when `inner` is below `outer`'s scope in the same repository.
 */
function holds(outer: BoundPart, inner: BoundPart): boolean {
	const scope = scopeOf(outer.path);
	const path = scopeOf(inner.path);
	if (outer.repo !== inner.repo || scope === undefined || path === undefined) return false;
	return path !== scope && (scope === "" || path.startsWith(`${scope}/`));
}

/** A changed part, with the files that the range changed, under each name. */
type ChangedPart = FootprintPart & {
	readonly files: readonly string[];
	readonly addedFiles: ReadonlySet<string>;
};

/**
 * Changed files that no narrower binding contains.
 * @param outer The part whose files to read.
 * @param bindings The bindings to exclude.
 * @returns The files bound only by the outer part.
 */
function filesOutsideBindings(outer: ChangedPart, bindings: readonly BoundPart[]): string[] {
	const scope = scopeOf(outer.path);
	if (scope === undefined) return [];
	const scopes = bindings
		.filter((part) => holds(outer, part))
		.flatMap((part) => scopeOf(part.path) ?? []);
	return filesOfBinding(scope, outer.files).filter((file) =>
		scopes.every((one) => filesOfBinding(one, [file]).length === 0),
	);
}

/**
 * The other changed parts that a part holds, when they bind each file that it changed in its own
 * binding.
 * @param outer The part.
 * @param changed Every changed part.
 * @param bindings Every binding in the selected model.
 * @returns The changed part with its own files and the ids it holds.
 */
function withFiles(
	outer: ChangedPart,
	changed: readonly ChangedPart[],
	bindings: readonly BoundPart[],
): FootprintPart {
	const { files: _files, addedFiles, ...listed } = outer;
	const inner = changed.filter((part) => part !== outer && holds(outer, part));
	return {
		...listed,
		holds: filesOutsideBindings(outer, inner).length > 0 ? [] : inner.map((one) => one.subject.id),
		ownFiles: filesOutsideBindings(outer, bindings).map((path) => ({
			path,
			added: addedFiles.has(path),
		})),
	};
}

/**
 * The changed parts, each with the other changed parts that it holds.
 * @param changed Every changed part, in any repository, with its changed files.
 * @param bindings Every binding in the selected model, including unchanged modules.
 * @returns The parts in the same order, each with the ids of those it holds.
 */
function withHeld(
	changed: readonly ChangedPart[],
	bindings: readonly BoundPart[],
): FootprintPart[] {
	return changed.map((one) => withFiles(one, changed, bindings));
}

export { withHeld, type ChangedPart };
