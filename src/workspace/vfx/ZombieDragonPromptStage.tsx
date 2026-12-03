import { useEffect, useMemo, useRef, useState } from "react";
import { loadLocalLottie, loadLocalModelUrl } from "../assets/index.ts";
import type { Locale, ThemeMode } from "../i18n.ts";
import { ArcaneIcon } from "./ArcaneIcon.tsx";

export type DragonActivityState = "idle" | "typing" | "thinking";

export interface ZombieDragonPromptStageProps {
	state: DragonActivityState;
	emittedRunes: string[];
	theme: ThemeMode;
	locale: Locale;
	reducedMotion: boolean;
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
 * Interactive Zombie Dragon guardian mounted inside Trợ lý Mô tả:
 * - Primary: Three.js WebGL glTF loader (`zombie-dragon.glb`) with ectoplasm shaders,
 *   jaw/head animation while typing, and smooth Z-depth step-back when idle.
 * - Fallback: Bundled Lottie `dragon-jaw.json` / `dragon-face.svg` when WebGL
 *   is disabled, lost, or under reducedMotion.
 */
export function ZombieDragonPromptStage({
	state,
	emittedRunes,
	theme,
	locale,
	reducedMotion,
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
		state === "typing" ? "0.65" : "-1.35",
	);

	// Keep WebGL vs fallback synced with reducedMotion & explicit WebGL support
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

				const width = Math.max(220, webglHostRef.current.clientWidth || 280);
				const height = 108;

				const renderer = new THREE.WebGLRenderer({
					alpha: true,
					antialias: true,
					preserveDrawingBuffer: true,
					powerPreference: "high-performance",
				});
				renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
				renderer.setSize(width, height);
				renderer.toneMapping = THREE.ACESFilmicToneMapping;
				renderer.toneMappingExposure = 1.15;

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
				camera.position.set(0, 0.32, 2.55);
				camera.lookAt(0, 0.08, 0);

				const hemi = new THREE.HemisphereLight(0xe9d5ff, 0x0b0a14, 1.55);
				scene.add(hemi);

				const keyLight = new THREE.DirectionalLight(0xf4f3ff, 1.9);
				keyLight.position.set(2.2, 3.0, 2.8);
				scene.add(keyLight);

				const mintRim = new THREE.PointLight(0x2dd4bf, 3.8, 9);
				mintRim.position.set(-1.6, 0.8, 1.5);
				scene.add(mintRim);

				const amethystRim = new THREE.PointLight(0x9d4edd, 4.0, 9);
				amethystRim.position.set(1.6, 0.6, 1.6);
				scene.add(amethystRim);

				// Undead spectral text particles bursting from dragon muzzle while typing
				const orbGeo = new THREE.OctahedronGeometry(0.052, 0);
				const orbMatMint = new THREE.MeshBasicMaterial({
					color: 0x2dd4bf,
					transparent: true,
					opacity: 0.85,
				});
				const orbMatPink = new THREE.MeshBasicMaterial({
					color: 0xf472b6,
					transparent: true,
					opacity: 0.85,
				});
				const orbs: Array<{
					mesh: InstanceType<typeof THREE.Mesh>;
					phase: number;
					lane: number;
				}> = [];
				for (let i = 0; i < 8; i += 1) {
					const mesh = new THREE.Mesh(
						orbGeo,
						i % 2 === 0 ? orbMatMint : orbMatPink,
					);
					mesh.visible = false;
					scene.add(mesh);
					orbs.push({
						mesh,
						phase: i / 8,
						lane: ((i % 5) - 2) * 0.16,
					});
				}

				const loader = new gltfMod.GLTFLoader();
				const gltf = await loader.loadAsync(modelUrl);
				if (disposed) {
					renderer.dispose();
					return;
				}

				const root = gltf.scene;
				const box = new THREE.Box3().setFromObject(root);
				const size = new THREE.Vector3();
				const center = new THREE.Vector3();
				box.getSize(size);
				box.getCenter(center);
				const maxAxis = Math.max(size.x, size.y, size.z, 0.001);
				const normScale = 2.75 / maxAxis;
				root.scale.setScalar(normScale);
				root.position.set(
					-center.x * normScale,
					-center.y * normScale + 0.02,
					-center.z * normScale,
				);

				let headPart: InstanceType<typeof THREE.Object3D> | null = null;
				root.traverse((obj) => {
					const mesh = obj as InstanceType<typeof THREE.Mesh>;
					if (/head/i.test(obj.name)) {
						headPart = obj;
					}
					if (mesh.isMesh && mesh.material) {
						const mats = Array.isArray(mesh.material)
							? mesh.material
							: [mesh.material];
						for (const mat of mats) {
							const emissiveMat = mat as unknown as {
								emissive?: { setHex: (hex: number) => void };
								emissiveIntensity?: number;
							};
							if (emissiveMat.emissive) {
								emissiveMat.emissive.setHex(
									/head/i.test(obj.name) ? 0x2dd4bf : 0x4c1d95,
								);
								emissiveMat.emissiveIntensity = 0.32;
							}
						}
					}
				});

				const pivot = new THREE.Group();
				pivot.add(root);
				scene.add(pivot);

				setRendererKind("webgl");

				let curZ = -0.9;
				let curScale = 0.88;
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

					const targetZ =
						curState === "typing"
							? 0.58
							: curState === "thinking"
								? 0.14
								: -1.35;
					const targetScale =
						curState === "typing"
							? 1.09
							: curState === "thinking"
								? 0.98
								: 0.82;
					const targetHeadPitch =
						curState === "typing"
							? -0.22 + Math.sin(elapsed * 9.5) * 0.08
							: curState === "thinking"
								? -0.1 + Math.sin(elapsed * 4) * 0.05
								: 0.04;
					const targetJawOpen =
						curState === "typing"
							? 0.28 + Math.abs(Math.sin(elapsed * 10)) * 0.16
							: 0.04;

					const damp = Math.min(1, dt * (curState === "idle" ? 2.4 : 6.2));
					curZ += (targetZ - curZ) * damp;
					curScale += (targetScale - curScale) * damp;
					curHeadPitch += (targetHeadPitch - curHeadPitch) * damp;
					curJawOpen += (targetJawOpen - curJawOpen) * damp;

					pivot.position.z = curZ;
					pivot.position.y = Math.sin(elapsed * 2.1) * 0.045;
					pivot.rotation.y =
						curState === "typing"
							? Math.sin(elapsed * 2.5) * 0.14
							: Math.sin(elapsed * 0.9) * 0.22;
					pivot.rotation.x = curHeadPitch * 0.45;
					pivot.scale.setScalar(curScale);

					if (headPart) {
						headPart.rotation.x = curHeadPitch;
						headPart.position.y = curJawOpen * 0.12;
					}

					mintRim.intensity =
						curState === "typing"
							? 4.6 + Math.sin(elapsed * 10) * 1.1
							: themeRef.current === "exorcist"
								? 2.8
								: 2.1;

					// Stream rune particles out of dragon muzzle toward prompt when typing/thinking
					const showOrbs = curState === "typing" || curState === "thinking";
					for (const orb of orbs) {
						orb.mesh.visible = showOrbs;
						if (!showOrbs) continue;
						orb.phase =
							(orb.phase + dt * (curState === "typing" ? 1.4 : 0.7)) % 1;
						const t = orb.phase;
						orb.mesh.position.set(
							orb.lane * (0.4 + t * 1.4),
							0.08 - t * 0.52 + Math.sin(t * Math.PI) * 0.18,
							curZ + 0.52 + t * 0.65,
						);
						const s = (1 - t * 0.6) * (0.7 + Math.sin(t * Math.PI) * 0.5);
						orb.mesh.scale.setScalar(s);
						orb.mesh.rotation.x += dt * 4;
						orb.mesh.rotation.y += dt * 3;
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
					const nextW = Math.max(200, webglHostRef.current.clientWidth || 280);
					camera.aspect = nextW / height;
					camera.updateProjectionMatrix();
					renderer.setSize(nextW, height);
				};
				window.addEventListener("resize", onResize);

				cleanupThree = () => {
					window.removeEventListener("resize", onResize);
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

	// Lottie fallback setup when rendererKind === "lottie-fallback"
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
				instance.setSpeed(stateRef.current === "typing" ? 1.5 : 0.45);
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

	return (
		<div
			data-testid="zombie-dragon-stage"
			data-dragon-state={state}
			data-dragon-renderer={rendererKind}
			data-dragon-depth={
				rendererKind === "webgl"
					? depthLabel
					: state === "typing"
						? "0.65"
						: "-1.35"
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
					<ArcaneIcon name="dragon-face" size={58} />
					<span className="arcane-dragon-jaw-badge">
						{state === "typing" ? "OPEN" : "CALM"}
					</span>
				</div>
			) : null}

			{state === "typing" || state === "thinking" ? (
				<div
					className="arcane-dragon-breath-stream"
					data-testid="dragon-breath-runes"
					aria-hidden="true"
				>
					{(visibleRunes.length > 0
						? visibleRunes
						: locale === "vi"
							? ["✦", "tách", "lọc"]
							: ["✦", "clean", "plan"]
					).map((rune) => (
						<span key={rune} className="arcane-dragon-rune-chip">
							{rune}
						</span>
					))}
				</div>
			) : null}

			<div className="arcane-dragon-caption">
				<span className="arcane-dragon-status-dot" aria-hidden="true" />
				<span>
					{state === "typing"
						? locale === "vi"
							? "Rồng Zombie đang nhả cú pháp gợi ý..."
							: "Zombie Dragon channeling syntax..."
						: state === "thinking"
							? locale === "vi"
								? "Đang biên dịch luồng đề xuất..."
								: "Synthesizing clean plan..."
							: locale === "vi"
								? "Rồng gác cổng · Lùi chờ lệnh"
								: "Dragon guardian · Resting in mist"}
				</span>
			</div>
		</div>
	);
}
