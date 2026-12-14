import {
	AI_GATEWAY_LIMITS,
	type AiGatewayService,
	type EdgeProviderAdapter,
} from "./gateway.ts";

export {
	AI_GATEWAY_LIMITS,
	type AiGatewayHttpResult,
	AiGatewayService,
	AiGoalEnumSchema,
	type AiPlanRequest,
	AiPlanRequestSchema,
	AiPlanResponseSchema,
	AiSuggestOutlierResponseSchema,
	type AiSuggestRequest,
	AiSuggestRequestSchema,
	buildLocalFallbackSuggestions,
	type EdgeProviderAdapter,
	type GatewayCacheStore,
	type GatewayRateLimitStore,
	InMemoryGatewayCacheStore,
	InMemoryGatewayRateLimitStore,
} from "./gateway.ts";

/**
 * Standard Web Fetch API adapter (Cloudflare Workers / Vercel Edge / Deno / Bun)
 * wrapping AiGatewayService with /healthz and strict 16 KiB raw-byte bounding.
 */
export function createPortableEdgeFetchHandler(
	service: AiGatewayService,
	options?: {
		resolveByokProvider?: (request: Request) => EdgeProviderAdapter | undefined;
	},
): (request: Request) => Promise<Response> {
	return async (request: Request): Promise<Response> => {
		const url = new URL(request.url);
		const endpoint = url.pathname;

		if (endpoint === "/healthz" && request.method.toUpperCase() === "GET") {
			return new Response(
				JSON.stringify({
					status: "ok",
					gateway: service.getHealthStatus(),
				}),
				{
					status: 200,
					headers: {
						"Content-Type": "application/json; charset=utf-8",
						"Cache-Control": "no-store",
					},
				},
			);
		}

		if (
			endpoint !== "/api/plan" &&
			endpoint !== "/api/suggest" &&
			endpoint !== "/api/dashboard"
		) {
			return new Response("Not Found", { status: 404 });
		}

		const started = performance.now();
		const buf = new Uint8Array(await request.arrayBuffer());
		if (buf.byteLength > AI_GATEWAY_LIMITS.maxBodyBytes) {
			return new Response(
				JSON.stringify({ code: "AI_BODY_LIMIT", retryable: false }),
				{
					status: 413,
					headers: {
						"Content-Type": "application/json; charset=utf-8",
						"Cache-Control": "no-store",
					},
				},
			);
		}

		const clientKey =
			request.headers.get("cf-connecting-ip") ??
			request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
			"edge-client";
		const byokProvider = options?.resolveByokProvider?.(request);
		const result = await service.handleHttpRequest({
			endpoint,
			method: request.method,
			contentType: request.headers.get("content-type") ?? "",
			origin: request.headers.get("origin") ?? "",
			rawBodyBytes: buf,
			clientKey,
			requestId: crypto.randomUUID(),
			...(byokProvider ? { byokProvider } : {}),
		});

		return new Response(JSON.stringify(result.body), {
			status: result.status,
			headers: {
				"Content-Type": "application/json; charset=utf-8",
				"Cache-Control": "no-store",
				"Server-Timing": `gateway;dur=${Math.round(performance.now() - started)}`,
			},
		});
	};
}
