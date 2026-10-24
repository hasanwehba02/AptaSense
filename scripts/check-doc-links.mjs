import { access, readdir, readFile } from "node:fs/promises";
import { dirname, extname, resolve } from "node:path";

async function markdownFiles(directory) {
	const entries = await readdir(directory, { withFileTypes: true });
	const nested = await Promise.all(entries.map(async (entry) => {
		const path = resolve(directory, entry.name);
		return entry.isDirectory() ? markdownFiles(path) : extname(path) === ".md" ? [path] : [];
	}));
	return nested.flat();
}

const files = [resolve("README.md"), ...(await markdownFiles(resolve("docs"))), ...(await markdownFiles(resolve("mock-hospital")))];
const failures = [];
for (const file of files) {
	const text = await readFile(file, "utf8");
	for (const match of text.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
		const raw = match[1].trim().replace(/^<|>$/g, "");
		if (/^(?:https?:|mailto:|#)/.test(raw)) continue;
		const target = decodeURIComponent(raw.split("#", 1)[0]);
		if (!target) continue;
		await access(resolve(dirname(file), target)).catch(() => failures.push(`${file}: ${raw}`));
	}
}
if (failures.length) {
	console.error(`Broken local documentation links:\n${failures.join("\n")}`);
	process.exitCode = 1;
} else {
	console.log(`Checked ${files.length} Markdown files: no broken local links.`);
}
