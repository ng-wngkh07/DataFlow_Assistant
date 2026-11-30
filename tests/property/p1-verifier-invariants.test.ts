import { fc, test } from "@fast-check/vitest";
import { describe, expect } from "vitest";
import { importCsvBytes } from "../../src/adapters/csv.ts";
import { executePlanStep } from "../../src/compiler/transforms.ts";
import {
	type ApprovalGrant,
	canonicalCellEquals,
	createDefaultPolicy,
	type Plan,
} from "../../src/domain/index.ts";
import { buildPreviewReport } from "../../src/planner/planner.ts";
import { verifyStageReadback } from "../../src/verifier/verifier.ts";
import { exportVerifiedCsv } from "../../src/views/export-csv.ts";

describe("PBT: Verifier write-confinement, rid monotonicity, and full CSV export conservation", () => {
	test.prop(
		[
			fc.array(
				fc.record({
					code: fc.stringMatching(/^0[0-9]{3}$/),
					label: fc.stringMatching(/^[A-Za-z0-9 ]{1,12}$/),
					amount: fc.integer({ min: -500, max: 500 }),
				}),
				{ minLength: 1, maxLength: 40 },
			),
			fc.integer({ min: -250, max: 250 }),
		],
		{ seed: 20261130, numRuns: 30 },
	)(
		"preserves rid ordering, write confinement on c1/c3, and exact row count on export",
		(records, threshold) => {
			const csvLines = [
				"id,label,amount",
				...records.map((r) => `${r.code},"${r.label}",${r.amount}`),
			];
			const imp = importCsvBytes(new TextEncoder().encode(csvLines.join("\n")));
			expect(imp.kind).toBe("ok");
			if (imp.kind !== "ok") return;

			const policy = createDefaultPolicy();
			const plan: Plan = {
				schemaVersion: 1,
				steps: [
					{
						id: "t1",
						enabled: true,
						op: "trim_and_case",
						columnId: "c2",
						nfc: true,
						trim: true,
						collapseSpaces: true,
						casing: "none",
						locale: "vi-VN",
					},
					{
						id: "f1",
						enabled: true,
						op: "filter_rows",
						predicate: {
							kind: "compare",
							columnId: "c3",
							op: "gte",
							value: { tag: "integer", value: String(threshold) },
						},
						unknownPolicy: "drop",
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

			const grant: ApprovalGrant = {
				approvalId: "apr-pbt",
				workspaceKey: imp.snapshot.descriptor.workspaceKey,
				draftSeq: 0,
				previewId: preview.report.previewId,
				planDigest: preview.report.planDigest,
				policyDigest: preview.report.policyDigest,
				confirmEmpty: state.rows.length === 0,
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
				"run-pbt",
			);
			expect(verified.ok).toBe(true);
			if (!verified.ok) return;

			// Invariant 1: Strict ascending rid order
			for (let i = 1; i < verified.rows.length; i++) {
				expect(
					(verified.rows[i]?.rid ?? 0) > (verified.rows[i - 1]?.rid ?? 0),
				).toBe(true);
			}

			// Invariant 2: Protected columns c1 and c3 match immutable raw snapshot exactly
			const rawByRid = new Map(imp.snapshot.rows.map((r) => [r.rid, r]));
			for (const row of verified.rows) {
				const raw = rawByRid.get(row.rid);
				expect(canonicalCellEquals(row.cells.c1, raw?.cells.c1)).toBe(true);
				expect(canonicalCellEquals(row.cells.c3, raw?.cells.c3)).toBe(true);
			}

			// Invariant 3: Export row count equals verified manifest count
			const exported = exportVerifiedCsv(verified.manifest, verified.rows);
			expect(exported.ok).toBe(true);
			if (exported.ok) {
				expect(exported.artifact.writtenDataRows).toBe(
					verified.manifest.verifiedRowCount,
				);
			}
		},
	);
});
