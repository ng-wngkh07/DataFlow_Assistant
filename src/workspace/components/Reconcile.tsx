import { useEffect, useMemo, useRef, useState } from "react";
import type { MatchTable } from "../../worker/reconcile.worker.ts";
import type { Review } from "../controller/document-reader.ts";
import { tr } from "../i18n.ts";

function group(table: MatchTable, key: number, value: number) {
	const groups = new Map<
		string,
		{ locator: unknown; key: string; value: string }[]
	>();
	for (const r of table.rows) {
		const raw = r.values[key] ?? "";
		const id = raw.trim().normalize("NFC");
		const list = groups.get(id) ?? [];
		list.push({ locator: r.locator, key: raw, value: r.values[value] ?? "" });
		groups.set(id, list);
	}
	return groups;
}
function compare(a: MatchTable, b: MatchTable, picks: number[]) {
	const l = group(a, picks[0] ?? 0, picks[1] ?? 1),
		r = group(b, picks[2] ?? 0, picks[3] ?? 1);
	return Array.from(new Set([...l.keys(), ...r.keys()]), (id) => {
		const left = l.get(id) ?? [],
			right = r.get(id) ?? [];
		const status =
			!id || left.length > 1 || right.length > 1
				? "ambiguous"
				: !left.length || !right.length
					? "missing"
					: !left[0]?.value.trim() || !right[0]?.value.trim()
						? "blank"
						: left[0].value === right[0].value
							? "match"
							: "different";
		return { id, left, right, status } as const;
	});
}
export function Reconcile({
	review,
	locale,
	book,
	anchors,
}: {
	review: Review;
	locale: "vi" | "en";
	book: File | null;
	anchors: string[];
}) {
	const t = (vi: string, en: string) => tr(locale, vi, en);
	const worker = useRef<Worker | null>(null);
	useEffect(() => () => worker.current?.terminate(), []);
	const [tables, set] = useState<[MatchTable, MatchTable] | null>(null);
	const [state, change] = useState("");
	const [picks, pick] = useState([0, 1, 0, 1]);
	function load(file: File) {
		worker.current?.terminate();
		set(null);
		change("…");
		const w = new Worker(
			new URL("../../worker/reconcile.worker.ts", import.meta.url),
			{ type: "module" },
		);
		worker.current = w;
		function finish(data: [MatchTable, MatchTable] | null) {
			w.terminate();
			if (w !== worker.current) return;
			if (!data || data.some((x) => x.columns.length < 2)) {
				change(
					t(
						"Cần hai bảng có tiêu đề và ít nhất hai cột. Kiểm tra định dạng, số trang tính và giới hạn.",
						"Use two tables with headers and at least two columns. Check format, sheet count and limits.",
					),
				);
				return;
			}
			change("");
			set(data);
			pick([0, 1, 0, 1]);
		}
		w.onmessage = (e) => finish(e.data);
		w.onerror = () => finish(null);
		w.postMessage([review.file, file]);
	}
	const results = useMemo(
		() => (tables ? compare(...tables, picks) : []),
		[tables, picks],
	);
	const issues = results.filter((r) => r.status !== "match");
	const labels = {
		missing: t("Thiếu bên đối chiếu", "Missing record"),
		ambiguous: t("Khóa trống hoặc trùng", "Blank or duplicate key"),
		different: t("Khác giá trị", "Different values"),
		blank: t("Trống giá trị", "Blank value"),
		match: t("Khớp", "Match"),
	};
	function download() {
		const link = document.createElement("a");
		link.href = URL.createObjectURL(
			new Blob(
				[
					JSON.stringify({
						version: 1,
						source: review.source,
						details: review.details,
						anchors,
						normalization: "key trim + NFC, exact display values",
						tables: tables?.map(({ name, columns }, i) => ({
							name,
							columns,
							key: picks[i * 2],
							value: picks[i * 2 + 1],
						})),
						labels,
						results,
					}),
				],
				{ type: "application/json" },
			),
		);
		link.download = "comparison.json";
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 10000);
	}
	return (
		<details className="kn-surface p-3 text-sm">
			<summary className="cursor-pointer font-bold">
				{t(
					"Đối chiếu với bảng khác trên máy",
					"Compare with another table locally",
				)}
			</summary>
			<p>
				CSV / XLSX · ≤ 8 MiB · ≤ 20,000{" "}
				{t(
					"dòng. So sánh văn bản, không tự sửa.",
					"rows. Text comparison, no automatic edits.",
				)}
			</p>
			{book && (
				<button type="button" className="kn-btn" onClick={() => load(book)}>
					{book.name}
				</button>
			)}
			<input
				aria-label={t("Bảng đối chiếu", "Reference table")}
				data-testid="reference-table"
				type="file"
				accept=".csv,.xlsx"
				onChange={(e) => {
					const file = e.target.files?.[0];
					if (file) load(file);
					e.target.value = "";
				}}
			/>
			{state}
			{tables && (
				<div className="flex flex-col gap-2">
					{tables.map((table, i) => (
						<div
							className="flex flex-wrap gap-2"
							key={i === 0 ? "left" : "right"}
						>
							{table.name}
							{[t("Khóa", "Key"), t("Giá trị", "Value")].map((label, j) => (
								<label key={label}>
									{label}{" "}
									<select
										className="kn-input"
										value={picks[2 * i + j]}
										onChange={(e) =>
											pick(
												picks.map((v, k) =>
													k === 2 * i + j ? Number(e.target.value) : v,
												),
											)
										}
									>
										{table.columns.map((c, n) => (
											<option key={c} value={n}>
												{c}
											</option>
										))}
									</select>
								</label>
							))}
						</div>
					))}
					{picks[0] === picks[1] || picks[2] === picks[3] ? (
						t("Chọn hai cột khác nhau.", "Choose distinct columns.")
					) : (
						<>
							<strong data-testid="comparison">
								{issues.length} / {results.length}{" "}
								{t("khóa cần kiểm tra", "keys to review")}
							</strong>
							{issues.slice(0, 20).map((row) => (
								<div className="break-words" key={row.id}>
									{labels[row.status]} · {row.id || "∅"} ·{" "}
									{row.left[0]?.value || "∅"} ↔ {row.right[0]?.value || "∅"}
								</div>
							))}
							<button className="kn-btn" type="button" onClick={download}>
								{t(
									"Tải toàn bộ kết quả và vị trí nguồn",
									"Download all results and source locations",
								)}{" "}
								· JSON
							</button>
						</>
					)}
				</div>
			)}
		</details>
	);
}
