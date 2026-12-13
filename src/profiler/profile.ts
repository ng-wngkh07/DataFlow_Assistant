import { createBoundScan } from "../domain/bound-rules.ts";
import {
	type CanonicalCell,
	type CanonicalRow,
	type ColumnDescriptor,
	type ColumnProfileStats,
	canonicalCellDisplay,
	canonicalCellEquals,
	canonicalCellKey,
	canonicalCellToNumber,
	canonicalDigestHex,
	canonicalJsonStringify,
	type DiagnosticRecord,
	type FormulaAuditSummary,
	type HealthComponent,
	type HealthScoreSummary,
	isNullishCell,
	type PolicySnapshot,
	type ProfileReport,
	type SnapshotTable,
	scanTextForFormulaInjection,
	scanTextForMarkupXss,
	scanTextForPromptInjection,
	summarizeOutliers,
} from "../domain/index.ts";
import { profileDecision } from "../domain/normalization-warning.ts";
import { auditSheetFormulas } from "./formula.ts";

export function isCellMissingByPolicy(
	cell: CanonicalCell | undefined,
	columnId: string,
	policy: PolicySnapshot,
): boolean {
	if (isNullishCell(cell)) return true;
	if (cell && cell.tag === "text") {
		const tokens = policy.missingTokensByColumn[columnId];
		if (tokens && tokens.length > 0) {
			const trimmed = cell.value.trim();
			return tokens.some((tok) => tok.toLowerCase() === trimmed.toLowerCase());
		}
	}
	return false;
}

function matchesTarget(
	cell: CanonicalCell,
	target: PolicySnapshot["columnTargetTypes"][string],
) {
	if (target === "decimal")
		return cell.tag === "integer" || cell.tag === "decimal";
	if (target === "date" && cell.tag === "text")
		return classifyDateString(cell.value) === "iso_valid";
	return cell.tag === target;
}

function hasInvisibleOrControlChar(input: string): boolean {
	for (let i = 0; i < input.length; i++) {
		const code = input.charCodeAt(i);
		if (
			(code >= 0x200b && code <= 0x200d) ||
			code === 0xfeff ||
			(code >= 0x00 && code <= 0x08) ||
			code === 0x0b ||
			code === 0x0c ||
			(code >= 0x0e && code <= 0x1f)
		) {
			return true;
		}
	}
	return false;
}

function isValidCalendarDate(
	year: number,
	month: number,
	day: number,
): boolean {
	if (month < 1 || month > 12 || day < 1 || day > 31) return false;
	const dt = new Date(Date.UTC(year, month - 1, day));
	return (
		dt.getUTCFullYear() === year &&
		dt.getUTCMonth() === month - 1 &&
		dt.getUTCDate() === day
	);
}

export function classifyDateString(
	raw: string,
):
	| "iso_valid"
	| "dmy_only"
	| "mdy_only"
	| "ambiguous"
	| "invalid_calendar"
	| "unsupported" {
	const s = raw.trim();
	const isoMatch =
		/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(
			s,
		);
	if (isoMatch) {
		const y = Number(isoMatch[1]);
		const m = Number(isoMatch[2]);
		const d = Number(isoMatch[3]);
		if (isoMatch[4] !== undefined) {
			const hh = Number(isoMatch[4]);
			const mm = Number(isoMatch[5]);
			const ss = isoMatch[6] !== undefined ? Number(isoMatch[6]) : 0;
			if (hh > 23 || mm > 59 || ss > 59) return "invalid_calendar";
		}
		return isValidCalendarDate(y, m, d) ? "iso_valid" : "invalid_calendar";
	}
	const slashMatch = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(s);
	if (slashMatch) {
		const a = Number(slashMatch[1]);
		const b = Number(slashMatch[2]);
		const y = Number(slashMatch[3]);
		const validDmy = isValidCalendarDate(y, b, a);
		const validMdy = isValidCalendarDate(y, a, b);
		if (!validDmy && !validMdy) return "invalid_calendar";
		if (validDmy && !validMdy) return "dmy_only";
		if (!validDmy && validMdy) return "mdy_only";
		return a === b ? "dmy_only" : "ambiguous";
	}
	return "unsupported";
}

function buildHealthComponent(
	numerator: number,
	denominator: number,
	weight: number,
): HealthComponent {
	if (denominator === 0) {
		return {
			numerator: 0,
			denominator: 0,
			ratio: null,
			weight,
			available: false,
		};
	}
	return {
		numerator,
		denominator,
		ratio: numerator / denominator,
		weight,
		available: true,
	};
}

/**
 * Computes HealthScoreSummary per docs/algorithms/profiling-and-scoring.md (Mục 3) and F03/T04.
 * When policy.columnTargetTypes is explicitly populated, evaluates strictly on those columns (F03 oracle).
 * Otherwise auto-evaluates typed columns (integer/decimal/date/boolean) so UI Validity is informative.
 */
export function computeHealthScore(
	columns: readonly ColumnDescriptor[],
	rows: readonly CanonicalRow[],
	policy: PolicySnapshot,
	scope: "raw_full" | "retained_before" | "retained_after",
	options?: {
		removedRatio?: number;
		consistencyPassed?: number;
		consistencyDenominator?: number;
	},
): HealthScoreSummary {
	const policyDigest = canonicalDigestHex(canonicalJsonStringify(policy));
	const rowCount = rows.length;
	const removedRatio = options?.removedRatio ?? 0;

	if (rowCount === 0 || columns.length === 0) {
		return {
			policyDigest,
			scope,
			rowCount,
			removedRatio,
			score: null,
			completeness: buildHealthComponent(
				0,
				0,
				policy.healthWeights.completeness,
			),
			uniqueness: buildHealthComponent(0, 0, policy.healthWeights.uniqueness),
			validity: buildHealthComponent(0, 0, policy.healthWeights.validity),
			consistency: buildHealthComponent(0, 0, policy.healthWeights.consistency),
		};
	}

	// 1. Completeness
	let nonMissingCells = 0;
	const totalCells = rowCount * columns.length;
	for (const row of rows) {
		for (const col of columns) {
			if (
				!isCellMissingByPolicy(row.cells[col.columnId], col.columnId, policy)
			) {
				nonMissingCells += 1;
			}
		}
	}
	const completeness = buildHealthComponent(
		nonMissingCells,
		totalCells,
		policy.healthWeights.completeness,
	);

	// 2. Uniqueness
	const seenTuples = new Set<string>();
	for (const row of rows) {
		const tupleKey = columns
			.map((c) => canonicalCellKey(row.cells[c.columnId]))
			.join("\u001f");
		seenTuples.add(tupleKey);
	}
	const uniqueness = buildHealthComponent(
		seenTuples.size,
		rowCount,
		policy.healthWeights.uniqueness,
	);

	// 3. Validity
	const hasExplicitTargets = Object.keys(policy.columnTargetTypes).length > 0;
	let validCells = 0;
	let checkedValidityCells = 0;

	for (const col of columns) {
		const explicitTarget = policy.columnTargetTypes[col.columnId];
		const targetType = hasExplicitTargets
			? explicitTarget
			: col.inferredType === "integer" ||
					col.inferredType === "decimal" ||
					col.inferredType === "date" ||
					col.inferredType === "boolean"
				? col.inferredType
				: undefined;

		if (!targetType) continue;
		for (const row of rows) {
			const cell = row.cells[col.columnId];
			if (isCellMissingByPolicy(cell, col.columnId, policy) || !cell) continue;
			checkedValidityCells += 1;
			if (matchesTarget(cell, targetType)) validCells += 1;
		}
	}
	const validity = buildHealthComponent(
		validCells,
		checkedValidityCells,
		policy.healthWeights.validity,
	);

	// 4. Consistency
	const consistency = buildHealthComponent(
		options?.consistencyPassed ?? 0,
		options?.consistencyDenominator ?? 0,
		policy.healthWeights.consistency,
	);

	const components = [completeness, uniqueness, validity, consistency];
	let weightedSum = 0;
	let activeWeight = 0;
	for (const comp of components) {
		if (comp.available && comp.ratio !== null && comp.weight > 0) {
			weightedSum += comp.weight * comp.ratio;
			activeWeight += comp.weight;
		}
	}

	const score = activeWeight > 0 ? (100 * weightedSum) / activeWeight : null;

	return {
		policyDigest,
		scope,
		rowCount,
		removedRatio,
		score,
		completeness,
		uniqueness,
		validity,
		consistency,
	};
}

export function buildXlsxAddressCellMap(
	snapshot: SnapshotTable,
	ridBySheetRow?: Map<number, number>,
): Map<string, CanonicalCell> {
	const map = new Map<string, CanonicalCell>();
	if (snapshot.descriptor.format !== "xlsx") return map;
	const colLetters = (idx: number) => {
		let n = idx + 1;
		let out = "";
		while (n > 0) {
			const rem = (n - 1) % 26;
			out = String.fromCharCode(65 + rem) + out;
			n = Math.floor((n - 1) / 26);
		}
		return out;
	};
	for (const row of snapshot.rows) {
		const rowNum =
			row.locator.kind === "xlsx"
				? Number(row.locator.address.replace(/^[A-Z]+/i, ""))
				: row.rid + 1;
		ridBySheetRow?.set(rowNum, row.rid);
		const letters =
			row.locator.kind === "xlsx"
				? row.locator.address.match(/^[A-Z]+/i)?.[0].toUpperCase()
				: "A";
		const offset =
			Array.from(letters ?? "A").reduce(
				(n, c) => 26 * n + c.charCodeAt(0) - 64,
				0,
			) - 1;
		for (const col of snapshot.descriptor.columns) {
			const cell = row.cells[col.columnId];
			if (cell) {
				map.set(`${colLetters(offset + col.ordinal)}${rowNum}`, cell);
			}
		}
	}
	return map;
}

/**
 * Full columnar profiler producing HealthScoreSummary, ColumnProfileStats,
 * Excel formula audits (FX01-FX09), contextual domain checks (DOM01-DOM12),
 * and bounded affectedRids for click-to-filter UX.
 */
export function profileSnapshot(
	snapshot: SnapshotTable,
	policy: PolicySnapshot,
): ProfileReport {
	const { columns, workspaceKey } = snapshot.descriptor;
	const rows = snapshot.rows;
	const diagnostics: DiagnosticRecord[] = [...snapshot.importDiagnostics];
	const columnProfiles: ColumnProfileStats[] = [];
	let checkedCount = 0;
	let consistencyPassed = 0;
	let consistencyDenominator = 0;

	// 1. Excel Formula Audit (FX01–FX09) when workbook contains formulas
	const formulaAudits: FormulaAuditSummary[] = [];
	if (snapshot.formulas.length > 0) {
		const ridBySheetRow = new Map<number, number>();
		const rawMap = buildXlsxAddressCellMap(snapshot, ridBySheetRow);
		const audits = auditSheetFormulas(snapshot.formulas, rawMap, {
			ridBySheetRow,
			hasComparisonPolicy: policy.formulaComparison !== "undecided",
		});
		for (const a of audits) {
			formulaAudits.push({
				sheetId: a.sheetId,
				address: a.address,
				formula: a.formula,
				cacheStatus: a.cacheStatus,
				evalStatus: a.evalStatus,
				stale: a.stale,
				cachedValue: a.cachedValue,
				expectedValue: a.expectedValue,
				expectedAfterClean: a.expectedAfterClean,
			});
			if (a.evalStatus === "match" || a.evalStatus === "mismatch_fx07") {
				consistencyDenominator += 1;
				if (a.evalStatus === "match") consistencyPassed += 1;
			}
			for (const diag of a.diagnostics) {
				diagnostics.push(diag);
			}
		}
	}

	// 2. Duplicate whole-row detection (TXT07) with affectedRids
	const tupleGroups = new Map<string, number[]>();
	for (const row of rows) {
		const key = columns
			.map((c) => canonicalCellKey(row.cells[c.columnId]))
			.join("\u001f");
		const list = tupleGroups.get(key) ?? [];
		list.push(row.rid);
		tupleGroups.set(key, list);
	}
	const dupRids: number[] = [];
	for (const rids of tupleGroups.values()) {
		if (rids.length > 1) {
			for (let i = 1; i < rids.length; i++) {
				const rid = rids[i];
				if (rid !== undefined) dupRids.push(rid);
			}
		}
	}
	if (dupRids.length > 0) {
		const firstRow = rows.find((r) => r.rid === dupRids[0]);
		diagnostics.push({
			id: "prof-txt07-wholerow",
			family: "TXT07",
			reason: "exact_duplicate_rows",
			ruleVersion: 1,
			status: "VIOLATION",
			severity: "warning",
			scope: "table",
			rid: dupRids[0],
			affectedRids: dupRids.slice(0, 500),
			locator: firstRow?.locator,
			count: dupRids.length,
			denominator: rows.length,
			messageKey: "diag.txt07.duplicates",
			safeArgs: { count: dupRids.length },
			suggestedOp: "remove_duplicates",
		});
	}

	// 3. Per-column profiling + diagnostics + DOM contextual rules
	for (const col of columns) {
		const missingRids: number[] = [];
		const candidateTokenRids: number[] = [];
		const wsRids: number[] = [];
		const nonNfcRids: number[] = [];
		const controlRids: number[] = [];
		const invalidDateRids: number[] = [];
		const dmyOnlyRids: number[] = [];
		const mdyOnlyRids: number[] = [];
		const ambiguousDateRids: number[] = [];
		const mismatchedRids: number[] = [];
		const targetType = policy.columnTargetTypes[col.columnId];
		const negativeMetricRids: number[] = [];
		const promptInjectionRids: number[] = [];
		const formulaInjectionRids: number[] = [];
		const badContactRids: number[] = [];
		const promptInjectionLabelHit = Boolean(
			scanTextForPromptInjection(col.sourceLabel) ||
				scanTextForPromptInjection(col.displayLabel),
		);
		const distinctSet = new Set<string>();
		const samples: string[] = [];
		let leadingZeroCount = 0;
		const leadingZeroRids: number[] = [];
		const formattedCurrencyRids: number[] = [];
		let minStr: string | null = null;
		let maxStr: string | null = null;
		let minNum: number | null = null;
		let maxNum: number | null = null;

		const numericVals: (number | null)[] = [];
		const role = policy.columnRoles[col.columnId] ?? col.inferredRole;
		const idRowGroups = role === "id" ? new Map<string, number[]>() : null;
		const lowerLabel = col.sourceLabel.toLowerCase();
		const isEmailCol = /email/i.test(lowerLabel);
		const isPhoneCol = /(phone|sdt|sđt|tel|mobile)/i.test(lowerLabel);
		const isQtyOrPriceCol =
			/(qty|quantity|số lượng|luong|price|đơn giá|gia|stock|tồn)/i.test(
				lowerLabel,
			);

		for (const row of rows) {
			checkedCount += 1;
			const cell = row.cells[col.columnId];
			if (isCellMissingByPolicy(cell, col.columnId, policy)) {
				missingRids.push(row.rid);
				numericVals.push(null);
				continue;
			}

			if (targetType && cell && !matchesTarget(cell, targetType))
				mismatchedRids.push(row.rid);
			const display = canonicalCellDisplay(cell);
			const cellKey = canonicalCellKey(cell);
			distinctSet.add(cellKey);
			if (idRowGroups) {
				const list = idRowGroups.get(cellKey);
				if (list) list.push(row.rid);
				else idRowGroups.set(cellKey, [row.rid]);
			}
			if (
				samples.length < 6 &&
				display.length > 0 &&
				!samples.includes(display)
			) {
				samples.push(display.slice(0, 80));
			}

			const num = canonicalCellToNumber(cell);
			if (num !== null) {
				if (minNum === null || num < minNum) minNum = num;
				if (maxNum === null || num > maxNum) maxNum = num;
				if (isQtyOrPriceCol && num < 0) {
					negativeMetricRids.push(row.rid);
				}
				numericVals.push(num);
			} else {
				numericVals.push(null);
				if (display.length > 0) {
					if (minStr === null || display < minStr) minStr = display;
					if (maxStr === null || display > maxStr) maxStr = display;
				}
			}

			if (cell?.tag === "text") {
				const v = cell.value;
				const vt = v.trim();
				if (/^0\d+$/.test(vt)) {
					leadingZeroCount++;
					if (leadingZeroRids.length < 500) leadingZeroRids.push(row.rid);
				} else if (
					col.inferredType === "text" &&
					vt.length > 0 &&
					!/^[=+@]/.test(vt) &&
					classifyDateString(vt) === "unsupported" &&
					/\d/.test(vt) &&
					(/^(?:[$€£¥₫]\s*|(?:usd|vnd|vnđ|eur|jpy|gbp)\s+)?\(?[+-]?\d{1,3}(?:[.,\s]\d{3})+(?:[.,]\d+)?\)?(?:\s*(?:[$€£¥₫]|vnđ|vnd|usd|eur|đ))?$/i.test(
						vt,
					) ||
						/^(?:(?:[$€£¥₫]|(?:usd|vnd|vnđ|eur)\b)\s*\(?[+-]?\d+(?:[.,]\d+)?\)?|\(?[+-]?\d+(?:[.,]\d+)?\)?\s*(?:[$€£¥₫]|vnđ|vnd|usd|eur|đ))$/i.test(
							vt,
						))
				) {
					formattedCurrencyRids.push(row.rid);
				}
				if (/^(?:n\/a|#n\/a|na|null|none|nan|-|--)$/i.test(v.trim()))
					candidateTokenRids.push(row.rid);
				if (v !== v.trim() || /\s{2,}/.test(v)) wsRids.push(row.rid);
				if (v !== v.normalize("NFC")) nonNfcRids.push(row.rid);
				if (hasInvisibleOrControlChar(v)) controlRids.push(row.rid);

				const target = policy.columnTargetTypes[col.columnId];
				if (
					role === "date" ||
					target === "date" ||
					col.inferredType === "date"
				) {
					const dClass = classifyDateString(v);
					if (dClass === "dmy_only") dmyOnlyRids.push(row.rid);
					else if (dClass === "mdy_only") mdyOnlyRids.push(row.rid);
					else if (dClass === "ambiguous") ambiguousDateRids.push(row.rid);
					else if (dClass === "invalid_calendar") invalidDateRids.push(row.rid);
				}

				if (isEmailCol && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())) {
					badContactRids.push(row.rid);
				}
				if (isPhoneCol && !/^\+?[0-9\s().-]{7,18}$/.test(v.trim())) {
					badContactRids.push(row.rid);
				}
				if (scanTextForPromptInjection(v) || scanTextForMarkupXss(v)) {
					if (promptInjectionRids.length < 500) {
						promptInjectionRids.push(row.rid);
					}
				}
				if (scanTextForFormulaInjection(v)) {
					if (formulaInjectionRids.length < 500) {
						formulaInjectionRids.push(row.rid);
					}
				}
			}
		}

		if (
			(policy.columnRoles[col.columnId] ?? col.inferredRole) === "id" &&
			leadingZeroCount > 0
		)
			diagnostics.push({
				...profileDecision(
					"TXT05",
					`column:${col.columnId}`,
					"identifier_leading_zero",
					leadingZeroCount,
					leadingZeroRids,
				),
				columnId: col.columnId,
			});
		if (idRowGroups) {
			const dupKeyRids: number[] = [];
			for (const rids of idRowGroups.values()) {
				if (rids.length > 1) {
					for (let i = 1; i < rids.length; i++) {
						const rid = rids[i];
						if (rid !== undefined) dupKeyRids.push(rid);
					}
				}
			}
			if (dupKeyRids.length > 0) {
				diagnostics.push({
					id: `prof-txt08-${col.columnId}`,
					family: "TXT08",
					reason: "duplicate_key_values",
					ruleVersion: 1,
					status: "VIOLATION",
					severity: "warning",
					scope: `column:${col.columnId}`,
					columnId: col.columnId,
					rid: dupKeyRids[0],
					affectedRids: dupKeyRids.slice(0, 500),
					count: dupKeyRids.length,
					denominator: rows.length,
					messageKey: "diag.txt08.duplicate_key", // gitleaks:allow (translation key)
					safeArgs: { columnId: col.columnId, count: dupKeyRids.length },
					suggestedOp: "remove_duplicates",
				});
			}
		}
		const nonMissingCount = Math.max(1, rows.length - missingRids.length);
		const isCurrencyNamed =
			/(amount|revenue|price|cost|salary|total|tien|gia|doanh thu|don gia|chi phi)/.test(
				lowerLabel,
			);
		if (
			formattedCurrencyRids.length > 0 &&
			(formattedCurrencyRids.length / nonMissingCount >= 0.4 || isCurrencyNamed)
		) {
			diagnostics.push({
				id: `prof-num01-${col.columnId}`,
				family: "NUM01",
				reason: "formatted_numeric_or_currency",
				ruleVersion: 1,
				status: "NEEDS_DECISION",
				severity: "warning",
				scope: `column:${col.columnId}`,
				columnId: col.columnId,
				rid: formattedCurrencyRids[0],
				affectedRids: formattedCurrencyRids.slice(0, 500),
				count: formattedCurrencyRids.length,
				denominator: rows.length,
				messageKey: "diag.num01.currency", // gitleaks:allow (translation key)
				safeArgs: {
					columnId: col.columnId,
					count: formattedCurrencyRids.length,
				},
				suggestedOp: "parse_currency",
			});
		}
		if (
			!policy.columnRoles[col.columnId] &&
			/^(?:field|value|column|cột)(?:[ _-]*\d+)?$/i.test(col.sourceLabel)
		)
			diagnostics.push({
				...profileDecision(
					"SCH02",
					`column:${col.columnId}`,
					"generic_column_label",
					1,
				),
				columnId: col.columnId,
			});
		columnProfiles.push({
			columnId: col.columnId,
			sourceLabel: col.sourceLabel,
			displayLabel: col.displayLabel,
			inferredType: col.inferredType,
			inferredRole: role,
			totalRows: rows.length,
			missingCount: missingRids.length,
			distinctCount: distinctSet.size,
			invalidCount: new Set([
				...invalidDateRids,
				...mismatchedRids,
				...badContactRids,
			]).size,
			leadingZeroCount,
			minValue: minNum !== null ? String(minNum) : minStr,
			maxValue: maxNum !== null ? String(maxNum) : maxStr,
			sampleValues: samples,
		});

		if (mismatchedRids.length) {
			diagnostics.push({
				id: "prof-sch06-" + col.columnId,
				family: "SCH06",
				reason: "confirmed_target_type_mismatch",
				ruleVersion: 1,
				status: "VIOLATION",
				severity: "warning",
				scope: "column:" + col.columnId,
				columnId: col.columnId,
				rid: mismatchedRids[0],
				affectedRids: mismatchedRids.slice(0, 500),
				count: mismatchedRids.length,
				denominator: rows.length - missingRids.length,
				messageKey: "diag.sch06.type",
				safeArgs: { columnId: col.columnId, count: mismatchedRids.length },
			});
		}
		if (missingRids.length > 0) {
			const isRequired = policy.requiredColumns.includes(col.columnId);
			diagnostics.push({
				id: `prof-${isRequired ? "sch05" : "sch03"}-${col.columnId}`,
				family: isRequired ? "SCH05" : "SCH03",
				reason: isRequired
					? "required_column_missing"
					: "missing_or_blank_values",
				ruleVersion: 1,
				status: "VIOLATION",
				severity: isRequired ? "error" : "info",
				scope: `column:${col.columnId}`,
				columnId: col.columnId,
				rid: missingRids[0],
				affectedRids: missingRids.slice(0, 500),
				count: missingRids.length,
				denominator: rows.length,
				messageKey: isRequired ? "diag.sch05.required" : "diag.sch03.missing",
				safeArgs: { columnId: col.columnId, count: missingRids.length },
				suggestedOp: "handle_missing",
			});
		}

		if (candidateTokenRids.length > 0) {
			diagnostics.push({
				id: `prof-sch04-${col.columnId}`,
				family: "SCH04",
				reason: "candidate_missing_tokens_unconfirmed",
				ruleVersion: 1,
				status: "NEEDS_DECISION",
				severity: "info",
				scope: `column:${col.columnId}`,
				columnId: col.columnId,
				rid: candidateTokenRids[0],
				affectedRids: candidateTokenRids.slice(0, 500),
				count: candidateTokenRids.length,
				denominator: rows.length,
				messageKey: "diag.sch04.tokens",
				safeArgs: { columnId: col.columnId, count: candidateTokenRids.length },
			});
		}

		if (wsRids.length > 0) {
			diagnostics.push({
				id: `prof-txt01-${col.columnId}`,
				family: "TXT01",
				reason: "extra_whitespace",
				ruleVersion: 1,
				status: "VIOLATION",
				severity: "warning",
				scope: `column:${col.columnId}`,
				columnId: col.columnId,
				rid: wsRids[0],
				affectedRids: wsRids.slice(0, 500),
				count: wsRids.length,
				denominator: rows.length,
				messageKey: "diag.txt01.whitespace",
				safeArgs: { columnId: col.columnId, count: wsRids.length },
				suggestedOp: "trim_and_case",
			});
		}

		if (nonNfcRids.length > 0) {
			diagnostics.push({
				id: `prof-txt02-${col.columnId}`,
				family: "TXT02",
				reason: "non_nfc_unicode",
				ruleVersion: 1,
				status: "VIOLATION",
				severity: "warning",
				scope: `column:${col.columnId}`,
				columnId: col.columnId,
				rid: nonNfcRids[0],
				affectedRids: nonNfcRids.slice(0, 500),
				count: nonNfcRids.length,
				denominator: rows.length,
				messageKey: "diag.txt02.nfc",
				safeArgs: { columnId: col.columnId, count: nonNfcRids.length },
				suggestedOp: "trim_and_case",
			});
		}

		if (controlRids.length > 0) {
			diagnostics.push({
				id: `prof-txt04-${col.columnId}`,
				family: "TXT04",
				reason: "invisible_or_control_chars",
				ruleVersion: 1,
				status: "VIOLATION",
				severity: "warning",
				scope: `column:${col.columnId}`,
				columnId: col.columnId,
				rid: controlRids[0],
				affectedRids: controlRids.slice(0, 500),
				count: controlRids.length,
				denominator: rows.length,
				messageKey: "diag.txt04.control",
				safeArgs: { columnId: col.columnId, count: controlRids.length },
			});
		}

		if (dmyOnlyRids.length > 0 && mdyOnlyRids.length > 0) {
			const mixed = [...dmyOnlyRids, ...mdyOnlyRids];
			diagnostics.push({
				id: `prof-dat04-${col.columnId}`,
				family: "DAT04",
				reason: "mixed_dmy_and_mdy_conventions",
				ruleVersion: 1,
				status: "NEEDS_DECISION",
				severity: "error",
				scope: `column:${col.columnId}`,
				columnId: col.columnId,
				rid: mixed[0],
				affectedRids: mixed.slice(0, 500),
				count: mixed.length,
				denominator: rows.length,
				messageKey: "diag.dat04.mixed",
				safeArgs: {
					columnId: col.columnId,
					dmy: dmyOnlyRids.length,
					mdy: mdyOnlyRids.length,
				},
			});
		} else if (ambiguousDateRids.length > 0) {
			diagnostics.push({
				id: `prof-dat03-${col.columnId}`,
				family: "DAT03",
				reason: "ambiguous_dmy_mdy",
				ruleVersion: 1,
				status: "NEEDS_DECISION",
				severity: "warning",
				scope: `column:${col.columnId}`,
				columnId: col.columnId,
				rid: ambiguousDateRids[0],
				affectedRids: ambiguousDateRids.slice(0, 500),
				count: ambiguousDateRids.length,
				denominator: rows.length,
				messageKey: "diag.dat03.ambiguous",
				safeArgs: { columnId: col.columnId, count: ambiguousDateRids.length },
				suggestedOp: "fix_data_type",
			});
		}

		if (invalidDateRids.length > 0) {
			diagnostics.push({
				id: `prof-dat02-${col.columnId}`,
				family: "DAT02",
				reason: "invalid_calendar_date",
				ruleVersion: 1,
				status: "VIOLATION",
				severity: "error",
				scope: `column:${col.columnId}`,
				columnId: col.columnId,
				rid: invalidDateRids[0],
				affectedRids: invalidDateRids.slice(0, 500),
				count: invalidDateRids.length,
				denominator: rows.length,
				messageKey: "diag.dat02.invalid_calendar",
				safeArgs: { columnId: col.columnId, count: invalidDateRids.length },
				suggestedOp: "fix_data_type",
			});
		}

		if (negativeMetricRids.length > 0) {
			diagnostics.push({
				id: `prof-dom02-${col.columnId}`,
				family: "DOM02",
				reason: "negative_quantity_or_price",
				ruleVersion: 1,
				status: "NEEDS_DECISION",
				severity: "warning",
				scope: `column:${col.columnId}`,
				columnId: col.columnId,
				rid: negativeMetricRids[0],
				affectedRids: negativeMetricRids.slice(0, 500),
				count: negativeMetricRids.length,
				denominator: rows.length,
				messageKey: "diag.dom02.negative",
				safeArgs: { columnId: col.columnId, count: negativeMetricRids.length },
				suggestedOp: "filter_rows",
			});
		}

		if (promptInjectionRids.length > 0 || promptInjectionLabelHit) {
			const count = Math.max(
				promptInjectionRids.length,
				promptInjectionLabelHit ? 1 : 0,
			);
			diagnostics.push({
				id: `prof-dom02-pi-${col.columnId}`,
				family: "DOM02",
				reason: "prompt_injection_detected",
				ruleVersion: 1,
				status: "VIOLATION",
				severity: "error",
				scope: `column:${col.columnId}`,
				columnId: col.columnId,
				rid: promptInjectionRids[0],
				affectedRids: promptInjectionRids.slice(0, 500),
				count,
				denominator: Math.max(1, rows.length),
				messageKey: "diag.dom02.prompt_injection",
				safeArgs: { columnId: col.columnId, count },
				suggestedOp: "filter_rows",
			});
		}

		if (formulaInjectionRids.length > 0) {
			diagnostics.push({
				id: `prof-dom02-fx-${col.columnId}`,
				family: "DOM02",
				reason: "formula_injection_detected",
				ruleVersion: 1,
				status: "VIOLATION",
				severity: "error",
				scope: `column:${col.columnId}`,
				columnId: col.columnId,
				rid: formulaInjectionRids[0],
				affectedRids: formulaInjectionRids.slice(0, 500),
				count: formulaInjectionRids.length,
				denominator: rows.length,
				messageKey: "diag.dom02.formula_injection",
				safeArgs: {
					columnId: col.columnId,
					count: formulaInjectionRids.length,
				},
				suggestedOp: "filter_rows",
			});
		}

		if (badContactRids.length > 0) {
			diagnostics.push({
				id: `prof-dom04-${col.columnId}`,
				family: "DOM04",
				reason: "invalid_email_or_phone_format",
				ruleVersion: 1,
				status: "VIOLATION",
				severity: "warning",
				scope: `column:${col.columnId}`,
				columnId: col.columnId,
				rid: badContactRids[0],
				affectedRids: badContactRids.slice(0, 500),
				count: badContactRids.length,
				denominator: rows.length,
				messageKey: "diag.dom04.contact",
				safeArgs: { columnId: col.columnId, count: badContactRids.length },
			});
		}

		// Outlier profiling (NUM09 / NUM10)
		if (col.inferredType === "integer" || col.inferredType === "decimal") {
			const outlierSummary = summarizeOutliers(numericVals);
			if (!outlierSummary.tukeyAvailable && outlierSummary.n > 0) {
				diagnostics.push({
					id: `prof-num10-${col.columnId}`,
					family: "NUM10",
					reason:
						outlierSummary.n < 20
							? "sample_too_small_for_tukey"
							: "iqr_zero_degenerate",
					ruleVersion: 1,
					status: "NOT_APPLICABLE",
					severity: "info",
					scope: `column:${col.columnId}`,
					columnId: col.columnId,
					count: outlierSummary.n,
					denominator: rows.length,
					messageKey: "diag.num10.insufficient",
					safeArgs: { columnId: col.columnId, n: outlierSummary.n },
				});
			} else if (
				outlierSummary.tukeyAvailable &&
				outlierSummary.tukeyLower !== null &&
				outlierSummary.tukeyUpper !== null
			) {
				const outlierRids: number[] = [];
				for (let i = 0; i < rows.length; i++) {
					const v = numericVals[i];
					const r = rows[i];
					if (
						v !== null &&
						v !== undefined &&
						r &&
						(v < outlierSummary.tukeyLower || v > outlierSummary.tukeyUpper)
					) {
						outlierRids.push(r.rid);
					}
				}
				if (outlierRids.length > 0) {
					diagnostics.push({
						id: `prof-num09-${col.columnId}`,
						family: "NUM09",
						reason: "tukey_iqr_outliers_detected",
						ruleVersion: 1,
						status: "NEEDS_DECISION",
						severity: "warning",
						scope: `column:${col.columnId}`,
						columnId: col.columnId,
						rid: outlierRids[0],
						affectedRids: outlierRids.slice(0, 500),
						count: outlierRids.length,
						denominator: outlierSummary.n,
						messageKey: "diag.num09.outliers",
						safeArgs: {
							columnId: col.columnId,
							count: outlierRids.length,
							upper: Number(outlierSummary.tukeyUpper.toFixed(4)),
						},
						suggestedOp: "filter_rows",
					});
				}
			}
		}
	}

	if (policy.boundRules?.length) {
		const scan = createBoundScan(policy, snapshot.descriptor.format);
		for (const row of rows)
			scan.visit(row.rid, (id) =>
				isCellMissingByPolicy(row.cells[id], id, policy)
					? undefined
					: canonicalCellDisplay(row.cells[id]),
			);
		diagnostics.push(...scan.diagnostics());
	}
	const health = computeHealthScore(columns, rows, policy, "raw_full", {
		consistencyPassed,
		consistencyDenominator,
	});

	return {
		workspaceKey,
		policyDigest: health.policyDigest,
		engineMode: "canonical_memory",
		health,
		diagnostics,
		columnProfiles,
		formulaAudits,
		checkedCount,
		uncheckedCount: 0,
		excludedCount: 0,
	};
}

export function staleFormulaWarnings(
	snapshot: SnapshotTable,
	rows: SnapshotTable["rows"],
): DiagnosticRecord[] {
	if (!snapshot.formulas.length) return [];
	const ridBySheetRow = new Map<number, number>();
	const raw = buildXlsxAddressCellMap(snapshot, ridBySheetRow),
		cleaned = buildXlsxAddressCellMap({ ...snapshot, rows });
	const mutated = new Set<string>(),
		removed = new Set<string>();
	for (const [addr, cell] of raw) {
		if (!cleaned.has(addr)) removed.add(addr);
		else if (!canonicalCellEquals(cell, cleaned.get(addr))) mutated.add(addr);
	}
	if (!mutated.size && !removed.size) return [];
	return auditSheetFormulas(snapshot.formulas, raw, {
		ridBySheetRow,
		cleanedCellMap: cleaned,
		mutatedAddresses: mutated,
		removedAddresses: removed,
	}).flatMap((a) =>
		removed.has(a.address)
			? []
			: a.diagnostics.filter((d) => d.family === "FX08"),
	);
}
