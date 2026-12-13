import type { ColumnDescriptor } from "./worker-protocol.ts";

/**
 * Strips Vietnamese diacritics & folds đ/Đ -> d, lowercased, for accent-insensitive matching.
 */
export function foldVi(input: string): string {
	return input
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.replace(/đ/g, "d")
		.replace(/Đ/g, "D")
		.toLowerCase();
}

export function normalizeColToken(input: string): string {
	return foldVi(input.replace(/([a-z0-9])([A-Z])/g, "$1 $2"))
		.replace(/[_\-\s]+/g, " ")
		.trim();
}

/**
 * Bilingual VI <-> EN synonym groups (accent-folded normalized tokens).
 */
export const SYNONYM_GROUPS: readonly (readonly string[])[] = [
	["age", "tuoi", "do tuoi", "so tuoi"],
	[
		"price",
		"unit price",
		"price per unit",
		"don gia",
		"gia",
		"gia ban",
		"gia don vi",
	],
	["quantity", "qty", "so luong", "sl", "luong hang"],
	[
		"amount",
		"total",
		"total amount",
		"revenue",
		"sales",
		"billing amount",
		"payment value",
		"doanh thu",
		"tong tien",
		"thanh tien",
		"tong cong",
		"so tien",
		"gia tri",
	],
	[
		"cost",
		"freight",
		"freight value",
		"chi phi",
		"gia von",
		"phi van chuyen",
		"phi ship",
	],
	["tax", "vat", "thue"],
	[
		"discount",
		"discount percentage",
		"giam gia",
		"chiet khau",
		"phan tram giam",
	],
	["date", "ngay"],
	["order date", "ngay dat", "ngay ban"],
	["ship date", "ngay giao"],
	["dob", "ngay sinh", "birth date"],
	[
		"name",
		"customer name",
		"ten",
		"ho ten",
		"ten khach hang",
		"ten kh",
		"khach hang",
	],
	[
		"id",
		"code",
		"order id",
		"customer id",
		"product id",
		"ma",
		"ma don",
		"ma kh",
		"ma khach hang",
		"sku",
	],
	["region", "area", "location", "khu vuc", "vung", "mien"],
	["city", "thanh pho"],
	["state", "province", "tinh"],
	["country", "quoc gia"],
	[
		"category",
		"product category",
		"type",
		"group",
		"loai",
		"danh muc",
		"nhom",
		"nhom hang",
		"phan loai",
	],
	["gender", "sex", "gioi tinh", "phai"],
	["status", "trang thai", "tinh trang"],
	["duration", "duration ms", "thoi luong"],
	["rating", "score", "review score", "diem", "danh gia", "xep hang"],
	["email", "mail", "thu dien tu"],
	["phone", "sdt", "so dien thoai", "dien thoai"],
	["salary", "income", "wage", "luong", "thu nhap", "tien luong"],
	["postal code", "zip", "zip code", "ma buu dien", "ma vung"],
];

export interface ColumnMatchCandidate {
	column: ColumnDescriptor;
	score: number;
}

export type ColumnResolution =
	| { status: "resolved"; column: ColumnDescriptor; score: number }
	| { status: "ambiguous"; candidates: ColumnMatchCandidate[] }
	| { status: "unresolved" };

function stripColPrefixNoise(phrase: string): string {
	const cleaned = phrase
		.trim()
		.replace(/^["'`[]+|["'`\]]+$/g, "")
		.trim();
	const stripped = cleaned.replace(
		/^(?:cột|cot|column|trường|truong|field|biến|bien)\s+/i,
		"",
	);
	return stripped.length > 0 ? stripped : cleaned;
}

function escapeRegExp(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsWholePhrase(haystack: string, needle: string): boolean {
	if (needle.length < 2) return false;
	const re = new RegExp(
		`(?:^|[^a-z0-9])${escapeRegExp(needle)}(?:$|[^a-z0-9])`,
		"i",
	);
	return re.test(haystack);
}

function damerauLevenshteinDistance(a: string, b: string): number {
	const m = a.length;
	const n = b.length;
	if (m === 0) return n;
	if (n === 0) return m;
	const stride = n + 1;
	const dp = new Uint16Array((m + 1) * stride);
	for (let i = 0; i <= m; i++) dp[i * stride] = i;
	for (let j = 0; j <= n; j++) dp[j] = j;
	for (let i = 1; i <= m; i++) {
		const rowOff = i * stride;
		const prevRowOff = (i - 1) * stride;
		for (let j = 1; j <= n; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			let val = Math.min(
				(dp[prevRowOff + j] ?? 0) + 1,
				(dp[rowOff + j - 1] ?? 0) + 1,
				(dp[prevRowOff + j - 1] ?? 0) + cost,
			);
			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
				const trans = (dp[(i - 2) * stride + (j - 2)] ?? 0) + cost;
				if (trans < val) val = trans;
			}
			dp[rowOff + j] = val;
		}
	}
	return dp[m * stride + n] ?? Math.max(m, n);
}

/**
 * Normalized Damerau-Levenshtein similarity in [0, 1] for typo-tolerant column matching.
 */
export function fuzzyTokenSimilarity(a: string, b: string): number {
	const maxLen = Math.max(a.length, b.length);
	if (maxLen === 0) return 1;
	return 1 - damerauLevenshteinDistance(a, b) / maxLen;
}

function getColumnNormVariants(col: ColumnDescriptor): string[] {
	const raw = [col.displayLabel, col.sourceLabel, col.columnId];
	const out: string[] = [];
	for (const r of raw) {
		const n = normalizeColToken(r);
		if (n.length > 0 && !out.includes(n)) out.push(n);
	}
	return out;
}

export function scoreColumnAgainstPhrase(
	phrase: string,
	col: ColumnDescriptor,
): number {
	const rawClean = phrase
		.trim()
		.replace(/^["'`[]+|["'`\]]+$/g, "")
		.trim();
	const candidatePhrases = [rawClean];
	const unprefixed = stripColPrefixNoise(rawClean);
	if (unprefixed !== rawClean) candidatePhrases.push(unprefixed);

	let best = 0;

	for (const cand of candidatePhrases) {
		const fc = foldVi(cand);
		const nc = normalizeColToken(cand);
		if (!nc) continue;

		const colFolded = [col.displayLabel, col.sourceLabel, col.columnId].map(
			(v) => foldVi(v.trim()),
		);
		if (colFolded.some((v) => v === fc)) {
			best = Math.max(best, 100);
			continue;
		}

		const colNorms = getColumnNormVariants(col);
		if (colNorms.some((v) => v === nc)) {
			best = Math.max(best, 95);
			continue;
		}

		// Token / word-boundary containment
		const phraseTokens = nc.split(" ").filter((t) => t.length >= 2);
		for (const cn of colNorms) {
			const colTokens = cn.split(" ").filter((t) => t.length >= 2);
			if (
				phraseTokens.length > 0 &&
				phraseTokens.every((t) => colTokens.includes(t))
			) {
				const coverage = phraseTokens.length / Math.max(1, colTokens.length);
				best = Math.max(best, Math.round(80 + coverage * 10));
			} else if (containsWholePhrase(cn, nc) && nc.length >= 3) {
				best = Math.max(best, 82);
			}
		}

		// Synonym group matching
		for (const group of SYNONYM_GROUPS) {
			if (!group.includes(nc)) continue;
			for (const cn of colNorms) {
				if (group.includes(cn)) {
					best = Math.max(best, 75);
				} else if (
					group.some((syn) => syn.length >= 3 && containsWholePhrase(cn, syn))
				) {
					best = Math.max(best, 70);
				}
			}
		}

		// Token Jaccard overlap (for multi-word partial matches)
		if (phraseTokens.length >= 2) {
			for (const cn of colNorms) {
				const colTokens = cn.split(" ").filter((t) => t.length >= 1);
				if (colTokens.length === 0) continue;
				const inter = phraseTokens.filter((t) => colTokens.includes(t)).length;
				const union = new Set([...phraseTokens, ...colTokens]).size;
				const jaccard = union > 0 ? inter / union : 0;
				if ((inter >= 2 && jaccard >= 0.5) || jaccard >= 0.65) {
					best = Math.max(best, Math.round(55 + jaccard * 10));
				}
			}
		}

		// Typo-tolerant fuzzy similarity against column variants & synonym tokens
		if (best < 70 && nc.length >= 4) {
			const checkFuzzy = (target: string, capBonus = 1) => {
				if (target.length < 4) return;
				const sim = fuzzyTokenSimilarity(nc, target);
				if (sim >= 0.85) {
					const score = Math.min(
						74,
						Math.round((62 + (sim - 0.85) * 80) * capBonus),
					);
					best = Math.max(best, score);
				}
			};
			for (const cn of colNorms) {
				checkFuzzy(cn, 1);
			}
			if (best < 70) {
				for (const group of SYNONYM_GROUPS) {
					const matchedGroup = colNorms.some(
						(cn) =>
							group.includes(cn) ||
							group.some(
								(syn) => syn.length >= 3 && containsWholePhrase(cn, syn),
							),
					);
					if (!matchedGroup) continue;
					for (const syn of group) {
						checkFuzzy(syn, 0.96);
					}
				}
			}
		}
	}

	return best;
}

export function resolveColumnPhrase(
	phrase: string,
	columns: readonly ColumnDescriptor[],
): ColumnResolution {
	if (!phrase.trim() || columns.length === 0) {
		return { status: "unresolved" };
	}

	const scored: ColumnMatchCandidate[] = [];
	for (const col of columns) {
		const score = scoreColumnAgainstPhrase(phrase, col);
		if (score >= 55) {
			scored.push({ column: col, score });
		}
	}

	if (scored.length === 0) {
		return { status: "unresolved" };
	}

	scored.sort(
		(a, b) =>
			b.score - a.score ||
			a.column.displayLabel.length - b.column.displayLabel.length,
	);

	const top = scored[0];
	if (!top) return { status: "unresolved" };
	const second = scored[1];

	if (top.score >= 95 && (!second || second.score < 95)) {
		return { status: "resolved", column: top.column, score: top.score };
	}

	if (second && top.score - second.score <= 5) {
		const tied = scored.filter((c) => top.score - c.score <= 5);
		return { status: "ambiguous", candidates: tied };
	}

	if (top.score >= 70) {
		return { status: "resolved", column: top.column, score: top.score };
	}

	if (scored.length >= 2) {
		return { status: "ambiguous", candidates: scored };
	}

	return top.score >= 60
		? { status: "resolved", column: top.column, score: top.score }
		: { status: "unresolved" };
}

export interface ClauseColumnMention {
	column: ColumnDescriptor;
	pos: number;
	score: number;
	matchedText: string;
}

/**
 * Finds all columns explicitly or synonymously mentioned in a clause,
 * preferring direct exact/normalized matches over synonym matches, then earlier position.
 */
export function findClauseColumnMentions(
	clause: string,
	columns: readonly ColumnDescriptor[],
): ClauseColumnMention[] {
	const folded = foldVi(clause);
	const normalizedClause = normalizeColToken(clause);
	const hits: ClauseColumnMention[] = [];

	for (const col of columns) {
		const directVariants = [
			{ text: col.displayLabel, score: 100 },
			{ text: col.sourceLabel, score: 98 },
			{ text: col.columnId, score: 96 },
			{ text: normalizeColToken(col.displayLabel), score: 94 },
			{ text: normalizeColToken(col.sourceLabel), score: 92 },
		].filter((v) => v.text.trim().length >= 2);

		let bestPos = Number.POSITIVE_INFINITY;
		let bestScore = 0;
		let bestMatched = "";

		for (const variant of directVariants) {
			const fc = foldVi(variant.text.trim());
			const re = new RegExp(
				`(?:^|[^a-z0-9_])${escapeRegExp(fc)}(?:$|[^a-z0-9_])`,
				"i",
			);
			const m1 = re.exec(folded);
			const m2 = m1 ? null : re.exec(normalizedClause);
			const m = m1 ?? m2;
			if (m) {
				const matchOffset =
					m.index + (m[0].length > fc.length && !m[0].startsWith(fc) ? 1 : 0);
				if (
					variant.score > bestScore ||
					(variant.score === bestScore && matchOffset < bestPos)
				) {
					bestScore = variant.score;
					bestPos = matchOffset;
					bestMatched = fc;
				}
			}
		}

		// Synonym fallback when no direct label match hit
		if (bestScore === 0) {
			const colNorms = getColumnNormVariants(col);
			for (const group of SYNONYM_GROUPS) {
				const colExactInGroup = colNorms.some((cn) => group.includes(cn));
				const colPartialInGroup =
					!colExactInGroup &&
					group.some((syn) =>
						colNorms.some(
							(cn) => syn.length >= 3 && containsWholePhrase(cn, syn),
						),
					);
				if (!colExactInGroup && !colPartialInGroup) continue;

				const synScore = colExactInGroup ? 75 : 70;
				for (const syn of group) {
					if (syn.length < 3) continue;
					const re = new RegExp(
						`(?:^|[^a-z0-9_])${escapeRegExp(syn)}(?:$|[^a-z0-9_])`,
						"i",
					);
					const m = re.exec(normalizedClause) ?? re.exec(folded);
					if (m) {
						if (
							synScore > bestScore ||
							(synScore === bestScore && m.index < bestPos)
						) {
							bestScore = synScore;
							bestPos = m.index;
							bestMatched = syn;
						}
					}
				}
			}
		}

		if (bestScore > 0 && bestPos < Number.POSITIVE_INFINITY) {
			hits.push({
				column: col,
				pos: bestPos,
				score: bestScore,
				matchedText: bestMatched,
			});
		}
	}

	hits.sort(
		(a, b) =>
			b.score - a.score ||
			a.pos - b.pos ||
			b.matchedText.length - a.matchedText.length,
	);
	return hits;
}
