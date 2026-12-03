import { useEffect, useMemo, useRef, useState } from "react";
import {
	type BoundCode,
	pairRules,
	ruleLabels,
	validRule,
} from "../../domain/bound-rules.ts";
import {
	allocateDerivedColumnId,
	buildDiagnosticSuggestions,
	type CuratedRecipeTemplate,
	describeStepHuman,
	evaluateSortedBounds,
	filterCuratedRecipes,
	type OutlierMethod,
	type PlanStep,
	parseFormulaExpression,
	type RecipeDomainCategory,
} from "../../domain/index.ts";
import type { AdvisorTabId } from "../controller/types.ts";
import type { WorkspaceController } from "../controller/useDataFlowWorkspace.ts";
import { tr } from "../i18n.ts";
import { ArcaneIcon } from "../vfx/ArcaneIcon.tsx";
import {
	type DragonActivityState,
	ZombieDragonPromptStage,
} from "../vfx/ZombieDragonPromptStage.tsx";

const STEP_RUNE_LABELS_VI: Record<string, string> = {
	trim_and_case: "Cắt trắng",
	deduplicate: "Xóa trùng",
	normalize_date: "Chuẩn ngày",
	parse_currency: "Tách tiền tệ",
	filter_rows: "Lọc điều kiện",
	derive_column: "Tính cột mới",
};

const STEP_RUNE_LABELS_EN: Record<string, string> = {
	trim_and_case: "Trim text",
	deduplicate: "Deduplicate",
	normalize_date: "Format date",
	parse_currency: "Parse money",
	filter_rows: "Filter rows",
	derive_column: "Derive col",
};

function formatStepRuneLabel(locale: "vi" | "en", op: string) {
	return (
		(locale === "vi" ? STEP_RUNE_LABELS_VI[op] : STEP_RUNE_LABELS_EN[op]) ?? op
	);
}

export interface SuggestionHubProps {
	ws: WorkspaceController;
	collapsed: boolean;
	onToggleCollapse: () => void;
	width?: number;
	flexStyle?: string;
}

const TABS: Array<{
	id: AdvisorTabId;
	icon: "dragon-breath" | "solar-wand" | "scroll-unfurled" | "floating-ghost";
	labelVi: string;
	labelEn: string;
}> = [
	{
		id: "suggestions",
		icon: "dragon-breath",
		labelVi: "Đề xuất",
		labelEn: "Suggest",
	},
	{
		id: "actions",
		icon: "solar-wand",
		labelVi: "Thao tác",
		labelEn: "Actions",
	},
	{
		id: "recipes",
		icon: "scroll-unfurled",
		labelVi: "Mẫu",
		labelEn: "Recipes",
	},
	{
		id: "outliers",
		icon: "floating-ghost",
		labelVi: "Ngoại lệ",
		labelEn: "Outliers",
	},
];

export function SuggestionHub({
	ws,
	collapsed,
	onToggleCollapse,
	width,
	flexStyle,
}: SuggestionHubProps) {
	const columns = ws.descriptor?.columns ?? [];
	const [isTyping, setIsTyping] = useState(false);
	const [isSpeaking, setIsSpeaking] = useState(false);
	const [spokenRunes, setSpokenRunes] = useState<string[]>([]);
	const idleTimerRef = useRef<number | null>(null);
	const speakTimerRef = useRef<number | null>(null);

	// Manual Action State
	const [manualOp, setManualOp] = useState<
		| "trim_and_case"
		| "deduplicate"
		| "normalize_date"
		| "parse_currency"
		| "filter_null"
		| "extract_genres"
		| "derive_formula"
	>("trim_and_case");
	const [manualColId, setManualColId] = useState<string>(
		() => columns[0]?.columnId ?? "c1",
	);
	const [dateFormat, setDateFormat] = useState<"ISO" | "DMY" | "MDY">("DMY");
	const [genreKey, setGenreKey] = useState<string>("name");
	const [genreOutputMode, setGenreOutputMode] = useState<
		"distinct_list" | "primary" | "json_array"
	>("distinct_list");
	const [formulaLabel, setFormulaLabel] = useState<string>("calculated_metric");
	const [formulaText, setFormulaText] = useState<string>("");

	// Bound Rules
	const [boundCode, setBoundCode] = useState<BoundCode>("NUM07");
	const [boundCol, setBoundCol] = useState<string>(
		() => columns[0]?.columnId ?? "c1",
	);
	const [boundOther, setBoundOther] = useState<string>(
		() => columns[1]?.columnId ?? columns[0]?.columnId ?? "c1",
	);
	const [boundMin, setBoundMin] = useState<string>("0");
	const [boundMax, setBoundMax] = useState<string>("100000");

	// Recipes State
	const [recipeName, setRecipeName] = useState("");
	const [recipeQuery, setRecipeQuery] = useState("");
	const [recipeCat, setRecipeCat] = useState<RecipeDomainCategory | "all">(
		"all",
	);

	// Outliers State
	const numericCols = useMemo(
		() =>
			columns.filter(
				(c) => c.inferredType === "decimal" || c.inferredType === "integer",
			),
		[columns],
	);
	const [outlierColId, setOutlierColId] = useState<string>(
		() => numericCols[0]?.columnId ?? "",
	);
	const [customLow, setCustomLow] = useState<string>("0");
	const [customHigh, setCustomHigh] = useState<string>("100000");

	useEffect(() => {
		if (
			columns.length > 0 &&
			!columns.some((c) => c.columnId === manualColId)
		) {
			setManualColId(columns[0]!.columnId);
			setBoundCol(columns[0]!.columnId);
			setBoundOther(columns[1]?.columnId ?? columns[0]!.columnId);
		}
		if (
			numericCols.length > 0 &&
			!numericCols.some((c) => c.columnId === outlierColId)
		) {
			setOutlierColId(numericCols[0]!.columnId);
		}
	}, [columns, numericCols, manualColId, outlierColId]);

	useEffect(() => {
		if (ws.advisorTab === "outliers" && outlierColId) {
			void ws.loadOutlierForColumn(outlierColId);
		}
	}, [ws.advisorTab, outlierColId, ws.loadOutlierForColumn]);

	useEffect(
		() => () => {
			if (idleTimerRef.current !== null)
				window.clearTimeout(idleTimerRef.current);
			if (speakTimerRef.current !== null)
				window.clearTimeout(speakTimerRef.current);
		},
		[],
	);

	const formatStepRune = (op: PlanStep["op"]) =>
		formatStepRuneLabel(ws.locale, op);

	const triggerDragonSpeak = (runes?: string[], durationMs = 2600) => {
		if (runes && runes.length > 0) {
			const cleanRunes = runes
				.map((r) => r.trim())
				.filter(Boolean)
				.slice(0, 4);
			if (cleanRunes.length > 0) {
				setSpokenRunes(cleanRunes);
			}
		}
		setIsSpeaking(true);
		if (speakTimerRef.current !== null) {
			window.clearTimeout(speakTimerRef.current);
		}
		speakTimerRef.current = window.setTimeout(() => {
			setIsSpeaking(false);
		}, durationMs);
	};

	const descriptorRevisionKey = ws.descriptor
		? `${ws.descriptor.workspaceKey.generation}:${ws.descriptor.workspaceKey.epoch}:${ws.descriptor.parserSettingsDigest}`
		: "";

	useEffect(() => {
		if (ws.advisorTab !== "suggestions" || !descriptorRevisionKey) return;
		const introRunes =
			ws.locale === "vi"
				? ["Cắt trắng", "Xóa trùng", "Chuẩn ngày"]
				: ["Trim text", "Deduplicate", "Format date"];
		setSpokenRunes(introRunes);
		setIsSpeaking(true);
		if (speakTimerRef.current !== null) {
			window.clearTimeout(speakTimerRef.current);
		}
		speakTimerRef.current = window.setTimeout(() => {
			setIsSpeaking(false);
		}, 2000);
	}, [descriptorRevisionKey, ws.advisorTab, ws.locale]);

	const lastAiProposalRef = useRef<string | null>(null);

	useEffect(() => {
		const ai = ws.aiResult;
		if (!ai || lastAiProposalRef.current === ai.proposalId) return;
		lastAiProposalRef.current = ai.proposalId;
		const aiRunes = ai.suggestions.slice(0, 3).map((s) => {
			const opLabel = formatStepRuneLabel(ws.locale, s.op);
			const colName = (s.columnLabel ?? s.columnAlias).trim();
			const combined = colName ? `${opLabel} · ${colName}` : opLabel;
			return combined.length > 22 ? `${combined.slice(0, 21)}…` : combined;
		});
		setSpokenRunes(
			aiRunes.length > 0
				? aiRunes
				: ws.locale === "vi"
					? ["AI đề xuất", "Ẩn danh"]
					: ["AI propose", "Anonymized"],
		);
		setIsSpeaking(true);
		if (speakTimerRef.current !== null) {
			window.clearTimeout(speakTimerRef.current);
		}
		speakTimerRef.current = window.setTimeout(() => {
			setIsSpeaking(false);
		}, 2800);
	}, [ws.aiResult, ws.locale]);

	const bumpTypingActivity = (value: string) => {
		ws.setPromptText(value);
		if (speakTimerRef.current !== null) {
			window.clearTimeout(speakTimerRef.current);
		}
		setIsSpeaking(false);
		setIsTyping(true);
		if (idleTimerRef.current !== null) {
			window.clearTimeout(idleTimerRef.current);
		}
		idleTimerRef.current = window.setTimeout(() => {
			setIsTyping(false);
		}, 1350);
	};

	const dragonState: DragonActivityState = ws.busyLabel
		? "thinking"
		: isTyping
			? "typing"
			: isSpeaking
				? "speaking"
				: "idle";

	const emittedRunes = useMemo(() => {
		if (isSpeaking && spokenRunes.length > 0 && !isTyping) {
			return spokenRunes;
		}
		const words = ws.promptText
			.trim()
			.split(/[\s,;]+/)
			.filter((w) => w.length >= 2 && !/\d{5,}/.test(w));
		return words.slice(-4);
	}, [isSpeaking, isTyping, spokenRunes, ws.promptText]);

	const diagnosticSuggestions = useMemo(() => {
		if (!ws.descriptor) return [];
		return buildDiagnosticSuggestions(
			ws.profileReport,
			ws.descriptor.columns,
			ws.policy,
			ws.previewReport?.sampleRows ?? ws.rawGrid.rows,
			ws.plan.steps.length + 1,
		);
	}, [
		ws.descriptor,
		ws.profileReport,
		ws.policy,
		ws.previewReport,
		ws.rawGrid.rows,
		ws.plan.steps.length,
	]);

	const formulaPreview = useMemo(() => {
		if (!formulaText.trim()) return null;
		return parseFormulaExpression(formulaText, columns);
	}, [formulaText, columns]);

	const curatedTemplates = useMemo(
		() => filterCuratedRecipes(recipeQuery, recipeCat),
		[recipeQuery, recipeCat],
	);

	const activeOutlierEntry = outlierColId
		? ws.outliers.byColumn[outlierColId]
		: undefined;
	const activeOutlierSummary = activeOutlierEntry?.summary;

	if (collapsed) {
		return (
			<aside
				className="w-[48px] shrink-0 kn-surface flex flex-col items-center py-3 gap-2"
				data-testid="suggestion-hub-collapsed"
			>
				<button
					type="button"
					className="kn-btn kn-btn-sm"
					onClick={onToggleCollapse}
					data-testid="advisor-expand-btn"
					title={tr(
						ws.locale,
						"Mở Trợ lý Mô tả & Đề xuất Thông minh",
						"Expand Smart Advisor",
					)}
				>
					»
				</button>
				{TABS.map((t) => (
					<button
						key={t.id}
						type="button"
						className={`kn-btn kn-btn-sm ${ws.advisorTab === t.id ? "kn-btn-primary" : ""}`}
						style={{ padding: 6 }}
						title={ws.locale === "vi" ? t.labelVi : t.labelEn}
						onClick={() => {
							ws.setAdvisorTab(t.id);
							onToggleCollapse();
						}}
					>
						<ArcaneIcon name={t.icon} size={15} />
					</button>
				))}
			</aside>
		);
	}

	const applyQuickChip = async (
		chipId: "diag" | "dedup" | "trim_date" | "sec",
	) => {
		if (!ws.descriptor) return;
		if (chipId === "diag") {
			const fixes = diagnosticSuggestions.map((s) => s.step).slice(0, 4);
			if (fixes.length > 0) {
				triggerDragonSpeak(
					fixes.map((f) => formatStepRune(f.op)),
					2600,
				);
				await ws.appendSteps(fixes);
			}
			return;
		}
		if (chipId === "dedup") {
			const idCol =
				columns.find(
					(c) => c.inferredRole === "id" || /id|ma/i.test(c.displayLabel),
				) ?? columns[0];
			triggerDragonSpeak(
				ws.locale === "vi"
					? ["Xóa trùng", idCol?.displayLabel ?? "Khóa"]
					: ["Deduplicate", idCol?.displayLabel ?? "Key"],
				2600,
			);
			await ws.appendSteps([
				{
					id: `dedup_${Date.now().toString().slice(-4)}`,
					enabled: true,
					op: "deduplicate",
					mode: idCol ? "key" : "whole_row",
					...(idCol ? { columnIds: [idCol.columnId] } : {}),
					keep: "first_source",
					incompleteKey: "keep",
				},
			]);
			return;
		}
		if (chipId === "trim_date") {
			triggerDragonSpeak(
				ws.locale === "vi"
					? ["Cắt trắng", "Chuẩn ngày DMY"]
					: ["Trim Text", "Date DMY"],
				2600,
			);
			const next: PlanStep[] = [];
			const txtCol = columns.find((c) => c.inferredType === "text");
			const dtCol = columns.find((c) => c.inferredType === "date");
			if (txtCol) {
				next.push({
					id: `trim_${txtCol.columnId}_${Date.now().toString().slice(-3)}`,
					enabled: true,
					op: "trim_and_case",
					columnId: txtCol.columnId,
					nfc: true,
					trim: true,
					collapseSpaces: true,
					casing: "none",
					locale: ws.locale === "vi" ? "vi-VN" : "en-US",
				});
			}
			if (dtCol) {
				next.push({
					id: `date_${dtCol.columnId}_${Date.now().toString().slice(-3)}`,
					enabled: true,
					op: "normalize_date",
					columnId: dtCol.columnId,
					inputFormat: "DMY",
					onInvalid: "keep_and_flag",
				});
			}
			if (next.length > 0) await ws.appendSteps(next);
			return;
		}
		// sec (=CMD)
		const noteCol =
			columns.find((c) => /note|formula|text/i.test(c.displayLabel)) ??
			columns.find((c) => c.inferredType === "text");
		if (noteCol) {
			triggerDragonSpeak(
				ws.locale === "vi"
					? ["Chặn =CMD()", noteCol.displayLabel.slice(0, 16)]
					: ["Block =CMD()", noteCol.displayLabel.slice(0, 16)],
				2600,
			);
			await ws.appendSteps([
				{
					id: `sec_filter_${noteCol.columnId}_${Date.now().toString().slice(-3)}`,
					enabled: true,
					op: "filter_rows",
					predicate: {
						kind: "compare",
						columnId: noteCol.columnId,
						op: "neq",
						value: { tag: "text", value: "=CMD()" },
					},
					unknownPolicy: "keep",
				},
			]);
		}
	};

	const addManualStep = async () => {
		const seq = ws.plan.steps.length + 1;
		const uid = `${manualOp}_${seq}_${Date.now().toString().slice(-3)}`;
		if (manualOp === "trim_and_case") {
			await ws.appendSteps([
				{
					id: uid,
					enabled: true,
					op: "trim_and_case",
					columnId: manualColId,
					nfc: true,
					trim: true,
					collapseSpaces: true,
					casing: "none",
					locale: ws.locale === "vi" ? "vi-VN" : "en-US",
				},
			]);
		} else if (manualOp === "normalize_date") {
			await ws.appendSteps([
				{
					id: uid,
					enabled: true,
					op: "normalize_date",
					columnId: manualColId,
					inputFormat: dateFormat,
					onInvalid: "keep_and_flag",
				},
			]);
		} else if (manualOp === "parse_currency") {
			await ws.appendSteps([
				{
					id: uid,
					enabled: true,
					op: "parse_currency",
					columnId: manualColId,
					locale: "en-US",
					currency: "USD",
					scale: 2,
					rounding: "half_up",
					onInvalid: "keep_and_flag",
				},
			]);
		} else if (manualOp === "deduplicate") {
			await ws.appendSteps([
				{
					id: uid,
					enabled: true,
					op: "deduplicate",
					mode: "key",
					columnIds: [manualColId],
					keep: "first_source",
					incompleteKey: "keep",
				},
			]);
		} else if (manualOp === "filter_null") {
			await ws.appendSteps([
				{
					id: uid,
					enabled: true,
					op: "filter_rows",
					predicate: {
						kind: "null_check",
						columnId: manualColId,
						op: "not_null",
					},
					unknownPolicy: "drop",
				},
			]);
		} else if (manualOp === "extract_genres") {
			const srcCol = columns.find((c) => c.columnId === manualColId);
			const targetLabel =
				`${srcCol?.displayLabel ?? manualColId}_extracted`.slice(0, 128);
			const targetColumnId = allocateDerivedColumnId(
				targetLabel,
				columns,
				ws.plan.steps,
				undefined,
				"d_genres",
			);
			await ws.appendSteps([
				{
					id: uid,
					enabled: true,
					op: "extract_code_pattern",
					sourceColumnId: manualColId,
					targetColumnId,
					targetLabel,
					strategy: {
						kind: "json_dict_array",
						key: genreKey.trim() || "name",
						outputMode: genreOutputMode,
						delimiter: ", ",
					},
				},
			]);
		} else if (manualOp === "derive_formula" && formulaPreview?.ok) {
			await ws.appendSteps([
				{
					id: uid,
					enabled: true,
					op: "derive_formula_check",
					mode: "create",
					expression: formulaPreview.ast,
					targetColumnId: `drv_${seq}`,
					targetLabel: formulaLabel.trim() || `formula_${seq}`,
					scale: 2,
					tolerance: 0,
				},
			]);
		}
	};

	return (
		<aside
			className="shrink-0 kn-surface flex flex-col min-w-0 min-h-0 overflow-hidden"
			style={
				flexStyle
					? { flex: flexStyle, minWidth: 320 }
					: { width: width ?? 440, minWidth: 300 }
			}
			data-testid="suggestion-hub"
		>
			{/* Header + Collapse Button */}
			<div className="px-3.5 py-2.5 border-b flex items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0">
					<ArcaneIcon name="dragon-face" size={20} style={{ flexShrink: 0 }} />
					<div className="min-w-0">
						<h2 className="text-[13px] font-extrabold m-0 truncate">
							{tr(
								ws.locale,
								"Trợ lý Mô tả & Đề xuất Thông minh",
								"Smart Intent & Advisor Hub",
							)}
						</h2>
					</div>
				</div>
				<button
					type="button"
					className="kn-btn kn-btn-sm"
					onClick={onToggleCollapse}
					data-testid="advisor-collapse-btn"
					aria-label={tr(ws.locale, "Thu gọn", "Collapse")}
				>
					«
				</button>
			</div>

			{/* 4 Arcane Chibi Tabs */}
			<div
				role="tablist"
				className="grid grid-cols-4 gap-1 p-1.5 border-b"
				style={{ background: "var(--color-card)" }}
			>
				{TABS.map((t) => {
					const active = ws.advisorTab === t.id;
					return (
						<button
							key={t.id}
							type="button"
							role="tab"
							aria-selected={active}
							data-testid={`advisor-tab-${t.id}`}
							onClick={() => ws.setAdvisorTab(t.id)}
							className="px-2 py-1.5 rounded-lg text-[11.5px] font-bold flex flex-col items-center gap-0.5 transition-all"
							style={{
								background: active ? "var(--color-accent)" : "transparent",
								color: active ? "#FFFFFF" : "var(--color-text-secondary)",
							}}
						>
							<ArcaneIcon name={t.icon} size={15} />
							<span>{ws.locale === "vi" ? t.labelVi : t.labelEn}</span>
						</button>
					);
				})}
			</div>

			{/* Tab Body */}
			<div className="flex-1 min-h-0 overflow-y-auto p-3.5 flex flex-col gap-3">
				{ws.advisorTab === "suggestions" ? (
					<>
						{/* Interactive 3D / Lottie Zombie Dragon Guardian */}
						<ZombieDragonPromptStage
							state={dragonState}
							emittedRunes={emittedRunes}
							theme={ws.theme}
							locale={ws.locale}
							reducedMotion={ws.reducedMotion}
							onReplayRoar={() => {
								const fallbackRunes =
									spokenRunes.length > 0
										? spokenRunes
										: diagnosticSuggestions
												.slice(0, 3)
												.map((s) =>
													(
														(ws.locale === "vi" ? s.titleVi : s.titleEn).split(
															"·",
														)[0] ?? ""
													)
														.trim()
														.slice(0, 18),
												)
												.filter(Boolean);
								triggerDragonSpeak(
									fallbackRunes.length > 0
										? fallbackRunes
										: ws.locale === "vi"
											? ["Cắt trắng", "Xóa trùng", "Chuẩn ngày"]
											: ["Trim text", "Deduplicate", "Format date"],
									2800,
								);
							}}
						/>

						{/* 0-Token Local Prompt Input */}
						<div className="flex flex-col gap-2">
							<div className="flex items-center justify-between gap-2">
								<span className="kn-pill kn-pill-mint">0-token local</span>
								<span
									className="text-[11px]"
									style={{ color: "var(--color-text-secondary)" }}
								>
									{tr(
										ws.locale,
										"Phân tích cú pháp Việt/Anh",
										"Bilingual NL parser",
									)}
								</span>
							</div>

							<textarea
								rows={3}
								value={ws.promptText}
								data-testid="advisor-prompt-textarea"
								onChange={(e) => bumpTypingActivity(e.target.value)}
								onBlur={() => setIsTyping(false)}
								placeholder={tr(
									ws.locale,
									"Mô tả bằng tiếng Việt (vd: Xóa dòng trùng theo id, cắt khoảng trắng customer_name, chuẩn hóa ngày)...",
									"Describe cleanup intent (e.g. deduplicate by id, trim customer_name, normalize dates)...",
								)}
								className="w-full p-2.5 rounded-xl border text-[12.5px] resize-y"
								style={{
									background: "var(--color-card)",
									color: "var(--color-text)",
								}}
							/>

							<div className="flex items-center gap-2">
								<button
									type="button"
									className="kn-btn kn-btn-primary flex-1"
									data-testid="analyze-prompt-btn"
									onClick={() => {
										setIsTyping(false);
										const res = ws.analyzePromptLocal();
										const parsedRunes =
											res && res.steps.length > 0
												? res.steps.map((s) => formatStepRune(s.op))
												: emittedRunes;
										triggerDragonSpeak(parsedRunes, 2800);
										if (res && res.steps.length > 0) {
											void ws.appendSteps(res.steps);
										}
									}}
								>
									<ArcaneIcon name="crystal-wand" size={14} />
									{tr(ws.locale, "Phân tích mô tả", "Analyze Intent")}
								</button>

								<button
									type="button"
									className="kn-btn kn-btn-mint"
									data-testid="ask-ai-gateway-btn"
									disabled={ws.aiResult?.status === "pending"}
									onClick={() => void ws.openAiConsent(ws.promptText)}
								>
									<ArcaneIcon name="sparkles" size={14} />
									{ws.aiResult?.status === "pending"
										? tr(ws.locale, "Đang hỏi AI...", "Contacting AI...")
										: tr(ws.locale, "Hỏi AI Gateway", "Ask AI Gateway")}
								</button>
							</div>

							<label className="flex items-center gap-2 text-[11.5px] cursor-pointer">
								<input
									type="checkbox"
									checked={ws.optInAiCategorySample}
									onChange={(e) =>
										ws.setOptInAiCategorySample(e.target.checked)
									}
								/>
								<span style={{ color: "var(--color-text-secondary)" }}>
									{tr(
										ws.locale,
										"Opt-in mẫu danh mục AI (chỉ nhãn thống kê, 0 dữ liệu nhạy cảm)",
										"Opt-in AI category sample (labels only, 0 PII)",
									)}
								</span>
							</label>
						</div>

						{/* Quick Suggest Chips */}
						<div className="flex flex-col gap-1.5">
							<span
								className="text-[11px] font-bold uppercase tracking-wider"
								style={{ color: "var(--color-text-secondary)" }}
							>
								{tr(ws.locale, "Gợi ý nhanh 1 chạm", "1-Click Quick Spells")}
							</span>
							<div className="flex flex-wrap gap-1.5">
								<button
									type="button"
									className="kn-btn kn-btn-sm kn-btn-mint"
									data-testid="chip-clean-diagnostics"
									onClick={() => void applyQuickChip("diag")}
								>
									{tr(
										ws.locale,
										"Dọn sạch theo chẩn đoán",
										"Fix from Diagnostics",
									)}
								</button>
								<button
									type="button"
									className="kn-btn kn-btn-sm"
									data-testid="chip-deduplicate"
									onClick={() => void applyQuickChip("dedup")}
								>
									{tr(ws.locale, "Xóa dòng trùng lặp", "Remove Duplicates")}
								</button>
								<button
									type="button"
									className="kn-btn kn-btn-sm"
									data-testid="chip-trim-dates"
									onClick={() => void applyQuickChip("trim_date")}
								>
									{tr(ws.locale, "Chuẩn hóa ngày & Trim", "Trim & Dates")}
								</button>
								<button
									type="button"
									className="kn-btn kn-btn-sm kn-btn-danger"
									data-testid="chip-block-cmd"
									onClick={() => void applyQuickChip("sec")}
								>
									{tr(ws.locale, "Lọc ô =CMD()", "Filter =CMD()")}
								</button>
							</div>
						</div>

						{/* Local Parse Feedback */}
						{ws.intentResult ? (
							<div
								className="p-2.5 rounded-xl border flex flex-col gap-1.5"
								style={{ background: "var(--color-card)" }}
								data-testid="intent-parse-feedback"
							>
								<div className="text-[12px] font-bold">
									{ws.locale === "vi"
										? ws.intentResult.summaryVi
										: ws.intentResult.summaryEn}
								</div>
								{ws.intentResult.unmatchedClauses.map((u) => (
									<div
										key={u.clause}
										className="text-[11px]"
										style={{ color: "var(--color-warning-ink)" }}
									>
										• {u.clause}: {ws.locale === "vi" ? u.hintVi : u.hintEn}
									</div>
								))}
							</div>
						) : null}

						{/* AI Gateway Proposal Result */}
						{ws.aiResult ? (
							<div
								className="p-3 rounded-xl border flex flex-col gap-2"
								style={{
									background:
										ws.aiResult.status === "fallback" ||
										ws.aiResult.status === "error"
											? "var(--color-warning-soft, var(--color-card))"
											: "var(--color-accent-soft)",
									borderColor:
										ws.aiResult.status === "fallback" ||
										ws.aiResult.status === "error"
											? "var(--color-warning)"
											: "var(--color-accent)",
								}}
								data-testid="ai-gateway-result"
								data-ai-status={ws.aiResult.status}
							>
								<div className="flex items-center justify-between gap-2 flex-wrap">
									<span className="kn-pill kn-pill-accent">
										{ws.aiResult.status} · {ws.aiResult.origin} ·{" "}
										{ws.aiResult.proposalId}
									</span>
									{ws.aiResult.errorCode ? (
										<span className="kn-pill kn-pill-warn font-mono-code">
											{ws.aiResult.errorCode}
										</span>
									) : null}
								</div>
								<p className="text-[11.5px] m-0">
									{ws.locale === "vi" ? ws.aiResult.noteVi : ws.aiResult.noteEn}
								</p>
								{ws.aiResult.status === "empty" ? (
									<div
										className="text-[11px] font-mono-code p-2 rounded-lg border"
										style={{ background: "var(--color-surface)" }}
										data-testid="ai-gateway-empty"
									>
										{tr(
											ws.locale,
											"Không có đề xuất mới từ AI Gateway. Bạn có thể tự thêm bước hoặc chỉnh mục tiêu.",
											"0 suggestions returned by AI Gateway. Add manual steps or refine your goal.",
										)}
									</div>
								) : null}
								{ws.aiResult.suggestions.map((sug) => (
									<div
										key={`${sug.op}-${sug.columnAlias}-${sug.reasonCode}`}
										className="p-2 rounded-lg border flex items-center justify-between gap-2"
										style={{ background: "var(--color-surface)" }}
									>
										<div className="min-w-0">
											<div className="font-mono-code font-bold text-[11.5px] truncate">
												{sug.op} ({sug.columnLabel ?? sug.columnAlias})
											</div>
											<div
												className="text-[10.5px] font-mono-code truncate"
												style={{ color: "var(--color-text-secondary)" }}
											>
												{sug.reasonCode}
											</div>
										</div>
										{sug.step ? (
											<button
												type="button"
												className="kn-btn kn-btn-sm kn-btn-mint shrink-0"
												onClick={() => void ws.appendSteps([sug.step!])}
											>
												+ {tr(ws.locale, "Thêm", "Add")}
											</button>
										) : null}
									</div>
								))}
							</div>
						) : null}

						{/* Proactive Diagnostics Suggestions */}
						{diagnosticSuggestions.length > 0 ? (
							<div className="flex flex-col gap-1.5">
								<span
									className="text-[11px] font-bold uppercase tracking-wider"
									style={{ color: "var(--color-text-secondary)" }}
								>
									{tr(ws.locale, "Chẩn đoán tự phát hiện", "Detected Issues")}
								</span>
								{diagnosticSuggestions.slice(0, 5).map((sug) => (
									<div
										key={sug.id}
										className="p-2.5 rounded-xl border flex items-center justify-between gap-2"
										style={{ background: "var(--color-card)" }}
									>
										<div className="min-w-0">
											<div className="font-bold text-[12px] truncate">
												{ws.locale === "vi" ? sug.titleVi : sug.titleEn}
											</div>
											<div
												className="text-[11px] truncate"
												style={{ color: "var(--color-text-secondary)" }}
											>
												{ws.locale === "vi" ? sug.whyVi : sug.whyEn}
											</div>
										</div>
										<button
											type="button"
											className="kn-btn kn-btn-sm kn-btn-mint shrink-0"
											onClick={() => void ws.appendSteps([sug.step])}
										>
											{tr(ws.locale, "Áp dụng", "Apply")}
										</button>
									</div>
								))}
							</div>
						) : null}
					</>
				) : null}

				{ws.advisorTab === "actions" ? (
					<div className="flex flex-col gap-3">
						<div
							className="p-3 rounded-xl border flex flex-col gap-2.5"
							style={{ background: "var(--color-card)" }}
						>
							<div className="font-bold text-[12.5px]">
								{tr(
									ws.locale,
									"Tạo Bước Biến Đổi Thủ Công",
									"Manual Step Builder",
								)}
							</div>

							<label className="flex flex-col gap-1 text-[11.5px]">
								<span style={{ color: "var(--color-text-secondary)" }}>
									{tr(
										ws.locale,
										"Phép toán an toàn (Allowlist):",
										"Safe Operation:",
									)}
								</span>
								<select
									value={manualOp}
									onChange={(e) =>
										setManualOp(e.target.value as typeof manualOp)
									}
									className="px-2.5 py-1.5 rounded-lg border text-[12px]"
									style={{ background: "var(--color-surface)" }}
								>
									<option value="trim_and_case">
										{tr(
											ws.locale,
											"Làm sạch khoảng trắng & NFC",
											"Trim & NFC Text",
										)}
									</option>
									<option value="deduplicate">
										{tr(
											ws.locale,
											"Xóa dòng trùng theo khóa",
											"Deduplicate by Key",
										)}
									</option>
									<option value="normalize_date">
										{tr(
											ws.locale,
											"Chuẩn hóa ngày (YYYY-MM-DD)",
											"Normalize Date",
										)}
									</option>
									<option value="parse_currency">
										{tr(
											ws.locale,
											"Chuẩn hóa số / tiền tệ",
											"Parse Currency / Decimal",
										)}
									</option>
									<option value="filter_null">
										{tr(
											ws.locale,
											"Loại bỏ ô trống (Not Null)",
											"Filter Not Null",
										)}
									</option>
									<option value="extract_genres">
										{tr(
											ws.locale,
											"Tách thể loại / mảng JSON dict (không nhân dòng)",
											"Extract Dict-Array Genres (film grain safe)",
										)}
									</option>
									<option value="derive_formula">
										{tr(
											ws.locale,
											"Công thức AST (+ - * / SUM)",
											"Derived Formula AST",
										)}
									</option>
								</select>
							</label>

							{manualOp !== "derive_formula" ? (
								<label className="flex flex-col gap-1 text-[11.5px]">
									<span style={{ color: "var(--color-text-secondary)" }}>
										{tr(ws.locale, "Cột mục tiêu:", "Target Column:")}
									</span>
									<select
										value={manualColId}
										onChange={(e) => setManualColId(e.target.value)}
										className="px-2.5 py-1.5 rounded-lg border text-[12px]"
										style={{ background: "var(--color-surface)" }}
									>
										{columns.map((c) => (
											<option key={c.columnId} value={c.columnId}>
												{c.displayLabel} ({c.inferredType})
											</option>
										))}
									</select>
								</label>
							) : (
								<div className="flex flex-col gap-2">
									<input
										type="text"
										value={formulaLabel}
										onChange={(e) => setFormulaLabel(e.target.value)}
										placeholder="Column name"
										className="px-2.5 py-1.5 rounded-lg border text-[12px]"
										style={{ background: "var(--color-surface)" }}
									/>
									<input
										type="text"
										value={formulaText}
										onChange={(e) => setFormulaText(e.target.value)}
										placeholder="e.g. amount * 1.1"
										className="px-2.5 py-1.5 rounded-lg border font-mono-code text-[12px]"
										style={{ background: "var(--color-surface)" }}
									/>
									{formulaPreview && !formulaPreview.ok ? (
										<span
											className="text-[11px]"
											style={{ color: "var(--color-error-ink)" }}
										>
											{ws.locale === "vi"
												? formulaPreview.messageVi
												: formulaPreview.messageEn}
										</span>
									) : null}
								</div>
							)}

							{manualOp === "normalize_date" ? (
								<select
									value={dateFormat}
									onChange={(e) =>
										setDateFormat(e.target.value as "ISO" | "DMY" | "MDY")
									}
									className="px-2.5 py-1.5 rounded-lg border text-[12px]"
									style={{ background: "var(--color-surface)" }}
								>
									<option value="DMY">DD/MM/YYYY</option>
									<option value="MDY">MM/DD/YYYY</option>
									<option value="ISO">YYYY-MM-DD (ISO)</option>
								</select>
							) : null}

							{manualOp === "extract_genres" ? (
								<div className="flex flex-col gap-2">
									<input
										type="text"
										value={genreKey}
										onChange={(e) => setGenreKey(e.target.value)}
										placeholder="Dict key (default: name)"
										className="px-2.5 py-1.5 rounded-lg border font-mono-code text-[12px]"
										style={{ background: "var(--color-surface)" }}
									/>
									<select
										value={genreOutputMode}
										onChange={(e) =>
											setGenreOutputMode(
												e.target.value as
													| "distinct_list"
													| "primary"
													| "json_array",
											)
										}
										className="px-2.5 py-1.5 rounded-lg border text-[12px]"
										style={{ background: "var(--color-surface)" }}
									>
										<option value="distinct_list">
											{tr(
												ws.locale,
												"Danh sách duy nhất (, )",
												"Distinct List (, )",
											)}
										</option>
										<option value="primary">
											{tr(
												ws.locale,
												"Thể loại chính (Đầu tiên)",
												"Primary Genre Only",
											)}
										</option>
										<option value="json_array">JSON String Array</option>
									</select>
								</div>
							) : null}

							<button
								type="button"
								className="kn-btn kn-btn-primary w-full"
								disabled={manualOp === "derive_formula" && !formulaPreview?.ok}
								onClick={() => void addManualStep()}
							>
								+ {tr(ws.locale, "Chèn bước vào quy trình", "Add Step to Flow")}
							</button>
						</div>

						{/* Policy Bound Rules */}
						<div
							className="p-3 rounded-xl border flex flex-col gap-2"
							style={{ background: "var(--color-card)" }}
						>
							<div className="font-bold text-[12.5px]">
								{tr(
									ws.locale,
									"Ràng buộc Miền Dữ liệu (Bound Rules)",
									"Domain Bound Rules",
								)}
							</div>
							<select
								value={boundCode}
								onChange={(e) => setBoundCode(e.target.value as BoundCode)}
								className="px-2 py-1.5 rounded-lg border text-[11.5px]"
								style={{ background: "var(--color-surface)" }}
							>
								{(Object.keys(ruleLabels) as BoundCode[]).map((code) => (
									<option key={code} value={code}>
										{code}: {ruleLabels[code]}
									</option>
								))}
							</select>
							<div className="grid grid-cols-2 gap-1.5">
								<select
									value={boundCol}
									onChange={(e) => setBoundCol(e.target.value)}
									className="px-2 py-1 rounded-lg border text-[11.5px]"
									style={{ background: "var(--color-surface)" }}
								>
									{columns.map((c) => (
										<option key={c.columnId} value={c.columnId}>
											{c.displayLabel}
										</option>
									))}
								</select>
								{pairRules.has(boundCode) ? (
									<select
										value={boundOther}
										onChange={(e) => setBoundOther(e.target.value)}
										className="px-2 py-1 rounded-lg border text-[11.5px]"
										style={{ background: "var(--color-surface)" }}
									>
										{columns.map((c) => (
											<option key={c.columnId} value={c.columnId}>
												{c.displayLabel}
											</option>
										))}
									</select>
								) : (
									<div className="flex gap-1">
										<input
											type="text"
											value={boundMin}
											onChange={(e) => setBoundMin(e.target.value)}
											placeholder="min"
											className="w-1/2 px-1.5 py-1 rounded-lg border text-[11px]"
											style={{ background: "var(--color-surface)" }}
										/>
										<input
											type="text"
											value={boundMax}
											onChange={(e) => setBoundMax(e.target.value)}
											placeholder="max"
											className="w-1/2 px-1.5 py-1 rounded-lg border text-[11px]"
											style={{ background: "var(--color-surface)" }}
										/>
									</div>
								)}
							</div>
							<button
								type="button"
								className="kn-btn kn-btn-sm kn-btn-mint"
								onClick={() => {
									const candidate = {
										code: boundCode,
										column: boundCol,
										...(pairRules.has(boundCode) ? { other: boundOther } : {}),
										...(boundCode === "NUM07" || boundCode === "DOM09"
											? { min: boundMin, max: boundMax }
											: {}),
									};
									if (!validRule(candidate)) return;
									void ws.updateBoundRules([
										...(ws.policy.boundRules ?? []),
										candidate,
									]);
								}}
							>
								+ {tr(ws.locale, "Bật ràng buộc kiểm tra", "Enable Bound Rule")}
							</button>
							{(ws.policy.boundRules ?? []).map((r) => (
								<div
									key={`${r.code}-${r.column}-${r.other ?? r.min ?? ""}`}
									className="text-[11px] flex items-center justify-between gap-2 p-1.5 rounded-lg border"
									style={{ background: "var(--color-surface)" }}
								>
									<span className="font-mono-code">
										{r.code} ({r.column})
									</span>
									<button
										type="button"
										className="text-[11px]"
										style={{ color: "var(--color-error-ink)" }}
										onClick={() =>
											void ws.updateBoundRules(
												(ws.policy.boundRules ?? []).filter(
													(item) => item !== r,
												),
											)
										}
									>
										✕
									</button>
								</div>
							))}
						</div>

						{/* Active Plan Step List */}
						{ws.plan.steps.length > 0 ? (
							<div className="flex flex-col gap-1.5">
								<span
									className="text-[11px] font-bold uppercase tracking-wider"
									style={{ color: "var(--color-text-secondary)" }}
								>
									{tr(ws.locale, "Thứ tự thực thi", "Pipeline Sequence")}
								</span>
								{ws.plan.steps.map((s, idx) => (
									<div
										key={s.id}
										className="p-2 rounded-xl border flex items-center justify-between gap-2 text-[11.5px]"
										style={{ background: "var(--color-surface)" }}
									>
										<span className="truncate font-semibold">
											{idx + 1}.{" "}
											{describeStepHuman(s, columns, ws.locale).title}
										</span>
										<button
											type="button"
											className="kn-btn kn-btn-sm kn-btn-danger"
											onClick={() => void ws.removeStep(s.id)}
										>
											✕
										</button>
									</div>
								))}
							</div>
						) : null}
					</div>
				) : null}

				{ws.advisorTab === "recipes" ? (
					<div className="flex flex-col gap-3">
						<div
							className="p-3 rounded-xl border flex flex-col gap-2"
							style={{ background: "var(--color-card)" }}
						>
							<div className="font-bold text-[12.5px]">
								{tr(
									ws.locale,
									"Lưu Quy Trình Thành Mẫu Cục Bộ",
									"Save Plan as Local Recipe",
								)}
							</div>
							<div className="flex gap-1.5">
								<input
									type="text"
									value={recipeName}
									onChange={(e) => setRecipeName(e.target.value)}
									placeholder={tr(
										ws.locale,
										"Tên mẫu (0 dữ liệu thô)...",
										"Recipe name...",
									)}
									className="flex-1 px-2.5 py-1.5 rounded-lg border text-[12px]"
									style={{ background: "var(--color-surface)" }}
								/>
								<button
									type="button"
									className="kn-btn kn-btn-primary kn-btn-sm"
									disabled={ws.plan.steps.length === 0}
									onClick={() => {
										void ws.saveCurrentPlanAsRecipe(recipeName).then((ok) => {
											if (ok) setRecipeName("");
										});
									}}
								>
									{tr(ws.locale, "Lưu", "Save")}
								</button>
							</div>
							{ws.recipes.map((rcp) => (
								<div
									key={rcp.recipeId}
									className="p-2 rounded-lg border flex items-center justify-between gap-2"
									style={{ background: "var(--color-surface)" }}
								>
									<span className="text-[12px] font-semibold truncate">
										{rcp.name} ({rcp.steps.length})
									</span>
									<div className="flex gap-1">
										<button
											type="button"
											className="kn-btn kn-btn-sm kn-btn-mint"
											onClick={() => void ws.applySavedRecipe(rcp)}
										>
											{tr(ws.locale, "Dùng", "Use")}
										</button>
										<button
											type="button"
											className="kn-btn kn-btn-sm kn-btn-danger"
											onClick={() => void ws.deleteSavedRecipe(rcp.recipeId)}
										>
											✕
										</button>
									</div>
								</div>
							))}
						</div>

						{/* Search Curated Templates */}
						<div className="flex gap-1.5">
							<input
								type="text"
								value={recipeQuery}
								onChange={(e) => setRecipeQuery(e.target.value)}
								placeholder={tr(
									ws.locale,
									"Tìm mẫu có sẵn...",
									"Search recipes...",
								)}
								className="flex-1 px-2.5 py-1.5 rounded-lg border text-[12px]"
								style={{ background: "var(--color-card)" }}
							/>
							<select
								value={recipeCat}
								onChange={(e) =>
									setRecipeCat(e.target.value as RecipeDomainCategory | "all")
								}
								className="px-2 py-1.5 rounded-lg border text-[11.5px]"
								style={{ background: "var(--color-card)" }}
							>
								<option value="all">All</option>
								<option value="sales">Sales</option>
								<option value="finance">Finance</option>
								<option value="crm">CRM</option>
							</select>
						</div>

						{curatedTemplates.map((tpl: CuratedRecipeTemplate) => (
							<div
								key={tpl.id}
								className="p-2.5 rounded-xl border flex flex-col gap-1.5"
								style={{ background: "var(--color-card)" }}
							>
								<div className="flex items-center justify-between gap-2">
									<span className="font-bold text-[12px]">
										{ws.locale === "vi" ? tpl.nameVi : tpl.nameEn}
									</span>
									<button
										type="button"
										className="kn-btn kn-btn-sm kn-btn-mint"
										onClick={() =>
											void ws.appendSteps(
												tpl.buildSteps(
													columns,
													ws.policy,
													ws.plan.steps.length + 1,
												),
											)
										}
									>
										{tr(ws.locale, "Áp dụng", "Apply")}
									</button>
								</div>
								<p
									className="text-[11px] m-0"
									style={{ color: "var(--color-text-secondary)" }}
								>
									{ws.locale === "vi" ? tpl.descVi : tpl.descEn}
								</p>
							</div>
						))}
					</div>
				) : null}

				{ws.advisorTab === "outliers" ? (
					<div className="flex flex-col gap-3">
						<label className="flex flex-col gap-1 text-[11.5px]">
							<span style={{ color: "var(--color-text-secondary)" }}>
								{tr(
									ws.locale,
									"Chọn cột số kiểm tra ngoại lai:",
									"Inspect numeric column:",
								)}
							</span>
							<select
								value={outlierColId}
								onChange={(e) => setOutlierColId(e.target.value)}
								className="px-2.5 py-1.5 rounded-lg border text-[12px]"
								style={{ background: "var(--color-card)" }}
							>
								{numericCols.length === 0 ? (
									<option value="">
										{tr(ws.locale, "Không có cột số", "No numeric columns")}
									</option>
								) : null}
								{numericCols.map((c) => (
									<option key={c.columnId} value={c.columnId}>
										{c.displayLabel}
									</option>
								))}
							</select>
						</label>

						{activeOutlierSummary && activeOutlierEntry ? (
							<div
								className="p-3 rounded-xl border flex flex-col gap-2"
								style={{ background: "var(--color-card)" }}
							>
								<div className="grid grid-cols-2 gap-2 text-[11.5px] font-mono-code">
									<div>Q1: {activeOutlierSummary.q1 ?? "—"}</div>
									<div>Q3: {activeOutlierSummary.q3 ?? "—"}</div>
									<div>Median: {activeOutlierSummary.median ?? "—"}</div>
									<div>P99: {activeOutlierSummary.p99 ?? "—"}</div>
									<div>Tukey Low: {activeOutlierSummary.tukeyLower ?? "—"}</div>
									<div>
										Tukey High: {activeOutlierSummary.tukeyUpper ?? "—"}
									</div>
								</div>

								<div className="flex flex-wrap gap-1.5 pt-2 border-t">
									{(["KEEP", "TUKEY_IQR", "P99"] as OutlierMethod[]).map(
										(method) => (
											<button
												key={method}
												type="button"
												className={`kn-btn kn-btn-sm ${
													ws.selectedOutlierMethod === method
														? "kn-btn-primary"
														: ""
												}`}
												onClick={() =>
													void ws.applyOutlierFilter(outlierColId, method)
												}
											>
												{method}
											</button>
										),
									)}
								</div>

								<div className="flex gap-1.5 items-center pt-1">
									<input
										type="number"
										value={customLow}
										onChange={(e) => setCustomLow(e.target.value)}
										className="w-24 px-2 py-1 rounded-lg border text-[11.5px]"
										style={{ background: "var(--color-surface)" }}
									/>
									<span>–</span>
									<input
										type="number"
										value={customHigh}
										onChange={(e) => setCustomHigh(e.target.value)}
										className="w-24 px-2 py-1 rounded-lg border text-[11.5px]"
										style={{ background: "var(--color-surface)" }}
									/>
									<button
										type="button"
										className="kn-btn kn-btn-sm kn-btn-mint"
										onClick={() => {
											const lo = Number(customLow);
											const hi = Number(customHigh);
											if (
												Number.isFinite(lo) &&
												Number.isFinite(hi) &&
												lo < hi
											) {
												const evalPreview = evaluateSortedBounds(
													activeOutlierEntry.sortedFinite,
													activeOutlierEntry.unknownCount,
													lo,
													hi,
												);
												if (evalPreview.keptCount >= 0) {
													void ws.applyOutlierFilter(
														outlierColId,
														"CUSTOM",
														lo,
														hi,
													);
												}
											}
										}}
									>
										CUSTOM
									</button>
								</div>
							</div>
						) : null}
					</div>
				) : null}
			</div>
		</aside>
	);
}
