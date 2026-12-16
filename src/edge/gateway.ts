import { z } from "zod";
import {
	type AiDashboardRequest,
	AiDashboardRequestSchema,
	AiDashboardResponseSchema,
	type AiPlanRequest,
	AiPlanRequestSchema,
	AiPlanResponseSchema,
	AiSuggestOutlierResponseSchema,
	type AiSuggestRequest,
	AiSuggestRequestSchema,
	PlanChangeRecommendations,
} from "../domain/ai-responses.ts";
import {
	canonicalDigestHex,
	canonicalJsonStringify,
	scanObjectDeepForPromptInjection,
} from "../domain/index.ts";

export {
	type AiDashboardRequest,
	AiDashboardRequestSchema,
	AiDashboardResponseSchema,
	AiGoalEnumSchema,
	type AiPlanRequest,
	AiPlanRequestSchema,
	AiPlanResponseSchema,
	AiSuggestOutlierResponseSchema,
	type AiSuggestRequest,
	AiSuggestRequestSchema,
	PlanChangeRecommendations,
} from "../domain/ai-responses.ts";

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
	route?: string;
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
	callDashboard?(
		req: AiDashboardRequest,
		signal: AbortSignal,
	): Promise<unknown>;
}

export const AI_GATEWAY_LIMITS = {
	maxBodyBytes: 16 * 1024, // 16 KiB
	perMinuteLimit: 5,
	perDayLimit: 30,
	primaryTimeoutMs: 12_000,
	fallbackTimeoutMs: 40_000,
	minFallbackRemainingMs: 2_500,
	clientTotalDeadlineMs: 53_000,
	cacheTtlMs: 24 * 60 * 60 * 1000, // 24 hours per interfaces.md §2
	maxCacheEntries: 256,
} as const;

/**
 * Deterministic Model Routing configuration (Meta Blueprint #7 + interfaces.md §2-3):
 * A primary request and one bounded fallback share a deadline.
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
					formulaSpec: {
						type: "object",
						additionalProperties: false,
						required: ["leftAlias", "operator"],
						properties: {
							targetLabel: { type: "string", maxLength: 64 },
							leftAlias: { type: "string", pattern: "^p([1-9]|[1-3]\\d|40)$" },
							operator: { type: "string", enum: ["+", "-", "*", "/"] },
							rightAlias: { type: "string", pattern: "^p([1-9]|[1-3]\\d|40)$" },
							rightLiteral: { type: "number" },
						},
					},
					extractSpec: {
						type: "object",
						additionalProperties: false,
						required: ["strategyKind"],
						properties: {
							strategyKind: {
								type: "string",
								enum: ["json_dict_array", "prefix", "slice", "split"],
							},
							key: { type: "string", maxLength: 64 },
							outputMode: {
								type: "string",
								enum: ["distinct_list", "primary", "json_array"],
							},
							delimiter: { type: "string", maxLength: 16 },
							targetLabel: { type: "string", maxLength: 64 },
						},
					},
				},
			},
		},
		clarifications: {
			type: "array",
			items: { type: "string", maxLength: 128 },
		},
	},
} as const;

export const DASHBOARD_STRUCTURED_JSON_SCHEMA = {
	type: "object",
	additionalProperties: false,
	required: ["charts"],
	properties: {
		charts: {
			type: "array",
			items: {
				type: "object",
				additionalProperties: false,
				required: [
					"family",
					"xAlias",
					"aggregation",
					"genreAttribution",
					"reasonCode",
				],
				properties: {
					family: {
						type: "string",
						enum: [
							"line_area",
							"bar",
							"donut",
							"grouped_stacked",
							"histogram",
							"scatter",
						],
					},
					xAlias: { type: "string", pattern: "^p([1-9]|[1-3]\\d|40)$" },
					yAlias: { type: "string", pattern: "^p([1-9]|[1-3]\\d|40)$" },
					seriesAlias: { type: "string", pattern: "^p([1-9]|[1-3]\\d|40)$" },
					aggregation: { type: "string", enum: ["sum", "mean", "count"] },
					genreAttribution: {
						type: "string",
						enum: ["none", "equal_split", "primary"],
					},
					topN: { type: "integer", minimum: 1, maximum: 25 },
					reasonCode: { type: "string", maxLength: 64 },
				},
			},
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

export interface GatewayCacheStore {
	get(
		key: string,
		nowMs: number,
	): Promise<Record<string, unknown> | null> | Record<string, unknown> | null;
	set(
		key: string,
		body: Record<string, unknown>,
		ttlMs: number,
		nowMs: number,
	): Promise<void> | void;
}

export interface GatewayRateLimitStore {
	consume(
		clientKey: string,
		nowMs: number,
	):
		| Promise<{ allowed: true } | { allowed: false; retryAfterSec: number }>
		| { allowed: true }
		| { allowed: false; retryAfterSec: number };
}

export class InMemoryGatewayCacheStore implements GatewayCacheStore {
	private readonly entries = new Map<string, CachedProposalEntry>();
	private readonly maxEntries: number;

	constructor(maxEntries: number = AI_GATEWAY_LIMITS.maxCacheEntries) {
		this.maxEntries = maxEntries;
	}

	get(key: string, nowMs: number): Record<string, unknown> | null {
		const entry = this.entries.get(key);
		if (!entry) return null;
		if (nowMs >= entry.expiresAtMs) {
			this.entries.delete(key);
			return null;
		}
		return entry.body;
	}

	set(
		key: string,
		body: Record<string, unknown>,
		ttlMs: number,
		nowMs: number,
	): void {
		if (this.entries.size >= this.maxEntries) {
			const oldestKey = this.entries.keys().next().value;
			if (oldestKey) this.entries.delete(oldestKey);
		}
		this.entries.set(key, { expiresAtMs: nowMs + ttlMs, body });
	}
}

export class InMemoryGatewayRateLimitStore implements GatewayRateLimitStore {
	private readonly minuteWindow = new Map<string, number[]>();
	private readonly dayWindow = new Map<string, number[]>();

	private pruneExpired(window: Map<string, number[]>, cutoffMs: number): void {
		for (const [key, events] of window) {
			if ((events.at(-1) ?? -Infinity) > cutoffMs) break;
			window.delete(key);
		}
	}

	consume(
		clientKey: string,
		nowMs: number,
	): { allowed: true } | { allowed: false; retryAfterSec: number } {
		this.pruneExpired(this.minuteWindow, nowMs - 60_000);
		this.pruneExpired(this.dayWindow, nowMs - 86_400_000);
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
}

/**
 * Edge AI Gateway handler enforcing docs/contracts/interfaces.md (T11, T15, T16, T20):
 * - 405 method, 415 content-type, 403 origin, 413 byte-counted body > 16 KiB, 400 strict DTO.
 * - 0 provider attempts on any client validation/limit rejection or Exact Canonical-Digest Cache hit.
 * - 429 rate-limit (5/min, 30/day) with no auto-retry.
 * - Exact 24h Canonical-Digest Cache for minimal non-sensitive DTOs ONLY (never caches categorySample/OUTLIER/BYOK).
 * - Max 1 fallback provider attempt on recoverable primary timeout/503/invalid output within deadline.
 * - Cloud API keys live strictly on edge provider adapters, never stored in browser/cache.
 */
export class AiGatewayService {
	private readonly allowedOrigins: Set<string>;
	private readonly primary?: EdgeProviderAdapter;
	private readonly fallback?: EdgeProviderAdapter;
	private readonly now: () => number;
	private readonly cacheStore: GatewayCacheStore;
	private readonly rateLimitStore: GatewayRateLimitStore;
	private readonly primaryTimeoutMs: number;
	private readonly fallbackTimeoutMs: number;
	private readonly minFallbackRemainingMs: number;
	private readonly totalDeadlineMs: number;
	private readonly providerVersion: string;
	private primaryConsecutiveFailures = 0;
	private primaryCircuitOpenUntilMs = 0;

	constructor(options: {
		allowedOrigins: string[];
		primary?: EdgeProviderAdapter;
		fallback?: EdgeProviderAdapter;
		cacheStore?: GatewayCacheStore;
		rateLimitStore?: GatewayRateLimitStore;
		now?: () => number;
		primaryTimeoutMs?: number;
		fallbackTimeoutMs?: number;
		minFallbackRemainingMs?: number;
		totalDeadlineMs?: number;
		providerVersion?: string;
	}) {
		this.allowedOrigins = new Set(options.allowedOrigins);
		this.primary = options.primary;
		this.fallback = options.fallback;
		this.cacheStore = options.cacheStore ?? new InMemoryGatewayCacheStore();
		this.rateLimitStore =
			options.rateLimitStore ?? new InMemoryGatewayRateLimitStore();
		this.now = options.now ?? (() => Date.now());
		this.primaryTimeoutMs =
			options.primaryTimeoutMs ?? AI_GATEWAY_LIMITS.primaryTimeoutMs;
		this.fallbackTimeoutMs =
			options.fallbackTimeoutMs ?? AI_GATEWAY_LIMITS.fallbackTimeoutMs;
		this.totalDeadlineMs =
			options.totalDeadlineMs ?? AI_GATEWAY_LIMITS.clientTotalDeadlineMs;
		this.minFallbackRemainingMs = Math.min(
			options.minFallbackRemainingMs ??
				AI_GATEWAY_LIMITS.minFallbackRemainingMs,
			Math.floor(this.totalDeadlineMs / 2),
		);
		this.providerVersion =
			options.providerVersion ?? MODEL_ROUTING_POLICY.providerVersion;
	}

	getHealthStatus(): {
		primaryCircuitOpen: boolean;
		primaryConsecutiveFailures: number;
	} {
		return {
			primaryCircuitOpen: this.now() < this.primaryCircuitOpenUntilMs,
			primaryConsecutiveFailures: this.primaryConsecutiveFailures,
		};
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

	private getDashboardCacheKey(req: AiDashboardRequest): string {
		return canonicalDigestHex(
			canonicalJsonStringify({
				endpoint: "/api/dashboard",
				providerVersion: this.providerVersion,
				req,
			}),
		);
	}

	private async readCache(
		key: string | null,
	): Promise<Record<string, unknown> | null> {
		if (!key) return null;
		return await this.cacheStore.get(key, this.now());
	}

	private async writeCache(
		key: string | null,
		body: Record<string, unknown>,
	): Promise<void> {
		if (!key) return;
		await this.cacheStore.set(
			key,
			body,
			AI_GATEWAY_LIMITS.cacheTtlMs,
			this.now(),
		);
	}

	private async checkRateLimit(
		clientKey: string,
	): Promise<{ allowed: true } | { allowed: false; retryAfterSec: number }> {
		return await this.rateLimitStore.consume(clientKey, this.now());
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

	private unwrapProviderJson(raw: unknown): Record<string, unknown> | null {
		if (typeof raw === "string") {
			let text = raw.trim();
			const fenceMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
			if (fenceMatch && fenceMatch[1] !== undefined) {
				text = fenceMatch[1].trim();
			}
			try {
				const parsed = JSON.parse(text) as unknown;
				return typeof parsed === "object" &&
					parsed !== null &&
					!Array.isArray(parsed)
					? (parsed as Record<string, unknown>)
					: null;
			} catch {
				return null;
			}
		}
		return typeof raw === "object" && raw !== null && !Array.isArray(raw)
			? (raw as Record<string, unknown>)
			: null;
	}

	async handleHttpRequest(params: {
		endpoint: "/api/plan" | "/api/suggest" | "/api/dashboard";
		method: string;
		contentType: string;
		origin: string;
		rawBodyBytes: Uint8Array;
		clientKey: string;
		requestId: string;
		fresh?: boolean;
		byokProvider?: EdgeProviderAdapter;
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

		// Prompt-injection / BiDi smuggling gate BEFORE rate limit consumption or provider calls
		const piHit = scanObjectDeepForPromptInjection(parsedJson);
		if (piHit) {
			return {
				status: 400,
				body: {
					code: "AI_PROMPT_INJECTION_BLOCKED",
					retryable: false,
					patternId: piHit.patternId,
				},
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

			const cacheKey =
				params.fresh || params.byokProvider
					? null
					: this.getMinimalPlanCacheKey(dto.data);
			const cached = await this.readCache(cacheKey);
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

			if (!params.byokProvider) {
				const rl = await this.checkRateLimit(params.clientKey);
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
			}

			return this.dispatchPlan(
				dto.data,
				params.requestId,
				colAliases,
				cacheKey,
				params.byokProvider,
			);
		}

		if (params.endpoint === "/api/dashboard") {
			const dto = AiDashboardRequestSchema.safeParse(parsedJson);
			if (!dto.success) {
				return {
					status: 400,
					body: { code: "AI_INVALID_REQUEST", retryable: false },
					gatewayCalls: 1,
					providerAttempts: 0,
				};
			}

			const cacheKey =
				params.fresh || params.byokProvider
					? null
					: this.getDashboardCacheKey(dto.data);
			const cached = await this.readCache(cacheKey);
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

			if (!params.byokProvider) {
				const rl = await this.checkRateLimit(params.clientKey);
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
			}

			return this.dispatchDashboard(
				dto.data,
				params.requestId,
				cacheKey,
				params.byokProvider,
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

		if (!params.byokProvider) {
			const rl = await this.checkRateLimit(params.clientKey);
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
		}

		return this.dispatchSuggest(
			dto.data,
			params.requestId,
			params.byokProvider,
		);
	}

	private recordPrimaryFailure(): void {
		this.primaryConsecutiveFailures += 1;
		if (this.primaryConsecutiveFailures >= 2) {
			this.primaryCircuitOpenUntilMs = this.now() + 60_000;
		}
	}

	private async executeWithFallback<TBody extends Record<string, unknown>>(
		invoke: (
			provider: EdgeProviderAdapter,
			origin: "primary" | "fallback",
			attemptsSoFar: number,
			signal: AbortSignal,
		) => Promise<TBody | null>,
		onSuccess?: (body: TBody) => Promise<void> | void,
		byokProvider?: EdgeProviderAdapter,
	): Promise<AiGatewayHttpResult> {
		const startMs = this.now();
		let attempts = 0;
		const route: string[] = [];
		let throttled = false;

		const tryProvider = async (
			provider: EdgeProviderAdapter | undefined,
			origin: "primary" | "fallback",
			timeoutMs: number,
		): Promise<AiGatewayHttpResult | null> => {
			if (!provider) return null;
			if (
				!byokProvider &&
				origin === "primary" &&
				this.now() < this.primaryCircuitOpenUntilMs
			) {
				return null;
			}
			const elapsed = this.now() - startMs;
			const remaining = this.totalDeadlineMs - elapsed;
			if (remaining <= 0) return null;
			if (origin === "fallback" && remaining < this.minFallbackRemainingMs)
				return null;
			attempts += 1;
			route.push(provider.name);
			try {
				const validated = await this.runWithTimeout(
					(sig) => invoke(provider, origin, attempts, sig),
					Math.min(timeoutMs, remaining),
				);
				if (
					!validated ||
					scanObjectDeepForPromptInjection(validated) !== null
				) {
					if (!byokProvider && origin === "primary")
						this.recordPrimaryFailure();
					return null;
				}
				if (!byokProvider && origin === "primary") {
					this.primaryConsecutiveFailures = 0;
					this.primaryCircuitOpenUntilMs = 0;
				}
				if (origin === "primary") await onSuccess?.(validated);
				return {
					status: 200,
					body: validated,
					route: route.join(","),
					gatewayCalls: 1,
					providerAttempts: attempts,
				};
			} catch (error) {
				if (error instanceof ProviderRateLimitError) {
					throttled = true;
					return null;
				}
				if (!byokProvider && origin === "primary") this.recordPrimaryFailure();
				return null;
			}
		};

		if (byokProvider) {
			const byokRes = await tryProvider(
				byokProvider,
				"primary",
				this.primaryTimeoutMs,
			);
			if (byokRes) return byokRes;
			if (this.fallback?.name === "study-local") {
				const local = await tryProvider(
					this.fallback,
					"fallback",
					this.fallbackTimeoutMs,
				);
				if (local) return local;
			}
		} else {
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
		}

		if (throttled)
			return { ...upstreamRateLimitResult(attempts), route: route.join(",") };
		const timedOut = this.now() - startMs >= this.totalDeadlineMs;
		return {
			status: timedOut ? 504 : 503,
			route: route.join(","),
			body: {
				code: timedOut ? "AI_TIMEOUT" : "AI_UNAVAILABLE",
				retryable: true,
				providerAttempts: attempts,
			},
			gatewayCalls: 1,
			providerAttempts: attempts,
		};
	}

	private async dispatchPlan(
		req: AiPlanRequest,
		requestId: string,
		allowedAliases: Set<string>,
		cacheKey: string | null,
		byokProvider?: EdgeProviderAdapter,
	): Promise<AiGatewayHttpResult> {
		return this.executeWithFallback(
			async (provider, origin, attempts, sig) => {
				const raw = await provider.callPlan(req, sig);
				const unwrapped = this.unwrapProviderJson(raw);
				if (!unwrapped || scanObjectDeepForPromptInjection(unwrapped)) {
					return null;
				}
				const validated = AiPlanResponseSchema.safeParse({
					...unwrapped,
					version: 1,
					requestId,
					proposalId: `prop-${canonicalDigestHex(canonicalJsonStringify(unwrapped)).slice(0, 10)}`,
					origin,
					providerAttempts: attempts,
				});
				if (!validated.success) return null;
				const allAliasesValid = validated.data.suggestions.every((s) => {
					if (!allowedAliases.has(s.columnAlias)) return false;
					if (s.formulaSpec) {
						if (!allowedAliases.has(s.formulaSpec.leftAlias)) return false;
						if (
							s.formulaSpec.rightAlias &&
							!allowedAliases.has(s.formulaSpec.rightAlias)
						) {
							return false;
						}
					}
					return true;
				});
				return allAliasesValid ? validated.data : null;
			},
			(body) => this.writeCache(cacheKey, body),
			byokProvider,
		);
	}

	private async dispatchSuggest(
		req: AiSuggestRequest,
		requestId: string,
		byokProvider?: EdgeProviderAdapter,
	): Promise<AiGatewayHttpResult> {
		const schema =
			req.branch === "PLAN_CHANGE"
				? AiSuggestChangeResponseSchema
				: AiSuggestOutlierResponseSchema;
		return this.executeWithFallback(
			async (provider, origin, attempts, sig) => {
				const raw = await provider.callSuggest(req, sig);
				const unwrapped = this.unwrapProviderJson(raw);
				if (!unwrapped || scanObjectDeepForPromptInjection(unwrapped)) {
					return null;
				}
				const validated = schema.safeParse({
					...unwrapped,
					version: 1,
					requestId,
					proposalId: `sug-${canonicalDigestHex(canonicalJsonStringify(unwrapped)).slice(0, 10)}`,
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
				) {
					return null;
				}
				return validated.data;
			},
			undefined,
			byokProvider,
		);
	}

	private async dispatchDashboard(
		req: AiDashboardRequest,
		requestId: string,
		cacheKey: string | null,
		byokProvider?: EdgeProviderAdapter,
	): Promise<AiGatewayHttpResult> {
		const colMap = new Map(req.columns.map((c) => [c.id, c]));
		const isNumeric = (id: string | undefined) => {
			if (!id) return false;
			const col = colMap.get(id);
			return (
				col !== undefined &&
				(col.type === "integer" ||
					col.type === "decimal" ||
					col.role === "metric")
			);
		};

		return this.executeWithFallback(
			async (provider, origin, attempts, sig) => {
				if (!provider.callDashboard) return null;
				const raw = await provider.callDashboard(req, sig);
				const unwrapped = this.unwrapProviderJson(raw);
				if (!unwrapped || scanObjectDeepForPromptInjection(unwrapped)) {
					return null;
				}
				const validated = AiDashboardResponseSchema.safeParse({
					...unwrapped,
					version: 1,
					requestId,
					proposalId: `dash-${canonicalDigestHex(canonicalJsonStringify(unwrapped)).slice(0, 10)}`,
					origin,
					providerAttempts: attempts,
				});
				if (!validated.success) return null;

				for (const spec of validated.data.charts) {
					if (!colMap.has(spec.xAlias)) return null;
					if (spec.yAlias && !colMap.has(spec.yAlias)) return null;
					if (spec.seriesAlias && !colMap.has(spec.seriesAlias)) return null;
					if (spec.family === "histogram" && !isNumeric(spec.xAlias))
						return null;
					if (
						spec.family === "scatter" &&
						(!isNumeric(spec.xAlias) || !isNumeric(spec.yAlias))
					) {
						return null;
					}
					if (spec.family === "grouped_stacked" && !spec.seriesAlias) {
						return null;
					}
					if (
						(spec.aggregation === "sum" || spec.aggregation === "mean") &&
						!isNumeric(spec.yAlias)
					) {
						return null;
					}
				}
				return validated.data;
			},
			(body) => this.writeCache(cacheKey, body),
			byokProvider,
		);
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
