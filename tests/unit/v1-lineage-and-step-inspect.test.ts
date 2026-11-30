import { describe, expect, it } from "vitest";
import { importCsvBytes } from "../../src/adapters/csv.ts";
import {
	computePlanLineage,
	createDefaultPolicy,
	describeStepHuman,
	describeStepSql,
	type Plan,
} from "../../src/domain/index.ts";
import { buildPreviewReport } from "../../src/planner/planner.ts";

describe("Vòng 1: Column Lineage Graph, Human/SQL Step Transparency & Per-Node Preview", () => {
	it("computes upstream/downstream column lineage and SQL/human descriptions across multi-step DAG", () => {
		const csv = [
			"ma_don,ten_kh,so_luong,don_gia",
			"HN-001,  alice  ,2,50",
			"SG-002,bob,1,120",
			"SG-002,bob,1,120",
		].join("\n");
		const imp = importCsvBytes(new TextEncoder().encode(csv));
		expect(imp.kind).toBe("ok");
		if (imp.kind !== "ok") return;

		const cols = imp.snapshot.descriptor.columns;
		const plan: Plan = {
			schemaVersion: 1,
			steps: [
				{
					id: "s1_trim",
					enabled: true,
					op: "trim_and_case",
					columnId: "c2",
					nfc: true,
					trim: true,
					collapseSpaces: true,
					casing: "title",
					locale: "vi-VN",
				},
				{
					id: "s2_extract",
					enabled: true,
					op: "extract_code_pattern",
					sourceColumnId: "c1",
					targetColumnId: "d_region",
					targetLabel: "Khu vuc",
					strategy: { kind: "split", delimiter: "-", index: 0 },
				},
				{
					id: "s3_total",
					enabled: true,
					op: "derive_formula_check",
					mode: "create",
					expression: {
						kind: "binary",
						op: "*",
						left: { kind: "column", columnId: "c3" },
						right: { kind: "column", columnId: "c4" },
					},
					targetColumnId: "d_total",
					targetLabel: "Thanh tien",
					scale: 2,
					tolerance: 0,
				},
				{
					id: "s4_filter",
					enabled: true,
					op: "filter_rows",
					predicate: {
						kind: "compare",
						columnId: "d_total",
						op: "gte",
						value: { tag: "integer", value: "100" },
					},
					unknownPolicy: "keep",
				},
			],
		};

		const lineage = computePlanLineage(plan.steps, cols);
		expect(lineage.steps).toHaveLength(4);
		expect(lineage.steps[0]?.category).toBe("cleaner");
		expect(lineage.steps[1]?.category).toBe("transform");
		expect(lineage.steps[3]?.category).toBe("filter");
		expect(lineage.steps[3]?.upstreamStepIds).toContain("s3_total");
		expect(lineage.columns.d_total?.originStepId).toBe("s3_total");
		expect(lineage.columns.d_total?.readByStepIds).toContain("s4_filter");

		// Human-readable VI/EN description & SQL preview
		const filterStep = plan.steps[3];
		expect(filterStep).toBeDefined();
		if (!filterStep) return;
		const hVi = describeStepHuman(filterStep, cols, "vi");
		expect(hVi.title).toContain("Lọc dòng");
		expect(hVi.subtitle).toContain("≥ 100");

		const sqlFilter = describeStepSql(filterStep, cols);
		expect(sqlFilter).toContain("DELETE FROM working_table");
		expect(sqlFilter).toContain("d_total");

		// Step-by-step intermediate preview (KNIME/n8n inspect at node s2 vs full plan)
		const policy = createDefaultPolicy();
		const atStep2 = buildPreviewReport(
			imp.snapshot,
			{ schemaVersion: 1, steps: plan.steps.slice(0, 2) },
			policy,
			0,
		);
		expect(atStep2.ok).toBe(true);
		if (!atStep2.ok) return;
		expect(atStep2.report.columns.some((c) => c.columnId === "d_region")).toBe(
			true,
		);
		expect(atStep2.report.columns.some((c) => c.columnId === "d_total")).toBe(
			false,
		);
		expect(atStep2.report.outputRowCount).toBe(3);
	});
});
