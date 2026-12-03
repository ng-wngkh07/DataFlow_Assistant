import { useEffect, useRef, useState } from "react";
import { ArcaneIcon } from "./ArcaneIcon.tsx";

export interface RoamGhostCompanionProps {
	reducedMotion: boolean;
}

/**
 * Interactive floating Chibi Ghost companion:
 * - Follows user pointer smoothly when mouse moves (`follow` mode).
 * - Switches to smooth organic random patrol across the viewport after brief idle (`wander` mode).
 * - Automatically pauses RAF when tab is hidden or reducedMotion is active.
 */
export function RoamGhostCompanion({ reducedMotion }: RoamGhostCompanionProps) {
	const ghostRef = useRef<HTMLDivElement | null>(null);
	const [mode, setMode] = useState<"wander" | "follow">("wander");
	const modeRef = useRef<"wander" | "follow">("wander");

	useEffect(() => {
		const el = ghostRef.current;
		if (!el || reducedMotion || typeof window === "undefined") return;

		let rafId: number | null = null;
		const w = () => Math.max(240, window.innerWidth);
		const h = () => Math.max(240, window.innerHeight);

		let posX = Math.round(w() * 0.78);
		let posY = Math.round(h() * 0.22);
		let targetX = posX;
		let targetY = posY;
		let lastPointerX = posX;
		let lastPointerY = posY;
		let lastMoveAt = 0;
		let nextWanderAt = 0;
		let seed = 1.7;

		const pickWanderTarget = (now: number) => {
			seed = (seed * 9301 + 49297) % 233280;
			const rx = (seed % 1000) / 1000;
			seed = (seed * 9301 + 49297) % 233280;
			const ry = (seed % 1000) / 1000;
			const marginX = 76;
			const marginY = 82;
			targetX = marginX + rx * Math.max(40, w() - marginX * 2);
			targetY = marginY + ry * Math.max(40, h() - marginY * 2);
			// Calm long pauses (8.5s - 13.5s) so screen motion stays unobtrusive
			nextWanderAt = now + 8500 + (seed % 5000);
		};

		const setBehaviorMode = (next: "wander" | "follow") => {
			if (modeRef.current !== next) {
				modeRef.current = next;
				setMode(next);
			}
		};

		const onPointerMove = (e: PointerEvent) => {
			const nextTx = Math.min(w() - 36, Math.max(20, e.clientX + 28));
			const nextTy = Math.min(h() - 40, Math.max(36, e.clientY - 26));
			lastMoveAt = performance.now();
			setBehaviorMode("follow");
			if (Math.hypot(nextTx - lastPointerX, nextTy - lastPointerY) < 12) {
				return;
			}
			lastPointerX = nextTx;
			lastPointerY = nextTy;
			targetX = nextTx;
			targetY = nextTy;
		};

		const tick = (now: number) => {
			rafId = null;
			if (document.visibilityState === "hidden") return;

			const idleMs = now - lastMoveAt;
			if (lastMoveAt === 0 || idleMs > 3200) {
				setBehaviorMode("wander");
				const dx = targetX - posX;
				const dy = targetY - posY;
				if (now >= nextWanderAt && Math.hypot(dx, dy) < 28) {
					pickWanderTarget(now);
				} else if (now >= nextWanderAt + 4000) {
					pickWanderTarget(now);
				}
			}

			const speed = modeRef.current === "follow" ? 0.042 : 0.011;
			const dx = targetX - posX;
			const dy = targetY - posY;
			posX += dx * speed;
			posY += dy * speed;

			const floatBob = Math.sin(now * 0.0016) * 3.2;
			const facing = dx >= -0.6 ? 1 : -1;
			const tiltDeg = Math.max(-7, Math.min(7, dx * 0.08));

			el.style.transform = `translate3d(${posX.toFixed(1)}px, ${(posY + floatBob).toFixed(1)}px, 0) scaleX(${facing}) rotate(${tiltDeg.toFixed(1)}deg)`;
			rafId = window.requestAnimationFrame(tick);
		};

		const onVisibility = () => {
			if (document.visibilityState === "visible" && rafId === null) {
				rafId = window.requestAnimationFrame(tick);
			} else if (document.visibilityState === "hidden" && rafId !== null) {
				window.cancelAnimationFrame(rafId);
				rafId = null;
			}
		};

		window.addEventListener("pointermove", onPointerMove, { passive: true });
		document.addEventListener("visibilitychange", onVisibility);
		pickWanderTarget(performance.now());
		rafId = window.requestAnimationFrame(tick);

		return () => {
			window.removeEventListener("pointermove", onPointerMove);
			document.removeEventListener("visibilitychange", onVisibility);
			if (rafId !== null) window.cancelAnimationFrame(rafId);
		};
	}, [reducedMotion]);

	if (reducedMotion) return null;

	return (
		<div
			className="arcane-roam-ghost-layer"
			data-testid="roam-ghost-companion"
			data-roam-mode={mode}
			aria-hidden="true"
		>
			<div ref={ghostRef} className="arcane-roam-ghost">
				<ArcaneIcon name="roam-ghost" size={28} />
			</div>
		</div>
	);
}
