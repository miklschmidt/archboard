// The check that the CLI and every open canvas read carries the structure
// warnings of the model it read, and they name the subject and its file.

import { afterAll, expect, test } from "bun:test";
import type { Server } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { defaultSemanticPolicy, vaultCheckSchema } from "@archboard/model/policy";
import { readArchitectureModel } from "@archboard/model/store-read";
import { retainArchitectureCheckpoint } from "@archboard/model/store-write";
import { mountArchitectureConfigurationRoutes } from "#server/http/handlers/reads/routes/configuration-routes.ts";

const scratch = mkdtempSync(join(tmpdir(), "archboard-configuration-routes-"));
const vault = join(scratch, ".archboard", "vault");
const listening: Server[] = [];

afterAll(() => {
	for (const http of listening) http.close();
	rmSync(scratch, { recursive: true, force: true });
});

function writeModule(name: string, fields: Record<string, unknown>): void {
	writeFileSync(
		join(vault, `${name}.module.json`),
		JSON.stringify({
			schemaVersion: 2,
			id: `Shop#${name}`,
			name,
			kind: "module",
			order: 0,
			outgoing: [],
			...fields,
		}),
	);
}

async function semanticCheck(directory: string, state?: string) {
	const app = express();
	mountArchitectureConfigurationRoutes(app);
	const http = await new Promise<Server>((resolve) => {
		const started = app.listen(0, "127.0.0.1", () => resolve(started));
	});
	listening.push(http);
	const address = http.address();
	if (address === null || typeof address === "string") throw new Error("no port");
	const query = new URLSearchParams({
		vault: directory,
		...(state === undefined ? {} : { state }),
	});
	const answer = await fetch(`http://127.0.0.1:${address.port}/api/vault/check?${query}`);
	return vaultCheckSchema().parse(await answer.json()).diagnostics;
}

test("the semantic check warns on a pass-through and unbound container and an unconnected root", async () => {
	mkdirSync(join(vault, ".archboard"), { recursive: true });
	writeFileSync(join(vault, ".archboard/config.yaml"), Bun.YAML.stringify(defaultSemanticPolicy()));
	writeFileSync(
		join(vault, "model.json"),
		JSON.stringify({
			schemaVersion: 1,
			id: "Shop",
			name: "Shop",
			current: { id: "Current", name: "Built" },
		}),
	);
	writeModule("Box", {});
	writeModule("Part", {
		parent: "Shop#Box",
		binding: { repo: "github.com/test/shop", path: "src/a.ts" },
	});
	writeModule("Alone", { order: 1 });

	const diagnostics = await semanticCheck(vault);
	const warnings = [
		["warning", "CONTAINER_PASS_THROUGH", "Shop#Box"],
		["warning", "CONTAINER_UNBOUND", "Shop#Box"],
		["warning", "ROOT_UNCONNECTED", "Shop#Box"],
		["warning", "ROOT_UNCONNECTED", "Shop#Alone"],
	];
	expect(diagnostics.map(({ severity, code, subject }) => [severity, code, subject?.id])).toEqual(
		warnings,
	);
	const unbound = diagnostics.find(({ code }) => code === "CONTAINER_UNBOUND");
	expect(unbound?.suggestedBinding).toEqual({ repo: "github.com/test/shop", path: "src" });
	// A vault in the old format reads, read-only, and says so once.
	writeModule("Alone", { order: 1, schemaVersion: 1 });
	expect(
		(await semanticCheck(vault)).map(({ severity, code, subject }) => [
			severity,
			code,
			subject?.id,
		]),
	).toEqual([["warning", "UPGRADE_REQUIRED", undefined], ...warnings]);
});

test("the semantic check uses the narrative and targets of an exact snapshot", async () => {
	const root = join(scratch, "snapshot");
	const retainedVault = join(root, ".archboard/vault");
	mkdirSync(join(retainedVault, ".archboard"), { recursive: true });
	Bun.spawnSync(["git", "init", "--quiet", root]);
	for (const [key, value] of [
		["user.name", "Snapshot Author"],
		["user.email", "snapshot@example.test"],
		["commit.gpgsign", "false"],
	] as const)
		Bun.spawnSync(["git", "-C", root, "config", key, value]);
	writeFileSync(
		join(retainedVault, ".archboard/config.yaml"),
		Bun.YAML.stringify(defaultSemanticPolicy()),
	);
	writeFileSync(
		join(retainedVault, "model.json"),
		JSON.stringify({
			schemaVersion: 1,
			id: "Shop",
			name: "Shop",
			current: { id: "Current", name: "Built" },
		}),
	);
	const narrative = join(retainedVault, "rollout.walkthrough.json");
	writeFileSync(
		narrative,
		JSON.stringify({
			schemaVersion: 1,
			id: "Shop#Rollout",
			name: "Rollout",
			target: { state: "current" },
			beats: [
				{
					id: "Shop#Stage",
					title: "Stage",
					narrative: "Check the selected worker.",
					target: { state: "current" },
					reading: { grammar: "architecture", selection: ["Shop#Worker"] },
				},
			],
		}),
	);
	const live = readArchitectureModel(retainedVault);
	if (!live.success) throw new Error(JSON.stringify(live));
	const retained = await retainArchitectureCheckpoint(retainedVault, {
		target: "current",
		operationId: "snapshot-check",
		writer: "agent",
		doing: "Keep the rollout for the snapshot",
		expectedRevision: live.revision.digest,
		dependencies: [],
	});
	if (!retained.success) throw new Error(JSON.stringify(retained));
	rmSync(narrative);
	expect(await semanticCheck(retainedVault, retained.checkpoint.id)).toMatchObject([
		{ code: "WALKTHROUGH_SUBJECT_MISSING", path: "Shop#Stage" },
	]);
});
