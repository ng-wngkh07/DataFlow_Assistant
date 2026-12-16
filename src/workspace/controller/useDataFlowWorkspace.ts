import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BoundRule } from "../../domain/bound-rules.ts";
import {
	type ApprovalGrant,
	BUDGET_LIMITS,
	buildLocalFallbackDashboardSpecs,
	type ColumnDescriptor,
	createDefaultPolicy,
	createFault,
	type DiagnosticRecord,
	detectUniversalFormat,
	type Fault,
	inferAiGoalsFromIntentAndDiagnostics,
	inferDateFormatFromSamples,
	looksLikeDictArrayColumn,
	type OutlierMethod,
	type Plan,
	type PlanStep,
	type PolicySnapshot,
	type PreviewReport,
	type PreviewRowSample,
	type ProfileReport,
	parseExtractedGenresCell,
	parseNaturalIntentRich,
	type SnapshotDescriptor,
	type VerifiedRunManifest,
} from "../../domain/index.ts";
import type { NodeBundleReport } from "../../planner/planner.ts";
import {
	createRecipeStore,
	extractRecipeFromPlan,
	parseRecipeFile,
	type Recipe,
	rebindRecipeToColumns,
	serializeRecipeFile,
} from "../../storage/recipes.ts";
import {
	buildDashboardSeries,
	type ChartFamily,
	COLUMNAR_CHART_ROW_LIMIT,
	type DashboardChartSeries,
	type ViewFilterSpec,
} from "../../views/dashboard/series.ts";
import { exportVerifiedSql } from "../../views/export-sql.ts";
import { DataFlowWorkerClient } from "../../worker/client.ts";
import { formatFaultMessage, type Locale, type ThemeMode } from "../i18n.ts";
import { buildOfflineSampleFile, type OfflineSampleId } from "../samples.ts";
import {
	executeConsentedAiPlanRequest,
	executeConsentedDashboardRequest,
	isConsentFenceValid,
	type LiveWorkspaceFence,
} from "./ai-consent-flow.ts";
import {
	checkStudyAgentBridgeHealth,
	extractDocumentViaStudyAgent,
	isPdfOrImageFile,
	syncVerifiedKnowledgeToStudyAgent,
} from "./study-agent-bridge.ts";
import type {
	AdvisorTabId,
	AiGatewayResultState,
	ExportArtifactDownload,
	ExportDashboardState,
	ExportFormatId,
	IntentFeedbackState,
	NeedsInputPromptState,
	OutlierSummaryCache,
	PagedGridState,
	PendingAiConsentState,
	StageId,
	StudyBridgeHealthState,
	StudySyncState,
} from "./types.ts";

const THEME_STORAGE_KEY = "kndataflow_theme_v2";
const LOCALE_STORAGE_KEY = "kndataflow_locale_v2";
const REDUCED_MOTION_STORAGE_KEY = "kndataflow_reduced_motion_v2";
const ONBOARDING_SEEN_KEY = "kndataflow_onboarding_seen_v1";

interface DashboardQuerySpec {
	runId: string;
	family: ChartFamily;
	xColumnId: string;
	yColumnId?: string;
	seriesColumnId?: string;
	aggregation?: "sum" | "mean" | "count";
	genreAttribution?: "none" | "equal_split" | "primary";
	genreDelimiter?: string;
	topN?: number;
	viewFilter?: ViewFilterSpec;
}

export async function queryDashboardSeries(
	client: DataFlowWorkerClient,
	spec: DashboardQuerySpec,
): Promise<DashboardChartSeries | null> {
	const firstRes = await client.send("VIEW", {
		...spec,
		offset: 0,
		limit: COLUMNAR_CHART_ROW_LIMIT,
	});
	const firstData = firstRes.data as
		| {
				series?: DashboardChartSeries;
				family?: string;
				rows?: Parameters<typeof buildDashboardSeries>[0];
				total?: number;
		  }
		| undefined;
	if (!firstData) return null;
	if (firstData.series && typeof firstData.series === "object") {
		return firstData.series;
	}
	if (typeof firstData.family === "string") {
		return firstData as unknown as DashboardChartSeries;
	}
	if (Array.isArray(firstData.rows)) {
		const collected = [...firstData.rows];
		const target = Math.min(
			firstData.total ?? collected.length,
			COLUMNAR_CHART_ROW_LIMIT,
		);
		while (collected.length < target && firstData.rows.length > 0) {
			const pageRes = await client.send("VIEW", {
				runId: spec.runId,
				offset: collected.length,
				limit: Math.min(1000, target - collected.length),
			});
			const pageData = pageRes.data as
				| { rows?: Parameters<typeof buildDashboardSeries>[0] }
				| undefined;
			if (!pageData?.rows || pageData.rows.length === 0) break;
			collected.push(...pageData.rows);
		}
		return buildDashboardSeries(collected, {
			family: spec.family,
			xColumnId: spec.xColumnId,
			yColumnId: spec.yColumnId,
			seriesColumnId: spec.seriesColumnId,
			aggregation: spec.aggregation,
			genreAttribution: spec.genreAttribution,
			genreDelimiter: spec.genreDelimiter,
			topN: spec.topN,
			viewFilter: spec.viewFilter,
		});
	}
	return null;
}

function detectFileFormat(file: File) {
	return detectUniversalFormat(file.name, file.type);
}

function triggerBrowserDownload(
	bytes: Uint8Array,
	fileName: string,
	mime: string,
) {
	const copyNeeded =
		bytes.byteOffset !== 0 ||
		bytes.byteLength !== bytes.buffer.byteLength ||
		!(bytes.buffer instanceof ArrayBuffer);
	let blobSource: ArrayBuffer;
	if (copyNeeded) {
		const copy = new Uint8Array(bytes.byteLength);
		copy.set(bytes);
		blobSource = copy.buffer;
	} else {
		blobSource = bytes.buffer as ArrayBuffer;
	}
	const blob = new Blob([blobSource], { type: mime });
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = fileName;
	document.body.appendChild(anchor);
	anchor.click();
	anchor.remove();
	window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function stripExt(fileName: string): string {
	return fileName.replace(/\.(csv|xlsx|xls|json)$/i, "") || "dataset";
}

export function useDataFlowWorkspace() {
	const clientRef = useRef<DataFlowWorkerClient | null>(null);
	if (!clientRef.current) {
		clientRef.current = new DataFlowWorkerClient();
	}
	const recipeStoreRef = useRef(createRecipeStore());
	const draftSeqRef = useRef(1);

	const [locale, setLocaleState] = useState<Locale>(() => {
		try {
			return localStorage.getItem(LOCALE_STORAGE_KEY) === "en" ? "en" : "vi";
		} catch {
			return "vi";
		}
	});
	const [theme, setThemeState] = useState<ThemeMode>(() => {
		try {
			const saved = localStorage.getItem(THEME_STORAGE_KEY);
			if (saved === "daylight" || saved === "exorcist") return saved;
		} catch {
			// Ignore storage denial
		}
		return "daylight";
	});
	const [reducedMotion, setReducedMotionState] = useState<boolean>(() => {
		try {
			if (localStorage.getItem(REDUCED_MOTION_STORAGE_KEY) === "true") {
				return true;
			}
		} catch {
			// Ignore
		}
		if (
			typeof window !== "undefined" &&
			window.matchMedia("(prefers-reduced-motion: reduce)").matches
		) {
			return true;
		}
		return false;
	});

	const [onboardingOpen, setOnboardingOpen] = useState<boolean>(() => {
		try {
			return localStorage.getItem(ONBOARDING_SEEN_KEY) !== "true";
		} catch {
			return true;
		}
	});
	const [showGuideStrip, setShowGuideStrip] = useState<boolean>(true);

	const [stage, setStageState] = useState<StageId>("import");
	const [exportEntranceFromResults, setExportEntranceFromResults] =
		useState(false);
	const [advisorTab, setAdvisorTab] = useState<AdvisorTabId>("suggestions");

	const setStage = useCallback((next: StageId) => {
		setStageState((prev) => {
			setExportEntranceFromResults(prev === "results" && next === "export");
			return next;
		});
	}, []);

	// Core Worker Snapshot / Policy / Plan / Reports
	const [descriptor, setDescriptor] = useState<SnapshotDescriptor | null>(null);
	const [engineMode, setEngineMode] = useState<
		"canonical_memory" | "duckdb_columnar"
	>("canonical_memory");
	const [importDiagnostics, setImportDiagnostics] = useState<
		DiagnosticRecord[]
	>([]);
	const [activeFileName, setActiveFileName] = useState<string>("");
	const [policy, setPolicy] = useState<PolicySnapshot>(() =>
		createDefaultPolicy({ timezone: "UTC" }),
	);
	const [plan, setPlan] = useState<Plan>({ schemaVersion: 1, steps: [] });
	const planStepsRef = useRef<PlanStep[]>([]);
	const pastStepsRef = useRef<PlanStep[][]>([]);
	const futureStepsRef = useRef<PlanStep[][]>([]);
	const [canUndo, setCanUndo] = useState(false);
	const [canRedo, setCanRedo] = useState(false);
	const [profileReport, setProfileReport] = useState<ProfileReport | null>(
		null,
	);
	const [previewReport, setPreviewReport] = useState<PreviewReport | null>(
		null,
	);
	const [approvalGrant, setApprovalGrant] = useState<ApprovalGrant | null>(
		null,
	);
	const [manifest, setManifest] = useState<VerifiedRunManifest | null>(null);
	const [selectedOutlierMethod, setSelectedOutlierMethod] =
		useState<OutlierMethod>("KEEP");

	// Grids
	const [rawGrid, setRawGrid] = useState<PagedGridState>({
		total: 0,
		rows: [],
		loading: false,
	});
	const [verifiedGrid, setVerifiedGrid] = useState<PagedGridState>({
		total: 0,
		rows: [],
		loading: false,
	});

	// Selection / NDV Inspector
	const [selectedNodeId, setSelectedNodeId] = useState<string>("source_raw");
	const [ndvBundle, setNdvBundle] = useState<NodeBundleReport | null>(null);
	const [ndvOpen, setNdvOpen] = useState<boolean>(false);
	const [detailsModalOpen, setDetailsModalOpen] = useState<boolean>(false);
	const [needsInput, setNeedsInput] = useState<NeedsInputPromptState | null>(
		null,
	);

	// Advisor / Prompt / Outliers / Recipes / AI Gateway
	const [promptText, setPromptText] = useState<string>("");
	const [intentResult, setIntentResult] = useState<IntentFeedbackState | null>(
		null,
	);
	const [optInAiCategorySample, setOptInAiCategorySample] =
		useState<boolean>(false);
	const [pendingAiConsent, setPendingAiConsent] =
		useState<PendingAiConsentState | null>(null);
	const [aiResult, setAiResult] = useState<AiGatewayResultState | null>(null);
	const [exportDashboard, setExportDashboard] =
		useState<ExportDashboardState | null>(null);
	const aiPlanAbortRef = useRef<AbortController | null>(null);
	const aiPlanSeqRef = useRef(0);
	const aiDashAbortRef = useRef<AbortController | null>(null);
	const aiDashSeqRef = useRef(0);
	const descriptorRef = useRef<SnapshotDescriptor | null>(null);
	const manifestRef = useRef<VerifiedRunManifest | null>(null);
	descriptorRef.current = descriptor;
	manifestRef.current = manifest;
	const [outliers, setOutliers] = useState<OutlierSummaryCache>({
		byColumn: {},
		loadingColumnId: null,
	});
	const [recipes, setRecipes] = useState<Recipe[]>([]);
	const [studySyncState, setStudySyncState] = useState<StudySyncState>({
		status: "idle",
	});
	const [studyBridgeHealth, setStudyBridgeHealth] =
		useState<StudyBridgeHealthState>({
			status: "idle",
		});
	const [recipeWarning, setRecipeWarning] = useState<Fault | null>(null);
	const [recipeDriftWarning, setRecipeDriftWarning] = useState<{
		recipeName: string;
		ambiguousCount: number;
		missingSlots: string[];
	} | null>(null);
	const [referenceTableMeta, setReferenceTableMeta] = useState<{
		name: string;
		format: string;
		rowCount: number;
		columns: ColumnDescriptor[];
		threatsDetected: number;
	} | null>(null);
	const [batchRunning, setBatchRunning] = useState(false);
	const [batchResults, setBatchResults] = useState<
		Array<{
			id: string;
			filename: string;
			format: string;
			status: "ok" | "error";
			inputRows: number;
			outputRows: number;
			healthAfter: number | null;
			threatsDetected: number;
			cleanCsvBytes?: Uint8Array;
			error?: string;
		}>
	>([]);

	// Analytics Dashboard
	const [activeChartSeries, setActiveChartSeries] = useState<{
		bar: DashboardChartSeries | null;
		line: DashboardChartSeries | null;
		donut: DashboardChartSeries | null;
		histogram: DashboardChartSeries | null;
		scatter: DashboardChartSeries | null;
	}>({
		bar: null,
		line: null,
		donut: null,
		histogram: null,
		scatter: null,
	});
	const [lastExports, setLastExports] = useState<ExportArtifactDownload[]>([]);
	const [latestExportBytes, setLatestExportBytes] = useState<{
		name: string;
		source: string;
		bytes: Uint8Array;
	} | null>(null);

	// Async Busy / Banner Messages
	const [busyLabel, setBusyLabel] = useState<string | null>(null);
	const [statusBanner, setStatusBanner] = useState<{
		kind: "info" | "success" | "warning" | "error";
		text: string;
	} | null>(null);

	useEffect(() => {
		document.documentElement.dataset.theme = theme;
		const meta = document.querySelector('meta[name="color-scheme"]');
		if (meta instanceof HTMLMetaElement) {
			meta.content = theme === "exorcist" ? "dark" : "light";
		}
		try {
			localStorage.setItem(THEME_STORAGE_KEY, theme);
		} catch {
			// Ignore
		}
	}, [theme]);

	useEffect(() => {
		document.documentElement.lang = locale;
		try {
			localStorage.setItem(LOCALE_STORAGE_KEY, locale);
		} catch {
			// Ignore
		}
	}, [locale]);

	useEffect(() => {
		document.documentElement.dataset.reducedMotion = reducedMotion
			? "true"
			: "false";
		try {
			localStorage.setItem(
				REDUCED_MOTION_STORAGE_KEY,
				reducedMotion ? "true" : "false",
			);
		} catch {
			// Ignore
		}
	}, [reducedMotion]);

	const getLiveWorkspaceFence = useCallback((): LiveWorkspaceFence => {
		const clientState = clientRef.current?.getState();
		return {
			generation: clientState?.generation ?? 0,
			epoch: clientState?.epoch ?? 0,
			draftSeq: draftSeqRef.current,
			revision: clientState?.revision,
			hasDescriptor: descriptorRef.current !== null,
			manifestRunId: manifestRef.current?.runId,
			manifestPlanDigest: manifestRef.current?.planDigest,
			manifestPolicyDigest: manifestRef.current?.policyDigest,
		};
	}, []);

	const abortPendingAiRequests = useCallback((clearAll = false) => {
		aiPlanSeqRef.current += 1;
		aiPlanAbortRef.current?.abort();
		aiPlanAbortRef.current = null;
		setAiResult((prev) => (prev?.status === "pending" ? null : prev));
		aiDashSeqRef.current += 1;
		aiDashAbortRef.current?.abort();
		aiDashAbortRef.current = null;
		setExportDashboard(null);
		if (clearAll) {
			setPendingAiConsent(null);
			setAiResult(null);
		}
	}, []);

	useEffect(() => {
		void recipeStoreRef.current.list().then((res) => {
			setRecipes(res.recipes);
			setRecipeWarning(res.warning ?? null);
		});
		return () => {
			aiPlanSeqRef.current += 1;
			aiPlanAbortRef.current?.abort();
			aiDashSeqRef.current += 1;
			aiDashAbortRef.current?.abort();
			clientRef.current?.dispose();
		};
	}, []);

	const nextDraftSeq = useCallback(() => {
		draftSeqRef.current += 1;
		return draftSeqRef.current;
	}, []);

	const requestThemeSwitch = useCallback(
		(nextTheme: ThemeMode) => {
			if (nextTheme === theme) return;
			setThemeState(nextTheme);
		},
		[theme],
	);

	const openOnboarding = useCallback(() => {
		setOnboardingOpen(true);
	}, []);

	const closeOnboarding = useCallback((markSeen = true) => {
		setOnboardingOpen(false);
		if (markSeen) {
			try {
				localStorage.setItem(ONBOARDING_SEEN_KEY, "true");
			} catch {
				// Ignore storage denial
			}
		}
	}, []);

	const setLocale = useCallback((next: Locale) => setLocaleState(next), []);
	const setReducedMotion = useCallback(
		(next: boolean) => setReducedMotionState(next),
		[],
	);

	const invalidateDraftFence = useCallback(async () => {
		const client = clientRef.current;
		if (!client) return draftSeqRef.current;
		const draftSeq = nextDraftSeq();
		manifestRef.current = null;
		setApprovalGrant(null);
		setPreviewReport(null);
		setManifest(null);
		abortPendingAiRequests(false);
		setPendingAiConsent((prev) =>
			prev && prev.kind === "export_dashboard" ? null : prev,
		);
		await client.send("INVALIDATE_DRAFT", { draftSeq });
		return draftSeq;
	}, [nextDraftSeq, abortPendingAiRequests]);

	const loadRawRowsWindow = useCallback(
		async (snapshot: SnapshotDescriptor) => {
			const client = clientRef.current;
			if (!client) return false;
			const current = () =>
				descriptorRef.current === snapshot && clientRef.current === client;
			const target = Math.min(snapshot.rowCount, BUDGET_LIMITS.maxPreviewRows);
			const collected: PreviewRowSample[] = [];
			setRawGrid({ total: snapshot.rowCount, rows: [], loading: true });
			try {
				// Publish a real first page without mutating the array React now owns.
				while (collected.length < target) {
					const page = await client.getRawPage(
						collected.length,
						Math.min(200, target - collected.length),
					);
					if (
						!current() ||
						!page?.rows.length ||
						page.total !== snapshot.rowCount
					)
						return false;
					const first = collected.length === 0;
					collected.push(...page.rows);
					if (first && collected.length < target) {
						setRawGrid({ total: page.total, rows: page.rows, loading: true });
					}
				}
				return true;
			} finally {
				if (current())
					setRawGrid({
						total: snapshot.rowCount,
						rows: collected,
						loading: false,
					});
			}
		},
		[],
	);

	const refreshProfile = useCallback(
		async (nextPolicy: PolicySnapshot) => {
			const client = clientRef.current;
			if (!client) return null;
			const snapshot = descriptorRef.current;
			const res = await client.send("PROFILE", { policy: nextPolicy });
			if (descriptorRef.current !== snapshot) return null;
			if (res.status === "OK" && res.data) {
				const prof = res.data as ProfileReport;
				setProfileReport(prof);
				return prof;
			}
			if (res.status === "ERROR" && res.error) {
				setStatusBanner({
					kind: "error",
					text: formatFaultMessage(res.error, locale),
				});
			}
			return null;
		},
		[locale],
	);

	const runPreview = useCallback(
		async (
			nextPlan: Plan,
			nextPolicy: PolicySnapshot,
			explicitDraftSeq?: number,
		) => {
			const client = clientRef.current;
			if (!client) return null;
			const draftSeq = explicitDraftSeq ?? draftSeqRef.current;
			const res = await client.send("PREVIEW", {
				draftSeq,
				plan: nextPlan,
				policy: nextPolicy,
			});
			if (res.status === "OK" && res.data) {
				const rep = res.data as PreviewReport;
				setPreviewReport(rep);
				setOutliers({ byColumn: {}, loadingColumnId: null });
				return rep;
			}
			if (res.status === "ERROR" && res.error) {
				setStatusBanner({
					kind: "error",
					text: formatFaultMessage(res.error, locale),
				});
			}
			return null;
		},
		[locale],
	);

	const importFile = useCallback(
		async (
			file: File,
			options: Record<string, unknown> = {},
			defaultGoal = "",
		) => {
			const client = clientRef.current;
			if (!client) return false;
			let targetFile = file;
			let format = detectFileFormat(file);
			let ocrNotice: string | null = null;
			setBusyLabel(
				isPdfOrImageFile(file)
					? locale === "vi"
						? `Đang trích xuất PDF/OCR qua Study Agent: ${file.name}...`
						: `Extracting PDF/OCR via Study Agent: ${file.name}...`
					: locale === "vi"
						? `Đang đọc ${file.name}...`
						: `Importing ${file.name}...`,
			);
			setStatusBanner(null);
			setNeedsInput(null);
			abortPendingAiRequests(true);
			setIntentResult(null);
			manifestRef.current = null;
			setStudySyncState({ status: "idle" });

			try {
				if (isPdfOrImageFile(file)) {
					const extracted = await extractDocumentViaStudyAgent(file);
					if (!extracted.ok) {
						setStatusBanner({
							kind: "error",
							text:
								locale === "vi"
									? `Không thể đọc PDF/OCR qua Study Agent (${extracted.code}): ${extracted.message}`
									: `Study Agent PDF/OCR bridge error (${extracted.code}): ${extracted.message}`,
						});
						setBusyLabel(null);
						return false;
					}
					targetFile = extracted.csvFile;
					format = "csv";
					ocrNotice =
						locale === "vi"
							? `Đã trích xuất PDF/OCR (${extracted.meta.totalPages} trang${extracted.meta.needsReview ? ", cần đối chiếu OCR" : ""}).`
							: `Extracted PDF/OCR (${extracted.meta.totalPages} pages${extracted.meta.needsReview ? ", OCR review suggested" : ""}).`;
				}

				if (
					/\.zip$/i.test(targetFile.name.trim()) ||
					targetFile.size > BUDGET_LIMITS.maxCsvJsonBytes
				) {
					setStatusBanner({
						kind: "error",
						text:
							locale === "vi"
								? "Không nhận ZIP hoặc tệp vượt ngân sách."
								: "ZIP or oversized file rejected.",
					});
					setBusyLabel(null);
					return false;
				}
				const buf = new Uint8Array(await targetFile.arrayBuffer());
				const res = await client.send("IMPORT", {
					file: targetFile,
					filename: targetFile.name,
					format,
					bytes: buf,
					options,
				});

				if (res.status === "NEEDS_INPUT") {
					const data = (res.data ?? {}) as {
						fault?: Fault;
						candidates?: string[];
						availableSheets?: string[];
						candidateTables?: string[];
						candidateHeaders?: number[];
						headerChoice?: { sheetName: string; index: number };
					};
					const sheetOptions =
						data.availableSheets ??
						data.candidates ??
						(data.headerChoice ? [data.headerChoice.sheetName] : undefined);
					setNeedsInput({
						file,
						format,
						fault:
							data.fault ??
							createFault({
								code: "AMBIGUOUS_LAYOUT",
								reason: "selection_required",
								phase: "IMPORT",
								retryKind: "after_input",
							}),
						sheetCandidates: format === "xlsx" ? sheetOptions : undefined,
						tableCandidates:
							format === "json"
								? (data.candidateTables ?? data.candidates)
								: undefined,
						headerCandidates:
							data.candidateHeaders ??
							(data.headerChoice ? [data.headerChoice.index] : undefined),
					});
					setBusyLabel(null);
					return false;
				}

				if (res.status !== "OK" || !res.data) {
					if (
						format === "json" &&
						res.error?.code === "INPUT_MALFORMED" &&
						res.error?.reason === "nested_array_requires_scalar_json_option"
					) {
						setNeedsInput({
							file,
							format: "json",
							fault: res.error,
							nestedArrayOption: true,
						});
						setBusyLabel(null);
						return false;
					}
					setStatusBanner({
						kind: "error",
						text: res.error
							? formatFaultMessage(res.error, locale)
							: locale === "vi"
								? "Không thể đọc tệp dữ liệu."
								: "Unable to import file.",
					});
					setBusyLabel(null);
					return false;
				}

				const payload = res.data as {
					descriptor: SnapshotDescriptor;
					importDiagnostics?: DiagnosticRecord[];
					engineMode?: "canonical_memory" | "duckdb_columnar";
				};

				const freshPolicy = createDefaultPolicy({
					timezone: policy.timezone || "UTC",
					locale: locale === "vi" ? "vi-VN" : "en-US",
				});

				descriptorRef.current = payload.descriptor;
				setDescriptor(payload.descriptor);
				setProfileReport(null);
				setEngineMode(payload.engineMode ?? "canonical_memory");
				setImportDiagnostics(payload.importDiagnostics ?? []);
				setActiveFileName(file.name);
				setPolicy(freshPolicy);
				draftSeqRef.current = 0;
				pastStepsRef.current = [];
				futureStepsRef.current = [];
				planStepsRef.current = [];
				setCanUndo(false);
				setCanRedo(false);
				setAdvisorTab("suggestions");
				setPlan({ schemaVersion: 1, steps: [] });
				setPreviewReport(null);
				setApprovalGrant(null);
				manifestRef.current = null;
				setManifest(null);
				setVerifiedGrid({ total: 0, rows: [], loading: false });
				setSelectedNodeId("source_raw");
				setOutliers({ byColumn: {}, loadingColumnId: null });
				if (defaultGoal) setPromptText(defaultGoal);

				// Queue the first raw page before the full profile on the same connection.
				const [loaded, profile] = await Promise.all([
					loadRawRowsWindow(payload.descriptor),
					refreshProfile(freshPolicy),
				]);
				if (descriptorRef.current !== payload.descriptor) return false;
				if (!loaded || !profile) {
					if (!loaded)
						setStatusBanner({
							kind: "error",
							text:
								locale === "vi"
									? "Không thể tải đủ dữ liệu xem trước."
									: "Could not load the full preview.",
						});
					setBusyLabel(null);
					return false;
				}

				setStatusBanner({
					kind: "success",
					text:
						(ocrNotice ? `${ocrNotice} ` : "") +
						(locale === "vi"
							? `Đã nạp ${payload.descriptor.rowCount.toLocaleString()} dòng × ${payload.descriptor.columns.length} cột tại máy (${payload.engineMode ?? "canonical_memory"}).`
							: `Imported ${payload.descriptor.rowCount.toLocaleString()} rows × ${payload.descriptor.columns.length} columns locally.`),
				});
				setBusyLabel(null);
				return true;
			} catch {
				setBusyLabel(null);
				setStatusBanner({
					kind: "error",
					text:
						locale === "vi"
							? "Lỗi xử lý tệp tại worker cục bộ."
							: "Local worker import error.",
				});
				return false;
			}
		},
		[
			locale,
			policy.timezone,
			refreshProfile,
			loadRawRowsWindow,
			abortPendingAiRequests,
		],
	);

	const loadOfflineSample = useCallback(
		async (sampleId: OfflineSampleId) => {
			const sample = await buildOfflineSampleFile(sampleId).catch(() => null);
			if (!sample) {
				setStatusBanner({
					kind: "error",
					text:
						locale === "vi"
							? "Không tải được dữ liệu mẫu. Hãy kiểm tra kết nối và thử lại."
							: "Sample unavailable. Check your connection and retry.",
				});
				return false;
			}
			const { file, descriptor: sampleMeta } = sample;
			const goal =
				locale === "vi" ? sampleMeta.defaultGoalVi : sampleMeta.defaultGoalEn;
			return importFile(
				file,
				sampleId === "xlsx_sales_audit" ? { sheetName: "Orders" } : {},
				goal,
			);
		},
		[importFile, locale],
	);

	const resolveNeedsInput = useCallback(
		async (options: Record<string, unknown>) => {
			if (!needsInput) return false;
			const { file } = needsInput;
			setNeedsInput(null);
			return importFile(file, options);
		},
		[needsInput, importFile],
	);

	const commitPlanSteps = useCallback(
		async (nextSteps: PlanStep[], goToPlan = false, recordHistory = true) => {
			if (recordHistory) {
				pastStepsRef.current = [
					...pastStepsRef.current.slice(-29),
					planStepsRef.current,
				];
				futureStepsRef.current = [];
			}
			planStepsRef.current = nextSteps;
			setCanUndo(pastStepsRef.current.length > 0);
			setCanRedo(futureStepsRef.current.length > 0);
			const nextPlan: Plan = { schemaVersion: 1, steps: nextSteps };
			setPlan(nextPlan);
			if (goToPlan) setStage("plan");
			const seq = await invalidateDraftFence();
			await runPreview(nextPlan, policy, seq);
		},
		[invalidateDraftFence, policy, runPreview, setStage],
	);

	const undoPlan = useCallback(async () => {
		const prev = pastStepsRef.current.at(-1);
		if (!prev) return;
		pastStepsRef.current = pastStepsRef.current.slice(0, -1);
		futureStepsRef.current = [...futureStepsRef.current, planStepsRef.current];
		await commitPlanSteps(prev, false, false);
	}, [commitPlanSteps]);

	const redoPlan = useCallback(async () => {
		const next = futureStepsRef.current.at(-1);
		if (!next) return;
		futureStepsRef.current = futureStepsRef.current.slice(0, -1);
		pastStepsRef.current = [...pastStepsRef.current, planStepsRef.current];
		await commitPlanSteps(next, false, false);
	}, [commitPlanSteps]);

	const appendSteps = useCallback(
		async (stepsToAdd: PlanStep[], goToPlan = false) => {
			if (stepsToAdd.length === 0) return;
			const existingIds = new Set(plan.steps.map((s) => s.id));
			const deduped = stepsToAdd.map((step, i) => {
				let id = step.id;
				while (existingIds.has(id)) {
					id = `${step.id}_${plan.steps.length + i + 1}`;
				}
				existingIds.add(id);
				return id === step.id ? step : { ...step, id };
			});
			const next = [...plan.steps, ...deduped];
			const last = deduped.at(-1);
			if (last) setSelectedNodeId(last.id);
			await commitPlanSteps(next, goToPlan);
		},
		[plan.steps, commitPlanSteps],
	);

	const toggleStepEnabled = useCallback(
		async (stepId: string) => {
			const next = plan.steps.map((s) =>
				s.id === stepId ? { ...s, enabled: !(s.enabled !== false) } : s,
			);
			await commitPlanSteps(next);
		},
		[plan.steps, commitPlanSteps],
	);

	const duplicateStep = useCallback(
		async (stepId: string) => {
			const idx = plan.steps.findIndex((s) => s.id === stepId);
			if (idx < 0) return;
			const target = plan.steps[idx]!;
			const clone: PlanStep = {
				...target,
				id: `${target.id}_copy_${Date.now().toString().slice(-4)}`,
			};
			const next = [
				...plan.steps.slice(0, idx + 1),
				clone,
				...plan.steps.slice(idx + 1),
			];
			setSelectedNodeId(clone.id);
			await commitPlanSteps(next);
		},
		[plan.steps, commitPlanSteps],
	);

	const removeStep = useCallback(
		async (stepId: string) => {
			const next = plan.steps.filter((s) => s.id !== stepId);
			if (selectedNodeId === stepId) {
				setSelectedNodeId(next.at(-1)?.id ?? "source_raw");
			}
			await commitPlanSteps(next);
		},
		[plan.steps, selectedNodeId, commitPlanSteps],
	);

	const moveStep = useCallback(
		async (stepId: string, delta: -1 | 1) => {
			const idx = plan.steps.findIndex((s) => s.id === stepId);
			const nextIdx = idx + delta;
			if (idx < 0 || nextIdx < 0 || nextIdx >= plan.steps.length) return;
			const next = [...plan.steps];
			const [item] = next.splice(idx, 1);
			if (!item) return;
			next.splice(nextIdx, 0, item);
			await commitPlanSteps(next);
		},
		[plan.steps, commitPlanSteps],
	);

	const updateBoundRules = useCallback(
		async (boundRules: BoundRule[]) => {
			const nextPolicy: PolicySnapshot = {
				...policy,
				boundRules,
			};
			setPolicy(nextPolicy);
			const seq = await invalidateDraftFence();
			await refreshProfile(nextPolicy);
			await runPreview(plan, nextPolicy, seq);
		},
		[policy, plan, invalidateDraftFence, refreshProfile, runPreview],
	);

	const applyOutlierFilter = useCallback(
		async (
			columnId: string,
			method: OutlierMethod,
			customLow?: number,
			customHigh?: number,
		) => {
			setSelectedOutlierMethod(method);
			if (method === "KEEP") return;
			const entry = outliers.byColumn[columnId];
			const lo =
				method === "CUSTOM"
					? (customLow ?? null)
					: method === "TUKEY_IQR"
						? (entry?.summary.tukeyLower ?? null)
						: method === "MAD"
							? (entry?.summary.madLower ?? null)
							: null;
			const hi =
				method === "CUSTOM"
					? (customHigh ?? null)
					: method === "TUKEY_IQR"
						? (entry?.summary.tukeyUpper ?? null)
						: method === "MAD"
							? (entry?.summary.madUpper ?? null)
							: (entry?.summary.p99 ?? null);
			const children: Array<{
				kind: "compare";
				columnId: string;
				op: "gte" | "lte";
				value: { tag: "decimal"; value: string };
			}> = [];
			if (lo !== null && Number.isFinite(lo)) {
				children.push({
					kind: "compare",
					columnId,
					op: "gte",
					value: { tag: "decimal", value: String(lo) },
				});
			}
			if (hi !== null && Number.isFinite(hi)) {
				children.push({
					kind: "compare",
					columnId,
					op: "lte",
					value: { tag: "decimal", value: String(hi) },
				});
			}
			if (children.length === 0) return;
			await appendSteps([
				{
					id: `outlier_${method.toLowerCase()}_${columnId}`,
					enabled: true,
					op: "filter_rows",
					predicate:
						children.length === 1 ? children[0]! : { kind: "and", children },
					unknownPolicy: "keep",
				},
			]);
		},
		[outliers.byColumn, appendSteps],
	);

	const applyWinsorizeStep = useCallback(
		async (
			columnId: string,
			mode: "mad" | "iqr" | "fixed" = "mad",
			lower?: number,
			upper?: number,
		) => {
			const entry = outliers.byColumn[columnId];
			const lo =
				mode === "fixed"
					? (lower ?? null)
					: mode === "mad"
						? (entry?.summary.madLower ?? entry?.summary.tukeyLower ?? null)
						: (entry?.summary.tukeyLower ?? null);
			const hi =
				mode === "fixed"
					? (upper ?? null)
					: mode === "mad"
						? (entry?.summary.madUpper ?? entry?.summary.tukeyUpper ?? null)
						: (entry?.summary.tukeyUpper ?? null);
			await appendSteps([
				{
					id: `winsorize_${mode}_${columnId}_${Date.now().toString().slice(-3)}`,
					enabled: true,
					op: "winsorize_outliers",
					columnId,
					...(lo !== null && Number.isFinite(lo) ? { lowerBound: lo } : {}),
					...(hi !== null && Number.isFinite(hi) ? { upperBound: hi } : {}),
					scale: 2,
				},
			]);
		},
		[appendSteps, outliers.byColumn],
	);

	const inspectNode = useCallback(
		async (nodeId: string, openDrawer = false) => {
			setSelectedNodeId(nodeId);
			if (openDrawer) setNdvOpen(true);
			const client = clientRef.current;
			if (!client || !descriptor) return;
			const bundle = await client.previewNodeBundle(plan, policy, nodeId);
			setNdvBundle(bundle);
		},
		[descriptor, plan, policy],
	);

	const loadOutlierForColumn = useCallback(async (columnId: string) => {
		const client = clientRef.current;
		if (!client || !columnId) return;
		setOutliers((prev) => ({ ...prev, loadingColumnId: columnId }));
		const res = await client.getOutlierSummary(columnId);
		setOutliers((prev) => ({
			byColumn: res ? { ...prev.byColumn, [columnId]: res } : prev.byColumn,
			loadingColumnId: null,
		}));
	}, []);

	const analyzePromptLocal = useCallback(
		(customPrompt?: string) => {
			const text = customPrompt ?? promptText;
			if (customPrompt !== undefined) setPromptText(customPrompt);
			if (!descriptor) return null;
			const firstEntry = Object.entries(outliers.byColumn)[0];
			const result = parseNaturalIntentRich(
				text,
				descriptor.columns,
				profileReport?.diagnostics ?? importDiagnostics,
				policy,
				{
					seqStart: plan.steps.length + 1,
					sampleRows: previewReport?.sampleRows ?? rawGrid.rows,
					outlierSummary: firstEntry?.[1].summary ?? null,
					outlierColumnId: firstEntry?.[0],
					existingSteps: plan.steps,
				},
			);
			setIntentResult(result);
			return result;
		},
		[
			promptText,
			descriptor,
			outliers.byColumn,
			profileReport,
			importDiagnostics,
			policy,
			plan.steps,
			previewReport,
			rawGrid.rows,
		],
	);

	const openAiConsent = useCallback(
		async (goalText: string) => {
			const client = clientRef.current;
			if (!client || !descriptor) return;
			const sampleRows = previewReport?.sampleRows ?? rawGrid.rows;
			const hasDictArrayColumn = descriptor.columns.some((col) => {
				if (col.derivedFromStepId) return false;
				const colSamples = sampleRows
					.map((r) => r.values[col.columnId] ?? "")
					.filter((v) => v.trim().length > 0);
				return looksLikeDictArrayColumn(colSamples);
			});
			const goals = inferAiGoalsFromIntentAndDiagnostics({
				rawIntentText: goalText,
				diagnostics: profileReport?.diagnostics ?? importDiagnostics,
				hasDictArrayColumn,
			});
			const wsStateBefore = client.getState();
			const draftBefore = draftSeqRef.current;
			const built = await client.buildAiConsentPayload({
				language: locale,
				goals,
				includeCategoryColumns: optInAiCategorySample
					? descriptor.columns
							.filter((c) => c.inferredRole === "category")
							.slice(0, 3)
							.map((c) => c.columnId)
					: [],
			});
			if (!built) {
				setStatusBanner({
					kind: "warning",
					text:
						locale === "vi"
							? "Chưa tạo được dữ liệu gửi AI. Vui lòng thử lại sau khi phân tích xong."
							: "AI preview unavailable. Retry after profiling.",
				});
				return;
			}
			const wsStateAfter = client.getState();
			if (
				draftBefore !== draftSeqRef.current ||
				wsStateAfter.generation !== wsStateBefore.generation ||
				wsStateAfter.epoch !== wsStateBefore.epoch ||
				descriptorRef.current === null
			) {
				return;
			}
			setPendingAiConsent({
				kind: "plan",
				endpoint: "/api/plan",
				goal: goalText,
				includeCategoryColumns: optInAiCategorySample,
				previewPayload: built.payload,
				aliasToColumnId: built.aliasToColumnId,
				payloadDigest: built.payloadDigest,
				byteLength: built.byteLength,
				fence: {
					generation: wsStateAfter.generation,
					epoch: wsStateAfter.epoch,
					draftSeq: draftSeqRef.current,
					revision: wsStateAfter.revision,
				},
			});
		},
		[
			descriptor,
			locale,
			optInAiCategorySample,
			previewReport,
			rawGrid.rows,
			profileReport,
			importDiagnostics,
		],
	);

	const openDashboardAiConsent = useCallback(async () => {
		const client = clientRef.current;
		if (!client || !manifest) return;
		const wsStateBefore = client.getState();
		const built = await client.buildDashboardAiConsentPayload({
			language: locale,
			runId: manifest.runId,
			planSteps: plan.steps,
		});
		if (!built) {
			setStatusBanner({
				kind: "warning",
				text:
					locale === "vi"
						? "Chưa tạo được dữ liệu gửi AI. Vui lòng thử lại sau khi phân tích xong."
						: "AI preview unavailable. Retry after profiling.",
			});
			return;
		}
		const wsStateAfter = client.getState();
		if (
			wsStateAfter.generation !== wsStateBefore.generation ||
			wsStateAfter.epoch !== wsStateBefore.epoch ||
			manifestRef.current?.runId !== manifest.runId
		) {
			return;
		}
		setPendingAiConsent({
			kind: "export_dashboard",
			endpoint: "/api/dashboard",
			goal: "",
			includeCategoryColumns: false,
			previewPayload: built.payload,
			aliasToColumnId: built.aliasToColumnId,
			payloadDigest: built.payloadDigest,
			byteLength: built.byteLength,
			multiValueGenreColumnIds: built.multiValueGenreColumnIds,
			fallbackSpecs: built.fallbackSpecs,
			runId: built.runId,
			planDigest: built.planDigest,
			policyDigest: built.policyDigest,
			fence: {
				generation: wsStateAfter.generation,
				epoch: wsStateAfter.epoch,
				draftSeq: draftSeqRef.current,
				revision: wsStateAfter.revision,
			},
		});
	}, [manifest, locale, plan.steps]);

	const computeExportDashboardCharts = useCallback(
		async (
			specs: readonly ReturnType<
				typeof buildLocalFallbackDashboardSpecs
			>[number][],
			runId: string,
		) => {
			const client = clientRef.current;
			if (!client) return [];
			const results = await Promise.all(
				specs.map(async (spec) => ({
					spec,
					series: await queryDashboardSeries(client, {
						runId,
						family: spec.family,
						xColumnId: spec.xColumnId,
						yColumnId: spec.yColumnId,
						seriesColumnId: spec.seriesColumnId,
						aggregation: spec.aggregation,
						genreAttribution: spec.genreAttribution,
						genreDelimiter: spec.genreDelimiter,
						topN: spec.topN,
					}),
				})),
			);
			return results;
		},
		[],
	);

	const applyLocalFallbackExportDashboard = useCallback(async () => {
		const client = clientRef.current;
		if (!client || !manifest) return;
		const built = await client.buildDashboardAiConsentPayload({
			language: locale,
			runId: manifest.runId,
			planSteps: plan.steps,
		});
		const multiIds = built?.multiValueGenreColumnIds ?? [];
		const specs =
			built?.fallbackSpecs ??
			buildLocalFallbackDashboardSpecs({
				columns: manifest.columns,
				multiValueGenreColumnIds: multiIds,
			});
		const charts = await computeExportDashboardCharts(specs, manifest.runId);
		if (
			manifestRef.current?.runId !== manifest.runId ||
			manifestRef.current?.planDigest !== manifest.planDigest
		) {
			return;
		}
		setExportDashboard({
			status: charts.length > 0 ? "fallback" : "empty",
			origin: "local_fallback",
			runId: manifest.runId,
			planDigest: manifest.planDigest,
			policyDigest: manifest.policyDigest,
			multiValueGenreColumnIds: multiIds,
			charts,
			noteVi:
				"Dashboard kiểm chứng được tính cục bộ tại Worker (0 dữ liệu qua mạng).",
			noteEn:
				"Verified dashboard computed locally in Worker (0 network calls).",
		});
	}, [manifest, locale, plan.steps, computeExportDashboardCharts]);

	const confirmAiConsentAndSend = useCallback(async () => {
		const consent = pendingAiConsent;
		const client = clientRef.current;
		if (!consent || !client) return;

		if (!isConsentFenceValid(consent, getLiveWorkspaceFence())) {
			setPendingAiConsent(null);
			setStatusBanner({
				kind: "warning",
				text:
					locale === "vi"
						? "Bối cảnh dữ liệu hoặc bản nháp đã thay đổi — đã hủy yêu cầu AI cũ."
						: "Workspace dataset or draft changed — cancelled stale AI consent request.",
			});
			return;
		}

		setPendingAiConsent(null);

		if (consent.kind === "export_dashboard" && consent.runId) {
			aiDashSeqRef.current += 1;
			const seq = aiDashSeqRef.current;
			aiDashAbortRef.current?.abort();
			const controller = new AbortController();
			aiDashAbortRef.current = controller;

			setStatusBanner(null);
			const targetRunId = consent.runId;
			const targetPlanDigest = consent.planDigest ?? "";
			const targetPolicyDigest = consent.policyDigest ?? "";
			const multiIds = consent.multiValueGenreColumnIds ?? [];

			setExportDashboard({
				status: "pending",
				origin: "primary",
				runId: targetRunId,
				planDigest: targetPlanDigest,
				policyDigest: targetPolicyDigest,
				multiValueGenreColumnIds: multiIds,
				charts: [],
				noteVi: "Đang gửi schema ẩn danh đã kiểm chứng tới /api/dashboard...",
				noteEn: "Posting verified anonymized schema DTO to /api/dashboard...",
			});

			const cols =
				manifestRef.current?.columns ?? descriptorRef.current?.columns ?? [];
			const outcome = await executeConsentedDashboardRequest({
				consent,
				columns: cols,
				multiValueGenreColumnIds: multiIds,
				signal: controller.signal,
				isStillValid: () =>
					aiDashSeqRef.current === seq &&
					isConsentFenceValid(consent, getLiveWorkspaceFence()),
			});
			if (aiDashAbortRef.current === controller) {
				aiDashAbortRef.current = null;
			}
			if (outcome.stale) return;

			const charts =
				outcome.specs.length > 0
					? await computeExportDashboardCharts(outcome.specs, targetRunId)
					: [];

			if (
				aiDashSeqRef.current !== seq ||
				!isConsentFenceValid(consent, getLiveWorkspaceFence())
			) {
				return;
			}

			setExportDashboard({
				status: outcome.status,
				origin: outcome.origin,
				proposalId: outcome.proposalId,
				errorCode: outcome.errorCode,
				runId: targetRunId,
				planDigest: targetPlanDigest,
				policyDigest: targetPolicyDigest,
				multiValueGenreColumnIds: multiIds,
				charts,
				noteVi:
					outcome.status === "empty"
						? "AI Gateway trả về 0 biểu đồ đề xuất cho bản chạy này."
						: outcome.status === "fallback"
							? `AI Gateway không khả dụng (${outcome.errorCode ?? "fallback"}) — đã tính ${charts.length} biểu đồ kiểm chứng cục bộ.`
							: `AI Gateway (${outcome.origin}) đã đề xuất ${charts.length} biểu đồ và tính số liệu trực tiếp tại Worker.`,
				noteEn:
					outcome.status === "empty"
						? "AI Gateway returned 0 chart recommendations for this verified run."
						: outcome.status === "fallback"
							? `AI Gateway unavailable (${outcome.errorCode ?? "fallback"}) — computed ${charts.length} verified chart(s) locally.`
							: `AI Gateway (${outcome.origin}) selected ${charts.length} chart(s), computed locally on verified rows.`,
			});
			return;
		}

		// Plan / Suggest consent request
		const currentDesc = descriptorRef.current;
		if (!currentDesc) return;
		aiPlanSeqRef.current += 1;
		const seq = aiPlanSeqRef.current;
		aiPlanAbortRef.current?.abort();
		const controller = new AbortController();
		aiPlanAbortRef.current = controller;

		setAiResult({
			status: "pending",
			origin: "primary",
			proposalId: `pending-${seq}`,
			suggestions: [],
			clarifications: [],
			noteVi: "Đang gửi DTO ẩn danh tới AI Gateway...",
			noteEn: "Sending anonymized DTO to AI Gateway...",
		});

		const outcome = await executeConsentedAiPlanRequest({
			consent,
			columns: currentDesc.columns,
			existingSteps: plan.steps,
			policy,
			locale,
			diagnostics: profileReport?.diagnostics ?? importDiagnostics,
			sampleRows: previewReport?.sampleRows ?? rawGrid.rows,
			signal: controller.signal,
			isStillValid: () =>
				aiPlanSeqRef.current === seq &&
				isConsentFenceValid(consent, getLiveWorkspaceFence()),
		});
		if (aiPlanAbortRef.current === controller) {
			aiPlanAbortRef.current = null;
		}
		if (aiPlanSeqRef.current !== seq) return;
		if (outcome.stale) {
			setAiResult(null);
			return;
		}
		setAiResult(outcome.result);
	}, [
		pendingAiConsent,
		getLiveWorkspaceFence,
		locale,
		computeExportDashboardCharts,
		plan.steps,
		policy,
		profileReport,
		importDiagnostics,
		previewReport,
		rawGrid.rows,
	]);

	const loadVerifiedRowsWindow = useCallback(async (runId: string) => {
		const client = clientRef.current;
		if (!client) return;
		setVerifiedGrid({ total: 0, rows: [], loading: true });
		try {
			const first = await client.getVerifiedPage(runId, 0, 200);
			if (manifestRef.current?.runId !== runId) return;
			if (!first) {
				setVerifiedGrid({ total: 0, rows: [], loading: false });
				return;
			}
			const rows = [...first.rows];
			const targetTotal = Math.min(first.total, BUDGET_LIMITS.maxPreviewRows);
			for (let off = rows.length; off < targetTotal; off += 200) {
				const next = await client.getVerifiedPage(
					runId,
					off,
					Math.min(200, targetTotal - off),
				);
				if (!next || next.rows.length === 0) break;
				rows.push(...next.rows);
			}
			if (manifestRef.current?.runId !== runId) return;
			setVerifiedGrid({ total: first.total, rows, loading: false });
		} catch {
			if (manifestRef.current?.runId === runId)
				setVerifiedGrid({ total: 0, rows: [], loading: false });
		}
	}, []);

	const refreshDefaultDashboardCharts = useCallback(
		async (
			runId: string,
			columns: readonly ColumnDescriptor[],
			filter?: ViewFilterSpec,
		) => {
			const client = clientRef.current;
			if (!client || columns.length === 0) return;
			const nonIdText = columns.filter(
				(c) =>
					c.inferredType === "text" &&
					c.inferredRole !== "id" &&
					!/^(id|seq|row_id)$/i.test(c.displayLabel),
			);
			const catCol =
				columns.find(
					(c) =>
						c.derivedFromStepId !== undefined &&
						(c.inferredRole === "category" ||
							/genre|the_loai/i.test(c.displayLabel)),
				) ??
				columns.find((c) => c.inferredRole === "category") ??
				nonIdText.find((c) =>
					/genre|region|status|category|type/i.test(c.displayLabel),
				) ??
				nonIdText[0] ??
				columns.find((c) => c.inferredType === "text") ??
				columns[0];
			if (!catCol) return;
			const catDerivedMulti = plan.steps.some(
				(s) =>
					s.enabled &&
					s.op === "extract_code_pattern" &&
					s.targetColumnId === catCol.columnId &&
					s.strategy.kind === "json_dict_array" &&
					s.strategy.outputMode !== "primary",
			);
			const sampleRowTexts = (previewReport?.sampleRows ?? rawGrid.rows)
				.map((r) => r.values[catCol.columnId] ?? "")
				.filter((v) => v.trim().length > 0);
			const isMultiGenre =
				catDerivedMulti ||
				(/genre|the_loai/i.test(catCol.displayLabel) &&
					sampleRowTexts.some((t) => parseExtractedGenresCell(t).length > 1));
			const genreAttribution = isMultiGenre ? "equal_split" : "none";
			const dateCol = columns.find((c) => c.inferredType === "date") ?? catCol;
			const numCol =
				columns.find(
					(c) =>
						(c.inferredType === "decimal" || c.inferredType === "integer") &&
						c.inferredRole !== "id" &&
						!/^(id|seq)$/i.test(c.displayLabel),
				) ??
				columns.find(
					(c) => c.inferredType === "decimal" || c.inferredType === "integer",
				);
			const secondNum =
				columns.find(
					(c) =>
						c.columnId !== numCol?.columnId &&
						(c.inferredType === "decimal" || c.inferredType === "integer"),
				) ?? numCol;

			const [bar, line, donut, histogram, scatter] = await Promise.all([
				queryDashboardSeries(client, {
					runId,
					family: "bar",
					xColumnId: catCol.columnId,
					yColumnId: numCol?.columnId,
					aggregation: numCol ? "sum" : "count",
					genreAttribution,
					viewFilter: filter,
				}),
				queryDashboardSeries(client, {
					runId,
					family: "line_area",
					xColumnId: dateCol.columnId,
					yColumnId: numCol?.columnId,
					aggregation: numCol ? "sum" : "count",
					viewFilter: filter,
				}),
				queryDashboardSeries(client, {
					runId,
					family: "donut",
					xColumnId: catCol.columnId,
					yColumnId: numCol?.columnId,
					aggregation: numCol ? "sum" : "count",
					genreAttribution,
					viewFilter: filter,
				}),
				numCol
					? queryDashboardSeries(client, {
							runId,
							family: "histogram",
							xColumnId: numCol.columnId,
							viewFilter: filter,
						})
					: Promise.resolve(null),
				numCol && secondNum
					? queryDashboardSeries(client, {
							runId,
							family: "scatter",
							xColumnId: numCol.columnId,
							yColumnId: secondNum.columnId,
							viewFilter: filter,
						})
					: Promise.resolve(null),
			]);

			setActiveChartSeries({
				bar,
				line,
				donut,
				histogram,
				scatter,
			});
		},
		[plan.steps, previewReport, rawGrid.rows],
	);

	const approveAndRun = useCallback(
		async (confirmEmpty = false) => {
			const client = clientRef.current;
			if (!client || !descriptor) return false;
			setBusyLabel(
				locale === "vi"
					? "Đang duyệt và kiểm chứng độc lập..."
					: "Approving & running independent verifier...",
			);
			try {
				let currentPreview = previewReport;
				let currentDraftSeq = draftSeqRef.current;
				if (!currentPreview) {
					const seq = await invalidateDraftFence();
					currentDraftSeq = seq;
					const prevRes = await client.send("PREVIEW", {
						draftSeq: seq,
						plan,
						policy,
					});
					if (prevRes.status !== "OK" || !prevRes.data) {
						setStatusBanner({
							kind: "error",
							text: prevRes.error
								? formatFaultMessage(prevRes.error, locale)
								: "Preview failed",
						});
						setBusyLabel(null);
						return false;
					}
					currentPreview = prevRes.data as PreviewReport;
					setPreviewReport(currentPreview);
				}

				const appRes = await client.send("APPROVE", {
					draftSeq: currentDraftSeq,
					previewId: currentPreview.previewId,
					planDigest: currentPreview.planDigest,
					policyDigest: currentPreview.policyDigest,
					confirmEmpty,
				});

				if (appRes.status !== "OK" || !appRes.data) {
					setStatusBanner({
						kind: "error",
						text: appRes.error
							? formatFaultMessage(appRes.error, locale)
							: "Approval failed",
					});
					setBusyLabel(null);
					return false;
				}
				const rawApproval = appRes.data as
					| ApprovalGrant
					| { approval: ApprovalGrant };
				const grant =
					"approvalId" in rawApproval ? rawApproval : rawApproval.approval;
				setApprovalGrant(grant);

				const runRes = await client.send("RUN", {
					draftSeq: currentDraftSeq,
					approvalId: grant.approvalId,
					planDigest: currentPreview.planDigest,
					policyDigest: currentPreview.policyDigest,
				});

				if (runRes.status !== "OK" || !runRes.data) {
					setStatusBanner({
						kind: "error",
						text: runRes.error
							? formatFaultMessage(runRes.error, locale)
							: "Run verification failed",
					});
					setBusyLabel(null);
					return false;
				}

				const rawManifest = runRes.data as
					| VerifiedRunManifest
					| { manifest: VerifiedRunManifest };
				const verified =
					"runId" in rawManifest ? rawManifest : rawManifest.manifest;
				manifestRef.current = verified;
				setManifest(verified);
				setExportDashboard(null);

				await Promise.all([
					loadVerifiedRowsWindow(verified.runId),
					refreshDefaultDashboardCharts(verified.runId, verified.columns),
				]);

				const beforeScore =
					profileReport?.health.score !== null &&
					profileReport?.health.score !== undefined
						? Math.round(profileReport.health.score)
						: "—";
				const afterScore =
					verified.healthAfterRetained.score !== null
						? Math.round(verified.healthAfterRetained.score)
						: "—";

				setStage("results");
				setStatusBanner({
					kind: "success",
					text:
						locale === "vi"
							? `Đã kiểm chứng độc lập ${verified.verifiedRowCount.toLocaleString()} dòng (Điểm ${beforeScore} → ${afterScore}).`
							: `Independently verified ${verified.verifiedRowCount.toLocaleString()} rows (${beforeScore} → ${afterScore}).`,
				});
				setBusyLabel(null);
				return true;
			} catch {
				setBusyLabel(null);
				setStatusBanner({
					kind: "error",
					text:
						locale === "vi"
							? "Lỗi kiểm chứng khi chạy quy trình."
							: "Pipeline verification run failed.",
				});
				return false;
			}
		},
		[
			descriptor,
			locale,
			previewReport,
			plan,
			policy,
			invalidateDraftFence,
			loadVerifiedRowsWindow,
			refreshDefaultDashboardCharts,
			profileReport,
			setStage,
		],
	);

	const [requireAi, setRequireAi] = useState(false);
	const aiApproved = Boolean(
		manifest &&
			exportDashboard?.proposalId &&
			exportDashboard.origin !== "local_fallback" &&
			(exportDashboard.status === "ready" ||
				exportDashboard.status === "empty") &&
			exportDashboard.runId === manifest.runId &&
			exportDashboard.planDigest === manifest.planDigest &&
			exportDashboard.policyDigest === manifest.policyDigest,
	);
	const allowExport = useCallback(() => {
		if (!requireAi || aiApproved) return true;
		setStatusBanner({
			kind: "error",
			text:
				locale === "vi"
					? "Hãy yêu cầu AI đề xuất biểu đồ cho lần chạy này và duyệt dữ liệu gửi đi. Chế độ ngoại tuyến không đáp ứng yêu cầu AI."
					: "Request AI charts for this run and approve the outgoing data. Offline charts cannot satisfy the AI requirement.",
		});
		return false;
	}, [requireAi, aiApproved, locale]);
	const exportVerified = useCallback(
		async (
			format: ExportFormatId,
			rejectedStepId?: string,
			genreStepId?: string,
		) => {
			const client = clientRef.current;
			if (!client || !manifest || !allowExport()) return false;
			const context = rejectedStepId
				? locale === "vi"
					? `Không xuất được ngoại lệ tại bước ${rejectedStepId}. Kiểm tra số dòng bị loại và chạy lại kiểm chứng. `
					: `Cannot export rejected rows for step ${rejectedStepId}. Check the removed count and rerun verification. `
				: "";
			setBusyLabel(
				locale === "vi"
					? `Đang xuất tệp .${format}...`
					: `Exporting .${format}...`,
			);
			try {
				let htmlChartPayload: Record<string, unknown>[] | undefined;
				if (!rejectedStepId && format === "html") {
					const matchingExportDash =
						exportDashboard &&
						exportDashboard.runId === manifest.runId &&
						exportDashboard.planDigest === manifest.planDigest &&
						exportDashboard.charts.length > 0
							? exportDashboard
							: null;
					const derivedMultiCols = manifest.columns
						.filter((c) => {
							const step = plan.steps.find((s) => s.id === c.derivedFromStepId);
							return (
								(step?.op === "extract_code_pattern" &&
									step.strategy.kind === "json_dict_array" &&
									step.strategy.outputMode !== "primary") ||
								/genre|the_loai/i.test(c.displayLabel)
							);
						})
						.map((c) => c.columnId);
					const specsForHtml = matchingExportDash
						? matchingExportDash.charts.map((c) => ({
								...c.spec,
								origin: matchingExportDash.origin,
							}))
						: buildLocalFallbackDashboardSpecs({
								columns: manifest.columns,
								multiValueGenreColumnIds: derivedMultiCols,
							}).map((s) => ({ ...s, origin: "local_fallback" as const }));
					htmlChartPayload = specsForHtml.map((s) => ({
						title: locale === "vi" ? s.titleVi : s.titleEn,
						reasonCode: s.reasonCode,
						origin: s.origin,
						family: s.family,
						xColumnId: s.xColumnId,
						yColumnId: s.yColumnId,
						seriesColumnId: s.seriesColumnId,
						aggregation: s.aggregation,
						genreAttribution: s.genreAttribution,
						genreDelimiter: s.genreDelimiter,
						topN: s.topN,
					}));
				}

				const res = await client.send("EXPORT", {
					runId: manifest.runId,
					format: rejectedStepId ? "csv" : format,
					options: {
						formulaEscape: true,
						...(rejectedStepId ? { rejectedStepId } : {}),
						...(genreStepId ? { genreStepId } : {}),
						...(htmlChartPayload ? { charts: htmlChartPayload } : {}),
					},
				});
				if (res.status !== "OK" || !res.data) {
					setStatusBanner({
						kind: "error",
						text:
							context +
							(res.error
								? formatFaultMessage(res.error, locale)
								: locale === "vi"
									? "Không nhận được tệp."
									: "No file received."),
					});
					setBusyLabel(null);
					return false;
				}
				if (
					manifestRef.current?.runId !== manifest.runId ||
					manifestRef.current?.planDigest !== manifest.planDigest ||
					manifestRef.current?.policyDigest !== manifest.policyDigest
				)
					throw new Error(
						locale === "vi"
							? "Dữ liệu đã thay đổi. Hãy kiểm chứng lại trước khi tải."
							: "Data changed. Verify again before downloading.",
					);
				const artifact = res.data as {
					bytes: Uint8Array;
					writtenDataRows?: number;
				};
				const rowCount =
					typeof artifact.writtenDataRows === "number"
						? artifact.writtenDataRows
						: manifest.verifiedRowCount;
				const base = stripExt(activeFileName);
				const outName = genreStepId
					? `${base}_genres_${genreStepId}.csv`
					: rejectedStepId
						? `${base}_rejected_${rejectedStepId}.csv`
						: `${base}_verified.${format}`;
				const mimeMap: Record<ExportFormatId, string> = {
					csv: "text/csv;charset=utf-8",
					xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
					json: "application/json;charset=utf-8",
					html: "text/html;charset=utf-8",
					parquet: "application/octet-stream",
				};

				triggerBrowserDownload(
					artifact.bytes,
					outName,
					rejectedStepId ? mimeMap.csv : mimeMap[format],
				);

				setLastExports((prev) => [
					{
						format: rejectedStepId ? "rejected_csv" : format,
						fileName: outName,
						writtenDataRows: rowCount,
						byteLength: artifact.bytes.byteLength,
						timestampIso: new Date().toISOString(),
					},
					...prev.slice(0, 7),
				]);

				const byteCopy = new Uint8Array(artifact.bytes.byteLength);
				byteCopy.set(artifact.bytes);
				setLatestExportBytes({
					name: outName,
					source: activeFileName || "workspace",
					bytes: byteCopy,
				});

				setStatusBanner({
					kind: "success",
					text:
						locale === "vi"
							? `Đã xuất ${outName} (${rowCount.toLocaleString()} dòng, ${(artifact.bytes.byteLength / 1024).toFixed(1)} KB).`
							: `Exported ${outName} (${rowCount.toLocaleString()} rows).`,
				});
				setBusyLabel(null);
				return true;
			} catch (err) {
				setStatusBanner({
					kind: "error",
					text:
						context +
						(err instanceof Error
							? err.message
							: locale === "vi"
								? "Không thể hoàn tất xuất tệp."
								: "Export failed."),
				});
				setBusyLabel(null);
				return false;
			}
		},
		[
			manifest,
			locale,
			activeFileName,
			exportDashboard,
			plan.steps,
			allowExport,
		],
	);

	const exportSqlScript = useCallback(() => {
		if (!manifest || !allowExport()) return false;
		const fmt = descriptor?.format;
		const inputFormat =
			fmt === "parquet"
				? "parquet"
				: fmt === "json" || fmt === "ndjson"
					? "json"
					: "csv";
		const res = exportVerifiedSql(manifest, plan, policy, {
			inputPath: activeFileName || "input.csv",
			inputFormat,
			outputPath: `${stripExt(activeFileName)}_verified.parquet`,
			outputFormat: "parquet",
		});
		const outName = `${stripExt(activeFileName)}_pipeline.sql`;
		triggerBrowserDownload(
			res.artifact.bytes,
			outName,
			"text/sql;charset=utf-8",
		);
		setLastExports((prev) => [
			{
				format: "sql",
				fileName: outName,
				writtenDataRows: res.artifact.writtenDataRows,
				byteLength: res.artifact.bytes.byteLength,
				timestampIso: new Date().toISOString(),
			},
			...prev.slice(0, 7),
		]);
		setStatusBanner({
			kind: "success",
			text:
				locale === "vi"
					? `Đã xuất kịch bản DuckDB SQL: ${outName}.`
					: `Exported DuckDB SQL script: ${outName}.`,
		});
		return true;
	}, [
		manifest,
		descriptor?.format,
		plan,
		policy,
		activeFileName,
		locale,
		allowExport,
	]);

	const refreshStudyBridgeHealth = useCallback(async () => {
		setStudyBridgeHealth((prev) => ({
			...prev,
			status: "checking",
		}));
		const res = await checkStudyAgentBridgeHealth();
		if (!res.ok) {
			setStudyBridgeHealth({
				status: "offline",
				messageVi: `Study Agent chưa bật hoặc ngoài vùng loopback (${res.code}).`,
				messageEn: `Study Agent offline or unreachable (${res.code}).`,
			});
			return false;
		}
		setStudyBridgeHealth({
			status: "connected",
			service: res.service,
			recordCount: res.recordCount,
			chunkCount: res.chunkCount,
			messageVi: `Đã kết nối Study Agent · ${res.recordCount} bản ghi riêng tư`,
			messageEn: `Study Agent connected · ${res.recordCount} private records`,
		});
		return true;
	}, []);

	const syncVerifiedToStudyAgent = useCallback(async () => {
		if (!manifest) return false;
		if (
			!verifiedGrid.rows.length ||
			verifiedGrid.loading ||
			manifest.columns.length > 120 ||
			new Set(manifest.columns.map((c) => c.displayLabel || c.columnId))
				.size !== manifest.columns.length
		) {
			setStudySyncState({
				status: "error",
				messageVi: "Cần mẫu đã kiểm chứng và tối đa 120 tiêu đề duy nhất.",
				messageEn: "Verified sample and up to 120 unique headers required.",
			});
			return false;
		}
		setStudySyncState({
			status: "pending",
			messageVi: "Đang nạp tri thức sạch vào vùng riêng tư của Study Agent...",
			messageEn: "Sending verified knowledge to Study Agent private store...",
		});
		const labelCols = manifest.columns.map((c) => c.displayLabel || c.columnId);
		const sampleRows = verifiedGrid.rows.slice(0, 150).map((row) => {
			const record: Record<string, string | number | null> = {};
			for (const col of manifest.columns) {
				record[col.displayLabel || col.columnId] =
					row.values[col.columnId] ?? null;
			}
			return record;
		});
		const healthScore =
			manifest.healthAfterRetained.score !== null
				? Math.round(manifest.healthAfterRetained.score)
				: "—";
		const summaryText = `DataFlow dataset "${activeFileName || "workspace"}" (${manifest.verifiedRowCount} rows, ${manifest.columns.length} cols, health ${healthScore}).`;

		const res = await syncVerifiedKnowledgeToStudyAgent({
			title: activeFileName || "DataFlow Cleaned Knowledge",
			columns: labelCols,
			sampleRows,
			summaryText,
			datasetFingerprint: `${manifest.runId}:${manifest.planDigest}`,
			rowCount: manifest.verifiedRowCount,
		});
		if (manifestRef.current?.runId !== manifest.runId) return false;
		if (!res.ok) {
			setStudySyncState({
				status: "error",
				messageVi: `Không nạp được vào Study Agent (${res.code}): ${res.message}`,
				messageEn: `Study Agent sync failed (${res.code}): ${res.message}`,
			});
			return false;
		}
		const redactedNoteVi =
			res.redactedThreatCount > 0
				? ` (đã lọc ${res.redactedThreatCount} chuỗi nghi prompt injection)`
				: "";
		const redactedNoteEn =
			res.redactedThreatCount > 0
				? ` (redacted ${res.redactedThreatCount} prompt-injection strings)`
				: "";
		setStudySyncState({
			status: "success",
			recordId: res.recordId,
			chunkCount: res.chunkCount,
			redactedThreatCount: res.redactedThreatCount,
			messageVi: `Đã nạp ${res.chunkCount} phân đoạn vào vùng riêng tư (không trích dẫn: ${res.recordId})${redactedNoteVi}.`,
			messageEn: `Stored ${res.chunkCount} private chunks (non-citable: ${res.recordId})${redactedNoteEn}.`,
		});
		void refreshStudyBridgeHealth();
		return true;
	}, [
		manifest,
		verifiedGrid.loading,
		verifiedGrid.rows,
		activeFileName,
		refreshStudyBridgeHealth,
	]);

	const saveCurrentPlanAsRecipe = useCallback(
		async (name: string) => {
			if (!descriptor || plan.steps.length === 0) return false;
			const recipe = extractRecipeFromPlan(
				plan,
				descriptor.columns,
				name.trim() || "Recipe",
			);
			const res = await recipeStoreRef.current.save(recipe);
			if (res.ok) {
				const list = await recipeStoreRef.current.list();
				setRecipes(list.recipes);
				setRecipeWarning(list.warning ?? null);
				return true;
			}
			return false;
		},
		[descriptor, plan],
	);

	const applySavedRecipe = useCallback(
		async (recipe: Recipe) => {
			if (!descriptor) return;
			const rebound = rebindRecipeToColumns(recipe, descriptor.columns);
			if (
				rebound.ambiguousDecisions.length > 0 ||
				rebound.missingSlots.length > 0
			) {
				setRecipeDriftWarning({
					recipeName: recipe.name,
					ambiguousCount: rebound.ambiguousDecisions.length,
					missingSlots: rebound.missingSlots,
				});
			} else {
				setRecipeDriftWarning(null);
			}
			await commitPlanSteps(rebound.plan.steps, true);
		},
		[descriptor, commitPlanSteps],
	);

	const exportRecipeFile = useCallback((recipe: Recipe) => {
		const jsonText = serializeRecipeFile(recipe);
		const bytes = new TextEncoder().encode(jsonText);
		const safeName =
			recipe.name.replace(/[^a-z0-9_-]+/gi, "_") || "kndataflow_recipe";
		triggerBrowserDownload(
			bytes,
			`${safeName}.kndf.json`,
			"application/json;charset=utf-8",
		);
	}, []);

	const importRecipeFile = useCallback(
		async (file: File) => {
			const text = await file.text();
			const parsed = parseRecipeFile(text);
			if (!parsed.ok) {
				setStatusBanner({
					kind: "error",
					text: formatFaultMessage(parsed.fault, locale),
				});
				return false;
			}
			const saved = await recipeStoreRef.current.save(parsed.recipe);
			if (saved.ok) {
				const list = await recipeStoreRef.current.list();
				setRecipes(list.recipes);
				setRecipeWarning(list.warning ?? null);
				if (descriptorRef.current) {
					const rebound = rebindRecipeToColumns(
						parsed.recipe,
						descriptorRef.current.columns,
					);
					if (
						rebound.ambiguousDecisions.length > 0 ||
						rebound.missingSlots.length > 0
					) {
						setRecipeDriftWarning({
							recipeName: parsed.recipe.name,
							ambiguousCount: rebound.ambiguousDecisions.length,
							missingSlots: rebound.missingSlots,
						});
					} else {
						setRecipeDriftWarning(null);
					}
					await commitPlanSteps(rebound.plan.steps, true);
				}
				setStatusBanner({
					kind: "success",
					text:
						locale === "vi"
							? `Đã nhập công thức "${parsed.recipe.name}".`
							: `Imported recipe "${parsed.recipe.name}".`,
				});
				return true;
			}
			return false;
		},
		[locale, commitPlanSteps],
	);

	const loadReferenceTable = useCallback(
		async (file: File) => {
			const client = clientRef.current;
			if (!client) return null;
			const meta = await client.loadReferenceTable(file);
			if (!meta) {
				setStatusBanner({
					kind: "error",
					text:
						locale === "vi"
							? `Không thể đọc bảng tham chiếu ${file.name}.`
							: `Could not load reference table ${file.name}.`,
				});
				return null;
			}
			setReferenceTableMeta(meta);
			setStatusBanner({
				kind: meta.threatsDetected > 0 ? "warning" : "success",
				text:
					locale === "vi"
						? `Đã nạp bảng tham chiếu ${meta.name} (${meta.rowCount.toLocaleString()} dòng${meta.threatsDetected > 0 ? `, cảnh báo ${meta.threatsDetected} chuỗi nghi vấn` : ""}).`
						: `Loaded reference table ${meta.name} (${meta.rowCount.toLocaleString()} rows${meta.threatsDetected > 0 ? `, ${meta.threatsDetected} security alert(s)` : ""}).`,
			});
			return meta;
		},
		[locale],
	);

	const searchRawRows = useCallback(async (query: string) => {
		const client = clientRef.current;
		if (!client) return null;
		const res = await client.searchPage("raw", query, 0, 200);
		return res ? { total: res.total, rows: res.rows } : null;
	}, []);

	const searchVerifiedRows = useCallback(async (query: string) => {
		const client = clientRef.current;
		if (!client) return null;
		const runId = manifestRef.current?.runId;
		const res = await client.searchPage("verified", query, 0, 200, runId);
		return res ? { total: res.total, rows: res.rows } : null;
	}, []);

	const runBatchFiles = useCallback(
		async (files: File[]) => {
			const client = clientRef.current;
			if (!client || files.length === 0) return;
			setBatchRunning(true);
			const baseRecipe =
				descriptorRef.current && plan.steps.length > 0
					? extractRecipeFromPlan(
							plan,
							descriptorRef.current.columns,
							"BatchRun",
						)
					: null;
			const results: Array<{
				id: string;
				filename: string;
				format: string;
				status: "ok" | "error";
				inputRows: number;
				outputRows: number;
				healthAfter: number | null;
				threatsDetected: number;
				cleanCsvBytes?: Uint8Array;
				error?: string;
			}> = [];

			for (const file of files) {
				const fmt = detectFileFormat(file);
				const itemId = `${file.name}-${file.size}-${results.length}`;
				try {
					const bytes = new Uint8Array(await file.arrayBuffer());
					const imp = await client.send("IMPORT", {
						file,
						filename: file.name,
						format: fmt,
						bytes,
						options: {},
					});
					if (imp.status !== "OK" || !imp.data) {
						results.push({
							id: itemId,
							filename: file.name,
							format: fmt,
							status: "error",
							inputRows: 0,
							outputRows: 0,
							healthAfter: null,
							threatsDetected: 0,
							error: imp.error?.reason ?? imp.status,
						});
						continue;
					}
					const impData = imp.data as {
						descriptor: SnapshotDescriptor;
						importDiagnostics?: DiagnosticRecord[];
					};
					const threats = (impData.importDiagnostics ?? []).filter(
						(d) =>
							d.family === "DOM02" &&
							(d.reason === "prompt_injection_detected" ||
								d.reason === "formula_injection_detected"),
					).length;
					const targetSteps = baseRecipe
						? rebindRecipeToColumns(baseRecipe, impData.descriptor.columns).plan
								.steps
						: [];
					const batchPlan: Plan = { schemaVersion: 1, steps: targetSteps };
					const prev = await client.send("PREVIEW", {
						plan: batchPlan,
						policy,
						draftSeq: 1,
					});
					if (prev.status !== "OK") {
						results.push({
							id: itemId,
							filename: file.name,
							format: fmt,
							status: "error",
							inputRows: impData.descriptor.rowCount,
							outputRows: impData.descriptor.rowCount,
							healthAfter: null,
							threatsDetected: threats,
							error: prev.error?.reason ?? "preview_failed",
						});
						continue;
					}
					const app = await client.send("APPROVE", {
						plan: batchPlan,
						policy,
						draftSeq: 1,
						emptyResultConfirmed: true,
					});
					if (app.status !== "OK" || !app.data) {
						results.push({
							id: itemId,
							filename: file.name,
							format: fmt,
							status: "error",
							inputRows: impData.descriptor.rowCount,
							outputRows: 0,
							healthAfter: null,
							threatsDetected: threats,
							error: app.error?.reason ?? "approve_failed",
						});
						continue;
					}
					const grant = (app.data as { grant: ApprovalGrant }).grant;
					const run = await client.send("RUN", {
						plan: batchPlan,
						policy,
						grant,
					});
					if (run.status !== "OK" || !run.data) {
						results.push({
							id: itemId,
							filename: file.name,
							format: fmt,
							status: "error",
							inputRows: impData.descriptor.rowCount,
							outputRows: 0,
							healthAfter: null,
							threatsDetected: threats,
							error: run.error?.reason ?? "run_failed",
						});
						continue;
					}
					const runManifest = (run.data as { manifest: VerifiedRunManifest })
						.manifest;
					const exp = await client.send("EXPORT", {
						runId: runManifest.runId,
						format: "csv",
						options: {},
					});
					const csvBytes =
						exp.status === "OK" && exp.data
							? (exp.data as { artifact?: { bytes?: Uint8Array } }).artifact
									?.bytes
							: undefined;
					results.push({
						id: itemId,
						filename: file.name,
						format: impData.descriptor.format,
						status: "ok",
						inputRows: impData.descriptor.rowCount,
						outputRows: runManifest.verifiedRowCount,
						healthAfter: runManifest.healthAfterRetained.score,
						threatsDetected: threats,
						cleanCsvBytes: csvBytes,
					});
				} catch (err) {
					results.push({
						id: itemId,
						filename: file.name,
						format: fmt,
						status: "error",
						inputRows: 0,
						outputRows: 0,
						healthAfter: null,
						threatsDetected: 0,
						error: err instanceof Error ? err.message : "batch_failed",
					});
				}
			}

			setBatchResults(results);
			setBatchRunning(false);
		},
		[plan, policy],
	);

	const downloadBatchCsv = useCallback(
		(idx: number) => {
			if (requireAi) {
				setStatusBanner({
					kind: "error",
					text:
						locale === "vi"
							? "Hãy mở và kiểm tra AI từng bảng trước khi xuất."
							: "Open each table and request AI review before export.",
				});
				return;
			}
			const item = batchResults[idx];
			if (!item?.cleanCsvBytes) return;
			const base = item.filename.replace(/\.[^.]+$/, "");
			triggerBrowserDownload(
				item.cleanCsvBytes,
				`${base}_cleaned.csv`,
				"text/csv;charset=utf-8",
			);
		},
		[batchResults, requireAi, locale],
	);

	const deleteSavedRecipe = useCallback(async (recipeId: string) => {
		await recipeStoreRef.current.remove(recipeId);
		const list = await recipeStoreRef.current.list();
		setRecipes(list.recipes);
	}, []);

	const allDiagnostics = useMemo(
		() => profileReport?.diagnostics ?? importDiagnostics,
		[profileReport, importDiagnostics],
	);

	const resetWorkspace = useCallback(async () => {
		abortPendingAiRequests(true);
		await clientRef.current?.send("RESET", {});
		draftSeqRef.current = 0;
		descriptorRef.current = null;
		manifestRef.current = null;
		setDescriptor(null);
		setProfileReport(null);
		setPreviewReport(null);
		setApprovalGrant(null);
		setManifest(null);
		pastStepsRef.current = [];
		futureStepsRef.current = [];
		planStepsRef.current = [];
		setCanUndo(false);
		setCanRedo(false);
		setAdvisorTab("suggestions");
		setPlan({ schemaVersion: 1, steps: [] });
		setRawGrid({ total: 0, rows: [], loading: false });
		setVerifiedGrid({ total: 0, rows: [], loading: false });
		setImportDiagnostics([]);
		setActiveFileName("");
		setPromptText("");
		setIntentResult(null);
		setAiResult(null);
		setExportDashboard(null);
		setRecipeDriftWarning(null);
		setStudySyncState({ status: "idle" });
		setStage("import");
	}, [abortPendingAiRequests, setStage]);

	const applyGridQuickAction = useCallback(
		async (
			columnId: string,
			action:
				| "trim"
				| "sanitize_formula"
				| "normalize_date"
				| "parse_currency"
				| "dedup"
				| "filter_null"
				| "fill_missing",
			cellValue?: string,
			goToPlan = false,
		) => {
			const id = `fix_${action}_${Date.now().toString().slice(-4)}`;
			const col = descriptor?.columns.find((c) => c.columnId === columnId);
			const samples = previewReport?.sampleRows ?? rawGrid.rows;
			if (action === "trim") {
				await appendSteps(
					[
						{
							id,
							enabled: true,
							op: "trim_and_case",
							columnId,
							nfc: true,
							trim: true,
							collapseSpaces: true,
							casing: "none",
							locale: policy.locale,
						},
					],
					goToPlan,
				);
			} else if (action === "sanitize_formula") {
				await appendSteps(
					[
						{
							id,
							enabled: true,
							op: "filter_rows",
							predicate: {
								kind: "compare",
								columnId,
								op: "neq",
								value: { tag: "text", value: cellValue ?? "=CMD()" },
							},
							unknownPolicy: "keep",
						},
					],
					goToPlan,
				);
			} else if (action === "normalize_date") {
				await appendSteps(
					[
						{
							id,
							enabled: true,
							op: "normalize_date",
							columnId,
							inputFormat: inferDateFormatFromSamples(
								samples,
								columnId,
								policy.locale,
							),
							onInvalid: "keep_and_flag",
						},
					],
					goToPlan,
				);
			} else if (action === "parse_currency") {
				const vals = samples.map((r) => r.values[columnId] ?? "");
				const isUsd = vals.some(
					(v) =>
						/\$|\bUSD\b/i.test(v) || /\d{1,3}(?:,\d{3})+\.\d{1,2}\b/.test(v),
				);
				const isEur = !isUsd && vals.some((v) => /€|\bEUR\b/i.test(v));
				await appendSteps(
					[
						{
							id,
							enabled: true,
							op: "parse_currency",
							columnId,
							locale: isUsd || isEur ? "en-US" : "vi-VN",
							currency: isEur ? "EUR" : isUsd ? "USD" : "VND",
							scale: isUsd || isEur ? 2 : 0,
							rounding: "half_up",
							onInvalid: "keep_and_flag",
						},
					],
					goToPlan,
				);
			} else if (action === "dedup") {
				await appendSteps(
					[
						{
							id,
							enabled: true,
							op: "deduplicate",
							mode: "key",
							columnIds: [columnId],
							keep: "first_source",
							incompleteKey: "keep",
						},
					],
					goToPlan,
				);
			} else if (action === "filter_null") {
				await appendSteps(
					[
						{
							id,
							enabled: true,
							op: "filter_rows",
							predicate: {
								kind: "null_check",
								columnId,
								op: "not_null",
							},
							unknownPolicy: "drop",
						},
					],
					goToPlan,
				);
			} else if (action === "fill_missing") {
				const isNum =
					col?.inferredType === "integer" || col?.inferredType === "decimal";
				await appendSteps(
					[
						{
							id,
							enabled: true,
							op: "fill_missing",
							columnId,
							source: isNum
								? { kind: "statistic", stat: "median", scale: 2 }
								: { kind: "literal", value: { tag: "text", value: "N/A" } },
						},
					],
					goToPlan,
				);
			}
		},
		[appendSteps, descriptor, policy.locale, previewReport, rawGrid.rows],
	);

	return {
		client: clientRef.current,
		locale,
		setLocale,
		theme,
		requestThemeSwitch,
		onboardingOpen,
		openOnboarding,
		closeOnboarding,
		showGuideStrip,
		setShowGuideStrip,
		reducedMotion,
		setReducedMotion,
		stage,
		setStage,
		exportEntranceFromResults,
		advisorTab,
		setAdvisorTab,
		descriptor,
		engineMode,
		activeFileName,
		importDiagnostics,
		allDiagnostics,
		policy,
		plan,
		profileReport,
		previewReport,
		approvalGrant,
		manifest,
		selectedOutlierMethod,
		rawGrid,
		verifiedGrid,
		selectedNodeId,
		setSelectedNodeId,
		ndvBundle,
		ndvOpen,
		setNdvOpen,
		detailsModalOpen,
		setDetailsModalOpen,
		needsInput,
		setNeedsInput,
		promptText,
		setPromptText,
		intentResult,
		optInAiCategorySample,
		setOptInAiCategorySample,
		pendingAiConsent,
		setPendingAiConsent,
		aiResult,
		exportDashboard,
		outliers,
		recipes,
		recipeWarning,
		studySyncState,
		studyBridgeHealth,
		activeChartSeries,
		lastExports,
		latestExportBytes,
		busyLabel,
		statusBanner,
		setStatusBanner,
		importFile,
		loadOfflineSample,
		resolveNeedsInput,
		refreshProfile,
		runPreview,
		appendSteps,
		commitPlanSteps,
		canUndo,
		canRedo,
		undoPlan,
		redoPlan,
		applyGridQuickAction,
		toggleStepEnabled,
		duplicateStep,
		removeStep,
		moveStep,
		updateBoundRules,
		applyOutlierFilter,
		applyWinsorizeStep,
		inspectNode,
		loadOutlierForColumn,
		analyzePromptLocal,
		openAiConsent,
		openDashboardAiConsent,
		applyLocalFallbackExportDashboard,
		confirmAiConsentAndSend,
		approveAndRun,
		refreshDefaultDashboardCharts,
		requireAi,
		setRequireAi,
		aiApproved,
		exportVerified,
		exportSqlScript,
		refreshStudyBridgeHealth,
		syncVerifiedToStudyAgent,
		saveCurrentPlanAsRecipe,
		applySavedRecipe,
		deleteSavedRecipe,
		recipeDriftWarning,
		exportRecipeFile,
		importRecipeFile,
		referenceTableMeta,
		loadReferenceTable,
		batchResults,
		batchRunning,
		runBatchFiles,
		downloadBatchCsv,
		searchRawRows,
		searchVerifiedRows,
		resetWorkspace,
	};
}

export type WorkspaceController = ReturnType<typeof useDataFlowWorkspace>;
