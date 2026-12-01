import { describe, expect, it } from "vitest";
import { importCsvBytes } from "../../src/adapters/csv.ts";
import { createDefaultPolicy } from "../../src/domain/index.ts";
import {
	type ColumnarReadback,
	verifyColumnarReadback,
} from "../../src/verifier/columnar.ts";

describe("columnar verification gate", () => {
	it("verifies exact readback and blocks mutation, duplicate RID and unexpected schema", async () => {
		const imported = importCsvBytes(
			new TextEncoder().encode("Code,Name\n001,Ada\n002,Lin\n"),
			{},
		);
		if (imported.kind !== "ok") throw new Error("Fixture import failed");
		const descriptor = imported.snapshot.descriptor;
		const first = { rid: 1, values: ["001", "Ada"] };
		const second = { rid: 2, values: ["002", "Lin"] };
		const rows = [first, second];
		const readback: ColumnarReadback = {
			columns: descriptor.columns,
			columnNames: ["_rid", ...descriptor.columns.map((col) => col.columnId)],
			rowCount: 2,
			stepEffects: [],
			aggregateViews: {},
			readRaw: async (afterRid) => (afterRid ? [] : rows),
			readStage: async () => rows,
		};
		const verify = (stage: ColumnarReadback) =>
			verifyColumnarReadback(
				descriptor,
				{ schemaVersion: 1, steps: [] },
				createDefaultPolicy(),
				stage,
				() => {},
			);
		await expect(verify(readback)).resolves.toBeNull();
		await expect(
			verify({
				...readback,
				readStage: async () => [{ rid: 1, values: ["001", "Changed"] }, second],
			}),
		).resolves.toMatchObject({
			code: "VERIFY_FAILED",
			reason: "cell_value_mismatch",
		});
		await expect(
			verify({ ...readback, readStage: async () => [first, first] }),
		).resolves.toMatchObject({
			code: "VERIFY_FAILED",
			reason: "rid_identity_mismatch",
		});
		await expect(
			verify({
				...readback,
				columnNames: [
					"_rid",
					...descriptor.columns.map((col) => col.columnId).reverse(),
				],
			}),
		).resolves.toMatchObject({
			code: "VERIFY_FAILED",
			reason: "schema_mismatch",
		});
	});
});
