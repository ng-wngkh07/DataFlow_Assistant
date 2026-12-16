import { importCsvBytes } from "../adapters/csv.ts";
import { importXlsxBytes } from "../adapters/xlsx.ts";
import { canonicalCellDisplay } from "../domain/index.ts";

async function read(file: File) {
	if (!/\.(csv|xlsx)$/i.test(file.name) || file.size > 8388608)
		throw Error("LIMIT");
	const bytes = new Uint8Array(await file.arrayBuffer());
	const options = { maxRows: 20000, maxLogicalCells: 200000 };
	const excel = /\.xlsx$/i.test(file.name);
	if (!excel && bytes[0] === 80 && bytes[1] === 75 && bytes[2] === 3)
		throw Error("ZIP");
	const result = excel
		? importXlsxBytes(bytes, options)
		: importCsvBytes(bytes, options);
	if (result.kind !== "ok") throw Error(result.fault.code);
	const { rows, descriptor } = result.snapshot;
	return {
		name: file.name,
		columns: descriptor.columns.map((c) => c.displayLabel),
		rows: rows.map((r) => ({
			locator: r.locator,
			values: descriptor.columns.map((c) =>
				canonicalCellDisplay(r.cells[c.columnId]),
			),
		})),
	};
}
export type MatchTable = Awaited<ReturnType<typeof read>>;
self.onmessage = async ({ data }: { data: File[] }) => {
	try {
		self.postMessage(await Promise.all(data.map(read)));
	} catch {
		self.postMessage(null);
	}
};
