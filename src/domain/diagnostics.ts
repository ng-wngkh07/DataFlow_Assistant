import { z } from "zod";
import { SourceLocatorSchema } from "./canonical.ts";

/**
 * All 60 core + 12 domain diagnostic families from docs/product/diagnostic-catalog.md.
 */
export const DiagnosticFamilySchema = z.enum([
	// 1.1 Input & file structure (12)
	"IMP01",
	"IMP02",
	"IMP03",
	"IMP04",
	"IMP05",
	"IMP06",
	"IMP07",
	"IMP08",
	"IMP09",
	"IMP10",
	"IMP11",
	"IMP12",
	// 1.2 Schema & missing (8)
	"SCH01",
	"SCH02",
	"SCH03",
	"SCH04",
	"SCH05",
	"SCH06",
	"SCH07",
	"SCH08",
	// 1.3 Text, IDs & duplicates (10)
	"TXT01",
	"TXT02",
	"TXT03",
	"TXT04",
	"TXT05",
	"TXT06",
	"TXT07",
	"TXT08",
	"TXT09",
	"TXT10",
	// 1.4 Dates, times & calendar (11)
	"DAT01",
	"DAT02",
	"DAT03",
	"DAT04",
	"DAT05",
	"DAT06",
	"DAT07",
	"DAT08",
	"DAT09",
	"DAT10",
	"DAT11",
	// 1.5 Numbers, currency, units & outliers (10)
	"NUM01",
	"NUM02",
	"NUM03",
	"NUM04",
	"NUM05",
	"NUM06",
	"NUM07",
	"NUM08",
	"NUM09",
	"NUM10",
	// 1.6 Formulas & derived relations (9)
	"FX01",
	"FX02",
	"FX03",
	"FX04",
	"FX05",
	"FX06",
	"FX07",
	"FX08",
	"FX09",
	// 1.7 Domain contextual rules (12)
	"DOM01",
	"DOM02",
	"DOM03",
	"DOM04",
	"DOM05",
	"DOM06",
	"DOM07",
	"DOM08",
	"DOM09",
	"DOM10",
	"DOM11",
	"DOM12",
]);

export type DiagnosticFamily = z.infer<typeof DiagnosticFamilySchema>;

/**
 * Lifecycle fault codes from docs/product/diagnostic-catalog.md (Section 2).
 */
export const FaultCodeSchema = z.enum([
	"INPUT_UNSUPPORTED",
	"INPUT_MALFORMED",
	"EMPTY_TABLE",
	"AMBIGUOUS_LAYOUT",
	"RESOURCE_LIMIT",
	"INVALID_REQUEST",
	"STALE_REQUEST",
	"INVALID_PLAN",
	"MISSING_BINDING",
	"PREVIEW_INCOMPLETE",
	"STALE_APPROVAL",
	"WORKER_BUSY",
	"CANCELLED",
	"BROWSER_UNSUPPORTED",
	"WORKER_LOST",
	"ENGINE_FAILED",
	"VERIFY_FAILED",
	"UNVERIFIABLE",
	"EXPORT_FAILED",
	"RECIPE_INVALID",
	"STORAGE_UNAVAILABLE",
	"AI_INVALID_REQUEST",
	"AI_BODY_LIMIT",
	"AI_RATE_LIMIT",
	"AI_UNAVAILABLE",
	"AI_TIMEOUT",
]);

export type FaultCode = z.infer<typeof FaultCodeSchema>;

export const RetryKindSchema = z.enum([
	"none",
	"after_input",
	"explicit_retry",
	"reinitialize",
]);
export type RetryKind = z.infer<typeof RetryKindSchema>;

export const FaultSchema = z
	.object({
		code: FaultCodeSchema,
		reason: z.string().min(1).max(128),
		family: DiagnosticFamilySchema.optional(),
		phase: z.string().min(1).max(64),
		scope: z.string().min(1).max(128),
		retryKind: RetryKindSchema,
		safeArgs: z.record(
			z.string(),
			z.union([z.string(), z.number(), z.boolean()]),
		),
		locator: SourceLocatorSchema.optional(),
		stepId: z.string().max(64).optional(),
		correlationId: z.string().max(64).optional(),
	})
	.strict();

export type Fault = z.infer<typeof FaultSchema>;

export const DiagnosticStatusSchema = z.enum([
	"VIOLATION",
	"NEEDS_DECISION",
	"NOT_APPLICABLE",
	"NOT_CHECKED",
]);

export type DiagnosticStatus = z.infer<typeof DiagnosticStatusSchema>;

export const DiagnosticSeveritySchema = z.enum(["error", "warning", "info"]);
export type DiagnosticSeverity = z.infer<typeof DiagnosticSeveritySchema>;

export const DiagnosticRecordSchema = z
	.object({
		id: z.string().min(1).max(128),
		family: DiagnosticFamilySchema,
		reason: z.string().min(1).max(128),
		ruleVersion: z.number().int().positive(),
		status: DiagnosticStatusSchema,
		severity: DiagnosticSeveritySchema,
		scope: z.string().min(1).max(128),
		columnId: z.string().max(64).optional(),
		rid: z.number().int().positive().optional(),
		affectedRids: z.array(z.number().int().positive()).max(500).optional(),
		locator: SourceLocatorSchema.optional(),
		count: z.number().int().nonnegative(),
		denominator: z.number().int().nonnegative().optional(),
		messageKey: z.string().min(1).max(128),
		safeArgs: z.record(
			z.string(),
			z.union([z.string(), z.number(), z.boolean()]),
		),
		suggestedOp: z.string().max(64).optional(),
	})
	.strict();

export type DiagnosticRecord = z.infer<typeof DiagnosticRecordSchema>;

export function createFault(params: {
	code: FaultCode;
	reason: string;
	phase: string;
	scope?: string;
	retryKind?: RetryKind;
	family?: DiagnosticFamily;
	safeArgs?: Record<string, string | number | boolean>;
	locator?: z.infer<typeof SourceLocatorSchema>;
	stepId?: string;
	correlationId?: string;
}): Fault {
	return {
		code: params.code,
		reason: params.reason,
		family: params.family,
		phase: params.phase,
		scope: params.scope ?? "workspace",
		retryKind: params.retryKind ?? "none",
		safeArgs: params.safeArgs ?? {},
		locator: params.locator,
		stepId: params.stepId,
		correlationId: params.correlationId,
	};
}
