import { describe, expect, it } from "vitest";
import { importCsvBytes } from "../../src/adapters/csv.ts";
import {
	createDefaultPolicy,
	filterCuratedRecipes,
	type Plan,
} from "../../src/domain/index.ts";
import {
	AiGatewayService,
	MODEL_ROUTING_POLICY,
	PLAN_STRUCTURED_JSON_SCHEMA,
	SUGGEST_OUTLIER_STRUCTURED_JSON_SCHEMA,
} from "../../src/edge/gateway.ts";
import { buildNodeBundleReport } from "../../src/planner/planner.ts";

describe("Meta Blueprint Top 7 Upgrades: Recipe Gallery, Split-Quarantine NDV, Prefix Pinning & Edge Digest Cache", () => {
	it("ranks and auto-binds Offline Curated Recipe Gallery templates by inferred table context", () => {
		const csv = [
			"order_id,order_date,qty,unit_price,region",
			"0001,13/02/2026,2,50,HN",
			"0002,14/02/2026,,120,SG",
		].join("\n");
		const imp = importCsvBytes(new TextEncoder().encode(csv));
		expect(imp.kind).toBe("ok");
		if (imp.kind !== "ok") return;

		const ranked = filterCuratedRecipes("", "all", "sales");
		expect(ranked[0]?.id).toBe("tpl_sales_hygiene");

		const searchFinance = filterCuratedRecipes("tài chính", "all");
		expect(searchFinance.some((t) => t.id === "tpl_finance_audit")).toBe(true);

		const steps = ranked[0]?.buildSteps(
			imp.snapshot.descriptor.columns,
			createDefaultPolicy(),
			1,
		);
		expect(steps?.length).toBeGreaterThanOrEqual(4);
		expect(steps?.some((s) => s.op === "deduplicate")).toBe(true);
		expect(steps?.some((s) => s.op === "aggregate_group")).toBe(true);
	});

	it("computes n8n 3-Column NDV bundle with Split-Quarantine Rejected Rows and Prefix Pinning Cache HIT", () => {
		const csv = [
			"id,name,amount",
			"0001,  alice  ,10",
			"0002,bob,80",
			"0003,charlie,120",
			"0003,charlie,120",
		].join("\n");
		const imp = importCsvBytes(new TextEncoder().encode(csv));
		expect(imp.kind).toBe("ok");
		if (imp.kind !== "ok") return;

		const policy = createDefaultPolicy();
		const plan: Plan = {
			schemaVersion: 1,
			steps: [
				{
					id: "s1_dedup",
					enabled: true,
					op: "deduplicate",
					mode: "whole_row",
					keep: "first_source",
					incompleteKey: "keep",
				},
				{
					id: "s2_filter",
					enabled: true,
					op: "filter_rows",
					predicate: {
						kind: "compare",
						columnId: "c3",
						op: "gte",
						value: { tag: "integer", value: "50" },
					},
					unknownPolicy: "keep",
				},
			],
		};

		// Inspect Node 1 (deduplicate) -> should quarantine 1 duplicate row (rid=4)
		const b1 = buildNodeBundleReport(imp.snapshot, plan, policy, "s1_dedup");
		expect(b1.ok).toBe(true);
		if (!b1.ok) return;
		expect(b1.bundle.inputRowCount).toBe(4);
		expect(b1.bundle.outputRowCount).toBe(3);
		expect(b1.bundle.rejectedTotalCount).toBe(1);
		expect(b1.bundle.rejectedReason).toBe("duplicate_removed");
		expect(b1.bundle.rejectedSampleRows[0]?.rid).toBe(4);

		// Inspect Node 2 (filter_rows) passing Node 1's pinned prefix -> HIT + quarantine rid=1 (amount=10)
		const b2 = buildNodeBundleReport(imp.snapshot, plan, policy, "s2_filter", {
			prefixDigest: b1.outputPrefixDigest,
			state: b1.outputState,
		});
		expect(b2.ok).toBe(true);
		if (!b2.ok) return;
		expect(b2.bundle.pinnedCacheHit).toBe(true);
		expect(b2.bundle.inputRowCount).toBe(3);
		expect(b2.bundle.outputRowCount).toBe(2);
		expect(b2.bundle.rejectedTotalCount).toBe(1);
		expect(b2.bundle.rejectedReason).toBe("filtered_out");
		expect(b2.bundle.rejectedSampleRows[0]?.rid).toBe(1);
	});

	it("enforces Edge Structured Output schemas, Exact 24h Canonical-Digest Cache, and categorySample cache bypass", async () => {
		expect(MODEL_ROUTING_POLICY.primaryModel).toContain("flash");
		expect(PLAN_STRUCTURED_JSON_SCHEMA.required).toContain("suggestions");
		expect(SUGGEST_OUTLIER_STRUCTURED_JSON_SCHEMA.required).toContain(
			"recommendedMethod",
		);

		let providerCalls = 0;
		let nowMs = 1_000_000;
		const gw = new AiGatewayService({
			allowedOrigins: ["https://kndataflow.local"],
			now: () => nowMs,
			primary: {
				name: "mock-gemini",
				async callPlan() {
					providerCalls += 1;
					return {
						suggestions: [
							{
								op: "trim_and_case",
								columnAlias: "p1",
								reasonCode: "TRIM_TEXT",
							},
						],
						clarifications: [],
					};
				},
				async callSuggest() {
					return { recommendedMethod: "KEEP", reasonCode: "DEFAULT_KEEP" };
				},
			},
		});

		const minimalPayload = {
			version: 1,
			language: "vi",
			goals: ["trim_text"],
			columns: [{ id: "p1", role: "text", type: "text", missingBand: "[0,0]" }],
			bindings: { primary: "p1" },
		};
		const rawBytes = new TextEncoder().encode(JSON.stringify(minimalPayload));

		// First call hits provider
		const r1 = await gw.handleHttpRequest({
			endpoint: "/api/plan",
			method: "POST",
			contentType: "application/json",
			origin: "https://kndataflow.local",
			rawBodyBytes: rawBytes,
			clientKey: "sess-1",
			requestId: "req-1",
		});
		expect(r1.status).toBe(200);
		expect(r1.providerAttempts).toBe(1);
		expect(providerCalls).toBe(1);

		// Second identical minimal DTO within 24h -> Exact Canonical-Digest Cache HIT (0 provider attempts!)
		const r2 = await gw.handleHttpRequest({
			endpoint: "/api/plan",
			method: "POST",
			contentType: "application/json",
			origin: "https://kndataflow.local",
			rawBodyBytes: rawBytes,
			clientKey: "sess-1",
			requestId: "req-2",
		});
		expect(r2.status).toBe(200);
		expect(r2.providerAttempts).toBe(0);
		expect(providerCalls).toBe(1);

		// Request with extended categorySample MUST bypass cache per interfaces.md §2
		const withCatSample = {
			...minimalPayload,
			columns: [
				{
					id: "p1",
					role: "category",
					type: "text",
					missingBand: "[0,0]",
					categorySample: {
						catalogId: "status_v1",
						tokens: ["paid", "pending"],
						coverageBand: "[1,1]",
					},
				},
			],
		};
		const catBytes = new TextEncoder().encode(JSON.stringify(withCatSample));
		const r3 = await gw.handleHttpRequest({
			endpoint: "/api/plan",
			method: "POST",
			contentType: "application/json",
			origin: "https://kndataflow.local",
			rawBodyBytes: catBytes,
			clientKey: "sess-1",
			requestId: "req-3",
		});
		const r4 = await gw.handleHttpRequest({
			endpoint: "/api/plan",
			method: "POST",
			contentType: "application/json",
			origin: "https://kndataflow.local",
			rawBodyBytes: catBytes,
			clientKey: "sess-1",
			requestId: "req-4",
		});
		expect(r3.providerAttempts).toBe(1);
		expect(r4.providerAttempts).toBe(1);
		expect(providerCalls).toBe(3);

		// Advance clock past 24h TTL -> minimal cache expires
		nowMs += 25 * 60 * 60 * 1000;
		const r5 = await gw.handleHttpRequest({
			endpoint: "/api/plan",
			method: "POST",
			contentType: "application/json",
			origin: "https://kndataflow.local",
			rawBodyBytes: rawBytes,
			clientKey: "sess-2",
			requestId: "req-5",
		});
		expect(r5.providerAttempts).toBe(1);
	});
});
