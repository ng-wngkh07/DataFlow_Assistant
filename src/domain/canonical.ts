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

const SHA256_K = new Uint32Array([
	0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
	0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
	0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
	0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
	0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
	0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
	0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
	0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
	0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
	0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
	0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/**
 * Synchronous FIPS 180-4 SHA-256 hex digest (bit-for-bit parity with DuckDB sha256()).
 */
export function sha256Hex(input: string | Uint8Array): string {
	const msg =
		typeof input === "string" ? new TextEncoder().encode(input) : input;
	const bitLen = msg.length * 8;
	const paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
	const buf = new Uint8Array(paddedLen);
	buf.set(msg);
	buf[msg.length] = 0x80;
	const view = new DataView(buf.buffer);
	view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
	view.setUint32(paddedLen - 4, bitLen >>> 0, false);

	const h = new Uint32Array([
		0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
		0x1f83d9ab, 0x5be0cd19,
	]);
	const w = new Uint32Array(64);
	const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

	for (let off = 0; off < paddedLen; off += 64) {
		for (let i = 0; i < 16; i++) {
			w[i] = view.getUint32(off + i * 4, false);
		}
		for (let i = 16; i < 64; i++) {
			const w15 = w[i - 15] ?? 0;
			const w2 = w[i - 2] ?? 0;
			const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
			const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
			w[i] = ((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0;
		}
		let a = h[0] ?? 0;
		let b = h[1] ?? 0;
		let c = h[2] ?? 0;
		let d = h[3] ?? 0;
		let e = h[4] ?? 0;
		let f = h[5] ?? 0;
		let g = h[6] ?? 0;
		let hh = h[7] ?? 0;
		for (let i = 0; i < 64; i++) {
			const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
			const ch = (e & f) ^ (~e & g);
			const temp1 = (hh + S1 + ch + (SHA256_K[i] ?? 0) + (w[i] ?? 0)) >>> 0;
			const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
			const maj = (a & b) ^ (a & c) ^ (b & c);
			const temp2 = (S0 + maj) >>> 0;
			hh = g;
			g = f;
			f = e;
			e = (d + temp1) >>> 0;
			d = c;
			c = b;
			b = a;
			a = (temp1 + temp2) >>> 0;
		}
		h[0] = ((h[0] ?? 0) + a) >>> 0;
		h[1] = ((h[1] ?? 0) + b) >>> 0;
		h[2] = ((h[2] ?? 0) + c) >>> 0;
		h[3] = ((h[3] ?? 0) + d) >>> 0;
		h[4] = ((h[4] ?? 0) + e) >>> 0;
		h[5] = ((h[5] ?? 0) + f) >>> 0;
		h[6] = ((h[6] ?? 0) + g) >>> 0;
		h[7] = ((h[7] ?? 0) + hh) >>> 0;
	}
	return Array.from(h, (v) => v.toString(16).padStart(8, "0")).join("");
}

/**
 * Deterministic PII masking shared identically across JS compiler, DuckDB columnar, and SQL export.
 */
export function maskPiiValue(
	value: string,
	strategy: "redact" | "partial_mask" | "hash_sha256",
	preserveLast: number,
	salt: string,
): string {
	if (strategy === "redact") return "[REDACTED]";
	if (strategy === "hash_sha256") {
		return `pii_${sha256Hex(`${salt}:${value}`).slice(0, 16)}`;
	}
	const trimmed = value.trim();
	const emailMatch = /^([^@\s]+)@([^@\s]+\.[^@\s]+)$/.exec(trimmed);
	if (emailMatch) {
		const local = Array.from(emailMatch[1] ?? "");
		const first = local[0] ?? "*";
		return `${first}***@${emailMatch[2]}`;
	}
	const chars = Array.from(value);
	if (chars.length <= preserveLast || preserveLast <= 0) {
		return "*".repeat(chars.length);
	}
	const maskedCount = chars.length - preserveLast;
	return `${"*".repeat(maskedCount)}${chars.slice(maskedCount).join("")}`;
}
