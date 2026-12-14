import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import serveHandler from "serve-handler";
import { createEdgeApi } from "./edge-api.mjs";

import { acceptsBrotli, createAssetHandler } from "./static-assets.mjs";

const host = process.env.DATAFLOW_HOST ?? "127.0.0.1";
const port = Number(process.env.DATAFLOW_PORT ?? 4173);
const origin = `http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${port}`;
const serveApi = createEdgeApi(origin, process.env.DATAFLOW_HTTPS_ORIGIN);
const publicPath = fileURLToPath(new URL("../dist", import.meta.url));

const funnel = process.env.DATAFLOW_FUNNEL === "1" && process.env.DATAFLOW_WASM_CDN === "1" &&
	existsSync(new URL("../dist-bootstrap/funnel.html.br", import.meta.url));
const entryRoot = process.env.DATAFLOW_WASM_CDN === "1"
	? fileURLToPath(new URL("../dist-bootstrap", import.meta.url))
	: publicPath;
const serveAsset = createAssetHandler(publicPath);

createServer(async (request, response) => {
	response.setHeader("X-Content-Type-Options", "nosniff");
	response.setHeader("Referrer-Policy", "no-referrer");
	response.setHeader("Content-Security-Policy", "frame-ancestors 'none'; object-src 'none'; base-uri 'none'");
	try {
		const path = request.url.split("?", 1)[0];
		if ((path === "/" || path === "/index.html") && (request.method === "GET" || request.method === "HEAD")) {
			response.setHeader("Cache-Control", "no-cache");
			if (funnel) response.setHeader("Vary", "Accept-Encoding, Save-Data");
			if (funnel && acceptsBrotli(request) && request.headers["save-data"] !== "on") {
				request.url = "/funnel.html.br";
				await serveHandler(request, response, {
					public: entryRoot, cleanUrls: false, directoryListing: false, etag: true,
					headers: [{source: "**", headers: [
						{key: "Content-Type", value: "text/html; charset=utf-8"},
						{key: "Content-Encoding", value: "br"},
					]}],
				});
				return;
			}
			request.url = "/index.html";
			await serveHandler(request, response, { public: entryRoot, cleanUrls: false, directoryListing: false, etag: true });
			return;
		}
		if (serveAsset(request, response)) return;
		if (await serveApi(request, response)) return;
		await serveHandler(request, response, { public: publicPath, directoryListing: false });
	} catch {
		if (!response.headersSent) response.writeHead(500);
		response.end();
	}
}).listen(port, host, () => process.stdout.write(`DataFlow listening at ${origin}\n`));
