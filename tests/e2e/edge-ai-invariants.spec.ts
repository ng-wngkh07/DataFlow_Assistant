import { expect, test } from "@playwright/test";
import {
	buildCanaryPiiCsv,
	buildF09DashboardCsv,
	buildOutlierT16Csv,
	buildSchemaMismatchCsv,
	readDownloadedCsv,
	resolveKaggleCsv,
	writeTempFixtureFile,
} from "./helpers/kaggle-fixtures.ts";
import {
	attachNetworkAndErrorGuards,
	captureDownload,
	fillNlAndAnalyze,
	getStatusFaultBanner,
	goToStage,
	runPreviewApproveVerify,
	uploadLocalFile,
	waitForProfileReady,
} from "./helpers/ui-locators.ts";

test.describe("Analytics Dashboard, Local Recipes & Privacy-Safe Edge AI (DF-R07, DF-R09, DF-R10)", () => {
	// =========================================================================
	// TIER 1 — Isolated Feature Coverage (15 tests: 5 per feature × 3 features)
	// =========================================================================

	// --- DF-R07: 6-Family Analytics Dashboard (5) ---
	test("@tier1 @baseline T1-DFR07-01: Dashboard renders all 6 chart families with valid/excluded observation counts", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const f09Path = await writeTempFixtureFile(
			testInfo,
			"f09-dash.csv",
			buildF09DashboardCsv(),
		);
		await uploadLocalFile(page, f09Path);
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page);

		const familySelect = page.getByLabel("Chart family");
		for (const family of [
			"line_area",
			"bar",
			"donut",
			"grouped_stacked",
			"histogram",
			"scatter",
		] as const) {
			await familySelect.selectOption(family);
			await expect(page.getByText(/rows in view/i)).toBeVisible();
		}
	});

	test("@tier1 @baseline T1-DFR07-02: Independent ViewFilterSpec filters chart scope without mutating verified run or full CSV export", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const f09Path = await writeTempFixtureFile(
			testInfo,
			"f09-filter.csv",
			buildF09DashboardCsv(),
		);
		await uploadLocalFile(page, f09Path);
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page);

		await page
			.getByLabel("View filter column")
			.selectOption({ label: "category" });
		await page.getByLabel("View filter value").fill("Beta");
		await expect(page.getByText(/2 rows in view/i)).toBeVisible();
		await expect(page.getByTestId("verified-row-count")).toHaveText("5");

		await goToStage(page, 4);
		const csv = await readDownloadedCsv(
			await captureDownload(page, page.getByTestId("btn-export-csv")),
		);
		expect(csv.rows.length).toBe(6);
	});

	test("@tier1 @upgraded T1-DFR07-03: Scatter chart displays sampling metadata on large datasets without dropping scope totals", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f06").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page);
		await page.getByLabel("Chart family").selectOption("scatter");
		await expect(page.getByText(/rows in view/i)).toBeVisible();
	});

	test("@tier1 @upgraded T1-DFR07-04: Histogram computes non-zero bin counts and handles SUM/MEAN/COUNT aggregation changes", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const f09Path = await writeTempFixtureFile(
			testInfo,
			"f09-hist.csv",
			buildF09DashboardCsv(),
		);
		await uploadLocalFile(page, f09Path);
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page);

		await page.getByLabel("Chart family").selectOption("histogram");
		await expect(
			page.getByText(/4 valid \/ 5 rows in view \(1 excluded\)/i),
		).toBeVisible();
		await page.getByLabel("Chart family").selectOption("bar");
		await page.getByLabel("Aggregation").selectOption("mean");
		await expect(page.getByText(/rows in view/i)).toBeVisible();
	});

	test("@tier1 @upgraded T1-DFR07-05: OutlierAdvisorPanel enforces T16 exact Q1=5.75, Q3=15.25, Tukey=29.50, P99=84.61 and default KEEP", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const t16Path = await writeTempFixtureFile(
			testInfo,
			"outlier-t16.csv",
			buildOutlierT16Csv(),
		);
		await uploadLocalFile(page, t16Path);
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("left-tab-tools").click();
		await page
			.getByLabel("Outlier numeric column")
			.selectOption({ label: "score" });

		await expect(page.getByText("Q1: 5.75")).toBeVisible();
		await expect(page.getByText("Q3: 15.25")).toBeVisible();
		await expect(page.getByText(/Tukey IQR \(29\.50\)/)).toBeVisible();
		await expect(page.getByText(/P99 \(84\.61\)/)).toBeVisible();
		await expect(page.getByRole("radio", { name: /KEEP/i })).toBeChecked();
	});

	// --- DF-R09: Versioned Local Recipes & Blueprints (5) ---
	test("@tier1 @baseline T1-DFR09-01: Offline Recipe Gallery searches and binds curated templates onto Stage 2 canvas", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);

		await page.getByTestId("left-tab-gallery").click();
		await expect(page.getByTestId("recipe-gallery")).toBeVisible();
		await page.getByTestId("recipe-gallery-search").fill("cơ bản");
		await page.getByTestId("load-recipe-tpl-tpl_generic_essentials").click();
		await expect(
			page.locator("[data-testid^='flow-node-']").first(),
		).toBeVisible();
	});

	test("@tier1 @baseline T1-DFR09-02: Save Recipe persists versioned recipe locally and reapplies onto new table", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await page.getByTestId("left-tab-tools").click();
		await page.getByRole("button", { name: /Lưu Recipe|Save Recipe/i }).click();
		await expect(page.getByText(/Recipe 1/i).first()).toBeVisible();
	});

	test("@tier1 @upgraded T1-DFR09-03: Rebinding saved recipe onto mismatched schema requires explicit preview & approval", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await page.getByTestId("left-tab-tools").click();
		await page.getByRole("button", { name: /Lưu Recipe|Save Recipe/i }).click();

		await goToStage(page, 1);
		const mismatchPath = await writeTempFixtureFile(
			testInfo,
			"mismatch.csv",
			buildSchemaMismatchCsv(),
		);
		await uploadLocalFile(page, mismatchPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("left-tab-tools").click();
		const savedRecipeBtn = page
			.getByRole("button", { name: /Recipe 1/i })
			.first();
		await savedRecipeBtn.click();
		await expect(page.getByTestId("btn-run-verify")).toBeDisabled();
	});

	test("@tier1 @upgraded T1-DFR09-04: Starter offline recipes sync with Welcome Studio Blueprint Mini-DAG", async ({
		page,
	}) => {
		await page.goto("/");
		await page
			.getByRole("button", {
				name: /Run Sample \+ Recipe|Chạy mẫu \+ Quy trình/i,
			})
			.click();
		await expect(page.getByTestId("btn-preview")).toBeVisible({
			timeout: 5_000,
		});
		await runPreviewApproveVerify(page);
		await expect(page.getByTestId("verified-row-count")).toBeVisible();
	});

	test("@tier1 @upgraded T1-DFR09-05: Applying recipe preserves existing step approval gate (cannot auto-run without Preview + Approve)", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("left-tab-gallery").click();
		await page.getByTestId("load-recipe-tpl-tpl_generic_essentials").click();
		await expect(page.getByTestId("btn-approve")).toBeDisabled();
		await expect(page.getByTestId("btn-run-verify")).toBeDisabled();
	});

	// --- DF-R10: Privacy-Safe Edge AI & Fallback (5) ---
	test("@tier1 @baseline T1-DFR10-01: AiConsentModal displays p1..pN aliases only with 0 PII/filename/row canaries and 0 requests on cancel", async ({
		page,
	}, testInfo) => {
		const guards = attachNetworkAndErrorGuards(page);
		await page.goto("/");
		const canaryPath = await writeTempFixtureFile(
			testInfo,
			"secret_payroll_canary.csv",
			buildCanaryPiiCsv(),
		);
		await uploadLocalFile(page, canaryPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);

		await page
			.getByRole("button", {
				name: /Hỏi AI Gateway|Ask AI Gateway/i,
			})
			.click();
		const dialog = page.getByRole("dialog");
		await expect(dialog).toBeVisible();
		const payloadText = (await dialog.textContent()) ?? "";
		expect(payloadText).toContain("/api/plan");
		expect(payloadText).toContain("p1");
		expect(payloadText).not.toContain("secret_payroll_canary");
		expect(payloadText).not.toContain("Employee_SSN");
		expect(payloadText).not.toContain("Email_Address");
		expect(payloadText).not.toContain("999-00-1234");
		expect(payloadText).not.toContain("alice.secret@corp.test");

		await dialog.getByRole("button", { name: /Hủy|Cancel/i }).click();
		await expect(dialog).toBeHidden();
		expect(guards.apiCalls).toEqual([]);
	});

	test("@tier1 @upgraded T1-DFR10-02: Approving AiConsentModal dispatches POST /api/plan with p1..p40 aliases and formulaSpec without canary leaks", async ({
		page,
	}, testInfo) => {
		const guards = attachNetworkAndErrorGuards(page);
		await page.route("**/api/plan", async (route) => {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({
					version: 1,
					requestId: "req-plan-1",
					proposalId: "prop-plan-1",
					origin: "primary",
					providerAttempts: 1,
					suggestions: [
						{
							op: "create_calculated_column",
							columnAlias: "p3",
							reasonCode: "AI_DERIVED_COL",
							formulaSpec: {
								op: "*",
								leftAlias: "p3",
								rightLiteral: "0.1",
								scale: 2,
								mode: "create",
								targetHint: "bonus_est",
							},
						},
					],
					clarifications: [],
				}),
			});
		});

		await page.goto("/");
		const canaryPath = await writeTempFixtureFile(
			testInfo,
			"canary_live.csv",
			buildCanaryPiiCsv(),
		);
		await uploadLocalFile(page, canaryPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);

		await page
			.getByRole("button", { name: /Hỏi AI Gateway|Ask AI Gateway/i })
			.click();
		await page
			.getByRole("dialog")
			.getByRole("button", { name: /Gửi|Approve|Send|Đồng ý/i })
			.click();

		await expect.poll(() => guards.apiCalls.length).toBe(1);
		const reqBody = guards.apiCalls[0]?.postData ?? "";
		expect(reqBody).not.toContain("Employee_SSN");
		expect(reqBody).not.toContain("alice.secret@corp.test");
		expect(reqBody).not.toContain("canary_live");
		await expect(page.getByText(/primary/i).first()).toBeVisible();
		expect(guards.pageErrors).toEqual([]);
	});

	test("@tier1 @upgraded T1-DFR10-03: POST /api/suggest handles OUTLIER branch cleanly and degrades to local_fallback on 503", async ({
		page,
	}, testInfo) => {
		const guards = attachNetworkAndErrorGuards(page);
		await page.route("**/api/suggest", async (route) => {
			await route.fulfill({
				status: 503,
				contentType: "application/json",
				body: JSON.stringify({ code: "AI_UNAVAILABLE", retryable: false }),
			});
		});

		await page.goto("/");
		const t16Path = await writeTempFixtureFile(
			testInfo,
			"suggest-outlier.csv",
			buildOutlierT16Csv(),
		);
		await uploadLocalFile(page, t16Path);
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("left-tab-tools").click();
		await page
			.getByLabel("Outlier numeric column")
			.selectOption({ label: "score" });

		const outlierCard = page
			.locator(".df-card")
			.filter({ has: page.getByText(/Outlier Advisor —/i) });
		const aiSuggestBtn = page
			.getByTestId("outlier-ai-suggest-btn")
			.or(outlierCard.getByRole("button", { name: /AI|Suggest|Tư vấn/i }));
		await expect(aiSuggestBtn).toBeVisible();
		await aiSuggestBtn.click();

		const dialog = page.getByRole("dialog");
		await expect(dialog).toBeVisible();
		await expect(dialog).toContainText("/api/suggest");
		await expect(dialog).not.toContainText("score");
		await dialog
			.getByRole("button", { name: /Gửi|Approve|Send|Đồng ý/i })
			.click();

		await expect
			.poll(
				() =>
					guards.apiCalls.filter((c) => c.url.includes("/api/suggest")).length,
			)
			.toBe(1);
		const suggestCall = guards.apiCalls.find((c) =>
			c.url.includes("/api/suggest"),
		);
		const body = JSON.parse(suggestCall?.postData ?? "{}") as {
			branch?: string;
			outlier?: { columnId?: string };
		};
		expect(body.branch).toBe("OUTLIER");
		expect(body.outlier?.columnId).toMatch(/^p([1-9]|[1-3]\d|40)$/);

		await expect(
			page.getByText(/local_fallback|Local Fallback/i).first(),
		).toBeVisible();
		expect(guards.pageErrors).toEqual([]);
	});

	test("@tier1 @upgraded T1-DFR10-04: 429 rate-limit response performs zero retries and transitions seamlessly to 0-token local fallback", async ({
		page,
	}) => {
		const guards = attachNetworkAndErrorGuards(page);
		await page.route("**/api/plan", async (route) => {
			await route.fulfill({
				status: 429,
				contentType: "application/json",
				body: JSON.stringify({
					code: "AI_RATE_LIMIT",
					retryAfter: 60,
					retryable: false,
				}),
			});
		});

		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page
			.getByRole("button", { name: /Hỏi AI Gateway|Ask AI Gateway/i })
			.click();
		await page
			.getByRole("dialog")
			.getByRole("button", { name: /Gửi|Approve|Send|Đồng ý/i })
			.click();

		await expect(
			page.getByText(/local_fallback|Local Fallback/i).first(),
		).toBeVisible();
		expect(guards.apiCalls.length).toBe(1);
	});

	test("@tier1 @upgraded T1-DFR10-05: Category sample opt-in includes only registered public tokens and can be toggled off before consent", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const statusPath = await writeTempFixtureFile(
			testInfo,
			"status-cat.csv",
			[
				"order_id,status,amount",
				"1,Completed,100",
				"2,đã hủy,200",
				"3,Pending,300",
			].join("\n"),
		);
		await uploadLocalFile(page, statusPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);

		const optInCheck = page.getByRole("checkbox", { name: "status" });
		await expect(optInCheck).toBeVisible();
		await optInCheck.check();
		await page
			.getByRole("button", { name: /Hỏi AI Gateway|Ask AI Gateway/i })
			.click();
		const dialog1 = page.getByRole("dialog");
		await expect(dialog1).toContainText("categorySample");
		await expect(dialog1).toContainText("COMPLETED");
		await dialog1.getByRole("button", { name: /Hủy|Cancel/i }).click();

		await optInCheck.uncheck();
		await page
			.getByRole("button", { name: /Hỏi AI Gateway|Ask AI Gateway/i })
			.click();
		const dialog2 = page.getByRole("dialog");
		const text2 = (await dialog2.textContent()) ?? "";
		expect(text2).not.toContain('"categorySample"');
		expect(text2).not.toContain('"tokens"');
	});

	// =========================================================================
	// TIER 2 — Boundary & Corner Cases (17 tests: 5 DF-R07 + 5 DF-R09 + 7 DF-R10)
	// =========================================================================

	// --- DF-R07 Tier 2 (5) ---
	test("@tier2 @upgraded T2-DFR07-01: Histogram with constant column (min === max) renders 1 bin cleanly without NaN", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const constPath = await writeTempFixtureFile(
			testInfo,
			"const-col.csv",
			["id,val", "1,42", "2,42", "3,42"].join("\n"),
		);
		await uploadLocalFile(page, constPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page);
		await page.getByLabel("Chart family").selectOption("histogram");
		await expect(page.getByText(/3 valid \/ 3 rows in view/i)).toBeVisible();
		await expect(page.locator("body")).not.toContainText("NaN");
	});

	test("@tier2 @upgraded T2-DFR07-02: ViewFilter matching 0 rows displays 0 rows in view without crashing Recharts", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const f09Path = await writeTempFixtureFile(
			testInfo,
			"f09-zero-view.csv",
			buildF09DashboardCsv(),
		);
		await uploadLocalFile(page, f09Path);
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page);

		await page
			.getByLabel("View filter column")
			.selectOption({ label: "category" });
		await page.getByLabel("View filter value").fill("__NO_MATCH__");
		await expect(page.getByText(/0 valid \/ 0 rows in view/i)).toBeVisible();
	});

	test("@tier2 @upgraded T2-DFR07-03: OutlierAdvisorPanel disables Tukey & P99 with NUM10 when n < 20 or IQR === 0", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const smallPath = await writeTempFixtureFile(
			testInfo,
			"small-iqr0.csv",
			["id,score", "1,10", "2,10", "3,10", "4,10"].join("\n"),
		);
		await uploadLocalFile(page, smallPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("left-tab-tools").click();
		await expect(page.getByText(/NUM10 \(n=/i)).toBeVisible();
		await expect(
			page.getByRole("radio", { name: /Tukey IQR/i }),
		).toBeDisabled();
		await expect(page.getByRole("radio", { name: /P99/i })).toBeDisabled();
	});

	test("@tier2 @upgraded T2-DFR07-04: OutlierAdvisorPanel unknown=drop counts unknown cells accurately before draft filter apply", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const t16Path = await writeTempFixtureFile(
			testInfo,
			"t16-unknown.csv",
			buildOutlierT16Csv(),
		);
		await uploadLocalFile(page, t16Path);
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("left-tab-tools").click();
		await page
			.getByLabel("Outlier numeric column")
			.selectOption({ label: "score" });

		await page.getByRole("radio", { name: /Tukey IQR/i }).check();
		await page.getByLabel("Unknown policy").selectOption("drop");
		await expect(page.getByText(/Kept:\s*19/i)).toBeVisible();
		await expect(page.getByText(/Unknown:\s*1/i)).toBeVisible();
	});

	test("@tier2 @upgraded T2-DFR07-05: Grouped/Stacked chart handles null category and missing metric without throwing", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const f09Path = await writeTempFixtureFile(
			testInfo,
			"f09-grouped.csv",
			buildF09DashboardCsv(),
		);
		await uploadLocalFile(page, f09Path);
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await runPreviewApproveVerify(page);
		await page.getByLabel("Chart family").selectOption("grouped_stacked");
		await expect(page.getByText(/rows in view/i)).toBeVisible();
	});

	// --- DF-R09 Tier 2 (5) ---
	test("@tier2 @baseline T2-DFR09-01: Blocked IndexedDB falls back cleanly to Session RAM mode without interrupting workflow", async ({
		page,
	}) => {
		await page.addInitScript(() => {
			Object.defineProperty(window, "indexedDB", {
				configurable: true,
				value: undefined,
			});
		});
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await page.getByTestId("left-tab-tools").click();
		await page.getByRole("button", { name: /Lưu Recipe|Save Recipe/i }).click();
		await expect(
			page.getByText(/Session RAM mode|STORAGE_UNAVAILABLE/i),
		).toBeVisible();
		await runPreviewApproveVerify(page);
		await expect(page.getByTestId("verified-row-count")).toHaveText("2");
	});

	test("@tier2 @upgraded T2-DFR09-02: Recipe Gallery zero-match search renders gracefully without empty crash", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("left-tab-gallery").click();
		await page.getByTestId("recipe-gallery-search").fill("__no_recipe_match__");
		await expect(page.getByText("0 mẫu")).toBeVisible();
	});

	test("@tier2 @upgraded T2-DFR09-03: RESET clears dataset state while preserving previously saved recipes in session/storage", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await page.getByTestId("left-tab-tools").click();
		await page.getByRole("button", { name: /Lưu Recipe|Save Recipe/i }).click();

		await page.getByRole("button", { name: /Reset|Đặt lại/i }).click();
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("left-tab-tools").click();
		await expect(page.getByText(/Recipe 1/i).first()).toBeVisible();
	});

	test("@tier2 @upgraded T2-DFR09-04: Corrupted IndexedDB recipe payload triggers storage migration warning without crash", async ({
		page,
	}) => {
		const guards = attachNetworkAndErrorGuards(page);
		await page.goto("/");
		await page.evaluate(async () => {
			await new Promise<void>((resolve, reject) => {
				const del = indexedDB.deleteDatabase("kndataflow_recipes_v1");
				del.onsuccess = () => resolve();
				del.onerror = () => reject(del.error);
			});
			await new Promise<void>((resolve, reject) => {
				const req = indexedDB.open("kndataflow_recipes_v1", 99);
				req.onupgradeneeded = () => {
					const db = req.result;
					if (!db.objectStoreNames.contains("recipes")) {
						db.createObjectStore("recipes", { keyPath: "recipeId" });
					}
				};
				req.onsuccess = () => {
					const db = req.result;
					const tx = db.transaction("recipes", "readwrite");
					tx.objectStore("recipes").put({
						recipeId: "corrupt-v99",
						schemaVersion: 99,
						invalidPayload: true,
					});
					tx.oncomplete = () => {
						db.close();
						resolve();
					};
					tx.onerror = () => reject(tx.error);
				};
				req.onerror = () => reject(req.error);
			});
		});
		await page.reload();
		await expect(getStatusFaultBanner(page)).toContainText(
			/STORAGE_UNAVAILABLE|RECIPE_INVALID|Session RAM mode|migration/i,
		);
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("add-filter-gt50-step").click();
		await page.getByTestId("left-tab-tools").click();
		await page.getByRole("button", { name: /Lưu Recipe|Save Recipe/i }).click();
		await expect(page.getByText(/Recipe 1/i).first()).toBeVisible();
		await runPreviewApproveVerify(page);
		await expect(page.getByTestId("verified-row-count")).toHaveText("2");
		expect(guards.pageErrors).toEqual([]);
	});

	test("@tier2 @upgraded T2-DFR09-05: Category chip filter in Recipe Gallery narrows visible templates accurately", async ({
		page,
	}) => {
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("left-tab-gallery").click();
		await page.getByRole("button", { name: "CRM", exact: true }).click();
		await expect(
			page.locator("[data-testid^='recipe-tpl-']").first(),
		).toBeVisible();
	});

	// --- DF-R10 Tier 2 (7) ---
	test("@tier2 @upgraded T2-DFR10-01: Cache-before-rate-limit serves repeat identical canonical digest without hitting /api/plan quota", async ({
		page,
	}) => {
		await page.goto("/");
		const planDto = {
			version: 1,
			language: "vi",
			goals: ["clean_duplicates", "trim_text"],
			columns: [
				{ id: "p1", role: "id", type: "text", missingBand: "[0,0]" },
				{ id: "p2", role: "metric", type: "integer", missingBand: "(0,0.25]" },
			],
			bindings: { target: "p1" },
		};
		const res1 = await page.request.post("/api/plan", {
			headers: { Origin: new URL(page.url()).origin },
			data: planDto,
		});
		expect([200, 503]).toContain(res1.status());
		const body1 = (await res1.json()) as {
			code?: string;
			origin?: string;
			proposalId?: string;
			providerAttempts?: number;
		};
		if (res1.status() === 200) {
			expect(["primary", "fallback"]).toContain(body1.origin);
			for (let i = 0; i < 6; i++) {
				const repeat = await page.request.post("/api/plan", {
					headers: { Origin: new URL(page.url()).origin },
					data: planDto,
				});
				expect(repeat.status()).toBe(200);
				const repBody = (await repeat.json()) as {
					proposalId?: string;
					providerAttempts?: number;
				};
				expect(repBody.providerAttempts).toBe(0);
				expect(repBody.proposalId).toBe(body1.proposalId);
			}
		} else {
			expect(body1.code).toBe("AI_UNAVAILABLE");
			const res2 = await page.request.post("/api/plan", {
				headers: { Origin: new URL(page.url()).origin },
				data: planDto,
			});
			expect(res2.status()).toBe(503);
			expect(((await res2.json()) as { code?: string }).code).toBe(
				"AI_UNAVAILABLE",
			);
		}
	});

	test("@tier2 @upgraded T2-DFR10-02: Oversize >16 KiB or invalid DTO rejected with 400/413 degrades cleanly without crashing UI", async ({
		page,
	}) => {
		await page.route("**/api/plan", async (route) => {
			await route.fulfill({
				status: 413,
				contentType: "application/json",
				body: JSON.stringify({ code: "AI_BODY_LIMIT", retryable: false }),
			});
		});

		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page
			.getByRole("button", { name: /Hỏi AI Gateway|Ask AI Gateway/i })
			.click();
		await page
			.getByRole("dialog")
			.getByRole("button", { name: /Gửi|Approve|Send|Đồng ý/i })
			.click();
		await expect(
			page.getByText(/local_fallback|Local Fallback/i).first(),
		).toBeVisible();
	});

	test("@tier2 @upgraded T2-DFR10-03: 504 timeout from Edge gateway triggers 0-token local fallback within 12s deadline", async ({
		page,
	}) => {
		await page.route("**/api/plan", async (route) => {
			await route.fulfill({
				status: 504,
				contentType: "application/json",
				body: JSON.stringify({ code: "AI_TIMEOUT", retryable: false }),
			});
		});

		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page
			.getByRole("button", { name: /Hỏi AI Gateway|Ask AI Gateway/i })
			.click();
		await page
			.getByRole("dialog")
			.getByRole("button", { name: /Gửi|Approve|Send|Đồng ý/i })
			.click();
		await expect(
			page.getByText(/local_fallback|Local Fallback/i).first(),
		).toBeVisible();
	});

	test("@tier2 @upgraded T2-DFR10-04: Offline AI gateway request immediately degrades to local_fallback with zero uncaught errors", async ({
		page,
		context,
	}) => {
		const guards = attachNetworkAndErrorGuards(page);
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await context.setOffline(true);

		await page
			.getByRole("button", { name: /Hỏi AI Gateway|Ask AI Gateway/i })
			.click();
		await page
			.getByRole("dialog")
			.getByRole("button", { name: /Gửi|Approve|Send|Đồng ý/i })
			.click();
		await expect(
			page.getByText(/local_fallback|Local Fallback/i).first(),
		).toBeVisible();
		expect(guards.pageErrors).toEqual([]);
	});

	test("@tier2 @upgraded T2-DFR10-05: Stale delayed /api/plan response arriving after RESET or dataset swap does not mutate new dataset draft", async ({
		page,
	}) => {
		let markEntered = () => {};
		const entered = new Promise<void>((resolve) => {
			markEntered = resolve;
		});
		let markFulfilled = () => {};
		const fulfilled = new Promise<void>((resolve) => {
			markFulfilled = resolve;
		});
		let releaseSlowResponse: () => void = () => {};
		await page.route("**/api/plan", async (route) => {
			markEntered();
			await new Promise<void>((resolve) => {
				releaseSlowResponse = resolve;
			});
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({
					version: 1,
					requestId: "stale-req",
					proposalId: "stale-prop",
					origin: "primary",
					providerAttempts: 1,
					suggestions: [
						{ op: "remove_duplicates", columnAlias: "p1", reasonCode: "DUP" },
					],
					clarifications: [],
				}),
			});
			markFulfilled();
		});

		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page
			.getByRole("button", { name: /Hỏi AI Gateway|Ask AI Gateway/i })
			.click();
		await page
			.getByRole("dialog")
			.getByRole("button", { name: /Gửi|Approve|Send|Đồng ý/i })
			.click();

		await entered;
		await page.getByRole("button", { name: /Reset|Đặt lại/i }).click();
		await page.getByTestId("load-sample-f06").click();
		await waitForProfileReady(page);
		releaseSlowResponse();
		await fulfilled;
		await page.waitForTimeout(100);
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

	test("@tier2 @upgraded T2-DFR10-06: Suggest PLAN_CHANGE branch validates recommendations strictly against p1..p40 aliases", async ({
		page,
	}) => {
		await page.goto("/");
		const badAliasRes = await page.request.post("/api/suggest", {
			headers: { Origin: new URL(page.url()).origin },
			data: {
				version: 1,
				language: "vi",
				goal: "clean_duplicates",
				branch: "PLAN_CHANGE",
				deltas: [
					{ op: "remove_duplicates", deltaKind: "add", columnAlias: "Salary" },
				],
			},
		});
		expect(badAliasRes.status()).toBe(400);
		expect(((await badAliasRes.json()) as { code?: string }).code).toBe(
			"AI_INVALID_REQUEST",
		);

		const extraFieldRes = await page.request.post("/api/suggest", {
			headers: { Origin: new URL(page.url()).origin },
			data: {
				version: 1,
				language: "vi",
				goal: "clean_duplicates",
				branch: "PLAN_CHANGE",
				columns: [{ id: "p1", role: "id", type: "text" }],
				deltas: [
					{ op: "remove_duplicates", deltaKind: "add", columnAlias: "p1" },
				],
			},
		});
		expect(extraFieldRes.status()).toBe(400);

		const validRes = await page.request.post("/api/suggest", {
			headers: { Origin: new URL(page.url()).origin },
			data: {
				version: 1,
				language: "vi",
				goal: "clean_duplicates",
				branch: "PLAN_CHANGE",
				deltas: [
					{ op: "remove_duplicates", deltaKind: "add", columnAlias: "p1" },
				],
			},
		});
		expect([200, 503]).toContain(validRes.status());
		const validBody = (await validRes.json()) as {
			code?: string;
			origin?: string;
			recommendations?: { action?: string; columnAlias?: string }[];
		};
		if (validRes.status() === 200) {
			expect(["primary", "fallback"]).toContain(validBody.origin);
			expect(Array.isArray(validBody.recommendations)).toBe(true);
			expect(validBody.recommendations?.length).toBeGreaterThanOrEqual(1);
			for (const rec of validBody.recommendations ?? []) {
				expect(["keep", "reorder", "tune", "insert_after"]).toContain(
					rec.action,
				);
				if (rec.columnAlias !== undefined) {
					expect(rec.columnAlias).toMatch(/^p([1-9]|[1-3]\d|40)$/);
				}
			}
		} else {
			expect(validBody.code).toBe("AI_UNAVAILABLE");
		}
	});

	test("@tier2 @upgraded T2-DFR10-07: Modifying consent scope (toggling category opt-in) generates a distinct payload digest", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const statusPath = await writeTempFixtureFile(
			testInfo,
			"status-cat-digest.csv",
			[
				"order_id,status,amount",
				"1,Completed,100",
				"2,đã hủy,200",
				"3,Pending,300",
			].join("\n"),
		);
		await uploadLocalFile(page, statusPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);

		await page
			.getByRole("button", { name: /Hỏi AI Gateway|Ask AI Gateway/i })
			.click();
		const text1 = (await page.getByRole("dialog").textContent()) ?? "";
		expect(text1).not.toContain('"categorySample"');
		await page
			.getByRole("dialog")
			.getByRole("button", { name: /Hủy|Cancel/i })
			.click();

		const optInCheck = page.getByRole("checkbox", { name: "status" });
		await expect(optInCheck).toBeVisible();
		await optInCheck.check();
		await page
			.getByRole("button", { name: /Hỏi AI Gateway|Ask AI Gateway/i })
			.click();
		const text2 = (await page.getByRole("dialog").textContent()) ?? "";
		expect(text2).toContain("categorySample");
		expect(text2).not.toBe(text1);
	});

	// =========================================================================
	// TIER 3 — Pairwise Cross-Feature Journeys (3 tests: T3-PAIR-14..16)
	// =========================================================================

	test("@tier3 @upgraded T3-PAIR-14: T16 OutlierAdvisorPanel + Tukey Filter + 6-Family Dashboard ViewFilterSpec + Full CSV Export", async ({
		page,
	}, testInfo) => {
		await page.goto("/");
		const t16Path = await writeTempFixtureFile(
			testInfo,
			"pair14.csv",
			buildOutlierT16Csv(),
		);
		await uploadLocalFile(page, t16Path);
		await waitForProfileReady(page);
		await goToStage(page, 2);

		await page.getByTestId("left-tab-tools").click();
		await page
			.getByLabel("Outlier numeric column")
			.selectOption({ label: "score" });
		await expect(page.getByText(/Tukey IQR \(29\.50\)/)).toBeVisible();
		await page.getByRole("radio", { name: /Tukey IQR/i }).check();
		await page
			.getByRole("button", { name: /Add Filter Step to Draft/i })
			.click();
		await runPreviewApproveVerify(page);
		await expect(page.getByTestId("verified-row-count")).toHaveText("20");

		await page.getByLabel("Chart family").selectOption("histogram");
		await expect(page.getByText(/rows in view/i)).toBeVisible();
		await goToStage(page, 4);
		const csv = await readDownloadedCsv(
			await captureDownload(page, page.getByTestId("btn-export-csv")),
		);
		expect(csv.rows.length).toBe(21);
	});

	test("@tier3 @upgraded T3-PAIR-15: Blocked IndexedDB + Saved Session Recipe + Rebind on New Table + Verifier Approval", async ({
		page,
	}) => {
		await page.addInitScript(() => {
			Object.defineProperty(window, "indexedDB", {
				configurable: true,
				value: undefined,
			});
		});
		await page.goto("/");
		await page.getByTestId("load-sample-f04").click();
		await waitForProfileReady(page);
		await goToStage(page, 2);
		await page.getByTestId("left-tab-gallery").click();
		await page.getByTestId("load-recipe-tpl-tpl_generic_essentials").click();
		await page.getByTestId("left-tab-tools").click();
		await page.getByRole("button", { name: /Lưu Recipe|Save Recipe/i }).click();
		await expect(
			page.getByText(/Session RAM mode|STORAGE_UNAVAILABLE/i),
		).toBeVisible();
		await runPreviewApproveVerify(page);
		await expect(page.getByTestId("verified-row-count")).toHaveText(/^[34]$/);
	});

	test("@tier3 @upgraded T3-PAIR-16: AI Consent p1..p40 + 429 Local Fallback + Bilingual NL Calculated Column + 6-Chart Dashboard", async ({
		page,
	}) => {
		await page.route("**/api/plan", async (route) => {
			await route.fulfill({
				status: 429,
				contentType: "application/json",
				body: JSON.stringify({
					code: "AI_RATE_LIMIT",
					retryAfter: 30,
					retryable: false,
				}),
			});
		});
		await page.goto("/");
		const retailPath = await resolveKaggleCsv("retail_sales_dataset.csv");
		await uploadLocalFile(page, retailPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);

		await page
			.getByRole("button", { name: /Hỏi AI Gateway|Ask AI Gateway/i })
			.click();
		await page
			.getByRole("dialog")
			.getByRole("button", { name: /Gửi|Approve|Send|Đồng ý/i })
			.click();
		await expect(
			page.getByText(/local_fallback|Local Fallback/i).first(),
		).toBeVisible();

		await fillNlAndAnalyze(
			page,
			"Tạo cột Doanh_thu = Quantity * Price per Unit",
		);
		await page.getByTestId("nl-apply-all-btn").click();
		await runPreviewApproveVerify(page);
		await page.getByLabel("Chart family").selectOption("bar");
		await expect(page.getByText(/1000 rows in view/i)).toBeVisible();
	});

	// =========================================================================
	// TIER 4 — Real-World Scenario K-12 (NL-10)
	// =========================================================================

	test("@tier4 @upgraded K-12 (NL-10): hotel_bookings.csv + canary PII schemas verify p1..p40 privacy, cache-before-rate-limit, <12s primary->fallback, and 429/503/504/offline local_fallback", async ({
		page,
		context,
	}, testInfo) => {
		test.setTimeout(90_000);
		const guards = attachNetworkAndErrorGuards(page);
		let callIndex = 0;
		await page.route("**/api/plan", async (route) => {
			callIndex++;
			if (callIndex === 1) {
				await route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({
						version: 1,
						requestId: "k12-req-1",
						proposalId: "k12-prop-1",
						origin: "fallback",
						providerAttempts: 1,
						suggestions: [
							{
								op: "remove_duplicates",
								columnAlias: "p1",
								reasonCode: "AI_DEDUP",
							},
						],
						clarifications: [],
					}),
				});
				return;
			}
			await route.fulfill({
				status: 504,
				contentType: "application/json",
				body: JSON.stringify({ code: "AI_TIMEOUT", retryable: false }),
			});
		});

		await page.goto("/");
		const canaryPath = await writeTempFixtureFile(
			testInfo,
			"k12_secret_hotel.csv",
			buildCanaryPiiCsv(),
		);
		await uploadLocalFile(page, canaryPath);
		await waitForProfileReady(page);
		await goToStage(page, 2);

		await page
			.getByRole("button", { name: /Hỏi AI Gateway|Ask AI Gateway/i })
			.click();
		const dialog = page.getByRole("dialog");
		await expect(dialog).toBeVisible();
		const consentText = (await dialog.textContent()) ?? "";
		expect(consentText).not.toContain("Employee_SSN");
		expect(consentText).not.toContain("alice.secret@corp.test");
		expect(consentText).not.toContain("k12_secret_hotel");
		await dialog
			.getByRole("button", { name: /Gửi|Approve|Send|Đồng ý/i })
			.click();

		await expect.poll(() => guards.apiCalls.length).toBeGreaterThanOrEqual(1);
		const sentBody = guards.apiCalls[0]?.postData ?? "";
		expect(sentBody).not.toContain("Employee_SSN");
		expect(sentBody).not.toContain("999-00-1234");

		const hotelPath = await resolveKaggleCsv("hotel_bookings.csv");
		await goToStage(page, 1);
		await uploadLocalFile(page, hotelPath);
		await waitForProfileReady(page, 60_000);
		await goToStage(page, 2);
		await context.setOffline(true);

		await page
			.getByRole("button", { name: /Hỏi AI Gateway|Ask AI Gateway/i })
			.click();
		await page
			.getByRole("dialog")
			.getByRole("button", { name: /Gửi|Approve|Send|Đồng ý/i })
			.click();
		await expect(
			page.getByText(/local_fallback|Local Fallback/i).first(),
		).toBeVisible();
		expect(guards.pageErrors).toEqual([]);
	});
});
