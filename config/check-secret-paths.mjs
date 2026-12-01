import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const credentials = /^(?:\.env(?:\..*)?|\.dev\.vars(?:\..*)?|\.npmrc|\.netrc|id_(?:rsa|ed25519|ecdsa)(?:\..*)?|(?:credentials|secrets|service[-_]?account|api[-_]?(?:keys?|credentials|secrets|config|settings|request|response))(?:[._-].*)?|.*\.(?:key|pem|p12|pfx|jks))$/i;
const localDirectories = /^(?:\.?(?:qa|evals?|tests?)|__tests__|__mocks__|fixtures?|mocks?|benchmarks?|simulations?|data_test[^/]*|test[-_](?:data|results|fixtures)|playwright-report|coverage|artifacts|screenshots|traces|api-private|secrets?|credentials?|private|node_modules|dist)$/i;
const localFiles = /^(?:.*\.(?:test|spec)\..*|(?:test|qa|benchmark|simulate|simulation)[_-].*|(?:playwright|vitest|jest|cypress)\.config\..*|live[-_]qa[-_].*)$/i;
const technicalRoots = new Set([".agents", ".github", ".githooks", ".kiro", "config", "docs", "src"]);
const technicalRootFiles = new Set([
	".gitignore", ".gitleaks.toml", "AGENTS.md", "LICENSE", "README.md",
	"index.html", "package.json", "package-lock.json", "skills-lock.json", "tsconfig.json", "vite.config.ts",
	"KNdataflow_Bao_Cao_San_Pham_Chi_Tiet.md",
]);
const privateFiles = new Set([
	"docs/delivery/handover/test_infra.md",
	"docs/quality/production-api-security.md",
	"docs/delivery/macos-https-hosting.md",
]);

function git(args, input) {
	return execFileSync("git", args, { encoding: "utf8", input, maxBuffer: 32 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"] });
}

function checkPaths(output) {
	const blocked = output.split("\0").filter((path) => {
		if (!path) return false;
		const parts = path.split("/");
		const name = parts.pop();
		const technical = path === "public/favicon.svg" || (parts.length ? technicalRoots.has(parts[0]) : technicalRootFiles.has(name));
		return !technical || credentials.test(name) || localFiles.test(name)
			|| parts.some((part) => localDirectories.test(part))
			|| privateFiles.has(path.toLowerCase());
	});
	if (blocked.length) {
		console.error(`Git publication blocked by ${blocked.length} forbidden path(s). Remove local QA or private files from the Git snapshot. Inspect the staged or outgoing paths locally.`);
		process.exitCode = 1;
	}
}

function checkPush(remote) {
	const updates = readFileSync(0, "utf8").trim().split("\n").filter(Boolean);
	const tips = new Set(updates.map((line) => line.split(" ")[1]).filter((oid) => !/^0+$/.test(oid)));
	if (!tips.size) return;

	// Ask the actual destination which commits it already has, including for new branches.
	const advertised = git(["ls-remote", "--", remote]).trim().split("\n")
		.filter(Boolean).map((line) => line.split("\t")[0]);
	const localObjects = git(["cat-file", "--batch-check=%(objectname) %(objecttype)"],
		advertised.length ? `${advertised.join("\n")}\n` : "");
	const remoteCommits = localObjects.split("\n").filter((line) => line.endsWith(" commit"))
		.map((line) => line.split(" ")[0]);

	for (const tip of tips) {
		const commit = git(["rev-parse", "--verify", `${tip}^{commit}`]).trim();
		checkPaths(git(["ls-tree", "-rz", "--name-only", commit]));
		if (process.exitCode) return;

		const range = [commit, "--not", ...remoteCommits];
		const commits = git(["rev-list", "--stdin"], `${range.join("\n")}\n`).trim();
		if (!commits) continue;
		checkPaths(git(["diff-tree", "--stdin", "--root", "-m", "--no-commit-id",
			"--no-renames", "--diff-filter=ACMRT", "--name-only", "-r", "-z"], `${commits}\n`));
		if (process.exitCode) return;

		execFileSync("gitleaks", ["git", "--redact", "--no-banner", `--log-opts=${range.join(" ")}`],
			{ stdio: "inherit" });
	}
}

try {
	if (process.argv[2] === "--push") {
		checkPush(process.argv[3]);
	} else {
		checkPaths(git(["ls-files", "-z"]));
	}
} catch {
	console.error("Git publication blocked because verification could not finish. Check Git, access to the destination and Gitleaks.");
	process.exitCode = 1;
}
