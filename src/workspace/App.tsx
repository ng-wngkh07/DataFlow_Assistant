import {
	Component,
	lazy,
	type ReactNode,
	Suspense,
	useCallback,
	useEffect,
	useRef,
} from "react";
import { AiConsentModal } from "./components/AiConsentModal.tsx";
import { ImportStage } from "./components/ImportStage.tsx";
import { WorkspaceShell } from "./components/WorkspaceShell.tsx";
import { useDataFlowWorkspace } from "./controller/useDataFlowWorkspace.ts";
import { RoamGhostCompanion } from "./vfx/RoamGhostCompanion.tsx";
import { ThemeTransitionOverlay } from "./vfx/ThemeTransitionOverlay.tsx";
import {
	VfxOverlayCanvas,
	type VfxOverlayHandle,
} from "./vfx/VfxOverlayCanvas.tsx";

const PlanStage = lazy(() =>
	import("./components/PlanStage.tsx").then((m) => ({ default: m.PlanStage })),
);
const ResultsStage = lazy(() =>
	import("./components/ResultsStage.tsx").then((m) => ({
		default: m.ResultsStage,
	})),
);
const ExportStage = lazy(() =>
	import("./components/ExportStage.tsx").then((m) => ({
		default: m.ExportStage,
	})),
);

class WorkspaceErrorBoundary extends Component<
	{ children: ReactNode },
	{ error: Error | null }
> {
	override state: { error: Error | null } = { error: null };

	static getDerivedStateFromError(error: Error) {
		return { error };
	}

	override render() {
		if (this.state.error) {
			return (
				<div
					role="alert"
					className="m-6 p-5 rounded-2xl border flex flex-col gap-3"
					style={{
						background: "var(--color-surface)",
						borderColor: "var(--color-error)",
						color: "var(--color-text-primary)",
					}}
				>
					<h2 className="text-[16px] font-bold m-0">
						Lỗi hiển thị giao diện / Workspace Render Recovery
					</h2>
					<pre
						className="text-[12px] font-mono-code whitespace-pre-wrap m-0"
						style={{ color: "var(--color-error-ink)" }}
					>
						{this.state.error.message}
					</pre>
					<div>
						<button
							type="button"
							className="kn-btn kn-btn-primary"
							onClick={() => this.setState({ error: null })}
						>
							Khôi phục khung làm việc / Recover View
						</button>
					</div>
				</div>
			);
		}
		return this.props.children;
	}
}

export function App() {
	const vfxRef = useRef<VfxOverlayHandle | null>(null);
	const handleSlashVisual = useCallback(() => {
		vfxRef.current?.triggerSlash();
	}, []);

	const ws = useDataFlowWorkspace(handleSlashVisual);

	useEffect(() => {
		const w = window as unknown as {
			requestIdleCallback?: (
				cb: () => void,
				opts?: { timeout: number },
			) => number;
			cancelIdleCallback?: (id: number) => void;
		};
		const warm = () => {
			void import("../worker/duckdb-runtime.ts")
				.then((m) => m.warmDuckDbCache())
				.catch(() => undefined);
		};
		if (typeof w.requestIdleCallback === "function") {
			const id = w.requestIdleCallback(warm, { timeout: 2500 });
			return () => w.cancelIdleCallback?.(id);
		}
		const timer = window.setTimeout(warm, 800);
		return () => window.clearTimeout(timer);
	}, []);

	return (
		<WorkspaceErrorBoundary>
			<WorkspaceShell ws={ws}>
				{ws.stage === "import" ? <ImportStage ws={ws} /> : null}
				<Suspense
					fallback={
						<div className="p-6 text-[13px] opacity-75">
							{ws.locale === "vi"
								? "Đang tải khung làm việc..."
								: "Loading workspace stage..."}
						</div>
					}
				>
					{ws.stage === "plan" ? <PlanStage ws={ws} /> : null}
					{ws.stage === "results" ? <ResultsStage ws={ws} /> : null}
					{ws.stage === "export" ? <ExportStage ws={ws} /> : null}
				</Suspense>
			</WorkspaceShell>

			<AiConsentModal ws={ws} />
			<RoamGhostCompanion reducedMotion={ws.reducedMotion} />
			<ThemeTransitionOverlay
				transition={ws.transition}
				reducedMotion={ws.reducedMotion}
				locale={ws.locale}
				onDone={ws.clearTransition}
			/>
			<VfxOverlayCanvas
				ref={vfxRef}
				theme={ws.theme}
				reducedMotion={ws.reducedMotion}
			/>
		</WorkspaceErrorBoundary>
	);
}
