import { describe, expect, it } from "vitest";
import {
	RequestEnvelopeSchema,
	WorkspaceKeySchema,
} from "../../src/domain/index.ts";

describe("worker-protocol strict DTO contracts", () => {
	it("accepts valid RequestEnvelope v1", () => {
		const parsed = RequestEnvelopeSchema.safeParse({
			v: 1,
			requestId: "req-001",
			generation: 1,
			epoch: 1,
			op: "IMPORT",
			payload: { format: "csv" },
		});
		expect(parsed.success).toBe(true);
	});

	it("rejects unknown fields in strict mode", () => {
		const parsed = WorkspaceKeySchema.safeParse({
			generation: 1,
			epoch: 1,
			extraInjectedField: "bad",
		});
		expect(parsed.success).toBe(false);
	});
});
