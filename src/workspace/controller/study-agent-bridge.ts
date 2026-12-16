import {
	sanitizeUntrustedString,
	scanTextForPromptInjection,
} from "../../domain/index.ts";

export const STUDY_BRIDGE_FILE_ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp";

const PDF_OR_IMAGE_EXT_RE = /\.(?:pdf|png|jpe?g|webp)$/i;
const MAX_BRIDGE_BINARY_BYTES = 25 * 1024 * 1024;
const REDACTED_MARKER = "[REDACTED_PROMPT_INJECTION]";

export interface StudyBridgeExtractMeta {
	filename: string;
	docType: string;
	totalPages: number;
	ocrPages: number;
	needsReview: boolean;
	ocrBackendUsed: string | null;
	rowCount: number;
}

export type StudyExtractOutcome =
	| {
			ok: true;
			csvFile: File;
			meta: StudyBridgeExtractMeta;
	  }
	| {
			ok: false;
			code: string;
			message: string;
	  };

export type StudyEnrichOutcome =
	| {
			ok: true;
			recordId: string;
			chunkCount: number;
			rowCount: number;
			visibility: "private_enrichment";
			citable: false;
			redactedThreatCount: number;
	  }
	| {
			ok: false;
			code: string;
			message: string;
	  };

export type StudyHealthOutcome =
	| {
			ok: true;
			service: string;
			ocrAvailable: boolean;
			recordCount: number;
			chunkCount: number;
	  }
	| {
			ok: false;
			code: string;
			message: string;
	  };

export function isPdfOrImageFile(file: Pick<File, "name" | "type">): boolean {
	if (PDF_OR_IMAGE_EXT_RE.test(file.name)) return true;
	return (
		file.type === "application/pdf" ||
		file.type === "image/png" ||
		file.type === "image/jpeg" ||
		file.type === "image/webp"
	);
}

function encodeBytesToBase64(bytes: Uint8Array): string {
	const CHUNK = 0x8000;
	let binary = "";
	for (let i = 0; i < bytes.length; i += CHUNK) {
		const slice = bytes.subarray(i, i + CHUNK);
		binary += String.fromCharCode(...slice);
	}
	return btoa(binary);
}

function sanitizeBridgeText(raw: string): {
	value: string;
	redacted: number;
} {
	const cleaned = sanitizeUntrustedString(raw);
	if (scanTextForPromptInjection(raw)) {
		return { value: REDACTED_MARKER, redacted: 1 };
	}
	return { value: cleaned, redacted: 0 };
}

export async function checkStudyAgentBridgeHealth(
	fetchImpl: typeof fetch = fetch,
): Promise<StudyHealthOutcome> {
	let res: Response;
	try {
		res = await fetchImpl("/api/bridge/study-agent/health", {
			method: "GET",
		});
	} catch (err) {
		return {
			ok: false,
			code: "STUDY_AGENT_OFFLINE",
			message:
				err instanceof Error ? err.message : "Study Agent bridge unreachable.",
		};
	}

	const body = (await res.json().catch(() => ({}))) as {
		ok?: boolean;
		code?: string;
		detail?: string;
		service?: string;
		ocr_available?: boolean;
		private_enrichment?: {
			record_count?: number;
			chunk_count?: number;
		};
	};

	if (!res.ok || !body.ok) {
		return {
			ok: false,
			code: body.code ?? `HTTP_${res.status}`,
			message:
				body.detail ??
				`Study Agent health check failed with status ${res.status}.`,
		};
	}

	return {
		ok: true,
		service: body.service ?? "study-agent",
		ocrAvailable: Boolean(body.ocr_available),
		recordCount: Number(body.private_enrichment?.record_count ?? 0),
		chunkCount: Number(body.private_enrichment?.chunk_count ?? 0),
	};
}

export async function extractDocumentViaStudyAgent(
	file: File,
	fetchImpl: typeof fetch = fetch,
	page?: number,
): Promise<StudyExtractOutcome> {
	if (file.size > MAX_BRIDGE_BINARY_BYTES) {
		return {
			ok: false,
			code: "BRIDGE_BODY_LIMIT",
			message: "File exceeds the 25 MiB PDF/OCR bridge limit.",
		};
	}

	const bytes = new Uint8Array(await file.arrayBuffer());
	const contentBase64 = encodeBytesToBase64(bytes);

	let res: Response;
	try {
		res = await fetchImpl("/api/bridge/study-agent/extract-document", {
			method: "POST",
			redirect: "error",
			signal: AbortSignal.timeout(70000),
			headers: {
				"Content-Type": "application/json",
				...(page ? { "X-DataFlow-Page": String(page) } : {}),
			},
			body: JSON.stringify({
				filename: file.name,
				content_base64: contentBase64,
				use_ocr: true,
			}),
		});
	} catch (err) {
		return {
			ok: false,
			code: "STUDY_AGENT_OFFLINE",
			message:
				err instanceof Error ? err.message : "Study Agent bridge unreachable.",
		};
	}

	const body = (await res.json().catch(() => ({}))) as {
		ok?: boolean;
		code?: string;
		detail?: string;
		filename?: string;
		doc_type?: string;
		total_pages?: number;
		ocr_pages?: number;
		needs_review?: boolean;
		ocr_backend_used?: string | null;
		row_count?: number;
		csv_text?: string;
	};

	if (!res.ok || !body.ok || typeof body.csv_text !== "string") {
		return {
			ok: false,
			code: body.code ?? `HTTP_${res.status}`,
			message:
				body.detail ??
				`Study Agent extraction failed with status ${res.status}.`,
		};
	}

	if (!body.csv_text.trim() || !body.row_count || body.row_count < 1) {
		return {
			ok: false,
			code: "EMPTY_EXTRACTION",
			message: "No extractable text or table rows found in document.",
		};
	}

	const stem = file.name.replace(/\.[^.]+$/, "") || "extracted_document";
	const csvFile = new File(
		[body.csv_text],
		`${stem}${page ? "_p" + page : ""}_ocr.csv`,
		{
			type: "text/csv;charset=utf-8",
		},
	);

	return {
		ok: true,
		csvFile,
		meta: {
			filename: body.filename ?? file.name,
			docType: body.doc_type ?? "pdf",
			totalPages: body.total_pages ?? 1,
			ocrPages: body.ocr_pages ?? 0,
			needsReview: Boolean(
				body.needs_review ||
					body.ocr_pages ||
					(body.total_pages ?? 0) > 30 ||
					body.row_count >= 1999,
			),
			ocrBackendUsed: body.ocr_backend_used ?? null,
			rowCount: body.row_count ?? 0,
		},
	};
}

export async function syncVerifiedKnowledgeToStudyAgent(
	input: {
		title: string;
		columns: string[];
		sampleRows: Record<string, string | number | null>[];
		summaryText: string;
		datasetFingerprint: string;
		rowCount: number;
	},
	fetchImpl: typeof fetch = fetch,
): Promise<StudyEnrichOutcome> {
	let redactedThreatCount = 0;

	const safeTitle = sanitizeBridgeText(input.title);
	redactedThreatCount += safeTitle.redacted;

	const safeSummary = sanitizeBridgeText(input.summaryText);
	redactedThreatCount += safeSummary.redacted;

	const safeColumns = input.columns.map((col) => {
		const res = sanitizeBridgeText(col);
		redactedThreatCount += res.redacted;
		return res.value;
	});

	const safeRows = input.sampleRows.slice(0, 150).map((row) => {
		const record: Record<string, string | number | null> = {};
		for (const [k, v] of Object.entries(row)) {
			const cleanKey = sanitizeBridgeText(k);
			redactedThreatCount += cleanKey.redacted;
			if (typeof v === "string") {
				const cleanVal = sanitizeBridgeText(v);
				redactedThreatCount += cleanVal.redacted;
				record[cleanKey.value] = cleanVal.value;
			} else {
				record[cleanKey.value] = v;
			}
		}
		return record;
	});

	let res: Response;
	try {
		res = await fetchImpl("/api/bridge/study-agent/private-enrichment", {
			method: "POST",
			redirect: "error",
			signal: AbortSignal.timeout(70000),
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				title: safeTitle.value,
				columns: safeColumns,
				sample_rows: safeRows,
				summary_text: safeSummary.value,
				dataset_fingerprint: sanitizeUntrustedString(input.datasetFingerprint),
				row_count: input.rowCount,
			}),
		});
	} catch (err) {
		return {
			ok: false,
			code: "STUDY_AGENT_OFFLINE",
			message:
				err instanceof Error ? err.message : "Study Agent bridge unreachable.",
		};
	}

	const body = (await res.json().catch(() => ({}))) as {
		ok?: boolean;
		code?: string;
		detail?: string;
		record_id?: string;
		visibility?: string;
		citable?: boolean;
		chunk_count?: number;
		row_count?: number;
	};

	if (
		!res.ok ||
		!body.ok ||
		!body.record_id ||
		body.visibility !== "private_enrichment" ||
		body.citable !== false ||
		body.row_count !== input.rowCount ||
		!body.chunk_count
	) {
		return {
			ok: false,
			code: body.code ?? `HTTP_${res.status}`,
			message:
				body.detail ??
				`Study Agent enrichment failed with status ${res.status}.`,
		};
	}

	return {
		ok: true,
		recordId: body.record_id,
		chunkCount: body.chunk_count ?? 0,
		rowCount: body.row_count ?? input.rowCount,
		visibility: "private_enrichment",
		citable: false,
		redactedThreatCount,
	};
}
