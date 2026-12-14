import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync } from "node:zlib";

// Use only the hashed worker from this release. The unmodified static export
// and hosts that do not explicitly opt in remain fully same-origin.
export function createEntryPage(dist, allowMirror) {
	const html = readFileSync(join(dist, "index.html"), "utf8");
	const workers = readdirSync(join(dist, "assets"))
		.filter(name => /^dataflow\.worker-[\w-]{8}\.js$/.test(name));
	if (workers.length !== 1) throw new Error("Expected one DataFlow worker");
	const name = allowMirror ? "dataflow-wasm-bootstrap" : "dataflow-local";
	const bootstrap = `<script>
try {
  const worker = new Worker("/assets/${workers[0]}", {type:"module", name:"${name}"});
  window.__dataFlowStartup = worker;
  worker.addEventListener("error", () => {
    if (window.__dataFlowStartup === worker) {
      delete window.__dataFlowStartup;
      worker.terminate();
    }
  }, {once:true});
} catch {}
</script>`;
	const page = Buffer.from(html.replace("</head>", bootstrap + "</head>"));
	const compressed = brotliCompressSync(page);
	return (request, response, brotli) => {
		const path = request.url.split("?", 1)[0];
		if (path !== "/" && path !== "/index.html") return false;
		const bytes = brotli ? compressed : page;
		response.setHeader("Cache-Control", "no-cache");
		response.setHeader("Vary", "Accept-Encoding");
		if (brotli) response.setHeader("Content-Encoding", "br");
		response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Length": bytes.length });
		response.end(request.method === "HEAD" ? undefined : bytes);
		return true;
	};
}
