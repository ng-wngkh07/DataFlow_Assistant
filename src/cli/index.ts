#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { CURATED_RECIPE_CATALOG } from "../domain/index.ts";
import {
	type CliExportFormat,
	exportSqlHeadless,
	inspectFileHeadless,
	runVerifiedPipelineHeadless,
} from "./pipeline.ts";

interface ParsedFlags {
	positionals: string[];
	flags: Map<string, string[]>;
}

const BOOLEAN_FLAGS = new Set(["json", "fail-on-gate", "help", "h"]);

function parseArgv(argv: string[]): ParsedFlags {
	const positionals: string[] = [];
	const flags = new Map<string, string[]>();
	let i = 0;
	while (i < argv.length) {
		const token = argv[i];
		if (!token) {
			i += 1;
			continue;
		}
		if (token === "--help" || token === "-h") {
			flags.set("help", ["true"]);
			i += 1;
			continue;
		}
		if (token.startsWith("--")) {
			const eqIdx = token.indexOf("=");
			if (eqIdx !== -1) {
				const key = token.slice(2, eqIdx);
				const val = token.slice(eqIdx + 1);
				const list = flags.get(key) ?? [];
				list.push(val);
				flags.set(key, list);
				i += 1;
				continue;
			}
			const key = token.slice(2);
			if (BOOLEAN_FLAGS.has(key)) {
				flags.set(key, ["true"]);
				i += 1;
				continue;
			}
			const next = argv[i + 1];
			if (next === undefined || next.startsWith("--")) {
				flags.set(key, ["true"]);
				i += 1;
				continue;
			}
			const list = flags.get(key) ?? [];
			list.push(next);
			flags.set(key, list);
			i += 2;
			continue;
		}
		positionals.push(token);
		i += 1;
	}
	return { positionals, flags };
}

function getFlag(
	flags: Map<string, string[]>,
	name: string,
): string | undefined {
	const vals = flags.get(name);
	return vals && vals.length > 0 ? vals[vals.length - 1] : undefined;
}

function hasFlag(flags: Map<string, string[]>, name: string): boolean {
	return flags.has(name);
}

function parseBindings(flags: Map<string, string[]>):
	| {
			ok: true;
			bindings: Record<string, string>;
	  }
	| {
			ok: false;
			error: string;
	  } {
	const raw = flags.get("bind") ?? [];
	const bindings: Record<string, string> = {};
	for (const item of raw) {
		const eq = item.indexOf("=");
		if (eq <= 0 || eq === item.length - 1) {
			return {
				ok: false,
				error: `Invalid --bind "${item}". Expected stepId=columnId (e.g. step_1=c1).`,
			};
		}
		const k = item.slice(0, eq).trim();
		const v = item.slice(eq + 1).trim();
		bindings[k] = v;
	}
	return { ok: true, bindings };
}

function writeFileEnsuringParent(
	filePath: string,
	data: Uint8Array | string,
): void {
	const dir = path.dirname(path.resolve(filePath));
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(filePath, data);
}

function printHelp(): void {
	process.stdout.write(
		`KNdataflow Commercial Headless CLI (kndf)

Usage:
  kndf recipes list [--json]
  kndf inspect --in <file> [--json]
  kndf run --in <file> --recipe <file.kndf.json|builtin-id> --out <file>
           [--ref <lookup.csv>] [--format csv|xlsx|json|html|sql]
           [--audit <report.html>] [--manifest <manifest.json>]
           [--rejected <quarantine.csv>] [--operator <name>]
           [--bind stepId=cN ...] [--fail-on-gate]
  kndf batch --in-dir <dir> --recipe <file.kndf.json|builtin-id> --out-dir <dir>
             [--ref <lookup.csv>] [--format csv|xlsx|json]
             [--audit-dir <dir>] [--manifest-dir <dir>]
             [--operator <name>] [--fail-on-gate]
  kndf sql --in <file> --recipe <file.kndf.json|builtin-id> [--out <pipeline.sql>]
           [--bind stepId=cN ...]

Exit codes:
  0  Verified success
  1  Invalid arguments, missing/malformed input, or ambiguous recipe binding
  2  Quality Gate FAIL with --fail-on-gate enabled
  3  Independent verifier rejected execution (VERIFY_FAILED / UNVERIFIABLE)
`,
	);
}

function inferFormatFromOutPath(
	outPath: string,
	explicitFormat?: string,
): CliExportFormat | null {
	const raw = (explicitFormat ?? path.extname(outPath).slice(1)).toLowerCase();
	if (
		raw === "csv" ||
		raw === "xlsx" ||
		raw === "json" ||
		raw === "html" ||
		raw === "sql"
	) {
		return raw;
	}
	if (!explicitFormat && outPath) return "csv";
	return null;
}

const SUPPORTED_BATCH_EXTENSIONS = new Set([
	".csv",
	".tsv",
	".tab",
	".psv",
	".dsv",
	".xlsx",
	".xlsm",
	".ods",
	".xlsb",
	".xls",
	".json",
	".jsonl",
	".ndjson",
	".xml",
	".html",
	".htm",
	".md",
	".markdown",
	".yaml",
	".yml",
	".txt",
	".log",
]);

function main(): number {
	const { positionals, flags } = parseArgv(process.argv.slice(2));
	const cmd = positionals[0];
	if (!cmd || hasFlag(flags, "help")) {
		printHelp();
		return 0;
	}

	if (cmd === "recipes") {
		const sub = positionals[1] ?? "list";
		if (sub !== "list") {
			process.stderr.write(`Unknown recipes subcommand: ${sub}\n`);
			return 1;
		}
		const items = CURATED_RECIPE_CATALOG.map((r) => ({
			id: r.id,
			category: r.category,
			nameEn: r.nameEn,
			nameVi: r.nameVi,
			tags: r.tags,
		}));
		if (hasFlag(flags, "json")) {
			process.stdout.write(`${JSON.stringify({ recipes: items }, null, 2)}\n`);
		} else {
			for (const r of items) {
				process.stdout.write(`${r.id}\t[${r.category}]\t${r.nameEn}\n`);
			}
		}
		return 0;
	}

	if (cmd === "inspect") {
		const inPath = getFlag(flags, "in");
		if (!inPath) {
			process.stderr.write("Missing required --in <file> flag.\n");
			return 1;
		}
		const res = inspectFileHeadless(inPath);
		if (!res.ok) {
			process.stderr.write(`${res.error}\n`);
			return res.exitCode;
		}
		if (hasFlag(flags, "json")) {
			process.stdout.write(`${JSON.stringify(res.summary, null, 2)}\n`);
		} else {
			const s = res.summary;
			process.stdout.write(
				`File: ${s.filename} (${s.format}, ${s.byteLength} bytes, sha256=${s.inputSha256.slice(0, 12)}...)\nRows: ${s.rowCount} | Columns: ${s.columnCount} | Health: ${s.healthScore ?? "N/A"}%\nDiagnostics: ${s.diagnosticSummary.total} (errors=${s.diagnosticSummary.errors}, warnings=${s.diagnosticSummary.warnings}, securityThreats=${s.securityThreats.length})\n`,
			);
			for (const c of s.columns) {
				process.stdout.write(
					`  ${c.columnId}\t${c.label}\ttype=${c.inferredType}\trole=${c.inferredRole}\tmissing=${(c.missingRate * 100).toFixed(1)}%\n`,
				);
			}
		}
		return 0;
	}

	const parsedBind = parseBindings(flags);
	if (!parsedBind.ok) {
		process.stderr.write(`${parsedBind.error}\n`);
		return 1;
	}

	if (cmd === "sql") {
		const inPath = getFlag(flags, "in");
		const recipeSpec = getFlag(flags, "recipe");
		const outPath = getFlag(flags, "out");
		if (!inPath || !recipeSpec) {
			process.stderr.write(
				"Missing required --in <file> or --recipe <spec>.\n",
			);
			return 1;
		}
		const res = exportSqlHeadless(inPath, recipeSpec, parsedBind.bindings);
		if (!res.ok) {
			process.stderr.write(`${res.error}\n`);
			return res.exitCode;
		}
		if (outPath) {
			writeFileEnsuringParent(outPath, res.sql);
			process.stdout.write(
				`Wrote verified DuckDB SQL to ${outPath} (planDigest=${res.planDigest})\n`,
			);
		} else {
			process.stdout.write(`${res.sql}\n`);
		}
		return 0;
	}

	if (cmd === "run") {
		const inPath = getFlag(flags, "in");
		const recipeSpec = getFlag(flags, "recipe");
		const outPath = getFlag(flags, "out");
		if (!inPath || !recipeSpec || !outPath) {
			process.stderr.write(
				"Missing required --in <file>, --recipe <spec>, or --out <file>.\n",
			);
			return 1;
		}
		const format = inferFormatFromOutPath(outPath, getFlag(flags, "format"));
		if (!format) {
			process.stderr.write(
				`Unsupported output format. Expected csv, xlsx, json, html, or sql.\n`,
			);
			return 1;
		}
		const auditPath = getFlag(flags, "audit");
		const manifestPath = getFlag(flags, "manifest");
		const rejectedPath = getFlag(flags, "rejected");

		const res = runVerifiedPipelineHeadless({
			inputPath: inPath,
			recipeSpec,
			referencePath: getFlag(flags, "ref"),
			outputFormat: format,
			outputFilename: path.basename(outPath),
			operator: getFlag(flags, "operator") ?? "kndf-cli",
			explicitBindings: parsedBind.bindings,
			includeAuditHtml: Boolean(auditPath),
			includeRejectedCsv: Boolean(rejectedPath),
			failOnGate: hasFlag(flags, "fail-on-gate"),
		});
		if (!res.ok) {
			process.stderr.write(`${res.error}\n`);
			return res.exitCode;
		}

		writeFileEnsuringParent(outPath, res.outputBytes);
		if (auditPath && res.auditHtmlBytes) {
			writeFileEnsuringParent(auditPath, res.auditHtmlBytes);
		}
		if (rejectedPath && res.rejectedCsvBytes) {
			writeFileEnsuringParent(rejectedPath, res.rejectedCsvBytes);
		}
		if (manifestPath) {
			writeFileEnsuringParent(
				manifestPath,
				`${JSON.stringify(res.signedManifest, null, 2)}\n`,
			);
		}

		process.stdout.write(
			JSON.stringify(
				{
					status: res.exitCode === 0 ? "VERIFIED_OK" : "QUALITY_GATE_FAILED",
					runId: res.runId,
					recipeId: res.recipeId,
					inputRowCount: res.manifest.inputRowCount,
					verifiedRowCount: res.manifest.verifiedRowCount,
					rejectedRowCount: res.rejectedRowCount,
					qualityGate: {
						status: res.qualityGate.status,
						score: res.qualityGate.score,
					},
					outputPath: outPath,
					manifestSha256: res.signedManifest.manifestSha256,
				},
				null,
				2,
			),
		);
		process.stdout.write("\n");
		return res.exitCode;
	}

	if (cmd === "batch") {
		const inDir = getFlag(flags, "in-dir");
		const recipeSpec = getFlag(flags, "recipe");
		const outDir = getFlag(flags, "out-dir");
		if (!inDir || !recipeSpec || !outDir) {
			process.stderr.write(
				"Missing required --in-dir <dir>, --recipe <spec>, or --out-dir <dir>.\n",
			);
			return 1;
		}
		if (!fs.existsSync(inDir) || !fs.statSync(inDir).isDirectory()) {
			process.stderr.write(`Input directory does not exist: ${inDir}\n`);
			return 1;
		}
		const formatRaw = (getFlag(flags, "format") ?? "csv").toLowerCase();
		if (formatRaw !== "csv" && formatRaw !== "xlsx" && formatRaw !== "json") {
			process.stderr.write(
				`Unsupported batch format "${formatRaw}". Use csv, xlsx, or json.\n`,
			);
			return 1;
		}
		const format: CliExportFormat = formatRaw;
		const auditDir = getFlag(flags, "audit-dir");
		const manifestDir = getFlag(flags, "manifest-dir");
		const failOnGate = hasFlag(flags, "fail-on-gate");
		const operator = getFlag(flags, "operator") ?? "kndf-batch";
		const refPath = getFlag(flags, "ref");

		const entries = fs
			.readdirSync(inDir, { withFileTypes: true })
			.filter(
				(e) =>
					e.isFile() &&
					SUPPORTED_BATCH_EXTENSIONS.has(path.extname(e.name).toLowerCase()),
			)
			.sort((a, b) => a.name.localeCompare(b.name));

		if (entries.length === 0) {
			process.stderr.write(`No supported tabular files found in ${inDir}\n`);
			return 1;
		}

		fs.mkdirSync(outDir, { recursive: true });
		const results: Array<Record<string, unknown>> = [];
		let worstExitCode = 0;

		// Reserve original stems before allocating names for mixed-format batches.
		const key = (name: string) => name.normalize("NFC").toLowerCase();
		const stems = entries.map((entry) => path.parse(entry.name).name);
		const reserved = new Set<string>();
		const duplicates = new Set<string>();
		for (const stem of stems) {
			const id = key(stem);
			if (reserved.has(id)) duplicates.add(id);
			reserved.add(id);
		}
		for (const entry of entries) {
			const inputPath = path.join(inDir, entry.name);
			let stem = path.parse(entry.name).name;
			if (duplicates.has(key(stem))) {
				stem = entry.name;
				let suffix = 2;
				while (reserved.has(key(stem))) stem = `${entry.name}-${suffix++}`;
				reserved.add(key(stem));
			}
			const outPath = path.join(outDir, `${stem}.verified.${format}`);
			const res = runVerifiedPipelineHeadless({
				inputPath,
				recipeSpec,
				referencePath: refPath,
				outputFormat: format,
				outputFilename: path.basename(outPath),
				operator,
				explicitBindings: parsedBind.bindings,
				includeAuditHtml: Boolean(auditDir),
				failOnGate,
			});

			if (!res.ok) {
				results.push({
					file: entry.name,
					ok: false,
					exitCode: res.exitCode,
					error: res.error,
				});
				if (res.exitCode === 3) worstExitCode = 3;
				else if (worstExitCode === 0) worstExitCode = 1;
				continue;
			}

			writeFileEnsuringParent(outPath, res.outputBytes);
			if (auditDir && res.auditHtmlBytes) {
				writeFileEnsuringParent(
					path.join(auditDir, `${stem}.audit.html`),
					res.auditHtmlBytes,
				);
			}
			if (manifestDir) {
				writeFileEnsuringParent(
					path.join(manifestDir, `${stem}.manifest.json`),
					`${JSON.stringify(res.signedManifest, null, 2)}\n`,
				);
			}

			if (res.exitCode === 2 && worstExitCode === 0) worstExitCode = 2;

			results.push({
				file: entry.name,
				ok: res.exitCode === 0,
				exitCode: res.exitCode,
				runId: res.runId,
				inputRowCount: res.manifest.inputRowCount,
				verifiedRowCount: res.manifest.verifiedRowCount,
				qualityGate: res.qualityGate.status,
				outputPath: outPath,
				manifestSha256: res.signedManifest.manifestSha256,
			});
		}

		const summary = {
			schemaVersion: "kndf.batch.v1",
			processedAtIso: new Date().toISOString(),
			recipeSpec,
			totalFiles: results.length,
			results,
		};
		writeFileEnsuringParent(
			path.join(outDir, "batch-summary.json"),
			`${JSON.stringify(summary, null, 2)}\n`,
		);
		process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
		return worstExitCode;
	}

	process.stderr.write(`Unknown command: ${cmd}\n`);
	printHelp();
	return 1;
}

process.exitCode = main();
