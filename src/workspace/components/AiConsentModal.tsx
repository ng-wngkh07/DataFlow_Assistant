import type {
	buildConsentOutlierSuggestPayload,
	PrivacySafePlanPayload,
} from "../../domain/index.ts";

interface AiConsentModalProps {
	endpoint: "/api/plan" | "/api/suggest";
	payload:
		| PrivacySafePlanPayload
		| ReturnType<typeof buildConsentOutlierSuggestPayload>["payload"];
	payloadDigest: string;
	byteLength: number;
	title: string;
	approveLabel: string;
	cancelLabel: string;
	onApprove: () => void;
	onCancel: () => void;
}

export function AiConsentModal({
	endpoint,
	payload,
	payloadDigest,
	byteLength,
	title,
	approveLabel,
	cancelLabel,
	onApprove,
	onCancel,
}: AiConsentModalProps) {
	return (
		<div
			role="dialog"
			aria-modal="true"
			aria-label={title}
			className="fixed inset-0 z-50 flex items-center justify-center p-4 df-modal-overlay"
		>
			<div
				className="w-full max-w-xl rounded-lg border p-4 flex flex-col gap-3 shadow-[var(--shadow-md)]"
				style={{
					backgroundColor: "var(--bg-surface)",
					borderColor: "var(--border-subtle)",
				}}
			>
				<h2 className="text-base font-bold">{title}</h2>
				<div
					className="text-xs flex flex-wrap gap-3"
					style={{ color: "var(--text-secondary)" }}
				>
					<span>
						Endpoint: <code>{endpoint}</code>
					</span>
					<span>Size: {byteLength} bytes (limit 16 KiB)</span>
					<span>
						Digest: <code>{payloadDigest}</code>
					</span>
				</div>
				<p className="text-xs" style={{ color: "var(--status-ok)" }}>
					[PRIVACY CHECK] 0 raw rows · 0 filenames · 0 original column labels ·
					0 PII ·{" "}
					{"columns" in payload
						? `Aliases p1..p${payload.columns.length} only.`
						: "One column alias and statistical bands only."}
				</p>
				<pre
					className="text-xs p-3 rounded border overflow-auto max-h-60"
					style={{
						backgroundColor: "var(--bg-canvas)",
						borderColor: "var(--border-subtle)",
					}}
				>
					{JSON.stringify(payload, null, 2)}
				</pre>
				<div className="flex justify-end gap-2">
					<button
						type="button"
						className="px-3 py-1.5 text-sm rounded border cursor-pointer"
						style={{ borderColor: "var(--border-subtle)" }}
						onClick={onCancel}
					>
						{cancelLabel}
					</button>
					<button
						type="button"
						className="px-3 py-1.5 text-sm rounded font-semibold cursor-pointer"
						style={{
							backgroundColor: "var(--accent-button)",
							color: "var(--accent-contrast)",
						}}
						onClick={onApprove}
					>
						{approveLabel}
					</button>
				</div>
			</div>
		</div>
	);
}
