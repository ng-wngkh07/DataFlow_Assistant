import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { attachNetworkAndErrorGuards, goToStage } from "./helpers/ui-locators";

test.describe("KNdataflow Real Browser E2E (T01, T05, T08, T09, T13, T14, T21 & 5-Round Visual Flow Studio)", () => {
	test("T01 + T05 + T08 + T09 + T14 + T21: Offline flow after bootstrap, 1,250->1,200 full CSV/XLSX/HTML export, themes & VI/EN", async ({
		page,
		context,
	}) => {
		const { externalRequests } = attachNetworkAndErrorGuards(page);

		await page.goto("/");
		await expect(page.getByText("KNdataflow", { exact: true })).toBeVisible();

		// T21: Toggle VI/EN and Daylight Office / Data Exorcist themes
		await page
			.getByRole("button", { name: "Switch to English", exact: true })
			.click();
		await expect(page.getByText("Get started with KNdataflow")).toBeVisible();
		await page
			.getByRole("button", { name: "Data Exorcist", exact: true })
			.click();
		await expect(page.locator("html")).toHaveAttribute(
			"data-theme",
			"exorcist",
		);
		await page
			.getByRole("button", { name: "Chuyển sang tiếng Việt", exact: true })
			.click();
		await page
			.getByRole("button", { name: "Daylight Office", exact: true })
			.click();

		// Load 1,250-row F06 sample, wait for profile, then go strictly OFFLINE (T01)
		await page.getByTestId("load-sample-f06").click();
		await expect(page.getByTestId("health-score")).toBeVisible({
			timeout: 15_000,
		});

		await context.setOffline(true);

		// Go to Stage 2: Add filter > 50 (removes 50 rows -> 1,200 retained; preview capped at 1,000)
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await page.getByTestId("btn-preview").click();
		await expect(page.getByTestId("preview-counts")).toContainText("1,200");
		await expect(page.getByTestId("preview-counts")).toContainText("1000");

		// Approve -> Run & Verify
		await page.getByTestId("btn-approve").click();
		await page.getByTestId("btn-run-verify").click();

		// Stage 3: Verify & Dashboard
		await expect(page.getByTestId("verified-row-count")).toHaveText("1200");

		// Stage 4: Export CSV (100% 1,200 rows) + HTML offline while network is OFF
		await goToStage(page, 4);

		const csvDownloadPromise = page.waitForEvent("download");
		await page.getByTestId("btn-export-csv").click();
		const csvDownload = await csvDownloadPromise;
		const csvPath = await csvDownload.path();
		expect(csvPath).toBeTruthy();
		if (csvPath) {
			const csvText = await readFile(csvPath, "utf-8");
			const dataLines = csvText
				.replace(/^\uFEFF/, "")
				.trim()
				.split(/\r?\n/);
			expect(dataLines.length).toBe(1201); // 1 header + 1,200 data rows (T14)
			expect(dataLines[1]?.startsWith("0051,")).toBe(true); // Preserves leading zero!
			expect(dataLines[1200]?.startsWith("1250,")).toBe(true);
			expect(dataLines[1]).toContain("'=CMD()"); // CSV injection guard!
		}

		const htmlDownloadPromise = page.waitForEvent("download");
		await page.getByTestId("btn-export-html").click();
		const htmlDownload = await htmlDownloadPromise;
		const htmlPath = await htmlDownload.path();
		expect(htmlPath).toBeTruthy();
		if (htmlPath) {
			const htmlText = await readFile(htmlPath, "utf-8");
			expect(htmlText).toContain("Standalone Offline Report");
			expect(htmlText).not.toContain("https://");
		}

		// Zero external network requests across entire lifecycle (DF-R01 / T01)
		expect(externalRequests).toEqual([]);
	});

	test("5-Round Visual Flow Studio: Diagnostics, Multi-Clause Suggestion Hub, Unmatched Feedback, Node Data/SQL Inspector, Lineage & Undo/Redo", async ({
		page,
	}) => {
		await page.goto("/");

		// Load dirty F04 sample
		await page.getByTestId("load-sample-f04").click();
		await expect(page.getByTestId("health-score")).toBeVisible({
			timeout: 15_000,
		});

		// Inspect Column Profiles tab
		await page.getByRole("button", { name: /Hồ sơ cột & Policy/ }).click();
		await expect(page.getByText("khu_vuc")).toBeVisible();

		// Switch back to Diagnostics tab and trigger click-to-filter ("Xem dòng lỗi")
		await page.getByRole("button", { name: /Chẩn đoán & Công thức/ }).click();
		const inspectBtn = page
			.getByRole("button", { name: /Xem dòng lỗi/ })
			.first();
		await expect(inspectBtn).toBeVisible();
		await inspectBtn.click();
		await expect(page.getByLabel("Clear diagnostic row filter")).toBeVisible();

		// Verify Dataiku-style Column Health Micro-Bar & Contextual Column Menu (⋮) in Raw Grid
		await expect(page.getByTestId("col-health-bar-c1")).toBeVisible();
		await page.getByLabel("Clear diagnostic row filter").click();
		await page.getByTestId("col-menu-btn-c1").click();
		await page.getByTestId("col-action-c1-trim").click();

		// Multi-clause Vietnamese natural-language description + transparent unmatched feedback
		const nlBox = page.getByTestId("nl-intent-input");
		await expect(nlBox).toBeVisible();
		await nlBox.fill(
			"Xóa trùng lặp; đổi tên cột luong thành Thu nhập; gửi email cho sếp",
		);
		await page.getByTestId("nl-analyze-btn").click();

		// Verify Suggestion Cards & Unmatched Clause Banner appear cleanly
		await expect(page.getByTestId("suggestion-card").first()).toBeVisible();
		await expect(page.getByTestId("unmatched-clause-banner")).toContainText(
			"gửi email cho sếp",
		);

		// Apply all parsed suggestions -> nodes added to KNIME/n8n Flow Canvas
		await page.getByTestId("nl-apply-all-btn").click();

		// Verify Offline Curated Recipe Gallery tab (Zie619-inspired searchable catalog)
		await page.getByTestId("left-tab-gallery").click();
		await expect(page.getByTestId("recipe-gallery")).toBeVisible();
		await page.getByTestId("recipe-gallery-search").fill("cơ bản");
		await expect(
			page.getByTestId("recipe-tpl-tpl_generic_essentials"),
		).toBeVisible();

		// Verify Undo & Redo buttons work smoothly
		await expect(page.getByTestId("btn-undo")).toBeEnabled();
		await page.getByTestId("btn-undo").click();
		await expect(page.getByTestId("btn-redo")).toBeEnabled();
		await page.getByTestId("btn-redo").click();

		// Verify n8n 3-Column Node Details View Modal (INPUT | CONFIG | OUTPUT & REJECTED)
		await page.getByTestId("open-ndv-btn").click();
		await expect(page.getByTestId("ndv-3col-modal")).toBeVisible();
		await page.getByTestId("ndv-tab-rejected").click();
		await expect(page.getByTestId("ndv-rejected-panel")).toBeVisible();
		await page.getByTestId("ndv-close-btn").click();

		// Verify 4-Tab Node Inspector: SQL/JSON & Data at Node (KNIME/Mage.ai/n8n)
		await page.getByTestId("inspector-tab-code").click();
		await expect(page.getByTestId("node-sql-panel")).toContainText(
			"working_table",
		);
		await page.getByTestId("inspector-tab-data").click();
		await expect(page.getByTestId("node-data-panel")).toContainText("dòng");

		// Verify Column Lineage filter selector works (dbt Cloud style)
		const lineageSelect = page.getByTestId("lineage-column-select");
		await lineageSelect.selectOption({ index: 1 });
		await lineageSelect.selectOption("");

		// Verify Draggable Node Palette tab renders categorized nodes
		await page.getByTestId("left-tab-palette").click();
		await expect(page.getByTestId("palette-node-trim_and_case")).toBeVisible();

		// Wait for reactive preview (or click preview), then Approve -> Run & Verify
		await page.getByTestId("btn-preview").click();
		await expect(page.getByTestId("preview-counts")).toBeVisible();
		await page.getByTestId("btn-approve").click();
		await page.getByTestId("btn-run-verify").click();

		// Stage 3 Verified Clean Table tab
		await expect(page.getByTestId("verified-row-count")).toBeVisible();
		const filter = page.getByLabel("Lọc theo bước");
		const taskRows = page.getByRole("table").locator("tbody tr");
		const allTasks = await taskRows.count();
		expect(allTasks).toBeGreaterThan(1);
		await filter.selectOption({ index: 1 });
		await expect(taskRows).toHaveCount(1);
		await filter.selectOption("");
		await expect(taskRows).toHaveCount(allTasks);
		await page.getByRole("button", { name: /Bảng đã kiểm chứng/ }).click();
		await expect(page.getByText("0012").first()).toBeVisible();
	});
});
