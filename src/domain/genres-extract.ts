export type GenreOutputMode = "distinct_list" | "primary" | "json_array";

export type DictArrayParseErrorCode =
	| "empty_input"
	| "size_limit_exceeded"
	| "depth_limit_exceeded"
	| "item_limit_exceeded"
	| "key_limit_exceeded"
	| "forbidden_key"
	| "duplicate_key"
	| "expected_array"
	| "expected_object"
	| "syntax_error";

export interface ParseDictArrayOptions {
	maxBytes?: number;
	maxDepth?: number;
	maxItems?: number;
	maxKeysPerObject?: number;
}

export type ParseDictArrayResult =
	| {
			ok: true;
			items: Record<string, unknown>[];
	  }
	| {
			ok: false;
			code: DictArrayParseErrorCode;
			reason: string;
	  };

export interface ExtractDictArrayGenresOptions extends ParseDictArrayOptions {
	key?: string;
	outputMode?: GenreOutputMode;
	delimiter?: string;
}

export type ExtractDictArrayGenresResult =
	| {
			ok: true;
			genres: string[];
			value: string | null;
	  }
	| {
			ok: false;
			code: DictArrayParseErrorCode;
			reason: string;
	  };

const DEFAULT_MAX_BYTES = 262_144;
const DEFAULT_MAX_DEPTH = 8;
const DEFAULT_MAX_ITEMS = 256;
const DEFAULT_MAX_KEYS_PER_OBJECT = 64;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

class DictArrayParseFailure extends Error {
	readonly code: DictArrayParseErrorCode;

	constructor(code: DictArrayParseErrorCode, message: string) {
		super(message);
		this.name = "DictArrayParseFailure";
		this.code = code;
	}
}

class SafeDictArrayParser {
	private readonly src: string;
	private readonly len: number;
	private pos = 0;
	private readonly maxDepth: number;
	private readonly maxItems: number;
	private readonly maxKeysPerObject: number;

	constructor(
		src: string,
		options: Required<Omit<ParseDictArrayOptions, "maxBytes">>,
	) {
		this.src = src;
		this.len = src.length;
		this.maxDepth = options.maxDepth;
		this.maxItems = options.maxItems;
		this.maxKeysPerObject = options.maxKeysPerObject;
	}

	parseTopLevel(): Record<string, unknown>[] {
		this.skipWs();
		if (this.pos >= this.len) {
			throw new DictArrayParseFailure("empty_input", "Empty dict array input");
		}
		if (this.src[this.pos] !== "[" && this.src[this.pos] !== "{") {
			throw new DictArrayParseFailure(
				"expected_array",
				"Expected an array or object at top level",
			);
		}
		const arr =
			this.src[this.pos] === "{"
				? [this.parseObject(1)]
				: this.parseArray(1, true);
		this.skipWs();
		if (this.pos < this.len) {
			throw new DictArrayParseFailure(
				"syntax_error",
				`Unexpected trailing character at offset ${this.pos}`,
			);
		}
		return arr as Record<string, unknown>[];
	}

	private skipWs(): void {
		while (this.pos < this.len) {
			const code = this.src.charCodeAt(this.pos);
			if (code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d) {
				this.pos += 1;
			} else {
				break;
			}
		}
	}

	private assertDepth(depth: number): void {
		if (depth > this.maxDepth) {
			throw new DictArrayParseFailure(
				"depth_limit_exceeded",
				`Exceeded maximum nesting depth (${this.maxDepth})`,
			);
		}
	}

	private parseValue(depth: number): unknown {
		this.assertDepth(depth);
		this.skipWs();
		if (this.pos >= this.len) {
			throw new DictArrayParseFailure(
				"syntax_error",
				"Unexpected end of input",
			);
		}
		const ch = this.src[this.pos];
		if (ch === "{") return this.parseObject(depth);
		if (ch === "[") return this.parseArray(depth, false);
		if (ch === '"' || ch === "'") return this.parseString(ch);
		if (ch === "-" || (ch !== undefined && ch >= "0" && ch <= "9")) {
			return this.parseNumber();
		}
		return this.parseKeyword();
	}

	private parseArray(depth: number, requireObjects: boolean): unknown[] {
		this.assertDepth(depth);
		// consume '['
		this.pos += 1;
		this.skipWs();
		const out: unknown[] = [];
		if (this.pos < this.len && this.src[this.pos] === "]") {
			this.pos += 1;
			return out;
		}
		while (true) {
			if (out.length >= this.maxItems) {
				throw new DictArrayParseFailure(
					"item_limit_exceeded",
					`Exceeded maximum array item count (${this.maxItems})`,
				);
			}
			this.skipWs();
			if (requireObjects && this.src[this.pos] !== "{") {
				throw new DictArrayParseFailure(
					"expected_object",
					`Expected dictionary object at item index ${out.length}`,
				);
			}
			const item = requireObjects
				? this.parseObject(depth + 1)
				: this.parseValue(depth + 1);
			out.push(item);
			this.skipWs();
			if (this.pos >= this.len) {
				throw new DictArrayParseFailure("syntax_error", "Unterminated array");
			}
			const next = this.src[this.pos];
			if (next === ",") {
				this.pos += 1;
				continue;
			}
			if (next === "]") {
				this.pos += 1;
				return out;
			}
			throw new DictArrayParseFailure(
				"syntax_error",
				`Expected ',' or ']' at offset ${this.pos}`,
			);
		}
	}

	private parseObject(depth: number): Record<string, unknown> {
		this.assertDepth(depth);
		if (this.src[this.pos] !== "{") {
			throw new DictArrayParseFailure("expected_object", "Expected '{'");
		}
		this.pos += 1;
		this.skipWs();
		const obj: Record<string, unknown> = Object.create(null) as Record<
			string,
			unknown
		>;
		const seenKeys = new Set<string>();
		let keyCount = 0;

		if (this.pos < this.len && this.src[this.pos] === "}") {
			this.pos += 1;
			return obj;
		}

		while (true) {
			if (keyCount >= this.maxKeysPerObject) {
				throw new DictArrayParseFailure(
					"key_limit_exceeded",
					`Exceeded maximum object key count (${this.maxKeysPerObject})`,
				);
			}
			this.skipWs();
			const quote = this.src[this.pos];
			if (quote !== '"' && quote !== "'") {
				throw new DictArrayParseFailure(
					"syntax_error",
					`Expected quoted object key at offset ${this.pos}`,
				);
			}
			const key = this.parseString(quote);
			if (FORBIDDEN_KEYS.has(key)) {
				throw new DictArrayParseFailure(
					"forbidden_key",
					`Forbidden object key "${key}"`,
				);
			}
			if (seenKeys.has(key)) {
				throw new DictArrayParseFailure(
					"duplicate_key",
					`Duplicate object key "${key}"`,
				);
			}
			seenKeys.add(key);
			keyCount += 1;

			this.skipWs();
			if (this.src[this.pos] !== ":") {
				throw new DictArrayParseFailure(
					"syntax_error",
					`Expected ':' after key at offset ${this.pos}`,
				);
			}
			this.pos += 1;

			const value = this.parseValue(depth + 1);
			Object.defineProperty(obj, key, {
				value,
				writable: true,
				enumerable: true,
				configurable: true,
			});

			this.skipWs();
			if (this.pos >= this.len) {
				throw new DictArrayParseFailure("syntax_error", "Unterminated object");
			}
			const next = this.src[this.pos];
			if (next === ",") {
				this.pos += 1;
				continue;
			}
			if (next === "}") {
				this.pos += 1;
				return obj;
			}
			throw new DictArrayParseFailure(
				"syntax_error",
				`Expected ',' or '}' at offset ${this.pos}`,
			);
		}
	}

	private parseString(quote: '"' | "'"): string {
		// consume opening quote
		this.pos += 1;
		let out = "";
		while (this.pos < this.len) {
			const ch = this.src[this.pos];
			if (ch === quote) {
				this.pos += 1;
				return out;
			}
			if (ch === undefined) break;
			const code = ch.charCodeAt(0);
			if (code < 0x20) {
				throw new DictArrayParseFailure(
					"syntax_error",
					`Unescaped control character in string at offset ${this.pos}`,
				);
			}
			if (ch === "\\") {
				this.pos += 1;
				if (this.pos >= this.len) {
					throw new DictArrayParseFailure(
						"syntax_error",
						"Unterminated escape sequence in string",
					);
				}
				const esc = this.src[this.pos];
				this.pos += 1;
				switch (esc) {
					case '"':
						out += '"';
						break;
					case "'":
						out += "'";
						break;
					case "\\":
						out += "\\";
						break;
					case "/":
						out += "/";
						break;
					case "b":
						out += "\b";
						break;
					case "f":
						out += "\f";
						break;
					case "n":
						out += "\n";
						break;
					case "r":
						out += "\r";
						break;
					case "t":
						out += "\t";
						break;
					case "x": {
						if (this.pos + 2 > this.len) {
							throw new DictArrayParseFailure(
								"syntax_error",
								"Incomplete hex escape in string",
							);
						}
						const hex = this.src.slice(this.pos, this.pos + 2);
						if (!/^[0-9a-fA-F]{2}$/.test(hex)) {
							throw new DictArrayParseFailure(
								"syntax_error",
								`Invalid hex escape "\\x${hex}"`,
							);
						}
						out += String.fromCharCode(Number.parseInt(hex, 16));
						this.pos += 2;
						break;
					}
					case "u": {
						if (this.pos + 4 > this.len) {
							throw new DictArrayParseFailure(
								"syntax_error",
								"Incomplete unicode escape in string",
							);
						}
						const hex = this.src.slice(this.pos, this.pos + 4);
						if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
							throw new DictArrayParseFailure(
								"syntax_error",
								`Invalid unicode escape "\\u${hex}"`,
							);
						}
						out += String.fromCharCode(Number.parseInt(hex, 16));
						this.pos += 4;
						break;
					}
					default:
						throw new DictArrayParseFailure(
							"syntax_error",
							`Invalid string escape "\\${esc}"`,
						);
				}
				continue;
			}
			out += ch;
			this.pos += 1;
		}
		throw new DictArrayParseFailure(
			"syntax_error",
			"Unterminated string literal",
		);
	}

	private parseNumber(): number {
		const start = this.pos;
		if (this.src[this.pos] === "-") {
			this.pos += 1;
		}
		if (this.pos >= this.len) {
			throw new DictArrayParseFailure("syntax_error", "Invalid number");
		}
		if (this.src[this.pos] === "0") {
			this.pos += 1;
			const next = this.src[this.pos];
			if (next !== undefined && next >= "0" && next <= "9") {
				throw new DictArrayParseFailure(
					"syntax_error",
					"Leading zeros are not permitted in numbers",
				);
			}
		} else {
			const digitsStart = this.pos;
			while (this.pos < this.len) {
				const ch = this.src[this.pos];
				if (ch !== undefined && ch >= "0" && ch <= "9") {
					this.pos += 1;
				} else {
					break;
				}
			}
			if (this.pos === digitsStart) {
				throw new DictArrayParseFailure(
					"syntax_error",
					`Expected digit at offset ${this.pos}`,
				);
			}
		}
		if (this.src[this.pos] === ".") {
			this.pos += 1;
			const fracStart = this.pos;
			while (this.pos < this.len) {
				const ch = this.src[this.pos];
				if (ch !== undefined && ch >= "0" && ch <= "9") {
					this.pos += 1;
				} else {
					break;
				}
			}
			if (this.pos === fracStart) {
				throw new DictArrayParseFailure(
					"syntax_error",
					`Expected fractional digit at offset ${this.pos}`,
				);
			}
		}
		if (this.src[this.pos] === "e" || this.src[this.pos] === "E") {
			this.pos += 1;
			if (this.src[this.pos] === "+" || this.src[this.pos] === "-") {
				this.pos += 1;
			}
			const expStart = this.pos;
			while (this.pos < this.len) {
				const ch = this.src[this.pos];
				if (ch !== undefined && ch >= "0" && ch <= "9") {
					this.pos += 1;
				} else {
					break;
				}
			}
			if (this.pos === expStart) {
				throw new DictArrayParseFailure(
					"syntax_error",
					`Expected exponent digit at offset ${this.pos}`,
				);
			}
		}
		const numStr = this.src.slice(start, this.pos);
		const num = Number(numStr);
		if (!Number.isFinite(num)) {
			throw new DictArrayParseFailure(
				"syntax_error",
				`Non-finite numeric literal "${numStr}"`,
			);
		}
		return num;
	}

	private parseKeyword(): boolean | null {
		if (
			this.src.startsWith("true", this.pos) ||
			this.src.startsWith("True", this.pos)
		) {
			this.pos += 4;
			return true;
		}
		if (
			this.src.startsWith("false", this.pos) ||
			this.src.startsWith("False", this.pos)
		) {
			this.pos += 5;
			return false;
		}
		if (
			this.src.startsWith("null", this.pos) ||
			this.src.startsWith("None", this.pos)
		) {
			this.pos += 4;
			return null;
		}
		throw new DictArrayParseFailure(
			"syntax_error",
			`Unexpected token at offset ${this.pos}`,
		);
	}
}

function measureUtf8ByteLength(text: string): number {
	return new TextEncoder().encode(text).byteLength;
}

/**
 * Parses either a strict JSON array of objects (`[{"id": 28, "name": "Action"}]`)
 * or a single-quoted Python-style dict array (`[{'id': 28, 'name': 'Action'}]`)
 * using an explicit bounded recursive-descent parser without `eval`.
 */
export function parseDictArrayInput(
	raw: string,
	options: ParseDictArrayOptions = {},
): ParseDictArrayResult {
	const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
	const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
	const maxItems = options.maxItems ?? DEFAULT_MAX_ITEMS;
	const maxKeysPerObject =
		options.maxKeysPerObject ?? DEFAULT_MAX_KEYS_PER_OBJECT;

	if (measureUtf8ByteLength(raw) > maxBytes) {
		return {
			ok: false,
			code: "size_limit_exceeded",
			reason: `Input exceeds maxBytes (${maxBytes})`,
		};
	}

	try {
		const parser = new SafeDictArrayParser(raw, {
			maxDepth,
			maxItems,
			maxKeysPerObject,
		});
		const items = parser.parseTopLevel();
		return { ok: true, items };
	} catch (err) {
		if (err instanceof DictArrayParseFailure) {
			return { ok: false, code: err.code, reason: err.message };
		}
		return {
			ok: false,
			code: "syntax_error",
			reason: err instanceof Error ? err.message : String(err),
		};
	}
}

/**
 * Extracts distinct normalized string values (default key `"name"`) from a dict array
 * for a single film row. Case-insensitive / NFC duplicates within the same film are collapsed,
 * preserving first-seen canonical spelling and order.
 */
export function extractDictArrayGenres(
	raw: string,
	options: ExtractDictArrayGenresOptions = {},
): ExtractDictArrayGenresResult {
	const parsed = parseDictArrayInput(raw, options);
	if (!parsed.ok) {
		return parsed;
	}

	const key = options.key ?? "name";
	const outputMode: GenreOutputMode = options.outputMode ?? "distinct_list";
	const delimiter = options.delimiter ?? ", ";

	const seen = new Set<string>();
	const genres: string[] = [];

	for (const item of parsed.items) {
		if (!Object.hasOwn(item, key)) continue;
		const val = item[key];
		if (typeof val !== "string") continue;
		const normalized = val.normalize("NFC").trim();
		if (normalized.length === 0) continue;
		const dedupeKey = normalized.toLowerCase();
		if (seen.has(dedupeKey)) continue;
		seen.add(dedupeKey);
		genres.push(normalized);
	}

	if (genres.length === 0) {
		return { ok: true, genres: [], value: null };
	}

	if (outputMode === "primary") {
		return { ok: true, genres, value: genres[0] ?? null };
	}
	if (outputMode === "json_array") {
		return { ok: true, genres, value: JSON.stringify(genres) };
	}
	const ambiguous = genres.some(
		(genre) =>
			/[,|]/.test(genre) ||
			genre.startsWith("[") ||
			genre.startsWith("{") ||
			(delimiter && genre.includes(delimiter)),
	);
	return {
		ok: true,
		genres,
		value: ambiguous ? JSON.stringify(genres) : genres.join(delimiter),
	};
}

/**
 * Parses an extracted multi-value genre cell (comma/custom delimited, JSON string array,
 * or raw dict array fallback) into distinct NFC-normalized genre tokens for a single film.
 */
export function parseExtractedGenresCell(
	rawText: string,
	delimiter = ", ",
): string[] {
	const trimmed = rawText.trim();
	if (trimmed.length === 0) return [];

	const rawTokens: string[] = [];
	if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
		try {
			const parsed = JSON.parse(trimmed) as unknown;
			if (Array.isArray(parsed)) {
				let handledAsStrings = true;
				for (const entry of parsed) {
					if (typeof entry === "string") {
						rawTokens.push(entry);
					} else {
						handledAsStrings = false;
						break;
					}
				}
				if (handledAsStrings) {
					return dedupeGenresPreserveOrder(rawTokens);
				}
			}
		} catch {
			// Fall through to safe dict-array parser
		}

		const dictExtracted = extractDictArrayGenres(trimmed, {
			outputMode: "distinct_list",
		});
		return dictExtracted.ok ? dictExtracted.genres : [];
	}

	const splitToken =
		delimiter.length > 0 && trimmed.includes(delimiter)
			? delimiter
			: delimiter.trim().length > 0 && trimmed.includes(delimiter.trim())
				? delimiter.trim()
				: trimmed.includes("|") && !trimmed.includes(",")
					? "|"
					: ",";
	for (const part of trimmed.split(splitToken)) {
		rawTokens.push(part);
	}
	return dedupeGenresPreserveOrder(rawTokens);
}

function dedupeGenresPreserveOrder(tokens: readonly string[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const token of tokens) {
		const normalized = token.normalize("NFC").trim();
		if (normalized.length === 0) continue;
		const key = normalized.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(normalized);
	}
	return out;
}

/**
 * Heuristic detector used by advisory/profiling layers to identify columns containing
 * JSON/Python dict-array genre payloads.
 */
export function looksLikeDictArrayColumn(
	samples: readonly string[],
	key = "name",
): boolean {
	let validNonEmptyArrayCount = 0;
	let matchedKeyCount = 0;
	for (const sample of samples) {
		const trimmed = sample.trim();
		if (!trimmed.startsWith("[") && !trimmed.startsWith("{")) continue;
		const parsed = parseDictArrayInput(trimmed);
		if (!parsed.ok) continue;
		if (parsed.items.length === 0) continue;
		validNonEmptyArrayCount += 1;
		const extracted = extractDictArrayGenres(trimmed, { key });
		if (extracted.ok && extracted.genres.length > 0) {
			matchedKeyCount += 1;
		}
	}
	return validNonEmptyArrayCount > 0 && matchedKeyCount > 0;
}
