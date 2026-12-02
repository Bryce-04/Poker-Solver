import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearHeld, readHeld, readRelaxed, saveHeld, writeRelaxed } from "./rankedHeld";

const ANSWERS = [
  { spot: 0, action: "fold", ms: 1200 },
  { spot: 1, action: null, ms: 15000 },
];

beforeEach(() => window.localStorage.clear());

describe("answers held on the device", () => {
  it("round-trips the answers for a set, per account", () => {
    saveHeld("a@b.c", "set-1", ANSWERS);
    expect(readHeld("a@b.c", "set-1")).toEqual(ANSWERS);
    expect(readHeld("someone@else.com", "set-1")).toEqual([]);
  });

  it("returns nothing for a different set (the stored answers belong to another one)", () => {
    saveHeld("a@b.c", "set-1", ANSWERS);
    expect(readHeld("a@b.c", "set-2")).toEqual([]);
  });

  it("can be cleared", () => {
    saveHeld("a@b.c", "set-1", ANSWERS);
    clearHeld("a@b.c");
    expect(readHeld("a@b.c", "set-1")).toEqual([]);
  });

  it("treats damaged storage as empty", () => {
    window.localStorage.setItem("poker-solver.ranked.held.v1:a@b.c", "{not json");
    expect(readHeld("a@b.c", "set-1")).toEqual([]);
    window.localStorage.setItem("poker-solver.ranked.held.v1:a@b.c", JSON.stringify({ setId: "set-1", answers: "oops" }));
    expect(readHeld("a@b.c", "set-1")).toEqual([]);
  });

  it("never throws when storage is blocked", () => {
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(() => saveHeld("a@b.c", "set-1", ANSWERS)).not.toThrow();
    expect(() => writeRelaxed(true)).not.toThrow();
    spy.mockRestore();
  });
});

describe("the relaxed clock setting", () => {
  it("is off until turned on, and remembers", () => {
    expect(readRelaxed()).toBe(false);
    writeRelaxed(true);
    expect(readRelaxed()).toBe(true);
    writeRelaxed(false);
    expect(readRelaxed()).toBe(false);
  });
});
