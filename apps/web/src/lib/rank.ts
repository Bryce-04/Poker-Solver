// The ratings: how good your decisions have been, rated against the solver or the charts (docs/rank-mvp.md,
// docs/ranked-6max.md).
//
// There are two separate ratings, because they measure different things on different scales:
//   - "drill":  flop, turn and river decisions against the solver (the Drill, and the practice table's postflop steps).
//   - "ranked": preflop decisions in ranked sets, dealt and graded by the server against the reference charts.
// The practice table's preflop hands count toward neither: Practice is for learning, Ranked is the test.
//
// Pure functions, no network and no clock. The same formula is in apps/api/app/rank.py and both run
// src/data/rank.fixtures.json, so they cannot drift apart. Change the two together.
//
// A decision scores 1 (best), 0.5 (good) or 0 (miss). Each counts with a weight (1 for the sources above, 0 for anything
// else), and zero for a spot already seen from the same source earlier the same UTC day (no grinding one spot). Form is
// the weighted average over the last WINDOW counted decisions, as a percentage. You are unranked until PLACEMENT
// decisions have counted. The tier follows the form, with a buffer on the way down so it does not flicker around a
// threshold. Each track has its own tier floors, set from apps/api/scripts/rank_calibration.py: the same skill scores
// differently on a Drill spot (the solver mixes, so even perfect play of its mix scores about 82) and on a ranked spot
// (one right answer), so one scale would mean different things on each.

export type Track = "drill" | "ranked";
export const TRACKS: readonly Track[] = ["drill", "ranked"];

export interface RankDecision {
  id: string;
  /** Where it was graded. Only "drill" and "ranked" count; anything else counts for nothing. */
  source: string;
  spotId: string;
  /** 1 best, 0.5 good, 0 miss. */
  points: number;
  /** When it was decided, client ms since the epoch. */
  at: number;
}

export type TierId = "bronze" | "silver" | "gold" | "platinum" | "diamond";
/** The tiers in order, lowest first. Every track has these five, with floors of its own. */
export const TIER_ORDER: readonly TierId[] = ["bronze", "silver", "gold", "platinum", "diamond"];

export const WINDOW = 50;
export const PLACEMENT = 20;
/** You drop a tier only when form is this far below its threshold; you rise the moment you reach one. */
export const DEMOTE_BUFFER = 3;
export const RECENT_POINTS = 20;
const DAY_MS = 86_400_000;

/** What counts, and how much. Each source feeds the track of the same name. */
export const SOURCE_WEIGHT: Record<string, number> = { drill: 1, ranked: 1 };

export interface Tier {
  id: TierId;
  label: string;
  /** The lowest form that reaches this tier. */
  floor: number;
}

/**
 * Each track's tiers, lowest first. Set from apps/api/scripts/rank_calibration.py (docs/rank-mvp.md 3.4): on the Drill a
 * random player lands near 33 (Bronze), one who picks the solver's favorite 60% of the time near 73 (Gold), 75% near 83
 * (Platinum), 90% near 94 (Diamond); the ranked floors map the same skills on the table's scale (random near 40, 60% near
 * 76, 75% near 85, 90% near 94). Re-run the script if the deck, the pool or the grading changes.
 */
export const TIERS_BY_TRACK: Record<Track, readonly Tier[]> = {
  drill: [
    { id: "bronze", label: "Bronze", floor: 0 },
    { id: "silver", label: "Silver", floor: 45 },
    { id: "gold", label: "Gold", floor: 60 },
    { id: "platinum", label: "Platinum", floor: 75 },
    { id: "diamond", label: "Diamond", floor: 88 },
  ],
  ranked: [
    { id: "bronze", label: "Bronze", floor: 0 },
    { id: "silver", label: "Silver", floor: 55 },
    { id: "gold", label: "Gold", floor: 68 },
    { id: "platinum", label: "Platinum", floor: 80 },
    { id: "diamond", label: "Diamond", floor: 90 },
  ],
};

export const tiersFor = (track: Track): readonly Tier[] => TIERS_BY_TRACK[track];

export interface RankSnapshot {
  /** Which rating this is. */
  track: Track;
  /** Null while placing. */
  tier: TierId | null;
  /** Percent, one decimal. Null while placing. */
  form: number | null;
  /** Decisions that have counted so far. */
  counted: number;
  placement: { done: number; needed: number };
  next: { tier: TierId; formNeeded: number } | null;
  /** Form after each of the last RECENT_POINTS counted decisions, for a small trend line. */
  recentForm: number[];
}

/** Both ratings. */
export interface Ratings {
  drill: RankSnapshot;
  ranked: RankSnapshot;
}

/** Round half up to one decimal (Math.round on x * 10 + 0.5 floors the same way rank.py does). */
const round1 = (x: number): number => Math.floor(x * 10 + 0.5) / 10;

function tierIndex(form: number, tiers: readonly Tier[]): number {
  let idx = 0;
  tiers.forEach((t, i) => {
    if (form >= t.floor) idx = i;
  });
  return idx;
}

/** [points, weight] for every decision that counts, oldest first. A zero weight is dropped. */
export function weighted(decisions: readonly RankDecision[]): [number, number][] {
  const sorted = [...decisions].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const seen = new Set<string>();
  const out: [number, number][] = [];
  for (const d of sorted) {
    let w = SOURCE_WEIGHT[d.source] ?? 0;
    const key = `${d.source}|${d.spotId}|${Math.floor(d.at / DAY_MS)}`;
    if (seen.has(key)) w = 0;
    seen.add(key);
    if (w > 0) out.push([d.points, w]);
  }
  return out;
}

function formOf(window: [number, number][]): number {
  let total = 0;
  let sum = 0;
  for (const [p, w] of window) {
    total += w;
    sum += p * w;
  }
  return (sum / total) * 100;
}

/** One track's rating, from the decisions of the source with the same name. */
export function ratingSnapshot(decisions: readonly RankDecision[], track: Track): RankSnapshot {
  const tiers = tiersFor(track);
  const counted = weighted(decisions.filter((d) => d.source === track));
  const n = counted.length;
  let tierIdx: number | null = null;
  const recent: number[] = [];
  for (let i = 1; i <= n; i++) {
    const form = formOf(counted.slice(Math.max(0, i - WINDOW), i));
    if (i >= PLACEMENT) {
      const target = tierIndex(form, tiers);
      if (tierIdx === null || target > tierIdx) tierIdx = target;
      else if (target < tierIdx && form < tiers[tierIdx].floor - DEMOTE_BUFFER) tierIdx = target;
      recent.push(round1(form));
    }
  }
  const formNow = n >= PLACEMENT ? round1(formOf(counted.slice(Math.max(0, n - WINDOW)))) : null;
  const above = tierIdx !== null && tierIdx + 1 < tiers.length ? tiers[tierIdx + 1] : null;
  return {
    track,
    tier: tierIdx === null ? null : tiers[tierIdx].id,
    form: formNow,
    counted: n,
    placement: { done: Math.min(n, PLACEMENT), needed: PLACEMENT },
    next: above ? { tier: above.id, formNeeded: above.floor } : null,
    recentForm: recent.slice(-RECENT_POINTS),
  };
}

/** Both ratings. */
export function ratingsOf(decisions: readonly RankDecision[]): Ratings {
  return { drill: ratingSnapshot(decisions, "drill"), ranked: ratingSnapshot(decisions, "ranked") };
}

/** A rating with nothing counted yet. */
export const emptyRating = (track: Track): RankSnapshot => ratingSnapshot([], track);
