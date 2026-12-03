import {
	forwardRef,
	useCallback,
	useEffect,
	useImperativeHandle,
	useRef,
	useState,
} from "react";
import type { ThemeMode } from "../i18n.ts";

export interface VfxOverlayHandle {
	triggerSlash: () => void;
	triggerBurst: (x: number, y: number, color?: string) => void;
}

export interface VfxOverlayCanvasProps {
	theme: ThemeMode;
	reducedMotion: boolean;
}

interface PooledParticle {
	active: boolean;
	kind: "star" | "spark";
	x: number;
	y: number;
	vx: number;
	vy: number;
	size: number;
	rot: number;
	vRot: number;
	age: number;
	maxAge: number;
	color: string;
}

interface SlashState {
	active: boolean;
	age: number;
	duration: number;
}

const STAR_POOL_SIZE = 36;
const SPARK_POOL_SIZE = 44;

const DARK_COLORS = ["#F472B6", "#2DD4BF", "#9D4EDD", "#FBBF24"];
const LIGHT_COLORS = ["#DB2777", "#0D9488", "#7C3AED", "#D97706"];

function drawFourPointStar(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	r: number,
	rot: number,
	alpha: number,
	color: string,
) {
	ctx.save();
	ctx.translate(x, y);
	ctx.rotate(rot);
	ctx.globalAlpha = alpha;
	ctx.fillStyle = color;
	ctx.shadowBlur = 10;
	ctx.shadowColor = color;
	ctx.beginPath();
	const inner = r * 0.34;
	for (let i = 0; i < 8; i += 1) {
		const angle = (i * Math.PI) / 4;
		const rad = i % 2 === 0 ? r : inner;
		const px = Math.cos(angle) * rad;
		const py = Math.sin(angle) * rad;
		if (i === 0) ctx.moveTo(px, py);
		else ctx.lineTo(px, py);
	}
	ctx.closePath();
	ctx.fill();
	ctx.restore();
}

/**
 * Single fullscreen Canvas VFX overlay using fixed object pools.
 * Stops RAF cleanly when idle or hidden, and suspends automatically under reducedMotion.
 */
export const VfxOverlayCanvas = forwardRef<
	VfxOverlayHandle,
	VfxOverlayCanvasProps
>(function VfxOverlayCanvas({ theme, reducedMotion }, ref) {
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const themeRef = useRef<ThemeMode>(theme);
	const reducedRef = useRef<boolean>(reducedMotion);
	const [starCountDebug, setStarCountDebug] = useState(0);

	themeRef.current = theme;
	reducedRef.current = reducedMotion;

	const starsRef = useRef<PooledParticle[]>(
		Array.from({ length: STAR_POOL_SIZE }, () => ({
			active: false,
			kind: "star",
			x: 0,
			y: 0,
			vx: 0,
			vy: 0,
			size: 6,
			rot: 0,
			vRot: 0,
			age: 0,
			maxAge: 0.45,
			color: DARK_COLORS[0] ?? "#F472B6",
		})),
	);
	const sparksRef = useRef<PooledParticle[]>(
		Array.from({ length: SPARK_POOL_SIZE }, () => ({
			active: false,
			kind: "spark",
			x: 0,
			y: 0,
			vx: 0,
			vy: 0,
			size: 3,
			rot: 0,
			vRot: 0,
			age: 0,
			maxAge: 0.55,
			color: "#2DD4BF",
		})),
	);
	const starCursorRef = useRef(0);
	const sparkCursorRef = useRef(0);
	const slashRef = useRef<SlashState>({
		active: false,
		age: 0,
		duration: 0.52,
	});
	const rafIdRef = useRef<number | null>(null);
	const lastTimeRef = useRef<number>(0);
	const lastSpawnPosRef = useRef<{ x: number; y: number; t: number }>({
		x: -999,
		y: -999,
		t: 0,
	});

	const ensureRunningRef = useRef<() => void>(() => {});

	const spawnStar = useCallback(
		(x: number, y: number, colorOverride?: string) => {
			if (reducedRef.current) return;
			const palette =
				themeRef.current === "exorcist" ? DARK_COLORS : LIGHT_COLORS;
			const idx = starCursorRef.current % STAR_POOL_SIZE;
			starCursorRef.current = idx + 1;
			const p = starsRef.current[idx];
			if (!p) return;
			const angle = ((idx * 47) % 360) * (Math.PI / 180);
			p.active = true;
			p.x = x;
			p.y = y;
			p.vx = Math.cos(angle) * 26;
			p.vy = Math.sin(angle) * 26 - 18;
			p.size = 5.5 + (idx % 4) * 1.4;
			p.rot = angle;
			p.vRot = idx % 2 === 0 ? 3.2 : -3.2;
			p.age = 0;
			p.maxAge = 0.44 + (idx % 3) * 0.08;
			p.color = colorOverride ?? palette[idx % palette.length] ?? "#F472B6";
			ensureRunningRef.current();
		},
		[],
	);

	const spawnSlashSparks = useCallback(() => {
		if (reducedRef.current) return;
		const w = window.innerWidth;
		const h = window.innerHeight;
		slashRef.current = { active: true, age: 0, duration: 0.52 };
		const colors = ["#F4F3FF", "#2DD4BF", "#9D4EDD", "#FBBF24", "#F472B6"];
		for (let i = 0; i < SPARK_POOL_SIZE; i += 1) {
			const idx = (sparkCursorRef.current + i) % SPARK_POOL_SIZE;
			const p = sparksRef.current[idx];
			if (!p) continue;
			const t = i / SPARK_POOL_SIZE;
			const sx = w * (1 - t);
			const sy = h * t;
			const spread = ((i % 7) - 3) * 34;
			p.active = true;
			p.x = sx;
			p.y = sy;
			p.vx = -220 + spread;
			p.vy = 180 + spread * 0.9;
			p.size = 3 + (i % 4) * 1.5;
			p.rot = 0.8;
			p.vRot = (i % 2 === 0 ? 1 : -1) * 6;
			p.age = 0;
			p.maxAge = 0.42 + (i % 5) * 0.06;
			p.color = colors[i % colors.length] ?? "#2DD4BF";
		}
		sparkCursorRef.current =
			(sparkCursorRef.current + SPARK_POOL_SIZE) % SPARK_POOL_SIZE;
		ensureRunningRef.current();
	}, []);

	useImperativeHandle(
		ref,
		() => ({
			triggerSlash: () => {
				spawnSlashSparks();
			},
			triggerBurst: (x: number, y: number, color?: string) => {
				for (let i = 0; i < 6; i += 1) {
					spawnStar(x + (i - 2.5) * 5, y + ((i % 3) - 1) * 5, color);
				}
			},
		}),
		[spawnSlashSparks, spawnStar],
	);

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		const ctx = canvas.getContext("2d", { alpha: true });
		if (!ctx) return;

		const resize = () => {
			const dpr = Math.min(window.devicePixelRatio || 1, 2);
			const w = window.innerWidth;
			const h = window.innerHeight;
			canvas.width = Math.max(1, Math.floor(w * dpr));
			canvas.height = Math.max(1, Math.floor(h * dpr));
			canvas.style.width = `${w}px`;
			canvas.style.height = `${h}px`;
			ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		};
		resize();

		const clearAll = () => {
			for (const p of starsRef.current) p.active = false;
			for (const p of sparksRef.current) p.active = false;
			slashRef.current.active = false;
			ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
			setStarCountDebug(0);
		};

		const stepFrame = (now: number) => {
			rafIdRef.current = null;
			if (document.visibilityState === "hidden" || reducedRef.current) {
				clearAll();
				return;
			}
			const dt = lastTimeRef.current
				? Math.min(0.05, Math.max(0.004, (now - lastTimeRef.current) / 1000))
				: 0.016;
			lastTimeRef.current = now;

			const w = window.innerWidth;
			const h = window.innerHeight;
			ctx.clearRect(0, 0, w, h);

			let activeCount = 0;

			// Render slash arc (Dark -> Light transition)
			if (slashRef.current.active) {
				const s = slashRef.current;
				s.age += dt;
				const prog = s.age / s.duration;
				if (prog >= 1) {
					s.active = false;
				} else {
					activeCount += 1;
					const easeOut = 1 - (1 - Math.min(1, prog * 2.1)) ** 3;
					const alpha = Math.max(0, 1 - Math.max(0, (prog - 0.32) / 0.68));
					const x1 = w;
					const y1 = 0;
					const x2 = w * (1 - easeOut);
					const y2 = h * easeOut;

					ctx.save();
					ctx.globalCompositeOperation = "lighter";
					ctx.lineCap = "round";

					// Outer spectral glow
					ctx.strokeStyle = `rgba(45, 212, 191, ${(alpha * 0.65).toFixed(3)})`;
					ctx.lineWidth = 14 * (1 - prog * 0.45);
					ctx.beginPath();
					ctx.moveTo(x1, y1);
					ctx.lineTo(x2, y2);
					ctx.stroke();

					// Inner violet energy blade
					ctx.strokeStyle = `rgba(157, 78, 221, ${(alpha * 0.85).toFixed(3)})`;
					ctx.lineWidth = 7 * (1 - prog * 0.4);
					ctx.beginPath();
					ctx.moveTo(x1, y1);
					ctx.lineTo(x2, y2);
					ctx.stroke();

					// Core white razor line
					ctx.strokeStyle = `rgba(244, 243, 255, ${alpha.toFixed(3)})`;
					ctx.lineWidth = 2.5;
					ctx.beginPath();
					ctx.moveTo(x1, y1);
					ctx.lineTo(x2, y2);
					ctx.stroke();
					ctx.restore();
				}
			}

			// Render pooled cursor stars & sparks
			for (const p of starsRef.current) {
				if (!p.active) continue;
				p.age += dt;
				if (p.age >= p.maxAge) {
					p.active = false;
					continue;
				}
				activeCount += 1;
				const t = p.age / p.maxAge;
				p.x += p.vx * dt;
				p.y += p.vy * dt;
				p.rot += p.vRot * dt;
				drawFourPointStar(
					ctx,
					p.x,
					p.y,
					p.size * (1 - t * 0.45),
					p.rot,
					(1 - t) * 0.9,
					p.color,
				);
			}

			for (const p of sparksRef.current) {
				if (!p.active) continue;
				p.age += dt;
				if (p.age >= p.maxAge) {
					p.active = false;
					continue;
				}
				activeCount += 1;
				const t = p.age / p.maxAge;
				p.x += p.vx * dt;
				p.y += p.vy * dt;
				p.vy += 380 * dt;
				drawFourPointStar(
					ctx,
					p.x,
					p.y,
					p.size * (1 - t * 0.3),
					p.rot + p.vRot * p.age,
					1 - t,
					p.color,
				);
			}

			setStarCountDebug(activeCount);
			if (activeCount > 0) {
				rafIdRef.current = requestAnimationFrame(stepFrame);
			} else {
				lastTimeRef.current = 0;
			}
		};

		ensureRunningRef.current = () => {
			if (
				rafIdRef.current !== null ||
				reducedRef.current ||
				document.visibilityState === "hidden"
			) {
				return;
			}
			lastTimeRef.current = performance.now();
			rafIdRef.current = requestAnimationFrame(stepFrame);
		};

		const onPointerMove = (e: PointerEvent) => {
			if (reducedRef.current || document.visibilityState === "hidden") return;
			const now = performance.now();
			const dx = e.clientX - lastSpawnPosRef.current.x;
			const dy = e.clientY - lastSpawnPosRef.current.y;
			const distSq = dx * dx + dy * dy;
			if (distSq < 196 && now - lastSpawnPosRef.current.t < 42) return;
			lastSpawnPosRef.current = { x: e.clientX, y: e.clientY, t: now };
			spawnStar(e.clientX, e.clientY);
		};

		const onVisibility = () => {
			if (document.visibilityState === "hidden") {
				if (rafIdRef.current !== null) {
					cancelAnimationFrame(rafIdRef.current);
					rafIdRef.current = null;
				}
				clearAll();
			}
		};

		window.addEventListener("resize", resize);
		window.addEventListener("pointermove", onPointerMove, { passive: true });
		document.addEventListener("visibilitychange", onVisibility);

		return () => {
			if (rafIdRef.current !== null) {
				cancelAnimationFrame(rafIdRef.current);
				rafIdRef.current = null;
			}
			window.removeEventListener("resize", resize);
			window.removeEventListener("pointermove", onPointerMove);
			document.removeEventListener("visibilitychange", onVisibility);
		};
	}, [spawnStar]);

	useEffect(() => {
		if (reducedMotion) {
			for (const p of starsRef.current) p.active = false;
			for (const p of sparksRef.current) p.active = false;
			slashRef.current.active = false;
			const canvas = canvasRef.current;
			const ctx = canvas?.getContext("2d");
			if (canvas && ctx) {
				ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
			}
			setStarCountDebug(0);
		}
	}, [reducedMotion]);

	return (
		<canvas
			ref={canvasRef}
			data-testid="vfx-overlay-canvas"
			data-active-particles={starCountDebug}
			data-reduced-motion={reducedMotion ? "true" : "false"}
			tabIndex={-1}
			className="arcane-vfx-canvas"
		/>
	);
});
