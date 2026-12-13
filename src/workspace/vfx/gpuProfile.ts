export type GpuTier = "low" | "medium" | "high" | "ultra";

export interface VfxGpuProfile {
	tier: GpuTier;
	gpuName: string;
	maxDpr: number;
	antialias: boolean;
	enableWebGl: boolean;
}

const TIER_PRESETS: Record<GpuTier, Omit<VfxGpuProfile, "tier" | "gpuName">> = {
	low: {
		maxDpr: 1.0,
		antialias: false,
		enableWebGl: false,
	},
	medium: {
		maxDpr: 1.25,
		antialias: true,
		enableWebGl: true,
	},
	high: {
		maxDpr: 1.5,
		antialias: true,
		enableWebGl: true,
	},
	ultra: {
		maxDpr: 2.0,
		antialias: true,
		enableWebGl: true,
	},
};

/**
 * Hardware-adaptive GPU tier detector (shared pattern with Cloud Garden gpuProfile.ts).
 * Software renderers and low-spec devices fall back cleanly to 2D Lottie/SVG so the DataGrid stays smooth.
 */
export function detectVfxGpuProfile(
	gl?: WebGLRenderingContext | WebGL2RenderingContext | null,
): VfxGpuProfile {
	let gpuName = "Standard GPU";
	let maxTex = 4096;

	if (gl) {
		try {
			const dbg = gl.getExtension("WEBGL_debug_renderer_info");
			if (dbg) {
				const rendererStr = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
				if (typeof rendererStr === "string" && rendererStr.trim()) {
					gpuName = rendererStr.trim();
				}
			}
			const paramTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
			if (typeof paramTex === "number" && paramTex > 0) {
				maxTex = paramTex;
			}
		} catch {
			// Ignore restricted WebGL debug extension
		}
	}

	const lower = gpuName.toLowerCase();
	const cores =
		typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4;
	const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;

	const isSoftware =
		lower.includes("swiftshader") ||
		lower.includes("llvmpipe") ||
		lower.includes("basic render");
	const isDiscreteOrAppleSilicon =
		lower.includes("rtx") ||
		lower.includes("gtx") ||
		lower.includes("radeon rx") ||
		lower.includes("apple m1") ||
		lower.includes("apple m2") ||
		lower.includes("apple m3") ||
		lower.includes("apple m4") ||
		lower.includes("apple m5");

	let tier: GpuTier = "medium";
	if (isSoftware) {
		tier = "low";
	} else if (
		(isDiscreteOrAppleSilicon && maxTex >= 16384 && cores >= 8) ||
		(lower.includes("rtx") && maxTex >= 16384)
	) {
		tier = "ultra";
	} else if (
		isDiscreteOrAppleSilicon ||
		(maxTex >= 8192 && cores >= 6 && dpr >= 1.5)
	) {
		tier = "high";
	} else if (maxTex >= 4096 && cores >= 4) {
		tier = "medium";
	} else {
		tier = "low";
	}

	return {
		tier,
		gpuName,
		...TIER_PRESETS[tier],
	};
}
