import { describe, expect, it } from "vitest";
import {
	createDefaultPolicy,
	DiagnosticFamilySchema,
	FaultCodeSchema,
} from "../../src/domain/index.ts";
import { createDataFlowScheduler } from "../../src/worker/engine.ts";

const enc = (s: string) => new TextEncoder().encode(s);

describe("P5 Lifecycle F10 (T12/T18) & Diagnostic Catalog T23 Coverage", () => {
	it("T23: Diagnostic registry includes all 60 core families + 12 domain families (72 total) and all 26 lifecycle fault codes", () => {
		expect(DiagnosticFamilySchema.options).toHaveLength(72);
		expect(FaultCodeSchema.options).toHaveLength(26);
	});

	it("F10 / T12 / T18: Re-importing identical file allocates new epoch and rejects stale requests; RESET clears snapshot/runs", async () => {
		const scheduler = createDataFlowScheduler({ generation: 1 });
		const csvBytes = enc("id,val\n0001,10\n0002,20");

		// First import -> epoch 1
		const imp1 = await scheduler.handleRequest({
			v: 1,
			requestId: "r-imp-1",
			generation: 1,
			epoch: 1,
			op: "IMPORT",
			payload: { format: "csv", bytes: csvBytes },
		});
		expect(imp1.status).toBe("OK");
		const rev1 = imp1.revision;
		expect(rev1).toBeTruthy();

		// Re-import exact same file -> epoch 2 (same revision, new epoch)
		const imp2 = await scheduler.handleRequest({
			v: 1,
			requestId: "r-imp-2",
			generation: 1,
			epoch: 2,
			op: "IMPORT",
			payload: { format: "csv", bytes: csvBytes },
		});
		expect(imp2.status).toBe("OK");
		expect(imp2.revision).toBe(rev1);

		// Request targeting old epoch 1 with same revision MUST be rejected as STALE_REQUEST
		const staleProfile = await scheduler.handleRequest({
			v: 1,
			requestId: "r-stale",
			generation: 1,
			epoch: 1,
			revision: rev1,
			op: "PROFILE",
			payload: { policy: createDefaultPolicy() },
		});
		expect(staleProfile.status).toBe("ERROR");
		expect(staleProfile.error?.code).toBe("STALE_REQUEST");

		// RESET increments epoch and revokes snapshot
		const resetRes = await scheduler.handleRequest({
			v: 1,
			requestId: "r-reset",
			generation: 1,
			epoch: 2,
			op: "RESET",
			payload: { nextEpoch: 3 },
		});
		expect(resetRes.status).toBe("OK");
		expect(scheduler.getSnapshot()).toBeNull();
	});
});
