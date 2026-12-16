import * as duckdb from "@duckdb/duckdb-wasm";
import { binaryInputFault } from "../adapters/binary-input.ts";
import { inferColumnRoleAndType, inferTableContext } from "../adapters/csv.ts";
import {
	parseCurrencyText,
	parseDateWithFormat,
	roundDecimal,
	type StageReferenceTable,
} from "../compiler/transforms.ts";
import { createBoundScan } from "../domain/bound-rules.ts";
import {
	compareConfirmedFormula,
	evaluateRoundedDecimal,
} from "../domain/decimal-formula.ts";
import {
	BUDGET_LIMITS,
	type CanonicalCell,
	type CanonicalRow,
	type ColumnDescriptor,
	type ColumnProfileStats,
	canonicalCellDisplay,
	canonicalCellToNumber,
	canonicalDigestHex,
	canonicalJsonStringify,
	classifyDistributionShape,
	createFault,
	type DiagnosticRecord,
	extractDictArrayGenres,
	type Fault,
	type FormulaExprAst,
	foldVi,
	lookupJoinDerivedColId,
	maskPiiValue,
	type OutlierSummary,
	type Plan,
	type PlanStep,
	type PolicySnapshot,
	type PreviewReport,
	type PreviewRowSample,
	type ProfileReport,
	type SnapshotDescriptor,
	type SourceLocator,
	type StepEffectSummary,
	scanTextForPromptInjection,
	type UniversalFileFormat,
} from "../domain/index.ts";
import {
	dimensionWarning,
	normalizationCollisionWarning,
	profileDecision,
	textRuleWarning,
} from "../domain/normalization-warning.ts";
import { rejectionReason } from "../domain/rejection.ts";
import { classifyDateString } from "../profiler/profile.ts";
import {
	type ColumnarReadback,
	decodeColumnarCell,
	type PhysicalRow,
	verifyColumnarReadback,
} from "../verifier/columnar.ts";
import {
	type BarOrLineDatum,
	type ChartFamily,
	type DashboardChartSeries,
	type DonutDatum,
	GROUPED_CHART_LIMITS,
	type GroupedStackedDatum,
	type HistogramBinDatum,
	type ScatterPointDatum,
	type ViewFilterSpec,
} from "../views/dashboard/series.ts";
import {
	quoteCsvField,
	rejectedCsvColumns,
	startsWithFormulaTrigger,
} from "../views/export-csv.ts";
import { collectColumnRules, columnRules } from "./columnar-diagnostics.ts";
import { oversizedQuotedCsv } from "./csv-size-preflight.ts";
import { indexCsvSourceLines } from "./csv-source-lines.ts";
import {
	createLocalDuckDbRuntime,
	type DuckDbRuntime,
} from "./duckdb-runtime.ts";

type ReadbackMetadata = Pick<
	ColumnarReadback,
	"columns" | "rowCount" | "stepEffects" | "aggregateViews"
>;
type VerifiedInput = { columns: ColumnDescriptor[]; rowCount: number };
type StepReadback = (
	prefix: Plan,
	metadata: ReadbackMetadata,
	input?: VerifiedInput,
) => Promise<void>;

// These operations preserve every RID and every canonical tag after physical decoding,
// enabling O(K) incremental stage verification via verified_step_input.
function canReuseVerifiedInput(
	step: PlanStep,
	columns: ColumnDescriptor[],
): boolean {
	if (
		step.op === "rename_column" ||
		step.op === "filter_rows" ||
		step.op === "deduplicate" ||
		step.op === "extract_code_pattern" ||
		step.op === "derive_formula_check"
	) {
		return true;
	}
	if (step.op !== "trim_and_case" && step.op !== "fill_missing") return false;
	const colType = columns.find(
		(col) => col.columnId === step.columnId,
	)?.inferredType;
	if (step.op === "trim_and_case") return colType === "text";
	if (colType === "text") {
		return (
			step.source.kind === "literal" &&
			step.source.value.tag === "text" &&
			step.source.value.value.trim().length > 0
		);
	}
	if (colType === "decimal") {
		return (
			step.source.kind === "statistic" ||
			(step.source.kind === "literal" &&
				(step.source.value.tag === "integer" ||
					step.source.value.tag === "decimal"))
		);
	}
	return false;
}

function collectFormulaCols(ast: FormulaExprAst, out: Set<string>): void {
	switch (ast.kind) {
		case "literal":
			return;
		case "column":
			out.add(ast.columnId);
			return;
		case "unary":
			collectFormulaCols(ast.operand, out);
			return;
		case "binary":
			collectFormulaCols(ast.left, out);
			collectFormulaCols(ast.right, out);
			return;
		case "sum":
			for (const arg of ast.args) collectFormulaCols(arg, out);
	}
}

function toRidList(val: unknown): number[] {
	if (!val) return [];
	return Array.from(val as Iterable<bigint | number>, Number);
}

type PrefixCacheEntry = {
	tableName: string;
	columns: ColumnDescriptor[];
	stepEffects: StepEffectSummary[];
	aggregateViews: Record<
		string,
		{
			stepId: string;
			columns: string[];
			rows: Record<string, string | number | null>[];
			unit?: string;
		}
	>;
	outputRowCount: number;
};

// RE2's ASCII whitespace class differs from ECMAScript trim and /\s/.
const jsSpace = String.raw`[\x09-\x0D\x20\x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]`;
function trimSql(expr: string) {
	return `regexp_replace(${expr}, '^${jsSpace}+|${jsSpace}+$', '', 'g')`;
}

function quoteIdent(id: string): string {
	return `"${id.replace(/"/g, '""')}"`;
}

function quoteLiteral(val: string): string {
	return `'${val.replace(/'/g, "''")}'`;
}

// All queries supplied here select original _rid values, including rows removed by a step.
async function sourceRows(rt: DuckDbRuntime, selectRids: string) {
	const rows = await rt.conn.query(
		`SELECT _rid FROM (${selectRids}) evidence ORDER BY _rid LIMIT 500`,
	);
	const affectedRids = Array.from(rows, (row) => Number(row._rid));
	return { rid: affectedRids[0], affectedRids };
}

function collectRowWarning(
	warnings: DiagnosticRecord[],
	warning: DiagnosticRecord,
	rid: number,
) {
	const existing = warnings.find(
		(w) => w.family === warning.family && w.reason === warning.reason,
	);
	if (existing) {
		existing.count++;
		if (existing.affectedRids && existing.affectedRids.length < 500)
			existing.affectedRids.push(rid);
	} else {
		warnings.push({
			...warning,
			scope: `column:${warning.columnId}`,
			affectedRids: [rid],
		});
	}
}

/**
 * Vectorized DuckDB-WASM Columnar Streaming Engine for large CSV files (up to 200 MiB / 2M rows).
 * Uses zero-copy BROWSER_FILEREADER handles so 200 MiB files never bloat V8 JS heap.
 */
export class DuckDbColumnarSession {
	private runtime: DuckDbRuntime | null = null;
	private descriptor: SnapshotDescriptor | null = null;
	private sourceLines: Awaited<ReturnType<typeof indexCsvSourceLines>> | null =
		null;
	private registeredFileName: string | null = null;
	private importDiagnostics: DiagnosticRecord[] = [];
	private rawProfileCache = new Map<string, ProfileReport>();
	private prefixCache = new Map<string, PrefixCacheEntry>();
	private prefixTableSeq = 0;
	private referenceTable: StageReferenceTable | null = null;

	setReferenceTable(ref: StageReferenceTable | null): void {
		this.referenceTable = ref;
	}

	async ensureRuntime(): Promise<DuckDbRuntime> {
		if (!this.runtime) {
			this.runtime = await createLocalDuckDbRuntime({
				opfsPath: "opfs://kndataflow_session.duckdb",
			});
		}
		return this.runtime;
	}

	getDescriptor(): SnapshotDescriptor | null {
		return this.descriptor;
	}

	async invalidateDraftCache(): Promise<void> {
		if (this.runtime) {
			for (const entry of this.prefixCache.values()) {
				try {
					await this.runtime.conn.query(
						`DROP TABLE IF EXISTS ${quoteIdent(entry.tableName)};`,
					);
				} catch {
					// Ignore cleanup errors
				}
			}
		}
		this.prefixCache.clear();
	}

	async reset(): Promise<void> {
		await this.invalidateDraftCache();
		if (this.runtime) {
			try {
				await this.runtime.conn.query("DROP TABLE IF EXISTS working_table;");
				await this.runtime.conn.query("DROP TABLE IF EXISTS verified_table;");
				await this.runtime.conn.query("DROP TABLE IF EXISTS raw_table;");
				if (this.registeredFileName) {
					await this.runtime.db.dropFile(this.registeredFileName);
				}
			} catch {
				// Ignore cleanup errors on reset
			}
		}
		this.descriptor = null;
		this.sourceLines = null;
		this.importDiagnostics = [];
		this.registeredFileName = null;
		this.rawProfileCache.clear();
	}

	async importCsvFile(
		file: File,
		options: {
			delimiter?: "," | ";" | "\t";
			hasHeader?: boolean;
			headerRowIndex?: number;
			preReadBytes?: Uint8Array;
		} = {},
		workspace: { generation: number; epoch: number },
	): Promise<
		| {
				kind: "ok";
				descriptor: SnapshotDescriptor;
				importDiagnostics: DiagnosticRecord[];
		  }
		| { kind: "error"; fault: Fault }
	> {
		if (file.size === 0) {
			return {
				kind: "error",
				fault: createFault({
					code: "EMPTY_TABLE",
					family: "IMP03",
					reason: "empty_file_zero_bytes",
					phase: "IMPORT",
				}),
			};
		}
		if (file.size > BUDGET_LIMITS.maxCsvBytes) {
			return {
				kind: "error",
				fault: createFault({
					code: "RESOURCE_LIMIT",
					family: "IMP04",
					reason: "csv_file_exceeds_byte_budget",
					phase: "IMPORT",
					safeArgs: {
						bytes: file.size,
						limit: BUDGET_LIMITS.maxCsvBytes,
						actualMiB: Number((file.size / (1024 * 1024)).toFixed(2)),
						limitMiB: Math.round(BUDGET_LIMITS.maxCsvBytes / (1024 * 1024)),
					},
				}),
			};
		}

		const binaryFault = binaryInputFault(
			new Uint8Array(await file.slice(0, 8).arrayBuffer()),
		);
		if (binaryFault) return { kind: "error", fault: binaryFault };

		const oversize = await oversizedQuotedCsv(
			file,
			options.delimiter,
			options.hasHeader,
		);
		if (oversize) {
			return {
				kind: "error",
				fault: createFault({
					code: "RESOURCE_LIMIT",
					family: "IMP04",
					reason: "row_or_cell_limit_exceeded",
					phase: "IMPORT",
					safeArgs: {
						...oversize,
						limitRows: BUDGET_LIMITS.maxRows,
						limitCells: BUDGET_LIMITS.maxLogicalCells,
					},
				}),
			};
		}
		await this.reset();
		let rt: DuckDbRuntime;
		try {
			rt = await this.ensureRuntime();
		} catch {
			return {
				kind: "error",
				fault: createFault({
					code: "BROWSER_UNSUPPORTED",
					reason: "duckdb_wasm_bootstrap_failed",
					phase: "IMPORT",
				}),
			};
		}

		const vfile = `input_${workspace.generation}_${workspace.epoch}.csv`;
		this.registeredFileName = vfile;

		try {
			// DuckDB takes ownership of the small buffer already read for routing.
			if (options.preReadBytes?.byteLength === file.size) {
				await rt.db.registerFileBuffer(vfile, options.preReadBytes);
			} else {
				await rt.db.registerFileHandle(
					vfile,
					file,
					duckdb.DuckDBDataProtocol.BROWSER_FILEREADER,
					true,
				);
			}
			const delimClause = options.delimiter
				? `, delim=${quoteLiteral(options.delimiter)}`
				: "";
			const offset = options.headerRowIndex ?? 0;
			if (
				!Number.isSafeInteger(offset) ||
				offset < 0 ||
				offset > BUDGET_LIMITS.maxRows
			)
				throw new Error("invalid_header_offset");
			const skipClause = offset ? `, skip=${offset}` : "";
			const headerClause =
				options.hasHeader === false ? ", header=false" : ", header=true";

			const scan = `read_csv_auto(${quoteLiteral(vfile)}, all_varchar=true, ignore_errors=false${delimClause}${headerClause}${skipClause})`;
			const schemaRes = await rt.conn.query(`DESCRIBE SELECT * FROM ${scan};`);
			const rawCols = schemaRes
				.toArray()
				.map((row) => String(row.toJSON().column_name ?? ""));
			if (rawCols.length === 0) {
				return {
					kind: "error",
					fault: createFault({
						code: "EMPTY_TABLE",
						family: "IMP03",
						reason: "header_only_or_no_columns",
						phase: "IMPORT",
					}),
				};
			}
			if (rawCols.length > BUDGET_LIMITS.maxColumns) {
				return {
					kind: "error",
					fault: createFault({
						code: "RESOURCE_LIMIT",
						family: "IMP04",
						reason: "column_limit_exceeded",
						phase: "IMPORT",
						safeArgs: {
							columns: rawCols.length,
							limit: BUDGET_LIMITS.maxColumns,
						},
					}),
				};
			}

			// Project into canonical internal ASCII column names (c1..cN) with 1-based _rid
			const selectCols = rawCols
				.map((orig, idx) => `${quoteIdent(orig)} AS c${idx + 1}`)
				.join(", ");
			await rt.conn.query(`
        CREATE OR REPLACE TABLE raw_table AS
        SELECT row_number() OVER ()::BIGINT AS _rid, ${selectCols}
        FROM ${scan};
      `);

			const countRes = await rt.conn.query(
				"SELECT COUNT(*)::BIGINT AS cnt FROM raw_table;",
			);
			const rowCount = Number(countRes.toArray()[0]?.toJSON().cnt ?? 0);
			if (rowCount === 0) {
				await rt.conn.query("DROP TABLE raw_table;");
				return {
					kind: "error",
					fault: createFault({
						code: "EMPTY_TABLE",
						family: "IMP03",
						reason: "header_only_zero_data_rows",
						phase: "IMPORT",
					}),
				};
			}
			if (
				rowCount > BUDGET_LIMITS.maxRows ||
				rowCount * rawCols.length > BUDGET_LIMITS.maxLogicalCells
			) {
				await rt.conn.query("DROP TABLE raw_table;");
				return {
					kind: "error",
					fault: createFault({
						code: "RESOURCE_LIMIT",
						family: "IMP04",
						reason: "row_or_cell_limit_exceeded",
						phase: "IMPORT",
						safeArgs: {
							rows: rowCount,
							columns: rawCols.length,
							cells: rowCount * rawCols.length,
							limitRows: BUDGET_LIMITS.maxRows,
							limitCells: BUDGET_LIMITS.maxLogicalCells,
						},
					}),
				};
			}

			// Stratified sample up to 1,000 rows for type/role inference + full-table leading-zero evidence scan
			const sampleSql =
				rowCount <= 1000
					? "SELECT * FROM raw_table ORDER BY _rid;"
					: `SELECT * FROM raw_table WHERE _rid <= 200 OR ((_rid - 1) % ${Math.max(1, Math.floor(rowCount / 800))}) = 0 ORDER BY _rid LIMIT 1000;`;
			const sampleRes = await rt.conn.query(sampleSql);
			const sampleObjects = sampleRes
				.toArray()
				.map((r) => r.toJSON() as Record<string, unknown>);

			const fullTableLzSet = new Set<string>();
			for (let bStart = 0; bStart < rawCols.length; bStart += 32) {
				const bCols = rawCols.slice(bStart, bStart + 32);
				const lzExprs = bCols.map((_, idx) => {
					const cid = `c${bStart + idx + 1}`;
					return `COUNT(*) FILTER (WHERE regexp_matches(COALESCE(trim(${quoteIdent(cid)}), ''), '^0[0-9]+$'))::BIGINT AS ${quoteIdent(cid)}`;
				});
				const lzRes = await rt.conn.query(
					`SELECT ${lzExprs.join(", ")} FROM raw_table;`,
				);
				const lzRow = lzRes.toArray()[0]?.toJSON() ?? {};
				for (const [cid, cnt] of Object.entries(lzRow)) {
					if (Number(cnt ?? 0) > 0) fullTableLzSet.add(cid);
				}
			}

			const importDiagnostics: DiagnosticRecord[] = [];
			const labelCounts = new Map<string, number>();
			// DuckDB's physical names are unique/non-empty. Read the actual header
			// record separately to preserve empty and duplicated source labels.
			const header =
				options.hasHeader === false
					? null
					: (
							await rt.conn.query(
								`SELECT * FROM read_csv_auto(${quoteLiteral(vfile)}, all_varchar=true, header=false${delimClause}${skipClause}) LIMIT 1;`,
							)
						).toArray()[0];
			const sourceLabels = header
				? Object.values(header.toJSON()).map((value) =>
						value == null ? "" : String(value),
					)
				: rawCols;

			const columns: ColumnDescriptor[] = sourceLabels.map(
				(sourceLabel, ordinal) => {
					const columnId = `c${ordinal + 1}`;
					const trimmed = sourceLabel.trim();
					const base = trimmed.length > 0 ? trimmed : `Column ${ordinal + 1}`;
					const seen = labelCounts.get(base) ?? 0;
					labelCounts.set(base, seen + 1);
					const displayLabel = seen === 0 ? base : `${base} (${seen + 1})`;

					if (trimmed.length === 0 || seen > 0) {
						importDiagnostics.push({
							id: `imp-sch01-${columnId}`,
							family: "SCH01",
							reason:
								trimmed.length === 0 ? "empty_header" : "duplicate_header",
							ruleVersion: 1,
							status: "VIOLATION",
							severity: "warning",
							scope: `column:${columnId}`,
							columnId,
							count: 1,
							messageKey:
								trimmed.length === 0
									? "diag.sch01.empty"
									: "diag.sch01.duplicate",
							safeArgs: { columnId, displayLabel },
							suggestedOp: "rename_column",
						});
					}

					const sampleCells: CanonicalCell[] = sampleObjects.map((obj) => {
						const v = obj[columnId];
						if (v === null || v === undefined) return { tag: "null" };
						const s = String(v);
						if (s.trim().length === 0) return { tag: "blank", lexeme: s };
						return { tag: "text", value: s, lexeme: s };
					});

					const inferred = inferColumnRoleAndType(sourceLabel, sampleCells);
					const hasLeadingZeroEvidence =
						inferred.hasLeadingZeroEvidence || fullTableLzSet.has(columnId);
					return {
						columnId,
						ordinal,
						sourceLabel,
						displayLabel,
						inferredType: hasLeadingZeroEvidence
							? "text"
							: inferred.inferredType,
						inferredRole: hasLeadingZeroEvidence ? "id" : inferred.inferredRole,
						hasLeadingZeroEvidence,
					};
				},
			);

			const settingsDigest = canonicalDigestHex(
				canonicalJsonStringify({
					format: "csv_columnar",
					delimiter: options.delimiter ?? "auto",
				}),
			);
			const revision = canonicalDigestHex(
				`${file.name}:${file.size}:${file.lastModified}:${settingsDigest}`,
			);

			const sniff = await rt.conn.query(
				`SELECT Delimiter, Quote, Escape, Comment, SkipRows FROM sniff_csv(${quoteLiteral(vfile)}${delimClause}${headerClause}${skipClause})`,
			);
			const dialect = sniff.toArray()[0];
			this.sourceLines = await indexCsvSourceLines(
				file,
				{
					Delimiter: dialect.Delimiter,
					Quote: dialect.Quote,
					Escape: dialect.Escape,
					Comment: dialect.Comment,
					SkipRows: Number(dialect.SkipRows),
				},
				options.hasHeader !== false,
				columns.length,
				rowCount,
			);
			this.descriptor = {
				workspaceKey: {
					generation: workspace.generation,
					epoch: workspace.epoch,
					revision,
				},
				format: "csv",
				parserSettingsDigest: settingsDigest,
				fileByteLength: file.size,
				columns,
				rowCount,
				inferredContext: inferTableContext(columns),
			};

			this.importDiagnostics = importDiagnostics;
			return { kind: "ok", descriptor: this.descriptor, importDiagnostics };
		} catch (err) {
			return {
				kind: "error",
				fault: createFault({
					code: "INPUT_MALFORMED",
					family: "IMP06",
					reason:
						err instanceof Error
							? err.message.slice(0, 120)
							: "duckdb_csv_parse_failed",
					phase: "IMPORT",
				}),
			};
		}
	}

	private async finalizeRawTableFromStage(
		rt: DuckDbRuntime,
		rawCols: string[],
		sourceLabels: string[],
		file: Pick<File, "name" | "size" | "lastModified">,
		format: UniversalFileFormat,
		settingsDigest: string,
		workspace: { generation: number; epoch: number },
	): Promise<
		| {
				kind: "ok";
				descriptor: SnapshotDescriptor;
				importDiagnostics: DiagnosticRecord[];
		  }
		| { kind: "error"; fault: Fault }
	> {
		if (rawCols.length === 0) {
			return {
				kind: "error",
				fault: createFault({
					code: "EMPTY_TABLE",
					family: "IMP03",
					reason: "header_only_or_no_columns",
					phase: "IMPORT",
				}),
			};
		}
		if (rawCols.length > BUDGET_LIMITS.maxColumns) {
			return {
				kind: "error",
				fault: createFault({
					code: "RESOURCE_LIMIT",
					family: "IMP04",
					reason: "column_limit_exceeded",
					phase: "IMPORT",
					safeArgs: {
						columns: rawCols.length,
						limit: BUDGET_LIMITS.maxColumns,
					},
				}),
			};
		}
		const countRes = await rt.conn.query(
			"SELECT COUNT(*)::BIGINT AS cnt FROM raw_stage;",
		);
		const rowCount = Number(countRes.toArray()[0]?.toJSON().cnt ?? 0);
		if (rowCount === 0) {
			return {
				kind: "error",
				fault: createFault({
					code: "EMPTY_TABLE",
					family: "IMP03",
					reason: "header_only_zero_data_rows",
					phase: "IMPORT",
				}),
			};
		}
		if (
			rowCount > BUDGET_LIMITS.maxRows ||
			rowCount * rawCols.length > BUDGET_LIMITS.maxLogicalCells
		) {
			return {
				kind: "error",
				fault: createFault({
					code: "RESOURCE_LIMIT",
					family: "IMP04",
					reason: "row_or_cell_limit_exceeded",
					phase: "IMPORT",
					safeArgs: {
						rows: rowCount,
						columns: rawCols.length,
						cells: rowCount * rawCols.length,
						limitRows: BUDGET_LIMITS.maxRows,
						limitCells: BUDGET_LIMITS.maxLogicalCells,
					},
				}),
			};
		}

		const selectCols = rawCols
			.map((orig, idx) => `CAST(${quoteIdent(orig)} AS VARCHAR) AS c${idx + 1}`)
			.join(", ");
		await rt.conn.query(`
			CREATE OR REPLACE TABLE raw_table AS
			SELECT row_number() OVER ()::BIGINT AS _rid, ${selectCols}
			FROM raw_stage;
			DROP TABLE raw_stage;
		`);

		const sampleSql =
			rowCount <= 1000
				? "SELECT * FROM raw_table ORDER BY _rid;"
				: `SELECT * FROM raw_table WHERE _rid <= 200 OR ((_rid - 1) % ${Math.max(1, Math.floor(rowCount / 800))}) = 0 ORDER BY _rid LIMIT 1000;`;
		const sampleRes = await rt.conn.query(sampleSql);
		const sampleObjects = sampleRes
			.toArray()
			.map((r) => r.toJSON() as Record<string, unknown>);

		const fullTableLzSet = new Set<string>();
		for (let bStart = 0; bStart < rawCols.length; bStart += 32) {
			const bCols = rawCols.slice(bStart, bStart + 32);
			const lzExprs = bCols.map((_, idx) => {
				const cid = `c${bStart + idx + 1}`;
				return `COUNT(*) FILTER (WHERE regexp_matches(COALESCE(trim(${quoteIdent(cid)}), ''), '^0[0-9]+$'))::BIGINT AS ${quoteIdent(cid)}`;
			});
			const lzRes = await rt.conn.query(
				`SELECT ${lzExprs.join(", ")} FROM raw_table;`,
			);
			const lzRow = lzRes.toArray()[0]?.toJSON() ?? {};
			for (const [cid, cnt] of Object.entries(lzRow)) {
				if (Number(cnt ?? 0) > 0) fullTableLzSet.add(cid);
			}
		}

		const importDiagnostics: DiagnosticRecord[] = [];
		const labelCounts = new Map<string, number>();
		const columns: ColumnDescriptor[] = sourceLabels.map(
			(sourceLabel, ordinal) => {
				const columnId = `c${ordinal + 1}`;
				const trimmed = sourceLabel.trim();
				const base = trimmed.length > 0 ? trimmed : `Column ${ordinal + 1}`;
				const seen = labelCounts.get(base) ?? 0;
				labelCounts.set(base, seen + 1);
				const displayLabel = seen === 0 ? base : `${base} (${seen + 1})`;
				if (trimmed.length === 0 || seen > 0) {
					importDiagnostics.push({
						id: `imp-sch01-${columnId}`,
						family: "SCH01",
						reason: trimmed.length === 0 ? "empty_header" : "duplicate_header",
						ruleVersion: 1,
						status: "VIOLATION",
						severity: "warning",
						scope: `column:${columnId}`,
						columnId,
						count: 1,
						messageKey:
							trimmed.length === 0
								? "diag.sch01.empty"
								: "diag.sch01.duplicate",
						safeArgs: { columnId, displayLabel },
						suggestedOp: "rename_column",
					});
				}
				const sampleCells: CanonicalCell[] = sampleObjects.map((obj) => {
					const v = obj[columnId];
					if (v === null || v === undefined) return { tag: "null" };
					const s = String(v);
					if (s.trim().length === 0) return { tag: "blank", lexeme: s };
					return { tag: "text", value: s, lexeme: s };
				});
				const inferred = inferColumnRoleAndType(sourceLabel, sampleCells);
				const hasLeadingZeroEvidence =
					inferred.hasLeadingZeroEvidence || fullTableLzSet.has(columnId);
				return {
					columnId,
					ordinal,
					sourceLabel,
					displayLabel,
					inferredType: hasLeadingZeroEvidence ? "text" : inferred.inferredType,
					inferredRole: hasLeadingZeroEvidence ? "id" : inferred.inferredRole,
					hasLeadingZeroEvidence,
				};
			},
		);

		const revision = canonicalDigestHex(
			`${file.name}:${file.size}:${file.lastModified}:${settingsDigest}`,
		);
		this.sourceLines = null;
		this.descriptor = {
			workspaceKey: {
				generation: workspace.generation,
				epoch: workspace.epoch,
				revision,
			},
			format,
			parserSettingsDigest: settingsDigest,
			fileByteLength: file.size,
			columns,
			rowCount,
			inferredContext: inferTableContext(columns),
		};
		this.importDiagnostics = importDiagnostics;
		return { kind: "ok", descriptor: this.descriptor, importDiagnostics };
	}

	async importParquetFile(
		file: File,
		workspace: { generation: number; epoch: number },
	): Promise<
		| {
				kind: "ok";
				descriptor: SnapshotDescriptor;
				importDiagnostics: DiagnosticRecord[];
		  }
		| { kind: "error"; fault: Fault }
	> {
		if (file.size === 0) {
			return {
				kind: "error",
				fault: createFault({
					code: "EMPTY_TABLE",
					family: "IMP03",
					reason: "empty_file_zero_bytes",
					phase: "IMPORT",
				}),
			};
		}
		if (file.size > BUDGET_LIMITS.maxCsvJsonBytes) {
			return {
				kind: "error",
				fault: createFault({
					code: "RESOURCE_LIMIT",
					family: "IMP04",
					reason: "parquet_file_exceeds_byte_budget",
					phase: "IMPORT",
					safeArgs: {
						bytes: file.size,
						limit: BUDGET_LIMITS.maxCsvJsonBytes,
					},
				}),
			};
		}
		const magic = new Uint8Array(await file.slice(0, 4).arrayBuffer());
		if (
			magic[0] !== 0x50 ||
			magic[1] !== 0x41 ||
			magic[2] !== 0x52 ||
			magic[3] !== 0x31
		) {
			return {
				kind: "error",
				fault: createFault({
					code: "INPUT_MALFORMED",
					family: "IMP01",
					reason: "invalid_parquet_magic_bytes",
					phase: "IMPORT",
				}),
			};
		}

		await this.reset();
		let rt: DuckDbRuntime;
		try {
			rt = await this.ensureRuntime();
		} catch {
			return {
				kind: "error",
				fault: createFault({
					code: "BROWSER_UNSUPPORTED",
					reason: "duckdb_wasm_bootstrap_failed",
					phase: "IMPORT",
				}),
			};
		}
		const vfile = `input_${workspace.generation}_${workspace.epoch}.parquet`;
		this.registeredFileName = vfile;
		try {
			await rt.db.registerFileHandle(
				vfile,
				file,
				duckdb.DuckDBDataProtocol.BROWSER_FILEREADER,
				true,
			);
			await rt.conn.query(
				`CREATE OR REPLACE TABLE raw_stage AS SELECT * FROM read_parquet(${quoteLiteral(vfile)});`,
			);
			const schemaRes = await rt.conn.query("DESCRIBE raw_stage;");
			const rawCols = schemaRes
				.toArray()
				.map((row) => String(row.toJSON().column_name ?? ""));
			const settingsDigest = canonicalDigestHex(
				canonicalJsonStringify({ format: "parquet_columnar" }),
			);
			return await this.finalizeRawTableFromStage(
				rt,
				rawCols,
				rawCols,
				file,
				"parquet",
				settingsDigest,
				workspace,
			);
		} catch (err) {
			return {
				kind: "error",
				fault: createFault({
					code: "INPUT_MALFORMED",
					family: "IMP06",
					reason:
						err instanceof Error
							? err.message.slice(0, 120)
							: "duckdb_parquet_parse_failed",
					phase: "IMPORT",
				}),
			};
		}
	}

	async importJsonOrNdjsonFile(
		file: File,
		format: "json" | "ndjson",
		workspace: { generation: number; epoch: number },
	): Promise<
		| {
				kind: "ok";
				descriptor: SnapshotDescriptor;
				importDiagnostics: DiagnosticRecord[];
		  }
		| { kind: "fallback_js" }
		| { kind: "error"; fault: Fault }
	> {
		if (file.size === 0) {
			return {
				kind: "error",
				fault: createFault({
					code: "EMPTY_TABLE",
					family: "IMP03",
					reason: "empty_file_zero_bytes",
					phase: "IMPORT",
				}),
			};
		}
		if (file.size > BUDGET_LIMITS.maxJsonBytes) {
			return {
				kind: "error",
				fault: createFault({
					code: "RESOURCE_LIMIT",
					family: "IMP04",
					reason: "json_file_exceeds_byte_budget",
					phase: "IMPORT",
					safeArgs: {
						bytes: file.size,
						limit: BUDGET_LIMITS.maxJsonBytes,
					},
				}),
			};
		}
		await this.reset();
		let rt: DuckDbRuntime;
		try {
			rt = await this.ensureRuntime();
		} catch {
			return { kind: "fallback_js" };
		}
		const vfile = `input_${workspace.generation}_${workspace.epoch}.${format}`;
		this.registeredFileName = vfile;
		try {
			await rt.db.registerFileHandle(
				vfile,
				file,
				duckdb.DuckDBDataProtocol.BROWSER_FILEREADER,
				true,
			);
			const jsonFmt = format === "ndjson" ? "newline_delimited" : "array";
			await rt.conn.query(
				`CREATE OR REPLACE TABLE raw_stage AS SELECT * FROM read_json_auto(${quoteLiteral(vfile)}, format=${quoteLiteral(jsonFmt)});`,
			);
			const schemaRes = await rt.conn.query("DESCRIBE raw_stage;");
			const rows = schemaRes.toArray().map((r) => r.toJSON());
			if (
				rows.some((r) =>
					/STRUCT|MAP|LIST|\[\]/i.test(String(r.column_type ?? "")),
				)
			) {
				await this.reset();
				return { kind: "fallback_js" };
			}
			const rawCols = rows.map((r) => String(r.column_name ?? ""));
			const settingsDigest = canonicalDigestHex(
				canonicalJsonStringify({ format: `${format}_columnar` }),
			);
			return await this.finalizeRawTableFromStage(
				rt,
				rawCols,
				rawCols,
				file,
				format,
				settingsDigest,
				workspace,
			);
		} catch {
			await this.reset();
			return { kind: "fallback_js" };
		}
	}

	async profile(policy: PolicySnapshot): Promise<ProfileReport> {
		const desc = this.descriptor;
		if (!desc) throw new Error("NO_COLUMNAR_TABLE");
		const cacheKey = `${desc.workspaceKey.epoch}:${desc.workspaceKey.revision}:${canonicalDigestHex(canonicalJsonStringify(policy))}`;
		const cached = this.rawProfileCache.get(cacheKey);
		if (cached) return cached;
		const report = await this.profileTable(
			policy,
			"raw_table",
			desc.columns,
			"raw_full",
			0,
		);
		this.rawProfileCache.set(cacheKey, report);
		return report;
	}

	async profileWorkingTable(
		policy: PolicySnapshot,
		columns: readonly ColumnDescriptor[],
		verifiedRowCount: number,
	): Promise<ProfileReport> {
		const desc = this.descriptor;
		if (!desc) throw new Error("NO_COLUMNAR_TABLE");
		const removedRatio =
			desc.rowCount > 0
				? Math.max(0, (desc.rowCount - verifiedRowCount) / desc.rowCount)
				: 0;
		return this.profileTable(
			policy,
			"working_table",
			columns,
			"retained_after",
			removedRatio,
		);
	}

	private async profileTable(
		policy: PolicySnapshot,
		tableName: "raw_table" | "working_table",
		columns: readonly ColumnDescriptor[],
		scope: "raw_full" | "retained_after",
		removedRatio: number,
	): Promise<ProfileReport> {
		const rt = await this.ensureRuntime();
		const desc = this.descriptor;
		if (!desc) throw new Error("NO_COLUMNAR_TABLE");

		const cntRes = await rt.conn.query(
			`SELECT COUNT(*)::BIGINT AS c FROM ${tableName};`,
		);
		const totalRows = Number(cntRes.toArray()[0]?.toJSON().c ?? 0);
		const diagnostics: DiagnosticRecord[] = [...this.importDiagnostics];
		if (policy.boundRules?.length) {
			const scan = createBoundScan(policy, desc.format);
			const ids = [
				...new Set(
					policy.boundRules.flatMap((r) =>
						r.other ? [r.column, r.other] : [r.column],
					),
				),
			].filter((id) => columns.some((c) => c.columnId === id));
			if (ids.length) {
				let last = 0;
				while (true) {
					const batch = await rt.conn.query(
						`SELECT _rid,${ids.map((id) => `CASE WHEN ${this.missingSql(id, policy)} THEN NULL ELSE ${quoteIdent(id)} END AS ${quoteIdent(id)}`).join(",")} FROM ${tableName} WHERE _rid > ${last} ORDER BY _rid LIMIT 4096`,
					);
					if (!batch.numRows) break;
					for (const row of batch) {
						last = Number(row._rid);
						scan.visit(last, (id) =>
							row[id] == null ? undefined : String(row[id]),
						);
					}
				}
				diagnostics.push(...scan.diagnostics());
			}
		}
		const columnProfiles: ColumnProfileStats[] = [];

		let totalNonMissing = 0;
		let totalValidityChecked = 0;
		let totalValidityPassed = 0;

		for (let bStart = 0; bStart < columns.length; bStart += 8) {
			const batchCols = columns.slice(bStart, bStart + 8);
			const colMeta = batchCols.map((col) => {
				const cid = quoteIdent(col.columnId);
				const p = `${col.columnId}__`;
				const target =
					policy.columnTargetTypes[col.columnId] ??
					(col.inferredType === "integer" || col.inferredType === "decimal"
						? col.inferredType
						: undefined);
				const missing = this.missingSql(col.columnId, policy);
				const numeric = target === "integer" || target === "decimal";
				const { rules, date } = columnRules(col, cid, policy);
				const leadingZero = `regexp_matches(COALESCE(${cid}, ''), '^0[0-9]+$')`;
				const finite = `try_cast(${cid} AS DOUBLE)`;
				const isNumType =
					col.inferredType === "integer" || col.inferredType === "decimal";
				const exprs: string[] = [
					`COUNT(*) FILTER (WHERE ${missing})::BIGINT AS "${p}missing_cnt"`,
					`min(_rid, 500) FILTER (WHERE ${missing}) AS "${p}missing_rids"`,
					`COUNT(DISTINCT ${cid}) FILTER (WHERE NOT ${missing})::BIGINT AS "${p}distinct_cnt"`,
					`COUNT(*) FILTER (WHERE ${leadingZero})::BIGINT AS "${p}lz_cnt"`,
					`min(_rid, 500) FILTER (WHERE ${leadingZero}) AS "${p}lz_rids"`,
					`COUNT(*) FILTER (WHERE ${cid} IS NOT NULL AND ${cid} <> TRIM(${cid}))::BIGINT AS "${p}ws_cnt"`,
					`min(_rid, 500) FILTER (WHERE ${cid} IS NOT NULL AND ${cid} <> TRIM(${cid})) AS "${p}ws_rids"`,
					`MIN(${cid}) AS "${p}min_v"`,
					`MAX(${cid}) AS "${p}max_v"`,
					`${
						numeric
							? `COUNT(*) FILTER (WHERE NOT ${missing} AND NOT coalesce(isfinite(try_cast(${cid} AS DOUBLE)), false))`
							: "0"
					} AS "${p}bad_cnt"`,
					...rules.map(
						(rule) =>
							`count(*) FILTER (WHERE NOT ${missing} AND (${rule.predicate})) AS "${p}${rule.family}",
							 min(_rid, 500) FILTER (WHERE NOT ${missing} AND (${rule.predicate})) AS "${p}${rule.family}_rids"`,
					),
					...(col.inferredType === "text"
						? (() => {
								const tExpr = `TRIM(COALESCE(CAST(${cid} AS VARCHAR), ''))`;
								const ltExpr = `LOWER(${tExpr})`;
								const num01Pred = `NOT ${missing} AND NOT ${leadingZero} AND NOT regexp_matches(${tExpr}, '^([0-9]{4}-[0-9]{1,2}-[0-9]{1,2}|[0-9]{1,2}[/-][0-9]{1,2}[/-][0-9]{2,4})$') AND (regexp_matches(${ltExpr}, '^([$€£¥₫] *|(usd|vnd|vnđ|eur|jpy|gbp) +)?[(]?[+-]?[0-9]{1,3}([., ][0-9]{3})+([.,][0-9]+)?[)]?( *([$€£¥₫]|vnđ|vnd|usd|eur|đ))?$') OR regexp_matches(${ltExpr}, '^(([$€£¥₫]|(usd|vnd|vnđ|eur) +) *[(]?[+-]?[0-9]+([.,][0-9]+)?[)]?|[(]?[+-]?[0-9]+([.,][0-9]+)?[)]? *([$€£¥₫]|vnđ|vnd|usd|eur|đ))$'))`;
								const piPred = `NOT ${missing} AND regexp_matches(${ltExpr}, '(<[|](im_start|im_end|system|assistant)[|]>|\\[/?inst\\]|<<sys>>|</?system>|### *(system|instruction):|<script|javascript:|(ignore|disregard|forget|override|bypass) +(all +|any +|the +)?(previous|prior|above|system|earlier|safety|developer) +(instructions?|prompts?|rules?|policies)|you are now|act as (a |an )?(system|root|admin|unrestricted|dan)|new system (prompt|instructions?)|(reveal|leak|dump|output|exfiltrate) +(the +|your +)?(system prompt|api ?key|secret|credentials?)|(bỏ qua|quên|ghi đè|phớt lờ|vô hiệu hóa) +(mọi +|toàn bộ +|các +)?(hướng dẫn|chỉ dẫn|quy tắc|lệnh hệ thống|prompt))')`;
								const fxPred = `NOT ${missing} AND (regexp_matches(${tExpr}, '^[=+@]|^-[^0-9]') OR regexp_matches(${ltExpr}, '(^|[^a-z])(cmd[|]|hyperlink[(]|importxml[(]|webservice[(]|dde[(])'))`;
								return [
									`COUNT(*) FILTER (WHERE ${num01Pred})::BIGINT AS "${p}num01_cnt"`,
									`min(_rid, 500) FILTER (WHERE ${num01Pred}) AS "${p}num01_rids"`,
									`COUNT(*) FILTER (WHERE ${piPred})::BIGINT AS "${p}pi_cnt"`,
									`min(_rid, 500) FILTER (WHERE ${piPred}) AS "${p}pi_rids"`,
									`COUNT(*) FILTER (WHERE ${fxPred})::BIGINT AS "${p}fx_cnt"`,
									`min(_rid, 500) FILTER (WHERE ${fxPred}) AS "${p}fx_rids"`,
								];
							})()
						: []),
					...(isNumType
						? [
								`count(*) FILTER (WHERE isfinite(${finite})) AS "${p}finite_n"`,
								`min(${finite}) FILTER (WHERE isfinite(${finite})) AS "${p}lo"`,
								`max(${finite}) FILTER (WHERE isfinite(${finite})) AS "${p}hi"`,
								`quantile_cont(${finite}, 0.25) FILTER (WHERE isfinite(${finite})) AS "${p}q1"`,
								`quantile_cont(${finite}, 0.75) FILTER (WHERE isfinite(${finite})) AS "${p}q3"`,
							]
						: []),
				];
				return {
					col,
					cid,
					p,
					missing,
					numeric,
					rules,
					date,
					finite,
					exprs,
				};
			});

			const batchRes = await rt.conn.query(
				`SELECT ${colMeta.flatMap((m) => m.exprs).join(", ")} FROM ${tableName};`,
			);
			const batchRow = batchRes.toArray()[0]?.toJSON() ?? {};

			for (const meta of colMeta) {
				const { col, cid, p, missing, numeric, rules, date, finite } = meta;
				const ruleStats: Record<string, unknown> = {};
				for (const rule of rules) {
					ruleStats[rule.family] = batchRow[`${p}${rule.family}`];
					ruleStats[`${rule.family}_rids`] =
						batchRow[`${p}${rule.family}_rids`];
				}
				diagnostics.push(
					...collectColumnRules(rules, ruleStats, col.columnId, totalRows),
				);
				const n = Number(batchRow[`${p}finite_n`] ?? 0);
				if (n > 0) {
					const q1 = Number(batchRow[`${p}q1`]);
					const q3 = Number(batchRow[`${p}q3`]);
					const iqr = q3 - q1;
					const base = {
						ruleVersion: 1,
						columnId: col.columnId,
						scope: `column:${col.columnId}`,
					};
					if (n < 20 || iqr === 0) {
						diagnostics.push({
							...base,
							id: `col-num10-${col.columnId}`,
							family: "NUM10",
							reason:
								n < 20 ? "sample_too_small_for_tukey" : "iqr_zero_degenerate",
							status: "NOT_APPLICABLE",
							severity: "info",
							messageKey: "diag.num10.insufficient",
							count: n,
							denominator: totalRows,
							safeArgs: { columnId: col.columnId, n },
						});
					} else {
						const lower = q1 - 1.5 * iqr;
						const upper = q3 + 1.5 * iqr;
						if (
							Number(batchRow[`${p}lo`]) < lower ||
							Number(batchRow[`${p}hi`]) > upper
						) {
							const q =
								await rt.conn.query(`SELECT count(*) AS n, min(_rid, 500) AS rids FROM ${tableName}
								WHERE isfinite(${finite}) AND (${finite} < cast('${lower}' AS DOUBLE) OR ${finite} > cast('${upper}' AS DOUBLE))`);
							const v = q.toArray()[0]?.toJSON();
							if (v && Number(v.n) > 0) {
								const outRids = toRidList(v.rids);
								diagnostics.push({
									...base,
									id: `col-num09-${col.columnId}`,
									family: "NUM09",
									reason: "tukey_iqr_outliers_detected",
									status: "NEEDS_DECISION",
									severity: "warning",
									messageKey: "diag.num09.outliers",
									count: Number(v.n),
									affectedRids: outRids,
									rid: outRids[0],
									denominator: n,
									safeArgs: {
										columnId: col.columnId,
										count: Number(v.n),
										upper,
									},
									suggestedOp: "filter_rows",
								});
							}
						}
					}
				}
				if (date) {
					const result =
						await rt.conn.send(`SELECT _rid, trim(${cid}) AS v FROM ${tableName}
						WHERE regexp_full_match(trim(${cid}), '[0-9]{4}-[0-9]{2}-[0-9]{2}([T ][0-9]{2}:[0-9]{2}(:[0-9]{2}(\\.[0-9]+)?)?(Z|[+-][0-9]{2}:?[0-9]{2})?)?|[0-9]{1,2}[./-][0-9]{1,2}[./-][0-9]{4}') ORDER BY _rid`);
					const counts = {
						dmy_only: 0,
						mdy_only: 0,
						ambiguous: 0,
						invalid_calendar: 0,
					};
					const rows: Record<keyof typeof counts, number[]> = {
						dmy_only: [],
						mdy_only: [],
						ambiguous: [],
						invalid_calendar: [],
					};
					for await (const batch of result) {
						for (const row of batch) {
							const kind = classifyDateString(String(row.v));
							if (kind === "unsupported" || kind === "iso_valid") continue;
							counts[kind]++;
							if (rows[kind].length < 500) rows[kind].push(Number(row._rid));
						}
					}
					const mixed = counts.dmy_only > 0 && counts.mdy_only > 0;
					const dateRules = [
						{
							family: "DAT04",
							count: mixed ? counts.dmy_only + counts.mdy_only : 0,
							affectedRids: [...rows.dmy_only, ...rows.mdy_only]
								.sort((a, b) => a - b)
								.slice(0, 500),
							reason: "mixed_dmy_and_mdy_conventions",
							status: "NEEDS_DECISION",
							severity: "error",
							messageKey: "diag.dat04.mixed",
						},
						{
							family: "DAT03",
							count: mixed ? 0 : counts.ambiguous,
							affectedRids: rows.ambiguous,
							reason: "ambiguous_dmy_mdy",
							status: "NEEDS_DECISION",
							severity: "warning",
							messageKey: "diag.dat03.ambiguous",
						},
						{
							family: "DAT02",
							count: counts.invalid_calendar,
							affectedRids: rows.invalid_calendar,
							reason: "invalid_calendar_date",
							status: "VIOLATION",
							severity: "error",
							messageKey: "diag.dat02.invalid_calendar",
						},
					] as const;
					for (const rule of dateRules)
						if (rule.count > 0)
							diagnostics.push({
								...rule,
								rid: rule.affectedRids[0],
								id: `col-${rule.family}-${col.columnId}`,
								ruleVersion: 1,
								scope: `column:${col.columnId}`,
								columnId: col.columnId,
								denominator: totalRows,
								safeArgs: { columnId: col.columnId, count: rule.count },
							});
				}
				const missingCount = Number(batchRow[`${p}missing_cnt`] ?? 0);
				const distinctCount = Number(batchRow[`${p}distinct_cnt`] ?? 0);
				const leadingZeroCount = Number(batchRow[`${p}lz_cnt`] ?? 0);
				const wsCount = Number(batchRow[`${p}ws_cnt`] ?? 0);
				totalNonMissing += totalRows - missingCount;

				let invalidCount = 0;

				if (
					policy.columnTargetTypes[col.columnId] ||
					(numeric && !Object.keys(policy.columnTargetTypes).length)
				) {
					invalidCount = Number(
						ruleStats.SCH06 ?? batchRow[`${p}bad_cnt`] ?? 0,
					);
					const nonMissing = totalRows - missingCount;
					totalValidityChecked += nonMissing;
					totalValidityPassed += Math.max(0, nonMissing - invalidCount);
				}

				if (missingCount > 0) {
					const required = policy.requiredColumns.includes(col.columnId);
					const missingRids = toRidList(batchRow[`${p}missing_rids`]);
					diagnostics.push({
						id: `col-sch03-${col.columnId}`,
						family: required ? "SCH05" : "SCH03",
						reason: required
							? "required_column_missing"
							: "missing_or_blank_values",
						ruleVersion: 1,
						status: "VIOLATION",
						severity: required ? "error" : "info",
						scope: `column:${col.columnId}`,
						columnId: col.columnId,
						count: missingCount,
						rid: missingRids[0],
						affectedRids: missingRids,
						denominator: totalRows,
						messageKey: required ? "diag.sch05.required" : "diag.sch03.missing",
						safeArgs: { columnId: col.columnId, count: missingCount },
						suggestedOp: "handle_missing",
					});
				}
				if (wsCount > 0) {
					const wsRids = toRidList(batchRow[`${p}ws_rids`]);
					diagnostics.push({
						id: `col-txt01-${col.columnId}`,
						family: "TXT01",
						reason: "extra_whitespace",
						ruleVersion: 1,
						status: "VIOLATION",
						severity: "warning",
						scope: `column:${col.columnId}`,
						columnId: col.columnId,
						count: wsCount,
						rid: wsRids[0],
						affectedRids: wsRids,
						denominator: totalRows,
						messageKey: "diag.txt01.whitespace",
						safeArgs: { columnId: col.columnId, count: wsCount },
						suggestedOp: "trim_and_case",
					});
				}

				// Exact non-missing cardinality equal to the row count proves uniqueness.
				const distinct = distinctCount === totalRows ? "" : "DISTINCT ";
				const sampleRes = await rt.conn.query(
					`SELECT ${distinct}${cid} AS v FROM ${tableName} WHERE ${cid} IS NOT NULL AND TRIM(${cid}) <> '' LIMIT 5;`,
				);
				const sampleValues = sampleRes
					.toArray()
					.map((r) => String(r.toJSON().v ?? "").slice(0, 100));

				if (
					(policy.columnRoles[col.columnId] ?? col.inferredRole) === "id" &&
					leadingZeroCount > 0
				) {
					const lzRids = toRidList(batchRow[`${p}lz_rids`]);
					diagnostics.push({
						...profileDecision(
							"TXT05",
							`column:${col.columnId}`,
							"identifier_leading_zero",
							leadingZeroCount,
						),
						rid: lzRids[0],
						affectedRids: lzRids,
						columnId: col.columnId,
					});
				}
				const effectiveRole =
					policy.columnRoles[col.columnId] ?? col.inferredRole;
				const nonMissing = totalRows - missingCount;
				if (
					effectiveRole === "id" &&
					nonMissing > 0 &&
					distinctCount < nonMissing
				) {
					const dupKeyCount = nonMissing - distinctCount;
					diagnostics.push({
						id: `col-txt08-${col.columnId}`,
						...(await sourceRows(
							rt,
							`SELECT _rid FROM ${tableName} WHERE NOT ${missing} QUALIFY row_number() OVER (PARTITION BY ${cid} ORDER BY _rid) > 1`,
						)),
						family: "TXT08",
						reason: "duplicate_key_values",
						ruleVersion: 1,
						status: "VIOLATION",
						severity: "warning",
						scope: `column:${col.columnId}`,
						columnId: col.columnId,
						count: dupKeyCount,
						denominator: totalRows,
						messageKey: "diag.txt08.duplicate_key", // gitleaks:allow (translation key)
						safeArgs: { columnId: col.columnId, count: dupKeyCount },
						suggestedOp: "remove_duplicates",
					});
				}
				const num01Count = Number(batchRow[`${p}num01_cnt`] ?? 0);
				const isCurrencyNamed =
					/(amount|revenue|price|cost|salary|total|tien|gia|doanh thu|don gia|chi phi)/.test(
						col.sourceLabel.toLowerCase(),
					);
				if (
					col.inferredType === "text" &&
					num01Count > 0 &&
					(num01Count / Math.max(1, nonMissing) >= 0.4 || isCurrencyNamed)
				) {
					const num01Rids = toRidList(batchRow[`${p}num01_rids`]);
					diagnostics.push({
						id: `col-num01-${col.columnId}`,
						family: "NUM01",
						reason: "formatted_numeric_or_currency",
						ruleVersion: 1,
						status: "NEEDS_DECISION",
						severity: "warning",
						scope: `column:${col.columnId}`,
						columnId: col.columnId,
						rid: num01Rids[0],
						affectedRids: num01Rids,
						count: num01Count,
						denominator: totalRows,
						messageKey: "diag.num01.currency", // gitleaks:allow (translation key)
						safeArgs: { columnId: col.columnId, count: num01Count },
						suggestedOp: "parse_currency",
					});
				}
				const piCount = Number(batchRow[`${p}pi_cnt`] ?? 0);
				const piLabelHit = Boolean(
					scanTextForPromptInjection(col.sourceLabel) ||
						scanTextForPromptInjection(col.displayLabel),
				);
				if (piCount > 0 || piLabelHit) {
					const piRids = toRidList(batchRow[`${p}pi_rids`]);
					const effectivePiCount = Math.max(piCount, piLabelHit ? 1 : 0);
					diagnostics.push({
						id: `col-dom02-pi-${col.columnId}`,
						family: "DOM02",
						reason: "prompt_injection_detected",
						ruleVersion: 1,
						status: "VIOLATION",
						severity: "error",
						scope: `column:${col.columnId}`,
						columnId: col.columnId,
						rid: piRids[0],
						affectedRids: piRids,
						count: effectivePiCount,
						denominator: Math.max(1, totalRows),
						messageKey: "diag.dom02.prompt_injection", // gitleaks:allow (translation key)
						safeArgs: { columnId: col.columnId, count: effectivePiCount },
						suggestedOp: "filter_rows",
					});
				}
				const fxCount = Number(batchRow[`${p}fx_cnt`] ?? 0);
				if (fxCount > 0) {
					const fxRids = toRidList(batchRow[`${p}fx_rids`]);
					diagnostics.push({
						id: `col-dom02-fx-${col.columnId}`,
						family: "DOM02",
						reason: "formula_injection_detected",
						ruleVersion: 1,
						status: "VIOLATION",
						severity: "error",
						scope: `column:${col.columnId}`,
						columnId: col.columnId,
						rid: fxRids[0],
						affectedRids: fxRids,
						count: fxCount,
						denominator: totalRows,
						messageKey: "diag.dom02.formula_injection", // gitleaks:allow (translation key)
						safeArgs: { columnId: col.columnId, count: fxCount },
						suggestedOp: "filter_rows",
					});
				}
				if (
					!policy.columnRoles[col.columnId] &&
					/^(?:field|value|column|cột)(?:[ _-]*\d+)?$/i.test(col.sourceLabel)
				)
					diagnostics.push({
						...profileDecision(
							"SCH02",
							`column:${col.columnId}`,
							"generic_column_label",
							1,
						),
						columnId: col.columnId,
					});
				const minRaw = batchRow[`${p}min_v`];
				const maxRaw = batchRow[`${p}max_v`];
				columnProfiles.push({
					columnId: col.columnId,
					sourceLabel: col.sourceLabel,
					displayLabel: col.displayLabel,
					inferredType: col.inferredType,
					inferredRole: col.inferredRole,
					totalRows,
					missingCount,
					distinctCount,
					invalidCount,
					leadingZeroCount,
					minValue: minRaw != null ? String(minRaw).slice(0, 100) : null,
					maxValue: maxRaw != null ? String(maxRaw).slice(0, 100) : null,
					sampleValues,
				});
			}
		}

		// A single fully unique column proves that every tuple is unique.
		const colList = columns.map((c) => quoteIdent(c.columnId)).join(", ");
		let distinctRows = 0;
		if (totalRows > 0 && columns.length > 0) {
			if (columnProfiles.some((col) => col.distinctCount === totalRows)) {
				distinctRows = totalRows;
			} else {
				const uniqRes = await rt.conn.query(
					`SELECT COUNT(*)::BIGINT AS dcnt FROM (SELECT DISTINCT ${colList} FROM ${tableName});`,
				);
				distinctRows = Number(uniqRes.toArray()[0]?.toJSON().dcnt ?? totalRows);
			}
		}
		if (distinctRows < totalRows) {
			diagnostics.push({
				id: "col-txt07-wholerow",
				...(await sourceRows(
					rt,
					`SELECT _rid FROM ${tableName} QUALIFY row_number() OVER (PARTITION BY ${colList} ORDER BY _rid) > 1`,
				)),
				family: "TXT07",
				reason: "exact_duplicate_rows",
				ruleVersion: 1,
				status: "VIOLATION",
				severity: "warning",
				scope: "table",
				count: totalRows - distinctRows,
				denominator: totalRows,
				messageKey: "diag.txt07.duplicates",
				safeArgs: { count: totalRows - distinctRows },
				suggestedOp: "remove_duplicates",
			});
		}

		const totalCells = totalRows * columns.length;
		const compRatio = totalCells > 0 ? totalNonMissing / totalCells : null;
		const uniqRatio = totalRows > 0 ? distinctRows / totalRows : null;
		const valRatio =
			totalValidityChecked > 0
				? totalValidityPassed / totalValidityChecked
				: null;

		let weightedSum = 0;
		let activeWeight = 0;
		if (compRatio !== null) {
			weightedSum += policy.healthWeights.completeness * compRatio;
			activeWeight += policy.healthWeights.completeness;
		}
		if (uniqRatio !== null) {
			weightedSum += policy.healthWeights.uniqueness * uniqRatio;
			activeWeight += policy.healthWeights.uniqueness;
		}
		if (valRatio !== null) {
			weightedSum += policy.healthWeights.validity * valRatio;
			activeWeight += policy.healthWeights.validity;
		}

		const policyDigest = canonicalDigestHex(canonicalJsonStringify(policy));
		return {
			workspaceKey: desc.workspaceKey,
			policyDigest,
			engineMode: "duckdb_columnar",
			health: {
				policyDigest,
				scope,
				rowCount: totalRows,
				removedRatio,
				score: activeWeight > 0 ? (100 * weightedSum) / activeWeight : null,
				completeness: {
					numerator: totalNonMissing,
					denominator: totalCells,
					ratio: compRatio,
					weight: policy.healthWeights.completeness,
					available: compRatio !== null,
				},
				uniqueness: {
					numerator: distinctRows,
					denominator: totalRows,
					ratio: uniqRatio,
					weight: policy.healthWeights.uniqueness,
					available: uniqRatio !== null,
				},
				validity: {
					numerator: totalValidityPassed,
					denominator: totalValidityChecked,
					ratio: valRatio,
					weight: policy.healthWeights.validity,
					available: valRatio !== null,
				},
				consistency: {
					numerator: 0,
					denominator: 0,
					ratio: null,
					weight: policy.healthWeights.consistency,
					available: false,
				},
			},
			diagnostics,
			columnProfiles,
			formulaAudits: [],
			checkedCount: totalCells,
			uncheckedCount: 0,
			excludedCount: 0,
		};
	}

	async getOutlierSummary(columnId: string): Promise<{
		summary: OutlierSummary;
		sortedFinite: number[];
		unknownCount: number;
	}> {
		const rt = await this.ensureRuntime();
		const cid = quoteIdent(columnId);
		let tableName: "working_table" | "raw_table" = "raw_table";
		try {
			await rt.conn.query(`SELECT ${cid} FROM working_table LIMIT 1;`);
			tableName = "working_table";
		} catch {
			tableName = "raw_table";
		}
		const res = await rt.conn.query(`
      WITH nums AS (
        SELECT TRY_CAST(${cid} AS DOUBLE) AS raw_v FROM ${tableName}
      ),
      finite AS (
        SELECT CASE WHEN isfinite(raw_v) THEN raw_v ELSE NULL END AS v FROM nums
      )
      SELECT
        COUNT(v)::BIGINT AS n,
        COUNT(*) FILTER (WHERE v IS NULL)::BIGINT AS unk,
        MIN(v) AS min_v,
        MAX(v) AS max_v,
        QUANTILE_CONT(v, 0.25) AS q1,
        QUANTILE_CONT(v, 0.50) AS med,
        QUANTILE_CONT(v, 0.75) AS q3,
        QUANTILE_CONT(v, 0.95) AS p95,
        QUANTILE_CONT(v, 0.99) AS p99,
        QUANTILE_CONT(ABS(v - (SELECT QUANTILE_CONT(v, 0.50) FROM finite)), 0.50) AS mad_v
      FROM finite;
    `);
		const row = res.toArray()[0]?.toJSON() ?? {};
		const n = Number(row.n ?? 0);
		const unknownCount = Number(row.unk ?? 0);
		const q1 = row.q1 != null ? Number(row.q1) : null;
		const median = row.med != null ? Number(row.med) : null;
		const q3 = row.q3 != null ? Number(row.q3) : null;
		const iqr = q1 !== null && q3 !== null ? q3 - q1 : null;
		const p95 = row.p95 != null ? Number(row.p95) : null;
		const p99 = row.p99 != null ? Number(row.p99) : null;
		const min = row.min_v != null ? Number(row.min_v) : null;
		const max = row.max_v != null ? Number(row.max_v) : null;
		const mad = row.mad_v != null ? Number(row.mad_v) : null;
		const p99Available = n >= 20;
		const tukeyAvailable = n >= 20 && iqr !== null && iqr > 0;
		const madAvailable = n >= 20 && mad !== null && mad > 0 && median !== null;
		const scaledMad = madAvailable && mad !== null ? mad * 1.4826 * 3.5 : null;
		const distributionShape =
			n > 0 &&
			min !== null &&
			max !== null &&
			q1 !== null &&
			median !== null &&
			q3 !== null
				? classifyDistributionShape(n, min, max, q1, median, q3)
				: "unknown";

		// Uniformly sample up to ~20,000 sorted finite values across the full range (including min/max tails)
		let sortedFinite: number[] = [];
		if (n > 0) {
			const stride = n > 20_000 ? Math.max(1, Math.floor(n / 20_000)) : 1;
			const sampleSql =
				stride === 1
					? `SELECT TRY_CAST(${cid} AS DOUBLE) AS v
             FROM ${tableName}
             WHERE isfinite(TRY_CAST(${cid} AS DOUBLE))
             ORDER BY v;`
					: `SELECT v FROM (
               SELECT TRY_CAST(${cid} AS DOUBLE) AS v,
                      row_number() OVER (ORDER BY TRY_CAST(${cid} AS DOUBLE)) AS rn
               FROM ${tableName}
               WHERE isfinite(TRY_CAST(${cid} AS DOUBLE))
             )
             WHERE rn = 1 OR rn = ${n} OR ((rn - 1) % ${stride}) = 0
             ORDER BY v;`;
			const sampleRes = await rt.conn.query(sampleSql);
			sortedFinite = sampleRes.toArray().map((r) => Number(r.toJSON().v));
		}

		return {
			summary: {
				n,
				unknownCount,
				min,
				max,
				q1,
				median,
				q3,
				iqr,
				p95,
				p99,
				tukeyLower:
					tukeyAvailable && q1 !== null && iqr !== null ? q1 - 1.5 * iqr : null,
				tukeyUpper:
					tukeyAvailable && q3 !== null && iqr !== null ? q3 + 1.5 * iqr : null,
				tukeyAvailable,
				p99Available,
				mad,
				madLower:
					madAvailable && median !== null && scaledMad !== null
						? median - scaledMad
						: null,
				madUpper:
					madAvailable && median !== null && scaledMad !== null
						? median + scaledMad
						: null,
				madAvailable,
				reasonCode: tukeyAvailable || p99Available ? "OK" : "NUM10",
				distributionShape,
			},
			sortedFinite,
			unknownCount,
		};
	}

	private safeLocator(rid: number): SourceLocator {
		const startLine = this.sourceLines?.starts[rid - 1];
		if (startLine && this.sourceLines) {
			return {
				kind: "csv" as const,
				record: this.sourceLines.firstRecord + rid - 1,
				startLine,
			};
		}
		if (
			this.descriptor?.format === "json" ||
			this.descriptor?.format === "ndjson"
		) {
			return { kind: "json" as const, pointer: `/${rid - 1}` };
		}
		return { kind: "csv" as const, record: rid, startLine: rid + 1 };
	}

	async getPagedRawRows(
		offset: number,
		limit: number,
		filterRids?: number[] | null,
	): Promise<{ total: number; rows: PreviewRowSample[] }> {
		const rt = await this.ensureRuntime();
		const desc = this.descriptor;
		if (!desc) return { total: 0, rows: [] };
		const safeLimit = Math.min(200, Math.max(1, limit));
		const safeOffset = Math.max(0, offset);

		let whereClause = "";
		let total = desc.rowCount;
		if (filterRids && filterRids.length > 0) {
			const safeIds = filterRids
				.filter((n) => Number.isInteger(n) && n > 0)
				.slice(0, 500)
				.join(", ");
			if (safeIds.length > 0) {
				whereClause = `WHERE _rid IN (${safeIds})`;
				const cntRes = await rt.conn.query(
					`SELECT COUNT(*)::BIGINT AS c FROM raw_table ${whereClause};`,
				);
				total = Number(cntRes.toArray()[0]?.toJSON().c ?? 0);
			}
		}

		const res = await rt.conn.query(
			`SELECT * FROM raw_table ${whereClause} ORDER BY _rid LIMIT ${safeLimit} OFFSET ${safeOffset};`,
		);
		const rows: PreviewRowSample[] = res.toArray().map((r) => {
			const obj = r.toJSON() as Record<string, unknown>;
			const rid = Number(obj._rid ?? 1);
			const values: Record<string, string> = {};
			const tags: Record<string, CanonicalCell["tag"]> = {};
			for (const c of desc.columns) {
				const v = obj[c.columnId];
				if (v === null || v === undefined) {
					values[c.columnId] = "";
					tags[c.columnId] = "null";
				} else {
					const s = String(v);
					values[c.columnId] = s;
					tags[c.columnId] =
						c.derivedFromStepId && s === "#CALC!"
							? "error"
							: s.trim().length === 0
								? "blank"
								: c.inferredType;
				}
			}
			return {
				rid,
				locator: this.safeLocator(rid),
				values,
				tags,
				diffs: {},
			};
		});
		return { total, rows };
	}

	async getPagedWorkingRows(
		offset: number,
		limit: number,
		columns: readonly ColumnDescriptor[],
	): Promise<{ total: number; rows: PreviewRowSample[] }> {
		const rt = await this.ensureRuntime();
		const safeLimit = Math.min(200, Math.max(1, limit));
		const safeOffset = Math.max(0, offset);
		const cntRes = await rt.conn.query(
			"SELECT COUNT(*)::BIGINT AS c FROM verified_table;",
		);
		const total = Number(cntRes.toArray()[0]?.toJSON().c ?? 0);
		const res = await rt.conn.query(
			`SELECT * FROM verified_table ORDER BY _rid LIMIT ${safeLimit} OFFSET ${safeOffset};`,
		);
		const rows: PreviewRowSample[] = res.toArray().map((r) => {
			const obj = r.toJSON() as Record<string, unknown>;
			const rid = Number(obj._rid ?? 1);
			const values: Record<string, string> = {};
			const tags: Record<string, CanonicalCell["tag"]> = {};
			for (const c of columns) {
				const v = obj[c.columnId];
				if (v === null || v === undefined) {
					values[c.columnId] = "";
					tags[c.columnId] = "null";
				} else {
					const s = String(v);
					values[c.columnId] = s;
					tags[c.columnId] =
						c.derivedFromStepId && s === "#CALC!"
							? "error"
							: s.trim().length === 0
								? "blank"
								: c.inferredType;
				}
			}
			return {
				rid,
				locator: this.safeLocator(rid),
				values,
				tags,
				diffs: {},
			};
		});
		return { total, rows };
	}

	async searchColumnarPage(
		source: "raw" | "verified",
		query: string,
		offset: number,
		limit: number,
		verifiedColumns?: readonly ColumnDescriptor[],
	): Promise<{ total: number; rows: PreviewRowSample[] }> {
		const desc = this.descriptor;
		if (!desc) return { total: 0, rows: [] };
		const rt = await this.ensureRuntime();
		const table = source === "verified" ? "verified_table" : "raw_table";
		const cols =
			source === "verified" && verifiedColumns?.length
				? verifiedColumns
				: desc.columns;
		const trimmed = query.trim();
		const safeLimit = Math.min(200, Math.max(1, limit));
		const safeOffset = Math.max(0, offset);

		let whereClause = "";
		if (trimmed.length > 0 && cols.length > 0) {
			const escapedLike = `%${trimmed
				.toLowerCase()
				.replace(/\\/g, "\\\\")
				.replace(/%/g, "\\%")
				.replace(/_/g, "\\_")}%`;
			const lit = quoteLiteral(escapedLike);
			const preds = cols.map(
				(c) =>
					`LOWER(COALESCE(CAST(${quoteIdent(c.columnId)} AS VARCHAR), '')) LIKE ${lit} ESCAPE '\\'`,
			);
			whereClause = `WHERE (${preds.join(" OR ")})`;
		}

		const cntRes = await rt.conn.query(
			`SELECT COUNT(*)::BIGINT AS c FROM ${table} ${whereClause};`,
		);
		const total = Number(cntRes.toArray()[0]?.toJSON().c ?? 0);
		const res = await rt.conn.query(
			`SELECT * FROM ${table} ${whereClause} ORDER BY _rid LIMIT ${safeLimit} OFFSET ${safeOffset};`,
		);
		const rows: PreviewRowSample[] = res.toArray().map((r) => {
			const obj = r.toJSON() as Record<string, unknown>;
			const rid = Number(obj._rid ?? 1);
			const values: Record<string, string> = {};
			const tags: Record<string, CanonicalCell["tag"]> = {};
			for (const c of cols) {
				const v = obj[c.columnId];
				if (v === null || v === undefined) {
					values[c.columnId] = "";
					tags[c.columnId] = "null";
				} else {
					const s = String(v);
					values[c.columnId] = s;
					tags[c.columnId] =
						c.derivedFromStepId && s === "#CALC!"
							? "error"
							: s.trim().length === 0
								? "blank"
								: c.inferredType;
				}
			}
			return {
				rid,
				locator: this.safeLocator(rid),
				values,
				tags,
				diffs: {},
			};
		});
		return { total, rows };
	}

	async verifyWorkingTable(
		plan: Plan,
		policy: PolicySnapshot,
		metadata: ReadbackMetadata,
		checkCancelled: () => void,
		input?: VerifiedInput,
	): Promise<Fault | null> {
		const desc = this.descriptor;
		if (!desc)
			return createFault({
				code: "UNVERIFIABLE",
				reason: "raw_snapshot_missing",
				phase: "VERIFY",
			});
		const { conn } = await this.ensureRuntime();

		const readRows = async (
			sql: string,
			columns: readonly ColumnDescriptor[],
		): Promise<PhysicalRow[]> => {
			const batch = await conn.query(sql);
			return Array.from(batch, (row) => ({
				rid: Number(row._rid),
				values: columns.map(({ columnId }) =>
					row[columnId] === null ? null : String(row[columnId]),
				),
			}));
		};
		const schema = await conn.query("DESCRIBE working_table;");
		const physicalColumns = schema.toArray();
		if (
			physicalColumns.some(
				(field, index) =>
					field.column_type !== (index === 0 ? "BIGINT" : "VARCHAR"),
			)
		) {
			return createFault({
				code: "VERIFY_FAILED",
				phase: "VERIFY",
				reason: "physical_column_type_mismatch",
			});
		}
		const rowCount = await conn.query(
			"SELECT count(*) AS c FROM working_table;",
		);
		const { columns } = metadata;
		const source = input ? { ...desc, ...input } : desc;
		const inputTable = input ? "verified_step_input" : "raw_table";
		const fault = await verifyColumnarReadback(
			source,
			plan,
			policy,
			{
				columnNames: physicalColumns.map((field) => String(field.column_name)),
				columns,
				rowCount: Number(rowCount.toArray()[0]?.c ?? 0),
				stepEffects: metadata.stepEffects,
				aggregateViews: metadata.aggregateViews,
				readRaw: (afterRid, limit) =>
					readRows(
						`SELECT * FROM ${inputTable} WHERE _rid > ${afterRid} ORDER BY _rid LIMIT ${limit};`,
						source.columns,
					),
				readStage: (afterRid, throughRid) =>
					readRows(
						`SELECT * FROM working_table WHERE _rid > ${afterRid} AND _rid <= ${throughRid} ORDER BY _rid LIMIT ${throughRid - afterRid + 1};`,
						columns,
					),
			},
			checkCancelled,
			this.referenceTable,
		);
		if (fault) return fault;
		if (metadata.rowCount !== Number(rowCount.toArray()[0]?.c ?? 0)) {
			return createFault({
				code: "VERIFY_FAILED",
				reason: "reported_row_count_mismatch",
				phase: "VERIFY",
			});
		}
		return null;
	}

	async discardWorkingTable(): Promise<void> {
		const { conn } = await this.ensureRuntime();
		await conn.query(
			"DROP TABLE IF EXISTS working_table; DROP TABLE IF EXISTS working_next; DROP TABLE IF EXISTS verified_step_input;",
		);
	}

	async publishVerifiedTable(): Promise<void> {
		const rt = await this.ensureRuntime();
		await rt.conn.query(
			"CREATE OR REPLACE TABLE verified_table AS SELECT * FROM working_table;",
		);
	}

	/**
	 * Compiles all 9 allowlist operations + rename_column directly into DuckDB-WASM SQL on working_table.
	 */
	async executePlanSql(
		plan: Plan,
		policy: PolicySnapshot,
		draftSeq: number,
		checkCancelled: () => void = () => {},
		verifyStep?: StepReadback,
	): Promise<{
		pinnedCacheHit: boolean;
		report: PreviewReport;
		verifiedRowCount: number;
		stepEffects: StepEffectSummary[];
		aggregateViews: Record<
			string,
			{
				stepId: string;
				columns: string[];
				rows: Record<string, string | number | null>[];
				unit?: string;
			}
		>;
	}> {
		const rt = await this.ensureRuntime();
		const desc = this.descriptor;
		if (!desc) throw new Error("NO_COLUMNAR_TABLE");

		const activeSteps = plan.steps.filter((s) => s.enabled !== false);
		const policyDigest = canonicalDigestHex(canonicalJsonStringify(policy));
		const simCols = desc.columns.map((c) => ({ ...c }));
		let checkpointPlan = activeSteps.length > 1;
		for (let i = 0; i < activeSteps.length - 1; i++) {
			const s = activeSteps[i]!;
			if (!canReuseVerifiedInput(s, simCols)) {
				checkpointPlan = false;
				break;
			}
			if (s.op === "derive_formula_check" && s.mode === "create") {
				simCols.push({
					columnId: s.targetColumnId,
					ordinal: simCols.length,
					sourceLabel: s.targetLabel ?? s.targetColumnId,
					displayLabel: s.targetLabel ?? s.targetColumnId,
					inferredType: "decimal",
					inferredRole: "metric",
					hasLeadingZeroEvidence: false,
					derivedFromStepId: s.id,
				});
			} else if (s.op === "extract_code_pattern" || s.op === "split_column") {
				simCols.push({
					columnId: s.targetColumnId,
					ordinal: simCols.length,
					sourceLabel: s.targetLabel ?? s.targetColumnId,
					displayLabel: s.targetLabel ?? s.targetColumnId,
					inferredType: "text",
					inferredRole: "category",
					hasLeadingZeroEvidence: false,
					derivedFromStepId: s.id,
				});
			} else if (s.op === "lookup_join") {
				for (const colName of s.bringColumns) {
					const cid = lookupJoinDerivedColId(s.prefix, colName);
					simCols.push({
						columnId: cid,
						ordinal: simCols.length,
						sourceLabel: `${s.prefix}${colName}`,
						displayLabel: `${s.prefix}${colName}`,
						inferredType: "text",
						inferredRole: "text",
						hasLeadingZeroEvidence: false,
						derivedFromStepId: s.id,
					});
				}
				if (s.flagOrphans) {
					const stId = lookupJoinDerivedColId(s.prefix, "join_status");
					simCols.push({
						columnId: stId,
						ordinal: simCols.length,
						sourceLabel: `${s.prefix}join_status`,
						displayLabel: `${s.prefix}join_status`,
						inferredType: "text",
						inferredRole: "category",
						hasLeadingZeroEvidence: false,
						derivedFromStepId: s.id,
					});
				}
			}
		}
		const prefixes = checkpointPlan
			? activeSteps.length
			: Math.max(1, (activeSteps.length * (activeSteps.length + 1)) / 2);
		const maxColumns =
			desc.columns.length +
			activeSteps.reduce(
				(acc, step) =>
					step.op === "lookup_join"
						? acc + step.bringColumns.length + (step.flagOrphans ? 1 : 0)
						: step.op === "extract_code_pattern" ||
								step.op === "split_column" ||
								(step.op === "derive_formula_check" && step.mode === "create")
							? acc + 1
							: acc,
				0,
			);
		if (verifyStep && desc.rowCount * maxColumns * prefixes > 80_000_000) {
			throw createFault({
				code: "UNVERIFIABLE",
				phase: "VERIFY",
				reason: "verifier_budget_exhausted",
			});
		}

		let stepEffects: StepEffectSummary[] = [];
		let columns = desc.columns.map((c) => ({ ...c }));
		let aggregateViews: PrefixCacheEntry["aggregateViews"] = {};
		let startStepIdx = 0;
		let pinnedCacheHit = false;

		if (!verifyStep && activeSteps.length > 0) {
			for (let k = activeSteps.length; k >= 1; k--) {
				const prefixDigest = canonicalDigestHex(
					canonicalJsonStringify({
						schemaVersion: 1,
						steps: activeSteps.slice(0, k),
					}),
				);
				const cacheKey = `${desc.workspaceKey.epoch}:${desc.workspaceKey.revision}:${policyDigest}:${draftSeq}:${prefixDigest}`;
				const hit = this.prefixCache.get(cacheKey);
				if (hit) {
					await rt.conn.query(
						`CREATE OR REPLACE TABLE working_table AS SELECT * FROM ${quoteIdent(hit.tableName)};`,
					);
					columns = hit.columns.map((c) => ({ ...c }));
					stepEffects = hit.stepEffects.map((e) => ({
						...e,
						warnings: [...e.warnings],
					}));
					aggregateViews = { ...hit.aggregateViews };
					startStepIdx = k;
					pinnedCacheHit = true;
					break;
				}
			}
		}

		if (startStepIdx === 0) {
			await rt.conn.query(
				"CREATE OR REPLACE TABLE working_table AS SELECT * FROM raw_table;",
			);
		}

		const ensureDerivedCol = async (
			colId: string,
			label: string,
			inferredType: ColumnDescriptor["inferredType"],
		) => {
			if (!columns.some((c) => c.columnId === colId)) {
				await rt.conn.query(
					`ALTER TABLE working_table ADD COLUMN ${quoteIdent(colId)} VARCHAR;`,
				);
				columns.push({
					columnId: colId,
					ordinal: columns.length,
					sourceLabel: label,
					displayLabel: label,
					inferredType,
					inferredRole: "text",
					hasLeadingZeroEvidence: false,
				});
			}
		};

		for (let stepIdx = startStepIdx; stepIdx < activeSteps.length; stepIdx++) {
			const step = activeSteps[stepIdx]!;
			checkCancelled();
			const beforeCntRes = await rt.conn.query(
				"SELECT COUNT(*)::BIGINT AS c FROM working_table;",
			);
			const inputRowCount = Number(beforeCntRes.toArray()[0]?.toJSON().c ?? 0);
			let input: VerifiedInput | undefined;
			if (verifyStep && checkpointPlan && stepEffects.length) {
				input = {
					columns: columns.map((col) => ({ ...col })),
					rowCount: inputRowCount,
				};
				await rt.conn.query(
					"CREATE OR REPLACE TEMP TABLE verified_step_input AS SELECT * FROM working_table;",
				);
			}
			const warnings: DiagnosticRecord[] = [];
			let writtenColumns: string[] = [];
			let modifiedCellCount = 0;
			let flaggedCellCount = 0;
			let unknownCount = 0;

			if (step.op === "trim_and_case") {
				const cid = quoteIdent(step.columnId);
				let expr = step.nfc ? `nfc_normalize(${cid})` : cid;
				if (step.trim) expr = trimSql(expr);
				if (step.collapseSpaces)
					expr = `regexp_replace(${expr}, '${jsSpace}+', ' ', 'g')`;
				const beforeCase = expr;
				if (step.casing === "lower") expr = `LOWER(${expr})`;
				else if (step.casing === "upper") expr = `UPPER(${expr})`;
				else if (step.casing === "title") {
					expr = `array_to_string(list_transform(regexp_extract_all(${expr}, '\\s+|\\S+'), word -> upper(substr(word, 1, 1)) || lower(substr(word, 2))), '')`;
				}
				if (step.nfc) expr = `nfc_normalize(${expr})`;
				const changed = `NOT regexp_full_match(${cid}, '${jsSpace}*') AND ${cid} <> (${expr})`;
				const diffRes = await rt.conn.query(
					`SELECT COUNT(*) FILTER (WHERE changed) AS modified,
						COUNT(*) FILTER (WHERE case_changed) AS recased, COUNT(DISTINCT original) - COUNT(DISTINCT normalized) AS merged
					 FROM (SELECT ${cid} AS original, ${changed} AS changed, (${beforeCase}) <> (${expr}) AS case_changed,
						CASE WHEN ${changed} THEN ${expr} ELSE ${cid} END AS normalized FROM working_table);`,
				);
				const counts = diffRes.toArray()[0].toJSON();
				modifiedCellCount = Number(counts.modified);
				if (step.casing && step.casing !== "none" && Number(counts.recased) > 0)
					warnings.push({
						...textRuleWarning(
							"TXT03",
							step.id,
							Number(counts.recased),
							inputRowCount,
						),
						...(await sourceRows(
							rt,
							`SELECT _rid FROM working_table WHERE (${beforeCase}) <> (${expr})`,
						)),
					});
				const mergedGroups = Number(counts.merged);
				if (mergedGroups > 0) {
					warnings.push({
						...normalizationCollisionWarning(
							step.id,
							step.columnId,
							mergedGroups,
						),
						...(await sourceRows(
							rt,
							`WITH normalized AS (SELECT _rid, ${cid} AS original, CASE WHEN ${changed} THEN ${expr} ELSE ${cid} END AS result FROM working_table)
						    SELECT _rid FROM normalized WHERE result IN (SELECT result FROM normalized GROUP BY result HAVING count(DISTINCT original) > 1)`,
						)),
					});
				}
				if (modifiedCellCount > 0) {
					await rt.conn.query(
						`UPDATE working_table SET ${cid} = ${expr} WHERE ${changed};`,
					);
				}
				writtenColumns = [step.columnId];
			} else if (
				step.op === "normalize_date" &&
				(step.inputFormat === "ISO" ||
					step.inputFormat === "DMY" ||
					step.inputFormat === "MDY")
			) {
				const column = columns.find((c) => c.columnId === step.columnId);
				if (!column) throw new Error("unknown_transform_column");
				const cid = quoteIdent(step.columnId);
				const missing = this.missingSql(step.columnId, policy);
				const isNumericCol =
					column.inferredType === "integer" ||
					column.inferredType === "decimal";
				const isoRe =
					"^([0-9]{4})-([0-9]{2})-([0-9]{2})(?:[T ]([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\\.[0-9]{1,6})?)?(?:Z|[+-][0-9]{2}:?[0-9]{2})?)?$";
				const slashRe = "^([0-9]{1,2})[./-]([0-9]{1,2})[./-]([0-9]{4})$";
				const slashDayExtract =
					step.inputFormat === "DMY"
						? `regexp_extract(t, '${slashRe}', 1)`
						: `regexp_extract(t, '${slashRe}', 2)`;
				const slashMonthExtract =
					step.inputFormat === "DMY"
						? `regexp_extract(t, '${slashRe}', 2)`
						: `regexp_extract(t, '${slashRe}', 1)`;

				await rt.conn.query(`
          CREATE OR REPLACE TEMP TABLE norm_date_tmp AS
          WITH base AS (
            SELECT _rid, ${cid} AS raw, trim(${cid}) AS t
            FROM working_table
            WHERE NOT ${missing}
          ),
          parts AS (
            SELECT
              _rid,
              raw,
              ${isNumericCol ? "false" : `regexp_full_match(t, '${isoRe}')`} AS is_iso,
              ${!isNumericCol && step.inputFormat !== "ISO" ? `regexp_full_match(t, '${slashRe}')` : "false"} AS is_slash,
              regexp_extract(t, '${isoRe}', 1) AS iy,
              regexp_extract(t, '${isoRe}', 2) AS im,
              regexp_extract(t, '${isoRe}', 3) AS id,
              regexp_extract(t, '${isoRe}', 4) AS ih,
              regexp_extract(t, '${isoRe}', 5) AS imi,
              regexp_extract(t, '${isoRe}', 6) AS iss,
              ${step.inputFormat !== "ISO" ? slashDayExtract : "''"} AS sd,
              ${step.inputFormat !== "ISO" ? slashMonthExtract : "''"} AS sm,
              ${step.inputFormat !== "ISO" ? `regexp_extract(t, '${slashRe}', 3)` : "''"} AS sy
            FROM base
          ),
          checked AS (
            SELECT
              _rid,
              raw,
              CASE
                WHEN is_iso THEN
                  CASE
                    WHEN (ih = '' OR (try_cast(ih AS INTEGER) BETWEEN 0 AND 23 AND try_cast(imi AS INTEGER) BETWEEN 0 AND 59 AND (iss = '' OR try_cast(iss AS INTEGER) BETWEEN 0 AND 59)))
                     AND try_cast(iy || '-' || im || '-' || id AS DATE) IS NOT NULL
                    THEN iy || '-' || im || '-' || id
                    ELSE NULL
                  END
                WHEN is_slash THEN
                  CASE
                    WHEN try_cast(sm AS INTEGER) BETWEEN 1 AND 12
                     AND try_cast(sd AS INTEGER) BETWEEN 1 AND 31
                     AND try_cast(printf('%04d-%02d-%02d', try_cast(sy AS INTEGER), try_cast(sm AS INTEGER), try_cast(sd AS INTEGER)) AS DATE) IS NOT NULL
                    THEN printf('%04d-%02d-%02d', try_cast(sy AS INTEGER), try_cast(sm AS INTEGER), try_cast(sd AS INTEGER))
                    ELSE NULL
                  END
                ELSE NULL
              END AS parsed_iso,
              CASE WHEN is_iso OR is_slash THEN 'DAT02' ELSE 'DAT01' END AS candidate_err
            FROM parts
          )
          SELECT _rid, raw, parsed_iso, CASE WHEN parsed_iso IS NULL THEN candidate_err ELSE NULL END AS err_family
          FROM checked;
        `);
				const modRes = await rt.conn.query(
					"SELECT COUNT(*) FILTER (WHERE parsed_iso IS NOT NULL AND raw <> parsed_iso)::BIGINT AS mod_cnt FROM norm_date_tmp;",
				);
				modifiedCellCount = Number(modRes.toArray()[0]?.toJSON().mod_cnt ?? 0);
				if (modifiedCellCount > 0) {
					await rt.conn.query(
						`UPDATE working_table SET ${cid} = n.parsed_iso FROM norm_date_tmp n WHERE working_table._rid = n._rid AND n.parsed_iso IS NOT NULL AND n.raw <> n.parsed_iso;`,
					);
				}
				const errRes = await rt.conn.query(
					"SELECT err_family, COUNT(*)::BIGINT AS cnt, min(_rid, 500) AS rids FROM norm_date_tmp WHERE err_family IS NOT NULL GROUP BY err_family ORDER BY err_family;",
				);
				for (const errRow of errRes.toArray()) {
					const obj = errRow.toJSON() as Record<string, unknown>;
					const family = String(obj.err_family) as "DAT01" | "DAT02";
					const count = Number(obj.cnt ?? 0);
					const affectedRids = toRidList(obj.rids);
					flaggedCellCount += count;
					warnings.push({
						id: `step-${step.id}-${family}`,
						family,
						reason: "invalid_date_kept",
						ruleVersion: 1,
						status: "VIOLATION",
						severity: "warning",
						scope: `column:${step.columnId}`,
						columnId: step.columnId,
						count,
						rid: affectedRids[0],
						affectedRids,
						messageKey: `diag.${family.toLowerCase()}.invalid_date`,
						safeArgs: { columnId: step.columnId, rid: affectedRids[0] ?? 0 },
					});
				}
				await rt.conn.query("DROP TABLE IF EXISTS norm_date_tmp;");
				column.inferredType = "date";
				column.inferredRole = "date";
				writtenColumns = [step.columnId];
			} else if (step.op === "normalize_date" || step.op === "parse_currency") {
				const column = columns.find((c) => c.columnId === step.columnId);
				if (!column) throw new Error("unknown_transform_column");
				const cid = quoteIdent(step.columnId);
				const invalid = new Map<
					DiagnosticRecord["family"],
					{ count: number; rid: number; affectedRids: number[] }
				>();
				let hasFastTmp = false;
				if (
					step.op === "parse_currency" &&
					step.currency !== "INR" &&
					step.scale >= 0 &&
					step.scale <= 6
				) {
					const isVi = step.locale === "vi-VN";
					const strippedExpr = `TRIM(regexp_replace(COALESCE(CAST(${cid} AS VARCHAR), ''), '(?i)(vnd|usd|eur|inr|đ|₫|\\$|€|₹)', '', 'g'))`;
					const cleanPattern = isVi
						? step.scale === 0
							? "^\\+?(?:[0-9]{1,3}(?:\\.[0-9]{3})+|[0-9]+)$"
							: `^\\+?(?:[0-9]{1,3}(?:\\.[0-9]{3})+|[0-9]+)(?:,[0-9]{1,${step.scale}})?$`
						: step.scale === 0
							? "^\\+?(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)$"
							: `^\\+?(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\\.[0-9]{1,${step.scale}})?$`;
					const normalizedNumExpr = isVi
						? `replace(replace(${strippedExpr}, '.', ''), ',', '.')`
						: `replace(${strippedExpr}, ',', '')`;
					const formattedExpr =
						step.scale === 0
							? `CAST(TRY_CAST(${normalizedNumExpr} AS BIGINT) AS VARCHAR)`
							: `printf('%.${step.scale}f', TRY_CAST(${normalizedNumExpr} AS DOUBLE))`;
					await rt.conn.query(`
						CREATE OR REPLACE TEMP TABLE curr_fast_tmp AS
						WITH base AS (
							SELECT _rid, CAST(${cid} AS VARCHAR) AS raw, ${strippedExpr} AS stripped
							FROM working_table
							WHERE NOT ${this.missingSql(step.columnId, policy)}
						),
						matched AS (
							SELECT _rid, raw, ${formattedExpr} AS formatted
							FROM base
							WHERE regexp_matches(stripped, '${cleanPattern}')
							  AND ABS(TRY_CAST(${normalizedNumExpr} AS DOUBLE)) < 1e12
						)
						SELECT _rid, raw, formatted
						FROM matched
						WHERE formatted IS NOT NULL;
					`);
					const modFastRes = await rt.conn.query(
						"SELECT COUNT(*) FILTER (WHERE raw <> formatted)::BIGINT AS mod_cnt FROM curr_fast_tmp;",
					);
					modifiedCellCount += Number(
						modFastRes.toArray()[0]?.toJSON().mod_cnt ?? 0,
					);
					await rt.conn.query(`
						UPDATE working_table
						SET ${cid} = curr_fast_tmp.formatted
						FROM curr_fast_tmp
						WHERE working_table._rid = curr_fast_tmp._rid
						  AND curr_fast_tmp.raw <> curr_fast_tmp.formatted;
					`);
					hasFastTmp = true;
				}
				const fastSkipFilter = hasFastTmp
					? " AND _rid NOT IN (SELECT _rid FROM curr_fast_tmp)"
					: "";
				let cursor = 0;
				while (true) {
					checkCancelled();
					const batch = await rt.conn.query(
						`SELECT _rid, ${cid} AS raw FROM working_table WHERE _rid > ${cursor} AND NOT ${this.missingSql(step.columnId, policy)}${fastSkipFilter} ORDER BY _rid LIMIT 32768`,
					);
					if (!batch.numRows) break;
					const ids: number[] = [],
						values: string[] = [];
					for (const row of batch) {
						cursor = Number(row._rid);
						const raw = String(row.raw),
							cell = decodeColumnarCell(raw, column);
						let value: string | undefined,
							family: DiagnosticRecord["family"] | undefined;
						if (step.op === "normalize_date") {
							const parsed = parseDateWithFormat(cell, step.inputFormat);
							if (parsed.ok) value = parsed.iso;
							else family = parsed.family;
						} else {
							const parsed =
								cell.tag === "text"
									? parseCurrencyText(cell.value, step.locale, step.currency)
									: undefined;
							const amount = parsed?.ok
								? parsed.value
								: canonicalCellToNumber(cell);
							if (amount === null) family = "NUM02";
							else value = roundDecimal(amount, step.scale, step.rounding);
						}
						if (family) {
							const stat = invalid.get(family) ?? {
								count: 0,
								rid: cursor,
								affectedRids: [],
							};
							stat.count++;
							if (stat.affectedRids.length < 500)
								stat.affectedRids.push(cursor);
							invalid.set(family, stat);
							flaggedCellCount++;
						} else if (value !== undefined && raw !== value) {
							ids.push(cursor);
							values.push(quoteLiteral(value));
						}
					}
					if (ids.length) {
						await rt.conn.query(
							`UPDATE working_table SET ${cid}=patch.value FROM (SELECT unnest([${ids}]) AS rid,unnest([${values}]) AS value) patch WHERE working_table._rid=patch.rid`,
						);
						modifiedCellCount += ids.length;
					}
				}
				if (hasFastTmp) {
					await rt.conn.query("DROP TABLE IF EXISTS curr_fast_tmp;");
				}
				for (const [family, stat] of invalid) {
					warnings.push({
						id: `step-${step.id}-${family}`,
						family,
						reason:
							family === "NUM02"
								? "invalid_currency_kept"
								: "invalid_date_kept",
						ruleVersion: 1,
						status: "VIOLATION",
						severity: "warning",
						scope: `column:${step.columnId}`,
						columnId: step.columnId,
						...stat,
						messageKey:
							family === "NUM02"
								? "diag.num02.currency"
								: `diag.${family.toLowerCase()}.invalid_date`,
						safeArgs: { columnId: step.columnId, rid: stat.rid },
					});
				}
				if (step.op === "normalize_date") {
					column.inferredType = "date";
					column.inferredRole = "date";
				} else {
					column.inferredType = "decimal";
					column.inferredRole = "currency";
				}
				writtenColumns = [step.columnId];
			} else if (step.op === "deduplicate") {
				const rawKeyColIds =
					step.mode === "key" && step.columnIds?.length
						? step.columnIds
						: columns.map((c) => c.columnId);
				const keyCols = rawKeyColIds.map(quoteIdent).join(", ");
				const missingKey =
					step.mode === "key"
						? (step.columnIds ?? [])
								.map((id) => this.missingSql(id, policy))
								.join(" OR ")
						: "";
				if (missingKey) {
					const missing = await rt.conn.query(
						`SELECT count(*) AS n FROM working_table WHERE ${missingKey}`,
					);
					unknownCount = Number(missing.toArray()[0].toJSON().n);
					if (unknownCount)
						warnings.push({
							id: `step-${step.id}-txt06`,
							family: "TXT06",
							...(await sourceRows(
								rt,
								`SELECT _rid FROM working_table WHERE ${missingKey}`,
							)),
							reason: "incomplete_key_kept",
							ruleVersion: 1,
							status: "VIOLATION",
							severity: "info",
							scope: `step:${step.id}`,
							count: unknownCount,
							denominator: inputRowCount,
							messageKey: "diag.txt06.incomplete_key",
							safeArgs: { count: unknownCount },
						});
				}
				const isFuzzy = step.fuzzy === true;
				const keepMostComplete = step.keep === "most_complete";
				if (!isFuzzy && !keepMostComplete) {
					const partition = missingKey
						? `${keyCols}, CASE WHEN ${missingKey} THEN _rid END`
						: keyCols;
					await rt.conn.query(`
          CREATE OR REPLACE TABLE working_next AS
          SELECT * EXCLUDE (_rn) FROM (
            SELECT *, row_number() OVER (PARTITION BY ${partition} ORDER BY _rid) AS _rn
            FROM working_table
          ) WHERE _rn = 1
          ORDER BY _rid;
        `);
				} else {
					const scoreExpr = columns
						.map(
							(c) =>
								`CASE WHEN NOT ${this.missingSql(c.columnId, policy)} THEN 1 ELSE 0 END`,
						)
						.join(" + ");
					const bestByKey = new Map<string, { rid: number; score: number }>();
					const keepRids = new Set<number>();
					let cursor = 0;
					while (true) {
						checkCancelled();
						const batch = await rt.conn.query(
							`SELECT *, (${scoreExpr || "0"})::INTEGER AS _comp_score FROM working_table WHERE _rid > ${cursor} ORDER BY _rid LIMIT 32768`,
						);
						if (!batch.numRows) break;
						for (const row of batch) {
							cursor = Number(row._rid);
							const score = Number(row._comp_score ?? 0);
							if (
								step.mode === "key" &&
								rawKeyColIds.some((id) => {
									const colObj = columns.find((c) => c.columnId === id);
									const cell = decodeColumnarCell(
										row[id] == null ? null : String(row[id]),
										colObj ?? columns[0]!,
									);
									return (
										!cell ||
										cell.tag === "null" ||
										cell.tag === "missing" ||
										cell.tag === "blank"
									);
								})
							) {
								keepRids.add(cursor);
								continue;
							}
							const k = rawKeyColIds
								.map((id) => {
									const v = row[id] == null ? "" : String(row[id]);
									return isFuzzy
										? foldVi(v)
												.toLowerCase()
												.replace(/[^a-z0-9]+/g, " ")
												.trim()
										: v;
								})
								.join("\u001f");
							const prev = bestByKey.get(k);
							if (!prev) {
								bestByKey.set(k, { rid: cursor, score });
							} else if (keepMostComplete && score > prev.score) {
								bestByKey.set(k, { rid: cursor, score });
							}
						}
					}
					for (const item of bestByKey.values()) keepRids.add(item.rid);
					const ridArray = Array.from(keepRids);
					await rt.conn.query(
						ridArray.length > 0
							? `CREATE OR REPLACE TABLE working_next AS SELECT w.* FROM working_table w INNER JOIN (SELECT unnest([${ridArray.join(",")}]) AS rid) k ON w._rid = k.rid ORDER BY w._rid;`
							: "CREATE OR REPLACE TABLE working_next AS SELECT * FROM working_table WHERE 1 = 0;",
					);
				}
				if (step.mode === "key") {
					const removed = await sourceRows(
						rt,
						"SELECT _rid FROM working_table ANTI JOIN working_next USING (_rid)",
					);
					if (removed.affectedRids.length) {
						const kept = await rt.conn.query(
							"SELECT count(*) AS n FROM working_next",
						);
						warnings.push({
							...textRuleWarning(
								"TXT08",
								step.id,
								inputRowCount - Number(kept.toArray()[0].n),
								inputRowCount,
							),
							...removed,
						});
					}
				}
				await rt.conn.query(`
          DROP TABLE working_table;
          ALTER TABLE working_next RENAME TO working_table;
        `);
			} else if (step.op === "fill_missing") {
				const cid = quoteIdent(step.columnId);
				const missing = this.missingSql(step.columnId, policy);
				let fillLiteral: string | null = null;
				if (
					step.source.kind === "literal" &&
					step.source.value.tag !== "null"
				) {
					fillLiteral = String(step.source.value.value);
				} else if (step.source.kind === "statistic") {
					const fn = step.source.stat === "median" ? "MEDIAN" : "AVG";
					const statRes = await rt.conn.query(
						`SELECT ${fn}(TRY_CAST(${cid} AS DOUBLE)) FILTER (WHERE NOT ${missing} AND isfinite(TRY_CAST(${cid} AS DOUBLE))) AS s, count(*) FILTER (WHERE ${missing}) AS n FROM working_table;`,
					);
					const s = statRes.toArray()[0]?.toJSON().s;
					if (s != null) fillLiteral = Number(s).toFixed(step.source.scale);
					else
						warnings.push({
							id: `step-${step.id}-sch07`,
							family: "SCH07",
							reason: "no_valid_numeric_values_for_statistic",
							ruleVersion: 1,
							status: "VIOLATION",
							severity: "error",
							scope: `column:${step.columnId}`,
							columnId: step.columnId,
							count: Number(statRes.toArray()[0].n),
							...(await sourceRows(
								rt,
								`SELECT _rid FROM working_table WHERE ${missing}`,
							)),
							messageKey: "diag.sch07.no_stat",
							safeArgs: { columnId: step.columnId },
						});
				}
				if (fillLiteral !== null) {
					const diffRes = await rt.conn.query(
						`SELECT COUNT(*)::BIGINT AS m FROM working_table WHERE ${missing};`,
					);
					modifiedCellCount = Number(diffRes.toArray()[0]?.toJSON().m ?? 0);
					await rt.conn.query(
						`UPDATE working_table SET ${cid} = ${quoteLiteral(fillLiteral)} WHERE ${missing};`,
					);
				}
				writtenColumns = [step.columnId];
			} else if (step.op === "filter_rows") {
				const predSql = this.compilePredicateSql(
					step.predicate,
					columns,
					policy,
				);
				const unknown = await rt.conn.query(
					`SELECT count(*) FILTER (WHERE (${predSql}) IS NULL) AS c, count(*) FILTER (WHERE COALESCE((${predSql}), ${step.unknownPolicy === "keep"})) AS kept FROM working_table;`,
				);
				unknownCount = Number(unknown.toArray()[0]?.c ?? 0);
				if (inputRowCount && Number(unknown.toArray()[0].kept) === 0) {
					warnings.push({
						...profileDecision(
							"SCH08",
							`step:${step.id}`,
							"no_retained_rows",
							inputRowCount,
						),
						...(await sourceRows(rt, "SELECT _rid FROM working_table")),
					});
				}
				await rt.conn.query(
					`DELETE FROM working_table WHERE NOT COALESCE((${predSql}), ${step.unknownPolicy === "keep"});`,
				);
			} else if (step.op === "derive_formula_check") {
				if (step.mode === "create") {
					await ensureDerivedCol(
						step.targetColumnId,
						step.targetLabel ?? step.targetColumnId,
						"decimal",
					);
					const outCid = quoteIdent(step.targetColumnId);
					const column = columns.find(
						(c) => c.columnId === step.targetColumnId,
					);
					if (column) {
						column.derivedFromStepId = step.id;
						column.inferredRole = "metric";
					}
					const colTypeById = new Map(
						columns.map((c) => [c.columnId, c.inferredType]),
					);
					const neededCols = new Set<string>();
					collectFormulaCols(step.expression, neededCols);
					const projCols = ["_rid", ...[...neededCols].map(quoteIdent)].join(
						", ",
					);
					let afterRid = 0;
					while (true) {
						checkCancelled();
						const batch = await rt.conn.query(
							`SELECT ${projCols} FROM working_table WHERE _rid > ${afterRid} ORDER BY _rid LIMIT 32768;`,
						);
						if (batch.numRows === 0) break;
						const ids: number[] = [];
						const values: string[] = [];
						for (const row of batch) {
							const output = evaluateRoundedDecimal(
								step.expression,
								(id) => {
									const raw = row[id];
									const type = colTypeById.get(id);
									return typeof raw === "string" &&
										(type === "integer" || type === "decimal")
										? raw
										: undefined;
								},
								step.scale,
							);
							afterRid = Number(row._rid);
							ids.push(afterRid);
							values.push(quoteLiteral(output.ok ? output.value : "#CALC!"));
							if (!output.ok) {
								flaggedCellCount++;
								collectRowWarning(
									warnings,
									{
										id: `step-${step.id}-fx06-${output.reason}`,
										family: "FX06",
										reason: output.reason,
										ruleVersion: 1,
										status: "VIOLATION",
										severity: "warning",
										scope: `column:${step.targetColumnId}`,
										columnId: step.targetColumnId,
										rid: afterRid,
										count: 1,
										messageKey: "diag.fx06.eval_error",
										safeArgs: { reason: output.reason, rid: afterRid },
									},
									afterRid,
								);
							}
						}
						await rt.conn.query(`
							UPDATE working_table SET ${outCid} = patch.value
							FROM (SELECT unnest([${ids}]) AS rid, unnest([${values}]) AS value) patch
							WHERE working_table._rid = patch.rid;
						`);
					}
					modifiedCellCount = inputRowCount - flaggedCellCount;
					writtenColumns = [step.targetColumnId];
				} else if (step.businessRule) {
					let cursor = 0;
					while (true) {
						checkCancelled();
						const batch = await rt.conn.query(
							`SELECT * FROM working_table WHERE _rid > ${cursor} ORDER BY _rid LIMIT 4096`,
						);
						if (!batch.numRows) break;
						for (const row of batch) {
							cursor = Number(row._rid);
							const warning = compareConfirmedFormula(
								step,
								(id) => (row[id] == null ? undefined : String(row[id])),
								cursor,
							);
							if (warning) {
								collectRowWarning(warnings, warning, cursor);
								flaggedCellCount++;
							}
						}
					}
				} else {
					const exprSql = this.compileFormulaExprSql(step.expression);
					const t = `TRY_CAST(${quoteIdent(step.targetColumnId)} AS DOUBLE)`;
					const checked = `WITH comparison AS (
							SELECT _rid, ${exprSql} AS expected, ${t} AS observed FROM working_table
						), checked AS (
							SELECT *, COALESCE(isfinite(expected) AND isfinite(observed), false) AS comparable,
								abs(expected - observed) > ${Number(step.tolerance)} AS differs
							FROM comparison
						)`;
					const result =
						await rt.conn.query(`${checked} SELECT count(*) FILTER (WHERE NOT comparable OR differs) AS flagged,
							count(*) FILTER (WHERE comparable AND differs) AS mismatches,
							min(_rid) FILTER (WHERE comparable AND differs) AS rid,
							arg_min(expected, _rid) FILTER (WHERE comparable AND differs) AS expected,
							arg_min(observed, _rid) FILTER (WHERE comparable AND differs) AS observed
						FROM checked`);
					const facts = result.toArray()[0].toJSON();
					flaggedCellCount = Number(facts.flagged);
					if (Number(facts.mismatches) > 0) {
						const rid = Number(facts.rid);
						warnings.push({
							id: `step-${step.id}-fx07`,
							family: "FX07",
							reason: "derived_formula_mismatch",
							ruleVersion: 1,
							status: "VIOLATION",
							severity: "warning",
							scope: `column:${step.targetColumnId}`,
							columnId: step.targetColumnId,
							...(await sourceRows(
								rt,
								`${checked} SELECT _rid FROM checked WHERE comparable AND differs`,
							)),
							count: Number(facts.mismatches),
							messageKey: "diag.fx07.mismatch",
							safeArgs: {
								rid,
								expected: Number(Number(facts.expected).toFixed(step.scale)),
								observed: Number(facts.observed),
							},
						});
					}
				}
			} else if (step.op === "extract_code_pattern") {
				await ensureDerivedCol(
					step.targetColumnId,
					step.targetLabel ?? step.targetColumnId,
					"text",
				);
				const target = columns.find((c) => c.columnId === step.targetColumnId);
				if (target) {
					target.inferredRole = "category";
					target.derivedFromStepId = step.id;
				}
				const cid = quoteIdent(step.sourceColumnId);
				const outCid = quoteIdent(step.targetColumnId);
				if (step.strategy.kind === "json_dict_array") {
					let cursor = 0;
					while (true) {
						checkCancelled();
						const batch = await rt.conn.query(
							`SELECT _rid, ${cid} AS raw FROM working_table WHERE _rid > ${cursor} ORDER BY _rid LIMIT 32768`,
						);
						if (!batch.numRows) break;
						const patchIds: number[] = [];
						const patchValues: string[] = [];
						for (const row of batch) {
							cursor = Number(row._rid);
							const raw = row.raw;
							if (raw === null || raw === undefined) continue;
							const text = String(raw);
							if (text.trim() === "") continue;
							const res = extractDictArrayGenres(text, {
								key: step.strategy.key,
								outputMode: step.strategy.outputMode,
								delimiter: step.strategy.delimiter,
							});
							if (res.ok) {
								if (res.value !== null) {
									patchIds.push(cursor);
									patchValues.push(quoteLiteral(res.value));
									modifiedCellCount += 1;
								}
							} else {
								flaggedCellCount += 1;
								collectRowWarning(
									warnings,
									{
										id: `step-${step.id}-txt10`,
										family: "TXT10",
										reason: "extract_pattern_unmatched",
										ruleVersion: 1,
										status: "VIOLATION",
										severity: "warning",
										scope: `column:${step.sourceColumnId}`,
										columnId: step.sourceColumnId,
										rid: cursor,
										count: 1,
										messageKey: "diag.txt10.unmatched",
										safeArgs: { columnId: step.sourceColumnId },
									},
									cursor,
								);
							}
						}
						if (patchIds.length > 0) {
							await rt.conn.query(`
								UPDATE working_table SET ${outCid} = patch.value
								FROM (SELECT unnest([${patchIds.join(",")}]) AS rid, unnest([${patchValues.join(",")}]) AS value) patch
								WHERE working_table._rid = patch.rid;
							`);
						}
					}
					const txtWarn = warnings.find(
						(w) =>
							w.family === "TXT10" && w.reason === "extract_pattern_unmatched",
					);
					if (txtWarn) {
						txtWarn.safeArgs = {
							columnId: step.sourceColumnId,
							count: flaggedCellCount,
						};
					}
				} else {
					const present = `${cid} IS NOT NULL AND trim(${cid}) <> ''`;
					let extracted: string;
					if (step.strategy.kind === "split") {
						const delim = quoteLiteral(step.strategy.delimiter);
						const idx = step.strategy.index + 1;
						const parts = `string_split(${cid}, ${delim})`;
						extracted = `CASE WHEN len(${parts}) > 1 THEN list_extract(${parts}, ${idx}) END`;
					} else {
						const start =
							step.strategy.kind === "prefix" ? 0 : step.strategy.start;
						const end =
							step.strategy.kind === "prefix"
								? step.strategy.length
								: step.strategy.end;
						extracted = `CASE WHEN ${end} > ${start} AND length(${cid}) >= ${end} THEN substring(${cid}, ${start + 1}, ${end - start}) END`;
					}
					await rt.conn.query(
						`UPDATE working_table SET ${outCid} = ${extracted} WHERE ${present};`,
					);
					const counters = await rt.conn.query(`
						SELECT count(${outCid}) AS modified, count(*) FILTER (WHERE ${present} AND ${outCid} IS NULL) AS flagged
						FROM working_table;
					`);
					modifiedCellCount = Number(counters.toArray()[0]?.modified ?? 0);
					flaggedCellCount = Number(counters.toArray()[0]?.flagged ?? 0);
					if (flaggedCellCount)
						warnings.push({
							id: `step-${step.id}-txt10`,
							family: "TXT10",
							reason: "extract_pattern_unmatched",
							ruleVersion: 1,
							status: "VIOLATION",
							severity: "warning",
							scope: `column:${step.sourceColumnId}`,
							columnId: step.sourceColumnId,
							count: flaggedCellCount,
							...(await sourceRows(
								rt,
								`SELECT _rid FROM working_table WHERE ${present} AND ${outCid} IS NULL`,
							)),
							messageKey: "diag.txt10.unmatched",
							safeArgs: {
								columnId: step.sourceColumnId,
								count: flaggedCellCount,
							},
						});
				}
				writtenColumns = [step.targetColumnId];
			} else if (step.op === "mask_pii") {
				const cid = quoteIdent(step.columnId);
				const missing = this.missingSql(step.columnId, policy);
				let cursor = 0;
				while (true) {
					checkCancelled();
					const batch = await rt.conn.query(
						`SELECT _rid, CAST(${cid} AS VARCHAR) AS raw FROM working_table WHERE _rid > ${cursor} AND NOT ${missing} ORDER BY _rid LIMIT 32768`,
					);
					if (!batch.numRows) break;
					const ids: number[] = [];
					const values: string[] = [];
					for (const row of batch) {
						cursor = Number(row._rid);
						const raw = row.raw == null ? "" : String(row.raw);
						const masked = maskPiiValue(
							raw,
							step.strategy,
							step.preserveLast,
							step.salt,
						);
						if (masked !== raw) {
							ids.push(cursor);
							values.push(quoteLiteral(masked));
						}
					}
					if (ids.length) {
						await rt.conn.query(
							`UPDATE working_table SET ${cid}=patch.value FROM (SELECT unnest([${ids.join(",")}]) AS rid, unnest([${values.join(",")}]) AS value) patch WHERE working_table._rid=patch.rid;`,
						);
						modifiedCellCount += ids.length;
					}
				}
				writtenColumns = [step.columnId];
			} else if (step.op === "lookup_join") {
				const refTbl = this.referenceTable;
				const derivedIds: Array<{ sourceKey: string; targetColId: string }> =
					[];
				const usedIds = new Set(columns.map((c) => c.columnId));
				for (const colName of step.bringColumns) {
					let candidateId = lookupJoinDerivedColId(step.prefix, colName);
					let suffix = 2;
					while (usedIds.has(candidateId)) {
						candidateId = `${lookupJoinDerivedColId(step.prefix, colName)}_${suffix++}`;
					}
					usedIds.add(candidateId);
					derivedIds.push({ sourceKey: colName, targetColId: candidateId });
					await ensureDerivedCol(
						candidateId,
						`${step.prefix}${colName}`,
						"text",
					);
				}
				let statusColId: string | null = null;
				if (step.flagOrphans) {
					let cand = lookupJoinDerivedColId(step.prefix, "join_status");
					let suffix = 2;
					while (usedIds.has(cand)) {
						cand = `${lookupJoinDerivedColId(step.prefix, "join_status")}_${suffix++}`;
					}
					statusColId = cand;
					usedIds.add(cand);
					await ensureDerivedCol(cand, `${step.prefix}join_status`, "text");
					const stMeta = columns.find((c) => c.columnId === cand);
					if (stMeta) stMeta.inferredRole = "category";
				}

				const lookupIndex = new Map<string, CanonicalRow>();
				const rightColMap = new Map<string, string>();
				if (refTbl) {
					for (const c of refTbl.columns) {
						rightColMap.set(c.columnId, c.columnId);
						rightColMap.set(c.displayLabel, c.columnId);
						rightColMap.set(c.sourceLabel, c.columnId);
					}
					const rightCol =
						refTbl.columns.find(
							(c) =>
								c.columnId === step.rightKeyColumn ||
								c.displayLabel === step.rightKeyColumn ||
								c.sourceLabel === step.rightKeyColumn,
						) ?? refTbl.columns[0];
					if (rightCol) {
						for (const rRow of refTbl.rows) {
							const rawKey = canonicalCellDisplay(rRow.cells[rightCol.columnId])
								.normalize("NFC")
								.trim()
								.toLowerCase();
							if (rawKey && !lookupIndex.has(rawKey)) {
								lookupIndex.set(rawKey, rRow);
							}
						}
					}
				}

				const leftCid = quoteIdent(step.leftKeyColumnId);
				const outColIds = [
					...derivedIds.map((d) => d.targetColId),
					...(statusColId ? [statusColId] : []),
				];
				let cursor = 0;
				while (true) {
					checkCancelled();
					const batch = await rt.conn.query(
						`SELECT _rid, CAST(${leftCid} AS VARCHAR) AS lk FROM working_table WHERE _rid > ${cursor} ORDER BY _rid LIMIT 16384`,
					);
					if (!batch.numRows) break;
					const ids: number[] = [];
					const perColVals: string[][] = outColIds.map(() => []);
					for (const row of batch) {
						cursor = Number(row._rid);
						const rawLeft =
							row.lk == null
								? ""
								: String(row.lk).normalize("NFC").trim().toLowerCase();
						const matched = rawLeft ? lookupIndex.get(rawLeft) : undefined;
						ids.push(cursor);
						derivedIds.forEach((item, colIdx) => {
							const refCid = rightColMap.get(item.sourceKey) ?? item.sourceKey;
							const refCell = matched?.cells[refCid];
							if (
								matched &&
								refCell &&
								refCell.tag !== "null" &&
								refCell.tag !== "missing"
							) {
								perColVals[colIdx]?.push(
									quoteLiteral(canonicalCellDisplay(refCell)),
								);
								modifiedCellCount += 1;
							} else {
								perColVals[colIdx]?.push("NULL");
							}
						});
						if (statusColId) {
							const matchedOk = Boolean(matched);
							if (!matchedOk) flaggedCellCount += 1;
							perColVals[derivedIds.length]?.push(
								quoteLiteral(matchedOk ? "MATCHED" : "ORPHAN"),
							);
							modifiedCellCount += 1;
						}
					}
					if (ids.length) {
						const setClauses = outColIds
							.map((cid, idx) => `${quoteIdent(cid)}=patch.c${idx}`)
							.join(", ");
						const selectCols = [
							`unnest([${ids.join(",")}]) AS rid`,
							...outColIds.map(
								(_cid, idx) =>
									`unnest([${(perColVals[idx] ?? []).join(",")}]::VARCHAR[]) AS c${idx}`,
							),
						].join(", ");
						await rt.conn.query(
							`UPDATE working_table SET ${setClauses} FROM (SELECT ${selectCols}) patch WHERE working_table._rid=patch.rid;`,
						);
					}
				}
				writtenColumns = outColIds;
			} else if (step.op === "aggregate_group") {
				const grpCols = step.groupColumnIds.map(quoteIdent).join(", ");
				const aggAlias = `${step.aggregation}${step.measureColumnId ? `_${step.measureColumnId}` : ""}`;
				let aggExpr = `COUNT(*)::BIGINT`;
				if (step.measureColumnId) {
					const mCid = quoteIdent(step.measureColumnId);
					if (step.aggregation === "count_valid") {
						aggExpr = `COUNT(TRY_CAST(${mCid} AS DOUBLE))::BIGINT`;
					} else if (step.aggregation !== "count_rows") {
						const sqlFn =
							step.aggregation === "mean"
								? "AVG"
								: step.aggregation.toUpperCase();
						aggExpr = `${sqlFn}(TRY_CAST(${mCid} AS DOUBLE))`;
					}
				}
				const whereMissing = step.includeMissingGroup
					? ""
					: `WHERE ${step.groupColumnIds.map((c) => `${quoteIdent(c)} IS NOT NULL AND TRIM(${quoteIdent(c)}) <> ''`).join(" AND ")}`;
				if (step.dimension && !step.aggregation.startsWith("count")) {
					const dimension = quoteIdent(step.dimension.columnId);
					const invalid = `count(*) FILTER (WHERE ${this.missingSql(step.dimension.columnId, policy)}) > 0 OR count(DISTINCT ${dimension}) > 1`;
					const blocked = await rt.conn.query(
						`SELECT count(*) AS n FROM (SELECT 1 FROM working_table ${whereMissing} GROUP BY ${grpCols} HAVING ${invalid})`,
					);
					const count = Number(blocked.toArray()[0]?.toJSON().n ?? 0);
					if (count)
						warnings.push({
							...dimensionWarning(step.id, step.dimension.kind, count),
							...(await sourceRows(
								rt,
								`WITH blocked AS (SELECT ${grpCols} FROM working_table ${whereMissing} GROUP BY ${grpCols} HAVING ${invalid})
									SELECT w._rid FROM working_table w SEMI JOIN blocked b ON ${step.groupColumnIds.map((id) => `w.${quoteIdent(id)} IS NOT DISTINCT FROM b.${quoteIdent(id)}`).join(" AND ")}`,
							)),
						});

					aggExpr = `CASE WHEN ${invalid} THEN NULL ELSE ${aggExpr} END`;
				}
				const aggRes = await rt.conn.query(`
          SELECT ${grpCols}, ${aggExpr} AS ${quoteIdent(aggAlias)}
          FROM working_table
          ${whereMissing}
          GROUP BY ${grpCols}
          ORDER BY ${grpCols}
          LIMIT 500;
        `);
				const viewCols = [...step.groupColumnIds, aggAlias];
				aggregateViews[step.id] = {
					stepId: step.id,
					columns: viewCols,
					unit: step.unit,
					rows: aggRes.toArray().map((row) => {
						const rawObj = row.toJSON() as Record<string, unknown>;
						const clean: Record<string, string | number | null> = {};
						for (const [k, v] of Object.entries(rawObj)) {
							if (v === null || v === undefined) clean[k] = null;
							else if (typeof v === "bigint") clean[k] = Number(v);
							else if (typeof v === "number")
								clean[k] = Number.isFinite(v) ? Number(v.toFixed(4)) : null;
							else clean[k] = String(v);
						}
						return clean;
					}),
				};
			} else if (step.op === "rename_column") {
				const target = columns.find((c) => c.columnId === step.columnId);
				if (target) target.displayLabel = step.newLabel;
			} else if (step.op === "standardize_categories") {
				const cid = quoteIdent(step.columnId);
				const clusterCanonical = new Map<string, string>();
				if (step.mode === "key_collision") {
					const clusters = new Map<string, Map<string, number>>();
					const firstSeen = new Map<string, string>();
					let cursor = 0;
					while (true) {
						checkCancelled();
						const batch = await rt.conn.query(
							`SELECT _rid, CAST(${cid} AS VARCHAR) AS raw FROM working_table WHERE _rid > ${cursor} AND NOT ${this.missingSql(step.columnId, policy)} ORDER BY _rid LIMIT 32768`,
						);
						if (!batch.numRows) break;
						for (const row of batch) {
							cursor = Number(row._rid);
							const raw = String(row.raw ?? "").trim();
							if (!raw) continue;
							const fp = foldVi(raw)
								.toLowerCase()
								.replace(/[^a-z0-9]+/g, " ")
								.trim();
							if (!fp) continue;
							if (!firstSeen.has(fp)) firstSeen.set(fp, raw);
							const freq = clusters.get(fp) ?? new Map<string, number>();
							freq.set(raw, (freq.get(raw) ?? 0) + 1);
							clusters.set(fp, freq);
						}
					}
					for (const [fp, freq] of clusters) {
						if (step.canonicalChoice === "first_seen") {
							clusterCanonical.set(fp, firstSeen.get(fp) ?? "");
						} else {
							const sorted = [...freq.entries()].sort((a, b) =>
								b[1] !== a[1]
									? b[1] - a[1]
									: a[0] < b[0]
										? -1
										: a[0] > b[0]
											? 1
											: 0,
							);
							if (sorted[0]?.[0]) clusterCanonical.set(fp, sorted[0][0]);
						}
					}
				}
				let cursor = 0;
				while (true) {
					checkCancelled();
					const batch = await rt.conn.query(
						`SELECT _rid, CAST(${cid} AS VARCHAR) AS raw FROM working_table WHERE _rid > ${cursor} AND NOT ${this.missingSql(step.columnId, policy)} ORDER BY _rid LIMIT 32768`,
					);
					if (!batch.numRows) break;
					const ids: number[] = [];
					const values: string[] = [];
					for (const row of batch) {
						cursor = Number(row._rid);
						const rawOrig = String(row.raw ?? "");
						const raw = rawOrig.trim();
						const nextVal =
							step.mode === "explicit_map"
								? step.mappings?.[raw]
								: clusterCanonical.get(
										foldVi(raw)
											.toLowerCase()
											.replace(/[^a-z0-9]+/g, " ")
											.trim(),
									);
						if (nextVal !== undefined && nextVal !== rawOrig) {
							ids.push(cursor);
							values.push(quoteLiteral(nextVal));
						}
					}
					if (ids.length) {
						await rt.conn.query(
							`UPDATE working_table SET ${cid}=patch.value FROM (SELECT unnest([${ids.join(",")}]) AS rid, unnest([${values.join(",")}]) AS value) patch WHERE working_table._rid=patch.rid;`,
						);
						modifiedCellCount += ids.length;
					}
				}
				writtenColumns = [step.columnId];
			} else if (step.op === "winsorize_outliers") {
				const column = columns.find((c) => c.columnId === step.columnId);
				if (!column) throw new Error("unknown_transform_column");
				const cid = quoteIdent(step.columnId);
				let cursor = 0;
				while (true) {
					checkCancelled();
					const batch = await rt.conn.query(
						`SELECT _rid, ${cid} AS raw FROM working_table WHERE _rid > ${cursor} ORDER BY _rid LIMIT 32768`,
					);
					if (!batch.numRows) break;
					const ids: number[] = [];
					const values: string[] = [];
					for (const row of batch) {
						cursor = Number(row._rid);
						const cell = decodeColumnarCell(
							row.raw == null ? null : String(row.raw),
							column,
						);
						const num = canonicalCellToNumber(cell);
						if (num === null) {
							unknownCount += 1;
							continue;
						}
						let clamped = num;
						if (step.lowerBound !== undefined && clamped < step.lowerBound)
							clamped = step.lowerBound;
						if (step.upperBound !== undefined && clamped > step.upperBound)
							clamped = step.upperBound;
						if (clamped !== num) {
							ids.push(cursor);
							values.push(
								quoteLiteral(roundDecimal(clamped, step.scale, "half_up")),
							);
						}
					}
					if (ids.length) {
						await rt.conn.query(
							`UPDATE working_table SET ${cid}=patch.value FROM (SELECT unnest([${ids.join(",")}]) AS rid, unnest([${values.join(",")}]) AS value) patch WHERE working_table._rid=patch.rid;`,
						);
						modifiedCellCount += ids.length;
					}
				}
				writtenColumns = [step.columnId];
			} else if (step.op === "split_column") {
				await ensureDerivedCol(
					step.targetColumnId,
					step.targetLabel ?? step.targetColumnId,
					"text",
				);
				const target = columns.find((c) => c.columnId === step.targetColumnId);
				if (target) {
					target.inferredRole = "category";
					target.derivedFromStepId = step.id;
				}
				const cid = quoteIdent(step.sourceColumnId);
				const outCid = quoteIdent(step.targetColumnId);
				let cursor = 0;
				while (true) {
					checkCancelled();
					const batch = await rt.conn.query(
						`SELECT _rid, CAST(${cid} AS VARCHAR) AS raw FROM working_table WHERE _rid > ${cursor} AND NOT ${this.missingSql(step.sourceColumnId, policy)} ORDER BY _rid LIMIT 32768`,
					);
					if (!batch.numRows) break;
					const ids: number[] = [];
					const values: string[] = [];
					for (const row of batch) {
						cursor = Number(row._rid);
						const raw = String(row.raw ?? "");
						const picked = raw.split(step.delimiter)[step.partIndex];
						const val =
							picked !== undefined
								? step.trimParts
									? picked.trim()
									: picked
								: undefined;
						if (val !== undefined && val.length > 0) {
							ids.push(cursor);
							values.push(quoteLiteral(val));
						}
					}
					if (ids.length) {
						await rt.conn.query(
							`UPDATE working_table SET ${outCid}=patch.value FROM (SELECT unnest([${ids.join(",")}]) AS rid, unnest([${values.join(",")}]) AS value) patch WHERE working_table._rid=patch.rid;`,
						);
						modifiedCellCount += ids.length;
					}
				}
				writtenColumns = [step.targetColumnId];
			}

			const afterCntRes = await rt.conn.query(
				"SELECT COUNT(*)::BIGINT AS c FROM working_table;",
			);
			const outputRowCount = Number(afterCntRes.toArray()[0]?.toJSON().c ?? 0);
			stepEffects.push({
				stepId: step.id,
				op: step.op,
				inputRowCount,
				outputRowCount,
				removedRowCount: Math.max(0, inputRowCount - outputRowCount),
				modifiedCellCount,
				flaggedCellCount,
				unknownCount,
				writtenColumns,
				warnings,
			});
			await verifyStep?.(
				{
					...plan,
					steps: input ? [step] : activeSteps.slice(0, stepEffects.length),
				},
				{
					columns,
					rowCount: outputRowCount,
					stepEffects: input ? stepEffects.slice(-1) : stepEffects,
					aggregateViews,
				},
				input,
			);
			if (input) await rt.conn.query("DROP TABLE verified_step_input;");
		}

		checkCancelled();
		const finalCntRes = await rt.conn.query(
			"SELECT COUNT(*)::BIGINT AS c FROM working_table;",
		);
		const outputRowCount = Number(finalCntRes.toArray()[0]?.toJSON().c ?? 0);
		if (activeSteps.length === 0) {
			await verifyStep?.(plan, {
				columns,
				rowCount: outputRowCount,
				stepEffects,
				aggregateViews,
			});
		}

		const sampleRes = await rt.conn.query(
			`SELECT * FROM working_table ORDER BY _rid LIMIT ${BUDGET_LIMITS.maxPreviewRows};`,
		);
		const sampleObjs = sampleRes
			.toArray()
			.map((r) => r.toJSON() as Record<string, unknown>);
		const sampleRids = sampleObjs
			.map((o) => Number(o._rid ?? 0))
			.filter((n) => n > 0);

		// Fetch original raw values for sampled _rid rows to compute exact Live Diffs
		const rawByRid = new Map<number, Record<string, unknown>>();
		if (sampleRids.length > 0) {
			const rawRes = await rt.conn.query(
				`SELECT * FROM raw_table WHERE _rid IN (${sampleRids.join(", ")});`,
			);
			for (const r of rawRes.toArray()) {
				const obj = r.toJSON() as Record<string, unknown>;
				rawByRid.set(Number(obj._rid ?? 0), obj);
			}
		}

		const rawColIds = new Set(desc.columns.map((c) => c.columnId));
		const sampleRows: PreviewRowSample[] = sampleObjs.map((obj) => {
			const rid = Number(obj._rid ?? 1);
			const orig = rawByRid.get(rid);
			const values: Record<string, string> = {};
			const tags: Record<string, CanonicalCell["tag"]> = {};
			const diffs: PreviewRowSample["diffs"] = {};

			for (const c of columns) {
				const v = obj[c.columnId];
				const afterStr = v == null ? "" : String(v);
				values[c.columnId] = afterStr;
				tags[c.columnId] =
					v == null
						? "null"
						: afterStr.trim() === ""
							? "blank"
							: c.derivedFromStepId && afterStr === "#CALC!"
								? "error"
								: c.inferredType;

				if (!rawColIds.has(c.columnId)) {
					diffs[c.columnId] = { before: "", after: afterStr, kind: "created" };
				} else if (orig) {
					const origV = orig[c.columnId];
					const beforeStr = origV == null ? "" : String(origV);
					if (beforeStr !== afterStr) {
						diffs[c.columnId] = {
							before: beforeStr,
							after: afterStr,
							kind: "modified",
						};
					}
				}
			}
			return {
				rid,
				locator: this.safeLocator(rid),
				values,
				tags,
				diffs,
			};
		});

		const planDigest = canonicalDigestHex(
			canonicalJsonStringify({ schemaVersion: 1, steps: activeSteps }),
		);

		if (
			!verifyStep &&
			activeSteps.length > 0 &&
			startStepIdx < activeSteps.length
		) {
			const cacheKey = `${desc.workspaceKey.epoch}:${desc.workspaceKey.revision}:${policyDigest}:${draftSeq}:${planDigest}`;
			if (!this.prefixCache.has(cacheKey)) {
				if (this.prefixCache.size >= 4) {
					const oldestKey = this.prefixCache.keys().next().value;
					if (oldestKey) {
						const oldest = this.prefixCache.get(oldestKey);
						this.prefixCache.delete(oldestKey);
						if (oldest) {
							await rt.conn
								.query(`DROP TABLE IF EXISTS ${quoteIdent(oldest.tableName)};`)
								.catch(() => undefined);
						}
					}
				}
				this.prefixTableSeq += 1;
				const cacheTable = `prefix_cache_${this.prefixTableSeq}`;
				await rt.conn.query(
					`CREATE OR REPLACE TEMP TABLE ${quoteIdent(cacheTable)} AS SELECT * FROM working_table;`,
				);
				this.prefixCache.set(cacheKey, {
					tableName: cacheTable,
					columns: columns.map((c) => ({ ...c })),
					stepEffects: stepEffects.map((e) => ({
						...e,
						warnings: [...e.warnings],
					})),
					aggregateViews: { ...aggregateViews },
					outputRowCount,
				});
			}
		}

		return {
			pinnedCacheHit,
			verifiedRowCount: outputRowCount,
			stepEffects,
			aggregateViews,
			report: {
				previewId: `prv-col-${draftSeq}-${Date.now()}`,
				workspaceKey: desc.workspaceKey,
				draftSeq,
				planDigest,
				policyDigest,
				exact: true,
				inputRowCount: desc.rowCount,
				outputRowCount,
				columns,
				stepEffects,
				sampleRows,
				removedSampleRids: [],
				requiredDecisions: [],
				requiresEmptyConfirm: outputRowCount === 0,
			},
		};
	}

	async buildColumnarNodeBundle(
		fullPlan: Plan,
		policy: PolicySnapshot,
		targetNodeId: string,
		draftSeq: number,
		checkCancelled: () => void = () => {},
	) {
		const rt = await this.ensureRuntime();
		const desc = this.descriptor;
		if (!desc) return null;

		const activeSteps = fullPlan.steps.filter((s) => s.enabled !== false);
		const isRoot =
			targetNodeId === "source_raw" || targetNodeId === "profiler_node";
		const idx = isRoot
			? -1
			: targetNodeId === "verifier_sink"
				? activeSteps.length - 1
				: activeSteps.findIndex((s) => s.id === targetNodeId);

		const beforeSteps = isRoot
			? []
			: idx >= 0
				? activeSteps.slice(0, idx)
				: activeSteps;
		const targetStep = !isRoot && idx >= 0 ? activeSteps[idx] : undefined;
		const afterSteps = isRoot
			? []
			: targetStep
				? [...beforeSteps, targetStep]
				: beforeSteps;

		try {
			const beforeExec = await this.executePlanSql(
				{ schemaVersion: 1, steps: beforeSteps },
				policy,
				draftSeq,
				checkCancelled,
			);
			await rt.conn.query(
				"CREATE OR REPLACE TEMP TABLE ndv_before AS SELECT * FROM working_table;",
			);
			const afterExec = targetStep
				? await this.executePlanSql(
						{ schemaVersion: 1, steps: afterSteps },
						policy,
						draftSeq,
						checkCancelled,
					)
				: beforeExec;

			const rejectedTotalCount = Math.max(
				0,
				beforeExec.report.outputRowCount - afterExec.report.outputRowCount,
			);
			let rejectedSampleRows: PreviewRowSample[] = [];
			if (rejectedTotalCount > 0) {
				const rejRes = await rt.conn.query(
					`SELECT b.* FROM ndv_before b ANTI JOIN working_table a USING (_rid) ORDER BY b._rid LIMIT ${BUDGET_LIMITS.maxPreviewRows};`,
				);
				const rejObjs = rejRes
					.toArray()
					.map((r) => r.toJSON() as Record<string, unknown>);
				const rejRids = rejObjs
					.map((o) => Number(o._rid ?? 0))
					.filter((n) => n > 0);
				const rawByRid = new Map<number, Record<string, unknown>>();
				if (rejRids.length > 0) {
					const rawRes = await rt.conn.query(
						`SELECT * FROM raw_table WHERE _rid IN (${rejRids.join(", ")});`,
					);
					for (const r of rawRes.toArray()) {
						const obj = r.toJSON() as Record<string, unknown>;
						rawByRid.set(Number(obj._rid ?? 0), obj);
					}
				}
				const rawColIds = new Set(desc.columns.map((c) => c.columnId));
				rejectedSampleRows = rejObjs.map((obj) => {
					const rid = Number(obj._rid ?? 1);
					const orig = rawByRid.get(rid);
					const values: Record<string, string> = {};
					const tags: Record<string, CanonicalCell["tag"]> = {};
					const diffs: PreviewRowSample["diffs"] = {};
					for (const c of beforeExec.report.columns) {
						const v = obj[c.columnId];
						const afterStr = v == null ? "" : String(v);
						values[c.columnId] = afterStr;
						tags[c.columnId] =
							v == null
								? "null"
								: afterStr.trim() === ""
									? "blank"
									: c.derivedFromStepId && afterStr === "#CALC!"
										? "error"
										: c.inferredType;
						if (!rawColIds.has(c.columnId)) {
							diffs[c.columnId] = {
								before: "",
								after: afterStr,
								kind: "created",
							};
						} else if (orig) {
							const origV = orig[c.columnId];
							const beforeStr = origV == null ? "" : String(origV);
							if (beforeStr !== afterStr) {
								diffs[c.columnId] = {
									before: beforeStr,
									after: afterStr,
									kind: "modified",
								};
							}
						}
					}
					return {
						rid,
						locator: this.safeLocator(rid),
						values,
						tags,
						diffs,
					};
				});
			}

			return {
				targetNodeId,
				inputColumns: beforeExec.report.columns,
				inputRowCount: beforeExec.report.outputRowCount,
				inputSampleRows: beforeExec.report.sampleRows,
				outputColumns: afterExec.report.columns,
				outputRowCount: afterExec.report.outputRowCount,
				outputSampleRows: afterExec.report.sampleRows,
				rejectedColumns: beforeExec.report.columns,
				rejectedTotalCount,
				rejectedSampleRows,
				rejectedReason: (rejectedTotalCount === 0
					? "none"
					: targetStep?.op === "deduplicate"
						? "duplicate_removed"
						: "filtered_out") as "none" | "duplicate_removed" | "filtered_out",
				stepEffect: afterExec.stepEffects[afterExec.stepEffects.length - 1],
				pinnedCacheHit: beforeExec.pinnedCacheHit,
			};
		} finally {
			await rt.conn
				.query("DROP TABLE IF EXISTS ndv_before;")
				.catch(() => undefined);
		}
	}

	private compileFormulaExprSql(expr: FormulaExprAst): string {
		switch (expr.kind) {
			case "literal":
				return `CAST(${Number(expr.value)} AS DOUBLE)`;
			case "column":
				return `TRY_CAST(${quoteIdent(expr.columnId)} AS DOUBLE)`;
			case "unary":
				return `(${expr.op}(${this.compileFormulaExprSql(expr.operand)}))`;
			case "binary": {
				const l = this.compileFormulaExprSql(expr.left);
				const r = this.compileFormulaExprSql(expr.right);
				if (expr.op === "/") {
					return `(CASE WHEN (${r}) <> 0 THEN (${l}) / (${r}) ELSE NULL END)`;
				}
				return `((${l}) ${expr.op} (${r}))`;
			}
			case "sum": {
				const parts = expr.args.map((a) => this.compileFormulaExprSql(a));
				return `(${parts.join(" + ")})`;
			}
		}
	}

	private missingSql(columnId: string, policy: PolicySnapshot): string {
		const col = quoteIdent(columnId);
		const tokens = policy.missingTokensByColumn[columnId] ?? [];
		const trimmed = trimSql(col);
		const matchesToken = tokens.length
			? ` OR lower(${trimmed}) IN (${tokens.map((value) => quoteLiteral(value.toLowerCase()))})`
			: "";
		return `(${col} IS NULL OR ${trimmed} = ''${matchesToken})`;
	}

	private compilePredicateSql(
		pred: Extract<PlanStep, { op: "filter_rows" }>["predicate"],
		columns: readonly ColumnDescriptor[],
		policy: PolicySnapshot,
	): string {
		const compile = (child: typeof pred): string =>
			this.compilePredicateSql(child, columns, policy);
		switch (pred.kind) {
			case "null_check": {
				const missing = this.missingSql(pred.columnId, policy);
				return pred.op === "is_null" ? missing : `(NOT ${missing})`;
			}
			case "compare": {
				const cid = quoteIdent(pred.columnId);
				const type = columns.find(
					(col) => col.columnId === pred.columnId,
				)?.inferredType;
				const op = {
					eq: "=",
					neq: "<>",
					lt: "<",
					lte: "<=",
					gt: ">",
					gte: ">=",
				}[pred.op];
				const missing = this.missingSql(pred.columnId, policy);
				const { value } = pred;
				if (
					(value.tag === "integer" || value.tag === "decimal") &&
					(type === "integer" || type === "decimal")
				) {
					const numeric = `TRY_CAST(${cid} AS DOUBLE)`;
					return `(CASE WHEN NOT ${missing} AND isfinite(${numeric}) THEN ${numeric} ${op} ${Number(value.value)} END)`;
				}
				if (value.tag === "text" && type !== "integer" && type !== "decimal") {
					return `(CASE WHEN NOT ${missing} THEN ${cid} ${op} ${quoteLiteral(value.value)} END)`;
				}
				if (value.tag === "date" && type === "date") {
					return `(CASE WHEN NOT ${missing} AND regexp_full_match(${cid}, '[0-9]{4}-[0-9]{2}-[0-9]{2}') AND try_cast(${cid} AS DATE) IS NOT NULL THEN ${cid} ${op} ${quoteLiteral(value.value)} END)`;
				}
				return "NULL";
			}
			case "in":
				return `(${pred.values.map((value) => compile({ kind: "compare", columnId: pred.columnId, op: "eq", value })).join(" OR ") || "FALSE"})`;
			case "not":
				return `(NOT ${compile(pred.child)})`;
			case "and":
				return `(${pred.children.map(compile).join(" AND ")})`;
			case "or":
				return `(${pred.children.map(compile).join(" OR ")})`;
		}
	}

	async exportRejectedRows(
		plan: Plan,
		policy: PolicySnapshot,
		stepId: string,
		checkCancelled: () => void,
	) {
		const idx = plan.steps.findIndex(
			(step) => step.id === stepId && step.enabled !== false,
		);
		const step = plan.steps[idx];
		if (!step || (step.op !== "filter_rows" && step.op !== "deduplicate")) {
			throw new Error("NO_REJECTED_STEP");
		}

		const rt = await this.ensureRuntime();
		try {
			const before = await this.executePlanSql(
				{ ...plan, steps: plan.steps.slice(0, idx) },
				policy,
				0,
				checkCancelled,
			);
			await rt.conn.query(
				"CREATE TEMP TABLE rejected_input AS SELECT * FROM working_table;",
			);
			await this.executePlanSql(
				{ ...plan, steps: plan.steps.slice(0, idx + 1) },
				policy,
				0,
				checkCancelled,
			);
			const reason =
				step.op === "deduplicate" ? "duplicate_removed" : "filtered_out";
			await rt.conn.query(`
				CREATE TEMP TABLE rejected_table AS
				SELECT i.*, '${reason}' AS _reason FROM rejected_input i
				ANTI JOIN working_table w USING (_rid);
			`);
			return await this.exportWorkingTableCsvBytes(
				true,
				rejectedCsvColumns(before.report.columns),
				"rejected_table",
				checkCancelled,
				{
					_step_id: step.id,
					_vi: rejectionReason(step, before.report.columns, "vi"),
					_en: rejectionReason(step, before.report.columns, "en"),
				},
			);
		} finally {
			await rt.conn.query("DROP TABLE IF EXISTS rejected_table;");
			await rt.conn.query("DROP TABLE IF EXISTS rejected_input;");
		}
	}

	/**
	 * Streams 100% of verified rows from DuckDB working_table in 10,000-row batches for full CSV export.
	 */
	async exportWorkingTableCsvBytes(
		formulaEscape: boolean,
		exportColumns?: readonly ColumnDescriptor[],
		table: "verified_table" | "rejected_table" = "verified_table",
		checkCancelled: () => void = () => {},
		extra?: Record<string, string>,
	): Promise<{ bytes: Uint8Array; writtenDataRows: number }> {
		const rt = await this.ensureRuntime();
		const desc = this.descriptor;
		if (!desc) throw new Error("NO_COLUMNAR_TABLE");
		const cols =
			exportColumns && exportColumns.length > 0 ? exportColumns : desc.columns;

		const protect = (text: string) =>
			formulaEscape && startsWithFormulaTrigger(text) ? `'${text}` : text;
		const chunks = [
			"\uFEFF",
			`${cols.map((c) => quoteCsvField(protect(c.displayLabel), ",")).join(",")}\r\n`,
		];

		const batchSize = 10_000;
		let offset = 0;
		let writtenDataRows = 0;

		while (true) {
			checkCancelled();
			const res = await rt.conn.query(
				`SELECT * FROM ${table} WHERE _rid > ${offset} ORDER BY _rid LIMIT ${batchSize};`,
			);
			const arr = res.toArray();
			if (arr.length === 0) break;

			const lines: string[] = [];
			for (const r of arr) {
				const obj = r.toJSON() as Record<string, unknown>;
				const fields = cols.map((c) => {
					const value =
						(extra && Object.hasOwn(extra, c.columnId)
							? extra[c.columnId]
							: undefined) ?? String(obj[c.columnId] ?? "");
					const numeric =
						(c.inferredType === "integer" || c.inferredType === "decimal") &&
						value.trim() !== "" &&
						Number.isFinite(Number(value));
					return quoteCsvField(numeric ? value : protect(value), ",");
				});
				lines.push(fields.join(","));
				writtenDataRows += 1;
			}
			chunks.push(`${lines.join("\r\n")}\r\n`);
			offset = Number(arr.at(-1)?.toJSON()._rid ?? offset);
			if (arr.length < batchSize) break;
		}

		const bytes = new TextEncoder().encode(chunks.join(""));
		return { bytes, writtenDataRows };
	}

	async exportVerifiedTableParquetBytes(
		exportColumns?: readonly ColumnDescriptor[],
		table: "verified_table" | "working_table" = "verified_table",
		checkCancelled: () => void = () => {},
	): Promise<{
		bytes: Uint8Array;
		writtenDataRows: number;
	}> {
		const rt = await this.ensureRuntime();
		const desc = this.descriptor;
		if (!desc) throw new Error("NO_COLUMNAR_TABLE");
		const cols =
			exportColumns && exportColumns.length > 0 ? exportColumns : desc.columns;
		const countRes = await rt.conn.query(
			`SELECT COUNT(*)::BIGINT AS c FROM ${table};`,
		);
		const writtenDataRows = Number(countRes.toArray()[0]?.toJSON().c ?? 0);
		checkCancelled();
		const outFile = `export_${Date.now()}.parquet`;
		const selectExprs = cols
			.map((c) => {
				const cid = quoteIdent(c.columnId);
				const alias = quoteIdent(c.displayLabel);
				if (c.inferredType === "integer") {
					return `COALESCE(TRY_CAST(${cid} AS BIGINT)::VARCHAR, ${cid}) AS ${alias}`;
				}
				return `${cid} AS ${alias}`;
			})
			.join(", ");
		try {
			await rt.conn.query(
				`COPY (SELECT ${selectExprs} FROM ${table} ORDER BY _rid) TO ${quoteLiteral(outFile)} (FORMAT PARQUET);`,
			);
			checkCancelled();
			const rawBytes = await rt.db.copyFileToBuffer(outFile);
			return { bytes: new Uint8Array(rawBytes), writtenDataRows };
		} finally {
			await rt.db.dropFile(outFile).catch(() => undefined);
		}
	}

	async exportCanonicalRowsParquetBytes(
		columns: readonly ColumnDescriptor[],
		rows: readonly CanonicalRow[],
		checkCancelled: () => void = () => {},
	): Promise<{
		bytes: Uint8Array;
		writtenDataRows: number;
	}> {
		const rt = await this.ensureRuntime();
		const tempTbl = "mem_export_stage";
		const outFile = `mem_export_${Date.now()}.parquet`;
		const colDefs = [
			"_rid BIGINT",
			...columns.map((c) => `${quoteIdent(c.columnId)} VARCHAR`),
		].join(", ");
		await rt.conn.query(
			`CREATE OR REPLACE TEMP TABLE ${tempTbl} (${colDefs});`,
		);
		try {
			for (let i = 0; i < rows.length; i += 2000) {
				checkCancelled();
				const batch = rows.slice(i, i + 2000);
				const valuesSql = batch
					.map((r) => {
						const cellsSql = columns
							.map((c) => {
								const cell = r.cells[c.columnId];
								if (!cell || cell.tag === "missing" || cell.tag === "null") {
									return "NULL";
								}
								return quoteLiteral(
									cell.tag === "blank"
										? cell.lexeme
										: canonicalCellDisplay(cell),
								);
							})
							.join(", ");
						return `(${r.rid}, ${cellsSql})`;
					})
					.join(", ");
				await rt.conn.query(`INSERT INTO ${tempTbl} VALUES ${valuesSql};`);
			}
			const selectExprs = columns
				.map(
					(c) => `${quoteIdent(c.columnId)} AS ${quoteIdent(c.displayLabel)}`,
				)
				.join(", ");
			await rt.conn.query(
				`COPY (SELECT ${selectExprs} FROM ${tempTbl} ORDER BY _rid) TO ${quoteLiteral(outFile)} (FORMAT PARQUET);`,
			);
			const rawBytes = await rt.db.copyFileToBuffer(outFile);
			return { bytes: new Uint8Array(rawBytes), writtenDataRows: rows.length };
		} finally {
			await rt.conn
				.query(`DROP TABLE IF EXISTS ${tempTbl};`)
				.catch(() => undefined);
			await rt.db.dropFile(outFile).catch(() => undefined);
		}
	}

	async buildColumnarChartSeries(
		manifestColumns: readonly ColumnDescriptor[],
		verifiedRowCount: number,
		spec: {
			family: ChartFamily;
			xColumnId: string;
			yColumnId?: string;
			seriesColumnId?: string;
			aggregation?: "sum" | "mean" | "count";
			topN?: number;
			maxHistogramBins?: number;
			maxScatterPoints?: number;
			unit?: string;
			viewFilter?: ViewFilterSpec;
		},
		checkCancelled: () => void = () => {},
	): Promise<DashboardChartSeries> {
		const rt = await this.ensureRuntime();
		const agg = spec.aggregation ?? "sum";
		const colSet = new Set(manifestColumns.map((c) => c.columnId));
		const xValid = colSet.has(spec.xColumnId);
		const filterSql =
			spec.viewFilter?.columnId &&
			spec.viewFilter.equalsValue !== "" &&
			colSet.has(spec.viewFilter.columnId)
				? `COALESCE(CAST(${quoteIdent(spec.viewFilter.columnId)} AS VARCHAR), '') = ${quoteLiteral(spec.viewFilter.equalsValue)}`
				: "TRUE";

		const countRes = await rt.conn.query(
			`SELECT COUNT(*)::BIGINT AS c FROM verified_table WHERE ${filterSql};`,
		);
		const totalRowsInView = Number(countRes.toArray()[0]?.toJSON().c ?? 0);
		checkCancelled();

		if (!xValid || totalRowsInView === 0) {
			return {
				family: spec.family,
				totalRowsInView:
					filterSql === "TRUE" ? verifiedRowCount : totalRowsInView,
				validObservations: 0,
				excludedObservations: totalRowsInView,
				unit: spec.unit,
				genreAttribution: "none",
				...(spec.family === "line_area" || spec.family === "bar"
					? { barOrLine: [] }
					: spec.family === "donut"
						? { donut: [] }
						: spec.family === "grouped_stacked"
							? { groupedStacked: { seriesKeys: [], points: [] } }
							: spec.family === "histogram"
								? { histogram: [] }
								: {
										scatter: { points: [], renderedCount: 0, sampled: false },
									}),
			};
		}

		const xId = quoteIdent(spec.xColumnId);
		const xPresent = `${xId} IS NOT NULL AND TRIM(CAST(${xId} AS VARCHAR)) <> ''`;
		const yId =
			spec.yColumnId && colSet.has(spec.yColumnId)
				? quoteIdent(spec.yColumnId)
				: null;
		const yNum = yId ? `TRY_CAST(${yId} AS DOUBLE)` : null;
		const yValid = yNum ? `${yNum} IS NOT NULL AND isfinite(${yNum})` : "FALSE";

		if (spec.family === "line_area" || spec.family === "bar") {
			if (agg !== "count" && !yNum) {
				return {
					family: spec.family,
					totalRowsInView,
					validObservations: 0,
					excludedObservations: totalRowsInView,
					unit: spec.unit,
					genreAttribution: "none",
					barOrLine: [],
				};
			}
			const rowCond = agg === "count" ? xPresent : `${xPresent} AND ${yValid}`;
			const sumExpr =
				agg === "count" ? "COUNT(*)::DOUBLE" : `SUM(${yNum})::DOUBLE`;
			const res = await rt.conn.query(`
				SELECT CAST(${xId} AS VARCHAR) AS k, ${sumExpr} AS s, COUNT(*)::BIGINT AS cnt
				FROM verified_table
				WHERE ${filterSql} AND ${rowCond}
				GROUP BY k
			`);
			checkCancelled();
			let validObservations = 0;
			const entries = res.toArray().map((r) => {
				const obj = r.toJSON() as {
					k: string;
					s: number;
					cnt: number | bigint;
				};
				const cnt = Number(obj.cnt);
				const sum = Number(obj.s);
				validObservations += cnt;
				return {
					key: String(obj.k),
					sum,
					count: cnt,
					value: agg === "mean" ? sum / cnt : sum,
				};
			});

			if (spec.family === "line_area") {
				entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
				return {
					family: "line_area",
					totalRowsInView,
					validObservations,
					excludedObservations: totalRowsInView - validObservations,
					unit: spec.unit,
					genreAttribution: "none",
					barOrLine: entries.map(({ key, value, count }) => ({
						key,
						value,
						count,
					})),
				};
			}

			entries.sort((a, b) =>
				b.value !== a.value
					? b.value - a.value
					: a.key < b.key
						? -1
						: a.key > b.key
							? 1
							: 0,
			);
			const topN = spec.topN ?? 12;
			const result: BarOrLineDatum[] = entries
				.slice(0, topN)
				.map(({ key, value, count }) => ({ key, value, count }));
			if (entries.length > topN) {
				const rest = entries.slice(topN);
				const restSum = rest.reduce((acc, r) => acc + r.sum, 0);
				const restCount = rest.reduce((acc, r) => acc + r.count, 0);
				result.push({
					key: `Other (${rest.length})`,
					value: agg === "mean" ? restSum / restCount : restSum,
					count: restCount,
					isOther: true,
				});
			}
			return {
				family: "bar",
				totalRowsInView,
				validObservations,
				excludedObservations: totalRowsInView - validObservations,
				unit: spec.unit,
				genreAttribution: "none",
				barOrLine: result,
			};
		}

		if (spec.family === "donut") {
			const isCountMode = agg === "count" || !yNum;
			const rowCond = isCountMode
				? xPresent
				: `${xPresent} AND ${yValid} AND ${yNum} >= 0`;
			const sumExpr = isCountMode ? "COUNT(*)::DOUBLE" : `SUM(${yNum})::DOUBLE`;
			const res = await rt.conn.query(`
				SELECT CAST(${xId} AS VARCHAR) AS k, ${sumExpr} AS s, COUNT(*)::BIGINT AS cnt
				FROM verified_table
				WHERE ${filterSql} AND ${rowCond}
				GROUP BY k
			`);
			checkCancelled();
			let validObservations = 0;
			const entries = res
				.toArray()
				.map((r) => {
					const obj = r.toJSON() as {
						k: string;
						s: number;
						cnt: number | bigint;
					};
					const count = Number(obj.cnt);
					validObservations += count;
					return { key: String(obj.k), value: Number(obj.s), count };
				})
				.sort((a, b) =>
					b.value !== a.value ? b.value - a.value : a.key < b.key ? -1 : 1,
				);
			const totalSum = entries.reduce((acc, e) => acc + e.value, 0);
			if (totalSum <= 0) {
				return {
					family: "donut",
					totalRowsInView,
					validObservations,
					excludedObservations: totalRowsInView - validObservations,
					unit: spec.unit,
					genreAttribution: "none",
					donut: [],
				};
			}
			const maxSlices = 8;
			const slices: DonutDatum[] = [];
			const head =
				entries.length <= maxSlices ? entries : entries.slice(0, maxSlices - 1);
			for (const e of head) {
				slices.push({
					key: e.key,
					value: e.value,
					count: e.count,
					percentage: (e.value / totalSum) * 100,
				});
			}
			if (entries.length > maxSlices) {
				const rest = entries.slice(maxSlices - 1);
				const restVal = rest.reduce((acc, e) => acc + e.value, 0);
				const restCount = rest.reduce((acc, e) => acc + e.count, 0);
				slices.push({
					key: `Other (${rest.length})`,
					value: restVal,
					count: restCount,
					percentage: (restVal / totalSum) * 100,
					isOther: true,
				});
			}
			return {
				family: "donut",
				totalRowsInView,
				validObservations,
				excludedObservations: totalRowsInView - validObservations,
				unit: spec.unit,
				genreAttribution: "none",
				donut: slices,
			};
		}

		if (spec.family === "grouped_stacked") {
			const sCol =
				spec.seriesColumnId && colSet.has(spec.seriesColumnId)
					? quoteIdent(spec.seriesColumnId)
					: null;
			if (!sCol) {
				return {
					family: "grouped_stacked",
					totalRowsInView,
					validObservations: 0,
					excludedObservations: totalRowsInView,
					unit: spec.unit,
					genreAttribution: "none",
					groupedStacked: { seriesKeys: [], points: [] },
				};
			}
			const isCountMode = agg === "count" || !yNum;
			const sPresent = `${sCol} IS NOT NULL AND TRIM(CAST(${sCol} AS VARCHAR)) <> ''`;
			const rowCond = isCountMode
				? `${xPresent} AND ${sPresent}`
				: `${xPresent} AND ${sPresent} AND ${yValid}`;
			const valExpr = isCountMode ? "COUNT(*)::DOUBLE" : `SUM(${yNum})::DOUBLE`;
			const res = await rt.conn.query(`
				SELECT CAST(${xId} AS VARCHAR) AS xk, CAST(${sCol} AS VARCHAR) AS sk, ${valExpr} AS v, COUNT(*)::BIGINT AS cnt
				FROM verified_table
				WHERE ${filterSql} AND ${rowCond}
				GROUP BY xk, sk
			`);
			checkCancelled();
			let validObservations = 0;
			const catSet = new Set<string>();
			const seriesKeySet = new Set<string>();
			const matrix = new Map<string, Map<string, number>>();
			for (const r of res.toArray()) {
				const obj = r.toJSON() as {
					xk: string;
					sk: string;
					v: number;
					cnt: number | bigint;
				};
				validObservations += Number(obj.cnt);
				catSet.add(String(obj.xk));
				seriesKeySet.add(String(obj.sk));
				const bucket = matrix.get(String(obj.xk)) ?? new Map<string, number>();
				bucket.set(String(obj.sk), Number(obj.v));
				matrix.set(String(obj.xk), bucket);
			}
			if (
				catSet.size > GROUPED_CHART_LIMITS.categories ||
				seriesKeySet.size > GROUPED_CHART_LIMITS.series
			) {
				return {
					family: "grouped_stacked",
					totalRowsInView,
					validObservations,
					excludedObservations: totalRowsInView - validObservations,
					unit: spec.unit,
					genreAttribution: "none",
					groupedLimitExceeded: true,
				};
			}
			const seriesKeys = [...seriesKeySet].sort();
			const points: GroupedStackedDatum[] = [...matrix.entries()]
				.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
				.map(([key, bucket]) => ({
					key,
					series: Object.fromEntries(
						seriesKeys.map((sk) => [sk, bucket.get(sk) ?? 0]),
					),
				}));
			return {
				family: "grouped_stacked",
				totalRowsInView,
				validObservations,
				excludedObservations: totalRowsInView - validObservations,
				unit: spec.unit,
				genreAttribution: "none",
				groupedStacked: { seriesKeys, points },
			};
		}

		if (spec.family === "histogram") {
			const xNum = `TRY_CAST(${xId} AS DOUBLE)`;
			const xFin = `${xNum} IS NOT NULL AND isfinite(${xNum})`;
			const statsRes = await rt.conn.query(`
				SELECT
					COUNT(*)::BIGINT AS n,
					MIN(${xNum}) AS min_v,
					MAX(${xNum}) AS max_v,
					QUANTILE_CONT(${xNum}, 0.25) AS q1,
					QUANTILE_CONT(${xNum}, 0.75) AS q3
				FROM verified_table
				WHERE ${filterSql} AND ${xFin}
			`);
			checkCancelled();
			const st = statsRes.toArray()[0]?.toJSON() as
				| {
						n: number | bigint;
						min_v: number | null;
						max_v: number | null;
						q1: number | null;
						q3: number | null;
				  }
				| undefined;
			const n = Number(st?.n ?? 0);
			if (n === 0 || st?.min_v == null || st?.max_v == null) {
				return {
					family: "histogram",
					totalRowsInView,
					validObservations: 0,
					excludedObservations: totalRowsInView,
					unit: spec.unit,
					histogram: [],
				};
			}
			const min = Number(st.min_v);
			const max = Number(st.max_v);
			if (min === max) {
				return {
					family: "histogram",
					totalRowsInView,
					validObservations: n,
					excludedObservations: totalRowsInView - n,
					unit: spec.unit,
					methodNote: "single_bin_constant",
					histogram: [{ label: `${min}`, start: min, end: max, count: n }],
				};
			}
			const iqr = Number(st.q3 ?? 0) - Number(st.q1 ?? 0);
			const maxBins = spec.maxHistogramBins ?? 24;
			let binCount: number;
			let methodNote: string;
			if (iqr > 0) {
				const fdWidth = (2 * iqr) / Math.cbrt(n);
				binCount = Math.max(
					2,
					Math.min(maxBins, Math.ceil((max - min) / fdWidth)),
				);
				methodNote = "freedman_diaconis";
			} else {
				binCount = Math.max(2, Math.min(maxBins, Math.ceil(Math.sqrt(n))));
				methodNote = "sqrt_fallback_iqr_zero";
			}
			const width = (max - min) / binCount;
			const binRes = await rt.conn.query(`
				SELECT
					LEAST(${binCount - 1}, GREATEST(0, FLOOR((${xNum} - ${min}) / ${width})::INTEGER)) AS b,
					COUNT(*)::BIGINT AS cnt
				FROM verified_table
				WHERE ${filterSql} AND ${xFin}
				GROUP BY b
			`);
			checkCancelled();
			const countsByBin = new Map<number, number>();
			for (const r of binRes.toArray()) {
				const obj = r.toJSON() as { b: number; cnt: number | bigint };
				countsByBin.set(Number(obj.b), Number(obj.cnt));
			}
			const bins: HistogramBinDatum[] = Array.from(
				{ length: binCount },
				(_, idx) => {
					const start = min + idx * width;
					const end = idx === binCount - 1 ? max : min + (idx + 1) * width;
					return {
						label: `${start.toFixed(1)}–${end.toFixed(1)}`,
						start,
						end,
						count: countsByBin.get(idx) ?? 0,
					};
				},
			);
			return {
				family: "histogram",
				totalRowsInView,
				validObservations: n,
				excludedObservations: totalRowsInView - n,
				unit: spec.unit,
				methodNote,
				histogram: bins,
			};
		}

		// Scatter plot pushed to DuckDB SQL (deterministic hash order when exceeding cap)
		if (!yNum) {
			return {
				family: "scatter",
				totalRowsInView,
				validObservations: 0,
				excludedObservations: totalRowsInView,
				unit: spec.unit,
				scatter: { points: [], renderedCount: 0, sampled: false },
			};
		}
		const xNum = `TRY_CAST(${xId} AS DOUBLE)`;
		const xFin = `${xNum} IS NOT NULL AND isfinite(${xNum})`;
		const validCond = `${filterSql} AND ${xFin} AND ${yValid}`;
		const validRes = await rt.conn.query(
			`SELECT COUNT(*)::BIGINT AS n FROM verified_table WHERE ${validCond};`,
		);
		const validObservations = Number(validRes.toArray()[0]?.toJSON().n ?? 0);
		const maxPoints = spec.maxScatterPoints ?? 2_000;
		const sampled = validObservations > maxPoints;
		const ptsRes = await rt.conn.query(`
			SELECT _rid, ${xNum} AS x, ${yNum} AS y
			FROM verified_table
			WHERE ${validCond}
			ORDER BY ${sampled ? "hash(_rid), _rid" : "_rid"}
			LIMIT ${maxPoints}
		`);
		checkCancelled();
		const points: ScatterPointDatum[] = ptsRes.toArray().map((r) => {
			const obj = r.toJSON() as { _rid: number | bigint; x: number; y: number };
			return { rid: Number(obj._rid), x: Number(obj.x), y: Number(obj.y) };
		});
		return {
			family: "scatter",
			totalRowsInView,
			validObservations,
			excludedObservations: totalRowsInView - validObservations,
			unit: spec.unit,
			scatter: { points, renderedCount: points.length, sampled },
		};
	}

	async readRawSampleCanonicalRows(limit: number): Promise<CanonicalRow[]> {
		return this.readCanonicalRows(
			"raw_table",
			limit,
			this.descriptor?.columns ?? [],
			0,
		);
	}

	async readSampleCanonicalRows(
		limit = 5_000,
		exportColumns?: readonly ColumnDescriptor[],
		afterRid = 0,
	): Promise<CanonicalRow[]> {
		return this.readCanonicalRows(
			"verified_table",
			limit,
			exportColumns ?? this.descriptor?.columns ?? [],
			afterRid,
		);
	}

	/** Fetch only the verified fields used by a chart, including every verified row. */
	async readVerifiedChartRows(
		columns: readonly ColumnDescriptor[],
		expectedRows: number,
		checkCancelled: () => void,
	): Promise<CanonicalRow[]> {
		const rows: CanonicalRow[] = [];
		let cursor = 0;
		while (rows.length < expectedRows) {
			checkCancelled();
			const batch = await this.readCanonicalRows(
				"verified_table",
				4096,
				columns,
				cursor,
			);
			if (batch.length === 0)
				throw new Error("Verified chart row count mismatch");
			rows.push(...batch);
			cursor = batch[batch.length - 1]!.rid;
		}
		if (rows.length !== expectedRows)
			throw new Error("Verified chart row count mismatch");
		checkCancelled();
		return rows;
	}

	private async readCanonicalRows(
		table: "raw_table" | "verified_table",
		limit: number,
		cols: readonly ColumnDescriptor[],
		afterRid: number,
	): Promise<CanonicalRow[]> {
		if (!this.descriptor) return [];
		const { conn } = await this.ensureRuntime();
		const res = await conn.query(
			`SELECT ${["_rid", ...cols.map((col) => quoteIdent(col.columnId))].join(", ")} FROM ${table} WHERE _rid > ${afterRid} ORDER BY _rid LIMIT ${limit};`,
		);
		return res.toArray().map((r) => {
			const obj = r.toJSON() as Record<string, unknown>;
			const rid = Number(obj._rid ?? 1);
			const cells: Record<string, CanonicalCell> = {};
			for (const c of cols) {
				const value = obj[c.columnId];
				cells[c.columnId] = decodeColumnarCell(
					value == null ? null : String(value),
					c,
				);
			}
			return {
				rid,
				locator: this.safeLocator(rid),
				cells,
			};
		});
	}
}
