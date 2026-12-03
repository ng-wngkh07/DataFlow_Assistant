export interface NightSkyBackdropProps {
	reducedMotion: boolean;
}

// Sparse dim stars on deep dark background so shooting stars pop vividly behind the dragon
const SPARSE_STARS = [
	{ id: "tw-1", top: "14%", left: "12%", size: 1.5, opacity: 0.36 },
	{ id: "tw-2", top: "28%", left: "26%", size: 1.2, opacity: 0.25 },
	{ id: "tw-3", top: "18%", left: "42%", size: 1.8, opacity: 0.42 },
	{ id: "tw-4", top: "64%", left: "18%", size: 1.4, opacity: 0.28 },
	{ id: "tw-5", top: "72%", left: "36%", size: 1.2, opacity: 0.24 },
	{ id: "tw-6", top: "22%", left: "68%", size: 1.6, opacity: 0.38 },
	{ id: "tw-7", top: "46%", left: "58%", size: 1.2, opacity: 0.22 },
	{ id: "tw-8", top: "16%", left: "86%", size: 1.5, opacity: 0.34 },
	{ id: "tw-9", top: "58%", left: "78%", size: 1.3, opacity: 0.26 },
	{ id: "tw-10", top: "74%", left: "88%", size: 1.6, opacity: 0.35 },
	{ id: "tw-11", top: "38%", left: "92%", size: 1.2, opacity: 0.24 },
	{ id: "tw-12", top: "48%", left: "8%", size: 1.3, opacity: 0.28 },
];

const DRAGON_SHOOTING_STARS = [
	{
		id: "dstar-1",
		top: "12%",
		left: "6%",
		delay: "0s",
		duration: "2.9s",
		length: 135,
	},
	{
		id: "dstar-2",
		top: "24%",
		left: "34%",
		delay: "0.75s",
		duration: "3.2s",
		length: 155,
	},
	{
		id: "dstar-3",
		top: "8%",
		left: "58%",
		delay: "1.45s",
		duration: "2.8s",
		length: 125,
	},
	{
		id: "dstar-4",
		top: "36%",
		left: "18%",
		delay: "2.1s",
		duration: "3.4s",
		length: 145,
	},
	{
		id: "dstar-5",
		top: "18%",
		left: "74%",
		delay: "2.75s",
		duration: "3.0s",
		length: 130,
	},
];

/**
 * Low-brightness dark cosmos with sparse subtle stars so falling shooting stars
 * shine prominently across the Zombie Dragon guardian background.
 */
export function NightSkyBackdrop({ reducedMotion }: NightSkyBackdropProps) {
	return (
		<div
			className="kn-dragon-night-sky"
			data-testid="dragon-star-sky-backdrop"
			aria-hidden="true"
		>
			<div className="kn-dragon-sparse-stars">
				{SPARSE_STARS.map((s) => (
					<span
						key={s.id}
						className="kn-sparse-star"
						style={{
							top: s.top,
							left: s.left,
							width: `${s.size}px`,
							height: `${s.size}px`,
							opacity: s.opacity,
						}}
					/>
				))}
			</div>
			{!reducedMotion ? (
				<div className="kn-shooting-stars-layer">
					{DRAGON_SHOOTING_STARS.map((star) => (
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
