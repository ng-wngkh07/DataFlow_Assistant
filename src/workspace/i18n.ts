import type { DiagnosticRecord, Fault } from "../domain/index.ts";

export type Locale = "vi" | "en";
export type ThemeMode = "daylight" | "exorcist";

export function tr(locale: Locale, vi: string, en: string): string {
	return locale === "vi" ? vi : en;
}

const DIAGNOSTIC_TITLES: Record<string, { vi: string; en: string }> = {
	IMP04: {
		vi: "Tệp JSON vượt ngưỡng độ sâu cho phép",
		en: "JSON exceeds maximum nesting depth",
	},
	IMP06: {
		vi: "Tài liệu vượt giới hạn bảo vệ",
		en: "Document exceeded safety limit",
	},
	IMP07: {
		vi: "Bảng tính trống hoặc nhiều sheet cần chọn",
		en: "Workbook empty or requires sheet selection",
	},
	IMP11: {
		vi: "Phát hiện khóa trùng lặp hoặc JSON không hợp lệ",
		en: "Duplicate object keys or malformed JSON",
	},
	TXT01: {
		vi: "Khoảng trắng thừa đầu/cuối hoặc nhiều dấu cách liên tiếp",
		en: "Leading/trailing whitespace or repeated spaces",
	},
	TXT02: {
		vi: "Chuỗi Unicode chưa chuẩn hóa NFC",
		en: "Non-canonical Unicode string (needs NFC)",
	},
	TXT04: {
		vi: "Ký tự điều khiển hoặc ký tự ẩn bất thường",
		en: "Invisible or control characters detected",
	},
	TXT05: {
		vi: "Chuỗi định danh có số 0 đứng đầu (giữ dạng văn bản)",
		en: "Leading-zero identifier preserved as text",
	},
	TXT07: {
		vi: "Bản ghi trùng lặp toàn bộ dòng",
		en: "Whole-row duplicate records detected",
	},
	TXT08: {
		vi: "Trùng lặp khóa định danh (cùng ID nhiều dòng)",
		en: "Duplicate key identifier values across rows",
	},
	NUM01: {
		vi: "Số có dấu phân cách hàng nghìn hoặc đơn vị tiền tệ",
		en: "Numeric values with thousand separators or currency",
	},
	NUM02: {
		vi: "Chuỗi tiền tệ hoặc số sai định dạng",
		en: "Malformed currency or numeric string",
	},
	NUM04: {
		vi: "Giá trị ngoại lai đáng chú ý",
		en: "Notable numeric outlier detected",
	},
	NUM09: {
		vi: "Giá trị số ngoại lai thống kê (Tukey fences)",
		en: "Statistical numeric outlier (Tukey fences)",
	},
	NUM10: {
		vi: "Chưa đủ mẫu số để ước lượng ngưỡng ngoại lai",
		en: "Insufficient numeric sample for outlier bounds",
	},
	DAT01: {
		vi: "Chuỗi ngày sai định dạng hoặc không nhận diện được",
		en: "Unparseable or invalid date format",
	},
	DAT02: {
		vi: "Ngày không hợp lệ trên lịch",
		en: "Invalid calendar date (e.g. Feb 30 or month 13)",
	},
	DAT03: {
		vi: "Cột ngày mơ hồ giữa DD/MM và MM/DD",
		en: "Ambiguous DMY/MDY date values",
	},
	DAT04: {
		vi: "Cột ngày trộn lẫn định dạng DMY và MDY",
		en: "Mixed DMY and MDY date formats across rows",
	},
	DAT05: {
		vi: "Ngày nối tiếp Excel lệch hệ mốc",
		en: "Excel serial date system mismatch risk",
	},
	SCH03: {
		vi: "Cột có giá trị trống hoặc thiếu dữ liệu",
		en: "Column contains empty or missing values",
	},
	SCH04: {
		vi: "Số lượng cột không đồng nhất giữa các dòng",
		en: "Inconsistent column count across rows",
	},
	SCH05: {
		vi: "Chuỗi biểu thị thiếu dữ liệu (N/A, null, -)",
		en: "String sentinel for missing data (N/A, null, -)",
	},
	SCH06: {
		vi: "Cột có kiểu dữ liệu pha trộn",
		en: "Mixed data types within column",
	},
	DOM02: {
		vi: "Phát hiện chuỗi kích hoạt công thức (=CMD / DDE)",
		en: "Dangerous formula or CSV injection trigger",
	},
	DOM04: {
		vi: "Phát hiện thông tin định danh nhạy cảm (PII)",
		en: "Sensitive PII data detected",
	},
	KEY01: {
		vi: "Khóa định danh bị trùng lặp",
		en: "Duplicate row identifiers detected",
	},
	SEC01: {
		vi: "Phát hiện chuỗi kích hoạt công thức nguy hiểm (=CMD / DDE)",
		en: "Dangerous formula injection payload detected",
	},
	FX03: {
		vi: "Công thức Excel chưa đồng bộ giá trị đệm",
		en: "Stale Excel formula cached value",
	},
};

export function formatDiagnosticTitle(
	diag: Pick<DiagnosticRecord, "family" | "reason">,
	locale: Locale,
): string {
	if (diag.family === "DOM02") {
		if (diag.reason === "prompt_injection_detected") {
			return locale === "vi"
				? "Phát hiện chuỗi Prompt Injection / điều khiển AI"
				: "Prompt injection / instruction hijack detected";
		}
		if (diag.reason === "formula_injection_detected") {
			return locale === "vi"
				? "Phát hiện chuỗi kích hoạt công thức (=CMD / DDE)"
				: "Dangerous formula / CSV injection trigger";
		}
		if (diag.reason === "negative_quantity_or_price") {
			return locale === "vi"
				? "Số lượng hoặc đơn giá có giá trị âm bất thường"
				: "Negative quantity or price detected";
		}
	}
	const mapped = DIAGNOSTIC_TITLES[diag.family];
	if (mapped) return mapped[locale];
	return `${diag.family}: ${diag.reason.replace(/_/g, " ")}`;
}

export function formatFaultMessage(fault: Fault, locale: Locale): string {
	const reason = fault.reason;
	const map: Record<string, { vi: string; en: string }> = {
		stale_generation: {
			vi: "Phiên dữ liệu đã thay đổi, yêu cầu cũ đã được hủy an toàn.",
			en: "Dataset session superseded; stale request safely discarded.",
		},
		stale_draft: {
			vi: "Quy trình vừa cập nhật, hãy xem trước lại trước khi duyệt.",
			en: "Draft changed; run preview again before approving.",
		},
		approval_expired: {
			vi: "Lệnh phê duyệt 15 phút đã hết hạn; cần kiểm tra bản xem trước mới.",
			en: "15-minute approval grant expired; please preview and approve again.",
		},
		unverified_or_missing_run: {
			vi: "Chưa có lần chạy đã kiểm chứng hoặc kết quả đã hết hiệu lực.",
			en: "No verified run available for export.",
		},
		export_row_count_mismatch: {
			vi: "Số dòng xuất ra không khớp với bảng đã kiểm chứng.",
			en: "Exported row count mismatched verified output.",
		},
		ai_consent_required: {
			vi: "Cần xác nhận đồng ý gửi payload ẩn danh trước khi gọi AI Gateway.",
			en: "Explicit consent is required before sending anonymized schema payload.",
		},
		empty_result_confirmation_required: {
			vi: "Quy trình lọc bỏ toàn bộ dòng. Xác nhận nếu bạn vẫn muốn chạy.",
			en: "Pipeline leaves 0 output rows. Confirm empty output to proceed.",
		},
		xml_xxe_blocked: {
			vi: "Tệp chứa khai báo XML DTD / thực thể ngoài (XXE) nguy hiểm nên đã bị chặn.",
			en: "Unsafe XML DTD / External Entity (XXE) declaration detected and blocked.",
		},
		legacy_xls_or_encrypted_ole_unsupported: {
			vi: "Tệp OLE2 / .xls mã hóa cũ chưa được hỗ trợ trực tiếp; hãy lưu dưới dạng .xlsx hoặc .csv.",
			en: "Legacy OLE2 / encrypted .xls binary is unsupported; export as .xlsx or .csv.",
		},
		recipe_prompt_injection_blocked: {
			vi: "Tệp công thức .kndf.json chứa chuỗi lệnh prompt injection nguy hiểm nên đã bị chặn.",
			en: "Unsafe prompt-injection pattern detected inside .kndf.json recipe file; import blocked.",
		},
	};
	const entry = map[reason];
	if (entry) return entry[locale];
	if (fault.code === "RESOURCE_LIMIT") {
		const args = fault.safeArgs ?? {};
		const actualMiB =
			typeof args.actualMiB === "number"
				? args.actualMiB
				: typeof args.bytes === "number"
					? Math.round(args.bytes / (1024 * 1024))
					: null;
		const limitMiB =
			typeof args.limitMiB === "number"
				? args.limitMiB
				: typeof args.limit === "number"
					? Math.round(args.limit / (1024 * 1024))
					: null;
		if (actualMiB !== null && limitMiB !== null) {
			return locale === "vi"
				? `Vượt giới hạn tài nguyên (${actualMiB} MiB > tối đa ${limitMiB} MiB): ${reason.replace(/_/g, " ")}.`
				: `Resource limit exceeded (${actualMiB} MiB > max ${limitMiB} MiB): ${reason.replace(/_/g, " ")}.`;
		}
	}
	return `[${fault.code}] ${reason.replace(/_/g, " ")}`;
}
