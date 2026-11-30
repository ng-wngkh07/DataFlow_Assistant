import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createGeminiProvider } from "../../config/gemini.mjs";

test("server keeps the credential in the header, disables redirects, and returns only proposal fields", async () => {
	const credential = randomUUID();
	const dto = { columns: [{ id: "p1" }] };
	const expected = { suggestions: [], clarifications: [] };
	const provider = createGeminiProvider(credential, async (url, options) => {
		assert.equal(
			new URL(url).origin,
			"https://generativelanguage.googleapis.com",
		);
		assert.equal(url.includes(credential), false);
		assert.equal(options.headers["x-goog-api-key"], credential);
		assert.equal(options.body.includes(credential), false);
		assert.equal(options.redirect, "error");
		return Response.json({
			candidates: [
				{ content: { parts: [{ text: JSON.stringify(expected) }] } },
			],
		});
	});
	assert.deepEqual(
		await provider.callPlan(dto, new AbortController().signal),
		expected,
	);
	assert.equal(createGeminiProvider(""), undefined);
});

test("provider error bodies are never relayed", async () => {
	const canary = randomUUID();
	const provider = createGeminiProvider(
		canary,
		async () => new Response(canary, { status: 403 }),
	);
	await assert.rejects(provider.callPlan({}, new AbortController().signal), {
		message: "Provider unavailable",
	});
});
