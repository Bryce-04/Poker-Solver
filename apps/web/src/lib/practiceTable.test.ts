import pairData from "../data/preflop-pairs.json";
import opens from "../data/open-ranges.json";
import { RANKS } from "./hands";
import { cardsFor } from "./openRanges";
import {
  FOUR_BET_TO,
  OPEN_TO,
  SEATS,
  THREE_BET_TO,
  actionLabel,
  applyAction,
  dealHand,
  describeNode,
  isCloseCall,
  labelFor,
  mulberry32,
  neighbours,
  nodeFor,
  PAIR_KEYS,
  startNode,
  type Deal,
  type Seat,
} from "./practiceTable";

type Pair = { flat: string[]; threeBet: string[]; callVs3: string[]; fourBet: string[]; callVs4: string[] };
const PAIRS = pairData as Record<string, Pair>;
const OPENS = opens as Record<string, string[]>;

const JUNK = "72o"; // in no range anywhere
const cards = (label: string) => cardsFor(label);

/** A deal with the given hands (as labels); every other seat holds junk. */
function deal(hero: Seat, hands: Partial<Record<Seat, string>> = {}): Deal {
  const all = Object.fromEntries(SEATS.map((s) => [s, cards(hands[s] ?? JUNK)])) as Deal["hands"];
  return { hero, hands: all };
}

describe("labelFor", () => {
  it("names a hand the way the charts do", () => {
    expect(labelFor("Ah", "Kd")).toBe("AKo");
    expect(labelFor("Kd", "Ah")).toBe("AKo");
    expect(labelFor("Ah", "Kh")).toBe("AKs");
    expect(labelFor("7s", "7c")).toBe("77");
    expect(labelFor("2h", "9h")).toBe("92s");
    expect(labelFor("Ts", "9d")).toBe("T9o");
  });

  it("agrees with the card pair the lessons draw for a label", () => {
    for (const label of ["AKo", "T9s", "55", "72o"]) expect(labelFor(...cards(label))).toBe(label);
  });
});

describe("the first decision", () => {
  it("first in: raise a hand in the seat's opening range, fold one that isn't", () => {
    const inRange = OPENS.UTG[0];
    const node = startNode(deal("UTG", { UTG: inRange }))!;
    expect(node).toMatchObject({ kind: "open", seat: "UTG", options: ["fold", "raise"], correct: "raise", hand: inRange });
    expect(startNode(deal("UTG", { UTG: JUNK }))!.correct).toBe("fold");
  });

  it("the bots in front of you open from the charts and the ones behind the opener fold", () => {
    const aa = "AA";
    const node = startNode(deal("BB", { UTG: "72o", HJ: aa, CO: aa, BTN: aa }))!;
    expect(node.kind).toBe("vs-open");
    expect(node.opponent).toBe("HJ"); // the first seat in range opens; CO and BTN can't cold-call or 3-bet
    expect(node.table.log).toEqual(["UTG folds", "HJ raises to 2.5bb", "CO folds", "BTN folds", "SB folds"]);
    expect(node.table.bets.HJ).toBe(OPEN_TO);
    expect(node.table.folded.CO).toBe(true);
  });

  it("the blinds' money is on the table before anyone acts", () => {
    const node = startNode(deal("UTG", { UTG: JUNK }))!;
    expect(node.table.bets).toMatchObject({ SB: 0.5, BB: 1, UTG: 0 });
  });

  it("grades each defender decision from the pair's ranges", () => {
    const pair = PAIRS["BTN>BB"];
    const pick = (list: string[]) => list[0];
    for (const [hand, best] of [
      [pick(pair.threeBet), "raise"],
      [pick(pair.flat), "call"],
      [JUNK, "fold"],
    ] as const) {
      const node = startNode(deal("BB", { UTG: JUNK, HJ: JUNK, CO: JUNK, BTN: OPENS.BTN[0], SB: JUNK, BB: hand }))!;
      expect(node).toMatchObject({ kind: "vs-open", opponent: "BTN", options: ["fold", "call", "raise"], correct: best });
    }
  });

  it("skips spots the charts can't grade, so the dealer deals again", () => {
    expect(startNode(deal("BB"))).toBeNull(); // everyone folds to the big blind
    expect(startNode(deal("CO", { UTG: "AA" }))).toBeNull(); // CO has no chart against a UTG open
    expect(startNode(deal("BB", { UTG: JUNK, HJ: JUNK, CO: JUNK, BTN: JUNK, SB: "AA" }))).toMatchObject({ opponent: "SB" });
  });
});

describe("what happens after you act", () => {
  const BTN_OPEN = OPENS.BTN[0];

  it("folding ends the hand, and says whether the chart agreed", () => {
    const d = deal("UTG", { UTG: OPENS.UTG[0] });
    const out = applyAction(d, startNode(d)!, "fold");
    expect(out).toMatchObject({ correct: false, best: "raise", next: null, summary: "You folded." });
    expect(out.table.folded.UTG).toBe(true);
    const junk = deal("UTG");
    expect(applyAction(junk, startNode(junk)!, "fold").correct).toBe(true);
  });

  it("an open that nobody answers wins the blinds", () => {
    const d = deal("BTN", { BTN: BTN_OPEN });
    const out = applyAction(d, startNode(d)!, "raise");
    expect(out).toMatchObject({ correct: true, next: null, summary: "Everyone folded. You win the blinds." });
    expect(out.table.bets.BTN).toBe(OPEN_TO);
    expect(out.table.log.at(-1)).toBe("BB folds");
  });

  it("an open can be called by a bot whose hand is in its calling range", () => {
    const flat = PAIRS["BTN>BB"].flat[0];
    const d = deal("BTN", { BTN: BTN_OPEN, BB: flat });
    const out = applyAction(d, startNode(d)!, "raise");
    expect(out.next).toBeNull();
    expect(out.summary).toContain(`BB called with ${flat}`);
    expect(out.table.bets.BB).toBe(OPEN_TO);
  });

  it("an open can be 3-bet, and you then answer a 3-bet, graded from the pair", () => {
    const three = PAIRS["BTN>BB"].threeBet[0];
    for (const [hand, best] of [
      [PAIRS["BTN>BB"].fourBet[0], "raise"],
      [PAIRS["BTN>BB"].callVs3[0], "call"],
    ] as const) {
      const d = deal("BTN", { BTN: hand, BB: three });
      const out = applyAction(d, startNode(d)!, "raise");
      expect(out.next).toMatchObject({ kind: "vs-3bet", opponent: "BB", correct: best, options: ["fold", "call", "raise"] });
      expect(out.table.bets.BB).toBe(THREE_BET_TO);
    }
  });

  it("the first bot that acts ends the round: a 3-bet from SB means BB never gets to respond", () => {
    const d = deal("BTN", { BTN: BTN_OPEN, SB: PAIRS["BTN>SB"].threeBet[0], BB: PAIRS["BTN>BB"].threeBet[0] });
    const out = applyAction(d, startNode(d)!, "raise");
    expect(out.next!.opponent).toBe("SB");
  });

  it("3-betting a raise: the opener folds, calls or 4-bets from its own ranges", () => {
    const hero: Seat = "BB";
    const pair = PAIRS["BTN>BB"];
    const heroHand = pair.threeBet[0];
    const run = (openerHand: string) => {
      const d = deal(hero, { BTN: openerHand, BB: heroHand });
      // BTN must open to get here: use a hand in the open range that is also in the target set.
      return { d, out: applyAction(d, startNode(d)!, "raise") };
    };
    const fourBet = pair.fourBet[0];
    expect(OPENS.BTN).toContain(fourBet); // the invariant the data test enforces
    const a = run(fourBet);
    expect(a.out.next).toMatchObject({ kind: "vs-4bet", opponent: "BTN", options: ["fold", "call"] });
    expect(a.out.table.bets.BTN).toBe(FOUR_BET_TO);

    const b = run(pair.callVs3[0]);
    expect(b.out).toMatchObject({ next: null });
    expect(b.out.summary).toContain("called your 3-bet");

    const foldingHand = OPENS.BTN.find((h) => !pair.fourBet.includes(h) && !pair.callVs3.includes(h))!;
    const c = run(foldingHand);
    expect(c.out.summary).toContain("folded");
    expect(c.out.table.folded.BTN).toBe(true);
  });

  it("calling an open ends the hand with a flop", () => {
    const d = deal("BB", { BTN: BTN_OPEN, BB: PAIRS["BTN>BB"].flat[0] });
    const out = applyAction(d, startNode(d)!, "call");
    expect(out).toMatchObject({ correct: true, next: null });
    expect(out.summary).toMatch(/see a flop/);
  });

  it("a 4-bet you face is graded against the hands that continue, and 4-betting back isn't offered", () => {
    const pair = PAIRS["BTN>BB"];
    const mk = (hand: string) => {
      const d = deal("BB", { BTN: pair.fourBet[0], BB: hand });
      const first = applyAction(d, startNode(d)!, "raise");
      return { d, node: first.next! };
    };
    const keep = pair.callVs4[0];
    const { d, node } = mk(keep);
    expect(node.options).toEqual(["fold", "call"]);
    expect(node.correct).toBe("call");
    expect(applyAction(d, node, "call")).toMatchObject({ correct: true, next: null });
    expect(applyAction(d, node, "fold")).toMatchObject({ correct: false, best: "call" });

    const giveUp = pair.threeBet.find((h) => !pair.callVs4.includes(h))!;
    expect(mk(giveUp).node.correct).toBe("fold");
  });

  it("4-betting a 3-bet: the 3-bettor continues only with hands from its calling-a-4-bet range", () => {
    const pair = PAIRS["BTN>BB"];
    const heroHand = pair.fourBet[0];
    const runWith = (bbHand: string) => {
      const d = deal("BTN", { BTN: heroHand, BB: bbHand });
      const third = applyAction(d, startNode(d)!, "raise").next!;
      return applyAction(d, third, "raise");
    };
    // BB must 3-bet to get here, so use hands in its 3-bet range.
    const keeps = pair.threeBet.find((h) => pair.callVs4.includes(h))!;
    expect(runWith(keeps).summary).toContain("called your 4-bet");
    const folds = pair.threeBet.find((h) => !pair.callVs4.includes(h))!;
    expect(runWith(folds).summary).toContain("folded");
  });
});

describe("which hands go to a flop", () => {
  const call = (hero: Seat, hands: Partial<Record<Seat, string>>) => {
    const d = deal(hero, hands);
    return applyAction(d, startNode(d)!, "call");
  };

  it("a call against a button, cutoff or small-blind open goes to the library's flop, with both hands", () => {
    for (const [opener, hero, matchup] of [["BTN", "BB", "btn-bb"], ["CO", "BB", "co-bb"], ["SB", "BB", "sb-bb"]] as const) {
      const hands: Partial<Record<Seat, string>> = { [opener]: "AA", [hero]: "KQs" };
      // Earlier seats must fold for this opener to be the first in: the junk hands do that.
      const out = call(hero, hands);
      expect(out.flop, `${opener} vs ${hero}`).toMatchObject({ matchup, heroSeat: hero, villainSeat: opener });
      expect(out.flop!.heroCards).toEqual(cards("KQs"));
      expect(out.flop!.villainCards).toEqual(cards("AA"));
    }
  });

  it("opening and being called by the big blind goes to a flop too, with you as the opener", () => {
    const hand = OPENS.BTN[0];
    const bb = PAIRS["BTN>BB"].flat[0];
    const d = deal("BTN", { BTN: hand, BB: bb, SB: JUNK });
    const out = applyAction(d, startNode(d)!, "raise");
    expect(out.flop).toMatchObject({ matchup: "btn-bb", heroSeat: "BTN", villainSeat: "BB" });
    expect(out.flop!.villainCards).toEqual(cards(bb));
  });

  it("every single-raised pair the charts have goes to a library flop", () => {
    for (const key of Object.keys(PAIRS)) {
      const [opener, defender] = key.split(">") as [Seat, Seat];
      const d = deal(defender, { [opener]: OPENS[opener][0], [defender]: PAIRS[key].flat[0] });
      const node = startNode(d)!;
      expect(node.opponent, key).toBe(opener);
      expect(applyAction(d, node, "call").flop, key).toMatchObject({
        matchup: `${opener}-${defender}`.toLowerCase(),
        heroSeat: defender,
        villainSeat: opener,
      });
    }
  });

  it("a 3-bet that is called goes to the 3-bet pot's flop, whichever of you made the 3-bet", () => {
    for (const key of Object.keys(PAIRS)) {
      const [opener, defender] = key.split(">") as [Seat, Seat];
      const id = `${opener}-${defender}-3b`.toLowerCase();
      // You defend with a 3-bet; the opener holds a hand that calls it (and does not 4-bet).
      const calls = PAIRS[key].callVs3.find((h) => !PAIRS[key].fourBet.includes(h))!;
      const d = deal(defender, { [opener]: calls, [defender]: PAIRS[key].threeBet[0] });
      const out = applyAction(d, startNode(d)!, "raise");
      expect(out.flop, `${key} you 3-bet`).toMatchObject({ matchup: id, heroSeat: defender, villainSeat: opener });
      expect(out.flop!.villainCards).toEqual(cards(calls));
      expect(out.summary).toMatch(/called your 3-bet with .+, and you see a flop\./);
      // You open, the other seat 3-bets, and you call.
      const o = deal(opener, { [opener]: OPENS[opener].find((h) => PAIRS[key].callVs3.includes(h) && !PAIRS[key].fourBet.includes(h))!, [defender]: PAIRS[key].threeBet[0] });
      const first = startNode(o)!;
      const third = applyAction(o, first, "raise");
      expect(third.next, `${key} you open`)?.toMatchObject({ kind: "vs-3bet", opponent: defender });
      const called = applyAction(o, third.next!, "call");
      expect(called.flop, `${key} you call the 3-bet`).toMatchObject({ matchup: id, heroSeat: opener, villainSeat: defender });
    }
  });

  it("a 4-bet pot and a fold never reach a library flop, and a 4-bet pot says why", () => {
    const d = deal("BB", { BTN: "AA", BB: PAIRS["BTN>BB"].threeBet[0] });
    const three = applyAction(d, startNode(d)!, "raise");
    expect(three.next?.kind).toBe("vs-4bet"); // AA 4-bets
    const called = applyAction(d, three.next!, "call");
    expect(called.flop).toBeNull();
    expect(called.summary).toMatch(/only deals a flop for a single-raised or 3-bet pot/);
    const f = deal("BB", { BTN: "AA", BB: "72o" });
    expect(applyAction(f, startNode(f)!, "fold").flop).toBeNull();
  });
});

describe("dealing", () => {
  it("is repeatable from a seed and always lands on a decision the charts can grade", () => {
    const a = dealHand(mulberry32(7));
    const b = dealHand(mulberry32(7));
    expect(a.deal).toEqual(b.deal);
    expect(a.node.explanation).toBe(b.node.explanation);
  });

  it("every dealt node has exactly one right answer among its options", () => {
    const rng = mulberry32(2024);
    for (let i = 0; i < 400; i++) {
      const { node } = dealHand(rng);
      expect(node.options).toContain(node.correct);
      expect(node.options).toEqual(node.options.includes("call") ? ["fold", "call", "raise"] : ["fold", "raise"]);
      expect(node.explanation.length).toBeGreaterThan(10);
    }
  });

  it("honours the filter, and the mix covers both kinds of first decision", () => {
    const rng = mulberry32(5);
    const kinds = new Set<string>();
    for (let i = 0; i < 200; i++) {
      expect(dealHand(rng, "open").node.kind).toBe("open");
      expect(dealHand(rng, "defend").node.kind).toBe("vs-open");
      kinds.add(dealHand(rng, "all").node.kind);
    }
    expect(kinds).toEqual(new Set(["open", "vs-open"]));
  });

  it("only deals close calls: a hand next to it on the grid is answered differently", () => {
    const rng = mulberry32(31);
    const answers = new Set<string>();
    for (let i = 0; i < 300; i++) {
      const { node } = dealHand(rng);
      const ref = { kind: node.kind, hero: node.seat, opponent: node.opponent };
      // Worked out here from the neighbours directly, not through isCloseCall.
      expect(neighbours(node.hand).some((h) => nodeFor({ ...ref, hand: h }).correct !== node.correct), node.hand).toBe(true);
      answers.add(node.correct);
    }
    expect(answers).toEqual(new Set(["fold", "call", "raise"]));
  });

  it("an obvious hand is not a close call, and an edge hand is", () => {
    const utg = OPENS.UTG;
    expect(isCloseCall(nodeFor({ kind: "open", hero: "UTG", opponent: null, hand: "72o" }))).toBe(false);
    expect(isCloseCall(nodeFor({ kind: "open", hero: "UTG", opponent: null, hand: "AA" }))).toBe(false);
    const edge = utg.find((h) => neighbours(h).some((n) => !utg.includes(n)))!;
    expect(isCloseCall(nodeFor({ kind: "open", hero: "UTG", opponent: null, hand: edge }))).toBe(true);
  });

  it("neighbours are one step on the grid", () => {
    expect(neighbours("KJo").sort()).toEqual(["AJo", "KJs", "KQo", "KTo", "QJo"]);
    expect(neighbours("77").sort()).toEqual(["66", "88"]);
    expect(neighbours("AA")).toEqual(["KK"]);
    expect(neighbours("32s").sort()).toEqual(["32o", "42s"]);
  });

  it("can deal anything when asked not to filter", () => {
    const rng = mulberry32(8);
    const seen = new Set<boolean>();
    for (let i = 0; i < 200; i++) seen.add(isCloseCall(dealHand(rng, "all", false).node));
    expect(seen).toEqual(new Set([true, false]));
  });

  describe("the mix: about half the hands are plays, all of them close calls", () => {
    const share = (filter: "all" | "open" | "defend", n = 3000) => {
      const rng = mulberry32(77);
      const counts = { fold: 0, call: 0, raise: 0 };
      for (let i = 0; i < n; i++) counts[dealHand(rng, filter).node.correct]++;
      return { ...counts, play: (counts.call + counts.raise) / n, n };
    };

    it("deals about half plays and half folds in every mode", () => {
      for (const filter of ["all", "open", "defend"] as const) {
        const { play } = share(filter);
        expect(play, filter).toBeGreaterThan(0.45);
        expect(play, filter).toBeLessThan(0.55);
      }
    });

    it("the plays are both kinds: raises when first in, and calls and 3-bets when defending", () => {
      const open = share("open");
      expect(open.call).toBe(0); // first in there is only raise or fold
      expect(open.raise / open.n).toBeGreaterThan(0.45);
      const defend = share("defend");
      expect(defend.call / defend.n).toBeGreaterThan(0.2);
      expect(defend.raise / defend.n).toBeGreaterThan(0.2);
    });

    it("a hand you play usually goes on: a re-raise to answer a good share of the time, and few end in folds", () => {
      const rng = mulberry32(12);
      let played = 0, reraised = 0, endedAtOnce = 0;
      for (let i = 0; i < 2000; i++) {
        const { deal: d, node } = dealHand(rng, "all");
        if (node.correct === "fold") continue;
        played++;
        const out = applyAction(d, node, node.correct);
        if (out.next) reraised++;
        else if (!out.flop && !/flop/.test(out.summary ?? "")) endedAtOnce++;
      }
      expect(reraised / played).toBeGreaterThan(0.2); // was about 7% when hands were dealt at random
      expect(endedAtOnce / played).toBeLessThan(0.35);
    });

    it("deals exactly the close-call spots, worked out here independently, and all of them over time", () => {
      const labels = RANKS.flatMap((a, i) => RANKS.flatMap((b, j) => (i === j ? [a + b] : i < j ? [a + b + "s", a + b + "o"] : [])));
      const expected = new Set<string>();
      const add = (kind: "open" | "vs-open", hero: Seat, opponent: Seat | null) => {
        for (const hand of labels) if (isCloseCall(nodeFor({ kind, hero, opponent, hand }))) expected.add(`${kind}|${hero}|${opponent}|${hand}`);
      };
      for (const seat of ["UTG", "HJ", "CO", "BTN", "SB"] as Seat[]) add("open", seat, null);
      for (const [opener, defender] of PAIR_KEYS) add("vs-open", defender, opener);
      expect(expected.size).toBe(801);
      const seen = new Set<string>();
      const rng = mulberry32(5);
      for (let i = 0; i < 40000; i++) {
        const { node } = dealHand(rng);
        const key = `${node.kind}|${node.seat}|${node.opponent}|${node.hand}`;
        expect(expected.has(key), key).toBe(true);
        seen.add(key);
      }
      expect(seen.size / expected.size).toBeGreaterThan(0.97);
    });

    it("the table is dealt to fit the spot: the bots in front fold, the opener really opens, no card is repeated", () => {
      const rng = mulberry32(21);
      for (let i = 0; i < 1500; i++) {
        const { deal: d, node } = dealHand(rng);
        expect(new Set(SEATS.flatMap((x) => d.hands[x])).size).toBe(12);
        expect(labelFor(...d.hands[node.seat])).toBe(node.hand);
        const log = node.table.log.join(" | ");
        if (node.kind === "vs-open") {
          expect(log).toContain(`${node.opponent} raises to 2.5bb`);
          expect(OPENS[node.opponent as string]).toContain(labelFor(...d.hands[node.opponent as Seat]));
        } else {
          expect(log).not.toContain("raises"); // nobody has opened in front of you
        }
      }
    });

    it("is quick: no searching, so ten thousand hands take a fraction of a second", () => {
      const rng = mulberry32(3);
      const start = performance.now();
      for (let i = 0; i < 10000; i++) dealHand(rng);
      expect(performance.now() - start).toBeLessThan(3000); // about 0.5s here; generous so a slow machine does not flake
    });
  });

  it("the big blind never gets a first-in decision and no one is dealt the same card twice", () => {
    const rng = mulberry32(99);
    for (let i = 0; i < 200; i++) {
      const { deal: d, node } = dealHand(rng, "open");
      expect(node.seat).not.toBe("BB");
      const all = SEATS.flatMap((s) => d.hands[s]);
      expect(new Set(all).size).toBe(12);
    }
  });

  it("plays every chart pair through to the end without losing a hand", () => {
    // Every (opener, defender) pair in the data can be reached and finished from both sides.
    for (const key of Object.keys(PAIRS)) {
      const [opener, defender] = key.split(">") as [Seat, Seat];
      const pair = PAIRS[key];
      const between: Partial<Record<Seat, string>> = {};
      // the opener opens, everyone between folds
      const d = deal(defender, { ...between, [opener]: pair.fourBet[0], [defender]: pair.threeBet[0] });
      const first = startNode(d);
      expect(first, key).toMatchObject({ kind: "vs-open", opponent: opener });
      let outcome = applyAction(d, first!, "raise");
      let steps = 0;
      while (outcome.next && steps++ < 4) outcome = applyAction(d, outcome.next, "call");
      expect(outcome.summary, key).toBeTruthy();
    }
  });
});

describe("wording", () => {
  it("labels the buttons for the spot", () => {
    const d = deal("BB", { BTN: OPENS.BTN[0], BB: PAIRS["BTN>BB"].flat[0] });
    const node = startNode(d)!;
    expect(actionLabel(node, "fold")).toBe("Fold");
    expect(actionLabel(node, "call")).toBe("Call 1.5bb"); // the big blind already has 1bb in
    expect(actionLabel(node, "raise")).toBe("3-bet to 9bb");
    const open = startNode(deal("UTG"))!;
    expect(actionLabel(open, "raise")).toBe("Raise to 2.5bb");
    expect(describeNode(node)).toBe("You're in the big blind (BB) with 100bb. The BTN raised to 2.5bb and everyone else folded. What do you do?");
    expect(describeNode(startNode(deal("BTN"))!)).toMatch(/on the button \(BTN\) with 100bb and everyone has folded to you/);
  });

  it("explains in terms of the chart, and says the ranges are approximate", () => {
    const d = deal("BB", { BTN: OPENS.BTN[0], BB: PAIRS["BTN>BB"].threeBet[0] });
    const node = startNode(d)!;
    expect(node.explanation).toMatch(/is a 3-bet for the BB against the BTN's open/);
    expect(node.explanation).toMatch(/approximate reference ranges/);
  });
});

describe("wording never describes a table that isn't there", () => {
  it("UTG acts first, so nobody has folded to it", () => {
    const prompt = describeNode(startNode(deal("UTG"))!);
    expect(prompt).toBe("You're under the gun (UTG) with 100bb, so you act first. Open or fold?");
    expect(prompt).not.toMatch(/folded to you/);
  });

  it("every other first-in seat is told everyone folded to it, in words a player would use", () => {
    const say = (seat: Seat) => describeNode(startNode(deal(seat))!);
    expect(say("HJ")).toMatch(/^You're in the hijack \(HJ\) with 100bb and everyone has folded to you/);
    expect(say("CO")).toMatch(/^You're in the cutoff \(CO\)/);
    expect(say("BTN")).toMatch(/^You're on the button \(BTN\)/);
    expect(say("SB")).toMatch(/^You're in the small blind \(SB\)/);
  });

  it("the log says 'You' for you and the seat for a bot, with verbs that agree", () => {
    const d = deal("BTN", { BTN: OPENS.BTN[0], BB: PAIRS["BTN>BB"].threeBet[0] });
    const out = applyAction(d, startNode(d)!, "raise");
    const lines = out.table.log;
    expect(lines).toContain("You raise to 2.5bb");
    expect(lines).toContain("SB folds");
    expect(lines).toContain("BB 3-bets to 9bb");
    expect(lines.join(" ")).not.toMatch(/\bBTN raise\b/);
  });

  it("a call logs what it adds, and a flat call by the big blind is 1.5bb not 2.5bb", () => {
    const d = deal("BB", { BTN: OPENS.BTN[0], BB: PAIRS["BTN>BB"].flat[0] });
    const out = applyAction(d, startNode(d)!, "call");
    expect(out.table.log.at(-1)).toBe("You call 1.5bb");
  });

  it("outcomes read as sentences about 'the' seat", () => {
    const d = deal("BTN", { BTN: OPENS.BTN[0], BB: PAIRS["BTN>BB"].flat[0] });
    const out = applyAction(d, startNode(d)!, "raise");
    expect(out.summary).toMatch(/^The BB called with .+, and you see a flop\.$/);
  });
});
