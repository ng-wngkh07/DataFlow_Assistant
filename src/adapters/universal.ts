import type { UniversalFileFormat } from "../domain/index.ts";
import {
	importTextBytes,
	runUniversalImportSecuritySweep,
	type UniversalImportResult,
} from "./text-import.ts";
import { importXlsxBytes, type XlsxImportOptions } from "./xlsx.ts";

export { runUniversalImportSecuritySweep, type UniversalImportResult };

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
	return importTextBytes(bytes, filename, format, options, workspace);
}
