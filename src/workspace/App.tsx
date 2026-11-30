import {
	AlertCircle,
	BarChart3,
	CheckCircle2,
	Download,
	FileCode2,
	FileSpreadsheet,
	FileText,
	Globe,
	type Layers,
	Moon,
	RotateCcw,
	ShieldCheck,
	StopCircle,
	Sun,
	Workflow,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	AiPlanResponseSchema,
	AiSuggestOutlierResponseSchema,
} from "../domain/ai-responses.ts";
import {
	type ApprovalGrant,
	BUDGET_LIMITS,
	buildConsentOutlierSuggestPayload,
	buildDiagnosticQuickFix,
	createDefaultPolicy,
	createFault,
	type DiagnosticRecord,
	evaluateSortedBounds,
	type Fault,
	type OutlierSummary,
	type Plan,
	type PlanStep,
	type PolicySnapshot,
	type PreviewReport,
	type PreviewRowSample,
	type ProfileReport,
	parseNaturalIntentToSteps,
	type SnapshotDescriptor,
	type UnknownPolicy,
	type VerifiedRunManifest,
} from "../domain/index.ts";
import {
	createRecipeStore,
	extractRecipeFromPlan,
	type Recipe,
	rebindRecipeToColumns,
} from "../storage/recipes.ts";
import type {
	ChartFamily,
	DashboardChartSeries,
	ViewFilterSpec,
} from "../views/dashboard/series.ts";
import {
	type BuiltAiConsentData,
	DataFlowWorkerClient,
	type NodeBundleData,
	type VerifiedPageData,
} from "../worker/client.ts";
import { createAiDraftStep } from "./ai-draft-step.ts";
import { AiConsentModal } from "./components/AiConsentModal.tsx";
import type { AiSuggestionResult } from "./components/AiSuggestionResult.tsx";
import { DashboardPanel } from "./components/DashboardPanel.tsx";
import { type ColumnQuickAction, DataGrid } from "./components/DataGrid.tsx";
import {
	ImportStage,
	type NeedsInputContext,
} from "./components/ImportStage.tsx";
import { NodeDetailsModal } from "./components/NodeDetailsModal.tsx";
import { PlanStage } from "./components/PlanStage.tsx";
import { formatFaultMessage, type Locale, type ThemeMode, t } from "./i18n.ts";

type StageId = "import" | "plan" | "verify" | "export";

const SAMPLE_F04_CSV = [
	"ma,ngay,luong,khu_vuc",
	"0012,13/02/2026,2,HN",
	'"0012 ",14/02/2026,10,HN',
	"0007,03/04/2026,,SG",
	"0009,31/02/2026,,DN",
].join("\n");

function buildSampleF06Csv(): string {
	const header = "id,seq,region,note";
	const regions = ["HN", "SG", "DN", "HP"];
	const lines = Array.from({ length: 1250 }, (_, idx) => {
		const n = idx + 1;
		const id = String(n).padStart(4, "0");
		const reg = regions[idx % regions.length] ?? "HN";
		const note = n === 51 ? "=CMD()" : `Đơn hàng ${n}`;
		return `${id},${n},${reg},${note}`;
	});
	return [header, ...lines].join("\n");
}

export function App() {
	const [locale, setLocale] = useState<Locale>("vi");
	const [theme, setTheme] = useState<ThemeMode>("daylight");
	const [stage, setStage] = useState<StageId>("import");
	const [importTab, setImportTab] = useState<"diagnostics" | "columns" | "raw">(
		"diagnostics",
	);
	const [planTab, setPlanTab] = useState<
		"advisor" | "palette" | "gallery" | "tools"
	>("advisor");
	const [welcomeGoal, setWelcomeGoal] = useState("");
	const [verifyTab, setVerifyTab] = useState<
		"dashboard" | "audit" | "clean" | "aggregates"
	>("dashboard");

	const clientRef = useRef<DataFlowWorkerClient | null>(null);
	const recipeStoreRef = useRef(createRecipeStore());
	const objectUrlsRef = useRef<string[]>([]);

	const [busy, setBusy] = useState(false);
	const [descriptor, setDescriptor] = useState<SnapshotDescriptor | null>(null);
	const [profile, setProfile] = useState<ProfileReport | null>(null);
	const [policy, setPolicy] = useState<PolicySnapshot>(() =>
		createDefaultPolicy(),
	);
	const [planSteps, setPlanSteps] = useState<PlanStep[]>([]);
	const [undoStack, setUndoStack] = useState<PlanStep[][]>([]);
	const [redoStack, setRedoStack] = useState<PlanStep[][]>([]);
	const [selectedStepId, setSelectedStepId] = useState<string | null>(null);

	const [preview, setPreview] = useState<PreviewReport | null>(null);
	const [nodePreview, setNodePreview] = useState<PreviewReport | null>(null);
	const [nodePreviewLoading, setNodePreviewLoading] = useState(false);
	const [ndvState, setNdvState] = useState<{
		open: boolean;
		nodeId: string | null;
		initialRightTab: "output" | "rejected";
		bundle: NodeBundleData | null;
		loading: boolean;
	}>({
		open: false,
		nodeId: null,
		initialRightTab: "output",
		bundle: null,
		loading: false,
	});
	const [autoPreview, setAutoPreview] = useState(true);
	const [approval, setApproval] = useState<ApprovalGrant | null>(null);
	const [confirmEmpty, setConfirmEmpty] = useState(false);
	const [verifiedManifest, setVerifiedManifest] =
		useState<VerifiedRunManifest | null>(null);

	const [rawRows, setRawRows] = useState<PreviewRowSample[]>([]);
	const [rawTotal, setRawTotal] = useState(0);
	const [rawPage, setRawPage] = useState(0);
	const [rawFilterRids, setRawFilterRids] = useState<number[] | undefined>(
		undefined,
	);
	const [activeFilterLabel, setActiveFilterLabel] = useState<string | null>(
		null,
	);

	const [verifiedPageData, setVerifiedPageData] =
		useState<VerifiedPageData | null>(null);
	const [verifiedPage, setVerifiedPage] = useState(0);

	const [statusMessage, setStatusMessage] = useState<string>("");
	const [activeFault, setActiveFault] = useState<Fault | null>(null);
	const [needsInput, setNeedsInput] = useState<NeedsInputContext | null>(null);

	const [recipes, setRecipes] = useState<Recipe[]>([]);
	const [storageWarning, setStorageWarning] = useState<string | null>(null);

	const [selectedOutlierColId, setSelectedOutlierColId] = useState<string>("");
	const [outlierData, setOutlierData] = useState<{
		columnId: string;
		columnLabel: string;
		summary: OutlierSummary;
		sortedFinite: number[];
		unknownCount: number;
	} | null>(null);

	const [aiConsent, setAiConsent] = useState<
		| (
				| ({ endpoint: "/api/plan" } & BuiltAiConsentData)
				| ({ endpoint: "/api/suggest" } & ReturnType<
						typeof buildConsentOutlierSuggestPayload
				  >)
		  )
		| null
	>(null);
	const aiSession = useRef(0);
	const addingAiStep = useRef(false);
	const [aiSuggestion, setAiSuggestion] = useState<AiSuggestionResult | null>(
		null,
	);
	const [exportLog, setExportLog] = useState<string[]>([]);

	useEffect(() => {
		document.documentElement.setAttribute("data-theme", theme);
		document.documentElement.lang = locale;
	}, [theme, locale]);

	useEffect(() => {
		const client = new DataFlowWorkerClient();
		clientRef.current = client;
		recipeStoreRef.current.list().then((res) => {
			setRecipes(res.recipes);
			if (res.warning) setStorageWarning(res.warning.code);
		});
		return () => {
			for (const u of objectUrlsRef.current) URL.revokeObjectURL(u);
			objectUrlsRef.current = [];
			client.dispose();
			clientRef.current = null;
		};
	}, []);

	const revokeDownloadUrls = useCallback(() => {
		for (const u of objectUrlsRef.current) URL.revokeObjectURL(u);
		objectUrlsRef.current = [];
	}, []);

	const loadRawPage = useCallback(
		async (page: number, filterRids?: number[]) => {
			const client = clientRef.current;
			if (!client) return;
			const res = await client.getRawPage(page * 50, 50, filterRids);
			if (res) {
				setRawRows(res.rows);
				setRawTotal(res.total);
				setRawPage(page);
			}
		},
		[],
	);

	const loadOutlierForColumn = useCallback(
		async (
			colId: string,
			cols: readonly SnapshotDescriptor["columns"][number][],
		) => {
			const client = clientRef.current;
			if (!client) return;
			const col = cols.find((c) => c.columnId === colId);
			if (!col) return;
			setSelectedOutlierColId(colId);
			const outRes = await client.getOutlierSummary(colId);
			if (outRes) {
				setOutlierData({
					columnId: colId,
					columnLabel: col.displayLabel,
					...outRes,
				});
			}
		},
		[],
	);

	const invalidateDraftOnWorker = useCallback(
		async (keepPlanSuggestions = false) => {
			setAiConsent(null);
			setAiSuggestion((current) =>
				keepPlanSuggestions && current?.kind === "plan" ? current : null,
			);
			setPreview(null);
			setApproval(null);
			setConfirmEmpty(false);
			if (clientRef.current && descriptor) {
				return clientRef.current.send("INVALIDATE_DRAFT", {});
			}
		},
		[descriptor],
	);

	const runImport = useCallback(
		async (
			source: {
				format: "csv" | "xlsx" | "json";
				file?: File;
				bytes?: Uint8Array;
			},
			extraOptions: Record<string, unknown> = {},
		) => {
			const client = clientRef.current;
			if (!client) return;

			aiSession.current += 1;
			setAiConsent(null);
			setAiSuggestion(null);
			revokeDownloadUrls();
			setBusy(true);
			setActiveFault(null);
			setNeedsInput(null);
			setRawFilterRids(undefined);
			setActiveFilterLabel(null);
			setStatusMessage(
				locale === "vi"
					? "Đang nạp và kiểm tra 4 cổng..."
					: "Running 4-gate import...",
			);

			try {
				const impRes = await client.send("IMPORT", {
					format: source.format,
					...(source.file ? { file: source.file } : { bytes: source.bytes }),
					options: extraOptions,
				});

				if (impRes.status === "NEEDS_INPUT") {
					const d = impRes.data as
						| {
								availableSheets?: string[];
								candidateTables?: string[];
								candidates?: NeedsInputContext["csvCandidates"];
								fault?: Fault;
						  }
						| undefined;
					setNeedsInput({
						format: source.format,
						file: source.file,
						bytes: source.bytes,
						availableSheets: d?.availableSheets,
						candidateTables: d?.candidateTables,
						csvCandidates: d?.candidates,
					});
					if (d?.fault) setActiveFault(d.fault);
					setStatusMessage(
						locale === "vi"
							? "Cần bạn chọn cách đọc bảng để tiếp tục."
							: "Layout selection required to continue.",
					);
					return;
				}

				if (impRes.status !== "OK") {
					setActiveFault(impRes.error ?? null);
					setStatusMessage("");
					return;
				}

				const data = impRes.data as {
					descriptor: SnapshotDescriptor;
					importDiagnostics: DiagnosticRecord[];
				};

				setDescriptor(data.descriptor);
				setImportTab("diagnostics");
				setPlanTab("advisor");
				setPlanSteps([]);
				setSelectedStepId(null);
				setPreview(null);
				setApproval(null);
				setVerifiedManifest(null);
				setVerifiedPageData(null);
				setOutlierData(null);
				setExportLog([]);

				const freshPolicy = createDefaultPolicy();
				setPolicy(freshPolicy);

				const profRes = await client.send("PROFILE", { policy: freshPolicy });
				if (profRes.status === "OK") {
					setProfile(profRes.data as ProfileReport);
				}

				await loadRawPage(0);

				const numCol =
					data.descriptor.columns.find(
						(c) =>
							c.inferredRole !== "id" &&
							(c.inferredType === "integer" || c.inferredType === "decimal"),
					) ??
					data.descriptor.columns.find(
						(c) => c.inferredType === "integer" || c.inferredType === "decimal",
					);
				if (numCol) {
					await loadOutlierForColumn(numCol.columnId, data.descriptor.columns);
				}

				setStatusMessage(
					locale === "vi"
						? `Đã nạp thành công ${data.descriptor.rowCount.toLocaleString()} dòng × ${data.descriptor.columns.length} cột.`
						: `Loaded ${data.descriptor.rowCount.toLocaleString()} rows × ${data.descriptor.columns.length} columns.`,
				);
				return data.descriptor;
			} finally {
				setBusy(false);
			}
		},
		[locale, loadOutlierForColumn, loadRawPage, revokeDownloadUrls],
	);

	const handleFileSelected = (file: File) => {
		const suffix = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
		const format = suffix.slice(1);
		if (format !== "csv" && format !== "xlsx" && format !== "json") {
			setNeedsInput(null);
			setStatusMessage("");
			setActiveFault(
				createFault({
					code: "INPUT_UNSUPPORTED",
					family: "IMP01",
					reason: "unsupported_format",
					phase: "IMPORT",
				}),
			);
			return;
		}
		void runImport({ format, file });
	};

	const handlePolicyChange = async (nextPolicy: PolicySnapshot) => {
		setPolicy(nextPolicy);
		await invalidateDraftOnWorker();
		if (clientRef.current && descriptor) {
			const profRes = await clientRef.current.send("PROFILE", {
				policy: nextPolicy,
			});
			if (profRes.status === "OK") setProfile(profRes.data as ProfileReport);
		}
	};

	const handleReset = async () => {
		aiSession.current += 1;
		setAiConsent(null);
		setAiSuggestion(null);
		revokeDownloadUrls();
		await clientRef.current?.send("RESET", {});
		setDescriptor(null);
		setProfile(null);
		setPlanSteps([]);
		setUndoStack([]);
		setRedoStack([]);
		setSelectedStepId(null);
		setPreview(null);
		setNodePreview(null);
		setNdvState({
			open: false,
			nodeId: null,
			initialRightTab: "output",
			bundle: null,
			loading: false,
		});
		setApproval(null);
		setVerifiedManifest(null);
		setVerifiedPageData(null);
		setRawRows([]);
		setRawTotal(0);
		setOutlierData(null);
		setActiveFault(null);
		setNeedsInput(null);
		setExportLog([]);
		setStage("import");
		setWelcomeGoal("");
		setStatusMessage(
			locale === "vi"
				? "Đã đặt lại phiên làm việc. Các Recipe đã lưu vẫn được giữ nguyên."
				: "Session reset. Saved recipes preserved.",
		);
	};

	const commitStepsChange = useCallback(
		async (
			nextSteps: PlanStep[],
			nextSelectedId?: string | null,
			keepPlanSuggestions = false,
		) => {
			const client = clientRef.current;
			const session = aiSession.current;
			const invalidation = invalidateDraftOnWorker(keepPlanSuggestions);
			const pending = client?.getState();
			const response = await invalidation;
			if (keepPlanSuggestions) {
				const current = client?.getState();
				if (
					!pending ||
					!current ||
					session !== aiSession.current ||
					current.generation !== pending.generation ||
					current.epoch !== pending.epoch ||
					current.revision !== pending.revision ||
					current.draftSeq !== pending.draftSeq
				) {
					return false;
				}
				if (response?.status !== "OK") {
					setActiveFault(response?.error ?? null);
					return false;
				}
			}
			setUndoStack((prev) => [...prev.slice(-29), planSteps]);
			setRedoStack([]);
			setPlanSteps(nextSteps);
			setNodePreview(null);
			if (nextSelectedId !== undefined) {
				setSelectedStepId(nextSelectedId);
			}
			return true;
		},
		[invalidateDraftOnWorker, planSteps],
	);

	const handleUndo = useCallback(async () => {
		if (undoStack.length === 0) return;
		const previous = undoStack[undoStack.length - 1];
		if (!previous) return;
		await invalidateDraftOnWorker(true);
		setUndoStack((prev) => prev.slice(0, -1));
		setRedoStack((prev) => [...prev.slice(-29), planSteps]);
		setPlanSteps(previous);
		setNodePreview(null);
	}, [invalidateDraftOnWorker, planSteps, undoStack]);

	const handleRedo = useCallback(async () => {
		if (redoStack.length === 0) return;
		const next = redoStack[redoStack.length - 1];
		if (!next) return;
		await invalidateDraftOnWorker(true);
		setRedoStack((prev) => prev.slice(0, -1));
		setUndoStack((prev) => [...prev.slice(-29), planSteps]);
		setPlanSteps(next);
		setNodePreview(null);
	}, [invalidateDraftOnWorker, planSteps, redoStack]);

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			const tag = (e.target as HTMLElement | null)?.tagName;
			if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
				e.preventDefault();
				if (e.shiftKey) void handleRedo();
				else void handleUndo();
			} else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
				e.preventDefault();
				void handleRedo();
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [handleUndo, handleRedo]);

	const handleInspectNode = useCallback(
		async (nodeId: string) => {
			const client = clientRef.current;
			if (!client || !descriptor) return;
			setNodePreviewLoading(true);
			const res = await client.previewAtNode(
				{ schemaVersion: 1, steps: planSteps },
				policy,
				nodeId,
			);
			setNodePreview(res);
			setNodePreviewLoading(false);
		},
		[descriptor, planSteps, policy],
	);

	const loadNdvBundle = useCallback(
		async (nodeId: string, overrideSteps?: PlanStep[]) => {
			const client = clientRef.current;
			if (!client || !descriptor) return;
			setNdvState((prev) => ({ ...prev, loading: true }));
			const bundle = await client.previewNodeBundle(
				{ schemaVersion: 1, steps: overrideSteps ?? planSteps },
				policy,
				nodeId,
			);
			setNdvState((prev) => ({ ...prev, bundle, loading: false }));
		},
		[descriptor, planSteps, policy],
	);

	const handleOpenNdv = useCallback(
		(nodeId: string, initialRightTab: "output" | "rejected" = "output") => {
			setSelectedStepId(nodeId);
			setNdvState({
				open: true,
				nodeId,
				initialRightTab,
				bundle: null,
				loading: true,
			});
			void loadNdvBundle(nodeId);
		},
		[loadNdvBundle],
	);

	const handleColumnQuickAction = async (
		columnId: string,
		action: ColumnQuickAction,
	) => {
		if (!descriptor) return;
		const col = descriptor.columns.find((c) => c.columnId === columnId);
		if (!col) return;
		const seq = planSteps.length + 1;
		const suffix = `${seq}_${Date.now().toString(36).slice(-3)}`;
		let step: PlanStep;

		if (action === "trim") {
			step = {
				id: `col_trim_${suffix}`,
				enabled: true,
				op: "trim_and_case",
				columnId,
				nfc: true,
				trim: true,
				collapseSpaces: true,
				casing: "none",
				locale: policy.locale,
			};
		} else if (action === "fill_missing") {
			const isNum =
				col.inferredType === "integer" || col.inferredType === "decimal";
			step = {
				id: `col_fill_${suffix}`,
				enabled: true,
				op: "fill_missing",
				columnId,
				source: isNum
					? { kind: "statistic", stat: "median", scale: 2 }
					: { kind: "literal", value: { tag: "text", value: "N/A" } },
			};
		} else if (action === "normalize_date") {
			step = {
				id: `col_date_${suffix}`,
				enabled: true,
				op: "normalize_date",
				columnId,
				inputFormat: policy.locale === "en-US" ? "MDY" : "DMY",
				onInvalid: "keep_and_flag",
			};
		} else if (action === "parse_currency") {
			step = {
				id: `col_curr_${suffix}`,
				enabled: true,
				op: "parse_currency",
				columnId,
				locale: policy.locale,
				currency: policy.locale === "vi-VN" ? "VND" : "USD",
				scale: policy.locale === "vi-VN" ? 0 : 2,
				rounding: "half_up",
				onInvalid: "keep_and_flag",
			};
		} else if (action === "filter_gt") {
			const isNum =
				col.inferredType === "integer" || col.inferredType === "decimal";
			step = {
				id: `col_flt_${suffix}`,
				enabled: true,
				op: "filter_rows",
				predicate: isNum
					? {
							kind: "compare",
							columnId,
							op: "gt",
							value: { tag: "integer", value: "0" },
						}
					: { kind: "null_check", columnId, op: "not_null" },
				unknownPolicy: "keep",
			};
		} else if (action === "extract_code") {
			step = {
				id: `col_ext_${suffix}`,
				enabled: true,
				op: "extract_code_pattern",
				sourceColumnId: columnId,
				targetColumnId: `d_code_${seq}`,
				targetLabel: `${col.displayLabel}_part`,
				strategy: { kind: "split", delimiter: "-", index: 0 },
			};
		} else {
			step = {
				id: `col_ren_${suffix}`,
				enabled: true,
				op: "rename_column",
				columnId,
				newLabel: `${col.displayLabel}_clean`,
			};
		}
		await handleAddStep(step);
	};

	const handleAddStep = async (step: PlanStep, insertAfterIndex?: number) => {
		let next: PlanStep[];
		if (
			insertAfterIndex !== undefined &&
			insertAfterIndex >= -1 &&
			insertAfterIndex < planSteps.length
		) {
			next = [...planSteps];
			next.splice(insertAfterIndex + 1, 0, step);
		} else {
			next = [...planSteps, step];
		}
		await commitStepsChange(next, step.id);
		setStage("plan");
	};

	const handleAddAiStep = async (step: PlanStep) => {
		if (
			busy ||
			addingAiStep.current ||
			aiSuggestion?.kind !== "plan" ||
			!aiSuggestion.suggestions.some((item) => item.draftStep === step) ||
			planSteps.some((item) => item.id === step.id) ||
			planSteps.length >= BUDGET_LIMITS.maxPlanSteps
		) {
			return;
		}
		addingAiStep.current = true;
		try {
			await commitStepsChange([...planSteps, step], step.id, true);
		} finally {
			addingAiStep.current = false;
		}
	};

	const handleApplyStepsBatch = async (
		stepsToAdd: PlanStep[],
		summaryText: string,
	) => {
		if (stepsToAdd.length === 0) return;
		const next = [...planSteps, ...stepsToAdd];
		await commitStepsChange(
			next,
			stepsToAdd[stepsToAdd.length - 1]?.id ?? null,
		);
		setStatusMessage(summaryText);
		setStage("plan");
	};

	const handleUpdateStep = async (updated: PlanStep) => {
		const next = planSteps.map((s) => (s.id === updated.id ? updated : s));
		await commitStepsChange(next);
	};

	const handleMoveStep = async (idx: number, direction: -1 | 1) => {
		const target = idx + direction;
		if (target < 0 || target >= planSteps.length) return;
		const copy = [...planSteps];
		const a = copy[idx];
		const b = copy[target];
		if (a && b) {
			copy[idx] = b;
			copy[target] = a;
		}
		await commitStepsChange(copy);
	};

	const handleToggleStep = async (stepId: string) => {
		const next = planSteps.map((s) =>
			s.id === stepId ? { ...s, enabled: s.enabled === false } : s,
		);
		await commitStepsChange(next);
	};

	const handleDuplicateStep = async (stepId: string) => {
		const idx = planSteps.findIndex((s) => s.id === stepId);
		const orig = planSteps[idx];
		if (!orig) return;
		const cloned: PlanStep = {
			...orig,
			id: `${orig.op.slice(0, 6)}_copy_${Date.now().toString(36).slice(-4)}`,
		};
		const next = [...planSteps];
		next.splice(idx + 1, 0, cloned);
		await commitStepsChange(next, cloned.id);
	};

	const handleRemoveStep = async (stepId: string) => {
		const next = planSteps.filter((s) => s.id !== stepId);
		await commitStepsChange(next, selectedStepId === stepId ? null : undefined);
	};

	const handleQuickFixDiagnostic = async (diag: DiagnosticRecord) => {
		if (!descriptor) return;
		const step = buildDiagnosticQuickFix(
			diag,
			descriptor.columns,
			policy,
			planSteps.length + 1,
		);
		if (step) {
			await handleAddStep(step);
		}
	};

	const handleOpenAiConsent = async (optInCategoryCols: string[]) => {
		const client = clientRef.current;
		if (!client || !descriptor) return;
		const session = aiSession.current;
		const { draftSeq } = client.getState();
		const built = await client.buildAiConsentPayload({
			language: locale,
			goals: ["clean_duplicates", "trim_text", "handle_missing"],
			includeCategoryColumns: optInCategoryCols,
		});
		if (
			built &&
			session === aiSession.current &&
			draftSeq === client.getState().draftSeq
		)
			setAiConsent({ endpoint: "/api/plan", ...built });
	};

	const handleOutlierAiConsent = () => {
		if (
			!outlierData ||
			!descriptor ||
			outlierData.columnId !== selectedOutlierColId
		)
			return;
		const index = descriptor.columns.findIndex(
			(col) => col.columnId === outlierData.columnId,
		);
		if (index < 0 || index >= 40) return;
		const { summary, sortedFinite, unknownCount } = outlierData;
		const ratio = (lower: number | null, upper: number | null) =>
			summary.n > 0
				? evaluateSortedBounds(sortedFinite, unknownCount, lower, upper)
						.removedCount / summary.n
				: 0;
		setAiConsent({
			endpoint: "/api/suggest",
			...buildConsentOutlierSuggestPayload({
				language: locale,
				goal: "general_cleaning",
				columnAlias: `p${index + 1}`,
				summary,
				tukeyRemovalRatio: ratio(summary.tukeyLower, summary.tukeyUpper),
				p99RemovalRatio: ratio(null, summary.p99),
			}),
		});
	};

	const handleAiConsentApprove = async () => {
		const client = clientRef.current;
		if (!aiConsent || !descriptor || !client) return;
		const session = ++aiSession.current;
		const workspace = client.getState();
		const isCurrent = () => {
			const { generation, epoch, revision, draftSeq } = client.getState();
			return (
				session === aiSession.current &&
				generation === workspace.generation &&
				epoch === workspace.epoch &&
				revision === workspace.revision &&
				draftSeq === workspace.draftSeq
			);
		};
		setAiConsent(null);
		setAiSuggestion(null);

		try {
			const response = await fetch(aiConsent.endpoint, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(aiConsent.payload),
				signal: AbortSignal.timeout(11_500),
				redirect: "error",
			});
			if (response.ok) {
				const result: unknown = await response.json();
				if (!isCurrent()) return;

				let suggestion: AiSuggestionResult | null = null;
				if (aiConsent.endpoint === "/api/plan") {
					const parsed = AiPlanResponseSchema.safeParse(result);
					if (parsed.success && parsed.data.origin !== "local_fallback") {
						const { suggestions, clarifications, origin, proposalId } =
							parsed.data;
						const columns = new Map(
							descriptor.columns.map((column) => [column.columnId, column]),
						);
						const bound = suggestions.flatMap((item) => {
							const column = columns.get(
								aiConsent.aliasToColumnId[item.columnAlias] ?? "",
							);
							return column === undefined
								? []
								: [
										{
											...item,
											column: column.displayLabel,
											draftStep: createAiDraftStep(item.op, column, policy),
										},
									];
						});
						if (bound.length === suggestions.length) {
							suggestion = {
								kind: "plan",
								origin,
								proposalId,
								suggestions: bound,
								clarifications,
							};
						}
					}
				} else if (outlierData) {
					const parsed = AiSuggestOutlierResponseSchema.safeParse(result);
					if (parsed.success && parsed.data.origin !== "local_fallback") {
						const { recommendedMethod, reasonCode, origin } = parsed.data;
						suggestion = {
							kind: "outlier",
							origin,
							column: outlierData.columnLabel,
							recommendedMethod,
							reasonCode,
						};
					}
				}
				if (suggestion) {
					setAiSuggestion(suggestion);
					setPlanTab(suggestion.kind === "plan" ? "advisor" : "tools");
					setStatusMessage(
						locale === "vi"
							? `AI Gateway (${suggestion.origin}) đã phản hồi.`
							: `AI Gateway (${suggestion.origin}) responded.`,
					);
					return;
				}
			}
		} catch {
			// Transport and deadline failures use the local advisor.
		}
		if (!isCurrent()) return;
		const suggested =
			aiConsent.endpoint === "/api/plan"
				? parseNaturalIntentToSteps(
						"dọn sạch tự động toàn bộ",
						descriptor.columns,
						profile?.diagnostics ?? [],
						policy,
						planSteps.length + 1,
					).steps
				: [];
		if (suggested.length > 0) {
			await invalidateDraftOnWorker();
			if (session !== aiSession.current) return;
			setPlanSteps((prev) => [...prev, ...suggested]);
			setSelectedStepId(suggested[0]?.id ?? null);
		}
		setStatusMessage(
			locale === "vi"
				? `Local Fallback (0 token). ${suggested.length} bước đưa vào bản nháp.`
				: `Local Fallback (0 tokens). ${suggested.length} steps added to draft.`,
		);
	};

	const handlePreview = async () => {
		const client = clientRef.current;
		if (!client || !descriptor || busy) return;
		setBusy(true);
		setApproval(null);
		setActiveFault(null);
		try {
			const plan: Plan = { schemaVersion: 1, steps: planSteps };
			const res = await client.send("PREVIEW", {
				draftSeq: client.getState().draftSeq,
				plan,
				policy,
			});
			if (res.status !== "OK") {
				setActiveFault(res.error ?? null);
				return;
			}
			setPreview(res.data as PreviewReport);
			setStatusMessage(
				locale === "vi"
					? "Đã tính tác động chính xác trên toàn bộ bảng."
					: "Exact impact preview computed across full dataset.",
			);
		} finally {
			setBusy(false);
		}
	};

	const previewTriggerRef = useRef(handlePreview);
	previewTriggerRef.current = handlePreview;

	// Reactive Auto-Preview (Orange Data Mining style): debounced 380ms refresh when editing plan steps
	useEffect(() => {
		if (
			!autoPreview ||
			stage !== "plan" ||
			!descriptor ||
			preview !== null ||
			busy ||
			activeFault !== null
		) {
			return;
		}
		const timer = setTimeout(() => {
			void previewTriggerRef.current();
		}, 380);
		return () => clearTimeout(timer);
	}, [autoPreview, stage, descriptor, preview, busy, activeFault]);

	const handleApprove = async () => {
		const client = clientRef.current;
		if (!client || !preview || busy) return;
		setActiveFault(null);
		const res = await client.send("APPROVE", {
			draftSeq: client.getState().draftSeq,
			previewId: preview.previewId,
			planDigest: preview.planDigest,
			policyDigest: preview.policyDigest,
			confirmEmpty,
		});
		if (res.status !== "OK") {
			setActiveFault(res.error ?? null);
			return;
		}
		setApproval(res.data as ApprovalGrant);
		setStatusMessage(
			locale === "vi"
				? "Đã cấp phê duyệt 1 lần (hiệu lực 15 phút). Bạn có thể bấm Thực thi & Kiểm chứng."
				: "One-time approval granted (15 min TTL). Ready to Run & Verify.",
		);
	};

	const handleRunVerify = async () => {
		const client = clientRef.current;
		if (!client || !approval || busy) return;
		setBusy(true);
		setApproval(null);
		setActiveFault(null);
		try {
			const res = await client.send("RUN", {
				draftSeq: client.getState().draftSeq,
				approvalId: approval.approvalId,
				planDigest: approval.planDigest,
				policyDigest: approval.policyDigest,
			});
			if (res.status !== "OK") {
				setActiveFault(res.error ?? null);
				return;
			}
			const manifest = res.data as VerifiedRunManifest;
			setVerifiedManifest(manifest);
			setVerifiedPage(0);
			const vPage = await client.getVerifiedPage(manifest.runId, 0, 50);
			if (vPage) setVerifiedPageData(vPage);
			setStage("verify");
			setStatusMessage(
				locale === "vi"
					? `Lần chạy ${manifest.runId} đã kiểm chứng độc lập (${manifest.verifiedRowCount.toLocaleString()} dòng).`
					: `Run ${manifest.runId} independently verified (${manifest.verifiedRowCount.toLocaleString()} rows).`,
			);
		} finally {
			setBusy(false);
		}
	};

	const handleExport = async (
		format: "csv" | "xlsx" | "html",
		rejectedStepId?: string,
	) => {
		const client = clientRef.current;
		if (!client || !verifiedManifest) return;
		if (
			rejectedStepId &&
			verifiedManifest.draftSeq !== client.getState().draftSeq
		)
			return;
		setBusy(true);
		setActiveFault(null);
		try {
			const res = await client.send("EXPORT", {
				runId: verifiedManifest.runId,
				format,
				options: {
					formulaEscape: policy.csvFormulaEscape,
					...(rejectedStepId ? { rejectedStepId } : {}),
				},
			});
			if (res.status !== "OK") {
				setActiveFault(res.error ?? null);
				return;
			}
			const art = res.data as {
				format: string;
				bytes: Uint8Array;
				writtenDataRows?: number;
			};
			const written = rejectedStepId
				? verifiedManifest.stepEffects.find(
						(effect) => effect.stepId === rejectedStepId,
					)?.removedRowCount
				: verifiedManifest.verifiedRowCount;
			if (
				art.format !== format ||
				!(art.bytes instanceof Uint8Array) ||
				(format !== "html" && art.writtenDataRows !== written)
			) {
				setActiveFault(
					createFault({
						code: "EXPORT_FAILED",
						phase: "EXPORT",
						reason: "artifact_format_or_row_count_mismatch",
					}),
				);
				return;
			}
			const { generation, epoch, draftSeq } = client.getState();
			if (
				generation !== verifiedManifest.workspaceKey.generation ||
				epoch !== verifiedManifest.workspaceKey.epoch ||
				(rejectedStepId && draftSeq !== verifiedManifest.draftSeq)
			)
				return;
			const mime =
				format === "csv"
					? "text/csv;charset=utf-8"
					: format === "xlsx"
						? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
						: "text/html;charset=utf-8";
			const blob = new Blob([new Uint8Array(art.bytes)], { type: mime });
			const url = URL.createObjectURL(blob);
			objectUrlsRef.current.push(url);

			const a = document.createElement("a");
			a.href = url;
			a.download = rejectedStepId
				? `kndataflow-rejected-${rejectedStepId}.csv`
				: `kndataflow-${verifiedManifest.runId}.${format}`;
			a.click();

			setExportLog((prev) => [
				`[${format.toUpperCase()}] ${a.download} · ${(art.bytes.byteLength / 1024).toFixed(1)} KiB${
					art.writtenDataRows !== undefined
						? ` · ${art.writtenDataRows.toLocaleString()} verified rows`
						: ""
				}`,
				...prev,
			]);
		} finally {
			setBusy(false);
		}
	};

	const handleLoadChart = useCallback(
		async (spec: {
			family: ChartFamily;
			xColumnId: string;
			yColumnId?: string;
			seriesColumnId?: string;
			aggregation: "sum" | "mean" | "count";
			viewFilter?: ViewFilterSpec;
		}): Promise<DashboardChartSeries | null> => {
			const client = clientRef.current;
			if (!client || !verifiedManifest) return null;
			const res = await client.send("VIEW", {
				kind: "chart",
				runId: verifiedManifest.runId,
				...spec,
			});
			if (res.status !== "OK") return null;
			return (res.data as { series: DashboardChartSeries }).series;
		},
		[verifiedManifest],
	);

	const handleSaveRecipe = async () => {
		if (!descriptor || planSteps.length === 0) return;
		const recipe = extractRecipeFromPlan(
			{ schemaVersion: 1, steps: planSteps },
			descriptor.columns,
			`Recipe ${recipes.length + 1} (${descriptor.inferredContext})`,
		);
		const saved = await recipeStoreRef.current.save(recipe);
		if (saved.ok) {
			if (saved.warning) setStorageWarning(saved.warning.code);
			const list = await recipeStoreRef.current.list();
			setRecipes(list.recipes);
			setStatusMessage(`Saved recipe "${recipe.name}".`);
		}
	};

	const handleApplyRecipe = async (recipe: Recipe) => {
		if (!descriptor) return;
		const rebound = rebindRecipeToColumns(recipe, descriptor.columns);
		await invalidateDraftOnWorker();
		setPlanSteps(rebound.plan.steps);
		setStage("plan");
		setStatusMessage(
			`Applied recipe "${recipe.name}" (${rebound.plan.steps.length} steps rebound).`,
		);
	};

	const numericColumns = useMemo(
		() =>
			(descriptor?.columns ?? []).filter(
				(c) => c.inferredType === "integer" || c.inferredType === "decimal",
			),
		[descriptor],
	);

	const stageItems: {
		id: StageId;
		label: string;
		done: boolean;
		icon: typeof Layers;
	}[] = [
		{
			id: "import",
			label: t(locale, "stageImport"),
			done: Boolean(descriptor),
			icon: FileSpreadsheet,
		},
		{
			id: "plan",
			label: t(locale, "stagePlan"),
			done: Boolean(preview || verifiedManifest),
			icon: Workflow,
		},
		{
			id: "verify",
			label: t(locale, "stageVerify"),
			done: Boolean(verifiedManifest),
			icon: BarChart3,
		},
		{
			id: "export",
			label: t(locale, "stageExport"),
			done: exportLog.length > 0,
			icon: Download,
		},
	];

	return (
		<div className="min-h-screen flex flex-col">
			{/* Top Application Header */}
			<header
				className="px-5 py-3 border-b flex flex-wrap items-center justify-between gap-3 sticky top-0 z-30"
				style={{
					backgroundColor: "var(--bg-surface)",
					borderColor: "var(--border-subtle)",
				}}
			>
				<div className="flex flex-wrap items-center gap-3">
					<div className="flex items-center gap-2">
						<div
							className="w-8 h-8 rounded-lg flex items-center justify-center font-extrabold text-sm"
							style={{
								backgroundColor: "var(--accent-primary)",
								color: "var(--accent-contrast)",
							}}
						>
							KN
						</div>
						<div>
							<h1 className="text-base font-extrabold leading-tight">
								{t(locale, "appTitle")}
							</h1>
							<p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
								{t(locale, "appSubtitle")}
							</p>
						</div>
					</div>

					<span
						className="text-[11px] font-semibold px-2.5 py-1 rounded-full inline-flex items-center gap-1"
						style={{
							backgroundColor: "var(--status-ok-bg)",
							color: "var(--status-ok)",
						}}
					>
						<ShieldCheck className="w-3.5 h-3.5" />
						{t(locale, "offlineBadge")}
					</span>
				</div>

				<div className="flex items-center gap-2">
					{busy && (
						<button
							type="button"
							className="px-3 py-1.5 text-xs rounded-lg font-semibold cursor-pointer inline-flex items-center gap-1"
							style={{
								backgroundColor: "var(--status-err-bg)",
								color: "var(--status-err)",
							}}
							onClick={() => void clientRef.current?.cancelWithWatchdog()}
						>
							<StopCircle className="w-3.5 h-3.5" />
							{t(locale, "cancelBtn")}
						</button>
					)}
					<button
						type="button"
						className="df-btn-secondary px-2.5 py-1.5 text-xs rounded-lg font-medium cursor-pointer inline-flex items-center gap-1"
						onClick={() => setLocale((prev) => (prev === "vi" ? "en" : "vi"))}
					>
						<Globe className="w-3.5 h-3.5" />
						{locale === "vi" ? "EN" : "VI"}
					</button>
					<button
						type="button"
						className="df-btn-secondary px-2.5 py-1.5 text-xs rounded-lg font-medium cursor-pointer inline-flex items-center gap-1"
						onClick={() =>
							setTheme((prev) =>
								prev === "daylight" ? "exorcist" : "daylight",
							)
						}
					>
						{theme === "daylight" ? (
							<Moon className="w-3.5 h-3.5" />
						) : (
							<Sun className="w-3.5 h-3.5" />
						)}
						{theme === "daylight"
							? t(locale, "themeExorcist")
							: t(locale, "themeDaylight")}
					</button>
					<button
						type="button"
						className="df-btn-secondary px-2.5 py-1.5 text-xs rounded-lg font-medium cursor-pointer inline-flex items-center gap-1"
						style={{ color: "var(--status-err)" }}
						onClick={handleReset}
					>
						<RotateCcw className="w-3.5 h-3.5" />
						{t(locale, "resetBtn")}
					</button>
				</div>
			</header>

			{/* 4-Stage Progress Stepper */}
			<nav
				aria-label="Workspace stages"
				className="px-5 py-2.5 border-b flex flex-wrap items-center gap-2"
				style={{
					backgroundColor: "var(--bg-muted)",
					borderColor: "var(--border-subtle)",
				}}
			>
				{stageItems.map(({ id, label, done, icon: Icon }) => {
					const isCurrent = stage === id;
					return (
						<button
							key={id}
							type="button"
							aria-current={isCurrent ? "step" : undefined}
							disabled={id !== "import" && !descriptor}
							title={
								id !== "import" && !descriptor
									? t(locale, "noDataset")
									: undefined
							}
							className="px-3.5 py-2 text-xs rounded-lg font-semibold cursor-pointer border inline-flex items-center gap-2 transition-all"
							style={{
								backgroundColor: isCurrent
									? "var(--accent-primary)"
									: "var(--bg-surface)",
								color: isCurrent
									? "var(--accent-contrast)"
									: "var(--text-primary)",
								borderColor: isCurrent
									? "var(--accent-primary)"
									: "var(--border-subtle)",
							}}
							onClick={() => setStage(id)}
						>
							<Icon className="w-3.5 h-3.5" />
							<span>{label}</span>
							{done && !isCurrent && (
								<CheckCircle2
									className="w-3.5 h-3.5"
									style={{ color: "var(--status-ok)" }}
								/>
							)}
						</button>
					);
				})}
			</nav>

			{/* Human-Readable Status & Fault Banner */}
			{(statusMessage || activeFault || storageWarning) && (
				<div
					role="status"
					aria-live="polite"
					className="px-5 py-2.5 text-xs border-b flex flex-wrap items-center justify-between gap-2"
					style={{
						backgroundColor: activeFault
							? "var(--status-err-bg)"
							: "var(--bg-surface)",
						borderColor: "var(--border-subtle)",
					}}
				>
					<span className="font-medium">{statusMessage}</span>
					{activeFault && (
						<div
							className="flex items-center gap-1.5 font-semibold"
							style={{ color: "var(--status-err)" }}
						>
							<AlertCircle className="w-4 h-4 shrink-0" />
							<span>
								[{activeFault.family ?? activeFault.code}]{" "}
								{formatFaultMessage(activeFault, locale)}
							</span>
						</div>
					)}
					{storageWarning && (
						<span style={{ color: "var(--status-warn)" }}>
							[{storageWarning}] Session RAM mode
						</span>
					)}
				</div>
			)}

			{/* Main Content Area */}
			<main className="flex-1 p-5 max-w-[1600px] w-full mx-auto flex flex-col gap-5">
				{stage === "import" && (
					<ImportStage
						locale={locale}
						activeTab={importTab}
						onTabChange={setImportTab}
						welcomeGoal={welcomeGoal}
						onWelcomeGoalChange={setWelcomeGoal}
						onRunSampleRecipe={() =>
							void (async () => {
								const source = {
									format: "csv" as const,
									bytes: new TextEncoder().encode(buildSampleF06Csv()),
								};
								if (!(await runImport(source))) return;
								const step: PlanStep = {
									id: "starter_order_filter",
									enabled: true,
									op: "filter_rows",
									predicate: {
										kind: "compare",
										columnId: "c2",
										op: "gt",
										value: { tag: "integer", value: "50" },
									},
									unknownPolicy: "keep",
								};
								setPlanSteps([step]);
								setSelectedStepId(step.id);
								setStage("plan");
							})()
						}
						onLoadSampleCsv={(csv) =>
							void runImport({
								format: "csv",
								bytes: new TextEncoder().encode(csv),
							})
						}
						descriptor={descriptor}
						profile={profile}
						policy={policy}
						needsInput={needsInput}
						rawRows={rawRows}
						rawTotal={rawTotal}
						rawPage={rawPage}
						activeFilterLabel={activeFilterLabel}
						onFileSelected={handleFileSelected}
						onLoadSampleF04={() =>
							void runImport({
								format: "csv",
								bytes: new TextEncoder().encode(SAMPLE_F04_CSV),
							})
						}
						onLoadSampleF06={() =>
							void runImport({
								format: "csv",
								bytes: new TextEncoder().encode(buildSampleF06Csv()),
							})
						}
						onResolveNeedsInput={(opts) => {
							if (needsInput) {
								void runImport(
									{
										format: needsInput.format,
										file: needsInput.file,
										bytes: needsInput.bytes,
									},
									opts,
								);
							}
						}}
						onRawPageChange={(p) => void loadRawPage(p, rawFilterRids)}
						onFilterByDiagnostic={(label, rids) => {
							setActiveFilterLabel(label);
							setRawFilterRids(rids);
							void loadRawPage(0, rids);
						}}
						onClearFilter={() => {
							setActiveFilterLabel(null);
							setRawFilterRids(undefined);
							void loadRawPage(0);
						}}
						onQuickFixDiagnostic={(d) => void handleQuickFixDiagnostic(d)}
						onColumnQuickAction={(cid, act) =>
							void handleColumnQuickAction(cid, act)
						}
						onPolicyChange={(nextPol) => void handlePolicyChange(nextPol)}
						onGoToPlan={() => setStage("plan")}
					/>
				)}

				{stage === "plan" && (
					<PlanStage
						locale={locale}
						initialPrompt={welcomeGoal}
						leftTab={planTab}
						onLeftTabChange={setPlanTab}
						busy={busy}
						descriptor={descriptor}
						profile={profile}
						verifiedManifest={verifiedManifest}
						policy={policy}
						planSteps={planSteps}
						selectedStepId={selectedStepId}
						preview={preview}
						nodePreview={nodePreview}
						nodePreviewLoading={nodePreviewLoading}
						rawSampleRows={rawRows}
						approval={approval}
						confirmEmpty={confirmEmpty}
						autoPreview={autoPreview}
						canUndo={undoStack.length > 0}
						canRedo={redoStack.length > 0}
						recipes={recipes}
						numericColumns={numericColumns}
						selectedOutlierColId={selectedOutlierColId}
						outlierData={outlierData}
						aiSuggestion={aiSuggestion}
						onAddAiStep={(step) => void handleAddAiStep(step)}
						onSelectStep={setSelectedStepId}
						onInspectNode={(nid) => void handleInspectNode(nid)}
						onOpenNdv={(nid, rtab) => handleOpenNdv(nid, rtab)}
						onColumnQuickAction={(cid, act) =>
							void handleColumnQuickAction(cid, act)
						}
						onAddStep={(s, idx) => void handleAddStep(s, idx)}
						onApplyStepsBatch={(st, txt) => void handleApplyStepsBatch(st, txt)}
						onUpdateStep={(s) => void handleUpdateStep(s)}
						onMoveStep={(i, dir) => void handleMoveStep(i, dir)}
						onToggleStep={(id) => void handleToggleStep(id)}
						onDuplicateStep={(id) => void handleDuplicateStep(id)}
						onRemoveStep={(id) => void handleRemoveStep(id)}
						onUndo={() => void handleUndo()}
						onRedo={() => void handleRedo()}
						onToggleAutoPreview={() => setAutoPreview((v) => !v)}
						onOpenAiConsent={(cols) => void handleOpenAiConsent(cols)}
						onOpenOutlierAiConsent={handleOutlierAiConsent}
						onSaveRecipe={() => void handleSaveRecipe()}
						onApplyRecipe={(r) => void handleApplyRecipe(r)}
						onSelectOutlierColumn={(cid) => {
							if (!descriptor || cid === selectedOutlierColId) return;
							aiSession.current += 1;
							setAiConsent(null);
							setAiSuggestion(null);
							void loadOutlierForColumn(cid, descriptor.columns);
						}}
						onApplyOutlierFilter={({
							columnId,
							lower,
							upper,
							unknownPolicy,
						}) => {
							const children: Extract<
								PlanStep,
								{ op: "filter_rows" }
							>["predicate"][] = [];
							if (lower !== null) {
								children.push({
									kind: "compare",
									columnId,
									op: "gte",
									value: { tag: "decimal", value: String(lower) },
								});
							}
							if (upper !== null) {
								children.push({
									kind: "compare",
									columnId,
									op: "lte",
									value: { tag: "decimal", value: String(upper) },
								});
							}
							const pred =
								children.length === 1 && children[0]
									? children[0]
									: { kind: "and" as const, children };
							void handleAddStep({
								id: `outlier_${planSteps.length + 1}`,
								enabled: true,
								op: "filter_rows",
								predicate: pred,
								unknownPolicy: unknownPolicy as UnknownPolicy,
							});
						}}
						onPreview={() => void handlePreview()}
						onApprove={() => void handleApprove()}
						onRunVerify={() => void handleRunVerify()}
						onConfirmEmptyChange={setConfirmEmpty}
					/>
				)}

				{/* STAGE 3: VERIFY, AUDIT, CLEAN TABLE, AGGREGATES & 6-CHART DASHBOARD */}
				{stage === "verify" && (
					<section className="flex flex-col gap-4">
						{verifiedManifest ? (
							<>
								<div className="grid grid-cols-1 md:grid-cols-4 gap-3">
									<div className="df-card p-4">
										<div
											className="text-[11px]"
											style={{ color: "var(--text-muted)" }}
										>
											Verified Run ID
										</div>
										<div
											className="text-sm font-bold font-mono mt-1"
											data-testid="verified-run-id"
										>
											{verifiedManifest.runId}
										</div>
									</div>
									<div className="df-card p-4">
										<div
											className="text-[11px]"
											style={{ color: "var(--text-muted)" }}
										>
											Verified Rows (ORDER BY rid)
										</div>
										<div className="text-xl font-extrabold mt-1">
											<span data-testid="verified-row-count">
												{verifiedManifest.verifiedRowCount}
											</span>{" "}
											<span
												className="text-xs font-normal"
												style={{ color: "var(--text-muted)" }}
											>
												/ {verifiedManifest.inputRowCount}
											</span>
										</div>
									</div>
									<div className="df-card p-4">
										<div
											className="text-[11px]"
											style={{ color: "var(--text-muted)" }}
										>
											Health Score (Raw → After)
										</div>
										<div
											className="text-xl font-extrabold mt-1"
											style={{ color: "var(--status-ok)" }}
										>
											{verifiedManifest.healthRaw.score?.toFixed(1) ?? "N/A"}% →{" "}
											{verifiedManifest.healthAfterRetained.score?.toFixed(1) ??
												"N/A"}
											%
										</div>
									</div>
									<div className="df-card p-4 flex items-center justify-between">
										<div>
											<div
												className="text-[11px]"
												style={{ color: "var(--text-muted)" }}
											>
												Export Ready
											</div>
											<div
												className="text-xs font-semibold mt-1"
												style={{ color: "var(--status-ok)" }}
											>
												CSV · XLSX · HTML
											</div>
										</div>
										<button
											type="button"
											className="df-btn-primary px-3 py-2 rounded-lg text-xs font-semibold cursor-pointer"
											onClick={() => setStage("export")}
										>
											{locale === "vi" ? "Tải file →" : "Export →"}
										</button>
									</div>
								</div>

								<div className="flex flex-wrap gap-2">
									{(
										[
											[
												"dashboard",
												locale === "vi"
													? "Biểu đồ (6 họ)"
													: "6-Chart Dashboard",
											],
											[
												"audit",
												locale === "vi"
													? `Nhật ký kiểm chứng (${verifiedManifest.stepEffects.length})`
													: `Audit Trail (${verifiedManifest.stepEffects.length})`,
											],
											[
												"clean",
												locale === "vi"
													? `Bảng sạch đã kiểm chứng (${verifiedManifest.verifiedRowCount})`
													: `Verified Clean Table (${verifiedManifest.verifiedRowCount})`,
											],
											[
												"aggregates",
												locale === "vi"
													? `Bảng tổng hợp nhóm (${verifiedManifest.aggregateViewIds.length})`
													: `Aggregate Views (${verifiedManifest.aggregateViewIds.length})`,
											],
										] as const
									).map(([id, label]) => (
										<button
											key={id}
											type="button"
											className="px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer"
											style={{
												backgroundColor:
													verifyTab === id
														? "var(--accent-primary)"
														: "var(--bg-surface)",
												color:
													verifyTab === id
														? "var(--accent-contrast)"
														: "var(--text-primary)",
												borderColor:
													verifyTab === id
														? "var(--accent-primary)"
														: "var(--border-subtle)",
											}}
											onClick={() => setVerifyTab(id)}
										>
											{label}
										</button>
									))}
								</div>

								{verifyTab === "dashboard" && (
									<DashboardPanel
										columns={verifiedManifest.columns}
										onLoadChart={handleLoadChart}
									/>
								)}

								{verifyTab === "audit" && (
									<div className="df-card p-4 overflow-auto">
										<table className="w-full text-xs border-collapse">
											<thead style={{ backgroundColor: "var(--bg-muted)" }}>
												<tr>
													<th className="p-2 text-left border-b">Step</th>
													<th className="p-2 text-left border-b">Operation</th>
													<th className="p-2 text-left border-b">In</th>
													<th className="p-2 text-left border-b">Out</th>
													<th className="p-2 text-left border-b">Removed</th>
													<th className="p-2 text-left border-b">Modified</th>
													<th className="p-2 text-left border-b">Flagged</th>
												</tr>
											</thead>
											<tbody>
												{verifiedManifest.stepEffects.map((s) => (
													<tr key={s.stepId} className="border-b">
														<td className="p-2 font-mono">{s.stepId}</td>
														<td className="p-2 font-semibold">{s.op}</td>
														<td className="p-2">{s.inputRowCount}</td>
														<td className="p-2">{s.outputRowCount}</td>
														<td className="p-2">{s.removedRowCount}</td>
														<td className="p-2">{s.modifiedCellCount}</td>
														<td className="p-2">{s.flaggedCellCount}</td>
													</tr>
												))}
											</tbody>
										</table>
									</div>
								)}

								{verifyTab === "clean" && verifiedPageData && (
									<div className="df-card p-4">
										<DataGrid
											columns={verifiedManifest.columns}
											rows={verifiedPageData.rows}
											totalRows={verifiedPageData.total}
											page={verifiedPage}
											pageSize={50}
											onPageChange={(nextP) => {
												setVerifiedPage(nextP);
												void clientRef.current
													?.getVerifiedPage(
														verifiedManifest.runId,
														nextP * 50,
														50,
													)
													.then((d) => {
														if (d) setVerifiedPageData(d);
													});
											}}
										/>
									</div>
								)}

								{verifyTab === "aggregates" && (
									<div className="flex flex-col gap-3">
										{Object.values(verifiedPageData?.aggregateViews ?? {})
											.length === 0 ? (
											<div
												className="df-card p-6 text-xs"
												style={{ color: "var(--text-muted)" }}
											>
												No group_and_aggregate steps in this run.
											</div>
										) : (
											Object.values(verifiedPageData?.aggregateViews ?? {}).map(
												(v) => (
													<div
														key={v.stepId}
														className="df-card p-4 overflow-auto"
													>
														<h3 className="text-xs font-bold mb-2">
															Aggregate View: {v.stepId}
														</h3>
														<table className="w-full text-xs border-collapse">
															<thead
																style={{ backgroundColor: "var(--bg-muted)" }}
															>
																<tr>
																	{v.columns.map((col) => (
																		<th
																			key={col}
																			className="p-2 text-left border-b"
																		>
																			{col}
																		</th>
																	))}
																</tr>
															</thead>
															<tbody>
																{v.rows.map((r) => (
																	<tr
																		key={`${v.stepId}-${v.columns.map((c) => String(r[c] ?? "")).join("|")}`}
																		className="border-b"
																	>
																		{v.columns.map((col) => (
																			<td key={col} className="p-2 font-mono">
																				{String(r[col] ?? "null")}
																			</td>
																		))}
																	</tr>
																))}
															</tbody>
														</table>
													</div>
												),
											)
										)}
									</div>
								)}
							</>
						) : (
							<div
								className="df-card p-8 text-center text-sm"
								style={{ color: "var(--text-secondary)" }}
							>
								{locale === "vi"
									? "Hãy Xem trước, Phê duyệt và Thực thi kế hoạch ở Chặng 2 trước."
									: "Preview, approve, and run a plan in Stage 2 first."}
							</div>
						)}
					</section>
				)}

				{/* STAGE 4: EXPORT */}
				{stage === "export" && (
					<section className="flex flex-col gap-4">
						{verifiedManifest ? (
							<>
								<div className="grid grid-cols-1 md:grid-cols-3 gap-4">
									<div className="df-card p-5 flex flex-col justify-between gap-4">
										<div className="flex flex-col gap-1.5">
											<div className="flex items-center gap-2 font-bold text-sm">
												<FileText
													className="w-5 h-5"
													style={{ color: "var(--accent-primary)" }}
												/>
												<span>CSV (100% Full Export)</span>
											</div>
											<p
												className="text-xs"
												style={{ color: "var(--text-secondary)" }}
											>
												UTF-8 BOM, escaping công thức an toàn (=, +, -, @) cho ô
												text, xuất đủ{" "}
												<strong>
													{verifiedManifest.verifiedRowCount.toLocaleString()}
												</strong>{" "}
												dòng. Lưu ý: Excel có thể tự ép kiểu khi mở CSV trực
												tiếp; dùng XLSX nếu cần giữ chặt định dạng mã số 0 đầu.
											</p>
										</div>
										<button
											type="button"
											data-testid="btn-export-csv"
											className="df-btn-primary px-4 py-2.5 rounded-lg text-xs font-semibold cursor-pointer"
											onClick={() => void handleExport("csv")}
										>
											{t(locale, "exportCsvBtn")}
										</button>
									</div>

									<div className="df-card p-5 flex flex-col justify-between gap-4">
										<div className="flex flex-col gap-1.5">
											<div className="flex items-center gap-2 font-bold text-sm">
												<FileSpreadsheet
													className="w-5 h-5"
													style={{ color: "var(--status-ok)" }}
												/>
												<span>XLSX (Values-Only)</span>
											</div>
											<p
												className="text-xs"
												style={{ color: "var(--text-secondary)" }}
											>
												Xuất đủ{" "}
												<strong>
													{verifiedManifest.verifiedRowCount.toLocaleString()}
												</strong>{" "}
												dòng theo thứ tự <code>rid</code>, khóa cứng các cột mã
												định danh (VD: <code>0012</code>) ở kiểu chuỗi (string).
											</p>
										</div>
										<button
											type="button"
											data-testid="btn-export-xlsx"
											className="df-btn-secondary px-4 py-2.5 rounded-lg text-xs font-semibold cursor-pointer"
											style={{
												borderColor: "var(--status-ok)",
												color: "var(--status-ok)",
											}}
											onClick={() => void handleExport("xlsx")}
										>
											{t(locale, "exportXlsxBtn")}
										</button>
									</div>

									<div className="df-card p-5 flex flex-col justify-between gap-4">
										<div className="flex flex-col gap-1.5">
											<div className="flex items-center gap-2 font-bold text-sm">
												<FileCode2
													className="w-5 h-5"
													style={{ color: "var(--status-warn)" }}
												/>
												<span>Standalone HTML Report</span>
											</div>
											<p
												className="text-xs"
												style={{ color: "var(--text-secondary)" }}
											>
												1 file HTML độc lập chạy 100% offline (0 script/font
												ngoài), thoát toàn bộ ký tự markup trong ô thành văn bản
												an toàn, kèm sổ Audit &amp; điểm sức khỏe.
											</p>
										</div>
										<button
											type="button"
											data-testid="btn-export-html"
											className="df-btn-secondary px-4 py-2.5 rounded-lg text-xs font-semibold cursor-pointer"
											onClick={() => void handleExport("html")}
										>
											{t(locale, "exportHtmlBtn")}
										</button>
									</div>
								</div>

								{exportLog.length > 0 && (
									<div
										className="df-card p-4 flex flex-col gap-1.5 text-xs"
										data-testid="export-log"
									>
										<strong>Export History (Current Session)</strong>
										{exportLog.map((line) => (
											<div key={line} style={{ color: "var(--status-ok)" }}>
												✓ {line}
											</div>
										))}
									</div>
								)}
							</>
						) : (
							<div
								className="df-card p-8 text-center text-sm"
								style={{ color: "var(--text-secondary)" }}
							>
								{locale === "vi"
									? "Chỉ lần chạy đã được kiểm chứng độc lập mới có quyền xuất file (DF-R06)."
									: "Only independently verified runs may be exported (DF-R06)."}
							</div>
						)}
					</section>
				)}
			</main>

			<NodeDetailsModal
				locale={locale}
				open={ndvState.open}
				nodeId={ndvState.nodeId}
				initialRightTab={ndvState.initialRightTab}
				step={planSteps.find((s) => s.id === ndvState.nodeId) ?? null}
				columns={descriptor?.columns ?? []}
				bundle={ndvState.bundle}
				loading={ndvState.loading}
				canExportRejected={Boolean(
					!busy &&
						!ndvState.loading &&
						verifiedManifest &&
						verifiedManifest.draftSeq ===
							clientRef.current?.getState().draftSeq &&
						verifiedManifest.stepEffects.some(
							(effect) =>
								effect.stepId === ndvState.nodeId && effect.removedRowCount > 0,
						),
				)}
				onExportRejected={() => {
					if (ndvState.nodeId) void handleExport("csv", ndvState.nodeId);
				}}
				onClose={() => setNdvState((prev) => ({ ...prev, open: false }))}
				onUpdateStep={(updated) => {
					const nextSteps = planSteps.map((s) =>
						s.id === updated.id ? updated : s,
					);
					void commitStepsChange(nextSteps).then(() => {
						if (ndvState.nodeId) void loadNdvBundle(ndvState.nodeId, nextSteps);
					});
				}}
				onRefresh={() => {
					if (ndvState.nodeId) void loadNdvBundle(ndvState.nodeId);
				}}
			/>

			{aiConsent && (
				<AiConsentModal
					endpoint={aiConsent.endpoint}
					payload={aiConsent.payload}
					payloadDigest={aiConsent.payloadDigest}
					byteLength={aiConsent.byteLength}
					title={t(locale, "consentTitle")}
					approveLabel={t(locale, "consentApprove")}
					cancelLabel={t(locale, "consentCancel")}
					onApprove={() => void handleAiConsentApprove()}
					onCancel={() => {
						setAiConsent(null);
						setStatusMessage(
							locale === "vi"
								? "Đã hủy trước khi gửi (0 request phát sinh)."
								: "AI request cancelled before dispatch (0 requests sent).",
						);
					}}
				/>
			)}
		</div>
	);
}
