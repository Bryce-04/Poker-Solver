import { gradeAction } from "./drill";
import {
  CLOSE_TOP,
  MATCHUP_IDS,
  SINGLE_RAISED_IDS,
  THREE_BET_IDS,
  dealFlop,
  dealRiver,
  dealTurn,
  describeMatchup,
  followUp,
  hasNextLibrary,
  hasTurnLibrary,
  loadLibrary,
  loadRiverLibrary,
  loadTurnLibrary,
  matchupFor,
  pickMatchupId,
  randomFlop,
  type FlopDeal,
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
  it("names a library for every single-raised pot the practice table can produce, and nothing else", () => {
    const solved: Array<[string, string, string]> = [
      ["BTN", "BB", "btn-bb"], ["CO", "BB", "co-bb"], ["SB", "BB", "sb-bb"], ["UTG", "BB", "utg-bb"], ["HJ", "BB", "hj-bb"],
      ["HJ", "BTN", "hj-btn"], ["CO", "BTN", "co-btn"], ["CO", "SB", "co-sb"], ["BTN", "SB", "btn-sb"],
    ];
    for (const [opener, defender, id] of solved) expect(matchupFor(opener as never, defender as never), id).toBe(id);
    for (const [opener, defender, id] of solved) expect(matchupFor(opener as never, defender as never, true), `${id} 3-bet`).toBe(`${id}-3b`);
    expect(matchupFor("BB", "BTN")).toBeNull();
    expect(matchupFor("UTG", "BTN")).toBeNull(); // not a pair the charts have
    expect(matchupFor("UTG", "BTN", true)).toBeNull();
    expect(SINGLE_RAISED_IDS).toHaveLength(9);
    expect(THREE_BET_IDS).toHaveLength(9);
    expect(MATCHUP_IDS).toHaveLength(18);
    expect([...SINGLE_RAISED_IDS].sort()).toEqual(solved.map(([, , id]) => id).sort());
    expect([...THREE_BET_IDS].sort()).toEqual(solved.map(([, , id]) => `${id}-3b`).sort());
  });

  it("describes a matchup in words, and picks single-raised pots three times in four for the Flops mode", () => {
    expect(describeMatchup("btn-bb")).toBe("BTN vs BB single-raised pot");
    expect(describeMatchup("hj-btn-3b")).toBe("HJ vs BTN 3-bet pot");
    const rng = mulberry32(4);
    let threeBet = 0;
    for (let i = 0; i < 4000; i++) if (pickMatchupId(rng).endsWith("-3b")) threeBet++;
    expect(threeBet / 4000).toBeGreaterThan(0.2);
    expect(threeBet / 4000).toBeLessThan(0.3);
  });

  it("a 3-bet pot's file has the 3-bet pot's pot and shallower stacks, with the opener's call range against the defender's 3-bet range", async () => {
    for (const id of THREE_BET_IDS) {
      const l = await lib(id);
      expect(l.potBb, id).toBeGreaterThanOrEqual(18);
      expect(l.potBb, id).toBeLessThanOrEqual(19.5);
      expect(l.stackBb, id).toBe(91);
      // Far fewer hands than a single-raised pot: only the 3-betting and calling ranges are left.
      const single = await lib(id.replace(/-3b$/, ""));
      expect(l.boards[0].ip.length + l.boards[0].oop.length, id).toBeLessThan(single.boards[0].ip.length + single.boards[0].oop.length);
    }
  }, 120_000);

  it("loads each file once, with 24 flops solved to the target", async () => {
    for (const id of MATCHUP_IDS) {
      const l = await lib(id);
      expect(l.boards).toHaveLength(24);
      expect(l.worstExploitabilityPct).toBeLessThanOrEqual(0.5 + 1e-9);
      expect(await lib(id)).toBe(l);
    }
    await expect(loadLibrary("nope")).rejects.toThrow();
  }, 120_000); // eighteen files of up to 1.3 MB each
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

describe("following a hand to the turn", () => {
  let turns: FlopLibrary;
  beforeAll(async () => {
    turns = await loadTurnLibrary("btn-bb");
  }, 120_000);

  /** A flop deal where hero (out of position or in) holds these cards against the other two; the library's first board. */
  async function flopWith(heroIsOop: boolean, heroCards: [string, string], villainCards: [string, string], seed = 1) {
    const l = await lib("btn-bb");
    const setup: FlopSetup = {
      matchup: "btn-bb",
      heroSeat: heroIsOop ? "BB" : "BTN",
      villainSeat: heroIsOop ? "BTN" : "BB",
      heroCards,
      villainCards,
    };
    return dealFlop(l, setup, mulberry32(seed), false)!;
  }

  const keyCards = (k: string): [string, string] => [k.slice(0, 2), k.slice(2)];

  it("only btn-bb has a turn library, with 24 flops times three lines solved to the target", async () => {
    expect(hasTurnLibrary("btn-bb")).toBe(true);
    expect(hasTurnLibrary("co-bb")).toBe(false);
    const turns = await loadTurnLibrary("btn-bb");
    expect(turns.boards).toHaveLength(72);
    expect(turns.worstExploitabilityPct).toBeLessThanOrEqual(0.5 + 1e-9);
    expect(new Set(turns.boards.map((b) => b.line))).toEqual(new Set(["check-check", "bet_small-call", "bet_medium-call"]));
    for (const b of turns.boards) {
      expect(b.board).toHaveLength(4);
      expect(b.board.slice(0, 3)).toEqual(b.flop);
    }
    await expect(loadTurnLibrary("co-bb")).rejects.toThrow();
  });

  it("a called bet makes a bigger pot and leaves smaller stacks than a check-through", async () => {
    const turns = await loadTurnLibrary("btn-bb");
    const at = (line: string) => turns.boards.find((b) => b.line === line && b.flop!.join() === turns.boards[0].flop!.join())!;
    expect([at("check-check").potBb, at("check-check").stackBb]).toEqual([5.5, 97.5]);
    expect([at("bet_small-call").potBb, at("bet_small-call").stackBb]).toEqual([8.25, 96.125]);
    expect([at("bet_medium-call").potBb, at("bet_medium-call").stackBb]).toEqual([13.75, 93.375]);
  });

  it("the opponent's answer follows its own strategy: a hand that always calls always calls, one that always folds always folds", async () => {
    const l = await lib("btn-bb");
    let checked = 0;
    for (const [answer, expected] of [["call", "next"], ["fold", "end"]] as const) {
      // Any board and either followed bet size where some in-position hand is that pure.
      const found = l.boards.flatMap((board) =>
        (["bet_small", "bet_medium"] as const).flatMap((size) => {
          const node = board.nodes[size];
          const col = node.actions.indexOf(answer as never);
          const i = node.p.findIndex((r) => r[col] === 100);
          return i < 0 ? [] : [{ board, size, i }];
        }),
      )[0];
      expect(found, `a hand that always ${answer}s facing a bet`).toBeDefined();
      const { board, size, i } = found;
      const villain = keyCards(board.ip[i]);
      const hero = board.oop.map(keyCards).find((c) => !c.some((x) => villain.includes(x)))!;
      const setup: FlopSetup = { matchup: "btn-bb", heroSeat: "BB", villainSeat: "BTN", heroCards: hero, villainCards: villain };
      for (let seed = 1; seed <= 25; seed++) {
        const deal = dealFlop({ ...l, boards: [board] }, setup, mulberry32(seed), false)!; // one board, so every deal is on it
        expect(deal.board).toBe(board);
        const f = followUp(deal, size, mulberry32(seed), turns);
        expect(f.text).toMatch(answer === "call" ? /calls\./ : /folds\./);
        if (answer === "fold") expect(f.kind).toBe(expected);
        checked++;
      }
    }
    expect(checked).toBe(50);
  });

  it("out of position: a check can be checked back, a small or medium bet can be called, anything else is not followed", async () => {
    const outcomes = { check: new Set<string>(), bet_small: new Set<string>(), bet_medium: new Set<string>() };
    for (let seed = 1; seed <= 60; seed++) {
      const deal = await flopWith(true, ["Ah", "Kd"], ["Qs", "Qc"], seed);
      for (const action of ["check", "bet_small", "bet_medium"] as const) {
        const f = followUp(deal, action, mulberry32(seed + 100), turns);
        outcomes[action].add(f.kind === "next" ? f.line : "end");
      }
      const big = followUp(deal, "bet_large", mulberry32(seed), turns);
      expect(big.kind).toBe("end");
    }
    for (const [action, set] of Object.entries(outcomes)) {
      expect([...set].every((x) => x === "end" || x === (action === "check" ? "check-check" : `${action}-call`)), action).toBe(true);
    }
    expect(outcomes.bet_small.has("bet_small-call") || outcomes.bet_small.has("end")).toBe(true);
  });

  it("in position: checking back after a check, or calling a small or medium bet, go on; folding or raising end the hand", async () => {
    // "Goes on" means a solved turn exists for these two cards; where one does not, the hand says so and stops.
    const goesOn = (f: ReturnType<typeof followUp>, line: string) =>
      f.kind === "next" ? f.line === line : /no solved turn/.test(f.text);
    let nexts = 0;
    const seen = { check: false, call: false };
    for (let seed = 1; seed <= 200 && !(seen.check && seen.call && nexts >= 4); seed++) {
      const deal = await flopWith(false, ["Ah", "Kd"], ["Qs", "Qc"], seed);
      const s = deal.spot;
      if (s.situation === "facing_check") {
        const f = followUp(deal, "check", mulberry32(1), turns);
        expect(goesOn(f, "check-check")).toBe(true);
        nexts += f.kind === "next" ? 1 : 0;
        expect(followUp(deal, "bet_small", mulberry32(1), turns).kind).toBe("end");
        seen.check = true;
      } else if (s.facing === "bet_small" || s.facing === "bet_medium") {
        const f = followUp(deal, "call", mulberry32(1), turns);
        expect(goesOn(f, `${s.facing}-call`)).toBe(true);
        nexts += f.kind === "next" ? 1 : 0;
        expect(followUp(deal, "fold", mulberry32(1), turns)).toMatchObject({ kind: "end", text: "You fold. The hand is over." });
        seen.call = true;
      }
    }
    expect(seen).toEqual({ check: true, call: true });
    expect(nexts).toBeGreaterThan(0); // a turn really was dealt
  });

  it("deals the turn for the same two cards on the same flop, with the strategy for that exact hand and the line's pot", async () => {
    const turns = await loadTurnLibrary("btn-bb");
    const entry = turns.boards.find((b) => b.line === "bet_small-call")!;
    const flopLib = await lib("btn-bb");
    const flopBoard = flopLib.boards.find((b) => b.board.join() === entry.flop!.join())!;
    // Two hands that are live in the turn's narrowed ranges and clear of the turn card.
    const heroCards = keyCards(entry.oop.find((k) => !entry.board.includes(k.slice(0, 2)) && !entry.board.includes(k.slice(2)))!);
    const villainCards = keyCards(entry.ip.find((k) => ![...entry.board, ...heroCards].some((c) => k.includes(c)))!);
    const setup: FlopSetup = { matchup: "btn-bb", heroSeat: "BB", villainSeat: "BTN", heroCards, villainCards };
    const flopDeal = dealFlop({ ...flopLib, boards: [flopBoard] }, setup, mulberry32(1), false);
    expect(flopDeal).not.toBeNull();
    const turn = dealTurn(turns, flopDeal!, "bet_small-call", mulberry32(2))!;
    expect(turn).not.toBeNull();
    expect(turn.spot.board).toEqual(entry.board);
    expect(turn.spot.hand).toEqual(heroCards);
    expect(turn.spot.potBb).toBe(8.25);
    expect(turn.story).toMatch(/small bet/);
    const i = entry.oop.findIndex((k) => norm(k.slice(0, 2), k.slice(2)) === norm(heroCards[0], heroCards[1]));
    expect(turn.spot.mix).toEqual(Object.fromEntries(entry.nodes.root.actions.map((a, k) => [a, entry.nodes.root.p[i][k] / 100])));
    expect(turn!.spot.board).toHaveLength(4);
  });

  it("gives back no turn when the hand cannot be on it: no such line, or a card it holds is the turn", async () => {
    const turns = await loadTurnLibrary("btn-bb");
    const flopDeal = await flopWith(true, ["Ah", "Kd"], ["Qs", "Qc"]);
    expect(dealTurn(turns, flopDeal, "bet_large-call", mulberry32(1))).toBeNull();
    const entry = turns.boards.find((b) => b.flop!.join() === flopDeal.spot.board.join() && b.line === "check-check")!;
    const clash = { ...flopDeal, setup: { ...flopDeal.setup, heroCards: [entry.board[3], "2h"] as [string, string] } };
    expect(dealTurn(turns, clash, "check-check", mulberry32(1))).toBeNull();
  });
});

describe("following a hand to the river", () => {
  let turns: FlopLibrary;
  let rivers: FlopLibrary;
  beforeAll(async () => {
    turns = await loadTurnLibrary("btn-bb");
    rivers = await loadRiverLibrary("btn-bb");
  }, 120_000); // about 10 MB of data; a full parallel run on a busy machine took over the default 10s

  /** Plays a random BTN vs BB hand along check / call each street, as far as the libraries let it go. */
  async function play(seed: number) {
    const l = await lib("btn-bb");
    const deals: FlopDeal[] = [];
    let deal: FlopDeal | null = null;
    for (let s = seed; !deal && s < seed + 50; s++) {
      const d = randomFlop(l, mulberry32(s));
      if (d && d.setup.matchup === "btn-bb") deal = d;
    }
    while (deal) {
      deals.push(deal);
      const action = deal.heroIsOop || deal.spot.situation === "facing_check" ? "check" : "call";
      const next = followUp(deal, action, mulberry32(seed * 7 + deals.length), deal.spot.board.length === 3 ? turns : rivers);
      deal = next.kind === "next" ? next.turn : null;
    }
    return deals;
  }

  it("has a river library for btn-bb only, three flop lines times three turn lines on each of 24 flops", async () => {
    expect(hasNextLibrary("btn-bb", 3)).toBe(true);
    expect(hasNextLibrary("btn-bb", 4)).toBe(true);
    expect(hasNextLibrary("btn-bb", 5)).toBe(false);
    expect(hasNextLibrary("co-bb", 4)).toBe(false);
    expect(rivers.boards).toHaveLength(216);
    expect(rivers.worstExploitabilityPct).toBeLessThanOrEqual(0.5 + 1e-9);
    const lines = new Set(["check-check", "bet_small-call", "bet_medium-call"]);
    for (const b of rivers.boards) {
      expect(b.board).toHaveLength(5);
      expect(lines.has(b.flopLine!) && lines.has(b.line!)).toBe(true);
      // The river follows a turn the turn library has, on the same flop and flop line.
      expect(turns.boards.some((x) => x.line === b.flopLine && x.flop!.join() === b.flop!.join() && x.board.join() === b.board.slice(0, 4).join())).toBe(true);
    }
    await expect(loadRiverLibrary("co-bb")).rejects.toThrow();
  });

  it("the pot and stacks are what both lines leave: a bet and a call each put in a share of the pot", () => {
    const at = (flopLine: string, line: string) => rivers.boards.find((b) => b.flopLine === flopLine && b.line === line)!;
    expect([at("check-check", "check-check").potBb, at("check-check", "check-check").stackBb]).toEqual([5.5, 97.5]);
    expect([at("bet_small-call", "bet_small-call").potBb, at("bet_small-call", "bet_small-call").stackBb]).toEqual([12.375, 94.062]);
    expect(at("check-check", "bet_medium-call").potBb).toBe(5.5 + 2 * 0.75 * 5.5);
  });

  it("a hand that checks and calls its way along reaches a river with the same two cards and a story of both lines", async () => {
    let reached = 0;
    for (let seed = 1; seed <= 400 && reached < 3; seed++) {
      const deals = await play(seed);
      if (deals.length < 3) continue;
      reached++;
      const [flop, turn, river] = deals;
      expect(river.spot.board).toHaveLength(5);
      expect(river.spot.board.slice(0, 4)).toEqual(turn.spot.board);
      expect(turn.spot.board.slice(0, 3)).toEqual(flop.spot.board);
      expect([river.spot.hand, turn.spot.hand]).toEqual([flop.spot.hand, flop.spot.hand]);
      expect(river.story).toMatch(/flop/);
      expect(river.story).toMatch(/turn/);
      expect(river.spot.potBb).toBeGreaterThanOrEqual(turn.spot.potBb);
      // The river is the last street: nothing is dealt after it.
      expect(followUp(river, "check", mulberry32(1), null)).toMatchObject({ kind: "end", text: "That was the last street practice deals." });
    }
    expect(reached).toBeGreaterThan(0);
  }, 60_000);

  it("deals the strategy for that exact hand, and gives back no river when the line or the cards do not fit", async () => {
    const entry = rivers.boards.find((b) => b.flopLine === "check-check" && b.line === "check-check")!;
    const turnEntry = turns.boards.find((b) => b.line === "check-check" && b.board.join() === entry.board.slice(0, 4).join())!;
    const heroCards = keyOf(entry.oop.find((k) => !turnEntry.board.includes(k.slice(0, 2)) && !turnEntry.board.includes(k.slice(2)) && !entry.board.includes(k.slice(0, 2)) && !entry.board.includes(k.slice(2)))!);
    const villainCards = keyOf(entry.ip.find((k) => ![...entry.board, ...heroCards].some((c) => k.includes(c)))!);
    const setup: FlopSetup = { matchup: "btn-bb", heroSeat: "BB", villainSeat: "BTN", heroCards, villainCards };
    const turnDeal = dealTurn({ ...turns, boards: [turnEntry] }, await anyFlopDeal(turnEntry.flop!, setup), "check-check", mulberry32(1));
    expect(turnDeal).not.toBeNull();
    const river = dealRiver(rivers, turnDeal!, "check-check", mulberry32(2))!;
    expect(river.spot.board).toEqual(entry.board);
    const i = entry.oop.findIndex((k) => norm(k.slice(0, 2), k.slice(2)) === norm(heroCards[0], heroCards[1]));
    expect(i).toBeGreaterThanOrEqual(0);
    expect(river.spot.mix).toEqual(Object.fromEntries(entry.nodes.root.actions.map((a, k) => [a, entry.nodes.root.p[i][k] / 100])));
    expect(dealRiver(rivers, turnDeal!, "bet_large-call", mulberry32(2))).toBeNull();
  });
});

const keyOf = (k: string): [string, string] => [k.slice(0, 2), k.slice(2)];

/** A flop deal on exactly this flop for these two hands, built from the flop library. */
async function anyFlopDeal(flop: string[], setup: FlopSetup): Promise<FlopDeal> {
  const l = await lib("btn-bb");
  const board = l.boards.find((b) => b.board.join() === flop.join())!;
  return dealFlop({ ...l, boards: [board] }, setup, mulberry32(1), false)!;
}
