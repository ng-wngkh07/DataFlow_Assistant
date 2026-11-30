import type { z } from "zod";
import type { AiSuggestOutlierResponseSchema } from "../../domain/ai-responses.ts";
import type { BusinessOperation } from "../../domain/plan.ts";
import type { Locale } from "../i18n.ts";

type OutlierMethod = z.infer<
	typeof AiSuggestOutlierResponseSchema
>["recommendedMethod"];

export type AiSuggestionResult = { origin: "primary" | "fallback" } & (
	| {
			kind: "plan";
			proposalId: string;
			suggestions: {
				op: BusinessOperation;
				column: string;
				columnAlias: string;
				reasonCode: string;
			}[];
			clarifications: string[];
	  }
	| {
			kind: "outlier";
			column: string;
			recommendedMethod: OutlierMethod;
			reasonCode: string;
	  }
);

const operations: Record<BusinessOperation, Record<Locale, string>> = {
	load_data: { vi: "Nạp dữ liệu", en: "Load data" },
	remove_duplicates: { vi: "Xóa dòng trùng lặp", en: "Remove duplicates" },
	handle_missing: { vi: "Xử lý ô thiếu", en: "Handle missing values" },
	fix_data_type: { vi: "Sửa kiểu dữ liệu", en: "Fix data type" },
	trim_and_case: {
		vi: "Chuẩn hóa chữ và khoảng trắng",
		en: "Normalize text and whitespace",
	},
	filter_rows: { vi: "Lọc dòng", en: "Filter rows" },
	create_calculated_column: {
		vi: "Tạo cột tính toán",
		en: "Create calculated column",
	},
	extract_code_pattern: { vi: "Tách mã theo mẫu", en: "Extract code pattern" },
	group_and_aggregate: { vi: "Tổng hợp theo nhóm", en: "Group and aggregate" },
};

const methods: Record<OutlierMethod, Record<Locale, string>> = {
	KEEP: { vi: "Giữ nguyên", en: "Keep values" },
	IQR: { vi: "Xem xét ngưỡng IQR", en: "Review IQR limits" },
	P99: { vi: "Xem xét ngưỡng P99", en: "Review the P99 threshold" },
	CUSTOM_REVIEW: {
		vi: "Xem xét ngưỡng tùy chỉnh",
		en: "Review a custom threshold",
	},
};

export function AiSuggestionResultCard({
	result,
	locale,
}: {
	result: AiSuggestionResult;
	locale: Locale;
}) {
	const vi = locale === "vi";
	const title =
		result.kind === "plan"
			? vi
				? "Đề xuất từ AI"
				: "AI suggestions"
			: vi
				? "Đề xuất ngoại lệ từ AI"
				: "AI outlier suggestion";

	return (
		<section
			aria-label={title}
			aria-live="polite"
			className="df-card flex flex-col gap-2 p-3.5 text-xs"
		>
			<h3 className="font-bold">{title}</h3>
			{result.kind === "plan" ? (
				<>
					{result.suggestions.length === 0 ? (
						<p>
							{vi
								? "AI chưa đưa ra bước xử lý nào."
								: "AI returned no suggested steps."}
						</p>
					) : (
						<ol className="list-decimal space-y-2 pl-5">
							{result.suggestions.map(
								({ op, column, columnAlias, reasonCode }, index) => (
									<li
										// biome-ignore lint/suspicious/noArrayIndexKey: Immutable response order distinguishes repeated suggestions.
										key={`${result.proposalId}:${op}:${columnAlias}:${reasonCode}:${index}`}
										data-testid="ai-plan-suggestion"
										data-operation={op}
										className="break-words"
									>
										<strong>{operations[op][locale]}</strong>
										{" · "}
										<span data-testid="ai-column">{column}</span>
										<div
											data-testid="ai-reason"
											style={{ color: "var(--text-secondary)" }}
										>
											{reasonCode}
										</div>
									</li>
								),
							)}
						</ol>
					)}
					{result.clarifications.length > 0 && (
						<div>
							<p className="font-semibold">
								{vi ? "Cần làm rõ" : "Clarifications"}
							</p>
							<ul className="list-disc pl-5">
								{result.clarifications.map((text, index) => (
									<li
										// biome-ignore lint/suspicious/noArrayIndexKey: Immutable response order distinguishes repeated clarifications.
										key={`${result.proposalId}:${text}:${index}`}
										data-testid="ai-plan-clarification"
										className="break-words"
									>
										{text}
									</li>
								))}
							</ul>
						</div>
					)}
				</>
			) : (
				<div
					data-testid="ai-outlier-suggestion"
					data-method={result.recommendedMethod}
					className="break-words"
				>
					<strong>{methods[result.recommendedMethod][locale]}</strong>
					{" · "}
					<span data-testid="ai-column">{result.column}</span>
					<div
						data-testid="ai-reason"
						style={{ color: "var(--text-secondary)" }}
					>
						{result.reasonCode}
					</div>
				</div>
			)}
		</section>
	);
}
