import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import serveHandler from "serve-handler";
import { createEdgeApi } from "./edge-api.mjs";

import { createAssetHandler } from "./static-assets.mjs";

const host = process.env.DATAFLOW_HOST ?? "127.0.0.1";
const port = Number(process.env.DATAFLOW_PORT ?? 4173);
const origin = `http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${port}`;
const serveApi = createEdgeApi(origin, process.env.DATAFLOW_HTTPS_ORIGIN);
const publicPath = fileURLToPath(new URL("../dist", import.meta.url));

const serveAsset = createAssetHandler(publicPath);

createServer(async (request, response) => {
	response.setHeader("X-Content-Type-Options", "nosniff");
	response.setHeader("Referrer-Policy", "no-referrer");
	response.setHeader("Content-Security-Policy", "frame-ancestors 'none'; object-src 'none'; base-uri 'none'");
	try {
		if (serveAsset(request, response)) return;
		if (await serveApi(request, response)) return;
		await serveHandler(request, response, { public: publicPath, directoryListing: false });
	} catch {
		if (!response.headersSent) response.writeHead(500);
		response.end();
	}
}).listen(port, host, () => process.stdout.write(`DataFlow listening at ${origin}\n`));
