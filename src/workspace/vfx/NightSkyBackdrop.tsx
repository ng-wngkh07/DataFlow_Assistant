import { LOCAL_BACKGROUNDS } from "../assets/index.ts";
import type { ThemeMode } from "../i18n.ts";

export interface NightSkyBackdropProps {
	theme: ThemeMode;
	reducedMotion: boolean;
}

const SHOOTING_STARS = [
	{
		id: "star-1",
		top: "7%",
		left: "8%",
		delay: "0s",
		duration: "3.8s",
		length: 165,
	},
	{
		id: "star-2",
		top: "18%",
		left: "48%",
		delay: "0.9s",
		duration: "4.4s",
		length: 190,
	},
	{
		id: "star-3",
		top: "5%",
		left: "72%",
		delay: "1.7s",
		duration: "4.1s",
		length: 145,
	},
	{
		id: "star-4",
		top: "30%",
		left: "22%",
		delay: "2.4s",
		duration: "4.6s",
		length: 175,
	},
	{
		id: "star-5",
		top: "14%",
		left: "34%",
		delay: "3.1s",
		duration: "4.0s",
		length: 155,
	},
	{
		id: "star-6",
		top: "38%",
		left: "64%",
		delay: "3.8s",
		duration: "4.5s",
		length: 168,
	},
	{
		id: "star-7",
		top: "24%",
		left: "80%",
		delay: "4.5s",
		duration: "3.9s",
		length: 150,
	},
	{
		id: "star-8",
		top: "44%",
		left: "12%",
		delay: "5.2s",
		duration: "4.8s",
		length: 185,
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
