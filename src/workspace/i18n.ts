import type { DiagnosticRecord, Fault } from "../domain/index.ts";

export type Locale = "vi" | "en";
export type ThemeMode = "daylight" | "exorcist";

export const I18N_MESSAGES = {
	vi: {
		appTitle: "KNdataflow",
		appSubtitle: "Trợ lý Làm sạch, Kiểm chứng & Phân tích Dữ liệu Cục bộ",
		offlineBadge: "100% Tại máy · 0 dữ liệu thô qua mạng",
		themeDaylight: "Daylight Office",
		themeExorcist: "Data Exorcist",
		stageImport: "1. Nạp & Khám",
		stagePlan: "2. Lập kế hoạch",
		stageVerify: "3. Đối chiếu & Biểu đồ",
		stageExport: "4. Tải kết quả",
		dropTitle: "Kéo thả file CSV, XLSX hoặc JSON vào đây",
		dropSub:
			"CSV ≤ 200 MiB (DuckDB Streaming) · JSON ≤ 100 MiB · XLSX ≤ 25 MiB nén (chặn Zip-Bomb)",
		chooseFileBtn: "Chọn file từ máy",
		loadSampleBtn: "Dùng dữ liệu mẫu (F04)",
		loadSampleLargeBtn: "Thử mẫu lớn F06 (1.250 dòng)",
		resetBtn: "Đặt lại phiên",
		cancelBtn: "Hủy job đang chạy",
		healthTitle: "Điểm sức khỏe dữ liệu (Tham khảo)",
		healthHint:
			"Bấm vào tiêu chí hoặc lỗi bên dưới để lọc xem đúng các dòng vi phạm.",
		completeness: "Đầy đủ (30%)",
		uniqueness: "Duy nhất (25%)",
		validity: "Hợp lệ (30%)",
		consistency: "Nhất quán (15%)",
		unavailable: "Chưa áp dụng",
		previewBtn: "1. Xem trước tác động",
		approveBtn: "2. Phê duyệt kế hoạch",
		runVerifyBtn: "3. Thực thi & Kiểm chứng",
		exportCsvBtn: "Xuất CSV (100% dòng sạch)",
		exportXlsxBtn: "Xuất XLSX (Values-only · Giữ số 0 đầu)",
		exportHtmlBtn: "Xuất Báo cáo HTML Offline",
		approvedBadge: "Đã duyệt (1 lần · TTL 15p)",
		staleBadge: "Cần xem trước & duyệt lại",
		verifiedBadge: "Đã kiểm chứng độc lập",
		aiAssistBtn: "Hỏi AI (Cần duyệt payload)",
		recipesTitle: "Quy trình mẫu (Recipes)",
		saveRecipeBtn: "Lưu Recipe",
		outlierTitle: "Tư vấn ngưỡng ngoại lệ (0 token)",
		dashboardTitle: "Dashboard Phân tích (6 họ biểu đồ)",
		noDataset: "Hãy nạp một bảng CSV, XLSX hoặc JSON ở Chặng 1 để bắt đầu.",
		emptyConfirmLabel: "Xác nhận cho phép kết quả 0 dòng",
		consentTitle: "Kiểm tra chính xác nội dung gửi tới AI Gateway",
		consentApprove: "Đồng ý gửi (1 lượt)",
		consentCancel: "Hủy (0 request)",
		nlPlaceholder:
			"Nhập yêu cầu tiếng Việt/Anh (VD: xóa trùng theo mã, điền trung vị, chuẩn hóa ngày DMY)...",
		nlSubmitBtn: "Sinh bước cục bộ",
	},
	en: {
		appTitle: "KNdataflow",
		appSubtitle:
			"Local-First Data Cleaning, Verification & Analytics Workspace",
		offlineBadge: "100% On-Device · 0 Raw Data Sent",
		themeDaylight: "Daylight Office",
		themeExorcist: "Data Exorcist",
		stageImport: "1. Import & Profile",
		stagePlan: "2. Plan & Preview",
		stageVerify: "3. Verify & Charts",
		stageExport: "4. Export",
		dropTitle: "Drag & drop CSV, XLSX, or JSON file here",
		dropSub:
			"CSV ≤ 200 MiB (DuckDB Streaming) · JSON ≤ 100 MiB · XLSX ≤ 25 MiB compressed (Zip-Bomb guarded)",
		chooseFileBtn: "Choose Local File",
		loadSampleBtn: "Load Sample (F04)",
		loadSampleLargeBtn: "Load Large Sample F06 (1,250 rows)",
		resetBtn: "Reset Session",
		cancelBtn: "Cancel Active Job",
		healthTitle: "Data Health Score (Reference)",
		healthHint:
			"Click any health metric or diagnostic below to filter offending rows.",
		completeness: "Completeness (30%)",
		uniqueness: "Uniqueness (25%)",
		validity: "Validity (30%)",
		consistency: "Consistency (15%)",
		unavailable: "Unavailable",
		previewBtn: "1. Preview Impact",
		approveBtn: "2. Approve Plan",
		runVerifyBtn: "3. Run & Verify",
		exportCsvBtn: "Export CSV (100% Verified Rows)",
		exportXlsxBtn: "Export XLSX (Values-only · Keep Leading Zeros)",
		exportHtmlBtn: "Export Standalone Offline HTML Report",
		approvedBadge: "Approved (One-time · 15m TTL)",
		staleBadge: "Preview & approval required",
		verifiedBadge: "Independently Verified",
		aiAssistBtn: "AI Assist (Consent Required)",
		recipesTitle: "Saved Recipes",
		saveRecipeBtn: "Save Recipe",
		outlierTitle: "Local Outlier Advisor (0 tokens)",
		dashboardTitle: "Analytics Dashboard (6 Chart Families)",
		noDataset: "Import a CSV, XLSX, or JSON table in Stage 1 to get started.",
		emptyConfirmLabel: "Confirm allowing 0-row output",
		consentTitle: "Review Exact AI Gateway Payload Before Dispatch",
		consentApprove: "Send to AI (1 request)",
		consentCancel: "Cancel (0 requests)",
		nlPlaceholder:
			"Type goal in VI/EN (e.g. remove duplicates by ID, fill median, normalize DMY)...",
		nlSubmitBtn: "Generate Local Steps",
	},
} as const;

export type MessageKey = keyof typeof I18N_MESSAGES.vi;

export function t(locale: Locale, key: MessageKey): string {
	return I18N_MESSAGES[locale][key];
}

/**
 * Formats lifecycle Fault with exact numeric limits, units, phase, and recovery guidance
 * per docs/product/diagnostic-catalog.md.
 */
export function formatFaultMessage(fault: Fault, locale: Locale): string {
	const args = fault.safeArgs;
	if (fault.code === "RESOURCE_LIMIT") {
		if (args.bytes !== undefined && args.limit !== undefined) {
			const actualMb = (Number(args.bytes) / (1024 * 1024)).toFixed(2);
			const limitMb = (Number(args.limit) / (1024 * 1024)).toFixed(0);
			return locale === "vi"
				? `[RESOURCE_LIMIT] Vượt ngân sách dung lượng ở pha ${fault.phase}: ${actualMb} MiB / giới hạn ${limitMb} MiB (${fault.reason}). Hãy tách nhỏ file hoặc thu hẹp phạm vi.`
				: `[RESOURCE_LIMIT] Resource byte limit exceeded in ${fault.phase}: ${actualMb} MiB / limit ${limitMb} MiB (${fault.reason}). Split the file or reduce scope.`;
		}
		if (args.cells !== undefined) {
			return locale === "vi"
				? `[RESOURCE_LIMIT] Vượt giới hạn số ô logic ở pha ${fault.phase}: ${Number(args.cells).toLocaleString()} ô (hàng: ${args.rows ?? "?"}, cột: ${args.columns ?? "?"}).`
				: `[RESOURCE_LIMIT] Logical cell limit exceeded in ${fault.phase}: ${Number(args.cells).toLocaleString()} cells.`;
		}
	}
	if (fault.code === "EMPTY_TABLE") {
		return locale === "vi"
			? `[EMPTY_TABLE] Bảng rỗng hoặc chỉ có dòng tiêu đề (${fault.reason}). Hãy chọn file/sheet có dữ liệu.`
			: `[EMPTY_TABLE] Empty file or header-only table (${fault.reason}). Please choose a populated file or sheet.`;
	}
	if (fault.code === "INPUT_UNSUPPORTED" && fault.family === "IMP01") {
		return locale === "vi"
			? "Định dạng tệp không được hỗ trợ (IMP01). Hãy chọn tệp CSV UTF-8, XLSX hoặc JSON."
			: "Unsupported file format (IMP01). Choose a UTF-8 CSV, XLSX, or JSON file.";
	}
	if (fault.code === "INPUT_MALFORMED") {
		const loc = fault.locator
			? fault.locator.kind === "csv"
				? ` [dòng ${fault.locator.startLine}, bản ghi ${fault.locator.record}]`
				: fault.locator.kind === "json"
					? ` [${fault.locator.pointer}]`
					: ` [${fault.locator.sheetId}!${fault.locator.address}]`
			: "";
		return locale === "vi"
			? `File lỗi cấu trúc (${fault.family ?? fault.code}): ${fault.reason}${loc}.`
			: `Malformed input (${fault.family ?? fault.code}): ${fault.reason}${loc}.`;
	}
	if (fault.code === "AMBIGUOUS_LAYOUT") {
		return locale === "vi"
			? `Cần bạn chọn cách đọc bảng (${fault.reason}) ở khung cấu hình bên dưới.`
			: `Layout choice required (${fault.reason}) — please select options below.`;
	}
	if (fault.code === "INVALID_PLAN") {
		if (fault.reason === "max_plan_steps_exceeded") {
			return locale === "vi"
				? `Kế hoạch vượt giới hạn ${args.limit} bước. Hãy xóa bước thừa rồi xem trước lại.`
				: `The plan exceeds the ${args.limit}-step limit. Remove excess steps and preview again.`;
		}
		return locale === "vi"
			? `Kế hoạch không hợp lệ tại bước ${fault.stepId ?? "?"}: ${fault.reason}.`
			: `Invalid plan at step ${fault.stepId ?? "?"}: ${fault.reason}.`;
	}
	if (fault.code === "STALE_APPROVAL") {
		return locale === "vi"
			? `Phê duyệt cũ đã hết hiệu lực (${fault.reason}). Hãy bấm Xem trước và Phê duyệt lại.`
			: `Approval grant is stale (${fault.reason}). Please preview and approve again.`;
	}
	if (fault.code === "VERIFY_FAILED") {
		return locale === "vi"
			? `Kiểm chứng độc lập phát hiện sai lệch (${fault.reason}) — đã chặn xuất file để bảo vệ dữ liệu.`
			: `Independent verification failed (${fault.reason}) — export blocked.`;
	}
	return `[${fault.code}] ${fault.reason}`;
}

/**
 * Formats diagnostic records into plain, actionable VI/EN descriptions for non-technical users.
 */
export function formatDiagnosticTitle(
	diag: DiagnosticRecord,
	locale: Locale,
): string {
	const col = diag.columnId ? ` (${diag.columnId})` : "";
	const map: Record<string, [string, string]> = {
		SCH07: [
			"Cột thiếu dữ liệu số để tính giá trị điền",
			"No numeric values available to calculate the fill value",
		],
		SCH08: ["Bước lọc loại toàn bộ dòng", "The filter removes every row"],
		TXT03: [
			"Giá trị sai quy tắc viết hoa đã chọn",
			"Value differs from the selected casing",
		],
		TXT05: ["Mã định danh có số 0 ở đầu", "Identifier has leading zeros"],
		TXT06: ["Dòng thiếu thành phần khóa", "Row has an incomplete key"],
		TXT08: ["Dòng trùng khóa đã chọn", "Row duplicates the selected key"],
		TXT09: [
			"Các giá trị khác nhau trùng nhau sau chuẩn hóa",
			"Distinct source values collide after normalization",
		],
		TXT10: [
			"Không tách được mã theo mẫu đã chọn",
			"Value does not match the selected extraction pattern",
		],
		DAT01: [
			"Giá trị không khớp định dạng ngày đã chọn",
			"Value does not match the selected date format",
		],
		DAT06: [
			"Số serial không biểu diễn ngày hợp lệ trong hệ ngày đã chọn",
			"Serial does not represent a valid date in the selected date system",
		],
		NUM02: [
			"Không đọc được số tiền theo định dạng đã chọn",
			"Amount cannot be parsed with the selected locale",
		],
		NUM05: [
			"Nhóm có tiền tệ khác nhau hoặc thiếu tiền tệ",
			"Group contains mixed or missing currencies",
		],
		NUM06: [
			"Nhóm có đơn vị khác nhau hoặc thiếu đơn vị",
			"Group contains mixed or missing units",
		],
		NUM08: ["Mẫu số bằng 0", "Denominator is zero"],
		DOM08: [
			"Tỷ lệ quan sát lệch công thức đã chọn",
			"Observed ratio differs from the selected formula",
		],
		DOM10: [
			"Tổng tài chính lệch công thức đã chọn",
			"Financial total differs from the selected formula",
		],
		DOM12: [
			"Tồn kho lệch phương trình đã chọn",
			"Stock balance differs from the selected formula",
		],
		SCH01: [
			`Tiêu đề cột trống hoặc trùng nhãn${col}`,
			`Empty or duplicate column header${col}`,
		],
		SCH03: [
			`Có ${diag.count} ô thiếu/trống${col}`,
			`${diag.count} missing or blank cells${col}`,
		],
		SCH04: [
			`Có ${diag.count} ô chứa ký hiệu nghi rỗng (N/A, null, -)${col}`,
			`${diag.count} candidate missing tokens (N/A, null, -)${col}`,
		],
		SCH06: [
			`Có ${diag.count} ô sai kiểu đã xác nhận${col}`,
			`${diag.count} cells differ from the confirmed type${col}`,
		],
		SCH05: [
			`Cột bắt buộc thiếu ${diag.count} giá trị${col}`,
			`Required column missing ${diag.count} values${col}`,
		],
		TXT01: [
			`Có ${diag.count} ô thừa khoảng trắng đầu/cuối hoặc lặp${col}`,
			`${diag.count} cells with extra whitespace${col}`,
		],
		TXT02: [
			`Có ${diag.count} ô khác chuẩn Unicode NFC${col}`,
			`${diag.count} non-NFC Unicode strings${col}`,
		],
		TXT04: [
			`Có ${diag.count} ô chứa ký tự điều khiển/vô hình${col}`,
			`${diag.count} cells with invisible/control chars${col}`,
		],
		TXT07: [
			`Phát hiện ${diag.count} dòng trùng lặp hoàn toàn`,
			`${diag.count} exact duplicate rows detected`,
		],
		DAT02: [
			`Có ${diag.count} ngày không tồn tại trên lịch${col}`,
			`${diag.count} invalid calendar dates${col}`,
		],
		DAT03: [
			`Cột ngày mơ hồ giữa DMY và MDY${col} — cần xác nhận`,
			`Ambiguous DMY/MDY dates${col} — confirmation needed`,
		],
		DAT04: [
			`Cột trộn lẫn cả 2 quy ước DMY và MDY${col}`,
			`Mixed DMY and MDY date conventions${col}`,
		],
		NUM09: [
			`Phát hiện ${diag.count} điểm ngoại lệ (Tukey IQR)${col}`,
			`${diag.count} Tukey IQR outliers detected${col}`,
		],
		NUM10: [
			`Chưa đủ bằng chứng thống kê cho Tukey IQR${col}`,
			`Insufficient evidence for Tukey IQR${col}`,
		],
		IMP10: [
			`Sheet chứa vùng ô gộp — giữ giá trị ở ô góc neo`,
			`Merged cells detected — anchor cell preserved`,
		],
		FX01: [
			`Công thức Excel thiếu giá trị cache`,
			`Excel formula missing cached value`,
		],
		FX02: [
			`Ô công thức chứa lỗi Excel (#REF!, #VALUE!, #DIV/0!)`,
			`Formula cell holds Excel error value`,
		],
		FX03: [`Công thức lỗi cú pháp`, `Invalid formula syntax`],
		FX04: [
			`Công thức dùng hàm/tham chiếu ngoài phạm vi v1`,
			`Unsupported formula function or external ref`,
		],
		FX05: [
			`Phát hiện vòng lặp công thức (Circular Reference)`,
			`Circular formula reference detected`,
		],
		FX06: [
			`Lỗi tính toán công thức (chia 0 / sai toán hạng)`,
			`Formula evaluation error (div/0 or bad operand)`,
		],
		FX07: [
			`Giá trị cache Excel lệch kết quả tính lại`,
			`Excel cached value mismatches recomputed result`,
		],
		FX08: [
			`Công thức cũ (stale) sau khi dữ liệu phụ thuộc đổi`,
			`Formula cache stale after dependent edit`,
		],
		DOM03: [
			`Thành tiền lệch công thức bán hàng đã xác nhận`,
			`Sales total differs from the confirmed formula`,
		],
		DOM02: [
			`Có ${diag.count} giá trị số lượng/đơn giá âm${col}`,
			`${diag.count} negative quantity/price values${col}`,
		],
		DOM04: [
			`Có ${diag.count} ô Email/SĐT sai định dạng chuẩn${col}`,
			`${diag.count} malformed email/phone values${col}`,
		],
	};
	const pair: [string, string] | undefined =
		diag.reason === "derived_formula_mismatch"
			? [
					"Giá trị quan sát lệch kết quả công thức",
					"Observed value differs from formula result",
				]
			: map[diag.family];
	if (pair) return locale === "vi" ? pair[0] : pair[1];
	return `${diag.family}: ${diag.reason}${col} (${diag.count})`;
}
