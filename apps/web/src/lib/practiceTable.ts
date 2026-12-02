import opens from "../data/open-ranges.json";
import pairData from "../data/preflop-pairs.json";
import { RANKS } from "./hands";
import { cardsFor, explainOpen, type OpenSeat } from "./openRanges";
import { matchupFor, type FlopSetup } from "./flopLibrary";
import { The, openPrompt, seatPhrase, the } from "./seats";

// The 6-max practice table's engine: pure logic, no React. A hand is dealt, the
// bots act from the reference charts up to your first decision, you act, and the
// bots answer from the same charts. Every decision of yours is graded against
// the charts, so the right answer and its explanation are worked out, not written.
//
// What this is NOT: a solver. The charts are the app's approximate reference
// ranges (apps/api preflop_ranges.py / reference_charts.py, 100bb), the bots play
// them exactly, and the hand stops where the charts run out (a call, a fold, or
// a 4-bet answered). Bet sizes are for display; the grading is range-based.
// See docs/decisions.md.

export type Seat = "UTG" | "HJ" | "CO" | "BTN" | "SB" | "BB";
export const SEATS: readonly Seat[] = ["UTG", "HJ", "CO", "BTN", "SB", "BB"];

export type Action = "fold" | "call" | "raise";
export type NodeKind = "open" | "vs-open" | "vs-3bet" | "vs-4bet";
/** What to practice: a first preflop decision, or ("flop") a decision on a solved flop with no preflop. */
export type PracticeFilter = "all" | "open" | "defend" | "flop";

export function isPracticeFilter(value: string | null): value is PracticeFilter {
  return value === "all" || value === "open" || value === "defend" || value === "flop";
}

export const OPEN_TO = 2.5;
export const THREE_BET_TO = 9;
export const FOUR_BET_TO = 22;

const OPEN_RANGES = opens as Record<OpenSeat, string[]>;

export interface PairRanges {
  flat: string[];
  threeBet: string[];
  callVs3: string[];
  fourBet: string[];
  callVs4: string[];
}
const PAIRS = pairData as Record<string, PairRanges>;
export const pairFor = (opener: Seat, defender: Seat): PairRanges | undefined => PAIRS[`${opener}>${defender}`];

/** Every (opener, defender) pair the charts cover. */
export const PAIR_KEYS: readonly [Seat, Seat][] = Object.keys(PAIRS).map((k) => k.split(">") as [Seat, Seat]);

export type Rng = () => number;

/** A small seeded generator, so tests (and a "same hand again") are repeatable. */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SUITS = ["s", "h", "d", "c"] as const;
const DECK: readonly string[] = RANKS.flatMap((r) => SUITS.map((s) => `${r}${s}`));

/** "Ah", "Kd" -> "AKo"; "Ah", "Kh" -> "AKs"; "7s", "7c" -> "77". */
export function labelFor(a: string, b: string): string {
  const [ra, rb] = [RANKS.indexOf(a[0] as (typeof RANKS)[number]), RANKS.indexOf(b[0] as (typeof RANKS)[number])];
  const [hi, lo] = ra <= rb ? [a, b] : [b, a];
  if (ra === rb) return `${hi[0]}${lo[0]}`;
  return `${hi[0]}${lo[0]}${a[1] === b[1] ? "s" : "o"}`;
}

export interface Deal {
  hero: Seat;
  hands: Record<Seat, [string, string]>;
}

export interface TableState {
  /** What each seat has put in front of it this hand, in bb. */
  bets: Record<Seat, number>;
  folded: Record<Seat, boolean>;
  /** What has happened so far, oldest first ("UTG folds", "CO raises to 2.5bb"). */
  log: string[];
}

export interface HeroNode {
  kind: NodeKind;
  seat: Seat;
  /** The bot you are facing, when there is one. */
  opponent: Seat | null;
  hand: string;
  options: Action[];
  correct: Action;
  explanation: string;
  table: TableState;
  /** The total to match (what the last raiser has in), and what a raise makes it. */
  toMatch: number;
  raiseTo: number | null;
}

export interface Outcome {
  correct: boolean;
  /** What the charts say to do. */
  best: Action;
  explanation: string;
  /** The table after your action and the bots' answers. */
  table: TableState;
  /** The next decision when the hand goes on (a 3-bet or 4-bet to face), else null. */
  next: HeroNode | null;
  /** One line on how the hand ended, when it did. */
  summary: string | null;
  /** Who holds what when the hand goes to a flop the library has solved (a single-raised pot, heads-up), else null. */
  flop: FlopSetup | null;
}

const bb = (n: number) => `${n}bb`;

/** Said when a hand goes to a flop that practice does not deal: only single-raised pots have solved flops. */
const NO_FLOP = " Practice only deals a flop for a single-raised or 3-bet pot, so this hand ends here.";

function freshTable(): TableState {
  return {
    bets: { UTG: 0, HJ: 0, CO: 0, BTN: 0, SB: 0.5, BB: 1 },
    folded: { UTG: false, HJ: false, CO: false, BTN: false, SB: false, BB: false },
    log: [],
  };
}

function withLog(t: TableState, line: string, change?: (t: TableState) => void): TableState {
  const next: TableState = { bets: { ...t.bets }, folded: { ...t.folded }, log: [...t.log, line] };
  change?.(next);
  return next;
}

const fold = (t: TableState, seat: Seat) => withLog(t, `${seat} folds`, (n) => void (n.folded[seat] = true));
/** `verb` agrees with the subject: "raises"/"3-bets" for a bot, "raise"/"3-bet" for "You". */
const raise = (t: TableState, seat: Seat, to: number, verb: string, subject: string = seat) =>
  withLog(t, `${subject} ${verb} to ${bb(to)}`, (n) => void (n.bets[seat] = to));
/** A call puts in only what is missing, and the log says how much that is. */
const call = (t: TableState, seat: Seat, to: number, subject: string = seat) =>
  withLog(t, `${subject} ${subject === "You" ? "call" : "calls"} ${bb(to - t.bets[seat])}`, (n) => void (n.bets[seat] = to));

const seatsAfter = (seat: Seat): Seat[] => SEATS.slice(SEATS.indexOf(seat) + 1);
const seatsBefore = (seat: Seat): Seat[] => SEATS.slice(0, SEATS.indexOf(seat));

const labelOf = (deal: Deal, seat: Seat) => labelFor(...deal.hands[seat]);

// --- the explanations -------------------------------------------------------------------------

const NOTE = " These are the app's approximate reference ranges, not a solver's output.";

function explainVsOpen(hand: string, hero: Seat, opener: Seat, best: Action): string {
  const spot = `for the ${hero} against ${the(opener)}'s open`;
  if (best === "raise") return `${hand} is a 3-bet ${spot}: it is in the ${hero}'s 3-bet range.${NOTE}`;
  if (best === "call") return `${hand} is a call ${spot}: strong enough to continue but not to 3-bet.${NOTE}`;
  return `${hand} is a fold ${spot}: it is in neither the ${hero}'s calling nor its 3-betting range.${NOTE}`;
}

function explainVs3bet(hand: string, hero: Seat, opponent: Seat, best: Action): string {
  const spot = `for the ${hero} facing ${the(opponent)}'s 3-bet after opening`;
  if (best === "raise") return `${hand} is a 4-bet ${spot}: it is in the ${hero}'s 4-bet range.${NOTE}`;
  if (best === "call") return `${hand} is a call ${spot}: it is in the ${hero}'s calling range against a 3-bet.${NOTE}`;
  return `${hand} is a fold ${spot}: it is in neither the calling nor the 4-betting range.${NOTE}`;
}

function explainVs4bet(hand: string, hero: Seat, opener: Seat, best: Action): string {
  const spot = `for the ${hero} facing ${the(opener)}'s 4-bet after a 3-bet`;
  return best === "call"
    ? `${hand} is a call ${spot}: it is one of the hands that continue.${NOTE}`
    : `${hand} is a fold ${spot}: it is not among the hands that continue against a 4-bet.${NOTE}`;
}

// --- building decisions -----------------------------------------------------------------------

function openNode(deal: Deal, table: TableState): HeroNode {
  const seat = deal.hero as OpenSeat;
  const hand = labelOf(deal, deal.hero);
  const inRange = OPEN_RANGES[seat].includes(hand);
  return {
    kind: "open",
    seat: deal.hero,
    opponent: null,
    hand,
    options: ["fold", "raise"],
    correct: inRange ? "raise" : "fold",
    explanation: `${explainOpen(seat, hand)}${NOTE}`,
    table,
    toMatch: 1,
    raiseTo: OPEN_TO,
  };
}

function vsOpenNode(deal: Deal, table: TableState, opener: Seat, pair: PairRanges): HeroNode {
  const hand = labelOf(deal, deal.hero);
  const best: Action = pair.threeBet.includes(hand) ? "raise" : pair.flat.includes(hand) ? "call" : "fold";
  return {
    kind: "vs-open",
    seat: deal.hero,
    opponent: opener,
    hand,
    options: ["fold", "call", "raise"],
    correct: best,
    explanation: explainVsOpen(hand, deal.hero, opener, best),
    table,
    toMatch: OPEN_TO,
    raiseTo: THREE_BET_TO,
  };
}

function vs3betNode(deal: Deal, table: TableState, defender: Seat, pair: PairRanges): HeroNode {
  const hand = labelOf(deal, deal.hero);
  const best: Action = pair.fourBet.includes(hand) ? "raise" : pair.callVs3.includes(hand) ? "call" : "fold";
  return {
    kind: "vs-3bet",
    seat: deal.hero,
    opponent: defender,
    hand,
    options: ["fold", "call", "raise"],
    correct: best,
    explanation: explainVs3bet(hand, deal.hero, defender, best),
    table,
    toMatch: THREE_BET_TO,
    raiseTo: FOUR_BET_TO,
  };
}

function vs4betNode(deal: Deal, table: TableState, opener: Seat, pair: PairRanges): HeroNode {
  const hand = labelOf(deal, deal.hero);
  const best: Action = pair.callVs4.includes(hand) ? "call" : "fold";
  return {
    kind: "vs-4bet",
    seat: deal.hero,
    opponent: opener,
    hand,
    options: ["fold", "call"],
    correct: best,
    explanation: explainVs4bet(hand, deal.hero, opener, best),
    table,
    toMatch: FOUR_BET_TO,
    raiseTo: null,
  };
}

/** A decision named by what it is, without dealing a table: what a lesson asks. */
export interface SpotRef {
  kind: NodeKind;
  hero: Seat;
  /** The bot you face: the opener (vs-open, vs-4bet) or the 3-bettor (vs-3bet); null when first in. */
  opponent: Seat | null;
  /** A 169-type label, "KJo". */
  hand: string;
}

/**
 * The decision for a given hand at a given spot, graded exactly as it is at the table. The lessons
 * (lib/generatedLessons.ts) use it, so a lesson question and a table hand can never disagree.
 */
export function nodeFor(ref: SpotRef): HeroNode {
  const hands = Object.fromEntries(SEATS.map((s) => [s, cardsFor("72o")])) as Deal["hands"];
  hands[ref.hero] = cardsFor(ref.hand);
  const deal: Deal = { hero: ref.hero, hands };
  const blinds = freshTable();
  const opp = ref.opponent as Seat;
  const need = (opener: Seat, defender: Seat): PairRanges => {
    const pair = pairFor(opener, defender);
    if (!pair) throw new Error(`no chart for ${opener} against ${defender}`);
    return pair;
  };
  switch (ref.kind) {
    case "open":
      return openNode(deal, blinds);
    case "vs-open":
      return vsOpenNode(deal, raise(blinds, opp, OPEN_TO, "raises"), opp, need(opp, ref.hero));
    case "vs-3bet": {
      const t = raise(raise(blinds, ref.hero, OPEN_TO, "raise", "You"), opp, THREE_BET_TO, "3-bets");
      return vs3betNode(deal, t, opp, need(ref.hero, opp));
    }
    case "vs-4bet": {
      const t = raise(
        raise(raise(blinds, opp, OPEN_TO, "raises"), ref.hero, THREE_BET_TO, "3-bet", "You"),
        opp,
        FOUR_BET_TO,
        "4-bets",
      );
      return vs4betNode(deal, t, opp, need(opp, ref.hero));
    }
  }
}

/**
 * Plays the bots up to your first decision. The first seat whose hand is in its
 * opening range raises; the rest behind it fold (a simplification: they never
 * cold-call or 3-bet before you). Returns null for a spot the charts can't grade
 * (a defender with no chart against that opener, or the big blind with nobody
 * having raised), so the dealer just deals again.
 */
export function startNode(deal: Deal): HeroNode | null {
  let table = freshTable();
  let opener: Seat | null = null;
  for (const seat of seatsBefore(deal.hero)) {
    if (opener === null && seat !== "BB" && OPEN_RANGES[seat as OpenSeat].includes(labelOf(deal, seat))) {
      opener = seat;
      table = raise(table, seat, OPEN_TO, "raises");
    } else {
      table = fold(table, seat);
    }
  }
  if (opener === null) {
    return deal.hero === "BB" ? null : openNode(deal, table);
  }
  const pair = pairFor(opener, deal.hero);
  return pair ? vsOpenNode(deal, table, opener, pair) : null;
}

const KIND_OF_FILTER: Record<PracticeFilter, NodeKind[]> = {
  all: ["open", "vs-open"],
  open: ["open"],
  defend: ["vs-open"],
  flop: ["open", "vs-open"], // unused: the flop mode deals through lib/flopLibrary.ts, not a preflop hand
};

/**
 * The hands one step away on the 13x13 grid: a rank up or down on either card, or the same two ranks
 * suited/offsuit. A pair's neighbours are the pairs just above and below it.
 */
export function neighbours(label: string): string[] {
  const at = (r: string) => RANKS.indexOf(r as (typeof RANKS)[number]);
  const out: string[] = [];
  if (label.length === 2) {
    const i = at(label[0]);
    for (const j of [i - 1, i + 1]) if (RANKS[j]) out.push(`${RANKS[j]}${RANKS[j]}`);
    return out;
  }
  const [hi, lo, kind] = [at(label[0]), at(label[1]), label[2]];
  for (const [h, l] of [[hi - 1, lo], [hi + 1, lo], [hi, lo - 1], [hi, lo + 1]]) {
    if (RANKS[h] && RANKS[l] && h < l) out.push(`${RANKS[h]}${RANKS[l]}${kind}`);
  }
  out.push(`${label[0]}${label[1]}${kind === "s" ? "o" : "s"}`);
  return out;
}

/**
 * A close call: a hand next to it on the grid gets a different answer at this same spot, so it sits on the
 * edge of a range. 72o first in from UTG is not one (every hand around it folds); K9s is.
 */
export function isCloseCall(node: HeroNode): boolean {
  const ref = { kind: node.kind, hero: node.seat, opponent: node.opponent };
  return neighbours(node.hand).some((hand) => nodeFor({ ...ref, hand }).correct !== node.correct);
}

// --- dealing close calls straight from the charts -----------------------------------------------------

/** A first decision that is a close call: the spot, and what the charts say to do. */
interface CloseSpot {
  kind: "open" | "vs-open";
  hero: Seat;
  /** The opener you face; null when first in. */
  opponent: Seat | null;
  hand: string;
  correct: Action;
}

const ALL_LABELS: readonly string[] = RANKS.flatMap((r1, i) =>
  RANKS.flatMap((r2, j) => (i === j ? [`${r1}${r2}`] : i < j ? [`${r1}${r2}s`, `${r1}${r2}o`] : [])),
);

const OPEN_SETS = Object.fromEntries(Object.entries(OPEN_RANGES).map(([seat, hands]) => [seat, new Set(hands)])) as Record<
  OpenSeat,
  Set<string>
>;
const PAIR_SETS = new Map(Object.entries(PAIRS).map(([key, p]) => [key, { threeBet: new Set(p.threeBet), flat: new Set(p.flat) }]));

const openAnswer = (seat: OpenSeat, hand: string): Action => (OPEN_SETS[seat].has(hand) ? "raise" : "fold");
function defendAnswer(key: string, hand: string): Action {
  const sets = PAIR_SETS.get(key) as { threeBet: Set<string>; flat: Set<string> };
  return sets.threeBet.has(hand) ? "raise" : sets.flat.has(hand) ? "call" : "fold";
}

let spotsByClass: Map<string, CloseSpot[]> | null = null;

/**
 * Every first decision that is a close call (a neighbouring hand on the grid is answered differently, see `isCloseCall`),
 * grouped by kind and by the right answer. Worked out once, straight from the chart data: dealing then needs no search.
 */
function closeSpots(kind: CloseSpot["kind"], answer: Action): CloseSpot[] {
  if (!spotsByClass) {
    spotsByClass = new Map();
    const add = (spot: CloseSpot) => {
      const key = `${spot.kind}:${spot.correct}`;
      spotsByClass!.set(key, [...(spotsByClass!.get(key) ?? []), spot]);
    };
    for (const seat of ["UTG", "HJ", "CO", "BTN", "SB"] as OpenSeat[]) {
      for (const hand of ALL_LABELS) {
        const correct = openAnswer(seat, hand);
        if (neighbours(hand).some((n) => openAnswer(seat, n) !== correct)) add({ kind: "open", hero: seat, opponent: null, hand, correct });
      }
    }
    for (const [opener, defender] of PAIR_KEYS) {
      for (const hand of ALL_LABELS) {
        const correct = defendAnswer(`${opener}>${defender}`, hand);
        if (neighbours(hand).some((n) => defendAnswer(`${opener}>${defender}`, n) !== correct)) {
          add({ kind: "vs-open", hero: defender, opponent: opener, hand, correct });
        }
      }
    }
  }
  return spotsByClass.get(`${kind}:${answer}`) ?? [];
}

const pick = <T,>(items: readonly T[], rng: Rng): T => items[Math.floor(rng() * items.length)];

/** Two cards of a hand label with random suits, avoiding cards already dealt; null when every such pair is taken. */
function cardsOf(label: string, rng: Rng, used: Set<string>): [string, string] | null {
  for (let tries = 0; tries < 200; tries++) {
    const s1 = pick(SUITS, rng);
    const s2 = label.length === 3 && label[2] === "s" ? s1 : pick(SUITS.filter((x) => x !== s1), rng);
    const cards: [string, string] = [`${label[0]}${s1}`, `${label[1]}${s2}`];
    if (!used.has(cards[0]) && !used.has(cards[1])) {
      used.add(cards[0]);
      used.add(cards[1]);
      return cards;
    }
  }
  return null;
}

/** The first label from `labels` (drawn at random, with repeats) that still has cards left, dealt. */
function dealFrom(labels: readonly string[], rng: Rng, used: Set<string>): [string, string] {
  for (let tries = 0; tries < 200; tries++) {
    const cards = cardsOf(pick(labels, rng), rng, used);
    if (cards) return cards;
  }
  return anyCards(rng, used);
}

/** Two random unused cards: an ordinary hand, for a seat that only has to fold or does not matter. */
function anyCards(rng: Rng, used: Set<string>): [string, string] {
  const left = DECK.filter((c) => !used.has(c));
  const a = pick(left, rng);
  const b = pick(left.filter((c) => c !== a), rng);
  used.add(a).add(b);
  return [a, b];
}

/** A hand that seat would not open, so it folds when it is its turn. */
function foldingCards(seat: OpenSeat, rng: Rng, used: Set<string>): [string, string] {
  return dealFrom(
    ALL_LABELS.filter((label) => !OPEN_SETS[seat].has(label)),
    rng,
    used,
  );
}

/**
 * Deals the table for a chosen spot: your hand, the bots in front folding or opening as the spot needs, and the bots
 * behind holding what makes the hand worth playing on. A bot behind you often holds a 3-bet or a calling hand and the
 * opener often holds a hand that 4-bets or calls a 3-bet, so a hand you play usually goes on instead of ending in folds.
 * Bots answer from the charts for whatever they hold, so none of this changes how they play, only how often you meet it.
 */
function dealSpot(spot: CloseSpot, rng: Rng): Deal {
  const used = new Set<string>();
  const hands = {} as Deal["hands"];
  hands[spot.hero] = cardsOf(spot.hand, rng, used) as [string, string]; // first to be dealt, so its cards are free
  const opener = spot.opponent;
  if (opener) {
    const pair = pairFor(opener, spot.hero);
    const roll = rng();
    const pool = pair && roll < 0.3 ? pair.fourBet : pair && roll < 0.6 ? pair.callVs3 : [];
    hands[opener] = dealFrom(pool.length ? pool : OPEN_RANGES[opener as OpenSeat], rng, used);
  }
  for (const seat of seatsBefore(opener ?? spot.hero)) hands[seat] = foldingCards(seat as OpenSeat, rng, used);
  if (!opener) {
    const behind = seatsAfter(spot.hero).filter((seat) => pairFor(spot.hero, seat));
    if (behind.length) {
      const seat = pick(behind, rng);
      const pair = pairFor(spot.hero, seat) as PairRanges;
      const roll = rng();
      const pool = roll < 0.4 ? pair.threeBet : roll < 0.75 ? pair.flat : [];
      if (pool.length) hands[seat] = dealFrom(pool, rng, used);
    }
  }
  for (const seat of SEATS) if (!hands[seat]) hands[seat] = anyCards(rng, used);
  return { hero: spot.hero, hands };
}

/** How the table is dealt: half the hands are folds and half are plays (calls and raises), all close calls. */
function dealScenario(rng: Rng, filter: PracticeFilter): { deal: Deal; node: HeroNode } {
  const kinds: CloseSpot["kind"][] = filter === "open" ? ["open"] : filter === "defend" ? ["vs-open"] : ["open", "vs-open"];
  for (let attempt = 0; attempt < 50; attempt++) {
    const kind = pick(kinds, rng);
    const roll = rng();
    const answer: Action = roll < 0.5 ? "fold" : kind === "open" ? "raise" : roll < 0.75 ? "call" : "raise";
    const pool = closeSpots(kind, answer);
    if (!pool.length) continue;
    const spot = pick(pool, rng);
    const deal = dealSpot(spot, rng);
    const node = startNode(deal);
    if (node && node.kind === spot.kind && node.hand === spot.hand && node.opponent === spot.opponent) return { deal, node };
  }
  throw new Error("could not deal a hand the charts can grade");
}

/**
 * Deals a hand. By default (`closeCallsOnly`) it is a close call, with about half the hands folds and half plays, drawn
 * straight from the charts (`dealScenario`). Without it, hands are dealt at random until one lands on a decision the filter
 * wants, which is mostly obvious folds.
 */
export function dealHand(
  rng: Rng,
  filter: PracticeFilter = "all",
  closeCallsOnly = true,
): { deal: Deal; node: HeroNode } {
  if (closeCallsOnly) return dealScenario(rng, filter === "flop" ? "all" : filter);
  for (let attempt = 0; attempt < 5000; attempt++) {
    const deck = [...DECK];
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    const hands = Object.fromEntries(SEATS.map((s, i) => [s, [deck[2 * i], deck[2 * i + 1]]])) as Deal["hands"];
    const hero = SEATS[Math.floor(rng() * SEATS.length)];
    const deal: Deal = { hero, hands };
    const node = startNode(deal);
    if (node && KIND_OF_FILTER[filter].includes(node.kind)) return { deal, node };
  }
  throw new Error("could not deal a hand the charts can grade");
}

// --- acting -----------------------------------------------------------------------------------

/** The flop for a single-raised pot the library has solved (3-bet and 4-bet pots are not), else null. */
function flopSetup(deal: Deal, opener: Seat, defender: Seat, hero: Seat, threeBet = false): FlopSetup | null {
  const matchup = matchupFor(opener, defender, threeBet);
  if (!matchup) return null;
  const villain = hero === opener ? defender : opener;
  return { matchup, heroSeat: hero, villainSeat: villain, heroCards: deal.hands[hero], villainCards: deal.hands[villain] };
}

/**
 * Applies your action: grades it, lets the bots answer from the charts, and says
 * what comes next (another decision of yours, or the end of the hand).
 */
export function applyAction(deal: Deal, node: HeroNode, action: Action): Outcome {
  const correct = action === node.correct;
  const base = { correct, best: node.correct, explanation: node.explanation };
  const hero = node.seat;
  let table = node.table;

  const end = (t: TableState, summary: string, flop: FlopSetup | null = null): Outcome => ({
    ...base,
    table: t,
    next: null,
    summary,
    flop,
  });
  const goOn = (t: TableState, next: HeroNode): Outcome => ({ ...base, table: t, next, summary: null, flop: null });

  if (action === "fold") {
    return end(withLog(table, `You fold ${node.hand}`, (n) => void (n.folded[hero] = true)), "You folded.");
  }

  if (node.kind === "open") {
    table = raise(table, hero, OPEN_TO, "raise", "You");
    for (const seat of seatsAfter(hero)) {
      const pair = pairFor(hero, seat);
      const botHand = labelOf(deal, seat);
      if (pair?.threeBet.includes(botHand)) {
        table = raise(table, seat, THREE_BET_TO, "3-bets");
        return goOn(table, vs3betNode(deal, table, seat, pair));
      }
      if (pair?.flat.includes(botHand)) {
        table = call(table, seat, OPEN_TO);
        return end(table, `${The(seat)} called with ${botHand}, and you see a flop.`, flopSetup(deal, hero, seat, hero));
      }
      table = fold(table, seat);
    }
    return end(table, "Everyone folded. You win the blinds.");
  }

  if (node.kind === "vs-open") {
    const opener = node.opponent as Seat;
    if (action === "call") {
      table = call(table, hero, OPEN_TO, "You");
      // The others behind you fold; the hand goes to the flop with you and the opener.
      return end(table, `You call. It's you against ${the(opener)}, and you see a flop.`, flopSetup(deal, opener, hero, hero));
    }
    table = raise(table, hero, THREE_BET_TO, "3-bet", "You");
    const pair = pairFor(opener, hero) as PairRanges;
    const botHand = labelOf(deal, opener);
    if (pair.fourBet.includes(botHand)) {
      table = raise(table, opener, FOUR_BET_TO, "4-bets");
      return goOn(table, vs4betNode(deal, table, opener, pair));
    }
    if (pair.callVs3.includes(botHand)) {
      table = call(table, opener, THREE_BET_TO);
      return end(table, `${The(opener)} called your 3-bet with ${botHand}, and you see a flop.`, flopSetup(deal, opener, hero, hero, true));
    }
    table = fold(table, opener);
    return end(table, `${The(opener)} folded ${botHand} to your 3-bet, and you win the pot.`);
  }

  if (node.kind === "vs-3bet") {
    const defender = node.opponent as Seat;
    if (action === "call") {
      table = call(table, hero, THREE_BET_TO, "You");
      return end(table, `You call the 3-bet. You see a flop against ${the(defender)}.`, flopSetup(deal, hero, defender, hero, true));
    }
    table = raise(table, hero, FOUR_BET_TO, "4-bet", "You");
    const pair = pairFor(hero, defender) as PairRanges;
    const botHand = labelOf(deal, defender);
    if (pair.callVs4.includes(botHand)) {
      table = call(table, defender, FOUR_BET_TO);
      return end(table, `${The(defender)} called your 4-bet with ${botHand}, and it goes to a flop.${NO_FLOP}`);
    }
    table = fold(table, defender);
    return end(table, `${The(defender)} folded ${botHand} to your 4-bet, and you win the pot.`);
  }

  // vs-4bet: fold was handled above, so this is a call.
  table = call(table, hero, FOUR_BET_TO, "You");
  return end(table, `You call the 4-bet and go to a flop against ${the(node.opponent as Seat)}.${NO_FLOP}`);
}

/** The labels of the two buttons that aren't "Fold", worded for the decision. */
export function actionLabel(node: HeroNode, action: Action): string {
  if (action === "fold") return "Fold";
  if (action === "call") return `Call ${bb(node.toMatch - node.table.bets[node.seat])}`;
  const names: Record<NodeKind, string> = { open: "Raise", "vs-open": "3-bet", "vs-3bet": "4-bet", "vs-4bet": "Raise" };
  return `${names[node.kind]} to ${bb(node.raiseTo ?? node.toMatch)}`;
}

/** A one-line description of the spot, for the prompt and the coach. */
export function describeNode(node: HeroNode): string {
  const you = `You're ${seatPhrase(node.seat)} with 100bb.`;
  const opponent = node.opponent as Seat;
  switch (node.kind) {
    case "open":
      return openPrompt(node.seat);
    case "vs-open":
      return `${you} ${The(opponent)} raised to ${bb(OPEN_TO)} and everyone else folded. What do you do?`;
    case "vs-3bet":
      return `You opened from ${the(node.seat)} and ${the(opponent)} 3-bet to ${bb(THREE_BET_TO)}. What do you do?`;
    case "vs-4bet":
      return `You 3-bet from ${the(node.seat)} and ${the(opponent)} 4-bet to ${bb(FOUR_BET_TO)}. What do you do?`;
  }
}
