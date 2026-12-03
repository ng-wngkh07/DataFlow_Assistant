import {
	type CanonicalRow,
	canonicalCellDisplay,
	createFault,
	type Plan,
	parseDictArrayInput,
} from "../domain/index.ts";
import { quoteCsvField, startsWithFormulaTrigger } from "./export-csv.ts";

export function verifiedGenreStep(plan: Plan, stepId: string) {
	const step = plan.steps.find((s) => s.id === stepId && s.enabled);
	if (
		step?.op !== "extract_code_pattern" ||
		step.strategy.kind !== "json_dict_array"
	)
		return null;
	return { source: step.sourceColumnId, key: step.strategy.key };
}

/** One row per valid element in the verified source cell. Positions are zero-based. */
export function exportGenreRelation(
	rows: readonly CanonicalRow[],
	source: string,
	key: string,
) {
	const encoder = new TextEncoder();
	const chunks: Uint8Array[] = [];
	let pending = "\uFEFFsource_rid,element_index,genre\r\n";
	let length = 0;
	let writtenDataRows = 0;
	const flush = () => {
		const bytes = encoder.encode(pending);
		length += bytes.length;
		chunks.push(bytes);
		pending = "";
	};
	for (const row of rows) {
		const parsed = parseDictArrayInput(canonicalCellDisplay(row.cells[source]));
		if (!parsed.ok) continue;
		for (const [index, item] of parsed.items.entries()) {
			const raw = item[key];
			if (typeof raw !== "string") continue;
			const value = raw.normalize("NFC").trim();
			if (!value) continue;
			pending += `${row.rid},${index},${quoteCsvField(startsWithFormulaTrigger(value) ? "'" + value : value, ",")}\r\n`;
			writtenDataRows++;
			if (pending.length >= 65536) flush();
			if (length > 128 * 1024 * 1024)
				throw createFault({
					code: "RESOURCE_LIMIT",
					phase: "EXPORT",
					reason: "genre_relation_size_limit",
				});
		}
	}
	flush();
	const bytes = new Uint8Array(length);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.length;
	}
	return { format: "csv" as const, bytes, writtenDataRows };
}
