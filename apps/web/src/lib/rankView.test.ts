import { describe, expect, it } from "vitest";
import type { RankSnapshot, TierId } from "./rank";
import { changeText, currentChange, describeChange, placingLeft, tierLabel, tierProgress } from "./rankView";

function snap(over: Partial<RankSnapshot> = {}): RankSnapshot {
  return {
    track: "drill",
    tier: null,
    form: null,
    counted: 0,
    placement: { done: 0, needed: 20 },
    next: null,
    recentForm: [],
    ...over,
  };
}
const ranked = (tier: TierId, form: number, counted = 30): RankSnapshot =>
  snap({ tier, form, counted, placement: { done: 20, needed: 20 } });

describe("tierProgress", () => {
  it("is null while placing", () => {
    expect(tierProgress(snap())).toBeNull();
  });

  it("measures how far through the tier you are, and the points to the next", () => {
    // Gold is 60 to 74.99; Platinum starts at 75. Form 67.5 is halfway.
    const p = tierProgress(ranked("gold", 67.5));
    expect(p).toMatchObject({ tier: "gold", label: "Gold", nextLabel: "Platinum", toNext: 7.5 });
    expect(p?.fraction).toBeCloseTo(0.5, 5);
  });

  it("reads as zero just under a floor (the demotion buffer) and never negative", () => {
    expect(tierProgress(ranked("gold", 58))?.fraction).toBe(0);
  });

  it("has nothing above the top tier", () => {
    expect(tierProgress(ranked("diamond", 97))).toMatchObject({ fraction: 1, toNext: null, nextLabel: null });
  });
});

describe("placingLeft", () => {
  it("counts the graded hands still needed, never below zero", () => {
    expect(placingLeft(snap({ placement: { done: 12, needed: 20 } }))).toBe(8);
    expect(placingLeft(snap({ placement: { done: 20, needed: 20 } }))).toBe(0);
  });
});

describe("describeChange", () => {
  it("says nothing changed when nothing new counted", () => {
    expect(describeChange(ranked("gold", 66, 40), ranked("gold", 66, 40)).kind).toBe("none");
  });

  it("keeps placing until the twentieth counted hand", () => {
    const after = snap({ counted: 12, placement: { done: 12, needed: 20 } });
    expect(describeChange(snap({ counted: 4, placement: { done: 4, needed: 20 } }), after)).toEqual({
      kind: "placing",
      done: 12,
      needed: 20,
    });
  });

  it("notices getting placed, promoted, demoted, and staying put", () => {
    expect(describeChange(snap({ counted: 15 }), ranked("silver", 52, 21))).toEqual({ kind: "placed", tier: "silver" });
    expect(describeChange(ranked("silver", 58), ranked("gold", 61, 45))).toEqual({ kind: "promoted", from: "silver", to: "gold" });
    expect(describeChange(ranked("gold", 61), ranked("silver", 55, 45))).toEqual({ kind: "demoted", from: "gold", to: "silver" });
    expect(describeChange(ranked("gold", 61), ranked("gold", 66, 45))).toEqual({
      kind: "same",
      tier: "gold",
      formBefore: 61,
      formAfter: 66,
    });
  });
});

describe("changeText", () => {
  it("celebrates a promotion and getting placed, but not a demotion", () => {
    const gold = ranked("gold", 61);
    expect(changeText({ kind: "promoted", from: "silver", to: "gold" }, gold)).toMatchObject({
      headline: "Promoted to Gold!",
      detail: "Up from Silver.",
      celebrate: true,
    });
    expect(changeText({ kind: "placed", tier: "silver" }, ranked("silver", 52))).toMatchObject({
      headline: "You placed at Silver!",
      celebrate: true,
    });
    const down = changeText({ kind: "demoted", from: "gold", to: "silver" }, ranked("silver", 55));
    expect(down).toMatchObject({ headline: "Back to Silver", celebrate: false });
    expect(down.detail).toContain("back to Gold");
  });

  it("shows movement inside a tier and the points to the next one", () => {
    const after = ranked("gold", 66);
    const up = changeText({ kind: "same", tier: "gold", formBefore: 61, formAfter: 66 }, after);
    expect(up.headline).toBe("Gold · 66%");
    expect(up.detail).toBe("Up 5 points. 9 points to Platinum.");
    expect(changeText({ kind: "same", tier: "gold", formBefore: 70, formAfter: 66 }, after).detail).toBe("Down 4 points. 9 points to Platinum.");
    expect(changeText({ kind: "same", tier: "gold", formBefore: 66, formAfter: 66 }, after).detail).toBe("Holding steady. 9 points to Platinum.");
    expect(changeText({ kind: "same", tier: "diamond", formBefore: 95, formAfter: 96 }, ranked("diamond", 96)).detail).toBe(
      "Up 1 point. You're at the top.",
    );
  });

  it("counts down placement in plain words", () => {
    expect(changeText({ kind: "placing", done: 12, needed: 20 }, snap()).detail).toBe("8 more graded hands to find your level.");
    expect(changeText({ kind: "placing", done: 19, needed: 20 }, snap()).detail).toBe("One more graded hand to find your level.");
  });

  it("explains an unchanged rank", () => {
    expect(changeText({ kind: "none" }, snap()).detail).toMatch(/already played today/);
  });

  it("labels every tier", () => {
    expect(tierLabel("platinum")).toBe("Platinum");
  });

  it("describes where you stand without claiming any movement when there is nothing to compare with", () => {
    const now = ranked("gold", 66);
    const c = currentChange(now);
    expect(c).toEqual({ kind: "current", tier: "gold", form: 66 });
    expect(changeText(c, now)).toEqual({ headline: "Gold · 66%", detail: "9 points to Platinum.", celebrate: false });
    expect(currentChange(snap({ counted: 5, placement: { done: 5, needed: 20 } }))).toEqual({ kind: "placing", done: 5, needed: 20 });
  });
});
