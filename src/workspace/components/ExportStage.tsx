import type { ExportFormatId } from "../controller/types.ts";
import type { WorkspaceController } from "../controller/useDataFlowWorkspace.ts";
import { tr } from "../i18n.ts";
import { ArcaneIcon } from "../vfx/ArcaneIcon.tsx";
import { ChibiGhostAvatar } from "../vfx/ChibiGhostAvatar.tsx";
import { LocalHistory } from "./LocalHistory.tsx";

export interface ExportStageProps {
	ws: WorkspaceController;
}

const FORMAT_CARDS: Array<{
	format: ExportFormatId;
	ext: string;
	titleVi: string;
	titleEn: string;
	descVi: string;
	descEn: string;
	badge: string;
}> = [
	{
		format: "xlsx",
		ext: ".XLSX",
		titleVi: "Bảng tính Excel Kiểm Chứng",
		titleEn: "Verified Excel Workbook",
		descVi:
			"Bảo toàn kiểu số thập phân/nguyên chuẩn, tự tách nhiều sheet nếu vượt giới hạn dòng Excel.",
		descEn: "Preserves typed numeric/boolean cells cleanly across worksheets.",
		badge: "100% Verified Rows",
	},
	{
		format: "csv",
		ext: ".CSV",
		titleVi: "CSV Chuẩn UTF-8 & Khử Công Thức",
		titleEn: "Formula-Safe UTF-8 CSV",
		descVi:
			"Kèm BOM UTF-8 cho tiếng Việt chuẩn và tự động vô hiệu hóa tiền tố (=, +, @) chống CSV injection.",
		descEn:
			"Includes UTF-8 BOM and spreadsheet formula neutralization for (=, +, @) cells.",
		badge: "Formula-Safe",
	},
	{
		format: "json",
		ext: ".JSON",
		titleVi: "JSON Canonical Mảng Đối Tượng",
		titleEn: "Canonical JSON Array",
		descVi:
			"Giữ nguyên chuỗi mã số 0 đứng đầu ('0001') và số nguyên lớn chính xác theo bảng kiểm chứng.",
		descEn:
			"Preserves leading-zero IDs and exact numeric lexemes matching verified manifest.",
		badge: "Schema Fidelity",
	},
	{
		format: "html",
		ext: ".HTML",
		titleVi: "Báo Cáo Tĩnh Offline Độc Lập",
		titleEn: "Standalone Offline HTML Report",
		descVi:
			"Tài liệu xem độc lập không cần kết nối mạng, nhúng tóm tắt kiểm toán và mẫu dữ liệu sạch.",
		descEn:
			"Zero-network standalone HTML report with health audit and clean preview rows.",
		badge: "Zero CDN",
	},
];

export function ExportStage({ ws }: ExportStageProps) {
	const manifest = ws.manifest;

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
						"Cần hoàn tất bước Duyệt & Chạy kiểm chứng trước khi xuất",
						"Approve & Run Verified Pipeline before exporting",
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

	const rejectedSteps = manifest.stepEffects.filter(
		(e) => e.removedRowCount > 0,
	);

	return (
		<div className="flex-1 min-h-0 overflow-y-auto p-5 flex flex-col gap-5">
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
							{tr(
								ws.locale,
								"Xuất Dữ Liệu Đã Kiểm Chứng Độc Lập",
								"Export Independently Verified Artifacts",
							)}
						</h1>
						<p
							className="text-[12.5px] m-0 mt-0.5"
							style={{ color: "var(--color-text-secondary)" }}
						>
							{tr(
								ws.locale,
								`Sẵn sàng xuất toàn bộ ${manifest.verifiedRowCount.toLocaleString()} dòng sạch (mã chạy ${manifest.runId}).`,
								`Ready to export all ${manifest.verifiedRowCount.toLocaleString()} clean rows (run ${manifest.runId}).`,
							)}
						</p>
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

			<section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
				{FORMAT_CARDS.map((card) => {
					const allowed = manifest.availableFormats.includes(card.format);
					return (
						<div
							key={card.format}
							data-testid={`export-card-${card.format}`}
							className="kn-card p-4 flex flex-col justify-between gap-3"
						>
							<div className="flex flex-col gap-2">
								<div className="flex items-center justify-between gap-2">
									<span className="text-[15px] font-extrabold font-mono-code">
										{card.ext}
									</span>
									<span className="kn-pill kn-pill-mint">{card.badge}</span>
								</div>
								<div className="font-bold text-[13px]">
									{ws.locale === "vi" ? card.titleVi : card.titleEn}
								</div>
								<p
									className="text-[12px] m-0"
									style={{ color: "var(--color-text-secondary)" }}
								>
									{ws.locale === "vi" ? card.descVi : card.descEn}
								</p>
							</div>

							<button
								type="button"
								disabled={!allowed || Boolean(ws.busyLabel)}
								data-testid={`export-btn-${card.format}`}
								onClick={() => void ws.exportVerified(card.format)}
								className="kn-btn kn-btn-primary w-full"
							>
								<ArcaneIcon name="magic-potion" size={14} />
								{tr(ws.locale, `Tải tệp ${card.ext}`, `Download ${card.ext}`)}
							</button>
						</div>
					);
				})}
			</section>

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

			<LocalHistory ws={ws} />
		</div>
	);
}
