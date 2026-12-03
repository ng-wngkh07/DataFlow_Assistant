import {
	BUDGET_LIMITS,
	type CanonicalCell,
	canonicalCellToNumber,
	type DiagnosticRecord,
	type FormulaCellMetadata,
} from "../domain/index.ts";

export type FormulaCacheStatus = "present" | "missing_fx01" | "error_fx02";
export type FormulaEvalStatus =
	| "match"
	| "mismatch_fx07"
	| "syntax_error_fx03"
	| "unsupported_fx04"
	| "cycle_fx05"
	| "eval_error_fx06"
	| "missing_policy_fx09";

export interface FormulaAuditEntry {
	sheetId: string;
	address: string;
	formula: string;
	cacheStatus: FormulaCacheStatus;
	evalStatus: FormulaEvalStatus;
	stale: boolean;
	cachedValue: number | string | null;
	expectedValue: number | null;
	expectedAfterClean: number | null;
	dependencies: string[];
	diagnostics: DiagnosticRecord[];
}

type ExcelAst =
	| { kind: "num"; value: number }
	| { kind: "ref"; address: string }
	| { kind: "range"; cells: string[] }
	| { kind: "unary"; op: "+" | "-"; arg: ExcelAst }
	| {
			kind: "binary";
			op: "+" | "-" | "*" | "/";
			left: ExcelAst;
			right: ExcelAst;
	  }
	| { kind: "sum"; args: ExcelAst[] };

function colLettersToIndex(letters: string): number {
	let idx = 0;
	for (let i = 0; i < letters.length; i++) {
		idx = idx * 26 + (letters.charCodeAt(i) - 64);
	}
	return idx;
}

function indexToColLetters(index: number): string {
	let n = index;
	let out = "";
	while (n > 0) {
		const rem = (n - 1) % 26;
		out = String.fromCharCode(65 + rem) + out;
		n = Math.floor((n - 1) / 26);
	}
	return out;
}

function parseA1(
	raw: string,
): { col: number; row: number; normalized: string } | null {
	const m = /^\$?([A-Z]+)\$?(\d+)$/i.exec(raw.trim());
	if (!m) return null;
	const colStr = (m[1] ?? "").toUpperCase();
	const row = Number(m[2]);
	if (!Number.isInteger(row) || row <= 0) return null;
	return { col: colLettersToIndex(colStr), row, normalized: `${colStr}${row}` };
}

function expandRange(
	startRaw: string,
	endRaw: string,
	maxRangeCells: number,
):
	| { ok: true; cells: string[] }
	| { ok: false; reason: "syntax" | "unsupported" } {
	const s = parseA1(startRaw);
	const e = parseA1(endRaw);
	if (!s || !e) return { ok: false, reason: "syntax" };
	const c1 = Math.min(s.col, e.col);
	const c2 = Math.max(s.col, e.col);
	const r1 = Math.min(s.row, e.row);
	const r2 = Math.max(s.row, e.row);
	const total = (c2 - c1 + 1) * (r2 - r1 + 1);
	if (total > maxRangeCells) return { ok: false, reason: "unsupported" };
	const cells: string[] = [];
	for (let r = r1; r <= r2; r++) {
		for (let c = c1; c <= c2; c++) {
			cells.push(`${indexToColLetters(c)}${r}`);
		}
	}
	return { ok: true, cells };
}

type Token =
	| { type: "num"; raw: string }
	| { type: "ident"; raw: string }
	| { type: "op"; raw: "+" | "-" | "*" | "/" | "(" | ")" | "," | ":" };

function tokenizeFormula(
	formula: string,
):
	| { ok: true; tokens: Token[] }
	| { ok: false; kind: "syntax" | "unsupported" } {
	const s = formula.trim().replace(/^=/, "");
	if (s.includes("!") || s.includes("[") || s.includes("]")) {
		return { ok: false, kind: "unsupported" }; // Cross-sheet / external workbook reference (FX04)
	}
	const tokens: Token[] = [];
	let i = 0;
	while (i < s.length) {
		const ch = s[i] ?? "";
		if (/\s/.test(ch)) {
			i += 1;
			continue;
		}
		if (
			ch === "+" ||
			ch === "-" ||
			ch === "*" ||
			ch === "/" ||
			ch === "(" ||
			ch === ")" ||
			ch === "," ||
			ch === ":"
		) {
			tokens.push({ type: "op", raw: ch });
			i += 1;
			continue;
		}
		if (/[0-9.]/.test(ch)) {
			const start = i;
			while (i < s.length && /[0-9.]/.test(s[i] ?? "")) i += 1;
			const raw = s.slice(start, i);
			if (!/^\d+(\.\d+)?$/.test(raw)) return { ok: false, kind: "syntax" };
			tokens.push({ type: "num", raw });
			continue;
		}
		if (/[$A-Za-z_]/.test(ch)) {
			const start = i;
			while (i < s.length && /[$A-Za-z0-9_]/.test(s[i] ?? "")) i += 1;
			tokens.push({ type: "ident", raw: s.slice(start, i) });
			continue;
		}
		return { ok: false, kind: "syntax" };
	}
	return { ok: true, tokens };
}

function parseExcelFormulaAst(
	formula: string,
):
	| { ok: true; ast: ExcelAst; deps: string[] }
	| { ok: false; kind: "syntax" | "unsupported" } {
	const tokRes = tokenizeFormula(formula);
	if (!tokRes.ok) return tokRes;
	const tokens = tokRes.tokens;
	if (tokens.length === 0) return { ok: false, kind: "syntax" };

	let pos = 0;
	let nodeCount = 0;
	const deps = new Set<string>();

	function countNode(depth: number): void {
		nodeCount += 1;
		if (
			depth > BUDGET_LIMITS.maxFormulaAstDepth ||
			nodeCount > BUDGET_LIMITS.maxFormulaAstNodes
		) {
			throw new Error("UNSUPPORTED_BUDGET");
		}
	}

	function peek(): Token | undefined {
		return tokens[pos];
	}

	function parseExpr(depth: number): ExcelAst {
		let left = parseTerm(depth + 1);
		while (true) {
			const t = peek();
			if (t?.type === "op" && (t.raw === "+" || t.raw === "-")) {
				pos += 1;
				countNode(depth);
				const right = parseTerm(depth + 1);
				left = { kind: "binary", op: t.raw, left, right };
			} else {
				break;
			}
		}
		return left;
	}

	function parseTerm(depth: number): ExcelAst {
		let left = parseUnary(depth + 1);
		while (true) {
			const t = peek();
			if (t?.type === "op" && (t.raw === "*" || t.raw === "/")) {
				pos += 1;
				countNode(depth);
				const right = parseUnary(depth + 1);
				left = { kind: "binary", op: t.raw, left, right };
			} else {
				break;
			}
		}
		return left;
	}

	function parseUnary(depth: number): ExcelAst {
		const t = peek();
		if (t?.type === "op" && (t.raw === "+" || t.raw === "-")) {
			pos += 1;
			countNode(depth);
			return { kind: "unary", op: t.raw, arg: parseUnary(depth + 1) };
		}
		return parsePrimary(depth + 1);
	}

	function parsePrimary(depth: number): ExcelAst {
		const t = peek();
		if (!t) throw new Error("SYNTAX");
		if (t.type === "num") {
			pos += 1;
			countNode(depth);
			return { kind: "num", value: Number(t.raw) };
		}
		if (t.type === "op" && t.raw === "(") {
			pos += 1;
			const inner = parseExpr(depth + 1);
			const closing = peek();
			if (closing?.type !== "op" || closing.raw !== ")")
				throw new Error("SYNTAX");
			pos += 1;
			return inner;
		}
		if (t.type === "ident") {
			pos += 1;
			const next = peek();
			if (next?.type === "op" && next.raw === "(") {
				const fnName = t.raw.toUpperCase();
				if (fnName !== "SUM") throw new Error("UNSUPPORTED");
				pos += 1;
				const args: ExcelAst[] = [];
				const maybeClose = peek();
				if (maybeClose?.type === "op" && maybeClose.raw === ")")
					throw new Error("SYNTAX");
				while (true) {
					args.push(parseExpr(depth + 1));
					const sep = peek();
					if (sep?.type === "op" && sep.raw === ",") {
						pos += 1;
						continue;
					}
					if (sep?.type === "op" && sep.raw === ")") {
						pos += 1;
						break;
					}
					throw new Error("SYNTAX");
				}
				countNode(depth);
				return { kind: "sum", args };
			}
			if (next?.type === "op" && next.raw === ":") {
				pos += 1;
				const endTok = peek();
				if (endTok?.type !== "ident") throw new Error("SYNTAX");
				pos += 1;
				const expanded = expandRange(
					t.raw,
					endTok.raw,
					BUDGET_LIMITS.maxFormulaRangeCells,
				);
				if (!expanded.ok) {
					throw new Error(
						expanded.reason === "unsupported" ? "UNSUPPORTED" : "SYNTAX",
					);
				}
				for (const addr of expanded.cells) deps.add(addr);
				countNode(depth);
				return { kind: "range", cells: expanded.cells };
			}
			const parsedRef = parseA1(t.raw);
			if (!parsedRef) throw new Error("UNSUPPORTED");
			deps.add(parsedRef.normalized);
			countNode(depth);
			return { kind: "ref", address: parsedRef.normalized };
		}
		throw new Error("SYNTAX");
	}

	try {
		const ast = parseExpr(1);
		if (pos !== tokens.length) return { ok: false, kind: "syntax" };
		return { ok: true, ast, deps: [...deps] };
	} catch (err) {
		const msg = err instanceof Error ? err.message : "SYNTAX";
		if (msg === "UNSUPPORTED" || msg === "UNSUPPORTED_BUDGET") {
			return { ok: false, kind: "unsupported" };
		}
		return { ok: false, kind: "syntax" };
	}
}

/**
 * Evaluates Excel formula metadata against a sheet cell map and optional post-clean cell map
 * per docs/algorithms/formula-checking.md (FX01–FX09, T07, DQ12–DQ14, F05).
 */
export function auditSheetFormulas(
	formulas: readonly FormulaCellMetadata[],
	rawCellMap: ReadonlyMap<string, CanonicalCell>,
	options?: {
		ridBySheetRow?: ReadonlyMap<number, number>;
		tolerance?: number;
		hasComparisonPolicy?: boolean;
		cleanedCellMap?: ReadonlyMap<string, CanonicalCell>;
		mutatedAddresses?: ReadonlySet<string>;
		removedAddresses?: ReadonlySet<string>;
	},
): FormulaAuditEntry[] {
	const tolerance = options?.tolerance ?? 1e-9;
	const hasPolicy = options?.hasComparisonPolicy ?? true;
	const formulaByAddr = new Map<string, FormulaCellMetadata>();
	const parsedByAddr = new Map<
		string,
		| { ok: true; ast: ExcelAst; deps: string[] }
		| { ok: false; kind: "syntax" | "unsupported" }
	>();

	for (const f of formulas) {
		const norm = parseA1(f.address)?.normalized ?? f.address.toUpperCase();
		formulaByAddr.set(norm, { ...f, address: norm });
		parsedByAddr.set(norm, parseExcelFormulaAst(f.formula));
	}

	// Detect cycles via DFS coloring (0=unvisited, 1=visiting, 2=visited)
	const color = new Map<string, number>();
	const cycleNodes = new Set<string>();

	function dfs(addr: string, stack: string[]): void {
		color.set(addr, 1);
		stack.push(addr);
		const parsed = parsedByAddr.get(addr);
		if (parsed?.ok) {
			for (const dep of parsed.deps) {
				if (!formulaByAddr.has(dep)) continue;
				const c = color.get(dep) ?? 0;
				if (c === 1) {
					const idx = stack.indexOf(dep);
					for (let i = idx; i < stack.length; i++) {
						const node = stack[i];
						if (node) cycleNodes.add(node);
					}
				} else if (c === 0) {
					dfs(dep, stack);
				}
			}
		}
		stack.pop();
		color.set(addr, 2);
	}

	for (const addr of formulaByAddr.keys()) {
		if ((color.get(addr) ?? 0) === 0) dfs(addr, []);
	}

	// Build reverse dependency graph to propagate FX08 staleness
	const reverseDeps = new Map<string, Set<string>>();
	for (const [addr, parsed] of parsedByAddr.entries()) {
		if (!parsed.ok) continue;
		for (const dep of parsed.deps) {
			const set = reverseDeps.get(dep) ?? new Set<string>();
			set.add(addr);
			reverseDeps.set(dep, set);
		}
	}

	const staleAddresses = new Set<string>();
	const staleQueue: string[] = [];
	if (options?.mutatedAddresses) {
		for (const a of options.mutatedAddresses) staleQueue.push(a.toUpperCase());
	}
	if (options?.removedAddresses) {
		for (const a of options.removedAddresses) staleQueue.push(a.toUpperCase());
	}
	for (let i = 0; i < staleQueue.length; i++) {
		const cur = staleQueue[i];
		if (!cur) continue;
		const dependents = reverseDeps.get(cur);
		if (!dependents) continue;
		for (const depAddr of dependents) {
			if (!staleAddresses.has(depAddr)) {
				staleAddresses.add(depAddr);
				staleQueue.push(depAddr);
			}
		}
	}

	function makeEvaluator(
		cellSource: ReadonlyMap<string, CanonicalCell>,
		removed?: ReadonlySet<string>,
	) {
		const memo = new Map<
			string,
			{ ok: true; value: number } | { ok: false; reason: string }
		>();

		function evalAst(
			ast: ExcelAst,
		): { ok: true; value: number } | { ok: false; reason: string } {
			switch (ast.kind) {
				case "num":
					return Number.isFinite(ast.value)
						? { ok: true, value: ast.value }
						: { ok: false, reason: "overflow" };
				case "ref": {
					if (removed?.has(ast.address))
						return { ok: false, reason: "dependency_removed" };
					if (formulaByAddr.has(ast.address)) return evalAddress(ast.address);
					const cell = cellSource.get(ast.address);
					if (!cell) return { ok: false, reason: "missing_reference" };
					if (cell.tag === "error")
						return { ok: false, reason: `cell_error:${cell.code}` };
					const n = canonicalCellToNumber(cell);
					if (n === null) return { ok: false, reason: "non_numeric_operand" };
					return { ok: true, value: n };
				}
				case "range":
					return { ok: false, reason: "range_outside_sum" };
				case "unary": {
					const inner = evalAst(ast.arg);
					if (!inner.ok) return inner;
					return {
						ok: true,
						value: ast.op === "-" ? -inner.value : inner.value,
					};
				}
				case "binary": {
					const l = evalAst(ast.left);
					if (!l.ok) return l;
					const r = evalAst(ast.right);
					if (!r.ok) return r;
					if (ast.op === "/") {
						if (r.value === 0) return { ok: false, reason: "division_by_zero" };
						return { ok: true, value: l.value / r.value };
					}
					if (ast.op === "+") return { ok: true, value: l.value + r.value };
					if (ast.op === "-") return { ok: true, value: l.value - r.value };
					return { ok: true, value: l.value * r.value };
				}
				case "sum": {
					let total = 0;
					for (const arg of ast.args) {
						if (arg.kind === "range") {
							for (const cellAddr of arg.cells) {
								if (removed?.has(cellAddr))
									return { ok: false, reason: "dependency_removed" };
								if (formulaByAddr.has(cellAddr)) {
									const sub = evalAddress(cellAddr);
									if (!sub.ok) return sub;
									total += sub.value;
									continue;
								}
								const cell = cellSource.get(cellAddr);
								if (
									!cell ||
									cell.tag === "missing" ||
									cell.tag === "null" ||
									cell.tag === "blank" ||
									cell.tag === "text"
								) {
									// SUM range ignores text/blank/null per formula-checking.md
									continue;
								}
								if (cell.tag === "error")
									return { ok: false, reason: `cell_error:${cell.code}` };
								const n = canonicalCellToNumber(cell);
								if (n !== null) total += n;
							}
						} else {
							const sub = evalAst(arg);
							if (!sub.ok) return sub;
							total += sub.value;
						}
					}
					return { ok: true, value: total };
				}
			}
		}

		function evalAddress(
			addr: string,
		): { ok: true; value: number } | { ok: false; reason: string } {
			const cached = memo.get(addr);
			if (cached) return cached;
			if (cycleNodes.has(addr)) {
				const res = { ok: false as const, reason: "circular_reference" };
				memo.set(addr, res);
				return res;
			}
			const parsed = parsedByAddr.get(addr);
			if (!parsed?.ok) {
				const res = {
					ok: false as const,
					reason: "dependency_formula_invalid",
				};
				memo.set(addr, res);
				return res;
			}
			const res = evalAst(parsed.ast);
			memo.set(addr, res);
			return res;
		}

		return { evalAddress };
	}

	const rawEval = makeEvaluator(rawCellMap);
	const cleanEval = options?.cleanedCellMap
		? makeEvaluator(options.cleanedCellMap, options.removedAddresses)
		: null;

	const entries: FormulaAuditEntry[] = [];

	for (const [addr, meta] of formulaByAddr.entries()) {
		const diagnostics: DiagnosticRecord[] = [];
		const locator = {
			kind: "xlsx" as const,
			sheetId: meta.sheetId,
			address: addr,
		};

		// 1. Cache status (independent of evaluation status!)
		let cacheStatus: FormulaCacheStatus = "present";
		let cachedNum: number | null = null;
		let cachedDisplay: number | string | null = null;

		if (
			!meta.cachedCell ||
			meta.cachedCell.tag === "missing" ||
			meta.cachedCell.tag === "null"
		) {
			cacheStatus = "missing_fx01";
			diagnostics.push({
				id: `fx01-${addr}`,
				family: "FX01",
				reason: "formula_cache_missing",
				ruleVersion: 1,
				status: "VIOLATION",
				severity: "warning",
				scope: `cell:${addr}`,
				locator,
				count: 1,
				messageKey: "diag.fx01.missing_cache",
				safeArgs: { address: addr },
			});
		} else if (meta.cachedCell.tag === "error") {
			cacheStatus = "error_fx02";
			cachedDisplay = meta.cachedCell.code;
			diagnostics.push({
				id: `fx02-${addr}`,
				family: "FX02",
				reason: "formula_cache_error",
				ruleVersion: 1,
				status: "VIOLATION",
				severity: "error",
				scope: `cell:${addr}`,
				locator,
				count: 1,
				messageKey: "diag.fx02.cache_error",
				safeArgs: { address: addr, errorCode: meta.cachedCell.code },
			});
		} else {
			cachedNum = canonicalCellToNumber(meta.cachedCell);
			cachedDisplay =
				cachedNum ??
				(meta.cachedCell.tag === "text" ? meta.cachedCell.value : null);
		}

		// 2. Evaluation status
		const parsed = parsedByAddr.get(addr);
		let evalStatus: FormulaEvalStatus = "match";
		let expectedValue: number | null = null;

		if (!parsed?.ok) {
			evalStatus =
				parsed?.kind === "unsupported"
					? "unsupported_fx04"
					: "syntax_error_fx03";
			const fam = evalStatus === "unsupported_fx04" ? "FX04" : "FX03";
			diagnostics.push({
				id: `${fam.toLowerCase()}-${addr}`,
				family: fam,
				reason: evalStatus,
				ruleVersion: 1,
				status: "VIOLATION",
				severity: fam === "FX03" ? "error" : "info",
				scope: `cell:${addr}`,
				locator,
				count: 1,
				messageKey: `diag.${fam.toLowerCase()}`,
				safeArgs: { address: addr },
			});
		} else if (cycleNodes.has(addr)) {
			evalStatus = "cycle_fx05";
			diagnostics.push({
				id: `fx05-${addr}`,
				family: "FX05",
				reason: "circular_formula_reference",
				ruleVersion: 1,
				status: "VIOLATION",
				severity: "error",
				scope: `cell:${addr}`,
				locator,
				count: 1,
				messageKey: "diag.fx05.cycle",
				safeArgs: { address: addr },
			});
		} else {
			const res = rawEval.evalAddress(addr);
			if (!res.ok) {
				evalStatus = "eval_error_fx06";
				diagnostics.push({
					id: `fx06-${addr}`,
					family: "FX06",
					reason: res.reason,
					ruleVersion: 1,
					status: "VIOLATION",
					severity: "error",
					scope: `cell:${addr}`,
					locator,
					count: 1,
					messageKey: "diag.fx06.eval_error",
					safeArgs: { address: addr, reason: res.reason },
				});
			} else {
				expectedValue = res.value;
				if (!hasPolicy) {
					evalStatus = "missing_policy_fx09";
					diagnostics.push({
						id: `fx09-${addr}`,
						family: "FX09",
						reason: "missing_formula_comparison_policy",
						ruleVersion: 1,
						status: "NEEDS_DECISION",
						severity: "warning",
						scope: `cell:${addr}`,
						locator,
						count: 1,
						messageKey: "diag.fx09.policy",
						safeArgs: { address: addr },
					});
				} else if (cacheStatus === "present" && cachedNum !== null) {
					if (Math.abs(cachedNum - expectedValue) > tolerance) {
						evalStatus = "mismatch_fx07";
						diagnostics.push({
							id: `fx07-${addr}`,
							family: "FX07",
							reason: "formula_cache_mismatch",
							ruleVersion: 1,
							status: "VIOLATION",
							severity: "warning",
							scope: `cell:${addr}`,
							locator,
							count: 1,
							messageKey: "diag.fx07.mismatch",
							safeArgs: {
								address: addr,
								expected: expectedValue,
								observed: cachedNum,
							},
						});
					} else {
						evalStatus = "match";
					}
				}
			}
		}

		// 3. Stale check after cleaning (FX08)
		const stale = staleAddresses.has(addr);
		let expectedAfterClean: number | null = null;
		if (stale) {
			diagnostics.push({
				id: `fx08-${addr}`,
				family: "FX08",
				reason: "formula_cache_stale_after_clean",
				ruleVersion: 1,
				status: "VIOLATION",
				severity: "warning",
				scope: `cell:${addr}`,
				locator,
				count: 1,
				messageKey: "diag.fx08.stale",
				safeArgs: { address: addr },
			});
			if (cleanEval && parsed?.ok && !cycleNodes.has(addr)) {
				const cleanRes = cleanEval.evalAddress(addr);
				if (cleanRes.ok) {
					expectedAfterClean = cleanRes.value;
				}
			}
		}

		const sheetRow = parseA1(addr)?.row;
		const rid = sheetRow && options?.ridBySheetRow?.get(sheetRow);
		if (rid !== undefined) {
			for (const diag of diagnostics) {
				diag.rid = rid;
				diag.affectedRids = [rid];
			}
		}

		entries.push({
			sheetId: meta.sheetId,
			address: addr,
			formula: meta.formula,
			cacheStatus,
			evalStatus,
			stale,
			cachedValue: cachedDisplay,
			expectedValue,
			expectedAfterClean,
			dependencies: parsed?.ok ? parsed.deps : [],
			diagnostics,
		});
	}

	return entries;
}
