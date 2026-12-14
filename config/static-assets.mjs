import { createEntryPage } from "./entry-page.mjs";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";

const types = { js: "application/javascript", css: "text/css", wasm: "application/wasm" };

// Only Vite's content-hashed release assets may be cached across deployments.
export function createAssetHandler(dist) {
	const entryPage = createEntryPage(dist, process.env.DATAFLOW_WASM_CDN === "1");
	const assets = new Map();
	for (const entry of readdirSync(join(dist, "assets"), { withFileTypes: true })) {
		const match = /-([\w-]{8})\.(js|css|wasm)$/.exec(entry.name);
		if (!entry.isFile() || !match) continue;
		const path = join(dist, "assets", entry.name);
		const compressed = existsSync(path + ".br") ? readFileSync(path + ".br") : brotliCompressSync(readFileSync(path), {
			params: { [constants.BROTLI_PARAM_QUALITY]: 4 },
		});
		assets.set("/assets/" + entry.name, { compressed, type: types[match[2]] });
	}
	return (request, response) => {
		if (request.method !== "GET" && request.method !== "HEAD") return false;
		const accepts = (request.headers["accept-encoding"] || "").split(",");
		const brotli = accepts.some(part => {
			const match = /^br(?:\s*;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/i.exec(part.trim());
			return match && (match[1] === undefined || Number(match[1]) > 0);
		});
		if (entryPage(request, response, brotli)) return true;
		const asset = assets.get(request.url.split("?", 1)[0]);
		if (!asset) return false;
		response.setHeader("Vary", "Accept-Encoding");
		response.setHeader("Cache-Control", "public, max-age=31536000, immutable");
		if (!brotli || request.headers.range) return false;
		response.writeHead(200, { "Content-Type": asset.type, "Content-Encoding": "br", "Content-Length": asset.compressed.length });
		response.end(request.method === "HEAD" ? undefined : asset.compressed);
		return true;
	};
}
