import {
	type CanonicalCell,
	type CanonicalRow,
	canonicalCellDisplay,
	createFault,
	type Fault,
	type VerifiedRunManifest,
} from "../domain/index.ts";

export interface JsonExportOptions {
	pretty?: boolean;
}

export interface JsonExportArtifact {
	format: "json";
	content: string;
	bytes: Uint8Array;
	writtenDataRows: number;
}

type JsonExportResult =
	| { ok: true; artifact: JsonExportArtifact }
	| { ok: false; fault: Fault };

const JSON_NUMBER_LEXEME_RE = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;

function serializeCellToJsonLiteral(cell: CanonicalCell | undefined): string {
	if (
		!cell ||
		cell.tag === "missing" ||
		cell.tag === "null" ||
		cell.tag === "blank"
	) {
		return "null";
	}
	if (cell.tag === "boolean") {
		return cell.value ? "true" : "false";
	}
	if (cell.tag === "integer" || cell.tag === "decimal") {
		const lexeme = canonicalCellDisplay(cell).trim();
		if (JSON_NUMBER_LEXEME_RE.test(lexeme)) {
			return lexeme;
		}
		const n = Number(cell.value);
		return Number.isFinite(n) ? String(n) : JSON.stringify(lexeme);
	}
	return JSON.stringify(canonicalCellDisplay(cell));
}

function resolveUniqueKeys(manifest: VerifiedRunManifest): string[] {
	const seen = new Set<string>();
	return manifest.columns.map((col, idx) => {
		const base = col.displayLabel.trim() || `col_${idx + 1}`;
		let candidate = base;
		let suffix = 2;
		while (seen.has(candidate)) {
			candidate = `${base}_${suffix}`;
			suffix += 1;
		}
		seen.add(candidate);
		return candidate;
	});
}

/**
 * Full verified JSON array exporter preserving exact numeric lexemes,
 * leading-zero text IDs, and streaming batch verification against verifiedRowCount.
 */
export function createVerifiedJsonWriter(
	manifest: VerifiedRunManifest,
	options?: JsonExportOptions,
) {
	const keys = resolveUniqueKeys(manifest);
	const encodedKeys = keys.map((key) => JSON.stringify(key));
	const pretty = options?.pretty ?? manifest.verifiedRowCount <= 10_000;
	const rowLines: string[] = [];
	let writtenDataRows = 0;

	return {
		append(rows: readonly CanonicalRow[]) {
			for (const row of rows) {
				const pairs = manifest.columns.map((col, idx) => {
					const val = serializeCellToJsonLiteral(row.cells[col.columnId]);
					return pretty
						? `    ${encodedKeys[idx]}: ${val}`
						: `${encodedKeys[idx]}:${val}`;
				});
				rowLines.push(
					pretty ? `  {\n${pairs.join(",\n")}\n  }` : `{${pairs.join(",")}}`,
				);
				writtenDataRows += 1;
			}
		},
		finish(): JsonExportResult {
			if (writtenDataRows !== manifest.verifiedRowCount) {
				return {
					ok: false,
					fault: createFault({
						code: "EXPORT_FAILED",
						reason: "json_row_count_mismatch",
						phase: "EXPORT",
						safeArgs: {
							expected: manifest.verifiedRowCount,
							written: writtenDataRows,
						},
					}),
				};
			}
			try {
				const content =
					rowLines.length === 0
						? "[]\n"
						: pretty
							? `[\n${rowLines.join(",\n")}\n]\n`
							: `[${rowLines.join(",")}]\n`;
				const bytes = new TextEncoder().encode(content);
				return {
					ok: true,
					artifact: {
						format: "json",
						content,
						bytes,
						writtenDataRows,
					},
				};
			} catch {
				return {
					ok: false,
					fault: createFault({
						code: "EXPORT_FAILED",
						reason: "json_writer_failed",
						phase: "EXPORT",
					}),
				};
			}
		},
	};
}

export function exportVerifiedJson(
	manifest: VerifiedRunManifest,
	rows: readonly CanonicalRow[],
	options?: JsonExportOptions,
): JsonExportResult {
	const writer = createVerifiedJsonWriter(manifest, options);
	for (let start = 0; start < rows.length; start += 10_000) {
		writer.append(rows.slice(start, start + 10_000));
	}
	return writer.finish();
}
