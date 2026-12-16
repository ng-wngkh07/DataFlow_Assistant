interface CsvDialect {
	Delimiter: string;
	Quote: string;
	Escape: string;
	Comment: string;
	SkipRows: number;
}

// Scan only record boundaries, using the same dialect DuckDB selected for import.
// The index takes four bytes per source row regardless of cell sizes.
export async function indexCsvSourceLines(
	file: File,
	dialect: CsvDialect,
	hasHeader: boolean,
	width: number,
	rowCount: number,
) {
	const starts = new Uint32Array(rowCount);
	const delimiter = dialect.Delimiter;
	const quote = dialect.Quote === "(empty)" ? "" : dialect.Quote;
	const escapeChar = dialect.Escape === "(empty)" ? "" : dialect.Escape;
	const comment = dialect.Comment === "(empty)" ? "" : dialect.Comment;
	const skip = Number(dialect.SkipRows);
	let line = 1,
		start = 1,
		sourceRecord = 0,
		dataRows = 0,
		firstRecord = 0;
	let quoted = false,
		escaped = false,
		afterQuote = false,
		fieldStart = true;
	let content = false,
		commented = false,
		afterCR = false,
		headerPending = hasHeader;
	function finishRecord() {
		if (content || (width === 1 && line > skip && !commented)) {
			sourceRecord++;
			if (start > skip && !commented) {
				if (headerPending) headerPending = false;
				else {
					if (!dataRows) firstRecord = sourceRecord;
					starts[dataRows++] = start;
				}
			}
		}
		content = false;
		commented = false;
		fieldStart = true;
		afterQuote = false;
	}
	const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
	try {
		for (;;) {
			const chunk = await reader.read();
			if (chunk.done) break;
			// With no quotes, comments or CR in this chunk, only LF can end a
			// record. Preserve fieldStart so a quote in the next chunk is handled.
			const text = chunk.value;
			if (
				!quoted &&
				!afterCR &&
				!commented &&
				!escaped &&
				!afterQuote &&
				!comment &&
				!text.includes("\r") &&
				(!quote || !text.includes(quote)) &&
				text.length
			) {
				let pos = 0;
				for (
					let end = text.indexOf("\n");
					end !== -1;
					end = text.indexOf("\n", pos)
				) {
					content ||= end > pos;
					finishRecord();
					start = ++line;
					pos = end + 1;
				}
				if (pos < text.length) {
					content = true;
					fieldStart = text[text.length - 1] === delimiter;
				}
				continue;
			}
			for (let i = 0; i < chunk.value.length; i++) {
				const c = chunk.value[i];
				if (afterCR) {
					afterCR = false;
					if (c === "\n") continue;
				}
				if (c === "\r" || c === "\n") {
					afterCR = c === "\r";
					if (!quoted) finishRecord();
					line++;
					if (!quoted) start = line;
					continue;
				}
				if (commented) continue;
				if (c === comment && !quoted) {
					commented = !content;
					if (commented) continue;
				}
				content = true;
				if (escaped) escaped = false;
				else if (quoted) {
					if (c === quote) {
						quoted = false;
						afterQuote = true;
					} else if (c === escapeChar) escaped = true;
				} else if (
					c === quote &&
					(fieldStart || (afterQuote && quote === escapeChar))
				) {
					quoted = true;
					fieldStart = false;
					afterQuote = false;
				} else {
					fieldStart = c === delimiter;
					afterQuote = false;
				}
			}
		}
		if (content) finishRecord();
	} finally {
		reader.releaseLock();
	}
	if (dataRows !== rowCount)
		throw new Error("csv_source_record_count_mismatch");
	return { starts, firstRecord };
}
