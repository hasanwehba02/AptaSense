import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { buildApp, type AppDependencies } from "../src/app.js";

const unavailable = async (): Promise<never> => {
	throw new Error("OpenAPI export does not execute services");
};

const dependencies = {
	checkDatabase: async () => undefined,
	authenticateHuman: { authenticate: unavailable },
	orders: {
		create: unavailable,
		list: unavailable,
		get: unavailable,
		registerSample: unavailable,
		verifySample: unavailable,
		cancel: unavailable,
		close: unavailable,
	},
	station: {
		list: unavailable,
		getOrder: unavailable,
		getAttempt: unavailable,
	},
	attempts: {
		registerDevice: unavailable,
		setDeviceStatus: unavailable,
		createInitial: unavailable,
		createRetry: unavailable,
		list: unavailable,
		start: unavailable,
		fail: unavailable,
		cancel: unavailable,
	},
	authenticateDevice: { authenticate: unavailable },
	reader: { ingest: unavailable },
	processing: { reprocess: unavailable },
	results: {
		get: unavailable,
		addNote: unavailable,
		audit: unavailable,
		voidRun: unavailable,
	},
} as unknown as AppDependencies;

const outputPath = resolve("docs/openapi.json");
const app = await buildApp({ dependencies });
await app.ready();
const output = `${JSON.stringify(app.swagger(), null, 2)}\n`;
await app.close();

if (process.argv.includes("--check")) {
	const existing = await readFile(outputPath, "utf8").catch(() => "");
	if (existing !== output) {
		throw new Error("docs/openapi.json is stale; run pnpm openapi:export");
	}
} else {
	await writeFile(outputPath, output, "utf8");
}
