import {
	AlertTriangle,
	ArrowRight,
	Check,
	Plus,
	Send,
	Sparkles,
	Wand2,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
	buildDiagnosticSuggestions,
	type ColumnDescriptor,
	type OutlierSummary,
	type PlanStep,
	type PolicySnapshot,
	type PreviewRowSample,
	type ProfileReport,
	parseNaturalIntentRich,
	type RichIntentParseResult,
	type RichSuggestion,
} from "../../domain/index.ts";
import type { Locale } from "../i18n.ts";

interface SuggestionHubProps {
	initialPrompt: string;
	locale: Locale;
	columns: readonly ColumnDescriptor[];
	profile: ProfileReport | null;
	policy: PolicySnapshot;
	sampleRows: readonly PreviewRowSample[];
	outlierSummary: OutlierSummary | null;
	outlierColId: string;
	existingStepCount: number;
	onApplySteps: (steps: PlanStep[], summaryText: string) => void;
	onOpenAiConsent: (optInCatCols: string[]) => void;
}

export function SuggestionHub({
	initialPrompt,
	locale,
	columns,
	profile,
	policy,
	sampleRows,
	outlierSummary,
	outlierColId,
	existingStepCount,
	onApplySteps,
	onOpenAiConsent,
}: SuggestionHubProps) {
	const [prompt, setPrompt] = useState(initialPrompt);
	const [parsedResult, setParsedResult] =
		useState<RichIntentParseResult | null>(() =>
			initialPrompt.trim()
				? parseNaturalIntentRich(initialPrompt, columns, [], policy, {
						seqStart: existingStepCount + 1,
						sampleRows,
						outlierSummary,
						outlierColumnId: outlierColId,
					})
				: null,
		);
	const [appliedIds, setAppliedIds] = useState<Set<string>>(new Set());
	const [optInCatCols, setOptInCatCols] = useState<string[]>([]);

	const catCols = useMemo(
		() =>
			columns.filter(
				(c) => c.inferredRole === "category" || c.inferredType === "text",
			),
		[columns],
	);

	// Dynamic placeholder tailored to real column names of the active table
	const smartPlaceholder = useMemo(() => {
		const numCol = columns.find(
			(c) => c.inferredType === "integer" || c.inferredType === "decimal",
		)?.displayLabel;
		const txtCol = columns.find(
			(c) => c.inferredType === "text" || c.inferredRole === "category",
		)?.displayLabel;
		if (locale === "vi") {
			return `Mô tả bước xử lý bằng tiếng Việt (VD: xóa trùng, cắt khoảng trắng${txtCol ? ` cột ${txtCol}` : ""}${numCol ? `, lọc ${numCol} > 50` : ""}${txtCol && numCol ? `, nhóm theo ${txtCol} tính tổng ${numCol}` : ""})...`;
		}
		return `Describe steps in plain English (e.g. remove duplicates, trim${txtCol ? ` ${txtCol}` : ""}${numCol ? `, filter ${numCol} > 50` : ""}${txtCol && numCol ? `, group by ${txtCol} sum ${numCol}` : ""})...`;
	}, [columns, locale]);

	const diagnosticSuggestions = useMemo(
		() =>
			buildDiagnosticSuggestions(
				profile,
				columns,
				policy,
				sampleRows,
				existingStepCount + 100,
			),
		[profile, columns, policy, sampleRows, existingStepCount],
	);

	const runAnalyze = (text: string) => {
		const cleaned = text.trim();
		if (!cleaned) return;
		const res = parseNaturalIntentRich(
			cleaned,
			columns,
			profile?.diagnostics ?? [],
			policy,
			{
				seqStart: existingStepCount + 1,
				sampleRows,
				outlierSummary,
				outlierColumnId: outlierColId,
			},
		);
		setParsedResult(res);
		setAppliedIds(new Set());
	};

	const applySingle = (s: RichSuggestion) => {
		onApplySteps(
			[s.step],
			locale === "vi" ? `Đã thêm: ${s.titleVi}` : `Added: ${s.titleEn}`,
		);
		setAppliedIds((prev) => new Set(prev).add(s.id));
	};

	const applyAllParsed = () => {
		if (!parsedResult || parsedResult.steps.length === 0) return;
		onApplySteps(
			parsedResult.steps,
			locale === "vi" ? parsedResult.summaryVi : parsedResult.summaryEn,
		);
		setAppliedIds(new Set(parsedResult.suggestions.map((s) => s.id)));
	};

	const quickPrompts = useMemo(() => {
		const numCol = columns.find(
			(c) => c.inferredType === "integer" || c.inferredType === "decimal",
		)?.displayLabel;
		const txtCol = columns.find(
			(c) => c.inferredRole === "category" || c.inferredType === "text",
		)?.displayLabel;
		return [
			{
				vi: "Dọn sạch theo chẩn đoán",
				en: "Auto-clean diagnostics",
				text:
					locale === "vi" ? "Tự động dọn sạch lỗi" : "Auto clean all issues",
			},
			{
				vi: "Xóa dòng trùng lặp",
				en: "Remove duplicates",
				text: locale === "vi" ? "Xóa trùng lặp" : "Remove duplicate rows",
			},
			...(numCol
				? [
						{
							vi: `Lọc ${numCol} > 50`,
							en: `Filter ${numCol} > 50`,
							text:
								locale === "vi"
									? `Lọc ${numCol} lớn hơn 50`
									: `Filter ${numCol} > 50`,
						},
					]
				: []),
			...(txtCol && numCol
				? [
						{
							vi: `Tổng hợp ${numCol} theo ${txtCol}`,
							en: `Sum ${numCol} by ${txtCol}`,
							text:
								locale === "vi"
									? `Nhóm theo ${txtCol} tính tổng ${numCol}`
									: `Group by ${txtCol} sum ${numCol}`,
						},
					]
				: []),
		];
	}, [columns, locale]);

	const renderSuggestionCard = (s: RichSuggestion) => {
		const isApplied = appliedIds.has(s.id);
		return (
			<div
				key={s.id}
				data-testid="suggestion-card"
				className="p-2.5 rounded-lg border flex flex-col gap-1.5 text-xs transition-all"
				style={{
					backgroundColor: "var(--bg-canvas)",
					borderColor: isApplied ? "var(--status-ok)" : "var(--border-subtle)",
				}}
			>
				<div className="flex items-start justify-between gap-2">
					<div className="flex flex-col gap-0.5 min-w-0">
						<div className="flex flex-wrap items-center gap-1">
							{s.diagnosticFamily && (
								<span
									className="px-1.5 py-0.5 rounded font-mono text-[10px] font-bold"
									style={{
										backgroundColor: "var(--status-warn-bg)",
										color: "var(--status-warn)",
									}}
								>
									{s.diagnosticFamily}
								</span>
							)}
							<span className="font-bold leading-snug">
								{locale === "vi" ? s.titleVi : s.titleEn}
							</span>
						</div>
						<p
							className="text-[11px] leading-snug"
							style={{ color: "var(--text-secondary)" }}
						>
							{locale === "vi" ? s.whyVi : s.whyEn}
						</p>
					</div>
					<button
						type="button"
						className={
							isApplied
								? "df-btn-secondary px-2 py-1 rounded-md text-[11px] font-semibold shrink-0 inline-flex items-center gap-1 cursor-pointer"
								: "df-btn-primary px-2 py-1 rounded-md text-[11px] font-semibold shrink-0 inline-flex items-center gap-1 cursor-pointer"
						}
						onClick={() => applySingle(s)}
					>
						{isApplied ? (
							<>
								<Check className="w-3 h-3" />
								{locale === "vi" ? "Đã thêm" : "Added"}
							</>
						) : (
							<>
								<Plus className="w-3 h-3" />
								{locale === "vi" ? "Thêm" : "Apply"}
							</>
						)}
					</button>
				</div>

				{/* Concrete Impact & Live Before -> After example */}
				<div
					className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t text-[10px]"
					style={{
						borderColor: "var(--border-subtle)",
						color: "var(--text-muted)",
					}}
				>
					<span>{locale === "vi" ? s.impactVi : s.impactEn}</span>
					{s.exampleBefore && s.exampleAfter && (
						<span
							className="inline-flex items-center gap-1 font-mono px-1.5 py-0.5 rounded"
							style={{
								backgroundColor: "var(--accent-soft)",
								color: "var(--accent-primary)",
							}}
						>
							<span className="line-through opacity-75">{s.exampleBefore}</span>
							<ArrowRight className="w-2.5 h-2.5" />
							<span className="font-bold">{s.exampleAfter}</span>
						</span>
					)}
				</div>
			</div>
		);
	};

	return (
		<div className="df-card p-3.5 flex flex-col gap-3">
			<div className="flex items-center justify-between gap-2">
				<div className="flex items-center gap-1.5 font-bold text-xs">
					<Sparkles
						className="w-4 h-4"
						style={{ color: "var(--accent-primary)" }}
					/>
					<span>
						{locale === "vi"
							? "Trợ lý Mô tả & Đề xuất Thông minh"
							: "Smart Intent & Suggestion Advisor"}
					</span>
				</div>
				<span
					className="text-[10px] px-1.5 py-0.5 rounded-full font-semibold"
					style={{
						backgroundColor: "var(--status-ok-bg)",
						color: "var(--status-ok)",
					}}
				>
					0-token local
				</span>
			</div>

			{/* Multi-clause Natural Language Description Form */}
			<form
				className="flex flex-col gap-2"
				onSubmit={(e) => {
					e.preventDefault();
					runAnalyze(prompt);
				}}
			>
				<textarea
					rows={3}
					data-testid="nl-intent-input"
					value={prompt}
					onChange={(e) => setPrompt(e.target.value)}
					placeholder={smartPlaceholder}
					className="w-full p-2.5 rounded-lg border text-xs resize-y leading-relaxed"
					style={{
						backgroundColor: "var(--bg-canvas)",
						borderColor: "var(--border-subtle)",
					}}
				/>
				<div className="flex items-center gap-2">
					<button
						type="submit"
						data-testid="nl-analyze-btn"
						className="df-btn-primary flex-1 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer inline-flex items-center justify-center gap-1.5"
					>
						<Send className="w-3.5 h-3.5" />
						{locale === "vi"
							? "Phân tích mô tả → Đề xuất"
							: "Analyze Description"}
					</button>
					{parsedResult && parsedResult.steps.length > 0 && (
						<button
							type="button"
							data-testid="nl-apply-all-btn"
							className="df-btn-secondary px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer inline-flex items-center gap-1"
							style={{
								color: "var(--status-ok)",
								borderColor: "var(--status-ok)",
							}}
							onClick={applyAllParsed}
						>
							<Wand2 className="w-3.5 h-3.5" />
							{locale === "vi"
								? `Áp tất cả (${parsedResult.steps.length})`
								: `Apply All (${parsedResult.steps.length})`}
						</button>
					)}
				</div>
			</form>

			{/* Quick Intent Chips */}
			<div className="flex flex-wrap gap-1.5">
				{quickPrompts.map((q) => (
					<button
						key={q.text}
						type="button"
						className="df-btn-secondary px-2 py-1 rounded-full text-[11px] cursor-pointer"
						onClick={() => {
							setPrompt(q.text);
							runAnalyze(q.text);
						}}
					>
						{locale === "vi" ? q.vi : q.en}
					</button>
				))}
			</div>

			{/* Parsed Prompt Results: Rich Cards + Transparent Unmatched Clauses */}
			{parsedResult && (
				<div
					data-testid="nl-parsed-results"
					className="flex flex-col gap-2 pt-2 border-t"
					style={{ borderColor: "var(--border-subtle)" }}
				>
					<div className="flex items-center justify-between text-[11px] font-semibold">
						<span style={{ color: "var(--accent-primary)" }}>
							{locale === "vi"
								? parsedResult.summaryVi
								: parsedResult.summaryEn}
						</span>
					</div>

					{parsedResult.suggestions.map(renderSuggestionCard)}

					{(parsedResult.unmatchedClauses.length > 0 ||
						parsedResult.disambiguations.length > 0) && (
						<div
							data-testid="unmatched-clause-banner"
							className="p-2.5 rounded-lg border flex flex-col gap-1.5 text-[11px]"
							style={{
								backgroundColor: "var(--status-warn-bg)",
								borderColor: "var(--status-warn)",
							}}
						>
							<div
								className="font-bold flex items-center gap-1.5"
								style={{ color: "var(--status-warn)" }}
							>
								<AlertTriangle className="w-3.5 h-3.5 shrink-0" />
								<span>
									{locale === "vi"
										? "Ý chưa ánh xạ tự động được:"
										: "Clauses needing clarification:"}
								</span>
							</div>
							{parsedResult.disambiguations.map((item) => {
								const rhs = item.clause.indexOf("=");
								const token = item.token;
								const start = token
									? item.clause
											.toLowerCase()
											.indexOf(token.toLowerCase(), rhs + 1)
									: -1;
								return (
									<div
										key={`${item.clause}:${token ?? item.ambiguityType}`}
										className="flex flex-col gap-1"
									>
										<span>
											{locale === "vi" ? item.messageVi : item.messageEn}
										</span>
										<div className="flex flex-wrap gap-1">
											{item.candidates
												.filter(
													(candidate) =>
														candidate.suggestedStep || (token && start >= 0),
												)
												.map((candidate) => (
													<button
														type="button"
														key={candidate.columnId}
														className="df-btn-secondary px-2 py-1"
														onClick={() => {
															if (candidate.suggestedStep) {
																onApplySteps(
																	[candidate.suggestedStep],
																	candidate.displayLabel,
																);
																return;
															}
															if (!token || start < 0) return;
															const reference =
																rhs >= 0
																	? `[${candidate.columnId}]`
																	: candidate.displayLabel;
															const updatedClause =
																item.clause.slice(0, start) +
																reference +
																item.clause.slice(start + token.length);
															const updated = prompt.replace(
																item.clause,
																() => updatedClause,
															);
															setPrompt(updated);
															runAnalyze(updated);
														}}
													>
														{candidate.displayLabel}
													</button>
												))}
										</div>
									</div>
								);
							})}

							{parsedResult.unmatchedClauses.map((u) => (
								<div key={u.clause} className="flex flex-col gap-0.5">
									<span className="font-mono font-semibold">“{u.clause}”</span>
									<span style={{ color: "var(--text-secondary)" }}>
										{locale === "vi" ? u.hintVi : u.hintEn}
									</span>
								</div>
							))}
						</div>
					)}
				</div>
			)}

			{/* Proactive Diagnostic Suggestions */}
			{diagnosticSuggestions.length > 0 && (
				<div
					className="flex flex-col gap-2 pt-2 border-t"
					style={{ borderColor: "var(--border-subtle)" }}
				>
					<div className="flex items-center justify-between">
						<span className="text-[11px] font-bold">
							{locale === "vi"
								? `Đề xuất từ Chẩn đoán (${diagnosticSuggestions.length})`
								: `Diagnostic Suggestions (${diagnosticSuggestions.length})`}
						</span>
						<button
							type="button"
							className="text-[11px] font-semibold cursor-pointer underline"
							style={{ color: "var(--accent-primary)" }}
							onClick={() =>
								onApplySteps(
									diagnosticSuggestions.map((s) => s.step),
									locale === "vi"
										? `Đã áp dụng ${diagnosticSuggestions.length} đề xuất sửa lỗi chẩn đoán.`
										: `Applied ${diagnosticSuggestions.length} diagnostic quick fixes.`,
								)
							}
						>
							{locale === "vi" ? "Áp dụng hết" : "Apply all"}
						</button>
					</div>
					<div className="flex flex-col gap-1.5 max-h-56 overflow-auto pr-0.5">
						{diagnosticSuggestions.slice(0, 6).map(renderSuggestionCard)}
					</div>
				</div>
			)}

			{/* Optional Privacy-Safe AI Gateway Consent Launcher */}
			<div
				className="pt-2 border-t flex flex-col gap-2"
				style={{ borderColor: "var(--border-subtle)" }}
			>
				{catCols.length > 0 && (
					<div
						className="text-[10px] flex flex-wrap items-center gap-1.5"
						style={{ color: "var(--text-muted)" }}
					>
						<span>
							{locale === "vi" ? "Opt-in mẫu danh mục AI:" : "AI opt-in:"}
						</span>
						{catCols.slice(0, 3).map((cc) => (
							<label
								key={cc.columnId}
								className="inline-flex items-center gap-1 cursor-pointer"
							>
								<input
									type="checkbox"
									checked={optInCatCols.includes(cc.columnId)}
									onChange={(e) =>
										setOptInCatCols((prev) =>
											e.target.checked
												? [...prev, cc.columnId]
												: prev.filter((id) => id !== cc.columnId),
										)
									}
								/>
								<span>{cc.displayLabel}</span>
							</label>
						))}
					</div>
				)}
				<button
					type="button"
					className="df-btn-secondary w-full px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer"
					onClick={() => onOpenAiConsent(optInCatCols)}
				>
					{locale === "vi"
						? "Hỏi AI Gateway (Duyệt payload ẩn danh)"
						: "Ask AI Gateway (Review anonymized payload)"}
				</button>
			</div>
		</div>
	);
}
