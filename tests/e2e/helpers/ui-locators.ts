import {
	type Download,
	expect,
	type Locator,
	type Page,
} from "@playwright/test";

interface CapturedApiRequest {
	url: string;
	method: string;
	headers: Record<string, string>;
	postData: string | null;
}

export interface NetworkAndErrorGuards {
	externalRequests: string[];
	apiCalls: CapturedApiRequest[];
	consoleErrors: string[];
	pageErrors: string[];
	failedRequests: string[];
}

export function attachNetworkAndErrorGuards(page: Page): NetworkAndErrorGuards {
	const state: NetworkAndErrorGuards = {
		externalRequests: [],
		apiCalls: [],
		consoleErrors: [],
		pageErrors: [],
		failedRequests: [],
	};

	const origin = new URL(
		process.env.DATAFLOW_E2E_BASE_URL || "http://127.0.0.1:5173",
	).origin;
	page.on("request", (req) => {
		const url = req.url();
		if (
			new URL(url).origin !== origin &&
			!url.startsWith("blob:") &&
			!url.startsWith("data:")
		) {
			state.externalRequests.push(url);
		}
		if (url.includes("/api/plan") || url.includes("/api/suggest")) {
			state.apiCalls.push({
				url,
				method: req.method(),
				headers: req.headers(),
				postData: req.postData(),
			});
		}
	});

	page.on("requestfailed", (req) => {
		state.failedRequests.push(
			`${req.method()} ${req.url()} (${req.failure()?.errorText ?? "failed"})`,
		);
	});

	page.on("console", (msg) => {
		if (msg.type() === "error") {
			state.consoleErrors.push(msg.text());
		}
	});

	page.on("pageerror", (err) => {
		state.pageErrors.push(err.message);
	});

	return state;
}

export async function assertZeroHorizontalOverflow(
	page: Page,
	width: number,
	height: number,
): Promise<void> {
	await page.setViewportSize({ width, height });
	await page.waitForTimeout(100);
	const metrics = await page.evaluate(() => ({
		scrollWidth: document.documentElement.scrollWidth,
		innerWidth: window.innerWidth,
	}));
	expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth);
}

export async function inspectMotionStyles(page: Page): Promise<{
	hasMotionTokens: boolean;
	hasKeyframes: boolean;
	maxAnimatedDurationMs: number;
}> {
	return page.evaluate(() => {
		const rootStyle = getComputedStyle(document.documentElement);
		const tokenProps = [
			"--motion-fast",
			"--motion-base",
			"--motion-slow",
			"--duration-fast",
			"--duration-base",
		];
		const hasMotionTokens = tokenProps.some(
			(p) => rootStyle.getPropertyValue(p).trim().length > 0,
		);
		let hasKeyframes = false;
		for (const sheet of Array.from(document.styleSheets)) {
			try {
				for (const rule of Array.from(sheet.cssRules)) {
					if (rule.type === CSSRule.KEYFRAMES_RULE) {
						hasKeyframes = true;
						break;
					}
				}
			} catch {
				// Ignore cross-origin stylesheet restrictions if any
			}
			if (hasKeyframes) break;
		}
		const animatedEls = Array.from(
			document.querySelectorAll(
				".df-flow-node, .df-btn-primary, [data-testid='health-score']",
			),
		);
		let maxAnimatedDurationMs = 0;
		for (const el of animatedEls) {
			const cs = getComputedStyle(el);
			for (const val of cs.transitionDuration.split(",")) {
				const num = Number.parseFloat(val);
				if (!Number.isNaN(num)) {
					const ms = val.trim().endsWith("ms") ? num : num * 1000;
					if (ms > maxAnimatedDurationMs) maxAnimatedDurationMs = ms;
				}
			}
			for (const val of cs.animationDuration.split(",")) {
				const num = Number.parseFloat(val);
				if (!Number.isNaN(num)) {
					const ms = val.trim().endsWith("ms") ? num : num * 1000;
					if (ms > maxAnimatedDurationMs) maxAnimatedDurationMs = ms;
				}
			}
		}
		return { hasMotionTokens, hasKeyframes, maxAnimatedDurationMs };
	});
}

export async function getComputedThemeTokens(page: Page): Promise<{
	themeAttr: string | null;
	bgCanvas: string;
	bgSurface: string;
	textPrimary: string;
	bgRowHover: string;
}> {
	return page.evaluate(() => {
		const html = document.documentElement;
		const cs = getComputedStyle(html);
		return {
			themeAttr: html.getAttribute("data-theme"),
			bgCanvas: cs.getPropertyValue("--bg-canvas").trim(),
			bgSurface: cs.getPropertyValue("--bg-surface").trim(),
			textPrimary: cs.getPropertyValue("--text-primary").trim(),
			bgRowHover: cs.getPropertyValue("--bg-row-hover").trim(),
		};
	});
}

export async function uploadLocalFile(
	page: Page,
	filePath: string,
): Promise<void> {
	await page.getByTestId("file-input").setInputFiles(filePath);
}

export async function waitForProfileReady(
	page: Page,
	timeoutMs = 20_000,
): Promise<void> {
	await expect(page.getByTestId("health-score")).toBeVisible({
		timeout: timeoutMs,
	});
}

export async function goToStage(
	page: Page,
	stageNum: 1 | 2 | 3 | 4,
): Promise<void> {
	const nav = page.getByRole("navigation", { name: "Workspace stages" });
	await nav
		.getByRole("button")
		.nth(stageNum - 1)
		.click();
}

export async function runPreviewApproveVerify(
	page: Page,
	timeoutMs = 30_000,
): Promise<void> {
	await page.getByTestId("btn-preview").click();
	await expect(page.getByTestId("preview-counts")).toBeVisible({
		timeout: timeoutMs,
	});
	await expect(page.getByTestId("btn-approve")).toBeEnabled({
		timeout: timeoutMs,
	});
	await page.getByTestId("btn-approve").click();
	await expect(page.getByTestId("btn-run-verify")).toBeEnabled({
		timeout: 10_000,
	});
	await page.getByTestId("btn-run-verify").click();
	await expect(page.getByTestId("verified-row-count")).toBeVisible({
		timeout: timeoutMs,
	});
}

export async function captureDownload(
	page: Page,
	trigger: Locator,
): Promise<Download> {
	const downloadPromise = page.waitForEvent("download");
	await trigger.click();
	return downloadPromise;
}

export async function fillNlAndAnalyze(
	page: Page,
	promptText: string,
): Promise<void> {
	const box = page.getByTestId("nl-intent-input");
	await expect(box).toBeVisible();
	await box.fill(promptText);
	await page.getByTestId("nl-analyze-btn").click();
}

export async function openColumnMenu(
	page: Page,
	columnId: string,
): Promise<Locator> {
	await page.getByTestId(`col-menu-btn-${columnId}`).click();
	const popover = page.getByTestId(`col-menu-popover-${columnId}`);
	await expect(popover).toBeVisible();
	return popover;
}

export function getStage1NlGoalBar(page: Page): Locator {
	return page
		.getByTestId("stage1-nl-input")
		.or(
			page.getByPlaceholder(
				/goal|mô tả mục tiêu|tạo cột|create column|cleaning goal/i,
			),
		)
		.first();
}

export function getBlueprintMiniDag(page: Page): Locator {
	return page
		.getByTestId("blueprint-mini-dag")
		.or(page.getByRole("region", { name: /blueprint|workflow preview/i }))
		.first();
}

export function getStatusFaultBanner(page: Page): Locator {
	return page.getByRole("status").first();
}

export function getDataGridRoot(page: Page): Locator {
	return page.getByRole("grid").first();
}
