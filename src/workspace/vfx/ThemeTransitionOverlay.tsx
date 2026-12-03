import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { loadLocalLottie } from "../assets/index.ts";
import type { Locale, ThemeMode } from "../i18n.ts";
import { ArcaneIcon } from "./ArcaneIcon.tsx";
import {
	applySnapshotScrollOffsets,
	type CapturedUiSnapshot,
} from "./captureDomSnapshot.ts";

export interface ThemeTransitionState {
	id: number;
	direction: "to-dark" | "to-light";
	capturedSnapshot?: CapturedUiSnapshot | null;
}

export interface ThemeTransitionOverlayProps {
	transition: ThemeTransitionState | null;
	reducedMotion: boolean;
	locale: Locale;
	onDone: (id: number) => void;
}

/**
 * Dual non-blocking VFX transition overlay:
 * - Light -> Dark: Chibi Ghost appears and pulls dark curtains inward from left & right sides before Dark Mode appears.
 * - Dark -> Light: Real frozen capture of the live Dark UI is sliced cleanly along one diagonal cut and splits to reveal Light Mode behind it.
 */
export function ThemeTransitionOverlay({
	transition,
	reducedMotion,
	onDone,
}: ThemeTransitionOverlayProps) {
	const topLeftHostRef = useRef<HTMLDivElement | null>(null);
	const bottomRightHostRef = useRef<HTMLDivElement | null>(null);
	const ghostLottieRef = useRef<HTMLDivElement | null>(null);
	const [phase, setPhase] = useState<"enter" | "close" | "split" | "fade">(
		"enter",
	);
	const [targetThemeHint, setTargetThemeHint] = useState<ThemeMode>("exorcist");
	const [lottieReady, setLottieReady] = useState(false);

	useLayoutEffect(() => {
		if (transition?.direction !== "to-light" || reducedMotion) {
			return;
		}
		const snap = transition.capturedSnapshot;
		const topLeftEl = topLeftHostRef.current;
		const bottomRightEl = bottomRightHostRef.current;
		if (topLeftEl) {
			topLeftEl.innerHTML = "";
			if (snap?.topLeftNode) {
				topLeftEl.appendChild(snap.topLeftNode);
				applySnapshotScrollOffsets(snap.topLeftNode, snap.scrollOffsets);
			}
		}
		if (bottomRightEl) {
			bottomRightEl.innerHTML = "";
			if (snap?.bottomRightNode) {
				bottomRightEl.appendChild(snap.bottomRightNode);
				applySnapshotScrollOffsets(snap.bottomRightNode, snap.scrollOffsets);
			}
		}
	}, [transition, reducedMotion]);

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

		if (transition.direction === "to-light") {
			const tSplit = window.setTimeout(() => setPhase("split"), 75);
			const tFade = window.setTimeout(() => setPhase("fade"), 620);
			const tDone = window.setTimeout(() => onDone(transition.id), 860);
			return () => {
				window.clearTimeout(tSplit);
				window.clearTimeout(tFade);
				window.clearTimeout(tDone);
			};
		}

		// Light -> Dark: ghost appears ("enter"), pulls curtains shut ("close" @ 130ms -> sealed ~520ms), fades out ("fade" @ 620ms)
		const tClose = window.setTimeout(() => setPhase("close"), 130);
		const tFade = window.setTimeout(() => setPhase("fade"), 620);
		const tDone = window.setTimeout(() => onDone(transition.id), 940);

		let cancelled = false;
		let anim: { destroy: () => void } | null = null;
		const host = ghostLottieRef.current;

		if (
			host &&
			!(window as unknown as { __KN_FORCE_LOTTIE_FALLBACK__?: boolean })
				.__KN_FORCE_LOTTIE_FALLBACK__
		) {
			void (async () => {
				try {
					const [lottieMod, animationData] = await Promise.all([
						import("lottie-web/build/player/lottie_light"),
						loadLocalLottie("ghost-floating"),
					]);
					if (cancelled || !ghostLottieRef.current) return;
					const lottie = lottieMod.default ?? lottieMod;
					ghostLottieRef.current.innerHTML = "";
					anim = lottie.loadAnimation({
						container: ghostLottieRef.current,
						renderer: "svg",
						loop: true,
						autoplay: true,
						animationData,
					});
					setLottieReady(true);
				} catch {
					// Static SVG ghost stays visible cleanly
				}
			})();
		}

		return () => {
			cancelled = true;
			window.clearTimeout(tClose);
			window.clearTimeout(tFade);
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
				<div className="arcane-dark-curtain is-left">
					<span className="arcane-curtain-paw is-left" />
				</div>
				<div className="arcane-dark-curtain is-right">
					<span className="arcane-curtain-paw is-right" />
				</div>

				<div className="arcane-curtain-ghost">
					<div className="arcane-curtain-arm is-left" />
					<div className="arcane-curtain-arm is-right" />
					<div
						ref={ghostLottieRef}
						className="arcane-curtain-ghost-lottie"
						aria-hidden="true"
					/>
					{!lottieReady ? (
						<div className="arcane-curtain-ghost-core">
							<ArcaneIcon name="roam-ghost" size={112} />
						</div>
					) : null}
				</div>
			</div>
		);
	}

	return (
		<div
			data-testid="theme-transition-overlay"
			data-transition-direction="to-light"
			data-transition-phase={phase}
			data-transition-capture={
				transition.capturedSnapshot ? "live-dom" : "fallback"
			}
			data-target-theme="daylight"
			aria-hidden="true"
			className={`arcane-theme-overlay is-to-light phase-${phase}`}
		>
			<div
				ref={topLeftHostRef}
				className="arcane-slash-capture shard-top-left"
				data-testid="slash-shard-top-left"
			/>
			<div
				ref={bottomRightHostRef}
				className="arcane-slash-capture shard-bottom-right"
				data-testid="slash-shard-bottom-right"
			/>
		</div>
	);
}
