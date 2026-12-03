import { Component, type ReactNode, useCallback, useRef } from "react";
import { AiConsentModal } from "./components/AiConsentModal.tsx";
import { ExportStage } from "./components/ExportStage.tsx";
import { ImportStage } from "./components/ImportStage.tsx";
import { PlanStage } from "./components/PlanStage.tsx";
import { ResultsStage } from "./components/ResultsStage.tsx";
import { WorkspaceShell } from "./components/WorkspaceShell.tsx";
import { useDataFlowWorkspace } from "./controller/useDataFlowWorkspace.ts";
import { RoamGhostCompanion } from "./vfx/RoamGhostCompanion.tsx";
import { ThemeTransitionOverlay } from "./vfx/ThemeTransitionOverlay.tsx";
import {
	VfxOverlayCanvas,
	type VfxOverlayHandle,
} from "./vfx/VfxOverlayCanvas.tsx";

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

	return (
		<WorkspaceErrorBoundary>
			<WorkspaceShell ws={ws}>
				{ws.stage === "import" ? <ImportStage ws={ws} /> : null}
				{ws.stage === "plan" ? <PlanStage ws={ws} /> : null}
				{ws.stage === "results" ? <ResultsStage ws={ws} /> : null}
				{ws.stage === "export" ? <ExportStage ws={ws} /> : null}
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
