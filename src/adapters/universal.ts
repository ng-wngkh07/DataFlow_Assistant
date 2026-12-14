import {
	BUDGET_LIMITS,
	canonicalCellDisplay,
	createFault,
	type DiagnosticRecord,
	detectXmlXxePayload,
	type Fault,
	type SnapshotTable,
	scanTextForFormulaInjection,
	scanTextForMarkupXss,
	scanTextForPromptInjection,
	type UniversalFileFormat,
} from "../domain/index.ts";
import { binaryInputFault } from "./binary-input.ts";
import { type CsvImportOptions, importCsvBytes } from "./csv.ts";
import { importJsonBytes, type JsonImportOptions } from "./json.ts";
import { importXlsxBytes, type XlsxImportOptions } from "./xlsx.ts";

export type UniversalImportResult =
	| { kind: "ok"; snapshot: SnapshotTable }
	| { kind: "needs_input"; data: Record<string, unknown> }
	| { kind: "error"; fault: Fault };

const MAX_SECURITY_SCAN_CELLS = 50_000;

const NAMED_HTML_ENTITIES: Record<string, string> = {
	nbsp: " ",
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	"#39": "'",
};

function decodeHtmlEntities(text: string): string {
	return text.replace(
		/&(nbsp|amp|lt|gt|quot|#39|#(\d+));/gi,
		(_full, token: string, dec?: string) => {
			const lower = token.toLowerCase();
			if (NAMED_HTML_ENTITIES[lower] !== undefined) {
				return NAMED_HTML_ENTITIES[lower];
			}
			if (dec) {
				const code = Number(dec);
				if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
					return String.fromCodePoint(code);
				}
			}
			return "";
		},
	);
}

/**
 * Character-scanner strip of XML/HTML comments and (when HTML) script/style containers.
 * Avoids regex-based multi-character sanitization edge cases (nested tags or </script > spaces).
 */
function stripUnsafeMarkupBlocks(
	input: string,
	stripScriptsAndStyles: boolean,
): string {
	const out: string[] = [];
	const lower = input.toLowerCase();
	let i = 0;
	while (i < input.length) {
		if (input.startsWith("<!--", i)) {
			const endComment = input.indexOf("-->", i + 4);
			i = endComment === -1 ? input.length : endComment + 3;
			continue;
		}
		if (stripScriptsAndStyles && lower[i] === "<") {
			const matchTag = lower.startsWith("<script", i)
				? "script"
				: lower.startsWith("<style", i)
					? "style"
					: null;
			if (matchTag) {
				const nextCh = lower[i + 1 + matchTag.length];
				if (
					nextCh === undefined ||
					nextCh === ">" ||
					nextCh === "/" ||
					/\s/.test(nextCh)
				) {
					const openEnd = input.indexOf(">", i + 1 + matchTag.length);
					if (openEnd === -1) break;
					const closeToken = `</${matchTag}`;
					const searchFrom = openEnd + 1;
					let closedAt = input.length;
					while (searchFrom < input.length) {
						const cand = lower.indexOf(closeToken, searchFrom);
						if (cand === -1) break;
						const afterClose = input.indexOf(">", cand + closeToken.length);
						closedAt = afterClose === -1 ? input.length : afterClose + 1;
						break;
					}
					i = closedAt;
					continue;
				}
			}
		}
		out.push(input[i] ?? "");
		i += 1;
	}
	return out.join("");
}

function stripTags(html: string): string {
	const cleaned = stripUnsafeMarkupBlocks(html, true);
	const out: string[] = [];
	let inTag = false;
	for (let i = 0; i < cleaned.length; i += 1) {
		const ch = cleaned[i] ?? "";
		if (ch === "<") {
			inTag = true;
			out.push(" ");
		} else if (ch === ">") {
			inTag = false;
			out.push(" ");
		} else if (!inTag) {
			out.push(ch);
		}
	}
	return decodeHtmlEntities(out.join("")).replace(/\s+/g, " ").trim();
}

function makeMalformedFault(reason: string): { kind: "error"; fault: Fault } {
	return {
		kind: "error",
		fault: createFault({
			code: "INPUT_MALFORMED",
			family: "IMP05",
			reason,
			phase: "IMPORT",
		}),
	};
}

/**
 * Strips potentially dangerous XML comments / CDATA wrappers and extracts
 * flat records from the dominant repeating child element tag.
 */
function parseXmlRecords(xmlText: string): Record<string, string>[] | null {
	const cleaned = stripUnsafeMarkupBlocks(
		xmlText.replace(/^\uFEFF/, "").replace(/<\?xml[\s\S]*?\?>/gi, ""),
		false,
	).trim();
	if (!cleaned.startsWith("<")) return null;

	// Locate repeating parent->row tags (supports <root><row>...</row></root>)
	const openTagRe = /<([A-Za-z_][\w:.-]*)(?:\s+[^>]*)?>/g;
	const stack: Array<{ tag: string; start: number; innerStart: number }> = [];
	const rowCandidatesByTag = new Map<
		string,
		Array<{ inner: string; attrs: string }>
	>();
	let topDepthTag: string | null = null;

	const tokenRe = /<(\/)?([A-Za-z_][\w:.-]*)([^>]*?)(\/)?>/g;
	let match: RegExpExecArray | null = null;
	// biome-ignore lint/suspicious/noAssignInExpressions: bounded regex cursor scan
	while ((match = tokenRe.exec(cleaned)) !== null) {
		const isClose = Boolean(match[1]);
		const tag = match[2] ?? "";
		const attrs = match[3] ?? "";
		const selfClose = Boolean(match[4]);

		if (!isClose) {
			if (stack.length === 0) topDepthTag = tag;
			if (selfClose) {
				if (stack.length === 1 && topDepthTag) {
					const arr = rowCandidatesByTag.get(tag) ?? [];
					arr.push({ inner: "", attrs });
					rowCandidatesByTag.set(tag, arr);
				}
			} else {
				stack.push({
					tag,
					start: match.index,
					innerStart: match.index + match[0].length,
				});
			}
		} else {
			for (let idx = stack.length - 1; idx >= 0; idx--) {
				if (stack[idx]?.tag === tag) {
					const popped = stack.splice(idx)[0];
					if (popped && stack.length === 1) {
						const inner = cleaned.slice(popped.innerStart, match.index);
						const arr = rowCandidatesByTag.get(tag) ?? [];
						arr.push({ inner, attrs: "" });
						rowCandidatesByTag.set(tag, arr);
					}
					break;
				}
			}
		}
	}
	void openTagRe;

	let bestRows: Array<{ inner: string; attrs: string }> = [];
	for (const list of rowCandidatesByTag.values()) {
		if (list.length > bestRows.length) bestRows = list;
	}
	if (bestRows.length === 0) return null;

	const records: Record<string, string>[] = [];
	for (const item of bestRows) {
		const rec: Record<string, string> = {};
		const attrRe = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
		let am: RegExpExecArray | null = null;
		// biome-ignore lint/suspicious/noAssignInExpressions: bounded attribute regex cursor
		while ((am = attrRe.exec(item.attrs)) !== null) {
			rec[`@${am[1]}`] = decodeHtmlEntities(am[2] ?? am[3] ?? "");
		}
		const leafRe = /<([A-Za-z_][\w:.-]*)(?:\s+[^>]*)?>([\s\S]*?)<\/\1>/g;
		let lm: RegExpExecArray | null = null;
		let foundLeaf = false;
		// biome-ignore lint/suspicious/noAssignInExpressions: bounded leaf element regex cursor
		while ((lm = leafRe.exec(item.inner)) !== null) {
			foundLeaf = true;
			const key = lm[1] ?? "field";
			let val = lm[2] ?? "";
			const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(val);
			if (cdata) val = cdata[1] ?? "";
			rec[key] = decodeHtmlEntities(val.replace(/<[^>]+>/g, " ").trim());
		}
		if (!foundLeaf && Object.keys(rec).length === 0) {
			rec.value = decodeHtmlEntities(
				item.inner.replace(/<[^>]+>/g, " ").trim(),
			);
		}
		records.push(rec);
	}
	return records;
}

function parseHtmlTableRecords(
	htmlText: string,
): Record<string, string>[] | null {
	const sanitized = stripUnsafeMarkupBlocks(htmlText, true);
	const tableMatch = /<table\b[^>]*>([\s\S]*?)<\/table>/i.exec(sanitized);
	if (!tableMatch) return null;

	const tableBody = tableMatch[1] ?? "";
	const rows: string[][] = [];
	const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
	let trM: RegExpExecArray | null = null;
	// biome-ignore lint/suspicious/noAssignInExpressions: bounded regex cursor
	while ((trM = trRe.exec(tableBody)) !== null) {
		const rowHtml = trM[1] ?? "";
		const cells: string[] = [];
		const cellRe = /<(t[hd])\b[^>]*>([\s\S]*?)<\/\1>/gi;
		let cellM: RegExpExecArray | null = null;
		// biome-ignore lint/suspicious/noAssignInExpressions: bounded regex cursor
		while ((cellM = cellRe.exec(rowHtml)) !== null) {
			cells.push(stripTags(cellM[2] ?? ""));
		}
		if (cells.length > 0) rows.push(cells);
	}
	if (rows.length === 0) return null;

	const header = rows[0] ?? [];
	const hasExplicitTh = /<th\b/i.test(tableBody);
	const dataStart = rows.length > 1 || hasExplicitTh ? 1 : 0;
	const colNames = header.map((h, i) => (h.trim() ? h.trim() : `col_${i + 1}`));
	const records: Record<string, string>[] = [];
	for (let r = dataStart; r < rows.length; r++) {
		const cells = rows[r] ?? [];
		const rec: Record<string, string> = {};
		for (let c = 0; c < colNames.length; c++) {
			rec[colNames[c] ?? `col_${c + 1}`] = cells[c] ?? "";
		}
		records.push(rec);
	}
	return records.length > 0 ? records : null;
}

function parseMarkdownTableRecords(
	mdText: string,
): Record<string, string>[] | null {
	const lines = mdText
		.split(/\r?\n/)
		.map((l) => l.trim())
		.filter((l) => l.length > 0 && l.includes("|"));
	if (lines.length < 2) return null;

	const splitPipeRow = (line: string): string[] => {
		const trimmed = line.replace(/^\|/, "").replace(/\|$/, "");
		return trimmed.split("|").map((cell) => cell.trim());
	};

	const sepIdx = lines.findIndex((line, i) => {
		if (i === 0) return false;
		const cells = splitPipeRow(line);
		return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
	});
	if (sepIdx < 1) return null;

	const headers = splitPipeRow(lines[sepIdx - 1] ?? "").map((h, i) =>
		h ? h : `col_${i + 1}`,
	);
	const records: Record<string, string>[] = [];
	for (let i = sepIdx + 1; i < lines.length; i++) {
		const cells = splitPipeRow(lines[i] ?? "");
		if (cells.every((c) => c === "")) continue;
		const rec: Record<string, string> = {};
		for (let c = 0; c < headers.length; c++) {
			rec[headers[c] ?? `col_${c + 1}`] = cells[c] ?? "";
		}
		records.push(rec);
	}
	return records.length > 0 ? records : null;
}

function unquoteYamlScalar(raw: string): string {
	const t = raw.trim();
	if (
		(t.startsWith('"') && t.endsWith('"')) ||
		(t.startsWith("'") && t.endsWith("'"))
	) {
		return t.slice(1, -1);
	}
	return t;
}

function parseYamlRecords(yamlText: string): Record<string, string>[] | null {
	const lines = yamlText.split(/\r?\n/);
	const records: Record<string, string>[] = [];
	let current: Record<string, string> | null = null;
	let sawList = false;
	const singleMap: Record<string, string> = {};

	for (const rawLine of lines) {
		const line = rawLine.replace(/#.*$/, "");
		if (!line.trim() || line.trim() === "---" || line.trim() === "...")
			continue;
		const listStart = /^\s*-\s+([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line);
		if (listStart) {
			sawList = true;
			if (current) records.push(current);
			current = {
				[listStart[1] ?? "key"]: unquoteYamlScalar(listStart[2] ?? ""),
			};
			continue;
		}
		const kv = /^\s*([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line);
		if (kv) {
			const k = kv[1] ?? "key";
			const v = unquoteYamlScalar(kv[2] ?? "");
			if (sawList && current) {
				current[k] = v;
			} else if (!sawList) {
				singleMap[k] = v;
			}
		}
	}
	if (current) records.push(current);
	if (records.length > 0) return records;
	if (Object.keys(singleMap).length > 0) return [singleMap];
	return null;
}

function parseKeyValueLogRecords(
	text: string,
): Record<string, string>[] | null {
	const lines = text
		.split(/\r?\n/)
		.map((l) => l.trim())
		.filter(Boolean);
	if (lines.length === 0) return null;
	const records: Record<string, string>[] = [];
	let kvHits = 0;
	for (const line of lines) {
		const rec: Record<string, string> = {};
		const pairRe = /([A-Za-z_][\w.-]*)=("([^"]*)"|'([^']*)'|(\S+))/g;
		let pm: RegExpExecArray | null = null;
		let hasPair = false;
		// biome-ignore lint/suspicious/noAssignInExpressions: bounded key=value regex scan
		while ((pm = pairRe.exec(line)) !== null) {
			hasPair = true;
			rec[pm[1] ?? "field"] = pm[3] ?? pm[4] ?? pm[5] ?? "";
		}
		if (hasPair) {
			kvHits++;
			records.push(rec);
		}
	}
	return kvHits >= Math.max(1, Math.floor(lines.length * 0.6)) ? records : null;
}

/**
 * Universal security scan applied across EVERY imported format (CSV, TSV, XLSX, JSON, NDJSON, XML, HTML, MD, YAML, TXT).
 * Emits DOM02 prompt_injection_detected and formula_injection_detected diagnostics without executing untrusted content.
 */
export function runUniversalImportSecuritySweep(
	snapshot: SnapshotTable,
	filename: string,
): SnapshotTable {
	const piDiags = new Map<
		string,
		{ rid?: number; count: number; detail: string }
	>();
	const fiDiags = new Map<string, { rid?: number; count: number }>();

	const filenameThreat = scanTextForPromptInjection(filename);
	if (filenameThreat) {
		piDiags.set("__file__", {
			count: 1,
			detail: `${filenameThreat.patternId}:${filenameThreat.excerpt.slice(0, 60)}`,
		});
	}

	for (const col of snapshot.descriptor.columns) {
		const label = col.sourceLabel || col.displayLabel;
		const pi = scanTextForPromptInjection(label) ?? scanTextForMarkupXss(label);
		if (pi) {
			piDiags.set(col.columnId, {
				count: 1,
				detail: `header:${pi.patternId}`,
			});
		}
	}

	let scannedCells = 0;
	for (const row of snapshot.rows) {
		if (scannedCells >= MAX_SECURITY_SCAN_CELLS) break;
		for (const col of snapshot.descriptor.columns) {
			if (scannedCells >= MAX_SECURITY_SCAN_CELLS) break;
			scannedCells++;
			const val = canonicalCellDisplay(row.cells[col.columnId]);
			if (!val) continue;
			const pi = scanTextForPromptInjection(val) ?? scanTextForMarkupXss(val);
			if (pi) {
				const prev = piDiags.get(col.columnId);
				if (prev) prev.count += 1;
				else {
					piDiags.set(col.columnId, {
						rid: row.rid,
						count: 1,
						detail: `${pi.patternId}:${pi.excerpt.slice(0, 60)}`,
					});
				}
			} else if (scanTextForFormulaInjection(val)) {
				const prev = fiDiags.get(col.columnId);
				if (prev) prev.count += 1;
				else fiDiags.set(col.columnId, { rid: row.rid, count: 1 });
			}
		}
	}

	const extra: DiagnosticRecord[] = [];
	for (const [colKey, info] of piDiags.entries()) {
		const colId =
			colKey === "__file__" ? snapshot.descriptor.columns[0]?.columnId : colKey;
		const dup = snapshot.importDiagnostics.some(
			(d) => d.columnId === colId && d.reason === "prompt_injection_detected",
		);
		if (dup) continue;
		extra.push({
			id: `sec-pi-${colKey}`,
			family: "DOM02",
			ruleVersion: 1,
			reason: "prompt_injection_detected",
			severity: "warning",
			status: "VIOLATION",
			scope: colKey === "__file__" ? "table" : `column:${colKey}`,
			...(colId ? { columnId: colId } : {}),
			...(info.rid !== undefined ? { rid: info.rid } : {}),
			count: info.count,
			messageKey: "diag.dom02.prompt_injection",
			safeArgs: { detail: info.detail },
		});
	}
	for (const [colId, info] of fiDiags.entries()) {
		const dup = snapshot.importDiagnostics.some(
			(d) =>
				d.columnId === colId &&
				(d.reason === "formula_injection_detected" ||
					d.reason === "spreadsheet_formula_injection"),
		);
		if (dup) continue;
		extra.push({
			id: `sec-fi-${colId}`,
			family: "DOM02",
			ruleVersion: 1,
			reason: "formula_injection_detected",
			severity: "warning",
			status: "VIOLATION",
			scope: `column:${colId}`,
			columnId: colId,
			...(info.rid !== undefined ? { rid: info.rid } : {}),
			count: info.count,
			messageKey: "diag.dom02.formula_injection",
			safeArgs: { count: info.count },
		});
	}

	if (extra.length === 0) return snapshot;
	return {
		...snapshot,
		importDiagnostics: [...snapshot.importDiagnostics, ...extra],
	};
}

function importJsonRecordsWithFormat(
	records: Record<string, string>[],
	targetFormat: UniversalFileFormat,
	filename: string,
	options: JsonImportOptions,
	workspace: { generation: number; epoch: number },
): UniversalImportResult {
	const jsonBytes = new TextEncoder().encode(JSON.stringify(records));
	const res = importJsonBytes(jsonBytes, options, workspace);
	if (res.kind === "needs_input") {
		return {
			kind: "needs_input",
			data: { fault: res.fault, candidateTables: res.candidateTables },
		};
	}
	if (res.kind === "error") return { kind: "error", fault: res.fault };
	const patched: SnapshotTable = {
		...res.snapshot,
		descriptor: {
			...res.snapshot.descriptor,
			format: targetFormat,
		},
	};
	return {
		kind: "ok",
		snapshot: runUniversalImportSecuritySweep(patched, filename),
	};
}

/**
 * Unified universal multi-format ingestion gate supporting CSV, TSV, XLSX/XLS/ODS/XLSB,
 * JSON, NDJSON/JSONL, XML (with XXE block), HTML tables, Markdown tables, YAML, and plain/log TXT.
 */
export function importUniversalBytes(
	bytes: Uint8Array,
	filename: string,
	format: UniversalFileFormat,
	options: Record<string, unknown> = {},
	workspace: { generation: number; epoch: number } = {
		generation: 1,
		epoch: 1,
	},
): UniversalImportResult {
	if (format === "xlsx") {
		const res = importXlsxBytes(bytes, options as XlsxImportOptions, workspace);
		if (res.kind === "ok") {
			return {
				kind: "ok",
				snapshot: runUniversalImportSecuritySweep(res.snapshot, filename),
			};
		}
		if (res.kind === "needs_input") {
			return {
				kind: "needs_input",
				data: {
					fault: res.fault,
					availableSheets: res.availableSheets,
					headerChoice: res.headerChoice,
				},
			};
		}
		return { kind: "error", fault: res.fault };
	}

	if (format === "parquet") {
		return {
			kind: "error",
			fault: createFault({
				code: "INPUT_UNSUPPORTED",
				family: "IMP01",
				reason: "parquet_requires_duckdb_columnar",
				phase: "IMPORT",
				safeArgs: { format },
			}),
		};
	}

	if (bytes.byteLength > BUDGET_LIMITS.maxCsvJsonBytes) {
		return {
			kind: "error",
			fault: createFault({
				code: "RESOURCE_LIMIT",
				family: "IMP04",
				reason: "text_file_byte_limit_exceeded",
				phase: "IMPORT",
				safeArgs: {
					bytes: bytes.byteLength,
					limit: BUDGET_LIMITS.maxCsvJsonBytes,
				},
			}),
		};
	}

	if (format === "csv" || format === "tsv") {
		const csvOpts: CsvImportOptions = {
			...(options as CsvImportOptions),
			...(format === "tsv" && !(options as CsvImportOptions).delimiter
				? { delimiter: "\t" }
				: {}),
		};
		const res = importCsvBytes(bytes, csvOpts, workspace);
		if (res.kind === "ok") {
			const patched: SnapshotTable = {
				...res.snapshot,
				descriptor: {
					...res.snapshot.descriptor,
					format,
				},
			};
			return {
				kind: "ok",
				snapshot: runUniversalImportSecuritySweep(patched, filename),
			};
		}
		if (res.kind === "needs_input") {
			return {
				kind: "needs_input",
				data: { fault: res.fault, candidates: res.candidates },
			};
		}
		return { kind: "error", fault: res.fault };
	}

	if (format === "json") {
		const res = importJsonBytes(bytes, options as JsonImportOptions, workspace);
		if (res.kind === "ok") {
			return {
				kind: "ok",
				snapshot: runUniversalImportSecuritySweep(res.snapshot, filename),
			};
		}
		if (res.kind === "needs_input") {
			return {
				kind: "needs_input",
				data: { fault: res.fault, candidateTables: res.candidateTables },
			};
		}
		return { kind: "error", fault: res.fault };
	}

	const binFault = binaryInputFault(bytes);
	if (binFault) return { kind: "error", fault: binFault };

	let rawText = new TextDecoder("utf-8").decode(bytes);
	if (rawText.charCodeAt(0) === 0xfeff) rawText = rawText.slice(1);
	if (!rawText.trim()) {
		return {
			kind: "error",
			fault: createFault({
				code: "EMPTY_TABLE",
				family: "IMP03",
				reason: "empty_file_no_records",
				phase: "IMPORT",
			}),
		};
	}

	// Pre-parse XML XXE / unsafe DTD entity gate on markup and unstructured text
	if (format === "xml" || format === "html" || format === "text") {
		const xxe = detectXmlXxePayload(rawText);
		if (xxe) {
			return {
				kind: "error",
				fault: createFault({
					code: "INPUT_UNSUPPORTED",
					family: "IMP01",
					reason: "xml_xxe_blocked",
					phase: "IMPORT",
					safeArgs: { format },
				}),
			};
		}
	}

	if (format === "ndjson") {
		const rows: unknown[] = [];
		for (const line of rawText.split(/\r?\n/)) {
			const trimmed = line.trim();
			if (!trimmed) continue;
			try {
				rows.push(JSON.parse(trimmed));
			} catch {
				return makeMalformedFault("ndjson_invalid_line");
			}
		}
		if (rows.length === 0) return makeMalformedFault("ndjson_empty");
		const res = importJsonBytes(
			new TextEncoder().encode(JSON.stringify(rows)),
			options as JsonImportOptions,
			workspace,
		);
		if (res.kind === "needs_input") {
			return {
				kind: "needs_input",
				data: { fault: res.fault, candidateTables: res.candidateTables },
			};
		}
		if (res.kind === "error") return { kind: "error", fault: res.fault };
		return {
			kind: "ok",
			snapshot: runUniversalImportSecuritySweep(
				{
					...res.snapshot,
					descriptor: { ...res.snapshot.descriptor, format: "ndjson" },
				},
				filename,
			),
		};
	}

	if (format === "xml") {
		const records = parseXmlRecords(rawText);
		if (!records) return makeMalformedFault("xml_no_repeating_records");
		return importJsonRecordsWithFormat(
			records,
			"xml",
			filename,
			options as JsonImportOptions,
			workspace,
		);
	}

	if (format === "html") {
		const records = parseHtmlTableRecords(rawText);
		if (!records) return makeMalformedFault("html_no_table_found");
		return importJsonRecordsWithFormat(
			records,
			"html",
			filename,
			options as JsonImportOptions,
			workspace,
		);
	}

	if (format === "markdown") {
		const records = parseMarkdownTableRecords(rawText);
		if (!records) return makeMalformedFault("markdown_no_pipe_table");
		return importJsonRecordsWithFormat(
			records,
			"markdown",
			filename,
			options as JsonImportOptions,
			workspace,
		);
	}

	if (format === "yaml") {
		const records = parseYamlRecords(rawText);
		if (!records) return makeMalformedFault("yaml_no_records");
		return importJsonRecordsWithFormat(
			records,
			"yaml",
			filename,
			options as JsonImportOptions,
			workspace,
		);
	}

	// format === "text": smart multi-strategy detector (NDJSON -> MD -> Delimited -> key=value -> plain lines)
	const nonEmptyLines = rawText
		.split(/\r?\n/)
		.map((l) => l.trim())
		.filter(Boolean);
	if (
		nonEmptyLines.length > 0 &&
		nonEmptyLines.slice(0, 3).every((l) => l.startsWith("{") && l.endsWith("}"))
	) {
		try {
			const parsed = nonEmptyLines.map((l) => JSON.parse(l));
			return importJsonRecordsWithFormat(
				parsed as Record<string, string>[],
				"text",
				filename,
				options as JsonImportOptions,
				workspace,
			);
		} catch {
			// Fall through to next text heuristic
		}
	}
	const mdRecs = parseMarkdownTableRecords(rawText);
	if (mdRecs) {
		return importJsonRecordsWithFormat(
			mdRecs,
			"text",
			filename,
			options as JsonImportOptions,
			workspace,
		);
	}
	for (const delim of ["\t", ";", ","] as const) {
		const counts = nonEmptyLines.slice(0, 5).map((l) => l.split(delim).length);
		const first = counts[0] ?? 0;
		if (first >= 2 && counts.every((c) => c === first)) {
			const csvRes = importCsvBytes(bytes, { delimiter: delim }, workspace);
			if (csvRes.kind === "ok") {
				return {
					kind: "ok",
					snapshot: runUniversalImportSecuritySweep(
						{
							...csvRes.snapshot,
							descriptor: { ...csvRes.snapshot.descriptor, format: "text" },
						},
						filename,
					),
				};
			}
		}
	}
	const kvRecs = parseKeyValueLogRecords(rawText);
	if (kvRecs) {
		return importJsonRecordsWithFormat(
			kvRecs,
			"text",
			filename,
			options as JsonImportOptions,
			workspace,
		);
	}
	const lineRecs = nonEmptyLines.map((line, i) => ({
		line_no: String(i + 1),
		line_text: line,
	}));
	return importJsonRecordsWithFormat(
		lineRecs,
		"text",
		filename,
		options as JsonImportOptions,
		workspace,
	);
}
