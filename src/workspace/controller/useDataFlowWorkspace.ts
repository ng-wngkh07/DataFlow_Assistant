import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AiPlanResponseSchema } from "../../domain/ai-responses.ts";
import type { BoundRule } from "../../domain/bound-rules.ts";
import {
	type ApprovalGrant,
	BUDGET_LIMITS,
	type ColumnDescriptor,
	createDefaultPolicy,
	createFault,
	type DiagnosticRecord,
	type Fault,
	type OutlierMethod,
	type Plan,
	type PlanStep,
	type PolicySnapshot,
	type PreviewReport,
	type ProfileReport,
	parseNaturalIntentRich,
	type SnapshotDescriptor,
	type VerifiedRunManifest,
} from "../../domain/index.ts";
import type { NodeBundleReport } from "../../planner/planner.ts";
import {
	createRecipeStore,
	extractRecipeFromPlan,
	type Recipe,
	rebindRecipeToColumns,
} from "../../storage/recipes.ts";
import {
	buildDashboardSeries,
	type ChartFamily,
	COLUMNAR_CHART_ROW_LIMIT,
	type DashboardChartSeries,
	type ViewFilterSpec,
} from "../../views/dashboard/series.ts";
import { DataFlowWorkerClient } from "../../worker/client.ts";
import { formatFaultMessage, type Locale, type ThemeMode } from "../i18n.ts";
import { buildOfflineSampleFile, type OfflineSampleId } from "../samples.ts";
import { captureDarkUiSnapshot } from "../vfx/captureDomSnapshot.ts";
import type { ThemeTransitionState } from "../vfx/ThemeTransitionOverlay.tsx";
import type {
	AdvisorTabId,
	AiGatewayResultState,
	ExportArtifactDownload,
	ExportFormatId,
	IntentFeedbackState,
	NeedsInputPromptState,
	OutlierSummaryCache,
	PagedGridState,
	PendingAiConsentState,
	StageId,
} from "./types.ts";

const THEME_STORAGE_KEY = "kndataflow_theme_v2";
const LOCALE_STORAGE_KEY = "kndataflow_locale_v2";
const REDUCED_MOTION_STORAGE_KEY = "kndataflow_reduced_motion_v2";

interface DashboardQuerySpec {
	runId: string;
	family: ChartFamily;
	xColumnId: string;
	yColumnId?: string;
	seriesColumnId?: string;
	aggregation?: "sum" | "mean" | "count";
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
			viewFilter: spec.viewFilter,
		});
	}
	return null;
}

function detectFileFormat(file: File): "csv" | "xlsx" | "json" {
	const name = file.name.toLowerCase();
	if (name.endsWith(".xlsx") || name.endsWith(".xls")) return "xlsx";
	if (name.endsWith(".json")) return "json";
	return "csv";
}

function triggerBrowserDownload(
	bytes: Uint8Array,
	fileName: string,
	mime: string,
) {
	const copy = new Uint8Array(bytes.byteLength);
	copy.set(bytes);
	const blob = new Blob([copy.buffer], { type: mime });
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

function buildFallbackAiStep(
	op: PlanStep["op"],
	columnId: string,
	seq: number,
	policy: PolicySnapshot,
): PlanStep | null {
	const id = `ai_${op}_${seq}`;
	if (op === "trim_and_case") {
		return {
			id,
			enabled: true,
			op,
			columnId,
			nfc: true,
			trim: true,
			collapseSpaces: true,
			casing: "none",
			locale: policy.locale,
		};
	}
	if (op === "deduplicate") {
		return {
			id,
			enabled: true,
			op,
			mode: "key",
			columnIds: [columnId],
			keep: "first_source",
			incompleteKey: "keep",
		};
	}
	if (op === "normalize_date") {
		return {
			id,
			enabled: true,
			op,
			columnId,
			inputFormat: "DMY",
			onInvalid: "keep_and_flag",
		};
	}
	if (op === "parse_currency") {
		return {
			id,
			enabled: true,
			op,
			columnId,
			locale: policy.locale,
			currency: "USD",
			scale: 2,
			rounding: "half_up",
			onInvalid: "keep_and_flag",
		};
	}
	if (op === "filter_rows") {
		return {
			id,
			enabled: true,
			op,
			predicate: { kind: "null_check", columnId, op: "not_null" },
			unknownPolicy: "keep",
		};
	}
	return null;
}

export function useDataFlowWorkspace(onSlashVisual?: () => void) {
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
		return "exorcist";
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

	const [transition, setTransition] = useState<ThemeTransitionState | null>(
		null,
	);
	const transitionCounterRef = useRef(0);
	const commitTimerRef = useRef<number | null>(null);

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
	const [outliers, setOutliers] = useState<OutlierSummaryCache>({
		byColumn: {},
		loadingColumnId: null,
	});
	const [recipes, setRecipes] = useState<Recipe[]>([]);
	const [recipeWarning, setRecipeWarning] = useState<Fault | null>(null);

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

	useEffect(() => {
		void recipeStoreRef.current.list().then((res) => {
			setRecipes(res.recipes);
			setRecipeWarning(res.warning ?? null);
		});
		return () => {
			if (commitTimerRef.current !== null) {
				window.clearTimeout(commitTimerRef.current);
			}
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
			if (commitTimerRef.current !== null) {
				window.clearTimeout(commitTimerRef.current);
				commitTimerRef.current = null;
			}
			const direction = nextTheme === "exorcist" ? "to-dark" : "to-light";
			const id = ++transitionCounterRef.current;

			if (reducedMotion) {
				setTransition({ id, direction, capturedSnapshot: null });
				setThemeState(nextTheme);
				return;
			}

			if (direction === "to-light") {
				const capturedSnapshot = captureDarkUiSnapshot();
				setTransition({ id, direction, capturedSnapshot });
				setThemeState(nextTheme);
				onSlashVisual?.();
			} else {
				setTransition({ id, direction });
				commitTimerRef.current = window.setTimeout(() => {
					setThemeState(nextTheme);
					commitTimerRef.current = null;
				}, 520);
			}
		},
		[theme, reducedMotion, onSlashVisual],
	);

	const clearTransition = useCallback((id: number) => {
		setTransition((prev) => (prev?.id === id ? null : prev));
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
		setApprovalGrant(null);
		setPreviewReport(null);
		setManifest(null);
		await client.send("INVALIDATE_DRAFT", { draftSeq });
		return draftSeq;
	}, [nextDraftSeq]);

	const loadRawRowsWindow = useCallback(
		async (limit = BUDGET_LIMITS.maxPreviewRows) => {
			const client = clientRef.current;
			if (!client) return;
			setRawGrid((prev) => ({ ...prev, loading: true }));
			try {
				const batchSize = 200;
				const first = await client.getRawPage(0, Math.min(batchSize, limit));
				if (!first) {
					setRawGrid({ total: 0, rows: [], loading: false });
					return;
				}
				const collected = [...first.rows];
				const targetTotal = Math.min(first.total, limit);
				for (let off = collected.length; off < targetTotal; off += batchSize) {
					const next = await client.getRawPage(
						off,
						Math.min(batchSize, targetTotal - off),
					);
					if (!next || next.rows.length === 0) break;
					collected.push(...next.rows);
				}
				setRawGrid({ total: first.total, rows: collected, loading: false });
			} catch {
				setRawGrid((prev) => ({ ...prev, loading: false }));
			}
		},
		[],
	);

	const refreshProfile = useCallback(
		async (nextPolicy: PolicySnapshot) => {
			const client = clientRef.current;
			if (!client) return null;
			const res = await client.send("PROFILE", { policy: nextPolicy });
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
			const format = detectFileFormat(file);
			setBusyLabel(
				locale === "vi"
					? `Đang đọc ${file.name}...`
					: `Importing ${file.name}...`,
			);
			setStatusBanner(null);
			setNeedsInput(null);
			setAiResult(null);
			setIntentResult(null);

			try {
				const buf = new Uint8Array(await file.arrayBuffer());
				const res = await client.send("IMPORT", {
					file,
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

				setDescriptor(payload.descriptor);
				setEngineMode(payload.engineMode ?? "canonical_memory");
				setImportDiagnostics(payload.importDiagnostics ?? []);
				setActiveFileName(file.name);
				setPolicy(freshPolicy);
				draftSeqRef.current = 0;
				setPlan({ schemaVersion: 1, steps: [] });
				setPreviewReport(null);
				setApprovalGrant(null);
				setManifest(null);
				setVerifiedGrid({ total: 0, rows: [], loading: false });
				setSelectedNodeId("source_raw");
				setOutliers({ byColumn: {}, loadingColumnId: null });
				if (defaultGoal) setPromptText(defaultGoal);

				await Promise.all([
					refreshProfile(freshPolicy),
					loadRawRowsWindow(BUDGET_LIMITS.maxPreviewRows),
				]);

				setStatusBanner({
					kind: "success",
					text:
						locale === "vi"
							? `Đã nạp ${payload.descriptor.rowCount.toLocaleString()} dòng × ${payload.descriptor.columns.length} cột tại máy (${payload.engineMode ?? "canonical_memory"}).`
							: `Imported ${payload.descriptor.rowCount.toLocaleString()} rows × ${payload.descriptor.columns.length} columns locally.`,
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
		[locale, policy.timezone, refreshProfile, loadRawRowsWindow],
	);

	const loadOfflineSample = useCallback(
		async (sampleId: OfflineSampleId) => {
			const { file, descriptor: sampleMeta } = buildOfflineSampleFile(sampleId);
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
		async (nextSteps: PlanStep[], goToPlan = false) => {
			const nextPlan: Plan = { schemaVersion: 1, steps: nextSteps };
			setPlan(nextPlan);
			if (goToPlan) setStage("plan");
			const seq = await invalidateDraftFence();
			await runPreview(nextPlan, policy, seq);
		},
		[invalidateDraftFence, policy, runPreview, setStage],
	);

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
						: null;
			const hi =
				method === "CUSTOM"
					? (customHigh ?? null)
					: method === "TUKEY_IQR"
						? (entry?.summary.tukeyUpper ?? null)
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
			const payload = await client.buildAiConsentPayload({
				language: locale,
				goals: [goalText.trim() || "clean data quality issues"],
				includeCategoryColumns: optInAiCategorySample
					? descriptor.columns
							.filter((c) => c.inferredRole === "category")
							.slice(0, 3)
							.map((c) => c.columnId)
					: [],
			});
			if (!payload) return;
			setPendingAiConsent({
				kind: "plan",
				goal: goalText,
				includeCategoryColumns: optInAiCategorySample,
				previewPayload: payload as unknown as Record<string, unknown>,
			});
		},
		[descriptor, locale, optInAiCategorySample],
	);

	const confirmAiConsentAndSend = useCallback(async () => {
		if (!pendingAiConsent || !descriptor) return;
		const consent = pendingAiConsent;
		setPendingAiConsent(null);

		const localParse = parseNaturalIntentRich(
			consent.goal,
			descriptor.columns,
			profileReport?.diagnostics ?? importDiagnostics,
			policy,
			{
				seqStart: plan.steps.length + 1,
				sampleRows: previewReport?.sampleRows ?? rawGrid.rows,
				existingSteps: plan.steps,
			},
		);

		const mapped = localParse.steps.slice(0, 6).map((step, i) => {
			const colId =
				"columnId" in step
					? step.columnId
					: "columnIds" in step
						? step.columnIds?.[0]
						: descriptor.columns[0]?.columnId;
			const col = descriptor.columns.find((c) => c.columnId === colId);
			const alias = `p${Math.max(1, Math.min(40, (col?.ordinal ?? 0) + 1))}`;
			return {
				op: step.op,
				columnAlias: alias,
				columnId: col?.columnId,
				columnLabel: col?.displayLabel,
				reasonCode: `LOCAL_SYNTH_${i + 1}`,
				step,
			};
		});

		const validated = AiPlanResponseSchema.safeParse({
			version: 1,
			requestId: `ai-${Date.now()}`,
			proposalId: `prop-${Date.now()}`,
			origin: "local_fallback",
			suggestions: mapped.map((m) => ({
				op: m.op,
				columnAlias: m.columnAlias,
				reasonCode: m.reasonCode,
			})),
			clarifications: localParse.unmatchedClauses.map((u) => u.clause),
			providerAttempts: 0,
		});

		const draftCols: Record<string, ColumnDescriptor> = {};
		descriptor.columns.forEach((c, idx) => {
			draftCols[`p${idx + 1}`] = c;
		});

		const materialized = mapped.map((item) => {
			if (item.step) return item;
			const fallbackStep = buildFallbackAiStep(
				item.op as PlanStep["op"],
				draftCols[item.columnAlias]?.columnId ??
					descriptor.columns[0]?.columnId ??
					"c1",
				plan.steps.length + 1,
				policy,
			);
			return { ...item, step: fallbackStep ?? undefined };
		});

		setAiResult({
			origin: validated.success ? validated.data.origin : "local_fallback",
			proposalId: validated.success ? validated.data.proposalId : "local-prop",
			suggestions: materialized,
			clarifications: validated.success ? validated.data.clarifications : [],
			noteVi:
				"Payload ẩn danh đã được kiểm duyệt và xử lý bằng bộ suy luận AI cục bộ (0 dữ liệu thô qua mạng).",
			noteEn:
				"Anonymized schema payload reviewed and synthesized locally (0 raw rows transmitted).",
		});
	}, [
		pendingAiConsent,
		descriptor,
		profileReport,
		importDiagnostics,
		policy,
		plan.steps,
		previewReport,
		rawGrid.rows,
	]);

	const loadVerifiedRowsWindow = useCallback(async (runId: string) => {
		const client = clientRef.current;
		if (!client) return;
		setVerifiedGrid((prev) => ({ ...prev, loading: true }));
		try {
			const first = await client.getVerifiedPage(runId, 0, 200);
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
			setVerifiedGrid({ total: first.total, rows, loading: false });
		} catch {
			setVerifiedGrid((prev) => ({ ...prev, loading: false }));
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
				columns.find((c) => c.inferredRole === "category") ??
				nonIdText.find((c) =>
					/region|status|category|type/i.test(c.displayLabel),
				) ??
				nonIdText[0] ??
				columns.find((c) => c.inferredType === "text") ??
				columns[0];
			if (!catCol) return;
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
		[],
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
				setManifest(verified);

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

	const exportVerified = useCallback(
		async (format: ExportFormatId, rejectedStepId?: string) => {
			const client = clientRef.current;
			if (!client || !manifest) return false;
			setBusyLabel(
				locale === "vi"
					? `Đang xuất tệp .${format}...`
					: `Exporting .${format}...`,
			);
			try {
				const res = await client.send("EXPORT", {
					runId: manifest.runId,
					format: rejectedStepId ? "csv" : format,
					options: {
						formulaEscape: true,
						...(rejectedStepId ? { rejectedStepId } : {}),
					},
				});
				if (res.status !== "OK" || !res.data) {
					setStatusBanner({
						kind: "error",
						text: res.error
							? formatFaultMessage(res.error, locale)
							: "Export failed",
					});
					setBusyLabel(null);
					return false;
				}
				const artifact = res.data as {
					bytes: Uint8Array;
					writtenDataRows?: number;
				};
				const rowCount =
					typeof artifact.writtenDataRows === "number"
						? artifact.writtenDataRows
						: manifest.verifiedRowCount;
				const base = stripExt(activeFileName);
				const outName = rejectedStepId
					? `${base}_rejected_${rejectedStepId}.csv`
					: `${base}_verified.${format}`;
				const mimeMap: Record<ExportFormatId, string> = {
					csv: "text/csv;charset=utf-8",
					xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
					json: "application/json;charset=utf-8",
					html: "text/html;charset=utf-8",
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
						err instanceof Error
							? err.message
							: locale === "vi"
								? "Không thể hoàn tất xuất tệp."
								: "Export failed.",
				});
				setBusyLabel(null);
				return false;
			}
		},
		[manifest, locale, activeFileName],
	);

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
			await commitPlanSteps(rebound.plan.steps, true);
		},
		[descriptor, commitPlanSteps],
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
		await clientRef.current?.send("RESET", {});
		draftSeqRef.current = 0;
		setDescriptor(null);
		setProfileReport(null);
		setPreviewReport(null);
		setApprovalGrant(null);
		setManifest(null);
		setPlan({ schemaVersion: 1, steps: [] });
		setRawGrid({ total: 0, rows: [], loading: false });
		setVerifiedGrid({ total: 0, rows: [], loading: false });
		setImportDiagnostics([]);
		setActiveFileName("");
		setPromptText("");
		setIntentResult(null);
		setAiResult(null);
		setStage("import");
	}, [setStage]);

	return {
		client: clientRef.current,
		locale,
		setLocale,
		theme,
		requestThemeSwitch,
		transition,
		clearTransition,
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
		outliers,
		recipes,
		recipeWarning,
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
		toggleStepEnabled,
		duplicateStep,
		removeStep,
		moveStep,
		updateBoundRules,
		applyOutlierFilter,
		inspectNode,
		loadOutlierForColumn,
		analyzePromptLocal,
		openAiConsent,
		confirmAiConsentAndSend,
		approveAndRun,
		refreshDefaultDashboardCharts,
		exportVerified,
		saveCurrentPlanAsRecipe,
		applySavedRecipe,
		deleteSavedRecipe,
		resetWorkspace,
	};
}

export type WorkspaceController = ReturnType<typeof useDataFlowWorkspace>;
