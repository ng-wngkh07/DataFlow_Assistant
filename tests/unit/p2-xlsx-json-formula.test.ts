import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { importJsonBytes } from "../../src/adapters/json.ts";
import {
	importXlsxBytes,
	validateOoxmlContainer,
} from "../../src/adapters/xlsx.ts";
import { executePlanStep } from "../../src/compiler/transforms.ts";
import {
	type ApprovalGrant,
	type CanonicalCell,
	canonicalCellDisplay,
	createDefaultPolicy,
	type FormulaCellMetadata,
	type Plan,
} from "../../src/domain/index.ts";
import { buildPreviewReport } from "../../src/planner/planner.ts";
import { auditSheetFormulas } from "../../src/profiler/formula.ts";
import { verifyStageReadback } from "../../src/verifier/verifier.ts";
import { exportVerifiedXlsx } from "../../src/views/export-xlsx.ts";

const enc = (s: string) => new TextEncoder().encode(s);

describe("P2 Acceptance Fixtures F02, F05 & T03/T06/T07/T17/DQ02-DQ14", () => {
	it("F02 / T03 / DQ02: XLSX ignores hidden/empty sheets, preserves merged anchor A2:A3, and blocks Zip-Bomb before parser", () => {
		const wb = XLSX.utils.book_new();

		// Sheet 1: Empty visible sheet
		const emptyWs: XLSX.WorkSheet = {};
		XLSX.utils.book_append_sheet(wb, emptyWs, "EmptyFirst");

		// Sheet 2: Hidden sheet with data
		const hiddenWs = XLSX.utils.aoa_to_sheet([["secret"], ["hidden_val"]]);
		XLSX.utils.book_append_sheet(wb, hiddenWs, "HiddenData");

		// Sheet 3: Valid visible sheet with merged range A2:A3
		const validWs = XLSX.utils.aoa_to_sheet([
			["Group", "Amount"],
			["North", 100],
			["IGNORED_NON_ANCHOR", 200],
		]);
		validWs["!merges"] = [{ s: { r: 1, c: 0 }, e: { r: 2, c: 0 } }];
		XLSX.utils.book_append_sheet(wb, validWs, "Sales");

		wb.Workbook = {
			Sheets: [{ Hidden: 0 }, { Hidden: 1 }, { Hidden: 0 }],
		};

		const rawBytes = new Uint8Array(
			XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer,
		);

		// Normal import automatically picks visible non-empty sheet 'Sales' and keeps merged anchor A2 only
		const res = importXlsxBytes(rawBytes);
		expect(res.kind).toBe("ok");
		if (res.kind === "ok") {
			expect(res.snapshot.descriptor.sheetName).toBe("Sales");
			expect(res.snapshot.descriptor.mergedRanges).toEqual(["A2:A3"]);
			expect(canonicalCellDisplay(res.snapshot.rows[0]?.cells.c1)).toBe(
				"North",
			);
			expect(res.snapshot.rows[1]?.cells.c1?.tag).toBe("missing");
			expect(
				res.snapshot.importDiagnostics.some((d) => d.family === "IMP10"),
			).toBe(true);
		}

		// Zip-bomb gate blocks excessive decompressed bytes BEFORE SheetJS parser
		const bigPayload = new Uint8Array(200_000);
		bigPayload.fill(65); // Highly compressible 'AAAA...'
		const zipBomb = zipSync({
			"[Content_Types].xml": enc("<Types/>"),
			"xl/workbook.xml": enc("<workbook/>"),
			"xl/worksheets/sheet1.xml": bigPayload,
		});
		const bombCheck = validateOoxmlContainer(zipBomb, {
			maxDecompressedBytes: 50_000,
		});
		expect(bombCheck.ok).toBe(false);
		if (!bombCheck.ok) {
			expect(bombCheck.fault.code).toBe("RESOURCE_LIMIT");
			expect(bombCheck.fault.family).toBe("IMP04");
		}

		// Path traversal inside ZIP blocked with IMP08
		const traversalZip = zipSync({
			"[Content_Types].xml": enc("<Types/>"),
			"xl/workbook.xml": enc("<workbook/>"),
			"../evil.xml": enc("bad"),
		});
		const travCheck = validateOoxmlContainer(traversalZip);
		expect(travCheck.ok).toBe(false);
		if (!travCheck.ok) {
			expect(travCheck.fault.code).toBe("INPUT_MALFORMED");
			expect(travCheck.fault.family).toBe("IMP08");
		}
	});

	it("F02 / T03 / DQ03: JSON preserves 9007199254740993, distinguishes missing vs null, rejects duplicate keys and depth > 8", () => {
		const jsonGood = '[{"id":9007199254740993,"x":null},{"id":2}]';
		const resGood = importJsonBytes(enc(jsonGood));
		expect(resGood.kind).toBe("ok");
		if (resGood.kind === "ok") {
			expect(resGood.snapshot.rows[0]?.cells.c1).toEqual({
				tag: "integer",
				value: "9007199254740993",
				lexeme: "9007199254740993",
			});
			expect(resGood.snapshot.rows[0]?.cells.c2?.tag).toBe("null");
			expect(resGood.snapshot.rows[1]?.cells.c2?.tag).toBe("missing");
		}

		// Duplicate key rejected (IMP11)
		const jsonDup = '[{"x":1,"x":1}]';
		const resDup = importJsonBytes(enc(jsonDup));
		expect(resDup.kind).toBe("error");
		if (resDup.kind === "error") {
			expect(resDup.fault.code).toBe("INPUT_MALFORMED");
			expect(resDup.fault.family).toBe("IMP11");
		}

		// Depth > 8 rejected (IMP04)
		const deep = '[{"a":{"b":{"c":{"d":{"e":{"f":{"g":{"h":1}}}}}}}}]';
		const resDeep = importJsonBytes(enc(deep));
		expect(resDeep.kind).toBe("error");
		if (resDeep.kind === "error") {
			expect(resDeep.fault.code).toBe("RESOURCE_LIMIT");
			expect(resDeep.fault.family).toBe("IMP04");
		}
	});

	it("F05 / T07 / DQ12-DQ14: Formula checker classifies FX01-FX08 including B2*C2 mismatch, stale after clean, cycle, div/0, and unsupported", () => {
		const rawCells = new Map<string, CanonicalCell>([
			["B2", { tag: "integer", value: "3" }],
			["C2", { tag: "integer", value: "10" }],
			["B4", { tag: "integer", value: "0" }],
		]);

		const formulas: FormulaCellMetadata[] = [
			// Mismatch: 3*10=30 vs cached 29 (FX07), later stale when C2 changes to 11 (FX08 -> 33)
			{
				formula: "=B2*C2",
				cachedCell: { tag: "integer", value: "29" },
				sheetId: "S1",
				address: "D2",
			},
			// Missing cache + valid formula (FX01)
			{
				formula: "=SUM(B2:C2)",
				cachedCell: null,
				sheetId: "S1",
				address: "D3",
			},
			// Cache error #REF! + division by zero (FX02 + FX06)
			{
				formula: "=B2/B4",
				cachedCell: { tag: "error", code: "#REF!" },
				sheetId: "S1",
				address: "D4",
			},
			// Circular reference (FX05)
			{
				formula: "=D6+1",
				cachedCell: { tag: "integer", value: "1" },
				sheetId: "S1",
				address: "D5",
			},
			{
				formula: "=D5+1",
				cachedCell: { tag: "integer", value: "2" },
				sheetId: "S1",
				address: "D6",
			},
			// Unsupported function + missing cache simultaneously (FX01 + FX04)
			{
				formula: "=VLOOKUP(B2,A1:B2,2,0)",
				cachedCell: null,
				sheetId: "S1",
				address: "D7",
			},
			// Syntax error (FX03)
			{ formula: "=SUM(B2:C2", cachedCell: null, sheetId: "S1", address: "D8" },
		];

		const cleanedCells = new Map<string, CanonicalCell>([
			["B2", { tag: "integer", value: "3" }],
			["C2", { tag: "integer", value: "11" }],
			["B4", { tag: "integer", value: "0" }],
		]);

		const audit = auditSheetFormulas(formulas, rawCells, {
			cleanedCellMap: cleanedCells,
			mutatedAddresses: new Set(["C2"]),
		});
		const byAddr = new Map(audit.map((a) => [a.address, a]));

		expect(byAddr.get("D2")?.evalStatus).toBe("mismatch_fx07");
		expect(byAddr.get("D2")?.expectedValue).toBe(30);
		expect(byAddr.get("D2")?.stale).toBe(true);
		expect(byAddr.get("D2")?.expectedAfterClean).toBe(33);

		expect(byAddr.get("D3")?.cacheStatus).toBe("missing_fx01");
		expect(byAddr.get("D3")?.expectedValue).toBe(13);

		expect(byAddr.get("D4")?.cacheStatus).toBe("error_fx02");
		expect(byAddr.get("D4")?.evalStatus).toBe("eval_error_fx06");

		expect(byAddr.get("D5")?.evalStatus).toBe("cycle_fx05");
		expect(byAddr.get("D6")?.evalStatus).toBe("cycle_fx05");

		expect(byAddr.get("D7")?.cacheStatus).toBe("missing_fx01");
		expect(byAddr.get("D7")?.evalStatus).toBe("unsupported_fx04");

		expect(byAddr.get("D8")?.evalStatus).toBe("syntax_error_fx03");
	});

	it("T06 / T14 / T17: Runs currency, extract_code_pattern, derive_formula_check, aggregate_group, and XLSX roundtrip preserving leading-zero IDs", () => {
		const jsonData = JSON.stringify([
			{ order_id: "0012-HN", qty: 3, price: "10.000 đ" },
			{ order_id: "0013-SG", qty: 2, price: "25.500 đ" },
			{ order_id: "0014-HN", qty: 5, price: "bad_price" },
		]);
		const imp = importJsonBytes(enc(jsonData));
		expect(imp.kind).toBe("ok");
		if (imp.kind !== "ok") return;

		const policy = createDefaultPolicy();
		const plan: Plan = {
			schemaVersion: 1,
			steps: [
				{
					id: "p1",
					enabled: true,
					op: "parse_currency",
					columnId: "c3",
					locale: "vi-VN",
					currency: "VND",
					scale: 0,
					rounding: "half_up",
					onInvalid: "keep_and_flag",
				},
				{
					id: "e1",
					enabled: true,
					op: "extract_code_pattern",
					sourceColumnId: "c1",
					targetColumnId: "d_region",
					targetLabel: "RegionCode",
					strategy: { kind: "split", delimiter: "-", index: 1 },
				},
				{
					id: "c1_calc",
					enabled: true,
					op: "derive_formula_check",
					mode: "create",
					expression: {
						kind: "binary",
						op: "*",
						left: { kind: "column", columnId: "c2" },
						right: { kind: "column", columnId: "c3" },
					},
					targetColumnId: "d_total",
					targetLabel: "Total",
					scale: 0,
					tolerance: 0,
				},
				{
					id: "agg1",
					enabled: true,
					op: "aggregate_group",
					groupColumnIds: ["d_region"],
					measureColumnId: "d_total",
					aggregation: "sum",
					unit: "VND",
					includeMissingGroup: true,
				},
			],
		};

		const preview = buildPreviewReport(imp.snapshot, plan, policy, 0);
		expect(preview.ok).toBe(true);
		if (!preview.ok) return;

		let state = {
			columns: imp.snapshot.descriptor.columns,
			rows: imp.snapshot.rows,
			aggregateViews: {},
		};
		const effects = [];
		for (const step of plan.steps) {
			const res = executePlanStep(state, step, policy);
			state = res.nextState;
			effects.push(res.effect);
		}

		// Row 1 total = 30000, Row 2 total = 51000, Row 3 price flagged & total #CALC!
		expect(canonicalCellDisplay(state.rows[0]?.cells.d_region)).toBe("HN");
		expect(canonicalCellDisplay(state.rows[0]?.cells.d_total)).toBe("30000");
		expect(canonicalCellDisplay(state.rows[1]?.cells.d_total)).toBe("51000");
		expect(state.rows[2]?.cells.d_total?.tag).toBe("error");

		const grant: ApprovalGrant = {
			approvalId: "apr-p2",
			workspaceKey: imp.snapshot.descriptor.workspaceKey,
			draftSeq: 0,
			previewId: preview.report.previewId,
			planDigest: preview.report.planDigest,
			policyDigest: preview.report.policyDigest,
			confirmEmpty: false,
			issuedAtMs: 100,
			expiresAtMs: 1_000_000,
			consumed: true,
		};

		const verified = verifyStageReadback(
			imp.snapshot,
			plan,
			policy,
			grant,
			{
				columns: state.columns,
				rows: state.rows,
				aggregateViews: state.aggregateViews,
				stepEffects: effects,
			},
			"run-p2",
		);
		expect(verified.ok).toBe(true);
		if (!verified.ok) return;
		expect(verified.manifest.aggregateViewIds).toEqual(["agg1"]);
		expect(verified.aggregateViews.agg1?.rows).toHaveLength(2);

		// Export to XLSX and reopen independently
		const xlsxExp = exportVerifiedXlsx(verified.manifest, verified.rows);
		expect(xlsxExp.ok).toBe(true);
		if (!xlsxExp.ok) return;
		const reopened = importXlsxBytes(xlsxExp.artifact.bytes);
		expect(reopened.kind).toBe("ok");
		if (reopened.kind === "ok") {
			expect(reopened.snapshot.descriptor.rowCount).toBe(3);
			expect(canonicalCellDisplay(reopened.snapshot.rows[0]?.cells.c1)).toBe(
				"0012-HN",
			);
			expect(reopened.snapshot.rows[0]?.cells.c1?.tag).toBe("text");
		}
	});
});
