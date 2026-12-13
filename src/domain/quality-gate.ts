import type { DiagnosticRecord } from "./diagnostics.ts";
import type { ProfileReport, VerifiedRunManifest } from "./worker-protocol.ts";

export interface QualityGatePolicy {
	minHealthScore: number;
	maxRemovedRatio: number;
	zeroSecurityThreats: boolean;
	zeroErrorDiagnostics: boolean;
}

export const DEFAULT_QUALITY_GATE_POLICY: QualityGatePolicy = {
	minHealthScore: 85,
	maxRemovedRatio: 0.25,
	zeroSecurityThreats: true,
	zeroErrorDiagnostics: true,
};

export interface QualityGateCheck {
	id:
		| "health_score"
		| "removed_ratio"
		| "security_threats"
		| "error_diagnostics";
	passed: boolean;
	severity: "error" | "warn";
	labelVi: string;
	labelEn: string;
	actual: string;
	threshold: string;
}

export interface QualityGateResult {
	status: "PASS" | "WARN" | "FAIL";
	score: number;
	checks: QualityGateCheck[];
}

/**
 * Evaluates verified output against release quality & security thresholds.
 */
export function evaluateQualityGate(
	manifest: VerifiedRunManifest,
	profileBefore: ProfileReport | null,
	policy: QualityGatePolicy = DEFAULT_QUALITY_GATE_POLICY,
): QualityGateResult {
	const checks: QualityGateCheck[] = [];
	const healthScore = manifest.healthAfterRetained.score;
	const scoreNum = healthScore !== null ? Math.round(healthScore) : 100;

	const healthPassed =
		healthScore === null || scoreNum >= policy.minHealthScore;
	checks.push({
		id: "health_score",
		passed: healthPassed,
		severity: "warn",
		labelVi: "Điểm sức khỏe dữ liệu sau làm sạch",
		labelEn: "Post-cleaning health score",
		actual: healthScore !== null ? `${scoreNum}/100` : "N/A",
		threshold: `≥ ${policy.minHealthScore}/100`,
	});

	void profileBefore;
	const inputRows =
		manifest.inputRowCount ||
		manifest.stepEffects[0]?.inputRowCount ||
		manifest.verifiedRowCount;
	const removedRows = manifest.stepEffects.reduce(
		(acc, e) => acc + e.removedRowCount,
		0,
	);
	const removedRatio = inputRows > 0 ? removedRows / inputRows : 0;
	const removedPct = Math.round(removedRatio * 1000) / 10;
	const maxRemovedPct = Math.round(policy.maxRemovedRatio * 100);
	checks.push({
		id: "removed_ratio",
		passed: removedRatio <= policy.maxRemovedRatio,
		severity: "warn",
		labelVi: "Tỷ lệ dòng bị loại bỏ",
		labelEn: "Removed row ratio",
		actual: `${removedPct}% (${removedRows}/${inputRows})`,
		threshold: `≤ ${maxRemovedPct}%`,
	});

	const remainingSecurity = manifest.remainingDiagnostics.filter(
		(d: DiagnosticRecord) =>
			d.family === "DOM02" &&
			(d.reason === "prompt_injection_detected" ||
				d.reason === "formula_injection_detected" ||
				d.reason === "spreadsheet_formula_injection"),
	);
	const securityPassed =
		!policy.zeroSecurityThreats || remainingSecurity.length === 0;
	checks.push({
		id: "security_threats",
		passed: securityPassed,
		severity: "error",
		labelVi: "Rà soát Prompt Injection & Formula Injection",
		labelEn: "Zero remaining Prompt/Formula Injection",
		actual: `${remainingSecurity.length} ${remainingSecurity.length === 1 ? "threat" : "threats"}`,
		threshold: "0",
	});

	const errorDiags = manifest.remainingDiagnostics.filter(
		(d) => d.severity === "error",
	);
	const errorsPassed = !policy.zeroErrorDiagnostics || errorDiags.length === 0;
	checks.push({
		id: "error_diagnostics",
		passed: errorsPassed,
		severity: "error",
		labelVi: "Lỗi dữ liệu mức nghiêm trọng (Error)",
		labelEn: "Zero remaining error-level diagnostics",
		actual: `${errorDiags.length}`,
		threshold: "0",
	});

	const hasErrorFail = checks.some((c) => !c.passed && c.severity === "error");
	const hasWarnFail = checks.some((c) => !c.passed && c.severity === "warn");

	return {
		status: hasErrorFail ? "FAIL" : hasWarnFail ? "WARN" : "PASS",
		score: scoreNum,
		checks,
	};
}
