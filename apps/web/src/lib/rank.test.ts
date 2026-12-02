// The rank formula (lib/rank.ts). The shared fixtures are also run by apps/api/tests/test_rank.py,
// so the TypeScript and Python formulas cannot drift apart.
import { describe, expect, it } from "vitest";
import fixtures from "../data/rank.fixtures.json";
import { DEMOTE_BUFFER, PLACEMENT, RECENT_POINTS, SOURCE_WEIGHT, TIERS, rankSnapshot, rankedSnapshot, type RankDecision } from "./rank";

interface Case {
  name: string;
  rankedOnly?: boolean;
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
    it(c.name, () => {
      const snap = (c.rankedOnly ? rankedSnapshot : rankSnapshot)(c.decisions);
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

describe("rankSnapshot", () => {
  it("needs twenty counted decisions to place", () => {
    expect(rankSnapshot(Array.from({ length: PLACEMENT - 1 }, (_, i) => d(i, 1))).tier).toBeNull();
    expect(rankSnapshot(Array.from({ length: PLACEMENT }, (_, i) => d(i, 1))).tier).toBe("diamond");
  });

  it("drops a repeat of the same spot on the same UTC day, but not the next day", () => {
    const day = 86_400_000;
    const snap = rankSnapshot([
      d(0, 1, { spotId: "x", at: 0 }),
      d(1, 1, { spotId: "x", at: 5000 }),
      d(2, 1, { spotId: "x", at: day + 1 }),
    ]);
    expect(snap.counted).toBe(2);
  });

  it("keeps at most twenty trend points", () => {
    expect(rankSnapshot(Array.from({ length: 60 }, (_, i) => d(i, 1))).recentForm).toHaveLength(RECENT_POINTS);
  });

  it("has tiers in order starting at zero, and a positive demotion buffer", () => {
    expect(TIERS[0].floor).toBe(0);
    expect(TIERS.map((t) => t.floor)).toEqual([...TIERS.map((t) => t.floor)].sort((a, b) => a - b));
    expect(DEMOTE_BUFFER).toBeGreaterThan(0);
  });
});

describe("ranked decisions", () => {
  const same = { spotId: "s", at: 1000 };

  it("count in full", () => {
    expect(SOURCE_WEIGHT.ranked).toBe(1);
    const snap = rankSnapshot(Array.from({ length: PLACEMENT }, (_, i) => d(i, 1, { source: "ranked" })));
    expect(snap).toMatchObject({ tier: "diamond", counted: PLACEMENT });
  });

  it("are not cancelled by practising the same spot the same day (the rule is per source)", () => {
    expect(rankSnapshot([d(0, 1, { source: "table", ...same }), d(1, 1, { source: "ranked", ...same })]).counted).toBe(2);
    expect(rankSnapshot([d(0, 1, { source: "ranked", ...same }), d(1, 1, { source: "ranked", ...same })]).counted).toBe(1);
  });

  it("are all the ranked-only rating looks at", () => {
    const mixed = [
      ...Array.from({ length: 20 }, (_, i) => d(i, 0, { source: "ranked" })),
      ...Array.from({ length: 30 }, (_, i) => d(100 + i, 1)),
    ];
    expect(rankedSnapshot(mixed)).toMatchObject({ counted: 20, form: 0 });
    expect(rankSnapshot(mixed).counted).toBe(50);
  });
});
