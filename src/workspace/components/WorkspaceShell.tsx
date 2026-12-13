import {
	Check,
	Download,
	FileSpreadsheet,
	HelpCircle,
	Info,
	Moon,
	Play,
	ShieldCheck,
	SlidersHorizontal,
	Sun,
	Table2,
	UploadCloud,
	X,
} from "lucide-react";
import type { ReactNode } from "react";
import type { StageId } from "../controller/types.ts";
import type { WorkspaceController } from "../controller/useDataFlowWorkspace.ts";
import { tr } from "../i18n.ts";

export interface WorkspaceShellProps {
	ws: WorkspaceController;
	children: ReactNode;
}

const NAV_ITEMS: Array<{
	id: StageId;
	stepNum: number;
	labelVi: string;
	labelEn: string;
}> = [
	{
		id: "import",
		stepNum: 1,
		labelVi: "Nhập dữ liệu",
		labelEn: "Import",
	},
	{
		id: "plan",
		stepNum: 2,
		labelVi: "Làm sạch",
		labelEn: "Clean",
	},
	{
		id: "results",
		stepNum: 3,
		labelVi: "Kết quả",
		labelEn: "Results",
	},
	{
		id: "export",
		stepNum: 4,
		labelVi: "Xuất file",
		labelEn: "Export",
	},
];

function getContextualHint(ws: WorkspaceController): string {
	if (ws.stage === "import") {
		if (!ws.descriptor) {
			return tr(
				ws.locale,
				"Bước 1/4: Kéo thả tệp CSV, XLSX hoặc JSON vào khung bên dưới, hoặc chọn 1 bộ dữ liệu mẫu để trải nghiệm ngay.",
				"Step 1/4: Drop a CSV, XLSX, or JSON file below, or pick a sample dataset to get started.",
			);
		}
		return tr(
			ws.locale,
			"Bước 1/4 hoàn tất: Kiểm tra các cảnh báo được tô màu trong bảng, rồi nhấn 'Tiếp tục làm sạch'.",
			"Step 1/4 ready: Review highlighted diagnostics below, then click 'Continue to Clean'.",
		);
	}
	if (ws.stage === "plan") {
		return tr(
			ws.locale,
			"Bước 2/4: Nhập yêu cầu hoặc chọn thao tác sửa ở cột trái, xem bảng cập nhật tức thì bên phải, rồi nhấn 'Duyệt & Chạy kiểm chứng'.",
			"Step 2/4: Describe changes or add steps on the left, inspect the live preview table on the right, then click 'Approve & Run'.",
		);
	}
	if (ws.stage === "results") {
		return tr(
			ws.locale,
			"Bước 3/4: Đối chiếu điểm sức khỏe trước/sau, biểu đồ phân tích và bảng dữ liệu sạch, sau đó nhấn 'Xuất dữ liệu'.",
			"Step 3/4: Review health score, analytics charts, and verified rows, then click 'Export Data'.",
		);
	}
	return tr(
		ws.locale,
		"Bước 4/4: Chọn định dạng tệp muốn tải (.XLSX, .CSV, .JSON hoặc báo cáo .HTML ngoại tuyến).",
		"Step 4/4: Pick a format to download 100% verified rows (.XLSX, .CSV, .JSON, or offline .HTML).",
	);
}

export function WorkspaceShell({ ws, children }: WorkspaceShellProps) {
	const hasData = Boolean(ws.descriptor);
	const hasPreview = Boolean(ws.previewReport);
	const hasVerified = Boolean(ws.manifest);

	const isStepDone = (id: StageId): boolean => {
		if (id === "import") return hasData;
		if (id === "plan")
			return hasData && (ws.plan.steps.length > 0 || hasPreview);
		if (id === "results") return hasVerified;
		if (id === "export") return ws.lastExports.length > 0;
		return false;
	};

	const isStepDisabled = (id: StageId): boolean => {
		if (id === "import") return false;
		if (id === "plan") return !hasData;
		if (id === "results" || id === "export") return !hasVerified;
		return false;
	};

	const getDisabledTooltip = (id: StageId): string | undefined => {
		if (id === "plan" && !hasData) {
			return tr(
				ws.locale,
				"Hãy nhập một tệp dữ liệu trước",
				"Import a dataset first",
			);
		}
		if ((id === "results" || id === "export") && !hasVerified) {
			return tr(
				ws.locale,
				"Hãy chạy 'Duyệt & Chạy kiểm chứng' ở bước Làm sạch trước",
				"Run 'Approve & Run' on the Clean stage first",
			);
		}
		return undefined;
	};

	const nextTheme = ws.theme === "exorcist" ? "daylight" : "exorcist";

	return (
		<div className="kn-app-shell">
			{/* Row 1: Primary Top Navigation Bar */}
			<header className="kn-topbar">
				<button
					type="button"
					className="order-1 flex items-center gap-2 bg-transparent border-0 p-1 rounded-lg hover:bg-[color:var(--color-card)] shrink-0"
					onClick={() => ws.setStage("import")}
					data-testid="brand-logo-button"
					title="KNdataflow — Local-First Data Workspace"
				>
					<span
						className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
						style={{
							background: "var(--color-accent)",
							color: "#ffffff",
						}}
					>
						<Table2 size={17} />
					</span>
					<span className="font-bold text-[15px] tracking-tight">
						KNdataflow
					</span>
				</button>

				<nav
					className="kn-stepper order-3 md:order-2 w-full md:w-auto border-t md:border-t-0 pt-1.5 md:pt-0 justify-between md:justify-start"
					aria-label={tr(ws.locale, "Các bước xử lý", "Workflow steps")}
				>
					{NAV_ITEMS.map((item) => {
						const active = ws.stage === item.id;
						const done = isStepDone(item.id);
						const disabled = isStepDisabled(item.id);
						return (
							<button
								key={item.id}
								type="button"
								disabled={disabled}
								onClick={() => ws.setStage(item.id)}
								data-testid={`nav-stage-${item.id}`}
								aria-current={active ? "step" : undefined}
								title={getDisabledTooltip(item.id)}
								className={`kn-step-tab ${active ? "is-active" : ""} ${done ? "is-done" : ""}`}
							>
								<span
									className="w-5 h-5 rounded-full inline-flex items-center justify-center text-[11px] font-bold shrink-0"
									style={{
										background: active
											? "var(--color-accent)"
											: done
												? "var(--color-success-soft)"
												: "var(--color-card)",
										color: active
											? "#ffffff"
											: done
												? "var(--color-success-ink)"
												: "var(--color-text-secondary)",
										border: active ? "none" : "1px solid var(--color-border)",
									}}
								>
									{done && !active ? (
										<Check size={12} strokeWidth={2.6} />
									) : (
										item.stepNum
									)}
								</span>
								<span>{ws.locale === "vi" ? item.labelVi : item.labelEn}</span>
							</button>
						);
					})}
				</nav>

				{/* Right Utility Group */}
				<div className="order-2 md:order-3 flex items-center gap-1.5 sm:gap-2 shrink-0">
					<button
						type="button"
						className="kn-btn kn-btn-sm"
						onClick={ws.openOnboarding}
						data-testid="open-guide-btn"
						title={tr(
							ws.locale,
							"Mở hướng dẫn sử dụng nhanh",
							"Open quick start guide",
						)}
					>
						<HelpCircle size={14} />
						<span className="hidden md:inline">
							{tr(ws.locale, "Hướng dẫn", "Guide")}
						</span>
					</button>

					<fieldset
						className="inline-flex rounded-lg p-0.5 border m-0 min-w-0"
						style={{ background: "var(--color-card)" }}
						aria-label={tr(ws.locale, "Ngôn ngữ", "Language")}
					>
						{(["vi", "en"] as const).map((lang) => (
							<button
								key={lang}
								type="button"
								onClick={() => ws.setLocale(lang)}
								data-testid={`locale-btn-${lang}`}
								className="px-2 py-1 rounded-md text-[11px] font-bold"
								style={{
									background:
										ws.locale === lang ? "var(--color-surface)" : "transparent",
									color:
										ws.locale === lang
											? "var(--color-accent-ink)"
											: "var(--color-text-secondary)",
									boxShadow:
										ws.locale === lang
											? "0 1px 2px var(--color-shadow)"
											: "none",
								}}
							>
								{lang.toUpperCase()}
							</button>
						))}
					</fieldset>

					<button
						type="button"
						onClick={() => ws.requestThemeSwitch(nextTheme)}
						data-testid="theme-toggle-btn"
						className="kn-btn kn-btn-sm px-2"
						aria-label={tr(
							ws.locale,
							ws.theme === "exorcist"
								? "Chuyển sang giao diện Sáng"
								: "Chuyển sang giao diện Tối",
							ws.theme === "exorcist"
								? "Switch to Light Mode"
								: "Switch to Dark Mode",
						)}
						title={tr(
							ws.locale,
							ws.theme === "exorcist" ? "Giao diện Sáng" : "Giao diện Tối",
							ws.theme === "exorcist" ? "Light Mode" : "Dark Mode",
						)}
					>
						{ws.theme === "exorcist" ? <Sun size={15} /> : <Moon size={15} />}
					</button>

					<span
						className="kn-pill kn-pill-mint hidden lg:inline-flex"
						data-testid="privacy-shield-badge"
						title={tr(
							ws.locale,
							"Xử lý tại máy · Không gửi dữ liệu thô ra ngoài",
							"Local-first · 0 raw data sent over network",
						)}
					>
						<ShieldCheck size={13} />
						{tr(ws.locale, "Tại máy", "Local")}
					</span>
				</div>
			</header>

			{/* Row 2: Contextual Dataset Bar (only when dataset loaded) */}
			{ws.descriptor ? (
				<div className="kn-context-bar" data-testid="dataset-context-bar">
					<div className="flex items-center gap-2 min-w-0 flex-wrap">
						<span className="kn-pill kn-pill-accent font-mono-code max-w-[260px] truncate">
							<FileSpreadsheet size={13} className="shrink-0" />
							<span className="truncate">
								{ws.activeFileName || ws.descriptor.format.toUpperCase()}
							</span>
						</span>
						<span className="kn-pill font-mono-code">
							{ws.descriptor.rowCount.toLocaleString()}{" "}
							{tr(ws.locale, "dòng", "rows")} × {ws.descriptor.columns.length}{" "}
							{tr(ws.locale, "cột", "cols")}
						</span>
						{ws.profileReport ? (
							<span
								className={`kn-pill ${
									(ws.profileReport.health.score ?? 0) >= 85
										? "kn-pill-success"
										: (ws.profileReport.health.score ?? 0) >= 65
											? "kn-pill-warn"
											: "kn-pill-error"
								}`}
								data-testid="topbar-health-pill"
							>
								{tr(ws.locale, "Sức khỏe", "Health")}:{" "}
								{ws.profileReport.health.score !== null
									? Math.round(ws.profileReport.health.score)
									: "—"}
								/100
							</span>
						) : null}
						{ws.manifest ? (
							<span
								className="kn-pill kn-pill-success"
								data-testid="topbar-verified-pill"
							>
								<Check size={12} />
								{tr(ws.locale, "Đã kiểm chứng", "Verified")}:{" "}
								{ws.manifest.verifiedRowCount.toLocaleString()}
							</span>
						) : ws.previewReport ? (
							<span
								className="kn-pill kn-pill-warn"
								data-testid="topbar-gate-pill"
							>
								{tr(ws.locale, "Chờ duyệt chạy", "Ready to run")}
							</span>
						) : null}
						{ws.busyLabel ? (
							<span
								className="kn-pill kn-pill-accent"
								role="status"
								aria-live="polite"
							>
								<span
									className="inline-block w-2 h-2 rounded-full animate-pulse"
									style={{ background: "var(--color-accent)" }}
								/>
								{ws.busyLabel}
							</span>
						) : null}
					</div>

					<div className="flex items-center gap-2 shrink-0">
						{ws.stage !== "import" ? (
							<button
								type="button"
								className="kn-btn kn-btn-sm kn-btn-ghost"
								onClick={() => ws.setStage("import")}
							>
								<UploadCloud size={13} />
								{tr(ws.locale, "Đổi tệp", "Change File")}
							</button>
						) : null}

						{ws.stage === "import" ? (
							<button
								type="button"
								className="kn-btn kn-btn-primary"
								onClick={() => ws.setStage("plan")}
								data-testid="goto-plan-btn"
							>
								<SlidersHorizontal size={14} />
								{tr(ws.locale, "Tiếp tục làm sạch", "Continue to Clean")}
							</button>
						) : null}

						{ws.stage === "plan" ? (
							<button
								type="button"
								className="kn-btn kn-btn-primary"
								onClick={() => void ws.approveAndRun(false)}
								disabled={Boolean(ws.busyLabel)}
								data-testid="run-verified-btn"
							>
								<Play size={14} />
								{tr(ws.locale, "Duyệt & Chạy kiểm chứng", "Approve & Run")}
							</button>
						) : null}

						{ws.manifest && ws.stage === "results" ? (
							<button
								type="button"
								className="kn-btn kn-btn-primary"
								onClick={() => ws.setStage("export")}
								data-testid="goto-export-btn"
							>
								<Download size={14} />
								{tr(ws.locale, "Xuất dữ liệu", "Export Data")}
							</button>
						) : null}
					</div>
				</div>
			) : null}

			{/* Row 3: Slim Non-Blocking Contextual Guide Strip */}
			{ws.showGuideStrip && !ws.onboardingOpen ? (
				<div
					className="px-4 py-1.5 text-[12px] flex items-center justify-between gap-3 border-b shrink-0"
					style={{
						background: "var(--color-accent-soft)",
						color: "var(--color-accent-ink)",
					}}
					data-testid="contextual-guide-strip"
				>
					<div className="flex items-center gap-2 min-w-0">
						<Info size={14} className="shrink-0" />
						<span className="truncate font-medium">
							{getContextualHint(ws)}
						</span>
					</div>
					<div className="flex items-center gap-2 shrink-0">
						<button
							type="button"
							onClick={ws.openOnboarding}
							className="text-[11.5px] font-bold underline bg-transparent border-0 p-0"
							style={{ color: "var(--color-accent-ink)" }}
						>
							{tr(ws.locale, "Xem hướng dẫn", "View guide")}
						</button>
						<button
							type="button"
							onClick={() => ws.setShowGuideStrip(false)}
							className="p-0.5 rounded bg-transparent border-0 opacity-75 hover:opacity-100"
							style={{ color: "var(--color-accent-ink)" }}
							aria-label={tr(ws.locale, "Ẩn gợi ý", "Dismiss hint")}
						>
							<X size={13} />
						</button>
					</div>
				</div>
			) : null}

			{/* Row 4: Status Notification Banner */}
			{ws.statusBanner ? (
				<div
					role="status"
					aria-live="polite"
					data-testid="workspace-status-banner"
					className="px-4 py-2 text-[12.5px] font-semibold flex items-center justify-between gap-3 border-b shrink-0"
					style={{
						background:
							ws.statusBanner.kind === "error"
								? "var(--color-error-soft)"
								: ws.statusBanner.kind === "warning"
									? "var(--color-warning-soft)"
									: ws.statusBanner.kind === "success"
										? "var(--color-success-soft)"
										: "var(--color-accent-soft)",
						color:
							ws.statusBanner.kind === "error"
								? "var(--color-error-ink)"
								: ws.statusBanner.kind === "warning"
									? "var(--color-warning-ink)"
									: ws.statusBanner.kind === "success"
										? "var(--color-success-ink)"
										: "var(--color-text)",
					}}
				>
					<span>{ws.statusBanner.text}</span>
					<button
						type="button"
						onClick={() => ws.setStatusBanner(null)}
						className="p-1 bg-transparent border-0 opacity-80 hover:opacity-100"
						aria-label={tr(ws.locale, "Đóng thông báo", "Dismiss")}
					>
						<X size={14} />
					</button>
				</div>
			) : null}

			{/* Main Workspace Area */}
			<main className="flex-1 min-h-0 flex flex-col overflow-hidden">
				{children}
			</main>
		</div>
	);
}
