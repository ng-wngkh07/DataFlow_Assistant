import { ShieldCheck, Sparkles, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { AI_MAX_PAYLOAD_BYTES } from "../controller/ai-consent-flow.ts";
import type { WorkspaceController } from "../controller/useDataFlowWorkspace.ts";
import { tr } from "../i18n.ts";

export interface AiConsentModalProps {
	ws: WorkspaceController;
}

export function AiConsentModal({ ws }: AiConsentModalProps) {
	const dialogRef = useRef<HTMLDialogElement | null>(null);
	const pressedOutsideRef = useRef(false);
	const consent = ws.pendingAiConsent;

	useEffect(() => {
		const dlg = dialogRef.current;
		if (!dlg) return;
		if (consent && !dlg.open) {
			dlg.showModal();
		} else if (!consent && dlg.open) {
			dlg.close();
		}
	}, [consent]);

	if (!consent) return null;
	const overBudget = consent.byteLength > AI_MAX_PAYLOAD_BYTES;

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

	return (
		<dialog
			ref={dialogRef}
			className="kn-dialog"
			aria-labelledby="ai-consent-title"
			data-testid="ai-consent-dialog"
			onCancel={(e) => {
				e.preventDefault();
				ws.setPendingAiConsent(null);
			}}
			onPointerDown={(e) => {
				pressedOutsideRef.current = isOutsideDialog(e);
			}}
			onPointerUp={(e) => {
				if (pressedOutsideRef.current && isOutsideDialog(e)) {
					ws.setPendingAiConsent(null);
				}
				pressedOutsideRef.current = false;
			}}
		>
			<div className="p-5 flex flex-col gap-3.5 w-[560px] max-w-full">
				<div className="flex items-start justify-between gap-3">
					<div className="flex items-start gap-2.5">
						<span
							className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
							style={{
								background: "var(--color-secondary-soft)",
								color: "var(--color-secondary-ink)",
							}}
						>
							<ShieldCheck size={18} />
						</span>
						<div>
							<h1 id="ai-consent-title" className="text-[15px] font-bold m-0">
								{consent.kind === "export_dashboard"
									? tr(
											ws.locale,
											"Duyệt Schema Ẩn Danh Cho Export Dashboard AI",
											"Review Anonymized Verified Schema For Export Dashboard",
										)
									: tr(
											ws.locale,
											"Duyệt Payload Ẩn Danh Trước Khi Gửi AI Gateway",
											"Review Anonymized Payload Before AI Gateway",
										)}
							</h1>
							<div className="flex flex-wrap gap-1.5 mt-1.5">
								<span className="kn-pill kn-pill-mint">
									0 Raw Data · Aliases p1..p40
								</span>
								<span className="kn-pill font-mono-code">
									POST {consent.endpoint}
								</span>
								<span
									className={`kn-pill font-mono-code ${overBudget ? "kn-pill-warn" : ""}`}
								>
									{consent.byteLength.toLocaleString()} /{" "}
									{AI_MAX_PAYLOAD_BYTES.toLocaleString()} B · #
									{consent.payloadDigest.slice(0, 8)}
								</span>
								{consent.runId ? (
									<span className="kn-pill kn-pill-accent font-mono-code">
										Verified Run: {consent.runId}
									</span>
								) : null}
							</div>
						</div>
					</div>
					<button
						type="button"
						className="kn-btn kn-btn-sm kn-btn-ghost px-1.5"
						onClick={() => ws.setPendingAiConsent(null)}
						aria-label={tr(ws.locale, "Đóng", "Close")}
					>
						<X size={15} />
					</button>
				</div>

				<p
					className="text-[12.5px] m-0"
					style={{ color: "var(--color-text-secondary)" }}
				>
					{tr(
						ws.locale,
						"Dữ liệu thô, tên tệp và tiêu đề cột gốc được thay bằng bí danh ẩn p1..p40. Dưới đây là chính xác DTO JSON sẽ gửi tới máy chủ biên:",
						"Raw cells, file names and original column labels are stripped and replaced by p1..p40 aliases. Exact outbound JSON POST body:",
					)}
				</p>

				{overBudget ? (
					<div
						className="p-2.5 rounded-lg border text-[12px]"
						style={{
							background: "var(--color-error-soft)",
							color: "var(--color-error-ink)",
							borderColor: "var(--color-error)",
						}}
					>
						{tr(
							ws.locale,
							"Payload vượt quá giới hạn 16 KiB nên không thể gửi qua AI Gateway.",
							"Outbound DTO exceeds the 16 KiB AI Gateway body limit.",
						)}
					</div>
				) : null}

				<pre
					data-testid="ai-consent-payload-preview"
					className="p-3 rounded-lg border text-[11px] font-mono-code max-h-[240px] overflow-auto m-0"
					style={{ background: "var(--color-card)" }}
				>
					{JSON.stringify(consent.previewPayload, null, 2)}
				</pre>

				<div className="flex items-center justify-end gap-2 pt-2 border-t">
					<button
						type="button"
						className="kn-btn"
						onClick={() => ws.setPendingAiConsent(null)}
					>
						{tr(ws.locale, "Hủy", "Cancel")}
					</button>
					<button
						type="button"
						disabled={overBudget}
						className="kn-btn kn-btn-primary"
						data-testid="ai-consent-confirm-btn"
						onClick={() => void ws.confirmAiConsentAndSend()}
					>
						<Sparkles size={15} />
						{consent.kind === "export_dashboard"
							? tr(
									ws.locale,
									"Chấp thuận & Tạo Dashboard",
									"Approve & Build Dashboard",
								)
							: tr(
									ws.locale,
									"Chấp thuận & Gửi AI Gateway",
									"Approve & Send to AI Gateway",
								)}
					</button>
				</div>
			</div>
		</dialog>
	);
}
