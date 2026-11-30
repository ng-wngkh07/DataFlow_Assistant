import { ChevronLeft, ChevronRight, Lock, MoreVertical } from "lucide-react";
import { useMemo, useState } from "react";
import type {
	ColumnDescriptor,
	ColumnProfileStats,
	PreviewRowSample,
} from "../../domain/index.ts";

export type ColumnQuickAction =
	| "trim"
	| "fill_missing"
	| "normalize_date"
	| "parse_currency"
	| "filter_gt"
	| "extract_code"
	| "rename";

interface DataGridProps {
	columns: readonly ColumnDescriptor[];
	rows: readonly PreviewRowSample[];
	totalRows: number;
	page: number;
	pageSize: number;
	onPageChange: (nextPage: number) => void;
	emptyText?: string;
	showDiffs?: boolean;
	columnProfiles?: readonly ColumnProfileStats[];
	locale?: "vi" | "en";
	onColumnQuickAction?: (columnId: string, action: ColumnQuickAction) => void;
}

const COLUMN_ACTIONS: {
	action: ColumnQuickAction;
	vi: string;
	en: string;
}[] = [
	{
		action: "trim",
		vi: "Cắt khoảng trắng & chuẩn hóa",
		en: "Trim & Normalize",
	},
	{ action: "fill_missing", vi: "Điền ô trống", en: "Fill Missing" },
	{
		action: "normalize_date",
		vi: "Chuẩn hóa ngày → ISO",
		en: "Normalize Date → ISO",
	},
	{ action: "parse_currency", vi: "Tách số tiền tệ", en: "Parse Currency" },
	{
		action: "filter_gt",
		vi: "Lọc dòng trên cột này",
		en: "Filter This Column",
	},
	{
		action: "extract_code",
		vi: "Tách mã theo dấu '-'",
		en: "Split Code Pattern",
	},
	{ action: "rename", vi: "Đổi tên cột", en: "Rename Column" },
];

function formatLocator(loc: PreviewRowSample["locator"]): string {
	if (loc.kind === "csv") return `L${loc.startLine}`;
	if (loc.kind === "xlsx") return loc.address;
	return loc.pointer;
}

export function DataGrid({
	columns,
	rows,
	totalRows,
	page,
	pageSize,
	onPageChange,
	emptyText = "No rows to display.",
	showDiffs = false,
	columnProfiles,
	locale = "vi",
	onColumnQuickAction,
}: DataGridProps) {
	const [openMenuColId, setOpenMenuColId] = useState<string | null>(null);
	const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
	const startRow = totalRows === 0 ? 0 : page * pageSize + 1;
	const endRow = Math.min(totalRows, (page + 1) * pageSize);

	const profileByColId = useMemo(
		() => new Map((columnProfiles ?? []).map((p) => [p.columnId, p])),
		[columnProfiles],
	);

	return (
		<div className="flex flex-col gap-2">
			<div
				className="overflow-auto max-h-[380px] rounded-lg border"
				style={{
					borderColor: "var(--border-subtle)",
					backgroundColor: "var(--bg-surface)",
				}}
			>
				<table className="w-full text-xs border-collapse">
					<thead
						className="sticky top-0 z-10"
						style={{ backgroundColor: "var(--bg-muted)" }}
					>
						<tr>
							<th
								className="px-2.5 py-2 text-left font-semibold border-b whitespace-nowrap align-top"
								style={{
									borderColor: "var(--border-subtle)",
									color: "var(--text-secondary)",
								}}
							>
								#rid / Loc
							</th>
							{columns.map((col) => {
								const prof = profileByColId.get(col.columnId);
								const total = prof?.totalRows ?? 0;
								const missingPct =
									total > 0 && prof ? (prof.missingCount / total) * 100 : 0;
								const invalidPct =
									total > 0 && prof ? (prof.invalidCount / total) * 100 : 0;
								const validPct = Math.max(0, 100 - missingPct - invalidPct);

								return (
									<th
										key={col.columnId}
										className="px-2.5 py-2 text-left font-semibold border-b whitespace-nowrap align-top relative"
										style={{ borderColor: "var(--border-subtle)" }}
									>
										<div className="flex items-center justify-between gap-1.5">
											<div className="flex items-center gap-1.5 min-w-0">
												<span>{col.displayLabel}</span>
												<span
													className="text-[10px] font-mono px-1.5 py-0.5 rounded"
													style={{
														backgroundColor: "var(--accent-soft)",
														color: "var(--accent-primary)",
													}}
												>
													{col.inferredType}
												</span>
												{col.hasLeadingZeroEvidence && (
													<span title="Leading-zero text ID preserved">
														<Lock
															className="w-3 h-3"
															style={{ color: "var(--status-ok)" }}
														/>
													</span>
												)}
											</div>

											{onColumnQuickAction && (
												<button
													type="button"
													data-testid={`col-menu-btn-${col.columnId}`}
													aria-label={`Quick actions for ${col.displayLabel}`}
													className="p-0.5 rounded hover:opacity-80 cursor-pointer"
													style={{ color: "var(--text-muted)" }}
													onClick={() =>
														setOpenMenuColId((prev) =>
															prev === col.columnId ? null : col.columnId,
														)
													}
												>
													<MoreVertical className="w-3.5 h-3.5" />
												</button>
											)}
										</div>

										{/* Dataiku-Style 3-Color Column Health Micro-Bar (Valid / Invalid / Missing) */}
										{prof && total > 0 && (
											<div
												data-testid={`col-health-bar-${col.columnId}`}
												className="mt-1.5 h-1.5 w-full rounded-full overflow-hidden flex"
												style={{ backgroundColor: "var(--border-subtle)" }}
												title={`Valid: ${validPct.toFixed(1)}% · Invalid: ${invalidPct.toFixed(1)}% · Missing: ${missingPct.toFixed(1)}% (${prof.distinctCount} distinct)`}
											>
												{validPct > 0 && (
													<div
														style={{
															width: `${validPct}%`,
															backgroundColor: "var(--status-ok)",
														}}
													/>
												)}
												{invalidPct > 0 && (
													<div
														style={{
															width: `${invalidPct}%`,
															backgroundColor: "var(--status-err)",
														}}
													/>
												)}
												{missingPct > 0 && (
													<div
														style={{
															width: `${missingPct}%`,
															backgroundColor: "var(--text-muted)",
															opacity: 0.45,
														}}
													/>
												)}
											</div>
										)}

										{/* Contextual Column Quick Action Menu */}
										{openMenuColId === col.columnId && onColumnQuickAction && (
											<div
												data-testid={`col-menu-popover-${col.columnId}`}
												className="absolute right-1 top-9 z-30 w-48 rounded-lg border p-1 flex flex-col gap-0.5 shadow-lg"
												style={{
													backgroundColor: "var(--bg-surface)",
													borderColor: "var(--border-strong)",
												}}
											>
												{COLUMN_ACTIONS.map((item) => (
													<button
														key={item.action}
														type="button"
														data-testid={`col-action-${col.columnId}-${item.action}`}
														className="w-full text-left px-2.5 py-1.5 rounded-md text-[11px] font-medium cursor-pointer hover:opacity-90"
														style={{
															backgroundColor: "transparent",
															color: "var(--text-primary)",
														}}
														onMouseEnter={(e) => {
															e.currentTarget.style.backgroundColor =
																"var(--bg-subtle-hover)";
														}}
														onMouseLeave={(e) => {
															e.currentTarget.style.backgroundColor =
																"transparent";
														}}
														onClick={() => {
															setOpenMenuColId(null);
															onColumnQuickAction(col.columnId, item.action);
														}}
													>
														{locale === "vi" ? item.vi : item.en}
													</button>
												))}
											</div>
										)}
									</th>
								);
							})}
						</tr>
					</thead>
					<tbody>
						{rows.length === 0 ? (
							<tr>
								<td
									colSpan={columns.length + 1}
									className="px-4 py-8 text-center"
									style={{ color: "var(--text-muted)" }}
								>
									{emptyText}
								</td>
							</tr>
						) : (
							rows.map((row) => (
								<tr
									key={row.rid}
									className="border-b transition-colors hover:bg-black/5 dark:hover:bg-white/5"
									style={{ borderColor: "var(--border-subtle)" }}
								>
									<td
										className="px-2.5 py-1.5 font-mono whitespace-nowrap"
										style={{ color: "var(--text-muted)" }}
									>
										{row.rid}{" "}
										<span className="opacity-70">
											({formatLocator(row.locator)})
										</span>
									</td>
									{columns.map((col) => {
										const val = row.values[col.columnId] ?? "";
										const tag = row.tags[col.columnId] ?? "missing";
										const diff = showDiffs
											? row.diffs?.[col.columnId]
											: undefined;

										const cellBg =
											diff?.kind === "modified"
												? "var(--diff-mod-bg)"
												: diff?.kind === "flagged"
													? "var(--diff-flag-bg)"
													: diff?.kind === "created"
														? "var(--diff-new-bg)"
														: undefined;

										return (
											<td
												key={col.columnId}
												className="px-2.5 py-1.5 max-w-[240px] truncate"
												style={{ backgroundColor: cellBg }}
												title={
													diff
														? `${diff.before} → ${diff.after} (${diff.kind})`
														: val
												}
											>
												{diff ? (
													<div className="flex items-center gap-1.5">
														{diff.kind === "modified" && (
															<>
																<span className="line-through opacity-60">
																	{diff.before || "∅"}
																</span>
																<span>→</span>
																<strong style={{ color: "var(--status-ok)" }}>
																	{diff.after}
																</strong>
															</>
														)}
														{diff.kind === "flagged" && (
															<span
																className="px-1.5 py-0.5 rounded font-medium"
																style={{
																	backgroundColor: "var(--status-warn-bg)",
																	color: "var(--status-warn)",
																}}
															>
																⚠ {diff.after}
															</span>
														)}
														{diff.kind === "created" && (
															<strong
																style={{ color: "var(--accent-primary)" }}
															>
																{diff.after}
															</strong>
														)}
													</div>
												) : tag === "missing" ||
													tag === "null" ||
													tag === "blank" ? (
													<span
														className="text-[10px] font-mono px-1.5 py-0.5 rounded"
														style={{
															backgroundColor: "var(--bg-muted)",
															color: "var(--text-muted)",
														}}
													>
														{tag.toUpperCase()}
													</span>
												) : tag === "error" ? (
													<span
														className="text-[10px] font-mono px-1.5 py-0.5 rounded font-semibold"
														style={{
															backgroundColor: "var(--status-err-bg)",
															color: "var(--status-err)",
														}}
													>
														{val}
													</span>
												) : (
													<span>{val}</span>
												)}
											</td>
										);
									})}
								</tr>
							))
						)}
					</tbody>
				</table>
			</div>

			{/* Pagination Bar */}
			<div
				className="flex items-center justify-between text-xs"
				style={{ color: "var(--text-secondary)" }}
			>
				<span>
					{startRow}–{endRow} / {totalRows.toLocaleString()}
				</span>
				<div className="flex items-center gap-1.5">
					<button
						type="button"
						disabled={page <= 0}
						aria-label="Previous page"
						className="df-btn-secondary px-2 py-1 rounded flex items-center gap-1 cursor-pointer"
						onClick={() => onPageChange(Math.max(0, page - 1))}
					>
						<ChevronLeft className="w-3.5 h-3.5" />
					</button>
					<span className="px-2 font-mono">
						{page + 1} / {totalPages}
					</span>
					<button
						type="button"
						disabled={page + 1 >= totalPages}
						aria-label="Next page"
						className="df-btn-secondary px-2 py-1 rounded flex items-center gap-1 cursor-pointer"
						onClick={() => onPageChange(Math.min(totalPages - 1, page + 1))}
					>
						<ChevronRight className="w-3.5 h-3.5" />
					</button>
				</div>
			</div>
		</div>
	);
}
