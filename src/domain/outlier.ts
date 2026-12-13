/**
 * Statistical outlier threshold computation per docs/algorithms/outlier-advice.md.
 * Uses linear interpolation h = (n - 1) * p on sorted finite numeric values.
 */

export type OutlierMethod = "KEEP" | "TUKEY_IQR" | "P99" | "MAD" | "CUSTOM";

export interface OutlierSummary {
	n: number;
	unknownCount: number;
	min: number | null;
	max: number | null;
	q1: number | null;
	median: number | null;
	q3: number | null;
	iqr: number | null;
	p95: number | null;
	p99: number | null;
	tukeyLower: number | null;
	tukeyUpper: number | null;
	tukeyAvailable: boolean;
	p99Available: boolean;
	mad: number | null;
	madLower: number | null;
	madUpper: number | null;
	madAvailable: boolean;
	reasonCode: "OK" | "NUM10";
	distributionShape:
		| "constant"
		| "skewed_low"
		| "skewed_high"
		| "balanced"
		| "unknown";
}

export interface ThresholdEvaluation {
	keptCount: number;
	removedCount: number;
	unknownCount: number;
}

/**
 * Compute quantile using h = (n - 1) * p linear interpolation on a pre-sorted array.
 */
export function interpolateQuantile(
	sorted: readonly number[],
	p: number,
): number {
	if (sorted.length === 0) {
		throw new Error("Cannot compute quantile of empty array");
	}
	if (sorted.length === 1) {
		return sorted[0] ?? 0;
	}
	const h = (sorted.length - 1) * p;
	const lo = Math.floor(h);
	const hi = Math.ceil(h);
	const loVal = sorted[lo] ?? 0;
	const hiVal = sorted[hi] ?? 0;
	const frac = h - lo;
	return loVal + frac * (hiVal - loVal);
}

/**
 * Binary search helpers on sorted finite array for O(log n) slider updates.
 */
function lowerBound(sorted: readonly number[], target: number): number {
	let lo = 0;
	let hi = sorted.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if ((sorted[mid] ?? 0) < target) {
			lo = mid + 1;
		} else {
			hi = mid;
		}
	}
	return lo;
}

function upperBound(sorted: readonly number[], target: number): number {
	let lo = 0;
	let hi = sorted.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if ((sorted[mid] ?? 0) <= target) {
			lo = mid + 1;
		} else {
			hi = mid;
		}
	}
	return lo;
}

/**
 * Evaluate inclusive [lower, upper] bounds in O(log n) on a pre-sorted finite scratch array.
 */
export function evaluateSortedBounds(
	sortedFinite: readonly number[],
	unknownCount: number,
	lower: number | null,
	upper: number | null,
): ThresholdEvaluation {
	const n = sortedFinite.length;
	if (n === 0) {
		return { keptCount: 0, removedCount: 0, unknownCount };
	}
	if (lower !== null && upper !== null && lower > upper) {
		return { keptCount: 0, removedCount: n, unknownCount };
	}
	const startIdx = lower === null ? 0 : lowerBound(sortedFinite, lower);
	const endIdx = upper === null ? n : upperBound(sortedFinite, upper);
	const keptCount = Math.max(0, endIdx - startIdx);
	return {
		keptCount,
		removedCount: n - keptCount,
		unknownCount,
	};
}

export function classifyDistributionShape(
	n: number,
	min: number,
	max: number,
	q1: number,
	median: number,
	q3: number,
): "constant" | "skewed_low" | "skewed_high" | "balanced" | "unknown" {
	if (n < 5) return "unknown";
	if (min === max) return "constant";
	const iqr = q3 - q1;
	if (iqr === 0) return "constant";
	const bowley = (q3 + q1 - 2 * median) / iqr;
	if (bowley > 0.25) return "skewed_high";
	if (bowley < -0.25) return "skewed_low";
	return "balanced";
}

/**
 * Summarize numeric values and determine available outlier filtering methods.
 * Non-finite / null / undefined values are counted as unknown.
 */
export function summarizeOutliers(
	values: readonly (number | null | undefined)[],
): OutlierSummary {
	const finite: number[] = [];
	let unknownCount = 0;

	for (const val of values) {
		if (typeof val === "number" && Number.isFinite(val)) {
			finite.push(val);
		} else {
			unknownCount += 1;
		}
	}

	finite.sort((a, b) => a - b);
	const n = finite.length;

	if (n === 0) {
		return {
			n: 0,
			unknownCount,
			min: null,
			max: null,
			q1: null,
			median: null,
			q3: null,
			iqr: null,
			p95: null,
			p99: null,
			tukeyLower: null,
			tukeyUpper: null,
			tukeyAvailable: false,
			p99Available: false,
			mad: null,
			madLower: null,
			madUpper: null,
			madAvailable: false,
			reasonCode: "NUM10",
			distributionShape: "unknown",
		};
	}

	const min = finite[0] ?? 0;
	const max = finite[n - 1] ?? 0;
	const q1 = interpolateQuantile(finite, 0.25);
	const median = interpolateQuantile(finite, 0.5);
	const q3 = interpolateQuantile(finite, 0.75);
	const iqr = q3 - q1;
	const p95 = interpolateQuantile(finite, 0.95);
	const p99 = interpolateQuantile(finite, 0.99);

	const absDevs = finite.map((v) => Math.abs(v - median)).sort((a, b) => a - b);
	const mad = interpolateQuantile(absDevs, 0.5);

	const p99Available = n >= 20;
	const tukeyAvailable = n >= 20 && iqr > 0;
	const madAvailable = n >= 20 && mad > 0;
	const scaledMad = mad * 1.4826 * 3.5;

	return {
		n,
		unknownCount,
		min,
		max,
		q1,
		median,
		q3,
		iqr,
		p95,
		p99,
		tukeyLower: tukeyAvailable ? q1 - 1.5 * iqr : null,
		tukeyUpper: tukeyAvailable ? q3 + 1.5 * iqr : null,
		tukeyAvailable,
		p99Available,
		mad,
		madLower: madAvailable ? median - scaledMad : null,
		madUpper: madAvailable ? median + scaledMad : null,
		madAvailable,
		reasonCode: tukeyAvailable || p99Available ? "OK" : "NUM10",
		distributionShape: classifyDistributionShape(n, min, max, q1, median, q3),
	};
}

/**
 * Evaluate inclusive [lower, upper] bounds against numeric values.
 */
export function evaluateInclusiveBounds(
	values: readonly (number | null | undefined)[],
	lower: number | null,
	upper: number | null,
): ThresholdEvaluation {
	let keptCount = 0;
	let removedCount = 0;
	let unknownCount = 0;

	for (const val of values) {
		if (typeof val !== "number" || !Number.isFinite(val)) {
			unknownCount += 1;
			continue;
		}
		const aboveLower = lower === null || val >= lower;
		const belowUpper = upper === null || val <= upper;
		if (aboveLower && belowUpper) {
			keptCount += 1;
		} else {
			removedCount += 1;
		}
	}

	return { keptCount, removedCount, unknownCount };
}
