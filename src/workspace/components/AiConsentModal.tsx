import { useEffect, useRef } from "react";
import type { WorkspaceController } from "../controller/useDataFlowWorkspace.ts";
import { tr } from "../i18n.ts";
import { ArcaneIcon } from "../vfx/ArcaneIcon.tsx";

export interface AiConsentModalProps {
	ws: WorkspaceController;
}

export function AiConsentModal({ ws }: AiConsentModalProps) {
	const dialogRef = useRef<HTMLDialogElement | null>(null);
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

	return (
		<dialog
			ref={dialogRef}
			className="kn-dialog"
			data-testid="ai-consent-dialog"
			onCancel={(e) => {
				e.preventDefault();
				ws.setPendingAiConsent(null);
			}}
		>
			<div className="p-5 flex flex-col gap-3.5 w-[560px] max-w-full">
				<div className="flex items-start justify-between gap-3">
					<div className="flex items-center gap-2.5">
						<ArcaneIcon
							name="magic-shield"
							size={20}
							style={{ color: "var(--color-secondary-ink)" }}
						/>
						<div>
							<h2 className="text-[15px] font-extrabold m-0">
								{tr(
									ws.locale,
									"Duyệt Payload Ẩn Danh Trước Khi Gửi AI Gateway",
									"Review Anonymized Payload Before AI Gateway",
								)}
							</h2>
							<span className="kn-pill kn-pill-mint mt-1">
								0 Raw Data · Only Aliases (p1..p40)
							</span>
						</div>
					</div>
					<button
						type="button"
						className="kn-btn kn-btn-sm"
						onClick={() => ws.setPendingAiConsent(null)}
					>
						✕
					</button>
				</div>

				<p
					className="text-[12.5px] m-0"
					style={{ color: "var(--color-text-secondary)" }}
				>
					{tr(
						ws.locale,
						"Dữ liệu thô, tên tệp và tiêu đề cột gốc được thay bằng bí danh ẩn p1..p40. Dưới đây là chính xác những gì được phép gửi:",
						"Raw cells, file names and original column labels are stripped and replaced by p1..p40 aliases. Inspect exact outbound JSON below:",
					)}
				</p>

				<pre
					className="p-3 rounded-xl border text-[11px] font-mono-code max-h-[240px] overflow-auto m-0"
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
						className="kn-btn kn-btn-primary"
						data-testid="ai-consent-confirm-btn"
						onClick={() => void ws.confirmAiConsentAndSend()}
					>
						<ArcaneIcon name="sparkles" size={15} />
						{tr(
							ws.locale,
							"Chấp thuận & Tạo Đề Xuất",
							"Approve & Generate Proposal",
						)}
					</button>
				</div>
			</div>
		</dialog>
	);
}
