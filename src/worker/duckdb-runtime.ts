import * as duckdb from "@duckdb/duckdb-wasm";
import ehWorkerUrl from "@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url";
import mvpWorkerUrl from "@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url";
import ehWasmUrl from "@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url";
import mvpWasmUrl from "@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url";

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
function loadModule(url: URL, variant: DuckDbRuntime["variant"]) {
	const key = url.href;
	const pending = loading.get(key);
	if (pending) return pending;
	const request = readModule(url, variant).finally(() => loading.delete(key));
	loading.set(key, request);
	return request;
}

async function readModule(url: URL, variant: DuckDbRuntime["variant"]) {
	let cache: Cache | undefined;
	try {
		cache = await caches.open(`kndataflow-duckdb-${variant}`);
		const hit = await cache.match(url);
		if (hit) return await hit.blob();
	} catch {
		// Cache Storage can be unavailable in private browsing.
	}
	const response = await fetch(url);
	if (
		!response.ok ||
		response.headers.get("content-type")?.split(";")[0] !== "application/wasm"
	)
		throw new Error("DuckDB module unavailable");
	const blob = await response.blob();
	if (cache) {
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
	return blob;
}

function selectLocalBundle() {
	return duckdb.selectBundle({
		mvp: { mainModule: mvpWasmUrl, mainWorker: mvpWorkerUrl },
		eh: { mainModule: ehWasmUrl, mainWorker: ehWorkerUrl },
	});
}

export async function warmDuckDbCache() {
	if (typeof caches === "undefined" || typeof WebAssembly === "undefined")
		return;
	const { mainModule } = await selectLocalBundle();
	await loadModule(
		new URL(mainModule, self.location.origin),
		mainModule === ehWasmUrl ? "eh" : "mvp",
	);
}

/**
 * Bootstraps single-thread DuckDB-WASM in-memory using same-origin bundled assets only.
 * Never loads external CDN bundles or remote extensions (DF-R01).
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

	const worker = new Worker(new URL(selected.mainWorker, self.location.origin));
	const logger = new duckdb.VoidLogger();
	const db = new duckdb.AsyncDuckDB(logger, worker);
	const variant = selected.mainModule === ehWasmUrl ? "eh" : "mvp";
	const url = new URL(selected.mainModule, self.location.origin);
	let moduleUrl = url.href;
	try {
		moduleUrl = URL.createObjectURL(await loadModule(url, variant));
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
