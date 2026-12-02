// The rank: how good your decisions have been, rated against the solver (docs/rank-mvp.md).
//
// Pure functions, no network and no clock. The same formula is in apps/api/app/rank.py and both run
// src/data/rank.fixtures.json, so they cannot drift apart. Change the two together.
//
// A decision scores 1 (best), 0.5 (good) or 0 (miss): the Drill's own grades. Each counts with a
// weight: the source's weight (the practice table is graded against approximate charts, not the
// solver, so it counts for less; a ranked set, dealt and graded by the server, counts in full), and zero for a spot
// already seen from the same source earlier the same UTC day (per source, so practising a spot in the morning does
// not cancel it when a ranked set deals it that evening) (no
// grinding one spot). Form is the weighted average over the last WINDOW counted decisions, as a
// percentage. You are unranked until PLACEMENT decisions have counted. The tier follows the form,
// with a buffer on the way down so it does not flicker around a threshold.

export type RankSource = "drill" | "table" | "ranked";

export interface RankDecision {
  id: string;
  source: RankSource;
  spotId: string;
  /** 1 best, 0.5 good, 0 miss. */
  points: number;
  /** When it was decided, client ms since the epoch. */
  at: number;
}

export type TierId = "bronze" | "silver" | "gold" | "platinum" | "diamond";

export const WINDOW = 50;
export const PLACEMENT = 20;
/** You drop a tier only when form is this far below its threshold; you rise the moment you reach one. */
export const DEMOTE_BUFFER = 3;
export const RECENT_POINTS = 20;
const DAY_MS = 86_400_000;

export const SOURCE_WEIGHT: Record<RankSource, number> = { drill: 1, table: 0.5, ranked: 1 };

/** Set from apps/api/scripts/rank_calibration.py over the real Drill deck (docs/rank-mvp.md 3.4): a random
 * player lands near 33 (Bronze), one who picks the solver's favorite 60% of the time near 74 (Gold), 75%
 * near 84 (Platinum), 90% near 94 (Diamond). Re-run it if the deck or the grading changes.
 * Each tier's lowest form, lowest tier first. */
export const TIERS: readonly { id: TierId; label: string; floor: number }[] = [
  { id: "bronze", label: "Bronze", floor: 0 },
  { id: "silver", label: "Silver", floor: 45 },
  { id: "gold", label: "Gold", floor: 60 },
  { id: "platinum", label: "Platinum", floor: 75 },
  { id: "diamond", label: "Diamond", floor: 88 },
];

export interface RankSnapshot {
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

/** Round half up to one decimal (Math.round on x * 10 + 0.5 floors the same way rank.py does). */
const round1 = (x: number): number => Math.floor(x * 10 + 0.5) / 10;

function tierIndex(form: number): number {
  let idx = 0;
  TIERS.forEach((t, i) => {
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

export function rankSnapshot(decisions: readonly RankDecision[]): RankSnapshot {
  const counted = weighted(decisions);
  const n = counted.length;
  let tierIdx: number | null = null;
  const recent: number[] = [];
  for (let i = 1; i <= n; i++) {
    const form = formOf(counted.slice(Math.max(0, i - WINDOW), i));
    if (i >= PLACEMENT) {
      const target = tierIndex(form);
      if (tierIdx === null || target > tierIdx) tierIdx = target;
      else if (target < tierIdx && form < TIERS[tierIdx].floor - DEMOTE_BUFFER) tierIdx = target;
      recent.push(round1(form));
    }
  }
  const formNow = n >= PLACEMENT ? round1(formOf(counted.slice(Math.max(0, n - WINDOW)))) : null;
  const above = tierIdx !== null && tierIdx + 1 < TIERS.length ? TIERS[tierIdx + 1] : null;
  return {
    tier: tierIdx === null ? null : TIERS[tierIdx].id,
    form: formNow,
    counted: n,
    placement: { done: Math.min(n, PLACEMENT), needed: PLACEMENT },
    next: above ? { tier: above.id, formNeeded: above.floor } : null,
    recentForm: recent.slice(-RECENT_POINTS),
  };
}

/** The same rating over ranked-set decisions only (docs/ranked-6max.md section 6). Ranked decisions are graded by the
 * server; the Drill's and the practice table's are graded in the app, so a public leaderboard uses this. */
export function rankedSnapshot(decisions: readonly RankDecision[]): RankSnapshot {
  return rankSnapshot(decisions.filter((d) => d.source === "ranked"));
}
