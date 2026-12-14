import { createHash } from "node:crypto";
import type {
	QualityGateResult,
	VerifiedRunManifest,
} from "../domain/index.ts";

export interface AuditManifestInput {
	runId: string;
	operator: string;
	recipeId: string;
	recipeSource: "builtin" | "file";
	inputFilename: string;
	outputFilename: string;
	outputFormat: string;
	inputSha256: string;
	recipeSha256: string;
	outputSha256: string;
	verifiedManifest: VerifiedRunManifest;
	qualityGate: QualityGateResult;
	rejectedRowCount: number;
}

export interface SignedAuditPayload {
	schemaVersion: "kndf.audit.v1";
	runId: string;
	verifiedAtIso: string;
	operator: string;
	recipeId: string;
	recipeSource: "builtin" | "file";
	inputFilename: string;
	outputFilename: string;
	outputFormat: string;
	hashes: {
		inputSha256: string;
		recipeSha256: string;
		outputSha256: string;
	};
	planDigest: string;
	policyDigest: string;
	inputRowCount: number;
	verifiedRowCount: number;
	rejectedRowCount: number;
	stepEffects: VerifiedRunManifest["stepEffects"];
	healthRaw: VerifiedRunManifest["healthRaw"];
	healthAfterRetained: VerifiedRunManifest["healthAfterRetained"];
	qualityGate: QualityGateResult;
}

export interface SignedAuditManifest {
	payload: SignedAuditPayload;
	signatureAlgorithm: "sha256-canonical-v1";
	manifestSha256: string;
}

export function sha256BytesHex(bytes: Uint8Array): string {
	return createHash("sha256").update(bytes).digest("hex");
}

export function sha256TextHex(text: string): string {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

function canonicalizeValue(value: unknown): unknown {
	if (Array.isArray(value)) {
		return value.map(canonicalizeValue);
	}
	if (value !== null && typeof value === "object") {
		const record = value as Record<string, unknown>;
		const out: Record<string, unknown> = {};
		const keys = Object.keys(record).sort();
		for (const key of keys) {
			const entry = record[key];
			if (entry !== undefined) {
				out[key] = canonicalizeValue(entry);
			}
		}
		return out;
	}
	return value;
}

export function canonicalJsonStringify(value: unknown): string {
	return JSON.stringify(canonicalizeValue(value));
}

export function buildSignedAuditManifest(
	input: AuditManifestInput,
): SignedAuditManifest {
	const payload: SignedAuditPayload = {
		schemaVersion: "kndf.audit.v1",
		runId: input.runId,
		verifiedAtIso: input.verifiedManifest.verifiedAtIso,
		operator: input.operator,
		recipeId: input.recipeId,
		recipeSource: input.recipeSource,
		inputFilename: input.inputFilename,
		outputFilename: input.outputFilename,
		outputFormat: input.outputFormat,
		hashes: {
			inputSha256: input.inputSha256,
			recipeSha256: input.recipeSha256,
			outputSha256: input.outputSha256,
		},
		planDigest: input.verifiedManifest.planDigest,
		policyDigest: input.verifiedManifest.policyDigest,
		inputRowCount: input.verifiedManifest.inputRowCount,
		verifiedRowCount: input.verifiedManifest.verifiedRowCount,
		rejectedRowCount: input.rejectedRowCount,
		stepEffects: input.verifiedManifest.stepEffects,
		healthRaw: input.verifiedManifest.healthRaw,
		healthAfterRetained: input.verifiedManifest.healthAfterRetained,
		qualityGate: input.qualityGate,
	};
	const manifestSha256 = sha256TextHex(canonicalJsonStringify(payload));
	return {
		payload,
		signatureAlgorithm: "sha256-canonical-v1",
		manifestSha256,
	};
}

export function verifySignedAuditManifest(
	manifest: SignedAuditManifest,
): boolean {
	if (
		!manifest ||
		manifest.signatureAlgorithm !== "sha256-canonical-v1" ||
		!manifest.payload
	) {
		return false;
	}
	const recomputed = sha256TextHex(canonicalJsonStringify(manifest.payload));
	return recomputed === manifest.manifestSha256;
}
