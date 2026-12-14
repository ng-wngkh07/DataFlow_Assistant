import { readdir, readFile, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants } from "node:zlib";

const dir = fileURLToPath(new URL("../dist/assets", import.meta.url));
for (const name of await readdir(dir)) {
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
