import { LOCAL_BACKGROUNDS } from "../assets/index.ts";
import type { ThemeMode } from "../i18n.ts";

export interface NightSkyBackdropProps {
	theme: ThemeMode;
	reducedMotion: boolean;
}

const SHOOTING_STARS = [
	{
		id: "star-1",
		top: "10%",
		left: "14%",
		delay: "0s",
		duration: "6.4s",
		length: 120,
	},
	{
		id: "star-2",
		top: "22%",
		left: "58%",
		delay: "1.9s",
		duration: "7.8s",
		length: 145,
	},
	{
		id: "star-3",
		top: "6%",
		left: "78%",
		delay: "3.7s",
		duration: "6.9s",
		length: 105,
	},
	{
		id: "star-4",
		top: "36%",
		left: "32%",
		delay: "5.2s",
		duration: "8.4s",
		length: 130,
	},
	{
		id: "star-5",
		top: "16%",
		left: "40%",
		delay: "7.1s",
		duration: "7.2s",
		length: 112,
	},
];

/**
 * Local night-sky starry backdrop + falling meteor streaks for Sơ đồ quy trình.
 * Scrims preserve strict foreground readability across both Light and Dark themes.
 */
export function NightSkyBackdrop({
	theme,
	reducedMotion,
}: NightSkyBackdropProps) {
	return (
		<div
			className={`kn-night-sky-backdrop is-${theme}`}
			data-testid="pipeline-night-sky-backdrop"
			aria-hidden="true"
		>
			<div
				className="kn-night-sky-photo"
				style={{
					backgroundImage: `url(${LOCAL_BACKGROUNDS["night-sky"]})`,
				}}
			/>
			<div className="kn-night-sky-scrim" />
			{!reducedMotion ? (
				<div className="kn-shooting-stars-layer">
					{SHOOTING_STARS.map((star) => (
						<span
							key={star.id}
							className="kn-shooting-star"
							style={{
								top: star.top,
								left: star.left,
								width: `${star.length}px`,
								animationDelay: star.delay,
								animationDuration: star.duration,
							}}
						/>
					))}
				</div>
			) : null}
		</div>
	);
}
