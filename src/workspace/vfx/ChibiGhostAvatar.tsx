import { useEffect, useRef, useState } from "react";
import { type LottieAssetId, loadLocalLottie } from "../assets/index.ts";
import { ArcaneIcon } from "./ArcaneIcon.tsx";

export interface ChibiGhostAvatarProps {
	variant?: "logo" | "floating" | "spirit" | "boo";
	size?: number;
	reducedMotion?: boolean;
	className?: string;
	label?: string;
}

const VARIANT_TO_LOTTIE: Record<
	NonNullable<ChibiGhostAvatarProps["variant"]>,
	LottieAssetId
> = {
	logo: "ghost-witch-logo",
	floating: "ghost-floating",
	spirit: "ghost-spirit",
	boo: "ghost-boo",
};

/**
 * Renders local chibi ghost Lottie animations with an automatic crisp SVG fallback
 * when offline chunks fail to decode or under reduced motion.
 */
export function ChibiGhostAvatar({
	variant = "floating",
	size = 36,
	reducedMotion = false,
	className = "",
	label,
}: ChibiGhostAvatarProps) {
	const hostRef = useRef<HTMLDivElement | null>(null);
	const [rendererKind, setRendererKind] = useState<"fallback" | "lottie">(
		"fallback",
	);

	useEffect(() => {
		let cancelled = false;
		let anim: {
			destroy: () => void;
			goToAndStop?: (v: number, f?: boolean) => void;
		} | null = null;
		const host = hostRef.current;
		if (!host || reducedMotion) {
			setRendererKind("fallback");
			return;
		}
		if (
			(window as unknown as { __KN_FORCE_LOTTIE_FALLBACK__?: boolean })
				.__KN_FORCE_LOTTIE_FALLBACK__
		) {
			setRendererKind("fallback");
			return;
		}

		void (async () => {
			try {
				const [lottieMod, animationData] = await Promise.all([
					import("lottie-web/build/player/lottie_light"),
					loadLocalLottie(VARIANT_TO_LOTTIE[variant]),
				]);
				if (cancelled || !hostRef.current) return;
				const lottie = lottieMod.default ?? lottieMod;
				hostRef.current.innerHTML = "";
				const instance = lottie.loadAnimation({
					container: hostRef.current,
					renderer: "svg",
					loop: variant !== "boo",
					autoplay: true,
					animationData,
					rendererSettings: {
						preserveAspectRatio: "xMidYMid meet",
					},
				});
				anim = instance;
				setRendererKind("lottie");
			} catch {
				if (!cancelled) {
					setRendererKind("fallback");
				}
			}
		})();

		return () => {
			cancelled = true;
			if (anim) {
				anim.destroy();
				anim = null;
			}
		};
	}, [variant, reducedMotion]);

	const innerContent = (
		<>
			<div
				ref={hostRef}
				className="arcane-chibi-lottie-host"
				style={{
					width: size,
					height: size,
					display: rendererKind === "lottie" ? "block" : "none",
				}}
			/>
			{rendererKind === "fallback" ? (
				variant === "logo" ? (
					<svg
						viewBox="0 0 64 64"
						width={size}
						height={size}
						fill="none"
						aria-hidden="true"
						className="arcane-ghost-svg-fallback"
					>
						<circle
							cx="32"
							cy="32"
							r="29"
							fill="rgba(157, 78, 221, 0.22)"
							stroke="var(--color-accent)"
							strokeWidth="2"
						/>
						<path
							d="M17 34c0-9.4 6.7-17 15-17s15 7.6 15 17v12c0 2.3-2.7 3.6-4.6 2.1l-2.6-2a3.3 3.3 0 0 0-4.2 0l-1.6 1.3a3.3 3.3 0 0 1-4.2 0l-1.6-1.3a3.3 3.3 0 0 0-4.2 0l-2.6 2c-1.9 1.5-4.6.2-4.6-2.1V34z"
							fill="#F4F3FF"
						/>
						<path
							d="M19 20.5c3.8-5.4 8.8-8.3 13-8.3s9.2 2.9 13 8.3c-4.3 2.5-8.7 3.5-13 3.5s-8.7-1-13-3.5z"
							fill="#9D4EDD"
						/>
						<circle cx="26" cy="33" r="2.9" fill="#1E1836" />
						<circle cx="38" cy="33" r="2.9" fill="#1E1836" />
						<circle cx="25.2" cy="32" r="1.1" fill="#2DD4BF" />
						<circle cx="37.2" cy="32" r="1.1" fill="#2DD4BF" />
						<path d="M29.6 38c.6 3.2 4.2 3.2 4.8 0z" fill="#F472B6" />
						<circle cx="50" cy="15" r="2.6" fill="#2DD4BF" />
					</svg>
				) : (
					<ArcaneIcon name="ghost-tongue" size={size} />
				)
			) : null}
		</>
	);

	if (label) {
		return (
			<span
				data-testid={`chibi-ghost-${variant}`}
				data-renderer={rendererKind}
				role="img"
				aria-label={label}
				className={`arcane-chibi-ghost ${reducedMotion ? "is-reduced" : ""} ${className}`.trim()}
				style={{ width: size, height: size }}
			>
				{innerContent}
			</span>
		);
	}

	return (
		<span
			data-testid={`chibi-ghost-${variant}`}
			data-renderer={rendererKind}
			aria-hidden="true"
			className={`arcane-chibi-ghost ${reducedMotion ? "is-reduced" : ""} ${className}`.trim()}
			style={{ width: size, height: size }}
		>
			{innerContent}
		</span>
	);
}
