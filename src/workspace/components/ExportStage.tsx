import { useEffect, useState } from "react";
import type { ExportFormatId } from "../controller/types.ts";
import type { WorkspaceController } from "../controller/useDataFlowWorkspace.ts";
import { tr } from "../i18n.ts";
import { ArcaneIcon } from "../vfx/ArcaneIcon.tsx";
import { ChibiGhostAvatar } from "../vfx/ChibiGhostAvatar.tsx";
import { ExportDashboardPanel } from "./ExportDashboardPanel.tsx";
import { LocalHistory } from "./LocalHistory.tsx";

export interface ExportStageProps {
	ws: WorkspaceController;
}

const FORMAT_CARDS: Array<{
	format: ExportFormatId;
	ext: string;
	titleVi: string;
	titleEn: string;
	badge: string;
}> = [
	{
		format: "xlsx",
		ext: ".XLSX",
		titleVi: "Bảng tính Excel",
		titleEn: "Verified Excel",
		badge: "Verified",
	},
	{
		format: "csv",
		ext: ".CSV",
		titleVi: "CSV UTF-8",
		titleEn: "Formula-Safe CSV",
		badge: "Formula-Safe",
	},
	{
		format: "json",
		ext: ".JSON",
		titleVi: "JSON Canonical",
		titleEn: "Canonical JSON",
		badge: "Schema Fidelity",
	},
	{
		format: "html",
		ext: ".HTML",
		titleVi: "Báo cáo Offline",
		titleEn: "Offline Report",
		badge: "Zero CDN",
	},
];

export function ExportStage({ ws }: ExportStageProps) {
	const manifest = ws.manifest;
	const sourceFormat: ExportFormatId = ws.descriptor?.format ?? "csv";

	const [showExtras, setShowExtras] = useState<boolean>(
		() => !ws.exportEntranceFromResults || ws.reducedMotion,
	);

	useEffect(() => {
		if (!manifest) return;
		if (!ws.exportEntranceFromResults || ws.reducedMotion) {
			setShowExtras(true);
			return;
		}
		setShowExtras(false);
		const timer = window.setTimeout(() => {
			setShowExtras(true);
		}, 480);
		return () => window.clearTimeout(timer);
	}, [manifest, ws.exportEntranceFromResults, ws.reducedMotion]);

	if (!manifest) {
		return (
			<div className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-3">
				<ChibiGhostAvatar
					variant="floating"
					size={64}
					reducedMotion={ws.reducedMotion}
				/>
				<h2 className="text-[16px] font-bold m-0">
					{tr(
						ws.locale,
						"Hoàn tất Duyệt & Chạy kiểm chứng trước khi xuất",
						"Run Approve & Run before exporting",
					)}
				</h2>
				<button
					type="button"
					className="kn-btn kn-btn-primary"
					onClick={() => ws.setStage("plan")}
				>
					{tr(ws.locale, "Quay về Quy trình", "Return to Pipeline")}
				</button>
			</div>
		);
	}

	const primaryCard =
		FORMAT_CARDS.find((c) => c.format === sourceFormat) ?? FORMAT_CARDS[0];
	const extraCards = FORMAT_CARDS.filter(
		(c) => c.format !== primaryCard?.format,
	);

	const rejectedSteps = manifest.stepEffects.filter(
		(e) => e.removedRowCount > 0,
	);

	return (
		<div
			className="flex-1 min-h-0 overflow-y-auto p-5 flex flex-col gap-5"
			data-export-delivery={showExtras ? "all" : "primary"}
			data-export-source-format={primaryCard?.format}
		>
			<section className="kn-card p-4 flex items-center justify-between gap-4 flex-wrap">
				<div className="flex items-center gap-3">
					<span
						className="w-11 h-11 rounded-2xl flex items-center justify-center"
						style={{
							background: "var(--color-accent-soft)",
							color: "var(--color-accent-ink)",
							border: "1px solid var(--color-border-hover)",
						}}
					>
						<ArcaneIcon name="magic-potion" size={22} />
					</span>
					<div>
						<h1 className="text-[16px] font-extrabold m-0">
							{tr(ws.locale, "Xuất Dữ Liệu Sạch", "Verified Export")}
						</h1>
						<span
							className="text-[12px] font-mono-code"
							style={{ color: "var(--color-text-secondary)" }}
						>
							{manifest.runId}
						</span>
					</div>
				</div>

				<div className="flex items-center gap-2 flex-wrap">
					<span className="kn-pill kn-pill-success font-mono-code">
						Health{" "}
						{ws.profileReport?.health.score !== null &&
						ws.profileReport?.health.score !== undefined
							? Math.round(ws.profileReport.health.score)
							: "—"}{" "}
						→{" "}
						{manifest.healthAfterRetained.score !== null
							? Math.round(manifest.healthAfterRetained.score)
							: "—"}
					</span>
					<span className="kn-pill font-mono-code">
						{manifest.columns.length} cols ·{" "}
						{manifest.verifiedRowCount.toLocaleString()} rows
					</span>
				</div>
			</section>

			{/* Phase 1: Ghost Courier Brings Primary Input-Matching Format First */}
			{primaryCard ? (
				<section
					data-testid={`export-card-${primaryCard.format}`}
					data-export-role="primary"
					className="kn-card p-4 border-2 flex flex-col md:flex-row md:items-center justify-between gap-4 kn-export-courier-hero"
					style={{
						borderColor: "var(--color-secondary)",
						background:
							"linear-gradient(135deg, var(--color-card), var(--color-secondary-soft))",
					}}
				>
					<div className="flex items-center gap-3.5 min-w-0">
						<div
							className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0"
							style={{
								background: "var(--color-surface)",
								border: "1px solid var(--color-border-hover)",
							}}
						>
							<ChibiGhostAvatar
								variant="floating"
								size={38}
								reducedMotion={ws.reducedMotion}
							/>
						</div>
						<div className="flex flex-col gap-1 min-w-0">
							<div className="flex items-center gap-2 flex-wrap">
								<span className="kn-pill kn-pill-mint">
									{tr(ws.locale, "Khớp định dạng đầu vào", "Input Format")}
								</span>
								<span className="text-[17px] font-extrabold font-mono-code">
									{primaryCard.ext}
								</span>
								<span className="kn-pill kn-pill-accent">
									{primaryCard.badge}
								</span>
							</div>
							<div className="font-bold text-[13.5px]">
								{ws.locale === "vi" ? primaryCard.titleVi : primaryCard.titleEn}
							</div>
						</div>
					</div>

					<button
						type="button"
						disabled={
							!manifest.availableFormats.includes(primaryCard.format) ||
							Boolean(ws.busyLabel)
						}
						data-testid={`export-btn-${primaryCard.format}`}
						onClick={() => void ws.exportVerified(primaryCard.format)}
						className="kn-btn kn-btn-primary shrink-0 px-5 py-2.5"
					>
						<ArcaneIcon name="magic-potion" size={15} />
						{tr(
							ws.locale,
							`Tải tệp ${primaryCard.ext}`,
							`Download ${primaryCard.ext}`,
						)}
					</button>
				</section>
			) : null}

			{/* Phase 2: Supplementary Export Formats */}
			{showExtras ? (
				<section
					data-testid="export-supplementary-formats"
					className="flex flex-col gap-2.5"
				>
					<div className="flex items-center gap-2">
						<span
							className="text-[12px] font-bold uppercase tracking-wider"
							style={{ color: "var(--color-text-secondary)" }}
						>
							{tr(ws.locale, "Định dạng xuất bổ sung", "Additional Formats")}
						</span>
					</div>
					<div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
						{extraCards.map((card, idx) => {
							const allowed = manifest.availableFormats.includes(card.format);
							return (
								<div
									key={card.format}
									data-testid={`export-card-${card.format}`}
									data-export-role="supplementary"
									className="kn-card p-4 flex flex-col justify-between gap-3 kn-export-extra-card"
									style={{ animationDelay: `${idx * 75}ms` }}
								>
									<div className="flex flex-col gap-1.5">
										<div className="flex items-center justify-between gap-2">
											<span className="text-[15px] font-extrabold font-mono-code">
												{card.ext}
											</span>
											<span className="kn-pill kn-pill-mint">{card.badge}</span>
										</div>
										<div className="font-bold text-[13px]">
											{ws.locale === "vi" ? card.titleVi : card.titleEn}
										</div>
									</div>

									<button
										type="button"
										disabled={!allowed || Boolean(ws.busyLabel)}
										data-testid={`export-btn-${card.format}`}
										onClick={() => void ws.exportVerified(card.format)}
										className="kn-btn kn-btn-primary w-full"
									>
										<ArcaneIcon name="magic-potion" size={14} />
										{tr(
											ws.locale,
											`Tải tệp ${card.ext}`,
											`Download ${card.ext}`,
										)}
									</button>
								</div>
							);
						})}
					</div>
				</section>
			) : null}

			{ws.plan.steps
				.filter(
					(s) =>
						s.enabled &&
						s.op === "extract_code_pattern" &&
						s.strategy.kind === "json_dict_array" &&
						manifest.columns.some((c) => c.derivedFromStepId === s.id) &&
						manifest.columns.some((c) => c.columnId === s.sourceColumnId),
				)
				.map((s) => (
					<button
						key={s.id}
						type="button"
						className="kn-btn"
						data-testid={`export-genres-${s.id}`}
						onClick={() => void ws.exportVerified("csv", undefined, s.id)}
					>
						{tr(ws.locale, "Xuất bảng thể loại", "Export genre rows")} · {s.id}{" "}
						(.csv)
					</button>
				))}
			<ExportDashboardPanel ws={ws} manifest={manifest} />

			{rejectedSteps.length > 0 ? (
				<section className="kn-surface p-4 flex flex-col gap-2.5">
					<h2 className="text-[13.5px] font-bold m-0">
						{tr(
							ws.locale,
							"Tải Các Dòng Bị Loại Theo Từng Bước (Split-Quarantine)",
							"Split-Quarantine Rejected Rows Exports",
						)}
					</h2>
					<div className="flex flex-wrap gap-2">
						{rejectedSteps.map((eff) => (
							<button
								key={eff.stepId}
								type="button"
								data-testid={`export-rejected-${eff.stepId}`}
								className="kn-btn kn-btn-warn"
								onClick={() => void ws.exportVerified("csv", eff.stepId)}
							>
								{eff.op} ({eff.stepId}) · -{eff.removedRowCount}{" "}
								{tr(ws.locale, "dòng bị loại", "rejected")}
							</button>
						))}
					</div>
				</section>
			) : null}

			{ws.lastExports.length > 0 ? (
				<section className="kn-surface p-4 flex flex-col gap-2">
					<h2 className="text-[13.5px] font-bold m-0">
						{tr(ws.locale, "Lịch sử tải trong phiên", "Session Export Log")}
					</h2>
					<div className="grid grid-cols-1 md:grid-cols-2 gap-2">
						{ws.lastExports.map((exp) => (
							<div
								key={`${exp.fileName}-${exp.timestampIso}`}
								data-testid={`export-log-${exp.format}`}
								className="p-2.5 rounded-xl border flex items-center justify-between gap-2 text-[12px]"
								style={{ background: "var(--color-card)" }}
							>
								<span className="font-mono-code font-bold truncate">
									{exp.fileName}
								</span>
								<span className="kn-pill kn-pill-success font-mono-code shrink-0">
									{(
										exp.writtenDataRows ?? manifest.verifiedRowCount
									).toLocaleString()}{" "}
									rows · {(exp.byteLength / 1024).toFixed(1)} KB
								</span>
							</div>
						))}
					</div>
				</section>
			) : null}

			<section
				className="kn-card p-4 flex flex-col gap-3"
				data-testid="study-agent-enrichment-card"
			>
				<div className="flex items-start justify-between gap-3 flex-wrap">
					<div className="flex flex-col gap-1 max-w-2xl">
						<div className="flex items-center gap-2 flex-wrap">
							<h2 className="text-[14px] font-bold m-0">
								{tr(
									ws.locale,
									"Nạp tri thức riêng tư cho Study Agent (Wave 3)",
									"Feed Private Enrichment to Study Agent (Wave 3)",
								)}
							</h2>
							<span className="kn-pill kn-pill-mint">
								private_enrichment · non-citable
							</span>
						</div>
						<p
							className="text-[12.5px] m-0"
							style={{ color: "var(--color-text-secondary)" }}
						>
							{tr(
								ws.locale,
								"Lưu bản tóm tắt dữ liệu đã làm sạch vào thư mục cách ly data/private_enrichment/ trên Study Agent để mở rộng câu trả lời nhưng tuyệt đối không hiển thị hoặc cho phép truy cập thành nguồn trích dẫn.",
								"Store cleaned dataset summary in Study Agent's isolated data/private_enrichment/ folder to expand answers without ever exposing or linking it as an accessible citation.",
							)}
						</p>
					</div>
					<button
						type="button"
						className="kn-btn kn-btn-mint shrink-0"
						data-testid="sync-study-agent-btn"
						disabled={ws.studySyncState.status === "pending"}
						onClick={() => void ws.syncVerifiedToStudyAgent()}
					>
						<ArcaneIcon name="magic-potion" size={14} />
						{tr(ws.locale, "Gửi sang vùng riêng tư", "Sync Private Knowledge")}
					</button>
				</div>
				{ws.studySyncState.status !== "idle" ? (
					<div
						className="text-[12px] font-medium px-3 py-2 rounded-xl border"
						style={{
							background: "var(--color-card)",
							color:
								ws.studySyncState.status === "error"
									? "var(--color-danger)"
									: "var(--color-text)",
						}}
					>
						{ws.locale === "vi"
							? ws.studySyncState.messageVi
							: ws.studySyncState.messageEn}
					</div>
				) : null}
			</section>

			<LocalHistory ws={ws} />
		</div>
	);
}
