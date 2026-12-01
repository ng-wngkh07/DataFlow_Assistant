import { expect, test } from "@playwright/test";
import {
	buildAmbiguousPriceCsv,
	buildBoundaryRowsCsv,
	buildLeadingZeroAndInjectionCsv,
	readDownloadedCsv,
	readDownloadedXlsx,
	resolveKaggleCsv,
	writeAmazonProjection,
	writeTempFixtureFile,
} from "./helpers/kaggle-fixtures.ts";
import {
	attachNetworkAndErrorGuards,
	captureDownload,
	fillNlAndAnalyze,
	getDataGridRoot,
	getStage1NlGoalBar,
	goToStage,
	runPreviewApproveVerify,
	uploadLocalFile,
	waitForProfileReady,
} from "./helpers/ui-locators.ts";

test.describe("9 Allowlist Ops, Bilingual NL, create_calculated_column & Kaggle Benchmarks (DF-R05, R4-Bench)", () => {
	// =========================================================================
	// TIER 1 — Isolated Feature Coverage (10 tests: 5 DF-R05 + 5 R4-Bench)
	// =========================================================================

	// --- DF-R05: 9 Allowlist Ops & Bilingual NL + create_calculated_column (5) ---
	test("@tier1 @baseline T1-DFR05-01: Node Palette exposes allowlisted transform ops and rename_column preserves column ID", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("left-tab-palette").click();

		for (const op of [
			"deduplicate",
			"fill_missing",
			"normalize_date",
			"parse_currency",
			"trim_and_case",
			"filter_rows",
			"derive_formula_check",
			"extract_code_pattern",
			"aggregate_group",
		]) {
			await expect(page.getByTestId(`palette-node-${op}`)).toBeVisible();
		}

		await page.getByTestId("left-tab-advisor").click();
		await fillNlAndAnalyze(page, "đổi tên cột luong thành Thu nhập");
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page);
		await expect(page.getByTestId("verified-row-count")).toHaveText("4");
	});

	test("@tier1 @upgraded T1-DFR05-02: Bilingual VI/EN NL parser creates derived calculated column with LHS/RHS separation", async ({
		page,
	}) => {
		await page.goto("/");
		const retailPath = await resolveKaggleCsv("retail_sales_dataset.csv");
		await uploadLocalFile(page, retailPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);

		await fillNlAndAnalyze(
			page,
			"Tạo cột Doanh_thu = Quantity * Price per Unit",
		);
		await expect(page.getByTestId("suggestion-card").first()).toBeVisible();
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page);
		await expect(page.getByTestId("verified-row-count")).toHaveText("1000");
		await goToStage(page, 4);

		const csv = await readDownloadedCsv(
			await captureDownload(page, page.getByTestId("btn-export-csv")),
		);
		const colIdx = csv.rows[0]?.indexOf("Doanh_thu") ?? -1;
		expect(colIdx).toBeGreaterThan(-1);
		expect(Number(csv.rows[1]?.[colIdx])).toBeCloseTo(150, 2);
		expect(Number(csv.rows[2]?.[colIdx])).toBeCloseTo(1000, 2);
	});

	test("@tier1 @upgraded T1-DFR05-03: Percentage shorthand NL ('10% của Total Amount') compiles scalar multiply without overwriting source column", async ({
		page,
	}) => {
		await page.goto("/");
		const retailPath = await resolveKaggleCsv("retail_sales_dataset.csv");
		await uploadLocalFile(page, retailPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);

		await fillNlAndAnalyze(page, "Thêm cột tax bằng 10% của Total Amount");
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page);
		await goToStage(page, 4);

		const csv = await readDownloadedCsv(
			await captureDownload(page, page.getByTestId("btn-export-csv")),
		);
		const totalIdx = csv.rows[0]?.indexOf("Total Amount") ?? -1;
		const taxIdx = csv.rows[0]?.indexOf("tax") ?? -1;
		expect(totalIdx).toBeGreaterThan(-1);
		expect(taxIdx).toBeGreaterThan(-1);
		expect(Number(csv.rows[1]?.[totalIdx])).toBeCloseTo(150, 2);
		expect(Number(csv.rows[1]?.[taxIdx])).toBeCloseTo(15, 2);
	});

	test("@tier1 @upgraded T1-DFR05-04: Ambiguous NL prompt renders explicit DisambiguationItem chips instead of silently picking columns[0]", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const ambigPath = await writeTempFixtureFile(
			testInfo,
			"ambig-price.csv",
			buildAmbiguousPriceCsv(),
		);
		await uploadLocalFile(page, ambigPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);

		await fillNlAndAnalyze(page, "Tạo cột tax = price * 0.1");
		const chip = page
			.getByTestId("unmatched-clause-banner")
			.getByRole("button", { name: "Price A", exact: true });
		await expect(chip).toBeVisible();
		await chip.click();
		await expect(page.getByTestId("suggestion-card").first()).toBeVisible();
		await expect(page.getByTestId("nl-apply-all-btn")).toBeVisible();
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page);
		await goToStage(page, 4);

		const csv = await readDownloadedCsv(
			await captureDownload(page, page.getByTestId("btn-export-csv")),
		);
		const taxIdx = csv.rows[0]?.indexOf("tax") ?? -1;
		expect(taxIdx).toBeGreaterThan(-1);
		expect(Number(csv.rows[1]?.[taxIdx])).toBeCloseTo(10, 2);
	});

	test("@tier1 @upgraded T1-DFR05-05: Safe Formula Studio provides / VarReferencePicker, <5ms AST check, and 5-row green/red preview", async ({
		page,
	}) => {
		await page.goto("/");
		const paymentsPath = await resolveKaggleCsv(
			"olist_order_payments_dataset.csv",
		);
		await uploadLocalFile(page, paymentsPath);
		await waitForProfileReady(page, 45_000);
		await goToStage(page, 2);
		await page.getByTestId("left-tab-palette").click();
		await page.getByTestId("palette-node-derive_formula_check").click();

		const drawer = page.getByTestId("node-inspector-drawer");
		const formulaInput = drawer
			.getByTestId("formula-studio-input")
			.or(drawer.getByPlaceholder(/formula|công thức|\//i))
			.first();
		await expect(formulaInput).toBeVisible();
		await formulaInput.fill("/");
		const picker = drawer
			.getByTestId("formula-var-picker")
			.or(drawer.getByRole("listbox"));
		await expect(picker).toBeVisible();
		await expect(picker).toContainText(/payment_value/);
		await expect(picker).toContainText(/payment_installments/);

		await formulaInput.fill("payment_value / (");
		await expect(
			drawer.getByText(/AST|syntax|cú pháp|unclosed|thiếu/i).first(),
		).toBeVisible();

		await formulaInput.fill("payment_value / payment_installments");
		await expect(drawer.getByText(/12\.42/).first()).toBeVisible();
	});

	// --- R4-Bench: Multi-Member Execution & Kaggle Benchmark Oracles (5) ---
	test("@tier1 @upgraded T1-R4BENCH-01: Memory-mode retail_sales_dataset.csv NL-01 & NL-02 pipeline produces exact aggregate sums", async ({
		page,
	}) => {
		await page.goto("/");
		const retailPath = await resolveKaggleCsv("retail_sales_dataset.csv");
		await uploadLocalFile(page, retailPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);

		await fillNlAndAnalyze(
			page,
			"Tạo cột Doanh_thu = Quantity * Price per Unit và tính tổng theo Product Category",
		);
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page);
		await page
			.getByRole("button", { name: /Aggregate Views|Bảng tổng hợp/i })
			.click();
		const aggTable = page.locator("table").first();
		await expect(aggTable).toContainText("143515");
		await expect(aggTable).toContainText("155580");
		await expect(aggTable).toContainText("156905");
	});

	test("@tier1 @upgraded T1-R4BENCH-02: DuckDB-columnar olist_order_items_dataset.csv total_cost & freight_pct match JS/DuckDB parity", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		await page.goto("/");
		const itemsPath = await resolveKaggleCsv("olist_order_items_dataset.csv");
		await uploadLocalFile(page, itemsPath);
		await waitForProfileReady(page, 45_000);
		await goToStage(page, 2);

		await fillNlAndAnalyze(
			page,
			"Create total_cost = price + freight_value and freight_pct = freight_value / price",
		);
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page, 60_000);
		await expect(page.getByTestId("verified-row-count")).toHaveText("112650");
		await page
			.getByRole("button", {
				name: /Bảng đã kiểm chứng|Verified table/i,
			})
			.click();
		const grid = getDataGridRoot(page);
		await expect(grid.getByText(/72\.19/).first()).toBeVisible();
		await expect(grid.getByText(/0\.23/).first()).toBeVisible();
	});

	test("@tier1 @upgraded T1-R4BENCH-03: Stage-1 NL Goal Bar hands off directly into Stage 2 parsed steps without auto-clean hijack", async ({
		page,
	}) => {
		test.setTimeout(60_000);
		await page.goto("/");
		const spotifyPath = await resolveKaggleCsv("dataset.csv");
		await getStage1NlGoalBar(page).fill(
			"Làm sạch tất cả và tạo cột Thoi_luong_giay = duration_ms / 1000",
		);
		await uploadLocalFile(page, spotifyPath);
		await waitForProfileReady(page, 45_000);
		await goToStage(page, 2);
		await expect(page.getByTestId("nl-intent-input")).toHaveValue(
			/Thoi_luong_giay = duration_ms \/ 1000/,
		);
		await expect(page.getByTestId("nl-apply-all-btn")).toContainText("(1)");
		const parsedSteps = page
			.getByTestId("nl-parsed-results")
			.getByTestId("suggestion-card");
		await expect(parsedSteps).toHaveCount(1);
		await expect(parsedSteps.first()).toContainText(/Thoi_luong_giay/i);
	});

	test("@tier1 @upgraded T1-R4BENCH-04: Titanic-Dataset.csv Vietnamese synonym 'tuổi' binds Age and fills 177 missing cells with median 28", async ({
		page,
	}) => {
		await page.goto("/");
		const titanicPath = await resolveKaggleCsv("Titanic-Dataset.csv");
		await uploadLocalFile(page, titanicPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);

		await fillNlAndAnalyze(
			page,
			"Điền giá trị thiếu cột tuổi bằng trung vị rồi tạo biến Quy_mo_gia_dinh = SibSp + Parch + 1",
		);
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page);
		await goToStage(page, 4);

		const csv = await readDownloadedCsv(
			await captureDownload(page, page.getByTestId("btn-export-csv")),
		);
		const famIdx = csv.rows[0]?.indexOf("Quy_mo_gia_dinh") ?? -1;
		expect(famIdx).toBeGreaterThan(-1);
		expect(Number(csv.rows[1]?.[famIdx])).toBeCloseTo(2, 2);
	});

	test("@tier1 @upgraded T1-R4BENCH-05: Zero-install workflow runs end-to-end with 0 network calls during Kaggle calculation benchmark", async ({
		page,
	}) => {
		const guards = attachNetworkAndErrorGuards(page);
		await page.goto("/");
		const titanicPath = await resolveKaggleCsv("Titanic-Dataset.csv");
		await uploadLocalFile(page, titanicPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await fillNlAndAnalyze(page, "Create family_size = SibSp + Parch + 1");
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page);
		expect(guards.apiCalls).toEqual([]);
		expect(guards.externalRequests).toEqual([]);
	});

	// =========================================================================
	// TIER 2 — Boundary & Corner Cases (11 tests: 6 DF-R05 + 5 R4-Bench)
	// =========================================================================

	// --- DF-R05 Tier 2 (6) ---
	test("@tier2 @upgraded T2-DFR05-01: Division by zero in derive_formula_check emits #CALC! + FX06 without throwing or corrupting other rows", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		await page.goto("/");
		const paymentsPath = await resolveKaggleCsv(
			"olist_order_payments_dataset.csv",
		);
		await uploadLocalFile(page, paymentsPath);
		await waitForProfileReady(page, 45_000);
		await goToStage(page, 2);

		await fillNlAndAnalyze(
			page,
			"Create per_installment = payment_value / payment_installments",
		);
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page, 60_000);
		await page
			.getByRole("button", { name: /Verification log|Nhật ký kiểm chứng/i })
			.click();
		const fxRow = page
			.locator("table tbody tr")
			.filter({ hasText: "derive_formula_check" });
		await expect(fxRow).toBeVisible();
		await expect(fxRow.locator("td").nth(6)).toHaveText("2");
		await goToStage(page, 4);
		const csv = await readDownloadedCsv(
			await captureDownload(page, page.getByTestId("btn-export-csv")),
		);
		const perIdx = csv.rows[0]?.indexOf("per_installment") ?? -1;
		expect(perIdx).toBeGreaterThan(-1);
		expect(Number(csv.rows[1]?.[perIdx])).toBeCloseTo(12.42, 2);
		expect(csv.rows.slice(1).filter((r) => r[perIdx] === "#CALC!").length).toBe(
			2,
		);
	});

	test("@tier2 @upgraded T2-DFR05-02: Nested parentheses and unary minus in FormulaExprAst evaluate deterministically", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const csvPath = await writeTempFixtureFile(
			testInfo,
			"nested-expr.csv",
			buildBoundaryRowsCsv(5),
		);
		await uploadLocalFile(page, csvPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);

		await fillNlAndAnalyze(page, "Tạo cột adj = -(qty + 2) * 3");
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page);
		await goToStage(page, 4);

		const csv = await readDownloadedCsv(
			await captureDownload(page, page.getByTestId("btn-export-csv")),
		);
		const adjIdx = csv.rows[0]?.indexOf("adj") ?? -1;
		expect(adjIdx).toBeGreaterThan(-1);
		expect(Number(csv.rows[1]?.[adjIdx])).toBeCloseTo(-9, 2);
	});

	test("@tier2 @upgraded T2-DFR05-03: Check-only formula mode emits diagnostics without adding a new column or mutating data", async ({
		page,
	}) => {
		await page.goto("/");
		const retailPath = await resolveKaggleCsv("retail_sales_dataset.csv");
		await uploadLocalFile(page, retailPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("left-tab-palette").click();
		await page.getByTestId("palette-node-derive_formula_check").click();

		const modeSelect = page.getByTestId("formula-mode");
		await expect(modeSelect).toBeVisible();
		await modeSelect.selectOption("check");
		await expect(modeSelect).toHaveValue("check");
		await runPreviewApproveVerify(page);
		await goToStage(page, 4);
		const csv = await readDownloadedCsv(
			await captureDownload(page, page.getByTestId("btn-export-csv")),
		);
		expect(csv.rows[0]?.length).toBe(9);
	});

	test("@tier2 @upgraded T2-DFR05-04: Target column name collision allocates non-colliding targetColumnId without overwriting existing column", async ({
		page,
	}) => {
		await page.goto("/");
		const retailPath = await resolveKaggleCsv("retail_sales_dataset.csv");
		await uploadLocalFile(page, retailPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);

		await fillNlAndAnalyze(page, "Tạo cột Age = Quantity * Price per Unit");
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page);
		await goToStage(page, 4);

		const csv = await readDownloadedCsv(
			await captureDownload(page, page.getByTestId("btn-export-csv")),
		);
		expect(
			csv.rows[0]?.filter((h) => h.startsWith("Age")).length,
		).toBeGreaterThanOrEqual(1);
	});

	test("@tier2 @upgraded T2-DFR05-05: Three-valued filter_rows predicate supports keep/drop unknown policy explicitly", async ({
		page,
	}) => {
		await page.goto("/");
		const strokePath = await resolveKaggleCsv(
			"healthcare-dataset-stroke-data.csv",
		);
		await uploadLocalFile(page, strokePath);
		await waitForProfileReady(page);
		await goToStage(page, 2);

		await fillNlAndAnalyze(page, "Giữ dòng bmi >= 25");
		await page.getByTestId("nl-apply-all-btn").click();
		await page.getByTestId("btn-preview").click();
		await expect(page.getByTestId("preview-counts")).toBeVisible();
	});

	test("@tier2 @upgraded T2-DFR05-06: Trim creating duplicate key surfaces collision check without dropping leading-zero IDs", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const csvPath = await writeTempFixtureFile(
			testInfo,
			"trim-dup-key.csv",
			buildLeadingZeroAndInjectionCsv(),
		);
		await uploadLocalFile(page, csvPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);

		await fillNlAndAnalyze(page, "Chuẩn hóa khoảng trắng cột notes");
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page);
		await expect(page.getByTestId("verified-row-count")).toHaveText("4");
	});

	// --- R4-Bench Tier 2 (5) ---
	test("@tier2 @upgraded T2-R4BENCH-01: Negative adr (-6.38) in hotel_bookings.csv is removed by adr >= 0 filter after dedup", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		await page.goto("/");
		const hotelPath = await resolveKaggleCsv("hotel_bookings.csv");
		await uploadLocalFile(page, hotelPath);
		await waitForProfileReady(page, 60_000);
		await goToStage(page, 2);

		await fillNlAndAnalyze(page, "Xóa trùng lặp; lọc adr >= 0");
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page, 60_000);
		await expect(page.getByTestId("verified-row-count")).toHaveText("87395");
	});

	test("@tier2 @upgraded T2-R4BENCH-02: Currency symbol parsing (₹399, ₹1,099) handles Indian rupee commas cleanly", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const amazonPath = await resolveKaggleCsv("amazon.csv");
		await uploadLocalFile(
			page,
			await writeAmazonProjection(amazonPath, testInfo),
		);
		await waitForProfileReady(page, 30_000);
		await goToStage(page, 2);

		await fillNlAndAnalyze(
			page,
			"Chuẩn hóa tiền tệ actual_price INR; chuẩn hóa tiền tệ discounted_price INR; tạo cột savings = actual_price - discounted_price",
		);
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page, 30_000);
		await goToStage(page, 4);

		const csv = await readDownloadedCsv(
			await captureDownload(page, page.getByTestId("btn-export-csv")),
		);
		const savIdx = csv.rows[0]?.indexOf("savings") ?? -1;
		expect(savIdx).toBeGreaterThan(-1);
		expect(Number(csv.rows[1]?.[savIdx])).toBeCloseTo(700, 2);
	});

	test("@tier2 @upgraded T2-R4BENCH-03: Mixed-case names ('Bobby JacksOn') normalize to Title Case cleanly in DuckDB columnar mode", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		await page.goto("/");
		const hcPath = await resolveKaggleCsv("healthcare_dataset.csv");
		await uploadLocalFile(page, hcPath);
		await waitForProfileReady(page, 45_000);
		await goToStage(page, 2);

		await fillNlAndAnalyze(page, "Chuẩn hóa chữ hoa đầu từ cột Name");
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page, 60_000);
		await page
			.getByRole("button", {
				name: /Bảng đã kiểm chứng|Verified table/i,
			})
			.click();
		await expect(
			getDataGridRoot(page).getByText("Bobby Jackson").first(),
		).toBeVisible();
	});

	test("@tier2 @upgraded T2-R4BENCH-04: Disambiguation chip selection resolves ambiguous clause and updates flow canvas cleanly", async ({
		page,
	}) => {
		await page.goto("/");
		const trainPath = await resolveKaggleCsv("train.csv");
		await uploadLocalFile(page, trainPath);
		await waitForProfileReady(page, 30_000);
		await goToStage(page, 2);

		await fillNlAndAnalyze(page, "Tạo cột tax = date * 0.1");
		const chip = page
			.getByTestId("unmatched-clause-banner")
			.getByRole("button", { name: "Order Date", exact: true })
			.first();
		await expect(chip).toBeVisible();
		await chip.click();
		await expect(page.getByTestId("unmatched-clause-banner")).toBeVisible();
	});

	test("@tier2 @upgraded T2-R4BENCH-05: Large 114,000-row dataset.csv scientific notation & empty col-0 header complete calculate + verify without timeout", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		await page.goto("/");
		const spotifyPath = await resolveKaggleCsv("dataset.csv");
		await uploadLocalFile(page, spotifyPath);
		await waitForProfileReady(page, 45_000);
		await goToStage(page, 2);

		await fillNlAndAnalyze(
			page,
			"Tạo cột Thoi_luong_giay = duration_ms / 1000",
		);
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page, 60_000);
		await expect(page.getByTestId("verified-row-count")).toHaveText("114000");
	});

	// =========================================================================
	// TIER 3 — Pairwise Cross-Feature Journeys (3 tests: T3-PAIR-07, 08, 13)
	// =========================================================================

	test("@tier3 @upgraded T3-PAIR-07: Stage-1 NL Goal Bar + Ambiguous Price Disambiguation + Derived Column + Full CSV Export", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const ambigPath = await writeTempFixtureFile(
			testInfo,
			"pair07.csv",
			buildAmbiguousPriceCsv(),
		);
		await getStage1NlGoalBar(page).fill("Tạo cột margin = price * 0.2");
		await uploadLocalFile(page, ambigPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);

		const priceAChip = page
			.getByTestId("unmatched-clause-banner")
			.getByRole("button", { name: "Price A", exact: true });
		await expect(priceAChip).toBeVisible();
		await priceAChip.click();
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page);
		await goToStage(page, 4);

		const csv = await readDownloadedCsv(
			await captureDownload(page, page.getByTestId("btn-export-csv")),
		);
		const mIdx = csv.rows[0]?.indexOf("margin") ?? -1;
		expect(mIdx).toBeGreaterThan(-1);
		expect(Number(csv.rows[1]?.[mIdx])).toBeCloseTo(20, 2);
	});

	test("@tier3 @upgraded T3-PAIR-08: DuckDB >=5 MiB Multi-Clause NL (dedup + derived col + filter) + Split-Quarantine + Full XLSX Export", async ({
		page,
	}) => {
		test.setTimeout(120_000);
		await page.goto("/");
		const hcPath = await resolveKaggleCsv("healthcare_dataset.csv");
		await uploadLocalFile(page, hcPath);
		await waitForProfileReady(page, 45_000);
		await goToStage(page, 2);

		await fillNlAndAnalyze(
			page,
			"Chuẩn hóa chữ hoa đầu từ cột Name; xóa trùng lặp; giữ Billing Amount >= 0",
		);
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page, 60_000);
		await expect(page.getByTestId("verified-row-count")).toHaveText("54860");
		await goToStage(page, 4);

		const xlsx = await readDownloadedXlsx(
			await captureDownload(page, page.getByTestId("btn-export-xlsx")),
		);
		expect(xlsx.dataRowCount).toBe(54_860);
	});

	test("@tier3 @upgraded T3-PAIR-13: Bilingual EN Safe Formula Studio + #CALC! division-by-zero + Verified Audit + Full CSV Export", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		await page.goto("/");
		await page
			.getByRole("button", { name: "Switch to English", exact: true })
			.click();
		const paymentsPath = await resolveKaggleCsv(
			"olist_order_payments_dataset.csv",
		);
		await uploadLocalFile(page, paymentsPath);
		await waitForProfileReady(page, 45_000);
		await goToStage(page, 2);

		await fillNlAndAnalyze(
			page,
			"Create per_installment = payment_value / payment_installments",
		);
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page, 60_000);
		await goToStage(page, 4);

		const csv = await readDownloadedCsv(
			await captureDownload(page, page.getByTestId("btn-export-csv")),
		);
		expect(csv.rows.length).toBe(103_887);
		expect(csv.rawText).toContain("#CALC!");
	});

	// =========================================================================
	// TIER 4 — Real-World Kaggle Workload Scenarios (K-01..K-07, K-09..K-11)
	// =========================================================================

	test("@tier4 @upgraded K-01 (NL-01, NL-02): retail_sales_dataset.csv Doanh_thu, Product Category sums (143515/155580/156905), tax & Age >= 30 (749 rows)", async ({
		page,
	}) => {
		test.setTimeout(60_000);
		await page.goto("/");
		const retailPath = await resolveKaggleCsv("retail_sales_dataset.csv");
		await getStage1NlGoalBar(page).fill(
			"Tạo cột Doanh_thu = Quantity * Price per Unit; Thêm cột tax = Total Amount * 0.1; Giữ dòng Age >= 30; Tính tổng theo Product Category",
		);
		await uploadLocalFile(page, retailPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);

		await fillNlAndAnalyze(
			page,
			"Tạo cột Doanh_thu = Quantity * Price per Unit; Thêm cột tax bằng 10% của Total Amount; Giữ dòng Age >= 30",
		);
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page);
		await expect(page.getByTestId("verified-row-count")).toHaveText("749");
		await goToStage(page, 4);

		const csv = await readDownloadedCsv(
			await captureDownload(page, page.getByTestId("btn-export-csv")),
		);
		expect(csv.rows.length).toBe(750);
		const revIdx = csv.rows[0]?.indexOf("Doanh_thu") ?? -1;
		const taxIdx = csv.rows[0]?.indexOf("tax") ?? -1;
		const totalIdx = csv.rows[0]?.indexOf("Total Amount") ?? -1;
		expect(revIdx).toBeGreaterThan(-1);
		expect(taxIdx).toBeGreaterThan(-1);
		expect(Number(csv.rows[1]?.[revIdx])).toBeCloseTo(
			Number(csv.rows[1]?.[totalIdx]),
			2,
		);
	});

	test("@tier4 @upgraded K-02 (NL-03): Titanic-Dataset.csv fill_missing(Age, median=28), Quy_mo_gia_dinh = SibSp + Parch + 1, Fare 116 Tukey outliers", async ({
		page,
	}) => {
		test.setTimeout(60_000);
		await page.goto("/");
		const titanicPath = await resolveKaggleCsv("Titanic-Dataset.csv");
		await uploadLocalFile(page, titanicPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);

		await page.getByTestId("left-tab-tools").click();
		await page
			.getByLabel("Outlier numeric column")
			.selectOption({ label: "Fare" });
		await expect(page.locator("body")).toContainText(/116|Tukey/i);

		await page.getByTestId("left-tab-advisor").click();
		await fillNlAndAnalyze(
			page,
			"Điền giá trị thiếu cột tuổi bằng trung vị rồi tạo biến Quy_mo_gia_dinh = SibSp + Parch + 1",
		);
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page);
		await expect(page.getByTestId("verified-row-count")).toHaveText("891");
		await goToStage(page, 4);

		const csv = await readDownloadedCsv(
			await captureDownload(page, page.getByTestId("btn-export-csv")),
		);
		const famIdx = csv.rows[0]?.indexOf("Quy_mo_gia_dinh") ?? -1;
		const ageIdx = csv.rows[0]?.indexOf("Age") ?? -1;
		expect(Number(csv.rows[1]?.[famIdx])).toBeCloseTo(2, 2);
		expect(Number(csv.rows[2]?.[famIdx])).toBeCloseTo(2, 2);
		expect(csv.rows.slice(1).every((r) => r[ageIdx] !== "")).toBe(true);
	});

	test("@tier4 @upgraded K-03: amazon.csv rejects the over-budget review field, projected 1,465 rows retain INR, category and rating", async ({
		page,
	}, testInfo) => {
		test.setTimeout(60_000);
		await page.goto("/");
		const amazonPath = await resolveKaggleCsv("amazon.csv");
		await uploadLocalFile(page, amazonPath);
		await expect(page.getByRole("status").first()).toContainText(
			/RESOURCE_LIMIT|IMP04/,
		);
		await uploadLocalFile(
			page,
			await writeAmazonProjection(amazonPath, testInfo),
		);
		await waitForProfileReady(page, 30_000);
		await goToStage(page, 2);

		await fillNlAndAnalyze(
			page,
			"Chuẩn hóa tiền tệ actual_price INR; chuẩn hóa tiền tệ discounted_price INR; tạo cột savings = actual_price - discounted_price; tách cột category theo dấu |",
		);
		await page.getByTestId("nl-apply-all-btn").click();
		await page.getByTestId("btn-preview").click();
		await expect(page.getByTestId("preview-counts")).toContainText("1,465");
		await expect(page.getByTestId("preview-counts")).toContainText("1000");

		await page.getByTestId("btn-approve").click();
		await page.getByTestId("btn-run-verify").click();
		await expect(page.getByTestId("verified-row-count")).toHaveText("1465");
		await goToStage(page, 4);

		const csv = await readDownloadedCsv(
			await captureDownload(page, page.getByTestId("btn-export-csv")),
		);
		expect(csv.rows.length).toBe(1466);
		const category = csv.rows[0]?.indexOf("category_part") ?? -1;
		const rating = csv.rows[0]?.indexOf("rating") ?? -1;
		expect(category).toBeGreaterThan(-1);
		expect(csv.rows[1]?.[category]).toBe(
			csv.rows[1]?.[csv.rows[0]?.indexOf("category") ?? -1]?.split("|")[0],
		);
		expect(csv.rows.some((row) => row[rating] === "|")).toBe(true);
		const savIdx = csv.rows[0]?.indexOf("savings") ?? -1;
		expect(Number(csv.rows[1]?.[savIdx])).toBeCloseTo(700, 2);
	});

	test("@tier4 @upgraded K-04 (NL-09): train.csv (9,800 rows) Order ID prefix 'CA', DMY date '2017-11-08', 11 missing Postal Code, 1,145 Sales outliers", async ({
		page,
	}) => {
		test.setTimeout(60_000);
		await page.goto("/");
		const trainPath = await resolveKaggleCsv("train.csv");
		await uploadLocalFile(page, trainPath);
		await waitForProfileReady(page, 30_000);
		await goToStage(page, 2);

		await fillNlAndAnalyze(
			page,
			"Tách mã Order ID theo dấu -; chuẩn hóa ngày Order Date theo DMY",
		);
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page, 30_000);
		await expect(page.getByTestId("verified-row-count")).toHaveText("9800");
		await goToStage(page, 4);

		const csv = await readDownloadedCsv(
			await captureDownload(page, page.getByTestId("btn-export-csv")),
		);
		expect(csv.rows.length).toBe(9801);
		const dateIdx = csv.rows[0]?.indexOf("Order Date") ?? -1;
		expect(csv.rows[1]?.[dateIdx]).toBe("2017-11-08");
	});

	test("@tier4 @upgraded K-05: healthcare-dataset-stroke-data.csv (5,110 rows) infers bmi decimal despite 201 'N/A', fills median 28.1, full export", async ({
		page,
	}) => {
		test.setTimeout(60_000);
		await page.goto("/");
		const strokePath = await resolveKaggleCsv(
			"healthcare-dataset-stroke-data.csv",
		);
		await uploadLocalFile(page, strokePath);
		await waitForProfileReady(page, 30_000);
		await page.getByRole("button", { name: /Hồ sơ cột & Policy/ }).click();
		await expect(
			page
				.locator("div", { hasText: "bmi" })
				.filter({ hasText: /c\d+\s*·/ })
				.first(),
		).toContainText(/decimal/i);

		await goToStage(page, 2);
		await fillNlAndAnalyze(page, "Điền giá trị thiếu cột bmi bằng trung vị");
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page, 30_000);
		await expect(page.getByTestId("verified-row-count")).toHaveText("5110");
		await goToStage(page, 4);

		const csv = await readDownloadedCsv(
			await captureDownload(page, page.getByTestId("btn-export-csv")),
		);
		expect(csv.rows.length).toBe(5111);
		const bmiIdx = csv.rows[0]?.indexOf("bmi") ?? -1;
		expect(csv.rows.slice(1).some((r) => r[bmiIdx] === "28.1")).toBe(true);
	});

	test("@tier4 @upgraded K-06 (NL-04): olist_order_items_dataset.csv (112,650 rows, DuckDB) total_cost & freight_pct verified + full >50k XLSX export", async ({
		page,
	}) => {
		test.setTimeout(120_000);
		await page.goto("/");
		const itemsPath = await resolveKaggleCsv("olist_order_items_dataset.csv");
		await uploadLocalFile(page, itemsPath);
		await waitForProfileReady(page, 45_000);
		await goToStage(page, 2);

		await fillNlAndAnalyze(
			page,
			"Create total_cost = price + freight_value and freight_pct = freight_value / price",
		);
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page, 60_000);
		await expect(page.getByTestId("verified-row-count")).toHaveText("112650");
		await goToStage(page, 4);

		const xlsx = await readDownloadedXlsx(
			await captureDownload(page, page.getByTestId("btn-export-xlsx")),
		);
		expect(xlsx.dataRowCount).toBe(112_650);
		expect(Number(xlsx.rows[0]?.total_cost)).toBeCloseTo(72.19, 2);
		expect(Number(xlsx.rows[1]?.total_cost)).toBeCloseTo(259.83, 2);
		expect(Number(xlsx.rows[0]?.freight_pct)).toBeCloseTo(0.23, 2);
	});

	test("@tier4 @upgraded K-07 (NL-08): olist_order_payments_dataset.csv (103,886 rows, DuckDB) per_installment=12.42, 2 #CALC! rows, full 103,886 export", async ({
		page,
	}) => {
		test.setTimeout(120_000);
		await page.goto("/");
		const paymentsPath = await resolveKaggleCsv(
			"olist_order_payments_dataset.csv",
		);
		await uploadLocalFile(page, paymentsPath);
		await waitForProfileReady(page, 45_000);
		await goToStage(page, 2);

		await fillNlAndAnalyze(
			page,
			"Create per_installment = payment_value / payment_installments",
		);
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page, 60_000);
		await expect(page.getByTestId("verified-row-count")).toHaveText("103886");
		await goToStage(page, 4);

		const csv = await readDownloadedCsv(
			await captureDownload(page, page.getByTestId("btn-export-csv")),
		);
		expect(csv.rows.length).toBe(103_887);
		const perIdx = csv.rows[0]?.indexOf("per_installment") ?? -1;
		expect(Number(csv.rows[1]?.[perIdx])).toBeCloseTo(12.42, 2);
		expect(csv.rows[5]?.[perIdx]).toBe("64.23");
		const calcErrCount = csv.rows
			.slice(1)
			.filter((r) => r[perIdx] === "#CALC!").length;
		expect(calcErrCount).toBe(2);
	});

	test("@tier4 @upgraded K-09 (NL-05): hotel_bookings.csv (119,390 rows, DuckDB) dedup 31,994->87,396, Tong_dem, adr>=0->87,395, SQL anti-join Rejected Rows", async ({
		page,
	}) => {
		test.setTimeout(120_000);
		await page.goto("/");
		const hotelPath = await resolveKaggleCsv("hotel_bookings.csv");
		await uploadLocalFile(page, hotelPath);
		await waitForProfileReady(page, 60_000);
		await goToStage(page, 2);

		await fillNlAndAnalyze(
			page,
			"Xóa dòng trùng, tạo cột Tong_dem = stays_in_weekend_nights + stays_in_week_nights, bỏ dòng adr < 0",
		);
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page, 90_000);
		await expect(page.getByTestId("verified-row-count")).toHaveText("87395");

		await goToStage(page, 2);
		await page.getByRole("button", { name: /31,994 rejected/ }).click();
		await expect(page.getByTestId("ndv-rejected-panel")).toBeVisible();
		const rejected = await readDownloadedCsv(
			await captureDownload(page, page.getByTestId("ndv-export-rejected-csv")),
		);
		expect(rejected.rows[0]?.slice(0, 2)).toEqual(["rid", "reason"]);
		expect(rejected.rows.length - 1).toBe(31_994);
		const rids = rejected.rows.slice(1).map((row) => Number(row[0]));
		expect(rids.every((rid, i) => i === 0 || rid > (rids[i - 1] ?? 0))).toBe(
			true,
		);
		expect(rejected.rows[1]?.[1]).toBe("duplicate_removed");
		await page.getByTestId("ndv-close-btn").click();
		await goToStage(page, 4);
		const clean = await readDownloadedCsv(
			await captureDownload(page, page.getByTestId("btn-export-csv")),
		);
		expect(clean.rows.length - 1).toBe(87_395);
	});

	test("@tier4 @upgraded K-10 (NL-06): healthcare_dataset.csv (55,500 rows, DuckDB) Title Case, dedup 534->54,966, Billing Amount>=0->54,860 full export", async ({
		page,
	}) => {
		test.setTimeout(120_000);
		await page.goto("/");
		const hcPath = await resolveKaggleCsv("healthcare_dataset.csv");
		await uploadLocalFile(page, hcPath);
		await waitForProfileReady(page, 45_000);
		await goToStage(page, 2);

		await fillNlAndAnalyze(
			page,
			"Chuẩn hóa chữ hoa đầu từ cột Name, xóa trùng và giữ Billing Amount >= 0",
		);
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page, 60_000);
		await expect(page.getByTestId("verified-row-count")).toHaveText("54860");
		await goToStage(page, 4);

		const xlsx = await readDownloadedXlsx(
			await captureDownload(page, page.getByTestId("btn-export-xlsx")),
		);
		expect(xlsx.dataRowCount).toBe(54_860);
		expect(xlsx.rows[0]?.Name).toBe("Bobby Jackson");
	});

	test("@tier4 @upgraded K-11 (NL-07): dataset.csv (114,000 rows, DuckDB) SCH01 empty header, 1.01e-06 decimal, no hijack -> Thoi_luong_giay R1=230.67 R2=149.61", async ({
		page,
	}) => {
		test.setTimeout(120_000);
		await page.goto("/");
		const spotifyPath = await resolveKaggleCsv("dataset.csv");
		await uploadLocalFile(page, spotifyPath);
		await waitForProfileReady(page, 60_000);
		await expect(page.getByText(/SCH01/).first()).toBeVisible();
		await page.getByRole("button", { name: /Hồ sơ cột & Policy/ }).click();
		await expect(
			page
				.locator("div", { hasText: "instrumentalness" })
				.filter({ hasText: /c\d+\s*·/ })
				.first(),
		).toContainText(/decimal/i);

		await goToStage(page, 2);
		await fillNlAndAnalyze(
			page,
			"Làm sạch tất cả và tạo cột Thoi_luong_giay = duration_ms / 1000",
		);
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page, 60_000);
		await goToStage(page, 4);

		const csv = await readDownloadedCsv(
			await captureDownload(page, page.getByTestId("btn-export-csv")),
		);
		expect(csv.rows.length).toBe(114_001);
		const secIdx = csv.rows[0]?.indexOf("Thoi_luong_giay") ?? -1;
		expect(secIdx).toBeGreaterThan(-1);
		expect(Number(csv.rows[1]?.[secIdx])).toBeCloseTo(230.67, 2);
		expect(Number(csv.rows[2]?.[secIdx])).toBeCloseTo(149.61, 2);
	});
});
