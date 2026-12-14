import { importTextBytes } from "../adapters/text-import.ts";
import type { importUniversalBytes } from "../adapters/universal.ts";

// Keep the synchronous CLI adapter while loading SheetJS only for spreadsheets.
export async function importWorkerBytes(
	...[bytes, filename, format, options, workspace]: Parameters<
		typeof importUniversalBytes
	>
) {
	if (format === "xlsx") {
		const spreadsheet = await import("../adapters/universal.ts");
		return spreadsheet.importUniversalBytes(
			bytes,
			filename,
			format,
			options,
			workspace,
		);
	}
	return importTextBytes(bytes, filename, format, options, workspace);
}
