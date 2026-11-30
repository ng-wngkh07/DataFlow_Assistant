import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { importCsvBytes } from "../../src/adapters/csv.ts";
import { importXlsxBytes } from "../../src/adapters/xlsx.ts";
import {
	BUDGET_LIMITS,
	buildDiagnosticQuickFix,
	createDefaultPolicy,
	createFault,
	type Plan,
	parseNaturalIntentToSteps,
} from "../../src/domain/index.ts";
import { buildPreviewReport } from "../../src/planner/planner.ts";
import { profileSnapshot } from "../../src/profiler/profile.ts";
import { formatFaultMessage } from "../../src/workspace/i18n.ts";

describe("Stage 2 Overhaul: Profiling, Formula Audits, Local Advisor, Live Diffs & Budgets", () => {
	it("integrates Excel formula audits (FX01-FX07) into profileSnapshot and consistency score", () => {
		const wb = XLSX.utils.book_new();
		const ws: XLSX.WorkSheet = {
			A1: { t: "s", v: "qty" },
			B1: { t: "s", v: "price" },
			C1: { t: "s", v: "total" },
			A2: { t: "n", v: 2 },
			B2: { t: "n", v: 50 },
			C2: { t: "n", v: 100, f: "A2*B2" }, // valid formula
			A3: { t: "n", v: 3 },
			B3: { t: "n", v: 50 },
			C3: { t: "n", v: 999, f: "A3*B3" }, // FX07 cached value mismatch (expected 150)
			A4: { t: "n", v: 4 },
			B4: { t: "n", v: 50 },
			C4: { t: "n", v: 200, f: "NOW()" }, // FX04 volatile formula
			"!ref": "A1:C4",
		};
		XLSX.utils.book_append_sheet(wb, ws, "Orders");
		const xlsxBytes = new Uint8Array(
			XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer,
		);

		const imported = importXlsxBytes(xlsxBytes);
		expect(imported.kind).toBe("ok");
		if (imported.kind !== "ok") return;

		const policy = createDefaultPolicy();
		const prof = profileSnapshot(imported.snapshot, policy);

		expect(prof.formulaAudits.length).toBeGreaterThanOrEqual(3);
		expect(
			prof.formulaAudits.some((f) => f.evalStatus === "mismatch_fx07"),
		).toBe(true);
		expect(
			prof.formulaAudits.some((f) => f.evalStatus === "unsupported_fx04"),
		).toBe(true);
		expect(prof.diagnostics.some((d) => d.family === "FX07")).toBe(true);
		expect(prof.diagnostics.some((d) => d.family === "FX04")).toBe(true);
		expect(prof.health.consistency.available).toBe(true);
		// C2 (match) + C3 (FX07 mismatch) are evaluable; C4 (NOW() FX04) is excluded from denominator
		expect(prof.health.consistency.denominator).toBe(2);
		expect(prof.health.consistency.numerator).toBe(1);
		expect(prof.health.consistency.ratio).toBe(0.5);
	});

	it("computes per-column profiles, affectedRids, and DOM02/DOM04 contextual diagnostics", () => {
		const csv = [
			"order_id,customer_name,email,quantity,amount,status",
			"0001,  Alice  ,alice@example.com,-5,100,paid",
			"0002,Bob,invalid-email-format,3,-20,paid",
			"0002,Bob,invalid-email-format,3,-20,paid",
		].join("\n");
		const imported = importCsvBytes(new TextEncoder().encode(csv));
		expect(imported.kind).toBe("ok");
		if (imported.kind !== "ok") return;

		const prof = profileSnapshot(imported.snapshot, createDefaultPolicy());

		expect(prof.columnProfiles.length).toBe(6);
		const idCol = prof.columnProfiles.find((c) => c.sourceLabel === "order_id");
		expect(idCol?.leadingZeroCount).toBe(3);

		const wsDiag = prof.diagnostics.find((d) => d.family === "TXT01");
		expect(wsDiag?.affectedRids).toEqual([1]);

		const dupDiag = prof.diagnostics.find((d) => d.family === "TXT07");
		expect(dupDiag?.affectedRids).toEqual([3]);

		// DOM02: negative quantity/amount; DOM04: malformed contact email
		expect(prof.diagnostics.some((d) => d.family === "DOM02")).toBe(true);
		expect(prof.diagnostics.some((d) => d.family === "DOM04")).toBe(true);
	});

	it("parses VI/EN natural language intents and generates 1-click Quick Fix steps from diagnostics", () => {
		const csv = [
			"order_id,customer_name,amount,order_date,region",
			"0001,  Alice  ,120,15/01/2026,HN",
			"0002,Bob,30,16/01/2026,HCM",
			"0002,Bob,30,16/01/2026,HCM",
		].join("\n");
		const imported = importCsvBytes(new TextEncoder().encode(csv));
		expect(imported.kind).toBe("ok");
		if (imported.kind !== "ok") return;

		const cols = imported.snapshot.descriptor.columns;
		const policy = createDefaultPolicy();
		const prof = profileSnapshot(imported.snapshot, policy);

		// VI natural language: dedup + trim + filter > 50 + aggregate
		const nlVi = parseNaturalIntentToSteps(
			"Xóa trùng lặp, chuẩn hóa khoảng trắng, lọc dòng lớn hơn 50 và tổng hợp theo region",
			cols,
			prof.diagnostics,
			policy,
		);
		expect(nlVi.steps.some((s) => s.op === "deduplicate")).toBe(true);
		expect(nlVi.steps.some((s) => s.op === "trim_and_case")).toBe(true);
		expect(nlVi.steps.some((s) => s.op === "filter_rows")).toBe(true);
		expect(nlVi.steps.some((s) => s.op === "aggregate_group")).toBe(true);

		// EN natural language: auto-clean from diagnostics
		const nlEn = parseNaturalIntentToSteps(
			"Auto clean all detected issues",
			cols,
			prof.diagnostics,
			policy,
		);
		expect(nlEn.steps.length).toBeGreaterThanOrEqual(2);

		// Quick Fix from diagnostic
		const wsDiag = prof.diagnostics.find((d) => d.family === "TXT01");
		expect(wsDiag).toBeDefined();
		if (wsDiag) {
			const fixStep = buildDiagnosticQuickFix(wsDiag, cols, policy, 1);
			expect(fixStep?.op).toBe("trim_and_case");
		}
	});

	it("populates Live Diffs (before -> after, created) and removedSampleRids in buildPreviewReport", () => {
		const csv = [
			"id,name,val",
			"0001,  alice  ,10",
			"0002,bob,100",
			"0003,charlie,200",
		].join("\n");
		const imported = importCsvBytes(new TextEncoder().encode(csv));
		expect(imported.kind).toBe("ok");
		if (imported.kind !== "ok") return;

		const plan: Plan = {
			schemaVersion: 1,
			steps: [
				{
					id: "s1",
					enabled: true,
					op: "trim_and_case",
					columnId: "c2",
					nfc: true,
					trim: true,
					collapseSpaces: true,
					casing: "upper",
					locale: "vi-VN",
				},
				{
					id: "s2",
					enabled: true,
					op: "filter_rows",
					predicate: {
						kind: "compare",
						columnId: "c3",
						op: "gt",
						value: { tag: "integer", value: "50" },
					},
					unknownPolicy: "keep",
				},
				{
					id: "s3",
					enabled: true,
					op: "extract_code_pattern",
					sourceColumnId: "c1",
					targetColumnId: "c1_prefix",
					strategy: { kind: "prefix", length: 2 },
				},
			],
		};

		const preview = buildPreviewReport(
			imported.snapshot,
			plan,
			createDefaultPolicy(),
			1,
		);
		expect(preview.ok).toBe(true);
		if (!preview.ok) return;

		expect(preview.report.outputRowCount).toBe(2);
		expect(preview.report.removedSampleRids).toEqual([1]);

		const row2 = preview.report.sampleRows.find((r) => r.rid === 2);
		expect(row2?.diffs.c2).toEqual({
			before: "bob",
			after: "BOB",
			kind: "modified",
		});
		expect(row2?.diffs.c1_prefix).toEqual({
			before: "",
			after: "00",
			kind: "created",
		});
	});

	it("enforces updated 200 MiB CSV / 100 MiB JSON budgets and formats human-readable RESOURCE_LIMIT errors", () => {
		expect(BUDGET_LIMITS.maxCsvBytes).toBe(200 * 1024 * 1024);
		expect(BUDGET_LIMITS.maxJsonBytes).toBe(100 * 1024 * 1024);
		expect(BUDGET_LIMITS.maxXlsxCompressedBytes).toBe(25 * 1024 * 1024);
		expect(BUDGET_LIMITS.maxXlsxDecompressedBytes).toBe(150 * 1024 * 1024);
		expect(BUDGET_LIMITS.maxRows).toBe(2_000_000);
		expect(BUDGET_LIMITS.maxLogicalCells).toBe(20_000_000);

		const small = new TextEncoder().encode("a,b\n1,2\n");
		const res = importCsvBytes(small, { maxBytes: 4 });
		expect(res.kind).toBe("error");
		if (res.kind === "error") {
			expect(res.fault.code).toBe("RESOURCE_LIMIT");
			expect(res.fault.safeArgs.bytes).toBe(small.byteLength);
			expect(res.fault.safeArgs.limit).toBe(4);
		}

		const fault = createFault({
			code: "RESOURCE_LIMIT",
			family: "IMP04",
			reason: "csv_file_exceeds_byte_budget",
			phase: "IMPORT",
			safeArgs: {
				bytes: 215 * 1024 * 1024,
				limit: BUDGET_LIMITS.maxCsvBytes,
				actualMiB: 215,
				limitMiB: 200,
			},
		});
		const msgVi = formatFaultMessage(fault, "vi");
		const msgEn = formatFaultMessage(fault, "en");
		expect(msgVi).toContain("215");
		expect(msgVi).toContain("200 MiB");
		expect(msgEn).toContain("215");
		expect(msgEn).toContain("200 MiB");
	});
});
