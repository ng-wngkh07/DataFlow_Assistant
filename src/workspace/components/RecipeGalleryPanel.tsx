import { BookOpen, CheckCircle2, Plus, Search, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import {
	type ColumnDescriptor,
	type CuratedRecipeTemplate,
	filterCuratedRecipes,
	type PlanStep,
	type PolicySnapshot,
	type RecipeDomainCategory,
} from "../../domain/index.ts";
import type { Locale } from "../i18n.ts";

interface RecipeGalleryPanelProps {
	locale: Locale;
	columns: readonly ColumnDescriptor[];
	inferredContext?: RecipeDomainCategory;
	policy: PolicySnapshot;
	existingStepCount: number;
	onApplyTemplate: (steps: PlanStep[], summaryText: string) => void;
}

const CATEGORIES: {
	id: RecipeDomainCategory | "all";
	vi: string;
	en: string;
}[] = [
	{ id: "all", vi: "Tất cả", en: "All" },
	{ id: "sales", vi: "Bán hàng", en: "Sales" },
	{ id: "crm", vi: "CRM", en: "CRM" },
	{ id: "finance", vi: "Tài chính", en: "Finance" },
	{ id: "inventory", vi: "Kho", en: "Inventory" },
	{ id: "marketing", vi: "Marketing", en: "Marketing" },
	{ id: "generic", vi: "Cơ bản", en: "Starter" },
];

export function RecipeGalleryPanel({
	locale,
	columns,
	inferredContext,
	policy,
	existingStepCount,
	onApplyTemplate,
}: RecipeGalleryPanelProps) {
	const [query, setQuery] = useState("");
	const [category, setCategory] = useState<RecipeDomainCategory | "all">("all");
	const [loadedId, setLoadedId] = useState<string | null>(null);

	const templates = useMemo(
		() => filterCuratedRecipes(query, category, inferredContext),
		[query, category, inferredContext],
	);

	const handleLoad = (tpl: CuratedRecipeTemplate) => {
		const steps = tpl.buildSteps(columns, policy, existingStepCount + 1);
		if (steps.length === 0) return;
		onApplyTemplate(
			steps,
			locale === "vi"
				? `Đã nạp mẫu "${tpl.nameVi}" (${steps.length} bước tự khớp cột).`
				: `Loaded template "${tpl.nameEn}" (${steps.length} auto-bound steps).`,
		);
		setLoadedId(tpl.id);
	};

	return (
		<div
			className="df-card p-3.5 flex flex-col gap-3"
			data-testid="recipe-gallery"
		>
			<div className="flex items-center justify-between gap-2">
				<div className="flex items-center gap-1.5 font-bold text-xs">
					<BookOpen
						className="w-4 h-4"
						style={{ color: "var(--accent-primary)" }}
					/>
					<span>
						{locale === "vi"
							? "Thư viện Quy trình Mẫu (Offline)"
							: "Offline Recipe Gallery"}
					</span>
				</div>
				<span
					className="text-[10px] px-1.5 py-0.5 rounded-full font-semibold"
					style={{
						backgroundColor: "var(--accent-soft)",
						color: "var(--accent-primary)",
					}}
				>
					{templates.length} mẫu
				</span>
			</div>

			{/* Search Input (Zie619-inspired instant local catalog search) */}
			<div className="relative">
				<Search
					className="w-3.5 h-3.5 absolute left-2.5 top-2.5"
					style={{ color: "var(--text-muted)" }}
				/>
				<input
					type="search"
					data-testid="recipe-gallery-search"
					value={query}
					onChange={(e) => setQuery(e.target.value)}
					placeholder={
						locale === "vi"
							? "Tìm mẫu (VD: bán hàng, CRM, công thức, SKU)..."
							: "Search templates (e.g. sales, CRM, formula, SKU)..."
					}
					className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border text-xs"
					style={{
						backgroundColor: "var(--bg-canvas)",
						borderColor: "var(--border-subtle)",
					}}
				/>
			</div>

			{/* Category Chips */}
			<div className="flex flex-wrap gap-1">
				{CATEGORIES.map((c) => {
					const active = category === c.id;
					return (
						<button
							key={c.id}
							type="button"
							className="px-2 py-0.5 rounded-full text-[10px] font-semibold border cursor-pointer"
							style={{
								backgroundColor: active
									? "var(--accent-primary)"
									: "var(--bg-canvas)",
								color: active
									? "var(--accent-contrast)"
									: "var(--text-secondary)",
								borderColor: active
									? "var(--accent-primary)"
									: "var(--border-subtle)",
							}}
							onClick={() => setCategory(c.id)}
						>
							{locale === "vi" ? c.vi : c.en}
						</button>
					);
				})}
			</div>

			{/* Template Cards */}
			<div className="flex flex-col gap-2 max-h-[420px] overflow-auto pr-0.5">
				{templates.map((tpl) => {
					const isBestMatch =
						inferredContext && tpl.category === inferredContext;
					const isLoaded = loadedId === tpl.id;
					const previewSteps =
						locale === "vi" ? tpl.stepSummaryVi : tpl.stepSummaryEn;

					return (
						<div
							key={tpl.id}
							data-testid={`recipe-tpl-${tpl.id}`}
							className="p-2.5 rounded-lg border flex flex-col gap-1.5 text-xs"
							style={{
								backgroundColor: "var(--bg-canvas)",
								borderColor: isBestMatch
									? "var(--accent-primary)"
									: "var(--border-subtle)",
							}}
						>
							<div className="flex items-start justify-between gap-2">
								<div className="min-w-0">
									<div className="flex flex-wrap items-center gap-1">
										<span className="font-bold">
											{locale === "vi" ? tpl.nameVi : tpl.nameEn}
										</span>
										{isBestMatch && (
											<span
												className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-bold"
												style={{
													backgroundColor: "var(--status-ok-bg)",
													color: "var(--status-ok)",
												}}
											>
												<Sparkles className="w-2.5 h-2.5" />
												{locale === "vi" ? "Khớp bảng" : "Best Match"}
											</span>
										)}
									</div>
									<p
										className="text-[11px] mt-0.5 leading-snug"
										style={{ color: "var(--text-secondary)" }}
									>
										{locale === "vi" ? tpl.descVi : tpl.descEn}
									</p>
								</div>
								<button
									type="button"
									data-testid={`load-recipe-tpl-${tpl.id}`}
									className={
										isLoaded
											? "df-btn-secondary px-2 py-1 rounded-md text-[11px] font-semibold shrink-0 inline-flex items-center gap-1 cursor-pointer"
											: "df-btn-primary px-2 py-1 rounded-md text-[11px] font-semibold shrink-0 inline-flex items-center gap-1 cursor-pointer"
									}
									onClick={() => handleLoad(tpl)}
								>
									{isLoaded ? (
										<>
											<CheckCircle2 className="w-3 h-3" />
											{locale === "vi" ? "Đã nạp" : "Loaded"}
										</>
									) : (
										<>
											<Plus className="w-3 h-3" />
											{locale === "vi" ? "Nạp mẫu" : "Use"}
										</>
									)}
								</button>
							</div>

							<ol
								className="m-0 pl-4 text-[10px] flex flex-col gap-0.5"
								style={{ color: "var(--text-muted)" }}
							>
								{previewSteps.map((line) => (
									<li key={line}>{line}</li>
								))}
							</ol>
						</div>
					);
				})}
			</div>
		</div>
	);
}
