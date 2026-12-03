import type { DiagnosticRecord } from "./index.ts";

export function normalizationCollisionWarning(
	stepId: string,
	columnId: string,
	mergedGroups: number,
	affectedRids?: number[],
): DiagnosticRecord {
	return {
		id: `step-${stepId}-txt09`,
		family: "TXT09",
		reason: "normalization_created_key_collisions",
		ruleVersion: 1,
		status: "VIOLATION",
		severity: "warning",
		scope: `column:${columnId}`,
		columnId,
		count: mergedGroups,
		...(affectedRids && { affectedRids }),
		messageKey: "diag.txt09.collision",
		safeArgs: { mergedGroups },
	};
}

export function textRuleWarning(
	family: "TXT03" | "TXT08",
	stepId: string,
	count: number,
	denominator: number,
	affectedRids?: number[],
): DiagnosticRecord {
	return {
		family,
		id: `step-${stepId}-${family}`,
		reason:
			family === "TXT03"
				? "confirmed_casing_mismatch"
				: "duplicate_complete_key",
		ruleVersion: 1,
		status: "VIOLATION",
		severity: "warning",
		scope: `step:${stepId}`,
		count,
		denominator,
		...(affectedRids && { affectedRids }),
		messageKey: `diag.${family.toLowerCase()}`,
		safeArgs: { count },
	};
}

export function profileDecision(
	family: "TXT05" | "SCH02" | "SCH08",
	scope: string,
	reason: string,
	count: number,
	affectedRids?: number[],
): DiagnosticRecord {
	return {
		id: `${family}-${scope}`,
		family,
		reason,
		ruleVersion: 1,
		status: "NEEDS_DECISION",
		severity: "info",
		scope,
		count,
		...(affectedRids && { affectedRids }),
		messageKey: `diag.${family.toLowerCase()}`,
		safeArgs: { count },
	};
}

export function dimensionWarning(
	stepId: string,
	kind: "currency" | "unit",
	count: number,
	affectedRids?: number[],
): DiagnosticRecord {
	const family = kind === "currency" ? "NUM05" : "NUM06";
	return {
		id: `step-${stepId}-${family}`,
		family,
		reason: "mixed_or_missing_dimension",
		ruleVersion: 1,
		status: "NEEDS_DECISION",
		severity: "warning",
		scope: `step:${stepId}`,
		count,
		...(affectedRids && { affectedRids }),
		messageKey: `diag.${family.toLowerCase()}`,
		safeArgs: { count },
	};
}
