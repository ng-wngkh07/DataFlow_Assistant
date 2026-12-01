import {
	ArrowDownToLine,
	ChartNoAxesCombined,
	Check,
	FileSpreadsheet,
	Globe,
	Moon,
	RotateCcw,
	ShieldCheck,
	Square,
	Sun,
	Workflow,
} from "lucide-react";
import type { ReactNode } from "react";
import type { SnapshotDescriptor } from "../../domain/index.ts";
import { type Locale, type ThemeMode, t } from "../i18n.ts";

export type StageId = "import" | "plan" | "verify" | "export";

const stages = [
	{
		id: "import",
		icon: FileSpreadsheet,
		vi: "Dữ liệu nguồn",
		en: "Source data",
		viHint: "Nhập và khám phá",
		enHint: "Import and explore",
	},
	{
		id: "plan",
		icon: Workflow,
		vi: "Quy trình",
		en: "Workflow",
		viHint: "Chỉnh sửa và xem trước",
		enHint: "Edit and preview",
	},
	{
		id: "verify",
		icon: ChartNoAxesCombined,
		vi: "Kết quả",
		en: "Results",
		viHint: "Kiểm chứng và phân tích",
		enHint: "Verify and analyze",
	},
	{
		id: "export",
		icon: ArrowDownToLine,
		vi: "Xuất dữ liệu",
		en: "Export",
		viHint: "Tải bảng và báo cáo",
		enHint: "Download data and reports",
	},
] as const;

interface WorkspaceShellProps {
	locale: Locale;
	theme: ThemeMode;
	stage: StageId;
	descriptor: SnapshotDescriptor | null;
	completed: ReadonlySet<StageId>;
	busy: boolean;
	status: ReactNode;
	children: ReactNode;
	onStage: (stage: StageId) => void;
	onLocale: () => void;
	onTheme: () => void;
	onCancel: () => void;
	onReset: () => void;
}

export function WorkspaceShell({
	locale,
	theme,
	stage,
	descriptor,
	completed,
	busy,
	status,
	children,
	onStage,
	onLocale,
	onTheme,
	onCancel,
	onReset,
}: WorkspaceShellProps) {
	const vi = locale === "vi";
	const current = stages.find((item) => item.id === stage) ?? stages[0];

	return (
		<div className="df-workspace">
			<a className="df-skip" href="#workspace-content">
				{vi ? "Đến nội dung" : "Skip to content"}
			</a>
			<aside className="df-rail">
				<div className="df-brand">
					<span className="df-brand-mark">
						<Workflow size={21} aria-hidden="true" />
					</span>
					<div>
						<strong>KNdataflow</strong>
						<small>{vi ? "Không gian dữ liệu" : "Data workspace"}</small>
					</div>
				</div>
				<nav
					className="df-stage-nav"
					aria-label={vi ? "Các chặng xử lý" : "Workspace stages"}
				>
					{stages.map(({ id, icon: Icon, vi: viLabel, en, viHint, enHint }) => (
						<button
							key={id}
							type="button"
							aria-current={stage === id ? "step" : undefined}
							disabled={id !== "import" && !descriptor}
							onClick={() => onStage(id)}
						>
							<Icon size={18} aria-hidden="true" />
							<span>
								<strong>{vi ? viLabel : en}</strong>
								<small>{vi ? viHint : enHint}</small>
							</span>
							{completed.has(id) && (
								<Check
									className="df-stage-check"
									size={15}
									aria-label={vi ? "Đã hoàn tất" : "Completed"}
								/>
							)}
						</button>
					))}
				</nav>
				<p className="df-local">
					<ShieldCheck size={17} aria-hidden="true" />
					{t(locale, "offlineBadge")}
				</p>
			</aside>
			<div className="df-workspace-body">
				<header className="df-topbar">
					<div className="df-location">
						<strong>{vi ? current.vi : current.en}</strong>
						{descriptor && (
							<span>
								{descriptor.format.toUpperCase()} ·{" "}
								{descriptor.rowCount.toLocaleString(locale)}{" "}
								{vi ? "dòng" : "rows"}
							</span>
						)}
					</div>
					<div className="df-top-actions">
						{busy && (
							<button type="button" className="df-control" onClick={onCancel}>
								<Square size={15} />
								{t(locale, "cancelBtn")}
							</button>
						)}
						<button
							type="button"
							className="df-control"
							aria-label={vi ? "Switch to English" : "Chuyển sang tiếng Việt"}
							onClick={onLocale}
						>
							<Globe size={17} />
							{vi ? "EN" : "VI"}
						</button>
						<button
							type="button"
							className="df-control"
							aria-label={
								theme === "daylight"
									? t(locale, "themeExorcist")
									: t(locale, "themeDaylight")
							}
							onClick={onTheme}
						>
							{theme === "daylight" ? <Moon size={17} /> : <Sun size={17} />}
						</button>
						<button
							type="button"
							className="df-control"
							aria-label={t(locale, "resetBtn")}
							title={t(locale, "resetBtn")}
							onClick={onReset}
						>
							<RotateCcw size={17} />
						</button>
					</div>
				</header>
				<main className="df-main" id="workspace-content" tabIndex={-1}>
					{status}
					{children}
				</main>
			</div>
		</div>
	);
}
