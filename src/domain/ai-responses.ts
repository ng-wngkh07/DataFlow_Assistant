import { z } from "zod";
import { CellTagSchema } from "./canonical.ts";
import { BusinessOperationSchema, ColumnRoleSchema } from "./plan.ts";

export const AliasIdSchema = z.string().regex(/^p([1-9]|[1-3]\d|40)$/);

export const MetricBandSchema = z.enum([
	"[0,0]",
	"(0,0.25]",
	"(0.25,0.50]",
	"(0.50,0.75]",
	"(0.75,0.95)",
	"[0.95,1)",
	"[1,1]",
]);
export type MetricBand = z.infer<typeof MetricBandSchema>;

export const SampleSizeBandSchema = z.enum([
	"<20",
	"20-99",
	"100-999",
	">=1000",
]);
export type SampleSizeBand = z.infer<typeof SampleSizeBandSchema>;

export const DistributionShapeSchema = z.enum([
	"constant",
	"skewed_low",
	"skewed_high",
	"balanced",
	"unknown",
]);

export const CardinalityBandSchema = z.enum([
	"zero",
	"single",
	"low_2_5",
	"medium_6_20",
	"high_21_100",
	"very_high_gt100",
]);
export type CardinalityBand = z.infer<typeof CardinalityBandSchema>;

export const AiGoalEnumSchema = z.enum([
	"clean_duplicates",
	"handle_missing",
	"normalize_dates",
	"normalize_currency",
	"trim_text",
	"filter_outliers",
	"revenue_analysis",
	"fraud_check",
	"general_cleaning",
	"extract_genres",
	"derive_formula",
	"summarize",
]);
export type AiGoalEnum = z.infer<typeof AiGoalEnumSchema>;

export const AiFormulaSpecSchema = z
	.object({
		targetLabel: z.string().min(1).max(64).optional(),
		leftAlias: AliasIdSchema,
		operator: z.enum(["+", "-", "*", "/"]),
		rightAlias: AliasIdSchema.optional(),
		rightLiteral: z.number().finite().optional(),
	})
	.strict()
	.refine((s) => s.rightAlias !== undefined || s.rightLiteral !== undefined, {
		message: "Formula spec requires rightAlias or rightLiteral",
	});
export type AiFormulaSpec = z.infer<typeof AiFormulaSpecSchema>;

export const AiExtractSpecSchema = z
	.object({
		strategyKind: z.enum(["json_dict_array", "prefix", "slice", "split"]),
		key: z.string().min(1).max(64).optional(),
		outputMode: z.enum(["distinct_list", "primary", "json_array"]).optional(),
		delimiter: z.string().min(1).max(16).optional(),
		targetLabel: z.string().min(1).max(64).optional(),
	})
	.strict();
export type AiExtractSpec = z.infer<typeof AiExtractSpecSchema>;

export const AiPlanColumnDtoSchema = z
	.object({
		id: AliasIdSchema,
		role: ColumnRoleSchema,
		type: z.string().min(1).max(32),
		missingBand: MetricBandSchema,
		categorySample: z
			.object({
				catalogId: z.string().min(1).max(64),
				tokens: z.array(z.string().min(1).max(64)).max(25),
				coverageBand: MetricBandSchema,
			})
			.strict()
			.optional(),
	})
	.strict();

export const AiPlanRequestSchema = z
	.object({
		version: z.literal(1),
		language: z.enum(["vi", "en"]),
		goals: z.array(AiGoalEnumSchema).min(1).max(8),
		columns: z.array(AiPlanColumnDtoSchema).min(1).max(40),
		bindings: z.record(z.string().max(64), AliasIdSchema),
	})
	.strict();
export type AiPlanRequest = z.infer<typeof AiPlanRequestSchema>;

export const AiPlanSuggestionItemSchema = z
	.object({
		op: BusinessOperationSchema,
		columnAlias: AliasIdSchema,
		reasonCode: z.string().min(1).max(64),
		formulaSpec: AiFormulaSpecSchema.optional(),
		extractSpec: AiExtractSpecSchema.optional(),
	})
	.strict();
export type AiPlanSuggestionItem = z.infer<typeof AiPlanSuggestionItemSchema>;

export const AiPlanResponseSchema = z
	.object({
		version: z.literal(1),
		requestId: z.string().min(1).max(64),
		proposalId: z.string().min(1).max(64),
		origin: z.enum(["primary", "fallback", "local_fallback"]),
		suggestions: z.array(AiPlanSuggestionItemSchema),
		clarifications: z.array(z.string().max(128)),
		providerAttempts: z.number().int().nonnegative(),
	})
	.strict();
export type AiPlanResponse = z.infer<typeof AiPlanResponseSchema>;

export const AiSuggestRequestSchema = z.discriminatedUnion("branch", [
	z
		.object({
			version: z.literal(1),
			language: z.enum(["vi", "en"]),
			goal: AiGoalEnumSchema,
			branch: z.literal("OUTLIER"),
			outlier: z
				.object({
					columnId: AliasIdSchema,
					sampleSizeBand: SampleSizeBandSchema,
					missingBand: MetricBandSchema,
					distributionShape: DistributionShapeSchema,
					tukeyAvailable: z.boolean(),
					p99Available: z.boolean(),
					tukeyRemovalBand: MetricBandSchema,
					p99RemovalBand: MetricBandSchema,
				})
				.strict(),
		})
		.strict(),
	z
		.object({
			version: z.literal(1),
			language: z.enum(["vi", "en"]),
			goal: AiGoalEnumSchema,
			branch: z.literal("PLAN_CHANGE"),
			deltas: z
				.array(
					z
						.object({
							op: BusinessOperationSchema,
							deltaKind: z.enum(["add", "remove", "reorder", "tune"]),
							columnAlias: AliasIdSchema.optional(),
						})
						.strict(),
				)
				.min(1)
				.max(8),
		})
		.strict(),
]);
export type AiSuggestRequest = z.infer<typeof AiSuggestRequestSchema>;

export const PlanChangeRecommendations = z
	.array(
		z
			.object({
				action: z.enum(["keep", "reorder", "tune", "insert_after"]),
				targetOp: BusinessOperationSchema,
				columnAlias: AliasIdSchema.optional(),
				reasonCode: z.string().min(1).max(64),
			})
			.strict(),
	)
	.min(1)
	.max(8);

export const AiSuggestOutlierResponseSchema = z
	.object({
		version: z.literal(1),
		requestId: z.string().min(1).max(64),
		proposalId: z.string().min(1).max(64),
		origin: z.enum(["primary", "fallback", "local_fallback"]),
		recommendedMethod: z.enum(["KEEP", "IQR", "P99", "CUSTOM_REVIEW"]),
		reasonCode: z.string().min(1).max(64),
		providerAttempts: z.number().int().nonnegative(),
	})
	.strict();

export const AiChartFamilySchema = z.enum([
	"line_area",
	"bar",
	"donut",
	"grouped_stacked",
	"histogram",
	"scatter",
]);
export type AiChartFamily = z.infer<typeof AiChartFamilySchema>;

export const AiDashboardColumnDtoSchema = z
	.object({
		id: AliasIdSchema,
		role: ColumnRoleSchema,
		type: CellTagSchema,
		missingBand: MetricBandSchema,
		cardinalityBand: CardinalityBandSchema,
		isDerived: z.boolean(),
		isMultiValueGenre: z.boolean(),
	})
	.strict();

export const AiDashboardRequestSchema = z
	.object({
		version: z.literal(1),
		language: z.enum(["vi", "en"]),
		verified: z.literal(true),
		rowCountBand: SampleSizeBandSchema,
		stepOps: z.array(BusinessOperationSchema).max(32),
		columns: z.array(AiDashboardColumnDtoSchema).min(1).max(40),
	})
	.strict();
export type AiDashboardRequest = z.infer<typeof AiDashboardRequestSchema>;

export const AiDashboardChartSpecSchema = z
	.object({
		family: AiChartFamilySchema,
		xAlias: AliasIdSchema,
		yAlias: AliasIdSchema.optional(),
		seriesAlias: AliasIdSchema.optional(),
		aggregation: z.enum(["sum", "mean", "count"]).default("count"),
		genreAttribution: z
			.enum(["none", "equal_split", "primary"])
			.default("none"),
		topN: z.number().int().positive().max(25).optional(),
		reasonCode: z.string().min(1).max(64),
	})
	.strict();
export type AiDashboardChartSpec = z.infer<typeof AiDashboardChartSpecSchema>;

export const AiDashboardResponseSchema = z
	.object({
		version: z.literal(1),
		requestId: z.string().min(1).max(64),
		proposalId: z.string().min(1).max(64),
		origin: z.enum(["primary", "fallback", "local_fallback"]),
		charts: z.array(AiDashboardChartSpecSchema).max(6),
		providerAttempts: z.number().int().nonnegative(),
	})
	.strict();
export type AiDashboardResponse = z.infer<typeof AiDashboardResponseSchema>;
