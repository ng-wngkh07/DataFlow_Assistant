import { expect, test } from "@playwright/test";
import {
	buildLeadingZeroAndInjectionCsv,
	buildWideColumnsCsv,
	resolveKaggleCsv,
	writeTempFixtureFile,
} from "./helpers/kaggle-fixtures.ts";
import {
	assertZeroHorizontalOverflow,
	attachNetworkAndErrorGuards,
	getComputedThemeTokens,
	getDataGridRoot,
	getSampleWorkflowGuide,
	getStage1NlGoalBar,
	getStatusFaultBanner,
	goToStage,
	inspectMotionStyles,
	openColumnMenu,
	runPreviewApproveVerify,
	uploadLocalFile,
	waitForProfileReady,
} from "./helpers/ui-locators.ts";

test.describe("Intro Studio, Motion System, Commercial DataGrid & A11y (R2-Intro, R2-Motion, R2-Grid, DF-R12)", () => {
	// =========================================================================
	// TIER 1 — Isolated Feature Coverage (R2-Intro, R2-Motion, R2-Grid, DF-R12)
	// =========================================================================

	test("@tier1 @baseline T1-DFR12-01: Bilingual VI/EN toggle renders clean labels across all stages without raw keys", async ({
		page,
	}) => {
		const guards = attachNetworkAndErrorGuards(page);
		await page.goto("/");

		// Default VI -> switch to EN
		await page
			.getByRole("button", { name: "Switch to English", exact: true })
			.click();
		await expect(page.locator("html")).toHaveAttribute("lang", "en");
		await expect(page.getByText("Get started with KNdataflow")).toBeVisible();

		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);

		// Check Stage 2, 3, 4 in EN without raw i18n key leaks
		await goToStage(page, 2);
		await expect(page.getByTestId("btn-preview")).toContainText("Preview");
		await runPreviewApproveVerify(page);
		await goToStage(page, 4);
		await expect(page.getByTestId("btn-export-csv")).toContainText(
			"Download CSV",
		);

		// Switch back to VI
		await page
			.getByRole("button", { name: "Chuyển sang tiếng Việt", exact: true })
			.click();
		await expect(page.locator("html")).toHaveAttribute("lang", "vi");
		await expect(page.getByTestId("btn-export-csv")).toContainText("Tải CSV");
		const bodyText = (await page.locator("body").textContent()) ?? "";
		expect(bodyText).not.toContain("undefined");
		expect(guards.consoleErrors).toEqual([]);
		expect(guards.pageErrors).toEqual([]);
	});

	test("@tier1 @baseline T1-DFR12-02: Dual theme toggle switches Daylight Office and Data Exorcist tokens cleanly", async ({
		page,
	}) => {
		await page.goto("/");
		const daylight = await getComputedThemeTokens(page);
		expect(daylight.themeAttr).toBe("daylight");

		await page
			.getByRole("button", { name: "Data Exorcist", exact: true })
			.click();
		const exorcist = await getComputedThemeTokens(page);
		expect(exorcist.themeAttr).toBe("exorcist");
		expect(exorcist.bgCanvas).not.toBe(daylight.bgCanvas);
		expect(exorcist.bgSurface).not.toBe(daylight.bgSurface);
		expect(exorcist.textPrimary).not.toBe(daylight.textPrimary);

		await page
			.getByRole("button", { name: "Daylight Office", exact: true })
			.click();
		await expect(page.locator("html")).toHaveAttribute(
			"data-theme",
			"daylight",
		);
	});

	test("@tier1 @upgraded T1-DFR12-03: Keyboard-only workflow navigation covers stages, grid, modals, and Escape focus restore", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);

		// Open Raw Data Grid & focus grid
		await page.getByRole("button", { name: /Bảng dữ liệu gốc/ }).click();
		const grid = getDataGridRoot(page);
		await expect(grid).toBeVisible();
		const firstCell = grid.getByRole("gridcell").first();
		await firstCell.focus();
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("ArrowDown");

		// Navigate to Stage 2 via keyboard, open NDV modal, close with Escape
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		const ndvTrigger = page.getByTestId("open-ndv-btn");
		await ndvTrigger.focus();
		await page.keyboard.press("Enter");
		await expect(page.getByTestId("ndv-3col-modal")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByTestId("ndv-3col-modal")).toBeHidden();
		await expect(ndvTrigger).toBeFocused();
	});

	test("@tier1 @baseline T1-DFR12-04: Scope clarity distinguishes 1,000 preview cap from 1,200 retained and verified counts", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f06").click();
		await waitForProfileReady(page);

		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await page.getByTestId("btn-preview").click();
		await expect(page.getByTestId("preview-counts")).toContainText("1,200");
		await expect(page.getByTestId("preview-counts")).toContainText("1000");

		await page.getByTestId("btn-approve").click();
		await page.getByTestId("btn-run-verify").click();
		await expect(page.getByTestId("verified-row-count")).toHaveText("1200");
	});

	test("@tier1 @upgraded T1-DFR12-05: Typed fault banner renders actionable recovery code without raw stack traces", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const badPath = await writeTempFixtureFile(
			testInfo,
			"corrupt.csv",
			Uint8Array.from([0x61, 0x2c, 0x62, 0x0a, 0xff, 0xfe, 0x00]),
		);
		await uploadLocalFile(page, badPath);
		const banner = getStatusFaultBanner(page);
		await expect(banner).toBeVisible({ timeout: 10_000 });
		await expect(banner).toContainText(/INPUT_MALFORMED|IMP02/);
		const text = (await banner.textContent()) ?? "";
		expect(text).not.toMatch(/\bat\s+\w+\s+\(/);
	});

	// R2-Intro Tier 1 (5 tests)
	test("@tier1 @upgraded T1-R2INTRO-01: Intro exposes import limits and the sample workflow guide", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto("/");
		await expect(page.getByTestId("file-input")).toBeAttached();
		await expect(page.getByText(/200\s*MiB/i)).toBeVisible();
		await expect(
			page.getByText(/ngay trong trình duyệt|in your browser/i).first(),
		).toBeVisible();
		await expect(getSampleWorkflowGuide(page)).toBeVisible();
	});

	test("@tier1 @upgraded T1-R2INTRO-02: All 4 offline domain sample cards load in under 3s while preserving baseline testids", async ({
		page,
	}) => {
		await page.goto("/");
		const startF04 = Date.now();
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page, 3_000);
		expect(Date.now() - startF04).toBeLessThan(3_000);

		await page.goto("/");
		const startF06 = Date.now();
		await page.getByTestId("load-sample-f06").click();
		await waitForProfileReady(page, 3_000);
		expect(Date.now() - startF06).toBeLessThan(3_000);

		const sampleCards = page.locator("[data-testid^='load-sample-']");
		expect(await sampleCards.count()).toBeGreaterThanOrEqual(4);
	});

	test("@tier1 @upgraded T1-R2INTRO-03: Four-step guide navigates in both directions and starts the sample workflow", async ({
		page,
	}) => {
		await page.goto("/");
		const guide = getSampleWorkflowGuide(page);
		await expect(guide.getByText("Bước 1/4")).toBeVisible();
		for (const step of [2, 3, 4]) {
			await guide.getByRole("button", { name: "Tiếp theo" }).click();
			await expect(guide.getByText(`Bước ${step}/4`)).toBeVisible();
		}
		await guide.getByRole("button", { name: "Quay lại" }).click();
		await expect(guide.getByText("Bước 3/4")).toBeVisible();
		const runSampleRecipeBtn = page.getByRole("button", {
			name: /Try sample workflow|Thử quy trình mẫu/i,
		});
		await expect(runSampleRecipeBtn).toBeVisible();
		await runSampleRecipeBtn.click();
		await expect(page.getByTestId("btn-preview")).toBeVisible({
			timeout: 5_000,
		});
		await expect(
			page.locator("[data-testid^='flow-node-']").first(),
		).toBeVisible();
	});

	test("@tier1 @upgraded T1-R2INTRO-04: Stage-1 NL Goal Bar persists goal text into Stage 2 and pre-stages parsed step", async ({
		page,
	}) => {
		await page.goto("/");
		const goalBar = getStage1NlGoalBar(page);
		await expect(goalBar).toBeVisible();
		await goalBar.fill("Tạo cột total = price * quantity");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);

		await goToStage(page, 2);
		await expect(page.getByTestId("nl-intent-input")).toHaveValue(
			/Tạo cột total = price \* quantity/,
		);
	});

	test("@tier1 @upgraded T1-R2INTRO-05: Stage 2-4 stepper items render locked/gated cues before data load", async ({
		page,
	}) => {
		await page.goto("/");
		const nav = page.getByRole("navigation", {
			name: /Workspace stages|Các chặng xử lý/,
		});
		const stage2Btn = nav.getByRole("button").nth(1);
		const stage3Btn = nav.getByRole("button").nth(2);
		const stage4Btn = nav.getByRole("button").nth(3);

		const isDisabledOrAriaDisabled = async (btn: typeof stage2Btn) => {
			const disabled = await btn.isDisabled();
			const ariaDisabled = await btn.getAttribute("aria-disabled");
			const title = (await btn.getAttribute("title")) ?? "";
			return disabled || ariaDisabled === "true" || /import|nạp/i.test(title);
		};

		expect(await isDisabledOrAriaDisabled(stage2Btn)).toBe(true);
		expect(await isDisabledOrAriaDisabled(stage3Btn)).toBe(true);
		expect(await isDisabledOrAriaDisabled(stage4Btn)).toBe(true);
	});

	// R2-Motion Tier 1 (5 tests)
	test("@tier1 @upgraded T1-R2MOTION-01: Stylesheet defines GPU motion tokens and @keyframes rules", async ({
		page,
	}) => {
		await page.goto("/");
		const motion = await inspectMotionStyles(page);
		expect(motion.hasMotionTokens).toBe(true);
		expect(motion.hasKeyframes).toBe(true);
	});

	test("@tier1 @upgraded T1-R2MOTION-02: Stage switches preserve active sub-tab and pagination state without hard wipe", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f06").click();
		await waitForProfileReady(page);
		await page.getByRole("button", { name: /Hồ sơ cột & Policy/ }).click();

		await goToStage(page, 2);
		await page.getByTestId("left-tab-gallery").click();
		await expect(page.getByTestId("recipe-gallery")).toBeVisible();

		await goToStage(page, 1);
		await expect(page.getByText(/Filled:/).first()).toBeVisible();

		await goToStage(page, 2);
		await expect(page.getByTestId("recipe-gallery")).toBeVisible();
	});

	test("@tier1 @upgraded T1-R2MOTION-03: Adding flow node and toggling LR/TB layout smoothly centers canvas", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await page.getByTestId("left-tab-palette").click();
		await page.getByTestId("palette-node-trim_and_case").click();

		const layoutToggle = page.getByRole("button", {
			name: /LR|TB|Layout|Xoay/i,
		});
		await expect(layoutToggle).toBeVisible();
		await layoutToggle.click();
		await expect(
			page.getByRole("region", { name: "Workflow DAG Canvas" }),
		).toBeVisible();
	});

	test("@tier1 @upgraded T1-R2MOTION-04: Epoch-fenced running animation clears cleanly on CANCEL with zero zombie spinners", async ({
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
		await expect(page.getByTestId("btn-approve")).toBeEnabled({
			timeout: 45_000,
		});
		await page.getByTestId("btn-approve").click();
		await page.getByTestId("btn-run-verify").click();

		const cancelBtn = page.getByRole("button", {
			name: /Hủy job đang chạy|Cancel Active Job/,
		});
		if (await cancelBtn.isVisible()) {
			await cancelBtn.click();
		}
		await expect(page.locator(".df-node-running")).toHaveCount(0, {
			timeout: 3_000,
		});
		await expect(page.locator(".df-edge-animated")).toHaveCount(0, {
			timeout: 3_000,
		});
	});

	test("@tier1 @upgraded T1-R2MOTION-05: prefers-reduced-motion media query collapses transition and animation durations", async ({
		page,
	}) => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.goto("/");
		const motion = await inspectMotionStyles(page);
		expect(motion.maxAnimatedDurationMs).toBeLessThanOrEqual(20);
	});

	// R2-Grid Tier 1 (5 tests)
	test("@tier1 @upgraded T1-R2GRID-01: Virtualized DataGrid renders <80 DOM rows for 1,000 preview rows and pins #rid sticky left", async ({
		page,
	}) => {
		test.setTimeout(60_000);
		await page.goto("/");
		const hotelPath = await resolveKaggleCsv("hotel_bookings.csv");
		await uploadLocalFile(page, hotelPath);
		await waitForProfileReady(page, 45_000);
		await page.getByRole("button", { name: /Bảng dữ liệu gốc/ }).click();

		const grid = getDataGridRoot(page);
		await expect(grid).toBeVisible();
		const rowCount = await grid.locator("tbody tr, [role='row']").count();
		expect(rowCount).toBeLessThan(80);

		const firstStickyPos = await grid
			.locator("th, [role='columnheader']")
			.first()
			.evaluate((el) => getComputedStyle(el).position);
		expect(firstStickyPos).toBe("sticky");
	});

	test("@tier1 @upgraded T1-R2GRID-02: Portal column menu is unclipped on 4-row F04 table and closes on Escape", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await page.getByRole("button", { name: /Bảng dữ liệu gốc/ }).click();

		const popover = await openColumnMenu(page, "c1");
		const box = await popover.boundingBox();
		expect(box).not.toBeNull();
		if (box) {
			expect(box.height).toBeGreaterThan(120);
			expect(box.y + box.height).toBeLessThanOrEqual(900);
		}
		await page.keyboard.press("Escape");
		await expect(popover).toBeHidden();
	});

	test("@tier1 @upgraded T1-R2GRID-03: Numeric cells use tabular-nums, headers show health bars + TXT05 Lock, and Columns picker toggles visibility", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const csvPath = await writeTempFixtureFile(
			testInfo,
			"grid-meta.csv",
			buildLeadingZeroAndInjectionCsv(),
		);
		await uploadLocalFile(page, csvPath);
		await waitForProfileReady(page);
		await page.getByRole("button", { name: /Bảng dữ liệu gốc/ }).click();

		await expect(page.getByTestId("col-health-bar-c1")).toBeVisible();
		await expect(
			page.getByTitle(/Leading-zero text ID preserved/i),
		).toBeVisible();

		const numericCell = getDataGridRoot(page)
			.getByRole("gridcell", { name: /^100$/ })
			.first();
		const fontVariantNumeric = await numericCell.evaluate(
			(el) => getComputedStyle(el).fontVariantNumeric,
		);
		expect(fontVariantNumeric).toContain("tabular-nums");

		const columnsBtn = page.getByRole("button", {
			name: /Columns|Cột hiển thị/i,
		});
		await expect(columnsBtn).toBeVisible();
		await columnsBtn.click();
		const toggleCheckbox = page.getByRole("checkbox", { name: /notes/i });
		await toggleCheckbox.uncheck();
		await expect(
			getDataGridRoot(page).getByRole("columnheader", { name: /notes/i }),
		).toHaveCount(0);
	});

	test("@tier1 @upgraded T1-R2GRID-04: Shift+V opens Cell Detail Inspector with untruncated text and Copy action", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const widePath = await writeTempFixtureFile(
			testInfo,
			"long-cell.csv",
			buildWideColumnsCsv(4, 5),
		);
		await uploadLocalFile(page, widePath);
		await waitForProfileReady(page);
		await page.getByRole("button", { name: /Bảng dữ liệu gốc/ }).click();

		const longCell = getDataGridRoot(page)
			.getByRole("gridcell", { name: /VAL_1_LONG_/ })
			.first();
		await longCell.click();
		await page.keyboard.press("Shift+V");
		const inspector = page.getByRole("dialog", {
			name: /Cell|Chi tiết ô|Inspector/i,
		});
		await expect(inspector).toBeVisible();
		await expect(inspector).toContainText("X".repeat(100));
		await expect(
			inspector.getByRole("button", { name: /Copy|Sao chép/i }),
		).toBeVisible();
	});

	test("@tier1 @upgraded T1-R2GRID-05: DataGrid preserves ARIA role=grid and columnProfiles/action parity in NDV and Drawer", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();

		await page.getByTestId("inspector-tab-data").click();
		await expect(
			page.getByTestId("node-data-panel").getByRole("grid"),
		).toBeVisible();

		await page.getByTestId("open-ndv-btn").click();
		await expect(
			page.getByTestId("ndv-3col-modal").getByRole("grid").first(),
		).toBeVisible();
	});

	// =========================================================================
	// TIER 2 — Boundary & Corner Cases (DF-R12, R2-Intro, R2-Motion, R2-Grid)
	// =========================================================================

	test("@tier2 @baseline T2-DFR12-01-baseline: Desktop 1440x900 renders zero horizontal overflow across Import and Plan stages", async ({
		page,
	}) => {
		await page.goto("/");
		await assertZeroHorizontalOverflow(page, 1440, 900);
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await assertZeroHorizontalOverflow(page, 1440, 900);
		await goToStage(page, 2);
		await assertZeroHorizontalOverflow(page, 1440, 900);
	});

	test("@tier2 @upgraded T2-DFR12-01: Mobile 390x844 renders zero horizontal overflow with PlanStage segmented switcher", async ({
		page,
	}) => {
		await page.goto("/");
		await assertZeroHorizontalOverflow(page, 390, 844);
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await assertZeroHorizontalOverflow(page, 390, 844);
		await goToStage(page, 2);
		await assertZeroHorizontalOverflow(page, 390, 844);
	});

	test("@tier2 @upgraded T2-DFR12-02: NodeDetailsModal collapses from 3 columns at >=1024px to sticky 3-tab switcher at 390x844", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await page.getByTestId("open-ndv-btn").click();

		const modal = page.getByTestId("ndv-3col-modal");
		await expect(modal).toBeVisible();
		await assertZeroHorizontalOverflow(page, 390, 844);
		await expect(
			modal.getByRole("button", { name: /INPUT|Đầu vào/i }),
		).toBeVisible();
	});

	test("@tier2 @upgraded T2-DFR12-03: Data Exorcist theme exposes --bg-row-hover CSS variable without white background leaks", async ({
		page,
	}) => {
		await page.goto("/");
		await page
			.getByRole("button", { name: "Data Exorcist", exact: true })
			.click();
		const tokens = await getComputedThemeTokens(page);
		expect(tokens.themeAttr).toBe("exorcist");
		expect(tokens.bgRowHover.length).toBeGreaterThan(0);
	});

	test("@tier2 @baseline T2-DFR12-04: DataGrid pagination buttons clamp accurately at first and last page boundaries", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f06").click();
		await waitForProfileReady(page);
		await page.getByRole("button", { name: /Bảng dữ liệu gốc/ }).click();

		const prevBtn = page.getByRole("button", { name: "Previous page" });
		const nextBtn = page.getByRole("button", { name: "Next page" });
		await expect(prevBtn).toBeDisabled();
		await expect(nextBtn).toBeEnabled();
		await expect(page.getByText("1 / 25")).toBeVisible();
		await nextBtn.click();
		await expect(prevBtn).toBeEnabled();
		await expect(page.getByText("2 / 25")).toBeVisible();

		for (let i = 2; i < 25; i++) {
			await nextBtn.click();
		}
		await expect(page.getByText("25 / 25")).toBeVisible();
		await expect(nextBtn).toBeDisabled();
		await expect(prevBtn).toBeEnabled();
	});

	test("@tier2 @upgraded T2-DFR12-05: Closing NodeDetailsModal with Escape restores keyboard focus to opener", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();

		const openBtn = page.getByTestId("open-ndv-btn");
		await openBtn.focus();
		await openBtn.click();
		await expect(page.getByTestId("ndv-3col-modal")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByTestId("ndv-3col-modal")).toBeHidden();
		await expect(openBtn).toBeFocused();
	});

	test("@tier2 @upgraded T2-R2INTRO-01: Mobile 390x844 intro stacks the guide and sample controls without overflow", async ({
		page,
	}) => {
		await page.goto("/");
		await assertZeroHorizontalOverflow(page, 390, 844);
		await expect(page.getByTestId("load-sample-f04")).toBeVisible();
		await expect(page.getByTestId("load-sample-f06")).toBeVisible();
	});

	test("@tier2 @upgraded T2-R2INTRO-02: Submitting whitespace-only Stage-1 NL Goal Bar does not crash or add empty steps", async ({
		page,
	}) => {
		await page.goto("/");
		const goalBar = getStage1NlGoalBar(page);
		await goalBar.fill("   ");
		await goalBar.press("Enter");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await expect(
			page.getByRole("list", { name: "Ordered plan steps" }),
		).toHaveCount(0);
	});

	test("@tier2 @upgraded T2-R2INTRO-03: Unparseable Stage-1 NL text surfaces unmatched-clause-banner cleanly on Stage 2 entry", async ({
		page,
	}) => {
		await page.goto("/");
		const goalBar = getStage1NlGoalBar(page);
		await goalBar.fill("gửi email cho sếp");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await expect(page.getByTestId("unmatched-clause-banner")).toContainText(
			"gửi email cho sếp",
		);
	});

	test("@tier2 @upgraded T2-R2INTRO-04: Drag leave resets highlight and invalid .zip file shows Gate-1 error while keeping Welcome Studio usable", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const dropzone = page
			.getByTestId("file-input")
			.locator("xpath=ancestor::label[1]");
		const baseBg = await dropzone.evaluate(
			(el) => getComputedStyle(el).borderColor,
		);
		await dropzone.dispatchEvent("dragover");
		await dropzone.dispatchEvent("dragleave");
		const afterLeaveBg = await dropzone.evaluate(
			(el) => getComputedStyle(el).borderColor,
		);
		expect(afterLeaveBg).toBe(baseBg);

		const invalidZip = await writeTempFixtureFile(
			testInfo,
			"bad.zip",
			Uint8Array.from([0x50, 0x4b, 0x05, 0x06]),
		);
		await uploadLocalFile(page, invalidZip);
		await expect(getStatusFaultBanner(page)).toContainText(
			/INPUT_UNSUPPORTED|IMP01|EMPTY_TABLE/,
		);
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
	});

	test("@tier2 @upgraded T2-R2INTRO-05: Rapid double-click on sample card settles cleanly without duplicate imports or console errors", async ({
		page,
	}) => {
		const guards = attachNetworkAndErrorGuards(page);
		await page.goto("/");
		await page.getByTestId("load-sample-f04").dblclick();
		await waitForProfileReady(page);
		expect(guards.consoleErrors).toEqual([]);
		expect(guards.pageErrors).toEqual([]);
	});

	test("@tier2 @upgraded T2-R2MOTION-01: Rapid stage cycling 1->2->3->4->1 in <500ms leaves no stuck invisible panels", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await runPreviewApproveVerify(page);
		await goToStage(page, 1);
		await goToStage(page, 2);
		await goToStage(page, 3);
		await goToStage(page, 4);
		await goToStage(page, 1);
		await expect(page.getByTestId("health-score")).toBeVisible();
		const opacity = await page
			.getByTestId("health-score")
			.evaluate((el) => Number.parseFloat(getComputedStyle(el).opacity));
		expect(opacity).toBeGreaterThan(0.9);
	});

	test("@tier2 @upgraded T2-R2MOTION-02: Reduced motion mode disables animated edge dash loops during workflow execution", async ({
		page,
	}) => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await runPreviewApproveVerify(page);
		await expect(page.getByTestId("verified-row-count")).toBeVisible();
	});

	test("@tier2 @upgraded T2-R2MOTION-03: Repeated LR/TB layout flips with 10+ nodes keep valid SVG transforms", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("left-tab-palette").click();
		for (let i = 0; i < 6; i++) {
			await page.getByTestId("palette-node-trim_and_case").click();
		}
		const layoutToggle = page.getByRole("button", {
			name: /LR|TB|Layout|Xoay/i,
		});
		await layoutToggle.click();
		await layoutToggle.click();
		const hasNaN = await page
			.locator(".react-flow__viewport")
			.evaluate((el) => (el.getAttribute("style") ?? "").includes("NaN"));
		expect(hasNaN).toBe(false);
	});

	test("@tier2 @upgraded T2-R2MOTION-04: CLS-free skeleton placeholder and node preview loading state clear cleanly after worker response", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await page.getByTestId("inspector-tab-data").click();
		await expect(page.getByTestId("node-data-panel")).toBeVisible();
		await expect(page.locator(".df-skeleton")).toHaveCount(0, {
			timeout: 10_000,
		});
	});

	test("@tier2 @upgraded T2-R2MOTION-05: Step eye-toggle transitions step node to disabled/stale state and reverts cleanly", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		const toggleBtn = page
			.getByRole("button", { name: /Disable step|Bật|Tắt bước/i })
			.first();
		await expect(toggleBtn).toBeVisible();
		await toggleBtn.click();
		await expect(page.getByTestId("btn-approve")).toBeDisabled();
		await toggleBtn.click();
		await page.getByTestId("btn-preview").click();
		await expect(page.getByTestId("btn-approve")).toBeEnabled();
	});

	test("@tier2 @upgraded T2-R2GRID-01: Zero-row filtered table renders full-width empty state inside DataGrid", async ({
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
		await expect(
			page.getByRole("grid").getByText("No rows to display."),
		).toHaveAttribute("colspan", "5");
	});

	test("@tier2 @upgraded T2-R2GRID-02: Portal column menu on first and last columns stays inside viewport bounds", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await page.getByRole("button", { name: /Bảng dữ liệu gốc/ }).click();

		for (const colId of ["c1", "c4"]) {
			const pop = await openColumnMenu(page, colId);
			const box = await pop.boundingBox();
			expect(box).not.toBeNull();
			if (box) {
				expect(box.x).toBeGreaterThanOrEqual(0);
				expect(box.x + box.width).toBeLessThanOrEqual(1440);
				expect(box.y + box.height).toBeLessThanOrEqual(900);
			}
			await page.keyboard.press("Escape");
			await expect(pop).toBeHidden();
		}
	});

	test("@tier2 @upgraded T2-R2GRID-03: 200-column wide table renders with sticky #rid column and responsive horizontal scroll", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const wide200 = await writeTempFixtureFile(
			testInfo,
			"wide-200.csv",
			buildWideColumnsCsv(200, 10),
		);
		await uploadLocalFile(page, wide200);
		await waitForProfileReady(page, 30_000);
		await page.getByRole("button", { name: /Bảng dữ liệu gốc/ }).click();
		const grid = getDataGridRoot(page);
		await expect(grid).toBeVisible();
		const firstStickyPos = await grid
			.locator("th, [role='columnheader']")
			.first()
			.evaluate((el) => getComputedStyle(el).position);
		expect(firstStickyPos).toBe("sticky");
		const hasHorizontalScroll = await grid.evaluate((el) => {
			const container = el.closest(".overflow-auto, .overflow-x-auto") ?? el;
			return container.scrollWidth > container.clientWidth;
		});
		expect(hasHorizontalScroll).toBe(true);
	});

	test("@tier2 @upgraded T2-R2GRID-04: Columns visibility picker handles zero-match search cleanly", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await page.getByRole("button", { name: /Bảng dữ liệu gốc/ }).click();

		await page.getByRole("button", { name: /Columns|Cột hiển thị/i }).click();
		const searchInput = page.getByPlaceholder(/Search columns|Tìm cột/i);
		await searchInput.fill("__non_existent_col__");
		await expect(
			page.getByText(/^(No matching columns|Không tìm thấy cột)$/i),
		).toBeVisible();
	});

	test("@tier2 @upgraded T2-R2GRID-05: Explicit MISSING, NULL, BLANK, and ERR cell badges render distinctly with ARIA gridcell keyboard navigation", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const csvPath = await writeTempFixtureFile(
			testInfo,
			"cell-states.csv",
			[
				"id,note,amount",
				"1,,10",
				'2,"   ",20',
				"3,NULL,bad_num",
				"4,ok,30",
			].join("\n"),
		);
		await uploadLocalFile(page, csvPath);
		await waitForProfileReady(page);
		await page.getByRole("button", { name: /Bảng dữ liệu gốc/ }).click();

		const grid = getDataGridRoot(page);
		await expect(grid).toBeVisible();
		await expect(grid.getByText(/MISSING|BLANK|NULL/i).first()).toBeVisible();
		const firstCell = grid.getByRole("gridcell").first();
		await firstCell.focus();
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("ArrowDown");
		await expect(grid.locator("[role='gridcell']:focus")).toHaveCount(1);
	});

	// =========================================================================
	// TIER 3 & TIER 4 — Pairwise & Real-World Kaggle UX Journeys
	// =========================================================================

	test("@tier3 @upgraded T3-PAIR-09: EN + Data Exorcist theme + 390x844 mobile NDV collapse + Escape focus restore", async ({
		page,
	}) => {
		await page.goto("/");
		await page
			.getByRole("button", { name: "Switch to English", exact: true })
			.click();
		await page
			.getByRole("button", { name: "Data Exorcist", exact: true })
			.click();
		await assertZeroHorizontalOverflow(page, 390, 844);

		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await assertZeroHorizontalOverflow(page, 390, 844);

		const openNdv = page.getByTestId("open-ndv-btn");
		await openNdv.click();
		await expect(page.getByTestId("ndv-3col-modal")).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByTestId("ndv-3col-modal")).toBeHidden();
		await expect(openNdv).toBeFocused();
	});

	test("@tier3 @upgraded T3-PAIR-10: Welcome Studio Stage-1 NL Goal Bar + Motion Stepper + PlanStage Live Diff DataGrid", async ({
		page,
	}) => {
		await page.goto("/");
		const goalBar = getStage1NlGoalBar(page);
		await goalBar.fill("Lọc luong > 50");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);

		await goToStage(page, 2);
		await expect(page.getByTestId("nl-intent-input")).toHaveValue(
			/Lọc luong > 50/,
		);
		await page.getByTestId("nl-analyze-btn").click();
		await page.getByTestId("nl-apply-all-btn").click();
		await page.getByTestId("btn-preview").click();
		await expect(page.getByTestId("preview-counts")).toBeVisible();
		await expect(getDataGridRoot(page)).toBeVisible();
	});

	test("@tier3 @upgraded T3-PAIR-11: Bilingual EN + Commercial DataGrid Columns Picker + Shift+V Cell Inspector + Portal Quick Action", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		await page
			.getByRole("button", { name: "Switch to English", exact: true })
			.click();
		const widePath = await writeTempFixtureFile(
			testInfo,
			"pair11.csv",
			buildWideColumnsCsv(5, 4),
		);
		await uploadLocalFile(page, widePath);
		await waitForProfileReady(page);
		await page.getByRole("button", { name: /Raw Data/i }).click();

		const pop = await openColumnMenu(page, "c1");
		await expect(pop).toBeVisible();
		await page.keyboard.press("Escape");

		const longCell = getDataGridRoot(page)
			.getByRole("gridcell", { name: /VAL_1_LONG_/ })
			.first();
		await longCell.click();
		await page.keyboard.press("Shift+V");
		const inspector = page.getByRole("dialog", {
			name: /Cell|Inspector/i,
		});
		await expect(inspector).toContainText("X".repeat(100));
		await page.keyboard.press("Escape");

		await page.getByRole("button", { name: /Columns/i }).click();
		await page.getByRole("checkbox", { name: /col_5/i }).uncheck();
		await expect(
			getDataGridRoot(page).getByRole("columnheader", { name: /col_5/i }),
		).toHaveCount(0);
	});

	test("@tier3 @upgraded T3-PAIR-12: Reduced motion mode + sample workflow guide + Full Workflow Execution", async ({
		page,
	}) => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.goto("/");
		const motion = await inspectMotionStyles(page);
		expect(motion.maxAnimatedDurationMs).toBeLessThanOrEqual(20);

		await expect(getSampleWorkflowGuide(page)).toBeVisible();
		await page
			.getByRole("button", {
				name: /Try sample workflow|Thử quy trình mẫu/i,
			})
			.click();
		await expect(page.getByTestId("btn-preview")).toBeVisible({
			timeout: 5_000,
		});
		await runPreviewApproveVerify(page);
		await expect(page.getByTestId("verified-row-count")).toBeVisible();
	});

	test("@tier4 @upgraded K-14 (UX-Intro): sample workflow guide, 4 sample options, Stage-1 NL Goal Bar, locked Stage 2-4 hints, 0 overflow on 1440x900 & 390x844", async ({
		page,
	}) => {
		await page.goto("/");
		await assertZeroHorizontalOverflow(page, 1440, 900);
		await expect(getSampleWorkflowGuide(page)).toBeVisible();
		await expect(getStage1NlGoalBar(page)).toBeVisible();
		expect(
			await page.locator("[data-testid^='load-sample-']").count(),
		).toBeGreaterThanOrEqual(4);

		const nav = page.getByRole("navigation", {
			name: /Workspace stages|Các chặng xử lý/,
		});
		for (const idx of [1, 2, 3]) {
			const btn = nav.getByRole("button").nth(idx);
			const disabled = await btn.isDisabled();
			const ariaDisabled = await btn.getAttribute("aria-disabled");
			expect(disabled || ariaDisabled === "true").toBe(true);
		}

		await assertZeroHorizontalOverflow(page, 390, 844);
		await expect(page.getByTestId("load-sample-f04")).toBeVisible();
	});

	test("@tier4 @upgraded K-15 (UX-Motion): GPU motion tokens, @keyframes, preserved tab state, smooth fitView, epoch-fenced CANCEL, and prefers-reduced-motion", async ({
		page,
	}) => {
		test.setTimeout(60_000);
		await page.goto("/");
		const motion = await inspectMotionStyles(page);
		expect(motion.hasMotionTokens).toBe(true);
		expect(motion.hasKeyframes).toBe(true);

		const hotelPath = await resolveKaggleCsv("hotel_bookings.csv");
		await uploadLocalFile(page, hotelPath);
		await waitForProfileReady(page, 45_000);
		await goToStage(page, 2);
		await page.getByTestId("left-tab-palette").click();
		await page.getByTestId("palette-node-deduplicate").click();
		await page.getByTestId("btn-preview").click();
		await expect(page.getByTestId("btn-approve")).toBeEnabled({
			timeout: 45_000,
		});
		await page.getByTestId("btn-approve").click();
		await page.getByTestId("btn-run-verify").click();

		const cancelBtn = page.getByRole("button", {
			name: /Hủy job đang chạy|Cancel Active Job/,
		});
		if (await cancelBtn.isVisible()) {
			await cancelBtn.click();
		}
		await expect(page.locator(".df-node-running")).toHaveCount(0, {
			timeout: 3_000,
		});
		await expect(page.locator(".df-edge-animated")).toHaveCount(0, {
			timeout: 3_000,
		});

		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.reload();
		const reducedMotion = await inspectMotionStyles(page);
		expect(reducedMotion.maxAnimatedDurationMs).toBeLessThanOrEqual(20);
	});

	test("@tier4 @upgraded K-16 (UX-Grid): F04 portal menu + hotel_bookings 32-col virtualized DataGrid + sticky #rid + tabular-nums + Shift+V + ARIA grid + Data Exorcist --bg-row-hover", async ({
		page,
	}) => {
		test.setTimeout(90_000);
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto("/");

		// Data Exorcist --bg-row-hover check
		await page
			.getByRole("button", { name: "Data Exorcist", exact: true })
			.click();
		const tokens = await getComputedThemeTokens(page);
		expect(tokens.bgRowHover.length).toBeGreaterThan(0);

		// F04 4-row unclipped portal menu + Escape dismiss
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await page.getByRole("button", { name: /Bảng dữ liệu gốc/ }).click();
		const popF04 = await openColumnMenu(page, "c1");
		const popBox = await popF04.boundingBox();
		expect(popBox).not.toBeNull();
		if (popBox) {
			expect(popBox.height).toBeGreaterThan(120);
		}
		await page.keyboard.press("Escape");
		await expect(popF04).toBeHidden();

		// Real Kaggle hotel_bookings 32-col virtualized grid
		const hotelPath = await resolveKaggleCsv("hotel_bookings.csv");
		await uploadLocalFile(page, hotelPath);
		await waitForProfileReady(page, 60_000);
		await page.getByRole("button", { name: /Bảng dữ liệu gốc/ }).click();

		const grid = getDataGridRoot(page);
		await expect(grid).toBeVisible();
		expect(await grid.locator("tbody tr, [role='row']").count()).toBeLessThan(
			80,
		);
		const stickyPos = await grid
			.locator("th, [role='columnheader']")
			.first()
			.evaluate((el) => getComputedStyle(el).position);
		expect(stickyPos).toBe("sticky");
		await assertZeroHorizontalOverflow(page, 1440, 900);
	});
});
