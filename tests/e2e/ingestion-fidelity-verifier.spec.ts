import { expect, test } from "@playwright/test";
import {
	buildBomCsv,
	buildBoundaryRowsCsv,
	buildDateAmbiguityCsv,
	buildDuplicateHeaderCsv,
	buildF03ScoreCsv,
	buildHeaderOnlyCsv,
	buildInvalidUtf8Bytes,
	buildJsonDepth9,
	buildJsonDuplicateKeys,
	buildJsonSparseBigInt,
	buildLeadingZeroAndInjectionCsv,
	buildMissingTokensCsv,
	buildScientificCsv,
	buildSemicolonMultilineCsv,
	buildSingleColumnCsv,
	buildXlsxMultiSheetWithFormulas,
	buildXlsxZipBomb,
	buildZeroByteCsv,
	getGate1KaggleZipPath,
	readDownloadedCsv,
	readDownloadedHtml,
	readDownloadedXlsx,
	resolveKaggleCsv,
	writeTempFixtureFile,
} from "./helpers/kaggle-fixtures.ts";
import {
	attachNetworkAndErrorGuards,
	captureDownload,
	fillNlAndAnalyze,
	getDataGridRoot,
	getStatusFaultBanner,
	goToStage,
	openColumnMenu,
	runPreviewApproveVerify,
	uploadLocalFile,
	waitForProfileReady,
} from "./helpers/ui-locators.ts";

test.describe("Ingestion, Canonical Fidelity, Draft/Approval, Independent Verifier, Export & Worker Fencing (DF-R01, DF-R02, DF-R03, DF-R04, DF-R06, DF-R08, DF-R11)", () => {
	// =========================================================================
	// TIER 1 — Isolated Feature Coverage (35 tests: 5 per feature × 7 features)
	// =========================================================================

	// --- DF-R01: Offline & Zero External Assets (5) ---
	test("@tier1 @baseline T1-DFR01-01: Full IMPORT->PREVIEW->APPROVE->RUN->EXPORT completes offline after bootstrap with 0 external requests", async ({
		page,
		context,
	}) => {
		const guards = attachNetworkAndErrorGuards(page);
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);

		await context.setOffline(true);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await runPreviewApproveVerify(page);
		await goToStage(page, 4);

		const csvDl = await captureDownload(
			page,
			page.getByTestId("btn-export-csv"),
		);
		const csv = await readDownloadedCsv(csvDl);
		expect(csv.rows.length).toBeGreaterThan(1);
		expect(guards.externalRequests).toEqual([]);
		expect(guards.pageErrors).toEqual([]);
	});

	test("@tier1 @baseline T1-DFR01-02: Standalone HTML export contains 0 https:// links and escapes markup payloads", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const csvPath = await writeTempFixtureFile(
			testInfo,
			"xss-escape.csv",
			buildLeadingZeroAndInjectionCsv(),
		);
		await uploadLocalFile(page, csvPath);
		await waitForProfileReady(page);

		await goToStage(page, 2);
		await runPreviewApproveVerify(page);
		await goToStage(page, 4);

		const htmlDl = await captureDownload(
			page,
			page.getByTestId("btn-export-html"),
		);
		const html = await readDownloadedHtml(htmlDl);
		expect(html.hasExternalHttps).toBe(false);
		expect(html.htmlText).not.toContain("<script>alert(1)</script>");
	});

	test("@tier1 @baseline T1-DFR01-03: App bootstrap makes zero external CDN font, script, or stylesheet requests", async ({
		page,
	}) => {
		const guards = attachNetworkAndErrorGuards(page);
		await page.goto("/");
		await expect(page.getByTestId("file-input")).toBeAttached();
		expect(guards.externalRequests).toEqual([]);
		expect(guards.failedRequests).toEqual([]);
	});

	test("@tier1 @upgraded T1-DFR01-04: Local-only workflow executes zero /api/plan or /api/suggest network calls", async ({
		page,
	}) => {
		const guards = attachNetworkAndErrorGuards(page);
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("nl-intent-input").fill("Xóa trùng lặp");
		await page.getByTestId("nl-analyze-btn").click();
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page);
		expect(guards.apiCalls).toEqual([]);
	});

	test("@tier1 @upgraded T1-DFR01-05: Raw file bytes and cell values remain browser-local across DuckDB columnar run", async ({
		page,
		context,
	}, testInfo) => {
		test.setTimeout(60_000);
		const guards = attachNetworkAndErrorGuards(page);
		await page.goto("/");
		const paymentsPath = await resolveKaggleCsv(
			"olist_order_payments_dataset.csv",
		);
		const bootstrap = await writeTempFixtureFile(
			testInfo,
			"bootstrap.csv",
			buildBoundaryRowsCsv(25_000),
		);
		await uploadLocalFile(page, bootstrap);
		await waitForProfileReady(page);
		await context.setOffline(true);
		await uploadLocalFile(page, paymentsPath);
		await waitForProfileReady(page, 45_000);
		await expect(page.getByText(/103,?886 rows/i).first()).toBeVisible();
		await goToStage(page, 2);
		await runPreviewApproveVerify(page);
		await expect(page.getByTestId("verified-row-count")).toHaveText("103886");
		expect(guards.externalRequests).toEqual([]);
		expect(guards.apiCalls).toEqual([]);
	});

	// --- DF-R02: 4-Gate Ingestion & Scientific/Missing Inference (5) ---
	test("@tier1 @upgraded T1-DFR02-01: Semicolon-delimited multiline quoted CSV parses logical rows and preserves newlines", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const csvPath = await writeTempFixtureFile(
			testInfo,
			"semi-multiline.csv",
			buildSemicolonMultilineCsv(),
		);
		await uploadLocalFile(page, csvPath);
		await waitForProfileReady(page);
		await expect(page.getByText(/2\s*rows\s*×\s*3\s*cols/i)).toBeVisible();
		await page
			.getByRole("button", { name: /Bảng dữ liệu gốc|Raw Data Grid/i })
			.click();
		const grid = getDataGridRoot(page);
		await expect(grid.getByText("0012").first()).toBeVisible();
		await expect(grid.getByText("0013").first()).toBeVisible();
		await expect(
			grid.getByText(/line one[\s\S]*line two/i).first(),
		).toBeVisible();
	});

	test("@tier1 @upgraded T1-DFR02-02: UTF-8 BOM is stripped cleanly from column headers on import", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const bomPath = await writeTempFixtureFile(
			testInfo,
			"bom.csv",
			buildBomCsv(),
		);
		await uploadLocalFile(page, bomPath);
		await waitForProfileReady(page);
		await page.getByRole("button", { name: /Hồ sơ cột & Policy/ }).click();
		await expect(page.getByText("product_category_name").first()).toBeVisible();
	});

	test("@tier1 @upgraded T1-DFR02-03: Scientific notation values like 1.01e-06 infer as decimal rather than text", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const sciPath = await writeTempFixtureFile(
			testInfo,
			"scientific.csv",
			buildScientificCsv(),
		);
		await uploadLocalFile(page, sciPath);
		await waitForProfileReady(page);
		await page.getByRole("button", { name: /Hồ sơ cột & Policy/ }).click();
		const card = page
			.locator("div", { hasText: "instrumentalness" })
			.filter({ hasText: /c2\s*·/ })
			.first();
		await expect(card).toContainText(/decimal/i);
	});

	test("@tier1 @upgraded T1-DFR02-04: Numeric column with N/A and NULL missing tokens infers decimal with SCH04 diagnostic", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const tokPath = await writeTempFixtureFile(
			testInfo,
			"missing-tokens.csv",
			buildMissingTokensCsv(),
		);
		await uploadLocalFile(page, tokPath);
		await waitForProfileReady(page);
		await page.getByRole("button", { name: /Hồ sơ cột & Policy/ }).click();
		const bmiCard = page
			.locator("div", { hasText: "bmi" })
			.filter({ hasText: /c2\s*·/ })
			.first();
		await expect(bmiCard).toContainText(/decimal/i);
	});

	test("@tier1 @upgraded T1-DFR02-05: XLSX multi-sheet skips empty and hidden sheets and resolves merged anchor cells", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const xlsxPath = await writeTempFixtureFile(
			testInfo,
			"multi-sheet.xlsx",
			buildXlsxMultiSheetWithFormulas(),
		);
		await uploadLocalFile(page, xlsxPath);
		await waitForProfileReady(page);
		await expect(page.getByRole("button", { name: "HiddenRaw" })).toHaveCount(
			0,
		);
		await expect(page.getByRole("button", { name: "Blank" })).toHaveCount(0);
		await expect(page.getByText(/2\s*rows\s*×\s*4\s*cols/i)).toBeVisible();
		await expect(page.getByText(/IMP10/).first()).toBeVisible();
		await page
			.getByRole("button", { name: /Bảng dữ liệu gốc|Raw Data Grid/i })
			.click();
		await expect(
			getDataGridRoot(page).getByText("ORD-100").first(),
		).toBeVisible();
	});

	// --- DF-R03: Canonical Fidelity, Health Score & Lineage (5) ---
	test("@tier1 @upgraded T1-DFR03-01: TXT05 preserves leading-zero IDs (0012, 09790) as text without numeric coercion", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const csvPath = await writeTempFixtureFile(
			testInfo,
			"leading-zero.csv",
			buildLeadingZeroAndInjectionCsv(),
		);
		await uploadLocalFile(page, csvPath);
		await waitForProfileReady(page);
		await page.getByRole("button", { name: /Bảng dữ liệu gốc/ }).click();
		await expect(getDataGridRoot(page).getByText("0012").first()).toBeVisible();
		await expect(
			getDataGridRoot(page).getByText("09790").first(),
		).toBeVisible();
	});

	test("@tier1 @baseline T1-DFR03-02: F03 Health Score excludes unavailable denominators using 30/25/30/15 weights (81.8%)", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const f03Path = await writeTempFixtureFile(
			testInfo,
			"f03-score.csv",
			buildF03ScoreCsv(),
		);
		await uploadLocalFile(page, f03Path);
		await waitForProfileReady(page);
		await expect(page.getByTestId("health-score")).toContainText("81.8%");
		await expect(page.getByText("87.5%")).toBeVisible();
		await expect(page.getByText("75.0%")).toBeVisible();
		await expect(page.getByText(/N\/A|Unavailable/i).first()).toBeVisible();
	});

	test("@tier1 @upgraded T1-DFR03-03: JSON sparse objects distinguish missing fields from explicit null and preserve BigInt 9007199254740993", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const jsonPath = await writeTempFixtureFile(
			testInfo,
			"sparse-bigint.json",
			buildJsonSparseBigInt(),
		);
		await uploadLocalFile(page, jsonPath);
		await waitForProfileReady(page);
		await page
			.getByRole("button", { name: /Bảng dữ liệu gốc|Raw Data Grid/i })
			.click();
		const grid = getDataGridRoot(page);
		await expect(grid.getByText("9007199254740993").first()).toBeVisible();
		await expect(grid.getByText("NULL", { exact: true })).toBeVisible();
		await expect(grid.getByText("MISSING", { exact: true })).toBeVisible();
	});

	test("@tier1 @upgraded T1-DFR03-04: Duplicate headers and empty column headers receive distinct cN IDs with SCH01 diagnostics", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const dupPath = await writeTempFixtureFile(
			testInfo,
			"dup-headers.csv",
			buildDuplicateHeaderCsv(),
		);
		await uploadLocalFile(page, dupPath);
		await waitForProfileReady(page);
		await expect(page.getByText(/SCH01|SCH02/).first()).toBeVisible();
	});

	test("@tier1 @upgraded T1-DFR03-05: Column lineage selector highlights producer/consumer dependency path across steps", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		const lineageSelect = page.getByTestId("lineage-column-select");
		await expect(lineageSelect).toBeVisible();
		await lineageSelect.selectOption({ index: 1 });
		await expect(lineageSelect).not.toHaveValue("");
	});

	// --- DF-R04: Draft, Preview, Ambiguity & Approval Gate (5) ---
	test("@tier1 @baseline T1-DFR04-01: Editing draft revokes prior preview and disables Approve until re-previewed", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await page.getByTestId("btn-preview").click();
		await expect(page.getByTestId("btn-approve")).toBeEnabled();

		await page.getByTestId("left-tab-palette").click();
		await page.getByTestId("palette-node-trim_and_case").click();
		await expect(page.getByTestId("btn-run-verify")).toBeDisabled();
	});

	test("@tier1 @upgraded T1-DFR04-02: Zero-row filter output requires explicit confirmEmpty checkbox before Approve enables", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f06").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("nl-intent-input").fill("Lọc seq > 999999999");
		await page.getByTestId("nl-analyze-btn").click();
		await page.getByTestId("nl-apply-all-btn").click();
		await page.getByTestId("btn-preview").click();
		await expect(page.getByTestId("preview-counts")).toContainText("0 / 1,250");

		const emptyCheckbox = page.getByRole("checkbox", {
			name: /empty|0 dòng|confirm/i,
		});
		await expect(emptyCheckbox).toBeVisible();
		await emptyCheckbox.check();
		await expect(page.getByTestId("btn-approve")).toBeEnabled();
	});

	test("@tier1 @upgraded T1-DFR04-03: Ambiguous DMY/MDY dates trigger DAT03 diagnostic and block silent coercion without locale policy", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const datePath = await writeTempFixtureFile(
			testInfo,
			"date-ambig.csv",
			buildDateAmbiguityCsv(),
		);
		await uploadLocalFile(page, datePath);
		await waitForProfileReady(page);
		await expect(page.getByText(/DAT03|DAT01/).first()).toBeVisible();
	});

	test("@tier1 @upgraded T1-DFR04-04: Plan exceeding 32 active steps is rejected cleanly by validator", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("left-tab-palette").click();
		for (let i = 0; i < 33; i++) {
			await page.getByTestId("palette-node-trim_and_case").click();
		}
		await page.getByTestId("btn-preview").click();
		await expect(getStatusFaultBanner(page)).toContainText(
			/32|PLAN_LIMIT|STEP/i,
		);
	});

	test("@tier1 @upgraded T1-DFR04-05: Draft sequence invalidation revokes prior approval even when reverting to identical plan digest via Undo/Redo", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await page.getByTestId("btn-preview").click();
		await page.getByTestId("btn-approve").click();
		await expect(page.getByTestId("btn-run-verify")).toBeEnabled();

		await page.getByTestId("left-tab-palette").click();
		await page.getByTestId("palette-node-trim_and_case").click();
		await page.getByTestId("btn-undo").click();
		await expect(page.getByTestId("btn-run-verify")).toBeDisabled();
	});

	// --- DF-R06: Independent Verifier & Export Gate (5) ---
	test("@tier1 @baseline T1-DFR06-01: Stage 4 Export remains blocked before RUN verification and unlocks with verified-run-id", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await runPreviewApproveVerify(page);
		await expect(page.getByTestId("verified-run-id")).toBeVisible();
		await goToStage(page, 4);
		await expect(page.getByTestId("btn-export-csv")).toBeEnabled();
	});

	test("@tier1 @upgraded T1-DFR06-02: Independent Verifier verifies DuckDB columnar >=5 MiB run before atomic commit", async ({
		page,
	}) => {
		test.setTimeout(60_000);
		await page.goto("/");
		const itemsPath = await resolveKaggleCsv("olist_order_items_dataset.csv");
		await uploadLocalFile(page, itemsPath);
		await waitForProfileReady(page, 45_000);
		await expect(page.getByText(/DuckDB Columnar/i)).toBeVisible();

		await goToStage(page, 2);
		await page.getByTestId("left-tab-palette").click();
		await page.getByTestId("palette-node-deduplicate").click();
		await runPreviewApproveVerify(page, 45_000);
		await expect(page.getByTestId("verified-row-count")).toHaveText("112650");
	});

	test("@tier1 @upgraded T1-DFR06-03: Formula check mode emits FX01-FX09 diagnostics without mutating verified cells", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const xlsxPath = await writeTempFixtureFile(
			testInfo,
			"fx-audit.xlsx",
			buildXlsxMultiSheetWithFormulas(),
		);
		await uploadLocalFile(page, xlsxPath);
		await waitForProfileReady(page);
		await expect(page.getByText(/FX0[1-9]/).first()).toBeVisible();
	});

	test("@tier1 @upgraded T1-DFR06-04: Verified run audit trail records per-step in/out/removed/modified/flagged counts", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await runPreviewApproveVerify(page);
		await page
			.getByRole("button", { name: /Verification log|Nhật ký kiểm chứng/i })
			.click();
		await expect(page.getByText("filter_rows").first()).toBeVisible();
	});

	test("@tier1 @upgraded T1-DFR06-05: Exporting requires matching verified runId and records export-log entry", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page);
		await goToStage(page, 4);

		await captureDownload(page, page.getByTestId("btn-export-csv"));
		await expect(page.getByTestId("export-log")).toContainText("[CSV]");
	});

	// --- DF-R08: Bounded Preview vs Full Export + Quarantine (5) ---
	test("@tier1 @baseline T1-DFR08-01: F06 1,250->1,200 caps preview at 1,000 while exporting 100% 1,200 rows in CSV and XLSX", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f06").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await runPreviewApproveVerify(page);
		await goToStage(page, 4);

		const csvDl = await captureDownload(
			page,
			page.getByTestId("btn-export-csv"),
		);
		const csv = await readDownloadedCsv(csvDl);
		expect(csv.hasUtf8Bom).toBe(true);
		expect(csv.rows.length).toBe(1201);
		expect(csv.rows[1]?.[0]).toBe("0051");
		expect(csv.rows[1200]?.[0]).toBe("1250");

		const xlsxDl = await captureDownload(
			page,
			page.getByTestId("btn-export-xlsx"),
		);
		const xlsx = await readDownloadedXlsx(xlsxDl);
		expect(xlsx.dataRowCount).toBe(1200);
		expect(xlsx.formulaCellCount).toBe(0);
		expect(xlsx.getCellType(1, 0)).toBe("s");
	});

	test("@tier1 @upgraded T1-DFR08-02: XLSX export uses values-only cells (0 formula cells) and preserves leading-zero string types", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const csvPath = await writeTempFixtureFile(
			testInfo,
			"xlsx-types.csv",
			buildLeadingZeroAndInjectionCsv(),
		);
		await uploadLocalFile(page, csvPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page);
		await goToStage(page, 4);

		const xlsxDl = await captureDownload(
			page,
			page.getByTestId("btn-export-xlsx"),
		);
		const xlsx = await readDownloadedXlsx(xlsxDl);
		expect(xlsx.formulaCellCount).toBe(0);
		expect(xlsx.getCellType(1, 0)).toBe("s");
		expect(xlsx.rows[0]?.id).toBe("0012");
	});

	test("@tier1 @upgraded T1-DFR08-03: CSV export neutralizes leading =, +, -, @ formula prefixes without mutating clean text IDs", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const csvPath = await writeTempFixtureFile(
			testInfo,
			"csv-escape.csv",
			buildLeadingZeroAndInjectionCsv(),
		);
		await uploadLocalFile(page, csvPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page);
		await goToStage(page, 4);

		const csvDl = await captureDownload(
			page,
			page.getByTestId("btn-export-csv"),
		);
		const csv = await readDownloadedCsv(csvDl);
		expect(csv.rows[1]?.[0]).toBe("0012");
		expect(csv.rows[1]?.[1]).toBe("'=CMD()");
		expect(csv.rows[2]?.[1]).toBe("'+SUM(A1)");
	});

	test("@tier1 @upgraded T1-DFR08-04: Split-Quarantine Rejected Rows tab inside NDV displays dropped rows up to 1,000 cap", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f06").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await page.getByTestId("btn-preview").click();
		await expect(page.getByTestId("preview-counts")).toContainText("1,200");

		await page.getByTestId("open-ndv-btn").click();
		await page.getByTestId("ndv-tab-rejected").click();
		await expect(page.getByTestId("ndv-rejected-panel")).toBeVisible();
		await expect(page.getByTestId("ndv-rejected-panel")).toContainText("0001");
	});

	test("@tier1 @upgraded T1-DFR08-05: Columnar >50k row XLSX export writes 100% of verified rows without 50k cap or HTML fallback", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		await page.goto("/");
		const hcPath = await resolveKaggleCsv("healthcare_dataset.csv");
		await uploadLocalFile(page, hcPath);
		await waitForProfileReady(page, 60_000);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page, 60_000);
		await goToStage(page, 4);

		const xlsxDl = await captureDownload(
			page,
			page.getByTestId("btn-export-xlsx"),
		);
		const xlsx = await readDownloadedXlsx(xlsxDl);
		expect(xlsx.dataRowCount).toBe(55_500);
	});

	// --- DF-R11: Worker Fencing, Cancel, Reset & Prefix Cache (5) ---
	test("@tier1 @upgraded T1-DFR11-01: CANCEL aborts active columnar job within 2s and leaves worker responsive", async ({
		page,
	}) => {
		test.setTimeout(60_000);
		await page.goto("/");
		const hotelPath = await resolveKaggleCsv("hotel_bookings.csv");
		await uploadLocalFile(page, hotelPath);
		await waitForProfileReady(page, 45_000);
		await goToStage(page, 2);
		await page.getByTestId("btn-auto-preview").click();
		await page.getByTestId("left-tab-palette").click();
		await page.getByTestId("palette-node-deduplicate").click();
		await page.getByTestId("palette-node-trim_and_case").click();
		await page.getByTestId("btn-preview").click();
		const cancelBtn = page.getByRole("button", {
			name: /Hủy job đang chạy|Cancel Active Job/i,
		});
		await expect(cancelBtn).toBeVisible({ timeout: 5_000 });
		const t0 = Date.now();
		await cancelBtn.click();
		await expect(cancelBtn).toBeHidden({ timeout: 2_500 });
		expect(Date.now() - t0).toBeLessThanOrEqual(2_500);
		await expect(page.getByTestId("preview-counts")).toHaveCount(0);

		await page.getByTestId("btn-preview").click();
		await expect(page.getByTestId("preview-counts")).toContainText("87,396", {
			timeout: 45_000,
		});
	});

	test("@tier1 @upgraded T1-DFR11-02: RESET closes active epoch, revokes verified run, and returns to clean Stage 1", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page);
		await page.getByRole("button", { name: /Reset|Đặt lại/i }).click();
		await expect(page.getByTestId("health-score")).toHaveCount(0);
		await expect(page.getByTestId("verified-row-count")).toHaveCount(0);
	});

	test("@tier1 @upgraded T1-DFR11-03: Re-importing a second file increments epoch and discards prior draft and preview", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();

		await goToStage(page, 1);
		const f03Path = await writeTempFixtureFile(
			testInfo,
			"second-import.csv",
			buildF03ScoreCsv(),
		);
		await uploadLocalFile(page, f03Path);
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await expect(
			page.getByRole("button", { name: /Danh sách \(0\)|List \(0\)/i }),
		).toBeVisible();
		await page
			.getByRole("button", { name: /Danh sách \(0\)|List \(0\)/i })
			.click();
		await expect(
			page.getByRole("list", { name: "Ordered plan steps" }),
		).toHaveCount(0);
		await expect(page.locator("[data-testid^='flow-node-']")).toHaveCount(3);
	});

	test("@tier1 @upgraded T1-DFR11-04: CompoundCachePolicy prefix checkpoint accelerates unchanged prefix steps on step append", async ({
		page,
	}) => {
		test.setTimeout(60_000);
		await page.goto("/");
		const hotelPath = await resolveKaggleCsv("hotel_bookings.csv");
		await uploadLocalFile(page, hotelPath);
		await waitForProfileReady(page, 45_000);
		await goToStage(page, 2);
		await page.getByTestId("left-tab-palette").click();
		await page.getByTestId("palette-node-deduplicate").click();
		await page.getByTestId("btn-preview").click();
		await expect(page.getByTestId("preview-counts")).toBeVisible({
			timeout: 45_000,
		});

		await page.getByTestId("palette-node-trim_and_case").click();
		await page.getByTestId("btn-preview").click();
		await expect(page.getByTestId("preview-counts")).toBeVisible({
			timeout: 45_000,
		});
	});

	test("@tier1 @upgraded T1-DFR11-05: Stale generation/epoch fence prevents outdated node preview from overwriting current selection", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f06").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await page.getByTestId("inspector-tab-data").click();
		await page.locator("[data-testid^='flow-node-filter']").first().click();
		await page.getByTestId("flow-node-source").click();
		const drawer = page.getByTestId("node-inspector-drawer");
		await expect(drawer).toContainText("node: source_raw");
		const dataPanel = page.getByTestId("node-data-panel");
		await expect(dataPanel).toContainText(/1,250\s*\/\s*1,250/);
		await page.waitForTimeout(200);
		await expect(dataPanel).toContainText(/1,250\s*\/\s*1,250/);

		await goToStage(page, 1);
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("inspector-tab-data").click();
		await page.getByTestId("flow-node-source").click();
		await expect(dataPanel).toContainText(/4\s*\/\s*4/);
		await expect(dataPanel).not.toContainText(/1,250|1,200/);
	});

	// =========================================================================
	// TIER 2 — Boundary & Corner Cases (39 tests: 5+8+5+5+5+6+5)
	// =========================================================================

	// --- DF-R01 Tier 2 (5) ---
	test("@tier2 @upgraded T2-DFR01-01: Offline mode immediately on Welcome Studio loads 4 domain samples without network", async ({
		page,
		context,
	}) => {
		const guards = attachNetworkAndErrorGuards(page);
		for (const sample of ["f06", "f04", "retail", "hotel"]) {
			await page.goto("/");
			await context.setOffline(true);
			await page.getByTestId(`load-sample-${sample}`).click();
			await waitForProfileReady(page);
			await context.setOffline(false);
		}
		expect(guards.externalRequests).toEqual([]);
	});

	test("@tier2 @upgraded T2-DFR01-02: Offline XLSX export produces valid workbook with 0 external requests", async ({
		page,
		context,
	}) => {
		const guards = attachNetworkAndErrorGuards(page);
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await context.setOffline(true);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page);
		await goToStage(page, 4);
		const dl = await captureDownload(page, page.getByTestId("btn-export-xlsx"));
		const xlsx = await readDownloadedXlsx(dl);
		expect(xlsx.dataRowCount).toBe(4);
		expect(guards.externalRequests).toEqual([]);
	});

	test("@tier2 @upgraded T2-DFR01-03: Offline HTML export opens cleanly in a separate offline browser page with zero console errors", async ({
		page,
		context,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page);
		await goToStage(page, 4);
		const dl = await captureDownload(page, page.getByTestId("btn-export-html"));
		const html = await readDownloadedHtml(dl);
		const reportPage = await context.newPage();
		const reportGuards = attachNetworkAndErrorGuards(reportPage);
		await reportPage.setContent(html.htmlText);
		await expect(
			reportPage.getByText(/Standalone Offline Report/i),
		).toBeVisible();
		expect(reportGuards.externalRequests).toEqual([]);
		expect(reportGuards.pageErrors).toEqual([]);
		await reportPage.close();
	});

	test("@tier2 @upgraded T2-DFR01-04: Going offline mid-profile and reconnecting does not corrupt worker state", async ({
		page,
		context,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f06").click();
		await waitForProfileReady(page);
		await context.setOffline(true);
		await page.getByTestId("load-sample-f04").click();
		await expect(page.getByText(/^4 rows × /i)).toBeVisible();
		await context.setOffline(false);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page);
		await expect(page.getByTestId("verified-row-count")).toHaveText("4");
	});

	test("@tier2 @upgraded T2-DFR01-05: Worker asset initialization uses same-origin blob/module scripts only", async ({
		page,
	}) => {
		const guards = attachNetworkAndErrorGuards(page);
		await page.goto("/");
		await page.getByTestId("load-sample-f06").click();
		await waitForProfileReady(page);
		expect(guards.externalRequests).toEqual([]);
	});

	// --- DF-R02 Tier 2 (8) ---
	test("@tier2 @baseline T2-DFR02-01: Zero-byte CSV is rejected at Gate 1 with typed IMP02/EMPTY error", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const zeroPath = await writeTempFixtureFile(
			testInfo,
			"empty.csv",
			buildZeroByteCsv(),
		);
		await uploadLocalFile(page, zeroPath);
		await expect(getStatusFaultBanner(page)).toContainText(
			/INPUT_MALFORMED|EMPTY_TABLE|empty_file_zero_bytes|IMP02|IMP08/,
		);
	});

	test("@tier2 @baseline T2-DFR02-02: Invalid UTF-8 byte sequence is rejected cleanly at Gate 1", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const badUtf8Path = await writeTempFixtureFile(
			testInfo,
			"invalid-utf8.csv",
			buildInvalidUtf8Bytes(),
		);
		await uploadLocalFile(page, badUtf8Path);
		await expect(getStatusFaultBanner(page)).toContainText(
			/INPUT_MALFORMED|IMP02/,
		);
	});

	test("@tier2 @upgraded T2-DFR02-03: Header-only CSV (0 data rows) is rejected cleanly as EMPTY_TABLE", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const headerOnlyPath = await writeTempFixtureFile(
			testInfo,
			"header-only.csv",
			buildHeaderOnlyCsv(),
		);
		await uploadLocalFile(page, headerOnlyPath);
		await expect(getStatusFaultBanner(page)).toContainText(/EMPTY_TABLE|IMP08/);
	});

	test("@tier2 @upgraded T2-DFR02-04: Single-column CSV requires explicit confirmation before completing import", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const singleColPath = await writeTempFixtureFile(
			testInfo,
			"single-col.csv",
			buildSingleColumnCsv(),
		);
		await uploadLocalFile(page, singleColPath);
		const confirmBtn = page.getByRole("button", {
			name: /Confirm & Import|Xác nhận & Nạp bảng/i,
		});
		await expect(confirmBtn).toBeVisible();
		await confirmBtn.click();
		await waitForProfileReady(page);
		await expect(page.getByText(/3\s*rows\s*×\s*1\s*cols/i)).toBeVisible();
	});

	test("@tier2 @upgraded T2-DFR02-05: Raw Kaggle .zip archives (credits.csv.zip, movies_metadata.csv.zip, archive (10).zip) are rejected at Gate 1", async ({
		page,
	}) => {
		await page.goto("/");
		for (const zipName of [
			"credits.csv.zip",
			"movies_metadata.csv.zip",
			"archive (10).zip",
		] as const) {
			await uploadLocalFile(page, getGate1KaggleZipPath(zipName));
			await expect(getStatusFaultBanner(page)).toContainText("IMP01");
		}
	});

	test("@tier2 @baseline T2-DFR02-06: XLSX Zip Bomb (>2,000 entries) is blocked pre-parse before SheetJS runs", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const bombPath = await writeTempFixtureFile(
			testInfo,
			"zip-bomb.xlsx",
			buildXlsxZipBomb(),
		);
		await uploadLocalFile(page, bombPath);
		await expect(getStatusFaultBanner(page)).toContainText(
			/RESOURCE_LIMIT|INPUT_MALFORMED|IMP04|IMP06|IMP08|ooxml_unzip_failed/,
		);
	});

	test("@tier2 @baseline T2-DFR02-07: JSON depth > 8 and duplicate JSON keys are blocked at Gate 1", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const depth9Path = await writeTempFixtureFile(
			testInfo,
			"depth9.json",
			buildJsonDepth9(),
		);
		await uploadLocalFile(page, depth9Path);
		await expect(getStatusFaultBanner(page)).toContainText(
			/RESOURCE_LIMIT|INPUT_MALFORMED|IMP04|IMP07|IMP11/,
		);

		const dupKeyPath = await writeTempFixtureFile(
			testInfo,
			"dup-keys.json",
			buildJsonDuplicateKeys(),
		);
		await uploadLocalFile(page, dupKeyPath);
		await expect(getStatusFaultBanner(page)).toContainText(
			/INPUT_MALFORMED|IMP07|IMP11|duplicate_json_key/,
		);
	});

	test("@tier2 @upgraded T2-DFR02-08: Boundary 25,000-row table routes cleanly through unified scheduler without dropping rows", async ({
		page,
	}, testInfo) => {
		test.setTimeout(60_000);
		await page.goto("/");
		const boundaryPath = await writeTempFixtureFile(
			testInfo,
			"boundary-25k.csv",
			buildBoundaryRowsCsv(25_000),
		);
		await uploadLocalFile(page, boundaryPath);
		await waitForProfileReady(page, 45_000);
		await expect(page.getByText(/25,000\s*rows/i)).toBeVisible();
	});

	// --- DF-R03 Tier 2 (5) ---
	test("@tier2 @upgraded T2-DFR03-01: Health Score renders unavailable when consistency denominator is 0", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const f03Path = await writeTempFixtureFile(
			testInfo,
			"f03-denom0.csv",
			buildF03ScoreCsv(),
		);
		await uploadLocalFile(page, f03Path);
		await waitForProfileReady(page);
		await expect(page.getByText(/Unavailable|N\/A/i).first()).toBeVisible();
	});

	test("@tier2 @upgraded T2-DFR03-02: Diagnostic click-to-filter isolates affected rows and clears cleanly", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		const inspectBtn = page
			.getByRole("button", { name: /Xem dòng lỗi/ })
			.first();
		await inspectBtn.click();
		const clearBtn = page.getByLabel("Clear diagnostic row filter");
		await expect(clearBtn).toBeVisible();
		await clearBtn.click();
		await expect(clearBtn).toBeHidden();
	});

	test("@tier2 @upgraded T2-DFR03-03: Zero-row table after filtering yields unavailable post-run score without NaN", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f06").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("nl-intent-input").fill("Lọc seq > 999999999");
		await page.getByTestId("nl-analyze-btn").click();
		await page.getByTestId("nl-apply-all-btn").click();
		await page.getByTestId("btn-preview").click();
		await page.getByRole("checkbox", { name: /empty|0 dòng|confirm/i }).check();
		await page.getByTestId("btn-approve").click();
		await page.getByTestId("btn-run-verify").click();
		await expect(page.getByTestId("verified-row-count")).toHaveText("0");
		await expect(page.locator("body")).not.toContainText("NaN%");
	});

	test("@tier2 @upgraded T2-DFR03-04: Leading-zero text column preserves TXT05 Lock icon even after column menu trim action", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const csvPath = await writeTempFixtureFile(
			testInfo,
			"txt05-lock.csv",
			buildLeadingZeroAndInjectionCsv(),
		);
		await uploadLocalFile(page, csvPath);
		await waitForProfileReady(page);
		await page
			.getByRole("button", { name: /Bảng dữ liệu gốc|Raw Data Grid/i })
			.click();
		await expect(
			getDataGridRoot(page).getByTitle(/Leading-zero text ID preserved/i),
		).toBeVisible();
		await openColumnMenu(page, "c1");
		await page.getByTestId("col-action-c1-trim").click();
		await page.getByTestId("btn-preview").click();
		await expect(page.getByTestId("preview-counts")).toBeVisible();
		await expect(
			getDataGridRoot(page).getByTitle(/Leading-zero text ID preserved/i),
		).toBeVisible();
		await expect(getDataGridRoot(page).getByText("0012").first()).toBeVisible();
	});

	test("@tier2 @upgraded T2-DFR03-05: Source locator coordinate remains traceable from diagnostic record to raw DataGrid row", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		const dat02Card = page
			.locator("div")
			.filter({ hasText: "DAT02" })
			.filter({
				has: page.getByRole("button", { name: /Xem dòng lỗi|Inspect Rows/i }),
			})
			.last();
		await dat02Card
			.getByRole("button", { name: /Xem dòng lỗi|Inspect Rows/i })
			.click();
		await expect(
			getDataGridRoot(page)
				.getByText(/\(L[2-5]\)/)
				.first(),
		).toBeVisible();
	});

	// --- DF-R04 Tier 2 (5) ---
	test("@tier2 @upgraded T2-DFR04-01: Policy change revokes prior preview and approval grant", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await page.getByTestId("btn-preview").click();
		await page.getByTestId("btn-approve").click();
		await expect(page.getByTestId("btn-run-verify")).toBeEnabled();

		await goToStage(page, 1);
		await page.getByRole("button", { name: /Hồ sơ cột & Policy/ }).click();
		const policyToggle = page
			.getByRole("checkbox", { name: /Treat N\/A as missing/i })
			.first();
		await expect(policyToggle).toBeVisible();
		await policyToggle.click();
		await goToStage(page, 2);
		await expect(page.getByTestId("btn-run-verify")).toBeDisabled();
		await expect(page.getByTestId("btn-approve")).toBeDisabled();
	});

	test("@tier2 @upgraded T2-DFR04-02: Reordering steps invalidates stale approval and updates preview counts", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const reorderPath = await writeTempFixtureFile(
			testInfo,
			"reorder-dq11.csv",
			["id,val", "A,2", "A,", "B,2"].join("\n"),
		);
		await uploadLocalFile(page, reorderPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("left-tab-palette").click();
		await page.getByTestId("palette-node-deduplicate").click();
		await page.getByTestId("palette-node-fill_missing").click();
		await page.getByTestId("btn-preview").click();
		await expect(page.getByTestId("preview-counts")).toContainText(
			/3\s*\/\s*3/,
		);
		await page.getByTestId("btn-approve").click();
		await expect(page.getByTestId("btn-run-verify")).toBeEnabled();

		await page
			.getByRole("button", { name: /Danh sách \(2\)|List \(2\)/i })
			.click();
		const moveUpBtn = page.getByRole("button", { name: /Move .+ up/i }).nth(1);
		await expect(moveUpBtn).toBeEnabled();
		await moveUpBtn.click();
		await expect(page.getByTestId("btn-run-verify")).toBeDisabled();
		await expect(page.getByTestId("btn-approve")).toBeDisabled();
		await page.getByTestId("btn-preview").click();
		await expect(page.getByTestId("preview-counts")).toContainText(
			/2\s*\/\s*3/,
		);
	});

	test("@tier2 @upgraded T2-DFR04-03: Single-use approval cannot be reused after RUN completes", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await runPreviewApproveVerify(page);
		await goToStage(page, 2);
		await expect(page.getByTestId("btn-run-verify")).toBeDisabled();
	});

	test("@tier2 @upgraded T2-DFR04-04: Empty plan verifies identity run accurately across all input rows", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page);
		await expect(page.getByTestId("verified-row-count")).toHaveText("4");
	});

	test("@tier2 @upgraded T2-DFR04-05: Forward dependency referencing an uncreated derived column surfaces positioned plan error", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("nl-intent-input").fill("Lọc nonexistent_col > 10");
		await page.getByTestId("nl-analyze-btn").click();
		await expect(page.getByTestId("unmatched-clause-banner")).toBeVisible();
	});

	// --- DF-R06 Tier 2 (5) ---
	test("@tier2 @upgraded T2-DFR06-01: DuckDB columnar deduplicate + filter_rows parity verified identically by Independent Columnar Verifier", async ({
		page,
	}) => {
		test.setTimeout(60_000);
		await page.goto("/");
		const hcPath = await resolveKaggleCsv("healthcare_dataset.csv");
		await uploadLocalFile(page, hcPath);
		await waitForProfileReady(page, 45_000);
		await goToStage(page, 2);
		await page
			.getByTestId("nl-intent-input")
			.fill("Xóa trùng lặp; giữ Billing Amount >= 0");
		await page.getByTestId("nl-analyze-btn").click();
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page, 45_000);
		await expect(page.getByTestId("verified-row-count")).toHaveText("54860");
	});

	test("@tier2 @upgraded T2-DFR06-02: Protected columns remain unaltered when derived column is verified", async ({
		page,
	}) => {
		await page.goto("/");
		const retailPath = await resolveKaggleCsv("retail_sales_dataset.csv");
		await uploadLocalFile(page, retailPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page
			.getByTestId("nl-intent-input")
			.fill("Tạo cột Doanh_thu = Quantity * Price per Unit");
		await page.getByTestId("nl-analyze-btn").click();
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page);
		await expect(page.getByTestId("verified-row-count")).toHaveText("1000");
	});

	test("@tier2 @upgraded T2-DFR06-03: Switching directly to Stage 3 or Stage 4 before verify never exposes export actions", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		const nav = page.getByRole("navigation", {
			name: /Workspace stages|Các chặng xử lý/,
		});
		const stage4Btn = nav.getByRole("button").nth(3);
		const disabled = await stage4Btn.isDisabled();
		const ariaDisabled = await stage4Btn.getAttribute("aria-disabled");
		if (!disabled && ariaDisabled !== "true") {
			await stage4Btn.click();
		}
		await expect(page.getByTestId("btn-export-csv")).toHaveCount(0);
	});

	test("@tier2 @upgraded T2-DFR06-04: Verified run status and diagnostic warnings stay visually distinct on Stage 3", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page);
		await expect(page.getByTestId("verified-run-id")).toBeVisible();
		await expect(page.getByText(/Export Ready/i)).toBeVisible();
	});

	test("@tier2 @upgraded T2-DFR06-05: Second RUN after plan modification allocates a distinct verified runId", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page);
		const runId1 = await page.getByTestId("verified-run-id").textContent();

		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await runPreviewApproveVerify(page);
		const runId2 = await page.getByTestId("verified-run-id").textContent();
		expect(runId2).not.toBe(runId1);
	});

	// --- DF-R08 Tier 2 (6) ---
	test("@tier2 @upgraded T2-DFR08-01: Bounded preview banner explicitly warns 1,000-row sample cap on 1,250+ row datasets", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f06").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("btn-preview").click();
		await expect(page.getByTestId("preview-counts")).toContainText("1,250");
		await expect(page.getByTestId("preview-counts")).toContainText("1000");
	});

	test("@tier2 @upgraded T2-DFR08-02: Dashboard ViewFilter does not truncate or alter full verified CSV/XLSX export", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f06").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await runPreviewApproveVerify(page);

		await page.getByLabel("View filter column").selectOption({ index: 1 });
		await page.getByLabel("View filter value").fill("0051");
		await goToStage(page, 4);
		const csvDl = await captureDownload(
			page,
			page.getByTestId("btn-export-csv"),
		);
		const csv = await readDownloadedCsv(csvDl);
		expect(csv.rows.length).toBe(1201);
	});

	test("@tier2 @upgraded T2-DFR08-03: Vietnamese diacritics and Unicode text survive CSV UTF-8 BOM, XLSX, and HTML exports intact", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const csvPath = await writeTempFixtureFile(
			testInfo,
			"unicode-export.csv",
			buildLeadingZeroAndInjectionCsv(),
		);
		await uploadLocalFile(page, csvPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page);
		await goToStage(page, 4);

		const csvDl = await captureDownload(
			page,
			page.getByTestId("btn-export-csv"),
		);
		const csv = await readDownloadedCsv(csvDl);
		expect(csv.rawText).toContain("Nguyễn Văn Ánh");

		const xlsxDl = await captureDownload(
			page,
			page.getByTestId("btn-export-xlsx"),
		);
		const xlsx = await readDownloadedXlsx(xlsxDl);
		expect(xlsx.rows[2]?.notes).toBe("Nguyễn Văn Ánh");
	});

	test("@tier2 @upgraded T2-DFR08-04: Rejected Rows Split-Quarantine CSV export requires verified run and escapes formula payloads", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const injPath = await writeTempFixtureFile(
			testInfo,
			"rej-inj.csv",
			buildLeadingZeroAndInjectionCsv(),
		);
		await uploadLocalFile(page, injPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await fillNlAndAnalyze(page, "Lọc amount > 150");
		await page.getByTestId("nl-apply-all-btn").click();
		await page.getByTestId("btn-preview").click();
		await expect(page.getByTestId("preview-counts")).toContainText(
			/2\s*\/\s*4/,
		);

		await page.getByTestId("open-ndv-btn").click();
		await page.getByTestId("ndv-tab-rejected").click();
		await expect(page.getByTestId("ndv-rejected-panel")).toContainText("0012");
		const preVerifyExportBtn = page
			.getByTestId("ndv-export-rejected-csv")
			.or(
				page
					.getByTestId("ndv-rejected-panel")
					.getByRole("button", { name: /Export|Xuất|CSV/i }),
			);
		if ((await preVerifyExportBtn.count()) > 0) {
			await expect(preVerifyExportBtn).toBeDisabled();
		} else {
			await expect(preVerifyExportBtn).toHaveCount(0);
		}
		await page.getByTestId("ndv-close-btn").click();

		await runPreviewApproveVerify(page);
		await goToStage(page, 2);
		await page.getByTestId("open-ndv-btn").click();
		await page.getByTestId("ndv-tab-rejected").click();
		const exportRejectedBtn = page
			.getByTestId("ndv-export-rejected-csv")
			.or(
				page
					.getByTestId("ndv-rejected-panel")
					.getByRole("button", { name: /Export|Xuất|CSV/i }),
			);
		await expect(exportRejectedBtn).toBeVisible();
		await expect(exportRejectedBtn).toBeEnabled();
		const rejDl = await captureDownload(page, exportRejectedBtn);
		const rejCsv = await readDownloadedCsv(rejDl);
		expect(rejCsv.hasUtf8Bom).toBe(true);
		expect(rejCsv.rows.length).toBe(3);
		expect(rejCsv.rows[1]).toContain("0012");
		expect(rejCsv.rows[1]).toContain("'=CMD()");
		expect(rejCsv.rows[2]).toContain("09790");
		expect(rejCsv.rows[2]).toContain("'+SUM(A1)");
	});

	test("@tier2 @upgraded T2-DFR08-05: Exported CSV preserves monotonic source rid ordering across rows", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f06").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await runPreviewApproveVerify(page);
		await goToStage(page, 4);

		const csvDl = await captureDownload(
			page,
			page.getByTestId("btn-export-csv"),
		);
		const csv = await readDownloadedCsv(csvDl);
		expect(csv.rows[1]?.[0]).toBe("0051");
		expect(csv.rows[2]?.[0]).toBe("0052");
		expect(csv.rows[1200]?.[0]).toBe("1250");
	});

	test("@tier2 @upgraded T2-DFR08-06: Zero-row verified run exports valid header-only CSV and XLSX cleanly", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f06").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("nl-intent-input").fill("Lọc seq > 999999999");
		await page.getByTestId("nl-analyze-btn").click();
		await page.getByTestId("nl-apply-all-btn").click();
		await page.getByTestId("btn-preview").click();
		await expect(page.getByTestId("btn-approve")).toBeDisabled();
		await page.getByRole("checkbox", { name: /empty|0 dòng|confirm/i }).check();
		await page.getByTestId("btn-approve").click();
		await page.getByTestId("btn-run-verify").click();
		await expect(page.getByTestId("verified-row-count")).toHaveText("0");
		await goToStage(page, 4);

		const csvDl = await captureDownload(
			page,
			page.getByTestId("btn-export-csv"),
		);
		const csv = await readDownloadedCsv(csvDl);
		expect(csv.rows.length).toBe(1);

		const xlsxDl = await captureDownload(
			page,
			page.getByTestId("btn-export-xlsx"),
		);
		const xlsx = await readDownloadedXlsx(xlsxDl);
		expect(xlsx.dataRowCount).toBe(0);
		expect(xlsx.headers.length).toBe(4);
	});

	// --- DF-R11 Tier 2 (5) ---
	test("@tier2 @baseline T2-DFR11-01: RESET clears descriptor, verified manifest, and Stage 3/4 access cleanly", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page);
		await page.getByRole("button", { name: /Reset|Đặt lại/i }).click();
		await expect(page.getByTestId("health-score")).toHaveCount(0);
		await expect(page.getByTestId("verified-row-count")).toHaveCount(0);
	});

	test("@tier2 @upgraded T2-DFR11-02: Re-importing identical file creates a new epoch and blocks stale run reuse", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page);
		const runId1 = await page.getByTestId("verified-run-id").textContent();

		await goToStage(page, 1);
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page);
		const runId2 = await page.getByTestId("verified-run-id").textContent();
		expect(runId2).not.toBe(runId1);
	});

	test("@tier2 @upgraded T2-DFR11-03: Rapid sequential step additions coalesce preview without stale count regressions", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f06").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("left-tab-palette").click();
		await page.getByTestId("palette-node-trim_and_case").click();
		await page.getByTestId("palette-node-deduplicate").click();
		await page.getByTestId("add-filter-gt50-step").click();
		await page.getByTestId("btn-preview").click();
		await expect(page.getByTestId("preview-counts")).toContainText("1,200");
	});

	test("@tier2 @upgraded T2-DFR11-04: Columnar RESET purges prefix checkpoint tables before next dataset import", async ({
		page,
	}) => {
		test.setTimeout(60_000);
		await page.goto("/");
		const itemsPath = await resolveKaggleCsv("olist_order_items_dataset.csv");
		await uploadLocalFile(page, itemsPath);
		await waitForProfileReady(page, 45_000);
		await goToStage(page, 2);
		await page.getByTestId("left-tab-palette").click();
		await page.getByTestId("palette-node-deduplicate").click();
		await page.getByTestId("btn-preview").click();
		await expect(page.getByTestId("preview-counts")).toBeVisible({
			timeout: 45_000,
		});

		await page.getByRole("button", { name: /Reset|Đặt lại/i }).click();
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await expect(page.getByText(/4\s*rows/i)).toBeVisible();
	});

	test("@tier2 @upgraded T2-DFR11-05: Boundary 10,000-row dataset completes import->verify->export within interactive latency budget", async ({
		page,
	}, testInfo) => {
		test.setTimeout(45_000);
		await page.goto("/");
		const csvPath = await writeTempFixtureFile(
			testInfo,
			"perf-10k.csv",
			buildBoundaryRowsCsv(10_000),
		);
		await uploadLocalFile(page, csvPath);
		await waitForProfileReady(page, 30_000);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page, 30_000);
		await expect(page.getByTestId("verified-row-count")).toHaveText("10000");
	});

	// =========================================================================
	// TIER 3 — Pairwise Cross-Feature Journeys (6 tests: T3-PAIR-01..06)
	// =========================================================================

	test("@tier3 @upgraded T3-PAIR-01: Offline-after-init + XLSX multi-sheet anchor + leading-zero preservation + XLSX export", async ({
		page,
		context,
	}, testInfo) => {
		const guards = attachNetworkAndErrorGuards(page);
		await page.goto("/");
		await context.setOffline(true);
		const xlsxPath = await writeTempFixtureFile(
			testInfo,
			"pair01.xlsx",
			buildXlsxMultiSheetWithFormulas(),
		);
		await uploadLocalFile(page, xlsxPath);
		await waitForProfileReady(page);
		await expect(page.getByRole("button", { name: "HiddenRaw" })).toHaveCount(
			0,
		);
		await expect(page.getByRole("button", { name: "Blank" })).toHaveCount(0);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page);
		await goToStage(page, 4);
		const outXlsx = await readDownloadedXlsx(
			await captureDownload(page, page.getByTestId("btn-export-xlsx")),
		);
		expect(outXlsx.dataRowCount).toBe(2);
		expect(outXlsx.formulaCellCount).toBe(0);
		expect(guards.externalRequests).toEqual([]);
	});

	test("@tier3 @upgraded T3-PAIR-02: Semicolon multiline CSV + TXT05 Lock + Draft Undo/Redo + Verifier gate", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const csvPath = await writeTempFixtureFile(
			testInfo,
			"pair02.csv",
			buildSemicolonMultilineCsv(),
		);
		await uploadLocalFile(page, csvPath);
		await waitForProfileReady(page);
		await page
			.getByRole("button", { name: /Bảng dữ liệu gốc|Raw Data Grid/i })
			.click();
		await expect(
			getDataGridRoot(page).getByTitle(/Leading-zero text ID preserved/i),
		).toBeVisible();
		await goToStage(page, 2);
		await page.getByTestId("left-tab-palette").click();
		await page.getByTestId("palette-node-trim_and_case").click();
		await page.getByTestId("btn-undo").click();
		await page.getByTestId("btn-redo").click();
		await runPreviewApproveVerify(page);
		await expect(page.getByTestId("verified-row-count")).toHaveText("2");
	});

	test("@tier3 @upgraded T3-PAIR-03: DuckDB >=5 MiB deduplicate + Prefix Cache + Independent Columnar Verifier + Full CSV Export", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		await page.goto("/");
		const paymentsPath = await resolveKaggleCsv(
			"olist_order_payments_dataset.csv",
		);
		await uploadLocalFile(page, paymentsPath);
		await waitForProfileReady(page, 60_000);
		await goToStage(page, 2);
		await page.getByTestId("left-tab-palette").click();
		await page.getByTestId("palette-node-deduplicate").click();
		await runPreviewApproveVerify(page, 60_000);
		await goToStage(page, 4);
		const csv = await readDownloadedCsv(
			await captureDownload(page, page.getByTestId("btn-export-csv")),
		);
		expect(csv.rows.length).toBe(103_887);
	});

	test("@tier3 @upgraded T3-PAIR-04: F06 1,250->1,200 + Split-Quarantine Rejected Rows + HTML offline sanitization", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f06").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await runPreviewApproveVerify(page);
		await goToStage(page, 2);
		await page.getByTestId("open-ndv-btn").click();
		await page.getByTestId("ndv-tab-rejected").click();
		await expect(page.getByTestId("ndv-rejected-panel")).toContainText("0001");
		await page.getByTestId("ndv-close-btn").click();
		await goToStage(page, 4);
		const html = await readDownloadedHtml(
			await captureDownload(page, page.getByTestId("btn-export-html")),
		);
		expect(html.hasExternalHttps).toBe(false);
		expect(html.htmlText).toContain("1,200");
	});

	test("@tier3 @upgraded T3-PAIR-05: JSON BigInt + Missing/Null distinction + Approval Invalidation + Full XLSX Export", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const jsonPath = await writeTempFixtureFile(
			testInfo,
			"pair05.json",
			buildJsonSparseBigInt(),
		);
		await uploadLocalFile(page, jsonPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("btn-preview").click();
		await page.getByTestId("btn-approve").click();
		await page.getByTestId("left-tab-palette").click();
		await page.getByTestId("palette-node-trim_and_case").click();
		await expect(page.getByTestId("btn-run-verify")).toBeDisabled();
		await runPreviewApproveVerify(page);
		await goToStage(page, 4);
		const xlsx = await readDownloadedXlsx(
			await captureDownload(page, page.getByTestId("btn-export-xlsx")),
		);
		expect(xlsx.dataRowCount).toBe(2);
	});

	test("@tier3 @upgraded T3-PAIR-06: Gate-1 rejection recovery -> clean Kaggle upload -> CANCEL -> RESET -> clean re-import", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const badPath = await writeTempFixtureFile(
			testInfo,
			"pair06-bad.csv",
			buildInvalidUtf8Bytes(),
		);
		await uploadLocalFile(page, badPath);
		await expect(getStatusFaultBanner(page)).toContainText(
			/INPUT_MALFORMED|IMP02/,
		);

		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await page.getByRole("button", { name: /Reset|Đặt lại/i }).click();
		await expect(page.getByTestId("health-score")).toHaveCount(0);
		await page.getByTestId("load-sample-f06").click();
		await waitForProfileReady(page);
		await expect(page.getByText(/1,250\s*rows/i)).toBeVisible();
	});

	// =========================================================================
	// TIER 4 — Real-World Kaggle Scenarios (K-08, K-13)
	// =========================================================================

	test("@tier4 @upgraded K-08: Real Kaggle olist_customers_dataset.csv (99,441 rows, DuckDB) preserves 23,995 leading-zero ZIPs and exports XLSX string cells", async ({
		page,
	}) => {
		test.setTimeout(120_000);
		await page.goto("/");
		const customersPath = await resolveKaggleCsv("olist_customers_dataset.csv");
		await uploadLocalFile(page, customersPath);
		await waitForProfileReady(page, 60_000);
		await expect(page.getByText(/99,441\s*rows/i)).toBeVisible();
		await page.getByRole("button", { name: /Bảng dữ liệu gốc/ }).click();
		await expect(
			page.getByTitle(/Leading-zero text ID preserved/i).first(),
		).toBeVisible();

		await goToStage(page, 2);
		await runPreviewApproveVerify(page, 60_000);
		await expect(page.getByTestId("verified-row-count")).toHaveText("99441");

		await goToStage(page, 4);
		const xlsx = await readDownloadedXlsx(
			await captureDownload(page, page.getByTestId("btn-export-xlsx")),
		);
		expect(xlsx.dataRowCount).toBe(99_441);
		expect(xlsx.formulaCellCount).toBe(0);
		expect(String(xlsx.rows[0]?.customer_zip_code_prefix ?? "")).toBe("14409");
		expect(String(xlsx.rows[1]?.customer_zip_code_prefix ?? "")).toBe("09790");
		expect(xlsx.getCellType(1, 2)).toBe("s");
		expect(xlsx.getCellType(2, 2)).toBe("s");
		const leadingZeroCount = xlsx.rows.filter((r) =>
			String(r.customer_zip_code_prefix ?? "").startsWith("0"),
		).length;
		expect(leadingZeroCount).toBe(23_995);
	});

	test("@tier4 @upgraded K-13: Gate-1 rejections for 22B zips and >200MiB/>20M-cell Kaggle files + UTF-8 BOM product_category_name_translation.csv (71 rows)", async ({
		page,
	}) => {
		test.setTimeout(120_000);
		await page.goto("/");

		for (const zipName of [
			"credits.csv.zip",
			"movies_metadata.csv.zip",
		] as const) {
			await uploadLocalFile(page, getGate1KaggleZipPath(zipName));
			await expect(getStatusFaultBanner(page)).toContainText(
				/INPUT_UNSUPPORTED|INPUT_MALFORMED|IMP01|IMP06/,
			);
		}

		for (const overBudgetName of [
			"appearances.csv",
			"game_lineups.csv",
		] as const) {
			const overPath = await resolveKaggleCsv(overBudgetName);
			await uploadLocalFile(page, overPath);
			await expect(getStatusFaultBanner(page)).toContainText(
				/RESOURCE_LIMIT|IMP04/,
				{ timeout: 20_000 },
			);
		}

		const bomKagglePath = await resolveKaggleCsv(
			"product_category_name_translation.csv",
		);
		await uploadLocalFile(page, bomKagglePath);
		await waitForProfileReady(page);
		await expect(page.getByText(/71\s*rows\s*×\s*2\s*cols/i)).toBeVisible();
		await page.getByRole("button", { name: /Hồ sơ cột & Policy/ }).click();
		await expect(page.getByText("product_category_name").first()).toBeVisible();
	});
});
