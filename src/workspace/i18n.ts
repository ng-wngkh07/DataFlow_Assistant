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
		vi: "Chuỗi định danh có số 0 đứng đầu (giữ dạng văn bản)",
		en: "Leading-zero identifier preserved as text",
	},
	TXT02: {
		vi: "Phát hiện ký tự điều khiển hoặc Unicode bất thường",
		en: "Control characters or non-canonical Unicode detected",
	},
	TXT04: {
		vi: "Giá trị văn bản có định dạng chưa đồng nhất",
		en: "Inconsistent text casing or formatting",
	},
	TXT05: {
		vi: "Khoảng trắng thừa / ký tự điều khiển ẩn",
		en: "Extra whitespace or hidden control characters",
	},
	TXT07: {
		vi: "Giá trị trống hoặc thiếu dữ liệu bắt buộc",
		en: "Empty or missing values detected",
	},
	NUM01: {
		vi: "Số có dấu phân cách hàng nghìn hoặc đơn vị tiền tệ",
		en: "Numeric values with thousand separators or currency",
	},
	NUM04: {
		vi: "Giá trị ngoại lai đáng chú ý",
		en: "Notable numeric outlier detected",
	},
	NUM09: {
		vi: "Giá trị số ngoài phạm vi cho phép",
		en: "Numeric value outside expected bounds",
	},
	NUM10: {
		vi: "Chưa đủ mẫu số để ước lượng ngưỡng ngoại lai",
		en: "Insufficient numeric sample for outlier bounds",
	},
	DAT01: {
		vi: "Cột ngày có định dạng chưa thống nhất",
		en: "Inconsistent date formats across rows",
	},
	DAT02: {
		vi: "Ngày sai định dạng hoặc không tồn tại trên lịch",
		en: "Invalid calendar date or unparseable date format",
	},
	DAT03: {
		vi: "Ngày không hợp lệ trên lịch",
		en: "Calendar-invalid date value",
	},
	DAT04: {
		vi: "Cột ngày có trộn lẫn nhiều định dạng (DMY / MDY / ISO)",
		en: "Mixed date formats across rows",
	},
	DAT05: {
		vi: "Ngày nối tiếp Excel lệch hệ mốc",
		en: "Excel serial date system mismatch risk",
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
	};
	const entry = map[reason];
	if (entry) return entry[locale];
	return `[${fault.code}] ${reason.replace(/_/g, " ")}`;
}
