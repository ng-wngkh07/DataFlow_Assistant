import {
	type CanonicalRow,
	type ColumnDescriptor,
	canonicalCellDisplay,
	canonicalCellToNumber,
	canonicalDigestHex,
	interpolateQuantile,
	isNullishCell,
	parseExtractedGenresCell,
} from "../../domain/index.ts";

export const COLUMNAR_CHART_ROW_LIMIT = 10_000;
export const GROUPED_CHART_LIMITS = { categories: 80, series: 10 } as const;

export function movieIdColumn(columns: readonly ColumnDescriptor[]) {
	return columns.find((c) => /^(movie|film)[ _-]?id$/i.test(c.displayLabel))
		?.columnId;
}

export type ChartFamily =
	| "line_area"
	| "bar"
	| "donut"
	| "grouped_stacked"
	| "histogram"
	| "scatter";

export interface ViewFilterSpec {
	columnId: string;
	equalsValue: string;
}

export interface BarOrLineDatum {
	key: string;
	value: number;
	count: number;
	isOther?: boolean;
}

export interface DonutDatum {
	key: string;
	value: number;
	percentage: number;
	count: number;
	isOther?: boolean;
}

export interface GroupedStackedDatum {
	key: string;
	series: Record<string, number>;
}

export interface HistogramBinDatum {
	label: string;
	start: number;
	end: number;
	count: number;
}

export interface ScatterPointDatum {
	rid: number;
	x: number;
	y: number;
}

export interface DashboardChartSeries {
	family: ChartFamily;
	totalRowsInView: number;
	validObservations: number;
	excludedObservations: number;
	unit?: string;
	methodNote?: string;
	genreAttribution?: "none" | "equal_split" | "primary";
	groupedLimitExceeded?: boolean;
	barOrLine?: BarOrLineDatum[];
	donut?: DonutDatum[];
	groupedStacked?: {
		seriesKeys: string[];
		points: GroupedStackedDatum[];
	};
	histogram?: HistogramBinDatum[];
	scatter?: {
		points: ScatterPointDatum[];
		renderedCount: number;
		sampled: boolean;
	};
}

function filterViewRows(
	rows: readonly CanonicalRow[],
	filter?: ViewFilterSpec,
): readonly CanonicalRow[] {
	if (!filter?.columnId || filter.equalsValue === "") return rows;
	return rows.filter(
		(r) =>
			canonicalCellDisplay(r.cells[filter.columnId]) === filter.equalsValue,
	);
}

function extractRowGroupKeys(
	row: CanonicalRow,
	xColumnId: string,
	genreAttribution?: "none" | "equal_split" | "primary",
	genreDelimiter?: string,
): string[] {
	const xCell = row.cells[xColumnId];
	if (!xCell || isNullishCell(xCell)) return [];
	const display = canonicalCellDisplay(xCell);
	if (!genreAttribution || genreAttribution === "none") {
		return [display];
	}
	const tokens = parseExtractedGenresCell(display, genreDelimiter);
	if (tokens.length === 0) return [];
	return genreAttribution === "primary" ? [tokens[0] ?? display] : tokens;
}

/**
 * Builds deterministic series for all 6 chart families per docs/product/dashboard.md (T08, T13, F09).
 * Read-only view projection: never modifies verified rows or export order.
 */
export function buildDashboardSeries(
	rows: readonly CanonicalRow[],
	spec: {
		family: ChartFamily;
		xColumnId: string;
		yColumnId?: string;
		seriesColumnId?: string;
		aggregation?: "sum" | "mean" | "count";
		genreAttribution?: "none" | "equal_split" | "primary";
		genreDelimiter?: string;
		movieIdColumnId?: string;
		topN?: number;
		maxHistogramBins?: number;
		maxScatterPoints?: number;
		unit?: string;
		viewFilter?: ViewFilterSpec;
	},
): DashboardChartSeries {
	const scoped = filterViewRows(rows, spec.viewFilter);
	const totalRowsInView = scoped.length;
	const agg = spec.aggregation ?? "sum";
	const genreAttr = spec.genreAttribution ?? "none";
	const seenMovieGroups = new Set<string>();
	function alreadyCounted(row: CanonicalRow, group: string, series?: string) {
		if (agg !== "count" || genreAttr === "none" || !spec.movieIdColumnId)
			return false;
		const cell = row.cells[spec.movieIdColumnId];
		if (!cell || isNullishCell(cell)) return false;
		const id = canonicalCellDisplay(cell);
		if (!id.trim()) return false;
		const key = JSON.stringify([id, group, series]);
		if (seenMovieGroups.has(key)) return true;
		seenMovieGroups.add(key);
		return false;
	}

	if (spec.family === "line_area" || spec.family === "bar") {
		const groups = new Map<string, { sum: number; count: number }>();
		let validObservations = 0;

		for (const row of scoped) {
			const keys = extractRowGroupKeys(
				row,
				spec.xColumnId,
				genreAttr,
				spec.genreDelimiter,
			);
			if (keys.length === 0) continue;
			if (agg === "count") {
				validObservations += 1;
				for (const key of keys) {
					if (alreadyCounted(row, key)) continue;
					const g = groups.get(key) ?? { sum: 0, count: 0 };
					g.sum += 1;
					g.count += 1;
					groups.set(key, g);
				}
			} else if (spec.yColumnId) {
				const yNum = canonicalCellToNumber(row.cells[spec.yColumnId]);
				if (yNum === null) continue;
				validObservations += 1;
				const share = genreAttr === "equal_split" ? yNum / keys.length : yNum;
				for (const key of keys) {
					const g = groups.get(key) ?? { sum: 0, count: 0 };
					g.sum += share;
					g.count += 1;
					groups.set(key, g);
				}
			}
		}

		const entries = [...groups.entries()].map(([key, g]) => ({
			key,
			sum: g.sum,
			count: g.count,
			value: agg === "mean" ? g.sum / g.count : g.sum,
		}));

		if (spec.family === "line_area") {
			entries.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
			return {
				family: "line_area",
				totalRowsInView,
				validObservations,
				excludedObservations: totalRowsInView - validObservations,
				unit: spec.unit,
				genreAttribution: genreAttr,
				barOrLine: entries.map(({ key, value, count }) => ({
					key,
					value,
					count,
				})),
			};
		}

		// Bar chart: sort by value desc then key asc, group overflow into weighted Other (F09!)
		entries.sort((a, b) => {
			if (b.value !== a.value) return b.value - a.value;
			return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
		});

		const topN = spec.topN ?? 12;
		const result: BarOrLineDatum[] = entries
			.slice(0, topN)
			.map(({ key, value, count }) => ({ key, value, count }));

		if (entries.length > topN) {
			const rest = entries.slice(topN);
			const restSum = rest.reduce((acc, r) => acc + r.sum, 0);
			const restCount = rest.reduce((acc, r) => acc + r.count, 0);
			result.push({
				key: `Other (${rest.length})`,
				// Weighted mean: total sum / total count, NEVER mean of means (dashboard.md / F09)
				value: agg === "mean" ? restSum / restCount : restSum,
				count: restCount,
				isOther: true,
			});
		}

		return {
			family: "bar",
			totalRowsInView,
			validObservations,
			excludedObservations: totalRowsInView - validObservations,
			unit: spec.unit,
			genreAttribution: genreAttr,
			barOrLine: result,
		};
	}

	if (spec.family === "donut") {
		const groups = new Map<string, { sum: number; count: number }>();
		let validObservations = 0;

		for (const row of scoped) {
			const keys = extractRowGroupKeys(
				row,
				spec.xColumnId,
				genreAttr,
				spec.genreDelimiter,
			);
			if (keys.length === 0) continue;
			const rawVal =
				agg === "count" || !spec.yColumnId
					? 1
					: canonicalCellToNumber(row.cells[spec.yColumnId]);
			if (rawVal === null || rawVal < 0) continue; // Donut requires non-negative values
			validObservations += 1;
			const share =
				agg === "count" || !spec.yColumnId
					? 1
					: genreAttr === "equal_split"
						? rawVal / keys.length
						: rawVal;
			for (const key of keys) {
				if (alreadyCounted(row, key)) continue;
				const g = groups.get(key) ?? { sum: 0, count: 0 };
				g.sum += share;
				g.count += 1;
				groups.set(key, g);
			}
		}

		const entries = [...groups.entries()]
			.map(([key, g]) => ({ key, value: g.sum, count: g.count }))
			.sort((a, b) =>
				b.value !== a.value ? b.value - a.value : a.key < b.key ? -1 : 1,
			);

		const maxSlices = 8; // Experimental cap <= 8 groups including Other per dashboard.md
		const totalSum = entries.reduce((acc, e) => acc + e.value, 0);
		if (totalSum <= 0) {
			return {
				family: "donut",
				totalRowsInView,
				validObservations,
				excludedObservations: totalRowsInView - validObservations,
				unit: spec.unit,
				genreAttribution: genreAttr,
				donut: [],
			};
		}

		const slices: DonutDatum[] = [];
		if (entries.length <= maxSlices) {
			for (const e of entries) {
				slices.push({
					key: e.key,
					value: e.value,
					count: e.count,
					percentage: (e.value / totalSum) * 100,
				});
			}
		} else {
			for (const e of entries.slice(0, maxSlices - 1)) {
				slices.push({
					key: e.key,
					value: e.value,
					count: e.count,
					percentage: (e.value / totalSum) * 100,
				});
			}
			const rest = entries.slice(maxSlices - 1);
			const restVal = rest.reduce((acc, e) => acc + e.value, 0);
			const restCount = rest.reduce((acc, e) => acc + e.count, 0);
			slices.push({
				key: `Other (${rest.length})`,
				value: restVal,
				count: restCount,
				percentage: (restVal / totalSum) * 100,
				isOther: true,
			});
		}

		return {
			family: "donut",
			totalRowsInView,
			validObservations,
			excludedObservations: totalRowsInView - validObservations,
			unit: spec.unit,
			genreAttribution: genreAttr,
			donut: slices,
		};
	}

	if (spec.family === "grouped_stacked") {
		const seriesKeySet = new Set<string>();
		const matrix = new Map<string, Map<string, number>>();
		let validObservations = 0;
		let groupedLimitExceeded = false;

		for (const row of scoped) {
			const xKeys = extractRowGroupKeys(
				row,
				spec.xColumnId,
				genreAttr,
				spec.genreDelimiter,
			);
			const sCell = spec.seriesColumnId
				? row.cells[spec.seriesColumnId]
				: undefined;
			if (xKeys.length === 0 || !sCell || isNullishCell(sCell)) continue;
			const sKey = canonicalCellDisplay(sCell);
			const rawY =
				agg === "count" || !spec.yColumnId
					? 1
					: canonicalCellToNumber(row.cells[spec.yColumnId]);
			if (rawY === null) continue;

			validObservations += 1;
			if (groupedLimitExceeded) continue;

			const share =
				agg === "count" || !spec.yColumnId
					? 1
					: genreAttr === "equal_split"
						? rawY / xKeys.length
						: rawY;

			for (const xKey of xKeys) {
				if (alreadyCounted(row, xKey, sKey)) continue;
				groupedLimitExceeded =
					(!matrix.has(xKey) &&
						matrix.size === GROUPED_CHART_LIMITS.categories) ||
					(!seriesKeySet.has(sKey) &&
						seriesKeySet.size === GROUPED_CHART_LIMITS.series);
				if (groupedLimitExceeded) break;

				seriesKeySet.add(sKey);
				const bucket = matrix.get(xKey) ?? new Map<string, number>();
				bucket.set(sKey, (bucket.get(sKey) ?? 0) + share);
				matrix.set(xKey, bucket);
			}
		}

		const summary = {
			family: "grouped_stacked",
			totalRowsInView,
			validObservations,
			excludedObservations: totalRowsInView - validObservations,
			unit: spec.unit,
			genreAttribution: genreAttr,
		} as const;
		if (groupedLimitExceeded) return { ...summary, groupedLimitExceeded };

		const seriesKeys = [...seriesKeySet].sort();
		const points: GroupedStackedDatum[] = [...matrix.entries()]
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
			.map(([key, bucket]) => {
				const series = Object.fromEntries(
					seriesKeys.map((sk) => [sk, bucket.get(sk) ?? 0]),
				);
				return { key, series };
			});

		return {
			...summary,
			groupedStacked: { seriesKeys, points },
		};
	}

	if (spec.family === "histogram") {
		const nums: number[] = [];
		for (const row of scoped) {
			const n = canonicalCellToNumber(row.cells[spec.xColumnId]);
			if (n !== null) nums.push(n);
		}
		nums.sort((a, b) => a - b);
		const n = nums.length;
		if (n === 0) {
			return {
				family: "histogram",
				totalRowsInView,
				validObservations: 0,
				excludedObservations: totalRowsInView,
				unit: spec.unit,
				histogram: [],
			};
		}

		const min = nums[0] ?? 0;
		const max = nums[n - 1] ?? 0;
		if (min === max) {
			// Degenerate min === max -> 1 bin per dashboard.md & F09
			return {
				family: "histogram",
				totalRowsInView,
				validObservations: n,
				excludedObservations: totalRowsInView - n,
				unit: spec.unit,
				methodNote: "single_bin_constant",
				histogram: [{ label: `${min}`, start: min, end: max, count: n }],
			};
		}

		const q1 = interpolateQuantile(nums, 0.25);
		const q3 = interpolateQuantile(nums, 0.75);
		const iqr = q3 - q1;
		const maxBins = spec.maxHistogramBins ?? 24;
		let binCount: number;
		let methodNote: string;

		if (iqr > 0) {
			const fdWidth = (2 * iqr) / Math.cbrt(n);
			const rawBins = Math.ceil((max - min) / fdWidth);
			binCount = Math.max(2, Math.min(maxBins, rawBins));
			methodNote = "freedman_diaconis";
		} else {
			binCount = Math.max(2, Math.min(maxBins, Math.ceil(Math.sqrt(n))));
			methodNote = "sqrt_fallback_iqr_zero";
		}

		const width = (max - min) / binCount;
		const bins: HistogramBinDatum[] = Array.from(
			{ length: binCount },
			(_, idx) => {
				const start = min + idx * width;
				const end = idx === binCount - 1 ? max : min + (idx + 1) * width;
				return {
					label: `${start.toFixed(1)}–${end.toFixed(1)}`,
					start,
					end,
					count: 0,
				};
			},
		);

		for (const val of nums) {
			let idx = Math.floor((val - min) / width);
			// Include maximum in the final bin per dashboard.md
			if (idx >= binCount) idx = binCount - 1;
			if (idx < 0) idx = 0;
			const targetBin = bins[idx];
			if (targetBin) targetBin.count += 1;
		}

		return {
			family: "histogram",
			totalRowsInView,
			validObservations: n,
			excludedObservations: totalRowsInView - n,
			unit: spec.unit,
			methodNote,
			histogram: bins,
		};
	}

	// Scatter plot with deterministic hash-seeded sampling on rid when exceeding cap
	const allPoints: ScatterPointDatum[] = [];
	if (spec.yColumnId) {
		for (const row of scoped) {
			const x = canonicalCellToNumber(row.cells[spec.xColumnId]);
			const y = canonicalCellToNumber(row.cells[spec.yColumnId]);
			if (x !== null && y !== null) {
				allPoints.push({ rid: row.rid, x, y });
			}
		}
	}

	const maxPoints = spec.maxScatterPoints ?? 2_000;
	let rendered = allPoints;
	let sampled = false;
	if (allPoints.length > maxPoints) {
		sampled = true;
		rendered = [...allPoints]
			.sort((a, b) => {
				const ha = canonicalDigestHex(`scatter:${a.rid}`);
				const hb = canonicalDigestHex(`scatter:${b.rid}`);
				if (ha !== hb) return ha < hb ? -1 : 1;
				return a.rid - b.rid;
			})
			.slice(0, maxPoints);
	}

	return {
		family: "scatter",
		totalRowsInView,
		validObservations: allPoints.length,
		excludedObservations: totalRowsInView - allPoints.length,
		unit: spec.unit,
		scatter: {
			points: rendered,
			renderedCount: rendered.length,
			sampled,
		},
	};
}
