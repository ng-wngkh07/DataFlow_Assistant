import { describe, expect, it } from "vitest";
import { importCsvBytes } from "../../src/adapters/csv.ts";
import {
	executePlanStep,
	type StageState,
} from "../../src/compiler/transforms.ts";
import {
	type ApprovalGrant,
	canonicalCellDisplay,
	createDefaultPolicy,
	type Plan,
} from "../../src/domain/index.ts";
import {
	buildPreviewReport,
	validateAndNormalizePlan,
} from "../../src/planner/planner.ts";
import { profileSnapshot } from "../../src/profiler/profile.ts";
import { verifyStageReadback } from "../../src/verifier/verifier.ts";
import { exportVerifiedCsv } from "../../src/views/export-csv.ts";

const enc = (s: string) => new TextEncoder().encode(s);

function makeGrant(
	previewId: string,
	planDigest: string,
	policyDigest: string,
): ApprovalGrant {
	return {
		approvalId: "apr-test",
		workspaceKey: { generation: 1, epoch: 1, revision: "rev-1" },
		draftSeq: 0,
		previewId,
		planDigest,
		policyDigest,
		confirmEmpty: false,
		issuedAtMs: 1_000,
		expiresAtMs: 1_000_000,
		consumed: true,
	};
}

describe("P1 Acceptance Fixtures F01, F03, F04, F06 & T02/T04/T05/T09/T14/T19/T22", () => {
	it("F01 / T02 / DQ01: handles UTF-8 BOM, semicolons, tabs, multiline quotes, invalid UTF-8, header-only, and single-column confirmation", () => {
		// UTF-8 BOM + semicolon + multiline quoted field + doubled quote
		const csvBomSemi = `\uFEFFma;ghi_chu\r\n0012;"dong 1\r\ndong ""2"""\r\n0013;binh thuong`;
		const res1 = importCsvBytes(enc(csvBomSemi));
		expect(res1.kind).toBe("ok");
		if (res1.kind === "ok") {
			expect(res1.snapshot.rows).toHaveLength(2);
			expect(res1.snapshot.rows[0]?.locator).toEqual({
				kind: "csv",
				record: 2,
				startLine: 2,
			});
			expect(res1.snapshot.rows[1]?.locator).toEqual({
				kind: "csv",
				record: 3,
				startLine: 4,
			});
			expect(canonicalCellDisplay(res1.snapshot.rows[0]?.cells.c1)).toBe(
				"0012",
			);
			expect(res1.snapshot.rows[0]?.cells.c1?.tag).toBe("text");
			expect(canonicalCellDisplay(res1.snapshot.rows[0]?.cells.c2)).toBe(
				'dong 1\r\ndong "2"',
			);
		}

		// Tab delimiter
		const resTab = importCsvBytes(enc("a\tb\n1\t2"));
		expect(resTab.kind).toBe("ok");

		// Header-only -> EMPTY_TABLE / IMP03
		const resHeaderOnly = importCsvBytes(enc("a,b\n"));
		expect(resHeaderOnly.kind).toBe("error");
		if (resHeaderOnly.kind === "error") {
			expect(resHeaderOnly.fault.code).toBe("EMPTY_TABLE");
			expect(resHeaderOnly.fault.family).toBe("IMP03");
		}

		// Missing field -> INPUT_MALFORMED / IMP06 with locator
		const resMalformed = importCsvBytes(enc("a,b\n1,2\n3"));
		expect(resMalformed.kind).toBe("error");
		if (resMalformed.kind === "error") {
			expect(resMalformed.fault.code).toBe("INPUT_MALFORMED");
			expect(resMalformed.fault.family).toBe("IMP06");
			expect(resMalformed.fault.locator).toEqual({
				kind: "csv",
				record: 3,
				startLine: 3,
			});
		}

		// Invalid UTF-8 -> INPUT_MALFORMED / IMP02
		const invalidUtf8 = new Uint8Array([0x61, 0x2c, 0x62, 0x0a, 0xff, 0xfe]);
		const resUtf8 = importCsvBytes(invalidUtf8);
		expect(resUtf8.kind).toBe("error");
		if (resUtf8.kind === "error") {
			expect(resUtf8.fault.family).toBe("IMP02");
		}

		// Single column requires explicit confirmation (IMP05 -> NEEDS_INPUT)
		const resSingle = importCsvBytes(enc("name\nAlice\nBob"));
		expect(resSingle.kind).toBe("needs_input");
		const resSingleConfirmed = importCsvBytes(enc("name\nAlice\nBob"), {
			confirmSingleColumn: true,
		});
		expect(resSingleConfirmed.kind).toBe("ok");
	});

	it("F03 / T04: computes exact health score 100 * 0.675 / 0.85 ~= 79.4117647 with unavailable consistency", () => {
		const csv = "ma,luong\nA,2\nA,2\nB,x\n,3";
		const imp = importCsvBytes(enc(csv));
		expect(imp.kind).toBe("ok");
		if (imp.kind !== "ok") return;

		const policy = createDefaultPolicy({
			columnTargetTypes: { c2: "decimal" },
		});
		const profile = profileSnapshot(imp.snapshot, policy);

		expect(profile.health.completeness.numerator).toBe(7);
		expect(profile.health.completeness.denominator).toBe(8);
		expect(profile.health.uniqueness.numerator).toBe(3);
		expect(profile.health.uniqueness.denominator).toBe(4);
		expect(profile.health.validity.numerator).toBe(3);
		expect(profile.health.validity.denominator).toBe(4);
		expect(profile.health.consistency.available).toBe(false);
		expect(profile.health.consistency.denominator).toBe(0);
		expect(profile.health.score).toBeCloseTo((100 * 0.675) / 0.85, 6);
	});

	it("F04 / T05 / T06 / DQ11: trim -> dedup -> fill median (2) -> normalize DMY vs fill before dedup (6)", () => {
		// 4-row oracle from docs/algorithms/preview-and-approval.md
		const csv = [
			"ma,ngay,luong",
			"0012,13/02/2026,2",
			'"0012 ",14/02/2026,10',
			"0007,03/04/2026,",
			"0009,31/02/2026,",
		].join("\n");
		const imp = importCsvBytes(enc(csv));
		expect(imp.kind).toBe("ok");
		if (imp.kind !== "ok") return;

		const policy = createDefaultPolicy();
		const planA: Plan = {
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
				{
					id: "s2",
					enabled: true,
					op: "deduplicate",
					mode: "key",
					columnIds: ["c1"],
					keep: "first_source",
					incompleteKey: "keep",
				},
				{
					id: "s3",
					enabled: true,
					op: "fill_missing",
					columnId: "c3",
					source: { kind: "statistic", stat: "median", scale: 2 },
				},
				{
					id: "s4",
					enabled: true,
					op: "normalize_date",
					columnId: "c2",
					inputFormat: "DMY",
					onInvalid: "keep_and_flag",
				},
			],
		};

		const previewA = buildPreviewReport(imp.snapshot, planA, policy, 0);
		expect(previewA.ok).toBe(true);
		if (!previewA.ok) return;

		expect(previewA.finalState.rows.map((r) => r.rid)).toEqual([1, 3, 4]);
		expect(canonicalCellDisplay(previewA.finalState.rows[1]?.cells.c3)).toBe(
			"2",
		);
		expect(canonicalCellDisplay(previewA.finalState.rows[2]?.cells.c3)).toBe(
			"2",
		);
		expect(canonicalCellDisplay(previewA.finalState.rows[0]?.cells.c2)).toBe(
			"2026-02-13",
		);
		expect(canonicalCellDisplay(previewA.finalState.rows[1]?.cells.c2)).toBe(
			"2026-04-03",
		);
		expect(canonicalCellDisplay(previewA.finalState.rows[2]?.cells.c2)).toBe(
			"31/02/2026",
		);
		expect(previewA.report.stepEffects[3]?.flaggedCellCount).toBe(1);

		// Move fill_missing BEFORE deduplicate -> median of [2, 10] is 6, planDigest changes
		const [st0, st1, st2, st3] = planA.steps;
		if (!st0 || !st1 || !st2 || !st3) throw new Error("Missing expected steps");
		const planB: Plan = {
			schemaVersion: 1,
			steps: [st0, st2, st1, st3],
		};
		const previewB = buildPreviewReport(imp.snapshot, planB, policy, 1);
		expect(previewB.ok).toBe(true);
		if (!previewB.ok) return;
		expect(previewB.report.planDigest).not.toBe(previewA.report.planDigest);
		expect(canonicalCellDisplay(previewB.finalState.rows[1]?.cells.c3)).toBe(
			"6",
		);

		// Forward dependency on derived column rejected with INVALID_PLAN (T05)
		const invalidForwardPlan: Plan = {
			schemaVersion: 1,
			steps: [
				{
					id: "bad1",
					enabled: true,
					op: "trim_and_case",
					columnId: "d_future",
					nfc: true,
					trim: true,
					collapseSpaces: false,
					casing: "none",
					locale: "vi-VN",
				},
			],
		};
		const invalidCheck = validateAndNormalizePlan(
			invalidForwardPlan,
			imp.snapshot.descriptor.columns,
			policy,
		);
		expect(invalidCheck.ok).toBe(false);
		if (!invalidCheck.ok) {
			expect(invalidCheck.fault.code).toBe("INVALID_PLAN");
			expect(invalidCheck.fault.stepId).toBe("bad1");
		}
	});

	it("F06 / T09 / T14 / T19 / T22: preview <= 1,000 rows, full export 1,200 verified rows with leading-zero IDs, CSV injection guard, and verifier fault injection", () => {
		const header = "id,seq,note";
		const dataLines = Array.from({ length: 1250 }, (_, idx) => {
			const num = idx + 1;
			const paddedId = String(num).padStart(4, "0");
			const note = num === 51 ? "=CMD()" : `Tiếng Việt ${num}`;
			return `${paddedId},${num},${note}`;
		});
		const imp = importCsvBytes(enc([header, ...dataLines].join("\n")));
		expect(imp.kind).toBe("ok");
		if (imp.kind !== "ok") return;

		const policy = createDefaultPolicy();
		const plan: Plan = {
			schemaVersion: 1,
			steps: [
				{
					id: "f1",
					enabled: true,
					op: "filter_rows",
					predicate: {
						kind: "compare",
						columnId: "c2",
						op: "gt",
						value: { tag: "integer", value: "50" },
					},
					unknownPolicy: "drop",
				},
			],
		};

		const preview = buildPreviewReport(imp.snapshot, plan, policy, 0);
		expect(preview.ok).toBe(true);
		if (!preview.ok) return;
		expect(preview.report.sampleRows).toHaveLength(1000); // UI preview capped at 1,000
		expect(preview.report.outputRowCount).toBe(1200); // Exact count on full dataset

		// Run stage + independent verifier
		let state: StageState = {
			columns: imp.snapshot.descriptor.columns,
			rows: imp.snapshot.rows,
			aggregateViews: {},
		};
		const firstStep = plan.steps[0];
		if (!firstStep) throw new Error("Missing filter step");
		const eff = executePlanStep(state, firstStep, policy);
		state = eff.nextState;

		const grant = makeGrant(
			preview.report.previewId,
			preview.report.planDigest,
			preview.report.policyDigest,
		);

		// T19: Inject protected cell mutation -> VERIFY_FAILED
		const corrupted = verifyStageReadback(
			imp.snapshot,
			plan,
			policy,
			grant,
			{
				columns: state.columns,
				rows: state.rows,
				aggregateViews: state.aggregateViews,
				stepEffects: [eff.effect],
			},
			"run-bad",
			{ corruptProtectedCell: { rid: 51, columnId: "c1" } },
		);
		expect(corrupted.ok).toBe(false);
		if (!corrupted.ok) expect(corrupted.fault.code).toBe("VERIFY_FAILED");

		// T19: Missing readback -> UNVERIFIABLE
		const unverifiable = verifyStageReadback(
			imp.snapshot,
			plan,
			policy,
			grant,
			null,
			"run-missing",
			{ missingReadback: true },
		);
		expect(unverifiable.ok).toBe(false);
		if (!unverifiable.ok) expect(unverifiable.fault.code).toBe("UNVERIFIABLE");

		// Clean verification
		const verified = verifyStageReadback(
			imp.snapshot,
			plan,
			policy,
			grant,
			{
				columns: state.columns,
				rows: state.rows,
				aggregateViews: state.aggregateViews,
				stepEffects: [eff.effect],
			},
			"run-ok",
		);
		expect(verified.ok).toBe(true);
		if (!verified.ok) return;

		// T22: Injected writer failure & row mismatch
		const failWrite = exportVerifiedCsv(verified.manifest, verified.rows, {
			injectWriteErrorAfterRows: 100,
		});
		expect(failWrite.ok).toBe(false);
		if (!failWrite.ok) expect(failWrite.fault.code).toBe("EXPORT_FAILED");

		const failCount = exportVerifiedCsv(verified.manifest, verified.rows, {
			injectRowCountMismatch: true,
		});
		expect(failCount.ok).toBe(false);
		if (!failCount.ok) expect(failCount.fault.code).toBe("EXPORT_FAILED");

		// Full export: 1,200 rows, UTF-8 BOM, leading-zero IDs 0051..1250, formula escaped '=CMD()
		const exported = exportVerifiedCsv(verified.manifest, verified.rows);
		expect(exported.ok).toBe(true);
		if (!exported.ok) return;
		expect(exported.artifact.writtenDataRows).toBe(1200);
		expect(exported.artifact.escapedFormulaCells).toBe(1);
		expect(exported.artifact.content.startsWith("\uFEFF")).toBe(true);

		// Reopen exported CSV independently
		const reopened = importCsvBytes(exported.artifact.bytes);
		expect(reopened.kind).toBe("ok");
		if (reopened.kind === "ok") {
			expect(reopened.snapshot.descriptor.rowCount).toBe(1200);
			expect(canonicalCellDisplay(reopened.snapshot.rows[0]?.cells.c1)).toBe(
				"0051",
			);
			expect(canonicalCellDisplay(reopened.snapshot.rows[1199]?.cells.c1)).toBe(
				"1250",
			);
			expect(canonicalCellDisplay(reopened.snapshot.rows[0]?.cells.c3)).toBe(
				"'=CMD()",
			);
		}
	});
});
