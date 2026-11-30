import { describe, expect, it } from "vitest";
import { importCsvBytes } from "../../src/adapters/csv.ts";
import {
	buildConsentOutlierSuggestPayload,
	buildConsentPlanPayload,
	computeAdaptiveCategorySample,
	DEFAULT_PUBLIC_STATUS_CATALOG,
	type RegisteredPublicCatalog,
	summarizeOutliers,
} from "../../src/domain/index.ts";
import {
	AiGatewayService,
	buildLocalFallbackSuggestions,
	type EdgeProviderAdapter,
} from "../../src/edge/index.ts";

const enc = (s: string) => new TextEncoder().encode(s);

describe("P4 AI Gateway, Adaptive Coverage & Privacy (F07, T11, T15, T20)", () => {
	it("F07 / T15: Adaptive coverage stops at 95% early, caps at 25 tokens with ASCII tie-break, keeps text 0 separate from numeric 0, and detects rare aliases past row 1,000", () => {
		// Case 1: 95 'Cancelled' and 5 'Completed' -> stops after 1 token (95% coverage)
		const rows1 = [
			"id,status",
			...Array.from({ length: 95 }, (_, i) => `00${i},Cancelled`),
			...Array.from({ length: 5 }, (_, i) => `99${i},Completed`),
		];
		const imp1 = importCsvBytes(enc(rows1.join("\n")));
		expect(imp1.kind).toBe("ok");
		if (imp1.kind !== "ok") return;
		const sample1 = computeAdaptiveCategorySample(
			imp1.snapshot.rows,
			"c2",
			DEFAULT_PUBLIC_STATUS_CATALOG,
		);
		expect(sample1.tokens).toEqual(["CANCELLED"]);
		expect(sample1.observedCoverage).toBeCloseTo(0.95, 6);

		// Case 2: 30 equal-frequency public tokens -> picks exactly 25 in ascending ASCII order
		const aliasToToken: Record<string, string> = {};
		for (let i = 1; i <= 30; i++) {
			const tok = `CAT_${String(i).padStart(2, "0")}`;
			aliasToToken[tok.toLowerCase()] = tok;
		}
		const bigCatalog: RegisteredPublicCatalog = {
			catalogId: "cat30",
			aliasToToken,
		};
		const rows2 = [
			"id,cat",
			...Array.from(
				{ length: 30 },
				(_, i) => `R${i},CAT_${String(30 - i).padStart(2, "0")}`,
			),
		];
		const imp2 = importCsvBytes(enc(rows2.join("\n")));
		expect(imp2.kind).toBe("ok");
		if (imp2.kind !== "ok") return;
		const sample2 = computeAdaptiveCategorySample(
			imp2.snapshot.rows,
			"c2",
			bigCatalog,
		);
		expect(sample2.tokens).toHaveLength(25);
		expect(sample2.tokens[0]).toBe("CAT_01");
		expect(sample2.tokens[24]).toBe("CAT_25");
		expect(sample2.observedCoverage).toBeCloseTo(25 / 30, 6);

		// Case 3: Rare alias past row 1,000 still scanned locally, and numeric 0 stays separate from text '0'
		const rows3 = [
			"id,status",
			...Array.from({ length: 1005 }, (_, i) => `${i},Completed`),
			"1006,Đã hủy",
			"1007,0",
		];
		const imp3 = importCsvBytes(enc(rows3.join("\n")));
		expect(imp3.kind).toBe("ok");
		if (imp3.kind !== "ok") return;
		const sample3 = computeAdaptiveCategorySample(
			imp3.snapshot.rows,
			"c2",
			DEFAULT_PUBLIC_STATUS_CATALOG,
		);
		expect(sample3.rareLocalAliasesFound).toContain("Đã hủy");
		expect(imp3.snapshot.rows[1006]?.cells.c2?.tag).toBe("integer");
	});

	it("T11 / T20: Canary PII/filenames never appear in consent payload; 400/413/429 make 0 provider calls; primary timeout falls back within deadline", async () => {
		const csv = "CANARY_COL_SECRET_NAME,status\nCANARY_USER_ALICE,Completed";
		const imp = importCsvBytes(enc(csv));
		expect(imp.kind).toBe("ok");
		if (imp.kind !== "ok") return;

		const consent = buildConsentPlanPayload({
			language: "vi",
			goals: ["clean_duplicates"],
			columns: imp.snapshot.descriptor.columns,
			rows: imp.snapshot.rows,
			includeCategorySampleFor: { c2: DEFAULT_PUBLIC_STATUS_CATALOG },
		});

		const wire = JSON.stringify(consent.payload);
		expect(wire).not.toContain("CANARY_COL_SECRET_NAME");
		expect(wire).not.toContain("CANARY_USER_ALICE");
		expect(consent.payload.columns[0]?.id).toBe("p1");
		expect(consent.payload.columns[1]?.id).toBe("p2");

		let primaryCalls = 0;
		let fallbackCalls = 0;

		const slowPrimary: EdgeProviderAdapter = {
			name: "gemini-primary",
			async callPlan(_req, signal) {
				primaryCalls += 1;
				await new Promise((resolve, reject) => {
					const t = setTimeout(resolve, 500);
					signal.addEventListener("abort", () => {
						clearTimeout(t);
						reject(new Error("ABORTED"));
					});
				});
				return {};
			},
			async callSuggest() {
				primaryCalls += 1;
				throw new Error("PRIMARY_DOWN");
			},
		};

		const fastFallback: EdgeProviderAdapter = {
			name: "groq-fallback",
			async callPlan() {
				fallbackCalls += 1;
				return {
					suggestions: [
						{
							op: "trim_and_case",
							columnAlias: "p1",
							reasonCode: "FALLBACK_OK",
						},
					],
					clarifications: [],
				};
			},
			async callSuggest() {
				fallbackCalls += 1;
				return {
					recommendedMethod: "IQR",
					reasonCode: "SKEWED_HIGH_SAFE",
				};
			},
		};

		const gw = new AiGatewayService({
			allowedOrigins: ["https://kndataflow.app"],
			primary: slowPrimary,
			fallback: fastFallback,
			primaryTimeoutMs: 30,
			fallbackTimeoutMs: 200,
			totalDeadlineMs: 500,
		});

		// Extra injected field -> 400 with 0 provider calls
		const badDtoRes = await gw.handleHttpRequest({
			endpoint: "/api/plan",
			method: "POST",
			contentType: "application/json",
			origin: "https://kndataflow.app",
			rawBodyBytes: enc(
				JSON.stringify({ ...consent.payload, injectedExtra: "leak" }),
			),
			clientKey: "sess-1",
			requestId: "r-bad",
		});
		expect(badDtoRes.status).toBe(400);
		expect(badDtoRes.providerAttempts).toBe(0);

		// Oversize > 16 KiB -> 413 with 0 provider calls
		const hugeBody = new Uint8Array(17 * 1024);
		hugeBody.fill(32);
		const bigRes = await gw.handleHttpRequest({
			endpoint: "/api/plan",
			method: "POST",
			contentType: "application/json",
			origin: "https://kndataflow.app",
			rawBodyBytes: hugeBody,
			clientKey: "sess-1",
			requestId: "r-big",
		});
		expect(bigRes.status).toBe(413);
		expect(bigRes.providerAttempts).toBe(0);

		// Primary timeout -> fallback succeeds within budget (gatewayCalls=1, providerAttempts=2)
		const okRes = await gw.handleHttpRequest({
			endpoint: "/api/plan",
			method: "POST",
			contentType: "application/json",
			origin: "https://kndataflow.app",
			rawBodyBytes: enc(wire),
			clientKey: "sess-1",
			requestId: "r-ok",
		});
		expect(okRes.status).toBe(200);
		expect(okRes.gatewayCalls).toBe(1);
		expect(okRes.providerAttempts).toBe(2);
		expect(primaryCalls).toBe(1);
		expect(fallbackCalls).toBe(1);

		// Outlier suggest payload contains zero exact quantiles/values
		const summary = summarizeOutliers([
			...Array.from({ length: 19 }, (_, i) => i + 1),
			100,
			null,
		]);
		const outPayload = buildConsentOutlierSuggestPayload({
			language: "vi",
			goal: "revenue_analysis",
			columnAlias: "p1",
			summary,
			tukeyRemovalRatio: 1 / 20,
			p99RemovalRatio: 1 / 20,
		});
		expect(JSON.stringify(outPayload.payload)).not.toContain("84.61");
		expect(JSON.stringify(outPayload.payload)).not.toContain("29.5");

		const sugRes = await gw.handleHttpRequest({
			endpoint: "/api/suggest",
			method: "POST",
			contentType: "application/json",
			origin: "https://kndataflow.app",
			rawBodyBytes: enc(JSON.stringify(outPayload.payload)),
			clientKey: "sess-1",
			requestId: "r-sug",
		});
		expect(sugRes.status).toBe(200);
		expect(sugRes.body.recommendedMethod).toBe("IQR");

		// Rate limit 5/min -> 6th request returns 429 with 0 provider attempts
		for (let i = 0; i < 3; i++) {
			await gw.handleHttpRequest({
				endpoint: "/api/suggest",
				method: "POST",
				contentType: "application/json",
				origin: "https://kndataflow.app",
				rawBodyBytes: enc(JSON.stringify(outPayload.payload)),
				clientKey: "sess-1",
				requestId: `r-rl-${i}`,
			});
		}
		const rateLimited = await gw.handleHttpRequest({
			endpoint: "/api/suggest",
			method: "POST",
			contentType: "application/json",
			origin: "https://kndataflow.app",
			rawBodyBytes: enc(JSON.stringify(outPayload.payload)),
			clientKey: "sess-1",
			requestId: "r-rl-hit",
		});
		expect(rateLimited.status).toBe(429);
		expect(rateLimited.providerAttempts).toBe(0);

		// Local fallback works with 0 network calls
		const localFb = buildLocalFallbackSuggestions(consent.payload as never);
		expect(localFb.origin).toBe("local_fallback");
		expect(localFb.providerAttempts).toBe(0);
	});
});
