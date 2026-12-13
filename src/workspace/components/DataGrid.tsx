import { flexRender } from "@tanstack/react-table";
import {
	getCoreRowModel,
	type LegacyColumnDef,
	useLegacyTable,
} from "@tanstack/react-table/legacy";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
	AlertCircle,
	AlertTriangle,
	ArrowDown,
	ArrowUp,
	ArrowUpDown,
	Info,
	Search,
	Wand2,
	X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
	type ColumnDescriptor,
	type ColumnProfileStats,
	type DiagnosticRecord,
	type PreviewRowSample,
	scanTextForMarkupXss,
	scanTextForPromptInjection,
} from "../../domain/index.ts";
import { formatDiagnosticTitle, type Locale, tr } from "../i18n.ts";

export type GridColumnQuickAction =
	| "trim"
	| "sanitize_formula"
	| "normalize_date"
	| "parse_currency"
	| "dedup"
	| "filter_null"
	| "fill_missing";

export interface CellAnomalyInfo {
	code: string;
	severity: "error" | "warning";
	titleVi: string;
	titleEn: string;
	hintVi: string;
	hintEn: string;
	quickFixKind?: Exclude<GridColumnQuickAction, "fill_missing">;
}

export interface DataGridProps {
	columns: readonly ColumnDescriptor[];
	rows: readonly PreviewRowSample[];
	columnProfiles?: readonly ColumnProfileStats[];
	diagnostics?: readonly DiagnosticRecord[];
	visibleColumnIds?: readonly string[];
	onlyAnomalousRows?: boolean;
	enableSearch?: boolean;
	enableSort?: boolean;
	totalRowCount?: number;
	onServerSearch?: (
		query: string,
	) => Promise<{ total: number; rows: PreviewRowSample[] } | null>;
	locale: Locale;
	reducedMotion?: boolean;
	maxHeight?: number | string;
	onQuickFixColumn?: (
		columnId: string,
		kind: NonNullable<CellAnomalyInfo["quickFixKind"]>,
		cellValue?: string,
	) => void;
	onColumnQuickAction?: (
		columnId: string,
		action: GridColumnQuickAction,
	) => void;
}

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
	if (
		rawVal &&
		(scanTextForPromptInjection(rawVal) || scanTextForMarkupXss(rawVal))
	) {
		return {
			code: "PI01",
			severity: "error",
			titleVi: "Phát hiện chuỗi Prompt Injection / XSS",
			titleEn: "Prompt injection / XSS payload detected",
			hintVi: `"${rawVal.slice(0, 60)}" chứa lệnh điều khiển AI hoặc mã kịch bản độc hại — nên lọc bỏ trước khi phân tích hoặc xuất.`,
			hintEn: `"${rawVal.slice(0, 60)}" contains embedded prompt-injection or script instructions — filter before AI/export.`,
			quickFixKind: "sanitize_formula",
		};
	}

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
			code: "DAT02",
			severity: "error",
			titleVi: "Ngày không tồn tại trên lịch",
			titleEn: "Calendar-invalid date",
			hintVi: `"${rawVal}" sai ngày tháng lịch.`,
			hintEn: `"${rawVal}" is not a valid calendar date.`,
			quickFixKind: "normalize_date",
		};
	}

	if (
		rawVal.length > 0 &&
		(rawVal !== rawVal.trim() || /[\t\r\n]| {2,}/.test(rawVal))
	) {
		return {
			code: "TXT01",
			severity: "warning",
			titleVi: "Khoảng trắng thừa / ký tự ẩn (TXT01)",
			titleEn: "Extra whitespace / control gap (TXT01)",
			hintVi: `Chuỗi "${rawVal}" chứa khoảng trắng đầu/cuối hoặc lặp liên tiếp.`,
			hintEn: `String "${rawVal}" has leading/trailing/repeated spaces.`,
			quickFixKind: "trim",
		};
	}

	const STALE_AFTER_MODIFY_FAMILIES = new Set([
		"TXT01",
		"TXT02",
		"DAT01",
		"DAT03",
		"DAT04",
		"NUM01",
		"NUM02",
	]);

	const colDiags = diagByCol.get(col.columnId);
	if (colDiags) {
		const hit = colDiags.find(
			(d) =>
				(d.severity === "error" || d.severity === "warning") &&
				d.affectedRids?.includes(row.rid) &&
				!(
					diff?.kind === "modified" && STALE_AFTER_MODIFY_FAMILIES.has(d.family)
				),
		);
		if (hit) {
			const readableVi = formatDiagnosticTitle(hit, "vi");
			const readableEn = formatDiagnosticTitle(hit, "en");
			return {
				code: hit.family,
				severity: hit.severity === "error" ? "error" : "warning",
				titleVi: readableVi,
				titleEn: readableEn,
				hintVi: `Dòng #${row.rid} bị bộ kiểm tra đánh dấu (${hit.family}).`,
				hintEn: `Row #${row.rid} flagged by profiler (${hit.family}).`,
				quickFixKind:
					hit.family === "NUM01" ||
					hit.family === "NUM02" ||
					hit.family === "NUM03"
						? "parse_currency"
						: hit.family === "DAT01" ||
								hit.family === "DAT02" ||
								hit.family === "DAT03" ||
								hit.family === "DAT04"
							? "normalize_date"
							: hit.family === "TXT01" || hit.family === "TXT02"
								? "trim"
								: hit.family === "TXT08"
									? "dedup"
									: hit.family === "SCH03" || hit.family === "SCH05"
										? "filter_null"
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
	enableSearch = true,
	enableSort = true,
	totalRowCount,
	onServerSearch,
	locale,
	maxHeight = 360,
	onQuickFixColumn,
	onColumnQuickAction,
}: DataGridProps) {
	const scrollParentRef = useRef<HTMLDivElement | null>(null);
	const [searchQuery, setSearchQuery] = useState("");
	const [serverSearchState, setServerSearchState] = useState<{
		query: string;
		total: number;
		rows: PreviewRowSample[];
	} | null>(null);
	const useServerSearch =
		enableSearch &&
		Boolean(onServerSearch) &&
		typeof totalRowCount === "number" &&
		totalRowCount > rows.length;

	useEffect(() => {
		const trimmed = searchQuery.trim();
		if (!useServerSearch || !trimmed || !onServerSearch) {
			setServerSearchState(null);
			return;
		}
		let cancelled = false;
		const timer = window.setTimeout(() => {
			void onServerSearch(trimmed).then((res) => {
				if (!cancelled && res) {
					setServerSearchState({
						query: trimmed,
						total: res.total,
						rows: res.rows,
					});
				}
			});
		}, 200);
		return () => {
			cancelled = true;
			window.clearTimeout(timer);
		};
	}, [searchQuery, useServerSearch, onServerSearch]);
	const [sortState, setSortState] = useState<{
		columnId: string;
		dir: "asc" | "desc";
	} | null>(null);
	const [colProfileOpenId, setColProfileOpenId] = useState<string | null>(null);
	const [activePopover, setActivePopover] = useState<{
		key: string;
		rid: number;
		colLabel: string;
		columnId: string;
		rawVal: string;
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
		const q = enableSearch ? searchQuery.trim().toLowerCase() : "";
		if (
			q &&
			useServerSearch &&
			serverSearchState &&
			serverSearchState.query.toLowerCase() === q
		) {
			return [...serverSearchState.rows];
		}

		let base = onlyAnomalousRows
			? rows.filter((row) =>
					activeCols.some(
						(col) =>
							detectCellAnomaly(
								col,
								row.values[col.columnId] ?? "",
								row,
								diagByCol,
							) !== null,
					),
				)
			: [...rows];

		if (q) {
			base = base.filter(
				(row) =>
					String(row.rid).includes(q) ||
					activeCols.some((col) =>
						(row.values[col.columnId] ?? "").toLowerCase().includes(q),
					),
			);
		}

		if (enableSort && sortState) {
			const { columnId, dir } = sortState;
			const factor = dir === "asc" ? 1 : -1;
			base = [...base].sort((a, b) => {
				const va = (a.values[columnId] ?? "").trim();
				const vb = (b.values[columnId] ?? "").trim();
				if (va === "" && vb === "") return 0;
				if (va === "") return 1;
				if (vb === "") return -1;
				const na = Number(va.replace(/,/g, ""));
				const nb = Number(vb.replace(/,/g, ""));
				if (
					Number.isFinite(na) &&
					Number.isFinite(nb) &&
					va !== "" &&
					vb !== ""
				) {
					return (na - nb) * factor;
				}
				return va.localeCompare(vb, undefined, { numeric: true }) * factor;
			});
		}

		return base;
	}, [
		onlyAnomalousRows,
		rows,
		activeCols,
		diagByCol,
		enableSearch,
		searchQuery,
		enableSort,
		sortState,
		useServerSearch,
		serverSearchState,
	]);

	const tableColumns = useMemo<LegacyColumnDef<PreviewRowSample>[]>(() => {
		const ridCol: LegacyColumnDef<PreviewRowSample> = {
			id: "__rid",
			header: () => (
				<span
					className="font-mono-code text-[11px] font-bold"
					style={{ color: "var(--color-text-secondary)" }}
				>
					#
				</span>
			),
			size: 56,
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
					header: () => {
						const activeSort =
							sortState?.columnId === col.columnId ? sortState.dir : null;
						return (
							<div className="flex flex-col gap-1 min-w-0">
								<div className="flex items-center justify-between gap-1 min-w-0">
									{enableSort ? (
										<button
											type="button"
											className="flex items-center gap-1 min-w-0 bg-transparent border-0 p-0 text-left cursor-pointer hover:opacity-80"
											data-testid={`col-sort-btn-${col.columnId}`}
											title={tr(
												locale,
												"Sắp xếp theo cột này",
												"Sort by column",
											)}
											onClick={() => {
												setSortState((prev) => {
													if (!prev || prev.columnId !== col.columnId) {
														return { columnId: col.columnId, dir: "asc" };
													}
													if (prev.dir === "asc") {
														return { columnId: col.columnId, dir: "desc" };
													}
													return null;
												});
											}}
										>
											<span className="font-semibold text-[12px] truncate">
												{col.displayLabel}
											</span>
											{activeSort === "asc" ? (
												<ArrowUp
													size={11}
													className="shrink-0"
													style={{ color: "var(--color-primary)" }}
												/>
											) : activeSort === "desc" ? (
												<ArrowDown
													size={11}
													className="shrink-0"
													style={{ color: "var(--color-primary)" }}
												/>
											) : (
												<ArrowUpDown
													size={11}
													className="shrink-0 opacity-45"
												/>
											)}
										</button>
									) : (
										<span className="font-semibold text-[12px] truncate">
											{col.displayLabel}
										</span>
									)}
									<div className="flex items-center gap-1 shrink-0">
										<span
											className="font-mono-code text-[10px] px-1.5 py-0.5 rounded border shrink-0"
											style={{
												background: "var(--color-surface)",
												color: "var(--color-text-secondary)",
											}}
										>
											{col.inferredType}
										</span>
										<button
											type="button"
											className="p-0.5 rounded bg-transparent border-0 cursor-pointer hover:opacity-80"
											style={{
												color:
													colProfileOpenId === col.columnId
														? "var(--color-primary)"
														: "var(--color-text-secondary)",
											}}
											data-testid={`col-profile-btn-${col.columnId}`}
											aria-label={tr(
												locale,
												`Hồ sơ cột ${col.displayLabel}`,
												`Column profile ${col.displayLabel}`,
											)}
											onClick={() =>
												setColProfileOpenId((prev) =>
													prev === col.columnId ? null : col.columnId,
												)
											}
										>
											<Info size={12} />
										</button>
									</div>
								</div>
								<div
									className="w-full h-1 rounded-full overflow-hidden"
									style={{ background: "var(--color-border)" }}
									title={`${tr(locale, "Chất lượng cột", "Column health")}: ${healthPct}%`}
								>
									<div
										className="h-full rounded-full"
										style={{
											width: `${healthPct}%`,
											background: healthColor,
										}}
									/>
								</div>
							</div>
						);
					},
					cell: ({ row }) => row.original.values[col.columnId] ?? "",
				};
			},
		);

		return [ridCol, ...dataCols];
	}, [
		activeCols,
		profileByCol,
		locale,
		enableSort,
		sortState,
		colProfileOpenId,
	]);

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

	return (
		<div className="relative flex flex-col w-full h-full min-h-0 gap-2">
			{enableSearch ? (
				<div className="flex items-center justify-between gap-2 flex-wrap">
					<div className="relative flex-1 min-w-[200px] max-w-[340px]">
						<Search
							size={13}
							className="absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
							style={{ color: "var(--color-text-secondary)" }}
						/>
						<input
							type="search"
							value={searchQuery}
							onChange={(e) => setSearchQuery(e.target.value)}
							placeholder={tr(
								locale,
								"Tìm nhanh trong các dòng đang hiển thị…",
								"Quick search visible rows…",
							)}
							data-testid="grid-search-input"
							className="kn-input grid-search-input pl-8 pr-7 py-1 text-[12px] w-full"
						/>
						{searchQuery ? (
							<button
								type="button"
								className="absolute right-2 top-1/2 -translate-y-1/2 bg-transparent border-0 p-0 cursor-pointer"
								style={{ color: "var(--color-text-secondary)" }}
								aria-label={tr(locale, "Xóa tìm kiếm", "Clear search")}
								onClick={() => setSearchQuery("")}
							>
								<X size={12} />
							</button>
						) : null}
					</div>
					<div className="flex items-center gap-2 text-[11px]">
						{searchQuery ? (
							<span
								className="kn-pill"
								style={{ color: "var(--color-text-secondary)" }}
							>
								{serverSearchState &&
								serverSearchState.query.toLowerCase() ===
									searchQuery.trim().toLowerCase()
									? `${serverSearchState.total.toLocaleString()} / ${(totalRowCount ?? rows.length).toLocaleString()}`
									: `${filteredRows.length}/${rows.length}`}{" "}
								{tr(locale, "dòng", "rows")}
							</span>
						) : null}
						{sortState ? (
							<button
								type="button"
								className="kn-btn kn-btn-sm kn-btn-ghost text-[11px]"
								onClick={() => setSortState(null)}
							>
								{tr(locale, "Bỏ sắp xếp", "Clear sort")}
							</button>
						) : null}
					</div>
				</div>
			) : null}

			<div
				ref={scrollParentRef}
				className="w-full flex-1 min-h-0 overflow-auto rounded-lg border"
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
									className="border-b kn-grid-row transition-colors"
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

										return (
											<td
												key={cell.id}
												data-testid={
													anomaly
														? `grid-cell-anomaly-${r.original.rid}-${colDef.columnId}`
														: diff?.kind === "modified"
															? `grid-cell-modified-${r.original.rid}-${colDef.columnId}`
															: undefined
												}
												data-anomaly-code={anomaly?.code}
												className={`px-2.5 py-1.5 border-r max-w-[260px] ${
													anomaly?.severity === "error"
														? "kn-cell-error"
														: anomaly?.severity === "warning"
															? "kn-cell-warn"
															: diff?.kind === "modified"
																? "cell-modified"
																: ""
												}`}
											>
												<div className="flex items-center justify-between gap-1.5 min-w-0">
													<span
														className="truncate font-mono-code text-[12px]"
														title={
															diff?.kind === "modified"
																? `${diff.before} → ${diff.after}`
																: val
														}
														style={{
															color:
																diff?.kind === "modified"
																	? "var(--color-secondary-ink)"
																	: "var(--color-text)",
															fontWeight: diff?.kind === "modified" ? 600 : 400,
														}}
													>
														{val === "" ? (
															<span
																className="text-[11px] italic px-1 rounded"
																style={{
																	color: "var(--color-text-secondary)",
																	background: "var(--color-card)",
																}}
															>
																null
															</span>
														) : (
															val
														)}
													</span>

													{diff?.kind === "modified" && !anomaly ? (
														<span
															className="kn-modified-dot shrink-0"
															title={`${diff.before} → ${diff.after}`}
															aria-hidden="true"
														/>
													) : null}

													{anomaly ? (
														<button
															type="button"
															className="p-0.5 rounded bg-transparent border-0 shrink-0 hover:opacity-80"
															style={{
																color:
																	anomaly.severity === "error"
																		? "var(--color-error-ink)"
																		: "var(--color-warning-ink)",
															}}
															data-testid={`anomaly-beacon-${r.original.rid}-${colDef.columnId}`}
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
																	rawVal: val,
																	info: anomaly,
																})
															}
														>
															{anomaly.severity === "error" ? (
																<AlertCircle size={14} />
															) : (
																<AlertTriangle size={14} />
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
					data-testid="cell-anomaly-popover"
					className="absolute right-3 bottom-3 z-30 w-[340px] max-w-[calc(100%-24px)] p-3.5 rounded-xl border shadow-xl flex flex-col gap-2"
					style={{
						background: "var(--color-surface)",
						borderColor:
							activePopover.info.severity === "error"
								? "var(--color-error)"
								: "var(--color-warning)",
						boxShadow: "0 12px 28px -8px var(--color-shadow)",
					}}
				>
					<div className="flex items-start justify-between gap-2">
						<div className="flex items-start gap-2 min-w-0">
							<span
								className="mt-0.5 shrink-0"
								style={{
									color:
										activePopover.info.severity === "error"
											? "var(--color-error-ink)"
											: "var(--color-warning-ink)",
								}}
							>
								{activePopover.info.severity === "error" ? (
									<AlertCircle size={18} />
								) : (
									<AlertTriangle size={18} />
								)}
							</span>
							<div className="min-w-0">
								<div className="flex items-center gap-1.5 flex-wrap">
									<span
										className={`kn-pill font-mono-code ${
											activePopover.info.severity === "error"
												? "kn-pill-error"
												: "kn-pill-warn"
										}`}
									>
										{activePopover.info.code}
									</span>
									<span
										className="text-[11px] font-mono-code"
										style={{ color: "var(--color-text-secondary)" }}
									>
										#{activePopover.rid} · {activePopover.colLabel}
									</span>
								</div>
								<div className="font-bold text-[12.5px] mt-1">
									{locale === "vi"
										? activePopover.info.titleVi
										: activePopover.info.titleEn}
								</div>
							</div>
						</div>
						<button
							type="button"
							onClick={() => setActivePopover(null)}
							className="kn-btn kn-btn-sm kn-btn-ghost px-1.5"
							aria-label={tr(locale, "Đóng", "Close")}
						>
							<X size={14} />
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
								data-testid="cell-quick-fix-btn"
								onClick={() => {
									onQuickFixColumn(
										activePopover.columnId,
										activePopover.info.quickFixKind!,
										activePopover.rawVal,
									);
									setActivePopover(null);
								}}
							>
								<Wand2 size={13} />
								{tr(locale, "Thêm bước sửa nhanh", "Add Quick Fix Step")}
							</button>
						</div>
					) : null}
				</div>
			) : null}

			{colProfileOpenId
				? (() => {
						const targetCol = activeCols.find(
							(c) => c.columnId === colProfileOpenId,
						);
						const stat = profileByCol.get(colProfileOpenId);
						if (!targetCol) return null;
						const triggerAction = (action: GridColumnQuickAction) => {
							if (onColumnQuickAction) {
								onColumnQuickAction(targetCol.columnId, action);
							} else if (onQuickFixColumn && action !== "fill_missing") {
								onQuickFixColumn(targetCol.columnId, action);
							}
							setColProfileOpenId(null);
						};
						return (
							<div
								role="dialog"
								aria-label={targetCol.displayLabel}
								data-testid="column-profile-popover"
								className="column-profile-popover"
							>
								<div className="flex items-start justify-between gap-2">
									<div className="min-w-0">
										<div className="font-bold text-[13px] truncate">
											{targetCol.displayLabel}
										</div>
										<div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
											<span className="kn-pill font-mono-code">
												{targetCol.inferredType}
											</span>
											<span className="kn-pill font-mono-code">
												{targetCol.inferredRole}
											</span>
										</div>
									</div>
									<button
										type="button"
										className="kn-btn kn-btn-sm kn-btn-ghost px-1.5"
										aria-label={tr(locale, "Đóng", "Close")}
										onClick={() => setColProfileOpenId(null)}
									>
										<X size={14} />
									</button>
								</div>

								{stat ? (
									<div
										className="grid grid-cols-3 gap-2 text-[11.5px] p-2 rounded-lg border"
										style={{ background: "var(--color-card)" }}
									>
										<div>
											<div style={{ color: "var(--color-text-secondary)" }}>
												{tr(locale, "Thiếu/trống", "Missing")}
											</div>
											<div className="font-bold font-mono-code">
												{stat.missingCount.toLocaleString()}
											</div>
										</div>
										<div>
											<div style={{ color: "var(--color-text-secondary)" }}>
												{tr(locale, "Giá trị riêng", "Distinct")}
											</div>
											<div className="font-bold font-mono-code">
												{stat.distinctCount.toLocaleString()}
											</div>
										</div>
										<div>
											<div style={{ color: "var(--color-text-secondary)" }}>
												{tr(locale, "Lỗi/lệch", "Invalid")}
											</div>
											<div className="font-bold font-mono-code">
												{stat.invalidCount.toLocaleString()}
											</div>
										</div>
									</div>
								) : null}

								{stat && (stat.minValue || stat.maxValue) ? (
									<div
										className="text-[11px] font-mono-code truncate"
										style={{ color: "var(--color-text-secondary)" }}
									>
										Min: {stat.minValue ?? "—"} · Max: {stat.maxValue ?? "—"}
									</div>
								) : null}

								{stat && stat.sampleValues.length > 0 ? (
									<div className="flex items-center gap-1 flex-wrap">
										{Array.from(new Set(stat.sampleValues))
											.slice(0, 4)
											.map((sv) => (
												<span
													key={`${targetCol.columnId}-sv-${sv}`}
													className="kn-pill font-mono-code text-[10.5px] max-w-[140px] truncate"
												>
													{sv}
												</span>
											))}
									</div>
								) : null}

								{onColumnQuickAction || onQuickFixColumn ? (
									<div className="flex flex-wrap gap-1.5 pt-1 border-t">
										<button
											type="button"
											className="kn-btn kn-btn-sm kn-btn-secondary"
											onClick={() => triggerAction("trim")}
										>
											{tr(locale, "Chuẩn hóa khoảng trắng", "Trim spaces")}
										</button>
										<button
											type="button"
											className="kn-btn kn-btn-sm kn-btn-secondary"
											onClick={() => triggerAction("normalize_date")}
										>
											{tr(locale, "Chuẩn hóa ngày", "Normalize dates")}
										</button>
										<button
											type="button"
											className="kn-btn kn-btn-sm kn-btn-secondary"
											onClick={() => triggerAction("parse_currency")}
										>
											{tr(locale, "Tiền tệ → Số", "Currency → Number")}
										</button>
										<button
											type="button"
											className="kn-btn kn-btn-sm kn-btn-secondary"
											onClick={() => triggerAction("filter_null")}
										>
											{tr(locale, "Lọc dòng trống", "Filter blank rows")}
										</button>
										<button
											type="button"
											className="kn-btn kn-btn-sm kn-btn-secondary"
											onClick={() => triggerAction("fill_missing")}
										>
											{tr(locale, "Điền giá trị thiếu", "Fill missing")}
										</button>
										<button
											type="button"
											className="kn-btn kn-btn-sm kn-btn-secondary"
											onClick={() => triggerAction("dedup")}
										>
											{tr(locale, "Gộp trùng theo khóa", "Dedup by key")}
										</button>
									</div>
								) : null}
							</div>
						);
					})()
				: null}
		</div>
	);
}
