import { createFault, type Fault } from "../domain/index.ts";

// Match binary signatures only. Text prefixes can be valid first CSV fields.
const signatures = [
	[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], // PNG
	[0xff, 0xd8, 0xff], // JPEG
	[0x50, 0x4b, 0x03, 0x04], // ZIP, including XLSX
	[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], // Office binary
];

export function binaryInputFault(bytes: Uint8Array): Fault | undefined {
	if (
		signatures.some((signature) =>
			signature.every((value, index) => bytes[index] === value),
		)
	) {
		return createFault({
			code: "INPUT_UNSUPPORTED",
			family: "IMP01",
			reason: "binary_signature_in_text_input",
			phase: "IMPORT",
		});
	}
	return undefined;
}
