import type { PlanStep, PolicySnapshot } from "./plan.ts";
import type { ColumnDescriptor } from "./worker-protocol.ts";

export type RecipeDomainCategory =
	| "sales"
	| "crm"
	| "finance"
	| "marketing"
	| "inventory"
	| "ecommerce"
	| "compliance"
	| "generic";

export interface CuratedRecipeTemplate {
	id: string;
	category: RecipeDomainCategory;
	nameVi: string;
	nameEn: string;
	descVi: string;
	descEn: string;
	tags: string[];
	stepSummaryVi: string[];
	stepSummaryEn: string[];
	buildSteps: (
		columns: readonly ColumnDescriptor[],
		policy: PolicySnapshot,
		seqStart: number,
	) => PlanStep[];
}

function findCol(
	columns: readonly ColumnDescriptor[],
	predicate: (c: ColumnDescriptor) => boolean,
): ColumnDescriptor | undefined {
	return columns.find(predicate);
}

/**
 * Offline Curated Recipe Gallery (inspired by Zie619/n8n-workflows searchable template library,
 * strictly enforcing KNdataflow's 9 allowlist operations & 100% offline execution).
 */
export const CURATED_RECIPE_CATALOG: readonly CuratedRecipeTemplate[] = [
	{
		id: "tpl_sales_hygiene",
		category: "sales",
		nameVi: "Làm sạch & Tổng hợp Đơn hàng Bán hàng",
		nameEn: "Sales Order Hygiene & Rollup",
		descVi:
			"Cắt khoảng trắng mã/tên, xóa đơn trùng lặp, chuẩn hóa ngày bán, điền trung vị số thiếu và tổng hợp doanh thu theo khu vực.",
		descEn:
			"Trim text/IDs, deduplicate orders, normalize dates to ISO, impute missing metrics with median, and sum by region.",
		tags: [
			"sales",
			"orders",
			"dedup",
			"date",
			"aggregate",
			"bán hàng",
			"đơn hàng",
		],
		stepSummaryVi: [
			"Cắt khoảng trắng & chuẩn hóa NFC cột văn bản/mã",
			"Xóa dòng trùng lặp hoàn toàn (giữ dòng đầu)",
			"Chuẩn hóa cột ngày về ISO YYYY-MM-DD",
			"Điền ô số trống bằng Trung vị",
			"Tổng hợp tổng theo cột phân nhóm",
		],
		stepSummaryEn: [
			"Trim whitespace & NFC normalize text/ID column",
			"Remove exact duplicate rows (keep first)",
			"Normalize date column to ISO YYYY-MM-DD",
			"Fill missing numeric cells with Median",
			"Group & sum metric by category",
		],
		buildSteps(columns, policy, seqStart) {
			const steps: PlanStep[] = [];
			let seq = seqStart;
			const idOrText =
				findCol(
					columns,
					(c) => c.inferredRole === "id" || c.inferredType === "text",
				) ?? columns[0];
			const dateCol = findCol(
				columns,
				(c) => c.inferredRole === "date" || c.inferredType === "date",
			);
			const numCol = findCol(
				columns,
				(c) => c.inferredType === "integer" || c.inferredType === "decimal",
			);
			const catCol = findCol(
				columns,
				(c) =>
					c.inferredRole === "category" ||
					(c.inferredType === "text" && c.columnId !== idOrText?.columnId),
			);

			if (idOrText) {
				steps.push({
					id: `tpl_trim_${seq++}`,
					enabled: true,
					op: "trim_and_case",
					columnId: idOrText.columnId,
					nfc: true,
					trim: true,
					collapseSpaces: true,
					casing: "none",
					locale: policy.locale,
				});
			}
			steps.push({
				id: `tpl_dedup_${seq++}`,
				enabled: true,
				op: "deduplicate",
				mode: "whole_row",
				keep: "first_source",
				incompleteKey: "keep",
			});
			if (dateCol) {
				steps.push({
					id: `tpl_date_${seq++}`,
					enabled: true,
					op: "normalize_date",
					columnId: dateCol.columnId,
					inputFormat: policy.locale === "en-US" ? "MDY" : "DMY",
					onInvalid: "keep_and_flag",
				});
			}
			if (numCol) {
				steps.push({
					id: `tpl_fill_${seq++}`,
					enabled: true,
					op: "fill_missing",
					columnId: numCol.columnId,
					source: { kind: "statistic", stat: "median", scale: 2 },
				});
			}
			if (catCol && numCol) {
				steps.push({
					id: `tpl_agg_${seq++}`,
					enabled: true,
					op: "aggregate_group",
					groupColumnIds: [catCol.columnId],
					measureColumnId: numCol.columnId,
					aggregation: "sum",
					includeMissingGroup: true,
				});
			}
			return steps;
		},
	},
	{
		id: "tpl_crm_contacts",
		category: "crm",
		nameVi: "Chuẩn hóa Danh bạ Khách hàng (CRM)",
		nameEn: "CRM Customer Contact Standardization",
		descVi:
			"Viết hoa chữ cái đầu tên khách hàng, cắt khoảng trắng thừa, khử trùng theo mã/email và điền nhãn trống bằng 'Unknown'.",
		descEn:
			"Title-case customer names, trim whitespace, deduplicate by ID/contact, and fill empty text labels.",
		tags: [
			"crm",
			"customer",
			"email",
			"phone",
			"khách hàng",
			"danh bạ",
			"title",
		],
		stepSummaryVi: [
			"Cắt khoảng trắng & viết hoa chữ cái đầu cột tên",
			"Khử trùng lặp theo mã định danh / toàn dòng",
			"Điền ô văn bản trống bằng 'N/A'",
		],
		stepSummaryEn: [
			"Trim whitespace & Title Case name column",
			"Deduplicate by ID key or whole row",
			"Fill empty text fields with 'N/A'",
		],
		buildSteps(columns, policy, seqStart) {
			const steps: PlanStep[] = [];
			let seq = seqStart;
			const nameCol =
				findCol(columns, (c) =>
					/(name|ten|tên|customer|khach)/i.test(c.sourceLabel),
				) ?? findCol(columns, (c) => c.inferredType === "text");
			const keyCol = findCol(
				columns,
				(c) =>
					c.inferredRole === "id" ||
					/(email|phone|sdt|id|ma)/i.test(c.sourceLabel),
			);
			const catCol = findCol(columns, (c) => c.inferredRole === "category");

			if (nameCol) {
				steps.push({
					id: `tpl_name_${seq++}`,
					enabled: true,
					op: "trim_and_case",
					columnId: nameCol.columnId,
					nfc: true,
					trim: true,
					collapseSpaces: true,
					casing: "title",
					locale: policy.locale,
				});
			}
			steps.push({
				id: `tpl_crm_dedup_${seq++}`,
				enabled: true,
				op: "deduplicate",
				mode: keyCol ? "key" : "whole_row",
				...(keyCol ? { columnIds: [keyCol.columnId] } : {}),
				keep: "first_source",
				incompleteKey: "keep",
			});
			if (catCol) {
				steps.push({
					id: `tpl_crm_fill_${seq++}`,
					enabled: true,
					op: "fill_missing",
					columnId: catCol.columnId,
					source: { kind: "literal", value: { tag: "text", value: "N/A" } },
				});
			}
			return steps;
		},
	},
	{
		id: "tpl_finance_audit",
		category: "finance",
		nameVi: "Kiểm toán Tiền tệ & Công thức Tài chính",
		nameEn: "Finance Currency & Formula Reconciliation",
		descVi:
			"Tách số tiền tệ chuẩn xác, lọc bỏ giá trị âm bất thường (≥ 0) và đối chiếu công thức cột tổng.",
		descEn:
			"Parse currency values, guard non-negative metrics (≥ 0), and reconcile calculated totals.",
		tags: [
			"finance",
			"currency",
			"formula",
			"audit",
			"tài chính",
			"tiền tệ",
			"kế toán",
		],
		stepSummaryVi: [
			"Chuẩn hóa cột tiền tệ sang số thập phân",
			"Lọc giữ giá trị định lượng ≥ 0 (tách nhánh âm để soi)",
			"Đối chiếu công thức (nếu có ≥ 3 cột số)",
		],
		stepSummaryEn: [
			"Parse formatted currency column to decimal",
			"Filter metrics ≥ 0 (quarantine negative rows)",
			"Verify arithmetic formula across numeric columns",
		],
		buildSteps(columns, policy, seqStart) {
			const steps: PlanStep[] = [];
			let seq = seqStart;
			const currCol = findCol(
				columns,
				(c) =>
					c.inferredRole === "currency" ||
					/(price|amount|tien|gia|cost|total|revenue)/i.test(c.sourceLabel),
			);
			const numCols = columns.filter(
				(c) => c.inferredType === "integer" || c.inferredType === "decimal",
			);

			if (currCol && currCol.inferredType === "text") {
				steps.push({
					id: `tpl_curr_${seq++}`,
					enabled: true,
					op: "parse_currency",
					columnId: currCol.columnId,
					locale: policy.locale,
					currency: policy.locale === "vi-VN" ? "VND" : "USD",
					scale: policy.locale === "vi-VN" ? 0 : 2,
					rounding: "half_up",
					onInvalid: "keep_and_flag",
				});
			}
			const metric = numCols[0];
			if (metric) {
				steps.push({
					id: `tpl_nonneg_${seq++}`,
					enabled: true,
					op: "filter_rows",
					predicate: {
						kind: "compare",
						columnId: metric.columnId,
						op: "gte",
						value: { tag: "integer", value: "0" },
					},
					unknownPolicy: "keep",
				});
			}
			if (numCols.length >= 3 && numCols[0] && numCols[1] && numCols[2]) {
				steps.push({
					id: `tpl_fcheck_${seq++}`,
					enabled: true,
					op: "derive_formula_check",
					mode: "check",
					expression: {
						kind: "binary",
						op: "*",
						left: { kind: "column", columnId: numCols[0].columnId },
						right: { kind: "column", columnId: numCols[1].columnId },
					},
					targetColumnId: numCols[2].columnId,
					scale: 2,
					tolerance: 0.01,
				});
			}
			return steps;
		},
	},
	{
		id: "tpl_inventory_sku",
		category: "inventory",
		nameVi: "Tách mã SKU Kho & Kiểm soát Tồn kho",
		nameEn: "Inventory SKU Pattern Split & Stock Check",
		descVi:
			"Cắt khoảng trắng mã SKU (bảo toàn số 0 đầu), tách tiền tố nhóm hàng từ mã SKU và tổng hợp tồn kho theo nhóm.",
		descEn:
			"Trim SKU codes (preserving leading zeros), extract product prefix/segment, and aggregate stock levels.",
		tags: ["inventory", "sku", "stock", "kho", "tồn kho", "tách mã"],
		stepSummaryVi: [
			"Làm sạch khoảng trắng mã SKU (giữ nguyên text)",
			"Tách nhóm mã theo dấu gạch ngang '-'",
			"Tổng hợp số lượng theo nhóm mã mới tách",
		],
		stepSummaryEn: [
			"Trim SKU whitespace (preserving text IDs)",
			"Extract SKU prefix/segment by delimiter '-'",
			"Aggregate stock quantity by extracted group",
		],
		buildSteps(columns, policy, seqStart) {
			const steps: PlanStep[] = [];
			let seq = seqStart;
			const idCol =
				findCol(
					columns,
					(c) => c.inferredRole === "id" || c.hasLeadingZeroEvidence,
				) ?? columns[0];
			const qtyCol = findCol(
				columns,
				(c) => c.inferredType === "integer" || c.inferredType === "decimal",
			);
			const derivedId = `d_sku_grp_${seq}`;

			if (idCol) {
				steps.push({
					id: `tpl_sku_trim_${seq++}`,
					enabled: true,
					op: "trim_and_case",
					columnId: idCol.columnId,
					nfc: true,
					trim: true,
					collapseSpaces: false,
					casing: "none",
					locale: policy.locale,
				});
				steps.push({
					id: `tpl_sku_split_${seq++}`,
					enabled: true,
					op: "extract_code_pattern",
					sourceColumnId: idCol.columnId,
					targetColumnId: derivedId,
					targetLabel: `${idCol.displayLabel}_group`,
					strategy: { kind: "split", delimiter: "-", index: 0 },
				});
				steps.push({
					id: `tpl_sku_agg_${seq++}`,
					enabled: true,
					op: "aggregate_group",
					groupColumnIds: [derivedId],
					...(qtyCol ? { measureColumnId: qtyCol.columnId } : {}),
					aggregation: qtyCol ? "sum" : "count_rows",
					includeMissingGroup: true,
				});
			}
			return steps;
		},
	},
	{
		id: "tpl_marketing_rollup",
		category: "marketing",
		nameVi: "Tổng hợp Hiệu suất Kênh Marketing",
		nameEn: "Marketing Channel Performance Rollup",
		descVi:
			"Chuẩn hóa tên kênh viết hoa đồng nhất, xóa bản ghi trùng và tổng hợp tổng/trung bình chỉ số theo kênh.",
		descEn:
			"Standardize channel casing, deduplicate campaign rows, and summarize metrics per channel.",
		tags: ["marketing", "campaign", "channel", "kênh", "chiến dịch", "rollup"],
		stepSummaryVi: [
			"Chuẩn hóa cột kênh/danh mục sang chữ IN HOA",
			"Xóa dòng trùng lặp hoàn toàn",
			"Tổng hợp chỉ số theo từng kênh",
		],
		stepSummaryEn: [
			"Normalize channel/category column to UPPERCASE",
			"Remove exact duplicate rows",
			"Aggregate metrics per channel",
		],
		buildSteps(columns, policy, seqStart) {
			const steps: PlanStep[] = [];
			let seq = seqStart;
			const chCol =
				findCol(columns, (c) => c.inferredRole === "category") ??
				findCol(columns, (c) => c.inferredType === "text") ??
				columns[0];
			const metric = findCol(
				columns,
				(c) => c.inferredType === "integer" || c.inferredType === "decimal",
			);

			if (chCol) {
				steps.push({
					id: `tpl_mkt_upper_${seq++}`,
					enabled: true,
					op: "trim_and_case",
					columnId: chCol.columnId,
					nfc: true,
					trim: true,
					collapseSpaces: true,
					casing: "upper",
					locale: policy.locale,
				});
			}
			steps.push({
				id: `tpl_mkt_dedup_${seq++}`,
				enabled: true,
				op: "deduplicate",
				mode: "whole_row",
				keep: "first_source",
				incompleteKey: "keep",
			});
			if (chCol) {
				steps.push({
					id: `tpl_mkt_agg_${seq++}`,
					enabled: true,
					op: "aggregate_group",
					groupColumnIds: [chCol.columnId],
					...(metric ? { measureColumnId: metric.columnId } : {}),
					aggregation: metric ? "sum" : "count_rows",
					includeMissingGroup: true,
				});
			}
			return steps;
		},
	},
	{
		id: "tpl_generic_essentials",
		category: "generic",
		nameVi: "Dọn dẹp Cơ bản 3 Bước (Mọi loại bảng)",
		nameEn: "3-Step Universal Table Cleanse",
		descVi:
			"Gói tiêu chuẩn an toàn nhất: làm sạch khoảng trắng cột chữ, xóa trùng lặp toàn dòng và điền trung vị cho cột số đầu tiên.",
		descEn:
			"Safest starter pipeline: trim whitespace, remove exact duplicates, and fill missing numbers with median.",
		tags: ["generic", "starter", "quick", "clean", "cơ bản", "nhanh"],
		stepSummaryVi: [
			"Cắt khoảng trắng thừa cột văn bản đầu tiên",
			"Xóa dòng trùng lặp hoàn toàn",
			"Điền trung vị cho cột số có giá trị trống",
		],
		stepSummaryEn: [
			"Trim whitespace on primary text column",
			"Remove exact whole-row duplicates",
			"Fill missing numbers using Median",
		],
		buildSteps(columns, policy, seqStart) {
			const steps: PlanStep[] = [];
			let seq = seqStart;
			const textCol = findCol(columns, (c) => c.inferredType === "text");
			const numCol = findCol(
				columns,
				(c) => c.inferredType === "integer" || c.inferredType === "decimal",
			);
			if (textCol) {
				steps.push({
					id: `tpl_gen_trim_${seq++}`,
					enabled: true,
					op: "trim_and_case",
					columnId: textCol.columnId,
					nfc: true,
					trim: true,
					collapseSpaces: true,
					casing: "none",
					locale: policy.locale,
				});
			}
			steps.push({
				id: `tpl_gen_dedup_${seq++}`,
				enabled: true,
				op: "deduplicate",
				mode: "whole_row",
				keep: "first_source",
				incompleteKey: "keep",
			});
			if (numCol) {
				steps.push({
					id: `tpl_gen_fill_${seq++}`,
					enabled: true,
					op: "fill_missing",
					columnId: numCol.columnId,
					source: { kind: "statistic", stat: "median", scale: 2 },
				});
			}
			return steps;
		},
	},
	{
		id: "tpl_media_genres_revenue",
		category: "marketing",
		nameVi: "Tách Thể loại JSON & Phân tích Doanh thu Phim",
		nameEn: "Extract Dict-Array Genres & Revenue Prep",
		descVi:
			"Tách danh sách thể loại duy nhất trên mỗi phim từ mảng dict JSON/Python, giữ nguyên dòng phim gốc để không nhân bản doanh thu.",
		descEn:
			"Safely extract distinct per-film genres from JSON/Python dict arrays into a derived category column without duplicating film revenue rows.",
		tags: [
			"genres",
			"movies",
			"json",
			"dict",
			"the loai",
			"phim",
			"extract",
			"revenue",
		],
		stepSummaryVi: [
			"Tách trường name duy nhất mỗi phim thành cột phân loại mới",
			"Xóa dòng trùng lặp toàn bảng (giữ dòng đầu)",
			"Chuẩn hóa khoảng trắng tên/tiêu đề phim",
		],
		stepSummaryEn: [
			"Extract distinct 'name' tokens per film into a derived category column",
			"Remove exact duplicate rows (keep first)",
			"Trim whitespace on title/text columns",
		],
		buildSteps(columns, policy, seqStart) {
			const steps: PlanStep[] = [];
			let seq = seqStart;
			const genreCol =
				findCol(columns, (c) =>
					/genre|the_loai|tag|categor/i.test(c.displayLabel),
				) ??
				findCol(columns, (c) => c.inferredType === "text") ??
				columns[0];
			const titleCol = findCol(
				columns,
				(c) =>
					c.columnId !== genreCol?.columnId &&
					(c.inferredType === "text" || c.inferredRole === "text"),
			);

			if (genreCol) {
				steps.push({
					id: `tpl_genre_ext_${seq++}`,
					enabled: true,
					op: "extract_code_pattern",
					sourceColumnId: genreCol.columnId,
					targetColumnId: `d_genres_${seq}`,
					targetLabel: `${genreCol.displayLabel}_extracted`,
					strategy: {
						kind: "json_dict_array",
						key: "name",
						outputMode: "distinct_list",
						delimiter: ", ",
					},
				});
			}
			steps.push({
				id: `tpl_genre_dedup_${seq++}`,
				enabled: true,
				op: "deduplicate",
				mode: "whole_row",
				keep: "first_source",
				incompleteKey: "keep",
			});
			if (titleCol) {
				steps.push({
					id: `tpl_genre_trim_${seq++}`,
					enabled: true,
					op: "trim_and_case",
					columnId: titleCol.columnId,
					nfc: true,
					trim: true,
					collapseSpaces: true,
					casing: "none",
					locale: policy.locale,
				});
			}
			return steps;
		},
	},
	{
		id: "tpl_vn_ecommerce_reconcile",
		category: "ecommerce",
		nameVi: "Đối Soát Đơn Hàng TMĐT & Tiền Tệ VND",
		nameEn: "VN/SEA E-Commerce Order & Currency Reconciliation",
		descVi:
			"Gỡ khoảng trắng mã đơn (giữ số 0 đầu), khử trùng mã đơn giữ bản ghi đầy đủ nhất, chuẩn hóa ngày DMY→ISO và quy đổi tiền tệ VND.",
		descEn:
			"Trim order IDs (preserving leading zeros), deduplicate keeping most complete row, normalize DMY dates to ISO, and parse VND currency.",
		tags: [
			"ecommerce",
			"shopee",
			"tiktok",
			"reconcile",
			"vnd",
			"doi soat",
			"tmđt",
		],
		stepSummaryVi: [
			"Làm sạch khoảng trắng & NFC mã đơn hàng",
			"Khử trùng theo mã đơn (giữ dòng đầy đủ nhất)",
			"Chuẩn hóa ngày giao dịch về YYYY-MM-DD",
			"Chuẩn hóa cột tiền tệ VND (half_up)",
		],
		stepSummaryEn: [
			"Trim & NFC normalize order ID column",
			"Deduplicate by order ID keeping most complete row",
			"Normalize transaction date to ISO YYYY-MM-DD",
			"Parse VND currency column",
		],
		buildSteps(columns, policy, seqStart) {
			const steps: PlanStep[] = [];
			let seq = seqStart;
			const idCol =
				findCol(
					columns,
					(c) =>
						c.inferredRole === "id" ||
						/order|ma_don|tracking|sku/i.test(c.displayLabel),
				) ?? columns[0];
			const dateCol = findCol(
				columns,
				(c) => c.inferredRole === "date" || c.inferredType === "date",
			);
			const curCol = findCol(
				columns,
				(c) =>
					c.inferredRole === "currency" ||
					/amount|price|revenue|total|doanh_thu|tien/i.test(c.displayLabel),
			);
			if (idCol) {
				steps.push({
					id: `tpl_ecom_trim_${seq++}`,
					enabled: true,
					op: "trim_and_case",
					columnId: idCol.columnId,
					nfc: true,
					trim: true,
					collapseSpaces: false,
					casing: "none",
					locale: policy.locale,
				});
				steps.push({
					id: `tpl_ecom_dedup_${seq++}`,
					enabled: true,
					op: "deduplicate",
					mode: "key",
					columnIds: [idCol.columnId],
					keep: "most_complete",
					incompleteKey: "keep",
				});
			}
			if (dateCol) {
				steps.push({
					id: `tpl_ecom_date_${seq++}`,
					enabled: true,
					op: "normalize_date",
					columnId: dateCol.columnId,
					inputFormat: "DMY",
					onInvalid: "keep_and_flag",
				});
			}
			if (curCol) {
				steps.push({
					id: `tpl_ecom_cur_${seq++}`,
					enabled: true,
					op: "parse_currency",
					columnId: curCol.columnId,
					locale: "vi-VN",
					currency: "VND",
					scale: 0,
					rounding: "half_up",
					onInvalid: "keep_and_flag",
				});
			}
			return steps;
		},
	},
	{
		id: "tpl_hipaa_gdpr_pii_compliance",
		category: "compliance",
		nameVi: "Ẩn Danh & Tuân Thủ PII (HIPAA / GDPR Zero-Egress)",
		nameEn: "HIPAA / GDPR Zero-Egress PII Masking",
		descVi:
			"Chuẩn hóa văn bản, xóa bản ghi trùng và ẩn danh tự động cột Email/SĐT/CCCD/Tên bằng mask_pii & SHA-256 cục bộ.",
		descEn:
			"Normalize text, deduplicate rows, and deterministically mask Email/Phone/ID/Name PII columns locally.",
		tags: ["pii", "hipaa", "gdpr", "privacy", "mask", "an danh", "compliance"],
		stepSummaryVi: [
			"Xóa dòng trùng lặp hoàn toàn",
			"Ẩn danh một phần cột SĐT / Email / Định danh",
			"Băm SHA-256 hoặc che tên khách hàng",
		],
		stepSummaryEn: [
			"Remove exact duplicate rows",
			"Partial-mask phone / email / ID columns",
			"Deterministic mask / SHA-256 on PII fields",
		],
		buildSteps(columns, _policy, seqStart) {
			const steps: PlanStep[] = [];
			let seq = seqStart;
			steps.push({
				id: `tpl_pii_dedup_${seq++}`,
				enabled: true,
				op: "deduplicate",
				mode: "whole_row",
				keep: "first_source",
				incompleteKey: "keep",
			});
			const piiCols = columns.filter((c) =>
				/(email|mail|phone|sdt|tel|cccd|cmnd|ssn|passport|customer|name|ho_ten|address|dia_chi)/i.test(
					c.displayLabel,
				),
			);
			const targets =
				piiCols.length > 0 ? piiCols.slice(0, 4) : columns.slice(0, 1);
			for (const col of targets) {
				const useHash = /(cccd|cmnd|ssn|passport)/i.test(col.displayLabel);
				steps.push({
					id: `tpl_pii_mask_${seq++}`,
					enabled: true,
					op: "mask_pii",
					columnId: col.columnId,
					strategy: useHash ? "hash_sha256" : "partial_mask",
					preserveLast: 4,
					salt: "kndataflow-pii-v1",
				});
			}
			return steps;
		},
	},
	{
		id: "tpl_finance_crm_audit",
		category: "finance",
		nameVi: "Kiểm Toán Tài Chính & Chuẩn Hóa Danh Mục CRM",
		nameEn: "Financial & CRM Category Audit Pack",
		descVi:
			"Gom biến thể danh mục bị lệch chính tả (key_collision), khử trùng mờ giữ bản ghi đầy đủ nhất và làm tròn số liệu.",
		descEn:
			"Cluster misspelled category labels, fuzzy-deduplicate keeping most complete records, and clean metrics.",
		tags: ["finance", "crm", "audit", "fuzzy", "standardize", "kiem toan"],
		stepSummaryVi: [
			"Gom cụm biến thể cột danh mục",
			"Khử trùng mờ giữ dòng đầy đủ thông tin nhất",
			"Điền trung vị cho cột số còn thiếu",
		],
		stepSummaryEn: [
			"Cluster & standardize category spelling variants",
			"Fuzzy deduplicate keeping most complete rows",
			"Impute missing numeric metrics with median",
		],
		buildSteps(columns, _policy, seqStart) {
			const steps: PlanStep[] = [];
			let seq = seqStart;
			const catCol = findCol(columns, (c) => c.inferredRole === "category");
			const idCol = findCol(columns, (c) => c.inferredRole === "id");
			const numCol = findCol(
				columns,
				(c) => c.inferredType === "integer" || c.inferredType === "decimal",
			);
			if (catCol) {
				steps.push({
					id: `tpl_fin_cat_${seq++}`,
					enabled: true,
					op: "standardize_categories",
					columnId: catCol.columnId,
					mode: "key_collision",
					canonicalChoice: "most_frequent",
				});
			}
			if (idCol) {
				steps.push({
					id: `tpl_fin_dedup_${seq++}`,
					enabled: true,
					op: "deduplicate",
					mode: "key",
					columnIds: [idCol.columnId],
					fuzzy: true,
					keep: "most_complete",
					incompleteKey: "keep",
				});
			}
			if (numCol) {
				steps.push({
					id: `tpl_fin_fill_${seq++}`,
					enabled: true,
					op: "fill_missing",
					columnId: numCol.columnId,
					source: { kind: "statistic", stat: "median", scale: 2 },
				});
			}
			return steps;
		},
	},
];

export function filterCuratedRecipes(
	query: string,
	category: RecipeDomainCategory | "all",
	preferredContext?: RecipeDomainCategory,
): CuratedRecipeTemplate[] {
	const q = query.trim().toLowerCase();
	const filtered = CURATED_RECIPE_CATALOG.filter((tpl) => {
		if (category !== "all" && tpl.category !== category) return false;
		if (!q) return true;
		return (
			tpl.nameVi.toLowerCase().includes(q) ||
			tpl.nameEn.toLowerCase().includes(q) ||
			tpl.descVi.toLowerCase().includes(q) ||
			tpl.descEn.toLowerCase().includes(q) ||
			tpl.tags.some((tag) => tag.toLowerCase().includes(q))
		);
	});
	if (!preferredContext) return filtered;
	return [...filtered].sort((a, b) => {
		const aMatch = a.category === preferredContext ? 0 : 1;
		const bMatch = b.category === preferredContext ? 0 : 1;
		return aMatch - bMatch;
	});
}
