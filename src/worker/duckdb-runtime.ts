import * as duckdb from "@duckdb/duckdb-wasm";
import ehWorkerUrl from "@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url";
import mvpWorkerUrl from "@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url";
import ehWasmUrl from "@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url";
import mvpWasmUrl from "@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url";

export interface DuckDbRuntime {
	db: duckdb.AsyncDuckDB;
	conn: duckdb.AsyncDuckDBConnection;
	variant: "eh" | "mvp";
	close(): Promise<void>;
}

/**
 * Bootstraps single-thread DuckDB-WASM in-memory using same-origin bundled assets only.
 * Never loads external CDN bundles or remote extensions (DF-R01).
 */
export async function createLocalDuckDbRuntime(): Promise<DuckDbRuntime> {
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
	await db.instantiate(new URL(selected.mainModule, self.location.origin).href);
	await db.open({
		path: ":memory:",
		query: {
			castBigIntToDouble: false,
		},
	});

	const conn = await db.connect();
	const variant = selected.mainModule === ehWasmUrl ? "eh" : "mvp";

	return {
		db,
		conn,
		variant,
		async close() {
			await conn.close();
			await db.terminate();
			worker.terminate();
		},
	};
}
