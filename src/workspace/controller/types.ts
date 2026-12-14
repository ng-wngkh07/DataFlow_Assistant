import type {
	ExportChartSpecLocal,
	Fault,
	OutlierSummary,
	PlanStep,
	PreviewRowSample,
	PrivacySafeDashboardPayload,
	PrivacySafePlanPayload,
	RichIntentParseResult,
	UniversalFileFormat,
} from "../../domain/index.ts";
import type { DashboardChartSeries } from "../../views/dashboard/series.ts";

export type StageId = "import" | "plan" | "results" | "export";

export type AdvisorTabId = "suggestions" | "actions" | "recipes" | "outliers";

export type ExportFormatId = "csv" | "xlsx" | "json" | "html" | "parquet";

export interface NeedsInputPromptState {
	file: File;
	format: UniversalFileFormat;
	fault: Fault;
	sheetCandidates?: string[];
	tableCandidates?: string[];
	headerCandidates?: number[];
	nestedArrayOption?: boolean;
}

export interface PendingAiConsentState {
	kind: "plan" | "outliers" | "export_dashboard";
	endpoint: "/api/plan" | "/api/suggest" | "/api/dashboard";
	goal: string;
	includeCategoryColumns: boolean;
	previewPayload:
		| PrivacySafePlanPayload
		| PrivacySafeDashboardPayload
		| Record<string, unknown>;
	aliasToColumnId: Record<string, string>;
	payloadDigest: string;
	byteLength: number;
	multiValueGenreColumnIds?: string[];
	fallbackSpecs?: ExportChartSpecLocal[];
	runId?: string;
	planDigest?: string;
	policyDigest?: string;
	fence: {
		generation: number;
		epoch: number;
		draftSeq: number;
		revision?: string;
	};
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
	status: "pending" | "success" | "empty" | "fallback" | "error";
	origin: "primary" | "fallback" | "local_fallback";
	proposalId: string;
	suggestions: AiGatewaySuggestionItem[];
	clarifications: string[];
	errorCode?: string;
	noteVi: string;
	noteEn: string;
}

export interface ExportDashboardChartView {
	spec: ExportChartSpecLocal;
	series: DashboardChartSeries | null;
}

export interface ExportDashboardState {
	status: "idle" | "pending" | "ready" | "empty" | "fallback" | "error";
	origin: "primary" | "fallback" | "local_fallback" | "manual";
	proposalId?: string;
	errorCode?: string;
	runId: string;
	planDigest: string;
	policyDigest: string;
	multiValueGenreColumnIds: string[];
	charts: ExportDashboardChartView[];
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
	format: ExportFormatId | "rejected_csv" | "sql";
	fileName: string;
	writtenDataRows: number;
	byteLength: number;
	timestampIso: string;
}

export type IntentFeedbackState = RichIntentParseResult;

export interface StudySyncState {
	status: "idle" | "pending" | "success" | "error";
	recordId?: string;
	chunkCount?: number;
	redactedThreatCount?: number;
	messageVi?: string;
	messageEn?: string;
}

export interface StudyBridgeHealthState {
	status: "idle" | "checking" | "connected" | "offline";
	recordCount?: number;
	chunkCount?: number;
	service?: string;
	messageVi?: string;
	messageEn?: string;
}
