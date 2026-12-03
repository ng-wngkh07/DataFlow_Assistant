import { type ReactNode, useState } from "react";
import type { StageId } from "../controller/types.ts";
import type { WorkspaceController } from "../controller/useDataFlowWorkspace.ts";
import { tr } from "../i18n.ts";
import { ArcaneIcon } from "../vfx/ArcaneIcon.tsx";
import { BookmarkZombieParade } from "../vfx/BookmarkZombieParade.tsx";
import { ChibiGhostAvatar } from "../vfx/ChibiGhostAvatar.tsx";

export interface WorkspaceShellProps {
	ws: WorkspaceController;
	children: ReactNode;
}

const NAV_ITEMS: Array<{
	id: StageId;
	icon: "cauldron" | "crystal-wand" | "crystal-ball" | "magic-potion";
	labelVi: string;
	labelEn: string;
}> = [
	{
		id: "import",
		icon: "cauldron",
		labelVi: "Dữ liệu nguồn",
		labelEn: "Source Data",
	},
	{
		id: "plan",
		icon: "crystal-wand",
		labelVi: "Quy trình",
		labelEn: "Pipeline",
	},
	{
		id: "results",
		icon: "crystal-ball",
		labelVi: "Kết quả",
		labelEn: "Results",
	},
	{
		id: "export",
		icon: "magic-potion",
		labelVi: "Xuất dữ liệu",
		labelEn: "Export",
	},
];

export function WorkspaceShell({ ws, children }: WorkspaceShellProps) {
	const [sidebarCollapsed, setSidebarCollapsed] = useState(true);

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

	const nextTheme = ws.theme === "exorcist" ? "daylight" : "exorcist";

	return (
		<div className="kn-app-shell">
			<BookmarkZombieParade reducedMotion={ws.reducedMotion} />
			<div className="kn-shell-columns">
				<aside
					aria-label={tr(ws.locale, "Điều hướng chính", "Primary navigation")}
					className={`kn-sidebar ${sidebarCollapsed ? "is-collapsed" : ""}`}
					data-testid="workspace-sidebar"
				>
					<div className="flex flex-col gap-3">
						<div
							className={`flex ${sidebarCollapsed ? "flex-col items-center gap-2" : "items-center justify-between gap-2"}`}
						>
							<button
								type="button"
								className="kn-logo-btn flex-1 min-w-0"
								onClick={() => ws.setStage("import")}
								data-testid="brand-logo-button"
								title="KNdataflow — Arcane Local-First Data Studio"
							>
								<ChibiGhostAvatar
									variant="logo"
									size={sidebarCollapsed ? 30 : 34}
									reducedMotion={ws.reducedMotion}
								/>
								{!sidebarCollapsed ? (
									<div className="kn-sidebar-text flex flex-col min-w-0">
										<span className="font-bold text-[14.5px] tracking-tight truncate">
											KNdataflow
										</span>
										<span
											className="text-[10.5px] font-semibold truncate"
											style={{ color: "var(--color-secondary-ink)" }}
										>
											Arcane Chibi Studio
										</span>
									</div>
								) : null}
							</button>

							<button
								type="button"
								onClick={() => setSidebarCollapsed((v) => !v)}
								className="kn-btn kn-btn-sm kn-sidebar-collapse-btn"
								style={{ padding: "5px 7px" }}
								aria-label={tr(
									ws.locale,
									sidebarCollapsed ? "Mở rộng thanh bên" : "Thu gọn thanh bên",
									sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar",
								)}
								data-testid="sidebar-collapse-btn"
							>
								{sidebarCollapsed ? "»" : "«"}
							</button>
						</div>

						<nav
							className="flex flex-col gap-1.5 mt-1"
							aria-label="Workflow steps"
						>
							{NAV_ITEMS.map((item, idx) => {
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
										className={`kn-nav-pill ${active ? "is-active" : ""}`}
									>
										<span
											className="w-6 h-6 rounded-lg flex items-center justify-center shrink-0"
											style={{
												background: active
													? "var(--color-accent)"
													: "var(--color-card)",
												color: active ? "#FFFFFF" : "var(--color-accent-ink)",
												border: "1px solid var(--color-border)",
											}}
										>
											<ArcaneIcon name={item.icon} size={15} />
										</span>

										{!sidebarCollapsed ? (
											<span className="kn-sidebar-text flex-1 flex items-center justify-between gap-1.5 min-w-0">
												<span className="truncate">
													{idx + 1}.{" "}
													{ws.locale === "vi" ? item.labelVi : item.labelEn}
												</span>
												{done ? (
													<span
														className="text-[11px] font-bold px-1.5 py-0.5 rounded-full"
														style={{
															background: "var(--color-success-soft)",
															color: "var(--color-success-ink)",
														}}
														title={tr(ws.locale, "Hoàn thành", "Completed")}
													>
														✓
													</span>
												) : null}
											</span>
										) : null}
									</button>
								);
							})}
						</nav>
					</div>

					<div className="flex flex-col gap-2.5 pt-3 border-t">
						<button
							type="button"
							onClick={() => ws.requestThemeSwitch(nextTheme)}
							data-testid="theme-toggle-btn"
							className={`kn-btn w-full ${sidebarCollapsed ? "justify-center px-0" : "justify-start"}`}
							title={tr(
								ws.locale,
								ws.theme === "exorcist"
									? "Chém sang Spectral Daylight (Light)"
									: "Hóa Midnight Ectoplasm (Dark)",
								ws.theme === "exorcist"
									? "Slash to Spectral Daylight"
									: "Shift to Midnight Ectoplasm",
							)}
						>
							<ArcaneIcon
								name={ws.theme === "exorcist" ? "solar-sun" : "solar-moon"}
								size={16}
								style={{ color: "var(--color-warning-ink)" }}
							/>
							{!sidebarCollapsed ? (
								<span className="kn-sidebar-text flex-1 text-left truncate">
									{ws.theme === "exorcist"
										? tr(ws.locale, "Sáng (Daylight)", "Daylight Mode")
										: tr(ws.locale, "Tối (Midnight)", "Dark Mode")}
								</span>
							) : null}
						</button>

						<button
							type="button"
							onClick={() => ws.setReducedMotion(!ws.reducedMotion)}
							aria-pressed={ws.reducedMotion}
							data-testid="reduced-motion-toggle"
							className={`kn-btn w-full ${sidebarCollapsed ? "justify-center px-0" : "justify-start"} ${ws.reducedMotion ? "kn-btn-mint" : ""}`}
							title={tr(
								ws.locale,
								"Bật/tắt Tối giản hiệu ứng chuyển động & VFX",
								"Toggle reduced motion & VFX",
							)}
						>
							<ArcaneIcon
								name="solar-sparkles"
								size={16}
								style={{
									color: ws.reducedMotion
										? "var(--color-secondary-ink)"
										: "var(--color-tertiary-ink)",
								}}
							/>
							{!sidebarCollapsed ? (
								<span className="kn-sidebar-text flex-1 text-left truncate text-[12px]">
									{tr(ws.locale, "Tối giản hiệu ứng", "Reduced Motion")}
								</span>
							) : null}
						</button>

						{!sidebarCollapsed ? (
							<div className="kn-sidebar-text flex items-center justify-between gap-1.5 px-1">
								<span
									className="text-[11px] font-semibold"
									style={{ color: "var(--color-text-secondary)" }}
								>
									{tr(ws.locale, "Ngôn ngữ", "Language")}
								</span>
								<div
									className="inline-flex rounded-lg p-0.5 border"
									style={{ background: "var(--color-card)" }}
								>
									{(["vi", "en"] as const).map((lang) => (
										<button
											key={lang}
											type="button"
											onClick={() => ws.setLocale(lang)}
											data-testid={`locale-btn-${lang}`}
											className="px-2 py-0.5 rounded-md text-[11px] font-bold"
											style={{
												background:
													ws.locale === lang
														? "var(--color-accent)"
														: "transparent",
												color:
													ws.locale === lang
														? "#FFFFFF"
														: "var(--color-text-secondary)",
											}}
										>
											{lang.toUpperCase()}
										</button>
									))}
								</div>
							</div>
						) : (
							<button
								type="button"
								onClick={() => ws.setLocale(ws.locale === "vi" ? "en" : "vi")}
								data-testid="locale-toggle-compact"
								className="kn-btn kn-btn-sm justify-center font-bold"
								title={tr(ws.locale, "Đổi ngôn ngữ", "Switch language")}
							>
								{ws.locale.toUpperCase()}
							</button>
						)}

						<div
							className={`rounded-xl p-2 border flex items-center gap-2 ${sidebarCollapsed ? "justify-center" : ""}`}
							data-testid="privacy-shield-badge"
							style={{
								background: "var(--color-secondary-soft)",
								borderColor:
									"color-mix(in srgb, var(--color-secondary) 40%, transparent)",
								color: "var(--color-secondary-ink)",
							}}
							title={tr(
								ws.locale,
								"Tại máy · 0 dữ liệu thô qua mạng",
								"Local · 0 raw data over network",
							)}
						>
							<ArcaneIcon name="magic-shield" size={18} />
							{!sidebarCollapsed ? (
								<div className="kn-sidebar-text text-[11px] font-bold leading-tight">
									<div>{tr(ws.locale, "Tại máy", "Local-first")}</div>
									<div className="opacity-90 font-semibold">
										{tr(
											ws.locale,
											"0 dữ liệu thô qua mạng",
											"0 raw data over network",
										)}
									</div>
								</div>
							) : null}
						</div>
					</div>
				</aside>

				<div className="kn-stage-main">
					<header className="kn-topbar">
						<div className="flex items-center gap-2 min-w-0 flex-wrap">
							{ws.descriptor ? (
								<>
									<span className="kn-pill kn-pill-accent font-mono-code truncate max-w-[240px]">
										{ws.activeFileName || ws.descriptor.format.toUpperCase()}
									</span>
									<span className="kn-pill font-mono-code">
										{ws.descriptor.rowCount.toLocaleString()}{" "}
										{tr(ws.locale, "dòng", "rows")} ·{" "}
										{ws.descriptor.columns.length}{" "}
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
											className="kn-pill kn-pill-mint"
											data-testid="topbar-verified-pill"
										>
											✓ {tr(ws.locale, "Đã kiểm chứng", "Verified")}:{" "}
											{ws.manifest.verifiedRowCount.toLocaleString()}
										</span>
									) : ws.previewReport ? (
										<span
											className="kn-pill kn-pill-warn"
											data-testid="topbar-gate-pill"
										>
											GATE: APPROVE
										</span>
									) : null}
								</>
							) : null}
						</div>

						<div className="flex items-center gap-2">
							{ws.busyLabel ? (
								<span
									className="kn-pill kn-pill-accent"
									role="status"
									aria-live="polite"
								>
									<span
										className="inline-block w-2 h-2 rounded-full animate-pulse"
										style={{ background: "var(--color-secondary)" }}
									/>
									{ws.busyLabel}
								</span>
							) : null}

							{ws.descriptor && ws.stage === "import" ? (
								<button
									type="button"
									className="kn-btn kn-btn-primary"
									onClick={() => ws.setStage("plan")}
									data-testid="goto-plan-btn"
								>
									<ArcaneIcon name="crystal-wand" size={14} />
									{tr(ws.locale, "Vào Quy trình", "Open Pipeline")}
								</button>
							) : null}

							{ws.descriptor && ws.stage === "plan" ? (
								<button
									type="button"
									className="kn-btn kn-btn-primary"
									onClick={() => void ws.approveAndRun(false)}
									disabled={Boolean(ws.busyLabel)}
									data-testid="run-verified-btn"
								>
									<ArcaneIcon name="power-lightning" size={14} />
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
									<ArcaneIcon name="magic-potion" size={14} />
									{tr(ws.locale, "Sang Xuất dữ liệu", "Export Results")}
								</button>
							) : null}
						</div>
					</header>

					{ws.statusBanner ? (
						<div
							role="status"
							aria-live="polite"
							data-testid="workspace-status-banner"
							className="px-4 py-2 text-[12.5px] font-semibold flex items-center justify-between gap-3 border-b"
							style={{
								background:
									ws.statusBanner.kind === "error"
										? "var(--color-error-aura)"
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
								className="text-[11px] opacity-80 hover:opacity-100"
								aria-label={tr(ws.locale, "Đóng thông báo", "Dismiss")}
							>
								✕
							</button>
						</div>
					) : null}

					<main className="kn-workspace-body">{children}</main>
				</div>
			</div>
		</div>
	);
}
