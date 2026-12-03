import arcaneNightSkyUrl from "./backgrounds/arcane-night-sky.jpg?url";
import allSeeingEyeUrl from "./icons/all-seeing-eye.svg?url";
import cauldronUrl from "./icons/cauldron.svg?url";
import crystalBallUrl from "./icons/crystal-ball.svg?url";
import crystalEyeUrl from "./icons/crystal-eye.svg?url";
import crystalWandUrl from "./icons/crystal-wand.svg?url";
import dragonBreathUrl from "./icons/dragon-breath.svg?url";
import dragonFaceUrl from "./icons/dragon-face.svg?url";
import floatingGhostUrl from "./icons/floating-ghost.svg?url";
import ghostTongueUrl from "./icons/ghost-tongue.svg?url";
import magicPotionUrl from "./icons/magic-potion.svg?url";
import magicShieldUrl from "./icons/magic-shield.svg?url";
import powerLightningUrl from "./icons/power-lightning.svg?url";
import roamGhostUrl from "./icons/roam-ghost.svg?url";
import scrollUnfurledUrl from "./icons/scroll-unfurled.svg?url";
import solarCopyUrl from "./icons/solar-copy.svg?url";
import solarMoonUrl from "./icons/solar-moon.svg?url";
import solarSparklesUrl from "./icons/solar-sparkles.svg?url";
import solarSunUrl from "./icons/solar-sun.svg?url";
import solarWandUrl from "./icons/solar-wand.svg?url";
import sparklesUrl from "./icons/sparkles.svg?url";
import swordSliceUrl from "./icons/sword-slice.svg?url";
import trashCanUrl from "./icons/trash-can.svg?url";
import zombieArcaneGirlUrl from "./icons/zombie-arcane-girl.svg?url";
import zombieChibiUrl from "./icons/zombie-chibi.svg?url";
import zombieClassicUrl from "./icons/zombie-classic.svg?url";
import zombieMummyUrl from "./icons/zombie-mummy.svg?url";
import zombieRockerUrl from "./icons/zombie-rocker.svg?url";
import zombieShamblerUrl from "./icons/zombie-shambler.svg?url";
import zombieSuitUrl from "./icons/zombie-suit.svg?url";

export type ArcaneIconId =
	| "all-seeing-eye"
	| "cauldron"
	| "crystal-ball"
	| "crystal-eye"
	| "crystal-wand"
	| "dragon-breath"
	| "dragon-face"
	| "floating-ghost"
	| "ghost-tongue"
	| "magic-potion"
	| "magic-shield"
	| "power-lightning"
	| "roam-ghost"
	| "scroll-unfurled"
	| "solar-copy"
	| "solar-moon"
	| "solar-sparkles"
	| "solar-sun"
	| "solar-wand"
	| "sparkles"
	| "sword-slice"
	| "trash-can"
	| "zombie-arcane-girl"
	| "zombie-chibi"
	| "zombie-classic"
	| "zombie-mummy"
	| "zombie-rocker"
	| "zombie-shambler"
	| "zombie-suit";

export interface ArcaneIconMeta {
	url: string;
	multicolor: boolean;
}

export const ARCANE_ICONS: Record<ArcaneIconId, ArcaneIconMeta> = {
	"all-seeing-eye": { url: allSeeingEyeUrl, multicolor: false },
	cauldron: { url: cauldronUrl, multicolor: false },
	"crystal-ball": { url: crystalBallUrl, multicolor: false },
	"crystal-eye": { url: crystalEyeUrl, multicolor: false },
	"crystal-wand": { url: crystalWandUrl, multicolor: false },
	"dragon-breath": { url: dragonBreathUrl, multicolor: false },
	"dragon-face": { url: dragonFaceUrl, multicolor: true },
	"floating-ghost": { url: floatingGhostUrl, multicolor: false },
	"ghost-tongue": { url: ghostTongueUrl, multicolor: true },
	"magic-potion": { url: magicPotionUrl, multicolor: false },
	"magic-shield": { url: magicShieldUrl, multicolor: false },
	"power-lightning": { url: powerLightningUrl, multicolor: false },
	"roam-ghost": { url: roamGhostUrl, multicolor: true },
	"scroll-unfurled": { url: scrollUnfurledUrl, multicolor: false },
	"solar-copy": { url: solarCopyUrl, multicolor: false },
	"solar-moon": { url: solarMoonUrl, multicolor: false },
	"solar-sparkles": { url: solarSparklesUrl, multicolor: false },
	"solar-sun": { url: solarSunUrl, multicolor: false },
	"solar-wand": { url: solarWandUrl, multicolor: false },
	sparkles: { url: sparklesUrl, multicolor: true },
	"sword-slice": { url: swordSliceUrl, multicolor: false },
	"trash-can": { url: trashCanUrl, multicolor: false },
	"zombie-arcane-girl": { url: zombieArcaneGirlUrl, multicolor: true },
	"zombie-chibi": { url: zombieChibiUrl, multicolor: true },
	"zombie-classic": { url: zombieClassicUrl, multicolor: true },
	"zombie-mummy": { url: zombieMummyUrl, multicolor: false },
	"zombie-rocker": { url: zombieRockerUrl, multicolor: true },
	"zombie-shambler": { url: zombieShamblerUrl, multicolor: false },
	"zombie-suit": { url: zombieSuitUrl, multicolor: true },
};

export type LottieAssetId =
	| "dragon-jaw"
	| "ghost-boo"
	| "ghost-floating"
	| "ghost-moon-bat"
	| "ghost-spirit"
	| "ghost-witch-logo"
	| "sparkles-arcane"
	| "star-burst"
	| "sword-energy"
	| "sword-slash"
	| "tongue-playful"
	| "zombie-dragon-chibi";

type LottieLoader = () => Promise<{ default: Record<string, unknown> }>;

const LOTTIE_LOADERS: Record<LottieAssetId, LottieLoader> = {
	"dragon-jaw": () =>
		import("./lottie/dragon-jaw.json") as Promise<{
			default: Record<string, unknown>;
		}>,
	"ghost-boo": () =>
		import("./lottie/ghost-boo.json") as Promise<{
			default: Record<string, unknown>;
		}>,
	"ghost-floating": () =>
		import("./lottie/ghost-floating.json") as Promise<{
			default: Record<string, unknown>;
		}>,
	"ghost-moon-bat": () =>
		import("./lottie/ghost-moon-bat.json") as Promise<{
			default: Record<string, unknown>;
		}>,
	"ghost-spirit": () =>
		import("./lottie/ghost-spirit.json") as Promise<{
			default: Record<string, unknown>;
		}>,
	"ghost-witch-logo": () =>
		import("./lottie/ghost-witch-logo.json") as Promise<{
			default: Record<string, unknown>;
		}>,
	"sparkles-arcane": () =>
		import("./lottie/sparkles-arcane.json") as Promise<{
			default: Record<string, unknown>;
		}>,
	"star-burst": () =>
		import("./lottie/star-burst.json") as Promise<{
			default: Record<string, unknown>;
		}>,
	"sword-energy": () =>
		import("./lottie/sword-energy.json") as Promise<{
			default: Record<string, unknown>;
		}>,
	"sword-slash": () =>
		import("./lottie/sword-slash.json") as Promise<{
			default: Record<string, unknown>;
		}>,
	"tongue-playful": () =>
		import("./lottie/tongue-playful.json") as Promise<{
			default: Record<string, unknown>;
		}>,
	"zombie-dragon-chibi": () =>
		import("./lottie/zombie-dragon-chibi.json") as Promise<{
			default: Record<string, unknown>;
		}>,
};

const lottieCache = new Map<LottieAssetId, Record<string, unknown>>();

/** Lazy-load and cache a local Lottie JSON animation payload without network access. */
export async function loadLocalLottie(
	id: LottieAssetId,
): Promise<Record<string, unknown>> {
	const cached = lottieCache.get(id);
	if (cached) return cached;
	const mod = await LOTTIE_LOADERS[id]();
	const data = mod.default ?? (mod as unknown as Record<string, unknown>);
	lottieCache.set(id, data);
	return data;
}

export type ModelAssetId = "zombie-dragon" | "ghost-armature";

const MODEL_LOADERS: Record<ModelAssetId, () => Promise<{ default: string }>> =
	{
		"zombie-dragon": () => import("./models/zombie-dragon.glb"),
		"ghost-armature": () => import("./models/ghost-armature.glb"),
	};

/** Lazy-resolve a local GLB asset URL bundled into Vite output. */
export async function loadLocalModelUrl(id: ModelAssetId): Promise<string> {
	const mod = await MODEL_LOADERS[id]();
	return mod.default;
}

export const LOCAL_BACKGROUNDS = {
	"night-sky": arcaneNightSkyUrl,
} as const;
