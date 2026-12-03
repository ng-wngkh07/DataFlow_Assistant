import type { ArcaneIconId } from "../assets/index.ts";
import { ArcaneIcon } from "./ArcaneIcon.tsx";

export interface BookmarkZombieParadeProps {
	reducedMotion: boolean;
}

const ZOMBIE_CAST: Array<{
	id: ArcaneIconId;
	label: string;
	colorVar?: string;
	delayMs: number;
}> = [
	{ id: "zombie-classic", label: "Undead", delayMs: 0 },
	{ id: "zombie-arcane-girl", label: "Witch Zombie", delayMs: -250 },
	{ id: "zombie-suit", label: "Office Zombie", delayMs: -500 },
	{ id: "zombie-rocker", label: "Punk Zombie", delayMs: -750 },
	{
		id: "zombie-shambler",
		label: "Ghoul",
		colorVar: "var(--color-secondary-ink)",
		delayMs: -1000,
	},
	{
		id: "zombie-mummy",
		label: "Mummy",
		colorVar: "var(--color-warning-ink)",
		delayMs: -1250,
	},
];

function ZombieGroup({ prefix }: { prefix: string }) {
	return (
		<div className="kn-zombie-group">
			{ZOMBIE_CAST.map((z) => (
				<span
					key={`${prefix}-${z.id}`}
					className="kn-zombie-walker"
					style={{
						color: z.colorVar,
						animationDelay: `${z.delayMs}ms`,
					}}
					title={z.label}
				>
					<ArcaneIcon name={z.id} size={18} />
				</span>
			))}
		</div>
	);
}

const TRACK_GROUPS = [
	"g1",
	"g2",
	"g3",
	"g4",
	"g5",
	"g6",
	"g7",
	"g8",
	"g9",
	"g10",
];

/**
 * Top bookmark-edge parade with 6 distinct local zombie archetypes
 * marching smoothly left-to-right on a continuous loop.
 */
export function BookmarkZombieParade({
	reducedMotion,
}: BookmarkZombieParadeProps) {
	return (
		<div
			className="kn-bookmark-zombie-strip"
			data-testid="bookmark-zombie-parade"
			data-paused={reducedMotion ? "true" : "false"}
			aria-hidden="true"
		>
			<div className="kn-zombie-track">
				{TRACK_GROUPS.map((prefix) => (
					<ZombieGroup key={prefix} prefix={prefix} />
				))}
			</div>
		</div>
	);
}
