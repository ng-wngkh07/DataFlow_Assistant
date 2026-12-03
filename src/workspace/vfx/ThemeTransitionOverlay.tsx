import { useEffect, useRef, useState } from "react";
import { loadLocalLottie } from "../assets/index.ts";
import type { Locale, ThemeMode } from "../i18n.ts";
import { ArcaneIcon } from "./ArcaneIcon.tsx";

export interface ThemeTransitionState {
	id: number;
	direction: "to-dark" | "to-light";
}

export interface ThemeTransitionOverlayProps {
	transition: ThemeTransitionState | null;
	reducedMotion: boolean;
	locale: Locale;
	onDone: (id: number) => void;
}

/**
 * Dual non-blocking VFX transition overlay:
 * - Light -> Dark: Chibi Ghost zooms out and sticks out tongue playfully.
 * - Dark -> Light: Diagonal katana slash splits and drops dark halves cleanly.
 */
export function ThemeTransitionOverlay({
	transition,
	reducedMotion,
	locale,
	onDone,
}: ThemeTransitionOverlayProps) {
	const lottieHostRef = useRef<HTMLDivElement | null>(null);
	const [phase, setPhase] = useState<"enter" | "split" | "fade">("enter");
	const [targetThemeHint, setTargetThemeHint] = useState<ThemeMode>("exorcist");
	const [lottieReady, setLottieReady] = useState(false);

	useEffect(() => {
		if (!transition) return;
		setPhase("enter");
		setLottieReady(false);
		setTargetThemeHint(
			transition.direction === "to-dark" ? "exorcist" : "daylight",
		);

		if (reducedMotion) {
			const quickTimer = window.setTimeout(() => {
				onDone(transition.id);
			}, 160);
			return () => window.clearTimeout(quickTimer);
		}

		const t1 = window.setTimeout(
			() => setPhase("split"),
			transition.direction === "to-light" ? 90 : 280,
		);
		const t2 = window.setTimeout(
			() => setPhase("fade"),
			transition.direction === "to-light" ? 640 : 620,
		);
		const tDone = window.setTimeout(
			() => onDone(transition.id),
			transition.direction === "to-light" ? 860 : 820,
		);

		let cancelled = false;
		let anim: { destroy: () => void } | null = null;
		const host = lottieHostRef.current;

		if (
			host &&
			!(window as unknown as { __KN_FORCE_LOTTIE_FALLBACK__?: boolean })
				.__KN_FORCE_LOTTIE_FALLBACK__
		) {
			void (async () => {
				try {
					const assetId =
						transition.direction === "to-dark" ? "ghost-boo" : "sword-slash";
					const [lottieMod, animationData] = await Promise.all([
						import("lottie-web/build/player/lottie_light"),
						loadLocalLottie(assetId),
					]);
					if (cancelled || !lottieHostRef.current) return;
					const lottie = lottieMod.default ?? lottieMod;
					lottieHostRef.current.innerHTML = "";
					anim = lottie.loadAnimation({
						container: lottieHostRef.current,
						renderer: "svg",
						loop: false,
						autoplay: true,
						animationData,
					});
					setLottieReady(true);
				} catch {
					// Fallback SVG elements remain visible automatically
				}
			})();
		}

		return () => {
			cancelled = true;
			window.clearTimeout(t1);
			window.clearTimeout(t2);
			window.clearTimeout(tDone);
			if (anim) {
				anim.destroy();
				anim = null;
			}
		};
	}, [transition, reducedMotion, onDone]);

	if (!transition) return null;

	if (reducedMotion) {
		return (
			<div
				data-testid="theme-transition-overlay"
				data-transition-direction={transition.direction}
				data-transition-mode="reduced"
				data-target-theme={targetThemeHint}
				aria-hidden="true"
				className="arcane-theme-fade-reduced"
			/>
		);
	}

	if (transition.direction === "to-dark") {
		return (
			<div
				data-testid="theme-transition-overlay"
				data-transition-direction="to-dark"
				data-transition-phase={phase}
				data-target-theme="exorcist"
				aria-hidden="true"
				className={`arcane-theme-overlay is-to-dark phase-${phase}`}
			>
				<div className="arcane-boo-backdrop" />
				<div className="arcane-boo-stage">
					<div className="arcane-boo-ring" />
					<div
						ref={lottieHostRef}
						className="arcane-boo-lottie"
						aria-hidden="true"
					/>
					{!lottieReady ? (
						<div className="arcane-boo-chibi-core">
							<ArcaneIcon name="ghost-tongue" size={140} />
							<span className="arcane-boo-blep" aria-hidden="true">
								BLEP!
							</span>
						</div>
					) : null}
					<p className="arcane-boo-caption">
						{locale === "vi"
							? "Hóa Midnight Ectoplasm!"
							: "Midnight Ectoplasm!"}
					</p>
				</div>
			</div>
		);
	}

	return (
		<div
			data-testid="theme-transition-overlay"
			data-transition-direction="to-light"
			data-transition-phase={phase}
			data-target-theme="daylight"
			aria-hidden="true"
			className={`arcane-theme-overlay is-to-light phase-${phase}`}
		>
			<div className="arcane-slash-shard shard-top-left" />
			<div className="arcane-slash-shard shard-bottom-right" />
			<div className="arcane-slash-beam" />
			<div
				ref={lottieHostRef}
				className="arcane-slash-lottie"
				aria-hidden="true"
			/>
		</div>
	);
}
