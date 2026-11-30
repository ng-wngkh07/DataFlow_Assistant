import { z } from "zod";

/**
 * Source coordinate locators per docs/contracts/worker-protocol.md.
 * CSV record/startLine and XLSX address are 1-based; JSON Pointer array indices are 0-based.
 */
export const SourceLocatorSchema = z.discriminatedUnion("kind", [
	z
		.object({
			kind: z.literal("csv"),
			record: z.number().int().positive(),
			startLine: z.number().int().positive(),
			field: z.number().int().positive().optional(),
		})
		.strict(),
	z
		.object({
			kind: z.literal("xlsx"),
			sheetId: z.string().min(1).max(128),
			address: z.string().min(1).max(32),
		})
		.strict(),
	z
		.object({
			kind: z.literal("json"),
			pointer: z.string().max(512),
		})
		.strict(),
]);

export type SourceLocator = z.infer<typeof SourceLocatorSchema>;

/**
 * Canonical cell representation per docs/product/requirements.md (Mục 3) and worker-protocol.md.
 * Keeps missing, null, blank distinct; decimal/integer use exact string wire representation.
 */
export const CanonicalCellSchema = z.discriminatedUnion("tag", [
	z.object({ tag: z.literal("missing") }).strict(),
	z.object({ tag: z.literal("null"), lexeme: z.string().optional() }).strict(),
	z.object({ tag: z.literal("blank"), lexeme: z.string() }).strict(),
	z
		.object({
			tag: z.literal("text"),
			value: z.string(),
			lexeme: z.string().optional(),
		})
		.strict(),
	z
		.object({
			tag: z.literal("boolean"),
			value: z.boolean(),
			lexeme: z.string().optional(),
		})
		.strict(),
	z
		.object({
			tag: z.literal("integer"),
			value: z.string(),
			lexeme: z.string().optional(),
		})
		.strict(),
	z
		.object({
			tag: z.literal("decimal"),
			value: z.string(),
			lexeme: z.string().optional(),
			unit: z.string().max(32).optional(),
		})
		.strict(),
	z
		.object({
			tag: z.literal("date"),
			value: z.string(),
			lexeme: z.string().optional(),
		})
		.strict(),
	z
		.object({
			tag: z.literal("timestamp"),
			value: z.string(),
			lexeme: z.string().optional(),
		})
		.strict(),
	z
		.object({
			tag: z.literal("error"),
			code: z.string().min(1).max(64),
			lexeme: z.string().optional(),
		})
		.strict(),
]);

export type CanonicalCell = z.infer<typeof CanonicalCellSchema>;

export const CellTagSchema = z.enum([
	"missing",
	"null",
	"blank",
	"text",
	"boolean",
	"integer",
	"decimal",
	"date",
	"timestamp",
	"error",
]);

export type CellTag = z.infer<typeof CellTagSchema>;

export interface FormulaCellMetadata {
	formula: string;
	cachedCell: CanonicalCell | null;
	sheetId: string;
	address: string;
	dateSystem?: "1900" | "1904";
}

export interface CanonicalRow {
	rid: number;
	locator: SourceLocator;
	cells: Record<string, CanonicalCell>;
}

export function isNullishCell(cell: CanonicalCell | undefined): boolean {
	if (!cell) return true;
	return cell.tag === "missing" || cell.tag === "null" || cell.tag === "blank";
}

/**
 * Exact typed equality for canonical cells (null-safe, tag-preserving).
 */
export function canonicalCellEquals(
	a: CanonicalCell | undefined,
	b: CanonicalCell | undefined,
): boolean {
	if (a === b) return true;
	if (!a || !b) return false;
	if (a.tag !== b.tag) return false;
	switch (a.tag) {
		case "missing":
			return true;
		case "null":
			return b.tag === "null";
		case "blank":
			return b.tag === "blank" && a.lexeme === b.lexeme;
		case "text":
			return b.tag === "text" && a.value === b.value;
		case "boolean":
			return b.tag === "boolean" && a.value === b.value;
		case "integer":
			return b.tag === "integer" && a.value === b.value;
		case "decimal":
			return (
				b.tag === "decimal" &&
				a.value === b.value &&
				(a.unit ?? "") === (b.unit ?? "")
			);
		case "date":
			return b.tag === "date" && a.value === b.value;
		case "timestamp":
			return b.tag === "timestamp" && a.value === b.value;
		case "error":
			return b.tag === "error" && a.code === b.code;
	}
}

/**
 * Stable string key for grouping/deduplication preserving type tags.
 */
export function canonicalCellKey(cell: CanonicalCell | undefined): string {
	if (!cell) return "missing:";
	switch (cell.tag) {
		case "missing":
			return "missing:";
		case "null":
			return "null:";
		case "blank":
			return `blank:${cell.lexeme}`;
		case "text":
			return `text:${cell.value}`;
		case "boolean":
			return `boolean:${cell.value ? "1" : "0"}`;
		case "integer":
			return `integer:${cell.value}`;
		case "decimal":
			return `decimal:${cell.value}:${cell.unit ?? ""}`;
		case "date":
			return `date:${cell.value}`;
		case "timestamp":
			return `timestamp:${cell.value}`;
		case "error":
			return `error:${cell.code}`;
	}
}

/**
 * Human-readable display value for tables/export preview.
 */
export function canonicalCellDisplay(cell: CanonicalCell | undefined): string {
	if (!cell) return "";
	switch (cell.tag) {
		case "missing":
		case "null":
		case "blank":
			return "";
		case "text":
			return cell.value;
		case "boolean":
			return cell.value ? "true" : "false";
		case "integer":
		case "decimal":
		case "date":
		case "timestamp":
			return cell.value;
		case "error":
			return cell.code;
	}
}

/**
 * Parse a finite numeric value from an integer/decimal cell (or numeric string when allowed).
 */
export function canonicalCellToNumber(
	cell: CanonicalCell | undefined,
): number | null {
	if (!cell) return null;
	if (cell.tag === "integer" || cell.tag === "decimal") {
		const n = Number(cell.value);
		return Number.isFinite(n) ? n : null;
	}
	return null;
}

/**
 * Canonical JSON serialization with sorted object keys and preserved array order.
 */
export function canonicalJsonStringify(value: unknown): string {
	if (value === null || typeof value !== "object") {
		return JSON.stringify(value);
	}
	if (Array.isArray(value)) {
		return `[${value.map((item) => canonicalJsonStringify(item)).join(",")}]`;
	}
	const entries = Object.entries(value as Record<string, unknown>)
		.filter(([, v]) => v !== undefined)
		.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
	return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJsonStringify(v)}`).join(",")}}`;
}

/**
 * Deterministic 64-bit hex digest (dual FNV-1a lanes) for synchronous canonical hashing
 * in both browser Web Workers and Node tests without async crypto overhead.
 */
export function canonicalDigestHex(input: string | Uint8Array): string {
	const bytes =
		typeof input === "string" ? new TextEncoder().encode(input) : input;
	let h1 = 0x811c9dc5;
	let h2 = 0x050c5d1f;
	for (let i = 0; i < bytes.length; i++) {
		const b = bytes[i] ?? 0;
		h1 ^= b;
		h1 = Math.imul(h1, 0x01000193);
		h2 ^= b ^ ((i & 0xff) + 1);
		h2 = Math.imul(h2, 0x01000193);
	}
	const p1 = (h1 >>> 0).toString(16).padStart(8, "0");
	const p2 = (h2 >>> 0).toString(16).padStart(8, "0");
	return `${p1}${p2}-${bytes.length.toString(16)}`;
}
