import { randomUUID } from "node:crypto";
import { AI_GATEWAY_LIMITS, AiGatewayService } from "../src/edge/gateway.ts";
import { createGeminiProvider } from "./gemini.mjs";
import { createGroqProvider } from "./groq.mjs";
import { createStudyBridgeApi } from "./study-bridge.mjs";

function expandAllowedOrigins(origin, hostedOrigin) {
	const set = new Set();
	if (origin) {
		set.add(origin);
		try {
			const url = new URL(origin);
			if (url.hostname === "127.0.0.1") {
				set.add(`${url.protocol}//localhost${url.port ? `:${url.port}` : ""}`);
			} else if (url.hostname === "localhost") {
				set.add(`${url.protocol}//127.0.0.1${url.port ? `:${url.port}` : ""}`);
			}
		} catch {
			// Ignore malformed origin
		}
	}
	if (hostedOrigin) set.add(hostedOrigin);
	return [...set];
}

export function createEdgeApi(origin, hostedOrigin) {
	const primary = createGeminiProvider(process.env.DATAFLOW_GEMINI_API_KEY);
	const fallback = createGroqProvider(process.env.DATAFLOW_GROQ_API_KEY);
	const allowedOrigins = expandAllowedOrigins(origin, hostedOrigin);
	const service = new AiGatewayService({
		primary,
		fallback,
		allowedOrigins,
	});
	const studyBridge = createStudyBridgeApi(origin, allowedOrigins);
	return async (request, response) => {
		const endpoint = new URL(request.url ?? "/", origin).pathname;
		if (endpoint === "/healthz" && request.method === "GET") {
			response.writeHead(200, {
				"Content-Type": "application/json; charset=utf-8",
				"Cache-Control": "no-store",
			});
			response.end(
				JSON.stringify({
					status: "ok",
					uptimeSec: Math.round(process.uptime()),
					providers: {
						gemini: Boolean(primary),
						groq: Boolean(fallback),
					},
					gateway: service.getHealthStatus(),
				}),
			);
			return true;
		}
		if (
			endpoint.startsWith("/api/bridge/study-agent/") ||
			endpoint.startsWith("/api/bridge/local-ocr/")
		) {
			return studyBridge(request, response);
		}
		if (
			endpoint !== "/api/plan" &&
			endpoint !== "/api/suggest" &&
			endpoint !== "/api/dashboard"
		) {
			return false;
		}

		const started = performance.now();
		const send = (status, body) => {
			response.writeHead(status, {
				"Content-Type": "application/json; charset=utf-8",
				"Cache-Control": "no-store",
				"Server-Timing": `gateway;dur=${Math.round(performance.now() - started)}`,
			});
			response.end(JSON.stringify(body));
		};
		const chunks = [];
		let length = 0;
		for await (const chunk of request.iterator({ destroyOnReturn: false })) {
			length += chunk.length;
			if (length > AI_GATEWAY_LIMITS.maxBodyBytes) {
				send(413, { code: "AI_BODY_LIMIT", retryable: false });
				request.resume();
				return true;
			}
			chunks.push(chunk);
		}
		const byokKey = String(request.headers["x-dataflow-byok-key"] ?? "").trim();
		const byokKind = String(
			request.headers["x-dataflow-byok-provider"] ?? "",
		)
			.trim()
			.toLowerCase();
		const byokProvider =
			byokKey.length >= 12
				? byokKind === "groq"
					? createGroqProvider(byokKey)
					: createGeminiProvider(byokKey)
				: undefined;
		const result = await service.handleHttpRequest({
			endpoint,
			method: request.method ?? "",
			contentType: request.headers["content-type"] ?? "",
			origin: request.headers.origin ?? "",
			rawBodyBytes: Buffer.concat(chunks, length),
			clientKey: request.socket.remoteAddress ?? "local",
			requestId: randomUUID(),
			...(byokProvider ? { byokProvider } : {}),
		});
		send(result.status, result.body);
		return true;
	};
}
