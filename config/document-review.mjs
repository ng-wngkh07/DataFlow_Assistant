import { scanTextForPromptInjection } from "../src/domain/index.ts";
import { z } from "zod";
const input = z
	.object({ version: z.literal(1), excerpt: z.string().min(1).max(3000) })
	.strict();
const verdict = z
	.object({
		line: z.number().int().min(1),
		issue: z.enum(["none", "ocr", "duplicate", "inconsistent", "truncated"]),
	})
	.strict();

export function reviewExcerpt(origins, model) {
	return async (req, res) => {
		const send = (status, body) => {
			res.writeHead(status, {
				"Content-Type": "application/json",
				"Cache-Control": "no-store",
			});
			res.end(JSON.stringify(body));
			return true;
		};
		if (!origins.includes(req.headers.origin))
			return send(403, { code: "ORIGIN" });
		if (
			req.method !== "POST" ||
			!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || "")
		)
			return send(400, { code: "BAD_REQUEST" });
		let size = 0;
		const chunks = [];
		for await (const chunk of req.iterator({ destroyOnReturn: false })) {
			if ((size += chunk.length) > 16384) {
				req.resume();
				return send(413, { code: "LIMIT" });
			}
			chunks.push(chunk);
		}
		let payload;
		try {
			payload = input.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
		} catch {
			return send(400, { code: "BAD_REQUEST" });
		}
		if (scanTextForPromptInjection(payload.excerpt))
			return send(422, { code: "UNTRUSTED_INPUT" });
		const lines = payload.excerpt.trimEnd().split("\n");
		const allowed = lines.flatMap((line, index) =>
			line.trim() ? [index + 1] : [],
		);
		if (!allowed.length || allowed.length > 300)
			return send(400, { code: "LINE_LIMIT" });
		const schema = z.toJSONSchema(verdict);
		schema.properties.line = { type: "integer", enum: allowed };
		try {
			const answer = verdict.parse(
				await model.review(lines, schema, AbortSignal.timeout(40000)),
			);
			if (!lines[answer.line - 1]?.trim())
				return send(502, { code: "INVALID_LINE" });
			if (answer.issue === "duplicate") {
				const normalized = lines.map((line) => line.normalize("NFC").trim());
				if (
					normalized.indexOf(normalized[answer.line - 1]) ===
					normalized.lastIndexOf(normalized[answer.line - 1])
				)
					answer.issue = "none";
			}
			return send(200, { version: 1, ...answer });
		} catch {
			return send(503, { code: "LOCAL_MODEL_UNAVAILABLE" });
		}
	};
}
