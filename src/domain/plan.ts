import { z } from "zod";

/**
 * Nine allowlisted business operations per docs/product/requirements.md (Mục 4).
 */
export const BusinessOperationSchema = z.enum([
	"load_data",
	"remove_duplicates",
	"handle_missing",
	"fix_data_type",
	"trim_and_case",
	"filter_rows",
	"create_calculated_column",
	"extract_code_pattern",
	"group_and_aggregate",
]);

export type BusinessOperation = z.infer<typeof BusinessOperationSchema>;

const AsciiIdSchema = z
	.string()
	.min(1)
	.max(64)
	.regex(/^[A-Za-z0-9_-]+$/);

export const TypedLiteralSchema = z.discriminatedUnion("tag", [
	z.object({ tag: z.literal("text"), value: z.string().max(16384) }).strict(),
	z.object({ tag: z.literal("boolean"), value: z.boolean() }).strict(),
	z
		.object({ tag: z.literal("integer"), value: z.string().regex(/^-?\d+$/) })
		.strict(),
	z
		.object({
			tag: z.literal("decimal"),
			value: z.string().regex(/^-?\d+(\.\d+)?$/),
			unit: z.string().max(32).optional(),
		})
		.strict(),
	z
		.object({
			tag: z.literal("date"),
			value: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
		})
		.strict(),
	z.object({ tag: z.literal("null") }).strict(),
]);

export type TypedLiteral = z.infer<typeof TypedLiteralSchema>;

export const ComparisonOpSchema = z.enum([
	"eq",
	"neq",
	"in",
	"lt",
	"lte",
	"gt",
	"gte",
	"is_null",
	"not_null",
]);

export type FilterPredicate =
	| {
			kind: "compare";
			columnId: string;
			op: "eq" | "neq" | "lt" | "lte" | "gt" | "gte";
			value: TypedLiteral;
	  }
	| {
			kind: "in";
			columnId: string;
			values: TypedLiteral[];
	  }
	| {
			kind: "null_check";
			columnId: string;
			op: "is_null" | "not_null";
	  }
	| {
			kind: "and";
			children: FilterPredicate[];
	  }
	| {
			kind: "or";
			children: FilterPredicate[];
	  }
	| {
			kind: "not";
			child: FilterPredicate;
	  };

export const FilterPredicateSchema: z.ZodType<FilterPredicate> = z.lazy(() =>
	z.discriminatedUnion("kind", [
		z
			.object({
				kind: z.literal("compare"),
				columnId: AsciiIdSchema,
				op: z.enum(["eq", "neq", "lt", "lte", "gt", "gte"]),
				value: TypedLiteralSchema,
			})
			.strict(),
		z
			.object({
				kind: z.literal("in"),
				columnId: AsciiIdSchema,
				values: z.array(TypedLiteralSchema).min(1).max(256),
			})
			.strict(),
		z
			.object({
				kind: z.literal("null_check"),
				columnId: AsciiIdSchema,
				op: z.enum(["is_null", "not_null"]),
			})
			.strict(),
		z
			.object({
				kind: z.literal("and"),
				children: z.array(FilterPredicateSchema).min(1).max(64),
			})
			.strict(),
		z
			.object({
				kind: z.literal("or"),
				children: z.array(FilterPredicateSchema).min(1).max(64),
			})
			.strict(),
		z
			.object({
				kind: z.literal("not"),
				child: FilterPredicateSchema,
			})
			.strict(),
	]),
);

export type FormulaExprAst =
	| { kind: "literal"; value: string }
	| { kind: "column"; columnId: string }
	| { kind: "unary"; op: "+" | "-"; operand: FormulaExprAst }
	| {
			kind: "binary";
			op: "+" | "-" | "*" | "/";
			left: FormulaExprAst;
			right: FormulaExprAst;
	  }
	| { kind: "sum"; args: FormulaExprAst[] };

export const FormulaExprAstSchema: z.ZodType<FormulaExprAst> = z.lazy(() =>
	z.discriminatedUnion("kind", [
		z
			.object({
				kind: z.literal("literal"),
				value: z.string().regex(/^-?\d+(\.\d+)?$/),
			})
			.strict(),
		z.object({ kind: z.literal("column"), columnId: AsciiIdSchema }).strict(),
		z
			.object({
				kind: z.literal("unary"),
				op: z.enum(["+", "-"]),
				operand: FormulaExprAstSchema,
			})
			.strict(),
		z
			.object({
				kind: z.literal("binary"),
				op: z.enum(["+", "-", "*", "/"]),
				left: FormulaExprAstSchema,
				right: FormulaExprAstSchema,
			})
			.strict(),
		z
			.object({
				kind: z.literal("sum"),
				args: z.array(FormulaExprAstSchema).min(1).max(64),
			})
			.strict(),
	]),
);

export const UnknownPolicySchema = z.enum(["keep", "drop"]);
export type UnknownPolicy = z.infer<typeof UnknownPolicySchema>;

export const PlanStepSchema = z.discriminatedUnion("op", [
	z
		.object({
			id: AsciiIdSchema,
			enabled: z.boolean().default(true),
			op: z.literal("deduplicate"),
			mode: z.enum(["whole_row", "key"]),
			columnIds: z.array(AsciiIdSchema).max(32).optional(),
			fuzzy: z.boolean().optional(),
			keep: z.enum(["first_source", "most_complete"]).default("first_source"),
			incompleteKey: z.literal("keep"),
		})
		.strict(),
	z
		.object({
			id: AsciiIdSchema,
			enabled: z.boolean().default(true),
			op: z.literal("fill_missing"),
			columnId: AsciiIdSchema,
			source: z.discriminatedUnion("kind", [
				z
					.object({ kind: z.literal("literal"), value: TypedLiteralSchema })
					.strict(),
				z
					.object({
						kind: z.literal("statistic"),
						stat: z.enum(["median", "mean"]),
						scale: z.number().int().min(0).max(8).default(2),
					})
					.strict(),
			]),
		})
		.strict(),
	z
		.object({
			id: AsciiIdSchema,
			enabled: z.boolean().default(true),
			op: z.literal("normalize_date"),
			columnId: AsciiIdSchema,
			inputFormat: z.enum(["ISO", "DMY", "MDY", "EXCEL_1900", "EXCEL_1904"]),
			onInvalid: z.literal("keep_and_flag"),
		})
		.strict(),
	z
		.object({
			id: AsciiIdSchema,
			enabled: z.boolean().default(true),
			op: z.literal("parse_currency"),
			columnId: AsciiIdSchema,
			locale: z.enum(["vi-VN", "en-US"]),
			currency: z.string().min(1).max(12),
			scale: z.number().int().min(0).max(6).default(2),
			rounding: z.enum(["half_up", "half_even"]).default("half_up"),
			onInvalid: z.literal("keep_and_flag"),
		})
		.strict(),
	z
		.object({
			id: AsciiIdSchema,
			enabled: z.boolean().default(true),
			op: z.literal("trim_and_case"),
			columnId: AsciiIdSchema,
			nfc: z.boolean().default(true),
			trim: z.boolean().default(true),
			collapseSpaces: z.boolean().default(false),
			casing: z.enum(["none", "lower", "upper", "title"]).default("none"),
			locale: z.enum(["vi-VN", "en-US"]).default("vi-VN"),
		})
		.strict(),
	z
		.object({
			id: AsciiIdSchema,
			enabled: z.boolean().default(true),
			op: z.literal("filter_rows"),
			predicate: FilterPredicateSchema,
			unknownPolicy: UnknownPolicySchema,
		})
		.strict(),
	z
		.object({
			id: AsciiIdSchema,
			enabled: z.boolean().default(true),
			op: z.literal("derive_formula_check"),
			mode: z.enum(["check", "create"]),
			businessRule: z.enum(["DOM03", "DOM08", "DOM10", "DOM12"]).optional(),
			expression: FormulaExprAstSchema,
			targetColumnId: AsciiIdSchema,
			targetLabel: z.string().min(1).max(128).optional(),
			scale: z.number().int().min(0).max(8).default(2),
			tolerance: z.number().nonnegative().default(0),
		})
		.strict(),
	z
		.object({
			id: AsciiIdSchema,
			enabled: z.boolean().default(true),
			op: z.literal("extract_code_pattern"),
			sourceColumnId: AsciiIdSchema,
			targetColumnId: AsciiIdSchema,
			targetLabel: z.string().min(1).max(128).optional(),
			strategy: z.discriminatedUnion("kind", [
				z
					.object({
						kind: z.literal("prefix"),
						length: z.number().int().positive().max(64),
					})
					.strict(),
				z
					.object({
						kind: z.literal("slice"),
						start: z.number().int().nonnegative().max(1024),
						end: z.number().int().positive().max(1024),
					})
					.strict(),
				z
					.object({
						kind: z.literal("split"),
						delimiter: z.string().min(1).max(16),
						index: z.number().int().nonnegative().max(64),
					})
					.strict(),
				z
					.object({
						kind: z.literal("json_dict_array"),
						key: z.string().min(1).max(64).default("name"),
						outputMode: z
							.enum(["distinct_list", "primary", "json_array"])
							.default("distinct_list"),
						delimiter: z.string().min(1).max(16).default(", "),
					})
					.strict(),
			]),
		})
		.strict(),
	z
		.object({
			id: AsciiIdSchema,
			enabled: z.boolean().default(true),
			op: z.literal("aggregate_group"),
			dimension: z
				.object({ kind: z.enum(["currency", "unit"]), columnId: AsciiIdSchema })
				.strict()
				.optional(),
			groupColumnIds: z.array(AsciiIdSchema).min(1).max(8),
			measureColumnId: AsciiIdSchema.optional(),
			aggregation: z.enum([
				"count_rows",
				"count_valid",
				"sum",
				"mean",
				"min",
				"max",
				"median",
			]),
			unit: z.string().max(32).optional(),
			includeMissingGroup: z.boolean().default(true),
		})
		.strict(),
	z
		.object({
			id: AsciiIdSchema,
			enabled: z.boolean().default(true),
			op: z.literal("rename_column"),
			columnId: AsciiIdSchema,
			newLabel: z.string().min(1).max(128),
		})
		.strict(),
	z
		.object({
			id: AsciiIdSchema,
			enabled: z.boolean().default(true),
			op: z.literal("standardize_categories"),
			columnId: AsciiIdSchema,
			mode: z.enum(["key_collision", "explicit_map"]).default("key_collision"),
			mappings: z.record(z.string().max(128), z.string().max(128)).optional(),
			canonicalChoice: z
				.enum(["most_frequent", "first_seen"])
				.default("most_frequent"),
		})
		.strict(),
	z
		.object({
			id: AsciiIdSchema,
			enabled: z.boolean().default(true),
			op: z.literal("winsorize_outliers"),
			columnId: AsciiIdSchema,
			lowerBound: z.number().finite().optional(),
			upperBound: z.number().finite().optional(),
			scale: z.number().int().min(0).max(6).default(2),
		})
		.strict(),
	z
		.object({
			id: AsciiIdSchema,
			enabled: z.boolean().default(true),
			op: z.literal("split_column"),
			sourceColumnId: AsciiIdSchema,
			delimiter: z.string().min(1).max(16),
			targetColumnId: AsciiIdSchema,
			targetLabel: z.string().min(1).max(128).optional(),
			partIndex: z.number().int().min(0).max(32).default(0),
			trimParts: z.boolean().default(true),
		})
		.strict(),
	z
		.object({
			id: AsciiIdSchema,
			enabled: z.boolean().default(true),
			op: z.literal("lookup_join"),
			leftKeyColumnId: AsciiIdSchema,
			rightKeyColumn: z.string().min(1).max(128),
			bringColumns: z.array(z.string().min(1).max(128)).min(1).max(16),
			prefix: z.string().max(32).default("ref_"),
			flagOrphans: z.boolean().default(true),
		})
		.strict(),
	z
		.object({
			id: AsciiIdSchema,
			enabled: z.boolean().default(true),
			op: z.literal("mask_pii"),
			columnId: AsciiIdSchema,
			strategy: z
				.enum(["redact", "partial_mask", "hash_sha256"])
				.default("partial_mask"),
			preserveLast: z.number().int().min(0).max(8).default(4),
			salt: z.string().max(64).default("kndataflow-pii-v1"),
		})
		.strict(),
]);

export function lookupJoinDerivedColId(
	prefix: string,
	colName: string,
): string {
	const raw = `${prefix}${colName}`
		.replace(/[^A-Za-z0-9_]+/g, "_")
		.replace(/^_+|_+$/g, "");
	const safe = /^[A-Za-z]/.test(raw) ? raw : `ref_${raw || "col"}`;
	return safe.slice(0, 64);
}

export type PlanStep = z.infer<typeof PlanStepSchema>;

export const PlanSchema = z
	.object({
		schemaVersion: z.literal(1),
		steps: z.array(PlanStepSchema).max(32),
	})
	.strict();

export type Plan = z.infer<typeof PlanSchema>;

export const ColumnRoleSchema = z.enum([
	"id",
	"date",
	"timestamp",
	"currency",
	"metric",
	"category",
	"text",
	"boolean",
	"unknown",
]);

export type ColumnRole = z.infer<typeof ColumnRoleSchema>;

export const PolicySnapshotSchema = z
	.object({
		version: z.literal(1),
		registryVersion: z.number().int().positive().default(1),
		locale: z.enum(["vi-VN", "en-US"]).default("vi-VN"),
		timezone: z.string().min(1).max(64).default("Asia/Ho_Chi_Minh"),
		referenceDate: z
			.string()
			.regex(/^\d{4}-\d{2}-\d{2}$/)
			.default("2026-11-29"),
		missingTokensByColumn: z
			.record(z.string(), z.array(z.string().max(32)).max(16))
			.default({}),
		boundRules: z
			.array(
				z
					.object({
						code: z.enum([
							"DAT05",
							"DAT07",
							"DAT10",
							"DAT11",
							"NUM01",
							"NUM03",
							"NUM04",
							"DAT08",
							"DAT09",
							"DOM05",
							"DOM07",
							"DOM11",
							"DOM01",
							"DOM06",
							"DOM09",
							"NUM07",
						]),
						column: AsciiIdSchema,
						other: AsciiIdSchema.optional(),
						min: z.string().max(64).optional(),
						max: z.string().max(64).optional(),
					})
					.strict(),
			)
			.max(32)
			.optional(),
		formulaComparison: z.enum(["default", "undecided"]).optional(),
		columnRoles: z.record(z.string(), ColumnRoleSchema).default({}),
		columnUnits: z.record(z.string(), z.string().max(32)).default({}),
		columnTargetTypes: z
			.record(
				z.string(),
				z.enum(["text", "integer", "decimal", "date", "timestamp", "boolean"]),
			)
			.default({}),
		requiredColumns: z.array(AsciiIdSchema).max(100).default([]),
		healthWeights: z
			.object({
				completeness: z.number().nonnegative(),
				uniqueness: z.number().nonnegative(),
				validity: z.number().nonnegative(),
				consistency: z.number().nonnegative(),
			})
			.strict()
			.default({
				completeness: 0.3,
				uniqueness: 0.25,
				validity: 0.3,
				consistency: 0.15,
			}),
		csvFormulaEscape: z.boolean().default(true),
	})
	.strict();

export type PolicySnapshot = z.infer<typeof PolicySnapshotSchema>;

export function createDefaultPolicy(
	overrides?: Partial<PolicySnapshot>,
): PolicySnapshot {
	return PolicySnapshotSchema.parse({
		version: 1,
		...overrides,
	});
}

/**
 * Count depth and total nodes in a FilterPredicate tree to enforce limits (16 depth / 128 nodes).
 */
export function inspectPredicateTree(predicate: FilterPredicate): {
	depth: number;
	nodes: number;
	maxInValues: number;
} {
	switch (predicate.kind) {
		case "compare":
		case "null_check":
			return { depth: 1, nodes: 1, maxInValues: 0 };
		case "in":
			return { depth: 1, nodes: 1, maxInValues: predicate.values.length };
		case "not": {
			const sub = inspectPredicateTree(predicate.child);
			return {
				depth: sub.depth + 1,
				nodes: sub.nodes + 1,
				maxInValues: sub.maxInValues,
			};
		}
		case "and":
		case "or": {
			let maxDepth = 0;
			let totalNodes = 1;
			let maxIn = 0;
			for (const child of predicate.children) {
				const sub = inspectPredicateTree(child);
				if (sub.depth > maxDepth) maxDepth = sub.depth;
				totalNodes += sub.nodes;
				if (sub.maxInValues > maxIn) maxIn = sub.maxInValues;
			}
			return { depth: maxDepth + 1, nodes: totalNodes, maxInValues: maxIn };
		}
	}
}

/**
 * Count depth and total nodes in a FormulaExprAst tree (16 depth / 128 nodes).
 */
export function inspectFormulaAst(ast: FormulaExprAst): {
	depth: number;
	nodes: number;
} {
	switch (ast.kind) {
		case "literal":
		case "column":
			return { depth: 1, nodes: 1 };
		case "unary": {
			const sub = inspectFormulaAst(ast.operand);
			return { depth: sub.depth + 1, nodes: sub.nodes + 1 };
		}
		case "binary": {
			const l = inspectFormulaAst(ast.left);
			const r = inspectFormulaAst(ast.right);
			return {
				depth: Math.max(l.depth, r.depth) + 1,
				nodes: l.nodes + r.nodes + 1,
			};
		}
		case "sum": {
			let maxDepth = 0;
			let totalNodes = 1;
			for (const arg of ast.args) {
				const sub = inspectFormulaAst(arg);
				if (sub.depth > maxDepth) maxDepth = sub.depth;
				totalNodes += sub.nodes;
			}
			return { depth: maxDepth + 1, nodes: totalNodes };
		}
	}
}
