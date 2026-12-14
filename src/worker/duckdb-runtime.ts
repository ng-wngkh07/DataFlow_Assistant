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

// Some browsers evict the large WASM response from their HTTP cache between
// workspaces. Keep only the selected, content-hashed engine in Cache Storage.
async function cachedModule(url: URL, variant: DuckDbRuntime["variant"]) {
	try {
		const cache = await caches.open(`kndataflow-duckdb-${variant}`);
		const hit = await cache.match(url);
		if (hit) return URL.createObjectURL(await hit.blob());
		const response = await fetch(url);
		if (
			!response.ok ||
			response.headers.get("content-type")?.split(";")[0] !== "application/wasm"
		)
			return url.href;
		const blob = await response.blob();
		try {
			await cache.put(
				url,
				new Response(blob, { headers: { "Content-Type": "application/wasm" } }),
			);
			for (const key of await cache.keys()) {
				if (key.url !== url.href) await cache.delete(key);
			}
		} catch {
			// Quota or private mode can disallow persistence while the download is usable.
		}
		return URL.createObjectURL(blob);
	} catch {
		return url.href;
	}
}

/**
 * Pre-warms only the local same-origin DuckDB-WASM module into Cache Storage during browser idle.
 * No-op if Cache Storage is blocked/unavailable or if module is already cached.
 */
export async function warmDuckDbCache(): Promise<void> {
	if (
		typeof window === "undefined" ||
		typeof caches === "undefined" ||
		typeof WebAssembly === "undefined"
	) {
		return;
	}
	try {
		const selected = await duckdb.selectBundle({
			mvp: { mainModule: mvpWasmUrl, mainWorker: mvpWorkerUrl },
			eh: { mainModule: ehWasmUrl, mainWorker: ehWorkerUrl },
		});
		if (!selected.mainModule) return;
		const variant: DuckDbRuntime["variant"] =
			selected.mainModule === ehWasmUrl ? "eh" : "mvp";
		const url = new URL(selected.mainModule, window.location.origin);
		const cache = await caches.open(`kndataflow-duckdb-${variant}`);
		if (await cache.match(url)) return;
		const response = await fetch(url);
		if (
			!response.ok ||
			response.headers.get("content-type")?.split(";")[0] !== "application/wasm"
		) {
			return;
		}
		const blob = await response.blob();
		await cache.put(
			url,
			new Response(blob, { headers: { "Content-Type": "application/wasm" } }),
		);
	} catch {
		// Ignore quota/private-mode/offline errors during opportunistic idle pre-warm
	}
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

	const bundles: duckdb.DuckDBBundles = {
		mvp: {
			mainModule: mvpWasmUrl,
			mainWorker: mvpWorkerUrl,
		},
		eh: {
			mainModule: ehWasmUrl,
			mainWorker: ehWorkerUrl,
		},
	};

	const selected = await duckdb.selectBundle(bundles);
	if (!selected.mainWorker) {
		throw new Error(
			"BROWSER_UNSUPPORTED: No compatible local DuckDB-WASM worker bundle",
		);
	}

	const worker = new Worker(new URL(selected.mainWorker, self.location.origin));
	const logger = new duckdb.VoidLogger();
	const db = new duckdb.AsyncDuckDB(logger, worker);
	const variant = selected.mainModule === ehWasmUrl ? "eh" : "mvp";
	const moduleUrl = await cachedModule(
		new URL(selected.mainModule, self.location.origin),
		variant,
	);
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
