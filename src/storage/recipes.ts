import { z } from "zod";
import {
	type ColumnDescriptor,
	ColumnRoleSchema,
	createFault,
	type Fault,
	type FilterPredicate,
	type FormulaExprAst,
	type Plan,
	type PlanStep,
	scanObjectDeepForPromptInjection,
	type TypedLiteral,
} from "../domain/index.ts";

/**
 * Versioned Recipe schema per docs/product/recipes.md (T10, T21).
 * Never stores filenames, raw cell values, original column labels, PII, prompts, or API keys.
 */
export const RecipeStepTemplateSchema = z
	.object({
		stepId: z.string().min(1).max(64),
		op: z.string().min(1).max(64),
		slotRole: ColumnRoleSchema.optional(),
		secondarySlotRole: ColumnRoleSchema.optional(),
		slotRoles: z.array(ColumnRoleSchema).max(32).optional(),
		config: z.record(z.string(), z.unknown()),
	})
	.strict();

export const RecipeSchema = z
	.object({
		schemaVersion: z.literal(1),
		recipeId: z.string().min(1).max(64),
		name: z.string().min(1).max(128),
		createdAtIso: z.string().min(1).max(64),
		steps: z.array(RecipeStepTemplateSchema).max(32),
	})
	.strict();

export type Recipe = z.infer<typeof RecipeSchema>;
export type RecipeStepTemplate = z.infer<typeof RecipeStepTemplateSchema>;

export interface RecipeRebindDecision {
	stepId: string;
	slotRole: string;
	candidateColumnIds: string[];
}

export interface RecipeRebindResult {
	plan: Plan;
	ambiguousDecisions: RecipeRebindDecision[];
	missingSlots: string[];
}

function makeSlotAllocator(
	colById: ReadonlyMap<string, ColumnDescriptor>,
	slotRoles: z.infer<typeof ColumnRoleSchema>[],
) {
	const slotByCol = new Map<string, string>();
	return (
		columnId: string,
		fallbackRole: z.infer<typeof ColumnRoleSchema> = "unknown",
	): string => {
		const existing = slotByCol.get(columnId);
		if (existing) return existing;
		const token = `$slot${slotRoles.length}`;
		slotByCol.set(columnId, token);
		slotRoles.push(colById.get(columnId)?.inferredRole ?? fallbackRole);
		return token;
	};
}

function serializePredicateSlots(
	pred: FilterPredicate,
	allocSlot: (columnId: string) => string,
): Record<string, unknown> {
	switch (pred.kind) {
		case "compare":
			return {
				kind: "compare",
				slot: allocSlot(pred.columnId),
				op: pred.op,
				value: pred.value,
			};
		case "in":
			return {
				kind: "in",
				slot: allocSlot(pred.columnId),
				values: pred.values,
			};
		case "null_check":
			return {
				kind: "null_check",
				slot: allocSlot(pred.columnId),
				op: pred.op,
			};
		case "not":
			return {
				kind: "not",
				child: serializePredicateSlots(pred.child, allocSlot),
			};
		case "and":
		case "or":
			return {
				kind: pred.kind,
				children: pred.children.map((c) =>
					serializePredicateSlots(c, allocSlot),
				),
			};
	}
}

function rebindPredicateSlots(
	raw: unknown,
	resolvedSlots: readonly (string | undefined)[],
): FilterPredicate | null {
	if (!raw || typeof raw !== "object") return null;
	const obj = raw as Record<string, unknown>;
	const resolveSlot = (slotTok: unknown): string | null => {
		if (typeof slotTok !== "string" || !slotTok.startsWith("$slot"))
			return null;
		const idx = Number(slotTok.slice(5));
		return Number.isInteger(idx) && idx >= 0
			? (resolvedSlots[idx] ?? null)
			: null;
	};
	if (obj.kind === "compare") {
		const cid = resolveSlot(obj.slot);
		if (!cid || !obj.op || !obj.value) return null;
		return {
			kind: "compare",
			columnId: cid,
			op: obj.op as "eq" | "neq" | "lt" | "lte" | "gt" | "gte",
			value: obj.value as TypedLiteral,
		};
	}
	if (obj.kind === "in") {
		const cid = resolveSlot(obj.slot);
		if (!cid || !Array.isArray(obj.values)) return null;
		return {
			kind: "in",
			columnId: cid,
			values: obj.values as TypedLiteral[],
		};
	}
	if (obj.kind === "null_check") {
		const cid = resolveSlot(obj.slot);
		if (!cid || (obj.op !== "is_null" && obj.op !== "not_null")) return null;
		return { kind: "null_check", columnId: cid, op: obj.op };
	}
	if (obj.kind === "not") {
		const child = rebindPredicateSlots(obj.child, resolvedSlots);
		return child ? { kind: "not", child } : null;
	}
	if (
		(obj.kind === "and" || obj.kind === "or") &&
		Array.isArray(obj.children)
	) {
		const children: FilterPredicate[] = [];
		for (const item of obj.children) {
			const bound = rebindPredicateSlots(item, resolvedSlots);
			if (!bound) return null;
			children.push(bound);
		}
		return children.length > 0 ? { kind: obj.kind, children } : null;
	}
	return null;
}

function serializeFormulaSlots(
	ast: FormulaExprAst,
	allocSlot: (
		columnId: string,
		fallback?: z.infer<typeof ColumnRoleSchema>,
	) => string,
): Record<string, unknown> {
	switch (ast.kind) {
		case "literal":
			return { kind: "literal", value: ast.value };
		case "column":
			return { kind: "column", slot: allocSlot(ast.columnId, "metric") };
		case "unary":
			return {
				kind: "unary",
				op: ast.op,
				operand: serializeFormulaSlots(ast.operand, allocSlot),
			};
		case "binary":
			return {
				kind: "binary",
				op: ast.op,
				left: serializeFormulaSlots(ast.left, allocSlot),
				right: serializeFormulaSlots(ast.right, allocSlot),
			};
		case "sum":
			return {
				kind: "sum",
				args: ast.args.map((a) => serializeFormulaSlots(a, allocSlot)),
			};
	}
}

function rebindFormulaSlots(
	raw: unknown,
	resolvedSlots: readonly (string | undefined)[],
): FormulaExprAst | null {
	if (!raw || typeof raw !== "object") return null;
	const obj = raw as Record<string, unknown>;
	if (obj.kind === "literal" && typeof obj.value === "string") {
		return { kind: "literal", value: obj.value };
	}
	if (obj.kind === "column" && typeof obj.slot === "string") {
		const idx = obj.slot.startsWith("$slot") ? Number(obj.slot.slice(5)) : -1;
		const cid =
			Number.isInteger(idx) && idx >= 0 ? resolvedSlots[idx] : undefined;
		return cid ? { kind: "column", columnId: cid } : null;
	}
	if (obj.kind === "unary" && (obj.op === "+" || obj.op === "-")) {
		const operand = rebindFormulaSlots(obj.operand, resolvedSlots);
		return operand ? { kind: "unary", op: obj.op, operand } : null;
	}
	if (
		obj.kind === "binary" &&
		(obj.op === "+" || obj.op === "-" || obj.op === "*" || obj.op === "/")
	) {
		const left = rebindFormulaSlots(obj.left, resolvedSlots);
		const right = rebindFormulaSlots(obj.right, resolvedSlots);
		return left && right ? { kind: "binary", op: obj.op, left, right } : null;
	}
	if (obj.kind === "sum" && Array.isArray(obj.args)) {
		const args: FormulaExprAst[] = [];
		for (const item of obj.args) {
			const bound = rebindFormulaSlots(item, resolvedSlots);
			if (!bound) return null;
			args.push(bound);
		}
		return args.length > 0 ? { kind: "sum", args } : null;
	}
	return null;
}

/**
 * Extracts a privacy-safe Recipe from a normalized Plan by replacing concrete column IDs
 * with role slots and stripping source-bound values.
 */
export function extractRecipeFromPlan(
	plan: Plan,
	columns: readonly ColumnDescriptor[],
	name: string,
	recipeId = `rcp-${Date.now()}`,
): Recipe {
	const colById = new Map(columns.map((c) => [c.columnId, c]));

	const steps: RecipeStepTemplate[] = plan.steps
		.filter((s) => s.enabled !== false)
		.map((step) => {
			let slotRole: z.infer<typeof ColumnRoleSchema> | undefined;
			let secondarySlotRole: z.infer<typeof ColumnRoleSchema> | undefined;
			const slotRoles: z.infer<typeof ColumnRoleSchema>[] = [];
			const allocSlot = makeSlotAllocator(colById, slotRoles);
			const config: Record<string, unknown> = { op: step.op };

			if (
				step.op === "trim_and_case" ||
				step.op === "normalize_date" ||
				step.op === "parse_currency" ||
				step.op === "fill_missing" ||
				step.op === "standardize_categories" ||
				step.op === "winsorize_outliers" ||
				step.op === "rename_column" ||
				step.op === "mask_pii"
			) {
				slotRole = colById.get(step.columnId)?.inferredRole ?? "unknown";
				if (step.op === "trim_and_case") {
					config.nfc = step.nfc;
					config.trim = step.trim;
					config.collapseSpaces = step.collapseSpaces;
					config.casing = step.casing;
					config.locale = step.locale;
				} else if (step.op === "normalize_date") {
					config.inputFormat = step.inputFormat;
				} else if (step.op === "parse_currency") {
					config.locale = step.locale;
					config.currency = step.currency;
					config.scale = step.scale;
					config.rounding = step.rounding;
				} else if (step.op === "fill_missing") {
					config.sourceKind = step.source.kind;
					if (step.source.kind === "statistic") {
						config.stat = step.source.stat;
						config.scale = step.source.scale;
					} else {
						config.literalValue = step.source.value;
					}
				} else if (step.op === "standardize_categories") {
					config.mode = step.mode;
					config.canonicalChoice = step.canonicalChoice;
					if (step.mappings) config.mappings = step.mappings;
				} else if (step.op === "winsorize_outliers") {
					if (step.lowerBound !== undefined)
						config.lowerBound = step.lowerBound;
					if (step.upperBound !== undefined)
						config.upperBound = step.upperBound;
					config.scale = step.scale;
				} else if (step.op === "rename_column") {
					config.newLabel = step.newLabel;
				} else if (step.op === "mask_pii") {
					config.strategy = step.strategy;
					config.preserveLast = step.preserveLast;
					config.salt = step.salt;
				}
			} else if (step.op === "deduplicate") {
				config.mode = step.mode;
				config.fuzzy = step.fuzzy;
				config.keep = step.keep;
				if (step.mode === "key" && step.columnIds?.[0]) {
					slotRole = colById.get(step.columnIds[0])?.inferredRole ?? "id";
				}
			} else if (step.op === "split_column") {
				slotRole = colById.get(step.sourceColumnId)?.inferredRole ?? "text";
				config.delimiter = step.delimiter;
				config.partIndex = step.partIndex;
				config.trimParts = step.trimParts;
				if (step.targetLabel) config.targetLabel = step.targetLabel;
			} else if (step.op === "extract_code_pattern") {
				slotRole = colById.get(step.sourceColumnId)?.inferredRole ?? "text";
				config.strategy = step.strategy;
				if (step.targetLabel) config.targetLabel = step.targetLabel;
			} else if (step.op === "lookup_join") {
				slotRole = colById.get(step.leftKeyColumnId)?.inferredRole ?? "id";
				config.rightKeyColumn = step.rightKeyColumn;
				config.bringColumns = step.bringColumns;
				config.prefix = step.prefix;
				config.flagOrphans = step.flagOrphans;
			} else if (step.op === "filter_rows") {
				config.unknownPolicy = step.unknownPolicy;
				config.predicate = serializePredicateSlots(step.predicate, allocSlot);
			} else if (step.op === "derive_formula_check") {
				config.mode = step.mode;
				if (step.businessRule) config.businessRule = step.businessRule;
				config.scale = step.scale;
				config.tolerance = step.tolerance;
				if (step.targetLabel) config.targetLabel = step.targetLabel;
				config.expression = serializeFormulaSlots(step.expression, allocSlot);
				if (step.mode === "check") {
					secondarySlotRole =
						colById.get(step.targetColumnId)?.inferredRole ?? "metric";
				}
			} else if (step.op === "aggregate_group") {
				config.aggregation = step.aggregation;
				config.includeMissingGroup = step.includeMissingGroup;
				if (step.unit) config.unit = step.unit;
				for (const gid of step.groupColumnIds) {
					allocSlot(gid, "category");
				}
				if (step.measureColumnId) {
					secondarySlotRole =
						colById.get(step.measureColumnId)?.inferredRole ?? "metric";
				}
				if (step.dimension) {
					config.dimensionKind = step.dimension.kind;
					config.dimensionSlot = allocSlot(step.dimension.columnId, "category");
				}
			}

			return {
				stepId: step.id,
				op: step.op,
				...(slotRole ? { slotRole } : {}),
				...(secondarySlotRole ? { secondarySlotRole } : {}),
				...(slotRoles.length > 0 ? { slotRoles } : {}),
				config,
			};
		});

	return {
		schemaVersion: 1,
		recipeId,
		name: name.slice(0, 128),
		createdAtIso: new Date().toISOString(),
		steps,
	};
}

function allocateNonCollidingColId(base: string, usedIds: Set<string>): string {
	const clean = base.replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 56) || "derived";
	let cand = clean;
	let seq = 2;
	while (usedIds.has(cand)) {
		cand = `${clean}_${seq++}`;
	}
	usedIds.add(cand);
	return cand;
}

function resolveSingleSlot(
	stepId: string,
	slotKey: string,
	role: z.infer<typeof ColumnRoleSchema>,
	newColumns: readonly ColumnDescriptor[],
	manualBindings: Record<string, string>,
	ambiguousDecisions: RecipeRebindDecision[],
	missingSlots: string[],
): string | undefined {
	const manual = manualBindings[slotKey] ?? manualBindings[stepId];
	if (manual) return manual;
	const candidates = newColumns.filter((c) => c.inferredRole === role);
	if (candidates.length === 1) return candidates[0]?.columnId;
	if (candidates.length > 1) {
		ambiguousDecisions.push({
			stepId: slotKey,
			slotRole: role,
			candidateColumnIds: candidates.map((c) => c.columnId),
		});
		return undefined;
	}
	missingSlots.push(slotKey);
	return undefined;
}

/**
 * Rebinds a saved Recipe onto a new dataset's columns using role/type matching (never carrying old cN blindly).
 */
export function rebindRecipeToColumns(
	recipe: Recipe,
	newColumns: readonly ColumnDescriptor[],
	manualBindings: Record<string, string> = {},
): RecipeRebindResult {
	const steps: PlanStep[] = [];
	const ambiguousDecisions: RecipeRebindDecision[] = [];
	const missingSlots: string[] = [];
	const usedColIds = new Set(newColumns.map((c) => c.columnId));

	for (const tpl of recipe.steps) {
		let targetColId = manualBindings[tpl.stepId];
		if (!targetColId && tpl.slotRole) {
			targetColId = resolveSingleSlot(
				tpl.stepId,
				tpl.stepId,
				tpl.slotRole,
				newColumns,
				manualBindings,
				ambiguousDecisions,
				missingSlots,
			);
			if (!targetColId) continue;
		}

		let secondaryColId = manualBindings[`${tpl.stepId}:secondary`];
		if (!secondaryColId && tpl.secondarySlotRole) {
			secondaryColId = resolveSingleSlot(
				tpl.stepId,
				`${tpl.stepId}:secondary`,
				tpl.secondarySlotRole,
				newColumns,
				manualBindings,
				ambiguousDecisions,
				missingSlots,
			);
			if (!secondaryColId) continue;
		}

		const resolvedSlotArray: (string | undefined)[] = [];
		let slotArrayOk = true;
		if (tpl.slotRoles && tpl.slotRoles.length > 0) {
			for (let i = 0; i < tpl.slotRoles.length; i++) {
				const slotRole = tpl.slotRoles[i]!;
				const key = `${tpl.stepId}:slot${i}`;
				const manual = manualBindings[key];
				if (manual) {
					resolvedSlotArray.push(manual);
					continue;
				}
				const cands = newColumns.filter((c) => c.inferredRole === slotRole);
				if (cands.length === 1) {
					resolvedSlotArray.push(cands[0]?.columnId);
				} else if (cands.length > 1) {
					ambiguousDecisions.push({
						stepId: key,
						slotRole,
						candidateColumnIds: cands.map((c) => c.columnId),
					});
					slotArrayOk = false;
				} else {
					missingSlots.push(key);
					slotArrayOk = false;
				}
			}
		}
		if (!slotArrayOk) continue;

		if (tpl.op === "deduplicate") {
			const mode =
				tpl.config.mode === "key" && targetColId ? "key" : "whole_row";
			const keep =
				tpl.config.keep === "most_complete" ? "most_complete" : "first_source";
			const fuzzy = Boolean(tpl.config.fuzzy);
			steps.push({
				id: tpl.stepId,
				enabled: true,
				op: "deduplicate",
				mode,
				...(mode === "key" && targetColId ? { columnIds: [targetColId] } : {}),
				keep,
				incompleteKey: "keep",
				...(fuzzy ? { fuzzy: true } : {}),
			});
		} else if (tpl.op === "standardize_categories" && targetColId) {
			steps.push({
				id: tpl.stepId,
				enabled: true,
				op: "standardize_categories",
				columnId: targetColId,
				mode:
					tpl.config.mode === "explicit_map" ? "explicit_map" : "key_collision",
				canonicalChoice:
					tpl.config.canonicalChoice === "first_seen"
						? "first_seen"
						: "most_frequent",
				...(tpl.config.mappings && typeof tpl.config.mappings === "object"
					? { mappings: tpl.config.mappings as Record<string, string> }
					: {}),
			});
		} else if (tpl.op === "winsorize_outliers" && targetColId) {
			steps.push({
				id: tpl.stepId,
				enabled: true,
				op: "winsorize_outliers",
				columnId: targetColId,
				...(typeof tpl.config.lowerBound === "number"
					? { lowerBound: tpl.config.lowerBound }
					: {}),
				...(typeof tpl.config.upperBound === "number"
					? { upperBound: tpl.config.upperBound }
					: {}),
				scale: Number(tpl.config.scale ?? 2),
			});
		} else if (tpl.op === "split_column" && targetColId) {
			const partIndex = Number(tpl.config.partIndex ?? 0);
			steps.push({
				id: tpl.stepId,
				enabled: true,
				op: "split_column",
				sourceColumnId: targetColId,
				delimiter: String(tpl.config.delimiter ?? ","),
				targetColumnId: allocateNonCollidingColId(
					`${targetColId}_part${partIndex + 1}`,
					usedColIds,
				),
				...(typeof tpl.config.targetLabel === "string"
					? { targetLabel: tpl.config.targetLabel }
					: {}),
				partIndex,
				trimParts: Boolean(tpl.config.trimParts ?? true),
			});
		} else if (tpl.op === "extract_code_pattern" && targetColId) {
			const strategy = tpl.config.strategy as Extract<
				PlanStep,
				{ op: "extract_code_pattern" }
			>["strategy"];
			if (strategy && typeof strategy === "object") {
				steps.push({
					id: tpl.stepId,
					enabled: true,
					op: "extract_code_pattern",
					sourceColumnId: targetColId,
					targetColumnId: allocateNonCollidingColId(
						`${targetColId}_extracted`,
						usedColIds,
					),
					...(typeof tpl.config.targetLabel === "string"
						? { targetLabel: tpl.config.targetLabel }
						: {}),
					strategy,
				});
			}
		} else if (tpl.op === "lookup_join" && targetColId) {
			const bring = Array.isArray(tpl.config.bringColumns)
				? tpl.config.bringColumns.filter(
						(v): v is string => typeof v === "string",
					)
				: [];
			if (bring.length > 0 && typeof tpl.config.rightKeyColumn === "string") {
				steps.push({
					id: tpl.stepId,
					enabled: true,
					op: "lookup_join",
					leftKeyColumnId: targetColId,
					rightKeyColumn: tpl.config.rightKeyColumn,
					bringColumns: bring,
					prefix: String(tpl.config.prefix ?? "ref_"),
					flagOrphans: Boolean(tpl.config.flagOrphans ?? true),
				});
			}
		} else if (tpl.op === "trim_and_case" && targetColId) {
			steps.push({
				id: tpl.stepId,
				enabled: true,
				op: "trim_and_case",
				columnId: targetColId,
				nfc: Boolean(tpl.config.nfc ?? true),
				trim: Boolean(tpl.config.trim ?? true),
				collapseSpaces: Boolean(tpl.config.collapseSpaces ?? false),
				casing:
					(tpl.config.casing as "none" | "lower" | "upper" | "title") ?? "none",
				locale: (tpl.config.locale as "vi-VN" | "en-US") ?? "vi-VN",
			});
		} else if (tpl.op === "normalize_date" && targetColId) {
			steps.push({
				id: tpl.stepId,
				enabled: true,
				op: "normalize_date",
				columnId: targetColId,
				inputFormat:
					(tpl.config.inputFormat as
						| "ISO"
						| "DMY"
						| "MDY"
						| "EXCEL_1900"
						| "EXCEL_1904") ?? "DMY",
				onInvalid: "keep_and_flag",
			});
		} else if (tpl.op === "parse_currency" && targetColId) {
			steps.push({
				id: tpl.stepId,
				enabled: true,
				op: "parse_currency",
				columnId: targetColId,
				locale: (tpl.config.locale as "vi-VN" | "en-US") ?? "vi-VN",
				currency: String(tpl.config.currency ?? "VND"),
				scale: Number(tpl.config.scale ?? 2),
				rounding: tpl.config.rounding === "half_even" ? "half_even" : "half_up",
				onInvalid: "keep_and_flag",
			});
		} else if (tpl.op === "fill_missing" && targetColId) {
			if (tpl.config.sourceKind === "literal" && tpl.config.literalValue) {
				steps.push({
					id: tpl.stepId,
					enabled: true,
					op: "fill_missing",
					columnId: targetColId,
					source: {
						kind: "literal",
						value: tpl.config.literalValue as TypedLiteral,
					},
				});
			} else if (tpl.config.sourceKind === "statistic") {
				steps.push({
					id: tpl.stepId,
					enabled: true,
					op: "fill_missing",
					columnId: targetColId,
					source: {
						kind: "statistic",
						stat: (tpl.config.stat as "median" | "mean") ?? "median",
						scale: Number(tpl.config.scale ?? 2),
					},
				});
			}
		} else if (tpl.op === "rename_column" && targetColId) {
			if (typeof tpl.config.newLabel === "string" && tpl.config.newLabel) {
				steps.push({
					id: tpl.stepId,
					enabled: true,
					op: "rename_column",
					columnId: targetColId,
					newLabel: tpl.config.newLabel,
				});
			}
		} else if (tpl.op === "mask_pii" && targetColId) {
			const strategy =
				tpl.config.strategy === "redact" ||
				tpl.config.strategy === "hash_sha256"
					? tpl.config.strategy
					: "partial_mask";
			steps.push({
				id: tpl.stepId,
				enabled: true,
				op: "mask_pii",
				columnId: targetColId,
				strategy,
				preserveLast: Number(tpl.config.preserveLast ?? 4),
				salt: String(tpl.config.salt ?? "kndataflow-pii-v1"),
			});
		} else if (tpl.op === "filter_rows") {
			const predicate = rebindPredicateSlots(
				tpl.config.predicate,
				resolvedSlotArray,
			);
			if (predicate) {
				steps.push({
					id: tpl.stepId,
					enabled: true,
					op: "filter_rows",
					predicate,
					unknownPolicy: tpl.config.unknownPolicy === "drop" ? "drop" : "keep",
				});
			}
		} else if (tpl.op === "derive_formula_check") {
			const expression = rebindFormulaSlots(
				tpl.config.expression,
				resolvedSlotArray,
			);
			const mode = tpl.config.mode === "check" ? "check" : "create";
			const destColId =
				mode === "check"
					? secondaryColId
					: allocateNonCollidingColId(`calc_${tpl.stepId}`, usedColIds);
			if (expression && destColId) {
				steps.push({
					id: tpl.stepId,
					enabled: true,
					op: "derive_formula_check",
					mode,
					...(typeof tpl.config.businessRule === "string"
						? {
								businessRule: tpl.config.businessRule as
									| "DOM03"
									| "DOM08"
									| "DOM10"
									| "DOM12",
							}
						: {}),
					expression,
					targetColumnId: destColId,
					...(typeof tpl.config.targetLabel === "string"
						? { targetLabel: tpl.config.targetLabel }
						: {}),
					scale: Number(tpl.config.scale ?? 2),
					tolerance: Number(tpl.config.tolerance ?? 0),
				});
			}
		} else if (tpl.op === "aggregate_group") {
			const dimSlot =
				typeof tpl.config.dimensionSlot === "string" &&
				tpl.config.dimensionSlot.startsWith("$slot")
					? Number(tpl.config.dimensionSlot.slice(5))
					: -1;
			const groupCols = resolvedSlotArray.filter(
				(cid, idx): cid is string => Boolean(cid) && idx !== dimSlot,
			);
			if (groupCols.length > 0) {
				const dimCol = dimSlot >= 0 ? resolvedSlotArray[dimSlot] : undefined;
				steps.push({
					id: tpl.stepId,
					enabled: true,
					op: "aggregate_group",
					groupColumnIds: groupCols,
					...(secondaryColId ? { measureColumnId: secondaryColId } : {}),
					aggregation:
						(tpl.config.aggregation as Extract<
							PlanStep,
							{ op: "aggregate_group" }
						>["aggregation"]) ?? "count_rows",
					...(typeof tpl.config.unit === "string"
						? { unit: tpl.config.unit }
						: {}),
					includeMissingGroup: Boolean(tpl.config.includeMissingGroup ?? true),
					...(dimCol &&
					(tpl.config.dimensionKind === "currency" ||
						tpl.config.dimensionKind === "unit")
						? {
								dimension: {
									kind: tpl.config.dimensionKind,
									columnId: dimCol,
								},
							}
						: {}),
				});
			}
		}
	}

	return {
		plan: { schemaVersion: 1, steps },
		ambiguousDecisions,
		missingSlots,
	};
}

export interface RecipeStore {
	mode: "indexeddb" | "memory_fallback";
	list(): Promise<{ recipes: Recipe[]; warning?: Fault }>;
	save(
		recipe: Recipe,
	): Promise<
		| { ok: true; mode: "indexeddb" | "memory_fallback"; warning?: Fault }
		| { ok: false; fault: Fault }
	>;
	remove(recipeId: string): Promise<void>;
	parseImported(
		raw: unknown,
	): { ok: true; recipe: Recipe } | { ok: false; fault: Fault };
}

const DB_NAME = "kndataflow_recipes_v1";
const STORE_NAME = "recipes";

function openRecipesDb(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		if (typeof indexedDB === "undefined") {
			reject(new Error("INDEXEDDB_UNAVAILABLE"));
			return;
		}
		const req = indexedDB.open(DB_NAME, 1);
		req.onupgradeneeded = () => {
			const db = req.result;
			if (!db.objectStoreNames.contains(STORE_NAME)) {
				db.createObjectStore(STORE_NAME, { keyPath: "recipeId" });
			}
		};
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error ?? new Error("INDEXEDDB_OPEN_FAILED"));
	});
}

/**
 * Creates a RecipeStore backed by IndexedDB with automatic session-RAM fallback
 * when IndexedDB is disabled/blocked (DF-R09, T10, T21).
 */
export function createRecipeStore(options?: {
	forceStorageBlocked?: boolean;
}): RecipeStore {
	const memory = new Map<string, Recipe>();
	let mode: "indexeddb" | "memory_fallback" =
		options?.forceStorageBlocked || typeof indexedDB === "undefined"
			? "memory_fallback"
			: "indexeddb";

	const storageUnavailableFault = () =>
		createFault({
			code: "STORAGE_UNAVAILABLE",
			reason: "indexeddb_blocked_using_session_fallback",
			phase: "STORAGE",
		});

	return {
		get mode() {
			return mode;
		},

		parseImported(raw: unknown) {
			const parsed = RecipeSchema.safeParse(raw);
			if (!parsed.success) {
				return {
					ok: false,
					fault: createFault({
						code: "RECIPE_INVALID",
						reason: "recipe_schema_or_version_invalid",
						phase: "STORAGE",
						safeArgs: { issueCount: parsed.error.issues.length },
					}),
				};
			}
			return { ok: true, recipe: parsed.data };
		},

		async list() {
			if (mode === "memory_fallback") {
				return {
					recipes: [...memory.values()],
					warning: storageUnavailableFault(),
				};
			}
			try {
				const db = await openRecipesDb();
				const rawList = await new Promise<unknown[]>((resolve, reject) => {
					const tx = db.transaction(STORE_NAME, "readonly");
					const req = tx.objectStore(STORE_NAME).getAll();
					req.onsuccess = () => resolve(req.result as unknown[]);
					req.onerror = () => reject(req.error);
				});
				db.close();
				const valid: Recipe[] = [];
				for (const item of rawList) {
					const p = RecipeSchema.safeParse(item);
					if (p.success) valid.push(p.data);
				}
				return { recipes: valid };
			} catch {
				mode = "memory_fallback";
				return {
					recipes: [...memory.values()],
					warning: storageUnavailableFault(),
				};
			}
		},

		async save(recipe: Recipe) {
			const parsed = RecipeSchema.safeParse(recipe);
			if (!parsed.success) {
				return {
					ok: false,
					fault: createFault({
						code: "RECIPE_INVALID",
						reason: "invalid_recipe_before_save",
						phase: "STORAGE",
					}),
				};
			}
			memory.set(parsed.data.recipeId, parsed.data);
			if (mode === "memory_fallback") {
				return { ok: true, mode, warning: storageUnavailableFault() };
			}
			try {
				const db = await openRecipesDb();
				await new Promise<void>((resolve, reject) => {
					const tx = db.transaction(STORE_NAME, "readwrite");
					tx.objectStore(STORE_NAME).put(parsed.data);
					tx.oncomplete = () => resolve();
					tx.onerror = () => reject(tx.error);
				});
				db.close();
				return { ok: true, mode: "indexeddb" };
			} catch {
				mode = "memory_fallback";
				return { ok: true, mode, warning: storageUnavailableFault() };
			}
		},

		async remove(recipeId: string) {
			memory.delete(recipeId);
			if (mode === "memory_fallback") return;
			try {
				const db = await openRecipesDb();
				await new Promise<void>((resolve, reject) => {
					const tx = db.transaction(STORE_NAME, "readwrite");
					tx.objectStore(STORE_NAME).delete(recipeId);
					tx.oncomplete = () => resolve();
					tx.onerror = () => reject(tx.error);
				});
				db.close();
			} catch {
				mode = "memory_fallback";
			}
		},
	};
}

export const PortableRecipeEnvelopeSchema = z
	.object({
		format: z.literal("kndataflow-recipe"),
		version: z.literal(1),
		recipe: RecipeSchema,
	})
	.strict();

/**
 * Serializes a Recipe into a portable `.kndf.json` file payload.
 */
export function serializeRecipeFile(recipe: Recipe): string {
	return JSON.stringify(
		{
			format: "kndataflow-recipe",
			version: 1,
			recipe,
		},
		null,
		2,
	);
}

/**
 * Parses and validates an untrusted `.kndf.json` recipe file, blocking prompt-injection strings
 * before binding onto any user workspace.
 */
export function parseRecipeFile(
	jsonText: string,
): { ok: true; recipe: Recipe } | { ok: false; fault: Fault } {
	let parsedJson: unknown;
	try {
		parsedJson = JSON.parse(jsonText);
	} catch {
		return {
			ok: false,
			fault: createFault({
				code: "INPUT_MALFORMED",
				reason: "invalid_recipe_json",
				phase: "STORAGE",
			}),
		};
	}

	const threat = scanObjectDeepForPromptInjection(parsedJson);
	if (threat) {
		return {
			ok: false,
			fault: createFault({
				code: "INPUT_MALFORMED",
				reason: "recipe_prompt_injection_blocked",
				phase: "STORAGE",
				safeArgs: { rule: threat.patternId },
			}),
		};
	}

	const envParsed = PortableRecipeEnvelopeSchema.safeParse(parsedJson);
	if (envParsed.success) {
		return { ok: true, recipe: envParsed.data.recipe };
	}
	const rawParsed = RecipeSchema.safeParse(parsedJson);
	if (rawParsed.success) {
		return { ok: true, recipe: rawParsed.data };
	}

	return {
		ok: false,
		fault: createFault({
			code: "RECIPE_INVALID",
			reason: "invalid_portable_recipe_schema",
			phase: "STORAGE",
		}),
	};
}
