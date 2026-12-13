import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { importUniversalBytes } from "../adapters/universal.ts";
import {
	executePlanStep,
	type StageReferenceTable,
	type StageState,
} from "../compiler/transforms.ts";
import {
	type ApprovalGrant,
	type ColumnDescriptor,
	CURATED_RECIPE_CATALOG,
	compilePlanToDuckDbSql,
	createDefaultPolicy,
	type DiagnosticRecord,
	detectUniversalFormat,
	evaluateQualityGate,
	type Fault,
	type InputThreatMatch,
	type Plan,
	type PlanStep,
	type PolicySnapshot,
	type ProfileReport,
	type QualityGateResult,
	type SnapshotTable,
	type StepEffectSummary,
	scanObjectDeepForPromptInjection,
	type VerifiedRunManifest,
} from "../domain/index.ts";
import { validateAndNormalizePlan } from "../planner/planner.ts";
import { profileSnapshot } from "../profiler/profile.ts";
import {
	parseRecipeFile,
	type RecipeRebindResult,
	rebindRecipeToColumns,
	serializeRecipeFile,
} from "../storage/recipes.ts";
import { verifyStageReadback } from "../verifier/verifier.ts";
import { exportVerifiedCsv } from "../views/export-csv.ts";
import { exportVerifiedHtml } from "../views/export-html.ts";
import { exportVerifiedJson } from "../views/export-json.ts";
import { exportVerifiedSql } from "../views/export-sql.ts";
import { exportVerifiedXlsx } from "../views/export-xlsx.ts";
import {
	buildSignedAuditManifest,
	type SignedAuditManifest,
	sha256BytesHex,
	sha256TextHex,
} from "./audit-sign.ts";

export type CliExportFormat = "csv" | "xlsx" | "json" | "html" | "sql";

export interface DatasetInspectionSummary {
	filename: string;
	format: string;
	byteLength: number;
	inputSha256: string;
	rowCount: number;
	columnCount: number;
	columns: Array<{
		columnId: string;
		label: string;
		inferredType: ColumnDescriptor["inferredType"];
		inferredRole: ColumnDescriptor["inferredRole"];
		hasLeadingZeroEvidence: boolean;
		missingRate: number;
	}>;
	healthScore: number | null;
	diagnosticSummary: {
		total: number;
		errors: number;
		warnings: number;
		infos: number;
		families: string[];
	};
	securityThreats: DiagnosticRecord[];
	promptInjectionScan: InputThreatMatch | null;
}

export type InspectOutcome =
	| { ok: true; summary: DatasetInspectionSummary }
	| { ok: false; exitCode: 1 | 3; error: string; fault?: Fault };

export interface ResolvedRecipePlan {
	recipeId: string;
	recipeName: string;
	recipeSource: "builtin" | "file";
	recipeSha256: string;
	steps: PlanStep[];
	rebind?: RecipeRebindResult;
}

export type ResolveRecipeOutcome =
	| { ok: true; resolved: ResolvedRecipePlan }
	| { ok: false; exitCode: 1; error: string; fault?: Fault };

export interface HeadlessRunOptions {
	inputPath: string;
	recipeSpec: string;
	referencePath?: string;
	outputFormat: CliExportFormat;
	outputFilename?: string;
	operator?: string;
	explicitBindings?: Record<string, string>;
	includeAuditHtml?: boolean;
	includeRejectedCsv?: boolean;
	failOnGate?: boolean;
	locale?: "vi-VN" | "en-US";
}

export type HeadlessRunOutcome =
	| {
			ok: true;
			exitCode: 0 | 2;
			runId: string;
			recipeId: string;
			recipeSource: "builtin" | "file";
			manifest: VerifiedRunManifest;
			qualityGate: QualityGateResult;
			outputBytes: Uint8Array;
			outputFormat: CliExportFormat;
			auditHtmlBytes?: Uint8Array;
			rejectedCsvBytes?: Uint8Array;
			rejectedRowCount: number;
			signedManifest: SignedAuditManifest;
	  }
	| {
			ok: false;
			exitCode: 1 | 3;
			error: string;
			fault?: Fault;
			ambiguousDecisions?: RecipeRebindResult["ambiguousDecisions"];
			missingSlots?: RecipeRebindResult["missingSlots"];
	  };

function loadSnapshotFromFile(
	filePath: string,
	locale: "vi-VN" | "en-US",
):
	| {
			ok: true;
			filename: string;
			snapshot: SnapshotTable;
			bytes: Uint8Array;
			inputSha256: string;
	  }
	| { ok: false; exitCode: 1; error: string; fault?: Fault } {
	if (!fs.existsSync(filePath)) {
		return {
			ok: false,
			exitCode: 1,
			error: `Input file does not exist: ${filePath}`,
		};
	}
	const bytes = new Uint8Array(fs.readFileSync(filePath));
	const filename = path.basename(filePath);
	const format = detectUniversalFormat(filename);
	if (format === "parquet") {
		return {
			ok: false,
			exitCode: 1,
			error:
				"Parquet files require browser DuckDB-WASM columnar mode in this build; convert to CSV/XLSX/JSON or open in browser workspace.",
		};
	}
	const imported = importUniversalBytes(bytes, filename, format, { locale });
	if (imported.kind === "needs_input") {
		return {
			ok: false,
			exitCode: 1,
			error: `Input "${filename}" requires interactive disambiguation before headless execution.`,
		};
	}
	if (imported.kind === "error") {
		return {
			ok: false,
			exitCode: 1,
			error: `Import failed [${imported.fault.code}]: ${imported.fault.reason}`,
			fault: imported.fault,
		};
	}
	return {
		ok: true,
		filename,
		snapshot: imported.snapshot,
		bytes,
		inputSha256: sha256BytesHex(bytes),
	};
}

export function inspectFileHeadless(
	filePath: string,
	locale: "vi-VN" | "en-US" = "en-US",
): InspectOutcome {
	const loaded = loadSnapshotFromFile(filePath, locale);
	if (!loaded.ok) return loaded;
	const policy = createDefaultPolicy({ locale });
	const profile: ProfileReport = profileSnapshot(loaded.snapshot, policy);
	const colStats = new Map(profile.columnProfiles.map((c) => [c.columnId, c]));
	const securityThreats = profile.diagnostics.filter((d) =>
		d.family.startsWith("SEC"),
	);
	const families = Array.from(
		new Set(profile.diagnostics.map((d) => d.family)),
	).sort();

	let errors = 0;
	let warnings = 0;
	let infos = 0;
	for (const d of profile.diagnostics) {
		if (d.severity === "error") errors += 1;
		else if (d.severity === "warning") warnings += 1;
		else infos += 1;
	}

	const summary: DatasetInspectionSummary = {
		filename: loaded.filename,
		format: loaded.snapshot.descriptor.format,
		byteLength: loaded.bytes.byteLength,
		inputSha256: loaded.inputSha256,
		rowCount: loaded.snapshot.rows.length,
		columnCount: loaded.snapshot.descriptor.columns.length,
		columns: loaded.snapshot.descriptor.columns.map((col) => {
			const stat = colStats.get(col.columnId);
			return {
				columnId: col.columnId,
				label: col.displayLabel,
				inferredType: col.inferredType,
				inferredRole: col.inferredRole,
				hasLeadingZeroEvidence: col.hasLeadingZeroEvidence,
				missingRate:
					stat && stat.totalRows > 0 ? stat.missingCount / stat.totalRows : 0,
			};
		}),
		healthScore: profile.health.score,
		diagnosticSummary: {
			total: profile.diagnostics.length,
			errors,
			warnings,
			infos,
			families,
		},
		securityThreats,
		promptInjectionScan: scanObjectDeepForPromptInjection(
			loaded.snapshot.descriptor.columns.map((c) => c.displayLabel),
		),
	};
	return { ok: true, summary };
}

function applyStepBindingOverride(
	step: PlanStep,
	boundColId: string,
): PlanStep {
	switch (step.op) {
		case "fill_missing":
		case "normalize_date":
		case "parse_currency":
		case "trim_and_case":
		case "standardize_categories":
		case "winsorize_outliers":
		case "rename_column":
		case "mask_pii":
			return { ...step, columnId: boundColId };
		case "extract_code_pattern":
		case "split_column":
			return { ...step, sourceColumnId: boundColId };
		case "lookup_join":
			return { ...step, leftKeyColumnId: boundColId };
		default:
			return step;
	}
}

export function resolveRecipeSpecHeadless(
	recipeSpec: string,
	columns: readonly ColumnDescriptor[],
	policy: PolicySnapshot,
	explicitBindings: Record<string, string> = {},
): ResolveRecipeOutcome {
	const builtin = CURATED_RECIPE_CATALOG.find((t) => t.id === recipeSpec);
	if (builtin) {
		const rawSteps = builtin.buildSteps(columns, policy, 1);
		const boundSteps = rawSteps.map((s) => {
			const override = explicitBindings[s.id];
			return override ? applyStepBindingOverride(s, override) : s;
		});
		const canonicalText = JSON.stringify({
			id: builtin.id,
			steps: boundSteps,
		});
		return {
			ok: true,
			resolved: {
				recipeId: builtin.id,
				recipeName: builtin.nameEn,
				recipeSource: "builtin",
				recipeSha256: sha256TextHex(canonicalText),
				steps: boundSteps,
			},
		};
	}

	if (!fs.existsSync(recipeSpec)) {
		return {
			ok: false,
			exitCode: 1,
			error: `Recipe "${recipeSpec}" is neither a built-in catalog ID nor an existing .kndf.json file.`,
		};
	}

	const recipeText = fs.readFileSync(recipeSpec, "utf8");
	const parsed = parseRecipeFile(recipeText);
	if (!parsed.ok) {
		return {
			ok: false,
			exitCode: 1,
			error: `Invalid recipe file [${parsed.fault.code}]: ${parsed.fault.reason}`,
			fault: parsed.fault,
		};
	}

	const rebind = rebindRecipeToColumns(
		parsed.recipe,
		columns,
		explicitBindings,
	);
	const canonicalText = serializeRecipeFile(parsed.recipe);
	return {
		ok: true,
		resolved: {
			recipeId: parsed.recipe.recipeId,
			recipeName: parsed.recipe.name,
			recipeSource: "file",
			recipeSha256: sha256TextHex(canonicalText),
			steps: rebind.plan.steps,
			rebind,
		},
	};
}

export function runVerifiedPipelineHeadless(
	options: HeadlessRunOptions,
): HeadlessRunOutcome {
	const locale = options.locale ?? "en-US";
	const policy = createDefaultPolicy({ locale });
	const loaded = loadSnapshotFromFile(options.inputPath, locale);
	if (!loaded.ok) return loaded;

	let referenceTable: StageReferenceTable | null = null;
	if (options.referencePath) {
		const refLoaded = loadSnapshotFromFile(options.referencePath, locale);
		if (!refLoaded.ok) return refLoaded;
		referenceTable = {
			name: path.basename(options.referencePath),
			columns: refLoaded.snapshot.descriptor.columns,
			rows: refLoaded.snapshot.rows,
		};
	}

	const resolved = resolveRecipeSpecHeadless(
		options.recipeSpec,
		loaded.snapshot.descriptor.columns,
		policy,
		options.explicitBindings ?? {},
	);
	if (!resolved.ok) return resolved;

	if (resolved.resolved.rebind) {
		const { ambiguousDecisions, missingSlots } = resolved.resolved.rebind;
		if (ambiguousDecisions.length > 0 || missingSlots.length > 0) {
			return {
				ok: false,
				exitCode: 1,
				error: `Recipe rebinding requires explicit column bindings (ambiguous=${ambiguousDecisions.length}, missing=${missingSlots.length}). Pass --bind stepId=cN.`,
				ambiguousDecisions,
				missingSlots,
			};
		}
	}

	const candidatePlan: Plan = {
		schemaVersion: 1,
		steps: resolved.resolved.steps,
	};
	const validated = validateAndNormalizePlan(
		candidatePlan,
		loaded.snapshot.descriptor.columns,
		policy,
	);
	if (!validated.ok) {
		return {
			ok: false,
			exitCode: 1,
			error: `Plan validation failed [${validated.fault.code}]: ${validated.fault.reason}`,
			fault: validated.fault,
		};
	}

	const normalizedPlan = validated.normalized.plan;

	const profileBefore = profileSnapshot(loaded.snapshot, policy);

	let state: StageState = {
		columns: loaded.snapshot.descriptor.columns.map((c) => ({ ...c })),
		rows: loaded.snapshot.rows.map((r) => ({ ...r, cells: { ...r.cells } })),
		aggregateViews: {},
		referenceTable,
	};
	const stepEffects: StepEffectSummary[] = [];

	for (const step of validated.normalized.activeSteps) {
		if (step.enabled === false) continue;
		const res = executePlanStep(state, step, policy, referenceTable);
		state = res.nextState;
		stepEffects.push(res.effect);
	}

	const nowMs = Date.now();
	const runId = `cli-${randomUUID().slice(0, 12)}`;
	const grant: ApprovalGrant = {
		approvalId: `apr-${runId}`,
		workspaceKey: loaded.snapshot.descriptor.workspaceKey,
		draftSeq: 1,
		previewId: `prv-${runId}`,
		planDigest: validated.normalized.planDigest,
		policyDigest: validated.normalized.policyDigest,
		confirmEmpty: true,
		issuedAtMs: nowMs,
		expiresAtMs: nowMs + 60_000,
		consumed: false,
	};

	const verified = verifyStageReadback(
		loaded.snapshot,
		normalizedPlan,
		policy,
		grant,
		{
			columns: state.columns,
			rows: state.rows,
			aggregateViews: state.aggregateViews,
			stepEffects,
		},
		runId,
		undefined,
		referenceTable,
	);
	if (!verified.ok) {
		return {
			ok: false,
			exitCode: 3,
			error: `Independent verification FAILED [${verified.fault.code}]: ${verified.fault.reason}`,
			fault: verified.fault,
		};
	}

	const qualityGate = evaluateQualityGate(verified.manifest, profileBefore);

	let outputBytes: Uint8Array;
	if (options.outputFormat === "csv") {
		const res = exportVerifiedCsv(verified.manifest, verified.rows, {
			formulaEscape: policy.csvFormulaEscape,
		});
		if (!res.ok) {
			return {
				ok: false,
				exitCode: 1,
				error: `CSV export failed [${res.fault.code}]: ${res.fault.reason}`,
				fault: res.fault,
			};
		}
		outputBytes = res.artifact.bytes;
	} else if (options.outputFormat === "xlsx") {
		const res = exportVerifiedXlsx(verified.manifest, verified.rows);
		if (!res.ok) {
			return {
				ok: false,
				exitCode: 1,
				error: `XLSX export failed [${res.fault.code}]: ${res.fault.reason}`,
				fault: res.fault,
			};
		}
		outputBytes = res.artifact.bytes;
	} else if (options.outputFormat === "json") {
		const res = exportVerifiedJson(verified.manifest, verified.rows);
		if (!res.ok) {
			return {
				ok: false,
				exitCode: 1,
				error: `JSON export failed [${res.fault.code}]: ${res.fault.reason}`,
				fault: res.fault,
			};
		}
		outputBytes = res.artifact.bytes;
	} else if (options.outputFormat === "html") {
		const res = exportVerifiedHtml(verified.manifest, verified.rows, {
			title: `KNdataflow Verified Report — ${loaded.filename}`,
		});
		outputBytes = res.artifact.bytes;
	} else {
		const res = exportVerifiedSql(verified.manifest, normalizedPlan, policy);
		outputBytes = res.artifact.bytes;
	}

	let auditHtmlBytes: Uint8Array | undefined;
	if (options.includeAuditHtml) {
		const htmlRes = exportVerifiedHtml(verified.manifest, verified.rows, {
			title: `KNdataflow Audit Report — ${loaded.filename}`,
		});
		auditHtmlBytes = htmlRes.artifact.bytes;
	}

	const survivingRids = new Set(verified.rows.map((r) => r.rid));
	const rejectedRows = loaded.snapshot.rows.filter(
		(r) => !survivingRids.has(r.rid),
	);
	let rejectedCsvBytes: Uint8Array | undefined;
	if (options.includeRejectedCsv) {
		const rejRes = exportVerifiedCsv(
			{
				columns: loaded.snapshot.descriptor.columns,
				verifiedRowCount: rejectedRows.length,
			},
			rejectedRows,
			{ formulaEscape: policy.csvFormulaEscape },
		);
		if (!rejRes.ok) {
			return {
				ok: false,
				exitCode: 1,
				error: `Rejected rows export failed [${rejRes.fault.code}]: ${rejRes.fault.reason}`,
				fault: rejRes.fault,
			};
		}
		rejectedCsvBytes = rejRes.artifact.bytes;
	}

	const signedManifest = buildSignedAuditManifest({
		runId,
		operator: options.operator ?? "kndf-cli",
		recipeId: resolved.resolved.recipeId,
		recipeSource: resolved.resolved.recipeSource,
		inputFilename: loaded.filename,
		outputFilename:
			options.outputFilename ?? `${loaded.filename}.${options.outputFormat}`,
		outputFormat: options.outputFormat,
		inputSha256: loaded.inputSha256,
		recipeSha256: resolved.resolved.recipeSha256,
		outputSha256: sha256BytesHex(outputBytes),
		verifiedManifest: verified.manifest,
		qualityGate,
		rejectedRowCount: rejectedRows.length,
	});

	const gateFailed = options.failOnGate && qualityGate.status === "FAIL";
	return {
		ok: true,
		exitCode: gateFailed ? 2 : 0,
		runId,
		recipeId: resolved.resolved.recipeId,
		recipeSource: resolved.resolved.recipeSource,
		manifest: verified.manifest,
		qualityGate,
		outputBytes,
		outputFormat: options.outputFormat,
		auditHtmlBytes,
		rejectedCsvBytes,
		rejectedRowCount: rejectedRows.length,
		signedManifest,
	};
}

export function exportSqlHeadless(
	filePath: string,
	recipeSpec: string,
	explicitBindings: Record<string, string> = {},
	locale: "vi-VN" | "en-US" = "en-US",
):
	| { ok: true; sql: string; planDigest: string; policyDigest: string }
	| { ok: false; exitCode: 1 | 3; error: string; fault?: Fault } {
	const policy = createDefaultPolicy({ locale });
	const loaded = loadSnapshotFromFile(filePath, locale);
	if (!loaded.ok) return loaded;

	const resolved = resolveRecipeSpecHeadless(
		recipeSpec,
		loaded.snapshot.descriptor.columns,
		policy,
		explicitBindings,
	);
	if (!resolved.ok) return resolved;

	if (resolved.resolved.rebind) {
		const { ambiguousDecisions, missingSlots } = resolved.resolved.rebind;
		if (ambiguousDecisions.length > 0 || missingSlots.length > 0) {
			return {
				ok: false,
				exitCode: 1,
				error: `Recipe rebinding requires explicit column bindings (ambiguous=${ambiguousDecisions.length}, missing=${missingSlots.length}).`,
			};
		}
	}

	const candidatePlan: Plan = {
		schemaVersion: 1,
		steps: resolved.resolved.steps,
	};
	const validated = validateAndNormalizePlan(
		candidatePlan,
		loaded.snapshot.descriptor.columns,
		policy,
	);
	if (!validated.ok) {
		return {
			ok: false,
			exitCode: 1,
			error: `Plan validation failed [${validated.fault.code}]: ${validated.fault.reason}`,
			fault: validated.fault,
		};
	}

	const sql = compilePlanToDuckDbSql(
		validated.normalized.plan,
		loaded.snapshot.descriptor.columns,
		policy,
		{
			planDigest: validated.normalized.planDigest,
			policyDigest: validated.normalized.policyDigest,
		},
	);
	return {
		ok: true,
		sql,
		planDigest: validated.normalized.planDigest,
		policyDigest: validated.normalized.policyDigest,
	};
}
