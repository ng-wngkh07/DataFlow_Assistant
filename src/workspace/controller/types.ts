import type {
	Fault,
	OutlierSummary,
	PlanStep,
	PreviewRowSample,
	PrivacySafePlanPayload,
	RichIntentParseResult,
} from "../../domain/index.ts";

export type StageId = "import" | "plan" | "results" | "export";

export type AdvisorTabId = "suggestions" | "actions" | "recipes" | "outliers";

export type ExportFormatId = "csv" | "xlsx" | "json" | "html";

export interface NeedsInputPromptState {
	file: File;
	format: "csv" | "xlsx" | "json";
	fault: Fault;
	sheetCandidates?: string[];
	tableCandidates?: string[];
	headerCandidates?: number[];
}

export interface PendingAiConsentState {
	kind: "plan" | "outliers";
	goal: string;
	includeCategoryColumns: boolean;
	previewPayload: PrivacySafePlanPayload | Record<string, unknown>;
}

interface AiGatewaySuggestionItem {
	op: string;
	columnAlias: string;
	columnId?: string;
	columnLabel?: string;
	reasonCode: string;
	step?: PlanStep;
}

export interface AiGatewayResultState {
	origin: "primary" | "fallback" | "local_fallback";
	proposalId: string;
	suggestions: AiGatewaySuggestionItem[];
	clarifications: string[];
	noteVi: string;
	noteEn: string;
}

export interface PagedGridState {
	total: number;
	rows: PreviewRowSample[];
	loading: boolean;
}

interface OutlierSummaryEntry {
	summary: OutlierSummary;
	sortedFinite: number[];
	unknownCount: number;
}

export interface OutlierSummaryCache {
	byColumn: Record<string, OutlierSummaryEntry>;
	loadingColumnId: string | null;
}

export interface ExportArtifactDownload {
	format: ExportFormatId | "rejected_csv";
	fileName: string;
	writtenDataRows: number;
	byteLength: number;
	timestampIso: string;
}

export type IntentFeedbackState = RichIntentParseResult;
