import { createReadStream, createWriteStream } from "node:fs";
import {
	mkdir,
	mkdtemp,
	readFile,
	rename,
	rm,
	stat,
	writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Download, TestInfo } from "@playwright/test";
import { Unzip, UnzipInflate, unzipSync, zipSync } from "fflate";
import Papa from "papaparse";
import * as XLSX from "xlsx";

const KAGGLE_UNPACKED_SUBDIRS = [
	"canonical_memory",
	"duckdb_columnar",
	"over_budget",
	"",
] as const;

const DATA_TEST_KAGGLE_DIR = fileURLToPath(
	new URL("../../../data_test_kaggle/", import.meta.url),
);

export type KaggleCsvName =
	| "olist_customers_dataset.csv"
	| "olist_order_items_dataset.csv"
	| "olist_order_payments_dataset.csv"
	| "product_category_name_translation.csv"
	| "Titanic-Dataset.csv"
	| "hotel_bookings.csv"
	| "amazon.csv"
	| "dataset.csv"
	| "train.csv"
	| "healthcare-dataset-stroke-data.csv"
	| "retail_sales_dataset.csv"
	| "appearances.csv"
	| "game_lineups.csv"
	| "healthcare_dataset.csv";

const KAGGLE_ZIP_MAP: Record<KaggleCsvName, string> = {
	"olist_customers_dataset.csv": "archive.zip",
	"olist_order_items_dataset.csv": "archive.zip",
	"olist_order_payments_dataset.csv": "archive.zip",
	"product_category_name_translation.csv": "archive.zip",
	"Titanic-Dataset.csv": "archive (2).zip",
	"hotel_bookings.csv": "archive (3).zip",
	"amazon.csv": "archive (4).zip",
	"dataset.csv": "archive (5).zip",
	"train.csv": "archive (7).zip",
	"healthcare-dataset-stroke-data.csv": "archive (9).zip",
	"retail_sales_dataset.csv": "archive (10).zip",
	"appearances.csv": "archive (11).zip",
	"game_lineups.csv": "archive (11).zip",
	"healthcare_dataset.csv": "archive (12).zip",
};

const STREAM_THRESHOLD_BYTES = 15 * 1024 * 1024;

export function getGate1KaggleZipPath(
	zipName: "credits.csv.zip" | "movies_metadata.csv.zip" | "archive (10).zip",
): string {
	return path.join(DATA_TEST_KAGGLE_DIR, zipName);
}

async function fileExistsNonEmpty(filePath: string): Promise<boolean> {
	try {
		const info = await stat(filePath);
		return info.isFile() && info.size > 0;
	} catch {
		return false;
	}
}

async function extractEntryStreaming(
	zipPath: string,
	entryName: string,
	tempDestPath: string,
): Promise<void> {
	await new Promise<void>((resolve, reject) => {
		const unzipper = new Unzip();
		unzipper.register(UnzipInflate);

		let found = false;
		let writeStream: ReturnType<typeof createWriteStream> | null = null;
		let settled = false;

		const fail = (err: unknown) => {
			if (settled) return;
			settled = true;
			writeStream?.destroy();
			reject(err instanceof Error ? err : new Error(String(err)));
		};

		unzipper.onfile = (file) => {
			const baseName = file.name.split("/").pop() ?? file.name;
			if (file.name !== entryName && baseName !== entryName) {
				return;
			}
			found = true;
			writeStream = createWriteStream(tempDestPath);
			writeStream.on("error", fail);
			file.ondata = (err, data, final) => {
				if (err) {
					fail(err);
					return;
				}
				if (writeStream) {
					if (data.byteLength > 0) {
						writeStream.write(Buffer.from(data));
					}
					if (final) {
						writeStream.end(() => {
							if (!settled) {
								settled = true;
								resolve();
							}
						});
					}
				}
			};
			file.start();
		};

		const readStream = createReadStream(zipPath, {
			highWaterMark: 1024 * 1024,
		});
		readStream.on("data", (chunk) => {
			try {
				const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
				unzipper.push(
					new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
					false,
				);
			} catch (err) {
				readStream.destroy();
				fail(err);
			}
		});
		readStream.on("end", () => {
			try {
				unzipper.push(new Uint8Array(0), true);
				if (!found) {
					fail(new Error(`Entry "${entryName}" not found in "${zipPath}"`));
				}
			} catch (err) {
				fail(err);
			}
		});
		readStream.on("error", fail);
	});
}

export async function resolveKaggleCsv(
	entryName: KaggleCsvName,
): Promise<string> {
	const cacheDir = path.resolve(
		process.env.DATAFLOW_KAGGLE_CACHE_DIR?.trim() ||
			path.join(DATA_TEST_KAGGLE_DIR, ".cache"),
	);
	for (const sub of KAGGLE_UNPACKED_SUBDIRS) {
		const candidate = path.join(cacheDir, sub, entryName);
		if (await fileExistsNonEmpty(candidate)) {
			return candidate;
		}
	}

	const zipFileName = KAGGLE_ZIP_MAP[entryName];
	const zipPath = path.join(DATA_TEST_KAGGLE_DIR, zipFileName);
	const zipStats = await stat(zipPath);
	await mkdir(cacheDir, { recursive: true });
	const destPath = path.join(cacheDir, entryName);
	const tempDir = await mkdtemp(path.join(cacheDir, ".extract-"));
	const tempPath = path.join(tempDir, entryName);

	try {
		if (zipStats.size >= STREAM_THRESHOLD_BYTES) {
			await extractEntryStreaming(zipPath, entryName, tempPath);
		} else {
			const zipBytes = new Uint8Array(await readFile(zipPath));
			const entries = unzipSync(zipBytes, {
				filter: (file) => {
					const base = file.name.split("/").pop() ?? file.name;
					return file.name === entryName || base === entryName;
				},
			});
			const matchedKey = Object.keys(entries)[0];
			const matchedBytes = matchedKey ? entries[matchedKey] : undefined;
			if (!matchedBytes) {
				throw new Error(`Entry "${entryName}" not found in "${zipPath}"`);
			}
			await writeFile(tempPath, matchedBytes);
		}

		try {
			await rename(tempPath, destPath);
		} catch (err) {
			if (!(await fileExistsNonEmpty(destPath))) {
				throw err;
			}
		}
	} finally {
		await rm(tempDir, { recursive: true, force: true });
	}

	return destPath;
}

export async function writeTempFixtureFile(
	testInfo: TestInfo,
	filename: string,
	content: string | Uint8Array,
): Promise<string> {
	const filePath = testInfo.outputPath(filename);
	await mkdir(path.dirname(filePath), { recursive: true });
	if (typeof content === "string") {
		await writeFile(filePath, content, "utf-8");
	} else {
		await writeFile(filePath, content);
	}
	return filePath;
}

export function buildF03ScoreCsv(): string {
	return ["code,qty", "A,2", "A,2", "B,x", ",3"].join("\n");
}

export function buildF09DashboardCsv(): string {
	const rows = [
		"date,category,sales,profit,region",
		"2026-01-01,Alpha,100,20,North",
		"2026-01-02,Beta,200,50,South",
		"2026-01-03,Alpha,,10,North",
		"2026-01-04,Gamma,150,30,East",
		"2026-01-05,Beta,250,60,South",
	];
	return rows.join("\n");
}

export function buildSemicolonMultilineCsv(): string {
	return [
		"id;notes;amount",
		'0012;"line one',
		'line two";100',
		'0013;"single line";200',
	].join("\n");
}

export function buildLeadingZeroAndInjectionCsv(): string {
	return [
		"id,payload,amount,notes",
		'0012,=CMD(),100,"<b>bold</b>"',
		'09790,+SUM(A1),-6.38,"<script>alert(1)</script>"',
		'0007,-123,250,"Nguyễn Văn Ánh"',
		'0088,@cmd,300,"  =EVIL()"',
	].join("\n");
}

export function buildInvalidUtf8Bytes(): Uint8Array {
	return Uint8Array.from([
		0x61, 0x2c, 0x62, 0x0a, 0xff, 0xfe, 0x2c, 0x31, 0x0a,
	]);
}

export function buildZeroByteCsv(): string {
	return "";
}

export function buildHeaderOnlyCsv(): string {
	return "id,name,amount\n";
}

export function buildSingleColumnCsv(): string {
	return ["val", "42", "58", "75"].join("\n");
}

export function buildBomCsv(): Uint8Array {
	const text =
		"\uFEFFproduct_category_name,product_category_name_english\nbeleza_saude,health_beauty\ninformatica_acessorios,computers_accessories\n";
	return new TextEncoder().encode(text);
}

export function buildScientificCsv(): string {
	return [
		"track,instrumentalness,energy",
		"t1,0.0012,0.75",
		"t2,1.01e-06,0.82",
		"t3,5.5e-04,0.61",
		"t4,2.34e-05,0.91",
	].join("\n");
}

export function buildMissingTokensCsv(): string {
	return [
		"patient_id,bmi,sku",
		"1,24.5,N/A",
		"2,N/A,SKU-02",
		"3,31.2,SKU-03",
		"4,NULL,SKU-04",
		"5,28.0,SKU-05",
	].join("\n");
}

export function buildBoundaryRowsCsv(count: number): string {
	const lines = ["id,qty,label"];
	for (let i = 1; i <= count; i++) {
		const padded = String(i).padStart(4, "0");
		lines.push(`${padded},${i},"row_${i}"`);
	}
	return lines.join("\n");
}

export function buildAmbiguousPriceCsv(): string {
	return [
		"item,Price A,Price B",
		"Widget,100,120",
		"Gadget,200,240",
		"Doohickey,300,360",
	].join("\n");
}

export function buildCanaryPiiCsv(): string {
	return [
		"Employee_SSN,Email_Address,Salary",
		"999-00-1234,alice.secret@corp.test,120000",
		"888-11-5678,bob.secret@corp.test,95000",
		"777-22-9012,carol.secret@corp.test,110000",
	].join("\n");
}

export function buildDuplicateHeaderCsv(): string {
	return [",Code,Code", "1,A,10", "2,B,20", "3,C,30"].join("\n");
}

export function buildDateAmbiguityCsv(): string {
	return [
		"order_id,order_date,amount",
		"ORD-1,03/04/2026,120",
		"ORD-2,05/06/2026,240",
		"ORD-3,13/02/2026,360",
	].join("\n");
}

export function buildOutlierT16Csv(): string {
	const lines = ["id,score"];
	for (let i = 1; i <= 19; i++) {
		lines.push(`${i},${i}`);
	}
	lines.push("20,100");
	lines.push("21,");
	return lines.join("\n");
}

export function buildWideColumnsCsv(
	colCount: number,
	rowCount: number,
): string {
	const headers = Array.from({ length: colCount }, (_, i) => `col_${i + 1}`);
	const lines = [headers.join(",")];
	for (let r = 1; r <= rowCount; r++) {
		const cells = Array.from({ length: colCount }, (_, c) =>
			c === 0 ? `VAL_${r}_LONG_${"X".repeat(120)}` : String(r * 10 + c),
		);
		lines.push(cells.join(","));
	}
	return lines.join("\n");
}

export function buildXlsxMultiSheetWithFormulas(): Uint8Array {
	const wb = XLSX.utils.book_new();
	const emptySheet = XLSX.utils.aoa_to_sheet([]);
	const hiddenSheet = XLSX.utils.aoa_to_sheet([
		["secret", "val"],
		["hidden_row", 999],
	]);
	const ordersSheet = XLSX.utils.aoa_to_sheet([
		["Order", "Qty", "Price", "Total"],
		["ORD-100", 3, 10, 29],
		["", 5, 20, 11],
	]);
	ordersSheet["!merges"] = [{ s: { r: 1, c: 0 }, e: { r: 2, c: 0 } }];
	ordersSheet.D2 = { t: "n", f: "B2*C2", v: 29 };
	ordersSheet.D3 = { t: "n", f: "C2+1", v: 11 };

	XLSX.utils.book_append_sheet(wb, emptySheet, "Blank");
	XLSX.utils.book_append_sheet(wb, hiddenSheet, "HiddenRaw");
	XLSX.utils.book_append_sheet(wb, ordersSheet, "Orders");
	wb.Workbook = {
		Sheets: [{ Hidden: 0 }, { Hidden: 1 }, { Hidden: 0 }],
	};

	const arr = XLSX.write(wb, {
		type: "array",
		bookType: "xlsx",
	}) as ArrayBuffer;
	return new Uint8Array(arr);
}

export function buildXlsxZipBomb(): Uint8Array {
	const files: Record<string, Uint8Array> = {};
	const stub = new TextEncoder().encode("<x/>");
	for (let i = 0; i < 2005; i++) {
		files[`xl/worksheets/sheet${i}.xml`] = stub;
	}
	return zipSync(files, { level: 1 });
}

export function buildJsonSparseBigInt(): string {
	return '{"meta":{},"orders":[{"id":9007199254740993,"x":null},{"id":2}]}';
}

export function buildJsonDepth9(): string {
	return '{"a":{"b":{"c":{"d":{"e":{"f":{"g":{"h":{"i":1}}}}}}}}}';
}

export function buildJsonDuplicateKeys(): string {
	return '[{"id":1,"id":2}]';
}

export function buildSchemaMismatchCsv(): string {
	return [
		"customer_code,order_dt,revenue",
		"CUST-01,2026-01-15,500",
		"CUST-02,2026-01-16,750",
	].join("\n");
}

function parseCsvLines(text: string): string[][] {
	const rows: string[][] = [];
	let row: string[] = [];
	let cell = "";
	let inQuotes = false;

	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		if (inQuotes) {
			if (ch === '"') {
				if (text[i + 1] === '"') {
					cell += '"';
					i++;
				} else {
					inQuotes = false;
				}
			} else {
				cell += ch;
			}
		} else if (ch === '"') {
			inQuotes = true;
		} else if (ch === ",") {
			row.push(cell);
			cell = "";
		} else if (ch === "\n") {
			row.push(cell);
			rows.push(row);
			row = [];
			cell = "";
		} else if (ch !== "\r") {
			cell += ch;
		}
	}
	if (cell.length > 0 || row.length > 0) {
		row.push(cell);
		rows.push(row);
	}
	return rows;
}

export async function readDownloadedCsv(download: Download): Promise<{
	hasUtf8Bom: boolean;
	rawText: string;
	lines: string[];
	rows: string[][];
}> {
	const filePath = await download.path();
	if (!filePath) {
		throw new Error("Download path was null");
	}
	const bytes = await readFile(filePath);
	const hasUtf8Bom =
		bytes.length >= 3 &&
		bytes[0] === 0xef &&
		bytes[1] === 0xbb &&
		bytes[2] === 0xbf;
	const rawText = bytes.toString("utf-8").replace(/^\uFEFF/, "");
	const trimmed = rawText.trimEnd();
	const lines = trimmed.length === 0 ? [] : trimmed.split(/\r?\n/);
	const rows = parseCsvLines(trimmed);
	return { hasUtf8Bom, rawText, lines, rows };
}

export async function readDownloadedXlsx(download: Download): Promise<{
	sheetNames: string[];
	dataRowCount: number;
	headers: string[];
	rows: Record<string, string | number | boolean>[];
	formulaCellCount: number;
	getCellType: (
		rowIndex1Based: number,
		colIndex0Based: number,
	) => string | undefined;
}> {
	const filePath = await download.path();
	if (!filePath) {
		throw new Error("Download path was null");
	}
	const buf = await readFile(filePath);
	if (!buf.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
		throw new Error("Downloaded XLSX does not have an OOXML ZIP signature");
	}
	const wb = XLSX.read(buf, { type: "buffer" });
	const firstSheetName = wb.SheetNames[0];
	if (!firstSheetName) {
		throw new Error("Downloaded XLSX has zero sheets");
	}
	const ws = wb.Sheets[firstSheetName];
	if (!ws) {
		throw new Error(`Missing sheet ${firstSheetName}`);
	}
	let formulaCellCount = 0;
	for (const key of Object.keys(ws)) {
		if (key.startsWith("!")) continue;
		const cell = ws[key] as XLSX.CellObject | undefined;
		if (cell?.f) formulaCellCount++;
	}
	const aoa = XLSX.utils.sheet_to_json<(string | number | boolean)[]>(ws, {
		header: 1,
		raw: false,
	});
	const headers = (aoa[0] ?? []).map((h) => String(h));
	const rows = XLSX.utils.sheet_to_json<
		Record<string, string | number | boolean>
	>(ws, { raw: false });
	const getCellType = (rowIndex1Based: number, colIndex0Based: number) => {
		const addr = XLSX.utils.encode_cell({
			r: rowIndex1Based,
			c: colIndex0Based,
		});
		const cell = ws[addr] as XLSX.CellObject | undefined;
		return cell?.t;
	};
	return {
		sheetNames: wb.SheetNames,
		dataRowCount: Math.max(0, aoa.length - 1),
		headers,
		rows,
		formulaCellCount,
		getCellType,
	};
}

export async function readDownloadedHtml(download: Download): Promise<{
	filePath: string;
	htmlText: string;
	hasExternalHttps: boolean;
}> {
	const filePath = await download.path();
	if (!filePath) {
		throw new Error("Download path was null");
	}
	const htmlText = await readFile(filePath, "utf-8");
	const hasExternalHttps = /https:\/\//i.test(htmlText);
	return { filePath, htmlText, hasExternalHttps };
}

/** Keep all records and fields in the acceptance scope without the over-budget review text. */
export async function writeAmazonProjection(
	source: string,
	testInfo: TestInfo,
) {
	const parsed = Papa.parse<string[]>(await readFile(source, "utf8"), {
		skipEmptyLines: true,
	});
	if (parsed.errors.length > 0 || parsed.data.length !== 1466) {
		throw new Error("Unexpected Amazon fixture shape");
	}
	const excluded = parsed.data[0]?.indexOf("review_content") ?? -1;
	if (excluded < 0)
		throw new Error("Amazon fixture has no review_content column");
	const data = parsed.data.map((record) =>
		record.filter((_, i) => i !== excluded),
	);
	return writeTempFixtureFile(
		testInfo,
		"amazon-without-review-content.csv",
		Papa.unparse(data),
	);
}
