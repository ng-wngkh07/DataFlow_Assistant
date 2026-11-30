import { useMemo, useState } from "react";
import {
	evaluateSortedBounds,
	type OutlierMethod,
	type OutlierSummary,
	type UnknownPolicy,
} from "../../domain/index.ts";

interface OutlierAdvisorPanelProps {
	columnId: string;
	columnLabel: string;
	summary: OutlierSummary;
	sortedFinite: readonly number[];
	unknownCount: number;
	onAiSuggest: () => void;
	onApplyFilter: (params: {
		columnId: string;
		lower: number | null;
		upper: number | null;
		unknownPolicy: UnknownPolicy;
	}) => void;
}

export function OutlierAdvisorPanel({
	columnId,
	columnLabel,
	summary,
	sortedFinite,
	unknownCount,
	onApplyFilter,
	onAiSuggest,
}: OutlierAdvisorPanelProps) {
	const [method, setMethod] = useState<OutlierMethod>("KEEP");
	const [customUpper, setCustomUpper] = useState<number>(
		summary.p99 ?? summary.max ?? 0,
	);
	const [unknownPolicy, setUnknownPolicy] = useState<UnknownPolicy>("keep");

	const bounds = useMemo(() => {
		if (method === "KEEP") return { lower: null, upper: null };
		if (method === "TUKEY_IQR")
			return { lower: summary.tukeyLower, upper: summary.tukeyUpper };
		if (method === "P99") return { lower: null, upper: summary.p99 };
		return { lower: null, upper: customUpper };
	}, [method, summary, customUpper]);

	const evalCounts = useMemo(
		() =>
			evaluateSortedBounds(
				sortedFinite,
				unknownCount,
				bounds.lower,
				bounds.upper,
			),
		[sortedFinite, unknownCount, bounds],
	);

	return (
		<div
			className="rounded border p-3 flex flex-col gap-2 text-xs"
			style={{
				backgroundColor: "var(--bg-surface)",
				borderColor: "var(--border-subtle)",
			}}
		>
			<div className="flex items-center justify-between">
				<strong>Outlier Advisor — {columnLabel}</strong>
				{summary.reasonCode === "NUM10" && (
					<span
						className="px-2 py-0.5 rounded border"
						style={{
							borderColor: "var(--status-warn)",
							color: "var(--status-warn)",
						}}
					>
						NUM10 (n={summary.n}, IQR={summary.iqr?.toFixed(2) ?? "N/A"})
					</span>
				)}
			</div>

			<button
				type="button"
				data-testid="outlier-ai-suggest-btn"
				className="df-btn-secondary self-start px-2 py-1 rounded"
				onClick={onAiSuggest}
			>
				AI Suggest
			</button>

			<div
				className="grid grid-cols-3 gap-2"
				style={{ color: "var(--text-secondary)" }}
			>
				<div>n: {summary.n}</div>
				<div>Q1: {summary.q1?.toFixed(2) ?? "N/A"}</div>
				<div>Median: {summary.median?.toFixed(2) ?? "N/A"}</div>
				<div>Q3: {summary.q3?.toFixed(2) ?? "N/A"}</div>
				<div>IQR: {summary.iqr?.toFixed(2) ?? "N/A"}</div>
				<div>P99: {summary.p99?.toFixed(2) ?? "N/A"}</div>
			</div>

			<div className="flex flex-wrap gap-2">
				<label className="flex items-center gap-1 cursor-pointer">
					<input
						type="radio"
						name={`outlier-${columnId}`}
						checked={method === "KEEP"}
						onChange={() => setMethod("KEEP")}
					/>
					KEEP (Default)
				</label>
				<label className="flex items-center gap-1 cursor-pointer">
					<input
						type="radio"
						name={`outlier-${columnId}`}
						disabled={!summary.tukeyAvailable}
						checked={method === "TUKEY_IQR"}
						onChange={() => setMethod("TUKEY_IQR")}
					/>
					Tukey IQR ({summary.tukeyUpper?.toFixed(2) ?? "N/A"})
				</label>
				<label className="flex items-center gap-1 cursor-pointer">
					<input
						type="radio"
						name={`outlier-${columnId}`}
						disabled={!summary.p99Available}
						checked={method === "P99"}
						onChange={() => setMethod("P99")}
					/>
					P99 ({summary.p99?.toFixed(2) ?? "N/A"})
				</label>
				<label className="flex items-center gap-1 cursor-pointer">
					<input
						type="radio"
						name={`outlier-${columnId}`}
						checked={method === "CUSTOM"}
						onChange={() => setMethod("CUSTOM")}
					/>
					CUSTOM
				</label>
			</div>

			{method === "CUSTOM" && summary.min !== null && summary.max !== null && (
				<label className="flex flex-col gap-1">
					<span>Upper Threshold: {customUpper.toFixed(2)}</span>
					<input
						type="range"
						min={summary.min}
						max={summary.max}
						step={(summary.max - summary.min) / 100 || 1}
						value={customUpper}
						onChange={(e) => setCustomUpper(Number(e.target.value))}
					/>
				</label>
			)}

			<div className="flex items-center justify-between gap-2">
				<div>
					Kept: <strong>{evalCounts.keptCount}</strong> · Removed:{" "}
					<strong>{evalCounts.removedCount}</strong> · Unknown:{" "}
					<strong>{evalCounts.unknownCount}</strong>
				</div>
				<select
					aria-label="Unknown policy"
					value={unknownPolicy}
					onChange={(e) => setUnknownPolicy(e.target.value as UnknownPolicy)}
					className="px-1.5 py-0.5 rounded border"
					style={{
						backgroundColor: "var(--bg-canvas)",
						borderColor: "var(--border-subtle)",
					}}
				>
					<option value="keep">Unknown: Keep</option>
					<option value="drop">Unknown: Drop</option>
				</select>
			</div>

			{method !== "KEEP" && (
				<button
					type="button"
					className="px-3 py-1.5 rounded font-medium cursor-pointer"
					style={{
						backgroundColor: "var(--accent-primary)",
						color: "var(--accent-contrast)",
					}}
					onClick={() =>
						onApplyFilter({
							columnId,
							lower: bounds.lower,
							upper: bounds.upper,
							unknownPolicy,
						})
					}
				>
					Add Filter Step to Draft (Requires Preview & Approval)
				</button>
			)}
		</div>
	);
}
