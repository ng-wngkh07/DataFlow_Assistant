import { useEffect, useState } from "react";
import {
	type HistoryItem,
	type HistorySession,
	historyFile,
	historyItems,
	unlockHistory,
} from "../../storage/history.ts";

export function LocalHistory({
	session,
	onUnlock,
	revision,
	busy,
	vi,
}: {
	session: HistorySession | null;
	onUnlock: (s: HistorySession) => void;
	revision: number;
	busy: boolean;
	vi: boolean;
}) {
	const [name, setName] = useState(""),
		[password, setPassword] = useState(""),
		[items, setItems] = useState<HistoryItem[]>([]),
		[message, setMessage] = useState(""),
		[working, setWorking] = useState(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: Every committed export must refresh the encrypted catalog.
	useEffect(() => {
		let current = true;
		if (session)
			historyItems(session)
				.then((result) => {
					if (current) setItems(result);
				})
				.catch(() => {
					if (current)
						setMessage(
							vi ? "Không đọc được lịch sử." : "History is unavailable.",
						);
				});
		return () => {
			current = false;
		};
	}, [session, revision, vi]);
	async function login(create: boolean) {
		setWorking(true);
		setMessage("");
		try {
			onUnlock(await unlockHistory(name, password, create));
			setPassword("");
		} catch {
			setMessage(
				vi
					? create
						? "Không thể tạo tài khoản. Dùng tên mới và mật khẩu ít nhất 12 ký tự."
						: "Không mở được lịch sử. Kiểm tra tài khoản, mật khẩu và trình duyệt."
					: "Unable to open account. For registration use a new name and at least 12 password characters.",
			);
		} finally {
			setWorking(false);
		}
	}
	async function download(item: HistoryItem) {
		if (!session) return;
		setWorking(true);
		try {
			const url = URL.createObjectURL(await historyFile(session, item.id));
			const link = document.createElement("a");
			link.href = url;
			link.download = item.name;
			link.click();
			setTimeout(() => URL.revokeObjectURL(url), 30000);
		} catch {
			setMessage(
				vi ? "Không giải mã được tệp." : "Unable to decrypt the file.",
			);
		} finally {
			setWorking(false);
		}
	}
	return (
		<details className="df-card p-3">
			<summary>
				{vi ? "Lịch sử trên máy này" : "History on this device"}
			</summary>
			{session ? (
				<>
					<p>{session.account}</p>
					<button
						className="df-control"
						type="button"
						disabled={working || busy}
						onClick={() => {
							session.db.close();
							location.reload();
						}}
					>
						{vi ? "Khóa và đóng phiên" : "Lock and close session"}
					</button>
					{items.length === 0 && (
						<p>{vi ? "Chưa có tệp đã xuất." : "No exports yet."}</p>
					)}
					<ul>
						{items.map((item) => (
							<li key={item.id}>
								<button
									className="df-control"
									type="button"
									disabled={busy || working}
									onClick={() => void download(item)}
								>
									{item.source} · {item.name} ·{" "}
									{new Date(item.date).toLocaleString()}
								</button>
							</li>
						))}
					</ul>
				</>
			) : (
				<>
					<p>
						{vi
							? "Đăng nhập để tự lưu bản CSV và XLSX đã xuất trong trình duyệt này. Xóa dữ liệu trang hoặc mất mật khẩu sẽ mất quyền truy cập."
							: "Sign in to save exported CSV and XLSX files in this browser. Clearing site data or losing the password removes access."}
					</p>
					<label>
						{vi ? "Tên tài khoản cục bộ" : "Local account"}{" "}
						<input
							value={name}
							maxLength={100}
							onChange={(e) => setName(e.target.value)}
						/>
					</label>
					<label>
						{vi ? "Mật khẩu" : "Password"}{" "}
						<input
							type="password"
							autoComplete="off"
							value={password}
							onChange={(e) => setPassword(e.target.value)}
						/>
					</label>
					<button
						className="df-control"
						type="button"
						disabled={busy || working}
						onClick={() => void login(false)}
					>
						{vi ? "Đăng nhập" : "Sign in"}
					</button>
					<button
						className="df-control"
						type="button"
						disabled={busy || working}
						onClick={() => void login(true)}
					>
						{vi ? "Tạo tài khoản" : "Create account"}
					</button>
				</>
			)}
			{message && <p role="alert">{message}</p>}
		</details>
	);
}
