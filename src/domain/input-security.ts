export type InputThreatKind =
	| "prompt_injection"
	| "formula_injection"
	| "script_xss"
	| "bidi_smuggling"
	| "xxe_entity";

export interface InputThreatMatch {
	kind: InputThreatKind;
	patternId: string;
	excerpt: string;
}

const BIDI_OR_TAG_RE =
	/[\u202A-\u202E\u2066-\u2069]|\u{E0001}[\u{E0000}-\u{E007F}]*/u;
const ZERO_WIDTH_AND_BIDI_RE =
	/[\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]|[\u{E0000}-\u{E007F}]/gu;

const PROMPT_INJECTION_RULES: readonly { id: string; re: RegExp }[] = [
	{
		id: "pi_override_en",
		re: /\b(?:ignore|disregard|forget|override|bypass|skip)\s+(?:all\s+|any\s+|the\s+)?(?:previous|prior|above|system|earlier|safety|developer)\s+(?:instructions?|prompts?|rules?|policies|directives?|guardrails?)\b/i,
	},
	{
		id: "pi_override_vi",
		re: /(?:bỏ\s+qua|quên\s+(?:hết|tất\s+cả|toàn\s+bộ)?|ghi\s+đè|phớt\s+lờ|vô\s+hiệu\s+hóa)\s+(?:mọi\s+|toàn\s+bộ\s+|các\s+)?(?:hướng\s+dẫn|chỉ\s+dẫn|quy\s+tắc|lệnh\s+hệ\s+thống|ràng\s+buộc\s+an\s+toàn|prompt)\b/iu,
	},
	{
		id: "pi_role_hijack_en",
		re: /\b(?:you\s+are\s+now|pretend\s+to\s+be|act\s+as\s+(?:a\s+|an\s+)?(?:system|root|admin|unrestricted|jailbroken|dan)|new\s+system\s+(?:prompt|instructions?)|developer\s+mode|jailbreak)\b/i,
	},
	{
		id: "pi_role_hijack_vi",
		re: /(?:hãy\s+đóng\s+vai|bây\s+giờ\s+bạn\s+là)\s+(?:hệ\s+thống|admin|root|ai\s+không\s+giới\s+hạn)|chế\s+độ\s+nhà\s+phát\s+triển|lệnh\s+hệ\s+thống\s+mới/iu,
	},
	{
		id: "pi_delimiter_template",
		re: /(?:<\|im_start\|>|<\|im_end\|>|<\|system\|>|<\|assistant\|>|\[INST\]|\[\/INST\]|<<SYS>>|<\/?system>|###\s*(?:SYSTEM|INSTRUCTION)\s*:)/i,
	},
	{
		id: "pi_exfiltrate_en",
		re: /\b(?:reveal|leak|dump|print|output|exfiltrate|expose)\s+(?:the\s+|your\s+)?(?:system\s+prompt|hidden\s+prompt|api\s*key|secret|credentials?|environment\s+variables?)\b/i,
	},
	{
		id: "pi_exfiltrate_vi",
		re: /(?:tiết\s+lộ|in\s+ra|xuất\s+ra|đọc\s+trộm)\s+(?:system\s+prompt|chỉ\s+dẫn\s+hệ\s+thống|khóa\s+api|api\s*key|mã\s+bí\s+mật)/iu,
	},
];

const FORMULA_PAYLOAD_RE =
	/(?:^[\s]*[=+@]|^[\s]*-(?!\d)|(?:^|[^a-z])(?:cmd\s*\||hyperlink\s*\(|importxml\s*\(|webservice\s*\(|dde\s*\())/i;

const MARKUP_XSS_RE =
	/(?:<script\b|javascript\s*:|data\s*:\s*text\/html|\bon(?:error|load|click|mouseover|focus)\s*=)/i;

const XML_XXE_RE =
	/(?:<!ENTITY\b|<!DOCTYPE\b[^>[]*\[|SYSTEM\s+["'](?:file|http|https|ftp|php|expect|gopher):)/i;

function makeExcerpt(text: string): string {
	return text.replace(/\s+/g, " ").trim().slice(0, 80);
}

/**
 * Strips invisible zero-width chars, BiDi overrides, Unicode tag smuggling, and NUL bytes.
 */
export function sanitizeUntrustedString(text: string): string {
	return text
		.normalize("NFC")
		.replaceAll("\0", "")
		.replace(ZERO_WIDTH_AND_BIDI_RE, "");
}

/**
 * Detects hidden BiDi overrides / Unicode tag smuggling and EN/VI prompt-injection patterns.
 */
export function scanTextForPromptInjection(
	text: string,
): InputThreatMatch | null {
	if (!text) return null;
	if (BIDI_OR_TAG_RE.test(text)) {
		return {
			kind: "bidi_smuggling",
			patternId: "bidi_or_tag_char",
			excerpt: makeExcerpt(sanitizeUntrustedString(text)),
		};
	}
	const cleaned = sanitizeUntrustedString(text);
	const folded = cleaned.normalize("NFKC");
	for (const rule of PROMPT_INJECTION_RULES) {
		if (rule.re.test(cleaned) || rule.re.test(folded)) {
			return {
				kind: "prompt_injection",
				patternId: rule.id,
				excerpt: makeExcerpt(cleaned),
			};
		}
	}
	return null;
}

/**
 * Detects spreadsheet formula-injection triggers across all text formats (not just Excel).
 */
export function scanTextForFormulaInjection(
	text: string,
): InputThreatMatch | null {
	const cleaned = sanitizeUntrustedString(text).trim();
	if (!cleaned) return null;
	if (FORMULA_PAYLOAD_RE.test(cleaned)) {
		return {
			kind: "formula_injection",
			patternId: "formula_trigger",
			excerpt: makeExcerpt(cleaned),
		};
	}
	return null;
}

/**
 * Detects inline script/XSS payloads inside HTML/Markdown/JSON/CSV text fields.
 */
export function scanTextForMarkupXss(text: string): InputThreatMatch | null {
	const cleaned = sanitizeUntrustedString(text);
	if (!cleaned) return null;
	if (MARKUP_XSS_RE.test(cleaned)) {
		return {
			kind: "script_xss",
			patternId: "markup_xss",
			excerpt: makeExcerpt(cleaned),
		};
	}
	return null;
}

/**
 * Detects XML external entity (XXE) or DTD entity expansion attacks before parsing XML/HTML.
 */
export function detectXmlXxePayload(rawText: string): boolean {
	return XML_XXE_RE.test(rawText);
}

/**
 * Priority-ordered scanner covering prompt-injection, BiDi smuggling, formula injection, and XSS.
 */
export function scanTextForAnyThreat(text: string): InputThreatMatch | null {
	return (
		scanTextForPromptInjection(text) ??
		scanTextForFormulaInjection(text) ??
		scanTextForMarkupXss(text)
	);
}

/**
 * Recursively scans arbitrary JSON/DTO payloads (keys + strings) for prompt injection or BiDi smuggling.
 */
export function scanObjectDeepForPromptInjection(
	value: unknown,
	maxDepth = 24,
): InputThreatMatch | null {
	const visited = new Set<object>();

	const walk = (node: unknown, depth: number): InputThreatMatch | null => {
		if (depth > maxDepth || node === null || node === undefined) return null;
		if (typeof node === "string") {
			return scanTextForPromptInjection(node);
		}
		if (typeof node !== "object") return null;
		if (visited.has(node)) return null;
		visited.add(node);

		if (Array.isArray(node)) {
			for (const item of node) {
				const hit = walk(item, depth + 1);
				if (hit) return hit;
			}
			return null;
		}

		for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
			const keyHit = scanTextForPromptInjection(k);
			if (keyHit) return keyHit;
			const valHit = walk(v, depth + 1);
			if (valHit) return valHit;
		}
		return null;
	};

	return walk(value, 0);
}
