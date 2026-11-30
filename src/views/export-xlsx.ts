import * as XLSX from "xlsx";
import {
	type CanonicalRow,
	canonicalCellDisplay,
	createFault,
	type Fault,
	type VerifiedRunManifest,
} from "../domain/index.ts";

export interface XlsxExportArtifact {
	format: "xlsx";
	bytes: Uint8Array;
	writtenDataRows: number;
}

/**
 * Full verified values-only XLSX exporter per docs/algorithms/export.md (T09, T14).
 * Preserves text IDs (e.g., 0051..1250) explicitly as cell type 's' (string) and exports 100% of verified rows.
 */
export function exportVerifiedXlsx(
	manifest: VerifiedRunManifest,
	rows: readonly CanonicalRow[],
	options?: { sheetName?: string },
): { ok: true; artifact: XlsxExportArtifact } | { ok: false; fault: Fault } {
	const sheetName = (options?.sheetName ?? "CleanedData").slice(0, 31);
	const ws: XLSX.WorkSheet = {};
	const colCount = manifest.columns.length;

	// Header row (row 0)
	for (let c = 0; c < colCount; c++) {
		const col = manifest.columns[c];
		if (!col) continue;
		const addr = XLSX.utils.encode_cell({ r: 0, c });
		ws[addr] = { t: "s", v: col.displayLabel };
	}

	let writtenDataRows = 0;
	for (let r = 0; r < rows.length; r++) {
		const row = rows[r];
		if (!row) continue;
		for (let c = 0; c < colCount; c++) {
			const col = manifest.columns[c];
			if (!col) continue;
			const cell = row.cells[col.columnId];
			if (
				!cell ||
				cell.tag === "missing" ||
				cell.tag === "null" ||
				cell.tag === "blank"
			) {
				continue;
			}
			const addr = XLSX.utils.encode_cell({ r: r + 1, c });
			if (cell.tag === "boolean") {
				ws[addr] = { t: "b", v: cell.value };
			} else if (cell.tag === "integer" || cell.tag === "decimal") {
				const num = Number(cell.value);
				// Preserve huge integers (> MAX_SAFE_INTEGER) as text to avoid precision loss
				if (
					Number.isFinite(num) &&
					(cell.tag === "decimal" || Number.isSafeInteger(num))
				) {
					ws[addr] = { t: "n", v: num };
				} else {
					ws[addr] = { t: "s", v: cell.value };
				}
			} else {
				// Explicit string type preserves leading zeros (0051) and formula error literals
				ws[addr] = { t: "s", v: canonicalCellDisplay(cell) };
			}
		}
		writtenDataRows += 1;
	}

	if (writtenDataRows !== manifest.verifiedRowCount) {
		return {
			ok: false,
			fault: createFault({
				code: "EXPORT_FAILED",
				reason: "xlsx_row_count_mismatch",
				phase: "EXPORT",
				safeArgs: {
					expected: manifest.verifiedRowCount,
					written: writtenDataRows,
				},
			}),
		};
	}

	ws["!ref"] = XLSX.utils.encode_range({
		s: { r: 0, c: 0 },
		e: { r: writtenDataRows, c: Math.max(0, colCount - 1) },
	});

	const wb = XLSX.utils.book_new();
	XLSX.utils.book_append_sheet(wb, ws, sheetName);
	const out = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as
		| ArrayBuffer
		| Uint8Array;
	const bytes = out instanceof Uint8Array ? out : new Uint8Array(out);

	return {
		ok: true,
		artifact: {
			format: "xlsx",
			bytes,
			writtenDataRows,
		},
	};
}
