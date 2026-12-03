import { flexRender } from "@tanstack/react-table";
import {
	getCoreRowModel,
	type LegacyColumnDef,
	useLegacyTable,
} from "@tanstack/react-table/legacy";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useMemo, useRef, useState } from "react";
import type {
	ColumnDescriptor,
	ColumnProfileStats,
	DiagnosticRecord,
	PreviewRowSample,
} from "../../domain/index.ts";
import { formatDiagnosticTitle, type Locale, tr } from "../i18n.ts";
import { ArcaneIcon } from "../vfx/ArcaneIcon.tsx";
import { ChibiGhostAvatar } from "../vfx/ChibiGhostAvatar.tsx";

export interface CellAnomalyInfo {
	code: string;
	severity: "error" | "warning";
	titleVi: string;
	titleEn: string;
	hintVi: string;
	hintEn: string;
	quickFixKind?:
		| "trim"
		| "sanitize_formula"
		| "normalize_date"
		| "parse_currency";
}

export interface DataGridProps {
	columns: readonly ColumnDescriptor[];
	rows: readonly PreviewRowSample[];
	columnProfiles?: readonly ColumnProfileStats[];
	diagnostics?: readonly DiagnosticRecord[];
	visibleColumnIds?: readonly string[];
	onlyAnomalousRows?: boolean;
	locale: Locale;
	reducedMotion?: boolean;
	maxHeight?: number | string;
	onQuickFixColumn?: (
		columnId: string,
		kind: NonNullable<CellAnomalyInfo["quickFixKind"]>,
	) => void;
}

const MAX_VIEWPORT_ANIMATED_GHOSTS = 16;

function startsWithFormulaChar(value: string): boolean {
	const trimmed = value.trimStart();
	if (!trimmed) return false;
	const ch = trimmed[0];
	return (
		ch === "=" ||
		ch === "+" ||
		ch === "@" ||
		(ch === "-" && !/^-\d/.test(trimmed))
	);
}

function isInvalidCalendarString(value: string): boolean {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
	if (!m) return false;
	const y = Number(m[1]);
	const mo = Number(m[2]);
	const d = Number(m[3]);
	const dt = new Date(Date.UTC(y, mo - 1, d));
	return (
		dt.getUTCFullYear() !== y ||
		dt.getUTCMonth() + 1 !== mo ||
		dt.getUTCDate() !== d
	);
}

function detectCellAnomaly(
	col: ColumnDescriptor,
	rawVal: string,
	row: PreviewRowSample,
	diagByCol: Map<string, DiagnosticRecord[]>,
): CellAnomalyInfo | null {
	const diff = row.diffs?.[col.columnId];
	if (diff?.kind === "flagged") {
		return {
			code: "VERIFIER_FLAG",
			severity: "error",
			titleVi: "Ô bị đánh dấu cần kiểm tra",
			titleEn: "Flagged cell after transform",
			hintVi: `Giá trị "${rawVal}" không chuyển đổi an toàn được (${diff.before} → ${diff.after}).`,
			hintEn: `Value "${rawVal}" was flagged (${diff.before} → ${diff.after}).`,
		};
	}

	const tag = row.tags?.[col.columnId];
	if (tag === "text" && startsWithFormulaChar(rawVal)) {
		return {
			code: "SEC01",
			severity: "error",
			titleVi: "Phát hiện chuỗi công thức nguy hiểm",
			titleEn: "Formula injection payload detected",
			hintVi: `"${rawVal}" có tiền tố kích hoạt công thức (${rawVal.trim()[0]}). Khi xuất CSV/XLSX cần vô hiệu hóa hoặc lọc.`,
			hintEn: `"${rawVal}" starts with a spreadsheet formula trigger.`,
			quickFixKind: "sanitize_formula",
		};
	}

	if (
		col.inferredType === "date" &&
		rawVal &&
		isInvalidCalendarString(rawVal)
	) {
		return {
			code: "DAT03",
			severity: "error",
			titleVi: "Ngày không tồn tại trên lịch",
			titleEn: "Calendar-invalid date",
			hintVi: `"${rawVal}" sai ngày tháng lịch.`,
			hintEn: `"${rawVal}" is not a valid calendar date.`,
			quickFixKind: "normalize_date",
		};
	}

	// TXT05 / trailing or hidden whitespace
	if (
		rawVal.length > 0 &&
		(rawVal !== rawVal.trim() || /[\t\r\n]| {2,}/.test(rawVal))
	) {
		return {
			code: "TXT05:999",
			severity: "warning",
			titleVi: "Khoảng trắng thừa / ký tự ẩn (TXT05)",
			titleEn: "Extra whitespace / control gap (TXT05)",
			hintVi: `Chuỗi "${rawVal}" chứa khoảng trắng đầu/cuối hoặc lặp liên tiếp.`,
			hintEn: `String "${rawVal}" has leading/trailing/repeated spaces.`,
			quickFixKind: "trim",
		};
	}

	const colDiags = diagByCol.get(col.columnId);
	if (colDiags) {
		const hit = colDiags.find(
			(d) =>
				(d.severity === "error" || d.severity === "warning") &&
				d.affectedRids?.includes(row.rid),
		);
		if (hit) {
			const readableVi = formatDiagnosticTitle(hit, "vi");
			const readableEn = formatDiagnosticTitle(hit, "en");
			return {
				code: hit.family,
				severity: hit.severity === "error" ? "error" : "warning",
				titleVi: readableVi,
				titleEn: readableEn,
				hintVi: `Dòng #${row.rid} bị bộ Profiler đánh dấu (${hit.family}).`,
				hintEn: `Row #${row.rid} flagged by Profiler (${hit.family}).`,
				quickFixKind:
					hit.family === "NUM01"
						? "parse_currency"
						: hit.family === "DAT01" || hit.family === "DAT03"
							? "normalize_date"
							: hit.family === "TXT05"
								? "trim"
								: undefined,
			};
		}
	}

	return null;
}

export function DataGrid({
	columns,
	rows,
	columnProfiles = [],
	diagnostics = [],
	visibleColumnIds,
	onlyAnomalousRows = false,
	locale,
	reducedMotion = false,
	maxHeight = 320,
	onQuickFixColumn,
}: DataGridProps) {
	const scrollParentRef = useRef<HTMLDivElement | null>(null);
	const [activePopover, setActivePopover] = useState<{
		key: string;
		rid: number;
		colLabel: string;
		columnId: string;
		info: CellAnomalyInfo;
	} | null>(null);

	const profileByCol = useMemo(
		() => new Map(columnProfiles.map((p) => [p.columnId, p])),
		[columnProfiles],
	);

	const diagByCol = useMemo(() => {
		const map = new Map<string, DiagnosticRecord[]>();
		for (const d of diagnostics) {
			if (!d.columnId) continue;
			const list = map.get(d.columnId) ?? [];
			list.push(d);
			map.set(d.columnId, list);
		}
		return map;
	}, [diagnostics]);

	const activeCols = useMemo(() => {
		if (!visibleColumnIds) return [...columns];
		const allowed = new Set(visibleColumnIds);
		return columns.filter((c) => allowed.has(c.columnId));
	}, [columns, visibleColumnIds]);

	const filteredRows = useMemo(() => {
		if (!onlyAnomalousRows) return [...rows];
		return rows.filter((row) =>
			activeCols.some(
				(col) =>
					detectCellAnomaly(
						col,
						row.values[col.columnId] ?? "",
						row,
						diagByCol,
					) !== null,
			),
		);
	}, [onlyAnomalousRows, rows, activeCols, diagByCol]);

	const tableColumns = useMemo<LegacyColumnDef<PreviewRowSample>[]>(() => {
		const ridCol: LegacyColumnDef<PreviewRowSample> = {
			id: "__rid",
			header: () => (
				<div className="flex flex-col gap-1">
					<span className="font-mono-code text-[11px] font-bold">#</span>
				</div>
			),
			size: 62,
			cell: ({ row }) => (
				<span
					className="font-mono-code text-[11.5px]"
					style={{ color: "var(--color-text-secondary)" }}
				>
					{row.original.rid}
				</span>
			),
		};

		const dataCols: LegacyColumnDef<PreviewRowSample>[] = activeCols.map(
			(col) => {
				const stat = profileByCol.get(col.columnId);
				const badCount = stat ? stat.missingCount + stat.invalidCount : 0;
				const invalidPenalty =
					stat && stat.totalRows > 0
						? Math.min(100, (badCount / stat.totalRows) * 100)
						: 0;
				const healthPct = Math.max(0, Math.round(100 - invalidPenalty));
				const healthColor =
					healthPct >= 90
						? "var(--color-success)"
						: healthPct >= 70
							? "var(--color-warning)"
							: "var(--color-error)";

				return {
					id: col.columnId,
					size: 168,
					header: () => (
						<div className="flex flex-col gap-1 min-w-0">
							<div className="flex items-center justify-between gap-1.5 min-w-0">
								<span className="font-bold text-[12px] truncate">
									{col.displayLabel}
								</span>
								<span
									className="font-mono-code text-[10px] px-1.5 py-0.2 rounded border shrink-0"
									style={{
										background: "var(--color-surface)",
										color: "var(--color-text-secondary)",
									}}
								>
									{col.inferredType}
								</span>
							</div>
							<div
								className="w-full h-1.5 rounded-full overflow-hidden"
								style={{ background: "var(--color-border)" }}
								title={`${tr(locale, "Sức khỏe cột", "Column health")}: ${healthPct}%`}
							>
								<div
									className="h-full rounded-full transition-all"
									style={{
										width: `${healthPct}%`,
										background: healthColor,
									}}
								/>
							</div>
						</div>
					),
					cell: ({ row }) => row.original.values[col.columnId] ?? "",
				};
			},
		);

		return [ridCol, ...dataCols];
	}, [activeCols, profileByCol, locale]);

	const table = useLegacyTable({
		data: filteredRows,
		columns: tableColumns,
		getCoreRowModel: getCoreRowModel(),
	});

	const tableRows = table.getRowModel().rows;
	const rowVirtualizer = useVirtualizer({
		count: tableRows.length,
		getScrollElement: () => scrollParentRef.current,
		estimateSize: () => 36,
		overscan: 6,
	});

	const virtualItems = rowVirtualizer.getVirtualItems();
	const paddingTop = virtualItems.length > 0 ? virtualItems[0]!.start : 0;
	const paddingBottom =
		virtualItems.length > 0
			? rowVirtualizer.getTotalSize() - virtualItems.at(-1)!.end
			: 0;

	let animatedGhostQuota = MAX_VIEWPORT_ANIMATED_GHOSTS;

	return (
		<div className="relative flex flex-col w-full h-full min-h-0">
			<div
				ref={scrollParentRef}
				className="w-full flex-1 min-h-0 overflow-auto rounded-xl border"
				style={{
					maxHeight,
					background: "var(--color-surface)",
				}}
				data-testid="virtual-data-grid"
			>
				<table
					className="w-full border-collapse text-left"
					aria-rowcount={filteredRows.length}
				>
					<thead
						className="sticky top-0 z-10 border-b"
						style={{ background: "var(--color-card)" }}
					>
						{table.getHeaderGroups().map((hg) => (
							<tr key={hg.id}>
								{hg.headers.map((header) => (
									<th
										key={header.id}
										className="px-2.5 py-2 border-r align-top"
										style={{ minWidth: header.getSize() }}
									>
										{header.isPlaceholder
											? null
											: flexRender(
													header.column.columnDef.header,
													header.getContext(),
												)}
									</th>
								))}
							</tr>
						))}
					</thead>

					<tbody>
						{paddingTop > 0 ? (
							<tr>
								<td
									colSpan={tableColumns.length}
									style={{ height: paddingTop, padding: 0 }}
								/>
							</tr>
						) : null}

						{virtualItems.map((vItem) => {
							const r = tableRows[vItem.index];
							if (!r) return null;
							return (
								<tr
									key={r.id}
									className="border-b transition-colors hover:bg-[color:var(--color-card)]"
									style={{ height: 36 }}
								>
									{r.getVisibleCells().map((cell) => {
										if (cell.column.id === "__rid") {
											return (
												<td key={cell.id} className="px-2.5 py-1.5 border-r">
													{flexRender(
														cell.column.columnDef.cell,
														cell.getContext(),
													)}
												</td>
											);
										}

										const colDef = activeCols.find(
											(c) => c.columnId === cell.column.id,
										);
										if (!colDef) return null;
										const val = r.original.values[colDef.columnId] ?? "";
										const diff = r.original.diffs?.[colDef.columnId];
										const anomaly = detectCellAnomaly(
											colDef,
											val,
											r.original,
											diagByCol,
										);
										const cellKey = `${r.original.rid}:${colDef.columnId}`;
										const canAnimateGhost =
											anomaly !== null && animatedGhostQuota > 0;
										if (canAnimateGhost) animatedGhostQuota -= 1;

										return (
											<td
												key={cell.id}
												data-testid={
													anomaly
														? `grid-cell-anomaly-${r.original.rid}-${colDef.columnId}`
														: undefined
												}
												data-anomaly-code={anomaly?.code}
												className={`px-2.5 py-1.5 border-r max-w-[260px] ${
													anomaly?.severity === "error"
														? "kn-cell-error-aura"
														: anomaly?.severity === "warning"
															? "kn-cell-warn-aura"
															: ""
												}`}
											>
												<div className="flex items-center justify-between gap-1.5 min-w-0">
													<span
														className="truncate font-mono-code text-[12px]"
														title={val}
														style={{
															color:
																diff?.kind === "modified"
																	? "var(--color-secondary-ink)"
																	: "var(--color-text)",
														}}
													>
														{val === "" ? (
															<span className="opacity-45 italic">null</span>
														) : (
															val
														)}
													</span>

													{anomaly ? (
														<button
															type="button"
															className="kn-ghost-cell-beacon"
															data-testid={`ghost-beacon-${r.original.rid}-${colDef.columnId}`}
															aria-label={`${anomaly.code}: ${
																locale === "vi"
																	? anomaly.titleVi
																	: anomaly.titleEn
															}`}
															onClick={() =>
																setActivePopover({
																	key: cellKey,
																	rid: r.original.rid,
																	colLabel: colDef.displayLabel,
																	columnId: colDef.columnId,
																	info: anomaly,
																})
															}
														>
															{canAnimateGhost ? (
																<ChibiGhostAvatar
																	variant="spirit"
																	size={22}
																	reducedMotion={reducedMotion}
																/>
															) : (
																<ArcaneIcon name="ghost-tongue" size={18} />
															)}
														</button>
													) : null}
												</div>
											</td>
										);
									})}
								</tr>
							);
						})}

						{paddingBottom > 0 ? (
							<tr>
								<td
									colSpan={tableColumns.length}
									style={{ height: paddingBottom, padding: 0 }}
								/>
							</tr>
						) : null}

						{filteredRows.length === 0 ? (
							<tr>
								<td
									colSpan={tableColumns.length}
									className="p-6 text-center text-[12.5px]"
									style={{ color: "var(--color-text-secondary)" }}
								>
									{tr(
										locale,
										"Không có dòng dữ liệu nào phù hợp bộ lọc hiện tại.",
										"No rows match the active filter.",
									)}
								</td>
							</tr>
						) : null}
					</tbody>
				</table>
			</div>

			{activePopover ? (
				<div
					role="dialog"
					aria-label={
						locale === "vi"
							? activePopover.info.titleVi
							: activePopover.info.titleEn
					}
					data-testid="ghost-anomaly-popover"
					className="absolute right-3 bottom-3 z-30 w-[340px] max-w-[calc(100%-24px)] p-3.5 rounded-xl border shadow-xl flex flex-col gap-2"
					style={{
						background: "var(--color-surface)",
						borderColor: "var(--color-error)",
						boxShadow: "0 16px 36px -10px var(--color-shadow)",
					}}
				>
					<div className="flex items-start justify-between gap-2">
						<div className="flex items-center gap-2 min-w-0">
							<ChibiGhostAvatar
								variant="spirit"
								size={30}
								reducedMotion={reducedMotion}
							/>
							<div className="min-w-0">
								<div className="flex items-center gap-1.5">
									<span className="kn-pill kn-pill-error font-mono-code">
										{activePopover.info.code}
									</span>
									<span
										className="text-[11px] font-mono-code"
										style={{ color: "var(--color-text-secondary)" }}
									>
										#{activePopover.rid} · {activePopover.colLabel}
									</span>
								</div>
								<div className="font-bold text-[12.5px] mt-0.5">
									{locale === "vi"
										? activePopover.info.titleVi
										: activePopover.info.titleEn}
								</div>
							</div>
						</div>
						<button
							type="button"
							onClick={() => setActivePopover(null)}
							className="kn-btn kn-btn-sm"
							aria-label={tr(locale, "Đóng", "Close")}
						>
							✕
						</button>
					</div>

					<p
						className="text-[12px] m-0"
						style={{ color: "var(--color-text-secondary)" }}
					>
						{locale === "vi"
							? activePopover.info.hintVi
							: activePopover.info.hintEn}
					</p>

					{activePopover.info.quickFixKind && onQuickFixColumn ? (
						<div className="flex justify-end pt-1">
							<button
								type="button"
								className="kn-btn kn-btn-mint kn-btn-sm"
								data-testid="ghost-quick-fix-btn"
								onClick={() => {
									onQuickFixColumn(
										activePopover.columnId,
										activePopover.info.quickFixKind!,
									);
									setActivePopover(null);
								}}
							>
								<ArcaneIcon name="crystal-wand" size={13} />
								{tr(locale, "Thêm bước sửa nhanh", "Add Quick Fix Step")}
							</button>
						</div>
					) : null}
				</div>
			) : null}
		</div>
	);
}
