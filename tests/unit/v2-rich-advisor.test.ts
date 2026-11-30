import { describe, expect, it } from "vitest";
import { importCsvBytes } from "../../src/adapters/csv.ts";
import {
	buildDiagnosticSuggestions,
	createDefaultPolicy,
	type PreviewRowSample,
	parseNaturalIntentRich,
} from "../../src/domain/index.ts";
import { profileSnapshot } from "../../src/profiler/profile.ts";

describe("Vòng 2: Deep Multi-Clause VI/EN NL Parser & Rich Suggestion Advisor", () => {
	it("parses complex multi-clause Vietnamese descriptions across all 10 allowlist operations", () => {
		const csv = [
			"ma_don,ten_kh,so_luong,don_gia,thanh_tien,ngay_ban,khu_vuc",
			"HN-001,  nguyen van a  ,2,50,100,13/02/2026,HN",
			"SG-002,tran thi b,1,120,120,14/02/2026,SG",
		].join("\n");
		const imp = importCsvBytes(new TextEncoder().encode(csv));
		expect(imp.kind).toBe("ok");
		if (imp.kind !== "ok") return;

		const cols = imp.snapshot.descriptor.columns;
		const policy = createDefaultPolicy();
		const sampleRows: PreviewRowSample[] = [
			{
				rid: 1,
				locator: { kind: "csv", record: 2, startLine: 2 },
				values: {
					c1: "HN-001",
					c2: "  nguyen van a  ",
					c3: "2",
					c4: "50",
					c5: "100",
					c6: "13/02/2026",
					c7: "HN",
				},
				tags: {},
				diffs: {},
			},
		];

		const prompt = [
			"Cắt khoảng trắng và viết hoa chữ cái đầu cột ten_kh",
			"xóa trùng theo ma_don",
			"điền thiếu cột so_luong bằng 0",
			"chuẩn hóa ngày DMY cột ngay_ban",
			"tách mã ma_don theo dấu - lấy phần 1",
			"lọc don_gia từ 20 đến 200",
			"giữ khu_vuc thuộc [HN, SG]",
			"kiểm tra công thức so_luong * don_gia = thanh_tien",
			"nhóm theo khu_vuc tính tổng thanh_tien",
			"đổi tên cột thanh_tien thành Doanh thu",
		].join("; ");

		const res = parseNaturalIntentRich(prompt, cols, [], policy, {
			sampleRows,
		});

		expect(res.unmatchedClauses).toHaveLength(0);
		expect(res.steps.map((s) => s.op)).toEqual([
			"trim_and_case",
			"deduplicate",
			"fill_missing",
			"normalize_date",
			"extract_code_pattern",
			"filter_rows",
			"filter_rows",
			"derive_formula_check",
			"aggregate_group",
			"rename_column",
		]);

		// Verify live Before -> After example is attached to suggestion cards
		const trimSugg = res.suggestions[0];
		expect(trimSugg?.exampleBefore).toContain("  nguyen van a  ");
		expect(trimSugg?.exampleAfter).toContain("Nguyen Van A");

		const dateSugg = res.suggestions[3];
		expect(dateSugg?.exampleBefore).toBe("13/02/2026");
		expect(dateSugg?.exampleAfter).toBe("2026-02-13");

		const renameStep = res.steps[9];
		expect(renameStep?.op === "rename_column" && renameStep.newLabel).toBe(
			"Doanh thu",
		);
	});

	it("inverts exclusion phrasing and reports unmatched clauses transparently without silent drops", () => {
		const csv = "ma,luong,khu_vuc\n0001,10,HN\n0002,80,SG\n";
		const imp = importCsvBytes(new TextEncoder().encode(csv));
		expect(imp.kind).toBe("ok");
		if (imp.kind !== "ok") return;

		const cols = imp.snapshot.descriptor.columns;
		const policy = createDefaultPolicy();
		const res = parseNaturalIntentRich(
			"Xóa dòng có luong < 20; gửi email tự động cho giám đốc",
			cols,
			[],
			policy,
		);

		expect(res.steps).toHaveLength(1);
		const step = res.steps[0];
		expect(step?.op).toBe("filter_rows");
		if (step?.op === "filter_rows" && step.predicate.kind === "compare") {
			// "xóa dòng có luong < 20" -> KEEP luong >= 20
			expect(step.predicate.op).toBe("gte");
			expect(step.predicate.value).toEqual({ tag: "integer", value: "20" });
		}

		// Second clause cannot be mapped -> surfaced cleanly in unmatchedClauses
		expect(res.unmatchedClauses).toHaveLength(1);
		expect(res.unmatchedClauses[0]?.clause).toContain("gửi email");
		expect(res.unmatchedClauses[0]?.hintVi).toContain("10 phép toán");
	});

	it("builds clear diagnostic suggestion cards with concrete Before -> After examples", () => {
		const csv = [
			"ma,ngay,luong,khu_vuc",
			"0012,13/02/2026,2,HN",
			'"0012 ",14/02/2026,,HN',
			'"0012 ",14/02/2026,,HN',
		].join("\n");
		const imp = importCsvBytes(new TextEncoder().encode(csv));
		expect(imp.kind).toBe("ok");
		if (imp.kind !== "ok") return;

		const policy = createDefaultPolicy();
		const prof = profileSnapshot(imp.snapshot, policy);
		const sampleRows: PreviewRowSample[] = [
			{
				rid: 2,
				locator: { kind: "csv", record: 3, startLine: 3 },
				values: { c1: "0012 ", c2: "14/02/2026", c3: "", c4: "HN" },
				tags: {},
				diffs: {},
			},
		];

		const suggs = buildDiagnosticSuggestions(
			prof,
			imp.snapshot.descriptor.columns,
			policy,
			sampleRows,
		);
		expect(suggs.length).toBeGreaterThanOrEqual(3);
		const wsSugg = suggs.find((s) => s.diagnosticFamily === "TXT01");
		expect(wsSugg?.whyVi).toContain("khoảng trắng thừa");
		expect(wsSugg?.exampleBefore).toBe('"0012 "');
		expect(wsSugg?.exampleAfter).toBe('"0012"');
	});
});
