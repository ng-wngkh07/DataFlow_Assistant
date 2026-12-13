import { z } from "zod";
import {
	type ColumnDescriptor,
	ColumnRoleSchema,
	createFault,
	type Fault,
	type Plan,
	type PlanStep,
	scanObjectDeepForPromptInjection,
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
			const config: Record<string, unknown> = { op: step.op };

			if (
				step.op === "trim_and_case" ||
				step.op === "normalize_date" ||
				step.op === "parse_currency" ||
				step.op === "fill_missing" ||
				step.op === "standardize_categories" ||
				step.op === "winsorize_outliers"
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
			} else if (step.op === "lookup_join") {
				slotRole = colById.get(step.leftKeyColumnId)?.inferredRole ?? "id";
				config.rightKeyColumn = step.rightKeyColumn;
				config.bringColumns = step.bringColumns;
				config.prefix = step.prefix;
				config.flagOrphans = step.flagOrphans;
			}

			return {
				stepId: step.id,
				op: step.op,
				...(slotRole ? { slotRole } : {}),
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

	for (const tpl of recipe.steps) {
		let targetColId = manualBindings[tpl.stepId];
		if (!targetColId && tpl.slotRole) {
			const candidates = newColumns.filter(
				(c) => c.inferredRole === tpl.slotRole,
			);
			if (candidates.length === 1) {
				targetColId = candidates[0]?.columnId;
			} else if (candidates.length > 1) {
				ambiguousDecisions.push({
					stepId: tpl.stepId,
					slotRole: tpl.slotRole,
					candidateColumnIds: candidates.map((c) => c.columnId),
				});
				continue;
			} else {
				missingSlots.push(tpl.stepId);
				continue;
			}
		}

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
				targetColumnId: `${targetColId}_part${partIndex + 1}`,
				...(typeof tpl.config.targetLabel === "string"
					? { targetLabel: tpl.config.targetLabel }
					: {}),
				partIndex,
				trimParts: Boolean(tpl.config.trimParts ?? true),
			});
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
		} else if (
			tpl.op === "fill_missing" &&
			targetColId &&
			tpl.config.sourceKind === "statistic"
		) {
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
