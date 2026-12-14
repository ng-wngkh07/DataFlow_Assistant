import {
	type ColumnMatchCandidate,
	findClauseColumnMentions,
	foldVi,
	resolveColumnPhrase,
} from "./column-matcher.ts";
import type { DiagnosticRecord } from "./diagnostics.ts";
import {
	allocateDerivedColumnId,
	normalizeDecimalLiteral,
	parseFormulaExpression,
	splitFormulaClause,
} from "./formula-parser.ts";
import {
	extractDictArrayGenres,
	looksLikeDictArrayColumn,
} from "./genres-extract.ts";
import {
	scanTextForFormulaInjection,
	scanTextForMarkupXss,
	scanTextForPromptInjection,
} from "./input-security.ts";
import { describeStepHuman } from "./lineage.ts";
import { type OutlierSummary, summarizeOutliers } from "./outlier.ts";
import type {
	FilterPredicate,
	FormulaExprAst,
	PlanStep,
	PolicySnapshot,
	TypedLiteral,
} from "./plan.ts";
import type {
	ColumnDescriptor,
	PreviewRowSample,
	ProfileReport,
} from "./worker-protocol.ts";

export interface SuggestedAction {
	id: string;
	titleVi: string;
	titleEn: string;
	reasonVi: string;
	reasonEn: string;
	step: PlanStep;
}

export interface RichSuggestion {
	id: string;
	source: "diagnostic" | "prompt" | "outlier" | "proactive";
	confidence: "high" | "medium";
	titleVi: string;
	titleEn: string;
	whyVi: string;
	whyEn: string;
	impactVi: string;
	impactEn: string;
	targetColumnLabels: string[];
	exampleBefore?: string;
	exampleAfter?: string;
	diagnosticFamily?: string;
	step: PlanStep;
}

export interface UnmatchedClauseFeedback {
	clause: string;
	hintVi: string;
	hintEn: string;
}

export interface DisambiguationCandidate {
	columnId: string;
	displayLabel: string;
	score: number;
	suggestedStep?: PlanStep;
}

export interface DisambiguationItem {
	clause: string;
	ambiguityType:
		| "ambiguous_column"
		| "unresolved_column"
		| "ambiguous_operation"
		| "missing_expression";
	token?: string;
	messageVi: string;
	messageEn: string;
	candidates: DisambiguationCandidate[];
}

export interface RichIntentParseResult {
	suggestions: RichSuggestion[];
	steps: PlanStep[];
	unmatchedClauses: UnmatchedClauseFeedback[];
	disambiguations: DisambiguationItem[];
	summaryVi: string;
	summaryEn: string;
}

function isNumericCol(col: ColumnDescriptor): boolean {
	return col.inferredType === "integer" || col.inferredType === "decimal";
}

/**
 * Infers ISO / DMY / MDY date format from column sample values instead of relying solely on locale defaults.
 * Any value with part1 > 12 proves DMY; part2 > 12 proves MDY; YYYY-MM-DD proves ISO.
 */
export function inferDateFormatFromSamples(
	sampleRows: readonly PreviewRowSample[],
	columnId: string,
	defaultLocale: "vi-VN" | "en-US",
): "ISO" | "DMY" | "MDY" {
	let isoCount = 0;
	let dmyEvidence = 0;
	let mdyEvidence = 0;
	let ambiguousSlash = 0;

	for (const r of sampleRows) {
		const raw = (r.values[columnId] ?? "").trim();
		if (!raw) continue;
		if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:[T\s].*)?$/.test(raw)) {
			isoCount++;
			continue;
		}
		const m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/.exec(raw);
		if (!m) continue;
		const a = Number(m[1]);
		const b = Number(m[2]);
		if (a > 12 && b >= 1 && b <= 12) dmyEvidence++;
		else if (b > 12 && a >= 1 && a <= 12) mdyEvidence++;
		else if (a >= 1 && a <= 12 && b >= 1 && b <= 12) ambiguousSlash++;
	}

	if (isoCount > 0 && dmyEvidence === 0 && mdyEvidence === 0) return "ISO";
	if (dmyEvidence > 0 && mdyEvidence === 0) return "DMY";
	if (mdyEvidence > 0 && dmyEvidence === 0) return "MDY";
	if (dmyEvidence !== mdyEvidence)
		return dmyEvidence > mdyEvidence ? "DMY" : "MDY";
	if (isoCount > ambiguousSlash) return "ISO";
	return defaultLocale === "en-US" ? "MDY" : "DMY";
}

function sampleBeforeAfterForStep(
	step: PlanStep,
	sampleRows: readonly PreviewRowSample[],
): { before?: string; after?: string } {
	if (sampleRows.length === 0) return {};

	if (step.op === "trim_and_case") {
		for (const r of sampleRows) {
			const raw = r.values[step.columnId] ?? "";
			if (!raw) continue;
			let next = raw.normalize("NFC");
			if (step.trim) next = next.trim();
			if (step.collapseSpaces) next = next.replace(/\s+/g, " ");
			if (step.casing === "upper") next = next.toUpperCase();
			else if (step.casing === "lower") next = next.toLowerCase();
			else if (step.casing === "title") {
				next = next.replace(
					/\S+/g,
					(w) =>
						(w[0]?.toLocaleUpperCase(step.locale) ?? "") +
						w.slice(1).toLocaleLowerCase(step.locale),
				);
			}
			if (next !== raw) {
				return { before: `"${raw}"`, after: `"${next}"` };
			}
		}
	}

	if (step.op === "normalize_date") {
		for (const r of sampleRows) {
			const raw = (r.values[step.columnId] ?? "").trim();
			const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(raw);
			if (m) {
				const a = Number(m[1]);
				const b = Number(m[2]);
				const y = m[3] ?? "2026";
				const d = step.inputFormat === "MDY" ? b : a;
				const mo = step.inputFormat === "MDY" ? a : b;
				if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
					return {
						before: raw,
						after: `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
					};
				}
			}
		}
	}

	if (step.op === "fill_missing") {
		const fillText =
			step.source.kind === "statistic"
				? `[${step.source.stat.toUpperCase()}]`
				: step.source.value.tag === "null"
					? "NULL"
					: String(step.source.value.value);
		return { before: "(trống / null)", after: fillText };
	}

	if (step.op === "extract_code_pattern") {
		for (const r of sampleRows) {
			const raw = (r.values[step.sourceColumnId] ?? "").trim();
			if (!raw) continue;
			if (step.strategy.kind === "json_dict_array") {
				const extracted = extractDictArrayGenres(raw, {
					key: step.strategy.key,
					outputMode: step.strategy.outputMode,
					delimiter: step.strategy.delimiter,
				});
				if (extracted.ok && extracted.value !== null) {
					return { before: raw, after: extracted.value };
				}
			} else if (step.strategy.kind === "split") {
				const part = raw.split(step.strategy.delimiter)[step.strategy.index];
				if (part !== undefined) return { before: raw, after: part };
			} else if (step.strategy.kind === "prefix") {
				return { before: raw, after: raw.slice(0, step.strategy.length) };
			} else {
				return {
					before: raw,
					after: raw.slice(step.strategy.start, step.strategy.end),
				};
			}
		}
	}

	if (step.op === "parse_currency") {
		for (const r of sampleRows) {
			const raw = (r.values[step.columnId] ?? "").trim();
			if (!raw) continue;
			const digits = raw.replace(/[^0-9.,-]/g, "");
			if (digits && digits !== raw) {
				return { before: raw, after: digits };
			}
		}
	}

	if (step.op === "standardize_categories") {
		for (const r of sampleRows) {
			const raw = (r.values[step.columnId] ?? "").trim();
			if (!raw) continue;
			const mapped = step.mappings?.[raw];
			if (mapped && mapped !== raw) return { before: raw, after: mapped };
		}
		return { before: "hà nôi / HA NOI", after: "Hà Nội" };
	}

	if (step.op === "winsorize_outliers") {
		return {
			before: "Giá trị vượt biên",
			after: `Clamped [${step.lowerBound ?? "-∞"}, ${step.upperBound ?? "+∞"}]`,
		};
	}

	if (step.op === "mask_pii") {
		for (const r of sampleRows) {
			const raw = (r.values[step.columnId] ?? "").trim();
			if (!raw) continue;
			return {
				before: raw,
				after:
					step.strategy === "redact"
						? "[REDACTED]"
						: step.strategy === "hash_sha256"
							? "pii_a9f4c2..."
							: "****" + raw.slice(-step.preserveLast),
			};
		}
		return { before: "0901234567", after: "******4567" };
	}

	if (step.op === "split_column") {
		for (const r of sampleRows) {
			const raw = (r.values[step.sourceColumnId] ?? "").trim();
			if (!raw) continue;
			if (raw.includes(step.delimiter)) {
				const rawPart = raw.split(step.delimiter)[step.partIndex] ?? "";
				const part = step.trimParts ? rawPart.trim() : rawPart;
				return { before: raw, after: part };
			}
		}
	}

	return {};
}

/**
 * Converts a DiagnosticRecord into a concrete, schema-valid PlanStep (1-click quick fix).
 */
function detectCurrencySpecFromSamples(
	sampleRows: readonly PreviewRowSample[],
	columnId: string,
	promptFolded = "",
	defaultLocale: "vi-VN" | "en-US" = "vi-VN",
): { locale: "en-US" | "vi-VN"; currency: string; scale: number } {
	if (/\b(?:inr)\b|₹/.test(promptFolded)) {
		return { locale: "en-US", currency: "INR", scale: 2 };
	}
	if (/\b(?:usd)\b|\$/.test(promptFolded)) {
		return { locale: "en-US", currency: "USD", scale: 2 };
	}
	if (/\b(?:eur)\b|€/.test(promptFolded)) {
		return { locale: "en-US", currency: "EUR", scale: 2 };
	}
	if (/\b(?:vnd|vndong|vnđ)\b|₫/.test(promptFolded)) {
		return { locale: "vi-VN", currency: "VND", scale: 0 };
	}

	const vals = sampleRows
		.map((r) => (r.values[columnId] ?? "").trim())
		.filter((v) => v.length > 0);
	if (vals.some((v) => /₹|\bINR\b/i.test(v))) {
		return { locale: "en-US", currency: "INR", scale: 2 };
	}
	if (
		vals.some(
			(v) => /\$|\bUSD\b/i.test(v) || /\d{1,3}(?:,\d{3})+\.\d{1,2}\b/.test(v),
		)
	) {
		return { locale: "en-US", currency: "USD", scale: 2 };
	}
	if (vals.some((v) => /€|\bEUR\b/i.test(v))) {
		return { locale: "en-US", currency: "EUR", scale: 2 };
	}
	if (
		vals.some(
			(v) =>
				/₫|\b(?:VND|VNĐ)\b|\d+\s*đ$/i.test(v) ||
				/\d{1,3}(?:\.\d{3})+(?:,\d+)?/.test(v),
		)
	) {
		return { locale: "vi-VN", currency: "VND", scale: 0 };
	}
	return defaultLocale === "en-US"
		? { locale: "en-US", currency: "USD", scale: 2 }
		: { locale: "vi-VN", currency: "VND", scale: 0 };
}

export function buildDiagnosticQuickFix(
	diag: DiagnosticRecord,
	columns: readonly ColumnDescriptor[],
	policy: PolicySnapshot,
	seqBase: number,
	sampleRows: readonly PreviewRowSample[] = [],
): PlanStep | null {
	const col = diag.columnId
		? columns.find((c) => c.columnId === diag.columnId)
		: columns[0];

	if (diag.family === "TXT07") {
		return {
			id: `fix_dedup_${seqBase}`,
			enabled: true,
			op: "deduplicate",
			mode: "whole_row",
			keep: "first_source",
			incompleteKey: "keep",
		};
	}
	if (diag.family === "TXT08" && col) {
		return {
			id: `fix_dedup_key_${col.columnId}_${seqBase}`,
			enabled: true,
			op: "deduplicate",
			mode: "key",
			columnIds: [col.columnId],
			keep: "first_source",
			incompleteKey: "keep",
		};
	}
	if ((diag.family === "TXT01" || diag.family === "TXT02") && col) {
		return {
			id: `fix_trim_${col.columnId}_${seqBase}`,
			enabled: true,
			op: "trim_and_case",
			columnId: col.columnId,
			nfc: true,
			trim: true,
			collapseSpaces: true,
			casing: "none",
			locale: policy.locale,
		};
	}
	if ((diag.family === "SCH03" || diag.family === "SCH05") && col) {
		const isNum = isNumericCol(col);
		return {
			id: `fix_fill_${col.columnId}_${seqBase}`,
			enabled: true,
			op: "fill_missing",
			columnId: col.columnId,
			source: isNum
				? { kind: "statistic", stat: "median", scale: 2 }
				: { kind: "literal", value: { tag: "text", value: "N/A" } },
		};
	}
	if (
		(diag.family === "DAT01" ||
			diag.family === "DAT02" ||
			diag.family === "DAT03" ||
			diag.family === "DAT04") &&
		col
	) {
		return {
			id: `fix_date_${col.columnId}_${seqBase}`,
			enabled: true,
			op: "normalize_date",
			columnId: col.columnId,
			inputFormat: inferDateFormatFromSamples(
				sampleRows,
				col.columnId,
				policy.locale,
			),
			onInvalid: "keep_and_flag",
		};
	}
	if (
		(diag.family === "NUM01" ||
			diag.family === "NUM02" ||
			diag.family === "NUM03") &&
		col
	) {
		const spec = detectCurrencySpecFromSamples(
			sampleRows,
			col.columnId,
			"",
			policy.locale,
		);
		return {
			id: `fix_curr_${col.columnId}_${seqBase}`,
			enabled: true,
			op: "parse_currency",
			columnId: col.columnId,
			locale: spec.locale,
			currency: spec.currency,
			scale: spec.scale,
			rounding: "half_up",
			onInvalid: "keep_and_flag",
		};
	}
	if (diag.family === "DOM02" && col) {
		if (diag.reason === "prompt_injection_detected") {
			const piSample = sampleRows
				.map((r) => r.values[col.columnId] ?? "")
				.find(
					(v) =>
						v.trim().length > 0 &&
						(scanTextForPromptInjection(v) !== null ||
							scanTextForMarkupXss(v) !== null),
				);
			if (piSample) {
				return {
					id: `fix_pi_${col.columnId}_${seqBase}`,
					enabled: true,
					op: "filter_rows",
					predicate: {
						kind: "compare",
						columnId: col.columnId,
						op: "neq",
						value: { tag: "text", value: piSample },
					},
					unknownPolicy: "keep",
				};
			}
			return {
				id: `fix_pi_trim_${col.columnId}_${seqBase}`,
				enabled: true,
				op: "trim_and_case",
				columnId: col.columnId,
				nfc: true,
				trim: true,
				collapseSpaces: true,
				casing: "none",
				locale: policy.locale,
			};
		}
		if (diag.reason === "formula_injection_detected") {
			const fxSample = sampleRows
				.map((r) => r.values[col.columnId] ?? "")
				.find(
					(v) => v.trim().length > 0 && scanTextForFormulaInjection(v) !== null,
				);
			if (fxSample) {
				return {
					id: `fix_fx_${col.columnId}_${seqBase}`,
					enabled: true,
					op: "filter_rows",
					predicate: {
						kind: "compare",
						columnId: col.columnId,
						op: "neq",
						value: { tag: "text", value: fxSample },
					},
					unknownPolicy: "keep",
				};
			}
		}
		return {
			id: `fix_nonneg_${col.columnId}_${seqBase}`,
			enabled: true,
			op: "filter_rows",
			predicate: {
				kind: "compare",
				columnId: col.columnId,
				op: "gte",
				value: { tag: "integer", value: "0" },
			},
			unknownPolicy: "keep",
		};
	}
	if (diag.family === "SCH01" && col) {
		return {
			id: `fix_rename_${col.columnId}_${seqBase}`,
			enabled: true,
			op: "rename_column",
			columnId: col.columnId,
			newLabel: col.displayLabel,
		};
	}
	return null;
}

/**
 * Generates crystal-clear, actionable Suggestion Cards from ProfileReport diagnostics
 * with real Before -> After examples and impact counts.
 */
export function buildDiagnosticSuggestions(
	profile: ProfileReport | null,
	columns: readonly ColumnDescriptor[],
	policy: PolicySnapshot,
	sampleRows: readonly PreviewRowSample[] = [],
	seqStart = 1,
): RichSuggestion[] {
	if (!profile || columns.length === 0) return [];
	const out: RichSuggestion[] = [];
	const seen = new Set<string>();
	const seenSteps = new Set<string>();
	let seq = seqStart;

	const rank = (f: string) =>
		f === "TXT01" || f === "TXT02"
			? 1
			: f === "TXT07" || f === "TXT08"
				? 2
				: f === "DAT01" || f === "DAT02" || f === "DAT03" || f === "DAT04"
					? 3
					: f === "NUM01" || f === "NUM02" || f === "NUM03"
						? 4
						: f === "SCH03" || f === "SCH05"
							? 5
							: f === "DOM02"
								? 6
								: 7;

	const sorted = [...profile.diagnostics].sort(
		(a, b) => rank(a.family) - rank(b.family),
	);

	for (const d of sorted) {
		const key = `${d.family}:${d.columnId ?? "table"}`;
		if (seen.has(key)) continue;
		const step = buildDiagnosticQuickFix(d, columns, policy, seq, sampleRows);
		if (!step) continue;
		const opKey =
			step.op === "deduplicate"
				? `deduplicate:${step.mode}:${(step.columnIds ?? []).join(",")}`
				: step.op === "filter_rows"
					? `filter:${d.reason}:${d.columnId ?? "table"}`
					: `${step.op}:${"columnId" in step ? step.columnId : "table"}`;
		if (seenSteps.has(opKey)) continue;
		seen.add(key);
		seenSteps.add(opKey);
		seq += 1;

		const colObj = d.columnId
			? columns.find((c) => c.columnId === d.columnId)
			: undefined;
		const colName = colObj?.displayLabel ?? "Toàn bảng";
		const humanVi = describeStepHuman(step, columns, "vi");
		const humanEn = describeStepHuman(step, columns, "en");
		const example = sampleBeforeAfterForStep(step, sampleRows);

		let whyVi = `Phát hiện ${d.count.toLocaleString()} vị trí vi phạm quy tắc ${d.family} tại ${colName}.`;
		let whyEn = `Detected ${d.count.toLocaleString()} ${d.family} issue(s) on ${colName}.`;
		if (d.family === "TXT01") {
			whyVi = `Phát hiện ${d.count} ô chứa khoảng trắng thừa ở "${colName}" — có thể gây tách nhóm sai hoặc không khớp khóa.`;
			whyEn = `Found ${d.count} cell(s) with extra whitespace in "${colName}" that can break grouping or ID matching.`;
		} else if (d.family === "TXT07") {
			whyVi = `Phát hiện ${d.count} dòng trùng lặp hoàn toàn — cần loại bỏ để tránh tính đúp doanh thu/số lượng.`;
			whyEn = `Found ${d.count} exact duplicate row(s) that would inflate counts or sums.`;
		} else if (d.family === "TXT08") {
			whyVi = `Cột khóa "${colName}" có ${d.count} mã định danh bị lặp lại — gộp theo khóa để mỗi mã chỉ giữ một bản ghi hợp lệ.`;
			whyEn = `Key column "${colName}" has ${d.count} duplicate identifier(s) — deduplicate by key to preserve row uniqueness.`;
		} else if (d.family === "NUM01" || d.family === "NUM02") {
			whyVi = `Cột "${colName}" có ${d.count} chuỗi tiền tệ/số phân cách dấu — chuyển thành số thập phân để mở biểu đồ & tính toán ngoại lai.`;
			whyEn = `Column "${colName}" has ${d.count} formatted currency/numeric string(s) — parse to numeric values to unlock analytics & outlier detection.`;
		} else if (d.family === "SCH03" || d.family === "SCH05") {
			whyVi = `Có ${d.count} ô trống/thiếu tại "${colName}" — điền giá trị chuẩn để biểu đồ & tổng hợp không bị khuyết.`;
			whyEn = `Found ${d.count} missing cell(s) in "${colName}" — imputing keeps downstream calculations complete.`;
		} else if (
			d.family === "DAT01" ||
			d.family === "DAT02" ||
			d.family === "DAT03" ||
			d.family === "DAT04"
		) {
			whyVi = `Cột ngày "${colName}" có ${d.count} dòng sai lịch hoặc trộn DMY/MDY — chuẩn hóa về ISO YYYY-MM-DD (giữ & gắn cờ dòng lỗi).`;
			whyEn = `Date column "${colName}" has ${d.count} invalid or ambiguous values — normalize to ISO YYYY-MM-DD (keep & flag invalid).`;
		} else if (d.family === "DOM02") {
			if (d.reason === "prompt_injection_detected") {
				whyVi = `Cảnh báo bảo mật: Cột "${colName}" có ${d.count} ô/tiêu đề chứa chuỗi Prompt Injection hoặc ký tự ẩn BiDi — lọc bỏ ngay để an toàn.`;
				whyEn = `Security alert: Column "${colName}" has ${d.count} cell(s)/header containing prompt injection or BiDi smuggling — filter out immediately.`;
			} else if (d.reason === "formula_injection_detected") {
				whyVi = `Cảnh báo bảo mật: Cột "${colName}" có ${d.count} chuỗi kích hoạt công thức (=CMD, +...) — lọc bỏ trước khi xuất.`;
				whyEn = `Security alert: Column "${colName}" has ${d.count} formula-injection cell(s) (=CMD, +...) — filter out before export.`;
			} else {
				whyVi = `Cột định lượng "${colName}" có ${d.count} giá trị âm bất thường — cân nhắc lọc ≥ 0 sau khi xem trước.`;
				whyEn = `Metric column "${colName}" contains ${d.count} negative values — consider filtering ≥ 0 after preview.`;
			}
		}

		out.push({
			id: `sugg-diag-${d.id}`,
			source: "diagnostic",
			confidence:
				d.severity === "error" || d.family === "TXT01" || d.family === "TXT07"
					? "high"
					: "medium",
			titleVi: humanVi.title,
			titleEn: humanEn.title,
			whyVi,
			whyEn,
			impactVi: `${humanVi.subtitle} · Ước tính tác động ${d.count.toLocaleString()} dòng/ô`,
			impactEn: `${humanEn.subtitle} · Est. ${d.count.toLocaleString()} row(s)/cell(s) affected`,
			targetColumnLabels: colObj ? [colObj.displayLabel] : ["Toàn bảng"],
			exampleBefore: example.before,
			exampleAfter: example.after,
			diagnosticFamily: d.family,
			step,
		});
	}

	// Proactive recommendation for JSON/Python dict-array genre columns
	if (sampleRows.length > 0) {
		for (const col of columns) {
			if (col.derivedFromStepId) continue;
			if (col.inferredType !== "text" && col.inferredRole !== "category") {
				continue;
			}
			const colSamples = sampleRows
				.map((r) => r.values[col.columnId] ?? "")
				.filter((v) => v.trim().length > 0);
			if (!looksLikeDictArrayColumn(colSamples)) continue;

			const targetLabel = `${col.displayLabel}_extracted`.slice(0, 128);
			const targetColumnId = allocateDerivedColumnId(
				targetLabel,
				columns,
				undefined,
				undefined,
				"d_genres",
			);
			const step: PlanStep = {
				id: `sugg_genres_${seq++}`,
				enabled: true,
				op: "extract_code_pattern",
				sourceColumnId: col.columnId,
				targetColumnId,
				targetLabel,
				strategy: {
					kind: "json_dict_array",
					key: "name",
					outputMode: "distinct_list",
					delimiter: ", ",
				},
			};
			const humanVi = describeStepHuman(step, columns, "vi");
			const humanEn = describeStepHuman(step, columns, "en");
			const example = sampleBeforeAfterForStep(step, sampleRows);
			out.push({
				id: `sugg-proactive-genres-${col.columnId}`,
				source: "proactive",
				confidence: "high",
				titleVi: humanVi.title,
				titleEn: humanEn.title,
				whyVi: `Cột "${col.displayLabel}" chứa mảng từ điển JSON/Python — tách thể loại duy nhất mỗi phim vào cột mới để giữ nguyên dòng & không nhân bản doanh thu.`,
				whyEn: `Column "${col.displayLabel}" contains JSON/Python dict arrays — extract distinct genres per film into a derived column while keeping film grain intact (no revenue duplication).`,
				impactVi: humanVi.subtitle,
				impactEn: humanEn.subtitle,
				targetColumnLabels: [col.displayLabel],
				exampleBefore: example.before,
				exampleAfter: example.after,
				step,
			});
		}

		let formulaSecEmitted = false;
		for (const col of columns) {
			if (formulaSecEmitted || col.derivedFromStepId) continue;
			const triggerVal = sampleRows
				.map((r) => (r.values[col.columnId] ?? "").trim())
				.find(
					(v) =>
						v.length > 0 && /^[=+@-]/.test(v) && !/^-\d+(?:[.,]\d+)?$/.test(v),
				);
			if (!triggerVal) continue;
			formulaSecEmitted = true;
			const secStep: PlanStep = {
				id: `sugg_sec_formula_${col.columnId}_${seq++}`,
				enabled: true,
				op: "filter_rows",
				predicate: {
					kind: "compare",
					columnId: col.columnId,
					op: "neq",
					value: { tag: "text", value: triggerVal },
				},
				unknownPolicy: "keep",
			};
			out.push({
				id: `sugg-proactive-formula-${col.columnId}`,
				source: "proactive",
				confidence: "high",
				titleVi: `Loại bỏ chuỗi kích hoạt công thức (${col.displayLabel})`,
				titleEn: `Filter formula-injection payload (${col.displayLabel})`,
				whyVi: `Phát hiện chuỗi "${triggerVal}" bắt đầu bằng ký tự công thức tại cột "${col.displayLabel}" — nên lọc bỏ trước khi xuất Excel/CSV.`,
				whyEn: `Detected dangerous formula prefix "${triggerVal}" in "${col.displayLabel}" — filter it out before exporting to Excel/CSV.`,
				impactVi: `Lọc các dòng có ${col.displayLabel} ≠ ${triggerVal}`,
				impactEn: `Filter rows where ${col.displayLabel} ≠ ${triggerVal}`,
				targetColumnLabels: [col.displayLabel],
				exampleBefore: triggerVal,
				exampleAfter: "(removed row)",
				step: secStep,
			});
		}
	}

	return out;
}

const ACTION_START_RE =
	/^(?:tạo|tao|thêm|them|tính|tinh|xóa|xoa|lọc|loc|giữ|giu|đổi\s+tên|doi\s+ten|nhóm|nhom|điền|dien|chuẩn\s+hóa|chuan\s+hoa|tách|tach|cắt|cat|bỏ\s+dòng|bo\s+dong|loại\s+bỏ|loai\s+bo|kiểm\s+tra|kiem\s+tra|create|add|derive|calculate|compute|remove|dedup|filter|keep|rename|group|aggregate|fill|normalize|extract|trim|drop)(?=$|[^a-zA-ZÀ-ỹ0-9_])/i;

const TRIM_MODIFIER_RE =
	/^(?:viết\s+hoa|viet\s+hoa|viết\s+thường|viet\s+thuong|gộp\s+khoảng\s+trắng|gop\s+khoang\s+trang|uppercase|lowercase|title|capitalize|cắt\s+khoảng\s+trắng|cat\s+khoang\s+trang|trim|chữ\s+cái\s+đầu|chu\s+cai\s+dau|chữ\s+hoa\s+đầu|chu\s+hoa\s+dau)/i;

const FILTER_CONTEXT_RE =
	/(?:^|[^a-zA-ZÀ-ỹ0-9_])(?:lọc|loc|giữ|giu|xóa\s+dòng|xoa\s+dong|bỏ\s+dòng|bo\s+dong|loại\s+bỏ|loai\s+bo|filter|keep|drop|remove|exclude)(?=$|[^a-zA-ZÀ-ỹ0-9_])/i;

const PREDICATE_LOOKALIKE_RE =
	/(?:>=|<=|!=|<>|>|<|=|(?:^|[^a-zA-ZÀ-ỹ0-9_])(?:lớn\s+hơn|lon\s+hon|nhỏ\s+hơn|nho\s+hon|bằng|bang|khác|khac|thuộc|thuoc|in\s*\[|between|is\s+null|not\s+null|greater\s+than|less\s+than|equals)(?=$|[^a-zA-ZÀ-ỹ0-9_[]))/i;

const FORMULA_ASSIGNMENT_LOOKALIKE_RE =
	/^[^=<>!]+(?<![<>!])=(?!=).*(?:[+\-*/×÷%]|\b(?:sum|tong|tổng)\s*\()/i;

function shouldSplitOnAnd(leftSeg: string, rightPreview: string): boolean {
	const rTrim = rightPreview.trim();
	if (!rTrim) return false;
	if (TRIM_MODIFIER_RE.test(rTrim)) return false;

	// Never split inside `between X and Y`
	if (/\bbetween\s+[^\s]+$/i.test(leftSeg.trim())) {
		return false;
	}

	if (
		ACTION_START_RE.test(rTrim) ||
		FORMULA_ASSIGNMENT_LOOKALIKE_RE.test(rTrim)
	) {
		return true;
	}

	// Preserve compound `and`/`và` inside filter_rows
	if (
		(FILTER_CONTEXT_RE.test(leftSeg) || PREDICATE_LOOKALIKE_RE.test(leftSeg)) &&
		PREDICATE_LOOKALIKE_RE.test(rTrim)
	) {
		return false;
	}

	return true;
}

/**
 * Depth-aware, context-sensitive VI/EN clause splitter:
 * - Protects `(...)`, `[...]`, `"..."`, `'...'` (so `SUM(a, b, 10)` never splits on `,`).
 * - Preserves compound `and`/`và` inside `filter_rows`, while splitting multi-op clauses.
 */
function splitClauses(prompt: string): string[] {
	const clean = prompt.normalize("NFC").trim();
	if (!clean) return [];

	const clauses: string[] = [];
	let current = "";
	let parenDepth = 0;
	let bracketDepth = 0;
	let quoteChar: string | null = null;
	let i = 0;

	const flush = () => {
		const t = current.trim();
		if (t.length >= 2) clauses.push(t);
		current = "";
	};

	while (i < clean.length) {
		const ch = clean[i] ?? "";

		if (quoteChar) {
			current += ch;
			if (ch === quoteChar) quoteChar = null;
			i += 1;
			continue;
		}
		if (ch === '"' || ch === "'") {
			quoteChar = ch;
			current += ch;
			i += 1;
			continue;
		}
		if (ch === "(") {
			parenDepth += 1;
			current += ch;
			i += 1;
			continue;
		}
		if (ch === ")") {
			parenDepth = Math.max(0, parenDepth - 1);
			current += ch;
			i += 1;
			continue;
		}
		if (ch === "[") {
			bracketDepth += 1;
			current += ch;
			i += 1;
			continue;
		}
		if (ch === "]") {
			bracketDepth = Math.max(0, bracketDepth - 1);
			current += ch;
			i += 1;
			continue;
		}

		if (parenDepth === 0 && bracketDepth === 0) {
			if (ch === ";" || ch === "\n") {
				flush();
				i += 1;
				continue;
			}
			if (ch === "." && /\s/.test(clean[i + 1] ?? "")) {
				flush();
				i += 1;
				continue;
			}
			if (ch === ",") {
				const afterComma = clean.slice(i + 1);
				if (/^\s*[a-zA-ZÀ-ỹ]/.test(afterComma)) {
					flush();
					i += 1;
					continue;
				}
			}

			// Sequential connectors: rồi, sau đó, tiếp theo, đồng thời, and then, then
			if (/\s/.test(ch)) {
				const seqM =
					/^\s+(?:rồi|roi|sau\s+đó|sau\s+do|tiếp\s+theo|tiep\s+theo|đồng\s+thời|dong\s+thoi|and\s+then|then)\s+/i.exec(
						clean.slice(i),
					);
				if (seqM) {
					flush();
					i += seqM[0].length;
					continue;
				}

				const andM = /^\s+(?:và|va|and)\s+/i.exec(clean.slice(i));
				if (andM) {
					const rest = clean.slice(i + andM[0].length);
					const nextHard = rest.search(/[;\n]|,\s*[a-zA-ZÀ-ỹ]|\.\s+/);
					const preview = nextHard >= 0 ? rest.slice(0, nextHard) : rest;
					if (shouldSplitOnAnd(current, preview)) {
						flush();
						i += andM[0].length;
						continue;
					}
				}
			}
		}

		current += ch;
		i += 1;
	}

	flush();
	return clauses.length > 0 ? clauses : [clean];
}

function makeRichFromStep(
	step: PlanStep,
	clause: string,
	columns: readonly ColumnDescriptor[],
	sampleRows: readonly PreviewRowSample[],
	confidence: "high" | "medium" = "high",
): RichSuggestion {
	const vi = describeStepHuman(step, columns, "vi");
	const en = describeStepHuman(step, columns, "en");
	const example = sampleBeforeAfterForStep(step, sampleRows);
	const cols: string[] = [];
	if ("columnId" in step && typeof step.columnId === "string") {
		cols.push(
			columns.find((c) => c.columnId === step.columnId)?.displayLabel ??
				step.columnId,
		);
	} else if ("sourceColumnId" in step) {
		cols.push(
			columns.find((c) => c.columnId === step.sourceColumnId)?.displayLabel ??
				step.sourceColumnId,
		);
	} else if (step.op === "aggregate_group") {
		for (const id of step.groupColumnIds) {
			cols.push(columns.find((c) => c.columnId === id)?.displayLabel ?? id);
		}
	} else if (step.op === "derive_formula_check") {
		cols.push(step.targetLabel ?? step.targetColumnId);
	} else {
		cols.push("Toàn bảng");
	}

	return {
		id: `sugg-nl-${step.id}`,
		source: "prompt",
		confidence,
		titleVi: vi.title,
		titleEn: en.title,
		whyVi: `Khớp yêu cầu bạn mô tả: "${clause}"`,
		whyEn: `Matched your description: "${clause}"`,
		impactVi: vi.subtitle,
		impactEn: en.subtitle,
		targetColumnLabels: cols,
		exampleBefore: example.before,
		exampleAfter: example.after,
		step,
	};
}

function toDisambiguationCandidates(
	items: readonly ColumnMatchCandidate[],
	stepBuilder?: (col: ColumnDescriptor) => PlanStep,
): DisambiguationCandidate[] {
	return items.map((c) => ({
		columnId: c.column.columnId,
		displayLabel: c.column.displayLabel,
		score: c.score,
		...(stepBuilder ? { suggestedStep: stepBuilder(c.column) } : {}),
	}));
}

function toAllColumnCandidates(
	columns: readonly ColumnDescriptor[],
	stepBuilder?: (col: ColumnDescriptor) => PlanStep,
): DisambiguationCandidate[] {
	return columns.map((col) => ({
		columnId: col.columnId,
		displayLabel: col.displayLabel,
		score: 50,
		...(stepBuilder ? { suggestedStep: stepBuilder(col) } : {}),
	}));
}

function hasExplicitOpOrFormula(text: string): boolean {
	const folded = foldVi(text);
	return /(?<![<>!])=(?!=)|>=|<=|!=|<>|>|<|[+\-*/×÷%]|(?:^|[^a-z0-9_])(?:sum|tong)\s*\(|(?:^|[^a-z0-9_])(?:tao\s+cot|them\s+cot|tao\s+bien|them\s+bien|tinh\s+cot|create|add\s+column|add\s+variable|derive|calculate|compute|cong\s+thuc|formula|loc|filter|giu\s+dong|xoa\s+dong|bo\s+dong|drop|keep|xoa\s+trung|dedup|duplicate|doi\s+ten|rename|nhom\s+theo|group\s+by|aggregate|tach\s+ma|extract|split|prefix|slice|dien|fill|chuan\s+hoa|normalize|cat\s+khoang\s+trang|trim|viet\s+hoa|viet\s+thuong|uppercase|lowercase|title|capitalize)(?=$|[^a-z0-9_])/i.test(
		folded,
	);
}

function isPureAutoCleanClause(clause: string): boolean {
	const folded = foldVi(clause);
	const hasAutoWords =
		/(tu dong|toan bo|tat ca|auto clean|clean all|don sach|lam sach nhanh|lam sach tat ca|lam sach toan bo)/i.test(
			folded,
		);
	if (!hasAutoWords) return false;
	return !hasExplicitOpOrFormula(clause);
}

function parseTypedFilterValue(
	rawVal: string,
	targetCol: ColumnDescriptor,
): TypedLiteral | null {
	const trimmed = rawVal.trim().replace(/^["']|["']$/g, "");
	if (!trimmed) return null;

	if (targetCol.inferredType === "date" || targetCol.inferredRole === "date") {
		if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
			return { tag: "date", value: trimmed };
		}
	}

	if (/^-?\d+$/.test(trimmed)) {
		return { tag: "integer", value: trimmed };
	}

	const normNum = normalizeDecimalLiteral(trimmed);
	if (normNum !== null && /^-?\d+(?:\.\d+)?$/.test(normNum)) {
		return normNum.includes(".")
			? { tag: "decimal", value: normNum }
			: { tag: "integer", value: normNum };
	}

	if (targetCol.inferredType === "boolean" && /^(true|false)$/i.test(trimmed)) {
		return { tag: "boolean", value: trimmed.toLowerCase() === "true" };
	}

	return { tag: "text", value: trimmed.slice(0, 16384) };
}

function invertCompareOp(
	op: "eq" | "neq" | "lt" | "lte" | "gt" | "gte",
): "eq" | "neq" | "lt" | "lte" | "gt" | "gte" {
	switch (op) {
		case "lt":
			return "gte";
		case "lte":
			return "gt";
		case "gt":
			return "lte";
		case "gte":
			return "lt";
		case "eq":
			return "neq";
		case "neq":
			return "eq";
	}
}

function splitFilterAtoms(body: string, connectorRe: RegExp): string[] {
	const out: string[] = [];
	let current = "";
	let parenDepth = 0;
	let bracketDepth = 0;
	let quoteChar: string | null = null;
	let i = 0;

	while (i < body.length) {
		const ch = body[i] ?? "";
		if (quoteChar) {
			current += ch;
			if (ch === quoteChar) quoteChar = null;
			i += 1;
			continue;
		}
		if (ch === '"' || ch === "'") {
			quoteChar = ch;
			current += ch;
			i += 1;
			continue;
		}
		if (ch === "(") {
			parenDepth += 1;
			current += ch;
			i += 1;
			continue;
		}
		if (ch === ")") {
			parenDepth = Math.max(0, parenDepth - 1);
			current += ch;
			i += 1;
			continue;
		}
		if (ch === "[") {
			bracketDepth += 1;
			current += ch;
			i += 1;
			continue;
		}
		if (ch === "]") {
			bracketDepth = Math.max(0, bracketDepth - 1);
			current += ch;
			i += 1;
			continue;
		}

		if (parenDepth === 0 && bracketDepth === 0 && /\s/.test(ch)) {
			const m = connectorRe.exec(body.slice(i));
			if (m) {
				// Never split inside `between X and Y`
				if (!/\bbetween\s+[^\s]+$/i.test(current.trim())) {
					if (current.trim()) out.push(current.trim());
					current = "";
					i += m[0].length;
					continue;
				}
			}
		}

		current += ch;
		i += 1;
	}
	if (current.trim()) out.push(current.trim());
	return out;
}

type AtomicFilterResult =
	| { ok: true; predicate: FilterPredicate }
	| { ok: false; disambiguation?: DisambiguationItem };

function parseAtomicPredicate(
	atomText: string,
	clauseForFeedback: string,
	virtualColumns: readonly ColumnDescriptor[],
): AtomicFilterResult {
	const cleanAtom = atomText.trim();
	const foldedAtom = foldVi(cleanAtom);

	const resolveLhs = (
		lhsHint: string,
		rolePreference: "numeric" | "categorical" | "any",
	):
		| { ok: true; col: ColumnDescriptor }
		| { ok: false; disambiguation: DisambiguationItem } => {
		const trimmedHint = lhsHint.trim();
		if (trimmedHint.length > 0) {
			const res = resolveColumnPhrase(trimmedHint, virtualColumns);
			if (res.status === "resolved") {
				return { ok: true, col: res.column };
			}
			if (res.status === "ambiguous") {
				return {
					ok: false,
					disambiguation: {
						clause: clauseForFeedback,
						ambiguityType: "ambiguous_column",
						token: trimmedHint,
						messageVi: `Cụm "${trimmedHint}" trong điều kiện lọc khớp nhiều cột — vui lòng chọn cột chính xác.`,
						messageEn: `"${trimmedHint}" in filter condition matches multiple columns — please select one.`,
						candidates: toDisambiguationCandidates(res.candidates),
					},
				};
			}
			const mentions = findClauseColumnMentions(trimmedHint, virtualColumns);
			const topMention = mentions[0];
			const secondMention = mentions[1];
			if (
				topMention &&
				(!secondMention || topMention.score - secondMention.score > 5)
			) {
				return { ok: true, col: topMention.column };
			}
			return {
				ok: false,
				disambiguation: {
					clause: clauseForFeedback,
					ambiguityType: "unresolved_column",
					token: trimmedHint,
					messageVi: `Không tìm thấy cột "${trimmedHint}" trong điều kiện lọc.`,
					messageEn: `Could not find column "${trimmedHint}" in filter condition.`,
					candidates: toAllColumnCandidates(virtualColumns),
				},
			};
		}

		// Implicit column (no LHS name given, e.g. "lọc dòng lớn hơn 50")
		const pool =
			rolePreference === "numeric"
				? virtualColumns.filter(isNumericCol)
				: rolePreference === "categorical"
					? virtualColumns.filter(
							(c) => c.inferredRole === "category" || c.inferredType === "text",
						)
					: virtualColumns;
		if (pool.length === 1 && pool[0]) {
			return { ok: true, col: pool[0] };
		}
		return {
			ok: false,
			disambiguation: {
				clause: clauseForFeedback,
				ambiguityType:
					pool.length > 1 ? "ambiguous_column" : "unresolved_column",
				messageVi:
					pool.length > 1
						? "Điều kiện lọc chưa nêu tên cột và bảng có nhiều cột phù hợp — vui lòng chọn cột."
						: "Điều kiện lọc thiếu tên cột hợp lệ — vui lòng chọn cột.",
				messageEn:
					pool.length > 1
						? "Filter condition omits a column name and multiple compatible columns exist — please select one."
						: "Filter condition is missing a compatible column — please select one.",
				candidates: toAllColumnCandidates(
					pool.length > 0 ? pool : virtualColumns,
				),
			},
		};
	};

	// 1. Null check inside compound filter: "Age is null" / "Age not null"
	const nullM =
		/^(.*?)\s*\b(is\s+not\s+null|not\s+null|is\s+null|khong\s+rong|khong\s+trong|khong\s+thieu|bi\s+thieu)\b$/i.exec(
			foldedAtom,
		);
	if (nullM) {
		const isNotNull = /(not\s+null|khong)/.test(nullM[2] ?? "");
		const lhsRaw = cleanAtom
			.slice(0, (nullM[1] ?? "").length)
			.replace(/^(?:cột|cot|column)\s+/i, "")
			.trim();
		const colRes = resolveLhs(lhsRaw, "any");
		if (!colRes.ok) return colRes;
		return {
			ok: true,
			predicate: {
				kind: "null_check",
				columnId: colRes.col.columnId,
				op: isNotNull ? "not_null" : "is_null",
			},
		};
	}

	// 2. Range: "<col?> từ 10 đến 100" / "<col?> between 10 and 100"
	const rangeM =
		/^(.*?)\s*\b(?:từ|tu|between)\s+(-?\d+(?:\.\d+)?)\s+(?:đến|den|tới|toi|to|-|and)\s+(-?\d+(?:\.\d+)?)$/i.exec(
			cleanAtom,
		);
	if (rangeM) {
		const lhs = (rangeM[1] ?? "").trim();
		const lo = rangeM[2] ?? "0";
		const hi = rangeM[3] ?? "100";
		const colRes = resolveLhs(lhs, "numeric");
		if (!colRes.ok) return colRes;
		return {
			ok: true,
			predicate: {
				kind: "and",
				children: [
					{
						kind: "compare",
						columnId: colRes.col.columnId,
						op: "gte",
						value: lo.includes(".")
							? { tag: "decimal", value: lo }
							: { tag: "integer", value: lo },
					},
					{
						kind: "compare",
						columnId: colRes.col.columnId,
						op: "lte",
						value: hi.includes(".")
							? { tag: "decimal", value: hi }
							: { tag: "integer", value: hi },
					},
				],
			},
		};
	}

	// 3. List IN: "<col?> thuộc [HN, SG]" / "<col?> in [HN, SG]"
	const inM = /^(.*?)\s*\b(?:thuộc|thuoc|in)\s*\[([^\]]+)\]$/i.exec(cleanAtom);
	if (inM) {
		const lhs = (inM[1] ?? "").trim();
		const items = (inM[2] ?? "")
			.split(",")
			.map((s) => s.trim().replace(/^["']|["']$/g, ""))
			.filter((s) => s.length > 0);
		if (items.length === 0) return { ok: false };
		const colRes = resolveLhs(lhs, "categorical");
		if (!colRes.ok) return colRes;
		return {
			ok: true,
			predicate: {
				kind: "in",
				columnId: colRes.col.columnId,
				values: items.map((v) => ({ tag: "text", value: v })),
			},
		};
	}

	// 4. Symbolic or verbal comparison: `<col?> <op> <val>`
	const cmpRe =
		/^(.*?)\s*(>=|<=|!=|<>|>|<|=|\b(?:lớn\s+hơn\s+hoặc\s+bằng|lon\s+hon\s+hoac\s+bang|nhỏ\s+hơn\s+hoặc\s+bằng|nho\s+hon\s+hoac\s+bang|lớn\s+hơn|lon\s+hon|nhỏ\s+hơn|nho\s+hon|khác|khac|bằng|bang|greater\s+than\s+or\s+equal\s+to|less\s+than\s+or\s+equal\s+to|greater\s+than|less\s+than|not\s+equal\s+to|equals|above|below|trên|tren|dưới|duoi)\b)\s*(.+)$/i;
	const cmpM = cmpRe.exec(cleanAtom);
	if (cmpM) {
		const lhs = (cmpM[1] ?? "").trim();
		const rawOpFolded = foldVi(cmpM[2] ?? "")
			.replace(/\s+/g, " ")
			.trim();
		const rhs = (cmpM[3] ?? "").trim();

		const isNumericRhs = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(
			rhs.replace(/^["']|["']$/g, ""),
		);
		const colRes = resolveLhs(lhs, isNumericRhs ? "numeric" : "any");
		if (!colRes.ok) return colRes;

		const op: "eq" | "neq" | "lt" | "lte" | "gt" | "gte" =
			rawOpFolded === ">=" ||
			rawOpFolded === "lon hon hoac bang" ||
			rawOpFolded === "greater than or equal to"
				? "gte"
				: rawOpFolded === "<=" ||
						rawOpFolded === "nho hon hoac bang" ||
						rawOpFolded === "less than or equal to"
					? "lte"
					: rawOpFolded === ">" ||
							rawOpFolded === "lon hon" ||
							rawOpFolded === "greater than" ||
							rawOpFolded === "above" ||
							rawOpFolded === "tren"
						? "gt"
						: rawOpFolded === "<" ||
								rawOpFolded === "nho hon" ||
								rawOpFolded === "less than" ||
								rawOpFolded === "below" ||
								rawOpFolded === "duoi"
							? "lt"
							: rawOpFolded === "!=" ||
									rawOpFolded === "<>" ||
									rawOpFolded === "khac" ||
									rawOpFolded === "not equal to"
								? "neq"
								: "eq";

		const typedVal = parseTypedFilterValue(rhs, colRes.col);
		if (!typedVal) return { ok: false };

		return {
			ok: true,
			predicate: {
				kind: "compare",
				columnId: colRes.col.columnId,
				op,
				value: typedVal,
			},
		};
	}

	return { ok: false };
}

/**
 * Deep multi-clause Vietnamese & English Natural Language Intent Parser covering all allowlist operations,
 * recursive-descent FormulaExprAst, bilingual synonym matching, and explicit DisambiguationItem[] feedback.
 */
export function parseNaturalIntentRich(
	prompt: string,
	columns: readonly ColumnDescriptor[],
	diagnostics: readonly DiagnosticRecord[],
	policy: PolicySnapshot,
	options?: {
		seqStart?: number;
		sampleRows?: readonly PreviewRowSample[];
		outlierSummary?: OutlierSummary | null;
		outlierColumnId?: string;
		existingSteps?: readonly PlanStep[];
	},
): RichIntentParseResult {
	const trimmed = prompt.normalize("NFC").trim();
	const sampleRows = options?.sampleRows ?? [];
	let seq = options?.seqStart ?? 1;

	if (!trimmed || columns.length === 0) {
		return {
			suggestions: [],
			steps: [],
			unmatchedClauses: [],
			disambiguations: [],
			summaryVi: "Chưa có dữ liệu hoặc nội dung mô tả trống.",
			summaryEn: "No dataset loaded or empty description.",
		};
	}

	const piThreat = scanTextForPromptInjection(trimmed);
	if (piThreat) {
		return {
			suggestions: [],
			steps: [],
			unmatchedClauses: [
				{
					clause: piThreat.excerpt,
					hintVi: `Đã chặn yêu cầu vì chứa mẫu ${piThreat.kind} (${piThreat.patternId}). Hãy mô tả thao tác xử lý bảng thuần túy.`,
					hintEn: `Request blocked due to ${piThreat.kind} pattern (${piThreat.patternId}). Use plain data-cleaning instructions only.`,
				},
			],
			disambiguations: [],
			summaryVi:
				"Cảnh báo bảo mật: Phát hiện chuỗi Prompt Injection trong câu lệnh — đã từ chối thực thi.",
			summaryEn:
				"Security warning: Prompt injection pattern detected in prompt — execution blocked.",
		};
	}

	// Seed virtual columns & reserved column IDs from base columns + existingSteps
	const virtualColumns: ColumnDescriptor[] = columns.map((c) => ({ ...c }));
	const reservedColIds = new Set<string>(columns.map((c) => c.columnId));
	for (const st of options?.existingSteps ?? []) {
		if (st.op === "derive_formula_check" && st.mode === "create") {
			reservedColIds.add(st.targetColumnId);
			virtualColumns.push({
				columnId: st.targetColumnId,
				ordinal: virtualColumns.length,
				sourceLabel: st.targetLabel ?? st.targetColumnId,
				displayLabel: st.targetLabel ?? st.targetColumnId,
				inferredType: "decimal",
				inferredRole: "metric",
				hasLeadingZeroEvidence: false,
				derivedFromStepId: st.id,
			});
		} else if (st.op === "extract_code_pattern") {
			reservedColIds.add(st.targetColumnId);
			virtualColumns.push({
				columnId: st.targetColumnId,
				ordinal: virtualColumns.length,
				sourceLabel: st.targetLabel ?? st.targetColumnId,
				displayLabel: st.targetLabel ?? st.targetColumnId,
				inferredType: "text",
				inferredRole:
					st.strategy.kind === "json_dict_array" ? "category" : "text",
				hasLeadingZeroEvidence: false,
				derivedFromStepId: st.id,
			});
		} else if (st.op === "rename_column") {
			const target = virtualColumns.find((c) => c.columnId === st.columnId);
			if (target) target.displayLabel = st.newLabel;
		}
	}

	const promptHasExplicitOp = hasExplicitOpOrFormula(trimmed);
	const clauses = splitClauses(trimmed);
	const suggestions: RichSuggestion[] = [];
	const unmatchedClauses: UnmatchedClauseFeedback[] = [];
	const disambiguations: DisambiguationItem[] = [];
	const seenDiagStepKeys = new Set<string>();
	const derivedState: { lastNumericCol: ColumnDescriptor | null } = {
		lastNumericCol: null,
	};

	const pushStep = (step: PlanStep, clause: string) => {
		suggestions.push(
			makeRichFromStep(step, clause, virtualColumns, sampleRows, "high"),
		);
		if (step.op === "derive_formula_check" && step.mode === "create") {
			reservedColIds.add(step.targetColumnId);
			const newCol: ColumnDescriptor = {
				columnId: step.targetColumnId,
				ordinal: virtualColumns.length,
				sourceLabel: step.targetLabel ?? step.targetColumnId,
				displayLabel: step.targetLabel ?? step.targetColumnId,
				inferredType: "decimal",
				inferredRole: "metric",
				hasLeadingZeroEvidence: false,
				derivedFromStepId: step.id,
			};
			virtualColumns.push(newCol);
			derivedState.lastNumericCol = newCol;
		} else if (step.op === "extract_code_pattern") {
			reservedColIds.add(step.targetColumnId);
			virtualColumns.push({
				columnId: step.targetColumnId,
				ordinal: virtualColumns.length,
				sourceLabel: step.targetLabel ?? step.targetColumnId,
				displayLabel: step.targetLabel ?? step.targetColumnId,
				inferredType: "text",
				inferredRole:
					step.strategy.kind === "json_dict_array" ? "category" : "text",
				hasLeadingZeroEvidence: false,
				derivedFromStepId: step.id,
			});
		} else if (step.op === "rename_column") {
			const target = virtualColumns.find((c) => c.columnId === step.columnId);
			if (target) target.displayLabel = step.newLabel;
		} else if (step.op === "split_column") {
			reservedColIds.add(step.targetColumnId);
			virtualColumns.push({
				columnId: step.targetColumnId,
				ordinal: virtualColumns.length,
				sourceLabel: step.targetLabel ?? step.targetColumnId,
				displayLabel: step.targetLabel ?? step.targetColumnId,
				inferredType: "text",
				inferredRole: "text",
				hasLeadingZeroEvidence: false,
				derivedFromStepId: step.id,
			});
		}
	};

	for (const clause of clauses) {
		const folded = foldVi(clause);

		// A separate cleanup command can coexist with a formula. A qualifier
		// such as "for all rows" must not add cleanup to an explicit operation.
		const requestsCleanup =
			/^(?:(?:hay|please)\s+)?(?:lam sach|don sach|auto clean|clean all)\b/.test(
				folded,
			);
		if (
			(!promptHasExplicitOp || requestsCleanup) &&
			isPureAutoCleanClause(clause) &&
			diagnostics.length > 0
		) {
			const fakeProfile = { diagnostics } as unknown as ProfileReport;
			const diagSuggs = buildDiagnosticSuggestions(
				fakeProfile,
				virtualColumns,
				policy,
				sampleRows,
				seq,
			);
			let addedAny = false;
			for (const ds of diagSuggs) {
				const key = `${ds.diagnosticFamily ?? ds.step.op}:${"columnId" in ds.step ? ds.step.columnId : "table"}`;
				if (seenDiagStepKeys.has(key)) continue;
				seenDiagStepKeys.add(key);
				suggestions.push(ds);
				seq += 1;
				addedAny = true;
			}
			if (addedAny) continue;
		}

		// 1. Rename column: "đổi tên cột X thành Y" / "rename X to Y"
		// Check all candidate separator splits so separators inside column names (e.g. "Bill to Name") resolve cleanly
		const renamePrefixMatch =
			/^(?:hãy\s+|hay\s+|please\s+)?(?:đổi\s+tên(?:\s+cột)?|doi\s+ten(?:\s+cot)?|rename(?:\s+column)?)\s+(.+)$/i.exec(
				clause,
			);
		if (renamePrefixMatch) {
			const renameBody = (renamePrefixMatch[1] ?? "").trim();
			const sepRe = /\s+(?:thành|thanh|sang|to|as|->)\s+/gi;
			const renameCandidates: {
				srcHint: string;
				newLabel: string;
				res: ReturnType<typeof resolveColumnPhrase>;
			}[] = [];
			let sepM: RegExpExecArray | null = sepRe.exec(renameBody);
			while (sepM !== null) {
				const srcHint = renameBody
					.slice(0, sepM.index)
					.trim()
					.replace(/^["']|["']$/g, "")
					.trim();
				const newLabel = renameBody
					.slice(sepM.index + sepM[0].length)
					.trim()
					.replace(/^["']|["']$/g, "")
					.trim()
					.slice(0, 128);
				if (srcHint.length > 0 && newLabel.length > 0) {
					renameCandidates.push({
						srcHint,
						newLabel,
						res: resolveColumnPhrase(srcHint, virtualColumns),
					});
				}
				sepM = sepRe.exec(renameBody);
			}

			if (renameCandidates.length > 0) {
				const resolvedCands = renameCandidates.filter(
					(c) => c.res.status === "resolved",
				);
				let chosen = renameCandidates[0];
				if (resolvedCands.length > 0) {
					resolvedCands.sort((a, b) => {
						const sa = a.res.status === "resolved" ? a.res.score : 0;
						const sb = b.res.status === "resolved" ? b.res.score : 0;
						if (sb !== sa) return sb - sa;
						return b.srcHint.length - a.srcHint.length;
					});
					chosen = resolvedCands[0];
				} else {
					const ambigCand = renameCandidates.find(
						(c) => c.res.status === "ambiguous",
					);
					if (ambigCand) chosen = ambigCand;
				}

				if (chosen) {
					const { srcHint, newLabel, res } = chosen;
					if (res.status === "resolved") {
						const step: PlanStep = {
							id: `nl_rename_${seq++}`,
							enabled: true,
							op: "rename_column",
							columnId: res.column.columnId,
							newLabel,
						};
						pushStep(step, clause);
						continue;
					}
					const makeRename = (col: ColumnDescriptor): PlanStep => ({
						id: `nl_rename_${seq}`,
						enabled: true,
						op: "rename_column",
						columnId: col.columnId,
						newLabel,
					});
					disambiguations.push({
						clause,
						ambiguityType:
							res.status === "ambiguous"
								? "ambiguous_column"
								: "unresolved_column",
						token: srcHint,
						messageVi:
							res.status === "ambiguous"
								? `Tên cột "${srcHint}" khớp nhiều cột — hãy chọn cột cần đổi tên.`
								: `Không tìm thấy cột "${srcHint}" để đổi tên thành "${newLabel}".`,
						messageEn:
							res.status === "ambiguous"
								? `"${srcHint}" matches multiple columns — select which column to rename.`
								: `Could not find column "${srcHint}" to rename to "${newLabel}".`,
						candidates:
							res.status === "ambiguous"
								? toDisambiguationCandidates(res.candidates, makeRename)
								: toAllColumnCandidates(virtualColumns, makeRename),
					});
					continue;
				}
			}
		}

		// 2. Derive / Verify formula: `FormulaExprAst` recursive-descent parser
		const formulaSplit = splitFormulaClause(clause, virtualColumns);
		if (formulaSplit.matched) {
			if (formulaSplit.rhsText === "") {
				const mentions = findClauseColumnMentions(clause, virtualColumns);
				const topScore = mentions[0]?.score ?? 0;
				const tiedMentions = mentions.filter((m) => topScore - m.score <= 5);
				if (tiedMentions.length >= 2) {
					disambiguations.push({
						clause,
						ambiguityType: "ambiguous_column",
						token: tiedMentions[0]?.matchedText ?? "",
						messageVi: `Yêu cầu tạo cột nhắc tới từ khóa khớp nhiều cột (${tiedMentions.map((m) => m.column.displayLabel).join(", ")}) và thiếu biểu thức tính.`,
						messageEn: `Column creation references an ambiguous term matching multiple columns (${tiedMentions.map((m) => m.column.displayLabel).join(", ")}) and lacks a formula.`,
						candidates: tiedMentions.map((m) => ({
							columnId: m.column.columnId,
							displayLabel: m.column.displayLabel,
							score: m.score,
						})),
					});
				} else {
					const numPool = virtualColumns.filter(isNumericCol);
					disambiguations.push({
						clause,
						ambiguityType: "missing_expression",
						messageVi:
							'Chưa rõ công thức tính cho cột mới (VD: "Tạo cột X = cột_A * cột_B").',
						messageEn:
							'Formula expression is missing for the new column (e.g. "Create X = col_a * col_b").',
						candidates: toAllColumnCandidates(
							numPool.length > 0 ? numPool : virtualColumns,
						),
					});
				}
				continue;
			}

			const parsed = parseFormulaExpression(
				formulaSplit.rhsText,
				virtualColumns,
			);
			if (!parsed.ok) {
				if (parsed.disambiguations.length > 0) {
					for (const d of parsed.disambiguations) {
						disambiguations.push({
							clause,
							ambiguityType: d.ambiguityType,
							token: d.token,
							messageVi: parsed.messageVi,
							messageEn: parsed.messageEn,
							candidates:
								d.candidates.length > 0
									? toDisambiguationCandidates(d.candidates)
									: toAllColumnCandidates(virtualColumns),
						});
					}
				} else {
					unmatchedClauses.push({
						clause,
						hintVi: parsed.messageVi,
						hintEn: parsed.messageEn,
					});
				}
				continue;
			}

			const dateOperand = virtualColumns.find(
				(col) =>
					col.inferredType === "date" &&
					parsed.referencedColumnIds.includes(col.columnId),
			);
			if (dateOperand) {
				unmatchedClauses.push({
					clause,
					hintVi: `Cột ngày "${dateOperand.displayLabel}" không dùng được trong phép tính số.`,
					hintEn: `Date column "${dateOperand.displayLabel}" cannot be used in arithmetic.`,
				});
				continue;
			}

			if (formulaSplit.mode === "check") {
				const hint = formulaSplit.targetColumnHint ?? "";
				const targetRes = resolveColumnPhrase(hint, virtualColumns);
				if (targetRes.status === "resolved") {
					const step: PlanStep = {
						id: `nl_fcheck_${seq++}`,
						enabled: true,
						op: "derive_formula_check",
						mode: "check",
						expression: parsed.ast,
						targetColumnId: targetRes.column.columnId,
						scale: 2,
						tolerance: 0.01,
					};
					pushStep(step, clause);
					continue;
				}
				disambiguations.push({
					clause,
					ambiguityType:
						targetRes.status === "ambiguous"
							? "ambiguous_column"
							: "unresolved_column",
					token: hint,
					messageVi: `Không xác định rõ cột đích "${hint}" để kiểm chứng công thức.`,
					messageEn: `Could not unambiguously resolve check target column "${hint}".`,
					candidates:
						targetRes.status === "ambiguous"
							? toDisambiguationCandidates(targetRes.candidates)
							: toAllColumnCandidates(virtualColumns),
				});
				continue;
			}

			const targetLabel = (formulaSplit.targetLabel || `calc_${seq}`).slice(
				0,
				128,
			);
			const targetColumnId = allocateDerivedColumnId(
				targetLabel,
				virtualColumns,
				options?.existingSteps,
				reservedColIds,
				"d_calc",
			);
			const step: PlanStep = {
				id: `nl_derive_${seq++}`,
				enabled: true,
				op: "derive_formula_check",
				mode: "create",
				expression: parsed.ast,
				targetColumnId,
				targetLabel,
				scale: 2,
				tolerance: 0,
			};
			pushStep(step, clause);
			continue;
		}

		// 3. Aggregate / Group by
		if (
			/(tong hop|nhom theo|theo nhom|group by|group|aggregate|tinh tong|tong theo|dem theo|trung binh theo|trung vi theo|sum by|avg by|average by|mean by|median by|count by|min by|max by|\btinh\s+tong\b.*\btheo\b|\btong\b.*\btheo\b|\bsum\b.*\bby\b)/.test(
				folded,
			)
		) {
			const agg: Extract<PlanStep, { op: "aggregate_group" }>["aggregation"] =
				/(trung vi|median)/.test(folded)
					? "median"
					: /(trung binh|mean|avg|average)/.test(folded)
						? "mean"
						: /(dem|count)/.test(folded)
							? "count_rows"
							: /\b(min|nho nhat|thap nhat)\b/.test(folded)
								? "min"
								: /\b(max|lon nhat|cao nhat)\b/.test(folded)
									? "max"
									: "sum";

			let groupHint = "";
			let measureHint = "";
			const theoFirstM =
				/(?:nhóm\s+theo|nhom\s+theo|theo\s+nhóm|theo\s+nhom|group\s+by)\s+(.+?)(?=\s+(?:tính|tinh|đếm|dem|sum|mean|avg|average|median|min|max|tổng|tong)|$)/i.exec(
					clause,
				);
			if (theoFirstM) {
				groupHint = (theoFirstM[1] ?? "").trim();
				const afterIdx = (theoFirstM.index ?? 0) + theoFirstM[0].length;
				const tail = clause.slice(afterIdx).trim();
				measureHint = tail
					.replace(
						/^(?:tính\s+tổng|tinh\s+tong|tính\s+trung\s+bình|tinh\s+trung\s+binh|tính\s+trung\s+vị|tinh\s+trung\s+vi|tổng|tong|đếm|dem|sum|mean|avg|average|median|min|max)\s*/i,
						"",
					)
					.trim();
			} else {
				const byTailM =
					/^(?:tổng\s+hợp|tong\s+hop|tính\s+tổng|tinh\s+tong|tổng|tong|trung\s+bình|trung\s+binh|trung\s+vị|trung\s+vi|đếm|dem|aggregate|sum|mean|avg|average|median|count|min|max)?\s*(.*?)\s+(?:theo|by)\s+(.+)$/i.exec(
						clause,
					);
				if (byTailM) {
					measureHint = (byTailM[1] ?? "").trim();
					groupHint = (byTailM[2] ?? "").trim();
				}
			}

			// Resolve group column
			let grpCol: ColumnDescriptor | undefined;
			let grpAmbiguous: DisambiguationItem | null = null;
			if (groupHint) {
				const gRes = resolveColumnPhrase(groupHint, virtualColumns);
				if (gRes.status === "resolved") {
					grpCol = gRes.column;
				} else if (gRes.status === "ambiguous") {
					grpAmbiguous = {
						clause,
						ambiguityType: "ambiguous_column",
						token: groupHint,
						messageVi: `Cột nhóm "${groupHint}" khớp nhiều cột — vui lòng chọn cột nhóm.`,
						messageEn: `Group column "${groupHint}" matches multiple columns — please select one.`,
						candidates: toDisambiguationCandidates(gRes.candidates),
					};
				} else {
					const gMentions = findClauseColumnMentions(groupHint, virtualColumns);
					if (gMentions[0]) grpCol = gMentions[0].column;
					else {
						grpAmbiguous = {
							clause,
							ambiguityType: "unresolved_column",
							token: groupHint,
							messageVi: `Không tìm thấy cột nhóm "${groupHint}".`,
							messageEn: `Group column "${groupHint}" not found.`,
							candidates: toAllColumnCandidates(virtualColumns),
						};
					}
				}
			} else {
				const catPool = virtualColumns.filter(
					(c) => c.inferredRole === "category" || c.inferredType === "text",
				);
				if (catPool.length === 1) {
					grpCol = catPool[0];
				} else {
					grpAmbiguous = {
						clause,
						ambiguityType:
							catPool.length > 1 ? "ambiguous_column" : "unresolved_column",
						messageVi: "Chưa rõ cột dùng để nhóm (group by).",
						messageEn: "Group-by column is missing or ambiguous.",
						candidates: toAllColumnCandidates(
							catPool.length > 0 ? catPool : virtualColumns,
						),
					};
				}
			}

			if (grpAmbiguous) {
				disambiguations.push(grpAmbiguous);
				continue;
			}

			// Resolve measure column (if agg !== "count_rows")
			let measCol: ColumnDescriptor | undefined;
			let measAmbiguous: DisambiguationItem | null = null;
			if (agg !== "count_rows") {
				if (measureHint) {
					const mRes = resolveColumnPhrase(measureHint, virtualColumns);
					if (mRes.status === "resolved") {
						measCol = mRes.column;
					} else if (mRes.status === "ambiguous") {
						measAmbiguous = {
							clause,
							ambiguityType: "ambiguous_column",
							token: measureHint,
							messageVi: `Cột độ đo "${measureHint}" khớp nhiều cột — vui lòng chọn cột.`,
							messageEn: `Measure column "${measureHint}" matches multiple columns.`,
							candidates: toDisambiguationCandidates(mRes.candidates),
						};
					} else {
						const mMentions = findClauseColumnMentions(
							measureHint,
							virtualColumns,
						).filter((m) => m.column.columnId !== grpCol?.columnId);
						if (mMentions[0]) measCol = mMentions[0].column;
						else {
							measAmbiguous = {
								clause,
								ambiguityType: "unresolved_column",
								token: measureHint,
								messageVi: `Không tìm thấy cột độ đo "${measureHint}".`,
								messageEn: `Measure column "${measureHint}" not found.`,
								candidates: toAllColumnCandidates(
									virtualColumns.filter(isNumericCol),
								),
							};
						}
					}
				} else if (
					derivedState.lastNumericCol &&
					derivedState.lastNumericCol.columnId !== grpCol?.columnId
				) {
					// NL-01 chaining: "Tạo cột Doanh_thu = ... và tính tổng theo Product Category"
					measCol = derivedState.lastNumericCol;
				} else {
					const numPool = virtualColumns.filter(
						(c) => c.columnId !== grpCol?.columnId && isNumericCol(c),
					);
					if (numPool.length === 1) {
						measCol = numPool[0];
					} else {
						measAmbiguous = {
							clause,
							ambiguityType:
								numPool.length > 1 ? "ambiguous_column" : "unresolved_column",
							messageVi:
								numPool.length > 1
									? "Cần chọn cột số cần tính tổng hợp (bảng có nhiều cột số)."
									: "Không có cột số phù hợp để tính tổng hợp.",
							messageEn:
								numPool.length > 1
									? "Please select which numeric column to aggregate."
									: "No numeric measure column found to aggregate.",
							candidates: toAllColumnCandidates(
								numPool.length > 0 ? numPool : virtualColumns,
							),
						};
					}
				}
			}

			if (measAmbiguous) {
				disambiguations.push(measAmbiguous);
				continue;
			}

			if (grpCol) {
				const step: PlanStep = {
					id: `nl_agg_${seq++}`,
					enabled: true,
					op: "aggregate_group",
					groupColumnIds: [grpCol.columnId],
					...(agg !== "count_rows" && measCol
						? { measureColumnId: measCol.columnId }
						: {}),
					aggregation: agg,
					includeMissingGroup: true,
				};
				pushStep(step, clause);
				continue;
			}
		}

		// 4. Trim & casing (IMPORTANT: check `title` BEFORE `upper` for NL-06!)
		if (
			/(khoang trang|trim|viet hoa|viet thuong|uppercase|lowercase|title\s*case|capitalize|chuan hoa chu|chuan hoa ten|chu cai dau|chu hoa dau|bo dau cach|space)/.test(
				folded,
			)
		) {
			const casing: "none" | "lower" | "upper" | "title" =
				/(chu cai dau|chu hoa dau|title|viet hoa dau|viet hoa chu cai dau|capitalize)/.test(
					folded,
				)
					? "title"
					: /(viet hoa|upper)/.test(folded)
						? "upper"
						: /(viet thuong|lower)/.test(folded)
							? "lower"
							: "none";

			const mentions = findClauseColumnMentions(clause, virtualColumns);
			const topScore = mentions[0]?.score ?? 0;
			const tied = mentions.filter((m) => topScore - m.score <= 5);

			let col: ColumnDescriptor | undefined;
			if (tied.length === 1 && tied[0]) {
				col = tied[0].column;
			} else if (tied.length >= 2) {
				const makeTrim = (c: ColumnDescriptor): PlanStep => ({
					id: `nl_trim_${seq}`,
					enabled: true,
					op: "trim_and_case",
					columnId: c.columnId,
					nfc: true,
					trim: true,
					collapseSpaces: true,
					casing,
					locale: policy.locale,
				});
				disambiguations.push({
					clause,
					ambiguityType: "ambiguous_column",
					messageVi:
						"Nhiều cột phù hợp để chuẩn hóa văn bản — vui lòng chọn cột.",
					messageEn:
						"Multiple columns matched for text normalization — please choose one.",
					candidates: tied.map((m) => ({
						columnId: m.column.columnId,
						displayLabel: m.column.displayLabel,
						score: m.score,
						suggestedStep: makeTrim(m.column),
					})),
				});
				continue;
			} else {
				const txtDiagCols = virtualColumns.filter((c) =>
					diagnostics.some(
						(d) =>
							d.columnId === c.columnId &&
							(d.family === "TXT01" || d.family === "TXT02"),
					),
				);
				if (txtDiagCols.length === 1) {
					col = txtDiagCols[0];
				} else {
					const textCols = virtualColumns.filter(
						(c) => c.inferredType === "text" || c.inferredRole === "id",
					);
					if (textCols.length === 1) {
						col = textCols[0];
					} else {
						const pool = txtDiagCols.length > 0 ? txtDiagCols : textCols;
						const makeTrim = (c: ColumnDescriptor): PlanStep => ({
							id: `nl_trim_${seq}`,
							enabled: true,
							op: "trim_and_case",
							columnId: c.columnId,
							nfc: true,
							trim: true,
							collapseSpaces: true,
							casing,
							locale: policy.locale,
						});
						disambiguations.push({
							clause,
							ambiguityType:
								pool.length > 1 ? "ambiguous_column" : "unresolved_column",
							messageVi:
								"Chưa rõ cột văn bản cần chuẩn hóa — vui lòng chọn cột.",
							messageEn: "Please select which text column to normalize.",
							candidates: toAllColumnCandidates(
								pool.length > 0 ? pool : virtualColumns,
								makeTrim,
							),
						});
						continue;
					}
				}
			}

			if (col) {
				const step: PlanStep = {
					id: `nl_trim_${seq++}`,
					enabled: true,
					op: "trim_and_case",
					columnId: col.columnId,
					nfc: true,
					trim: true,
					collapseSpaces: true,
					casing,
					locale: policy.locale,
				};
				pushStep(step, clause);
				continue;
			}
		}

		// 5. Deduplicate (exclude "trung vi" / "trung binh" so fill_missing median/mean never triggers dedup)
		if (
			/(?:^|[^a-z0-9_])(?:trung(?!\s*(?:vi|binh))|duplicate|dedup|lap)(?:$|[^a-z0-9_])/.test(
				folded,
			)
		) {
			const useFuzzy = /(?:fuzzy|gan dung|xap xi|typo|chinh ta)/.test(folded);
			const keepMode: "first_source" | "most_complete" =
				/(?:day du|nhieu thong tin|it trong|most.?complete|richest)/.test(
					folded,
				)
					? "most_complete"
					: "first_source";

			const byKeyMatch = /(?:theo|by|key|khoa)\s+(.+)$/i.exec(clause);
			if (byKeyMatch) {
				const rawKeyHint = (byKeyMatch[1] ?? "")
					.replace(
						/\s*(?:giữ|giu|keep|dòng|dong|bản|ban)\s+(?:đầy đủ|day du|most.?complete|ít trống|it trong).*$/i,
						"",
					)
					.trim();
				const keyHint = rawKeyHint || (byKeyMatch[1] ?? "").trim();
				const res = resolveColumnPhrase(keyHint, virtualColumns);
				if (res.status === "resolved") {
					const step: PlanStep = {
						id: `nl_dedup_${seq++}`,
						enabled: true,
						op: "deduplicate",
						mode: "key",
						columnIds: [res.column.columnId],
						keep: keepMode,
						incompleteKey: "keep",
						...(useFuzzy ? { fuzzy: true } : {}),
					};
					pushStep(step, clause);
					continue;
				}
				const makeDedup = (c: ColumnDescriptor): PlanStep => ({
					id: `nl_dedup_${seq}`,
					enabled: true,
					op: "deduplicate",
					mode: "key",
					columnIds: [c.columnId],
					keep: keepMode,
					incompleteKey: "keep",
					...(useFuzzy ? { fuzzy: true } : {}),
				});
				disambiguations.push({
					clause,
					ambiguityType:
						res.status === "ambiguous"
							? "ambiguous_column"
							: "unresolved_column",
					token: keyHint,
					messageVi: `Không xác định rõ cột khóa "${keyHint}" để xóa trùng.`,
					messageEn: `Could not unambiguously resolve deduplication key "${keyHint}".`,
					candidates:
						res.status === "ambiguous"
							? res.candidates.map((c) => ({
									columnId: c.column.columnId,
									displayLabel: c.column.displayLabel,
									score: c.score,
									suggestedStep: makeDedup(c.column),
								}))
							: toAllColumnCandidates(virtualColumns, makeDedup),
				});
				continue;
			}

			const step: PlanStep = {
				id: `nl_dedup_${seq++}`,
				enabled: true,
				op: "deduplicate",
				mode: "whole_row",
				keep: keepMode,
				incompleteKey: "keep",
				...(useFuzzy ? { fuzzy: true } : {}),
			};
			pushStep(step, clause);
			continue;
		}

		// 6. Fill missing
		if (
			/(dien|fill|thay the.*(trong|rong|thieu|null)|trung vi|median|bo sung.*(thieu|trong))/.test(
				folded,
			) &&
			!/(nhom theo|group)/.test(folded)
		) {
			const explicitColM =
				/(?:cột|cot|column|trường|truong)\s+(.+?)(?=\s+(?:bằng|bang|với|voi|with|by|=)|$)/i.exec(
					clause,
				);
			let col: ColumnDescriptor | undefined;
			let fillAmbiguous: DisambiguationItem | null = null;

			if (explicitColM) {
				const hint = (explicitColM[1] ?? "").trim();
				const res = resolveColumnPhrase(hint, virtualColumns);
				if (res.status === "resolved") {
					col = res.column;
				} else {
					fillAmbiguous = {
						clause,
						ambiguityType:
							res.status === "ambiguous"
								? "ambiguous_column"
								: "unresolved_column",
						token: hint,
						messageVi: `Không xác định rõ cột "${hint}" để điền giá trị thiếu.`,
						messageEn: `Could not resolve column "${hint}" to fill missing values.`,
						candidates:
							res.status === "ambiguous"
								? toDisambiguationCandidates(res.candidates)
								: toAllColumnCandidates(virtualColumns),
					};
				}
			} else {
				const mentions = findClauseColumnMentions(clause, virtualColumns);
				const topScore = mentions[0]?.score ?? 0;
				const tied = mentions.filter((m) => topScore - m.score <= 5);
				if (tied.length === 1 && tied[0]) {
					col = tied[0].column;
				} else if (tied.length >= 2) {
					const makeFill = (c: ColumnDescriptor): PlanStep => ({
						id: `nl_fill_${seq}`,
						enabled: true,
						op: "fill_missing",
						columnId: c.columnId,
						source: isNumericCol(c)
							? { kind: "statistic", stat: "median", scale: 2 }
							: { kind: "literal", value: { tag: "text", value: "N/A" } },
					});
					fillAmbiguous = {
						clause,
						ambiguityType: "ambiguous_column",
						messageVi: "Nhiều cột khớp yêu cầu điền thiếu — vui lòng chọn cột.",
						messageEn: "Multiple columns match fill-missing request.",
						candidates: tied.map((m) => ({
							columnId: m.column.columnId,
							displayLabel: m.column.displayLabel,
							score: m.score,
							suggestedStep: makeFill(m.column),
						})),
					};
				} else {
					const missDiagCols = virtualColumns.filter((c) =>
						diagnostics.some(
							(d) =>
								d.columnId === c.columnId &&
								(d.family === "SCH03" || d.family === "SCH05"),
						),
					);
					if (missDiagCols.length === 1) {
						col = missDiagCols[0];
					} else {
						const makeFill = (c: ColumnDescriptor): PlanStep => ({
							id: `nl_fill_${seq}`,
							enabled: true,
							op: "fill_missing",
							columnId: c.columnId,
							source: isNumericCol(c)
								? { kind: "statistic", stat: "median", scale: 2 }
								: { kind: "literal", value: { tag: "text", value: "N/A" } },
						});
						fillAmbiguous = {
							clause,
							ambiguityType:
								missDiagCols.length > 1
									? "ambiguous_column"
									: "unresolved_column",
							messageVi:
								"Chưa rõ cột cần điền giá trị thiếu — vui lòng chọn cột.",
							messageEn:
								"Please select which column to fill missing values for.",
							candidates: toAllColumnCandidates(
								missDiagCols.length > 0 ? missDiagCols : virtualColumns,
								makeFill,
							),
						};
					}
				}
			}

			if (fillAmbiguous) {
				disambiguations.push(fillAmbiguous);
				continue;
			}

			if (col) {
				const isNum = isNumericCol(col);
				const litMatch =
					/(?:bằng|bang|with|by|=)\s*(?:"([^"]+)"|'([^']+)'|(-?\d+(?:\.\d+)?)|([a-zA-Z0-9_\-/]+))/i.exec(
						clause,
					);
				const rawLit =
					litMatch?.[1] ?? litMatch?.[2] ?? litMatch?.[3] ?? litMatch?.[4];
				const isStatWord =
					rawLit && /^(trung|median|mean|avg|average)$/i.test(foldVi(rawLit));

				let source: Extract<PlanStep, { op: "fill_missing" }>["source"];
				if (/(trung binh|mean|avg)/.test(folded) && isNum) {
					source = { kind: "statistic", stat: "mean", scale: 2 };
				} else if (/(trung vi|median)/.test(folded) && isNum) {
					source = { kind: "statistic", stat: "median", scale: 2 };
				} else if (rawLit && !isStatWord) {
					if (/^-?\d+$/.test(rawLit)) {
						source = {
							kind: "literal",
							value: { tag: "integer", value: rawLit },
						};
					} else if (/^-?\d+\.\d+$/.test(rawLit)) {
						source = {
							kind: "literal",
							value: { tag: "decimal", value: rawLit },
						};
					} else {
						source = {
							kind: "literal",
							value: { tag: "text", value: rawLit },
						};
					}
				} else {
					source = isNum
						? { kind: "statistic", stat: "median", scale: 2 }
						: { kind: "literal", value: { tag: "text", value: "N/A" } };
				}

				const step: PlanStep = {
					id: `nl_fill_${seq++}`,
					enabled: true,
					op: "fill_missing",
					columnId: col.columnId,
					source,
				};
				pushStep(step, clause);
				continue;
			}
		}

		// 7. Normalize date
		if (/(ngay|date|dmy|mdy|iso|yyyy-mm-dd|dd\/mm|mm\/dd)/.test(folded)) {
			const explicitFmt:
				| Extract<PlanStep, { op: "normalize_date" }>["inputFormat"]
				| null = /excel.?1904/.test(folded)
				? "EXCEL_1904"
				: /excel.?1900/.test(folded)
					? "EXCEL_1900"
					: /mdy|mm\/dd/.test(folded)
						? "MDY"
						: /dmy|dd\/mm/.test(folded)
							? "DMY"
							: /iso|yyyy/.test(folded)
								? "ISO"
								: null;
			const fmtFor = (c: ColumnDescriptor) =>
				explicitFmt ??
				inferDateFormatFromSamples(sampleRows, c.columnId, policy.locale);

			const mentions = findClauseColumnMentions(clause, virtualColumns);
			const topScore = mentions[0]?.score ?? 0;
			const tied = mentions.filter((m) => topScore - m.score <= 5);
			let col: ColumnDescriptor | undefined;

			if (tied.length === 1 && tied[0]) {
				col = tied[0].column;
			} else if (tied.length >= 2) {
				const makeDate = (c: ColumnDescriptor): PlanStep => ({
					id: `nl_date_${seq}`,
					enabled: true,
					op: "normalize_date",
					columnId: c.columnId,
					inputFormat: fmtFor(c),
					onInvalid: "keep_and_flag",
				});
				disambiguations.push({
					clause,
					ambiguityType: "ambiguous_column",
					messageVi:
						"Có nhiều cột ngày phù hợp — vui lòng chọn cột cần chuẩn hóa.",
					messageEn:
						"Multiple date columns match — please choose which column to normalize.",
					candidates: tied.map((m) => ({
						columnId: m.column.columnId,
						displayLabel: m.column.displayLabel,
						score: m.score,
						suggestedStep: makeDate(m.column),
					})),
				});
				continue;
			} else {
				const dateCols = virtualColumns.filter(
					(c) => c.inferredRole === "date" || c.inferredType === "date",
				);
				if (dateCols.length === 1) {
					col = dateCols[0];
				} else {
					const makeDate = (c: ColumnDescriptor): PlanStep => ({
						id: `nl_date_${seq}`,
						enabled: true,
						op: "normalize_date",
						columnId: c.columnId,
						inputFormat: fmtFor(c),
						onInvalid: "keep_and_flag",
					});
					disambiguations.push({
						clause,
						ambiguityType:
							dateCols.length > 1 ? "ambiguous_column" : "unresolved_column",
						messageVi:
							dateCols.length > 1
								? "Bảng có nhiều cột ngày — vui lòng chọn cột ngày cần chuẩn hóa."
								: "Chưa xác định được cột ngày cần chuẩn hóa.",
						messageEn:
							dateCols.length > 1
								? "Table has multiple date columns — please select which to normalize."
								: "Could not resolve a date column to normalize.",
						candidates: toAllColumnCandidates(
							dateCols.length > 0 ? dateCols : virtualColumns,
							makeDate,
						),
					});
					continue;
				}
			}

			if (col) {
				const step: PlanStep = {
					id: `nl_date_${seq++}`,
					enabled: true,
					op: "normalize_date",
					columnId: col.columnId,
					inputFormat: fmtFor(col),
					onInvalid: "keep_and_flag",
				};
				pushStep(step, clause);
				continue;
			}
		}

		// 8. Parse currency
		if (
			/(tien|currency|vnd|usd|eur|chuyen.*so|doi.*tien|parse.*currency|normalize.*currency)/.test(
				folded,
			) &&
			!/(tong hop|group|nhom|loc|filter|lon hon|nho hon|>|<|=)/.test(folded)
		) {
			const makeCurr = (c: ColumnDescriptor): PlanStep => {
				const spec = detectCurrencySpecFromSamples(
					sampleRows,
					c.columnId,
					folded,
					policy.locale,
				);
				return {
					id: `nl_curr_${seq}`,
					enabled: true,
					op: "parse_currency",
					columnId: c.columnId,
					locale: spec.locale,
					currency: spec.currency,
					scale: spec.scale,
					rounding: "half_up",
					onInvalid: "keep_and_flag",
				};
			};
			const mentions = findClauseColumnMentions(clause, virtualColumns);
			const topScore = mentions[0]?.score ?? 0;
			const tied = mentions.filter((m) => topScore - m.score <= 5);
			let col: ColumnDescriptor | undefined;

			if (tied.length === 1 && tied[0]) {
				col = tied[0].column;
			} else if (tied.length >= 2) {
				disambiguations.push({
					clause,
					ambiguityType: "ambiguous_column",
					messageVi: "Nhiều cột tiền tệ phù hợp — vui lòng chọn cột.",
					messageEn: "Multiple currency columns matched — please choose one.",
					candidates: tied.map((m) => ({
						columnId: m.column.columnId,
						displayLabel: m.column.displayLabel,
						score: m.score,
						suggestedStep: makeCurr(m.column),
					})),
				});
				continue;
			} else {
				const currCols = virtualColumns.filter(
					(c) =>
						c.inferredRole === "currency" ||
						diagnostics.some(
							(d) =>
								d.columnId === c.columnId &&
								(d.family === "NUM01" || d.family === "NUM02"),
						) ||
						/(amount|revenue|price|cost|salary|total|tien|gia|doanh thu|don gia|chi phi)/.test(
							foldVi(c.displayLabel),
						),
				);
				if (currCols.length === 1) {
					col = currCols[0];
				} else {
					disambiguations.push({
						clause,
						ambiguityType:
							currCols.length > 1 ? "ambiguous_column" : "unresolved_column",
						messageVi: "Chưa rõ cột tiền tệ cần chuẩn hóa — vui lòng chọn cột.",
						messageEn: "Please select which currency column to normalize.",
						candidates: toAllColumnCandidates(
							currCols.length > 0 ? currCols : virtualColumns,
							makeCurr,
						),
					});
					continue;
				}
			}

			if (col) {
				const step = { ...makeCurr(col), id: `nl_curr_${seq++}` };
				pushStep(step, clause);
				continue;
			}
		}

		// 9. Extract code pattern or JSON/Python dict-array genres
		if (
			/(tach ma|tach cot|tach the loai|the loai|genre|dict|json|tu dien|mang json|extract|prefix|ky tu dau|cat chuoi|slice|split)/.test(
				folded,
			)
		) {
			const isDictGenreIntent =
				/(the loai|genre|dict|json|tu dien|mang json|extract_genres)/.test(
					folded,
				);
			const mentions = findClauseColumnMentions(clause, virtualColumns);
			const topScore = mentions[0]?.score ?? 0;
			const tied = mentions.filter((m) => topScore - m.score <= 5);
			let srcCol: ColumnDescriptor | undefined;

			const dictCols =
				sampleRows.length > 0
					? virtualColumns.filter((c) => {
							if (c.derivedFromStepId) return false;
							const colSamples = sampleRows
								.map((r) => r.values[c.columnId] ?? "")
								.filter((v) => v.trim().length > 0);
							return looksLikeDictArrayColumn(colSamples);
						})
					: [];

			if (tied.length === 1 && tied[0]) {
				srcCol = tied[0].column;
			} else if (tied.length >= 2) {
				disambiguations.push({
					clause,
					ambiguityType: "ambiguous_column",
					messageVi: "Nhiều cột phù hợp để tách — vui lòng chọn cột nguồn.",
					messageEn: "Multiple columns matched for pattern extraction.",
					candidates: tied.map((m) => ({
						columnId: m.column.columnId,
						displayLabel: m.column.displayLabel,
						score: m.score,
					})),
				});
				continue;
			} else if (isDictGenreIntent) {
				if (dictCols.length === 1) {
					srcCol = dictCols[0];
				} else {
					const fallbackPool =
						dictCols.length > 0
							? dictCols
							: virtualColumns.filter(
									(c) =>
										c.inferredType === "text" || c.inferredRole === "category",
								);
					disambiguations.push({
						clause,
						ambiguityType:
							fallbackPool.length > 1
								? "ambiguous_column"
								: "unresolved_column",
						messageVi:
							"Chưa rõ cột JSON/thể loại cần tách — vui lòng chọn cột.",
						messageEn:
							"Please select the source dict-array/genres column to extract.",
						candidates: toAllColumnCandidates(
							fallbackPool.length > 0 ? fallbackPool : virtualColumns,
						),
					});
					continue;
				}
			} else {
				const idCols = virtualColumns.filter((c) => c.inferredRole === "id");
				if (idCols.length === 1) {
					srcCol = idCols[0];
				} else {
					disambiguations.push({
						clause,
						ambiguityType:
							idCols.length > 1 ? "ambiguous_column" : "unresolved_column",
						messageVi: "Chưa rõ cột mã nguồn cần tách — vui lòng chọn cột.",
						messageEn: "Please select the source column for code extraction.",
						candidates: toAllColumnCandidates(
							idCols.length > 0 ? idCols : virtualColumns,
						),
					});
					continue;
				}
			}

			if (srcCol) {
				const srcLooksLikeDict =
					isDictGenreIntent ||
					dictCols.some((c) => c.columnId === srcCol?.columnId);
				const prefixM =
					/(\d+)\s*(?:ky tu dau|char|prefix)/.exec(folded) ??
					/prefix\s*(\d+)/.exec(folded);
				const sliceM = /(?:tu|slice)\s*(\d+)\s*(?:den|to|\.\.)\s*(\d+)/.exec(
					folded,
				);
				const delimM =
					/(?:theo d[ấa]u|by|delimiter)\s*["']?([^"'\s]{1,4})["']?/i.exec(
						clause,
					);
				const idxM = /(?:phan|index|vi tri)\s*(\d+)/.exec(folded);
				const keyM = /(?:key|truong)\s*["']?([a-zA-Z0-9_]{1,32})["']?/i.exec(
					clause,
				);

				const strategy: Extract<
					PlanStep,
					{ op: "extract_code_pattern" }
				>["strategy"] = srcLooksLikeDict
					? {
							kind: "json_dict_array",
							key: keyM?.[1] ?? "name",
							outputMode: /(chinh|primary|dau tien)/.test(folded)
								? "primary"
								: /(json_array|mang json)/.test(folded)
									? "json_array"
									: "distinct_list",
							delimiter: delimM?.[1] ?? ", ",
						}
					: prefixM
						? { kind: "prefix", length: Math.max(1, Number(prefixM[1])) }
						: sliceM
							? {
									kind: "slice",
									start: Math.max(0, Number(sliceM[1])),
									end: Math.max(1, Number(sliceM[2])),
								}
							: {
									kind: "split",
									delimiter: delimM?.[1] ?? "-",
									index: idxM ? Math.max(0, Number(idxM[1]) - 1) : 0,
								};

				const targetLabel = (
					strategy.kind === "json_dict_array"
						? `${srcCol.displayLabel}_extracted`
						: `${srcCol.displayLabel}_part`
				).slice(0, 128);
				const targetColumnId = allocateDerivedColumnId(
					targetLabel,
					virtualColumns,
					options?.existingSteps,
					reservedColIds,
					strategy.kind === "json_dict_array" ? "d_genres" : "d_code",
				);

				const step: PlanStep = {
					id: `nl_extract_${seq++}`,
					enabled: true,
					op: "extract_code_pattern",
					sourceColumnId: srcCol.columnId,
					targetColumnId,
					targetLabel,
					strategy,
				};
				pushStep(step, clause);
				continue;
			}
		}

		// 10. Filter rows (outlier, null check, compound or/hoặc & and/và, atomic predicates)
		if (
			/(ngoai le|outlier|tukey|iqr|p99)/.test(folded) &&
			options?.outlierSummary &&
			options?.outlierColumnId
		) {
			const sum = options.outlierSummary;
			const useP99 = /p99/.test(folded) && sum.p99Available && sum.p99 !== null;
			const useTukey =
				!useP99 &&
				sum.tukeyAvailable &&
				sum.tukeyLower !== null &&
				sum.tukeyUpper !== null;

			if (useP99 && sum.p99 !== null) {
				const step: PlanStep = {
					id: `nl_outlier_p99_${seq++}`,
					enabled: true,
					op: "filter_rows",
					predicate: {
						kind: "compare",
						columnId: options.outlierColumnId,
						op: "lte",
						value: { tag: "decimal", value: String(sum.p99) },
					},
					unknownPolicy: "keep",
				};
				pushStep(step, clause);
				continue;
			}
			if (useTukey && sum.tukeyLower !== null && sum.tukeyUpper !== null) {
				const step: PlanStep = {
					id: `nl_outlier_iqr_${seq++}`,
					enabled: true,
					op: "filter_rows",
					predicate: {
						kind: "and",
						children: [
							{
								kind: "compare",
								columnId: options.outlierColumnId,
								op: "gte",
								value: { tag: "decimal", value: String(sum.tukeyLower) },
							},
							{
								kind: "compare",
								columnId: options.outlierColumnId,
								op: "lte",
								value: { tag: "decimal", value: String(sum.tukeyUpper) },
							},
						],
					},
					unknownPolicy: "keep",
				};
				pushStep(step, clause);
				continue;
			}
		}

		if (
			/(bo dong (trong|rong|thieu|null)|xoa dong (trong|rong|thieu|null)|loc gia tri rong|loc o rong|loc rong|loc bo.*(trong|rong|null)|filter (blank|empty|null)|remove (blank|empty)|drop null|not null|khong rong|khong trong)/.test(
				folded,
			)
		) {
			const makeNotNull = (c: ColumnDescriptor): PlanStep => ({
				id: `nl_notnull_${seq}`,
				enabled: true,
				op: "filter_rows",
				predicate: {
					kind: "null_check",
					columnId: c.columnId,
					op: "not_null",
				},
				unknownPolicy: "drop",
			});
			const mentions = findClauseColumnMentions(clause, virtualColumns);
			const topScore = mentions[0]?.score ?? 0;
			const tied = mentions.filter((m) => topScore - m.score <= 5);
			let col: ColumnDescriptor | undefined;

			if (tied.length === 1 && tied[0]) {
				col = tied[0].column;
			} else if (tied.length >= 2) {
				disambiguations.push({
					clause,
					ambiguityType: "ambiguous_column",
					messageVi: "Nhiều cột khớp điều kiện lọc trống — vui lòng chọn cột.",
					messageEn: "Multiple columns match null-filter — please choose one.",
					candidates: tied.map((m) => ({
						columnId: m.column.columnId,
						displayLabel: m.column.displayLabel,
						score: m.score,
						suggestedStep: makeNotNull(m.column),
					})),
				});
				continue;
			} else if (virtualColumns.length === 1) {
				col = virtualColumns[0];
			} else {
				const missingCols = virtualColumns.filter((c) =>
					diagnostics.some(
						(d) =>
							d.columnId === c.columnId &&
							(d.family === "SCH03" || d.family === "SCH05"),
					),
				);
				if (missingCols.length === 1) {
					col = missingCols[0];
				} else {
					const pool = missingCols.length > 0 ? missingCols : virtualColumns;
					disambiguations.push({
						clause,
						ambiguityType:
							missingCols.length > 1 ? "ambiguous_column" : "unresolved_column",
						messageVi:
							"Chưa rõ cột cần kiểm tra trống/null — vui lòng chọn cột.",
						messageEn:
							"Please select which column to filter out null/empty values.",
						candidates: toAllColumnCandidates(pool, makeNotNull),
					});
					continue;
				}
			}

			if (col) {
				const step = { ...makeNotNull(col), id: `nl_notnull_${seq++}` };
				pushStep(step, clause);
				continue;
			}
		}

		// General compound / atomic filter parsing
		const isFilterStart = FILTER_CONTEXT_RE.test(folded);
		const hasFilterOp = PREDICATE_LOOKALIKE_RE.test(folded);
		if (isFilterStart || hasFilterOp) {
			const isExclude =
				/(?:xoa|loai\s+bo|bo\s+dong|drop|remove|exclude)/i.test(folded) &&
				!/(?:loc|giu|keep|filter)/i.test(folded);

			const filterBody = clause
				.replace(
					/^(?:hãy\s+|hay\s+|please\s+)?(?:lọc|loc|giữ|giu|xóa\s+dòng|xoa\s+dong|bỏ\s+dòng|bo\s+dong|loại\s+bỏ|loai\s+bo|filter|keep|drop|remove|exclude)(?:\s+(?:các\s+)?(?:dòng|dong|rows?))?(?:\s+(?:có|co|where|with|if|mà|ma))?\s+/i,
					"",
				)
				.trim();

			const orSegments = splitFilterAtoms(
				filterBody,
				/^\s+(?:hoặc|hoac|or)\s+/i,
			);
			const orPredicates: FilterPredicate[] = [];
			let filterFailedDisambig = false;
			let filterAnyParsed = true;

			for (const orSeg of orSegments) {
				const andSegments = splitFilterAtoms(orSeg, /^\s+(?:và|va|and)\s+/i);
				const andPredicates: FilterPredicate[] = [];
				for (const atom of andSegments) {
					const atomRes = parseAtomicPredicate(atom, clause, virtualColumns);
					if (!atomRes.ok) {
						if (atomRes.disambiguation) {
							disambiguations.push(atomRes.disambiguation);
							filterFailedDisambig = true;
						}
						filterAnyParsed = false;
						break;
					}
					andPredicates.push(atomRes.predicate);
				}
				if (!filterAnyParsed) break;
				if (andPredicates.length === 1 && andPredicates[0]) {
					orPredicates.push(andPredicates[0]);
				} else if (andPredicates.length > 1) {
					orPredicates.push({ kind: "and", children: andPredicates });
				}
			}

			if (filterFailedDisambig) {
				continue;
			}

			if (filterAnyParsed && orPredicates.length > 0) {
				let finalPred: FilterPredicate =
					orPredicates.length === 1 && orPredicates[0]
						? orPredicates[0]
						: { kind: "or", children: orPredicates };

				if (isExclude) {
					if (finalPred.kind === "compare") {
						finalPred = {
							...finalPred,
							op: invertCompareOp(finalPred.op),
						};
					} else {
						finalPred = { kind: "not", child: finalPred };
					}
				}

				const step: PlanStep = {
					id: `nl_filter_${seq++}`,
					enabled: true,
					op: "filter_rows",
					predicate: finalPred,
					unknownPolicy: "keep",
				};
				pushStep(step, clause);
				continue;
			}
		}

		// 11. Standardize categories / Winsorize outliers / Multi-column Split
		if (
			/(gom nhom|chuan hoa.*danh muc|standardize.*categor|gop.*bien the|gop.*typo)/.test(
				folded,
			)
		) {
			const mentions = findClauseColumnMentions(clause, virtualColumns);
			const catCols = virtualColumns.filter(
				(c) => c.inferredRole === "category" || c.inferredType === "text",
			);
			const target =
				mentions[0]?.column ?? (catCols.length === 1 ? catCols[0] : undefined);
			if (target) {
				pushStep(
					{
						id: `nl_stdcat_${seq++}`,
						enabled: true,
						op: "standardize_categories",
						columnId: target.columnId,
						mode: "key_collision",
						canonicalChoice: /dau tien|first/.test(folded)
							? "first_seen"
							: "most_frequent",
					},
					clause,
				);
				continue;
			}
		}

		if (
			/(winsorize|chan bien|cat ngon|keo bien|clamp.*outlier|gioi han ngoai le)/.test(
				folded,
			)
		) {
			const mentions = findClauseColumnMentions(clause, virtualColumns);
			const numCols = virtualColumns.filter(isNumericCol);
			const target =
				mentions.find((m) => isNumericCol(m.column))?.column ??
				mentions[0]?.column ??
				(numCols.length === 1 ? numCols[0] : undefined);
			if (target) {
				const preferIqr = /iqr|tukey/.test(folded);
				const nums = sampleRows
					.map((r) =>
						Number((r.values[target.columnId] ?? "").replace(/[^0-9.-]/g, "")),
					)
					.filter((v) => Number.isFinite(v));
				const summary = summarizeOutliers(nums);
				const lo = preferIqr
					? summary.tukeyLower
					: (summary.madLower ?? summary.tukeyLower);
				const hi = preferIqr
					? summary.tukeyUpper
					: (summary.madUpper ?? summary.tukeyUpper);
				pushStep(
					{
						id: `nl_win_${seq++}`,
						enabled: true,
						op: "winsorize_outliers",
						columnId: target.columnId,
						...(lo !== null && Number.isFinite(lo)
							? { lowerBound: lo }
							: hi === null
								? { lowerBound: 0 }
								: {}),
						...(hi !== null && Number.isFinite(hi) ? { upperBound: hi } : {}),
						scale: 2,
					},
					clause,
				);
				continue;
			}
		}

		if (
			/(an danh|che sdt|che email|che pii|mask pii|redact|hash pii|hash cccd|bao mat pii)/.test(
				folded,
			)
		) {
			const mentions = findClauseColumnMentions(clause, virtualColumns);
			const target =
				mentions[0]?.column ??
				virtualColumns.find((c) =>
					/(email|phone|sdt|cccd|cmnd|name|ten|customer|khach)/i.test(
						c.displayLabel,
					),
				);
			if (target) {
				const strategy = /hash|sha256|bam/.test(folded)
					? "hash_sha256"
					: /redact|xoa trang/.test(folded)
						? "redact"
						: "partial_mask";
				pushStep(
					{
						id: `nl_mask_${seq++}`,
						enabled: true,
						op: "mask_pii",
						columnId: target.columnId,
						strategy,
						preserveLast: 4,
						salt: "kndataflow-pii-v1",
					},
					clause,
				);
				continue;
			}
		}

		if (/(chia cot|tach.*thanh|split.*into|split_column)/.test(folded)) {
			const mentions = findClauseColumnMentions(clause, virtualColumns);
			const target = mentions[0]?.column;
			if (target) {
				const delimMatch = /['"]([^'"]{1,5})['"]/.exec(clause);
				const delim = delimMatch?.[1] ?? (/theo\s+@/.test(folded) ? "@" : ",");
				const col1 = allocateDerivedColumnId(
					`${target.displayLabel}_part1`,
					virtualColumns,
					undefined,
					reservedColIds,
					"d_code",
				);
				pushStep(
					{
						id: `nl_split_${seq++}`,
						enabled: true,
						op: "split_column",
						sourceColumnId: target.columnId,
						delimiter: delim,
						targetColumnId: col1,
						targetLabel: col1,
						partIndex: 0,
						trimParts: true,
					},
					clause,
				);
				continue;
			}
		}

		// Unmatched fallback (non-data instruction or unrecognized syntax)
		unmatchedClauses.push({
			clause,
			hintVi:
				'Chưa khớp trực tiếp vào 10 phép toán an toàn. Thử ghi rõ hành động + tên cột (VD: "lọc luong > 50", "tạo cột X = A * B", "đổi tên cột luong thành Doanh thu", "điền thiếu cột luong bằng trung vị", "nhóm theo khu_vuc tính tổng luong") hoặc bấm "Hỏi AI (Cần duyệt payload)".',
			hintEn:
				'Did not match the 10 safe allowlist operations directly. Try specifying action + column name (e.g. "filter amount > 50", "create X = A * B", "rename amount to Revenue", "fill missing amount with median") or click "Ask AI (Consent required)".',
		});
	}

	// Dependency-aware topological fix: only hoist a type/text converter
	// (trim_and_case, normalize_date, parse_currency) before an earlier step
	// that directly reads its target column (e.g. "filter amount > 100 and parse currency amount").
	const orderedSuggestions = [...suggestions];
	const getConsumersColumnIds = (step: PlanStep): string[] => {
		if (step.op === "filter_rows") {
			const cols: string[] = [];
			const walk = (p: FilterPredicate) => {
				if (p.kind === "and" || p.kind === "or") {
					for (const ch of p.children) walk(ch);
				} else if (p.kind === "not") {
					walk(p.child);
				} else {
					cols.push(p.columnId);
				}
			};
			walk(step.predicate);
			return cols;
		}
		if (step.op === "derive_formula_check" && step.mode === "create") {
			const cols: string[] = [];
			const walkExpr = (node: FormulaExprAst) => {
				if (node.kind === "column") cols.push(node.columnId);
				else if (node.kind === "unary") walkExpr(node.operand);
				else if (node.kind === "binary") {
					walkExpr(node.left);
					walkExpr(node.right);
				} else if (node.kind === "sum") {
					for (const arg of node.args) walkExpr(arg);
				}
			};
			walkExpr(step.expression);
			return cols;
		}
		if (step.op === "aggregate_group") {
			return [
				...step.groupColumnIds,
				...(step.measureColumnId ? [step.measureColumnId] : []),
			];
		}
		return [];
	};
	for (let i = 1; i < orderedSuggestions.length; i++) {
		const item = orderedSuggestions[i];
		if (!item) continue;
		const st = item.step;
		if (
			st.op !== "parse_currency" &&
			st.op !== "normalize_date" &&
			st.op !== "trim_and_case" &&
			st.op !== "standardize_categories" &&
			st.op !== "winsorize_outliers" &&
			st.op !== "mask_pii"
		) {
			continue;
		}
		const targetCol = st.columnId;
		let insertAt = i;
		for (let j = 0; j < i; j++) {
			const earlier = orderedSuggestions[j];
			if (earlier && getConsumersColumnIds(earlier.step).includes(targetCol)) {
				insertAt = j;
				break;
			}
		}
		if (insertAt < i) {
			orderedSuggestions.splice(i, 1);
			orderedSuggestions.splice(insertAt, 0, item);
		}
	}
	const steps = orderedSuggestions.map((s) => s.step);
	const summaryVi =
		orderedSuggestions.length > 0
			? unmatchedClauses.length > 0 || disambiguations.length > 0
				? `Đã phân tích ${orderedSuggestions.length} đề xuất rõ ràng (${unmatchedClauses.length + disambiguations.length} ý cần làm rõ thêm).`
				: `Đã phân tích trọn vẹn ${orderedSuggestions.length} đề xuất từ mô tả của bạn — xem lý do & bấm Áp dụng bên dưới.`
			: disambiguations.length > 0
				? `Cần làm rõ ${disambiguations.length} lựa chọn cột/biểu thức trước khi tạo bước.`
				: "Chưa nhận diện được phép toán chuẩn từ mô tả. Hãy xem gợi ý cách viết hoặc dùng nút Hỏi AI.";
	const summaryEn =
		orderedSuggestions.length > 0
			? unmatchedClauses.length > 0 || disambiguations.length > 0
				? `Parsed ${orderedSuggestions.length} clear suggestion(s) (${unmatchedClauses.length + disambiguations.length} item(s) need clarification).`
				: `Parsed all ${orderedSuggestions.length} suggestion(s) from your description — review details & apply below.`
			: disambiguations.length > 0
				? `${disambiguations.length} column/formula clarification(s) required before building steps.`
				: "Could not map description to a safe operation. Check phrasing hints or use AI Assist.";

	return {
		suggestions: orderedSuggestions,
		steps,
		unmatchedClauses,
		disambiguations,
		summaryVi,
		summaryEn,
	};
}

/**
 * Backward-compatible wrapper returning PlanStep[] + summaries.
 */
export function parseNaturalIntentToSteps(
	prompt: string,
	columns: readonly ColumnDescriptor[],
	diagnostics: readonly DiagnosticRecord[],
	policy: PolicySnapshot,
	seqStart = 1,
	existingSteps?: readonly PlanStep[],
): { steps: PlanStep[]; summaryVi: string; summaryEn: string } {
	const rich = parseNaturalIntentRich(prompt, columns, diagnostics, policy, {
		seqStart,
		existingSteps,
	});
	return {
		steps: rich.steps,
		summaryVi: rich.summaryVi,
		summaryEn: rich.summaryEn,
	};
}
