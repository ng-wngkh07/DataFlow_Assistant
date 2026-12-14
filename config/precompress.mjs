import { buildFunnelPage } from "./funnel-page.mjs";
import { createHash } from "node:crypto";
import { duckDbVersion, pins } from "../src/worker/duckdb-pins.ts";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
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
// Keep the optional launch page outside the default static root.
const workers = files.filter(name => /^dataflow\.worker-[\w-]{8}\.js$/.test(name));
if (workers.length !== 1) throw new Error("Expected one DataFlow worker");
const html = await readFile(join(dir, "..", "index.html"), "utf8");
const host = join(dir, "..", "..", "dist-bootstrap");
await mkdir(host, { recursive: true });
const engines = files.filter(name => /^duckdb-browser-eh\.worker-[\w-]{8}\.js$/.test(name));
if (engines.length !== 1) throw new Error("Expected one DuckDB EH worker");
const marker = '<script type="module"';
if (!html.includes(marker) || html.indexOf(marker) > html.indexOf('<link rel="stylesheet"'))
	throw new Error("Expected module entry before stylesheets");
// Start both requests before CSS can block the inline bootstrap. The nested
// worker still uses its original hashed URL even if the HTTP cache is disabled.
const bootstrap = `<script>
try {
  const saveData = navigator.connection?.saveData;
  const worker = new Worker("/assets/${workers[0]}", {type:"module", name:saveData ? "dataflow-no-prefetch" : "dataflow-wasm-bootstrap"});
  window.__dataFlowStartup = worker;
  worker.addEventListener("error", () => {
    if (window.__dataFlowStartup === worker) {
      delete window.__dataFlowStartup;
      worker.terminate();
    }
  }, {once:true});
  // Safari fetches the nested worker again despite a fresh HTTP cache entry.
  const appleWebKit = navigator.vendor?.startsWith("Apple");
  if (!saveData && !appleWebKit && typeof globalThis.WebAssembly?.Exception === "function") {
    fetch("/assets/${engines[0]}", {mode:"same-origin", cache:"force-cache"})
      .then(response => response.arrayBuffer()).catch(() => {});
  }
} catch {}
</script>`;
await writeFile(join(host, "index.html"), html.replace(marker, bootstrap + marker));
await buildFunnelPage(dir, host, files, html, workers[0], engines[0]);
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
