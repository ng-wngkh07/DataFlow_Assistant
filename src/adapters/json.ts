import {
	BUDGET_LIMITS,
	type CanonicalCell,
	type CanonicalRow,
	type ColumnDescriptor,
	canonicalDigestHex,
	canonicalJsonStringify,
	createFault,
	type DiagnosticRecord,
	type Fault,
	type SnapshotTable,
} from "../domain/index.ts";
import { binaryInputFault } from "./binary-input.ts";
import { inferColumnRoleAndType, inferTableContext } from "./csv.ts";

export interface JsonImportOptions {
	tablePath?: string;
	allowNestedArrayAsJsonText?: boolean;
	maxBytes?: number;
	maxDepth?: number;
	maxRows?: number;
	maxColumns?: number;
	maxLogicalCells?: number;
	maxCellBytes?: number;
}

export type JsonImportResult =
	| { kind: "ok"; snapshot: SnapshotTable }
	| {
			kind: "needs_input";
			fault: Fault;
			candidateTables: string[];
	  }
	| { kind: "error"; fault: Fault };

type JsonAstValue =
	| { kind: "null" }
	| { kind: "boolean"; value: boolean }
	| { kind: "number"; lexeme: string }
	| { kind: "string"; value: string }
	| { kind: "array"; items: JsonAstValue[] }
	| { kind: "object"; entries: [string, JsonAstValue][] };

class StrictJsonError extends Error {
	readonly family: "IMP04" | "IMP11";
	readonly code: "RESOURCE_LIMIT" | "INPUT_MALFORMED";
	readonly pointer: string;
	readonly reason: string;

	constructor(
		code: "RESOURCE_LIMIT" | "INPUT_MALFORMED",
		family: "IMP04" | "IMP11",
		reason: string,
		pointer: string,
	) {
		super(reason);
		this.code = code;
		this.family = family;
		this.reason = reason;
		this.pointer = pointer;
	}
}

function escapeJsonPointerSegment(seg: string): string {
	return seg.replace(/~/g, "~0").replace(/\//g, "~1");
}

/**
 * Custom strict JSON recursive-descent parser that:
 * 1. Detects duplicate object keys BEFORE overwrite (IMP11 / F02).
 * 2. Preserves exact numeric lexemes (e.g. 9007199254740993) without JS float rounding (DQ03).
 * 3. Enforces max depth including root (IMP04).
 */
function parseStrictJson(text: string, maxDepth: number): JsonAstValue {
	let pos = 0;
	const len = text.length;

	function skipWs(): void {
		while (pos < len) {
			const ch = text.charCodeAt(pos);
			if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d) {
				pos += 1;
			} else {
				break;
			}
		}
	}

	function parseString(pointer: string): string {
		if (text[pos] !== '"') {
			throw new StrictJsonError(
				"INPUT_MALFORMED",
				"IMP11",
				"expected_string_quote",
				pointer,
			);
		}
		const start = pos;
		pos += 1;
		while (pos < len) {
			const ch = text[pos];
			if (ch === "\\") {
				pos += 2;
				continue;
			}
			if (ch === '"') {
				const rawLiteral = text.slice(start, pos + 1);
				pos += 1;
				try {
					return JSON.parse(rawLiteral) as string;
				} catch {
					throw new StrictJsonError(
						"INPUT_MALFORMED",
						"IMP11",
						"invalid_string_escape",
						pointer,
					);
				}
			}
			if (text.charCodeAt(pos) < 0x20) {
				throw new StrictJsonError(
					"INPUT_MALFORMED",
					"IMP11",
					"unescaped_control_char",
					pointer,
				);
			}
			pos += 1;
		}
		throw new StrictJsonError(
			"INPUT_MALFORMED",
			"IMP11",
			"unterminated_string",
			pointer,
		);
	}

	function isDigit(idx: number): boolean {
		const c = text.charCodeAt(idx);
		return c >= 0x30 && c <= 0x39;
	}

	function parseNumber(pointer: string): JsonAstValue {
		const start = pos;
		if (text[pos] === "-") pos += 1;
		if (text[pos] === "0") {
			pos += 1;
		} else if (
			pos < len &&
			text.charCodeAt(pos) >= 0x31 &&
			text.charCodeAt(pos) <= 0x39
		) {
			while (pos < len && isDigit(pos)) pos += 1;
		} else {
			throw new StrictJsonError(
				"INPUT_MALFORMED",
				"IMP11",
				"invalid_number",
				pointer,
			);
		}
		if (text[pos] === ".") {
			pos += 1;
			const fracStart = pos;
			while (pos < len && isDigit(pos)) pos += 1;
			if (pos === fracStart) {
				throw new StrictJsonError(
					"INPUT_MALFORMED",
					"IMP11",
					"invalid_number_fraction",
					pointer,
				);
			}
		}
		if (text[pos] === "e" || text[pos] === "E") {
			pos += 1;
			if (text[pos] === "+" || text[pos] === "-") pos += 1;
			const expStart = pos;
			while (pos < len && isDigit(pos)) pos += 1;
			if (pos === expStart) {
				throw new StrictJsonError(
					"INPUT_MALFORMED",
					"IMP11",
					"invalid_number_exponent",
					pointer,
				);
			}
		}
		return { kind: "number", lexeme: text.slice(start, pos) };
	}

	function parseValue(depth: number, pointer: string): JsonAstValue {
		skipWs();
		if (pos >= len) {
			throw new StrictJsonError(
				"INPUT_MALFORMED",
				"IMP11",
				"unexpected_eof",
				pointer,
			);
		}
		const ch = text[pos];
		if (ch === "{") {
			if (depth > maxDepth) {
				throw new StrictJsonError(
					"RESOURCE_LIMIT",
					"IMP04",
					"json_max_depth_exceeded",
					pointer,
				);
			}
			pos += 1;
			skipWs();
			const entries: [string, JsonAstValue][] = [];
			const seenKeys = new Set<string>();
			if (text[pos] === "}") {
				pos += 1;
				return { kind: "object", entries };
			}
			while (true) {
				skipWs();
				const key = parseString(pointer);
				if (seenKeys.has(key)) {
					throw new StrictJsonError(
						"INPUT_MALFORMED",
						"IMP11",
						"duplicate_json_key",
						`${pointer}/${escapeJsonPointerSegment(key)}`,
					);
				}
				seenKeys.add(key);
				skipWs();
				if (text[pos] !== ":") {
					throw new StrictJsonError(
						"INPUT_MALFORMED",
						"IMP11",
						"expected_colon",
						pointer,
					);
				}
				pos += 1;
				const val = parseValue(
					depth + 1,
					`${pointer}/${escapeJsonPointerSegment(key)}`,
				);
				entries.push([key, val]);
				skipWs();
				if (text[pos] === ",") {
					pos += 1;
					continue;
				}
				if (text[pos] === "}") {
					pos += 1;
					break;
				}
				throw new StrictJsonError(
					"INPUT_MALFORMED",
					"IMP11",
					"expected_comma_or_brace",
					pointer,
				);
			}
			return { kind: "object", entries };
		}

		if (ch === "[") {
			if (depth > maxDepth) {
				throw new StrictJsonError(
					"RESOURCE_LIMIT",
					"IMP04",
					"json_max_depth_exceeded",
					pointer,
				);
			}
			pos += 1;
			skipWs();
			const items: JsonAstValue[] = [];
			if (text[pos] === "]") {
				pos += 1;
				return { kind: "array", items };
			}
			let idx = 0;
			while (true) {
				const item = parseValue(depth + 1, `${pointer}/${idx}`);
				items.push(item);
				idx += 1;
				skipWs();
				if (text[pos] === ",") {
					pos += 1;
					continue;
				}
				if (text[pos] === "]") {
					pos += 1;
					break;
				}
				throw new StrictJsonError(
					"INPUT_MALFORMED",
					"IMP11",
					"expected_comma_or_bracket",
					pointer,
				);
			}
			return { kind: "array", items };
		}

		if (ch === '"') {
			return { kind: "string", value: parseString(pointer) };
		}
		if (ch === "t" && text.slice(pos, pos + 4) === "true") {
			pos += 4;
			return { kind: "boolean", value: true };
		}
		if (ch === "f" && text.slice(pos, pos + 5) === "false") {
			pos += 5;
			return { kind: "boolean", value: false };
		}
		if (ch === "n" && text.slice(pos, pos + 4) === "null") {
			pos += 4;
			return { kind: "null" };
		}
		if (ch === "-" || (ch !== undefined && ch >= "0" && ch <= "9")) {
			return parseNumber(pointer);
		}

		throw new StrictJsonError(
			"INPUT_MALFORMED",
			"IMP11",
			"unexpected_token",
			pointer,
		);
	}

	const root = parseValue(1, "");
	skipWs();
	if (pos !== len) {
		throw new StrictJsonError(
			"INPUT_MALFORMED",
			"IMP11",
			"trailing_characters",
			"",
		);
	}
	return root;
}

function astToExactJsonString(val: JsonAstValue): string {
	switch (val.kind) {
		case "null":
			return "null";
		case "boolean":
			return val.value ? "true" : "false";
		case "string":
			return JSON.stringify(val.value);
		case "number":
			return val.lexeme;
		case "array":
			return `[${val.items.map(astToExactJsonString).join(",")}]`;
		case "object":
			return `{${val.entries
				.map(([k, v]) => `${JSON.stringify(k)}:${astToExactJsonString(v)}`)
				.join(",")}}`;
	}
}

function astScalarToCell(val: JsonAstValue): CanonicalCell {
	switch (val.kind) {
		case "null":
			return { tag: "null", lexeme: "null" };
		case "boolean":
			return { tag: "boolean", value: val.value, lexeme: String(val.value) };
		case "string":
			if (val.value.length === 0 || /^\s+$/.test(val.value)) {
				return { tag: "blank", lexeme: val.value };
			}
			return { tag: "text", value: val.value, lexeme: val.value };
		case "number":
			if (/^-?\d+$/.test(val.lexeme)) {
				return { tag: "integer", value: val.lexeme, lexeme: val.lexeme };
			}
			return { tag: "decimal", value: val.lexeme, lexeme: val.lexeme };
		case "array":
		case "object":
			return { tag: "text", value: astToExactJsonString(val) };
	}
}

function flattenObjectRecord(
	obj: Extract<JsonAstValue, { kind: "object" }>,
	prefix: string,
	out: Map<string, CanonicalCell>,
	allowNestedArrayAsJsonText: boolean,
	recordPointer: string,
): { ok: true } | { ok: false; fault: Fault } {
	for (const [key, val] of obj.entries) {
		const escaped = escapeJsonPointerSegment(key);
		const colPath = prefix ? `${prefix}/${escaped}` : escaped;
		if (val.kind === "object") {
			if (val.entries.length === 0) {
				out.set(colPath, { tag: "blank", lexeme: "{}" });
			} else {
				const sub = flattenObjectRecord(
					val,
					colPath,
					out,
					allowNestedArrayAsJsonText,
					recordPointer,
				);
				if (!sub.ok) return sub;
			}
		} else if (val.kind === "array") {
			if (!allowNestedArrayAsJsonText) {
				return {
					ok: false,
					fault: createFault({
						code: "INPUT_MALFORMED",
						family: "IMP12",
						reason: "nested_array_requires_scalar_json_option",
						phase: "IMPORT",
						locator: { kind: "json", pointer: `${recordPointer}/${colPath}` },
					}),
				};
			}
			out.set(colPath, astScalarToCell(val));
		} else {
			if (out.has(colPath)) {
				return {
					ok: false,
					fault: createFault({
						code: "INPUT_MALFORMED",
						family: "IMP12",
						reason: "flattened_column_path_collision",
						phase: "IMPORT",
						locator: { kind: "json", pointer: `${recordPointer}/${colPath}` },
					}),
				};
			}
			out.set(colPath, astScalarToCell(val));
		}
	}
	return { ok: true };
}

/**
 * 4-gate JSON importer per docs/algorithms/input-and-profiling.md (T03, DQ03, F02).
 */
export function importJsonBytes(
	bytes: Uint8Array,
	options: JsonImportOptions = {},
	workspace: { generation: number; epoch: number } = {
		generation: 1,
		epoch: 1,
	},
): JsonImportResult {
	const maxBytes = options.maxBytes ?? BUDGET_LIMITS.maxJsonBytes;
	const maxDepth = options.maxDepth ?? BUDGET_LIMITS.maxJsonDepth;
	const maxRows = options.maxRows ?? BUDGET_LIMITS.maxRows;
	const maxColumns = options.maxColumns ?? BUDGET_LIMITS.maxColumns;
	const maxLogicalCells =
		options.maxLogicalCells ?? BUDGET_LIMITS.maxLogicalCells;
	const maxCellBytes = options.maxCellBytes ?? BUDGET_LIMITS.maxCellBytes;

	if (bytes.byteLength === 0) {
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
	if (bytes.byteLength > maxBytes) {
		return {
			kind: "error",
			fault: createFault({
				code: "RESOURCE_LIMIT",
				family: "IMP04",
				reason: "json_file_exceeds_byte_budget",
				phase: "IMPORT",
				safeArgs: { bytes: bytes.byteLength, limit: maxBytes },
			}),
		};
	}

	const binaryFault = binaryInputFault(bytes);
	if (binaryFault) return { kind: "error", fault: binaryFault };

	let decodeSlice = bytes;
	if (
		bytes.byteLength >= 3 &&
		bytes[0] === 0xef &&
		bytes[1] === 0xbb &&
		bytes[2] === 0xbf
	) {
		decodeSlice = bytes.subarray(3);
	}

	let text: string;
	try {
		text = new TextDecoder("utf-8", { fatal: true }).decode(decodeSlice);
	} catch {
		return {
			kind: "error",
			fault: createFault({
				code: "INPUT_MALFORMED",
				family: "IMP02",
				reason: "invalid_utf8_sequence",
				phase: "IMPORT",
			}),
		};
	}

	let root: JsonAstValue;
	try {
		root = parseStrictJson(text, maxDepth);
	} catch (err) {
		if (err instanceof StrictJsonError) {
			return {
				kind: "error",
				fault: createFault({
					code: err.code,
					family: err.family,
					reason: err.reason,
					phase: "IMPORT",
					locator: { kind: "json", pointer: err.pointer },
				}),
			};
		}
		return {
			kind: "error",
			fault: createFault({
				code: "INPUT_MALFORMED",
				family: "IMP11",
				reason: "json_parse_failed",
				phase: "IMPORT",
			}),
		};
	}

	// Locate target array of object records
	let targetArray: JsonAstValue[] | null = null;
	let basePointer = "";

	if (root.kind === "array") {
		targetArray = root.items;
	} else if (root.kind === "object") {
		const arrayEntries = root.entries.filter(([, v]) => v.kind === "array");
		if (options.tablePath) {
			const match = arrayEntries.find(([k]) => k === options.tablePath);
			if (match && match[1].kind === "array") {
				targetArray = match[1].items;
				basePointer = `/${escapeJsonPointerSegment(match[0])}`;
			}
		} else if (
			arrayEntries.length === 1 &&
			arrayEntries[0]?.[1].kind === "array"
		) {
			targetArray = arrayEntries[0][1].items;
			basePointer = `/${escapeJsonPointerSegment(arrayEntries[0][0])}`;
		} else if (arrayEntries.length > 1) {
			return {
				kind: "needs_input",
				fault: createFault({
					code: "AMBIGUOUS_LAYOUT",
					family: "IMP12",
					reason: "multiple_json_candidate_tables",
					phase: "IMPORT",
					retryKind: "after_input",
				}),
				candidateTables: arrayEntries.map(([k]) => k),
			};
		}
	}

	if (!targetArray) {
		return {
			kind: "error",
			fault: createFault({
				code: "INPUT_MALFORMED",
				family: "IMP12",
				reason: "json_shape_not_tabular_array",
				phase: "IMPORT",
			}),
		};
	}

	if (targetArray.length === 0) {
		return {
			kind: "error",
			fault: createFault({
				code: "EMPTY_TABLE",
				family: "IMP03",
				reason: "empty_json_array",
				phase: "IMPORT",
			}),
		};
	}

	if (targetArray.length > maxRows) {
		return {
			kind: "error",
			fault: createFault({
				code: "RESOURCE_LIMIT",
				family: "IMP04",
				reason: "row_limit_exceeded",
				phase: "IMPORT",
				safeArgs: { rows: targetArray.length, limit: maxRows },
			}),
		};
	}

	const orderedPaths: string[] = [];
	const pathToColId = new Map<string, string>();
	const rawRecordMaps: Map<string, CanonicalCell>[] = [];
	const encoder = new TextEncoder();

	for (let i = 0; i < targetArray.length; i++) {
		const item = targetArray[i];
		const pointer = `${basePointer}/${i}`;
		if (item?.kind !== "object") {
			return {
				kind: "error",
				fault: createFault({
					code: "INPUT_MALFORMED",
					family: "IMP12",
					reason: "json_array_element_not_object",
					phase: "IMPORT",
					locator: { kind: "json", pointer },
				}),
			};
		}

		const flat = new Map<string, CanonicalCell>();
		const res = flattenObjectRecord(
			item,
			"",
			flat,
			Boolean(options.allowNestedArrayAsJsonText),
			pointer,
		);
		if (!res.ok) return { kind: "error", fault: res.fault };

		for (const [colPath, cell] of flat.entries()) {
			if (
				cell.tag === "text" &&
				encoder.encode(cell.value).byteLength > maxCellBytes
			) {
				return {
					kind: "error",
					fault: createFault({
						code: "RESOURCE_LIMIT",
						family: "IMP04",
						reason: "cell_byte_limit_exceeded",
						phase: "IMPORT",
						locator: { kind: "json", pointer: `${pointer}/${colPath}` },
						safeArgs: { limit: maxCellBytes },
					}),
				};
			}
			if (!pathToColId.has(colPath)) {
				orderedPaths.push(colPath);
				if (orderedPaths.length > maxColumns) {
					return {
						kind: "error",
						fault: createFault({
							code: "RESOURCE_LIMIT",
							family: "IMP04",
							reason: "column_limit_exceeded",
							phase: "IMPORT",
							safeArgs: { columns: orderedPaths.length, limit: maxColumns },
						}),
					};
				}
				pathToColId.set(colPath, `c${orderedPaths.length}`);
			}
		}

		rawRecordMaps.push(flat);
	}

	if (orderedPaths.length === 0) {
		return {
			kind: "error",
			fault: createFault({
				code: "EMPTY_TABLE",
				family: "IMP03",
				reason: "json_objects_all_empty",
				phase: "IMPORT",
			}),
		};
	}

	if (rawRecordMaps.length * orderedPaths.length > maxLogicalCells) {
		return {
			kind: "error",
			fault: createFault({
				code: "RESOURCE_LIMIT",
				family: "IMP04",
				reason: "logical_cell_limit_exceeded",
				phase: "IMPORT",
				safeArgs: {
					cells: rawRecordMaps.length * orderedPaths.length,
					limit: maxLogicalCells,
				},
			}),
		};
	}

	// Finalize rows with explicit { tag: 'missing' } for absent keys (distinct from { tag: 'null' })
	const rows: CanonicalRow[] = rawRecordMaps.map((flat, idx) => {
		const cells: Record<string, CanonicalCell> = {};
		for (const colPath of orderedPaths) {
			const colId = pathToColId.get(colPath) ?? "";
			cells[colId] = flat.get(colPath) ?? { tag: "missing" };
		}
		return {
			rid: idx + 1,
			locator: { kind: "json", pointer: `${basePointer}/${idx}` },
			cells,
		};
	});

	const importDiagnostics: DiagnosticRecord[] = [];
	const columns: ColumnDescriptor[] = orderedPaths.map((colPath, ordinal) => {
		const columnId = `c${ordinal + 1}`;
		const displayLabel = colPath.trim() ? colPath : `Column ${ordinal + 1}`;
		if (!colPath.trim()) {
			importDiagnostics.push({
				id: `imp-sch01-${columnId}`,
				family: "SCH01",
				reason: "empty_header",
				ruleVersion: 1,
				status: "VIOLATION",
				severity: "warning",
				scope: `column:${columnId}`,
				columnId,
				count: 1,
				messageKey: "diag.sch01.empty", // gitleaks:allow (translation key)
				safeArgs: { columnId, displayLabel },
				suggestedOp: "rename_column",
			});
		}
		const sampleCells = rows
			.slice(0, 200)
			.map((r) => r.cells[columnId] ?? { tag: "missing" as const });
		const inferred = inferColumnRoleAndType(colPath, sampleCells);
		return {
			columnId,
			ordinal,
			sourceLabel: colPath,
			displayLabel,
			inferredType: inferred.inferredType,
			inferredRole: inferred.inferredRole,
			hasLeadingZeroEvidence: inferred.hasLeadingZeroEvidence,
		};
	});

	const settingsDigest = canonicalDigestHex(
		canonicalJsonStringify({
			format: "json",
			tablePath: options.tablePath ?? "",
			allowNestedArrayAsJsonText: Boolean(options.allowNestedArrayAsJsonText),
		}),
	);
	const revision = canonicalDigestHex(
		`${canonicalDigestHex(bytes)}:${settingsDigest}`,
	);

	return {
		kind: "ok",
		snapshot: {
			descriptor: {
				workspaceKey: {
					generation: workspace.generation,
					epoch: workspace.epoch,
					revision,
				},
				format: "json",
				parserSettingsDigest: settingsDigest,
				fileByteLength: bytes.byteLength,
				columns,
				rowCount: rows.length,
				inferredContext: inferTableContext(columns),
			},
			rows,
			formulas: [],
			importDiagnostics,
		},
	};
}
