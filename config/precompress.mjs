import { readdir, readFile, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants } from "node:zlib";

const dir = fileURLToPath(new URL("../dist/assets", import.meta.url));
for (const name of await readdir(dir)) {
	if (![".js", ".css", ".wasm"].includes(extname(name))) continue;
	const path = join(dir, name);
	const compressed = brotliCompressSync(await readFile(path), {
		params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
	});
	await writeFile(path + ".br", compressed);
}
