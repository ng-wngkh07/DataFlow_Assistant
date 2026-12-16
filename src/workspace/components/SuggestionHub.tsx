import {
	Activity,
	Bookmark,
	ChevronLeft,
	ChevronRight,
	Plus,
	SlidersHorizontal,
	Sparkles,
	Trash2,
	Wand2,
	X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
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
	UNIVERSAL_FILE_ACCEPT,
} from "../../domain/index.ts";
import type { AdvisorTabId } from "../controller/types.ts";
import type { WorkspaceController } from "../controller/useDataFlowWorkspace.ts";
import { tr } from "../i18n.ts";

export interface SuggestionHubProps {
	ws: WorkspaceController;
	collapsed: boolean;
	onToggleCollapse: () => void;
}

const TABS: Array<{
	id: AdvisorTabId;
	labelVi: string;
	labelEn: string;
}> = [
	{ id: "suggestions", labelVi: "Gợi ý", labelEn: "Suggest" },
	{ id: "actions", labelVi: "Thêm bước", labelEn: "Steps" },
	{ id: "recipes", labelVi: "Mẫu lưu", labelEn: "Recipes" },
	{ id: "outliers", labelVi: "Ngoại lệ", labelEn: "Outliers" },
];

function TabIcon({ id }: { id: AdvisorTabId }) {
	if (id === "suggestions") return <Sparkles size={14} />;
	if (id === "actions") return <SlidersHorizontal size={14} />;
	if (id === "recipes") return <Bookmark size={14} />;
	return <Activity size={14} />;
}

export function SuggestionHub({
	ws,
	collapsed,
	onToggleCollapse,
}: SuggestionHubProps) {
	const columns = ws.descriptor?.columns ?? [];

	// Manual Action State
	const [manualOp, setManualOp] = useState<
		| "trim_and_case"
		| "deduplicate"
		| "normalize_date"
		| "parse_currency"
		| "filter_null"
		| "fill_missing"
		| "rename_column"
		| "filter_compare"
		| "extract_genres"
		| "derive_formula"
		| "standardize_categories"
		| "winsorize_outliers"
		| "split_column"
		| "lookup_join"
		| "mask_pii"
	>("trim_and_case");
	const [dedupFuzzy, setDedupFuzzy] = useState(false);
	const [dedupKeep, setDedupKeep] = useState<"first_source" | "most_complete">(
		"first_source",
	);
	const [stdCatChoice, setStdCatChoice] = useState<
		"most_frequent" | "first_seen"
	>("most_frequent");
	const [winsorizeMode, setWinsorizeMode] = useState<"mad" | "iqr">("mad");
	const [splitDelimiter, setSplitDelimiter] = useState<string>(",");
	const [splitTargetLabel, setSplitTargetLabel] = useState<string>("part_1");
	const [splitPartIndex, setSplitPartIndex] = useState<number>(0);
	const [refRightKey, setRefRightKey] = useState<string>("");
	const [refBringCol, setRefBringCol] = useState<string>("");
	const [refPrefix, setRefPrefix] = useState<string>("ref_");
	const [maskStrategy, setMaskStrategy] = useState<
		"redact" | "partial_mask" | "hash_sha256"
	>("partial_mask");
	const [manualColId, setManualColId] = useState<string>(
		() => columns[0]?.columnId ?? "c1",
	);
	const [trimCasing, setTrimCasing] = useState<
		"none" | "lower" | "upper" | "title"
	>("none");
	const [currencyPreset, setCurrencyPreset] = useState<
		"vi-VN|VND|0" | "en-US|USD|2" | "en-US|EUR|2"
	>("vi-VN|VND|0");
	const [fillMode, setFillMode] = useState<"literal" | "median" | "mean">(
		"literal",
	);
	const [fillLiteral, setFillLiteral] = useState<string>("N/A");
	const [renameNewLabel, setRenameNewLabel] = useState<string>("");
	const [filterCompareOp, setFilterCompareOp] = useState<
		"eq" | "neq" | "gt" | "gte" | "lt" | "lte"
	>("gt");
	const [filterCompareVal, setFilterCompareVal] = useState<string>("0");
	const [dateFormat, setDateFormat] = useState<"ISO" | "DMY" | "MDY">("DMY");
	const [resolvedDisambigs, setResolvedDisambigs] = useState<
		Record<string, string>
	>({});
	useEffect(() => {
		void ws.intentResult;
		setResolvedDisambigs({});
	}, [ws.intentResult]);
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
	const activeColumns = useMemo(
		() =>
			ws.previewReport?.columns ??
			ws.manifest?.columns ??
			ws.descriptor?.columns ??
			[],
		[ws.previewReport, ws.manifest, ws.descriptor],
	);
	const numericCols = useMemo(
		() =>
			activeColumns.filter(
				(c) => c.inferredType === "decimal" || c.inferredType === "integer",
			),
		[activeColumns],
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
			!outlierColId ||
			!numericCols.some((c) => c.columnId === outlierColId)
		) {
			const nextOutlierId = numericCols[0]?.columnId ?? "";
			if (nextOutlierId !== outlierColId) {
				setOutlierColId(nextOutlierId);
			}
		}
	}, [columns, numericCols, manualColId, outlierColId]);

	useEffect(() => {
		void ws.previewReport?.previewId;
		if (ws.advisorTab === "outliers" && outlierColId) {
			void ws.loadOutlierForColumn(outlierColId);
		}
	}, [
		ws.advisorTab,
		outlierColId,
		ws.previewReport?.previewId,
		ws.loadOutlierForColumn,
	]);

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
				className="w-full lg:w-[52px] shrink-0 kn-surface flex lg:flex-col items-center justify-between lg:justify-start p-2 lg:py-3 gap-2"
				data-testid="suggestion-hub-collapsed"
			>
				<button
					type="button"
					className="kn-btn kn-btn-sm px-2"
					onClick={onToggleCollapse}
					data-testid="advisor-expand-btn"
					aria-label={tr(ws.locale, "Mở công cụ làm sạch", "Expand tools")}
				>
					<ChevronRight size={15} />
				</button>
				<div className="flex lg:flex-col gap-1.5">
					{TABS.map((t) => (
						<button
							key={t.id}
							type="button"
							className={`kn-btn kn-btn-sm px-2 ${ws.advisorTab === t.id ? "kn-btn-primary" : ""}`}
							title={ws.locale === "vi" ? t.labelVi : t.labelEn}
							onClick={() => {
								ws.setAdvisorTab(t.id);
								onToggleCollapse();
							}}
						>
							<TabIcon id={t.id} />
						</button>
					))}
				</div>
			</aside>
		);
	}

	const applyQuickChip = async (
		chipId: "diag" | "dedup" | "trim_date" | "sec",
	) => {
		if (!ws.descriptor) return;
		if (chipId === "diag") {
			const fixes = diagnosticSuggestions.map((s) => s.step).slice(0, 4);
			if (fixes.length > 0) await ws.appendSteps(fixes);
			return;
		}
		if (chipId === "dedup") {
			const idCol =
				columns.find(
					(c) => c.inferredRole === "id" || /id|ma/i.test(c.displayLabel),
				) ?? columns[0];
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
		const noteCol =
			columns.find((c) => /note|formula|text/i.test(c.displayLabel)) ??
			columns.find((c) => c.inferredType === "text");
		if (noteCol) {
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
					casing: trimCasing,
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
			const [locStr, currStr, scaleStr] = currencyPreset.split("|");
			await ws.appendSteps([
				{
					id: uid,
					enabled: true,
					op: "parse_currency",
					columnId: manualColId,
					locale: locStr === "en-US" ? "en-US" : "vi-VN",
					currency: currStr || "VND",
					scale: Number(scaleStr ?? 0),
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
					keep: dedupKeep,
					incompleteKey: "keep",
					...(dedupFuzzy ? { fuzzy: true } : {}),
				},
			]);
		} else if (manualOp === "standardize_categories") {
			await ws.appendSteps([
				{
					id: uid,
					enabled: true,
					op: "standardize_categories",
					columnId: manualColId,
					mode: "key_collision",
					canonicalChoice: stdCatChoice,
				},
			]);
		} else if (manualOp === "winsorize_outliers") {
			await ws.applyWinsorizeStep(manualColId, winsorizeMode);
		} else if (manualOp === "split_column") {
			const cleanLabel =
				splitTargetLabel.trim() || `${manualColId}_part${splitPartIndex + 1}`;
			const targetColId = allocateDerivedColumnId(cleanLabel, columns);
			await ws.appendSteps([
				{
					id: uid,
					enabled: true,
					op: "split_column",
					sourceColumnId: manualColId,
					delimiter: splitDelimiter || ",",
					targetColumnId: targetColId,
					targetLabel: cleanLabel,
					partIndex: splitPartIndex,
					trimParts: true,
				},
			]);
		} else if (manualOp === "lookup_join") {
			const rk =
				refRightKey || ws.referenceTableMeta?.columns[0]?.displayLabel || "";
			const bk =
				refBringCol ||
				ws.referenceTableMeta?.columns[1]?.displayLabel ||
				ws.referenceTableMeta?.columns[0]?.displayLabel ||
				"";
			if (!rk || !bk) return;
			await ws.appendSteps([
				{
					id: uid,
					enabled: true,
					op: "lookup_join",
					leftKeyColumnId: manualColId,
					rightKeyColumn: rk,
					bringColumns: [bk],
					prefix: refPrefix.trim() || "ref_",
					flagOrphans: true,
				},
			]);
		} else if (manualOp === "mask_pii") {
			await ws.appendSteps([
				{
					id: uid,
					enabled: true,
					op: "mask_pii",
					columnId: manualColId,
					strategy: maskStrategy,
					preserveLast: 4,
					salt: "kndataflow-pii-v1",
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
		} else if (manualOp === "fill_missing") {
			await ws.appendSteps([
				{
					id: uid,
					enabled: true,
					op: "fill_missing",
					columnId: manualColId,
					source:
						fillMode === "literal"
							? {
									kind: "literal",
									value: /^-?\d+$/.test(fillLiteral.trim())
										? { tag: "integer", value: fillLiteral.trim() }
										: /^-?\d+\.\d+$/.test(fillLiteral.trim())
											? { tag: "decimal", value: fillLiteral.trim() }
											: { tag: "text", value: fillLiteral || "N/A" },
								}
							: { kind: "statistic", stat: fillMode, scale: 2 },
				},
			]);
		} else if (manualOp === "rename_column") {
			const cleanLabel = renameNewLabel.trim();
			if (!cleanLabel) return;
			await ws.appendSteps([
				{
					id: uid,
					enabled: true,
					op: "rename_column",
					columnId: manualColId,
					newLabel: cleanLabel,
				},
			]);
		} else if (manualOp === "filter_compare") {
			const rawV = filterCompareVal.trim();
			await ws.appendSteps([
				{
					id: uid,
					enabled: true,
					op: "filter_rows",
					predicate: {
						kind: "compare",
						columnId: manualColId,
						op: filterCompareOp,
						value: /^-?\d+$/.test(rawV)
							? { tag: "integer", value: rawV }
							: /^-?\d+\.\d+$/.test(rawV)
								? { tag: "decimal", value: rawV }
								: { tag: "text", value: rawV },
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
			className="w-full lg:w-[370px] xl:w-[400px] shrink-0 kn-surface flex flex-col min-w-0 min-h-0 overflow-hidden"
			data-testid="suggestion-hub"
		>
			{/* Header */}
			<div className="px-3.5 py-2.5 border-b flex items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0">
					<Wand2
						size={16}
						style={{ color: "var(--color-accent-ink)" }}
						className="shrink-0"
					/>
					<h2 className="text-[13.5px] font-bold m-0 truncate">
						{tr(ws.locale, "Công cụ làm sạch", "Cleaning Tools")}
					</h2>
				</div>
				<button
					type="button"
					className="kn-btn kn-btn-sm kn-btn-ghost px-1.5"
					onClick={onToggleCollapse}
					data-testid="advisor-collapse-btn"
					aria-label={tr(ws.locale, "Thu gọn công cụ", "Collapse tools")}
				>
					<ChevronLeft size={15} />
				</button>
			</div>

			{/* 4 Clean Tabs */}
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
							className="px-2 py-1.5 rounded-lg text-[11.5px] font-semibold flex flex-col items-center gap-0.5 transition-colors"
							style={{
								background: active ? "var(--color-surface)" : "transparent",
								color: active
									? "var(--color-accent-ink)"
									: "var(--color-text-secondary)",
								boxShadow: active ? "0 1px 2px var(--color-shadow)" : "none",
							}}
						>
							<TabIcon id={t.id} />
							<span>{ws.locale === "vi" ? t.labelVi : t.labelEn}</span>
						</button>
					);
				})}
			</div>

			{/* Tab Body */}
			<div className="flex-1 min-h-0 overflow-y-auto p-3.5 flex flex-col gap-3.5">
				{ws.advisorTab === "suggestions" ? (
					<>
						{/* Plain-language prompt input */}
						<div className="flex flex-col gap-2">
							<div className="flex items-center justify-between gap-2">
								<label
									htmlFor="advisor-prompt-textarea"
									className="text-[12.5px] font-bold"
								>
									{tr(
										ws.locale,
										"Mô tả điều bạn muốn sửa",
										"Describe what to clean",
									)}
								</label>
								<span className="kn-pill kn-pill-mint text-[10.5px]">
									{tr(ws.locale, "Quy tắc / AI", "Rules / AI")}
								</span>
							</div>

							<textarea
								id="advisor-prompt-textarea"
								rows={3}
								value={ws.promptText}
								data-testid="advisor-prompt-textarea"
								onChange={(e) => ws.setPromptText(e.target.value)}
								placeholder={tr(
									ws.locale,
									"Ví dụ: Xóa dòng trùng theo id, cắt khoảng trắng customer_name, chuẩn hóa ngày...",
									"E.g. Deduplicate by id, trim customer_name, normalize dates...",
								)}
								className="kn-input w-full text-[12.5px] resize-y"
							/>

							<div className="flex items-center gap-2">
								<button
									type="button"
									className="kn-btn kn-btn-primary flex-1"
									data-testid="analyze-prompt-btn"
									onClick={() => {
										const res = ws.analyzePromptLocal();
										if (res && res.steps.length > 0) {
											void ws.appendSteps(res.steps);
										}
									}}
								>
									<Wand2 size={14} />
									{tr(ws.locale, "Phân tích (Offline)", "Apply Offline")}
								</button>

								<button
									type="button"
									className="kn-btn kn-btn-mint"
									data-testid="ask-ai-gateway-btn"
									disabled={ws.aiResult?.status === "pending"}
									onClick={() => void ws.openAiConsent(ws.promptText)}
								>
									<Sparkles size={14} />
									{ws.aiResult?.status === "pending"
										? tr(ws.locale, "Đang hỏi...", "Asking...")
										: tr(ws.locale, "Hỏi AI", "Ask AI")}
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
										"Cho phép gửi nhãn thống kê ẩn danh nếu dùng AI (0 dữ liệu gốc)",
										"Opt-in anonymized category labels for AI (0 raw cells)",
									)}
								</span>
							</label>
						</div>

						{/* 1-Click Quick Chips */}
						<div className="flex flex-col gap-1.5">
							<span
								className="text-[11.5px] font-bold"
								style={{ color: "var(--color-text-secondary)" }}
							>
								{tr(ws.locale, "Gợi ý nhanh 1 chạm", "1-Click Quick Actions")}
							</span>
							<div className="flex flex-wrap gap-1.5">
								<button
									type="button"
									className="kn-btn kn-btn-sm kn-btn-mint"
									data-testid="chip-clean-diagnostics"
									onClick={() => void applyQuickChip("diag")}
								>
									{tr(ws.locale, "Sửa tất cả cảnh báo", "Fix All Alerts")}
								</button>
								<button
									type="button"
									className="kn-btn kn-btn-sm"
									data-testid="chip-deduplicate"
									onClick={() => void applyQuickChip("dedup")}
								>
									{tr(ws.locale, "Xóa dòng trùng", "Remove Duplicates")}
								</button>
								<button
									type="button"
									className="kn-btn kn-btn-sm"
									data-testid="chip-trim-dates"
									onClick={() => void applyQuickChip("trim_date")}
								>
									{tr(ws.locale, "Chuẩn ngày & Trim", "Trim & Dates")}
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
								className="kn-card-muted p-2.5 flex flex-col gap-2"
								data-testid="intent-parse-feedback"
							>
								<div className="text-[12px] font-semibold">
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
								{ws.intentResult.disambiguations.map((dis) => {
									const chosenLabel = resolvedDisambigs[dis.clause];
									return (
										<div
											key={dis.clause}
											data-testid="disambiguation-card"
											className="disambiguation-card"
										>
											<div className="text-[11.5px] font-semibold">
												{ws.locale === "vi" ? dis.messageVi : dis.messageEn}
											</div>
											<div
												className="text-[11px] font-mono-code"
												style={{ color: "var(--color-text-secondary)" }}
											>
												"{dis.clause}"
											</div>
											{chosenLabel ? (
												<div
													className="text-[11.5px] font-semibold"
													style={{ color: "var(--color-success-ink)" }}
												>
													✓{" "}
													{tr(
														ws.locale,
														`Đã thêm bước cho cột ${chosenLabel}`,
														`Added step for column ${chosenLabel}`,
													)}
												</div>
											) : (
												<div className="flex flex-wrap gap-1.5 pt-0.5">
													{dis.candidates.map((cand) => (
														<button
															key={`${dis.clause}-${cand.columnId}`}
															type="button"
															className="kn-btn kn-btn-sm disambiguation-chip"
															data-testid={`disambiguation-chip-${cand.columnId}`}
															onClick={() => {
																if (cand.suggestedStep) {
																	void ws.appendSteps([
																		{
																			...cand.suggestedStep,
																			id: `${cand.suggestedStep.id}_${Date.now().toString().slice(-3)}`,
																		},
																	]);
																	setResolvedDisambigs((prev) => ({
																		...prev,
																		[dis.clause]: cand.displayLabel,
																	}));
																}
															}}
														>
															+ {cand.displayLabel}
														</button>
													))}
												</div>
											)}
										</div>
									);
								})}
							</div>
						) : null}

						{/* AI Gateway Result */}
						{ws.aiResult ? (
							<div
								className="p-3 rounded-xl border flex flex-col gap-2"
								style={{
									background:
										ws.aiResult.status === "fallback" ||
										ws.aiResult.status === "error"
											? "var(--color-warning-soft)"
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
									<span className="kn-pill kn-pill-accent text-[11px]">
										{ws.aiResult.status} · {ws.aiResult.origin}
									</span>
									{ws.aiResult.errorCode ? (
										<span className="kn-pill kn-pill-warn font-mono-code text-[11px]">
											{ws.aiResult.errorCode}
										</span>
									) : null}
								</div>
								<p className="text-[12px] m-0">
									{ws.locale === "vi" ? ws.aiResult.noteVi : ws.aiResult.noteEn}
								</p>
								{ws.aiResult.status === "empty" ? (
									<div
										className="text-[11.5px] p-2 rounded-lg border"
										style={{ background: "var(--color-surface)" }}
										data-testid="ai-gateway-empty"
									>
										{tr(
											ws.locale,
											"Không có đề xuất mới từ AI. Bạn có thể tự thêm bước hoặc chỉnh lại mô tả.",
											"0 suggestions returned by AI. Add manual steps or refine your goal.",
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
												<Plus size={12} />
												{tr(ws.locale, "Thêm", "Add")}
											</button>
										) : null}
									</div>
								))}
							</div>
						) : null}

						{/* Detected Issues Suggestions */}
						{diagnosticSuggestions.length > 0 ? (
							<div className="flex flex-col gap-1.5">
								<span
									className="text-[11.5px] font-bold"
									style={{ color: "var(--color-text-secondary)" }}
								>
									{tr(ws.locale, "Lỗi tìm thấy trong bảng", "Detected Issues")}
								</span>
								{diagnosticSuggestions.slice(0, 5).map((sug) => (
									<div
										key={sug.id}
										className="kn-card-muted p-2.5 flex items-center justify-between gap-2"
									>
										<div className="min-w-0">
											<div className="font-semibold text-[12px] truncate">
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
						<div className="kn-card-muted p-3 flex flex-col gap-2.5">
							<div className="font-bold text-[13px]">
								{tr(ws.locale, "Thêm bước sửa thủ công", "Add Cleaning Step")}
							</div>

							<label className="flex flex-col gap-1 text-[12px]">
								<span style={{ color: "var(--color-text-secondary)" }}>
									{tr(ws.locale, "Thao tác:", "Operation:")}
								</span>
								<select
									value={manualOp}
									onChange={(e) =>
										setManualOp(e.target.value as typeof manualOp)
									}
									className="kn-select text-[12.5px]"
								>
									<option value="trim_and_case">
										{tr(
											ws.locale,
											"Làm sạch khoảng trắng & ký tự ẩn",
											"Trim & Normalize Text",
										)}
									</option>
									<option value="deduplicate">
										{tr(
											ws.locale,
											"Xóa dòng trùng theo cột khóa",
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
											"Parse Currency / Number",
										)}
									</option>
									<option value="filter_null">
										{tr(
											ws.locale,
											"Loại bỏ dòng thiếu dữ liệu (Null)",
											"Filter Not Null",
										)}
									</option>
									<option value="fill_missing">
										{tr(
											ws.locale,
											"Điền giá trị thiếu (Literal / Median / Mean)",
											"Fill Missing Values",
										)}
									</option>
									<option value="rename_column">
										{tr(ws.locale, "Đổi tên cột", "Rename Column")}
									</option>
									<option value="filter_compare">
										{tr(
											ws.locale,
											"Lọc dòng theo điều kiện so sánh",
											"Filter Rows by Condition",
										)}
									</option>
									<option value="extract_genres">
										{tr(
											ws.locale,
											"Tách danh sách từ cột JSON",
											"Extract Dict-Array Values",
										)}
									</option>
									<option value="derive_formula">
										{tr(
											ws.locale,
											"Tạo cột tính toán theo công thức",
											"Derived Formula Column",
										)}
									</option>
									<option value="standardize_categories">
										{tr(
											ws.locale,
											"Gom nhóm biến thể / chuẩn hóa danh mục",
											"Standardize Categories (Fuzzy Cluster)",
										)}
									</option>
									<option value="winsorize_outliers">
										{tr(
											ws.locale,
											"Chặn biên ngoại lệ (Winsorize MAD / IQR)",
											"Winsorize Outliers (Clamp Bounds)",
										)}
									</option>
									<option value="split_column">
										{tr(
											ws.locale,
											"Tách cột thành nhiều cột mới",
											"Split Column into Multiple Columns",
										)}
									</option>
									<option value="lookup_join">
										{tr(
											ws.locale,
											"Nối bảng tham chiếu (Lookup Join)",
											"Lookup Join (Reference Table)",
										)}
									</option>
									<option value="mask_pii">
										{tr(
											ws.locale,
											"Ẩn danh / Mã hóa PII (HIPAA/GDPR)",
											"Mask / Hash PII (HIPAA/GDPR)",
										)}
									</option>
								</select>
							</label>

							{manualOp !== "derive_formula" ? (
								<label className="flex flex-col gap-1 text-[12px]">
									<span style={{ color: "var(--color-text-secondary)" }}>
										{tr(ws.locale, "Áp dụng cho cột:", "Target Column:")}
									</span>
									<select
										value={manualColId}
										onChange={(e) => setManualColId(e.target.value)}
										className="kn-select text-[12.5px]"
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
										placeholder={tr(ws.locale, "Tên cột mới", "Column name")}
										className="kn-input text-[12.5px]"
									/>
									<input
										type="text"
										value={formulaText}
										onChange={(e) => setFormulaText(e.target.value)}
										placeholder="e.g. amount * 1.1"
										className="kn-input font-mono-code text-[12.5px]"
									/>
									{formulaPreview && !formulaPreview.ok ? (
										<span
											className="text-[11.5px]"
											style={{ color: "var(--color-error-ink)" }}
										>
											{ws.locale === "vi"
												? formulaPreview.messageVi
												: formulaPreview.messageEn}
										</span>
									) : null}
								</div>
							)}

							{manualOp === "trim_and_case" ? (
								<select
									value={trimCasing}
									onChange={(e) =>
										setTrimCasing(e.target.value as typeof trimCasing)
									}
									className="kn-select text-[12.5px]"
								>
									<option value="none">
										{tr(
											ws.locale,
											"Giữ nguyên hoa/thường",
											"Keep original case",
										)}
									</option>
									<option value="title">
										{tr(ws.locale, "Viết Hoa Chữ Đầu (Title)", "Title Case")}
									</option>
									<option value="upper">
										{tr(ws.locale, "VIẾT HOA TOÀN BỘ (UPPER)", "UPPERCASE")}
									</option>
									<option value="lower">
										{tr(ws.locale, "viết thường toàn bộ (lower)", "lowercase")}
									</option>
								</select>
							) : null}

							{manualOp === "parse_currency" ? (
								<select
									value={currencyPreset}
									onChange={(e) =>
										setCurrencyPreset(e.target.value as typeof currencyPreset)
									}
									className="kn-select text-[12.5px]"
								>
									<option value="vi-VN|VND|0">VND · 1.250.000 ₫ (vi-VN)</option>
									<option value="en-US|USD|2">USD · $1,250.00 (en-US)</option>
									<option value="en-US|EUR|2">EUR · €1,250.00 (en-US)</option>
								</select>
							) : null}

							{manualOp === "fill_missing" ? (
								<div className="flex flex-col gap-2">
									<select
										value={fillMode}
										onChange={(e) =>
											setFillMode(e.target.value as typeof fillMode)
										}
										className="kn-select text-[12.5px]"
									>
										<option value="literal">
											{tr(ws.locale, "Điền giá trị cố định", "Fixed Literal")}
										</option>
										<option value="median">
											{tr(ws.locale, "Điền trung vị (Median)", "Column Median")}
										</option>
										<option value="mean">
											{tr(ws.locale, "Điền trung bình (Mean)", "Column Mean")}
										</option>
									</select>
									{fillMode === "literal" ? (
										<input
											type="text"
											value={fillLiteral}
											onChange={(e) => setFillLiteral(e.target.value)}
											placeholder="N/A"
											className="kn-input text-[12.5px]"
										/>
									) : null}
								</div>
							) : null}

							{manualOp === "rename_column" ? (
								<input
									type="text"
									value={renameNewLabel}
									onChange={(e) => setRenameNewLabel(e.target.value)}
									placeholder={tr(ws.locale, "Tên cột mới", "New column name")}
									className="kn-input text-[12.5px]"
								/>
							) : null}

							{manualOp === "filter_compare" ? (
								<div className="grid grid-cols-3 gap-1.5">
									<select
										value={filterCompareOp}
										onChange={(e) =>
											setFilterCompareOp(
												e.target.value as typeof filterCompareOp,
											)
										}
										className="kn-select text-[12.5px]"
									>
										<option value="gt">&gt;</option>
										<option value="gte">&gt;=</option>
										<option value="lt">&lt;</option>
										<option value="lte">&lt;=</option>
										<option value="eq">=</option>
										<option value="neq">!=</option>
									</select>
									<input
										type="text"
										value={filterCompareVal}
										onChange={(e) => setFilterCompareVal(e.target.value)}
										placeholder={tr(ws.locale, "Giá trị", "Value")}
										className="kn-input col-span-2 text-[12.5px]"
									/>
								</div>
							) : null}

							{manualOp === "normalize_date" ? (
								<select
									value={dateFormat}
									onChange={(e) =>
										setDateFormat(e.target.value as "ISO" | "DMY" | "MDY")
									}
									className="kn-select text-[12.5px]"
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
										className="kn-input font-mono-code text-[12.5px]"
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
										className="kn-select text-[12.5px]"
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
												"Giá trị chính (Đầu tiên)",
												"Primary Only",
											)}
										</option>
										<option value="json_array">JSON String Array</option>
									</select>
								</div>
							) : null}

							{manualOp === "deduplicate" ? (
								<div className="flex flex-col gap-2 text-[12px]">
									<label className="flex items-center gap-2 cursor-pointer">
										<input
											type="checkbox"
											checked={dedupFuzzy}
											onChange={(e) => setDedupFuzzy(e.target.checked)}
										/>
										<span>
											{tr(
												ws.locale,
												"Khớp gần đúng (Fuzzy Levenshtein ≤ 2)",
												"Fuzzy match (Levenshtein ≤ 2)",
											)}
										</span>
									</label>
									<select
										value={dedupKeep}
										onChange={(e) =>
											setDedupKeep(
												e.target.value as "first_source" | "most_complete",
											)
										}
										className="kn-select text-[12.5px]"
									>
										<option value="first_source">
											{tr(
												ws.locale,
												"Giữ dòng xuất hiện đầu tiên",
												"Keep first source row",
											)}
										</option>
										<option value="most_complete">
											{tr(
												ws.locale,
												"Giữ bản đầy đủ thông tin nhất",
												"Keep most complete row",
											)}
										</option>
									</select>
								</div>
							) : null}

							{manualOp === "standardize_categories" ? (
								<select
									value={stdCatChoice}
									onChange={(e) =>
										setStdCatChoice(
											e.target.value as "most_frequent" | "first_seen",
										)
									}
									className="kn-select text-[12.5px]"
								>
									<option value="most_frequent">
										{tr(
											ws.locale,
											"Chuẩn hóa theo nhãn phổ biến nhất",
											"Canonical: Most frequent spelling",
										)}
									</option>
									<option value="first_seen">
										{tr(
											ws.locale,
											"Chuẩn hóa theo nhãn xuất hiện đầu",
											"Canonical: First seen spelling",
										)}
									</option>
								</select>
							) : null}

							{manualOp === "winsorize_outliers" ? (
								<select
									value={winsorizeMode}
									onChange={(e) =>
										setWinsorizeMode(e.target.value as "mad" | "iqr")
									}
									className="kn-select text-[12.5px]"
								>
									<option value="mad">
										{tr(
											ws.locale,
											"Ngưỡng MAD (3.5× Modified Z)",
											"MAD Bounds (3.5× Modified Z)",
										)}
									</option>
									<option value="iqr">
										{tr(ws.locale, "Ngưỡng Tukey IQR", "Tukey IQR Bounds")}
									</option>
								</select>
							) : null}

							{manualOp === "split_column" ? (
								<div className="flex flex-col gap-1.5">
									<input
										type="text"
										value={splitDelimiter}
										onChange={(e) => setSplitDelimiter(e.target.value)}
										placeholder={tr(
											ws.locale,
											"Ký tự tách (VD: , hoặc -)",
											"Delimiter (e.g. , or -)",
										)}
										className="kn-input font-mono-code text-[12.5px]"
									/>
									<div className="grid grid-cols-2 gap-1.5">
										<input
											type="text"
											value={splitTargetLabel}
											onChange={(e) => setSplitTargetLabel(e.target.value)}
											placeholder="part_1"
											className="kn-input text-[12px]"
										/>
										<input
											type="number"
											min={0}
											max={32}
											value={splitPartIndex}
											onChange={(e) =>
												setSplitPartIndex(Math.max(0, Number(e.target.value)))
											}
											placeholder="Index (0)"
											className="kn-input text-[12px]"
										/>
									</div>
								</div>
							) : null}

							{manualOp === "lookup_join" ? (
								<div className="flex flex-col gap-2 text-[12px]">
									<label className="kn-btn kn-btn-sm cursor-pointer">
										<input
											type="file"
											accept={UNIVERSAL_FILE_ACCEPT}
											data-testid="ref-table-input"
											className="hidden"
											onChange={(e) => {
												const f = e.target.files?.[0];
												if (f) {
													void ws.loadReferenceTable(f).then((meta) => {
														if (meta && meta.columns.length > 0) {
															setRefRightKey(meta.columns[0]!.displayLabel);
															setRefBringCol(
																meta.columns[1]?.displayLabel ??
																	meta.columns[0]!.displayLabel,
															);
														}
													});
												}
												e.currentTarget.value = "";
											}}
										/>
										{ws.referenceTableMeta
											? `${ws.referenceTableMeta.name} (${ws.referenceTableMeta.rowCount})`
											: tr(
													ws.locale,
													"Nạp bảng tham chiếu (.CSV/.XLSX/.JSON/...)",
													"Load Reference Table",
												)}
									</label>
									{ws.referenceTableMeta ? (
										<div className="grid grid-cols-2 gap-1.5">
											<select
												value={refRightKey}
												onChange={(e) => setRefRightKey(e.target.value)}
												className="kn-select text-[12px]"
											>
												{ws.referenceTableMeta.columns.map((c) => (
													<option key={c.columnId} value={c.displayLabel}>
														Key: {c.displayLabel}
													</option>
												))}
											</select>
											<select
												value={refBringCol}
												onChange={(e) => setRefBringCol(e.target.value)}
												className="kn-select text-[12px]"
											>
												{ws.referenceTableMeta.columns.map((c) => (
													<option key={c.columnId} value={c.displayLabel}>
														Add: {c.displayLabel}
													</option>
												))}
											</select>
										</div>
									) : null}
									<input
										type="text"
										value={refPrefix}
										onChange={(e) => setRefPrefix(e.target.value)}
										placeholder="Prefix (ref_)"
										className="kn-input font-mono-code text-[12px]"
									/>
								</div>
							) : null}

							{manualOp === "mask_pii" ? (
								<select
									value={maskStrategy}
									onChange={(e) =>
										setMaskStrategy(e.target.value as typeof maskStrategy)
									}
									className="kn-select text-[12.5px]"
								>
									<option value="partial_mask">
										{tr(
											ws.locale,
											"Che một phần (giữ 4 ký tự cuối / miền email)",
											"Partial Mask (keep last 4 chars / domain)",
										)}
									</option>
									<option value="redact">
										{tr(
											ws.locale,
											"Ẩn toàn bộ ([REDACTED])",
											"Full Redact ([REDACTED])",
										)}
									</option>
									<option value="hash_sha256">
										{tr(
											ws.locale,
											"Băm SHA-256 cố định (Pseudonymize)",
											"Deterministic SHA-256 Hash",
										)}
									</option>
								</select>
							) : null}

							<button
								type="button"
								className="kn-btn kn-btn-primary w-full"
								disabled={
									(manualOp === "derive_formula" && !formulaPreview?.ok) ||
									(manualOp === "lookup_join" && !ws.referenceTableMeta)
								}
								onClick={() => void addManualStep()}
							>
								<Plus size={14} />
								{tr(ws.locale, "Thêm bước này", "Add Step")}
							</button>
						</div>

						{/* Domain Bound Rules in Clean Disclosure */}
						<details className="kn-card-muted p-3">
							<summary className="font-bold text-[12.5px] select-none">
								{tr(
									ws.locale,
									"Quy tắc kiểm tra nâng cao (Bound Rules)",
									"Validation Rules (Bound Rules)",
								)}
							</summary>
							<div className="flex flex-col gap-2 pt-2.5">
								<select
									value={boundCode}
									onChange={(e) => setBoundCode(e.target.value as BoundCode)}
									className="kn-select text-[12px]"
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
										className="kn-select text-[12px]"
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
											className="kn-select text-[12px]"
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
												className="kn-input w-1/2 px-1.5 py-1 text-[11.5px]"
											/>
											<input
												type="text"
												value={boundMax}
												onChange={(e) => setBoundMax(e.target.value)}
												placeholder="max"
												className="kn-input w-1/2 px-1.5 py-1 text-[11.5px]"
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
											...(pairRules.has(boundCode)
												? { other: boundOther }
												: {}),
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
									<Plus size={12} />
									{tr(ws.locale, "Bật quy tắc", "Enable Rule")}
								</button>
								{(ws.policy.boundRules ?? []).map((r) => (
									<div
										key={`${r.code}-${r.column}-${r.other ?? r.min ?? ""}`}
										className="text-[11.5px] flex items-center justify-between gap-2 p-1.5 rounded-lg border"
										style={{ background: "var(--color-surface)" }}
									>
										<span className="font-mono-code">
											{r.code} ({r.column})
										</span>
										<button
											type="button"
											className="bg-transparent border-0 p-0.5"
											style={{ color: "var(--color-error-ink)" }}
											onClick={() =>
												void ws.updateBoundRules(
													(ws.policy.boundRules ?? []).filter(
														(item) => item !== r,
													),
												)
											}
										>
											<X size={12} />
										</button>
									</div>
								))}
							</div>
						</details>

						{/* Active Plan Sequence */}
						{ws.plan.steps.length > 0 ? (
							<div className="flex flex-col gap-1.5">
								<span
									className="text-[11.5px] font-bold"
									style={{ color: "var(--color-text-secondary)" }}
								>
									{tr(ws.locale, "Thứ tự thực thi", "Step Sequence")}
								</span>
								{ws.plan.steps.map((s, idx) => (
									<div
										key={s.id}
										className="p-2 rounded-lg border flex items-center justify-between gap-2 text-[12px]"
										style={{ background: "var(--color-surface)" }}
									>
										<span className="truncate font-semibold">
											{idx + 1}.{" "}
											{describeStepHuman(s, columns, ws.locale).title}
										</span>
										<button
											type="button"
											className="kn-btn kn-btn-sm kn-btn-danger px-1.5"
											onClick={() => void ws.removeStep(s.id)}
											aria-label={tr(ws.locale, "Xóa bước", "Remove step")}
										>
											<Trash2 size={12} />
										</button>
									</div>
								))}
							</div>
						) : null}
					</div>
				) : null}

				{ws.advisorTab === "recipes" ? (
					<div className="flex flex-col gap-3">
						<div className="kn-card-muted p-3 flex flex-col gap-2">
							<div className="font-bold text-[12.5px]">
								{tr(
									ws.locale,
									"Lưu quy trình hiện tại làm mẫu",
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
										"Đặt tên mẫu...",
										"Recipe name...",
									)}
									className="kn-input flex-1 text-[12px]"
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
							<div className="flex items-center justify-between gap-2 flex-wrap pt-1">
								<label className="kn-btn kn-btn-sm cursor-pointer">
									<input
										type="file"
										accept=".json,.kndf.json"
										data-testid="import-recipe-file-input"
										className="hidden"
										onChange={(e) => {
											const f = e.target.files?.[0];
											if (f) void ws.importRecipeFile(f);
											e.currentTarget.value = "";
										}}
									/>
									{tr(
										ws.locale,
										"Nhập file mẫu (.kndf.json)",
										"Import .kndf.json",
									)}
								</label>
							</div>
							{ws.recipeDriftWarning ? (
								<div
									className="p-2 rounded-lg border text-[11.5px]"
									style={{
										background: "var(--color-warning-soft)",
										color: "var(--color-warning-ink)",
									}}
								>
									{tr(
										ws.locale,
										`Schema drift khi áp dụng "${ws.recipeDriftWarning.recipeName}": ${ws.recipeDriftWarning.ambiguousCount} cột mơ hồ, ${ws.recipeDriftWarning.missingSlots.length} cột thiếu.`,
										`Schema drift on "${ws.recipeDriftWarning.recipeName}": ${ws.recipeDriftWarning.ambiguousCount} ambiguous, ${ws.recipeDriftWarning.missingSlots.length} missing.`,
									)}
								</div>
							) : null}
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
											className="kn-btn kn-btn-sm"
											onClick={() => ws.exportRecipeFile(rcp)}
										>
											.kndf
										</button>
										<button
											type="button"
											className="kn-btn kn-btn-sm kn-btn-mint"
											onClick={() => void ws.applySavedRecipe(rcp)}
										>
											{tr(ws.locale, "Dùng", "Use")}
										</button>
										<button
											type="button"
											className="kn-btn kn-btn-sm kn-btn-danger px-1.5"
											onClick={() => void ws.deleteSavedRecipe(rcp.recipeId)}
										>
											<X size={12} />
										</button>
									</div>
								</div>
							))}
						</div>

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
								className="kn-input flex-1 text-[12px]"
							/>
							<select
								value={recipeCat}
								onChange={(e) =>
									setRecipeCat(e.target.value as RecipeDomainCategory | "all")
								}
								className="kn-select text-[12px]"
							>
								<option value="all">All</option>
								<option value="sales">Sales</option>
								<option value="finance">Finance</option>
								<option value="crm">CRM</option>
								<option value="ecommerce">E-Commerce</option>
								<option value="compliance">Compliance / PII</option>
							</select>
						</div>

						{curatedTemplates.map((tpl: CuratedRecipeTemplate) => (
							<div
								key={tpl.id}
								className="kn-card-muted p-2.5 flex flex-col gap-1.5"
							>
								<div className="flex items-center justify-between gap-2">
									<span className="font-bold text-[12.5px]">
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
									className="text-[11.5px] m-0"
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
						<label className="flex flex-col gap-1 text-[12px]">
							<span style={{ color: "var(--color-text-secondary)" }}>
								{tr(
									ws.locale,
									"Chọn cột số để kiểm tra ngoại lệ:",
									"Inspect numeric column:",
								)}
							</span>
							<select
								value={outlierColId}
								onChange={(e) => setOutlierColId(e.target.value)}
								className="kn-select text-[12.5px]"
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
							<div className="kn-card-muted p-3 flex flex-col gap-2.5">
								<div className="grid grid-cols-2 gap-2 text-[12px] font-mono-code">
									<div>Q1: {activeOutlierSummary.q1 ?? "—"}</div>
									<div>Q3: {activeOutlierSummary.q3 ?? "—"}</div>
									<div>Median: {activeOutlierSummary.median ?? "—"}</div>
									<div>P99: {activeOutlierSummary.p99 ?? "—"}</div>
									<div>Tukey Low: {activeOutlierSummary.tukeyLower ?? "—"}</div>
									<div>
										Tukey High: {activeOutlierSummary.tukeyUpper ?? "—"}
									</div>
									{activeOutlierSummary.madAvailable ? (
										<>
											<div>MAD Low: {activeOutlierSummary.madLower ?? "—"}</div>
											<div>
												MAD High: {activeOutlierSummary.madUpper ?? "—"}
											</div>
										</>
									) : null}
								</div>

								<div className="flex flex-wrap gap-1.5 pt-2 border-t">
									{(["KEEP", "TUKEY_IQR", "MAD", "P99"] as OutlierMethod[]).map(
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
									<button
										type="button"
										className="kn-btn kn-btn-sm kn-btn-mint"
										data-testid="apply-winsorize-btn"
										onClick={() =>
											void ws.applyWinsorizeStep(
												outlierColId,
												activeOutlierSummary.madAvailable ? "mad" : "iqr",
											)
										}
									>
										{tr(
											ws.locale,
											"Chặn biên (Winsorize)",
											"Clamp Bounds (Winsorize)",
										)}
									</button>
								</div>

								<div className="flex gap-1.5 items-center pt-1">
									<input
										type="number"
										value={customLow}
										onChange={(e) => setCustomLow(e.target.value)}
										className="kn-input w-24 px-2 py-1 text-[12px]"
									/>
									<span>–</span>
									<input
										type="number"
										value={customHigh}
										onChange={(e) => setCustomHigh(e.target.value)}
										className="kn-input w-24 px-2 py-1 text-[12px]"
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
