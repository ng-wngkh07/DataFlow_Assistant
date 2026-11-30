import { describe, expect, it } from "vitest";
import { importCsvBytes } from "../../src/adapters/csv.ts";
import {
	executePlanStep,
	type StageState,
} from "../../src/compiler/transforms.ts";
import {
	type ColumnDescriptor,
	canonicalCellDisplay,
	createDefaultPolicy,
	type DiagnosticRecord,
	type PlanStep,
	parseNaturalIntentRich,
	parseNaturalIntentToSteps,
} from "../../src/domain/index.ts";

const enc = (s: string) => new TextEncoder().encode(s);

function runAllSteps(
	initial: StageState,
	steps: readonly PlanStep[],
): { state: StageState; fx06Count: number } {
	const policy = createDefaultPolicy();
	let state = initial;
	let fx06Count = 0;
	for (const step of steps) {
		const eff = executePlanStep(state, step, policy);
		state = eff.nextState;
		fx06Count += eff.effect.warnings.filter((w) => w.family === "FX06").length;
	}
	return { state, fx06Count };
}

describe("M2-A Bilingual NL Advisor (NL-01..NL-09, Disambiguation, Anti-Hijack, Compound Filters)", () => {
	const policy = createDefaultPolicy();

	it("NL-01: chains derived column Doanh_thu into aggregate_group sum by Product Category", () => {
		const csv = [
			"Transaction ID,Date,Customer ID,Gender,Age,Product Category,Quantity,Price per Unit,Total Amount",
			"1,2023-11-24,CUST001,Male,34,Beauty,3,50,150",
			"2,2023-02-27,CUST002,Female,26,Clothing,2,500,1000",
			"3,2023-01-13,CUST003,Male,50,Electronics,1,30,30",
		].join("\n");
		const imp = importCsvBytes(enc(csv));
		expect(imp.kind).toBe("ok");
		if (imp.kind !== "ok") return;

		const res = parseNaturalIntentRich(
			"Tạo cột Doanh_thu = Quantity * Price per Unit và tính tổng theo Product Category",
			imp.snapshot.descriptor.columns,
			[],
			policy,
		);

		expect(res.disambiguations).toHaveLength(0);
		expect(res.unmatchedClauses).toHaveLength(0);
		expect(res.steps.map((s) => s.op)).toEqual([
			"derive_formula_check",
			"aggregate_group",
		]);

		const deriveStep = res.steps[0];
		const aggStep = res.steps[1];
		expect(
			deriveStep?.op === "derive_formula_check" && deriveStep.targetLabel,
		).toBe("Doanh_thu");
		if (
			deriveStep?.op === "derive_formula_check" &&
			aggStep?.op === "aggregate_group"
		) {
			expect(aggStep.aggregation).toBe("sum");
			expect(aggStep.groupColumnIds).toEqual(["c6"]);
			expect(aggStep.measureColumnId).toBe(deriveStep.targetColumnId);

			const exec = runAllSteps(
				{
					columns: imp.snapshot.descriptor.columns,
					rows: imp.snapshot.rows,
					aggregateViews: {},
				},
				res.steps,
			);
			expect(
				canonicalCellDisplay(
					exec.state.rows[0]?.cells[deriveStep.targetColumnId],
				),
			).toBe("150.00");
			expect(
				canonicalCellDisplay(
					exec.state.rows[1]?.cells[deriveStep.targetColumnId],
				),
			).toBe("1000.00");
		}
	});

	it("NL-02: handles percentage shorthand '10% của Total Amount' + filter_rows", () => {
		const csv = ["Age,Total Amount", "34,150", "26,1000", "50,30"].join("\n");
		const imp = importCsvBytes(enc(csv));
		expect(imp.kind).toBe("ok");
		if (imp.kind !== "ok") return;

		const res = parseNaturalIntentRich(
			"Thêm cột tax bằng 10% của Total Amount và giữ dòng Age >= 30",
			imp.snapshot.descriptor.columns,
			[],
			policy,
		);
		expect(res.steps.map((s) => s.op)).toEqual([
			"derive_formula_check",
			"filter_rows",
		]);
		const exec = runAllSteps(
			{
				columns: imp.snapshot.descriptor.columns,
				rows: imp.snapshot.rows,
				aggregateViews: {},
			},
			res.steps,
		);
		expect(exec.state.rows).toHaveLength(2);
		const taxCol =
			res.steps[0]?.op === "derive_formula_check"
				? res.steps[0].targetColumnId
				: "";
		expect(canonicalCellDisplay(exec.state.rows[0]?.cells[taxCol])).toBe(
			"15.00",
		);
	});

	it("NL-03: resolves VI synonym 'tuổi' -> Age and parses 3-term formula family_size = SibSp + Parch + 1", () => {
		const csv = [
			"PassengerId,Name,Age,SibSp,Parch",
			"1,Braund,22,1,0",
			"2,Cumings,,1,0",
			"3,Heikkinen,26,0,0",
		].join("\n");
		const imp = importCsvBytes(enc(csv));
		expect(imp.kind).toBe("ok");
		if (imp.kind !== "ok") return;

		const res = parseNaturalIntentRich(
			"Điền giá trị thiếu cột tuổi bằng trung vị rồi tạo biến family_size = SibSp + Parch + 1",
			imp.snapshot.descriptor.columns,
			[],
			policy,
		);
		expect(res.steps.map((s) => s.op)).toEqual([
			"fill_missing",
			"derive_formula_check",
		]);
		const fillStep = res.steps[0];
		expect(fillStep?.op === "fill_missing" && fillStep.columnId).toBe("c3");
		expect(
			fillStep?.op === "fill_missing" &&
				fillStep.source.kind === "statistic" &&
				fillStep.source.stat,
		).toBe("median");

		const exec = runAllSteps(
			{
				columns: imp.snapshot.descriptor.columns,
				rows: imp.snapshot.rows,
				aggregateViews: {},
			},
			res.steps,
		);
		expect(canonicalCellDisplay(exec.state.rows[1]?.cells.c3)).toBe("24");
		const famCol =
			res.steps[1]?.op === "derive_formula_check"
				? res.steps[1].targetColumnId
				: "";
		expect(canonicalCellDisplay(exec.state.rows[0]?.cells[famCol])).toBe(
			"2.00",
		);
	});

	it("NL-04 & NL-05: splits multi-formula 'and' clauses and executes dedup -> formula -> inverted exclusion filter", () => {
		const olistCsv = "price,freight_value\n58.90,13.29\n239.90,19.93\n";
		const impOlist = importCsvBytes(enc(olistCsv));
		expect(impOlist.kind).toBe("ok");
		if (impOlist.kind !== "ok") return;

		const res04 = parseNaturalIntentRich(
			"Create total_cost = price + freight_value and freight_pct = freight_value / price",
			impOlist.snapshot.descriptor.columns,
			[],
			policy,
		);
		expect(res04.steps.map((s) => s.op)).toEqual([
			"derive_formula_check",
			"derive_formula_check",
		]);
		const exec04 = runAllSteps(
			{
				columns: impOlist.snapshot.descriptor.columns,
				rows: impOlist.snapshot.rows,
				aggregateViews: {},
			},
			res04.steps,
		);
		const costCol =
			res04.steps[0]?.op === "derive_formula_check"
				? res04.steps[0].targetColumnId
				: "";
		const pctCol =
			res04.steps[1]?.op === "derive_formula_check"
				? res04.steps[1].targetColumnId
				: "";
		expect(canonicalCellDisplay(exec04.state.rows[0]?.cells[costCol])).toBe(
			"72.19",
		);
		expect(canonicalCellDisplay(exec04.state.rows[0]?.cells[pctCol])).toBe(
			"0.23",
		);

		const hotelCsv = [
			"stays_in_weekend_nights,stays_in_week_nights,adr",
			"0,0,100",
			"0,0,100",
			"1,2,-6.38",
		].join("\n");
		const impHotel = importCsvBytes(enc(hotelCsv));
		expect(impHotel.kind).toBe("ok");
		if (impHotel.kind !== "ok") return;

		const res05 = parseNaturalIntentRich(
			"Xóa dòng trùng, tạo cột Tong_dem = stays_in_weekend_nights + stays_in_week_nights, bỏ dòng adr < 0",
			impHotel.snapshot.descriptor.columns,
			[],
			policy,
		);
		expect(res05.steps.map((s) => s.op)).toEqual([
			"deduplicate",
			"derive_formula_check",
			"filter_rows",
		]);
		const exec05 = runAllSteps(
			{
				columns: impHotel.snapshot.descriptor.columns,
				rows: impHotel.snapshot.rows,
				aggregateViews: {},
			},
			res05.steps,
		);
		expect(exec05.state.rows).toHaveLength(1);
	});

	it("NL-06: parses Vietnamese 'chữ hoa đầu từ' as casing='title' (never 'upper')", () => {
		const csv = [
			"Name,Billing Amount",
			"Bobby JacksOn,100",
			"Bobby JacksOn,100",
			"Alice Smith,-5",
		].join("\n");
		const imp = importCsvBytes(enc(csv));
		expect(imp.kind).toBe("ok");
		if (imp.kind !== "ok") return;

		const res = parseNaturalIntentRich(
			"Chuẩn hóa chữ hoa đầu từ cột Name, xóa trùng và giữ Billing Amount >= 0",
			imp.snapshot.descriptor.columns,
			[],
			policy,
		);
		expect(res.steps.map((s) => s.op)).toEqual([
			"trim_and_case",
			"deduplicate",
			"filter_rows",
		]);
		const trimStep = res.steps[0];
		expect(trimStep?.op === "trim_and_case" && trimStep.casing).toBe("title");

		const exec = runAllSteps(
			{
				columns: imp.snapshot.descriptor.columns,
				rows: imp.snapshot.rows,
				aggregateViews: {},
			},
			res.steps,
		);
		expect(exec.state.rows).toHaveLength(1);
		expect(canonicalCellDisplay(exec.state.rows[0]?.cells.c1)).toBe(
			"Bobby Jackson",
		);
	});

	it("NL-07: never triggers premature auto-clean hijack when explicit formula or 'tất cả dòng' is present", () => {
		const csv = "track_name,duration_ms\nSong A,230670\nSong B,149610\n";
		const imp = importCsvBytes(enc(csv));
		expect(imp.kind).toBe("ok");
		if (imp.kind !== "ok") return;

		const diags: DiagnosticRecord[] = [
			{
				id: "d1",
				family: "TXT01",
				reason: "whitespace",
				ruleVersion: 1,
				status: "VIOLATION",
				severity: "warning",
				scope: "column:c1",
				columnId: "c1",
				count: 1,
				messageKey: "diag.txt01",
				safeArgs: {},
			},
		];

		const rA = parseNaturalIntentRich(
			"Tạo cột Thoi_luong_giay = duration_ms / 1000 cho tất cả dòng",
			imp.snapshot.descriptor.columns,
			diags,
			policy,
		);
		expect(rA.steps).toHaveLength(1);
		expect(rA.steps[0]?.op).toBe("derive_formula_check");

		const rB = parseNaturalIntentRich(
			"Làm sạch tất cả và tạo cột Thoi_luong_giay = duration_ms / 1000",
			imp.snapshot.descriptor.columns,
			diags,
			policy,
		);
		expect(rB.steps.some((s) => s.op === "trim_and_case")).toBe(true);
		expect(rB.steps.some((s) => s.op === "derive_formula_check")).toBe(true);
	});

	it("NL-08: division by zero in derived column emits #CALC! and FX06", () => {
		const csv = "payment_value,payment_installments\n99.33,8\n24.00,0\n";
		const imp = importCsvBytes(enc(csv));
		expect(imp.kind).toBe("ok");
		if (imp.kind !== "ok") return;

		const res = parseNaturalIntentRich(
			"Create column per_installment = payment_value / payment_installments",
			imp.snapshot.descriptor.columns,
			[],
			policy,
		);
		expect(res.steps).toHaveLength(1);
		const exec = runAllSteps(
			{
				columns: imp.snapshot.descriptor.columns,
				rows: imp.snapshot.rows,
				aggregateViews: {},
			},
			res.steps,
		);
		expect(exec.fx06Count).toBe(1);
		const targetCol =
			res.steps[0]?.op === "derive_formula_check"
				? res.steps[0].targetColumnId
				: "";
		expect(canonicalCellDisplay(exec.state.rows[1]?.cells[targetCol])).toBe(
			"#CALC!",
		);
	});

	it("NL-09 & zero-guessing: emits DisambiguationItem[] on ambiguous/missing columns instead of guessing columns[0]", () => {
		const cols: ColumnDescriptor[] = [
			{
				columnId: "c1",
				ordinal: 0,
				sourceLabel: "actual_price",
				displayLabel: "actual_price",
				inferredType: "decimal",
				inferredRole: "currency",
				hasLeadingZeroEvidence: false,
			},
			{
				columnId: "c2",
				ordinal: 1,
				sourceLabel: "discounted_price",
				displayLabel: "discounted_price",
				inferredType: "decimal",
				inferredRole: "currency",
				hasLeadingZeroEvidence: false,
			},
		];

		const resAmbigCreate = parseNaturalIntentRich(
			"Tạo cột tỷ lệ theo giá",
			cols,
			[],
			policy,
		);
		expect(resAmbigCreate.steps).toHaveLength(0);
		expect(resAmbigCreate.disambiguations).toHaveLength(1);
		expect(resAmbigCreate.disambiguations[0]?.ambiguityType).toBe(
			"ambiguous_column",
		);
		expect(
			resAmbigCreate.disambiguations[0]?.candidates.map((c) => c.columnId),
		).toEqual(["c1", "c2"]);

		const resAmbigRename = parseNaturalIntentRich(
			"đổi tên cột giá thành Giá mới",
			cols,
			[],
			policy,
		);
		expect(resAmbigRename.steps).toHaveLength(0);
		expect(resAmbigRename.disambiguations).toHaveLength(1);
		expect(
			resAmbigRename.disambiguations[0]?.candidates[0]?.suggestedStep?.op,
		).toBe("rename_column");

		// Explicit Order ID + Order Date on train.csv-like schema with multiple date columns
		const trainCols: ColumnDescriptor[] = [
			{
				columnId: "c1",
				ordinal: 0,
				sourceLabel: "Order ID",
				displayLabel: "Order ID",
				inferredType: "text",
				inferredRole: "id",
				hasLeadingZeroEvidence: false,
			},
			{
				columnId: "c2",
				ordinal: 1,
				sourceLabel: "Order Date",
				displayLabel: "Order Date",
				inferredType: "date",
				inferredRole: "date",
				hasLeadingZeroEvidence: false,
			},
			{
				columnId: "c3",
				ordinal: 2,
				sourceLabel: "Ship Date",
				displayLabel: "Ship Date",
				inferredType: "date",
				inferredRole: "date",
				hasLeadingZeroEvidence: false,
			},
		];
		const resExplicitTrain = parseNaturalIntentRich(
			"Tách mã Order ID theo dấu - lấy phần 1; chuẩn hóa ngày DMY cột Order Date",
			trainCols,
			[],
			policy,
		);
		expect(resExplicitTrain.steps.map((s) => s.op)).toEqual([
			"extract_code_pattern",
			"normalize_date",
		]);
		expect(resExplicitTrain.disambiguations).toHaveLength(0);

		const resAmbigDate = parseNaturalIntentRich(
			"chuẩn hóa ngày DMY",
			trainCols,
			[],
			policy,
		);
		expect(resAmbigDate.steps).toHaveLength(0);
		expect(resAmbigDate.disambiguations).toHaveLength(1);
		expect(resAmbigDate.disambiguations[0]?.candidates).toHaveLength(2);
	});

	it("preserves compound 'and'/'và' & 'or'/'hoặc' predicates inside filter_rows and respects existingSteps", () => {
		const csv =
			"Age,Gender,Total Amount\n35,Female,200\n35,Male,200\n22,Female,200\n";
		const imp = importCsvBytes(enc(csv));
		expect(imp.kind).toBe("ok");
		if (imp.kind !== "ok") return;

		const resCompound = parseNaturalIntentRich(
			"filter Age > 30 and Gender = Female",
			imp.snapshot.descriptor.columns,
			[],
			policy,
		);
		expect(resCompound.steps).toHaveLength(1);
		const step = resCompound.steps[0];
		expect(step?.op).toBe("filter_rows");
		if (step?.op === "filter_rows") {
			expect(step.predicate.kind).toBe("and");
		}
		const exec = runAllSteps(
			{
				columns: imp.snapshot.descriptor.columns,
				rows: imp.snapshot.rows,
				aggregateViews: {},
			},
			resCompound.steps,
		);
		expect(exec.state.rows).toHaveLength(1);

		// Existing derived column passed via existingSteps is visible & collision-checked
		const existingStep: PlanStep = {
			id: "prev_1",
			enabled: true,
			op: "derive_formula_check",
			mode: "create",
			expression: { kind: "column", columnId: "c3" },
			targetColumnId: "d_calc_tax_1",
			targetLabel: "tax",
			scale: 2,
			tolerance: 0,
		};
		const resWithExisting = parseNaturalIntentToSteps(
			"Tạo cột tax = Total Amount * 0.1",
			imp.snapshot.descriptor.columns,
			[],
			policy,
			2,
			[existingStep],
		);
		expect(
			resWithExisting.steps[0]?.op === "derive_formula_check" &&
				resWithExisting.steps[0].targetColumnId,
		).toBe("d_calc_tax_2");
	});
});
