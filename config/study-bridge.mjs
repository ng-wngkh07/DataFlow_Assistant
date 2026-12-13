const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const MAX_EXTRACT_BODY_BYTES = 36 * 1024 * 1024;
const MAX_ENRICHMENT_BODY_BYTES = 2 * 1024 * 1024;
const STUDY_TIMEOUT_MS = 60_000;

/**
 * Strictly restrict Study Agent bridge targets to local loopback HTTP URLs (prevents SSRF).
 */
export function validateLoopbackStudyUrl(rawUrl) {
	const text = String(rawUrl || "").trim();
	if (!text) {
		throw new Error("Empty Study Agent URL");
	}
	let parsed;
	try {
		parsed = new URL(text);
	} catch {
		throw new Error(`Invalid Study Agent URL: ${text}`);
	}
	if (parsed.protocol !== "http:") {
		throw new Error(`Study Agent URL must use http:// loopback: ${text}`);
	}
	if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
		throw new Error(
			`Study Agent URL hostname must be loopback (127.0.0.1/localhost/::1): ${parsed.hostname}`,
		);
	}
	return parsed.origin;
}

function sendJson(response, status, body) {
	response.writeHead(status, {
		"Content-Type": "application/json; charset=utf-8",
		"Cache-Control": "no-store",
	});
	response.end(JSON.stringify(body));
}

async function readBodyBytes(request, maxBytes) {
	const chunks = [];
	let length = 0;
	for await (const chunk of request.iterator({ destroyOnReturn: false })) {
		length += chunk.length;
		if (length > maxBytes) {
			request.resume();
			return { exceeded: true, buffer: null };
		}
		chunks.push(chunk);
	}
	return { exceeded: false, buffer: Buffer.concat(chunks, length) };
}

export function createStudyBridgeApi(
	requestOrigin,
	rawStudyBaseUrl = process.env.DATAFLOW_STUDY_AGENT_URL ||
		"http://127.0.0.1:8000",
) {
	const studyOrigin = validateLoopbackStudyUrl(rawStudyBaseUrl);

	return async (request, response) => {
		const endpoint = new URL(request.url ?? "/", requestOrigin).pathname;
		if (!endpoint.startsWith("/api/bridge/study-agent/")) {
			return false;
		}

		const method = (request.method ?? "GET").toUpperCase();
		const forwardHeaders = {
			"X-Study-Request": "1",
			Origin: studyOrigin,
		};

		let targetPath = "";
		let maxBody = 0;
		if (endpoint === "/api/bridge/study-agent/health" && method === "GET") {
			targetPath = "/api/dataflow/health";
		} else if (
			endpoint === "/api/bridge/study-agent/extract-document" &&
			method === "POST"
		) {
			targetPath = "/api/dataflow/extract-document";
			maxBody = MAX_EXTRACT_BODY_BYTES;
		} else if (
			endpoint === "/api/bridge/study-agent/private-enrichment" &&
			method === "POST"
		) {
			targetPath = "/api/dataflow/private-enrichment";
			maxBody = MAX_ENRICHMENT_BODY_BYTES;
		} else if (
			endpoint === "/api/bridge/study-agent/private-enrichment/stats" &&
			method === "GET"
		) {
			targetPath = "/api/dataflow/private-enrichment/stats";
		} else {
			sendJson(response, 405, {
				ok: false,
				code: "METHOD_NOT_ALLOWED",
				detail: "Unsupported Study Agent bridge route or method.",
			});
			return true;
		}

		let bodyBuf;
		if (method === "POST") {
			const read = await readBodyBytes(request, maxBody);
			if (read.exceeded) {
				sendJson(response, 413, {
					ok: false,
					code: "BRIDGE_BODY_LIMIT",
					detail: "Payload exceeds local Study Agent bridge size limit.",
				});
				return true;
			}
			bodyBuf = read.buffer;
			forwardHeaders["Content-Type"] =
				request.headers["content-type"] || "application/json; charset=utf-8";
		}

		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), STUDY_TIMEOUT_MS);
		try {
			const upstream = await fetch(`${studyOrigin}${targetPath}`, {
				method,
				headers: forwardHeaders,
				...(bodyBuf !== undefined ? { body: bodyBuf } : {}),
				redirect: "error",
				signal: controller.signal,
			});
			const text = await upstream.text();
			let parsed;
			try {
				parsed = JSON.parse(text);
			} catch {
				parsed = { ok: upstream.ok, detail: text.slice(0, 500) };
			}
			sendJson(response, upstream.status, parsed);
		} catch (err) {
			sendJson(response, 503, {
				ok: false,
				code: "STUDY_AGENT_OFFLINE",
				detail:
					err instanceof Error
						? err.message
						: "Study Agent local server is unavailable.",
			});
		} finally {
			clearTimeout(timer);
		}
		return true;
	};
}
