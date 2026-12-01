import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

export default defineConfig({
	testDir: "../tests/e2e",
	outputDir: "../test-results",
	fullyParallel: true,
	forbidOnly: Boolean(process.env.CI),
	retries: process.env.CI ? 2 : 0,
	use: {
		baseURL: process.env.DATAFLOW_E2E_BASE_URL || "http://127.0.0.1:5173",
		trace: "on-first-retry",
	},
	webServer: process.env.DATAFLOW_E2E_BASE_URL
		? undefined
		: {
				command: "npm run dev -- --host 127.0.0.1 --port 5173 --strictPort",
				cwd: fileURLToPath(new URL("../", import.meta.url)),
				url: "http://127.0.0.1:5173",
				reuseExistingServer: false,
			},
});
