import { type CsvImportOptions, importCsvBytes } from "../adapters/csv.ts";
import { importJsonBytes, type JsonImportOptions } from "../adapters/json.ts";
import { importXlsxBytes, type XlsxImportOptions } from "../adapters/xlsx.ts";
import { executePlanStep, type StageState } from "../compiler/transforms.ts";
import {
	createFault,
	type Plan,
	type PolicySnapshot,
	type SnapshotTable,
	type StepEffectSummary,
} from "../domain/index.ts";
import {
	buildPreviewReport,
	validateAndNormalizePlan,
} from "../planner/planner.ts";
import { profileSnapshot, staleFormulaWarnings } from "../profiler/profile.ts";
import { verifyStageReadback } from "../verifier/verifier.ts";
import {
	buildDashboardSeries,
	type ChartFamily,
	movieIdColumn,
	type ViewFilterSpec,
} from "../views/dashboard/series.ts";
import { exportVerifiedCsv, rejectedCsvColumns } from "../views/export-csv.ts";
import {
	exportGenreRelation,
	verifiedGenreStep,
} from "../views/export-genres.ts";
import { exportVerifiedHtml } from "../views/export-html.ts";
import { exportVerifiedJson } from "../views/export-json.ts";
import { exportVerifiedXlsx } from "../views/export-xlsx.ts";
import { type StoredVerifiedRun, WorkerScheduler } from "./scheduler.ts";

/**
 * Creates a fully wired WorkerScheduler connecting all adapters, profiler, planner,
 * compiler, independent verifier, dashboard views, and CSV/XLSX/HTML exporters.
 */
export function createDataFlowScheduler(options?: {
	generation?: number;
	now?: () => number;
}): WorkerScheduler {
	let runSeq = 0;

	return new WorkerScheduler({
		generation: options?.generation ?? 1,
		now: options?.now,
		hooks: {
			async onImport(payload, token) {
				const format = String(payload.format ?? "csv");
				const bytes = payload.bytes as Uint8Array;
				const workspace = { generation: token.generation, epoch: token.epoch };

				if (format === "csv") {
					const res = importCsvBytes(
						bytes,
						(payload.options as CsvImportOptions) ?? {},
						workspace,
					);
					if (res.kind === "ok") return { kind: "ok", snapshot: res.snapshot };
					if (res.kind === "needs_input") {
						return {
							kind: "needs_input",
							data: { fault: res.fault, candidates: res.candidates },
						};
					}
					return { kind: "error", fault: res.fault };
				}

				if (format === "xlsx") {
					const res = importXlsxBytes(
						bytes,
						(payload.options as XlsxImportOptions) ?? {},
						workspace,
					);
					if (res.kind === "ok") return { kind: "ok", snapshot: res.snapshot };
					if (res.kind === "needs_input") {
						return {
							kind: "needs_input",
							data: {
								fault: res.fault,
								availableSheets: res.availableSheets,
								headerChoice: res.headerChoice,
							},
						};
					}
					return { kind: "error", fault: res.fault };
				}

				if (format === "json") {
					const res = importJsonBytes(
						bytes,
						(payload.options as JsonImportOptions) ?? {},
						workspace,
					);
					if (res.kind === "ok") return { kind: "ok", snapshot: res.snapshot };
					if (res.kind === "needs_input") {
						return {
							kind: "needs_input",
							data: { fault: res.fault, candidateTables: res.candidateTables },
						};
					}
					return { kind: "error", fault: res.fault };
				}

				return {
					kind: "error",
					fault: createFault({
						code: "INPUT_UNSUPPORTED",
						family: "IMP01",
						reason: "unsupported_format",
						phase: "IMPORT",
						safeArgs: { format },
					}),
				};
			},

			async onProfile(snapshot: SnapshotTable, policy: PolicySnapshot) {
				return profileSnapshot(snapshot, policy);
			},

			async onPreview(
				snapshot: SnapshotTable,
				plan: Plan,
				policy: PolicySnapshot,
				draftSeq: number,
			) {
				const res = buildPreviewReport(snapshot, plan, policy, draftSeq);
				if (!res.ok) {
					throw res.fault;
				}
				return res.report;
			},

			async onRun(snapshot, plan, policy, grant, token) {
				const validated = validateAndNormalizePlan(
					plan,
					snapshot.descriptor.columns,
					policy,
				);
				if (!validated.ok) return { kind: "error", fault: validated.fault };

				let state: StageState = {
					columns: snapshot.descriptor.columns.map((c) => ({ ...c })),
					rows: snapshot.rows,
					aggregateViews: {},
				};
				const stepEffects: StepEffectSummary[] = [];
				const rejectedByStep: NonNullable<StoredVerifiedRun["rejectedByStep"]> =
					Object.create(null);

				for (const step of validated.normalized.activeSteps) {
					if (token.cancelled) {
						return {
							kind: "error",
							fault: createFault({
								code: "CANCELLED",
								reason: "cancelled_during_stage_execution",
								phase: "RUN",
							}),
						};
					}
					const res = executePlanStep(state, step, policy);
					if (res.effect.removedRowCount > 0) {
						const kept = new Set(res.nextState.rows.map((row) => row.rid));
						const reason =
							step.op === "deduplicate" ? "duplicate_removed" : "filtered_out";
						rejectedByStep[step.id] = {
							columns: rejectedCsvColumns(state.columns),
							rows: state.rows
								.filter((row) => !kept.has(row.rid))
								.map((row) => ({
									...row,
									cells: {
										...row.cells,
										_rid: { tag: "integer", value: String(row.rid) },
										_reason: { tag: "text", value: reason },
									},
								})),
						};
					}
					state = res.nextState;
					stepEffects.push(res.effect);
				}

				const lastEffect = stepEffects.at(-1);
				if (
					lastEffect &&
					snapshot.formulas.length &&
					stepEffects.some((e) => e.removedRowCount || e.modifiedCellCount)
				)
					lastEffect.warnings.push(
						...staleFormulaWarnings(snapshot, state.rows),
					);
				runSeq += 1;
				const runId = `run-${token.generation}-${token.epoch}-${runSeq}`;
				const verified = verifyStageReadback(
					snapshot,
					plan,
					policy,
					grant,
					{
						columns: state.columns,
						rows: state.rows,
						aggregateViews: state.aggregateViews,
						stepEffects,
					},
					runId,
				);

				if (!verified.ok) {
					return { kind: "error", fault: verified.fault };
				}

				return {
					kind: "ok",
					run: {
						plan,
						manifest: verified.manifest,
						rows: verified.rows,
						rejectedByStep,
						aggregateViews: verified.aggregateViews,
					},
				};
			},

			async onExport(run, format, options) {
				if (format === "csv" && typeof options.genreStepId === "string") {
					const step =
						run.plan && verifiedGenreStep(run.plan, options.genreStepId);
					if (
						!step ||
						!run.manifest.columns.some((c) => c.columnId === step.source)
					)
						return {
							kind: "error",
							fault: createFault({
								code: "EXPORT_FAILED",
								phase: "EXPORT",
								reason: "genre_source_unavailable",
							}),
						};
					return {
						kind: "ok",
						data: exportGenreRelation(run.rows, step.source, step.key),
					};
				}
				if (format === "csv" && typeof options.rejectedStepId === "string") {
					const rejected = run.rejectedByStep?.[options.rejectedStepId];
					const expected = run.manifest.stepEffects.find(
						(effect) => effect.stepId === options.rejectedStepId,
					)?.removedRowCount;
					if (!rejected || expected !== rejected.rows.length) {
						return {
							kind: "error",
							fault: createFault({
								code: "EXPORT_FAILED",
								reason: "verified_rejected_rows_unavailable",
								phase: "EXPORT",
							}),
						};
					}
					const res = exportVerifiedCsv(
						{ columns: rejected.columns, verifiedRowCount: expected },
						rejected.rows,
					);
					return res.ok
						? { kind: "ok", data: { ...res.artifact } }
						: { kind: "error", fault: res.fault };
				}
				if (format === "csv") {
					const res = exportVerifiedCsv(run.manifest, run.rows, {
						formulaEscape: options.formulaEscape !== false,
					});
					if (!res.ok) return { kind: "error", fault: res.fault };
					return { kind: "ok", data: { ...res.artifact } };
				}
				if (format === "xlsx") {
					const res = exportVerifiedXlsx(run.manifest, run.rows);
					if (!res.ok) return { kind: "error", fault: res.fault };
					return { kind: "ok", data: { ...res.artifact } };
				}
				if (format === "json") {
					const res = exportVerifiedJson(run.manifest, run.rows);
					if (!res.ok) return { kind: "error", fault: res.fault };
					return { kind: "ok", data: { ...res.artifact } };
				}
				const rawChartSpecs = Array.isArray(options.charts)
					? (options.charts as {
							title: string;
							reasonCode?: string;
							origin?: "primary" | "fallback" | "local_fallback" | "manual";
							family: ChartFamily;
							xColumnId: string;
							yColumnId?: string;
							seriesColumnId?: string;
							aggregation?: "sum" | "mean" | "count";
							genreAttribution?: "none" | "equal_split" | "primary";
							genreDelimiter?: string;
							topN?: number;
						}[])
					: [];
				const charts = rawChartSpecs.map((spec) => ({
					title: spec.title,
					reasonCode: spec.reasonCode,
					origin: spec.origin,
					series: buildDashboardSeries(run.rows, {
						movieIdColumnId: movieIdColumn(run.manifest.columns),
						family: spec.family,
						xColumnId: spec.xColumnId,
						yColumnId: spec.yColumnId,
						seriesColumnId: spec.seriesColumnId,
						aggregation: spec.aggregation,
						genreAttribution: spec.genreAttribution,
						genreDelimiter: spec.genreDelimiter,
						topN: spec.topN,
					}),
				}));
				const res = exportVerifiedHtml(run.manifest, run.rows, { charts });
				return { kind: "ok", data: { ...res.artifact } };
			},

			async onView(snapshot, run, payload) {
				const kind = String(payload.kind ?? "page");
				const rows = run ? run.rows : (snapshot?.rows ?? []);
				if (kind === "chart") {
					const series = buildDashboardSeries(rows, {
						movieIdColumnId: movieIdColumn(run?.manifest.columns ?? []),
						family: payload.family as ChartFamily,
						xColumnId: String(payload.xColumnId ?? "c1"),
						yColumnId:
							typeof payload.yColumnId === "string"
								? payload.yColumnId
								: undefined,
						seriesColumnId:
							typeof payload.seriesColumnId === "string"
								? payload.seriesColumnId
								: undefined,
						aggregation:
							(payload.aggregation as "sum" | "mean" | "count") ?? "sum",
						genreAttribution:
							payload.genreAttribution === "equal_split" ||
							payload.genreAttribution === "primary"
								? payload.genreAttribution
								: "none",
						genreDelimiter:
							typeof payload.genreDelimiter === "string"
								? payload.genreDelimiter
								: undefined,
						topN: typeof payload.topN === "number" ? payload.topN : undefined,
						viewFilter: payload.viewFilter as ViewFilterSpec | undefined,
					});
					return { series };
				}
				const offset = Math.max(0, Number(payload.offset ?? 0));
				const limit = Math.min(200, Math.max(1, Number(payload.limit ?? 50)));
				return {
					total: rows.length,
					offset,
					rows: rows.slice(offset, offset + limit),
				};
			},
		},
	});
}
