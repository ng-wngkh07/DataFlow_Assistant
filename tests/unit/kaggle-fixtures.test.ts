import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { resolveKaggleCsv } from "../e2e/helpers/kaggle-fixtures";

afterEach(() => vi.unstubAllEnvs());

test("resolves Kaggle's configured cache directory with spaces", async () => {
	const cacheDir = await mkdtemp(join(tmpdir(), "dataflow fixture "));
	const fixture = join(cacheDir, "retail_sales_dataset.csv");

	try {
		await writeFile(fixture, "id,value\n001,10\n");
		vi.stubEnv("DATAFLOW_KAGGLE_CACHE_DIR", cacheDir);

		await expect(resolveKaggleCsv("retail_sales_dataset.csv")).resolves.toBe(
			fixture,
		);
	} finally {
		await rm(cacheDir, { recursive: true, force: true });
	}
});
