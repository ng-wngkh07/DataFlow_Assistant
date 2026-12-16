import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { init, parse } from "es-module-lexer";

// Move only the entry modules. Later stages and spreadsheets keep their
// original content-hashed URLs, even when imported from a blob worker.
async function relocate(source, files, helper) {
	await init;
	for (const { n, d, s, e } of parse(source)[0].reverse()) {
		// Vite resolves modulepreload paths against import.meta. A blob URL
		// cannot resolve a root-relative path, so use the hosting document.
		if (helper && d === -2) {
			source = source.slice(0, s) + "({url:document.baseURI})" + source.slice(e);
			continue;
		}
		if (helper && d === -1 && n === "./" + helper) {
			source = source.slice(0, s) + "dataflow-runtime" + source.slice(e);
			continue;
		}
		if (d < 0 || !n?.startsWith("./") || !files.includes(n.slice(2)))
			throw new Error("Unexpected entry dependency: " + n);
		const path = JSON.stringify("/assets/" + n.slice(2));
		source = source.slice(0, s) + "self.location.origin+" + path + source.slice(e);
	}
	return source;
}

export async function buildFunnelPage(dir, host, files, html, worker, engine) {
	const asset = name => readFile(join(dir, name), "utf8");
	const entry = html.match(/<script type="module" crossorigin src="\/assets\/(index-[\w-]+\.js)"><\/script>/);
	const css = html.match(/<link rel="stylesheet" crossorigin href="\/assets\/(index-[\w-]+\.css)">/);
	const helper = html.match(/<link rel="modulepreload" crossorigin href="\/assets\/(rolldown-runtime-[\w-]+\.js)">/);
	if (!entry || !css || !helper) throw new Error("Unexpected Vite startup markup");

	const app = await relocate(await asset(entry[1]), files, helper[1]);
	const runtime = await asset(helper[1]);
	const style = await asset(css[1]);
	if (/<\/style|url\(/i.test(style))
		throw new Error("Unsafe inline application or stylesheet");

	const module = await relocate(await asset(worker), files);
	const source = "self.__dataFlowEH=" + JSON.stringify(await asset(engine)) + ";\n" + module;
	const literal = text => JSON.stringify(text).replaceAll("<", "\\u003c");
	const startup = `<script>
{
  let url;
  try {
    url = URL.createObjectURL(new Blob([${literal(source)}], {type:"text/javascript"}));
    const name = navigator.connection?.saveData ? "dataflow-no-prefetch" : "dataflow-wasm-bootstrap";
    const worker = new Worker(url, {type:"module", name});
    window.__dataFlowStartup = worker;
    worker.addEventListener("error", () => {
      if (window.__dataFlowStartup === worker) {
        delete window.__dataFlowStartup;
        worker.terminate();
      }
    }, {once:true});
  } catch {} finally { if (url) URL.revokeObjectURL(url); }
}
</script>`;
	// Lazy stages import from the original entry. Give that URL exactly one
	// module identity so navigating to Plan cannot mount a second workspace.
	const ui = `<script>
if (HTMLScriptElement.supports?.("importmap")) {
  const moduleURL = text => URL.createObjectURL(new Blob([text], {type:"text/javascript"}));
  const map = document.createElement("script");
  map.type = "importmap";
  const runtime = moduleURL(${literal(runtime)});
  map.textContent = JSON.stringify({imports:{
    "dataflow-runtime": runtime,
    "/assets/${helper[1]}": runtime,
    "/assets/${entry[1]}": moduleURL(${literal(app)})
  }});
  document.head.appendChild(map);
}
</script><script type="module">import "/assets/${entry[1]}"</script>`;
	// Keep favicon discovery from opening another stream during navigation.
	const icon = await readFile(join(dir, "..", "favicon.svg"), "utf8");
	const page = html.replace('href="/favicon.svg"', 'href="data:image/svg+xml,' + encodeURIComponent(icon) + '"')
		.replace(helper[0], "").replace(css[0], "")
		.replace(entry[0], () => startup + "<style>" + style + "</style>" + ui);
	await writeFile(join(host, "funnel.html.br"), brotliCompressSync(page, {
		params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
	}));
}
