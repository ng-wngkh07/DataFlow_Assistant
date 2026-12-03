import { useState } from "react";
import {
	type HistoryItem,
	type HistorySession,
	historyFile,
	historyItems,
	rememberExport,
	unlockHistory,
} from "../../storage/history.ts";
import type { WorkspaceController } from "../controller/useDataFlowWorkspace.ts";
import { tr } from "../i18n.ts";
import { ArcaneIcon } from "../vfx/ArcaneIcon.tsx";

export interface LocalHistoryProps {
	ws: WorkspaceController;
}

export function LocalHistory({ ws }: LocalHistoryProps) {
	const [accountName, setAccountName] = useState("kn-local-vault");
	const [passphrase, setPassphrase] = useState("");
	const [session, setSession] = useState<HistorySession | null>(null);
	const [items, setItems] = useState<HistoryItem[]>([]);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);

	const handleUnlock = async (createMode: boolean) => {
		setErrorMsg(null);
		try {
			const s = await unlockHistory(accountName, passphrase, createMode);
			setSession(s);
			setItems(await historyItems(s));
		} catch {
			setErrorMsg(
				tr(
					ws.locale,
					"Sai thông tin hoặc mật khẩu tạo mới cần tối thiểu 12 ký tự.",
					"Invalid credentials or new vault passphrase must be at least 12 characters.",
				),
			);
		}
	};

	const handleSaveLatest = async () => {
		if (!session || !ws.latestExportBytes) return;
		const bufCopy = new Uint8Array(ws.latestExportBytes.bytes.byteLength);
		bufCopy.set(ws.latestExportBytes.bytes);
		await rememberExport(
			session,
			ws.latestExportBytes.name,
			ws.latestExportBytes.source,
			bufCopy,
		);
		setItems(await historyItems(session));
	};

	const handleDownloadArchived = async (item: HistoryItem) => {
		if (!session) return;
		const blob = await historyFile(session, item.id);
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = item.name;
		document.body.appendChild(a);
		a.click();
		a.remove();
		window.setTimeout(() => URL.revokeObjectURL(url), 1500);
	};

	return (
		<section className="kn-card p-4 flex flex-col gap-3">
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<div className="flex items-center gap-2">
					<ArcaneIcon
						name="magic-shield"
						size={18}
						style={{ color: "var(--color-secondary-ink)" }}
					/>
					<div>
						<h3 className="text-[13.5px] font-bold m-0">
							{tr(
								ws.locale,
								"Kho Lưu Trữ Mã Hóa AES-256-GCM Tại Máy",
								"Encrypted Local Vault (AES-256-GCM)",
							)}
						</h3>
						<p
							className="text-[11.5px] m-0"
							style={{ color: "var(--color-text-secondary)" }}
						>
							{tr(
								ws.locale,
								"Lưu bản xuất sạch vào IndexedDB được mã hóa bằng mật khẩu riêng (PBKDF2 600k vòng).",
								"Persist verified exports into IndexedDB sealed with PBKDF2 + AES-GCM.",
							)}
						</p>
					</div>
				</div>
				{session ? (
					<span className="kn-pill kn-pill-success">
						✓ {tr(ws.locale, "Đã mở khóa", "Unlocked")}: {session.account}
					</span>
				) : null}
			</div>

			{!session ? (
				<div className="grid grid-cols-1 md:grid-cols-4 gap-2 items-center">
					<input
						type="text"
						value={accountName}
						onChange={(e) => setAccountName(e.target.value)}
						placeholder="Vault ID"
						className="px-3 py-1.5 rounded-lg border text-[12.5px]"
						style={{ background: "var(--color-surface)" }}
					/>
					<input
						type="password"
						value={passphrase}
						onChange={(e) => setPassphrase(e.target.value)}
						placeholder={tr(
							ws.locale,
							"Mật khẩu (>= 12 ký tự nếu tạo mới)",
							"Passphrase (12+ chars to create)",
						)}
						className="px-3 py-1.5 rounded-lg border text-[12.5px] md:col-span-2"
						style={{ background: "var(--color-surface)" }}
					/>
					<div className="flex gap-2">
						<button
							type="button"
							className="kn-btn kn-btn-mint flex-1"
							onClick={() => void handleUnlock(false)}
						>
							{tr(ws.locale, "Mở khóa", "Unlock")}
						</button>
						<button
							type="button"
							className="kn-btn flex-1"
							onClick={() => void handleUnlock(true)}
						>
							{tr(ws.locale, "Tạo kho", "Create")}
						</button>
					</div>
				</div>
			) : (
				<div className="flex flex-col gap-2.5">
					<div className="flex items-center justify-between gap-2 flex-wrap">
						<button
							type="button"
							className="kn-btn kn-btn-primary"
							disabled={!ws.latestExportBytes}
							onClick={() => void handleSaveLatest()}
						>
							{tr(
								ws.locale,
								ws.latestExportBytes
									? `Lưu bản vừa xuất (${ws.latestExportBytes.name})`
									: "Hãy xuất một tệp trước để lưu vào kho",
								ws.latestExportBytes
									? `Seal latest export (${ws.latestExportBytes.name})`
									: "Export a file first to seal into vault",
							)}
						</button>
						<button
							type="button"
							className="kn-btn kn-btn-sm"
							onClick={() => {
								session.db.close();
								setSession(null);
								setItems([]);
							}}
						>
							{tr(ws.locale, "Khóa lại", "Lock Vault")}
						</button>
					</div>

					{items.length > 0 ? (
						<div className="grid grid-cols-1 md:grid-cols-2 gap-2">
							{items.map((item) => (
								<div
									key={item.id}
									className="p-2.5 rounded-xl border flex items-center justify-between gap-2"
									style={{ background: "var(--color-surface)" }}
								>
									<div className="min-w-0">
										<div className="font-mono-code font-bold text-[12px] truncate">
											{item.name}
										</div>
										<div
											className="text-[11px] truncate"
											style={{ color: "var(--color-text-secondary)" }}
										>
											{item.source} · {new Date(item.date).toLocaleString()}
										</div>
									</div>
									<button
										type="button"
										className="kn-btn kn-btn-sm kn-btn-mint"
										onClick={() => void handleDownloadArchived(item)}
									>
										{tr(ws.locale, "Tải", "Download")}
									</button>
								</div>
							))}
						</div>
					) : (
						<p
							className="text-[12px] m-0"
							style={{ color: "var(--color-text-secondary)" }}
						>
							{tr(ws.locale, "Kho đang trống.", "Vault is empty.")}
						</p>
					)}
				</div>
			)}

			{errorMsg ? (
				<div
					className="text-[12px] font-semibold"
					style={{ color: "var(--color-error-ink)" }}
				>
					{errorMsg}
				</div>
			) : null}
		</section>
	);
}
