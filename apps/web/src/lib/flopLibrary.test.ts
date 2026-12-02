import { gradeAction } from "./drill";
import {
  CLOSE_TOP,
  MATCHUP_IDS,
  dealFlop,
  loadLibrary,
  matchupFor,
  randomFlop,
  type FlopLibrary,
  type FlopSetup,
} from "./flopLibrary";
import { mulberry32 } from "./practiceTable";

const lib = (id: string) => loadLibrary(id);
const norm = (a: string, b: string) => (a < b ? a + b : b + a);
const top = (mix: Record<string, number>) => Math.max(...Object.values(mix));

/** The row for a hand, found here by scanning the raw list (not through the module's own index). */
function rowOf(l: FlopLibrary, boardCards: string[], seat: "oop" | "ip", cards: [string, string], node: string) {
  const board = l.boards.find((b) => b.board.join() === boardCards.join())!;
  const list = seat === "oop" ? board.oop : board.ip;
  const i = list.findIndex((k) => norm(k.slice(0, 2), k.slice(2)) === norm(cards[0], cards[1]));
  const n = board.nodes[node];
  return i < 0 ? null : Object.fromEntries(n.actions.map((a, k) => [a, n.p[i][k] / 100]));
}

describe("the matchups", () => {
  it("names a library for the three single-raised pots it has solved, and nothing else", () => {
    expect(matchupFor("BTN", "BB")).toBe("btn-bb");
    expect(matchupFor("CO", "BB")).toBe("co-bb");
    expect(matchupFor("SB", "BB")).toBe("sb-bb");
    expect(matchupFor("UTG", "BB")).toBeNull();
    expect(matchupFor("BB", "BTN")).toBeNull();
    expect(MATCHUP_IDS).toHaveLength(3);
  });

  it("loads each file once, with 24 flops solved to the target", async () => {
    for (const id of MATCHUP_IDS) {
      const l = await lib(id);
      expect(l.boards).toHaveLength(24);
      expect(l.worstExploitabilityPct).toBeLessThanOrEqual(0.5 + 1e-9);
      expect(await lib(id)).toBe(l);
    }
    await expect(loadLibrary("nope")).rejects.toThrow();
  });
});

describe("dealing a hand onto a solved flop", () => {
  const hero = (matchup: string, heroSeat: "BB" | "BTN", villainSeat: "BB" | "BTN"): FlopSetup => ({
    matchup,
    heroSeat,
    villainSeat,
    heroCards: ["Ah", "Kd"],
    villainCards: ["Qs", "Qc"],
  });

  it("never puts a hole card on the board, and the strategy is the library's row for that exact hand", async () => {
    const l = await lib("btn-bb");
    for (let seed = 1; seed <= 40; seed++) {
      const setup = hero("btn-bb", seed % 2 ? "BB" : "BTN", seed % 2 ? "BTN" : "BB");
      const deal = dealFlop(l, setup, mulberry32(seed))!;
      expect(deal.spot.board.filter((c) => [...setup.heroCards, ...setup.villainCards].includes(c))).toEqual([]);
      const node = deal.spot.situation === "first_to_act" ? "root" : deal.spot.situation === "facing_check" ? "check" : deal.spot.facing!;
      const expected = rowOf(l, deal.spot.board, deal.heroIsOop ? "oop" : "ip", setup.heroCards, node)!;
      expect(deal.spot.mix).toEqual(expected);
      expect(deal.spot.actions).toEqual(Object.keys(expected));
    }
  });

  it("out of position you act first; in position you face what the bot's own hand does", async () => {
    const l = await lib("btn-bb");
    const oop = dealFlop(l, hero("btn-bb", "BB", "BTN"), mulberry32(3))!;
    expect(oop.heroIsOop).toBe(true);
    expect(oop.spot.situation).toBe("first_to_act");
    expect(oop.botLine).toBe("");

    const seen = new Set<string>();
    for (let seed = 1; seed <= 60; seed++) {
      const ip = dealFlop(l, hero("btn-bb", "BTN", "BB"), mulberry32(seed), false)!;
      expect(ip.heroIsOop).toBe(false);
      seen.add(ip.spot.situation);
      expect(ip.botLine).toMatch(ip.spot.situation === "facing_check" ? /^The BB checks\.$/ : /^The BB bets [\d.]+bb( \(\d+% of the pot\))?\.$/);
      if (ip.spot.situation === "facing_bet") {
        expect(["bet_small", "bet_medium", "bet_large"]).toContain(ip.spot.facing); // never a jam
        expect(ip.spot.actions).toContain("fold");
      } else {
        expect(ip.spot.actions).toContain("check");
      }
    }
    expect(seen).toEqual(new Set(["facing_check", "facing_bet"]));
  });

  it("the bot's action follows its own strategy: a hand that always checks never bets", async () => {
    const l = await lib("btn-bb");
    const board = l.boards[0];
    const row = board.nodes.root.p.findIndex((r) => r[board.nodes.root.actions.indexOf("check")] === 100);
    expect(row).toBeGreaterThanOrEqual(0);
    const key = board.oop[row];
    const villainCards: [string, string] = [key.slice(0, 2), key.slice(2)];
    const heroCards = board.ip.map((k) => [k.slice(0, 2), k.slice(2)] as [string, string]).find((c) => !c.some((x) => villainCards.includes(x)))!;
    for (let seed = 1; seed <= 30; seed++) {
      const deal = dealFlop(l, { matchup: "btn-bb", heroSeat: "BTN", villainSeat: "BB", heroCards, villainCards }, mulberry32(seed), false)!;
      // The library's boards are shuffled, so the deal may land on a different board: the bot's hand is only
      // fixed to "always checks" on the first one. Where that board is used, the bot must have checked.
      if (deal.spot.board.join() === board.board.join()) expect(deal.spot.situation).toBe("facing_check");
    }
  });

  it("prefers a close call: with closeOnly the answer is mixed whenever the library has a board where it is", async () => {
    const l = await lib("btn-bb");
    const setup = hero("btn-bb", "BB", "BTN");
    const mixedExists = l.boards.some((b) => {
      if (b.board.some((c) => [...setup.heroCards, ...setup.villainCards].includes(c))) return false;
      const m = rowOf(l, b.board, "oop", setup.heroCards, "root");
      return m !== null && top(m) < CLOSE_TOP;
    });
    for (let seed = 1; seed <= 30; seed++) {
      const deal = dealFlop(l, setup, mulberry32(seed), true)!;
      if (mixedExists) expect(top(deal.spot.mix)).toBeLessThan(CLOSE_TOP);
    }
  });

  it("is repeatable from a seed, and gives back null when a hand is not in the range at all", async () => {
    const l = await lib("btn-bb");
    const a = dealFlop(l, hero("btn-bb", "BB", "BTN"), mulberry32(9));
    const b = dealFlop(l, hero("btn-bb", "BB", "BTN"), mulberry32(9));
    expect(a).toEqual(b);
    const junk: FlopSetup = { ...hero("btn-bb", "BB", "BTN"), heroCards: ["7d", "2c"] };
    expect(dealFlop(l, junk, mulberry32(1))).toBeNull();
  });

  it("every deal can be graded with the Drill's own grading", async () => {
    const l = await lib("sb-bb");
    const deal = dealFlop(l, { matchup: "sb-bb", heroSeat: "SB", villainSeat: "BB", heroCards: ["Ah", "Kd"], villainCards: ["Qs", "Qc"] }, mulberry32(5))!;
    expect(deal.heroIsOop).toBe(true); // the SB acts first against the BB
    const grades = deal.spot.actions.map((a) => gradeAction(deal.spot, a));
    expect(grades.filter((g) => g.verdict === "best").length).toBeGreaterThanOrEqual(1);
  });
});

describe("the Flops mode", () => {
  it("deals a gradeable hand for every matchup, with distinct cards", async () => {
    for (const id of MATCHUP_IDS) {
      const l = await lib(id);
      for (let seed = 1; seed <= 25; seed++) {
        const deal = randomFlop(l, mulberry32(seed))!;
        expect(deal).not.toBeNull();
        const cards = [...deal.spot.board, ...deal.setup.heroCards, ...deal.setup.villainCards];
        expect(new Set(cards).size).toBe(7);
        expect(deal.setup.matchup).toBe(id);
        expect([l.oop, l.ip]).toContain(deal.setup.heroSeat);
      }
    }
  });

  it("mostly deals real decisions: more mixed than a random deal would be", async () => {
    const l = await lib("btn-bb");
    let close = 0;
    for (let seed = 1; seed <= 60; seed++) if (top(randomFlop(l, mulberry32(seed))!.spot.mix) < CLOSE_TOP) close++;
    expect(close).toBeGreaterThanOrEqual(45);
  });
});
