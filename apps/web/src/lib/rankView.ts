// What the rank screens say (docs/rank-mvp.md 5). Pure functions over a RankSnapshot, so the wording and
// the arithmetic are tested on their own and the components stay thin.

import { TIER_ORDER, tiersFor, type RankSnapshot, type TierId, type Track } from "./rank";

export const tierLabel = (id: TierId): string => id.charAt(0).toUpperCase() + id.slice(1);
const tierIndex = (id: TierId): number => TIER_ORDER.indexOf(id);

/** What each rating is called on screen. */
export const TRACK_LABEL: Record<Track, string> = { drill: "Drill", ranked: "Ranked" };
const round1 = (x: number): number => Math.floor(x * 10 + 0.5) / 10;
const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
const points = (n: number): string => (n === 1 ? "1 point" : `${n} points`);

export interface TierProgress {
  tier: TierId;
  label: string;
  form: number;
  /** How far through the tier you are, 0 to 1 (1 at the top tier). Form can sit just under the tier's floor
   * (the demotion buffer), which reads as 0. */
  fraction: number;
  /** Points of form to the next tier, or null at the top. */
  toNext: number | null;
  nextLabel: string | null;
}

/** Where you stand inside your tier, or null while you are still placing. */
export function tierProgress(s: RankSnapshot): TierProgress | null {
  if (s.tier === null || s.form === null) return null;
  const tiers = tiersFor(s.track);
  const idx = tierIndex(s.tier);
  const next = tiers[idx + 1];
  return {
    tier: s.tier,
    label: tierLabel(s.tier),
    form: s.form,
    fraction: next ? clamp01((s.form - tiers[idx].floor) / (next.floor - tiers[idx].floor)) : 1,
    toNext: next ? Math.max(0, round1(next.floor - s.form)) : null,
    nextLabel: next ? next.label : null,
  };
}

/** Graded hands still needed before you get a rank. */
export const placingLeft = (s: RankSnapshot): number => Math.max(0, s.placement.needed - s.placement.done);

export type RankChange =
  | { kind: "none" }
  | { kind: "placing"; done: number; needed: number }
  | { kind: "placed"; tier: TierId }
  | { kind: "promoted"; from: TierId; to: TierId }
  | { kind: "demoted"; from: TierId; to: TierId }
  | { kind: "same"; tier: TierId; formBefore: number; formAfter: number }
  /** No "before" to compare with (the rank hadn't loaded when the session began): just where you are now. */
  | { kind: "current"; tier: TierId; form: number };

/** What a session did to the rank, from the snapshot before it to the one after. */
export function describeChange(before: RankSnapshot, after: RankSnapshot): RankChange {
  if (after.counted === before.counted) return { kind: "none" }; // nothing new counted (repeats of today's spots)
  if (after.tier === null || after.form === null) {
    return { kind: "placing", done: after.placement.done, needed: after.placement.needed };
  }
  if (before.tier === null || before.form === null) return { kind: "placed", tier: after.tier };
  const was = tierIndex(before.tier);
  const now = tierIndex(after.tier);
  if (now > was) return { kind: "promoted", from: before.tier, to: after.tier };
  if (now < was) return { kind: "demoted", from: before.tier, to: after.tier };
  return { kind: "same", tier: after.tier, formBefore: before.form, formAfter: after.form };
}

/** Where you stand, for when there is no earlier rank to compare with. */
export function currentChange(after: RankSnapshot): RankChange {
  if (after.tier === null || after.form === null) {
    return { kind: "placing", done: after.placement.done, needed: after.placement.needed };
  }
  return { kind: "current", tier: after.tier, form: after.form };
}

export interface ChangeText {
  headline: string;
  detail: string;
  /** Worth a celebration (a promotion, or getting placed). */
  celebrate: boolean;
}

/** The words for a change. Promotion is celebrated; demotion is calm and points forward. */
export function changeText(change: RankChange, after: RankSnapshot): ChangeText {
  switch (change.kind) {
    case "none":
      return {
        headline: "Your rank is unchanged",
        detail: "Spots you've already played today don't count again.",
        celebrate: false,
      };
    case "placing": {
      const left = Math.max(0, change.needed - change.done);
      return {
        headline: `Placement: ${change.done} of ${change.needed}`,
        detail: left === 1 ? "One more graded hand to find your level." : `${left} more graded hands to find your level.`,
        celebrate: false,
      };
    }
    case "placed":
      return { headline: `You placed at ${tierLabel(change.tier)}!`, detail: "Keep playing to climb.", celebrate: true };
    case "promoted":
      return {
        headline: `Promoted to ${tierLabel(change.to)}!`,
        detail: `Up from ${tierLabel(change.from)}.`,
        celebrate: true,
      };
    case "demoted":
      return {
        headline: `Back to ${tierLabel(change.to)}`,
        detail: `One good session gets you back to ${tierLabel(change.from)}.`,
        celebrate: false,
      };
    case "current": {
      const progress = tierProgress(after);
      const toNext = progress?.toNext != null && progress.nextLabel ? `${points(progress.toNext)} to ${progress.nextLabel}.` : "You're at the top.";
      return { headline: `${tierLabel(change.tier)} · ${change.form}%`, detail: toNext, celebrate: false };
    }
    case "same": {
      const delta = round1(change.formAfter - change.formBefore);
      const move = delta > 0 ? `Up ${points(delta)}.` : delta < 0 ? `Down ${points(Math.abs(delta))}.` : "Holding steady.";
      const progress = tierProgress(after);
      const toNext =
        progress?.toNext != null && progress.nextLabel ? ` ${points(progress.toNext)} to ${progress.nextLabel}.` : " You're at the top.";
      return { headline: `${tierLabel(change.tier)} · ${change.formAfter}%`, detail: `${move}${toNext}`, celebrate: false };
    }
  }
}
