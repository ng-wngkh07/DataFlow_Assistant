import type { DiagnosticRecord } from "./index.ts";

export function normalizationCollisionWarning(
	stepId: string,
	columnId: string,
	mergedGroups: number,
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
		messageKey: "diag.txt09.collision",
		safeArgs: { mergedGroups },
	};
}
