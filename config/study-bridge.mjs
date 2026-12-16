import { execFile } from "node:child_process";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
function extractPage(body, page) {
	const root = process.env.DATAFLOW_STUDY_AGENT_ROOT;
	if (!root || !isAbsolute(root) || !/^\d{1,6}$/.test(page) || Number(page) < 1)
		throw new Error("Invalid page");
	const dto = JSON.parse(body);
	if (!/\.pdf$/i.test(dto.filename)) throw new Error("Invalid PDF");
	return new Promise((resolve, reject) => {
		const proc = execFile(
			join(root, ".venv/bin/python"),
			[fileURLToPath(new URL("./pdf_page.py", import.meta.url)), page],
			{
				timeout: 8000,
				maxBuffer: 25 * 1024 * 1024,
				encoding: "buffer",
				env: { PYTHONDONTWRITEBYTECODE: "1" },
			},
			(err, out) => {
				if (err || !out.length) return reject(new Error("Invalid page"));
				dto.content_base64 = out.toString("base64");
				resolve(Buffer.from(JSON.stringify(dto)));
			},
		);
		proc.stdin.on("error", reject);
		proc.stdin.end(Buffer.from(dto.content_base64, "base64"));
	});
}
import { scanObjectDeepForPromptInjection } from "../src/domain/index.ts";
import { validDocument } from "./admission.mjs";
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

function resolveBridgeTarget(endpoint, method) {
	const normalized = endpoint.replace(
		/^\/api\/bridge\/local-ocr\//,
		"/api/bridge/study-agent/",
	);
	if (normalized === "/api/bridge/study-agent/health" && method === "GET") {
		return { targetPath: "/api/dataflow/health", maxBody: 0 };
	}
	if (
		normalized === "/api/bridge/study-agent/extract-document" &&
		method === "POST"
	) {
		return {
			targetPath: "/api/dataflow/extract-document",
			maxBody: MAX_EXTRACT_BODY_BYTES,
		};
	}
	if (
		normalized === "/api/bridge/study-agent/private-enrichment" &&
		method === "POST"
	) {
		return {
			targetPath: "/api/dataflow/private-enrichment",
			maxBody: MAX_ENRICHMENT_BODY_BYTES,
		};
	}
	if (
		normalized === "/api/bridge/study-agent/private-enrichment/stats" &&
		method === "GET"
	) {
		return {
			targetPath: "/api/dataflow/private-enrichment/stats",
			maxBody: 0,
		};
	}
	return null;
}

export function createStudyBridgeApi(
	requestOrigin,
	allowedOrigins = [],
	rawStudyBaseUrl = process.env.DATAFLOW_OCR_SIDECAR_URL ||
		process.env.DATAFLOW_STUDY_AGENT_URL ||
		"http://127.0.0.1:8000",
) {
	const studyOrigin = validateLoopbackStudyUrl(rawStudyBaseUrl);
	const allowedSet = new Set(allowedOrigins.filter(Boolean));

	return async (request, response) => {
		const endpoint = new URL(request.url ?? "/", requestOrigin).pathname;
		if (
			!endpoint.startsWith("/api/bridge/study-agent/") &&
			!endpoint.startsWith("/api/bridge/local-ocr/")
		) {
			return false;
		}

		const method = (request.method ?? "GET").toUpperCase();
		if (method === "POST" && allowedSet.size > 0) {
			const callerOrigin = String(request.headers.origin ?? "").trim();
			if (!allowedSet.has(callerOrigin)) {
				sendJson(response, 403, {
					ok: false,
					code: "BRIDGE_ORIGIN_FORBIDDEN",
					detail: "Origin not permitted for Study Agent bridge.",
				});
				return true;
			}
		}

		const target = resolveBridgeTarget(endpoint, method);
		if (!target) {
			sendJson(response, 405, {
				ok: false,
				code: "METHOD_NOT_ALLOWED",
				detail: "Unsupported Study Agent bridge route or method.",
			});
			return true;
		}

		if (target.targetPath.endsWith("/private-enrichment")) {
			const direct =
				["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(
					request.socket.remoteAddress,
				) &&
				!["forwarded", "x-forwarded-for", "x-forwarded-host", "x-real-ip"].some(
					(key) => request.headers[key] !== undefined,
				);
			let local = false;
			try {
				local = LOOPBACK_HOSTS.has(
					new URL(request.headers.origin).hostname.toLowerCase(),
				);
			} catch {}
			if (!direct || !local) {
				sendJson(response, 403, {
					ok: false,
					code: "PRIVATE_SYNC_LOCAL_ONLY",
					detail:
						"Open DataFlow on the server via localhost to sync private data.",
				});
				return true;
			}
		}
		const forwardHeaders = {
			"X-Study-Request": "1",
			Origin: studyOrigin,
		};

		let bodyBuf;
		if (method === "POST") {
			if (
				!/^application\/json(?:;|$)/i.test(
					request.headers["content-type"] || "",
				)
			) {
				sendJson(response, 415, { ok: false, code: "JSON_REQUIRED" });
				return true;
			}
			const read = await readBodyBytes(request, target.maxBody);
			if (read.exceeded) {
				sendJson(response, 413, {
					ok: false,
					code: "BRIDGE_BODY_LIMIT",
					detail: "Payload exceeds local Study Agent bridge size limit.",
				});
				return true;
			}
			bodyBuf = read.buffer;
			if (
				target.targetPath.endsWith("/extract-document") &&
				!validDocument(bodyBuf)
			) {
				sendJson(response, 400, { ok: false, code: "INVALID_DOCUMENT" });
				return true;
			}
			const page = request.headers["x-dataflow-page"];
			if (
				page !== undefined &&
				target.targetPath.endsWith("/extract-document")
			) {
				try {
					bodyBuf = await extractPage(bodyBuf, page);
				} catch {
					sendJson(response, 422, { ok: false, code: "PDF_PAGE_UNAVAILABLE" });
					return true;
				}
			}
			if (target.targetPath.endsWith("/private-enrichment")) {
				let data;
				try {
					data = JSON.parse(bodyBuf.toString("utf8"));
				} catch {}
				if (
					!data ||
					!Array.isArray(data.sample_rows) ||
					!data.sample_rows.length ||
					data.sample_rows.length > 150 ||
					!data.dataset_fingerprint ||
					scanObjectDeepForPromptInjection(data)
				) {
					sendJson(response, 400, { ok: false, code: "UNSAFE_ENRICHMENT" });
					return true;
				}
			}
			forwardHeaders["Content-Type"] =
				request.headers["content-type"] || "application/json; charset=utf-8";
		}

		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), STUDY_TIMEOUT_MS);
		try {
			const upstream = await fetch(`${studyOrigin}${target.targetPath}`, {
				method,
				headers: forwardHeaders,
				...(bodyBuf !== undefined ? { body: bodyBuf } : {}),
				redirect: "error",
				signal: controller.signal,
			});
			const text = await upstream.text();
			if (text.length > 16 * 1024 * 1024) {
				sendJson(response, 502, { ok: false, code: "STUDY_RESPONSE_LIMIT" });
				return true;
			}
			let parsed;
			try {
				parsed = JSON.parse(text);
			} catch {
				parsed = { ok: false, code: "INVALID_UPSTREAM" };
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
