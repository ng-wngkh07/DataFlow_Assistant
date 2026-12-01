import { BUDGET_LIMITS } from "../domain/index.ts";

// Recognize uniform, fully quoted records. Other dialects (including multiline
// fields) fall through to the regular parser, which owns validation and import.
export async function oversizedQuotedCsv(
	file: File,
	delimiter?: string,
	hasHeader = true,
) {
	if (
		file.size < BUDGET_LIMITS.columnarThresholdBytes ||
		typeof TextDecoderStream === "undefined"
	)
		return;
	const sample = await file.slice(0, 8192).text();
	const lines = sample.split(/\r?\n/);
	const header = lines[0]?.replace(/^\uFEFF/, "");
	const separator = delimiter ?? header?.match(/"([,;\t])"/)?.[1];
	if (!header || !separator || lines.length < 3) return;
	const field = '"(?:[^"\r\n]|"")*"';
	const headerPattern = new RegExp(
		"^" + field + "(?:" + separator + field + ")+$",
	);
	if (!headerPattern.test(header)) return;
	const width = [...header.matchAll(/"(?:[^"]|"")*"/g)].length;
	if (width < 2 || width > BUDGET_LIMITS.maxColumns) return;
	const estimatedRows = (file.size * (lines.length - 1)) / 8192;
	if (
		estimatedRows <
		0.85 *
			Math.min(BUDGET_LIMITS.maxRows, BUDGET_LIMITS.maxLogicalCells / width)
	)
		return;
	const nullableField = "(?:" + field + ")?";
	const record = new RegExp(
		"^" +
			nullableField +
			"(?:" +
			separator +
			nullableField +
			"){" +
			(width - 1) +
			"}$",
	);
	const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
	let pending = "",
		records = 0;
	try {
		for (;;) {
			const { done, value } = await reader.read();
			const block = (pending + (value ?? "")).split("\n");
			pending = done ? "" : (block.pop() ?? "");
			if (pending.length > 65536) return;
			for (const raw of block) {
				const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
				if (!line) continue;
				if (line.length > 65536 || !record.test(line)) return;
				records++;
			}
			if (done) break;
		}
	} catch {
		return;
	} finally {
		await reader.cancel().catch(() => undefined);
		reader.releaseLock();
	}
	const rows = records - Number(hasHeader);
	if (
		rows > BUDGET_LIMITS.maxRows ||
		rows * width > BUDGET_LIMITS.maxLogicalCells
	)
		return { rows, columns: width, cells: rows * width };
}
