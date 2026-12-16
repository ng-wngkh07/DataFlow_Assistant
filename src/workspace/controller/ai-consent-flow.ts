import {
	AiDashboardResponseSchema,
	type AiPlanRequest,
	type AiPlanResponse,
	AiPlanResponseSchema,
	type AiPlanSuggestionItem,
	allocateDerivedColumnId,
	buildLocalFallbackDashboardSpecs,
	buildLocalFallbackPlanProposals,
	type ColumnDescriptor,
	type DiagnosticRecord,
	type ExportChartSpecLocal,
	looksLikeDictArrayColumn,
	type PlanStep,
	type PolicySnapshot,
	type PreviewRowSample,
	parseNaturalIntentRich,
	resolveAliasedDashboardCharts,
} from "../../domain/index.ts";
import type { AiGatewayResultState, PendingAiConsentState } from "./types.ts";

export const AI_CLIENT_DEADLINE_MS = 56_000;
export const AI_MAX_PAYLOAD_BYTES = 16 * 1024;

export interface LiveWorkspaceFence {
	generation: number;
	epoch: number;
	draftSeq: number;
	revision?: string;
	hasDescriptor: boolean;
	manifestRunId?: string;
	manifestPlanDigest?: string;
	manifestPolicyDigest?: string;
}

export function isConsentFenceValid(
	consent: PendingAiConsentState,
	live: LiveWorkspaceFence,
): boolean {
	if (live.generation !== consent.fence.generation) return false;
	if (live.epoch !== consent.fence.epoch) return false;
	if (live.revision !== consent.fence.revision) return false;

	if (consent.kind === "plan") {
		return live.hasDescriptor && live.draftSeq === consent.fence.draftSeq;
	}
	if (consent.kind === "export_dashboard") {
		return (
			Boolean(consent.runId) &&
			live.manifestRunId === consent.runId &&
			live.manifestPlanDigest === consent.planDigest &&
			live.manifestPolicyDigest === consent.policyDigest
		);
	}
	return live.hasDescriptor;
}

export function buildMaterializedAiStep(params: {
	suggestion: AiPlanSuggestionItem;
	columnId: string;
	aliasToColumnId: Record<string, string>;
	columns: ColumnDescriptor[];
	existingSteps: PlanStep[];
	reservedColIds: Set<string>;
	sampleRows: readonly PreviewRowSample[];
	seq: number;
	policy: PolicySnapshot;
}): PlanStep | null {
	const {
		suggestion,
		columnId,
		aliasToColumnId,
		columns,
		existingSteps,
		reservedColIds,
		sampleRows,
		seq,
		policy,
	} = params;
	const col = columns.find((c) => c.columnId === columnId);
	const id = `ai_${suggestion.op}_${seq}`;

	switch (suggestion.op) {
		case "trim_and_case":
			return {
				id,
				enabled: true,
				op: "trim_and_case",
				columnId,
				nfc: true,
				trim: true,
				collapseSpaces: true,
				casing: "none",
				locale: policy.locale,
			};

		case "remove_duplicates":
			return {
				id,
				enabled: true,
				op: "deduplicate",
				mode: "key",
				columnIds: [columnId],
				keep: "first_source",
				incompleteKey: "keep",
			};

		case "fix_data_type":
			if (col?.inferredRole === "date" || col?.inferredType === "date") {
				return {
					id,
					enabled: true,
					op: "normalize_date",
					columnId,
					inputFormat: "DMY",
					onInvalid: "keep_and_flag",
				};
			}
			return {
				id,
				enabled: true,
				op: "parse_currency",
				columnId,
				locale: policy.locale,
				currency: "USD",
				scale: 2,
				rounding: "half_up",
				onInvalid: "keep_and_flag",
			};

		case "handle_missing": {
			const isNum =
				col?.inferredType === "integer" ||
				col?.inferredType === "decimal" ||
				col?.inferredRole === "metric";
			return {
				id,
				enabled: true,
				op: "fill_missing",
				columnId,
				source: isNum
					? { kind: "statistic", stat: "median", scale: 2 }
					: { kind: "literal", value: { tag: "text", value: "UNKNOWN" } },
			};
		}

		case "filter_rows":
			return {
				id,
				enabled: true,
				op: "filter_rows",
				predicate: { kind: "null_check", columnId, op: "not_null" },
				unknownPolicy: "drop",
			};

		case "extract_code_pattern": {
			const spec = suggestion.extractSpec;
			const colSamples = sampleRows
				.map((r) => r.values[columnId] ?? "")
				.filter((v) => v.trim().length > 0);
			const looksDict =
				spec?.strategyKind === "json_dict_array" ||
				looksLikeDictArrayColumn(colSamples) ||
				/genre|the_loai/i.test(col?.displayLabel ?? "");

			const baseLabel = looksDict
				? `${(col?.displayLabel ?? columnId).slice(0, 112)}_extracted`
				: (spec?.targetLabel ?? `${col?.displayLabel ?? columnId}_part`).slice(
						0,
						120,
					);
			const usedLabels = new Set(
				columns.map((c) => c.displayLabel.toLowerCase()),
			);
			for (const step of existingSteps)
				if ("targetLabel" in step && step.targetLabel)
					usedLabels.add(step.targetLabel.toLowerCase());
			let targetLabel = baseLabel;
			for (let suffix = 2; usedLabels.has(targetLabel.toLowerCase()); suffix++)
				targetLabel = `${baseLabel}_${suffix}`;
			const targetColumnId = allocateDerivedColumnId(
				targetLabel,
				columns,
				existingSteps,
				reservedColIds,
				looksDict ? "d_genres" : "d_code",
			);
			reservedColIds.add(targetColumnId);

			let strategy: Extract<
				PlanStep,
				{ op: "extract_code_pattern" }
			>["strategy"];
			if (looksDict || spec?.strategyKind === "json_dict_array") {
				strategy = {
					kind: "json_dict_array",
					key: spec?.key ?? "name",
					outputMode: spec?.outputMode ?? "distinct_list",
					delimiter: spec?.delimiter ?? ", ",
				};
			} else if (spec?.strategyKind === "prefix") {
				strategy = { kind: "prefix", length: 4 };
			} else if (spec?.strategyKind === "slice") {
				strategy = { kind: "slice", start: 0, end: 4 };
			} else {
				strategy = {
					kind: "split",
					delimiter: spec?.delimiter ?? "-",
					index: 0,
				};
			}

			const step: PlanStep = {
				id,
				enabled: true,
				op: "extract_code_pattern",
				sourceColumnId: columnId,
				targetColumnId,
				targetLabel,
				strategy,
			};
			columns.push({
				columnId: targetColumnId,
				ordinal: columns.length,
				sourceLabel: targetLabel,
				displayLabel: targetLabel,
				inferredType: "text",
				inferredRole: strategy.kind === "json_dict_array" ? "category" : "text",
				hasLeadingZeroEvidence: false,
				derivedFromStepId: id,
			});
			existingSteps.push(step);
			return step;
		}

		case "create_calculated_column": {
			const fspec = suggestion.formulaSpec;
			const leftCol = fspec ? aliasToColumnId[fspec.leftAlias] : columnId;
			if (!leftCol) return null;
			const rightCol = fspec?.rightAlias
				? aliasToColumnId[fspec.rightAlias]
				: undefined;
			const targetLabel = (
				fspec?.targetLabel ?? `${col?.displayLabel ?? leftCol}_calc`
			).slice(0, 128);
			const targetColumnId = allocateDerivedColumnId(
				targetLabel,
				columns,
				existingSteps,
				reservedColIds,
				"d_calc",
			);
			reservedColIds.add(targetColumnId);
			const step: PlanStep = {
				id,
				enabled: true,
				op: "derive_formula_check",
				mode: "create",
				targetColumnId,
				targetLabel,
				scale: 2,
				tolerance: 0,
				expression: {
					kind: "binary",
					op: fspec?.operator ?? "*",
					left: { kind: "column", columnId: leftCol },
					right: rightCol
						? { kind: "column", columnId: rightCol }
						: { kind: "literal", value: String(fspec?.rightLiteral ?? 1) },
				},
			};
			columns.push({
				columnId: targetColumnId,
				ordinal: columns.length,
				sourceLabel: targetLabel,
				displayLabel: targetLabel,
				inferredType: "decimal",
				inferredRole: "metric",
				hasLeadingZeroEvidence: false,
				derivedFromStepId: id,
			});
			existingSteps.push(step);
			return step;
		}

		case "group_and_aggregate": {
			const numCol = columns.find(
				(c) =>
					c.columnId !== columnId &&
					(c.inferredType === "integer" ||
						c.inferredType === "decimal" ||
						c.inferredRole === "metric"),
			);
			return {
				id,
				enabled: true,
				op: "aggregate_group",
				groupColumnIds: [columnId],
				...(numCol ? { measureColumnId: numCol.columnId } : {}),
				aggregation: numCol ? "sum" : "count_rows",
				includeMissingGroup: true,
			};
		}

		case "load_data":
			return null;
	}
}

function materializeAiResponse(params: {
	response: AiPlanResponse;
	aliasToColumnId: Record<string, string>;
	columns: readonly ColumnDescriptor[];
	existingSteps: readonly PlanStep[];
	sampleRows: readonly PreviewRowSample[];
	policy: PolicySnapshot;
}): AiGatewayResultState["suggestions"] {
	const virtualColumns = params.columns.map((c) => ({ ...c }));
	const virtualSteps = [...params.existingSteps];
	const reservedColIds = new Set<string>(virtualColumns.map((c) => c.columnId));
	let seq = virtualSteps.length + 1;

	return params.response.suggestions.map((sug) => {
		const resolvedColId = params.aliasToColumnId[sug.columnAlias];
		const col = resolvedColId
			? virtualColumns.find((c) => c.columnId === resolvedColId)
			: undefined;
		const step = resolvedColId
			? buildMaterializedAiStep({
					suggestion: sug,
					columnId: resolvedColId,
					aliasToColumnId: params.aliasToColumnId,
					columns: virtualColumns,
					existingSteps: virtualSteps,
					reservedColIds,
					sampleRows: params.sampleRows,
					seq: seq++,
					policy: params.policy,
				})
			: null;

		return {
			op: sug.op,
			columnAlias: sug.columnAlias,
			columnId: resolvedColId,
			columnLabel: col?.displayLabel ?? sug.columnAlias,
			reasonCode: sug.reasonCode,
			...(step ? { step } : {}),
		};
	});
}

function extractGatewayErrorCode(status: number, body: unknown): string {
	if (typeof body === "object" && body !== null && "code" in body) {
		return `${String((body as { code: unknown }).code)} (${status})`;
	}
	return status > 0 ? `HTTP_${status}` : "NETWORK_OR_TIMEOUT";
}

function formatFallbackNote(
	locale: "vi" | "en",
	errorCode: string,
	retryAfter?: number,
): string {
	const retryHint =
		typeof retryAfter === "number" && retryAfter > 0
			? locale === "vi"
				? ` Thử lại sau ${retryAfter}s.`
				: ` Retry after ${retryAfter}s.`
			: "";
	return locale === "vi"
		? `AI Gateway không khả dụng (${errorCode}).${retryHint} Chỉ có gợi ý theo quy tắc. Chưa có kết quả AI hợp lệ.`
		: `AI Gateway unavailable (${errorCode}).${retryHint} Rules only. No validated AI result.`;
}

export async function postConsentJsonWithDeadline(params: {
	endpoint: string;
	body: unknown;
	signal: AbortSignal;
	fetchImpl?: typeof fetch;
	deadlineMs?: number;
}): Promise<
	| { ok: true; status: number; json: unknown }
	| { ok: false; status: number; json: unknown; timedOut: boolean }
> {
	const fetchFn = params.fetchImpl ?? fetch;
	const deadlineController = new AbortController();
	let timedOut = false;

	const onExternalAbort = () => deadlineController.abort();
	if (params.signal.aborted) {
		return { ok: false, status: 0, json: null, timedOut: false };
	}
	params.signal.addEventListener("abort", onExternalAbort, { once: true });

	const timer = setTimeout(() => {
		timedOut = true;
		deadlineController.abort();
	}, params.deadlineMs ?? AI_CLIENT_DEADLINE_MS);

	try {
		const res = await fetchFn(params.endpoint, {
			method: "POST",
			headers: { "Content-Type": "application/json", "X-DataFlow-Fresh": "1" },
			redirect: "error",
			body: JSON.stringify(params.body),
			signal: deadlineController.signal,
		});
		let json: unknown = null;
		try {
			json = await res.json();
		} catch {
			json = null;
		}
		if (!res.ok) {
			return { ok: false, status: res.status, json, timedOut: false };
		}
		return { ok: true, status: res.status, json };
	} catch {
		return { ok: false, status: timedOut ? 504 : 0, json: null, timedOut };
	} finally {
		clearTimeout(timer);
		params.signal.removeEventListener("abort", onExternalAbort);
	}
}

export async function executeConsentedAiPlanRequest(params: {
	consent: PendingAiConsentState;
	columns: readonly ColumnDescriptor[];
	existingSteps: readonly PlanStep[];
	policy: PolicySnapshot;
	locale: "vi" | "en";
	diagnostics: readonly DiagnosticRecord[];
	sampleRows: readonly PreviewRowSample[];
	signal: AbortSignal;
	isStillValid: () => boolean;
	fetchImpl?: typeof fetch;
}): Promise<{ stale: true } | { stale: false; result: AiGatewayResultState }> {
	const { consent } = params;
	if (!params.isStillValid()) {
		return { stale: true };
	}
	if (consent.byteLength > AI_MAX_PAYLOAD_BYTES) {
		return {
			stale: false,
			result: {
				status: "error",
				origin: "local_fallback",
				proposalId: `rejected-${Date.now()}`,
				suggestions: [],
				clarifications: [],
				errorCode: "AI_BODY_LIMIT",
				noteVi: `Payload vượt quá giới hạn 16 KiB (${consent.byteLength} bytes).`,
				noteEn: `Payload exceeds 16 KiB limit (${consent.byteLength} bytes).`,
			},
		};
	}

	const httpRes = await postConsentJsonWithDeadline({
		endpoint: consent.endpoint,
		body: consent.previewPayload,
		signal: params.signal,
		fetchImpl: params.fetchImpl,
	});

	if (!params.isStillValid() || params.signal.aborted) {
		return { stale: true };
	}

	const buildFallbackResult = (
		errorCode: string,
		retryAfter?: number,
	): AiGatewayResultState => {
		const fallbackDto = buildLocalFallbackPlanProposals(
			consent.previewPayload as AiPlanRequest,
		);
		const materialized = materializeAiResponse({
			response: fallbackDto,
			aliasToColumnId: consent.aliasToColumnId,
			columns: params.columns,
			existingSteps: params.existingSteps,
			sampleRows: params.sampleRows,
			policy: params.policy,
		});

		// Enrich with local NL suggestions if user supplied an intent prompt
		const localParse = consent.goal.trim()
			? parseNaturalIntentRich(
					consent.goal,
					params.columns,
					params.diagnostics,
					params.policy,
					{
						seqStart: params.existingSteps.length + 1,
						sampleRows: params.sampleRows,
						existingSteps: params.existingSteps,
					},
				)
			: null;

		const combined = [...materialized];
		if (localParse && localParse.steps.length > 0) {
			const seenOps = new Set(
				combined.map((c) => `${c.op}:${c.columnId ?? ""}`),
			);
			for (const [idx, step] of localParse.steps.entries()) {
				const cid =
					"columnId" in step
						? step.columnId
						: "sourceColumnId" in step
							? step.sourceColumnId
							: params.columns[0]?.columnId;
				const key = `${step.op}:${cid ?? ""}`;
				if (seenOps.has(key)) continue;
				seenOps.add(key);
				const col = params.columns.find((c) => c.columnId === cid);
				const alias =
					Object.entries(consent.aliasToColumnId).find(
						([, v]) => v === cid,
					)?.[0] ?? "p1";
				combined.push({
					op: step.op,
					columnAlias: alias,
					columnId: cid,
					columnLabel: col?.displayLabel ?? alias,
					reasonCode: `LOCAL_INTENT_${idx + 1}`,
					step,
				});
			}
		}

		return {
			status: "fallback",
			origin: "local_fallback",
			proposalId: fallbackDto.proposalId,
			suggestions: combined,
			clarifications: localParse?.unmatchedClauses.map((u) => u.clause) ?? [],
			errorCode,
			noteVi: formatFallbackNote("vi", errorCode, retryAfter),
			noteEn: formatFallbackNote("en", errorCode, retryAfter),
		};
	};

	if (!httpRes.ok) {
		const retryAfter =
			typeof httpRes.json === "object" &&
			httpRes.json !== null &&
			"retryAfter" in httpRes.json &&
			typeof (httpRes.json as { retryAfter: unknown }).retryAfter === "number"
				? (httpRes.json as { retryAfter: number }).retryAfter
				: undefined;
		return {
			stale: false,
			result: buildFallbackResult(
				extractGatewayErrorCode(httpRes.status, httpRes.json),
				retryAfter,
			),
		};
	}

	const validated = AiPlanResponseSchema.safeParse(httpRes.json);
	if (!validated.success) {
		return {
			stale: false,
			result: buildFallbackResult("AI_SCHEMA_MISMATCH"),
		};
	}

	const source =
		validated.data.providerAttempts === 0
			? "Cache"
			: validated.data.origin === "fallback"
				? "Study-Agent MLX"
				: "Gemini";
	const receipt =
		source +
		" · " +
		validated.data.providerAttempts +
		" × · " +
		validated.data.requestId.slice(0, 8);
	const columns = (consent.previewPayload as AiPlanRequest).columns;
	validated.data.suggestions = validated.data.suggestions.filter((s) => {
		const col = columns.find((c) => c.id === s.columnAlias);
		if (!col) return false;
		if (s.op === "handle_missing")
			return col.missingBand !== "[0,0]" && col.role !== "id";
		if (s.op === "fix_data_type")
			return col.role === "currency" || col.role === "date";
		return true;
	});
	if (validated.data.suggestions.length === 0) {
		return {
			stale: false,
			result: {
				status: "empty",
				origin: validated.data.origin,
				proposalId: validated.data.proposalId,
				suggestions: [],
				clarifications: validated.data.clarifications,
				noteVi: receipt + " · Không có đề xuất mới.",
				noteEn: receipt + " · No new suggestions.",
			},
		};
	}

	const materialized = materializeAiResponse({
		response: validated.data,
		aliasToColumnId: consent.aliasToColumnId,
		columns: params.columns,
		existingSteps: params.existingSteps,
		sampleRows: params.sampleRows,
		policy: params.policy,
	});

	return {
		stale: false,
		result: {
			status: materialized.length ? "success" : "empty",
			origin: validated.data.origin,
			proposalId: validated.data.proposalId,
			suggestions: materialized,
			clarifications: validated.data.clarifications,
			noteVi: `${receipt} đề xuất ${materialized.length} thao tác từ DTO ẩn danh ${consent.byteLength}B.`,
			noteEn: `${receipt} suggested ${materialized.length} action(s) from ${consent.byteLength}B anonymized DTO.`,
		},
	};
}

export async function executeConsentedDashboardRequest(params: {
	consent: PendingAiConsentState;
	columns: readonly ColumnDescriptor[];
	multiValueGenreColumnIds: readonly string[];
	signal: AbortSignal;
	isStillValid: () => boolean;
	fetchImpl?: typeof fetch;
}): Promise<
	| { stale: true }
	| {
			stale: false;
			status: "ready" | "empty" | "fallback";
			origin: "primary" | "fallback" | "local_fallback";
			proposalId?: string;
			errorCode?: string;
			specs: ExportChartSpecLocal[];
	  }
> {
	const { consent } = params;
	if (!params.isStillValid()) {
		return { stale: true };
	}

	const fallbackSpecs =
		consent.fallbackSpecs ??
		buildLocalFallbackDashboardSpecs({
			columns: params.columns,
			multiValueGenreColumnIds: params.multiValueGenreColumnIds,
		});

	if (consent.byteLength > AI_MAX_PAYLOAD_BYTES) {
		return {
			stale: false,
			status: "fallback",
			origin: "local_fallback",
			errorCode: "AI_BODY_LIMIT",
			specs: fallbackSpecs,
		};
	}

	const httpRes = await postConsentJsonWithDeadline({
		endpoint: consent.endpoint,
		body: consent.previewPayload,
		signal: params.signal,
		fetchImpl: params.fetchImpl,
	});

	if (!params.isStillValid() || params.signal.aborted) {
		return { stale: true };
	}

	if (!httpRes.ok) {
		return {
			stale: false,
			status: "fallback",
			origin: "local_fallback",
			errorCode: extractGatewayErrorCode(httpRes.status, httpRes.json),
			specs: fallbackSpecs,
		};
	}

	const validated = AiDashboardResponseSchema.safeParse(httpRes.json);
	if (!validated.success || !validated.data.providerAttempts) {
		return {
			stale: false,
			status: "fallback",
			origin: "local_fallback",
			errorCode: "AI_SCHEMA_MISMATCH",
			specs: fallbackSpecs,
		};
	}

	if (validated.data.charts.length === 0) {
		return {
			stale: false,
			status: "empty",
			origin: validated.data.origin,
			proposalId: validated.data.proposalId,
			specs: [],
		};
	}

	const resolved = resolveAliasedDashboardCharts({
		specs: validated.data.charts,
		aliasToColumnId: consent.aliasToColumnId,
		columns: params.columns,
		multiValueGenreColumnIds: params.multiValueGenreColumnIds,
	});

	if (resolved.length === 0) {
		return {
			stale: false,
			status: "fallback",
			origin: "local_fallback",
			errorCode: "AI_ALIAS_RESOLUTION_EMPTY",
			specs: fallbackSpecs,
		};
	}

	return {
		stale: false,
		status: "ready",
		origin: validated.data.origin,
		proposalId: validated.data.proposalId,
		specs: resolved,
	};
}
