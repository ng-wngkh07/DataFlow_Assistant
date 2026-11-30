import { describe, expect, it } from "vitest";
import { importCsvBytes } from "../../src/adapters/csv.ts";
import {
	type ApprovalGrant,
	createDefaultPolicy,
	evaluateSortedBounds,
	type Plan,
} from "../../src/domain/index.ts";
import { buildPreviewReport } from "../../src/planner/planner.ts";
import {
	createRecipeStore,
	extractRecipeFromPlan,
	rebindRecipeToColumns,
} from "../../src/storage/recipes.ts";
import { verifyStageReadback } from "../../src/verifier/verifier.ts";
import { buildDashboardSeries } from "../../src/views/dashboard/series.ts";
import { exportVerifiedHtml } from "../../src/views/export-html.ts";

const enc = (s: string) => new TextEncoder().encode(s);

describe("P3 Recipes (T10/T21), Dashboard 6 Families (T08/F09), Outlier Binary Search (T16/DQ15), and Offline HTML (F06/T09)", () => {
	it("T10 / T21: Recipe strips raw data, rebinds to new dataset roles, flags ambiguous roles, and falls back to RAM when IndexedDB is blocked", async () => {
		const csvA = "id,ngay,luong\n0012,13/02/2026,10\n0013,14/02/2026,20";
		const impA = importCsvBytes(enc(csvA));
		expect(impA.kind).toBe("ok");
		if (impA.kind !== "ok") return;

		const plan: Plan = {
			schemaVersion: 1,
			steps: [
				{
					id: "s1",
					enabled: true,
					op: "trim_and_case",
					columnId: "c1",
					nfc: true,
					trim: true,
					collapseSpaces: false,
					casing: "none",
					locale: "vi-VN",
				},
			],
		};

		const recipe = extractRecipeFromPlan(
			plan,
			impA.snapshot.descriptor.columns,
			"Clean IDs",
		);
		// Verify no raw values or original column labels leaked into recipe
		const serialized = JSON.stringify(recipe);
		expect(serialized).not.toContain("0012");
		expect(serialized).not.toContain("ngay");

		// Blocked IndexedDB falls back cleanly to session memory with STORAGE_UNAVAILABLE warning
		const store = createRecipeStore({ forceStorageBlocked: true });
		const saved = await store.save(recipe);
		expect(saved.ok).toBe(true);
		if (saved.ok) {
			expect(saved.mode).toBe("memory_fallback");
			expect(saved.warning?.code).toBe("STORAGE_UNAVAILABLE");
		}

		// Invalid recipe schema rejected without mutating existing records
		const bad = store.parseImported({ schemaVersion: 99, bad: true });
		expect(bad.ok).toBe(false);
		if (!bad.ok) expect(bad.fault.code).toBe("RECIPE_INVALID");

		// Rebind onto new dataset where TWO id columns exist -> ambiguous decision requested
		const csvB = "order_id,customer_id,qty\n0001,0099,5";
		const impB = importCsvBytes(enc(csvB));
		expect(impB.kind).toBe("ok");
		if (impB.kind !== "ok") return;

		const reboundAmbig = rebindRecipeToColumns(
			recipe,
			impB.snapshot.descriptor.columns,
		);
		expect(reboundAmbig.ambiguousDecisions).toHaveLength(1);
		expect(reboundAmbig.ambiguousDecisions[0]?.candidateColumnIds).toEqual([
			"c1",
			"c2",
		]);

		const reboundResolved = rebindRecipeToColumns(
			recipe,
			impB.snapshot.descriptor.columns,
			{
				s1: "c2",
			},
		);
		expect(reboundResolved.plan.steps).toHaveLength(1);
		expect(reboundResolved.plan.steps[0]?.op).toBe("trim_and_case");
	});

	it("T08 / T13 / F09: Builds all 6 chart families with weighted Top-N mean, Freedman-Diaconis histogram, degenerate min=max bin, and view filter isolation", () => {
		const csv = [
			"date,cat,sub,rev,cost",
			"2026-01-01,A,X,100,40",
			"2026-01-01,A,Y,200,80",
			"2026-01-02,B,X,300,120",
			"2026-01-02,C,Y,400,160",
			"2026-01-03,D,X,,50",
		].join("\n");
		const imp = importCsvBytes(enc(csv));
		expect(imp.kind).toBe("ok");
		if (imp.kind !== "ok") return;

		const rows = imp.snapshot.rows;

		// 1. Line/Area
		const line = buildDashboardSeries(rows, {
			family: "line_area",
			xColumnId: "c1",
			yColumnId: "c4",
			aggregation: "sum",
		});
		expect(line.barOrLine?.map((d) => [d.key, d.value])).toEqual([
			["2026-01-01", 300],
			["2026-01-02", 700],
		]);

		// 2. Bar with Top-N weighted mean (sum/count across Other, not mean of means)
		const bar = buildDashboardSeries(rows, {
			family: "bar",
			xColumnId: "c2",
			yColumnId: "c4",
			aggregation: "mean",
			topN: 1,
		});
		// C has mean 400 (n=1); rest = B(300, n=1) + A(100+200, n=2) => weighted mean = 600 / 3 = 200
		expect(bar.barOrLine?.[0]?.key).toBe("C");
		expect(bar.barOrLine?.[1]?.isOther).toBe(true);
		expect(bar.barOrLine?.[1]?.value).toBeCloseTo(200, 6);

		// 3. Donut
		const donut = buildDashboardSeries(rows, {
			family: "donut",
			xColumnId: "c2",
			yColumnId: "c4",
		});
		expect(donut.donut?.reduce((a, b) => a + b.percentage, 0)).toBeCloseTo(
			100,
			6,
		);

		// 4. Grouped/Stacked
		const grouped = buildDashboardSeries(rows, {
			family: "grouped_stacked",
			xColumnId: "c2",
			yColumnId: "c4",
			seriesColumnId: "c3",
		});
		expect(grouped.groupedStacked?.seriesKeys).toEqual(["X", "Y"]);

		// 5. Histogram (exact total bin count === valid observations, plus degenerate constant column)
		const hist = buildDashboardSeries(rows, {
			family: "histogram",
			xColumnId: "c4",
		});
		const binTotal = hist.histogram?.reduce((acc, b) => acc + b.count, 0) ?? 0;
		expect(binTotal).toBe(4);

		const constCsv = "v,x\n5,1\n5,2\n5,3";
		const impConst = importCsvBytes(enc(constCsv));
		expect(impConst.kind).toBe("ok");
		if (impConst.kind === "ok") {
			const constHist = buildDashboardSeries(impConst.snapshot.rows, {
				family: "histogram",
				xColumnId: "c1",
			});
			expect(constHist.histogram).toHaveLength(1);
			expect(constHist.histogram?.[0]?.count).toBe(3);
		}

		// 6. Scatter + independent viewFilter does not mutate original rows
		const scatter = buildDashboardSeries(rows, {
			family: "scatter",
			xColumnId: "c4",
			yColumnId: "c5",
			viewFilter: { columnId: "c3", equalsValue: "X" },
		});
		expect(scatter.scatter?.renderedCount).toBe(2);
		expect(rows).toHaveLength(5);
	});

	it("T16 / DQ15: Binary search on sorted scratch matches inclusive bounds", () => {
		const sorted = [...Array.from({ length: 19 }, (_, i) => i + 1), 100];
		expect(evaluateSortedBounds(sorted, 1, null, 29.5)).toEqual({
			keptCount: 19,
			removedCount: 1,
			unknownCount: 1,
		});
		expect(evaluateSortedBounds(sorted, 1, 5, 10)).toEqual({
			keptCount: 6,
			removedCount: 14,
			unknownCount: 1,
		});
	});

	it("F06 / T09: Offline HTML report escapes markup as literal text, preserves Vietnamese, and has zero external URLs", () => {
		const csv =
			'id,note\n0001,"<script>alert(1)</script> Tiếng Việt"\n0002,"<b>bold</b>"';
		const imp = importCsvBytes(enc(csv));
		expect(imp.kind).toBe("ok");
		if (imp.kind !== "ok") return;

		const policy = createDefaultPolicy();
		const emptyPlan: Plan = { schemaVersion: 1, steps: [] };
		const prv = buildPreviewReport(imp.snapshot, emptyPlan, policy, 0);
		expect(prv.ok).toBe(true);
		if (!prv.ok) return;

		const grant: ApprovalGrant = {
			approvalId: "apr-html",
			workspaceKey: imp.snapshot.descriptor.workspaceKey,
			draftSeq: 0,
			previewId: prv.report.previewId,
			planDigest: prv.report.planDigest,
			policyDigest: prv.report.policyDigest,
			confirmEmpty: false,
			issuedAtMs: 100,
			expiresAtMs: 1_000_000,
			consumed: true,
		};
		const verified = verifyStageReadback(
			imp.snapshot,
			emptyPlan,
			policy,
			grant,
			{
				columns: imp.snapshot.descriptor.columns,
				rows: imp.snapshot.rows,
				aggregateViews: {},
				stepEffects: [],
			},
			"run-html",
		);
		expect(verified.ok).toBe(true);
		if (!verified.ok) return;

		const res = exportVerifiedHtml(verified.manifest, verified.rows);
		expect(res.artifact.html).toContain(
			"&lt;script&gt;alert(1)&lt;/script&gt; Tiếng Việt",
		);
		expect(res.artifact.html).toContain("&lt;b&gt;bold&lt;/b&gt;");
		expect(res.artifact.html).not.toContain("http://");
		expect(res.artifact.html).not.toContain("https://");
	});
});
