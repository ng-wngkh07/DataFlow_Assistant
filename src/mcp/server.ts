#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import readline from "node:readline";
import {
	exportSqlHeadless,
	inspectFileHeadless,
	runVerifiedPipelineHeadless,
} from "../cli/pipeline.ts";
import {
	CURATED_RECIPE_CATALOG,
	sanitizeUntrustedString,
	scanObjectDeepForPromptInjection,
} from "../domain/index.ts";

interface JsonRpcRequest {
	jsonrpc?: string;
	id?: string | number | null;
	method?: string;
	params?: Record<string, unknown>;
}

const PROTOCOL_VERSION = "2024-11-05";
const SERVER_INFO = {
	name: "kndf-mcp",
	version: "0.1.0",
};

function parseRootDir(argv: string[]): string {
	let rawRoot = process.env.DATAFLOW_MCP_ROOT ?? process.cwd();
	for (let i = 0; i < argv.length; i++) {
		const tok = argv[i];
		if (!tok) continue;
		if (tok === "--root" && argv[i + 1]) {
			rawRoot = argv[i + 1] ?? rawRoot;
			i += 1;
		} else if (tok.startsWith("--root=")) {
			rawRoot = tok.slice("--root=".length);
		}
	}
	const resolved = path.resolve(rawRoot);
	if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
		throw new Error(`MCP root directory does not exist: ${resolved}`);
	}
	return fs.realpathSync(resolved);
}

function isInsideRoot(rootReal: string, target: string): boolean {
	if (target === rootReal) return true;
	const prefix = rootReal.endsWith(path.sep)
		? rootReal
		: `${rootReal}${path.sep}`;
	return target.startsWith(prefix);
}

function resolveConfinedPath(
	rootReal: string,
	rawInput: unknown,
	mode: "read" | "write",
): string {
	if (typeof rawInput !== "string" || rawInput.trim().length === 0) {
		throw new Error("Path parameter must be a non-empty string.");
	}
	if (rawInput.includes("\0")) {
		throw new Error("Path contains forbidden null byte.");
	}
	const candidate = path.isAbsolute(rawInput)
		? path.resolve(rawInput)
		: path.resolve(rootReal, rawInput);

	if (!isInsideRoot(rootReal, candidate)) {
		throw new Error(
			`Access denied: path "${rawInput}" escapes confined MCP root directory.`,
		);
	}

	if (mode === "read") {
		if (!fs.existsSync(candidate)) {
			throw new Error(`File not found inside workspace root: ${rawInput}`);
		}
		const realTarget = fs.realpathSync(candidate);
		if (!isInsideRoot(rootReal, realTarget)) {
			throw new Error(
				`Access denied: symlink target for "${rawInput}" escapes MCP root.`,
			);
		}
		return realTarget;
	}

	// Write mode: walk up until an existing ancestor to check realpath containment
	let probe = candidate;
	const pendingSegments: string[] = [];
	while (!fs.existsSync(probe)) {
		const parent = path.dirname(probe);
		if (parent === probe) break;
		pendingSegments.unshift(path.basename(probe));
		probe = parent;
	}
	if (!fs.existsSync(probe)) {
		throw new Error(`Invalid output path ancestor for "${rawInput}".`);
	}
	const ancestorReal = fs.realpathSync(probe);
	const resolvedTarget = path.join(ancestorReal, ...pendingSegments);
	if (!isInsideRoot(rootReal, resolvedTarget)) {
		throw new Error(
			`Access denied: write target "${rawInput}" escapes confined MCP root.`,
		);
	}
	return resolvedTarget;
}

function resolveRecipeArg(rootReal: string, rawRecipe: unknown): string {
	if (typeof rawRecipe !== "string" || rawRecipe.trim().length === 0) {
		throw new Error("recipe parameter must be a non-empty string.");
	}
	const trimmed = rawRecipe.trim();
	if (CURATED_RECIPE_CATALOG.some((t) => t.id === trimmed)) {
		return trimmed;
	}
	return resolveConfinedPath(rootReal, trimmed, "read");
}

function collectWorkspaceRecipes(rootReal: string): Array<{
	relativePath: string;
	filename: string;
}> {
	const found: Array<{ relativePath: string; filename: string }> = [];
	const skipDirs = new Set(["node_modules", ".git", "dist", "build", ".qa"]);

	function walk(dir: string, depth: number): void {
		if (depth > 4 || found.length >= 100) return;
		const entries = fs.readdirSync(dir, { withFileTypes: true });
		for (const entry of entries) {
			if (entry.isDirectory()) {
				if (!skipDirs.has(entry.name)) {
					walk(path.join(dir, entry.name), depth + 1);
				}
			} else if (entry.isFile() && entry.name.endsWith(".kndf.json")) {
				const full = path.join(dir, entry.name);
				found.push({
					relativePath: path.relative(rootReal, full),
					filename: entry.name,
				});
			}
		}
	}
	walk(rootReal, 0);
	return found;
}

function sanitizeBindingsArg(raw: unknown): Record<string, string> | undefined {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return undefined;
	}
	const out: Record<string, string> = {};
	for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
		if (typeof v === "string" && v.trim()) {
			out[k] = v.trim();
		}
	}
	return out;
}

function sanitizeToolPayload<T>(payload: T): {
	data: T;
	promptInjectionWarning: string | null;
} {
	const hit = scanObjectDeepForPromptInjection(payload);
	const clean = JSON.parse(
		sanitizeUntrustedString(JSON.stringify(payload)),
	) as T;
	return {
		data: clean,
		promptInjectionWarning: hit
			? `Untrusted text flagged by rule ${hit.patternId} (${hit.excerpt})`
			: null,
	};
}

const TOOL_DEFINITIONS = [
	{
		name: "kndf_inspect_dataset",
		description:
			"Inspect a dataset inside the workspace root (schema, inferred types/roles, health score, security/formula/quality diagnostic summary). Never returns raw table rows.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["path"],
			properties: {
				path: {
					type: "string",
					description: "Relative or confined file path inside workspace root.",
				},
			},
		},
	},
	{
		name: "kndf_list_recipes",
		description:
			"List built-in offline KNdataflow curated recipes (sales, finance, crm, ecommerce, compliance) and optional .kndf.json recipe files inside the workspace root.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			properties: {
				includeWorkspaceRecipes: {
					type: "boolean",
					description: "Whether to scan workspace root for .kndf.json files.",
				},
			},
		},
	},
	{
		name: "kndf_preview_recipe",
		description:
			"Execute a dry-run of a built-in recipe ID or .kndf.json recipe in memory with 100% independent verification, returning step effects, health delta, and Quality Gate status without writing files or dumping raw rows.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["inputPath", "recipe"],
			properties: {
				inputPath: { type: "string" },
				recipe: {
					type: "string",
					description: "Built-in catalog ID or confined .kndf.json path.",
				},
				referencePath: { type: "string" },
				bindings: {
					type: "object",
					additionalProperties: { type: "string" },
				},
			},
		},
	},
	{
		name: "kndf_run_verified_recipe",
		description:
			"Run a verified data pipeline against a workspace dataset, passing 100% independent verification and Quality Gate, and write cleaned output plus optional HTML audit report, rejected rows quarantine CSV, and SHA-256 tamper-evident manifest inside the workspace root.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["inputPath", "recipe", "outputPath"],
			properties: {
				inputPath: { type: "string" },
				recipe: { type: "string" },
				outputPath: { type: "string" },
				format: {
					type: "string",
					enum: ["csv", "xlsx", "json", "html", "sql"],
				},
				referencePath: { type: "string" },
				auditHtmlPath: { type: "string" },
				manifestPath: { type: "string" },
				rejectedPath: { type: "string" },
				operator: { type: "string" },
				bindings: {
					type: "object",
					additionalProperties: { type: "string" },
				},
			},
		},
	},
	{
		name: "kndf_export_sql",
		description:
			"Compile a verified recipe + dataset schema into deterministic DuckDB SQL and optionally write a .sql file inside the workspace root.",
		inputSchema: {
			type: "object",
			additionalProperties: false,
			required: ["inputPath", "recipe"],
			properties: {
				inputPath: { type: "string" },
				recipe: { type: "string" },
				outputPath: { type: "string" },
				bindings: {
					type: "object",
					additionalProperties: { type: "string" },
				},
			},
		},
	},
];

function writeFileEnsuringDir(
	targetPath: string,
	data: Uint8Array | string,
): void {
	fs.mkdirSync(path.dirname(targetPath), { recursive: true });
	fs.writeFileSync(targetPath, data);
}

function handleToolCall(
	rootReal: string,
	name: string,
	args: Record<string, unknown>,
): { isError: boolean; payload: unknown } {
	if (name === "kndf_inspect_dataset") {
		const confined = resolveConfinedPath(rootReal, args.path, "read");
		const res = inspectFileHeadless(confined);
		if (!res.ok) {
			return { isError: true, payload: { error: res.error, fault: res.fault } };
		}
		const { data, promptInjectionWarning } = sanitizeToolPayload({
			...res.summary,
			filename: path.relative(rootReal, confined),
		});
		return {
			isError: false,
			payload: promptInjectionWarning
				? { ...data, promptInjectionWarning }
				: data,
		};
	}

	if (name === "kndf_list_recipes") {
		const builtins = CURATED_RECIPE_CATALOG.map((r) => ({
			id: r.id,
			category: r.category,
			nameEn: r.nameEn,
			descEn: r.descEn,
			tags: r.tags,
		}));
		const includeWs = Boolean(args.includeWorkspaceRecipes ?? true);
		const workspaceRecipes = includeWs ? collectWorkspaceRecipes(rootReal) : [];
		return {
			isError: false,
			payload: {
				builtins,
				workspaceRecipes,
			},
		};
	}

	if (name === "kndf_preview_recipe") {
		const inputPath = resolveConfinedPath(rootReal, args.inputPath, "read");
		const recipeSpec = resolveRecipeArg(rootReal, args.recipe);
		const referencePath = args.referencePath
			? resolveConfinedPath(rootReal, args.referencePath, "read")
			: undefined;
		const res = runVerifiedPipelineHeadless({
			inputPath,
			recipeSpec,
			referencePath,
			outputFormat: "json",
			operator: "kndf-mcp-preview",
			explicitBindings: sanitizeBindingsArg(args.bindings),
		});
		if (!res.ok) {
			return {
				isError: true,
				payload: {
					error: res.error,
					exitCode: res.exitCode,
					fault: res.fault,
					ambiguousDecisions: res.ambiguousDecisions,
					missingSlots: res.missingSlots,
				},
			};
		}
		const { data, promptInjectionWarning } = sanitizeToolPayload({
			runId: res.runId,
			recipeId: res.recipeId,
			verified: true,
			inputRowCount: res.manifest.inputRowCount,
			verifiedRowCount: res.manifest.verifiedRowCount,
			rejectedRowCount: res.rejectedRowCount,
			healthRaw: res.manifest.healthRaw,
			healthAfterRetained: res.manifest.healthAfterRetained,
			qualityGate: res.qualityGate,
			stepEffects: res.manifest.stepEffects,
			remainingDiagnosticsCount: res.manifest.remainingDiagnostics.length,
			planDigest: res.manifest.planDigest,
			policyDigest: res.manifest.policyDigest,
		});
		return {
			isError: false,
			payload: promptInjectionWarning
				? { ...data, promptInjectionWarning }
				: data,
		};
	}

	if (name === "kndf_run_verified_recipe") {
		const inputPath = resolveConfinedPath(rootReal, args.inputPath, "read");
		const recipeSpec = resolveRecipeArg(rootReal, args.recipe);
		const outputPath = resolveConfinedPath(rootReal, args.outputPath, "write");
		const referencePath = args.referencePath
			? resolveConfinedPath(rootReal, args.referencePath, "read")
			: undefined;
		const auditHtmlPath = args.auditHtmlPath
			? resolveConfinedPath(rootReal, args.auditHtmlPath, "write")
			: undefined;
		const manifestPath = args.manifestPath
			? resolveConfinedPath(rootReal, args.manifestPath, "write")
			: undefined;
		const rejectedPath = args.rejectedPath
			? resolveConfinedPath(rootReal, args.rejectedPath, "write")
			: undefined;

		const rawFmt =
			typeof args.format === "string"
				? args.format.toLowerCase()
				: path.extname(outputPath).slice(1).toLowerCase() || "csv";
		if (
			rawFmt !== "csv" &&
			rawFmt !== "xlsx" &&
			rawFmt !== "json" &&
			rawFmt !== "html" &&
			rawFmt !== "sql"
		) {
			return {
				isError: true,
				payload: { error: `Unsupported output format: ${rawFmt}` },
			};
		}

		const res = runVerifiedPipelineHeadless({
			inputPath,
			recipeSpec,
			referencePath,
			outputFormat: rawFmt,
			outputFilename: path.basename(outputPath),
			operator:
				typeof args.operator === "string" && args.operator.trim()
					? args.operator.trim()
					: "kndf-mcp",
			explicitBindings: sanitizeBindingsArg(args.bindings),
			includeAuditHtml: Boolean(auditHtmlPath),
			includeRejectedCsv: Boolean(rejectedPath),
		});
		if (!res.ok) {
			return {
				isError: true,
				payload: {
					error: res.error,
					exitCode: res.exitCode,
					fault: res.fault,
					ambiguousDecisions: res.ambiguousDecisions,
					missingSlots: res.missingSlots,
				},
			};
		}

		writeFileEnsuringDir(outputPath, res.outputBytes);
		if (auditHtmlPath && res.auditHtmlBytes) {
			writeFileEnsuringDir(auditHtmlPath, res.auditHtmlBytes);
		}
		if (rejectedPath && res.rejectedCsvBytes) {
			writeFileEnsuringDir(rejectedPath, res.rejectedCsvBytes);
		}
		if (manifestPath) {
			writeFileEnsuringDir(
				manifestPath,
				`${JSON.stringify(res.signedManifest, null, 2)}\n`,
			);
		}

		return {
			isError: false,
			payload: {
				status: "VERIFIED_OK",
				runId: res.runId,
				recipeId: res.recipeId,
				outputPath: path.relative(rootReal, outputPath),
				auditHtmlPath: auditHtmlPath
					? path.relative(rootReal, auditHtmlPath)
					: undefined,
				manifestPath: manifestPath
					? path.relative(rootReal, manifestPath)
					: undefined,
				rejectedPath: rejectedPath
					? path.relative(rootReal, rejectedPath)
					: undefined,
				inputRowCount: res.manifest.inputRowCount,
				verifiedRowCount: res.manifest.verifiedRowCount,
				rejectedRowCount: res.rejectedRowCount,
				qualityGate: res.qualityGate,
				manifestSha256: res.signedManifest.manifestSha256,
			},
		};
	}

	if (name === "kndf_export_sql") {
		const inputPath = resolveConfinedPath(rootReal, args.inputPath, "read");
		const recipeSpec = resolveRecipeArg(rootReal, args.recipe);
		const outputPath = args.outputPath
			? resolveConfinedPath(rootReal, args.outputPath, "write")
			: undefined;
		const res = exportSqlHeadless(
			inputPath,
			recipeSpec,
			sanitizeBindingsArg(args.bindings),
		);
		if (!res.ok) {
			return {
				isError: true,
				payload: { error: res.error, fault: res.fault },
			};
		}
		if (outputPath) {
			writeFileEnsuringDir(outputPath, res.sql);
		}
		return {
			isError: false,
			payload: {
				planDigest: res.planDigest,
				policyDigest: res.policyDigest,
				outputPath: outputPath
					? path.relative(rootReal, outputPath)
					: undefined,
				sql: res.sql,
			},
		};
	}

	return {
		isError: true,
		payload: { error: `Unknown tool: ${name}` },
	};
}

function sendJsonRpc(message: Record<string, unknown>): void {
	process.stdout.write(`${JSON.stringify(message)}\n`);
}

function startServer(): void {
	const rootReal = parseRootDir(process.argv.slice(2));
	const rl = readline.createInterface({
		input: process.stdin,
		crlfDelay: Number.POSITIVE_INFINITY,
	});

	rl.on("line", (line) => {
		const trimmed = line.trim();
		if (!trimmed) return;

		let req: JsonRpcRequest;
		try {
			req = JSON.parse(trimmed) as JsonRpcRequest;
		} catch {
			sendJsonRpc({
				jsonrpc: "2.0",
				id: null,
				error: { code: -32700, message: "Parse error" },
			});
			return;
		}

		const id = req?.id;
		const method = req?.method;
		const validId =
			id === undefined || typeof id === "string" || Number.isSafeInteger(id);
		if (
			req?.jsonrpc !== "2.0" ||
			!validId ||
			typeof method !== "string" ||
			!method
		) {
			sendJsonRpc({
				jsonrpc: "2.0",
				id: validId ? (id ?? null) : null,
				error: { code: -32600, message: "Invalid Request" },
			});
			return;
		}

		// JSON-RPC notification (no id): acknowledge silently
		if (id === undefined) {
			return;
		}

		if (method === "initialize") {
			sendJsonRpc({
				jsonrpc: "2.0",
				id,
				result: {
					protocolVersion: PROTOCOL_VERSION,
					capabilities: { tools: {} },
					serverInfo: SERVER_INFO,
				},
			});
			return;
		}

		if (method === "ping") {
			sendJsonRpc({ jsonrpc: "2.0", id, result: {} });
			return;
		}

		if (method === "tools/list") {
			sendJsonRpc({
				jsonrpc: "2.0",
				id,
				result: { tools: TOOL_DEFINITIONS },
			});
			return;
		}

		if (method === "tools/call") {
			const params = req.params;
			if (
				!params ||
				typeof params.name !== "string" ||
				!params.name ||
				(params.arguments !== undefined &&
					(!params.arguments ||
						typeof params.arguments !== "object" ||
						Array.isArray(params.arguments)))
			) {
				sendJsonRpc({
					jsonrpc: "2.0",
					id,
					error: { code: -32602, message: "Invalid params" },
				});
				return;
			}
			const toolName = params.name;
			const toolArgs = (params.arguments ?? {}) as Record<string, unknown>;
			try {
				const outcome = handleToolCall(rootReal, toolName, toolArgs);
				sendJsonRpc({
					jsonrpc: "2.0",
					id,
					result: {
						content: [
							{
								type: "text",
								text: JSON.stringify(outcome.payload, null, 2),
							},
						],
						isError: outcome.isError,
					},
				});
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				sendJsonRpc({
					jsonrpc: "2.0",
					id,
					result: {
						content: [
							{
								type: "text",
								text: JSON.stringify({ error: msg }, null, 2),
							},
						],
						isError: true,
					},
				});
			}
			return;
		}

		sendJsonRpc({
			jsonrpc: "2.0",
			id,
			error: { code: -32601, message: `Method not found: ${method}` },
		});
	});
}

try {
	startServer();
} catch (err) {
	const msg = err instanceof Error ? err.message : String(err);
	process.stderr.write(`kndf-mcp fatal error: ${msg}\n`);
	process.exit(1);
}
