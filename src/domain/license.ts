import { z } from "zod";

export const LicenseEditionSchema = z.enum(["community", "pro", "team"]);
export type LicenseEdition = z.infer<typeof LicenseEditionSchema>;

export const LicensePayloadSchema = z
	.object({
		v: z.literal(1),
		edition: LicenseEditionSchema,
		licensee: z.string().min(1).max(128),
		issuedAtIso: z.string().min(1).max(64),
		expiresAtIso: z.string().min(1).max(64).optional(),
		seats: z.number().int().positive().optional(),
		features: z.array(z.string().min(1).max(64)).max(32).default([]),
	})
	.strict();

export type LicensePayload = z.infer<typeof LicensePayloadSchema>;

export interface EditionCapabilities {
	edition: LicenseEdition;
	singleFileBrowserStudio: boolean;
	offlineExports: boolean;
	cliBatchRunner: boolean;
	signedAuditManifest: boolean;
	mcpServerAccess: boolean;
	teamGovernancePacks: boolean;
}

export interface LicenseVerificationResult {
	valid: boolean;
	edition: LicenseEdition;
	payload?: LicensePayload;
	reason?: string;
}

/**
 * Default SPKI Ed25519 public key placeholder (overridable by enterprise deployments).
 */
export const DEFAULT_LICENSE_PUBLIC_KEY_SPKI_B64 =
	"MCowBQYDK2VwAyEAuX4uF5fJQv1E4B1Z6k8sL6n8cW+h4xJ4f2j8G7o2V9c=";

function decodeBase64Url(input: string): Uint8Array<ArrayBuffer> {
	const pad = input.length % 4 === 0 ? "" : "=".repeat(4 - (input.length % 4));
	const b64 = input.replace(/-/g, "+").replace(/_/g, "/") + pad;
	const bin = atob(b64);
	const buf = new ArrayBuffer(bin.length);
	const out = new Uint8Array(buf);
	for (let i = 0; i < bin.length; i++) {
		out[i] = bin.charCodeAt(i);
	}
	return out;
}

export function getEditionCapabilities(
	edition: LicenseEdition,
): EditionCapabilities {
	return {
		edition,
		singleFileBrowserStudio: true,
		offlineExports: true,
		cliBatchRunner: edition === "pro" || edition === "team",
		signedAuditManifest: edition === "pro" || edition === "team",
		mcpServerAccess: edition === "pro" || edition === "team",
		teamGovernancePacks: edition === "team",
	};
}

/**
 * Verifies an offline Ed25519 license token (`<base64url-payload>.<base64url-sig>`)
 * using WebCrypto without any network calls or phone-home telemetry.
 */
export async function verifyOfflineLicenseToken(
	token: string,
	publicKeySpkiBase64: string = DEFAULT_LICENSE_PUBLIC_KEY_SPKI_B64,
	nowMs: number = Date.now(),
): Promise<LicenseVerificationResult> {
	const trimmed = token.trim();
	if (!trimmed) {
		return { valid: false, edition: "community", reason: "empty_token" };
	}
	const parts = trimmed.split(".");
	if (parts.length !== 2 || !parts[0] || !parts[1]) {
		return { valid: false, edition: "community", reason: "malformed_token" };
	}

	let payloadBytes: Uint8Array<ArrayBuffer>;
	let sigBytes: Uint8Array<ArrayBuffer>;
	let payloadObj: unknown;
	try {
		payloadBytes = decodeBase64Url(parts[0]);
		sigBytes = decodeBase64Url(parts[1]);
		payloadObj = JSON.parse(new TextDecoder().decode(payloadBytes));
	} catch {
		return { valid: false, edition: "community", reason: "decode_failed" };
	}

	const parsed = LicensePayloadSchema.safeParse(payloadObj);
	if (!parsed.success) {
		return { valid: false, edition: "community", reason: "invalid_payload" };
	}
	if (parsed.data.expiresAtIso) {
		const expMs = Date.parse(parsed.data.expiresAtIso);
		if (!Number.isFinite(expMs) || nowMs > expMs) {
			return { valid: false, edition: "community", reason: "expired_token" };
		}
	}

	try {
		const spkiBytes = decodeBase64Url(publicKeySpkiBase64);
		const key = await crypto.subtle.importKey(
			"spki",
			spkiBytes,
			{ name: "Ed25519" },
			false,
			["verify"],
		);
		const ok = await crypto.subtle.verify(
			{ name: "Ed25519" },
			key,
			sigBytes,
			payloadBytes,
		);
		if (!ok) {
			return { valid: false, edition: "community", reason: "bad_signature" };
		}
		return {
			valid: true,
			edition: parsed.data.edition,
			payload: parsed.data,
		};
	} catch {
		return {
			valid: false,
			edition: "community",
			reason: "crypto_unavailable",
		};
	}
}
