import { describe, expect, it } from "vitest";
import {
	importCsvBytes,
	inferColumnRoleAndType,
} from "../../src/adapters/csv.ts";
import { executePlanStep } from "../../src/compiler/transforms.ts";
import {
	canonicalCellDisplay,
	canonicalCellToNumber,
	createDefaultPolicy,
} from "../../src/domain/index.ts";
import { profileSnapshot } from "../../src/profiler/profile.ts";

const enc = (s: string) => new TextEncoder().encode(s);

describe("M2-A CSV Scientific Notation, Missing-Token Inference, SCH04 & TXT05", () => {
	it("T-K08: parses finite scientific notation as decimal/metric in both CSV import and text-only columnar inference", () => {
		const csv = [
			"track,instrumentalness,energy",
			"A,1.01e-06,0.85",
			"B,5.5e-04,0.72",
			"C,-2.5E+3,0e0",
			"D,1e-05,0.5",
		].join("\n");
		const imp = importCsvBytes(enc(csv));
		expect(imp.kind).toBe("ok");
		if (imp.kind !== "ok") return;

		expect(imp.snapshot.descriptor.columns[1]?.inferredType).toBe("decimal");
		expect(imp.snapshot.descriptor.columns[1]?.inferredRole).toBe("metric");
		expect(imp.snapshot.descriptor.columns[2]?.inferredType).toBe("decimal");

		const c1Cell = imp.snapshot.rows[0]?.cells.c2;
		expect(c1Cell?.tag).toBe("decimal");
		expect(canonicalCellToNumber(c1Cell)).toBeCloseTo(1.01e-6, 12);

		// Verify derive_formula_check works on scientific notation cells without #CALC!
		const eff = executePlanStep(
			{
				columns: imp.snapshot.descriptor.columns,
				rows: imp.snapshot.rows,
				aggregateViews: {},
			},
			{
				id: "s1",
				enabled: true,
				op: "derive_formula_check",
				mode: "create",
				expression: {
					kind: "binary",
					op: "*",
					left: { kind: "column", columnId: "c2" },
					right: { kind: "literal", value: "1000" },
				},
				targetColumnId: "d_calc_scaled_1",
				targetLabel: "scaled",
				scale: 4,
				tolerance: 0,
			},
			createDefaultPolicy(),
		);
		expect(eff.effect.flaggedCellCount).toBe(0);
		expect(
			canonicalCellDisplay(eff.nextState.rows[0]?.cells.d_calc_scaled_1),
		).toBe("0.0010");

		// DuckDbColumnarSession passes { tag: "text" } cells into inferColumnRoleAndType
		const textOnlyInferred = inferColumnRoleAndType("instrumentalness", [
			{ tag: "text", value: "1.01e-06", lexeme: "1.01e-06" },
			{ tag: "text", value: "5.5e-04", lexeme: "5.5e-04" },
			{ tag: "text", value: "0e0", lexeme: "0e0" },
		]);
		expect(textOnlyInferred.inferredType).toBe("decimal");
		expect(textOnlyInferred.inferredRole).toBe("metric");
	});

	it("T-K04: tolerates candidate missing tokens (N/A, NA, NULL, None, NaN, -) for numeric inference while emitting SCH04", () => {
		const csv = [
			"patient_id,bmi,sku",
			"1,24.5,N/A",
			"2,N/A,SKU-02",
			"3,31.2,SKU-03",
			"4,NULL,SKU-04",
			"5,28.0,SKU-05",
			"6,NaN,SKU-06",
			"7,None,SKU-07",
			"8,-,SKU-08",
		].join("\n");
		const imp = importCsvBytes(enc(csv));
		expect(imp.kind).toBe("ok");
		if (imp.kind !== "ok") return;

		expect(imp.snapshot.descriptor.columns[1]?.inferredType).toBe("decimal");
		expect(imp.snapshot.descriptor.columns[1]?.inferredRole).toBe("metric");
		expect(imp.snapshot.descriptor.columns[2]?.inferredType).toBe("text");
		expect(imp.snapshot.descriptor.columns[2]?.inferredRole).toBe("id");
		expect(imp.snapshot.rows[0]?.cells.c3).toEqual({
			tag: "text",
			value: "N/A",
			lexeme: "N/A",
		});

		const profDefault = profileSnapshot(imp.snapshot, createDefaultPolicy());
		const sch04Cols = profDefault.diagnostics
			.filter((d) => d.family === "SCH04")
			.map((d) => d.columnId);
		expect(sch04Cols).toContain("c2");
		expect(sch04Cols).toContain("c3");

		// Confirming policy missing tokens enables median imputation on bmi and clears SCH04
		const policyConfirmed = createDefaultPolicy({
			missingTokensByColumn: {
				c2: ["N/A", "NA", "NULL", "None", "NaN", "-"],
			},
		});
		const filled = executePlanStep(
			{
				columns: imp.snapshot.descriptor.columns,
				rows: imp.snapshot.rows,
				aggregateViews: {},
			},
			{
				id: "fill_bmi",
				enabled: true,
				op: "fill_missing",
				columnId: "c2",
				source: { kind: "statistic", stat: "median", scale: 2 },
			},
			policyConfirmed,
		);
		expect(canonicalCellDisplay(filled.nextState.rows[1]?.cells.c2)).toBe("28");
		expect(canonicalCellDisplay(filled.nextState.rows[5]?.cells.c2)).toBe("28");

		// All-missing-token column stays text (never integer/decimal)
		const allMissing = inferColumnRoleAndType("empty_tokens", [
			{ tag: "text", value: "N/A", lexeme: "N/A" },
			{ tag: "text", value: "NULL", lexeme: "NULL" },
			{ tag: "text", value: "NaN", lexeme: "NaN" },
		]);
		expect(allMissing.inferredType).toBe("text");

		// Mixed invalid text column stays text
		const mixedInvalid = inferColumnRoleAndType("bmi", [
			{ tag: "decimal", value: "24.5", lexeme: "24.5" },
			{ tag: "text", value: "N/A", lexeme: "N/A" },
			{ tag: "text", value: "abc", lexeme: "abc" },
		]);
		expect(mixedInvalid.inferredType).toBe("text");
	});

	it("T-K07 & TXT05: preserves leading-zero IDs, exponential lookalikes ('00e1', '01e2'), non-finite '1e500', and post-200 row leading zeros", () => {
		const edgeCsv = [
			"zip,code,overflow",
			"09790,00e1,1e500",
			"01037,01e2,-00e1",
			"0012,00.5,-0012",
		].join("\n");
		const impEdge = importCsvBytes(enc(edgeCsv));
		expect(impEdge.kind).toBe("ok");
		if (impEdge.kind !== "ok") return;

		expect(impEdge.snapshot.descriptor.columns[0]?.inferredType).toBe("text");
		expect(impEdge.snapshot.descriptor.columns[0]?.hasLeadingZeroEvidence).toBe(
			true,
		);
		expect(impEdge.snapshot.descriptor.columns[1]?.inferredType).toBe("text");
		expect(impEdge.snapshot.descriptor.columns[2]?.inferredType).toBe("text");
		expect(impEdge.snapshot.rows[0]?.cells.c2).toEqual({
			tag: "text",
			value: "00e1",
			lexeme: "00e1",
		});
		expect(impEdge.snapshot.rows[1]?.cells.c2).toEqual({
			tag: "text",
			value: "01e2",
			lexeme: "01e2",
		});
		expect(impEdge.snapshot.rows[0]?.cells.c3).toEqual({
			tag: "text",
			value: "1e500",
			lexeme: "1e500",
		});

		// Post-200 row leading-zero detection normalizes rows 1..205 to text
		const lines = ["zip,val"];
		for (let i = 0; i < 205; i++) {
			lines.push(`${10001 + i},${i}`);
		}
		lines.push("01037,999");
		const impLate = importCsvBytes(enc(lines.join("\n")));
		expect(impLate.kind).toBe("ok");
		if (impLate.kind !== "ok") return;
		expect(impLate.snapshot.descriptor.columns[0]?.inferredType).toBe("text");
		expect(impLate.snapshot.descriptor.columns[0]?.hasLeadingZeroEvidence).toBe(
			true,
		);
		expect(impLate.snapshot.rows[0]?.cells.c1?.tag).toBe("text");
		expect(impLate.snapshot.rows[205]?.cells.c1).toEqual({
			tag: "text",
			value: "01037",
			lexeme: "01037",
		});
	});

	it("strips UTF-8 BOM cleanly from first header (product_category_name_translation.csv)", () => {
		const rawBody =
			"product_category_name,product_category_name_english\nbeleza_saude,health_beauty\n";
		const bodyBytes = enc(rawBody);
		const withBom = new Uint8Array(3 + bodyBytes.length);
		withBom[0] = 0xef;
		withBom[1] = 0xbb;
		withBom[2] = 0xbf;
		withBom.set(bodyBytes, 3);

		const imp = importCsvBytes(withBom);
		expect(imp.kind).toBe("ok");
		if (imp.kind !== "ok") return;
		expect(imp.snapshot.descriptor.columns[0]?.sourceLabel).toBe(
			"product_category_name",
		);
		expect(
			imp.snapshot.descriptor.columns[0]?.sourceLabel.charCodeAt(0),
		).not.toBe(0xfeff);
	});
});
