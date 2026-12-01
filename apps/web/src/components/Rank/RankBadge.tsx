import { useId } from "react";
import { TIERS, type TierId } from "../../lib/rank";
import { tierLabel } from "../../lib/rankView";
import "./Rank.css";

/**
 * A shield for a tier: its color, and one pip per step up the ladder (Bronze one, Diamond five). With no tier
 * (still placing) it is an empty dashed shield with a question mark. The label is for screen readers; the
 * text next to it on screen says the same thing.
 */
export function RankBadge({ tier, size = "md" }: { tier: TierId | null; size?: "sm" | "md" | "lg" }) {
  const gradient = useId();
  const pips = tier === null ? 0 : TIERS.findIndex((t) => t.id === tier) + 1;
  return (
    <svg
      className={`rank-badge rank-badge--${size}`}
      data-tier={tier ?? "none"}
      viewBox="0 0 48 56"
      role="img"
      aria-label={tier === null ? "Unranked" : `${tierLabel(tier)} rank`}
    >
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" style={{ stopColor: "var(--badge-1)" }} />
          <stop offset="0.55" style={{ stopColor: "var(--badge-2)" }} />
          <stop offset="1" style={{ stopColor: "var(--badge-3)" }} />
        </linearGradient>
      </defs>
      <path
        className="rank-badge__shield"
        d="M24 2 L44 9 V28 C44 41 35 50 24 54 C13 50 4 41 4 28 V9 Z"
        fill={tier === null ? "none" : `url(#${gradient})`}
      />
      {tier !== null && (
        <path className="rank-badge__shine" d="M24 6 L40 11.5 V28 C40 38 33 46 24 50 Z" />
      )}
      {tier === null ? (
        <text className="rank-badge__q" x="24" y="35" textAnchor="middle">
          ?
        </text>
      ) : (
        Array.from({ length: pips }, (_, i) => (
          <circle key={i} className="rank-badge__pip" cx={24 + (i - (pips - 1) / 2) * 6.5} cy="38" r="2.3" />
        ))
      )}
    </svg>
  );
}
