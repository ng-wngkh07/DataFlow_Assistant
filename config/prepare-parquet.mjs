import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";

// Signed DuckDB extensions must match both the engine version and the WASM ABI.
const digests = {
  eh: "4845705bbd69fc9ad52878d96a505c73cae4a6c509822079cc2413e5eb437f95",
  mvp: "b64c255a7f7d06cc234535b2f0ecab345fda91bffff5509d3179004bc13aa19a",
};
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
for (const [variant, digest] of Object.entries(digests)) {
  const path = `v1.5.4/wasm_${variant}/parquet.duckdb_extension.wasm`;
  const target = new URL(`../public/duckdb/${path}`, import.meta.url);
  const cached = await readFile(target).catch(error => {
    if (error.code !== "ENOENT") throw error;
  });
  if (cached && sha256(cached) === digest) continue;
  const response = await fetch(`https://extensions.duckdb.org/${path}`, {
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) throw new Error(`Parquet ${variant}: HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (sha256(bytes) !== digest) throw new Error(`Invalid Parquet digest for ${variant}`);
  await mkdir(new URL(".", target), { recursive: true });
  await writeFile(target, bytes);
}
