import { LOCAL_BACKGROUNDS } from "../assets/index.ts";
import type { ThemeMode } from "../i18n.ts";

export interface PipelineDataVizBackdropProps {
	theme: ThemeMode;
}

/**
 * Abstract dark data-visualization local image backdrop for Sơ đồ quy trình.
 * Scrims preserve node, edge, and badge legibility across Dark and Light themes.
 */
export function PipelineDataVizBackdrop({
	theme,
}: PipelineDataVizBackdropProps) {
	return (
		<div
			className={`kn-dataviz-backdrop is-${theme}`}
			data-testid="pipeline-dataviz-backdrop"
			aria-hidden="true"
		>
			<div
				className="kn-dataviz-photo"
				style={{
					backgroundImage: `url(${LOCAL_BACKGROUNDS["data-viz"]})`,
				}}
			/>
			<div className="kn-dataviz-scrim" />
		</div>
	);
}
