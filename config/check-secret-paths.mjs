import { execFileSync } from "node:child_process";
import { basename } from "node:path";

const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0");
const sensitive = /^(?:\.env(?:\..*)?|\.dev\.vars(?:\..*)?|id_(?:rsa|ed25519|ecdsa)|.*\.(?:key|pem|p12|pfx))$/i;
if (files.some(file => sensitive.test(basename(file)))) {
	console.error("Remove the credential file from the Git index before continuing.");
	process.exitCode = 1;
}
