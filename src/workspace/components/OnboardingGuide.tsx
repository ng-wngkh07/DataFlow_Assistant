import {
	AlertTriangle,
	ArrowLeft,
	ArrowRight,
	CheckCircle2,
	Download,
	Play,
	ScanSearch,
	ShieldCheck,
	Sparkles,
	Table2,
	UploadCloud,
	Wand2,
	X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { WorkspaceController } from "../controller/useDataFlowWorkspace.ts";
import { tr } from "../i18n.ts";

export interface OnboardingGuideProps {
	ws: WorkspaceController;
}

interface GuideStep {
	id: string;
	tabVi: string;
	tabEn: string;
	badgeVi: string;
	badgeEn: string;
	titleVi: string;
	titleEn: string;
	summaryVi: string;
	summaryEn: string;
	bulletsVi: string[];
	bulletsEn: string[];
	accent: "accent" | "warn" | "mint" | "success";
}

const GUIDE_STEPS: readonly GuideStep[] = [
	{
		id: "import",
		tabVi: "Nhập dữ liệu",
		tabEn: "Import",
		badgeVi: "Bước 1 / 4 · Nhập dữ liệu",
		badgeEn: "Step 1 / 4 · Import",
		titleVi: "Nạp tệp bảng tính an toàn ngay trên trình duyệt",
		titleEn: "Import spreadsheets safely right in your browser",
		summaryVi:
			"Kéo thả file hoặc chọn từ máy tính. Toàn bộ dữ liệu được xử lý cục bộ trên thiết bị của bạn, không tải dữ liệu gốc lên máy chủ.",
		summaryEn:
			"Drop a file or browse from your computer. All rows stay locally in your browser with zero raw data uploaded.",
		bulletsVi: [
			"Hỗ trợ định dạng .CSV, .XLSX và .JSON (tự chọn sheet nếu Excel có nhiều trang).",
			"Có sẵn 4 bộ dữ liệu mẫu để bạn bấm dùng thử ngay mà không cần chuẩn bị file.",
			"Giữ nguyên các mã định danh có số 0 đứng đầu (ví dụ: 0012) ở dạng văn bản.",
		],
		bulletsEn: [
			"Supports .CSV, .XLSX, and .JSON (prompts sheet selection for multi-sheet workbooks).",
			"Includes 4 ready-to-use sample datasets to try immediately.",
			"Preserves leading-zero IDs (e.g. 0012) safely as text.",
		],
		accent: "accent",
	},
	{
		id: "diagnose",
		tabVi: "Chẩn đoán",
		tabEn: "Diagnose",
		badgeVi: "Bước 2 / 4 · Khám phá & Chẩn đoán",
		badgeEn: "Step 2 / 4 · Diagnose",
		titleVi: "Tự động chấm điểm chất lượng & đánh dấu ô lỗi",
		titleEn: "Automatic quality score & inline error highlighting",
		summaryVi:
			"Ngay sau khi mở file, hệ thống quét toàn bộ cột và chấm điểm sức khỏe (0–100) để bạn thấy ngay vấn đề cần xử lý.",
		summaryEn:
			"As soon as a file loads, KNdataflow scans every column and scores dataset health (0–100) so issues stand out immediately.",
		bulletsVi: [
			"Phát hiện nhanh dòng trùng lặp, khoảng trắng ẩn, ngày sai lịch và số tiền lẫn ký tự.",
			"Cảnh báo chuỗi công thức nguy hiểm (=CMD) có thể gây lỗi khi mở bằng Excel.",
			"Bấm trực tiếp vào biểu tượng cảnh báo ngay trên ô dữ liệu để xem chi tiết và sửa 1 chạm.",
		],
		bulletsEn: [
			"Flags duplicate rows, hidden whitespace, invalid calendar dates, and messy currency strings.",
			"Detects dangerous formula injection strings (=CMD) before exporting.",
			"Click any highlighted cell icon to inspect the issue and apply a 1-click fix.",
		],
		accent: "warn",
	},
	{
		id: "clean",
		tabVi: "Làm sạch",
		tabEn: "Clean",
		badgeVi: "Bước 3 / 4 · Làm sạch & Xem trước",
		badgeEn: "Step 3 / 4 · Clean & Preview",
		titleVi: "Mô tả bằng tiếng Việt hoặc chọn thao tác, thấy kết quả ngay",
		titleEn: "Describe in plain language or pick actions with live preview",
		summaryVi:
			"Cột bên trái chứa các công cụ làm sạch, cột bên phải là bảng dữ liệu xem trước cập nhật tức thì theo từng bước bạn thêm.",
		summaryEn:
			"Use the cleaning tools on the left and watch the live preview table on the right update after every step.",
		bulletsVi: [
			"Gõ yêu cầu tự nhiên (vd: 'Xóa dòng trùng, chuẩn hóa ngày') hoặc bấm nút gợi ý 1 chạm.",
			"Thêm bước thủ công, tạo công thức cột mới, dùng mẫu có sẵn hoặc lọc ngoại lệ số.",
			"Có thể bật 'Sơ đồ luồng' để xem trực quan từng bước biến đổi khi cần.",
		],
		bulletsEn: [
			"Type plain-language goals (e.g. 'Remove duplicates, normalize dates') or click 1-tap presets.",
			"Build manual steps, derive calculated columns, reuse recipes, or filter numeric outliers.",
			"Switch to Flow Graph anytime to inspect input/output lineage per step.",
		],
		accent: "mint",
	},
	{
		id: "verify-export",
		tabVi: "Xuất kết quả",
		tabEn: "Export",
		badgeVi: "Bước 4 / 4 · Kiểm chứng & Xuất file",
		badgeEn: "Step 4 / 4 · Verify & Export",
		titleVi: "Đối chiếu độc lập, xem biểu đồ và tải tệp sạch 100%",
		titleEn: "Independent verification, charts, and 100% clean exports",
		summaryVi:
			"Nhấn 'Duyệt & Chạy kiểm chứng' để hệ thống chạy quy trình, kiểm tra chéo từng dòng rồi tạo bảng kết quả và biểu đồ.",
		summaryEn:
			"Click 'Approve & Run' to execute and cross-check every row, then inspect visual charts and export.",
		bulletsVi: [
			"Xem điểm sức khỏe Trước → Sau, số dòng đã giữ lại, số dòng đã loại bỏ.",
			"Tự động dựng 4 biểu đồ phân tích tương tác (Cột, Xu hướng, Tỷ trọng, Phân phối).",
			"Tải về .XLSX, .CSV, .JSON sạch hoặc báo cáo .HTML mở ngoại tuyến.",
		],
		bulletsEn: [
			"Compare Before → After health score, retained rows, and quarantined rows.",
			"Explore interactive Bar, Trend, Donut, and Histogram/Scatter charts.",
			"Download verified .XLSX, .CSV, .JSON, or self-contained offline .HTML reports.",
		],
		accent: "success",
	},
];

function StepIllustration({ stepIndex }: { stepIndex: number }) {
	if (stepIndex === 0) {
		return (
			<div
				className="p-4 rounded-xl border flex items-center justify-between gap-4"
				style={{ background: "var(--color-accent-soft)" }}
			>
				<div className="flex items-center gap-3">
					<span
						className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0"
						style={{ background: "var(--color-accent)", color: "#ffffff" }}
					>
						<UploadCloud size={22} />
					</span>
					<div className="text-[12.5px]">
						<div className="font-bold">CSV · XLSX · JSON</div>
						<div style={{ color: "var(--color-text-secondary)" }}>
							Local DuckDB-WASM Engine
						</div>
					</div>
				</div>
				<span className="kn-pill kn-pill-mint">
					<ShieldCheck size={13} />
					100% Private
				</span>
			</div>
		);
	}
	if (stepIndex === 1) {
		return (
			<div
				className="p-4 rounded-xl border flex items-center justify-between gap-4"
				style={{ background: "var(--color-warning-soft)" }}
			>
				<div className="flex items-center gap-3">
					<span
						className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0"
						style={{ background: "var(--color-warning)", color: "#ffffff" }}
					>
						<ScanSearch size={22} />
					</span>
					<div className="text-[12.5px]">
						<div className="font-bold">Health Score 0–100</div>
						<div style={{ color: "var(--color-text-secondary)" }}>
							TXT05 · DAT03 · KEY01 · SEC01
						</div>
					</div>
				</div>
				<span className="kn-pill kn-pill-warn">
					<AlertTriangle size={13} />
					Inline Fix
				</span>
			</div>
		);
	}
	if (stepIndex === 2) {
		return (
			<div
				className="p-4 rounded-xl border flex items-center justify-between gap-4"
				style={{ background: "var(--color-secondary-soft)" }}
			>
				<div className="flex items-center gap-3">
					<span
						className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0"
						style={{
							background: "var(--color-secondary)",
							color: "#ffffff",
						}}
					>
						<Wand2 size={22} />
					</span>
					<div className="text-[12.5px]">
						<div className="font-bold">Tools + Live Table</div>
						<div style={{ color: "var(--color-text-secondary)" }}>
							Natural Language · Presets · Steps
						</div>
					</div>
				</div>
				<span className="kn-pill kn-pill-mint">
					<Table2 size={13} />
					Instant Preview
				</span>
			</div>
		);
	}
	return (
		<div
			className="p-4 rounded-xl border flex items-center justify-between gap-4"
			style={{ background: "var(--color-success-soft)" }}
		>
			<div className="flex items-center gap-3">
				<span
					className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0"
					style={{ background: "var(--color-success)", color: "#ffffff" }}
				>
					<CheckCircle2 size={22} />
				</span>
				<div className="text-[12.5px]">
					<div className="font-bold">Verified Output & Charts</div>
					<div style={{ color: "var(--color-text-secondary)" }}>
						.XLSX · .CSV · .JSON · .HTML
					</div>
				</div>
			</div>
			<span className="kn-pill kn-pill-success">
				<Download size={13} />
				100% Rows
			</span>
		</div>
	);
}

export function OnboardingGuide({ ws }: OnboardingGuideProps) {
	const dialogRef = useRef<HTMLDialogElement | null>(null);
	const [stepIdx, setStepIdx] = useState(0);
	const [dontShowAgain, setDontShowAgain] = useState(true);
	const pressedOutsideRef = useRef(false);

	useEffect(() => {
		const dlg = dialogRef.current;
		if (!dlg) return;
		if (ws.onboardingOpen && !dlg.open) {
			setStepIdx(0);
			dlg.showModal();
		} else if (!ws.onboardingOpen && dlg.open) {
			dlg.close();
		}
	}, [ws.onboardingOpen]);

	useEffect(() => {
		if (!ws.onboardingOpen) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (
				e.target instanceof HTMLInputElement ||
				e.target instanceof HTMLTextAreaElement ||
				e.target instanceof HTMLSelectElement
			) {
				return;
			}
			if (e.key === "ArrowRight") {
				setStepIdx((i) => Math.min(GUIDE_STEPS.length - 1, i + 1));
			} else if (e.key === "ArrowLeft") {
				setStepIdx((i) => Math.max(0, i - 1));
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [ws.onboardingOpen]);

	if (!ws.onboardingOpen) return null;

	const current = GUIDE_STEPS[stepIdx] ?? GUIDE_STEPS[0]!;
	const isFirst = stepIdx === 0;
	const isLast = stepIdx === GUIDE_STEPS.length - 1;

	const isOutsideDialog = (e: React.PointerEvent<HTMLDialogElement>) => {
		const dlg = dialogRef.current;
		if (!dlg) return false;
		const r = dlg.getBoundingClientRect();
		return (
			e.clientX < r.left ||
			e.clientX > r.right ||
			e.clientY < r.top ||
			e.clientY > r.bottom
		);
	};

	const handleTrySample = () => {
		ws.closeOnboarding(dontShowAgain);
		ws.setStage("import");
		void ws.loadOfflineSample("dirty_sales_f04");
	};

	return (
		<dialog
			ref={dialogRef}
			className="kn-dialog"
			style={{ maxWidth: "min(94vw, 620px)", width: "100%" }}
			aria-labelledby="onboarding-title"
			data-testid="onboarding-dialog"
			onCancel={(e) => {
				e.preventDefault();
				ws.closeOnboarding(dontShowAgain);
			}}
			onPointerDown={(e) => {
				pressedOutsideRef.current = isOutsideDialog(e);
			}}
			onPointerUp={(e) => {
				if (pressedOutsideRef.current && isOutsideDialog(e)) {
					ws.closeOnboarding(dontShowAgain);
				}
				pressedOutsideRef.current = false;
			}}
		>
			<div className="p-5 sm:p-6 flex flex-col gap-4">
				{/* Header */}
				<div className="flex items-start justify-between gap-3">
					<div className="flex items-center gap-2.5 min-w-0">
						<span
							className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
							style={{
								background: "var(--color-accent-soft)",
								color: "var(--color-accent-ink)",
							}}
						>
							<Sparkles size={18} />
						</span>
						<div className="min-w-0">
							<h1
								id="onboarding-title"
								className="text-[16px] font-bold m-0 leading-snug"
							>
								{tr(
									ws.locale,
									"Hướng dẫn nhanh KNdataflow",
									"KNdataflow Quick Start Guide",
								)}
							</h1>
							<p
								className="text-[12px] m-0"
								style={{ color: "var(--color-text-secondary)" }}
							>
								{tr(
									ws.locale,
									"4 bước đơn giản để kiểm tra, làm sạch và xuất bảng tính sạch",
									"4 simple steps to inspect, clean, and export verified spreadsheets",
								)}
							</p>
						</div>
					</div>
					<button
						type="button"
						className="kn-btn kn-btn-sm kn-btn-ghost px-2"
						onClick={() => ws.closeOnboarding(dontShowAgain)}
						data-testid="onboarding-close-btn"
						aria-label={tr(ws.locale, "Đóng hướng dẫn", "Close guide")}
					>
						<X size={16} />
					</button>
				</div>

				{/* Interactive Step Tabs */}
				<div
					className="grid grid-cols-4 gap-1.5"
					role="tablist"
					aria-label={tr(ws.locale, "Các bước hướng dẫn", "Guide steps")}
				>
					{GUIDE_STEPS.map((s, idx) => {
						const active = idx === stepIdx;
						return (
							<button
								key={s.id}
								type="button"
								role="tab"
								aria-selected={active}
								data-testid={`onboarding-step-tab-${idx + 1}`}
								onClick={() => setStepIdx(idx)}
								className="px-2.5 py-2 rounded-lg border text-left transition-colors"
								style={{
									background: active
										? "var(--color-accent-soft)"
										: "var(--color-card)",
									borderColor: active
										? "var(--color-accent)"
										: "var(--color-border)",
									color: active
										? "var(--color-accent-ink)"
										: "var(--color-text-secondary)",
								}}
							>
								<div className="text-[11px] font-bold">
									{tr(ws.locale, `Bước ${idx + 1}`, `Step ${idx + 1}`)}
								</div>
								<div className="text-[11.5px] font-semibold">
									{ws.locale === "vi" ? s.tabVi : s.tabEn}
								</div>
							</button>
						);
					})}
				</div>

				{/* Visual Illustration + Step Content */}
				<StepIllustration stepIndex={stepIdx} />

				<div className="flex flex-col gap-2.5">
					<div className="flex items-center justify-between gap-2">
						<span
							className={`kn-pill ${
								current.accent === "warn"
									? "kn-pill-warn"
									: current.accent === "mint"
										? "kn-pill-mint"
										: current.accent === "success"
											? "kn-pill-success"
											: "kn-pill-accent"
							}`}
						>
							{ws.locale === "vi" ? current.badgeVi : current.badgeEn}
						</span>
					</div>

					<h2 className="text-[15.5px] font-bold m-0">
						{ws.locale === "vi" ? current.titleVi : current.titleEn}
					</h2>

					<p
						className="text-[13px] m-0"
						style={{ color: "var(--color-text-secondary)" }}
					>
						{ws.locale === "vi" ? current.summaryVi : current.summaryEn}
					</p>

					<ul className="m-0 pl-5 flex flex-col gap-1.5 text-[12.5px]">
						{(ws.locale === "vi" ? current.bulletsVi : current.bulletsEn).map(
							(bullet) => (
								<li key={bullet}>{bullet}</li>
							),
						)}
					</ul>
				</div>

				{/* Footer Controls */}
				<div className="pt-3 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-3">
					<div className="flex items-center gap-3 flex-wrap">
						<label className="flex items-center gap-2 text-[12px] cursor-pointer select-none">
							<input
								type="checkbox"
								checked={dontShowAgain}
								onChange={(e) => setDontShowAgain(e.target.checked)}
								data-testid="onboarding-dont-show-checkbox"
							/>
							<span style={{ color: "var(--color-text-secondary)" }}>
								{tr(
									ws.locale,
									"Không tự hiện lại lần sau",
									"Don't show automatically next time",
								)}
							</span>
						</label>
						<button
							type="button"
							className="kn-btn kn-btn-sm kn-btn-ghost"
							onClick={() => ws.closeOnboarding(dontShowAgain)}
							data-testid="onboarding-skip-btn"
						>
							{tr(ws.locale, "Bỏ qua", "Skip")}
						</button>
					</div>

					<div className="flex items-center gap-2 flex-wrap justify-end">
						<button
							type="button"
							className="kn-btn kn-btn-sm kn-btn-mint"
							onClick={handleTrySample}
							data-testid="onboarding-try-sample-btn"
						>
							<Play size={13} />
							{tr(ws.locale, "Dùng thử dữ liệu mẫu", "Try Sample Data")}
						</button>

						{!isFirst ? (
							<button
								type="button"
								className="kn-btn kn-btn-sm"
								onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
								data-testid="onboarding-prev-btn"
							>
								<ArrowLeft size={13} />
								{tr(ws.locale, "Quay lại", "Back")}
							</button>
						) : null}

						{!isLast ? (
							<button
								type="button"
								className="kn-btn kn-btn-sm kn-btn-primary"
								onClick={() =>
									setStepIdx((i) => Math.min(GUIDE_STEPS.length - 1, i + 1))
								}
								data-testid="onboarding-next-btn"
							>
								{tr(ws.locale, "Tiếp theo", "Next")}
								<ArrowRight size={13} />
							</button>
						) : (
							<button
								type="button"
								className="kn-btn kn-btn-sm kn-btn-primary"
								onClick={() => ws.closeOnboarding(dontShowAgain)}
								data-testid="onboarding-start-btn"
							>
								<CheckCircle2 size={13} />
								{tr(ws.locale, "Bắt đầu sử dụng", "Get Started")}
							</button>
						)}
					</div>
				</div>
			</div>
		</dialog>
	);
}
