import type { Express } from "express";
import type { ArchitectureModelRead } from "@archboard/model/contract";
import { readArchitectureModel } from "@archboard/model/store-read";
import { queryString, requireVault, vaultOfRequest } from "@archboard/workbench/host";
import { readVaultConfiguration, structureDiagnostics } from "@archboard/model/vault-policy";

/** Why a vault opens read-only, as a successful reading says. */
type ReadOnly = Extract<ArchitectureModelRead, { success: true }>["readOnly"];
/**
 * The one warning of a vault in the old format. It reads, so the diagnostic warns: the upgrade
 * clears it.
 * @param readOnly Why the vault is read-only, if it is.
 * @returns The warning, or none.
 */
function upgradeWarning(readOnly: ReadOnly) {
	if (readOnly === undefined) return [];
	const { code, file, message, recovery } = readOnly;
	return [{ severity: "warning" as const, code, file, message: `${message} ${recovery}` }];
}
/**
 * Read canonical diagnostics, structure warnings and vocabulary without interpreting legacy boards
 * as live content. A `state` names the draft to check instead of the current architecture. A vault
 * in the old format warns once that it is read-only until it is upgraded.
 * @param app The server application.
 */
function mountArchitectureConfigurationRoutes(app: Express) {
	app.get("/api/vault/check", requireVault, async (req, res) => {
		const vault = vaultOfRequest(req);
		const state = queryString(req, "state")?.trim() || undefined;
		const model =
			state === undefined
				? readArchitectureModel(vault)
				: await readArchitectureModel(vault, undefined, undefined, { state });
		const policy = readVaultConfiguration(vault);
		const diagnostics = model.success
			? [
					...upgradeWarning(model.readOnly),
					...structureDiagnostics(model),
					...(await walkthroughDiagnostics(vault, model, state)),
				]
			: model.diagnostics.map((item) => ({ ...item, severity: "error" as const }));
		res.json({
			success: true,
			configurationFile: policy.file,
			configurationValid: policy.ok,
			policy: policy.configuration,
			fingerprint: policy.fingerprint,
			diagnostics,
		});
	});
}
export { mountArchitectureConfigurationRoutes };

/**
 * Check staged narratives with the same target resolution and diagnostics as playback.
 * @param vault The addressed vault.
 * @param model The current or explicitly requested catalogue.
 * @param state The original state selector for a mutable source.
 * @returns Findings at the affected beat or an unavailable target.
 */
async function walkthroughDiagnostics(
	vault: string,
	model: Extract<ArchitectureModelRead, { success: true }>,
	state: string | undefined,
) {
	const source = model.checkpoint === undefined ? { state } : { checkpoint: model.checkpoint.id };
	const staged = model.walkthroughs.filter((walk) =>
		walk.beats.some((beat) => beat.target !== undefined),
	);
	const results = await Promise.all(
		staged.map(async (walk) => {
			const result = await readArchitectureModel(vault, undefined, undefined, {
				...source,
				walkthrough: walk.id,
			});
			if (!result.success)
				return result.diagnostics.map((item) => ({ ...item, severity: "error" as const }));
			return result.playback!.beats.flatMap((beat) =>
				beat.diagnostics.map((item) => ({
					...item,
					severity: "error" as const,
					path: beat.id,
					message: [item.message, ...(item.subjects ?? []), item.recovery].join(" "),
				})),
			);
		}),
	);
	return results.flat();
}
