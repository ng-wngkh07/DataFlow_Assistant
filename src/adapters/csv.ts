import {
	BUDGET_LIMITS,
	type CanonicalCell,
	type CanonicalRow,
	type CellTag,
	type ColumnDescriptor,
	type ColumnRole,
	canonicalDigestHex,
	canonicalJsonStringify,
	createFault,
	type DiagnosticRecord,
	type Fault,
	type SnapshotTable,
} from "../domain/index.ts";
import { binaryInputFault } from "./binary-input.ts";

export interface CsvImportOptions {
	delimiter?: "," | ";" | "\t";
	hasHeader?: boolean;
	headerRowIndex?: number;
	confirmSingleColumn?: boolean;
	maxBytes?: number;
	maxRows?: number;
	maxColumns?: number;
	maxLogicalCells?: number;
	maxCellBytes?: number;
}

export type CsvImportResult =
	| { kind: "ok"; snapshot: SnapshotTable }
	| {
			kind: "needs_input";
			fault: Fault;
			candidates: {
				delimiters: ("," | ";" | "\t")[];
				singleColumn: boolean;
				sampleLines: string[];
			};
	  }
	| { kind: "error"; fault: Fault };

interface ParsedCsvRecord {
	recordIndex: number;
	startLine: number;
	fields: string[];
}

function parseCsvRecords(
	text: string,
	delimiter: "," | ";" | "\t",
):
	| { ok: true; records: ParsedCsvRecord[] }
	| { ok: false; record: number; startLine: number; reason: string } {
	const records: ParsedCsvRecord[] = [];
	let fields: string[] = [];
	let current = "";
	let inQuotes = false;
	let fieldJustClosedQuote = false;
	let line = 1;
	let recordStartLine = 1;
	let recordIndex = 1;
	let hasContentInRecord = false;

	const pushRecord = () => {
		fields.push(current);
		records.push({ recordIndex, startLine: recordStartLine, fields });
		recordIndex += 1;
		fields = [];
		current = "";
		hasContentInRecord = false;
		fieldJustClosedQuote = false;
	};

	for (let i = 0; i < text.length; i++) {
		const ch = text[i] ?? "";

		if (inQuotes) {
			if (ch === '"') {
				const next = text[i + 1];
				if (next === '"') {
					current += '"';
					i += 1;
				} else {
					inQuotes = false;
					fieldJustClosedQuote = true;
				}
			} else {
				if (ch === "\r") {
					if (text[i + 1] === "\n") {
						current += "\r\n";
						i += 1;
					} else {
						current += "\r";
					}
					line += 1;
				} else if (ch === "\n") {
					current += "\n";
					line += 1;
				} else {
					current += ch;
				}
			}
			continue;
		}

		if (fieldJustClosedQuote) {
			if (ch === delimiter) {
				fields.push(current);
				current = "";
				fieldJustClosedQuote = false;
				hasContentInRecord = true;
				continue;
			}
			if (ch === "\r" || ch === "\n") {
				if (ch === "\r" && text[i + 1] === "\n") i += 1;
				pushRecord();
				line += 1;
				recordStartLine = line;
				continue;
			}
			return {
				ok: false,
				record: recordIndex,
				startLine: recordStartLine,
				reason: "unexpected_char_after_closing_quote",
			};
		}

		if (ch === '"' && current.length === 0) {
			inQuotes = true;
			hasContentInRecord = true;
			continue;
		}

		if (ch === delimiter) {
			fields.push(current);
			current = "";
			hasContentInRecord = true;
			continue;
		}

		if (ch === "\r" || ch === "\n") {
			if (ch === "\r" && text[i + 1] === "\n") i += 1;
			if (hasContentInRecord || current.length > 0 || fields.length > 0) {
				pushRecord();
			}
			line += 1;
			recordStartLine = line;
			continue;
		}

		current += ch;
		hasContentInRecord = true;
	}

	if (inQuotes) {
		return {
			ok: false,
			record: recordIndex,
			startLine: recordStartLine,
			reason: "unclosed_quote",
		};
	}

	if (hasContentInRecord || current.length > 0 || fields.length > 0) {
		pushRecord();
	}

	return { ok: true, records };
}

function sliceSampleForDelimiter(
	text: string,
	delimiter: "," | ";" | "\t",
	initialLimit = 65536,
	maxLimit = 131072,
): string {
	const scanLimit = Math.min(text.length, maxLimit);
	let inQuotes = false;
	let fieldJustClosedQuote = false;
	let currentLen = 0;
	let lastUnquotedRecordEnd = 0;

	for (let i = 0; i < scanLimit; i++) {
		const ch = text[i] ?? "";

		if (inQuotes) {
			if (ch === '"') {
				if (text[i + 1] === '"') {
					i += 1;
				} else {
					inQuotes = false;
					fieldJustClosedQuote = true;
				}
			} else {
				currentLen += 1;
			}
			continue;
		}

		if (fieldJustClosedQuote) {
			if (ch === delimiter) {
				fieldJustClosedQuote = false;
				currentLen = 0;
				continue;
			}
			if (ch === "\r" || ch === "\n") {
				if (ch === "\r" && text[i + 1] === "\n") i += 1;
				fieldJustClosedQuote = false;
				currentLen = 0;
				lastUnquotedRecordEnd = i + 1;
				if (i + 1 >= initialLimit) {
					return text.slice(0, i + 1);
				}
				continue;
			}
			fieldJustClosedQuote = false;
			currentLen += 1;
			continue;
		}

		if (ch === '"' && currentLen === 0) {
			inQuotes = true;
			continue;
		}

		if (ch === delimiter) {
			currentLen = 0;
			continue;
		}

		if (ch === "\r" || ch === "\n") {
			if (ch === "\r" && text[i + 1] === "\n") i += 1;
			currentLen = 0;
			lastUnquotedRecordEnd = i + 1;
			if (i + 1 >= initialLimit) {
				return text.slice(0, i + 1);
			}
			continue;
		}

		currentLen += 1;
	}

	if (inQuotes) {
		return lastUnquotedRecordEnd > 0
			? text.slice(0, lastUnquotedRecordEnd)
			: text.slice(0, scanLimit);
	}

	if (scanLimit === text.length) {
		return text;
	}

	return lastUnquotedRecordEnd > 0
		? text.slice(0, lastUnquotedRecordEnd)
		: text.slice(0, initialLimit);
}

function detectDelimiter(text: string): {
	delimiter: "," | ";" | "\t" | null;
	candidates: ("," | ";" | "\t")[];
	singleColumn: boolean;
} {
	const delimiters: ("," | ";" | "\t")[] = [",", ";", "\t"];
	const scored: {
		d: "," | ";" | "\t";
		width: number;
		matchRatio: number;
	}[] = [];

	for (const d of delimiters) {
		// Sample up to 64 KiB (extending up to 128 KiB to close an in-flight quoted field/record)
		const sampleText = sliceSampleForDelimiter(text, d);
		const parsed = parseCsvRecords(sampleText, d);
		if (!parsed.ok || parsed.records.length === 0) continue;
		const sampleRecs = parsed.records.slice(0, 25);
		const firstWidth = sampleRecs[0]?.fields.length ?? 0;
		if (firstWidth <= 1) continue;
		const matchingCount = sampleRecs.filter(
			(r) => r.fields.length === firstWidth,
		).length;
		const matchRatio = matchingCount / sampleRecs.length;
		if (matchRatio >= 0.5) {
			scored.push({ d, width: firstWidth, matchRatio });
		}
	}

	if (scored.length === 0) {
		return { delimiter: null, candidates: delimiters, singleColumn: true };
	}

	scored.sort((a, b) => {
		if (b.matchRatio !== a.matchRatio) return b.matchRatio - a.matchRatio;
		return b.width - a.width;
	});
	const best = scored[0];
	if (!best) {
		return { delimiter: null, candidates: delimiters, singleColumn: true };
	}
	const tied = scored.filter(
		(s) => s.width === best.width && s.matchRatio === best.matchRatio,
	);
	if (tied.length > 1) {
		return {
			delimiter: null,
			candidates: tied.map((t) => t.d),
			singleColumn: false,
		};
	}

	return { delimiter: best.d, candidates: [best.d], singleColumn: false };
}

const LEADING_ZERO_ID_RE = /^0\d+$/;
const INTEGER_LITERAL_RE = /^-?(?:0|[1-9]\d*)$/;
const DECIMAL_LITERAL_RE = /^-?(?:0|[1-9]\d*)\.\d+$/;
const SCIENTIFIC_LITERAL_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?[eE][+-]?\d+$/;
const CANDIDATE_MISSING_TOKEN_RE = /^(?:n\/a|#n\/a|na|null|none|nan|-|--)$/i;

function isFiniteScientificNumber(raw: string): boolean {
	return SCIENTIFIC_LITERAL_RE.test(raw) && Number.isFinite(Number(raw));
}

export function inferColumnRoleAndType(
	sourceLabel: string,
	sampleCells: readonly CanonicalCell[],
): {
	inferredType: CellTag;
	inferredRole: ColumnRole;
	hasLeadingZeroEvidence: boolean;
} {
	const lowerLabel = sourceLabel.trim().toLowerCase();
	let leadingZeroCount = 0;
	let integerCount = 0;
	let decimalCount = 0;
	let boolCount = 0;
	let dateLikeCount = 0;
	let nonEmptyCount = 0;

	for (const cell of sampleCells) {
		if (cell.tag === "missing" || cell.tag === "null" || cell.tag === "blank")
			continue;
		if (cell.tag === "text") {
			const v = cell.value.trim();
			// Candidate missing tokens ("N/A", "NULL", "None", "NaN", "-") stay text for SCH04
			// while being excluded from the numeric inference denominator.
			if (CANDIDATE_MISSING_TOKEN_RE.test(v)) continue;
			nonEmptyCount += 1;
			if (LEADING_ZERO_ID_RE.test(v)) {
				leadingZeroCount += 1;
			} else if (INTEGER_LITERAL_RE.test(v)) {
				integerCount += 1;
			} else if (DECIMAL_LITERAL_RE.test(v) || isFiniteScientificNumber(v)) {
				decimalCount += 1;
			} else if (/^(true|false)$/i.test(v)) {
				boolCount += 1;
			} else if (
				/^\d{4}-\d{2}-\d{2}$/.test(v) ||
				/^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(v)
			) {
				dateLikeCount += 1;
			}
			continue;
		}
		nonEmptyCount += 1;
		if (cell.tag === "integer") {
			integerCount += 1;
			continue;
		}
		if (cell.tag === "decimal") {
			decimalCount += 1;
			continue;
		}
		if (cell.tag === "boolean") {
			boolCount += 1;
			continue;
		}
		if (cell.tag === "date" || cell.tag === "timestamp") {
			dateLikeCount += 1;
		}
	}

	const hasLeadingZeroEvidence = leadingZeroCount > 0;

	if (hasLeadingZeroEvidence) {
		return {
			inferredType: "text",
			inferredRole: "id",
			hasLeadingZeroEvidence: true,
		};
	}

	let inferredType: CellTag = "text";
	if (nonEmptyCount > 0) {
		if (integerCount === nonEmptyCount) inferredType = "integer";
		else if (integerCount + decimalCount === nonEmptyCount)
			inferredType = "decimal";
		else if (boolCount === nonEmptyCount) inferredType = "boolean";
		else if (dateLikeCount / nonEmptyCount >= 0.6) inferredType = "date";
		else if (
			nonEmptyCount >= 20 &&
			(integerCount + decimalCount) / nonEmptyCount >= 0.9
		) {
			inferredType = decimalCount > 0 ? "decimal" : "integer";
		}
	}

	let inferredRole: ColumnRole = "text";
	if (
		/(^|_|\s)(id|code|sku|mã|ma_|order_id|customer_id|sdt|phone)/i.test(
			lowerLabel,
		)
	) {
		inferredRole = "id";
	} else if (
		/(date|ngay|ngày|dob|created|time)/i.test(lowerLabel) &&
		inferredType === "date"
	) {
		inferredRole = "date";
	} else if (
		/(price|amount|total|revenue|cost|tien|tiền|giá|gia|vnd|usd|salary)/i.test(
			lowerLabel,
		)
	) {
		inferredRole =
			inferredType === "integer" || inferredType === "decimal"
				? "currency"
				: "text";
	} else if (inferredType === "integer" || inferredType === "decimal") {
		inferredRole = "metric";
	} else if (inferredType === "date") {
		inferredRole = "date";
	} else if (inferredType === "boolean") {
		inferredRole = "boolean";
	} else if (
		/(status|region|category|channel|loại|loai|khu vực|nhóm|trạng thái)/i.test(
			lowerLabel,
		)
	) {
		inferredRole = "category";
	}

	return { inferredType, inferredRole, hasLeadingZeroEvidence };
}

export function inferTableContext(
	columns: readonly ColumnDescriptor[],
): "sales" | "crm" | "marketing" | "finance" | "inventory" | "generic" {
	const joined = columns.map((c) => c.sourceLabel.toLowerCase()).join(" ");
	if (
		/(order|đơn|qty|quantity|số lượng|unit_price|đơn giá|revenue|doanh thu)/i.test(
			joined,
		)
	) {
		return "sales";
	}
	if (/(email|phone|sđt|customer|khách hàng|dob|ngày sinh)/i.test(joined)) {
		return "crm";
	}
	if (
		/(campaign|chiến dịch|impression|click|ctr|cpc|cpa|channel)/i.test(joined)
	) {
		return "marketing";
	}
	if (
		/(account|hạch toán|debit|credit|expense|chi phí|thu|chi|voucher)/i.test(
			joined,
		)
	) {
		return "finance";
	}
	if (/(sku|warehouse|kho|stock|tồn|batch|lô)/i.test(joined)) {
		return "inventory";
	}
	return "generic";
}

function classifyCsvCell(raw: string): CanonicalCell {
	if (raw.length === 0) {
		return { tag: "blank", lexeme: "" };
	}
	if (/^\s+$/.test(raw)) {
		return { tag: "blank", lexeme: raw };
	}
	// Preserve leading-zero strings strictly as text (TXT05 / DQ07)
	if (LEADING_ZERO_ID_RE.test(raw)) {
		return { tag: "text", value: raw, lexeme: raw };
	}
	// Preserve exact integer lexeme (including > MAX_SAFE_INTEGER)
	if (INTEGER_LITERAL_RE.test(raw)) {
		return { tag: "integer", value: raw, lexeme: raw };
	}
	if (DECIMAL_LITERAL_RE.test(raw) || isFiniteScientificNumber(raw)) {
		return { tag: "decimal", value: raw, lexeme: raw };
	}
	return { tag: "text", value: raw, lexeme: raw };
}

/**
 * 4-gate CSV importer per docs/algorithms/input-and-profiling.md.
 */
export function suggestedHeader(
	rows: readonly (readonly string[])[],
): number | undefined {
	if (!rows.length) return;
	for (let i = 0; i < rows.length - 1; i++) {
		const fields = rows[i] ?? [];
		if (fields.filter((s) => s.trim()).length <= 1) continue;
		if (
			i > 0 &&
			fields.every((s) => s.trim() && /\p{L}/u.test(s)) &&
			rows[i + 1]?.length === fields.length
		)
			return i;
		return;
	}
}

export function importCsvBytes(
	bytes: Uint8Array,
	options: CsvImportOptions = {},
	workspace: { generation: number; epoch: number } = {
		generation: 1,
		epoch: 1,
	},
): CsvImportResult {
	const maxBytes = options.maxBytes ?? BUDGET_LIMITS.maxCsvBytes;
	const maxRows = options.maxRows ?? BUDGET_LIMITS.maxRows;
	const maxColumns = options.maxColumns ?? BUDGET_LIMITS.maxColumns;
	const maxLogicalCells =
		options.maxLogicalCells ?? BUDGET_LIMITS.maxLogicalCells;
	const maxCellBytes = options.maxCellBytes ?? BUDGET_LIMITS.maxCellBytes;

	// Gate 1: size & strict UTF-8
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
				reason: "csv_file_exceeds_byte_budget",
				phase: "IMPORT",
				safeArgs: {
					bytes: bytes.byteLength,
					limit: maxBytes,
					actualMiB: Number((bytes.byteLength / (1024 * 1024)).toFixed(2)),
					limitMiB: Math.round(maxBytes / (1024 * 1024)),
				},
			}),
		};
	}

	const binaryFault = binaryInputFault(bytes);
	if (binaryFault) return { kind: "error", fault: binaryFault };

	// Reject UTF-16 BOM explicitly (IMP02)
	if (
		(bytes.byteLength >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) ||
		(bytes.byteLength >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff)
	) {
		return {
			kind: "error",
			fault: createFault({
				code: "INPUT_MALFORMED",
				family: "IMP02",
				reason: "utf16_encoding_not_supported",
				phase: "IMPORT",
			}),
		};
	}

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

	if (text.trim().length === 0) {
		return {
			kind: "error",
			fault: createFault({
				code: "EMPTY_TABLE",
				family: "IMP03",
				reason: "all_whitespace_file",
				phase: "IMPORT",
			}),
		};
	}

	// Gate 2 & 3: delimiter detection & RFC-4180 parsing
	let delimiter = options.delimiter;
	if (!delimiter) {
		const detected = detectDelimiter(text);
		if (detected.singleColumn) {
			if (!options.confirmSingleColumn) {
				return {
					kind: "needs_input",
					fault: createFault({
						code: "AMBIGUOUS_LAYOUT",
						family: "IMP05",
						reason: "single_column_confirmation_required",
						phase: "IMPORT",
						retryKind: "after_input",
					}),
					candidates: {
						delimiters: [",", ";", "\t"],
						singleColumn: true,
						sampleLines: text.split(/\r?\n/).slice(0, 5),
					},
				};
			}
			delimiter = ",";
		} else if (!detected.delimiter) {
			return {
				kind: "needs_input",
				fault: createFault({
					code: "AMBIGUOUS_LAYOUT",
					family: "IMP05",
					reason: "ambiguous_delimiter",
					phase: "IMPORT",
					retryKind: "after_input",
				}),
				candidates: {
					delimiters: detected.candidates,
					singleColumn: false,
					sampleLines: text.split(/\r?\n/).slice(0, 5),
				},
			};
		} else {
			delimiter = detected.delimiter;
		}
	}

	const parsed = parseCsvRecords(text, delimiter);
	if (!parsed.ok) {
		return {
			kind: "error",
			fault: createFault({
				code: "INPUT_MALFORMED",
				family: "IMP06",
				reason: parsed.reason,
				phase: "IMPORT",
				locator: {
					kind: "csv",
					record: parsed.record,
					startLine: parsed.startLine,
				},
			}),
		};
	}

	const headerIdx = options.headerRowIndex ?? 0;
	const hasHeader = options.hasHeader ?? true;
	const effectiveRecords = parsed.records.slice(headerIdx);

	if (effectiveRecords.length === 0) {
		return {
			kind: "error",
			fault: createFault({
				code: "EMPTY_TABLE",
				family: "IMP03",
				reason: "no_records_after_header_offset",
				phase: "IMPORT",
			}),
		};
	}

	const headerRec = effectiveRecords[0];
	if (!headerRec) {
		return {
			kind: "error",
			fault: createFault({
				code: "EMPTY_TABLE",
				family: "IMP03",
				reason: "missing_header_record",
				phase: "IMPORT",
			}),
		};
	}

	if (
		options.headerRowIndex === undefined &&
		options.hasHeader === undefined &&
		suggestedHeader(effectiveRecords.slice(0, 14).map((r) => r.fields)) !==
			undefined
	) {
		return {
			kind: "needs_input",
			fault: createFault({
				code: "AMBIGUOUS_LAYOUT",
				family: "IMP07",
				reason: "possible_title_before_header",
				phase: "IMPORT",
				retryKind: "after_input",
			}),
			candidates: {
				delimiters: [delimiter],
				singleColumn: false,
				sampleLines: text.split(/\r?\n/).slice(0, 5),
			},
		};
	}
	const expectedWidth = headerRec.fields.length;
	if (expectedWidth > maxColumns) {
		return {
			kind: "error",
			fault: createFault({
				code: "RESOURCE_LIMIT",
				family: "IMP04",
				reason: "column_limit_exceeded",
				phase: "IMPORT",
				safeArgs: { columns: expectedWidth, limit: maxColumns },
			}),
		};
	}

	const dataRecords = hasHeader ? effectiveRecords.slice(1) : effectiveRecords;
	if (dataRecords.length === 0) {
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

	if (dataRecords.length > maxRows) {
		return {
			kind: "error",
			fault: createFault({
				code: "RESOURCE_LIMIT",
				family: "IMP04",
				reason: "row_limit_exceeded",
				phase: "IMPORT",
				safeArgs: { rows: dataRecords.length, limit: maxRows },
			}),
		};
	}

	if (dataRecords.length * expectedWidth > maxLogicalCells) {
		return {
			kind: "error",
			fault: createFault({
				code: "RESOURCE_LIMIT",
				family: "IMP04",
				reason: "logical_cell_limit_exceeded",
				phase: "IMPORT",
				safeArgs: {
					cells: dataRecords.length * expectedWidth,
					limit: maxLogicalCells,
				},
			}),
		};
	}

	// Validate consistent field width and per-cell byte budget
	const encoder = new TextEncoder();
	const rows: CanonicalRow[] = [];
	let hasAnyNonBlankData = false;

	for (let i = 0; i < dataRecords.length; i++) {
		const rec = dataRecords[i];
		if (!rec) continue;
		if (rec.fields.length !== expectedWidth) {
			return {
				kind: "error",
				fault: createFault({
					code: "INPUT_MALFORMED",
					family: "IMP06",
					reason: "inconsistent_field_count",
					phase: "IMPORT",
					locator: {
						kind: "csv",
						record: rec.recordIndex,
						startLine: rec.startLine,
					},
					safeArgs: { expected: expectedWidth, actual: rec.fields.length },
				}),
			};
		}

		const cells: Record<string, CanonicalCell> = {};
		for (let colIdx = 0; colIdx < expectedWidth; colIdx++) {
			const raw = rec.fields[colIdx] ?? "";
			if (encoder.encode(raw).byteLength > maxCellBytes) {
				return {
					kind: "error",
					fault: createFault({
						code: "RESOURCE_LIMIT",
						family: "IMP04",
						reason: "cell_byte_limit_exceeded",
						phase: "IMPORT",
						locator: {
							kind: "csv",
							record: rec.recordIndex,
							startLine: rec.startLine,
							field: colIdx + 1,
						},
						safeArgs: { limit: maxCellBytes },
					}),
				};
			}
			const cell = classifyCsvCell(raw);
			if (cell.tag !== "blank") hasAnyNonBlankData = true;
			cells[`c${colIdx + 1}`] = cell;
		}

		rows.push({
			rid: i + 1,
			locator: {
				kind: "csv",
				record: rec.recordIndex,
				startLine: rec.startLine,
			},
			cells,
		});
	}

	if (!hasAnyNonBlankData) {
		return {
			kind: "error",
			fault: createFault({
				code: "EMPTY_TABLE",
				family: "IMP03",
				reason: "all_cells_blank",
				phase: "IMPORT",
			}),
		};
	}

	// Gate 4: Build column descriptors + SCH01 diagnostics for empty/duplicate headers
	const importDiagnostics: DiagnosticRecord[] = [];
	const labelCounts = new Map<string, number>();
	const rawHeaders = hasHeader
		? headerRec.fields
		: Array.from({ length: expectedWidth }, (_, idx) => `Column ${idx + 1}`);

	const columns: ColumnDescriptor[] = [];
	for (let colIdx = 0; colIdx < expectedWidth; colIdx++) {
		const columnId = `c${colIdx + 1}`;
		const sourceLabel = (rawHeaders[colIdx] ?? "").trim();
		const baseLabel =
			sourceLabel.length > 0 ? sourceLabel : `Column ${colIdx + 1}`;
		const seen = labelCounts.get(baseLabel) ?? 0;
		labelCounts.set(baseLabel, seen + 1);
		const displayLabel = seen === 0 ? baseLabel : `${baseLabel} (${seen + 1})`;

		if (sourceLabel.length === 0 || seen > 0) {
			importDiagnostics.push({
				id: `imp-sch01-${columnId}`,
				family: "SCH01",
				reason: sourceLabel.length === 0 ? "empty_header" : "duplicate_header",
				ruleVersion: 1,
				status: "VIOLATION",
				severity: "warning",
				scope: `column:${columnId}`,
				columnId,
				count: 1,
				messageKey:
					sourceLabel.length === 0
						? "diag.sch01.empty"
						: "diag.sch01.duplicate",
				safeArgs: { columnId, displayLabel },
				suggestedOp: "rename_column",
			});
		}

		const sampleCells: CanonicalCell[] = [];
		if (rows.length <= 1000) {
			for (const r of rows) {
				sampleCells.push(r.cells[columnId] ?? { tag: "missing" as const });
			}
		} else {
			for (let rIdx = 0; rIdx < 200; rIdx++) {
				sampleCells.push(
					rows[rIdx]?.cells[columnId] ?? { tag: "missing" as const },
				);
			}
			const stride = Math.max(1, Math.floor((rows.length - 200) / 800));
			for (
				let rIdx = 200;
				rIdx < rows.length && sampleCells.length < 1000;
				rIdx += stride
			) {
				sampleCells.push(
					rows[rIdx]?.cells[columnId] ?? { tag: "missing" as const },
				);
			}
		}
		const inferred = inferColumnRoleAndType(sourceLabel, sampleCells);

		let hasLeadingZeroEvidence = inferred.hasLeadingZeroEvidence;
		let inferredType = inferred.inferredType;
		let inferredRole = inferred.inferredRole;

		// Scan beyond row 200 for leading-zero ID evidence (e.g. "01037" after row 200)
		if (!hasLeadingZeroEvidence && rows.length > 200) {
			for (let rIdx = 200; rIdx < rows.length; rIdx++) {
				const cell = rows[rIdx]?.cells[columnId];
				if (
					cell?.tag === "text" &&
					LEADING_ZERO_ID_RE.test(cell.value.trim())
				) {
					hasLeadingZeroEvidence = true;
					inferredType = "text";
					inferredRole = "id";
					break;
				}
			}
		}

		// If column has leading-zero evidence (e.g. 0012), normalize integer cells in this column to text
		// so ID column maintains uniform canonical text representation (DQ07 / F06)
		if (hasLeadingZeroEvidence) {
			for (const row of rows) {
				const cell = row.cells[columnId];
				if (cell && cell.tag === "integer") {
					row.cells[columnId] = {
						tag: "text",
						value: cell.value,
						lexeme: cell.lexeme ?? cell.value,
					};
				}
			}
		}

		columns.push({
			columnId,
			ordinal: colIdx,
			sourceLabel,
			displayLabel,
			inferredType,
			inferredRole,
			hasLeadingZeroEvidence,
		});
	}

	const normalizedSettings = {
		format: "csv",
		delimiter,
		hasHeader,
		headerRowIndex: headerIdx,
		confirmSingleColumn: Boolean(options.confirmSingleColumn),
	};
	const parserSettingsDigest = canonicalDigestHex(
		canonicalJsonStringify(normalizedSettings),
	);
	const revision = canonicalDigestHex(
		`${canonicalDigestHex(bytes)}:${parserSettingsDigest}`,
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
				format: "csv",
				parserSettingsDigest,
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
