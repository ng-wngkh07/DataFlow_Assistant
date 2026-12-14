import * as duckdb from "@duckdb/duckdb-wasm";
import ehWorkerUrl from "@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url";
import mvpWorkerUrl from "@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url";
import ehWasmUrl from "@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url";
import mvpWasmUrl from "@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url";
import { duckDbVersion, pins } from "./duckdb-pins.ts";

export interface DuckDbRuntime {
	db: duckdb.AsyncDuckDB;
	conn: duckdb.AsyncDuckDBConnection;
	variant: "eh" | "mvp";
	storageMode: "opfs" | "memory";
	close(): Promise<void>;
}

// One worker owns both speculative and on-demand loads. Share a Blob, never a
// revocable URL, so concurrent consumers can finish independently.
const loading = new Map<string, Promise<Blob>>();
function loadModule(
	url: URL,
	variant: DuckDbRuntime["variant"],
	bootstrap = false,
) {
	const key = url.href;
	const pending = loading.get(key);
	if (pending) return pending;
	const request = readModule(url, variant, bootstrap).finally(() =>
		loading.delete(key),
	);
	loading.set(key, request);
	return request;
}

type Variant = DuckDbRuntime["variant"];
async function matchesPin(blob: Blob, variant: Variant) {
	if (blob.size !== pins[variant].size || blob.type !== "application/wasm")
		return false;
	const hash = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
	return (
		Array.from(new Uint8Array(hash), (n) =>
			n.toString(16).padStart(2, "0"),
		).join("") === pins[variant].digest
	);
}

async function download(url: URL, variant: Variant, bootstrap: boolean) {
	if (bootstrap && globalThis.crypto?.subtle) {
		try {
			const response = await fetch(
				`https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@${duckDbVersion}/dist/duckdb-${variant}.wasm`,
				{
					credentials: "omit",
					redirect: "error",
					referrerPolicy: "no-referrer",
					signal: AbortSignal.timeout(8000),
				},
			);
			if (
				response.ok &&
				response.body &&
				response.headers.get("content-type")?.split(";")[0] ===
					"application/wasm"
			) {
				const reader = response.body.getReader();
				const bytes = new Uint8Array(pins[variant].size);
				let offset = 0;
				for (;;) {
					const { done, value } = await reader.read();
					if (done) break;
					if (offset + value.length > bytes.length) {
						void reader.cancel().catch(() => undefined);
						throw new Error("Oversize DuckDB module");
					}
					bytes.set(value, offset);
					offset += value.length;
				}
				if (offset !== bytes.length) throw new Error("Truncated DuckDB module");
				const blob = new Blob([bytes], { type: "application/wasm" });
				if (await matchesPin(blob, variant)) return blob;
			}
		} catch {
			// A blocked, slow or invalid mirror never prevents local startup.
		}
	}
	const response = await fetch(url);
	if (
		!response.ok ||
		response.headers.get("content-type")?.split(";")[0] !== "application/wasm"
	)
		throw new Error("DuckDB module unavailable");
	return response.blob();
}

async function readModule(url: URL, variant: Variant, bootstrap: boolean) {
	let cache: Cache | undefined;
	try {
		cache = await caches.open(`kndataflow-duckdb-${variant}`);
		const hit = await cache.match(url);
		if (hit) {
			const blob = await hit.blob();
			if (await matchesPin(blob, variant)) return blob;
			await cache.delete(url);
		}
	} catch {
		// Cache Storage can be unavailable in private browsing.
	}
	const blob = await download(url, variant, bootstrap);
	// Instantiation does not depend on persisting this already validated Blob.
	if (cache) void persistModule(cache, url, blob);
	return blob;
}

async function persistModule(cache: Cache, url: URL, blob: Blob) {
	try {
		await cache.put(
			url,
			new Response(blob, { headers: { "Content-Type": "application/wasm" } }),
		);
		for (const key of await cache.keys())
			if (key.url !== url.href) await cache.delete(key);
	} catch {
		// Quota exhaustion must not discard a usable download.
	}
}

function selectLocalBundle() {
	return duckdb.selectBundle({
		mvp: { mainModule: mvpWasmUrl, mainWorker: mvpWorkerUrl },
		eh: { mainModule: ehWasmUrl, mainWorker: ehWorkerUrl },
	});
}

let startup: { key: string; module: Promise<Blob> } | undefined;
export async function warmDuckDbCache(bootstrap = false) {
	if (typeof WebAssembly === "undefined") return;
	const { mainModule } = await selectLocalBundle();
	const url = new URL(mainModule, self.location.origin);
	const module = loadModule(
		url,
		mainModule === ehWasmUrl ? "eh" : "mvp",
		bootstrap,
	);
	startup = { key: url.href, module };
	try {
		await module;
	} catch (error) {
		if (startup?.module === module) startup = undefined;
		throw error;
	}
}

/**
 * Single-thread DuckDB always uses a local worker and a verified Blob or local URL.
 * Only the initial warmup can fetch mirrored WASM (DF-R01).
 */
export async function createLocalDuckDbRuntime(options?: {
	opfsPath?: string;
}): Promise<DuckDbRuntime> {
	if (typeof Worker === "undefined" || typeof WebAssembly === "undefined") {
		throw new Error(
			"BROWSER_UNSUPPORTED: Web Worker or WebAssembly unavailable",
		);
	}

	const selected = await selectLocalBundle();
	if (!selected.mainWorker) {
		throw new Error(
			"BROWSER_UNSUPPORTED: No compatible local DuckDB-WASM worker bundle",
		);
	}

	// The optional Funnel page embeds the exact same local EH worker.
	const embedded = (self as typeof self & { __dataFlowEH?: string })
		.__dataFlowEH;
	let worker: Worker;
	if (embedded && selected.mainWorker === ehWorkerUrl) {
		const script = URL.createObjectURL(
			new Blob([embedded], { type: "text/javascript" }),
		);
		try {
			worker = new Worker(script);
		} finally {
			URL.revokeObjectURL(script);
		}
	} else {
		worker = new Worker(new URL(selected.mainWorker, self.location.origin));
	}
	const logger = new duckdb.VoidLogger();
	const db = new duckdb.AsyncDuckDB(logger, worker);
	const variant = selected.mainModule === ehWasmUrl ? "eh" : "mvp";
	const url = new URL(selected.mainModule, self.location.origin);
	let moduleUrl = url.href;
	try {
		const pending =
			startup?.key === url.href ? startup.module : loadModule(url, variant);
		startup = undefined;
		moduleUrl = URL.createObjectURL(await pending);
	} catch {
		// Keep DuckDB's URL loader as a fallback after a failed speculative load.
	}
	try {
		await db.instantiate(moduleUrl);
	} catch (error) {
		worker.terminate();
		throw error;
	} finally {
		if (moduleUrl.startsWith("blob:")) URL.revokeObjectURL(moduleUrl);
	}

	let storageMode: "opfs" | "memory" = "memory";
	const canTryOpfs =
		Boolean(options?.opfsPath) &&
		typeof navigator !== "undefined" &&
		Boolean(navigator.storage?.getDirectory);
	if (canTryOpfs && options?.opfsPath) {
		try {
			await db.open({
				path: options.opfsPath,
				accessMode: duckdb.DuckDBAccessMode.READ_WRITE,
				query: {
					castBigIntToDouble: false,
				},
			});
			storageMode = "opfs";
		} catch {
			// Private browsing, Safari OPFS restrictions, or lock conflicts safely fall back to in-memory.
			storageMode = "memory";
		}
	}
	if (storageMode === "memory") {
		await db.open({
			path: ":memory:",
			query: {
				castBigIntToDouble: false,
			},
		});
	}

	const conn = await db.connect();
	// Keep DuckDB's signature checks and forbid fallback to the public registry.
	try {
		const repository = new URL("/duckdb", self.location.origin).href.replaceAll(
			"'",
			"''",
		);
		await conn.query(
			`SET custom_extension_repository='${repository}'; SET autoinstall_extension_repository='${repository}';`,
		);
	} catch (error) {
		await db.terminate();
		throw error;
	}

	return {
		db,
		conn,
		variant,
		storageMode,
		async close() {
			await conn.close();
			await db.terminate();
			worker.terminate();
		},
	};
}
