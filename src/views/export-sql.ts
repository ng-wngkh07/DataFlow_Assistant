import {
	compilePlanToDuckDbSql,
	type DuckDbSqlCompileOptions,
	type Plan,
	type PolicySnapshot,
	type VerifiedRunManifest,
} from "../domain/index.ts";

export interface SqlExportArtifact {
	format: "sql";
	sql: string;
	bytes: Uint8Array;
	writtenDataRows: number;
}

/**
 * Exports a verified run's active Plan + PolicySnapshot as a standalone DuckDB SQL pipeline.
 */
export function exportVerifiedSql(
	manifest: VerifiedRunManifest,
	plan: Plan,
	policy: PolicySnapshot,
	options: DuckDbSqlCompileOptions = {},
): { ok: true; artifact: SqlExportArtifact } {
	const sql = compilePlanToDuckDbSql(plan, manifest.columns, policy, {
		planDigest: manifest.planDigest,
		policyDigest: manifest.policyDigest,
		...options,
	});
	return {
		ok: true,
		artifact: {
			format: "sql",
			sql,
			bytes: new TextEncoder().encode(sql),
			writtenDataRows: manifest.verifiedRowCount,
		},
	};
}
