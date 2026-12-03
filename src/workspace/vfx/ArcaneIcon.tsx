import type { CSSProperties } from "react";
import { ARCANE_ICONS, type ArcaneIconId } from "../assets/index.ts";

export interface ArcaneIconProps {
	name: ArcaneIconId;
	size?: number;
	className?: string;
	label?: string;
	style?: CSSProperties;
}

export function ArcaneIcon({
	name,
	size = 16,
	className = "",
	label,
	style,
}: ArcaneIconProps) {
	const meta = ARCANE_ICONS[name];

	if (meta.multicolor) {
		return (
			<img
				src={meta.url}
				alt={label ?? ""}
				aria-hidden={label ? undefined : true}
				draggable={false}
				width={size}
				height={size}
				className={`arcane-icon-img ${className}`.trim()}
				style={{
					width: size,
					height: size,
					objectFit: "contain",
					flexShrink: 0,
					pointerEvents: "none",
					userSelect: "none",
					...style,
				}}
			/>
		);
	}

	const maskStyle: CSSProperties = {
		width: size,
		height: size,
		display: "inline-block",
		flexShrink: 0,
		backgroundColor: "currentColor",
		WebkitMaskImage: `url("${meta.url}")`,
		maskImage: `url("${meta.url}")`,
		WebkitMaskRepeat: "no-repeat",
		maskRepeat: "no-repeat",
		WebkitMaskPosition: "center",
		maskPosition: "center",
		WebkitMaskSize: "contain",
		maskSize: "contain",
		...style,
	};

	if (label) {
		return (
			<span
				role="img"
				aria-label={label}
				className={`arcane-icon-mask ${className}`.trim()}
				style={maskStyle}
			/>
		);
	}

	return (
		<span
			aria-hidden="true"
			className={`arcane-icon-mask ${className}`.trim()}
			style={maskStyle}
		/>
	);
}
