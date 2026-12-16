import {
	type CanonicalCell,
	type CanonicalRow,
	type ColumnDescriptor,
	canonicalCellDisplay,
	createFault,
	type Fault,
	type VerifiedRunManifest,
} from "../domain/index.ts";

export interface CsvExportOptions {
	delimiter?: "," | ";";
	formulaEscape?: boolean;
	includeBom?: boolean;
	injectWriteErrorAfterRows?: number;
	injectRowCountMismatch?: boolean;
}

export interface CsvExportArtifact {
	format: "csv";
	content: string;
	bytes: Uint8Array;
	writtenDataRows: number;
	escapedFormulaCells: number;
}

export function startsWithFormulaTrigger(display: string): boolean {
	let idx = 0;
	while (idx < display.length) {
		const code = display.charCodeAt(idx);
		if (code <= 0x20) {
			idx += 1;
			continue;
		}
		const ch = display[idx];
		return ch === "=" || ch === "+" || ch === "-" || ch === "@";
	}
	return false;
}

function applySpreadsheetSafeEscape(
	cell: CanonicalCell | undefined,
	enableEscape: boolean,
): { text: string; escaped: boolean } {
	const display = canonicalCellDisplay(cell);
	if (!enableEscape || !cell || cell.tag !== "text") {
		// Only escape text tag; preserve typed negative numbers (docs/algorithms/export.md)
		return { text: display, escaped: false };
	}
	if (startsWithFormulaTrigger(display)) {
		return { text: `'${display}`, escaped: true };
	}
	return { text: display, escaped: false };
}

export function quoteCsvField(value: string, delimiter: string): string {
	if (
		value.includes('"') ||
		value.includes(delimiter) ||
		value.includes("\n") ||
		value.includes("\r")
	) {
		return `"${value.replace(/"/g, '""')}"`;
	}
	return value;
}

/**
 * Full verified CSV exporter per docs/algorithms/export.md (T09, T14, T22).
 * Exports 100% of verified rows in ORDER BY rid, UTF-8 BOM, spreadsheet-safe formula escaping.
 */
export function exportVerifiedCsv(
	manifest: {
		columns: readonly ColumnDescriptor[];
		verifiedRowCount: VerifiedRunManifest["verifiedRowCount"];
	},
	rows: readonly CanonicalRow[],
	options: CsvExportOptions = {},
): { ok: true; artifact: CsvExportArtifact } | { ok: false; fault: Fault } {
	const delimiter = options.delimiter ?? ",";
	const formulaEscape = options.formulaEscape ?? true;
	const includeBom = options.includeBom ?? true;

	const lines: string[] = [];
	const headerLine = manifest.columns
		.map((c) =>
			quoteCsvField(
				formulaEscape && startsWithFormulaTrigger(c.displayLabel)
					? `'${c.displayLabel}`
					: c.displayLabel,
				delimiter,
			),
		)
		.join(delimiter);
	lines.push(headerLine);

	let writtenDataRows = 0;
	let escapedFormulaCells = 0;

	for (const row of rows) {
		if (
			options.injectWriteErrorAfterRows !== undefined &&
			writtenDataRows >= options.injectWriteErrorAfterRows
		) {
			return {
				ok: false,
				fault: createFault({
					code: "EXPORT_FAILED",
					reason: "writer_batch_aborted",
					phase: "EXPORT",
					safeArgs: { writtenDataRows, format: "csv" },
				}),
			};
		}

		const fields = manifest.columns.map((col) => {
			const { text, escaped } = applySpreadsheetSafeEscape(
				row.cells[col.columnId],
				formulaEscape,
			);
			if (escaped) escapedFormulaCells += 1;
			return quoteCsvField(text, delimiter);
		});
		lines.push(fields.join(delimiter));
		writtenDataRows += 1;
	}

	if (options.injectRowCountMismatch) {
		writtenDataRows -= 1;
	}

	if (writtenDataRows !== manifest.verifiedRowCount) {
		return {
			ok: false,
			fault: createFault({
				code: "EXPORT_FAILED",
				reason: "export_row_count_mismatch",
				phase: "EXPORT",
				safeArgs: {
					expected: manifest.verifiedRowCount,
					written: writtenDataRows,
				},
			}),
		};
	}

	const content = `${includeBom ? "\uFEFF" : ""}${lines.join("\r\n")}\r\n`;
	const bytes = new TextEncoder().encode(content);

	return {
		ok: true,
		artifact: {
			format: "csv",
			content,
			bytes,
			writtenDataRows,
			escapedFormulaCells,
		},
	};
}

export function rejectedCsvColumns(
	columns: readonly ColumnDescriptor[],
): ColumnDescriptor[] {
	const extra = (
		columnId: string,
		displayLabel: string,
		inferredType: "integer" | "text",
	): ColumnDescriptor => ({
		columnId,
		displayLabel,
		sourceLabel: displayLabel,
		inferredType,
		ordinal: 0,
		inferredRole: "text",
		hasLeadingZeroEvidence: false,
	});
	return [
		extra("_rid", "rid", "integer"),
		extra("_reason", "reason", "text"),
		extra("_step_id", "step_id", "text"),
		extra("_vi", "reason_vi", "text"),
		extra("_en", "reason_en", "text"),
		...columns,
	];
}
