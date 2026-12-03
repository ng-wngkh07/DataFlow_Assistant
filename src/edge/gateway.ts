import { z } from "zod";
import {
	AiPlanResponseSchema,
	AiSuggestOutlierResponseSchema,
	AliasIdSchema,
} from "../domain/ai-responses.ts";
import {
	BusinessOperationSchema,
	ColumnRoleSchema,
	canonicalDigestHex,
	canonicalJsonStringify,
} from "../domain/index.ts";

export {
	AiPlanResponseSchema,
	AiSuggestOutlierResponseSchema,
} from "../domain/ai-responses.ts";

const MetricBandSchema = z.enum([
	"[0,0]",
	"(0,0.25]",
	"(0.25,0.50]",
	"(0.50,0.75]",
	"(0.75,0.95)",
	"[0.95,1)",
	"[1,1]",
]);

const SampleSizeBandSchema = z.enum(["<20", "20-99", "100-999", ">=1000"]);

const DistributionShapeSchema = z.enum([
	"constant",
	"skewed_low",
	"skewed_high",
	"balanced",
	"unknown",
]);

export const AiGoalEnumSchema = z.enum([
	"clean_duplicates",
	"handle_missing",
	"normalize_dates",
	"normalize_currency",
	"trim_text",
	"filter_outliers",
	"revenue_analysis",
	"fraud_check",
	"general_cleaning",
]);

export const AiPlanRequestSchema = z
	.object({
		version: z.literal(1),
		language: z.enum(["vi", "en"]),
		goals: z.array(AiGoalEnumSchema).min(1).max(8),
		columns: z
			.array(
				z
					.object({
						id: AliasIdSchema,
						role: ColumnRoleSchema,
						type: z.string().min(1).max(32),
						missingBand: MetricBandSchema,
						categorySample: z
							.object({
								catalogId: z.string().min(1).max(64),
								tokens: z.array(z.string().min(1).max(64)).max(25),
								coverageBand: MetricBandSchema,
							})
							.strict()
							.optional(),
					})
					.strict(),
			)
			.min(1)
			.max(40),
		bindings: z.record(z.string(), AliasIdSchema),
	})
	.strict();

export type AiPlanRequest = z.infer<typeof AiPlanRequestSchema>;

export const AiSuggestRequestSchema = z.discriminatedUnion("branch", [
	z
		.object({
			version: z.literal(1),
			language: z.enum(["vi", "en"]),
			goal: AiGoalEnumSchema,
			branch: z.literal("OUTLIER"),
			outlier: z
				.object({
					columnId: AliasIdSchema,
					sampleSizeBand: SampleSizeBandSchema,
					missingBand: MetricBandSchema,
					distributionShape: DistributionShapeSchema,
					tukeyAvailable: z.boolean(),
					p99Available: z.boolean(),
					tukeyRemovalBand: MetricBandSchema,
					p99RemovalBand: MetricBandSchema,
				})
				.strict(),
		})
		.strict(),
	z
		.object({
			version: z.literal(1),
			language: z.enum(["vi", "en"]),
			goal: AiGoalEnumSchema,
			branch: z.literal("PLAN_CHANGE"),
			deltas: z
				.array(
					z
						.object({
							op: BusinessOperationSchema,
							deltaKind: z.enum(["add", "remove", "reorder", "tune"]),
							columnAlias: AliasIdSchema.optional(),
						})
						.strict(),
				)
				.min(1)
				.max(8),
		})
		.strict(),
]);

export type AiSuggestRequest = z.infer<typeof AiSuggestRequestSchema>;

export const PlanChangeRecommendations = z
	.array(
		z
			.object({
				action: z.enum(["keep", "reorder", "tune", "insert_after"]),
				targetOp: BusinessOperationSchema,
				columnAlias: AliasIdSchema.optional(),
				reasonCode: z.string().min(1).max(64),
			})
			.strict(),
	)
	.min(1)
	.max(8);

const AiSuggestChangeResponseSchema = AiSuggestOutlierResponseSchema.omit({
	recommendedMethod: true,
	reasonCode: true,
}).extend({ recommendations: PlanChangeRecommendations });

export const SUGGEST_CHANGE_STRUCTURED_JSON_SCHEMA = z.toJSONSchema(
	z.object({ recommendations: PlanChangeRecommendations }).strict(),
);

export type AiGatewayHttpResult = {
	status: number;
	body: Record<string, unknown>;
	gatewayCalls: number;
	providerAttempts: number;
};

export class ProviderRateLimitError extends Error {}

function upstreamRateLimitResult(attempts: number): AiGatewayHttpResult {
	return {
		status: 503,
		body: {
			code: "AI_UNAVAILABLE",
			subcode: "UPSTREAM_429",
			retryable: false,
			providerAttempts: attempts,
		},
		gatewayCalls: 1,
		providerAttempts: attempts,
	};
}

export interface EdgeProviderAdapter {
	name: string;
	callPlan(req: AiPlanRequest, signal: AbortSignal): Promise<unknown>;
	callSuggest(req: AiSuggestRequest, signal: AbortSignal): Promise<unknown>;
}

export const AI_GATEWAY_LIMITS = {
	maxBodyBytes: 16 * 1024, // 16 KiB
	perMinuteLimit: 5,
	perDayLimit: 30,
	primaryTimeoutMs: 5_500,
	fallbackTimeoutMs: 4_500,
	minFallbackRemainingMs: 2_500,
	clientTotalDeadlineMs: 12_000,
	cacheTtlMs: 24 * 60 * 60 * 1000, // 24 hours per interfaces.md §2
	maxCacheEntries: 256,
} as const;

/**
 * Deterministic Model Routing configuration (Meta Blueprint #7 + interfaces.md §2-3):
 * Fast low-latency primary model within 5.5s, bounded single fallback within 4.5s inside 12s deadline.
 */
export const MODEL_ROUTING_POLICY = {
	providerVersion: "v1-2026-11",
	primaryModel: "gemini-3.5-flash-lite",
	fallbackModel: "llama-3.1-8b-instant",
	maxSuggestOutputTokens: 250,
} as const;

/**
 * Strict JSON Schema definitions passed to LLM provider `response_format: { type: "json_schema" }`
 * or Gemini `responseSchema` so structured outputs never break downstream validation.
 */
export const PLAN_STRUCTURED_JSON_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: ["suggestions", "clarifications"],
	properties: {
		suggestions: {
			type: "array",
			items: {
				type: "object",
				additionalProperties: false,
				required: ["op", "columnAlias", "reasonCode"],
				properties: {
					op: {
						type: "string",
						enum: [
							"remove_duplicates",
							"handle_missing",
							"fix_data_type",
							"trim_and_case",
							"filter_rows",
							"create_calculated_column",
							"extract_code_pattern",
							"group_and_aggregate",
						],
					},
					columnAlias: { type: "string", pattern: "^p([1-9]|[1-3]\\d|40)$" },
					reasonCode: { type: "string", maxLength: 64 },
				},
			},
		},
		clarifications: {
			type: "array",
			items: { type: "string", maxLength: 128 },
		},
	},
} as const;

export const SUGGEST_OUTLIER_STRUCTURED_JSON_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: ["recommendedMethod", "reasonCode"],
	properties: {
		recommendedMethod: {
			type: "string",
			enum: ["KEEP", "IQR", "P99", "CUSTOM_REVIEW"],
		},
		reasonCode: { type: "string", maxLength: 64 },
	},
} as const;

interface CachedProposalEntry {
	expiresAtMs: number;
	body: Record<string, unknown>;
}

/**
 * Edge AI Gateway handler enforcing docs/contracts/interfaces.md (T11, T15, T16, T20):
 * - 405 method, 415 content-type, 403 origin, 413 byte-counted body > 16 KiB, 400 strict DTO.
 * - 0 provider attempts on any client validation/limit rejection or Exact Canonical-Digest Cache hit.
 * - 429 rate-limit (5/min, 30/day) with no auto-retry.
 * - Exact 24h Canonical-Digest Cache for minimal non-sensitive DTOs ONLY (never caches categorySample/OUTLIER).
 * - Max 1 fallback provider attempt on recoverable primary timeout/503/invalid output within deadline.
 * - Cloud API keys live strictly on edge provider adapters, never in browser.
 */
export class AiGatewayService {
	private readonly allowedOrigins: Set<string>;
	private readonly primary?: EdgeProviderAdapter;
	private readonly fallback?: EdgeProviderAdapter;
	private readonly now: () => number;
	private readonly minuteWindow = new Map<string, number[]>();
	private readonly dayWindow = new Map<string, number[]>();
	private readonly exactDigestCache = new Map<string, CachedProposalEntry>();
	private readonly primaryTimeoutMs: number;
	private readonly fallbackTimeoutMs: number;
	private readonly totalDeadlineMs: number;
	private readonly providerVersion: string;

	constructor(options: {
		allowedOrigins: string[];
		primary?: EdgeProviderAdapter;
		fallback?: EdgeProviderAdapter;
		now?: () => number;
		primaryTimeoutMs?: number;
		fallbackTimeoutMs?: number;
		totalDeadlineMs?: number;
		providerVersion?: string;
	}) {
		this.allowedOrigins = new Set(options.allowedOrigins);
		this.primary = options.primary;
		this.fallback = options.fallback;
		this.now = options.now ?? (() => Date.now());
		this.primaryTimeoutMs =
			options.primaryTimeoutMs ?? AI_GATEWAY_LIMITS.primaryTimeoutMs;
		this.fallbackTimeoutMs =
			options.fallbackTimeoutMs ?? AI_GATEWAY_LIMITS.fallbackTimeoutMs;
		this.totalDeadlineMs =
			options.totalDeadlineMs ?? AI_GATEWAY_LIMITS.clientTotalDeadlineMs;
		this.providerVersion =
			options.providerVersion ?? MODEL_ROUTING_POLICY.providerVersion;
	}

	private getMinimalPlanCacheKey(req: AiPlanRequest): string | null {
		// interfaces.md §2: NEVER cache requests containing extended categorySample payloads
		if (req.columns.some((c) => c.categorySample !== undefined)) {
			return null;
		}
		return canonicalDigestHex(
			canonicalJsonStringify({
				endpoint: "/api/plan",
				providerVersion: this.providerVersion,
				req,
			}),
		);
	}

	private readCache(key: string | null): Record<string, unknown> | null {
		if (!key) return null;
		const entry = this.exactDigestCache.get(key);
		if (!entry) return null;
		if (this.now() >= entry.expiresAtMs) {
			this.exactDigestCache.delete(key);
			return null;
		}
		return entry.body;
	}

	private writeCache(key: string | null, body: Record<string, unknown>): void {
		if (!key) return;
		if (this.exactDigestCache.size >= AI_GATEWAY_LIMITS.maxCacheEntries) {
			const oldestKey = this.exactDigestCache.keys().next().value;
			if (oldestKey) this.exactDigestCache.delete(oldestKey);
		}
		this.exactDigestCache.set(key, {
			expiresAtMs: this.now() + AI_GATEWAY_LIMITS.cacheTtlMs,
			body,
		});
	}

	private pruneExpiredRateKeys(
		window: Map<string, number[]>,
		cutoffMs: number,
	): void {
		// Accepted requests move their keys to the end, ordered by last use.
		for (const [key, events] of window) {
			if ((events.at(-1) ?? -Infinity) > cutoffMs) break;
			window.delete(key);
		}
	}

	private checkRateLimit(
		clientKey: string,
	): { allowed: true } | { allowed: false; retryAfterSec: number } {
		const nowMs = this.now();
		this.pruneExpiredRateKeys(this.minuteWindow, nowMs - 60_000);
		this.pruneExpiredRateKeys(this.dayWindow, nowMs - 86_400_000);
		const minEvents = (this.minuteWindow.get(clientKey) ?? []).filter(
			(ts) => nowMs - ts < 60_000,
		);
		if (minEvents.length >= AI_GATEWAY_LIMITS.perMinuteLimit) {
			const oldest = minEvents[0] ?? nowMs;
			return {
				allowed: false,
				retryAfterSec: Math.max(
					1,
					Math.ceil((60_000 - (nowMs - oldest)) / 1000),
				),
			};
		}
		const dayEvents = (this.dayWindow.get(clientKey) ?? []).filter(
			(ts) => nowMs - ts < 86_400_000,
		);
		if (dayEvents.length >= AI_GATEWAY_LIMITS.perDayLimit) {
			return { allowed: false, retryAfterSec: 3600 };
		}
		minEvents.push(nowMs);
		dayEvents.push(nowMs);
		this.minuteWindow.delete(clientKey);
		this.dayWindow.delete(clientKey);
		this.minuteWindow.set(clientKey, minEvents);
		this.dayWindow.set(clientKey, dayEvents);
		return { allowed: true };
	}

	private async runWithTimeout<T>(
		fn: (signal: AbortSignal) => Promise<T>,
		timeoutMs: number,
	): Promise<T> {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		try {
			return await Promise.race([
				fn(controller.signal),
				new Promise<never>((_, reject) => {
					controller.signal.addEventListener("abort", () =>
						reject(new Error("PROVIDER_TIMEOUT")),
					);
				}),
			]);
		} finally {
			clearTimeout(timer);
		}
	}

	async handleHttpRequest(params: {
		endpoint: "/api/plan" | "/api/suggest";
		method: string;
		contentType: string;
		origin: string;
		rawBodyBytes: Uint8Array;
		clientKey: string;
		requestId: string;
	}): Promise<AiGatewayHttpResult> {
		if (params.method.toUpperCase() !== "POST") {
			return {
				status: 405,
				body: { code: "AI_INVALID_REQUEST", retryable: false },
				gatewayCalls: 1,
				providerAttempts: 0,
			};
		}
		if (!params.contentType.toLowerCase().includes("application/json")) {
			return {
				status: 415,
				body: { code: "AI_INVALID_REQUEST", retryable: false },
				gatewayCalls: 1,
				providerAttempts: 0,
			};
		}
		if (!this.allowedOrigins.has(params.origin)) {
			return {
				status: 403,
				body: { code: "AI_INVALID_REQUEST", retryable: false },
				gatewayCalls: 1,
				providerAttempts: 0,
			};
		}
		// Count ACTUAL raw bytes BEFORE JSON.parse (interfaces.md Mục 3)
		if (params.rawBodyBytes.byteLength > AI_GATEWAY_LIMITS.maxBodyBytes) {
			return {
				status: 413,
				body: { code: "AI_BODY_LIMIT", retryable: false },
				gatewayCalls: 1,
				providerAttempts: 0,
			};
		}

		let parsedJson: unknown;
		try {
			parsedJson = JSON.parse(
				new TextDecoder("utf-8", { fatal: true }).decode(params.rawBodyBytes),
			);
		} catch {
			return {
				status: 400,
				body: { code: "AI_INVALID_REQUEST", retryable: false },
				gatewayCalls: 1,
				providerAttempts: 0,
			};
		}

		// Strict DTO validation BEFORE rate limit consumption / provider call
		if (params.endpoint === "/api/plan") {
			const dto = AiPlanRequestSchema.safeParse(parsedJson);
			if (!dto.success) {
				return {
					status: 400,
					body: { code: "AI_INVALID_REQUEST", retryable: false },
					gatewayCalls: 1,
					providerAttempts: 0,
				};
			}
			// Verify all binding aliases exist in columns
			const colAliases = new Set(dto.data.columns.map((c) => c.id));
			for (const alias of Object.values(dto.data.bindings)) {
				if (!colAliases.has(alias)) {
					return {
						status: 400,
						body: { code: "AI_INVALID_REQUEST", retryable: false },
						gatewayCalls: 1,
						providerAttempts: 0,
					};
				}
			}

			const cacheKey = this.getMinimalPlanCacheKey(dto.data);
			const cached = this.readCache(cacheKey);
			if (cached) {
				return {
					status: 200,
					body: {
						...cached,
						requestId: params.requestId,
						providerAttempts: 0,
					},
					gatewayCalls: 1,
					providerAttempts: 0,
				};
			}

			const rl = this.checkRateLimit(params.clientKey);
			if (!rl.allowed) {
				return {
					status: 429,
					body: {
						code: "AI_RATE_LIMIT",
						retryable: false,
						retryAfter: rl.retryAfterSec,
					},
					gatewayCalls: 1,
					providerAttempts: 0,
				};
			}

			return this.dispatchPlan(
				dto.data,
				params.requestId,
				colAliases,
				cacheKey,
			);
		}

		// /api/suggest
		const dto = AiSuggestRequestSchema.safeParse(parsedJson);
		if (!dto.success) {
			return {
				status: 400,
				body: { code: "AI_INVALID_REQUEST", retryable: false },
				gatewayCalls: 1,
				providerAttempts: 0,
			};
		}

		const rl = this.checkRateLimit(params.clientKey);
		if (!rl.allowed) {
			return {
				status: 429,
				body: {
					code: "AI_RATE_LIMIT",
					retryable: false,
					retryAfter: rl.retryAfterSec,
				},
				gatewayCalls: 1,
				providerAttempts: 0,
			};
		}

		return this.dispatchSuggest(dto.data, params.requestId);
	}

	private async dispatchPlan(
		req: AiPlanRequest,
		requestId: string,
		allowedAliases: Set<string>,
		cacheKey: string | null,
	): Promise<AiGatewayHttpResult> {
		const startMs = this.now();
		let attempts = 0;

		const tryProvider = async (
			provider: EdgeProviderAdapter | undefined,
			origin: "primary" | "fallback",
			timeoutMs: number,
		): Promise<AiGatewayHttpResult | null> => {
			if (!provider) return null;
			const elapsed = this.now() - startMs;
			const remaining = this.totalDeadlineMs - elapsed;
			if (remaining <= 0) return null;
			if (
				origin === "fallback" &&
				remaining < AI_GATEWAY_LIMITS.minFallbackRemainingMs
			)
				return null;
			attempts += 1;
			try {
				const raw = await this.runWithTimeout(
					(sig) => provider.callPlan(req, sig),
					Math.min(timeoutMs, remaining),
				);
				const validated = AiPlanResponseSchema.safeParse({
					...(typeof raw === "object" && raw !== null ? raw : {}),
					version: 1,
					requestId,
					proposalId: `prop-${canonicalDigestHex(canonicalJsonStringify(raw)).slice(0, 10)}`,
					origin,
					providerAttempts: attempts,
				});
				if (!validated.success) return null;
				// Ensure provider never hallucinated an alias outside sent columns
				const allAliasesValid = validated.data.suggestions.every((s) =>
					allowedAliases.has(s.columnAlias),
				);
				if (!allAliasesValid) return null;
				this.writeCache(cacheKey, validated.data);
				return {
					status: 200,
					body: validated.data,
					gatewayCalls: 1,
					providerAttempts: attempts,
				};
			} catch (error) {
				if (error instanceof ProviderRateLimitError)
					return upstreamRateLimitResult(attempts);
				return null;
			}
		};

		const primaryRes = await tryProvider(
			this.primary,
			"primary",
			this.primaryTimeoutMs,
		);
		if (primaryRes) return primaryRes;

		const fallbackRes = await tryProvider(
			this.fallback,
			"fallback",
			this.fallbackTimeoutMs,
		);
		if (fallbackRes) return fallbackRes;

		const timedOut = this.now() - startMs >= this.totalDeadlineMs;
		return {
			status: timedOut ? 504 : 503,
			body: {
				code: timedOut ? "AI_TIMEOUT" : "AI_UNAVAILABLE",
				retryable: true,
				providerAttempts: attempts,
			},
			gatewayCalls: 1,
			providerAttempts: attempts,
		};
	}

	private async dispatchSuggest(
		req: AiSuggestRequest,
		requestId: string,
	): Promise<AiGatewayHttpResult> {
		const startMs = this.now();
		let attempts = 0;

		const tryProvider = async (
			provider: EdgeProviderAdapter | undefined,
			origin: "primary" | "fallback",
			timeoutMs: number,
		): Promise<AiGatewayHttpResult | null> => {
			if (!provider) return null;
			const elapsed = this.now() - startMs;
			const remaining = this.totalDeadlineMs - elapsed;
			if (remaining <= 0) return null;
			if (
				origin === "fallback" &&
				remaining < AI_GATEWAY_LIMITS.minFallbackRemainingMs
			)
				return null;
			attempts += 1;
			try {
				const raw = await this.runWithTimeout(
					(sig) => provider.callSuggest(req, sig),
					Math.min(timeoutMs, remaining),
				);
				const schema =
					req.branch === "PLAN_CHANGE"
						? AiSuggestChangeResponseSchema
						: AiSuggestOutlierResponseSchema;
				const validated = schema.safeParse({
					...(typeof raw === "object" && raw !== null ? raw : {}),
					version: 1,
					requestId,
					proposalId: `sug-${canonicalDigestHex(canonicalJsonStringify(raw)).slice(0, 10)}`,
					origin,
					providerAttempts: attempts,
				});
				if (!validated.success) return null;
				if (
					req.branch === "PLAN_CHANGE" &&
					"recommendations" in validated.data &&
					validated.data.recommendations.some(
						(r) =>
							r.columnAlias &&
							!req.deltas.some((d) => d.columnAlias === r.columnAlias),
					)
				)
					return null;
				return {
					status: 200,
					body: validated.data,
					gatewayCalls: 1,
					providerAttempts: attempts,
				};
			} catch (error) {
				if (error instanceof ProviderRateLimitError)
					return upstreamRateLimitResult(attempts);
				return null;
			}
		};

		const primaryRes = await tryProvider(
			this.primary,
			"primary",
			this.primaryTimeoutMs,
		);
		if (primaryRes) return primaryRes;

		const fallbackRes = await tryProvider(
			this.fallback,
			"fallback",
			this.fallbackTimeoutMs,
		);
		if (fallbackRes) return fallbackRes;

		const timedOut = this.now() - startMs >= this.totalDeadlineMs;
		return {
			status: timedOut ? 504 : 503,
			body: {
				code: timedOut ? "AI_TIMEOUT" : "AI_UNAVAILABLE",
				retryable: true,
				providerAttempts: attempts,
			},
			gatewayCalls: 1,
			providerAttempts: attempts,
		};
	}
}

/**
 * Deterministic 0-network local planner fallback when offline or gateway returns 429/503/504.
 */
export function buildLocalFallbackSuggestions(
	req: AiPlanRequest,
): z.infer<typeof AiPlanResponseSchema> {
	const suggestions: z.infer<typeof AiPlanResponseSchema>["suggestions"] = [];
	for (const col of req.columns) {
		if (col.role === "id" || col.role === "text") {
			suggestions.push({
				op: "trim_and_case",
				columnAlias: col.id,
				reasonCode: "LOCAL_TRIM_NORMALIZE",
			});
		} else if (col.role === "date") {
			suggestions.push({
				op: "fix_data_type",
				columnAlias: col.id,
				reasonCode: "LOCAL_DATE_NORMALIZE",
			});
		} else if (col.missingBand !== "[0,0]") {
			suggestions.push({
				op: "handle_missing",
				columnAlias: col.id,
				reasonCode: "LOCAL_MISSING_CHECK",
			});
		}
	}
	return {
		version: 1,
		requestId: "local",
		proposalId: `local-${canonicalDigestHex(canonicalJsonStringify(req)).slice(0, 10)}`,
		origin: "local_fallback",
		suggestions,
		clarifications: [],
		providerAttempts: 0,
	};
}
