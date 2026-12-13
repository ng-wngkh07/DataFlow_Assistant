import type {
	AiChartFamily,
	AiDashboardChartSpec,
	AiDashboardRequest,
	AiGoalEnum,
	AiPlanRequest,
	AiPlanResponse,
	CardinalityBand,
	MetricBand,
	SampleSizeBand,
} from "./ai-responses.ts";
import {
	type CanonicalRow,
	canonicalCellDisplay,
	canonicalCellKey,
	canonicalDigestHex,
	canonicalJsonStringify,
	isNullishCell,
} from "./canonical.ts";
import { foldVi } from "./column-matcher.ts";
import type { DiagnosticRecord } from "./diagnostics.ts";
import { parseExtractedGenresCell } from "./genres-extract.ts";
import {
	scanTextForMarkupXss,
	scanTextForPromptInjection,
} from "./input-security.ts";
import type { OutlierSummary } from "./outlier.ts";
import type { BusinessOperation, PlanStep } from "./plan.ts";
import type { ColumnDescriptor } from "./worker-protocol.ts";

export type { CardinalityBand, MetricBand, SampleSizeBand };

export function toCardinalityBand(distinctCount: number): CardinalityBand {
	if (distinctCount <= 0) return "zero";
	if (distinctCount === 1) return "single";
	if (distinctCount <= 5) return "low_2_5";
	if (distinctCount <= 20) return "medium_6_20";
	if (distinctCount <= 100) return "high_21_100";
	return "very_high_gt100";
}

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
		if (
			scanTextForPromptInjection(cell.value) ||
			scanTextForMarkupXss(cell.value)
		) {
			continue;
		}
		const normalized = cell.value.normalize("NFC").trim().toLowerCase();
		const mapped = catalog.aliasToToken[normalized];
		if (
			mapped &&
			!scanTextForPromptInjection(mapped) &&
			!scanTextForMarkupXss(mapped)
		) {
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
	goals: AiGoalEnum[];
	columns: AiPlanRequest["columns"];
	bindings: Record<string, string>;
}

export type PrivacySafeDashboardPayload = AiDashboardRequest;

/**
 * Infers allowed AiGoalEnum values strictly from local text patterns, active diagnostics,
 * and schema evidence without ever embedding raw user prompts or data values.
 */
export function inferAiGoalsFromIntentAndDiagnostics(params: {
	rawIntentText: string;
	diagnostics?: readonly DiagnosticRecord[];
	hasDictArrayColumn?: boolean;
}): AiGoalEnum[] {
	const folded = foldVi(params.rawIntentText);
	const goals: AiGoalEnum[] = [];
	const pushGoal = (g: AiGoalEnum) => {
		if (!goals.includes(g) && goals.length < 8) {
			goals.push(g);
		}
	};

	if (/(trung lap|duplicat|dedup|ban ghi giong)/.test(folded)) {
		pushGoal("clean_duplicates");
	}
	if (/(thieu|trong|null|missing|dien|impute|khuyet)/.test(folded)) {
		pushGoal("handle_missing");
	}
	if (/(ngay|date|thoi gian|iso|dmy|mdy)/.test(folded)) {
		pushGoal("normalize_dates");
	}
	if (
		/(tien|currency|vnd|usd|doanh thu|revenue|budget|ngan sach|gia)/.test(
			folded,
		)
	) {
		pushGoal("normalize_currency");
		if (
			/(doanh thu|revenue|phan tich|analysis|loi nhuan|profit)/.test(folded)
		) {
			pushGoal("revenue_analysis");
		}
	}
	if (
		/(khoang trang|trim|viet hoa|viet thuong|chu thuong|chu hoa|case|text)/.test(
			folded,
		)
	) {
		pushGoal("trim_text");
	}
	if (/(ngoai le|outlier|iqr|tukey|p99|bat thuong)/.test(folded)) {
		pushGoal("filter_outliers");
	}
	if (/(gian lan|fraud|kiem tra cheo|reconcil)/.test(folded)) {
		pushGoal("fraud_check");
	}
	if (/(the loai|genre|dict|json|tu dien|mang json|tach ma)/.test(folded)) {
		pushGoal("extract_genres");
	}
	if (
		/(cong thuc|formula|tinh toan|calculated|loi nhuan|margin|profit)/.test(
			folded,
		)
	) {
		pushGoal("derive_formula");
	}
	if (/(tong hop|nhom|group|aggregate|summary|bao cao)/.test(folded)) {
		pushGoal("summarize");
	}

	if (goals.length === 0) {
		for (const d of params.diagnostics ?? []) {
			if (d.family === "TXT07") pushGoal("clean_duplicates");
			if (d.family === "SCH03" || d.family === "SCH05")
				pushGoal("handle_missing");
			if (d.family === "DAT02" || d.family === "DAT03")
				pushGoal("normalize_dates");
			if (d.family === "NUM02" || d.family === "NUM03")
				pushGoal("normalize_currency");
			if (d.family === "TXT01" || d.family === "TXT02") pushGoal("trim_text");
		}
		if (params.hasDictArrayColumn) {
			pushGoal("extract_genres");
		}
	}

	if (goals.length === 0) {
		pushGoal("general_cleaning");
	}

	return goals;
}

/**
 * Builds a strict privacy-safe /api/plan DTO:
 * - Maps real column IDs to session aliases p1..p40 (keeps real IDs & labels local).
 * - Never includes filenames, original labels, raw cell values, PII, or verbatim prompts.
 */
export function buildConsentPlanPayload(params: {
	language: "vi" | "en";
	goals: readonly AiGoalEnum[];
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

export interface ExportChartSpecLocal {
	id: string;
	family: AiChartFamily;
	xColumnId: string;
	yColumnId?: string;
	seriesColumnId?: string;
	aggregation: "sum" | "mean" | "count";
	genreAttribution: "none" | "equal_split" | "primary";
	genreDelimiter?: string;
	topN?: number;
	reasonCode: string;
	titleVi: string;
	titleEn: string;
}

function isNumericColumnDescriptor(col: ColumnDescriptor): boolean {
	return (
		col.inferredType === "integer" ||
		col.inferredType === "decimal" ||
		col.inferredRole === "metric"
	);
}

function detectMultiValueGenreColumn(
	col: ColumnDescriptor,
	rows: readonly CanonicalRow[],
	planSteps?: readonly PlanStep[],
): boolean {
	if (col.derivedFromStepId && planSteps) {
		const step = planSteps.find((s) => s.id === col.derivedFromStepId);
		if (
			step?.op === "extract_code_pattern" &&
			step.strategy.kind === "json_dict_array" &&
			step.strategy.outputMode !== "primary"
		) {
			return true;
		}
	}
	if (col.inferredType !== "text" && col.inferredRole !== "category") {
		return false;
	}
	const labelLower = col.displayLabel.toLowerCase();
	const nameLooksLikeGenre =
		labelLower.includes("genre") ||
		labelLower.includes("the_loai") ||
		labelLower.includes("thể loại");
	if (!nameLooksLikeGenre && !col.derivedFromStepId) {
		return false;
	}
	let checked = 0;
	let multiCount = 0;
	for (const r of rows) {
		const cell = r.cells[col.columnId];
		if (!cell || isNullishCell(cell)) continue;
		checked += 1;
		const parsed = parseExtractedGenresCell(canonicalCellDisplay(cell));
		if (parsed.length > 1) multiCount += 1;
		if (checked >= 40) break;
	}
	return multiCount > 0;
}

/**
 * Builds a strict privacy-safe /api/dashboard DTO tied to a verified run:
 * sends only session aliases p1..p40, roles, types, missing/cardinality bands,
 * derived/multi-genre flags, row-count band, and step operations.
 */
export function buildConsentDashboardPayload(params: {
	language: "vi" | "en";
	columns: readonly ColumnDescriptor[];
	rows: readonly CanonicalRow[];
	planSteps: readonly PlanStep[];
}): {
	payload: AiDashboardRequest;
	aliasToColumnId: Record<string, string>;
	multiValueGenreColumnIds: string[];
	payloadDigest: string;
	byteLength: number;
} {
	const limitedCols = params.columns.slice(0, 40);
	const aliasToColumnId: Record<string, string> = {};
	const multiValueGenreColumnIds: string[] = [];
	const dtoCols: AiDashboardRequest["columns"] = [];

	for (let i = 0; i < limitedCols.length; i++) {
		const col = limitedCols[i];
		if (!col) continue;
		const alias = `p${i + 1}`;
		aliasToColumnId[alias] = col.columnId;

		let missingCount = 0;
		const distinctKeys = new Set<string>();
		const isMultiGenre = detectMultiValueGenreColumn(
			col,
			params.rows,
			params.planSteps,
		);
		if (isMultiGenre) {
			multiValueGenreColumnIds.push(col.columnId);
		}

		for (const r of params.rows) {
			const cell = r.cells[col.columnId];
			if (!cell || isNullishCell(cell)) {
				missingCount += 1;
				continue;
			}
			if (distinctKeys.size <= 105) {
				if (isMultiGenre) {
					for (const token of parseExtractedGenresCell(
						canonicalCellDisplay(cell),
					)) {
						distinctKeys.add(token.toLowerCase());
					}
				} else {
					distinctKeys.add(canonicalCellKey(cell));
				}
			}
		}
		const missingRatio =
			params.rows.length > 0 ? missingCount / params.rows.length : 0;

		dtoCols.push({
			id: alias,
			role: col.inferredRole,
			type: col.inferredType,
			missingBand: toMetricBand(missingRatio),
			cardinalityBand: toCardinalityBand(distinctKeys.size),
			isDerived: Boolean(col.derivedFromStepId),
			isMultiValueGenre: isMultiGenre,
		});
	}

	const toBusinessOp = (op: PlanStep["op"]): BusinessOperation => {
		switch (op) {
			case "deduplicate":
				return "remove_duplicates";
			case "fill_missing":
				return "handle_missing";
			case "normalize_date":
			case "parse_currency":
				return "fix_data_type";
			case "trim_and_case":
			case "standardize_categories":
			case "mask_pii":
				return "trim_and_case";
			case "filter_rows":
			case "winsorize_outliers":
				return "filter_rows";
			case "derive_formula_check":
			case "rename_column":
			case "lookup_join":
				return "create_calculated_column";
			case "extract_code_pattern":
			case "split_column":
				return "extract_code_pattern";
			case "aggregate_group":
				return "group_and_aggregate";
		}
	};

	const stepOps: BusinessOperation[] = params.planSteps
		.filter((s) => s.enabled)
		.slice(0, 32)
		.map((s) => toBusinessOp(s.op));

	const payload: AiDashboardRequest = {
		version: 1,
		language: params.language,
		verified: true,
		rowCountBand: toSampleSizeBand(params.rows.length),
		stepOps,
		columns: dtoCols,
	};

	const canonical = canonicalJsonStringify(payload);
	return {
		payload,
		aliasToColumnId,
		multiValueGenreColumnIds,
		payloadDigest: canonicalDigestHex(canonical),
		byteLength: new TextEncoder().encode(canonical).byteLength,
	};
}

/**
 * Deterministic local fallback dashboard recommendations when offline or when gateway is unavailable/declined.
 */
export function buildLocalFallbackDashboardSpecs(params: {
	columns: readonly ColumnDescriptor[];
	multiValueGenreColumnIds?: readonly string[];
}): ExportChartSpecLocal[] {
	const cols = params.columns;
	if (cols.length === 0) return [];
	const multiSet = new Set(params.multiValueGenreColumnIds ?? []);
	const numericCols = cols.filter(isNumericColumnDescriptor);
	const dateCol = cols.find(
		(c) => c.inferredType === "date" || c.inferredRole === "date",
	);
	const genreCol =
		cols.find(
			(c) => multiSet.has(c.columnId) && c.derivedFromStepId !== undefined,
		) ??
		cols.find((c) => multiSet.has(c.columnId)) ??
		cols.find(
			(c) =>
				c.derivedFromStepId !== undefined &&
				(c.inferredRole === "category" ||
					c.displayLabel.toLowerCase().includes("genre")),
		);
	const catCol =
		genreCol ??
		cols.find((c) => c.inferredRole === "category") ??
		cols.find((c) => c.inferredType === "text" && c.inferredRole !== "id") ??
		cols[0];
	const primaryMetric =
		numericCols.find((c) =>
			/revenue|profit|sales|amount|doanh_thu|loi_nhuan|total/i.test(
				c.displayLabel,
			),
		) ?? numericCols[0];

	const specs: ExportChartSpecLocal[] = [];

	if (catCol) {
		const isGenre = multiSet.has(catCol.columnId);
		const attr = isGenre ? "equal_split" : "none";
		if (primaryMetric) {
			specs.push({
				id: "dash_bar_metric",
				family: "bar",
				xColumnId: catCol.columnId,
				yColumnId: primaryMetric.columnId,
				aggregation: "sum",
				genreAttribution: attr,
				topN: 10,
				reasonCode: isGenre ? "GENRE_EQUAL_SPLIT_SUM" : "CATEGORY_METRIC_SUM",
				titleVi: `${primaryMetric.displayLabel} theo ${catCol.displayLabel}`,
				titleEn: `${primaryMetric.displayLabel} by ${catCol.displayLabel}`,
			});
		}
		specs.push({
			id: "dash_category_count",
			family: isGenre ? "bar" : "donut",
			xColumnId: catCol.columnId,
			aggregation: "count",
			genreAttribution: attr,
			topN: 8,
			reasonCode: isGenre ? "GENRE_FILM_SHARE" : "CATEGORY_SHARE",
			titleVi: isGenre
				? `Số phim theo ${catCol.displayLabel}`
				: `Tỷ trọng ${catCol.displayLabel}`,
			titleEn: isGenre
				? `Distinct films by ${catCol.displayLabel}`
				: `${catCol.displayLabel} share`,
		});
	}

	if (dateCol && primaryMetric) {
		specs.push({
			id: "dash_line_trend",
			family: "line_area",
			xColumnId: dateCol.columnId,
			yColumnId: primaryMetric.columnId,
			aggregation: "sum",
			genreAttribution: "none",
			reasonCode: "TIME_SERIES_METRIC",
			titleVi: `Xu hướng ${primaryMetric.displayLabel} theo ${dateCol.displayLabel}`,
			titleEn: `${primaryMetric.displayLabel} over ${dateCol.displayLabel}`,
		});
	}

	if (primaryMetric) {
		specs.push({
			id: "dash_hist_metric",
			family: "histogram",
			xColumnId: primaryMetric.columnId,
			aggregation: "count",
			genreAttribution: "none",
			reasonCode: "METRIC_DISTRIBUTION",
			titleVi: `Phân phối ${primaryMetric.displayLabel}`,
			titleEn: `Distribution of ${primaryMetric.displayLabel}`,
		});
	}

	return specs.slice(0, 4);
}

/**
 * Resolves strict aliased AI dashboard specifications (`p1..p40`) back to local column IDs
 * and enforces semantic constraints (e.g. multi-genre equal_split attribution & numeric measures).
 */
export function resolveAliasedDashboardCharts(params: {
	specs: readonly AiDashboardChartSpec[];
	aliasToColumnId: Record<string, string>;
	columns: readonly ColumnDescriptor[];
	multiValueGenreColumnIds?: readonly string[];
}): ExportChartSpecLocal[] {
	const colById = new Map(params.columns.map((c) => [c.columnId, c]));
	const multiSet = new Set(params.multiValueGenreColumnIds ?? []);
	const out: ExportChartSpecLocal[] = [];

	for (let i = 0; i < params.specs.length; i++) {
		const spec = params.specs[i];
		if (!spec) continue;
		const xColId = params.aliasToColumnId[spec.xAlias];
		if (!xColId) continue;
		const xCol = colById.get(xColId);
		if (!xCol) continue;

		const yColId = spec.yAlias
			? params.aliasToColumnId[spec.yAlias]
			: undefined;
		if (spec.yAlias && !yColId) continue;
		const yCol = yColId ? colById.get(yColId) : undefined;

		const seriesColId = spec.seriesAlias
			? params.aliasToColumnId[spec.seriesAlias]
			: undefined;
		if (spec.seriesAlias && !seriesColId) continue;

		let family = spec.family;
		let aggregation = spec.aggregation;

		if (family === "histogram" && !isNumericColumnDescriptor(xCol)) {
			family = "bar";
		}
		if (
			family === "scatter" &&
			(!yCol ||
				!isNumericColumnDescriptor(xCol) ||
				!isNumericColumnDescriptor(yCol))
		) {
			continue;
		}
		if (family === "grouped_stacked" && !seriesColId) {
			family = "bar";
		}
		if (
			(aggregation === "sum" || aggregation === "mean") &&
			(!yCol || !isNumericColumnDescriptor(yCol))
		) {
			aggregation = "count";
		}

		const isMultiGenreX = multiSet.has(xCol.columnId);
		if (
			isMultiGenreX &&
			aggregation === "count" &&
			family === "donut" &&
			spec.genreAttribution !== "primary"
		)
			family = "bar";
		const genreAttribution: "none" | "equal_split" | "primary" = isMultiGenreX
			? spec.genreAttribution === "none"
				? "equal_split"
				: spec.genreAttribution
			: "none";

		const ySuffix =
			yCol && aggregation !== "count" ? `${yCol.displayLabel} · ` : "";
		out.push({
			id: `ai_dash_${i + 1}`,
			family,
			xColumnId: xCol.columnId,
			...(yColId && aggregation !== "count" ? { yColumnId: yColId } : {}),
			...(seriesColId && family === "grouped_stacked"
				? { seriesColumnId: seriesColId }
				: {}),
			aggregation,
			genreAttribution,
			...(spec.topN ? { topN: spec.topN } : {}),
			reasonCode: spec.reasonCode,
			titleVi: `${ySuffix}${xCol.displayLabel} (${spec.reasonCode})`,
			titleEn: `${ySuffix}${xCol.displayLabel} (${spec.reasonCode})`,
		});
	}

	return out;
}

/**
 * Deterministic 0-network local planner fallback when offline or gateway returns 429/503/504.
 */
export function buildLocalFallbackPlanProposals(
	req: AiPlanRequest,
): AiPlanResponse {
	const suggestions: AiPlanResponse["suggestions"] = [];
	const wantsGenres = req.goals.includes("extract_genres");
	for (const col of req.columns) {
		if (wantsGenres && (col.role === "category" || col.role === "text")) {
			suggestions.push({
				op: "extract_code_pattern",
				columnAlias: col.id,
				reasonCode: "LOCAL_DICT_GENRES_EXTRACT",
				extractSpec: {
					strategyKind: "json_dict_array",
					key: "name",
					outputMode: "distinct_list",
					delimiter: ", ",
				},
			});
			continue;
		}
		if (col.role === "id" || col.role === "text") {
			suggestions.push({
				op: "trim_and_case",
				columnAlias: col.id,
				reasonCode: "LOCAL_TRIM_NORMALIZE",
			});
		} else if (col.role === "date") {
			suggestions.push({
				op: "fix_data_type",
				columnAlias: col.id,
				reasonCode: "LOCAL_DATE_NORMALIZE",
			});
		} else if (col.missingBand !== "[0,0]") {
			suggestions.push({
				op: "handle_missing",
				columnAlias: col.id,
				reasonCode: "LOCAL_MISSING_CHECK",
			});
		}
	}
	return {
		version: 1,
		requestId: "local",
		proposalId: `local-${canonicalDigestHex(canonicalJsonStringify(req)).slice(0, 10)}`,
		origin: "local_fallback",
		suggestions,
		clarifications: [],
		providerAttempts: 0,
	};
}
