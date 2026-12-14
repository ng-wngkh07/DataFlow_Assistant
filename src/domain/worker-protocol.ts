import { z } from "zod";
import {
	type CanonicalRow,
	CellTagSchema,
	type FormulaCellMetadata,
	SourceLocatorSchema,
} from "./canonical.ts";
import { DiagnosticRecordSchema, FaultSchema } from "./diagnostics.ts";
import { ColumnRoleSchema, PlanSchema, PolicySnapshotSchema } from "./plan.ts";

/**
 * Experimental resource budgets per docs/product/requirements.md (Mục 3) and error-handling.md.
 */
export const BUDGET_LIMITS = {
	maxCsvBytes: 200 * 1024 * 1024, // 200 MiB (DuckDB-WASM columnar streaming)
	maxJsonBytes: 100 * 1024 * 1024, // 100 MiB
	maxCsvJsonBytes: 200 * 1024 * 1024, // 200 MiB upper envelope
	maxXlsxCompressedBytes: 25 * 1024 * 1024, // 25 MiB
	maxXlsxDecompressedBytes: 150 * 1024 * 1024, // 150 MiB actual decompressed
	maxXlsxEntries: 2_000,
	maxRows: 2_000_000,
	maxColumns: 200,
	maxLogicalCells: 20_000_000,
	maxCellBytes: 16 * 1024, // 16 KiB
	maxJsonDepth: 8,
	maxPreviewRows: 1_000,
	maxPlanSteps: 32,
	maxPredicateDepth: 16,
	maxPredicateNodes: 128,
	maxPredicateMembership: 256,
	maxFormulaAstDepth: 16,
	maxFormulaAstNodes: 128,
	maxFormulaRangeCells: 1_000,
	approvalTtlMs: 15 * 60 * 1_000, // 15 minutes
	cancelTimeoutMs: 2_000, // 2 seconds
	columnarThresholdBytes: 5 * 1024 * 1024, // >= 5 MiB routes CSV directly to DuckDB-WASM columnar mode
	columnarThresholdRows: 25_000,
} as const;

export const WorkspaceKeySchema = z
	.object({
		generation: z.number().int().nonnegative(),
		epoch: z.number().int().nonnegative(),
		revision: z.string().min(1).max(128).optional(),
	})
	.strict();

export type WorkspaceKey = z.infer<typeof WorkspaceKeySchema>;

export const FinalStatusSchema = z.enum([
	"OK",
	"NEEDS_INPUT",
	"ERROR",
	"CANCELLED",
]);
export type FinalStatus = z.infer<typeof FinalStatusSchema>;

export const WorkerCommandOpSchema = z.enum([
	"IMPORT",
	"PROFILE",
	"INVALIDATE_DRAFT",
	"PREVIEW",
	"APPROVE",
	"RUN",
	"VIEW",
	"EXPORT",
	"CANCEL",
	"RESET",
]);

export type WorkerCommandOp = z.infer<typeof WorkerCommandOpSchema>;

export const ColumnDescriptorSchema = z
	.object({
		columnId: z.string().min(1).max(64),
		ordinal: z.number().int().nonnegative(),
		sourceLabel: z.string().max(256),
		displayLabel: z.string().min(1).max(256),
		inferredType: CellTagSchema,
		inferredRole: ColumnRoleSchema,
		hasLeadingZeroEvidence: z.boolean().default(false),
		derivedFromStepId: z.string().max(64).optional(),
	})
	.strict();

export type ColumnDescriptor = z.infer<typeof ColumnDescriptorSchema>;

export const UniversalFileFormatSchema = z.enum([
	"csv",
	"tsv",
	"xlsx",
	"json",
	"ndjson",
	"parquet",
	"xml",
	"html",
	"markdown",
	"yaml",
	"text",
]);

export type UniversalFileFormat = z.infer<typeof UniversalFileFormatSchema>;

export const UNIVERSAL_FILE_ACCEPT =
	".csv,.tsv,.tab,.psv,.dsv,.xlsx,.xlsm,.ods,.xlsb,.xls,.json,.jsonl,.ndjson,.parquet,.xml,.html,.htm,.md,.markdown,.yaml,.yml,.txt,.log";

export function detectUniversalFormat(
	filename: string,
	mimeType?: string,
): UniversalFileFormat {
	const name = filename.toLowerCase().trim();
	if (
		name.endsWith(".xlsx") ||
		name.endsWith(".xlsm") ||
		name.endsWith(".ods") ||
		name.endsWith(".xlsb") ||
		name.endsWith(".xls")
	) {
		return "xlsx";
	}
	if (name.endsWith(".parquet")) return "parquet";
	if (name.endsWith(".tsv") || name.endsWith(".tab")) return "tsv";
	if (name.endsWith(".csv") || name.endsWith(".psv") || name.endsWith(".dsv")) {
		return "csv";
	}
	if (name.endsWith(".ndjson") || name.endsWith(".jsonl")) return "ndjson";
	if (name.endsWith(".json")) return "json";
	if (name.endsWith(".xml")) return "xml";
	if (name.endsWith(".html") || name.endsWith(".htm")) return "html";
	if (name.endsWith(".md") || name.endsWith(".markdown")) return "markdown";
	if (name.endsWith(".yaml") || name.endsWith(".yml")) return "yaml";
	if (name.endsWith(".txt") || name.endsWith(".log") || name.endsWith(".ini")) {
		return "text";
	}
	const mime = (mimeType ?? "").toLowerCase();
	if (mime.includes("spreadsheetml") || mime.includes("ms-excel"))
		return "xlsx";
	if (mime.includes("tab-separated")) return "tsv";
	if (mime.includes("csv")) return "csv";
	if (mime.includes("ndjson")) return "ndjson";
	if (mime.includes("json")) return "json";
	if (mime.includes("xml")) return "xml";
	if (mime.includes("html")) return "html";
	if (mime.includes("yaml")) return "yaml";
	if (mime.includes("markdown")) return "markdown";
	return "text";
}

export const SnapshotDescriptorSchema = z
	.object({
		workspaceKey: WorkspaceKeySchema,
		format: UniversalFileFormatSchema,
		parserSettingsDigest: z.string().min(1).max(128),
		fileByteLength: z.number().int().nonnegative(),
		columns: z.array(ColumnDescriptorSchema),
		rowCount: z.number().int().nonnegative(),
		sheetName: z.string().max(128).optional(),
		availableSheets: z.array(z.string().max(128)).optional(),
		mergedRanges: z.array(z.string().max(64)).optional(),
		dateSystem: z.enum(["1900", "1904"]).optional(),
		inferredContext: z
			.enum(["sales", "crm", "marketing", "finance", "inventory", "generic"])
			.default("generic"),
	})
	.strict();

export type SnapshotDescriptor = z.infer<typeof SnapshotDescriptorSchema>;

export interface SnapshotTable {
	descriptor: SnapshotDescriptor;
	rows: CanonicalRow[];
	formulas: FormulaCellMetadata[];
	importDiagnostics: z.infer<typeof DiagnosticRecordSchema>[];
}

export const HealthComponentSchema = z
	.object({
		numerator: z.number().int().nonnegative(),
		denominator: z.number().int().nonnegative(),
		ratio: z.number().min(0).max(1).nullable(),
		weight: z.number().nonnegative(),
		available: z.boolean(),
	})
	.strict();

export type HealthComponent = z.infer<typeof HealthComponentSchema>;

export const HealthScoreSummarySchema = z
	.object({
		policyDigest: z.string().min(1).max(128),
		scope: z.enum(["raw_full", "retained_before", "retained_after"]),
		rowCount: z.number().int().nonnegative(),
		removedRatio: z.number().min(0).max(1).default(0),
		score: z.number().min(0).max(100).nullable(),
		completeness: HealthComponentSchema,
		uniqueness: HealthComponentSchema,
		validity: HealthComponentSchema,
		consistency: HealthComponentSchema,
	})
	.strict();

export type HealthScoreSummary = z.infer<typeof HealthScoreSummarySchema>;

export const ColumnProfileStatsSchema = z
	.object({
		columnId: z.string().min(1).max(64),
		sourceLabel: z.string().max(256),
		displayLabel: z.string().min(1).max(256),
		inferredType: CellTagSchema,
		inferredRole: ColumnRoleSchema,
		totalRows: z.number().int().nonnegative(),
		missingCount: z.number().int().nonnegative(),
		distinctCount: z.number().int().nonnegative(),
		invalidCount: z.number().int().nonnegative(),
		leadingZeroCount: z.number().int().nonnegative(),
		minValue: z.string().max(128).nullable(),
		maxValue: z.string().max(128).nullable(),
		sampleValues: z.array(z.string().max(128)).max(8),
	})
	.strict();

export type ColumnProfileStats = z.infer<typeof ColumnProfileStatsSchema>;

export const FormulaAuditSummarySchema = z
	.object({
		sheetId: z.string().min(1).max(128),
		address: z.string().min(1).max(32),
		formula: z.string().max(512),
		cacheStatus: z.enum(["present", "missing_fx01", "error_fx02"]),
		evalStatus: z.enum([
			"match",
			"mismatch_fx07",
			"syntax_error_fx03",
			"unsupported_fx04",
			"cycle_fx05",
			"eval_error_fx06",
			"missing_policy_fx09",
		]),
		stale: z.boolean(),
		cachedValue: z.union([z.number(), z.string(), z.null()]),
		expectedValue: z.number().nullable(),
		expectedAfterClean: z.number().nullable(),
	})
	.strict();

export type FormulaAuditSummary = z.infer<typeof FormulaAuditSummarySchema>;

export const ProfileReportSchema = z
	.object({
		workspaceKey: WorkspaceKeySchema,
		policyDigest: z.string().min(1).max(128),
		engineMode: z
			.enum(["canonical_memory", "duckdb_columnar"])
			.default("canonical_memory"),
		health: HealthScoreSummarySchema,
		diagnostics: z.array(DiagnosticRecordSchema),
		columnProfiles: z.array(ColumnProfileStatsSchema).default([]),
		formulaAudits: z.array(FormulaAuditSummarySchema).default([]),
		checkedCount: z.number().int().nonnegative(),
		uncheckedCount: z.number().int().nonnegative(),
		excludedCount: z.number().int().nonnegative(),
	})
	.strict();

export type ProfileReport = z.infer<typeof ProfileReportSchema>;

export const StepEffectSummarySchema = z
	.object({
		stepId: z.string().min(1).max(64),
		op: z.string().min(1).max(64),
		inputRowCount: z.number().int().nonnegative(),
		outputRowCount: z.number().int().nonnegative(),
		removedRowCount: z.number().int().nonnegative(),
		modifiedCellCount: z.number().int().nonnegative(),
		flaggedCellCount: z.number().int().nonnegative(),
		unknownCount: z.number().int().nonnegative().default(0),
		writtenColumns: z.array(z.string().max(64)),
		warnings: z.array(DiagnosticRecordSchema).default([]),
	})
	.strict();

export type StepEffectSummary = z.infer<typeof StepEffectSummarySchema>;

export const CellDiffSchema = z
	.object({
		before: z.string(),
		after: z.string(),
		kind: z.enum(["modified", "flagged", "created"]),
	})
	.strict();

export type CellDiff = z.infer<typeof CellDiffSchema>;

export const PreviewRowSampleSchema = z
	.object({
		rid: z.number().int().positive(),
		locator: SourceLocatorSchema,
		values: z.record(z.string(), z.string()),
		tags: z.record(z.string(), CellTagSchema),
		diffs: z.record(z.string(), CellDiffSchema).default({}),
	})
	.strict();

export type PreviewRowSample = z.infer<typeof PreviewRowSampleSchema>;

export const PreviewReportSchema = z
	.object({
		previewId: z.string().min(1).max(64),
		workspaceKey: WorkspaceKeySchema,
		draftSeq: z.number().int().nonnegative(),
		planDigest: z.string().min(1).max(128),
		policyDigest: z.string().min(1).max(128),
		exact: z.boolean(),
		inputRowCount: z.number().int().nonnegative(),
		outputRowCount: z.number().int().nonnegative(),
		columns: z.array(ColumnDescriptorSchema),
		stepEffects: z.array(StepEffectSummarySchema),
		sampleRows: z
			.array(PreviewRowSampleSchema)
			.max(BUDGET_LIMITS.maxPreviewRows),
		removedSampleRids: z
			.array(z.number().int().positive())
			.max(500)
			.default([]),
		requiredDecisions: z.array(z.string().max(256)),
		requiresEmptyConfirm: z.boolean(),
	})
	.strict();

export type PreviewReport = z.infer<typeof PreviewReportSchema>;

export const ApprovalGrantSchema = z
	.object({
		approvalId: z.string().min(1).max(64),
		workspaceKey: WorkspaceKeySchema,
		draftSeq: z.number().int().nonnegative(),
		previewId: z.string().min(1).max(64),
		planDigest: z.string().min(1).max(128),
		policyDigest: z.string().min(1).max(128),
		confirmEmpty: z.boolean(),
		issuedAtMs: z.number().int().nonnegative(),
		expiresAtMs: z.number().int().nonnegative(),
		consumed: z.boolean(),
	})
	.strict();

export type ApprovalGrant = z.infer<typeof ApprovalGrantSchema>;

export const VerifiedRunManifestSchema = z
	.object({
		runId: z.string().min(1).max(64),
		workspaceKey: WorkspaceKeySchema,
		draftSeq: z.number().int().nonnegative(),
		planDigest: z.string().min(1).max(128),
		policyDigest: z.string().min(1).max(128),
		columns: z.array(ColumnDescriptorSchema),
		inputRowCount: z.number().int().nonnegative(),
		verifiedRowCount: z.number().int().nonnegative(),
		orderBy: z.literal("rid"),
		stepEffects: z.array(StepEffectSummarySchema),
		healthRaw: HealthScoreSummarySchema,
		healthBeforeRetained: HealthScoreSummarySchema,
		healthAfterRetained: HealthScoreSummarySchema,
		remainingDiagnostics: z.array(DiagnosticRecordSchema),
		aggregateViewIds: z.array(z.string().max(64)),
		availableFormats: z.array(
			z.enum(["csv", "xlsx", "json", "html", "parquet"]),
		),
		verifiedAtIso: z.string().min(1).max(64),
	})
	.strict();

export type VerifiedRunManifest = z.infer<typeof VerifiedRunManifestSchema>;

export const RequestEnvelopeSchema = z
	.object({
		v: z.literal(1),
		requestId: z.string().min(1).max(64),
		generation: z.number().int().nonnegative(),
		epoch: z.number().int().nonnegative(),
		revision: z.string().min(1).max(128).optional(),
		op: WorkerCommandOpSchema,
		payload: z.record(z.string(), z.unknown()),
	})
	.strict();

export type RequestEnvelope = z.infer<typeof RequestEnvelopeSchema>;

export const ProgressEnvelopeSchema = z
	.object({
		v: z.literal(1),
		requestId: z.string().min(1).max(64),
		jobId: z.string().min(1).max(64),
		generation: z.number().int().nonnegative(),
		epoch: z.number().int().nonnegative(),
		revision: z.string().min(1).max(128).optional(),
		phase: z.string().min(1).max(64),
		completed: z.number().nonnegative(),
		total: z.number().nonnegative().optional(),
	})
	.strict();

export type ProgressEnvelope = z.infer<typeof ProgressEnvelopeSchema>;

export const FinalEnvelopeSchema = z
	.object({
		v: z.literal(1),
		requestId: z.string().min(1).max(64),
		jobId: z.string().min(1).max(64).optional(),
		generation: z.number().int().nonnegative(),
		epoch: z.number().int().nonnegative(),
		revision: z.string().min(1).max(128).optional(),
		status: FinalStatusSchema,
		data: z.unknown().optional(),
		error: FaultSchema.optional(),
	})
	.strict();

export type FinalEnvelope = z.infer<typeof FinalEnvelopeSchema>;

export const PreviewRequestPayloadSchema = z
	.object({
		draftSeq: z.number().int().nonnegative(),
		plan: PlanSchema,
		policy: PolicySnapshotSchema,
	})
	.strict();

export const ApproveRequestPayloadSchema = z
	.object({
		draftSeq: z.number().int().nonnegative(),
		previewId: z.string().min(1).max(64),
		planDigest: z.string().min(1).max(128),
		policyDigest: z.string().min(1).max(128),
		confirmEmpty: z.boolean().default(false),
	})
	.strict();

export const RunRequestPayloadSchema = z
	.object({
		draftSeq: z.number().int().nonnegative(),
		approvalId: z.string().min(1).max(64),
		planDigest: z.string().min(1).max(128),
		policyDigest: z.string().min(1).max(128),
	})
	.strict();
