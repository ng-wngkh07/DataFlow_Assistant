import {
	type ColumnMatchCandidate,
	foldVi,
	resolveColumnPhrase,
} from "./column-matcher.ts";
import {
	type FormulaExprAst,
	FormulaExprAstSchema,
	inspectFormulaAst,
	type PlanStep,
} from "./plan.ts";
import { BUDGET_LIMITS, type ColumnDescriptor } from "./worker-protocol.ts";

export type FormulaErrorCode =
	| "EMPTY_EXPRESSION"
	| "UNSUPPORTED_FUNCTION"
	| "SYNTAX_ERROR"
	| "INVALID_NUMBER"
	| "AMBIGUOUS_COLUMN"
	| "UNRESOLVED_COLUMN"
	| "AST_BUDGET_EXCEEDED"
	| "SCHEMA_INVALID";

export interface FormulaDisambiguation {
	ambiguityType: "ambiguous_column" | "unresolved_column";
	token: string;
	candidates: ColumnMatchCandidate[];
}

export type FormulaParseResult =
	| {
			ok: true;
			ast: FormulaExprAst;
			referencedColumnIds: string[];
	  }
	| {
			ok: false;
			code: FormulaErrorCode;
			messageVi: string;
			messageEn: string;
			disambiguations: FormulaDisambiguation[];
	  };

export interface FormulaClauseSplit {
	matched: boolean;
	mode: "create" | "check";
	targetLabel?: string;
	targetColumnHint?: string;
	rhsText: string;
	explicitFormulaIntent: boolean;
}

const ASCII_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const DECIMAL_OUTPUT_RE = /^-?\d+(\.\d+)?$/;

/**
 * Normalizes numeric strings (integers, leading-dot `.5`, scientific notation `1.01e-06`)
 * into exact canonical decimal strings matching FormulaExprAstSchema (`/^-?\d+(\.\d+)?$/`).
 */
export function normalizeDecimalLiteral(rawInput: string): string | null {
	const trimmed = rawInput.trim();
	if (!trimmed) return null;

	let s = trimmed;
	let sign = "";
	if (s.startsWith("-")) {
		sign = "-";
		s = s.slice(1);
	} else if (s.startsWith("+")) {
		s = s.slice(1);
	}
	if (!s) return null;

	if (s.startsWith(".")) {
		s = `0${s}`;
	}

	const sciMatch = /^(0|[1-9]\d*)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(s);
	if (sciMatch) {
		const numCheck = Number(trimmed);
		if (!Number.isFinite(numCheck)) return null;
		const intPart = sciMatch[1] ?? "0";
		const fracPart = sciMatch[2] ?? "";
		const exp = Number.parseInt(sciMatch[3] ?? "0", 10);
		if (!Number.isFinite(exp) || Math.abs(exp) > 60) return null;

		const digits = `${intPart}${fracPart}`;
		if (/^0+$/.test(digits)) return "0";

		const dotPos = intPart.length + exp;
		let rawOut: string;
		if (dotPos <= 0) {
			rawOut = `0.${"0".repeat(-dotPos)}${digits}`;
		} else if (dotPos >= digits.length) {
			rawOut = `${digits}${"0".repeat(dotPos - digits.length)}`;
		} else {
			rawOut = `${digits.slice(0, dotPos)}.${digits.slice(dotPos)}`;
		}

		// Trim leading zeros before dot and trailing zeros after dot
		if (rawOut.includes(".")) {
			const [iPart = "0", fPart = ""] = rawOut.split(".");
			const cleanI = iPart.replace(/^0+(?=\d)/, "") || "0";
			const cleanF = fPart.replace(/0+$/, "");
			rawOut = cleanF.length > 0 ? `${cleanI}.${cleanF}` : cleanI;
		} else {
			rawOut = rawOut.replace(/^0+(?=\d)/, "") || "0";
		}

		if (rawOut === "0") return "0";
		const finalVal = `${sign}${rawOut}`;
		return DECIMAL_OUTPUT_RE.test(finalVal) ? finalVal : null;
	}

	const stdMatch = /^(\d+)(?:\.(\d+))?$/.exec(s);
	if (!stdMatch) return null;
	const intPart = (stdMatch[1] ?? "0").replace(/^0+(?=\d)/, "") || "0";
	const fracPart = stdMatch[2];
	const combined =
		fracPart !== undefined
			? `${intPart}.${fracPart.replace(/0+$/, "") || "0"}`
			: intPart;
	// Preserve e.g. "0.50" -> "0.5", "0.00" -> "0" cleanly while keeping integer "0"
	let normalized = combined;
	if (normalized.includes(".")) {
		const [iPart = "0", fPart = ""] = normalized.split(".");
		const cleanF = fPart.replace(/0+$/, "");
		normalized = cleanF.length > 0 ? `${iPart}.${cleanF}` : iPart;
	}
	if (normalized === "0") return "0";
	const out = `${sign}${normalized}`;
	return DECIMAL_OUTPUT_RE.test(out) ? out : null;
}

/**
 * Exact BigInt scaled decimal percentage factor conversion:
 * - "10", "raw" -> "0.1"
 * - "10", "+"   -> "1.1"
 * - "15", "-"   -> "0.85"
 * - "29", "-"   -> "0.71" (zero IEEE-754 noise)
 */
export function percentToFactor(
	rawPercent: string,
	op: "+" | "-" | "raw",
): string | null {
	const norm = normalizeDecimalLiteral(rawPercent);
	if (!norm || norm.startsWith("-")) return null;
	const [intPart = "0", fracPart = ""] = norm.split(".");
	const scale = fracPart.length + 2;
	const val = BigInt(`${intPart}${fracPart}`);
	const one = 10n ** BigInt(scale);
	const scaledResult = op === "raw" ? val : op === "+" ? one + val : one - val;

	const isNeg = scaledResult < 0n;
	const absVal = isNeg ? -scaledResult : scaledResult;
	if (absVal === 0n) return "0";

	const rawDigits = absVal.toString().padStart(scale + 1, "0");
	const splitAt = rawDigits.length - scale;
	const outInt = rawDigits.slice(0, splitAt).replace(/^0+(?=\d)/, "") || "0";
	const outFrac = rawDigits.slice(splitAt).replace(/0+$/, "");
	const unsigned = outFrac.length > 0 ? `${outInt}.${outFrac}` : outInt;
	const signed = isNeg ? `-${unsigned}` : unsigned;
	return DECIMAL_OUTPUT_RE.test(signed) ? signed : null;
}

/**
 * Allocates a collision-free ASCII ID matching `/^[A-Za-z0-9_-]{1,64}$/`
 * checked against existing snapshot columns, existing plan steps, and any intra-parse reserved IDs.
 */
export function allocateDerivedColumnId(
	label: string,
	existingColumns: readonly ColumnDescriptor[],
	existingSteps: readonly PlanStep[] = [],
	extraReservedIds?: ReadonlySet<string>,
	prefix: "d_calc" | "d_code" | "d_genres" = "d_calc",
): string {
	const used = new Set<string>();
	for (const c of existingColumns) {
		used.add(c.columnId);
	}
	for (const s of existingSteps) {
		if (s.op === "derive_formula_check" && s.mode === "create") {
			used.add(s.targetColumnId);
		} else if (s.op === "extract_code_pattern") {
			used.add(s.targetColumnId);
		}
	}
	if (extraReservedIds) {
		for (const id of extraReservedIds) used.add(id);
	}

	const rawSlug = foldVi(label)
		.replace(/[^a-z0-9]+/g, "_")
		.replace(/^_+|_+$/g, "");
	const slug = (rawSlug || "col").slice(0, 40);

	let counter = 1;
	while (counter < 100_000) {
		const suffix = `_${counter}`;
		const maxSlugLen = Math.max(1, 64 - prefix.length - 1 - suffix.length);
		const candidate = `${prefix}_${slug.slice(0, maxSlugLen)}${suffix}`;
		if (!used.has(candidate) && ASCII_ID_RE.test(candidate)) {
			return candidate;
		}
		counter += 1;
	}
	return `${prefix}_col_${Date.now()}`.slice(0, 64);
}

const ARITHMETIC_SIGNAL_RE =
	/[+\-*/×÷%]|(?:^|[^a-zA-ZÀ-ỹ0-9_])(?:sum|tong|tổng)\s*\(|(?:^|[^a-zA-ZÀ-ỹ0-9_])(?:cong|cộng|tru|trừ|nhan|nhân|chia|plus|minus|times|multiplied by|divided by|over|cua|của|of)(?=$|[^a-zA-ZÀ-ỹ0-9_])/i;

function stripTrailingRowScope(rhs: string): string {
	return rhs
		.replace(
			/\s+(?:cho\s+(?:tất\s+cả|tat\s+ca|toàn\s+bộ|toan\s+bo)\s+(?:các\s+)?(?:dòng|dong|hàng|hang)|for\s+all\s+rows|on\s+all\s+rows)\s*$/i,
			"",
		)
		.trim();
}

/**
 * Separates LHS target column name/hint from RHS expression before column matching,
 * preventing target names (e.g. `Price_total` or `Doanh_thu`) from polluting RHS lookup.
 */
export function splitFormulaClause(
	clause: string,
	columns: readonly ColumnDescriptor[],
): FormulaClauseSplit {
	const clean = clause.normalize("NFC").trim();
	const folded = foldVi(clean);

	if (!clean) {
		return {
			matched: false,
			mode: "create",
			rhsText: "",
			explicitFormulaIntent: false,
		};
	}

	// Guard: never treat pure filter_rows or rename_column clauses as formula assignments
	const startsFilterOrRename =
		/^(?:lọc|loc|giữ|giu|xóa\s+dòng|xoa\s+dong|bỏ\s+dòng|bo\s+dong|loại\s+bỏ|loai\s+bo|filter|keep|drop|remove|đổi\s+tên|doi\s+ten|rename)(?=$|[^a-zA-ZÀ-ỹ0-9_])/i.test(
			clean,
		);
	const hasExplicitFormulaTrigger =
		/(?:công\s*thức|cong\s*thuc|formula|tạo\s+cột|tao\s+cot|thêm\s+cột|them\s+cot|tạo\s+biến|tao\s+bien|thêm\s+biến|them\s+bien|biến\s+mới|bien\s+moi|tính\s+cột|tinh\s+cot|cột\s+mới|cot\s+moi|create\s+column|add\s+column|new\s+column|create\s+variable|add\s+variable|derive\s+column|calculate\s+column|compute\s+column|kiểm\s+tra\s+công\s+thức|kiem\s+tra\s+cong\s+thuc|check\s+formula)/i.test(
			clean,
		);
	if (startsFilterOrRename && !hasExplicitFormulaTrigger) {
		return {
			matched: false,
			mode: "create",
			rhsText: "",
			explicitFormulaIntent: false,
		};
	}

	// 1. Check mode: "kiểm tra công thức A * B = C" / "verify formula C = A * B"
	const isCheckTrigger =
		/(?:kiểm\s+tra|kiem\s+tra|kiểm\s+chứng|kiem\s+chung|đối\s+chiếu|doi\s+chieu|\bcheck\b|\bverify\b|\breconcile\b)/i.test(
			clean,
		);
	if (isCheckTrigger && /(?<![<>!])=(?!=)/.test(clean)) {
		const eqIdx = clean.search(/(?<![<>!])=(?!=)/);
		const rawLeft = clean.slice(0, eqIdx).trim();
		const rawRight = clean.slice(eqIdx + 1).trim();
		const strippedLeft = rawLeft
			.replace(
				/^(?:kiểm\s+tra|kiem\s+tra|kiểm\s+chứng|kiem\s+chung|đối\s+chiếu|doi\s+chieu|check|verify|reconcile)(?:\s+(?:công\s*thức|cong\s*thuc|formula|cột|cot|column))?\s*/i,
				"",
			)
			.trim();
		const strippedRight = stripTrailingRowScope(rawRight);
		const rightHasOp = ARITHMETIC_SIGNAL_RE.test(foldVi(strippedRight));
		const leftHasOp = ARITHMETIC_SIGNAL_RE.test(foldVi(strippedLeft));

		if (
			rightHasOp &&
			!leftHasOp &&
			resolveColumnPhrase(strippedLeft, columns).status === "resolved"
		) {
			return {
				matched: true,
				mode: "check",
				targetColumnHint: strippedLeft,
				rhsText: strippedRight,
				explicitFormulaIntent: true,
			};
		}

		return {
			matched: true,
			mode: "check",
			targetColumnHint: strippedRight,
			rhsText: strippedLeft,
			explicitFormulaIntent: true,
		};
	}

	// 2. Create mode: explicit trigger + LHS (= | bằng | là | as | :) RHS
	const createNamedRe =
		/^(?:hãy\s+|hay\s+|vui\s+lòng\s+|vui\s+long\s+|please\s+)?(?:tạo\s+cột|tao\s+cot|thêm\s+cột|them\s+cot|tạo\s+biến|tao\s+bien|thêm\s+biến|them\s+bien|biến\s+mới|bien\s+moi|tính\s+cột|tinh\s+cot|cột\s+mới|cot\s+moi|create\s+column|add\s+column|new\s+column|create\s+variable|add\s+variable|derive\s+column|derive|calculate\s+column|calculate|compute\s+column|compute|create|add)(?:\s+(?:mới|moi|new))?(?:\s+(?:tên|ten|named|là|la))?\s+([^="'`:]+?)\s*((?<![<>!])=(?!=)|(?:^|[^a-zA-ZÀ-ỹ0-9_])(?:bằng|bang|là|la|as)(?=$|[^a-zA-ZÀ-ỹ0-9_])|:)\s*(.+)$/i;
	const mNamed = createNamedRe.exec(clean);
	if (mNamed) {
		const rawLhs = (mNamed[1] ?? "")
			.trim()
			.replace(/^["'`]+|["'`]+$/g, "")
			.trim();
		const sep = (mNamed[2] ?? "").trim().toLowerCase();
		const rawRhs = stripTrailingRowScope(mNamed[3] ?? "");
		if (
			(sep === "as" || sep === "là" || sep === "la") &&
			ARITHMETIC_SIGNAL_RE.test(foldVi(rawLhs)) &&
			!ARITHMETIC_SIGNAL_RE.test(foldVi(rawRhs))
		) {
			return {
				matched: true,
				mode: "create",
				targetLabel: rawRhs.replace(/^["'`]+|["'`]+$/g, "").trim(),
				rhsText: rawLhs,
				explicitFormulaIntent: true,
			};
		}
		return {
			matched: true,
			mode: "create",
			targetLabel: rawLhs,
			rhsText: rawRhs,
			explicitFormulaIntent: true,
		};
	}

	// 3. Create mode: postfix target ("tính Quantity * Price per Unit thành cột Doanh_thu")
	const postfixRe =
		/^(?:hãy\s+|hay\s+|please\s+)?(?:tạo\s+cột|tao\s+cot|thêm\s+cột|them\s+cot|tạo\s+biến|tao\s+bien|tính|tinh|derive|calculate|compute)\s+(.+?)\s+(?:thành\s+(?:cột\s+|biến\s+)?|thanh\s+(?:cot\s+|bien\s+)?|as\s+(?:column\s+)?)["'`]?([^"'`]+)["'`]?$/i;
	const mPostfix = postfixRe.exec(clean);
	if (mPostfix) {
		const rhs = stripTrailingRowScope(mPostfix[1] ?? "");
		const lhs = (mPostfix[2] ?? "").trim();
		if (ARITHMETIC_SIGNAL_RE.test(foldVi(rhs))) {
			return {
				matched: true,
				mode: "create",
				targetLabel: lhs,
				rhsText: rhs,
				explicitFormulaIntent: true,
			};
		}
	}

	// 4. Create mode: bare assignment ("freight_pct = freight_value / price")
	const bareAssignRe =
		/^["'`]?([A-Za-zÀ-ỹ_][A-Za-z0-9_À-ỹ ]{0,48})["'`]?\s*(?<![<>!])=(?!=)\s*(.+)$/;
	const mBare = bareAssignRe.exec(clean);
	if (mBare) {
		const lhs = (mBare[1] ?? "").trim();
		const rhs = stripTrailingRowScope(mBare[2] ?? "");
		// Distinguish formula assignment from text filter like "status = cancel"
		if (ARITHMETIC_SIGNAL_RE.test(foldVi(rhs))) {
			return {
				matched: true,
				mode: "create",
				targetLabel: lhs,
				rhsText: rhs,
				explicitFormulaIntent: true,
			};
		}
	}

	// 5. Explicit create/derive trigger with anonymous expression OR missing RHS ("Tạo cột tỷ lệ theo giá")
	const createTriggerOnlyRe =
		/^(?:hãy\s+|hay\s+|vui\s+lòng\s+|vui\s+long\s+|please\s+)?(?:tạo\s+cột|tao\s+cot|thêm\s+cột|them\s+cot|tạo\s+biến|tao\s+bien|thêm\s+biến|them\s+bien|biến\s+mới|bien\s+moi|tính\s+cột|tinh\s+cot|cột\s+mới|cot\s+moi|create\s+column|add\s+column|new\s+column|create\s+variable|add\s+variable|derive\s+column|derive|calculate\s+column|compute\s+column)(?:\s+(?:mới|moi|new))?\s*(.*)$/i;
	const mAnon = createTriggerOnlyRe.exec(clean);
	if (mAnon) {
		const rest = stripTrailingRowScope(mAnon[1] ?? "");
		if (rest && ARITHMETIC_SIGNAL_RE.test(foldVi(rest))) {
			return {
				matched: true,
				mode: "create",
				rhsText: rest,
				explicitFormulaIntent: true,
			};
		}
		return {
			matched: true,
			mode: "create",
			...(rest ? { targetLabel: rest } : {}),
			rhsText: "",
			explicitFormulaIntent: true,
		};
	}

	if (/(?:công\s*thức|cong\s*thuc|\bformula\b)/i.test(folded)) {
		return {
			matched: true,
			mode: "create",
			rhsText: "",
			explicitFormulaIntent: true,
		};
	}

	return {
		matched: false,
		mode: "create",
		rhsText: "",
		explicitFormulaIntent: false,
	};
}

type FormulaToken =
	| { kind: "number"; value: string; raw: string }
	| { kind: "percent"; value: string; rawPercent: string }
	| { kind: "column"; columnId: string; label: string }
	| { kind: "func_sum" }
	| { kind: "op"; op: "+" | "-" | "*" | "/" }
	| { kind: "lparen" }
	| { kind: "rparen" }
	| { kind: "comma" };

interface VerbalOpMatch {
	op: "+" | "-" | "*" | "/";
	length: number;
}

const VERBAL_OPS: readonly { re: RegExp; op: "+" | "-" | "*" | "/" }[] = [
	{
		re: /^(?:cộng\s+với|cong\s+voi|cộng|cong|plus)(?=$|[^a-zA-ZÀ-ỹ0-9_])/i,
		op: "+",
	},
	{
		re: /^(?:trừ\s+đi|tru\s+di|trừ|tru|minus|subtract)(?=$|[^a-zA-ZÀ-ỹ0-9_])/i,
		op: "-",
	},
	{
		re: /^(?:nhân\s+với|nhan\s+voi|nhân|nhan|multiplied\s+by|times)(?=$|[^a-zA-ZÀ-ỹ0-9_])/i,
		op: "*",
	},
	{
		re: /^(?:chia\s+cho|chia|divided\s+by|over)(?=$|[^a-zA-ZÀ-ỹ0-9_])/i,
		op: "/",
	},
];

function matchVerbalOpAt(
	src: string,
	pos: number,
	prevToken: FormulaToken | undefined,
): VerbalOpMatch | null {
	if (pos > 0 && /[a-zA-ZÀ-ỹ0-9_]/.test(src[pos - 1] ?? "")) {
		return null;
	}
	const slice = src.slice(pos);
	for (const entry of VERBAL_OPS) {
		const m = entry.re.exec(slice);
		if (m) {
			return { op: entry.op, length: m[0].length };
		}
	}
	// Standalone "x" multiplication only when preceded & followed by whitespace and after a value
	const prevIsValue =
		prevToken?.kind === "number" ||
		prevToken?.kind === "percent" ||
		prevToken?.kind === "column" ||
		prevToken?.kind === "rparen";
	if (
		prevIsValue &&
		pos > 0 &&
		/\s/.test(src[pos - 1] ?? "") &&
		/^x(?=\s)/i.test(slice)
	) {
		return { op: "*", length: 1 };
	}
	return null;
}

interface DirectColumnIndexEntry {
	column: ColumnDescriptor;
	foldedName: string;
}

function buildDirectColumnIndex(
	columns: readonly ColumnDescriptor[],
): DirectColumnIndexEntry[] {
	const entries: DirectColumnIndexEntry[] = [];
	for (const col of columns) {
		for (const rawName of [col.displayLabel, col.sourceLabel, col.columnId]) {
			const trimmed = rawName.trim();
			if (!trimmed) continue;
			entries.push({ column: col, foldedName: foldVi(trimmed) });
		}
	}
	entries.sort((a, b) => b.foldedName.length - a.foldedName.length);
	return entries;
}

function matchDirectColumnAt(
	src: string,
	pos: number,
	entries: readonly DirectColumnIndexEntry[],
): { column: ColumnDescriptor; consumeLen: number } | null {
	if (pos > 0 && /[a-zA-ZÀ-ỹ0-9_]/.test(src[pos - 1] ?? "")) {
		return null;
	}
	const restRaw = src.slice(pos);
	for (const entry of entries) {
		const target = entry.foldedName;
		if (!target) continue;
		// Consume exact length in restRaw if folded slice of same char span matches,
		// or search progressively across whitespace/punctuation boundaries.
		if (restRaw.length < target.length) {
			// Still check in case NFD expands decomposed accents vs NFC target
			const foldedPrefix = foldVi(restRaw);
			if (!foldedPrefix.startsWith(target)) continue;
		}
		// Find exact raw end index whose foldVi equals target
		let rawEnd = 0;
		for (
			let len = Math.min(restRaw.length, target.length + 12);
			len >= 1;
			len--
		) {
			const candidateRaw = restRaw.slice(0, len);
			if (foldVi(candidateRaw) === target) {
				rawEnd = len;
				break;
			}
		}
		if (rawEnd === 0) continue;
		const nextCh = restRaw[rawEnd];
		if (nextCh !== undefined && /[a-zA-ZÀ-ỹ0-9_]/.test(nextCh)) {
			continue;
		}
		return { column: entry.column, consumeLen: rawEnd };
	}
	return null;
}

function tokenizeFormula(
	rhsText: string,
	columns: readonly ColumnDescriptor[],
):
	| { ok: true; tokens: FormulaToken[] }
	| {
			ok: false;
			code: FormulaErrorCode;
			messageVi: string;
			messageEn: string;
			disambiguations: FormulaDisambiguation[];
	  } {
	const preprocessed = rhsText
		.normalize("NFC")
		.replace(/(\d+(?:\.\d+)?|\.\d+)\s*%\s*(?:của|cua|of)\b/gi, "$1% * ")
		.trim();

	if (!preprocessed) {
		return {
			ok: false,
			code: "EMPTY_EXPRESSION",
			messageVi: "Biểu thức công thức đang trống.",
			messageEn: "Formula expression is empty.",
			disambiguations: [],
		};
	}

	const directEntries = buildDirectColumnIndex(columns);
	const tokens: FormulaToken[] = [];
	let i = 0;

	while (i < preprocessed.length) {
		const ch = preprocessed[i] ?? "";
		if (/\s/.test(ch)) {
			i += 1;
			continue;
		}

		// Quoted or bracketed column reference: "Col", 'Col', [Col]
		if (ch === '"' || ch === "'" || ch === "[") {
			const closeCh = ch === "[" ? "]" : ch;
			const closeIdx = preprocessed.indexOf(closeCh, i + 1);
			if (closeIdx === -1) {
				return {
					ok: false,
					code: "SYNTAX_ERROR",
					messageVi: `Thiếu dấu đóng "${closeCh}" trong công thức.`,
					messageEn: `Missing closing "${closeCh}" in formula.`,
					disambiguations: [],
				};
			}
			const inner = preprocessed.slice(i + 1, closeIdx).trim();
			const res = resolveColumnPhrase(inner, columns);
			if (res.status === "resolved") {
				tokens.push({
					kind: "column",
					columnId: res.column.columnId,
					label: res.column.displayLabel,
				});
				i = closeIdx + 1;
				continue;
			}
			return {
				ok: false,
				code:
					res.status === "ambiguous" ? "AMBIGUOUS_COLUMN" : "UNRESOLVED_COLUMN",
				messageVi:
					res.status === "ambiguous"
						? `Tên cột "${inner}" khớp nhiều cột khác nhau.`
						: `Không tìm thấy cột "${inner}" trong bảng.`,
				messageEn:
					res.status === "ambiguous"
						? `Column reference "${inner}" matches multiple columns.`
						: `Column "${inner}" was not found in the table.`,
				disambiguations: [
					{
						ambiguityType:
							res.status === "ambiguous"
								? "ambiguous_column"
								: "unresolved_column",
						token: inner,
						candidates: res.status === "ambiguous" ? res.candidates : [],
					},
				],
			};
		}

		// Single-char operators & punctuation
		if (ch === "(") {
			tokens.push({ kind: "lparen" });
			i += 1;
			continue;
		}
		if (ch === ")") {
			tokens.push({ kind: "rparen" });
			i += 1;
			continue;
		}
		if (ch === ",") {
			tokens.push({ kind: "comma" });
			i += 1;
			continue;
		}
		if (ch === "+" || ch === "-" || ch === "*" || ch === "/") {
			tokens.push({ kind: "op", op: ch });
			i += 1;
			continue;
		}
		if (ch === "×") {
			tokens.push({ kind: "op", op: "*" });
			i += 1;
			continue;
		}
		if (ch === "÷") {
			tokens.push({ kind: "op", op: "/" });
			i += 1;
			continue;
		}

		// SUM( / TỔNG(
		const funcMatch = /^(?:sum|tổng|tong)\s*\(/i.exec(preprocessed.slice(i));
		if (
			funcMatch &&
			(i === 0 || !/[a-zA-ZÀ-ỹ0-9_]/.test(preprocessed[i - 1] ?? ""))
		) {
			tokens.push({ kind: "func_sum" });
			tokens.push({ kind: "lparen" });
			i += funcMatch[0].length;
			continue;
		}

		const call = /^([A-Za-z_][A-Za-z0-9_.]*)\s*\(/.exec(preprocessed.slice(i));
		if (call) {
			return {
				ok: false,
				code: "UNSUPPORTED_FUNCTION",
				messageVi: `Hàm ${call[1]} chưa được hỗ trợ.`,
				messageEn: `Unsupported function: ${call[1]}.`,
				disambiguations: [],
			};
		}

		// Direct known column name (handles spaces, hyphens like `col-1`, or numeric-prefixed names)
		const directCol = matchDirectColumnAt(preprocessed, i, directEntries);
		if (directCol) {
			tokens.push({
				kind: "column",
				columnId: directCol.column.columnId,
				label: directCol.column.displayLabel,
			});
			i += directCol.consumeLen;
			continue;
		}

		// Numeric literal or percentage literal
		if (/\d/.test(ch) || (ch === "." && /\d/.test(preprocessed[i + 1] ?? ""))) {
			const numMatch = /^(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(
				preprocessed.slice(i),
			);
			if (numMatch) {
				const rawNum = numMatch[0];
				const afterIdx = i + rawNum.length;
				const nextCh = preprocessed[afterIdx];
				if (nextCh === "%") {
					const pctVal = percentToFactor(rawNum, "raw");
					if (!pctVal) {
						return {
							ok: false,
							code: "INVALID_NUMBER",
							messageVi: `Phần trăm không hợp lệ: "${rawNum}%".`,
							messageEn: `Invalid percentage literal: "${rawNum}%".`,
							disambiguations: [],
						};
					}
					tokens.push({ kind: "percent", value: pctVal, rawPercent: rawNum });
					i = afterIdx + 1;
					continue;
				}
				if (
					nextCh === undefined ||
					/[\s+\-*/×÷(),]/.test(nextCh) ||
					matchVerbalOpAt(preprocessed, afterIdx, tokens[tokens.length - 1]) !==
						null
				) {
					const norm = normalizeDecimalLiteral(rawNum);
					if (!norm) {
						return {
							ok: false,
							code: "INVALID_NUMBER",
							messageVi: `Số không hợp lệ hoặc vượt giới hạn: "${rawNum}".`,
							messageEn: `Invalid or non-finite number literal: "${rawNum}".`,
							disambiguations: [],
						};
					}
					tokens.push({ kind: "number", value: norm, raw: rawNum });
					i = afterIdx;
					continue;
				}
			}
		}

		// Verbal operators
		const verbal = matchVerbalOpAt(preprocessed, i, tokens[tokens.length - 1]);
		if (verbal) {
			tokens.push({ kind: "op", op: verbal.op });
			i += verbal.length;
			continue;
		}

		// Column-prefix noise words ("cột", "column", "trường", "field", "biến") preceding an operand
		// (only reached when matchDirectColumnAt did not match a real column literally named e.g. "column")
		if (i === 0 || !/[a-zA-ZÀ-ỹ0-9_]/.test(preprocessed[i - 1] ?? "")) {
			const prefixMatch =
				/^(?:cột|cot|column|trường|truong|field|biến|bien)\s+/i.exec(
					preprocessed.slice(i),
				);
			if (prefixMatch) {
				const nextPos = i + prefixMatch[0].length;
				const afterPrefix = preprocessed.slice(nextPos);
				if (
					afterPrefix.length > 0 &&
					!/^[+\-*/×÷(),]/.test(afterPrefix) &&
					matchVerbalOpAt(preprocessed, nextPos, tokens[tokens.length - 1]) ===
						null
				) {
					i = nextPos;
					continue;
				}
			}
		}

		// Unquoted phrase span (column name, synonym like "tuổi", "đơn giá", etc.)
		const spanStart = i;
		while (i < preprocessed.length) {
			const c = preprocessed[i] ?? "";
			if (/["'[\](),+*×÷/]/.test(c)) break;
			if (c === "-") {
				// Stop at '-' unless it's part of a direct column already handled above
				break;
			}
			if (
				i > spanStart &&
				/\s/.test(preprocessed[i - 1] ?? "") &&
				matchVerbalOpAt(preprocessed, i, {
					kind: "column",
					columnId: "_",
					label: "_",
				}) !== null
			) {
				break;
			}
			if (
				i > spanStart &&
				matchDirectColumnAt(preprocessed, i, directEntries) !== null
			) {
				// Only stop if previous char was whitespace
				if (/\s/.test(preprocessed[i - 1] ?? "")) break;
			}
			i += 1;
		}

		const phrase = preprocessed.slice(spanStart, i).trim();
		if (!phrase) {
			return {
				ok: false,
				code: "SYNTAX_ERROR",
				messageVi: `Ký tự không hợp lệ gần "${preprocessed.slice(spanStart, spanStart + 12)}".`,
				messageEn: `Unexpected token near "${preprocessed.slice(spanStart, spanStart + 12)}".`,
				disambiguations: [],
			};
		}

		const res = resolveColumnPhrase(phrase, columns);
		if (res.status === "resolved") {
			tokens.push({
				kind: "column",
				columnId: res.column.columnId,
				label: res.column.displayLabel,
			});
			continue;
		}

		return {
			ok: false,
			code:
				res.status === "ambiguous" ? "AMBIGUOUS_COLUMN" : "UNRESOLVED_COLUMN",
			messageVi:
				res.status === "ambiguous"
					? `Cụm "${phrase}" khớp nhiều cột (${res.candidates.map((c) => c.column.displayLabel).join(", ")}).`
					: `Không xác định được cột "${phrase}" trong biểu thức.`,
			messageEn:
				res.status === "ambiguous"
					? `"${phrase}" matches multiple columns (${res.candidates.map((c) => c.column.displayLabel).join(", ")}).`
					: `Could not resolve column "${phrase}" in formula.`,
			disambiguations: [
				{
					ambiguityType:
						res.status === "ambiguous"
							? "ambiguous_column"
							: "unresolved_column",
					token: phrase,
					candidates: res.status === "ambiguous" ? res.candidates : [],
				},
			],
		};
	}

	return { ok: true, tokens };
}

class AstParser {
	private cursor = 0;
	private readonly tokens: readonly FormulaToken[];
	public readonly referencedCols = new Set<string>();

	constructor(tokens: readonly FormulaToken[]) {
		this.tokens = tokens;
	}

	private peek(offset = 0): FormulaToken | undefined {
		return this.tokens[this.cursor + offset];
	}

	private consume(): FormulaToken | undefined {
		const tok = this.tokens[this.cursor];
		this.cursor += 1;
		return tok;
	}

	public parse(): FormulaExprAst {
		const expr = this.parseAddSub();
		if (this.cursor < this.tokens.length) {
			throw new Error("unexpected_trailing_token");
		}
		return expr;
	}

	private parseAddSub(): FormulaExprAst {
		let left = this.parseMulDiv();
		while (true) {
			const tok = this.peek();
			if (tok?.kind !== "op" || (tok.op !== "+" && tok.op !== "-")) {
				break;
			}
			this.consume();

			// Percentage shorthand: `col + 10%` -> `col * 1.1`, `col - 15%` -> `col * 0.85`
			// ONLY when not immediately followed by `*` or `/` (precedence!)
			const nextTok = this.peek();
			const afterNext = this.peek(1);
			const nextIsMulDiv =
				afterNext?.kind === "op" &&
				(afterNext.op === "*" || afterNext.op === "/");
			if (nextTok?.kind === "percent" && !nextIsMulDiv) {
				this.consume();
				const factor = percentToFactor(nextTok.rawPercent, tok.op);
				if (!factor) throw new Error("invalid_percent");
				left = {
					kind: "binary",
					op: "*",
					left,
					right: { kind: "literal", value: factor },
				};
				continue;
			}

			const right = this.parseMulDiv();
			left = { kind: "binary", op: tok.op, left, right };
		}
		return left;
	}

	private parseMulDiv(): FormulaExprAst {
		let left = this.parseUnary();
		while (true) {
			const tok = this.peek();
			if (tok?.kind !== "op" || (tok.op !== "*" && tok.op !== "/")) {
				break;
			}
			this.consume();
			const right = this.parseUnary();
			left = { kind: "binary", op: tok.op, left, right };
		}
		return left;
	}

	private parseUnary(): FormulaExprAst {
		const tok = this.peek();
		if (tok?.kind === "op" && (tok.op === "+" || tok.op === "-")) {
			this.consume();
			const operand = this.parseUnary();
			if (tok.op === "-" && operand.kind === "literal") {
				if (operand.value === "0") return operand;
				if (!operand.value.startsWith("-")) {
					return { kind: "literal", value: `-${operand.value}` };
				}
			}
			return { kind: "unary", op: tok.op, operand };
		}
		return this.parsePrimary();
	}

	private parsePrimary(): FormulaExprAst {
		const tok = this.consume();
		if (!tok) {
			throw new Error("unexpected_eof");
		}
		if (tok.kind === "number" || tok.kind === "percent") {
			return { kind: "literal", value: tok.value };
		}
		if (tok.kind === "column") {
			this.referencedCols.add(tok.columnId);
			return { kind: "column", columnId: tok.columnId };
		}
		if (tok.kind === "func_sum") {
			const lp = this.consume();
			if (lp?.kind !== "lparen") {
				throw new Error("expected_lparen_after_sum");
			}
			const args: FormulaExprAst[] = [];
			args.push(this.parseAddSub());
			while (this.peek()?.kind === "comma") {
				this.consume();
				args.push(this.parseAddSub());
				if (args.length > 64) {
					throw new Error("sum_arg_limit_exceeded");
				}
			}
			const rp = this.consume();
			if (rp?.kind !== "rparen") {
				throw new Error("expected_rparen_after_sum");
			}
			return { kind: "sum", args };
		}
		if (tok.kind === "lparen") {
			const inner = this.parseAddSub();
			const rp = this.consume();
			if (rp?.kind !== "rparen") {
				throw new Error("expected_rparen");
			}
			return inner;
		}
		throw new Error("unexpected_token");
	}
}

/**
 * Recursive-descent bilingual VI/EN formula parser producing a schema-validated FormulaExprAst
 * within BUDGET_LIMITS (depth <= 16, nodes <= 128).
 */
export function parseFormulaExpression(
	rhsText: string,
	columns: readonly ColumnDescriptor[],
): FormulaParseResult {
	const lexed = tokenizeFormula(rhsText, columns);
	if (!lexed.ok) {
		return lexed;
	}

	const parser = new AstParser(lexed.tokens);
	let ast: FormulaExprAst;
	try {
		ast = parser.parse();
	} catch (err) {
		const reason = err instanceof Error ? err.message : "syntax_error";
		return {
			ok: false,
			code: "SYNTAX_ERROR",
			messageVi: `Cú pháp công thức chưa hợp lệ (${reason}).`,
			messageEn: `Invalid formula syntax (${reason}).`,
			disambiguations: [],
		};
	}

	const stats = inspectFormulaAst(ast);
	if (
		stats.depth > BUDGET_LIMITS.maxFormulaAstDepth ||
		stats.nodes > BUDGET_LIMITS.maxFormulaAstNodes
	) {
		return {
			ok: false,
			code: "AST_BUDGET_EXCEEDED",
			messageVi: `Công thức vượt quá giới hạn độ sâu (${stats.depth}/${BUDGET_LIMITS.maxFormulaAstDepth}) hoặc số nút (${stats.nodes}/${BUDGET_LIMITS.maxFormulaAstNodes}).`,
			messageEn: `Formula exceeds AST budget (depth ${stats.depth}/${BUDGET_LIMITS.maxFormulaAstDepth}, nodes ${stats.nodes}/${BUDGET_LIMITS.maxFormulaAstNodes}).`,
			disambiguations: [],
		};
	}

	const checked = FormulaExprAstSchema.safeParse(ast);
	if (!checked.success) {
		return {
			ok: false,
			code: "SCHEMA_INVALID",
			messageVi: "Biểu thức AST không đạt kiểm tra schema.",
			messageEn: "Parsed AST failed schema validation.",
			disambiguations: [],
		};
	}

	return {
		ok: true,
		ast: checked.data,
		referencedColumnIds: [...parser.referencedCols],
	};
}
