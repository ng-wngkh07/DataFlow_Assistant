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

type XlsxExportResult =
	| { ok: true; artifact: XlsxExportArtifact }
	| { ok: false; fault: Fault };

export function createVerifiedXlsxWriter(
	manifest: VerifiedRunManifest,
	options?: { sheetName?: string },
) {
	// Excel reserves one row per sheet for the header.
	const maxDataRows = 1_048_575;
	const sheetName = options?.sheetName ?? "CleanedData";
	const headers = manifest.columns.map((column) => column.displayLabel);
	const workbook = XLSX.utils.book_new();
	let sheet: XLSX.WorkSheet;
	let sheetRows: number;
	let writtenDataRows = 0;

	const nextSheet = () => {
		const suffix = workbook.SheetNames.length
			? `_${workbook.SheetNames.length + 1}`
			: "";
		sheet = XLSX.utils.aoa_to_sheet([headers], { dense: true });
		XLSX.utils.book_append_sheet(
			workbook,
			sheet,
			sheetName.slice(0, 31 - suffix.length) + suffix,
		);
		sheetRows = 0;
	};
	nextSheet();

	return {
		append(rows: readonly CanonicalRow[]) {
			for (let start = 0; start < rows.length; ) {
				if (sheetRows === maxDataRows) nextSheet();
				const count = Math.min(rows.length - start, maxDataRows - sheetRows);
				const values = rows.slice(start, start + count).map((row) =>
					manifest.columns.map((column) => {
						const cell = row.cells[column.columnId];
						if (
							!cell ||
							cell.tag === "missing" ||
							cell.tag === "null" ||
							cell.tag === "blank"
						)
							return null;
						if (cell.tag === "boolean") return cell.value;
						if (cell.tag === "decimal" || cell.tag === "integer") {
							const numeric = Number(cell.value);
							if (
								Number.isFinite(numeric) &&
								(cell.tag === "decimal" || Number.isSafeInteger(numeric))
							) {
								return numeric;
							}
						}
						return canonicalCellDisplay(cell);
					}),
				);
				XLSX.utils.sheet_add_aoa(sheet, values, {
					origin: { r: sheetRows + 1, c: 0 },
					sheetStubs: true,
				});
				sheetRows += count;
				writtenDataRows += count;
				start += count;
			}
		},
		finish(): XlsxExportResult {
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
			try {
				const out = XLSX.write(workbook, {
					type: "array",
					bookType: "xlsx",
					compression: true,
				}) as ArrayBuffer | Uint8Array;
				const bytes = out instanceof Uint8Array ? out : new Uint8Array(out);
				return {
					ok: true,
					artifact: { format: "xlsx", bytes, writtenDataRows },
				};
			} catch {
				return {
					ok: false,
					fault: createFault({
						code: "EXPORT_FAILED",
						reason: "xlsx_writer_failed",
						phase: "EXPORT",
					}),
				};
			}
		},
	};
}

export function exportVerifiedXlsx(
	manifest: VerifiedRunManifest,
	rows: readonly CanonicalRow[],
	options?: { sheetName?: string },
): XlsxExportResult {
	const writer = createVerifiedXlsxWriter(manifest, options);
	for (let start = 0; start < rows.length; start += 10_000) {
		writer.append(rows.slice(start, start + 10_000));
	}
	return writer.finish();
}
