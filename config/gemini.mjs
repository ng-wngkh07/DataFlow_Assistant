import { ProviderRateLimitError, MODEL_ROUTING_POLICY, SUGGEST_CHANGE_STRUCTURED_JSON_SCHEMA, PLAN_STRUCTURED_JSON_SCHEMA, SUGGEST_OUTLIER_STRUCTURED_JSON_SCHEMA } from "../src/edge/gateway.ts";

export function createGeminiProvider(key, send = fetch) {
	if (!key) return undefined;
	const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL_ROUTING_POLICY.primaryModel}:generateContent`;
	async function generate(dto, schema, signal) {
		const response = await send(endpoint, {
			method: "POST",
			redirect: "error",
			signal,
			headers: { "Content-Type": "application/json", "x-goog-api-key": key },
			body: JSON.stringify({
				systemInstruction: { parts: [{ text: "Suggest data cleaning operations using only supplied aliases and metadata. Return only the requested JSON fields. Use short reason codes." }] },
				contents: [{ role: "user", parts: [{ text: JSON.stringify(dto) }] }],
				generationConfig: { responseMimeType: "application/json", responseJsonSchema: schema, maxOutputTokens: 2048 },
			}),
		});
		if (response.status === 429) throw new ProviderRateLimitError("Provider rate limited");
		if (!response.ok) throw new Error("Provider unavailable");
		const body = await response.json();
		const raw = JSON.parse(body.candidates?.[0]?.content?.parts?.map(part => part.text ?? "").join("") ?? "");
		if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).some(k => !Object.hasOwn(schema.properties, k))) throw new Error("Invalid provider output");
		return raw;
	}
	return {
		name: "gemini",
		callPlan: (req, signal) => generate(req, PLAN_STRUCTURED_JSON_SCHEMA, signal),
		callSuggest: (req, signal) => {
			return generate(req, req.branch === "PLAN_CHANGE" ? SUGGEST_CHANGE_STRUCTURED_JSON_SCHEMA : SUGGEST_OUTLIER_STRUCTURED_JSON_SCHEMA, signal);
		},
	};
}
