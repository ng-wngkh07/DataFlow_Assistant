import { useEffect, useMemo, useState } from "react";
import type {
	DiagnosticRecord,
	PreviewRowSample,
	StepEffectSummary,
} from "../../domain/index.ts";
import { formatDiagnosticTitle, type Locale } from "../i18n.ts";
import { formatLocator } from "./DataGrid.tsx";

export type LoadSourceRows = (
	ids: number[],
) => Promise<readonly PreviewRowSample[]>;

interface WarningGroup {
	step: string;
	diagnostic: DiagnosticRecord;
	ids: Set<number>;
}

function SourceRows({
	ids,
	load,
	locale,
}: {
	ids: number[];
	load: LoadSourceRows;
	locale: Locale;
}) {
	const [page, setPage] = useState(0);
	const [source, setSource] = useState<ReadonlyMap<number, string>>(new Map());
	const offset = Math.min(page, Math.floor((ids.length - 1) / 20)) * 20;
	const pageIds = useMemo(() => ids.slice(offset, offset + 20), [ids, offset]);
	useEffect(() => {
		let active = true;
		setSource(new Map());
		void load(pageIds).then((rows) => {
			if (active)
				setSource(
					new Map(rows.map((row) => [row.rid, formatLocator(row.locator)])),
				);
		});
		return () => {
			active = false;
		};
	}, [pageIds, load]);
	return (
		<div className="flex flex-wrap items-center gap-2">
			<span>{locale === "vi" ? "Dòng nguồn" : "Source rows"}</span>
			{pageIds.map((id) => (
				<span key={id} data-rid={id} className="font-mono">
					{id}
					{source.has(id) && ` (${source.get(id)})`}
				</span>
			))}
			{ids.length > 20 && (
				<>
					<button
						type="button"
						disabled={offset === 0}
						onClick={() => setPage(offset / 20 - 1)}
					>
						{locale === "vi" ? "Trước" : "Previous"}
					</button>
					<button
						type="button"
						disabled={offset + 20 >= ids.length}
						onClick={() => setPage(offset / 20 + 1)}
					>
						{locale === "vi" ? "Sau" : "Next"}
					</button>
				</>
			)}
		</div>
	);
}

export function StepDiagnostics({
	effects,
	locale,
	load,
}: {
	effects: readonly StepEffectSummary[];
	locale: Locale;
	load: LoadSourceRows;
}) {
	const groups = useMemo(() => {
		const grouped = new Map<string, WarningGroup>();
		for (const effect of effects) {
			for (const diagnostic of effect.warnings) {
				const key = JSON.stringify([
					effect.stepId,
					diagnostic.family,
					diagnostic.reason,
					diagnostic.columnId,
				]);
				let group = grouped.get(key);
				if (!group) {
					group = { step: effect.stepId, diagnostic, ids: new Set() };
					grouped.set(key, group);
				}
				for (const id of diagnostic.affectedRids ?? [])
					if (group.ids.size < 500) group.ids.add(id);
				if (diagnostic.rid && group.ids.size < 500)
					group.ids.add(diagnostic.rid);
			}
		}
		return Array.from(grouped, ([key, group]) => ({
			...group,
			key,
			rows: Array.from(group.ids).sort((a, b) => a - b),
		}));
	}, [effects]);
	return (
		<section
			data-testid="step-diagnostics"
			aria-label={locale === "vi" ? "Chẩn đoán theo bước" : "Step diagnostics"}
			className="flex flex-col gap-2 text-xs"
		>
			{groups.length === 0 ? (
				<p>
					{locale === "vi"
						? "Không có cảnh báo từ các bước."
						: "No step warnings."}
				</p>
			) : (
				groups.map(({ key, step, diagnostic, rows }) => (
					<div
						key={key}
						data-family={diagnostic.family}
						className="rounded border p-2"
					>
						<strong className="font-mono">{diagnostic.family}</strong> ·{" "}
						{formatDiagnosticTitle(diagnostic, locale)} · <code>{step}</code>
						{rows.length > 0 && (
							<SourceRows ids={rows} load={load} locale={locale} />
						)}
						{rows.length === 500 && (
							<small>
								{locale === "vi"
									? "Hiển thị tối đa 500 dòng nguồn."
									: "Up to 500 source rows shown."}
							</small>
						)}
					</div>
				))
			)}
		</section>
	);
}
