import { describe, expect, it } from "vitest";
import { advance, configFor, inBank, nextSpot, resumeClock, secondsShown, startClock } from "./rankedClock";

const CFG = { perSpotMs: 15_000, bankMs: 30_000 };

describe("the ranked clock", () => {
  it("starts with a full hand and a full bank", () => {
    expect(startClock(CFG)).toEqual({ spotLeftMs: 15_000, bankLeftMs: 30_000 });
  });

  it("spends the hand's own time first, then the bank, then expires", () => {
    let s = startClock(CFG);
    let r = advance(s, 10_000);
    expect(r).toEqual({ state: { spotLeftMs: 5_000, bankLeftMs: 30_000 }, expired: false });
    r = advance(r.state, 8_000); // 5s of the hand, 3s of the bank
    expect(r.state).toEqual({ spotLeftMs: 0, bankLeftMs: 27_000 });
    expect(inBank(r.state)).toBe(true);
    r = advance(r.state, 27_000);
    expect(r).toEqual({ state: { spotLeftMs: 0, bankLeftMs: 0 }, expired: true });
    s = r.state;
    expect(advance(s, 1000).expired).toBe(true); // and stays expired
  });

  it("is not expired while any time is left, even if the hand's own time is gone", () => {
    expect(advance({ spotLeftMs: 0, bankLeftMs: 1 }, 0).expired).toBe(false);
  });

  it("never goes negative and ignores a clock that went backwards", () => {
    expect(advance(startClock(CFG), 1_000_000).state).toEqual({ spotLeftMs: 0, bankLeftMs: 0 });
    expect(advance(startClock(CFG), -50)).toEqual({ state: startClock(CFG), expired: false });
  });

  it("gives the next hand its full time back but carries the bank over", () => {
    const after = advance(startClock(CFG), 20_000).state; // 5s into the bank
    expect(nextSpot(after, CFG)).toEqual({ spotLeftMs: 15_000, bankLeftMs: 25_000 });
  });

  it("shows the hand's seconds, then the bank's, rounding up so it never shows 0 while time remains", () => {
    expect(secondsShown({ spotLeftMs: 14_100, bankLeftMs: 30_000 })).toBe(15);
    expect(secondsShown({ spotLeftMs: 0, bankLeftMs: 12_300 })).toBe(13);
    expect(secondsShown({ spotLeftMs: 1, bankLeftMs: 30_000 })).toBe(1);
  });

  it("doubles both numbers when relaxed, and changes nothing otherwise", () => {
    expect(configFor(CFG, false)).toBe(CFG);
    expect(configFor(CFG, true)).toEqual({ perSpotMs: 30_000, bankMs: 60_000 });
  });

  it("on resume, takes what earlier answers spent from the bank so it doesn't refill", () => {
    expect(resumeClock(CFG, [])).toEqual({ spotLeftMs: 15_000, bankLeftMs: 30_000 });
    expect(resumeClock(CFG, [4_000, 20_000, 9_000])).toEqual({ spotLeftMs: 15_000, bankLeftMs: 25_000 }); // only the 5s over
    expect(resumeClock(CFG, [999_999])).toEqual({ spotLeftMs: 15_000, bankLeftMs: 0 }); // never below zero
  });
});
