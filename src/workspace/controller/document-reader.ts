import { Unzip, UnzipInflate } from "fflate";
import { scanTextForPromptInjection } from "../../domain/index.ts";
import {
	extractDocumentViaStudyAgent,
	isPdfOrImageFile,
} from "./study-agent-bridge.ts";

export const documentTypes =
	".pdf,.png,.jpeg,.jpg,.webp,.txt,.md,.markdown,.log,.srt,.vtt,.docx,.pptx";
export type Review = {
	file: File;
	source: string;
	nextByte?: number;
	preview: string;
	details: string;
	flagged: boolean;
};
const MiB = 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });
function requireInput(ok: unknown, code = "INVALID_DOCUMENT"): asserts ok {
	if (!ok) throw new Error(code);
}

// Read only selected Office parts. Enforce actual inflated size, including unknown sizes.
async function parts(file: File, take: RegExp) {
	requireInput(file.size <= 25 * MiB, "LIMIT_25_MIB");
	const map = new Map<string, Uint8Array>();
	let count = 0,
		total = 0;
	const zip = new Unzip((entry) => {
		requireInput(
			++count <= 2048 &&
				!entry.name.includes("..") &&
				!entry.name.startsWith("/") &&
				!/vbaProject|embeddings\/|\.zip$/i.test(entry.name),
			"UNSAFE_PACKAGE",
		);
		if (!take.test(entry.name)) return;
		requireInput(!map.has(entry.name));
		const chunks: Uint8Array[] = [];
		let size = 0;
		entry.ondata = (err, chunk, done) => {
			if (err) throw err;
			total += chunk.length;
			size += chunk.length;
			requireInput(
				!err && total <= 24 * MiB && size <= 8 * MiB,
				"OFFICE_PART_LIMIT",
			);
			chunks.push(chunk);
			if (done) {
				const bytes = new Uint8Array(size);
				let offset = 0;
				for (const piece of chunks) {
					bytes.set(piece, offset);
					offset += piece.length;
				}
				map.set(entry.name, bytes);
			}
		};
		entry.start();
	});
	zip.register(UnzipInflate);
	const reader = file.stream().getReader();
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			zip.push(value);
			await new Promise((resolve) => setTimeout(resolve, 0));
		}
		zip.push(new Uint8Array(), true);
	} finally {
		await reader.cancel();
	}
	const types = map.get("[Content_Types].xml");
	requireInput(types, "ZIP_FORBIDDEN");
	const content = decoder.decode(types);
	requireInput(
		!/<!DOCTYPE|<!ENTITY|macroEnabled/i.test(content),
		"UNSAFE_PACKAGE",
	);
	const metadata = new DOMParser().parseFromString(content, "application/xml");
	const main = file.name.toLowerCase().endsWith(".docx")
		? "/word/document.xml"
		: file.name.toLowerCase().endsWith(".pptx")
			? "/ppt/presentation.xml"
			: "/xl/workbook.xml";
	requireInput(
		Array.from(metadata.getElementsByTagNameNS("*", "Override")).some(
			(el) =>
				el.getAttribute("PartName") === main &&
				el.getAttribute("ContentType")?.endsWith(".main+xml"),
		),
		"ZIP_FORBIDDEN",
	);
	return map;
}
export type Media = File & { anchors: string[] };
function anchors(map: Map<string, Uint8Array>) {
	const result = new Map<string, string[]>();
	const cache = new Map<string, Document>();
	function elements(path: string, tag: string) {
		const bytes = map.get(path);
		if (!bytes) return [];
		let doc = cache.get(path);
		if (!doc) {
			const raw = decoder.decode(bytes);
			requireInput(!/<!DOCTYPE|<!ENTITY/i.test(raw));
			doc = new DOMParser().parseFromString(raw, "application/xml");
			requireInput(!doc.querySelector("parsererror"));
			cache.set(path, doc);
		}
		return Array.from(doc.getElementsByTagNameNS("*", tag));
	}
	const relations = new Map<string, Map<string, string>>();
	function link(path: string, ref: string | null) {
		if (!ref) return "";
		let targets = relations.get(path);
		if (!targets) {
			targets = new Map();
			const rel = path.replace(/([^/]+)$/, "_rels/$1.rels");
			for (const el of elements(rel, "Relationship")) {
				const target = el.getAttribute("Target"),
					id = el.getAttribute("Id");
				if (
					!id ||
					!target ||
					el.getAttribute("TargetMode") === "External" ||
					/[:?#\\]/.test(target) ||
					target.startsWith("//")
				)
					continue;
				requireInput(!targets.has(id));
				targets.set(
					id,
					new URL(target, "https://package.invalid/" + path).pathname.slice(1),
				);
			}
			relations.set(path, targets);
		}
		return targets.get(ref) ?? "";
	}
	const book = "xl/workbook.xml";
	let count = 0;
	for (const sheet of elements(book, "sheet")) {
		const path = link(book, sheet.getAttribute("r:id"));
		for (const drawing of elements(path, "drawing")) {
			const part = link(path, drawing.getAttribute("r:id"));
			for (const blip of elements(part, "blip")) {
				requireInput(++count <= 4096);
				const image = link(part, blip.getAttribute("r:embed"));
				const from = blip
					.closest("oneCellAnchor,twoCellAnchor")
					?.getElementsByTagNameNS("*", "from")[0];
				if (!from || !image) continue;
				const row = Number(
					from.getElementsByTagNameNS("*", "row")[0]?.textContent,
				);
				let col = Number(
					from.getElementsByTagNameNS("*", "col")[0]?.textContent,
				);
				if (
					!Number.isInteger(row) ||
					row < 0 ||
					row >= 1048576 ||
					!Number.isInteger(col) ||
					col < 0 ||
					col >= 16384
				)
					continue;
				let name = "";
				for (col++; col; col = Math.floor((col - 1) / 26))
					name = String.fromCharCode(65 + ((col - 1) % 26)) + name;
				const list = result.get(image) ?? [];
				list.push(
					"'" +
						sheet.getAttribute("name")?.replaceAll("'", "''") +
						"'!" +
						name +
						(row + 1),
				);
				result.set(image, list);
			}
		}
	}
	return result;
}
export async function workbookMedia(file: File) {
	const map = await parts(
		file,
		/^(?:\[Content_Types\]\.xml|xl\/(?:workbook\.xml|_rels\/workbook\.xml.rels|(?:drawings|worksheets)\/(?:_rels\/)?[^/]+\.xml(?:\.rels)?)|xl\/media\/[^/]+\.(?:png|jpe?g|webp))$/i,
	);
	requireInput(map.has("xl/workbook.xml"), "ZIP_FORBIDDEN");
	const refs = anchors(map);
	return [...map]
		.filter(([path]) => path.startsWith("xl/media/"))
		.map(([path, data]) =>
			Object.assign(
				new File([new Uint8Array(data)], path.split("/").pop() ?? "image"),
				{ anchors: refs.get(path) ?? [] },
			),
		);
}
function paragraphs(bytes: Uint8Array) {
	const raw = decoder.decode(bytes);
	requireInput(!/<!DOCTYPE|<!ENTITY/i.test(raw), "XML_FORBIDDEN");
	const xml = new DOMParser().parseFromString(raw, "application/xml");
	requireInput(!xml.querySelector("parsererror"));
	return Array.from(xml.getElementsByTagNameNS("*", "p"), (p) =>
		Array.from(p.getElementsByTagNameNS("*", "t"), (t) => t.textContent).join(
			"",
		),
	);
}
export async function readDocument(file: File, start = 0): Promise<Review> {
	const ext = "." + file.name.split(".").pop()?.toLowerCase();
	requireInput(documentTypes.split(",").includes(ext), "UNSUPPORTED_DOCUMENT");
	if (isPdfOrImageFile(file)) {
		const result = await extractDocumentViaStudyAgent(
			file,
			fetch,
			start || undefined,
		);
		if (!result.ok) throw new Error(result.code);
		const text = await result.csvFile.text();
		const m = result.meta;
		return {
			file: result.csvFile,
			source: file.name,
			preview: text.slice(0, 3000),
			flagged: !!scanTextForPromptInjection(text),
			details: [
				m.docType,
				start ? "p. " + start : m.totalPages + " pages",
				m.ocrBackendUsed || "text",
				m.rowCount + " rows",
				m.ocrPages + " OCR",
				m.needsReview ? "⚠ REVIEW" : "",
				start
					? "1 page · ≤2,000 lines"
					: "≤30 pages · inferred tables ≤2,000 lines",
			]
				.filter(Boolean)
				.join(" · "),
		};
	}
	let nextByte: number | undefined;
	const rows: string[] = ["source,line,content"];
	const add = (source: string, lines: string[]) => {
		for (const [i, line] of lines.entries()) {
			if (!line.trim()) continue;
			requireInput(
				rows.length <= 100000 &&
					line.length <= 16384 &&
					new TextEncoder().encode(line).length <= 16384,
				"TEXT_LIMIT",
			);
			rows.push(
				source + "," + (i + 1) + ',"' + line.replaceAll('"', '""') + '"',
			);
		}
	};
	if (ext === ".docx" || ext === ".pptx") {
		const word = ext === ".docx";
		const map = await parts(
			file,
			word
				? /^(?:\[Content_Types\]\.xml|word\/document\.xml)$/
				: /^(?:\[Content_Types\]\.xml|ppt\/(?:presentation|slides\/slide\d+)\.xml)$/,
		);
		requireInput(
			map.has(word ? "word/document.xml" : "ppt/presentation.xml"),
			"ZIP_FORBIDDEN",
		);
		for (const [name, bytes] of map) {
			if (name === "word/document.xml" || name.startsWith("ppt/slides/"))
				add(name, paragraphs(bytes));
		}
	} else {
		const bytes = new Uint8Array(
			await file.slice(start, start + 2 * MiB).arrayBuffer(),
		);
		let stop = bytes.length;
		if (start + stop < file.size) {
			stop = bytes.lastIndexOf(10) + 1;
			requireInput(stop > 0, "TEXT_LIMIT");
			nextByte = start + stop;
		}
		const raw = decoder.decode(bytes.subarray(0, stop));
		requireInput(
			!raw.includes("\0") && !raw.startsWith("PK\x03\x04"),
			"BINARY_FORBIDDEN",
		);
		add(start || nextByte ? "byte_" + start : "text", raw.split(/\r\n?|\n/));
	}
	requireInput(rows.length > 1, "EMPTY_DOCUMENT");
	const text = rows.join("\n");
	return {
		source: file.name,
		nextByte,
		file: new File(
			[text],
			file.name + (start || nextByte ? "." + start : "") + ".csv",
			{ type: "text/csv" },
		),
		preview: text.slice(0, 3000),
		flagged:
			!!scanTextForPromptInjection(text) ||
			!!scanTextForPromptInjection(
				rows
					.slice(1)
					.map((r) => r.slice(r.indexOf(',"') + 2, -1))
					.join(" "),
			),
		details:
			(start || nextByte
				? "Bytes " +
					start +
					"–" +
					((nextByte ?? file.size) - 1) +
					" / " +
					file.size +
					" · "
				: "") +
			ext +
			" · " +
			(rows.length - 1) +
			" lines",
	};
}
