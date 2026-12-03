import {
	Bookmark,
	BookOpen,
	CheckCircle2,
	Eye,
	Filter,
	GripVertical,
	Layers,
	Play,
	Plus,
	Redo2,
	ShieldCheck,
	Sparkles,
	Undo2,
	Wand2,
	Zap,
} from "lucide-react";
import { useState } from "react";
import {
	type ApprovalGrant,
	BUDGET_LIMITS,
	type ColumnDescriptor,
	type OutlierSummary,
	type PlanStep,
	type PolicySnapshot,
	type PreviewReport,
	type PreviewRowSample,
	type ProfileReport,
	type SnapshotDescriptor,
	type UnknownPolicy,
	type VerifiedRunManifest,
} from "../../domain/index.ts";
import type { Recipe } from "../../storage/recipes.ts";
import { type Locale, t } from "../i18n.ts";
import {
	type AiSuggestionResult,
	AiSuggestionResultCard,
} from "./AiSuggestionResult.tsx";
import { type ColumnQuickAction, DataGrid } from "./DataGrid.tsx";
import { NodeInspectorDrawer } from "./NodeInspectorDrawer.tsx";
import { OutlierAdvisorPanel } from "./OutlierAdvisorPanel.tsx";
import { PlanFlowCanvas } from "./PlanFlowCanvas.tsx";
import { RecipeGalleryPanel } from "./RecipeGalleryPanel.tsx";
import { type LoadSourceRows, StepDiagnostics } from "./StepDiagnostics.tsx";
import { SuggestionHub } from "./SuggestionHub.tsx";

type LeftTab = "advisor" | "palette" | "gallery" | "tools";

interface PlanStageProps {
	loadSourceRows: LoadSourceRows;
	initialPrompt: string;
	leftTab: LeftTab;
	onLeftTabChange: (tab: LeftTab) => void;
	locale: Locale;
	busy: boolean;
	descriptor: SnapshotDescriptor | null;
	profile: ProfileReport | null;
	verifiedManifest: VerifiedRunManifest | null;
	policy: PolicySnapshot;
	planSteps: readonly PlanStep[];
	selectedStepId: string | null;
	preview: PreviewReport | null;
	nodePreview: PreviewReport | null;
	nodePreviewLoading: boolean;
	rawSampleRows: readonly PreviewRowSample[];
	approval: ApprovalGrant | null;
	confirmEmpty: boolean;
	autoPreview: boolean;
	canUndo: boolean;
	canRedo: boolean;
	recipes: readonly Recipe[];
	numericColumns: readonly ColumnDescriptor[];
	selectedOutlierColId: string;
	aiSuggestion: AiSuggestionResult | null;
	onAddAiStep: (step: PlanStep) => void;
	outlierData: {
		columnId: string;
		columnLabel: string;
		summary: OutlierSummary;
		sortedFinite: number[];
		unknownCount: number;
	} | null;
	onSelectStep: (id: string) => void;
	onInspectNode: (nodeId: string) => void;
	onOpenNdv: (nodeId: string, initialRightTab?: "output" | "rejected") => void;
	onColumnQuickAction: (columnId: string, action: ColumnQuickAction) => void;
	onAddStep: (step: PlanStep, insertAfterIndex?: number) => void;
	onApplyStepsBatch: (steps: PlanStep[], summaryText: string) => void;
	onUpdateStep: (step: PlanStep) => void;
	onMoveStep: (index: number, direction: -1 | 1) => void;
	onToggleStep: (id: string) => void;
	onDuplicateStep: (id: string) => void;
	onRemoveStep: (id: string) => void;
	onUndo: () => void;
	onRedo: () => void;
	onToggleAutoPreview: () => void;
	onOpenAiConsent: (optInCategoryCols: string[]) => void;
	onOpenOutlierAiConsent: () => void;
	onSaveRecipe: () => void;
	onApplyRecipe: (recipe: Recipe) => void;
	onSelectOutlierColumn: (columnId: string) => void;
	onApplyOutlierFilter: (params: {
		columnId: string;
		lower: number | null;
		upper: number | null;
		unknownPolicy: UnknownPolicy;
	}) => void;
	onPreview: () => void;
	onApprove: () => void;
	onRunVerify: () => void;
	onConfirmEmptyChange: (checked: boolean) => void;
}

const NODE_PALETTE_GROUPS: {
	groupKey: string;
	titleVi: string;
	titleEn: string;
	accent: string;
	items: {
		op: PlanStep["op"];
		vi: string;
		en: string;
		descVi: string;
		descEn: string;
	}[];
}[] = [
	{
		groupKey: "cleaner",
		titleVi: "Làm sạch (Cleaners)",
		titleEn: "Cleaners",
		accent: "var(--status-ok)",
		items: [
			{
				op: "trim_and_case",
				vi: "Chuẩn hóa chữ & khoảng trắng",
				en: "Trim & Case",
				descVi: "NFC, cắt đầu/cuối, gộp dấu cách, HOA/thường/Title",
				descEn: "NFC, trim, collapse spaces, upper/lower/title",
			},
			{
				op: "deduplicate",
				vi: "Xóa dòng trùng lặp",
				en: "Deduplicate",
				descVi: "Trùng toàn dòng hoặc theo cột khóa ID",
				descEn: "Whole-row or key-column dedup (keep first)",
			},
			{
				op: "fill_missing",
				vi: "Điền ô trống / thiếu",
				en: "Fill Missing",
				descVi: "Điền hằng số, Trung vị (Median) hoặc Trung bình",
				descEn: "Fill with literal, Median, or Mean",
			},
		],
	},
	{
		groupKey: "transform",
		titleVi: "Biến đổi (Transformers)",
		titleEn: "Transformers",
		accent: "var(--info-text)",
		items: [
			{
				op: "normalize_date",
				vi: "Chuẩn hóa ngày → ISO",
				en: "Normalize Date",
				descVi: "DMY / MDY / Excel 1900-1904 → YYYY-MM-DD",
				descEn: "DMY / MDY / Excel serial → YYYY-MM-DD",
			},
			{
				op: "parse_currency",
				vi: "Tách số tiền tệ",
				en: "Parse Currency",
				descVi: "Chuyển VND/USD có dấu chấm/phẩy sang số chuẩn",
				descEn: "Parse formatted currency strings to decimals",
			},
			{
				op: "extract_code_pattern",
				vi: "Tách mã / Prefix / Slice",
				en: "Extract Code Pattern",
				descVi: "Tách theo dấu gạch, lấy N ký tự đầu hoặc cắt đoạn",
				descEn: "Split delimiter, prefix, or character slice",
			},
			{
				op: "derive_formula_check",
				vi: "Tạo / Kiểm tra công thức",
				en: "Formula Check / Derive",
				descVi: "Tính cột mới hoặc đối chiếu A * B = C",
				descEn: "Compute new column or verify A * B = C",
			},
			{
				op: "rename_column",
				vi: "Đổi tên cột hiển thị",
				en: "Rename Column",
				descVi: "Cập nhật nhãn hiển thị giữ nguyên mã cột gốc",
				descEn: "Rename display header cleanly",
			},
		],
	},
	{
		groupKey: "filter_agg",
		titleVi: "Lọc nhánh & Tổng hợp",
		titleEn: "Filter & Aggregate",
		accent: "var(--status-warn)",
		items: [
			{
				op: "filter_rows",
				vi: "Lọc dòng theo điều kiện",
				en: "Filter Rows",
				descVi: "So sánh số/chữ, rỗng/không rỗng, danh sách IN",
				descEn: "Numeric/text comparison, null check, or IN list",
			},
			{
				op: "aggregate_group",
				vi: "Tổng hợp theo nhóm",
				en: "Group & Aggregate",
				descVi: "Nhánh phụ: SUM / MEAN / MEDIAN / COUNT / MIN / MAX",
				descEn: "Side-branch: SUM / MEAN / MEDIAN / COUNT",
			},
		],
	},
];

export function PlanStage({
	loadSourceRows,
	initialPrompt,
	leftTab,
	onLeftTabChange,
	locale,
	busy,
	descriptor,
	profile,
	verifiedManifest,
	policy,
	planSteps,
	selectedStepId,
	preview,
	nodePreview,
	nodePreviewLoading,
	rawSampleRows,
	approval,
	confirmEmpty,
	autoPreview,
	canUndo,
	canRedo,
	recipes,
	numericColumns,
	selectedOutlierColId,
	aiSuggestion,
	onAddAiStep,
	outlierData,
	onSelectStep,
	onInspectNode,
	onOpenNdv,
	onColumnQuickAction,
	onAddStep,
	onApplyStepsBatch,
	onUpdateStep,
	onMoveStep,
	onToggleStep,
	onDuplicateStep,
	onRemoveStep,
	onUndo,
	onRedo,
	onToggleAutoPreview,
	onOpenAiConsent,
	onOpenOutlierAiConsent,
	onSaveRecipe,
	onApplyRecipe,
	onSelectOutlierColumn,
	onApplyOutlierFilter,
	onPreview,
	onApprove,
	onRunVerify,
	onConfirmEmptyChange,
}: PlanStageProps) {
	const [previewPage, setPreviewPage] = useState(0);

	if (!descriptor) {
		return (
			<div
				className="df-card p-8 text-center text-sm"
				style={{ color: "var(--text-secondary)" }}
			>
				{t(locale, "noDataset")}
			</div>
		);
	}

	const cols = descriptor.columns;
	const firstTextCol = cols.find((c) => c.inferredType === "text") ?? cols[0];
	const firstNumCol =
		cols.find(
			(c) => c.inferredType === "integer" || c.inferredType === "decimal",
		) ?? cols[0];
	const secondNumCol =
		cols.find(
			(c) =>
				c.columnId !== firstNumCol?.columnId &&
				(c.inferredType === "integer" || c.inferredType === "decimal"),
		) ?? firstNumCol;
	const firstDateCol =
		cols.find((c) => c.inferredRole === "date" || c.inferredType === "date") ??
		cols[0];
	const firstCatCol =
		cols.find((c) => c.inferredRole === "category") ?? firstTextCol;

	const makeDefaultStep = (op: PlanStep["op"]): PlanStep | null => {
		const seq = planSteps.length + 1;
		const id = `${op.slice(0, 6)}_${seq}_${Date.now().toString(36).slice(-3)}`;
		if (op === "deduplicate") {
			return {
				id,
				enabled: true,
				op: "deduplicate",
				mode: "whole_row",
				keep: "first_source",
				incompleteKey: "keep",
			};
		}
		if (op === "trim_and_case" && firstTextCol) {
			return {
				id,
				enabled: true,
				op: "trim_and_case",
				columnId: firstTextCol.columnId,
				nfc: true,
				trim: true,
				collapseSpaces: true,
				casing: "none",
				locale: policy.locale,
			};
		}
		if (op === "fill_missing" && firstNumCol) {
			return {
				id,
				enabled: true,
				op: "fill_missing",
				columnId: firstNumCol.columnId,
				source:
					firstNumCol.inferredType === "integer" ||
					firstNumCol.inferredType === "decimal"
						? { kind: "statistic", stat: "median", scale: 2 }
						: { kind: "literal", value: { tag: "text", value: "N/A" } },
			};
		}
		if (op === "normalize_date" && firstDateCol) {
			return {
				id,
				enabled: true,
				op: "normalize_date",
				columnId: firstDateCol.columnId,
				inputFormat: "DMY",
				onInvalid: "keep_and_flag",
			};
		}
		if (op === "parse_currency" && firstTextCol) {
			return {
				id,
				enabled: true,
				op: "parse_currency",
				columnId: firstTextCol.columnId,
				locale: policy.locale,
				currency: policy.locale === "vi-VN" ? "VND" : "USD",
				scale: policy.locale === "vi-VN" ? 0 : 2,
				rounding: "half_up",
				onInvalid: "keep_and_flag",
			};
		}
		if (op === "filter_rows" && firstNumCol) {
			return {
				id,
				enabled: true,
				op: "filter_rows",
				predicate: {
					kind: "compare",
					columnId: firstNumCol.columnId,
					op: "gt",
					value: { tag: "integer", value: "50" },
				},
				unknownPolicy: "keep",
			};
		}
		if (op === "extract_code_pattern" && firstTextCol) {
			return {
				id,
				enabled: true,
				op: "extract_code_pattern",
				sourceColumnId: firstTextCol.columnId,
				targetColumnId: `d_code_${seq}`,
				targetLabel: `${firstTextCol.displayLabel}_part`,
				strategy: { kind: "split", delimiter: "-", index: 0 },
			};
		}
		if (op === "derive_formula_check" && firstNumCol && secondNumCol) {
			return {
				id,
				enabled: true,
				op: "derive_formula_check",
				mode: "create",
				expression: {
					kind: "binary",
					op: "+",
					left: { kind: "column", columnId: firstNumCol.columnId },
					right: { kind: "column", columnId: secondNumCol.columnId },
				},
				targetColumnId: `d_calc_${seq}`,
				targetLabel: `calc_${seq}`,
				scale: 2,
				tolerance: 0,
			};
		}
		if (op === "aggregate_group" && firstCatCol) {
			return {
				id,
				enabled: true,
				op: "aggregate_group",
				groupColumnIds: [firstCatCol.columnId],
				measureColumnId: firstNumCol?.columnId,
				aggregation: firstNumCol ? "sum" : "count_rows",
				includeMissingGroup: true,
			};
		}
		if (op === "rename_column" && firstTextCol) {
			return {
				id,
				enabled: true,
				op: "rename_column",
				columnId: firstTextCol.columnId,
				newLabel: `${firstTextCol.displayLabel}_clean`,
			};
		}
		return null;
	};

	const handleInsertOp = (op: PlanStep["op"], insertAfterIndex?: number) => {
		const step = makeDefaultStep(op);
		if (step) onAddStep(step, insertAfterIndex);
	};

	const previewPageSize = 25;
	const previewRows = preview?.sampleRows ?? [];
	const pagedPreviewRows = previewRows.slice(
		previewPage * previewPageSize,
		(previewPage + 1) * previewPageSize,
	);

	return (
		<section className="flex flex-col gap-4">
			<header className="df-card df-dataset">
				<div>
					<h1>
						{locale === "vi" ? "Lập quy trình xử lý" : "Build a data workflow"}
					</h1>
					<p>
						{locale === "vi"
							? "Chọn thao tác, xem trước thay đổi, rồi duyệt và chạy để kiểm chứng."
							: "Choose operations, preview changes, then approve and run to verify them."}
					</p>
				</div>
			</header>
			{/* TOP STUDIO ACTION BAR: Undo/Redo + Reactive Auto-Preview + Guided 1-2-3 Execution */}
			<div className="df-card px-4 py-3 flex flex-wrap items-center justify-between gap-3">
				<div className="flex flex-wrap items-center gap-2">
					{/* Undo / Redo */}
					<div
						className="inline-flex items-center rounded-lg border overflow-hidden"
						style={{ borderColor: "var(--border-subtle)" }}
					>
						<button
							type="button"
							data-testid="btn-undo"
							title="Undo (Ctrl+Z)"
							aria-label="Undo"
							disabled={!canUndo}
							className="df-btn-secondary px-2.5 py-1.5 text-xs inline-flex items-center gap-1 border-0 rounded-none cursor-pointer"
							onClick={onUndo}
						>
							<Undo2 className="w-3.5 h-3.5" />
							<span className="hidden sm:inline">Undo</span>
						</button>
						<button
							type="button"
							data-testid="btn-redo"
							title="Redo (Ctrl+Y)"
							aria-label="Redo"
							disabled={!canRedo}
							className="df-btn-secondary px-2.5 py-1.5 text-xs inline-flex items-center gap-1 border-0 border-l rounded-none cursor-pointer"
							style={{ borderColor: "var(--border-subtle)" }}
							onClick={onRedo}
						>
							<Redo2 className="w-3.5 h-3.5" />
							<span className="hidden sm:inline">Redo</span>
						</button>
					</div>

					{/* Reactive Auto-Preview Toggle (Orange Data Mining style) */}
					<button
						type="button"
						data-testid="btn-auto-preview"
						className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer inline-flex items-center gap-1.5 transition-all"
						style={{
							backgroundColor: autoPreview
								? "var(--accent-soft)"
								: "var(--bg-surface)",
							color: autoPreview
								? "var(--accent-primary)"
								: "var(--text-secondary)",
							borderColor: autoPreview
								? "var(--accent-primary)"
								: "var(--border-subtle)",
						}}
						onClick={onToggleAutoPreview}
					>
						<Zap className="w-3.5 h-3.5" />
						{locale === "vi"
							? `Tự động Xem trước: ${autoPreview ? "BẬT" : "TẮT"}`
							: `Reactive Preview: ${autoPreview ? "ON" : "OFF"}`}
					</button>

					{/* Quick 1-click Filter > 50 shortcut for fast testing & common workflows */}
					<button
						type="button"
						data-testid="add-filter-gt50-step"
						className="df-btn-secondary px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer inline-flex items-center gap-1"
						onClick={() => handleInsertOp("filter_rows")}
					>
						<Filter className="w-3.5 h-3.5" />
						{locale === "vi" ? "+ Lọc > 50" : "+ Filter > 50"}
					</button>
				</div>

				{/* Guided 1 -> 2 -> 3 Preview / Approve / Run & Verify Bar */}
				<div className="flex flex-wrap items-center gap-2">
					<button
						type="button"
						data-testid="btn-preview"
						disabled={busy}
						className="df-btn-secondary px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
						onClick={() => {
							setPreviewPage(0);
							onPreview();
						}}
					>
						<Eye className="w-3.5 h-3.5" />
						{t(locale, "previewBtn")}
					</button>

					{preview?.requiresEmptyConfirm && (
						<label className="flex items-center gap-1 text-xs font-medium">
							<input
								type="checkbox"
								checked={confirmEmpty}
								onChange={(e) => onConfirmEmptyChange(e.target.checked)}
							/>
							{t(locale, "emptyConfirmLabel")}
						</label>
					)}

					<button
						type="button"
						data-testid="btn-approve"
						disabled={
							busy ||
							!preview ||
							(preview.requiresEmptyConfirm && !confirmEmpty)
						}
						className="df-btn-secondary px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
						style={{
							borderColor: approval
								? "var(--status-ok)"
								: "var(--border-subtle)",
							color: approval ? "var(--status-ok)" : "var(--text-primary)",
						}}
						onClick={onApprove}
					>
						<CheckCircle2 className="w-3.5 h-3.5" />
						{t(locale, "approveBtn")}
					</button>

					<button
						type="button"
						data-testid="btn-run-verify"
						disabled={busy || !approval}
						className="df-btn-primary px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
						onClick={onRunVerify}
					>
						<Play className="w-3.5 h-3.5" />
						{t(locale, "runVerifyBtn")}
					</button>

					<span
						className="text-[11px] font-semibold px-2.5 py-1 rounded-full hidden 2xl:inline-flex items-center gap-1"
						style={{
							backgroundColor: approval
								? "var(--status-ok-bg)"
								: "var(--status-warn-bg)",
							color: approval ? "var(--status-ok)" : "var(--status-warn)",
						}}
					>
						<ShieldCheck className="w-3.5 h-3.5" />
						{approval ? t(locale, "approvedBadge") : t(locale, "staleBadge")}
					</span>
				</div>
			</div>

			{/* 3-PANE VISUAL DATA FLOW STUDIO */}
			<div className="df-workbench">
				{/* LEFT PANE: Tabbed Advisor / Draggable Node Palette / Outliers & Recipes */}
				<div className="df-workbench-tools flex flex-col gap-3">
					<div
						className="grid grid-cols-2 gap-1 p-1 rounded-xl border"
						style={{
							backgroundColor: "var(--bg-muted)",
							borderColor: "var(--border-subtle)",
						}}
					>
						{(
							[
								["advisor", locale === "vi" ? "Đề xuất" : "Advisor", Sparkles],
								[
									"palette",
									locale === "vi" ? "Thao tác" : "Operations",
									Layers,
								],
								["gallery", locale === "vi" ? "Mẫu" : "Recipes", BookOpen],
								["tools", locale === "vi" ? "Ngoại lệ" : "Outliers", Wand2],
							] as const
						).map(([id, label, Icon]) => {
							const active = leftTab === id;
							return (
								<button
									key={id}
									type="button"
									data-testid={`left-tab-${id}`}
									className="px-2 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer inline-flex items-center justify-center gap-1 transition-all"
									style={{
										backgroundColor: active
											? "var(--accent-button)"
											: "transparent",
										color: active
											? "var(--accent-contrast)"
											: "var(--text-primary)",
									}}
									onClick={() => onLeftTabChange(id)}
								>
									<Icon className="w-3.5 h-3.5 shrink-0" />
									<span>{label}</span>
								</button>
							);
						})}
					</div>

					{leftTab === "advisor" && aiSuggestion?.kind === "plan" && (
						<AiSuggestionResultCard
							result={aiSuggestion}
							locale={locale}
							draftActions={{
								steps: planSteps,
								disabled:
									busy || planSteps.length >= BUDGET_LIMITS.maxPlanSteps,
								onAdd: onAddAiStep,
							}}
						/>
					)}

					{leftTab === "advisor" && (
						<SuggestionHub
							initialPrompt={initialPrompt}
							locale={locale}
							columns={cols}
							profile={profile}
							policy={policy}
							sampleRows={
								preview?.sampleRows.length ? preview.sampleRows : rawSampleRows
							}
							outlierSummary={outlierData?.summary ?? null}
							outlierColId={selectedOutlierColId}
							existingStepCount={planSteps.length}
							onApplySteps={onApplyStepsBatch}
							onOpenAiConsent={onOpenAiConsent}
						/>
					)}

					{leftTab === "palette" && (
						<div className="df-card p-3.5 flex flex-col gap-3">
							<div
								className="text-[11px] leading-snug"
								style={{ color: "var(--text-secondary)" }}
							>
								{locale === "vi"
									? "Kéo thả bất kỳ khối nào sang sơ đồ bên phải, hoặc bấm nút + để nối vào cuối luồng."
									: "Drag any block onto the workflow canvas, or click + to append it."}
							</div>
							{NODE_PALETTE_GROUPS.map((grp) => (
								<div key={grp.groupKey} className="flex flex-col gap-1.5">
									<div
										className="text-[10px] font-extrabold uppercase tracking-wider"
										style={{ color: grp.accent }}
									>
										{locale === "vi" ? grp.titleVi : grp.titleEn}
									</div>
									{grp.items.map((item) => (
										<button
											key={item.op}
											type="button"
											draggable
											data-testid={`palette-node-${item.op}`}
											onDragStart={(e) => {
												e.dataTransfer.setData(
													"application/x-kndataflow-op",
													item.op,
												);
												e.dataTransfer.effectAllowed = "copy";
											}}
											onClick={() => handleInsertOp(item.op)}
											className="w-full text-left p-2 rounded-lg border flex items-center justify-between gap-2 text-xs cursor-grab active:cursor-grabbing transition-all hover:shadow-xs"
											style={{
												backgroundColor: "var(--bg-canvas)",
												borderColor: "var(--border-subtle)",
												borderLeftWidth: 3,
												borderLeftColor: grp.accent,
											}}
										>
											<div className="flex items-start gap-1.5 min-w-0">
												<GripVertical
													className="w-3.5 h-3.5 mt-0.5 shrink-0"
													style={{ color: "var(--text-muted)" }}
												/>
												<div className="min-w-0">
													<div className="font-semibold truncate">
														{locale === "vi" ? item.vi : item.en}
													</div>
													<div
														className="text-[10px] truncate"
														style={{ color: "var(--text-muted)" }}
													>
														{locale === "vi" ? item.descVi : item.descEn}
													</div>
												</div>
											</div>
											<span
												className="p-1 rounded-md shrink-0"
												style={{ color: grp.accent }}
											>
												<Plus className="w-3.5 h-3.5" />
											</span>
										</button>
									))}
								</div>
							))}
						</div>
					)}

					{leftTab === "gallery" && (
						<RecipeGalleryPanel
							locale={locale}
							columns={cols}
							inferredContext={descriptor.inferredContext}
							policy={policy}
							existingStepCount={planSteps.length}
							onApplyTemplate={onApplyStepsBatch}
						/>
					)}

					{leftTab === "tools" && aiSuggestion?.kind === "outlier" && (
						<AiSuggestionResultCard result={aiSuggestion} locale={locale} />
					)}

					{leftTab === "tools" && (
						<div className="flex flex-col gap-3">
							{/* Multi-Column Outlier Advisor */}
							{numericColumns.length > 0 && (
								<div className="df-card p-3.5 flex flex-col gap-2.5">
									<div className="flex items-center justify-between gap-2">
										<span className="font-bold text-xs">
											{t(locale, "outlierTitle")}
										</span>
										<select
											aria-label="Outlier numeric column"
											value={selectedOutlierColId}
											onChange={(e) => onSelectOutlierColumn(e.target.value)}
											className="px-2 py-1 rounded-md border text-xs"
											style={{
												backgroundColor: "var(--bg-canvas)",
												borderColor: "var(--border-subtle)",
											}}
										>
											{numericColumns.map((nc) => (
												<option key={nc.columnId} value={nc.columnId}>
													{nc.displayLabel}
												</option>
											))}
										</select>
									</div>
									{outlierData && (
										<OutlierAdvisorPanel
											columnId={outlierData.columnId}
											columnLabel={outlierData.columnLabel}
											summary={outlierData.summary}
											sortedFinite={outlierData.sortedFinite}
											unknownCount={outlierData.unknownCount}
											onApplyFilter={onApplyOutlierFilter}
											onAiSuggest={onOpenOutlierAiConsent}
										/>
									)}
								</div>
							)}

							{/* Saved IndexedDB Recipes */}
							<div className="df-card p-3.5 flex flex-col gap-2">
								<div className="flex items-center justify-between">
									<span className="font-bold text-xs flex items-center gap-1.5">
										<Bookmark
											className="w-3.5 h-3.5"
											style={{ color: "var(--accent-primary)" }}
										/>
										{t(locale, "recipesTitle")}
									</span>
									<button
										type="button"
										className="df-btn-secondary px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer"
										onClick={onSaveRecipe}
									>
										{t(locale, "saveRecipeBtn")}
									</button>
								</div>
								{recipes.length === 0 ? (
									<p
										className="text-[11px]"
										style={{ color: "var(--text-muted)" }}
									>
										{locale === "vi"
											? "Chưa có recipe nào được lưu."
											: "No saved recipes yet."}
									</p>
								) : (
									<div className="flex flex-col gap-1.5">
										{recipes.map((r) => (
											<button
												key={r.recipeId}
												type="button"
												className="df-btn-secondary px-2.5 py-1.5 rounded-md text-xs text-left cursor-pointer"
												onClick={() => onApplyRecipe(r)}
											>
												{r.name} ({r.steps.length} steps)
											</button>
										))}
									</div>
								)}
							</div>
						</div>
					)}
				</div>

				{/* CENTER PANE: KNIME / n8n / dbt Visual Flow Canvas + Full Pipeline Diff Preview */}
				<div className="flex flex-col gap-4">
					<div className="df-card p-3.5">
						<h2 className="px-1 pb-2 text-sm font-bold">
							{locale === "vi" ? "Sơ đồ quy trình" : "Workflow map"}
						</h2>
						<PlanFlowCanvas
							locale={locale}
							descriptor={descriptor}
							profile={profile}
							verifiedManifest={verifiedManifest}
							steps={planSteps}
							stepEffects={preview?.stepEffects ?? []}
							selectedStepId={selectedStepId}
							inspectedNodeId={selectedStepId}
							onSelectStep={onSelectStep}
							onInspectNode={onInspectNode}
							onOpenNdv={onOpenNdv}
							onMoveStep={onMoveStep}
							onToggleStep={onToggleStep}
							onDuplicateStep={onDuplicateStep}
							onRemoveStep={onRemoveStep}
							onDropNewOp={handleInsertOp}
						/>
					</div>

					{/* Paginated Live Diff Preview Table for Full Pipeline */}
					{preview && (
						<div className="df-card p-4 flex flex-col gap-3">
							<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
								<span className="font-bold">
									{locale === "vi"
										? "Xem trước thay đổi"
										: "Preview workflow changes"}
								</span>
								<span
									data-testid="preview-counts"
									className="font-mono font-semibold"
									style={{ color: "var(--accent-primary)" }}
								>
									{preview.outputRowCount.toLocaleString()} /{" "}
									{preview.inputRowCount.toLocaleString()}{" "}
									{locale === "vi" ? "dòng" : "rows"} ·{" "}
									{locale === "vi" ? "Hiển thị" : "Showing"}{" "}
									{preview.sampleRows.length}
								</span>
							</div>

							<StepDiagnostics
								effects={preview.stepEffects}
								locale={locale}
								load={loadSourceRows}
							/>
							<DataGrid
								columns={preview.columns}
								rows={pagedPreviewRows}
								totalRows={previewRows.length}
								page={previewPage}
								pageSize={previewPageSize}
								onPageChange={setPreviewPage}
								showDiffs
								columnProfiles={profile?.columnProfiles}
								locale={locale}
								onColumnQuickAction={onColumnQuickAction}
							/>
						</div>
					)}
				</div>

				{/* RIGHT PANE: 4-Tab Node Inspector Drawer (Config / Data at Node / SQL & JSON / Lineage) */}
				<div className="df-workbench-inspector">
					<NodeInspectorDrawer
						samples={rawSampleRows}
						locale={locale}
						selectedNodeId={selectedStepId}
						steps={planSteps}
						descriptor={descriptor}
						profile={profile}
						stepEffects={preview?.stepEffects ?? []}
						nodePreview={nodePreview}
						nodePreviewLoading={nodePreviewLoading}
						onUpdateStep={onUpdateStep}
						onRefreshNodePreview={onInspectNode}
						onOpenNdv={onOpenNdv}
					/>
				</div>
			</div>
		</section>
	);
}
