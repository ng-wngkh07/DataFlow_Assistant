import { useEffect, useRef, useState } from "react";
import { tr } from "../i18n.ts";

export function DocumentReview({
	excerpt,
	locale,
}: {
	excerpt: string;
	locale: "vi" | "en";
}) {
	const [message, setMessage] = useState("");
	const [busy, setBusy] = useState(false);
	const controller = useRef<AbortController | null>(null);
	useEffect(() => () => controller.current?.abort(), []);
	const check = async () => {
		if (controller.current) return;
		const abort = new AbortController();
		controller.current = abort;
		setBusy(true);
		setMessage("");
		try {
			const res = await fetch("/api/bridge/study-agent/review-excerpt", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				redirect: "error",
				signal: AbortSignal.any([abort.signal, AbortSignal.timeout(45000)]),
				body: JSON.stringify({ version: 1, excerpt }),
			});
			if (!res.ok) throw new Error();
			const result = await res.json();
			const issues = new Map([
				["ocr", tr(locale, "Ký tự có thể nhận sai", "Possible OCR error")],
				["duplicate", tr(locale, "Nội dung có thể lặp", "Possible duplicate")],
				[
					"inconsistent",
					tr(locale, "Thông tin có thể mâu thuẫn", "Possible inconsistency"),
				],
				[
					"truncated",
					tr(locale, "Nội dung có thể bị cắt", "Possible truncation"),
				],
			]);
			const line = excerpt.split("\n")[result.line - 1];
			if (
				result.version !== 1 ||
				!line ||
				!Number.isInteger(result.line) ||
				(!issues.has(result.issue) && result.issue !== "none")
			)
				throw new Error();
			setMessage(
				result.issue === "none"
					? tr(
							locale,
							"Model chưa tìm thấy điểm bất thường trong phần xem trước.",
							"No issue identified in this preview.",
						)
					: issues.get(result.issue) +
							" · #" +
							result.line +
							" · " +
							line.slice(0, 180),
			);
		} catch {
			setMessage(
				tr(
					locale,
					"Chưa nhận được đánh giá AI hợp lệ.",
					"No valid AI review received.",
				),
			);
		} finally {
			controller.current = null;
			setBusy(false);
		}
	};
	return (
		<div className="flex flex-col gap-2 text-xs">
			<button
				className="kn-btn"
				type="button"
				disabled={busy}
				data-testid="check-excerpt"
				onClick={() => void check()}
			>
				{busy
					? tr(locale, "Đang đối chiếu…", "Checking…")
					: tr(
							locale,
							"Gửi phần xem trước cho Study-Agent MLX trên máy chủ để tìm một lỗi",
							"Send preview to server-side Study-Agent MLX to identify one possible issue",
						)}
			</button>
			{message && (
				<p role="status" className="break-words">
					{message}
				</p>
			)}
		</div>
	);
}
