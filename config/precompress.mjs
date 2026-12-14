import { createHash } from "node:crypto";
import { duckDbVersion, pins } from "../src/worker/duckdb-pins.ts";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants } from "node:zlib";

const dir = fileURLToPath(new URL("../dist/assets", import.meta.url));
const files = await readdir(dir);
const pkg = JSON.parse(await readFile(new URL("../node_modules/@duckdb/duckdb-wasm/package.json", import.meta.url), "utf8"));
if (pkg.version !== duckDbVersion) throw new Error("Review DuckDB mirror version and pins");
for (const [variant, pin] of Object.entries(pins)) {
	const candidates = files.filter(name => name.startsWith("duckdb-" + variant + "-") && name.endsWith(".wasm"));
	if (candidates.length !== 1) throw new Error("Missing or ambiguous DuckDB binary");
	const bytes = await readFile(join(dir, candidates[0]));
	if (bytes.length !== pin.size || createHash("sha256").update(bytes).digest("hex") !== pin.digest)
		throw new Error("DuckDB pin mismatch for " + variant);
}
for (const name of files) {
	if (![".js", ".css", ".wasm"].includes(extname(name))) continue;
	const path = join(dir, name);
	const content = await readFile(path);
	const compressed = brotliCompressSync(content, {
		params: {
			[constants.BROTLI_PARAM_QUALITY]: 11,
			// A 16 MiB window reuses more of DuckDB's repeated WASM sequences.
			[constants.BROTLI_PARAM_LGWIN]: name.endsWith(".wasm") ? 24 : 22,
			[constants.BROTLI_PARAM_SIZE_HINT]: content.length,
		},
	});
	await writeFile(path + ".br", compressed);
}
