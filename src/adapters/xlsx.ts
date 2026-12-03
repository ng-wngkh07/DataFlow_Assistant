import { Unzip, UnzipInflate } from "fflate";
import * as XLSX from "xlsx";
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
	type FormulaCellMetadata,
	type SnapshotTable,
} from "../domain/index.ts";
import {
	inferColumnRoleAndType,
	inferTableContext,
	suggestedHeader,
} from "./csv.ts";

export interface XlsxImportOptions {
	sheetName?: string;
	headerRowIndex?: number;
	hasHeader?: boolean;
	maxCompressedBytes?: number;
	maxDecompressedBytes?: number;
	maxEntries?: number;
	maxRows?: number;
	maxColumns?: number;
	maxLogicalCells?: number;
}

export type XlsxImportResult =
	| { kind: "ok"; snapshot: SnapshotTable }
	| {
			kind: "needs_input";
			fault: Fault;
			availableSheets?: string[];
			headerChoice?: { sheetName: string; index: number };
	  }
	| { kind: "error"; fault: Fault };

export interface OoxmlAuditResult {
	ok: true;
	entryCount: number;
	decompressedBytes: number;
}

/**
 * Pre-parser OOXML Zip-Bomb & Path Traversal Gate using fflate streaming decompression.
 * Counts ACTUAL decompressed bytes chunk-by-chunk and stops immediately when budget is exceeded,
 * BEFORE passing any bytes into SheetJS (DF-R02, T03, F02).
 */
export function validateOoxmlContainer(
	bytes: Uint8Array,
	limits?: {
		maxCompressedBytes?: number;
		maxDecompressedBytes?: number;
		maxEntries?: number;
	},
): OoxmlAuditResult | { ok: false; fault: Fault } {
	const maxCompressed =
		limits?.maxCompressedBytes ?? BUDGET_LIMITS.maxXlsxCompressedBytes;
	const maxDecompressed =
		limits?.maxDecompressedBytes ?? BUDGET_LIMITS.maxXlsxDecompressedBytes;
	const maxEntries = limits?.maxEntries ?? BUDGET_LIMITS.maxXlsxEntries;

	if (bytes.byteLength === 0) {
		return {
			ok: false,
			fault: createFault({
				code: "EMPTY_TABLE",
				family: "IMP03",
				reason: "empty_file_zero_bytes",
				phase: "IMPORT",
			}),
		};
	}

	if (bytes.byteLength > maxCompressed) {
		return {
			ok: false,
			fault: createFault({
				code: "RESOURCE_LIMIT",
				family: "IMP04",
				reason: "xlsx_compressed_size_exceeded",
				phase: "IMPORT",
				safeArgs: { bytes: bytes.byteLength, limit: maxCompressed },
			}),
		};
	}

	// Reject legacy OLE2 (.xls) or encrypted OOXML container signature (D0 CF 11 E0)
	if (
		bytes.byteLength >= 4 &&
		bytes[0] === 0xd0 &&
		bytes[1] === 0xcf &&
		bytes[2] === 0x11 &&
		bytes[3] === 0xe0
	) {
		return {
			ok: false,
			fault: createFault({
				code: "INPUT_UNSUPPORTED",
				family: "IMP01",
				reason: "legacy_xls_or_encrypted_ole_unsupported",
				phase: "IMPORT",
			}),
		};
	}

	// Require ZIP local header magic PK\x03\x04
	if (
		bytes.byteLength < 4 ||
		bytes[0] !== 0x50 ||
		bytes[1] !== 0x4b ||
		bytes[2] !== 0x03 ||
		bytes[3] !== 0x04
	) {
		return {
			ok: false,
			fault: createFault({
				code: "INPUT_UNSUPPORTED",
				family: "IMP01",
				reason: "not_valid_zip_ooxml_signature",
				phase: "IMPORT",
			}),
		};
	}

	let entryCount = 0;
	let totalDecompressed = 0;
	let hasContentTypes = false;
	let hasWorkbook = false;
	let gateFault: Fault | null = null;

	const unzipper = new Unzip((file) => {
		if (gateFault) return;
		entryCount += 1;
		if (entryCount > maxEntries) {
			gateFault = createFault({
				code: "RESOURCE_LIMIT",
				family: "IMP04",
				reason: "ooxml_entry_limit_exceeded",
				phase: "IMPORT",
				safeArgs: { entries: entryCount, limit: maxEntries },
			});
			return;
		}

		const name = file.name;
		if (
			name.includes("..") ||
			name.startsWith("/") ||
			name.startsWith("\\") ||
			name.includes("\0")
		) {
			gateFault = createFault({
				code: "INPUT_MALFORMED",
				family: "IMP08",
				reason: "ooxml_path_traversal_detected",
				phase: "IMPORT",
			});
			return;
		}

		if (name === "[Content_Types].xml") hasContentTypes = true;
		if (name === "xl/workbook.xml") hasWorkbook = true;

		file.ondata = (err, chunk) => {
			if (gateFault) return;
			if (err) {
				gateFault = createFault({
					code: "INPUT_MALFORMED",
					family: "IMP08",
					reason: "ooxml_corrupted_zip_stream",
					phase: "IMPORT",
				});
				return;
			}
			totalDecompressed += chunk.byteLength;
			if (totalDecompressed > maxDecompressed) {
				gateFault = createFault({
					code: "RESOURCE_LIMIT",
					family: "IMP04",
					reason: "ooxml_decompressed_size_exceeded",
					phase: "IMPORT",
					safeArgs: { bytes: totalDecompressed, limit: maxDecompressed },
				});
			}
		};

		file.start();
	});

	unzipper.register(UnzipInflate);

	try {
		unzipper.push(bytes, true);
	} catch {
		if (!gateFault) {
			return {
				ok: false,
				fault: createFault({
					code: "INPUT_MALFORMED",
					family: "IMP08",
					reason: "ooxml_unzip_failed",
					phase: "IMPORT",
				}),
			};
		}
	}

	if (gateFault) {
		return { ok: false, fault: gateFault };
	}

	if (!hasContentTypes || !hasWorkbook) {
		return {
			ok: false,
			fault: createFault({
				code: "INPUT_MALFORMED",
				family: "IMP08",
				reason: "not_an_ooxml_workbook",
				phase: "IMPORT",
			}),
		};
	}

	return {
		ok: true,
		entryCount,
		decompressedBytes: totalDecompressed,
	};
}

function sheetCellToCanonical(
	cell: XLSX.CellObject | undefined,
): CanonicalCell {
	if (!cell) return { tag: "missing" };
	if (cell.t === "e") {
		return { tag: "error", code: String(cell.w ?? cell.v ?? "#ERROR!") };
	}
	if (cell.t === "b") {
		return { tag: "boolean", value: Boolean(cell.v), lexeme: String(cell.v) };
	}
	if (cell.t === "n") {
		const rawFmt = typeof cell.z === "string" ? cell.z : "";
		const formatted = typeof cell.w === "string" ? cell.w : "";
		// Recover leading-zero text when explicit zero-mask format exists (e.g. "0000" -> "0012")
		if (/^0+$/.test(rawFmt) && /^0\d+$/.test(formatted)) {
			return { tag: "text", value: formatted, lexeme: formatted };
		}
		const num = Number(cell.v);
		if (!Number.isFinite(num)) return { tag: "error", code: "#NUM!" };
		const strVal = String(num);
		if (Number.isInteger(num)) {
			return { tag: "integer", value: strVal, lexeme: formatted || strVal };
		}
		return { tag: "decimal", value: strVal, lexeme: formatted || strVal };
	}
	if (cell.t === "s") {
		const s = String(cell.v ?? "");
		if (s.length === 0 || /^\s+$/.test(s)) return { tag: "blank", lexeme: s };
		return { tag: "text", value: s, lexeme: s };
	}
	return { tag: "missing" };
}

function isSheetPopulated(sheet: XLSX.WorkSheet): boolean {
	const ref = sheet["!ref"];
	if (!ref) return false;
	const range = XLSX.utils.decode_range(ref);
	for (let r = range.s.r; r <= range.e.r; r++) {
		for (let c = range.s.c; c <= range.e.c; c++) {
			const addr = XLSX.utils.encode_cell({ r, c });
			const cell = sheet[addr] as XLSX.CellObject | undefined;
			if (!cell) continue;
			if (
				cell.f ||
				(cell.v !== undefined &&
					cell.v !== null &&
					String(cell.v).trim().length > 0)
			) {
				return true;
			}
		}
	}
	return false;
}

/**
 * 4-gate XLSX importer per docs/algorithms/input-and-profiling.md (T03, DQ02, F02).
 */
export function importXlsxBytes(
	bytes: Uint8Array,
	options: XlsxImportOptions = {},
	workspace: { generation: number; epoch: number } = {
		generation: 1,
		epoch: 1,
	},
): XlsxImportResult {
	// Gate 1: Strict pre-parser OOXML Zip-Bomb & path traversal check
	const ooxml = validateOoxmlContainer(bytes, {
		maxCompressedBytes: options.maxCompressedBytes,
		maxDecompressedBytes: options.maxDecompressedBytes,
		maxEntries: options.maxEntries,
	});
	if (!ooxml.ok) return { kind: "error", fault: ooxml.fault };

	let workbook: XLSX.WorkBook;
	try {
		workbook = XLSX.read(bytes, {
			type: "array",
			cellFormula: true,
			cellNF: true,
			cellDates: false,
			raw: true,
		});
	} catch {
		return {
			kind: "error",
			fault: createFault({
				code: "INPUT_MALFORMED",
				family: "IMP08",
				reason: "xlsx_workbook_parse_failed",
				phase: "IMPORT",
			}),
		};
	}

	// Gate 2: Filter visible sheets with actual data (exclude hidden/veryHidden & empty sheets, DQ02)
	const sheetMeta = workbook.Workbook?.Sheets ?? [];
	const visiblePopulatedSheets: string[] = [];

	for (let i = 0; i < workbook.SheetNames.length; i++) {
		const name = workbook.SheetNames[i];
		if (!name) continue;
		const hiddenState = sheetMeta[i]?.Hidden ?? 0;
		if (hiddenState !== 0) continue; // Hidden (1) or VeryHidden (2) excluded per IMP09 / DQ02
		const ws = workbook.Sheets[name];
		if (ws && isSheetPopulated(ws)) {
			visiblePopulatedSheets.push(name);
		}
	}

	if (visiblePopulatedSheets.length === 0) {
		return {
			kind: "error",
			fault: createFault({
				code: "EMPTY_TABLE",
				family: "IMP09",
				reason: "no_visible_populated_sheets",
				phase: "IMPORT",
			}),
		};
	}

	let selectedSheetName = options.sheetName;
	if (!selectedSheetName) {
		if (visiblePopulatedSheets.length > 1) {
			return {
				kind: "needs_input",
				fault: createFault({
					code: "AMBIGUOUS_LAYOUT",
					family: "IMP09",
					reason: "multiple_visible_sheets_available",
					phase: "IMPORT",
					retryKind: "after_input",
				}),
				availableSheets: visiblePopulatedSheets,
			};
		}
		selectedSheetName = visiblePopulatedSheets[0];
	} else if (!visiblePopulatedSheets.includes(selectedSheetName)) {
		return {
			kind: "error",
			fault: createFault({
				code: "EMPTY_TABLE",
				family: "IMP09",
				reason: "selected_sheet_missing_hidden_or_empty",
				phase: "IMPORT",
				safeArgs: { sheetName: selectedSheetName },
			}),
		};
	}

	if (!selectedSheetName) {
		return {
			kind: "error",
			fault: createFault({
				code: "EMPTY_TABLE",
				family: "IMP09",
				reason: "no_sheet_selected",
				phase: "IMPORT",
			}),
		};
	}

	const sheet = workbook.Sheets[selectedSheetName];
	if (!sheet?.["!ref"]) {
		return {
			kind: "error",
			fault: createFault({
				code: "EMPTY_TABLE",
				family: "IMP09",
				reason: "sheet_missing_ref",
				phase: "IMPORT",
			}),
		};
	}

	const range = XLSX.utils.decode_range(sheet["!ref"]);
	const totalCols = range.e.c - range.s.c + 1;
	const hasHeader = options.hasHeader ?? true;
	const headerRow = options.headerRowIndex ?? range.s.r;
	const dataStartRow = hasHeader ? headerRow + 1 : headerRow;
	const totalDataRows = range.e.r - dataStartRow + 1;

	const maxRows = options.maxRows ?? BUDGET_LIMITS.maxRows;
	const maxColumns = options.maxColumns ?? BUDGET_LIMITS.maxColumns;
	const maxLogicalCells =
		options.maxLogicalCells ?? BUDGET_LIMITS.maxLogicalCells;

	if (totalCols > maxColumns) {
		return {
			kind: "error",
			fault: createFault({
				code: "RESOURCE_LIMIT",
				family: "IMP04",
				reason: "column_limit_exceeded",
				phase: "IMPORT",
				safeArgs: { columns: totalCols, limit: maxColumns },
			}),
		};
	}
	if (totalDataRows <= 0) {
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
	if (totalDataRows > maxRows || totalDataRows * totalCols > maxLogicalCells) {
		return {
			kind: "error",
			fault: createFault({
				code: "RESOURCE_LIMIT",
				family: "IMP04",
				reason: "row_or_cell_limit_exceeded",
				phase: "IMPORT",
				safeArgs: { rows: totalDataRows, columns: totalCols },
			}),
		};
	}

	if (
		options.headerRowIndex === undefined &&
		options.hasHeader === undefined &&
		totalCols > 1
	) {
		const sample = Array.from(
			{ length: Math.min(14, range.e.r - range.s.r + 1) },
			(_, r) =>
				Array.from({ length: totalCols }, (_, c) =>
					String(
						sheet[
							XLSX.utils.encode_cell({ r: r + range.s.r, c: c + range.s.c })
						]?.v ?? "",
					),
				),
		);
		const suggested = suggestedHeader(sample);
		if (suggested !== undefined)
			return {
				kind: "needs_input",
				fault: createFault({
					code: "AMBIGUOUS_LAYOUT",
					family: "IMP07",
					reason: "possible_title_before_header",
					phase: "IMPORT",
					retryKind: "after_input",
				}),
				headerChoice: {
					sheetName: selectedSheetName,
					index: range.s.r + suggested,
				},
			};
	}
	const importDiagnostics: DiagnosticRecord[] = [];
	const mergedRanges: string[] = [];
	const nonAnchorMergedAddrs = new Set<string>();

	// Gate 3: Handle merged cells — keep value strictly at top-left anchor, emit IMP10 (DQ02)
	const merges = sheet["!merges"] ?? [];
	for (const m of merges) {
		const rangeStr = XLSX.utils.encode_range(m);
		mergedRanges.push(rangeStr);
		importDiagnostics.push({
			id: `imp-imp10-${rangeStr}`,
			family: "IMP10",
			reason: "merged_cells_anchor_preserved",
			ruleVersion: 1,
			status: "VIOLATION",
			severity: "warning",
			scope: `range:${rangeStr}`,
			locator: {
				kind: "xlsx",
				sheetId: selectedSheetName,
				address: XLSX.utils.encode_cell(m.s),
			},
			count: (m.e.r - m.s.r + 1) * (m.e.c - m.s.c + 1),
			messageKey: "diag.imp10.merged",
			safeArgs: { range: rangeStr },
		});
		for (let r = m.s.r; r <= m.e.r; r++) {
			for (let c = m.s.c; c <= m.e.c; c++) {
				if (r === m.s.r && c === m.s.c) continue;
				nonAnchorMergedAddrs.add(XLSX.utils.encode_cell({ r, c }));
			}
		}
	}

	const dateSystem: "1900" | "1904" = workbook.Workbook?.WBProps?.date1904
		? "1904"
		: "1900";

	const rawHeaders: string[] = [];
	for (let c = range.s.c; c <= range.e.c; c++) {
		if (hasHeader) {
			const addr = XLSX.utils.encode_cell({ r: headerRow, c });
			const hCell = sheet[addr] as XLSX.CellObject | undefined;
			rawHeaders.push(
				hCell?.v !== undefined && hCell.v !== null
					? String(hCell.v).trim()
					: "",
			);
		} else {
			rawHeaders.push(`Column ${c - range.s.c + 1}`);
		}
	}

	const rows: CanonicalRow[] = [];
	const formulas: FormulaCellMetadata[] = [];

	for (let r = dataStartRow; r <= range.e.r; r++) {
		const cells: Record<string, CanonicalCell> = {};
		for (let c = range.s.c; c <= range.e.c; c++) {
			const colId = `c${c - range.s.c + 1}`;
			const addr = XLSX.utils.encode_cell({ r, c });
			if (nonAnchorMergedAddrs.has(addr)) {
				cells[colId] = { tag: "missing" };
				continue;
			}
			const wsCell = sheet[addr] as XLSX.CellObject | undefined;
			const canonical = sheetCellToCanonical(wsCell);
			cells[colId] = canonical;

			const serial60 =
				dateSystem === "1900" &&
				wsCell?.t === "n" &&
				wsCell.v === 60 &&
				typeof wsCell.z === "string" &&
				XLSX.SSF.is_date(wsCell.z);
			const errorCell = canonical.tag === "error" && !wsCell?.f;
			if (serial60 || errorCell) {
				const family = serial60 ? "DAT06" : "FX02";
				importDiagnostics.push({
					id: `imp-${family}-${addr}`,
					family,
					ruleVersion: 1,
					reason: serial60 ? "excel_1900_serial_60" : "workbook_cell_error",
					status: "VIOLATION",
					severity: "error",
					scope: `cell:${addr}`,
					columnId: colId,
					locator: { kind: "xlsx", sheetId: selectedSheetName, address: addr },
					count: 1,
					messageKey: serial60
						? "diag.dat06.serial60"
						: "diag.fx02.cache_error",
					safeArgs: { address: addr },
				});
			}
			if (wsCell?.f) {
				const hasCachedValue = wsCell.v !== undefined && wsCell.v !== null;
				formulas.push({
					formula: `=${wsCell.f}`,
					cachedCell: hasCachedValue ? canonical : null,
					sheetId: selectedSheetName,
					address: addr,
					dateSystem,
				});
			}
		}

		rows.push({
			rid: rows.length + 1,
			locator: {
				kind: "xlsx",
				sheetId: selectedSheetName,
				address: XLSX.utils.encode_cell({ r, c: range.s.c }),
			},
			cells,
		});
	}

	// Gate 4: Column descriptors + SCH01 duplicate/empty header check
	const labelCounts = new Map<string, number>();
	const columns: ColumnDescriptor[] = rawHeaders.map((sourceLabel, ordinal) => {
		const columnId = `c${ordinal + 1}`;
		const baseLabel =
			sourceLabel.length > 0 ? sourceLabel : `Column ${ordinal + 1}`;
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

		const sampleCells = rows
			.slice(0, 200)
			.map((r) => r.cells[columnId] ?? { tag: "missing" as const });
		const inferred = inferColumnRoleAndType(sourceLabel, sampleCells);
		return {
			columnId,
			ordinal,
			sourceLabel,
			displayLabel,
			inferredType: inferred.inferredType,
			inferredRole: inferred.inferredRole,
			hasLeadingZeroEvidence: inferred.hasLeadingZeroEvidence,
		};
	});

	const settingsDigest = canonicalDigestHex(
		canonicalJsonStringify({
			format: "xlsx",
			sheetName: selectedSheetName,
			hasHeader,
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
				format: "xlsx",
				parserSettingsDigest: settingsDigest,
				fileByteLength: bytes.byteLength,
				columns,
				rowCount: rows.length,
				sheetName: selectedSheetName,
				availableSheets: visiblePopulatedSheets,
				mergedRanges,
				dateSystem,
				inferredContext: inferTableContext(columns),
			},
			rows,
			formulas,
			importDiagnostics,
		},
	};
}
