import { randomUUID } from "node:crypto";
import { AI_GATEWAY_LIMITS, AiGatewayService } from "../src/edge/gateway.ts";

import { createGeminiProvider } from "./gemini.mjs";

export function createEdgeApi(origin, hostedOrigin) {
	const service = new AiGatewayService({
		primary: createGeminiProvider(process.env.DATAFLOW_GEMINI_API_KEY),
		allowedOrigins: hostedOrigin ? [origin, hostedOrigin] : [origin],
	});
	return async (request, response) => {
		const endpoint = new URL(request.url ?? "/", origin).pathname;
		if (endpoint !== "/api/plan" && endpoint !== "/api/suggest") return false;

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
		const result = await service.handleHttpRequest({
			endpoint,
			method: request.method ?? "",
			contentType: request.headers["content-type"] ?? "",
			origin: request.headers.origin ?? "",
			rawBodyBytes: Buffer.concat(chunks, length),
			clientKey: request.socket.remoteAddress ?? "local",
			requestId: randomUUID(),
		});
		send(result.status, result.body);
		return true;
	};
}
