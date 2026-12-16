import { AsyncLocalStorage } from "node:async_hooks";
import { reviewExcerpt } from "./document-review.mjs";
import { admission } from "./admission.mjs";
import { randomUUID } from "node:crypto";
import { AI_GATEWAY_LIMITS, AiGatewayService } from "../src/edge/gateway.ts";
import { createGeminiProvider, createStudyModel } from "./gemini.mjs";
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
	const receipts = new AsyncLocalStorage();
	const dispatch = async (url, options) => {
		const receipt = receipts.getStore();
		if (!receipt) return fetch(url, options);
		receipt.gemini = "dispatch";
		try {
			const res = await fetch(url, options);
			receipt.gemini = "http-" + res.status;
			return res;
		} catch (error) {
			receipt.gemini = options.signal.aborted ? "timeout" : "transport-error";
			throw error;
		}
	};
	const primary = createGeminiProvider(
		process.env.DATAFLOW_GEMINI_API_KEY?.trim(),
		dispatch,
	);
	const fallback = createStudyModel();
	const allowedOrigins = expandAllowedOrigins(origin, hostedOrigin);
	const service = new AiGatewayService({
		primary,
		fallback,
		allowedOrigins,
	});
	const review = admission(
		reviewExcerpt(allowedOrigins, fallback),
		6,
		1,
		"review",
	);
	const studyBridge = admission(
		createStudyBridgeApi(origin, allowedOrigins),
		24,
		2,
		"bridge",
	);
	const ai = admission(
		async (request, response) => {
			const endpoint = new URL(request.url ?? "/", origin).pathname;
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
			const byokKey = String(
				request.headers["x-dataflow-byok-key"] ?? "",
			).trim();
			const byokKind = String(request.headers["x-dataflow-byok-provider"] ?? "")
				.trim()
				.toLowerCase();
			const byokProvider =
				byokKey.length >= 12
					? byokKind === "groq"
						? createGroqProvider(byokKey)
						: createGeminiProvider(byokKey, dispatch)
					: undefined;
			const receipt = { gemini: primary ? "not-dispatched" : "no-server-key" };
			const result = await receipts.run(receipt, () =>
				service.handleHttpRequest({
					fresh: request.headers["x-dataflow-fresh"] === "1",
					endpoint,
					method: request.method ?? "",
					contentType: request.headers["content-type"] ?? "",
					origin: request.headers.origin ?? "",
					rawBodyBytes: Buffer.concat(chunks, length),
					clientKey: request.socket.remoteAddress ?? "local",
					requestId: randomUUID(),
					...(byokProvider ? { byokProvider } : {}),
				}),
			);
			response.setHeader("X-DataFlow-Gemini", receipt.gemini);
			response.setHeader(
				"X-DataFlow-Route",
				result.route || (result.status === 200 ? "cache" : "blocked"),
			);
			response.setHeader(
				"X-DataFlow-Attempts",
				String(result.providerAttempts),
			);
			send(result.status, result.body);
			return true;
		},
		60,
		6,
	);
	return async (request, response) => {
		const endpoint = new URL(request.url ?? "/", origin).pathname;
		if (endpoint === "/api/bridge/study-agent/review-excerpt")
			return review(request, response);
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
						studyLocalConfigured: Boolean(fallback),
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

		return ai(request, response);
	};
}
