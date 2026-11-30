import { fc, test } from "@fast-check/vitest";
import { quantileSorted } from "simple-statistics";
import { describe, expect, it } from "vitest";
import {
	evaluateInclusiveBounds,
	interpolateQuantile,
	summarizeOutliers,
} from "../../src/domain/index.ts";

describe("outlier-advice T16 oracle and PBT invariants", () => {
	it("matches T16 expected values for 1..19, 100, and null", () => {
		const data = [...Array.from({ length: 19 }, (_, i) => i + 1), 100, null];
		const summary = summarizeOutliers(data);

		expect(summary.n).toBe(20);
		expect(summary.unknownCount).toBe(1);
		expect(summary.q1).toBeCloseTo(5.75, 6);
		expect(summary.q3).toBeCloseTo(15.25, 6);
		expect(summary.tukeyAvailable).toBe(true);
		expect(summary.tukeyUpper).toBeCloseTo(29.5, 6);
		expect(summary.p99Available).toBe(true);
		expect(summary.p99).toBeCloseTo(84.61, 6);

		const tukeyEval = evaluateInclusiveBounds(
			data,
			summary.tukeyLower,
			summary.tukeyUpper,
		);
		expect(tukeyEval).toEqual({
			keptCount: 19,
			removedCount: 1,
			unknownCount: 1,
		});

		const p99Eval = evaluateInclusiveBounds(data, null, summary.p99);
		expect(p99Eval).toEqual({
			keptCount: 19,
			removedCount: 1,
			unknownCount: 1,
		});
	});

	test.prop([
		fc.array(
			fc.double({ min: -1e6, max: 1e6, noNaN: true, noDefaultInfinity: true }),
			{
				minLength: 1,
				maxLength: 200,
			},
		),
		fc.double({ min: 0, max: 1, noNaN: true }),
	])(
		"matches simple-statistics quantileSorted and preserves total row count",
		(arr, p) => {
			const sorted = [...arr].sort((a, b) => a - b);
			const ours = interpolateQuantile(sorted, p);
			const oracle = quantileSorted(sorted, p);
			expect(ours).toBeCloseTo(oracle, 9);

			const summary = summarizeOutliers(arr);
			const evalResult = evaluateInclusiveBounds(
				arr,
				summary.tukeyLower,
				summary.tukeyUpper,
			);
			expect(
				evalResult.keptCount +
					evalResult.removedCount +
					evalResult.unknownCount,
			).toBe(arr.length);
		},
	);
});
