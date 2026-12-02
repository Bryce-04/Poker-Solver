// The rating formula (lib/rank.ts). The shared fixtures are also run by apps/api/tests/test_rank.py,
// so the TypeScript and Python formulas cannot drift apart.
import { describe, expect, it } from "vitest";
import fixtures from "../data/rank.fixtures.json";
import {
  DEMOTE_BUFFER,
  PLACEMENT,
  RECENT_POINTS,
  SOURCE_WEIGHT,
  TIERS_BY_TRACK,
  TRACKS,
  emptyRating,
  ratingSnapshot,
  ratingsOf,
  type RankDecision,
  type Track,
} from "./rank";

interface Case {
  name: string;
  track: Track;
  decisions: RankDecision[];
  expected: {
    tier: string | null;
    form: number | null;
    counted: number;
    placementDone: number;
    nextTier: string | null;
    nextFormNeeded: number | null;
    recentForm: number[];
  };
}

describe("shared fixtures", () => {
  for (const c of fixtures.cases as Case[]) {
    it(`${c.track}: ${c.name}`, () => {
      const snap = ratingSnapshot(c.decisions, c.track);
      expect(snap.track).toBe(c.track);
      expect(snap.tier).toBe(c.expected.tier);
      expect(snap.form).toBe(c.expected.form);
      expect(snap.counted).toBe(c.expected.counted);
      expect(snap.placement.done).toBe(c.expected.placementDone);
      expect(snap.next?.tier ?? null).toBe(c.expected.nextTier);
      expect(snap.next?.formNeeded ?? null).toBe(c.expected.nextFormNeeded);
      expect(snap.recentForm).toEqual(c.expected.recentForm);
    });
  }
});

const d = (i: number, points: number, over: Partial<RankDecision> = {}): RankDecision => ({
  id: `id${String(i).padStart(4, "0")}`,
  source: "drill",
  spotId: `s${i}`,
  points,
  at: 1000 * i,
  ...over,
});
const ofSource = (source: string, n: number, points: number, from = 0) =>
  Array.from({ length: n }, (_, i) => d(from + i, points, { source }));

describe("the two ratings", () => {
  it("are the Drill's and the ranked sets', each fed by the source of the same name, with floors of their own", () => {
    expect(TRACKS).toEqual(["drill", "ranked"]);
    expect(Object.keys(SOURCE_WEIGHT).sort()).toEqual(["drill", "ranked"]);
    for (const track of TRACKS) {
      const floors = TIERS_BY_TRACK[track].map((t) => t.floor);
      expect(floors[0]).toBe(0);
      expect(floors).toEqual([...floors].sort((a, b) => a - b));
      expect(TIERS_BY_TRACK[track].map((t) => t.id)).toEqual(["bronze", "silver", "gold", "platinum", "diamond"]);
    }
    expect(TIERS_BY_TRACK.drill).not.toEqual(TIERS_BY_TRACK.ranked); // one scale does not fit both
    expect(DEMOTE_BUFFER).toBeGreaterThan(0);
  });

  it("ratingsOf gives both, each saying which it is", () => {
    const both = ratingsOf([...ofSource("drill", 20, 1), ...ofSource("ranked", 20, 0, 100)]);
    expect(both.drill).toMatchObject({ track: "drill", tier: "diamond" });
    expect(both.ranked).toMatchObject({ track: "ranked", tier: "bronze" });
  });

  it("start empty", () => {
    expect(emptyRating("ranked")).toMatchObject({ track: "ranked", tier: null, form: null, counted: 0 });
  });

  it("count a decision only toward the track of its own source", () => {
    const mixed = [...ofSource("drill", 20, 1), ...ofSource("ranked", 20, 0, 100)];
    expect(ratingSnapshot(mixed, "drill").form).toBe(100);
    expect(ratingSnapshot(mixed, "ranked").form).toBe(0);
  });

  it("ignore a source that is not rated (the practice table's hands, an old client's)", () => {
    for (const source of ["table", "lesson", "anything-else"]) {
      for (const track of TRACKS) expect(ratingSnapshot(ofSource(source, 40, 1), track).counted).toBe(0);
    }
  });

  it("apply the once-a-day rule per source", () => {
    const same = { spotId: "s", at: 1000 };
    const both = [d(0, 1, { source: "drill", ...same }), d(1, 1, { source: "ranked", ...same })];
    expect(ratingSnapshot(both, "drill").counted).toBe(1);
    expect(ratingSnapshot(both, "ranked").counted).toBe(1);
    const twice = [d(0, 1, { source: "ranked", ...same }), d(1, 1, { source: "ranked", ...same })];
    expect(ratingSnapshot(twice, "ranked").counted).toBe(1);
  });

  it("count the same spot again the next day", () => {
    const day = 86_400_000;
    const snap = ratingSnapshot([d(0, 1, { spotId: "x", at: 0 }), d(1, 1, { spotId: "x", at: 5000 }), d(2, 1, { spotId: "x", at: day + 1 })], "drill");
    expect(snap.counted).toBe(2);
  });

  it("place at twenty counted decisions", () => {
    expect(ratingSnapshot(ofSource("drill", PLACEMENT - 1, 1), "drill").tier).toBeNull();
    expect(ratingSnapshot(ofSource("drill", PLACEMENT, 1), "drill").tier).toBe("diamond");
  });

  it("keep at most twenty trend points", () => {
    expect(ratingSnapshot(ofSource("drill", 60, 1), "drill").recentForm).toHaveLength(RECENT_POINTS);
  });

  it("make the same form a different tier in each track (54% is silver on the Drill, bronze in ranked)", () => {
    const even54 = Array.from({ length: 50 }, (_, i) => Math.floor(0.54 * (i + 1)) - Math.floor(0.54 * i));
    const as = (source: string) => even54.map((p, i) => d(i, p, { source }));
    expect(ratingSnapshot(as("drill"), "drill").tier).toBe("silver");
    expect(ratingSnapshot(as("ranked"), "ranked").tier).toBe("bronze");
  });

  it("name each track's own next floor", () => {
    const at75 = (source: string) => Array.from({ length: 20 }, (_, i) => d(i, i % 4 ? 1 : 0, { source }));
    expect(ratingSnapshot(at75("drill"), "drill")).toMatchObject({ form: 75, tier: "platinum", next: { tier: "diamond", formNeeded: 88 } });
    expect(ratingSnapshot(at75("ranked"), "ranked")).toMatchObject({ form: 75, tier: "gold", next: { tier: "platinum", formNeeded: 80 } });
  });
});
