import { useEffect, useMemo, useRef, useState } from "react";
import { loadLocalLottie, loadLocalModelUrl } from "../assets/index.ts";
import type { Locale, ThemeMode } from "../i18n.ts";
import { ArcaneIcon } from "./ArcaneIcon.tsx";

export type DragonActivityState = "idle" | "typing" | "thinking" | "speaking";

export interface ZombieDragonPromptStageProps {
	state: DragonActivityState;
	emittedRunes: string[];
	theme: ThemeMode;
	locale: Locale;
	reducedMotion: boolean;
	onReplayRoar?: () => void;
}

type RendererKind = "webgl" | "lottie-fallback" | "svg-fallback";

function supportsWebGL(): boolean {
	if (
		typeof window === "undefined" ||
		(window as unknown as { __KN_DISABLE_WEBGL__?: boolean })
			.__KN_DISABLE_WEBGL__
	) {
		return false;
	}
	try {
		const probe = document.createElement("canvas");
		return Boolean(
			probe.getContext("webgl2") ||
				probe.getContext("webgl") ||
				probe.getContext("experimental-webgl"),
		);
	} catch {
		return false;
	}
}

/**
 * Interactive Zombie Dragon guardian placed on the left of Trợ lý Mô tả:
 * - Faces right (3/4 profile) toward the luminous right-hand Speech Breath stream.
 * - Lunges forward, tilts head up & articulates snout jaw open (`uJawOpen` vertex wave + light flare)
 *   when user enters Quy trình, types, analyzes intent, or receives AI/chip suggestions,
 *   then slowly recedes back into mist when idle.
 */
export function ZombieDragonPromptStage({
	state,
	emittedRunes,
	theme,
	locale,
	reducedMotion,
	onReplayRoar,
}: ZombieDragonPromptStageProps) {
	const webglHostRef = useRef<HTMLDivElement | null>(null);
	const lottieHostRef = useRef<HTMLDivElement | null>(null);
	const stateRef = useRef<DragonActivityState>(state);
	const themeRef = useRef<ThemeMode>(theme);
	const reducedRef = useRef<boolean>(reducedMotion);

	stateRef.current = state;
	themeRef.current = theme;
	reducedRef.current = reducedMotion;

	const [rendererKind, setRendererKind] = useState<RendererKind>(() =>
		reducedMotion || !supportsWebGL() ? "lottie-fallback" : "webgl",
	);
	const [depthLabel, setDepthLabel] = useState<string>(
		state === "idle" ? "-0.85" : "0.52",
	);

	useEffect(() => {
		if (reducedMotion || !supportsWebGL()) {
			setRendererKind((prev) => (prev === "webgl" ? "lottie-fallback" : prev));
			return;
		}

		let disposed = false;
		let rafId: number | null = null;
		let cleanupThree: (() => void) | null = null;

		const container = webglHostRef.current;
		if (!container) return;

		void (async () => {
			try {
				const [THREE, gltfMod, modelUrl] = await Promise.all([
					import("three"),
					import("three/examples/jsm/loaders/GLTFLoader.js"),
					loadLocalModelUrl("zombie-dragon"),
				]);
				if (disposed || !webglHostRef.current) return;

				const width = Math.max(240, webglHostRef.current.clientWidth || 300);
				const height = 144;

				const renderer = new THREE.WebGLRenderer({
					alpha: true,
					antialias: true,
					preserveDrawingBuffer: true,
					powerPreference: "high-performance",
				});
				renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
				renderer.setSize(width, height);
				renderer.toneMapping = THREE.ACESFilmicToneMapping;
				renderer.toneMappingExposure = 1.25;

				const canvasEl = renderer.domElement;
				canvasEl.style.width = "100%";
				canvasEl.style.height = "100%";
				canvasEl.style.display = "block";
				webglHostRef.current.innerHTML = "";
				webglHostRef.current.appendChild(canvasEl);

				const handleContextLost = (ev: Event) => {
					ev.preventDefault();
					if (!disposed) {
						setRendererKind("lottie-fallback");
					}
				};
				canvasEl.addEventListener("webglcontextlost", handleContextLost);

				const scene = new THREE.Scene();
				const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 40);
				camera.position.set(0.06, 0.12, 3.05);
				camera.lookAt(0.06, 0.02, 0);

				const hemi = new THREE.HemisphereLight(0xe9d5ff, 0x16122c, 1.15);
				scene.add(hemi);

				const keyLight = new THREE.DirectionalLight(0xf4f3ff, 1.45);
				keyLight.position.set(1.8, 2.6, 3.0);
				scene.add(keyLight);

				const mintMuzzleGlow = new THREE.PointLight(0x2dd4bf, 2.0, 5.5);
				mintMuzzleGlow.position.set(-0.34, 0.1, 0.95);
				scene.add(mintMuzzleGlow);

				const amethystRim = new THREE.PointLight(0x9d4edd, 2.2, 6);
				amethystRim.position.set(-1.7, 0.9, 1.3);
				scene.add(amethystRim);

				// Spectral breath orbs erupting rightward from dragon mouth toward speech chips
				const orbGeo = new THREE.OctahedronGeometry(0.056, 0);
				const orbMatMint = new THREE.MeshBasicMaterial({
					color: 0x2dd4bf,
					transparent: true,
					opacity: 0.92,
				});
				const orbMatPink = new THREE.MeshBasicMaterial({
					color: 0xf472b6,
					transparent: true,
					opacity: 0.9,
				});
				const orbs: Array<{
					mesh: InstanceType<typeof THREE.Mesh>;
					phase: number;
					spreadY: number;
				}> = [];
				for (let i = 0; i < 10; i += 1) {
					const mesh = new THREE.Mesh(
						orbGeo,
						i % 2 === 0 ? orbMatMint : orbMatPink,
					);
					mesh.visible = false;
					scene.add(mesh);
					orbs.push({
						mesh,
						phase: i / 10,
						spreadY: ((i % 5) - 2) * 0.1,
					});
				}

				const loader = new gltfMod.GLTFLoader();
				const gltf = await loader.loadAsync(modelUrl);
				if (disposed) {
					renderer.dispose();
					return;
				}

				const jawUniform = { value: 0 };
				const root = gltf.scene;
				const box = new THREE.Box3().setFromObject(root);
				const size = new THREE.Vector3();
				const center = new THREE.Vector3();
				box.getSize(size);
				box.getCenter(center);
				const maxAxis = Math.max(size.x, size.y, size.z, 0.001);
				const normScale = 1.44 / maxAxis;
				root.scale.setScalar(normScale);
				root.position.set(
					-center.x * normScale,
					-center.y * normScale,
					-center.z * normScale,
				);

				root.traverse((obj) => {
					const mesh = obj as InstanceType<typeof THREE.Mesh>;
					if (mesh.isMesh && mesh.material) {
						const mats = Array.isArray(mesh.material)
							? mesh.material
							: [mesh.material];
						for (const mat of mats) {
							const emissiveMat = mat as unknown as {
								emissive?: { setHex: (hex: number) => void };
								emissiveIntensity?: number;
								onBeforeCompile?: (shader: {
									uniforms: Record<string, { value: number }>;
									vertexShader: string;
								}) => void;
								customProgramCacheKey?: () => string;
							};
							if (emissiveMat.emissive) {
								emissiveMat.emissive.setHex(0x2dd4bf);
								emissiveMat.emissiveIntensity = 0.1;
							}
							// Procedural snout jaw opening & breath pulse deformation on static Dragon mesh
							emissiveMat.onBeforeCompile = (shader) => {
								shader.uniforms.uJawOpen = jawUniform;
								shader.vertexShader =
									`uniform float uJawOpen;\n${shader.vertexShader}`.replace(
										"#include <begin_vertex>",
										`#include <begin_vertex>
										float frontMask = smoothstep(-2.0, 7.5, position.y);
										float lowerHalf = smoothstep(-4.0, -7.2, position.z);
										float upperHalf = smoothstep(-7.5, -11.8, position.z);
										transformed.z += uJawOpen * frontMask * lowerHalf * 2.2;
										transformed.z -= uJawOpen * frontMask * upperHalf * 1.45;
										transformed.y += uJawOpen * frontMask * 0.85;`,
									);
							};
							emissiveMat.customProgramCacheKey = () => "kn-dragon-jaw-v1";
						}
					}
				});

				const pivot = new THREE.Group();
				pivot.add(root);
				scene.add(pivot);

				setRendererKind("webgl");

				let curX = 0;
				let curY = 0.05;
				let curZ = -0.45;
				let curScale = 0.84;
				let curYaw = 0.85;
				let curRoll = 0;
				let curHeadPitch = 0;
				let curJawOpen = 0;
				let lastTime = performance.now();
				let lastDepthReport = "";

				const animate = (now: number) => {
					if (disposed) return;
					rafId = requestAnimationFrame(animate);
					if (document.visibilityState === "hidden" || reducedRef.current) {
						return;
					}

					const dt = Math.min(0.05, Math.max(0.004, (now - lastTime) / 1000));
					lastTime = now;
					const elapsed = now * 0.001;
					const curState = stateRef.current;
					const active = curState !== "idle";

					// Idle patrol: Zombie Dragon flies continuously in a wide figure-8 patrol loop.
					// Active (typing / speaking / thinking): swoops straight forward to foreground-left and breathes words.
					const halfVisibleW =
						Math.tan((34 * Math.PI) / 360) * 3.05 * camera.aspect;
					const patrolSpanX = Math.max(
						1.05,
						Math.min(2.6, halfVisibleW * 0.56),
					);
					const activeHoldX = -Math.min(
						1.55,
						Math.max(0.78, halfVisibleW * 0.22),
					);
					const patrolVx = Math.cos(elapsed * 0.92);
					const targetX = active
						? activeHoldX
						: Math.sin(elapsed * 0.92) * patrolSpanX;
					const targetY = active
						? 0.04 + Math.sin(elapsed * 2.6) * 0.03
						: Math.sin(elapsed * 1.84) * 0.22 + 0.04;
					const targetZ =
						curState === "speaking" || curState === "typing"
							? 0.72
							: curState === "thinking"
								? 0.36
								: -0.45 + Math.cos(elapsed * 0.92) * 0.24;
					const targetScale = active ? 1.16 : 0.84;
					const targetYaw = active ? 0.86 : patrolVx >= 0 ? 0.95 : -0.95;
					const targetRoll = active
						? Math.sin(elapsed * 6.0) * 0.04
						: -patrolVx * 0.16;
					const targetHeadPitch = active
						? -0.2 + Math.sin(elapsed * 8.5) * 0.08
						: Math.sin(elapsed * 4.4) * 0.12;
					const targetJawOpen =
						curState === "speaking" || curState === "typing"
							? 0.62 + Math.abs(Math.sin(elapsed * 9.0)) * 0.44
							: curState === "thinking"
								? 0.32 + Math.abs(Math.sin(elapsed * 5.0)) * 0.25
								: 0.04;

					const damp = Math.min(1, dt * (active ? 6.8 : 2.8));
					curX += (targetX - curX) * damp;
					curY += (targetY - curY) * damp;
					curZ += (targetZ - curZ) * damp;
					curScale += (targetScale - curScale) * damp;
					curYaw +=
						(targetYaw - curYaw) * Math.min(1, dt * (active ? 7.0 : 3.2));
					curRoll += (targetRoll - curRoll) * damp;
					curHeadPitch += (targetHeadPitch - curHeadPitch) * damp;
					curJawOpen += (targetJawOpen - curJawOpen) * damp;
					jawUniform.value = curJawOpen;

					pivot.position.x = curX;
					pivot.position.z = curZ;
					pivot.position.y = curY;
					pivot.rotation.y = curYaw + Math.sin(elapsed * 1.4) * 0.08;
					pivot.rotation.x = curHeadPitch * 0.45;
					pivot.rotation.z = curRoll;
					pivot.scale.setScalar(curScale);

					mintMuzzleGlow.position.set(curX + 0.48, curY + 0.08, curZ + 0.45);
					mintMuzzleGlow.intensity = active
						? 2.8 + Math.sin(elapsed * 10) * 0.75
						: themeRef.current === "exorcist"
							? 1.1
							: 0.85;

					// Spray luminescent breath orbs from dragon mouth (left) outward to speech area (right)
					for (const orb of orbs) {
						orb.mesh.visible = active;
						if (!active) continue;
						orb.phase =
							(orb.phase + dt * (curState === "thinking" ? 0.9 : 1.5)) % 1;
						const t = orb.phase;
						orb.mesh.position.set(
							curX + 0.44 + t * 1.45,
							0.06 +
								orb.spreadY * (0.35 + t * 1.2) +
								Math.sin(t * Math.PI) * 0.12,
							curZ + 0.25 + t * 0.18,
						);
						const s = (1 - t * 0.48) * (0.75 + Math.sin(t * Math.PI) * 0.55);
						orb.mesh.scale.setScalar(s);
						orb.mesh.rotation.x += dt * 5;
						orb.mesh.rotation.y += dt * 4;
					}

					const formattedDepth = curZ.toFixed(2);
					if (formattedDepth !== lastDepthReport) {
						lastDepthReport = formattedDepth;
						setDepthLabel(formattedDepth);
					}

					renderer.render(scene, camera);
				};
				rafId = requestAnimationFrame(animate);

				const onResize = () => {
					if (disposed || !webglHostRef.current) return;
					const nextW = Math.max(240, webglHostRef.current.clientWidth || 300);
					camera.aspect = nextW / height;
					camera.updateProjectionMatrix();
					renderer.setSize(nextW, height);
				};
				window.addEventListener("resize", onResize);
				const ro =
					typeof ResizeObserver !== "undefined"
						? new ResizeObserver(onResize)
						: null;
				ro?.observe(webglHostRef.current);

				cleanupThree = () => {
					window.removeEventListener("resize", onResize);
					ro?.disconnect();
					canvasEl.removeEventListener("webglcontextlost", handleContextLost);
					if (rafId !== null) cancelAnimationFrame(rafId);
					scene.traverse((obj) => {
						const mesh = obj as InstanceType<typeof THREE.Mesh>;
						if (mesh.geometry) mesh.geometry.dispose();
						if (mesh.material) {
							const mats = Array.isArray(mesh.material)
								? mesh.material
								: [mesh.material];
							for (const m of mats) m.dispose();
						}
					});
					orbGeo.dispose();
					orbMatMint.dispose();
					orbMatPink.dispose();
					renderer.dispose();
					if (webglHostRef.current) {
						webglHostRef.current.innerHTML = "";
					}
				};
			} catch {
				if (!disposed) {
					setRendererKind("lottie-fallback");
				}
			}
		})();

		return () => {
			disposed = true;
			if (cleanupThree) cleanupThree();
		};
	}, [reducedMotion]);

	useEffect(() => {
		if (rendererKind !== "lottie-fallback" || reducedMotion) {
			if (reducedMotion) setRendererKind("svg-fallback");
			return;
		}
		if (
			(window as unknown as { __KN_FORCE_LOTTIE_FALLBACK__?: boolean })
				.__KN_FORCE_LOTTIE_FALLBACK__
		) {
			setRendererKind("svg-fallback");
			return;
		}
		let cancelled = false;
		let anim: {
			destroy: () => void;
			setSpeed: (s: number) => void;
		} | null = null;

		void (async () => {
			try {
				const [lottieMod, animationData] = await Promise.all([
					import("lottie-web/build/player/lottie_light"),
					loadLocalLottie("dragon-jaw"),
				]);
				if (cancelled || !lottieHostRef.current) return;
				const lottie = lottieMod.default ?? lottieMod;
				lottieHostRef.current.innerHTML = "";
				const instance = lottie.loadAnimation({
					container: lottieHostRef.current,
					renderer: "svg",
					loop: true,
					autoplay: true,
					animationData,
				});
				instance.setSpeed(stateRef.current === "idle" ? 0.5 : 1.7);
				anim = instance;
			} catch {
				if (!cancelled) {
					setRendererKind("svg-fallback");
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
	}, [rendererKind, reducedMotion]);

	const visibleRunes = useMemo(() => {
		const uniq: string[] = [];
		for (const item of emittedRunes) {
			if (!uniq.includes(item)) uniq.push(item);
		}
		return uniq.slice(-4);
	}, [emittedRunes]);

	const isSpeaking = state !== "idle";

	return (
		<div
			data-testid="zombie-dragon-stage"
			data-dragon-state={state}
			data-dragon-renderer={rendererKind}
			data-dragon-depth={
				rendererKind === "webgl" ? depthLabel : isSpeaking ? "0.52" : "-0.85"
			}
			className={`arcane-dragon-stage is-${state} renderer-${rendererKind}`}
		>
			<div className="arcane-dragon-aura" aria-hidden="true" />
			<div
				ref={webglHostRef}
				className="arcane-dragon-webgl"
				style={{ display: rendererKind === "webgl" ? "block" : "none" }}
				aria-hidden="true"
			/>
			{rendererKind === "lottie-fallback" ? (
				<div
					ref={lottieHostRef}
					className={`arcane-dragon-lottie is-${state}`}
					aria-hidden="true"
				/>
			) : null}
			{rendererKind === "svg-fallback" ? (
				<div
					className={`arcane-dragon-svg-fallback is-${state}`}
					aria-hidden="true"
				>
					<ArcaneIcon name="dragon-face" size={62} />
					<span className="arcane-dragon-jaw-badge">
						{isSpeaking ? "ROAR" : "CALM"}
					</span>
				</div>
			) : null}

			{/* Right-side Mouth Speech Stream */}
			{isSpeaking ? (
				<div
					className="arcane-dragon-speech-zone"
					data-testid="dragon-breath-runes"
					aria-hidden="true"
				>
					<div className="arcane-dragon-mist" />
					<div className="arcane-dragon-breath-stream">
						{(visibleRunes.length > 0
							? visibleRunes
							: locale === "vi"
								? ["Xóa trùng", "Cắt trắng", "Chuẩn ngày"]
								: ["Dedupe", "Trim text", "Format date"]
						).map((rune, idx) => (
							<span
								key={rune}
								className="arcane-dragon-rune-chip"
								style={{ animationDelay: `${idx * 110}ms` }}
							>
								{rune}
							</span>
						))}
					</div>
				</div>
			) : null}

			<div className="arcane-dragon-caption">
				<span className="arcane-dragon-status-dot" aria-hidden="true" />
				<span className="flex-1 truncate">
					{state === "typing" || state === "speaking"
						? locale === "vi"
							? "Rồng Zombie đang mở miệng nhả gợi ý..."
							: "Zombie Dragon speaking runes..."
						: state === "thinking"
							? locale === "vi"
								? "Đang biên dịch luồng..."
								: "Synthesizing pipeline..."
							: locale === "vi"
								? "Rồng gác cổng đang bay tuần tra chờ lệnh"
								: "Dragon guardian · Patrolling"}
				</span>
				{onReplayRoar ? (
					<button
						type="button"
						onClick={onReplayRoar}
						data-testid="dragon-replay-btn"
						className="text-[10.5px] font-bold px-2 py-0.5 rounded-full border shrink-0"
						style={{
							background: "var(--color-secondary-soft)",
							color: "var(--color-secondary-ink)",
							borderColor:
								"color-mix(in srgb, var(--color-secondary) 45%, transparent)",
						}}
					>
						{locale === "vi" ? "Nhả chữ" : "Roar"}
					</button>
				) : null}
			</div>
		</div>
	);
}
