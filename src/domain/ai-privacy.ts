import {
	type CanonicalRow,
	canonicalDigestHex,
	canonicalJsonStringify,
	isNullishCell,
} from "./canonical.ts";
import type { OutlierSummary } from "./outlier.ts";
import type { ColumnRole } from "./plan.ts";
import type { ColumnDescriptor } from "./worker-protocol.ts";

export type MetricBand =
	| "[0,0]"
	| "(0,0.25]"
	| "(0.25,0.50]"
	| "(0.50,0.75]"
	| "(0.75,0.95)"
	| "[0.95,1)"
	| "[1,1]";

export type SampleSizeBand = "<20" | "20-99" | "100-999" | ">=1000";

export function toMetricBand(ratio: number): MetricBand {
	if (ratio <= 0) return "[0,0]";
	if (ratio <= 0.25) return "(0,0.25]";
	if (ratio <= 0.5) return "(0.25,0.50]";
	if (ratio <= 0.75) return "(0.50,0.75]";
	if (ratio < 0.95) return "(0.75,0.95)";
	if (ratio < 1) return "[0.95,1)";
	return "[1,1]";
}

export function toSampleSizeBand(n: number): SampleSizeBand {
	if (n < 20) return "<20";
	if (n < 100) return "20-99";
	if (n < 1000) return "100-999";
	return ">=1000";
}

export interface RegisteredPublicCatalog {
	catalogId: string;
	/** Maps normalized lowercase alias -> canonical public token */
	aliasToToken: Record<string, string>;
}

/**
 * Built-in bilingual public categorical alias catalog (non-PII order statuses, channels, etc.).
 */
export const DEFAULT_PUBLIC_STATUS_CATALOG: RegisteredPublicCatalog = {
	catalogId: "public_order_status_v1",
	aliasToToken: {
		cancelled: "CANCELLED",
		canceled: "CANCELLED",
		"đã hủy": "CANCELLED",
		void: "CANCELLED",
		completed: "COMPLETED",
		"hoàn tất": "COMPLETED",
		done: "COMPLETED",
		pending: "PENDING",
		"chờ xử lý": "PENDING",
		refunded: "REFUNDED",
		"hoàn tiền": "REFUNDED",
	},
};

export interface AdaptiveCategorySampleResult {
	catalogId: string;
	tokens: string[];
	totalNonMissing: number;
	coveredCount: number;
	observedCoverage: number;
	coverageBand: MetricBand;
	rareLocalAliasesFound: string[];
}

/**
 * Computes Adaptive Coverage categorical sample per docs/algorithms/ai-assistance.md (T15, F07):
 * - Counts across FULL column scope (not bounded to preview).
 * - Keeps text '0' distinct from numeric 0.
 * - Sorts by descending frequency then ascending ASCII token.
 * - Stops as soon as coverage >= 95% OR 25 tokens reached.
 */
export function computeAdaptiveCategorySample(
	rows: readonly CanonicalRow[],
	columnId: string,
	catalog: RegisteredPublicCatalog,
): AdaptiveCategorySampleResult {
	let totalNonMissing = 0;
	const tokenCounts = new Map<string, number>();
	const rareLocalAliases = new Set<string>();

	for (const row of rows) {
		const cell = row.cells[columnId];
		if (!cell || isNullishCell(cell)) continue;
		totalNonMissing += 1;

		// Text '0' vs integer 0 stay distinct: only tag === 'text' matches text catalog tokens
		if (cell.tag !== "text") continue;
		const normalized = cell.value.normalize("NFC").trim().toLowerCase();
		const mapped = catalog.aliasToToken[normalized];
		if (mapped) {
			tokenCounts.set(mapped, (tokenCounts.get(mapped) ?? 0) + 1);
			if (normalized !== mapped.toLowerCase()) {
				rareLocalAliases.add(cell.value.trim());
			}
		}
	}

	if (totalNonMissing === 0) {
		return {
			catalogId: catalog.catalogId,
			tokens: [],
			totalNonMissing: 0,
			coveredCount: 0,
			observedCoverage: 0,
			coverageBand: "[0,0]",
			rareLocalAliasesFound: [],
		};
	}

	const sorted = [...tokenCounts.entries()].sort(
		([tokA, cntA], [tokB, cntB]) => {
			if (cntB !== cntA) return cntB - cntA;
			return tokA < tokB ? -1 : tokA > tokB ? 1 : 0;
		},
	);

	const selectedTokens: string[] = [];
	let coveredCount = 0;

	for (const [token, count] of sorted) {
		if (selectedTokens.length >= 25) break;
		selectedTokens.push(token);
		coveredCount += count;
		if (coveredCount / totalNonMissing >= 0.95) break;
	}

	const observedCoverage = coveredCount / totalNonMissing;
	return {
		catalogId: catalog.catalogId,
		tokens: selectedTokens,
		totalNonMissing,
		coveredCount,
		observedCoverage,
		coverageBand: toMetricBand(observedCoverage),
		rareLocalAliasesFound: [...rareLocalAliases].sort(),
	};
}

export interface PrivacySafePlanPayload {
	version: 1;
	language: "vi" | "en";
	goals: string[];
	columns: {
		id: string;
		role: ColumnRole;
		type: string;
		missingBand: MetricBand;
		categorySample?: {
			catalogId: string;
			tokens: string[];
			coverageBand: MetricBand;
		};
	}[];
	bindings: Record<string, string>;
}

/**
 * Builds a strict privacy-safe /api/plan DTO:
 * - Maps real column IDs to session aliases p1..p40 (keeps real IDs & labels local).
 * - Never includes filenames, original labels, raw cell values, PII, or verbatim prompts.
 */
export function buildConsentPlanPayload(params: {
	language: "vi" | "en";
	goals: string[];
	columns: readonly ColumnDescriptor[];
	rows: readonly CanonicalRow[];
	includeCategorySampleFor?: Record<string, RegisteredPublicCatalog>;
}): {
	payload: PrivacySafePlanPayload;
	aliasToColumnId: Record<string, string>;
	payloadDigest: string;
	byteLength: number;
} {
	const limitedCols = params.columns.slice(0, 40);
	const aliasToColumnId: Record<string, string> = {};
	const dtoCols: PrivacySafePlanPayload["columns"] = [];

	for (let i = 0; i < limitedCols.length; i++) {
		const col = limitedCols[i];
		if (!col) continue;
		const alias = `p${i + 1}`;
		aliasToColumnId[alias] = col.columnId;

		let missingCount = 0;
		for (const r of params.rows) {
			if (isNullishCell(r.cells[col.columnId])) missingCount += 1;
		}
		const missingRatio =
			params.rows.length > 0 ? missingCount / params.rows.length : 0;

		const catalog = params.includeCategorySampleFor?.[col.columnId];
		// Never send category sample for ID/PII columns
		const allowSample =
			catalog && col.inferredRole !== "id" && col.inferredRole !== "text";
		const sample = allowSample
			? computeAdaptiveCategorySample(params.rows, col.columnId, catalog)
			: undefined;

		dtoCols.push({
			id: alias,
			role: col.inferredRole,
			type: col.inferredType,
			missingBand: toMetricBand(missingRatio),
			...(sample && sample.tokens.length > 0
				? {
						categorySample: {
							catalogId: sample.catalogId,
							tokens: sample.tokens,
							coverageBand: sample.coverageBand,
						},
					}
				: {}),
		});
	}

	const payload: PrivacySafePlanPayload = {
		version: 1,
		language: params.language,
		goals: params.goals.slice(0, 8),
		columns: dtoCols,
		bindings: {},
	};

	const canonical = canonicalJsonStringify(payload);
	return {
		payload,
		aliasToColumnId,
		payloadDigest: canonicalDigestHex(canonical),
		byteLength: new TextEncoder().encode(canonical).byteLength,
	};
}

/**
 * Builds a strict privacy-safe /api/suggest OUTLIER payload (no exact min/max/quantiles sent).
 */
export function buildConsentOutlierSuggestPayload(params: {
	language: "vi" | "en";
	goal: "revenue_analysis" | "fraud_check" | "general_cleaning";
	columnAlias: string;
	summary: OutlierSummary;
	tukeyRemovalRatio: number;
	p99RemovalRatio: number;
}) {
	const payload = {
		version: 1 as const,
		language: params.language,
		goal: params.goal,
		branch: "OUTLIER" as const,
		outlier: {
			columnId: params.columnAlias,
			sampleSizeBand: toSampleSizeBand(params.summary.n),
			missingBand: toMetricBand(
				params.summary.n + params.summary.unknownCount > 0
					? params.summary.unknownCount /
							(params.summary.n + params.summary.unknownCount)
					: 0,
			),
			distributionShape: params.summary.distributionShape,
			tukeyAvailable: params.summary.tukeyAvailable,
			p99Available: params.summary.p99Available,
			tukeyRemovalBand: toMetricBand(params.tukeyRemovalRatio),
			p99RemovalBand: toMetricBand(params.p99RemovalRatio),
		},
	};
	const canonical = canonicalJsonStringify(payload);
	return {
		payload,
		payloadDigest: canonicalDigestHex(canonical),
		byteLength: new TextEncoder().encode(canonical).byteLength,
	};
}
