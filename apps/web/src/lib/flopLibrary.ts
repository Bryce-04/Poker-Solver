import { betAmount, formatBb, type DrillAction, type DrillSpot } from "./drill";
import type { Rng, Seat } from "./practiceTable";

// The flop library (apps/api/scripts/make_flop_library.py): the solver's mix for every live combo of both players at
// the first flop decisions, on 24 flops, for three matchups. This module loads a matchup's file on demand (each is
// about 1 MB, so none is in the main bundle) and turns "these two players hold these cards" into a solved flop
// decision the Drill's own grading (lib/drill.ts) can score. Pure logic: no React.

export interface LibraryNode {
  /** 0 is the player who acts first on the flop (out of position), 1 is the other. */
  player: 0 | 1;
  actions: DrillAction[];
  /** One row per combo of that player (same order as the board's `oop` / `ip` list): whole percents per action. */
  p: number[][];
}

export interface LibraryBoard {
  board: string[];
  /** Turn library only: the flop it follows, the flop line that was played, and the pot and stacks that line leaves. */
  flop?: string[];
  /** The flop line (turn library) or, in the river library, the line played on the turn; `flopLine` is then the flop's. */
  line?: string;
  flopLine?: string;
  potBb?: number;
  stackBb?: number;
  exploitabilityPct: number;
  oop: string[];
  ip: string[];
  nodes: Record<string, LibraryNode>;
}

export interface FlopLibrary {
  id: string;
  name: string;
  oop: Seat;
  ip: Seat;
  /** The flop library's pot and stacks; the turn library gives them per board, since each flop line leaves its own. */
  potBb?: number;
  stackBb?: number;
  worstExploitabilityPct: number;
  boards: LibraryBoard[];
}

/** The opener and the defender of a single-raised pot, to the matchup that has been solved for it. */
const MATCHUP_OF: Record<string, string> = {
  "BTN>BB": "btn-bb",
  "CO>BB": "co-bb",
  "SB>BB": "sb-bb",
  "UTG>BB": "utg-bb",
  "HJ>BB": "hj-bb",
  "HJ>BTN": "hj-btn",
  "CO>BTN": "co-btn",
  "CO>SB": "co-sb",
  "BTN>SB": "btn-sb",
};

/** The ids of the 3-bet pots: the same nine pairs, after the defender 3-bet and the opener called. */
const THREE_BET_OF: Record<string, string> = Object.fromEntries(Object.entries(MATCHUP_OF).map(([pair, id]) => [pair, `${id}-3b`]));

/** The library for a pot between these two players: single-raised, or (`threeBet`) after a 3-bet and a call; null if none. */
export const matchupFor = (opener: Seat, defender: Seat, threeBet = false): string | null =>
  (threeBet ? THREE_BET_OF : MATCHUP_OF)[`${opener}>${defender}`] ?? null;

export const SINGLE_RAISED_IDS: readonly string[] = Object.values(MATCHUP_OF);
export const THREE_BET_IDS: readonly string[] = Object.values(THREE_BET_OF);
export const MATCHUP_IDS: readonly string[] = [...SINGLE_RAISED_IDS, ...THREE_BET_IDS];

/** A matchup for the Flops mode: single-raised pots most of the time (they are the common ones), 3-bet pots one time in four. */
export function pickMatchupId(rng: Rng): string {
  const ids = rng() < 0.75 ? SINGLE_RAISED_IDS : THREE_BET_IDS;
  return ids[Math.floor(rng() * ids.length)];
}

/** "BTN vs BB single-raised pot" or "BTN vs BB 3-bet pot", for a library id such as "btn-bb" or "btn-bb-3b". */
export function describeMatchup(id: string): string {
  const threeBet = id.endsWith("-3b");
  const [opener, defender] = id.replace(/-3b$/, "").toUpperCase().split("-");
  return `${opener} vs ${defender} ${threeBet ? "3-bet" : "single-raised"} pot`;
}

const LOADERS: Record<string, () => Promise<{ default: unknown }>> = {
  "btn-bb": () => import("../data/flop-library/btn-bb.json"),
  "co-bb": () => import("../data/flop-library/co-bb.json"),
  "sb-bb": () => import("../data/flop-library/sb-bb.json"),
  "utg-bb": () => import("../data/flop-library/utg-bb.json"),
  "hj-bb": () => import("../data/flop-library/hj-bb.json"),
  "hj-btn": () => import("../data/flop-library/hj-btn.json"),
  "co-btn": () => import("../data/flop-library/co-btn.json"),
  "co-sb": () => import("../data/flop-library/co-sb.json"),
  "btn-sb": () => import("../data/flop-library/btn-sb.json"),
  "btn-bb-3b": () => import("../data/flop-library/btn-bb-3b.json"),
  "co-bb-3b": () => import("../data/flop-library/co-bb-3b.json"),
  "sb-bb-3b": () => import("../data/flop-library/sb-bb-3b.json"),
  "utg-bb-3b": () => import("../data/flop-library/utg-bb-3b.json"),
  "hj-bb-3b": () => import("../data/flop-library/hj-bb-3b.json"),
  "hj-btn-3b": () => import("../data/flop-library/hj-btn-3b.json"),
  "co-btn-3b": () => import("../data/flop-library/co-btn-3b.json"),
  "co-sb-3b": () => import("../data/flop-library/co-sb-3b.json"),
  "btn-sb-3b": () => import("../data/flop-library/btn-sb-3b.json"),
};

const loaded = new Map<string, Promise<FlopLibrary>>();

/** Loads a matchup's library once. A failed load is forgotten so the next try can succeed. */
export function loadLibrary(id: string): Promise<FlopLibrary> {
  let pending = loaded.get(id);
  if (!pending) {
    const load = LOADERS[id];
    if (!load) return Promise.reject(new Error(`no flop library for ${id}`));
    pending = load().then((m) => m.default as FlopLibrary);
    pending.catch(() => loaded.delete(id));
    loaded.set(id, pending);
  }
  return pending;
}

const TURN_LOADERS: Record<string, () => Promise<{ default: unknown }>> = {
  "btn-bb": () => import("../data/turn-library/btn-bb.json"),
};

const RIVER_LOADERS: Record<string, () => Promise<{ default: unknown }>> = {
  "btn-bb": () => import("../data/river-library/btn-bb.json"),
};

/** The matchups that have a turn library (a subset of the flop library's). */
export const hasTurnLibrary = (matchup: string): boolean => matchup in TURN_LOADERS;
export const hasRiverLibrary = (matchup: string): boolean => matchup in RIVER_LOADERS;

/** Whether the street after a board of this many cards has solved spots for the matchup. */
export const hasNextLibrary = (matchup: string, boardLength: number): boolean =>
  boardLength === 3 ? hasTurnLibrary(matchup) : boardLength === 4 ? hasRiverLibrary(matchup) : false;

const loadedTurns = new Map<string, Promise<FlopLibrary>>();
const loadedRivers = new Map<string, Promise<FlopLibrary>>();

/** Loads a matchup's turn library once, like `loadLibrary`. */
export function loadTurnLibrary(id: string): Promise<FlopLibrary> {
  let pending = loadedTurns.get(id);
  if (!pending) {
    const load = TURN_LOADERS[id];
    if (!load) return Promise.reject(new Error(`no turn library for ${id}`));
    pending = load().then((m) => m.default as FlopLibrary);
    pending.catch(() => loadedTurns.delete(id));
    loadedTurns.set(id, pending);
  }
  return pending;
}

/** Loads a matchup's river library once, like `loadLibrary`. */
export function loadRiverLibrary(id: string): Promise<FlopLibrary> {
  let pending = loadedRivers.get(id);
  if (!pending) {
    const load = RIVER_LOADERS[id];
    if (!load) return Promise.reject(new Error(`no river library for ${id}`));
    pending = load().then((m) => m.default as FlopLibrary);
    pending.catch(() => loadedRivers.delete(id));
    loadedRivers.set(id, pending);
  }
  return pending;
}

/** The library for the street that follows a board of this many cards (3 -> the turn, 4 -> the river). */
export function loadNextLibrary(id: string, boardLength: number): Promise<FlopLibrary> {
  return boardLength === 3 ? loadTurnLibrary(id) : loadRiverLibrary(id);
}

/** Who holds what when the flop comes down. */
export interface FlopSetup {
  matchup: string;
  heroSeat: Seat;
  villainSeat: Seat;
  heroCards: [string, string];
  villainCards: [string, string];
}

/** A solved flop decision for the hero, ready to grade with `gradeAction`. */
export interface FlopDeal {
  setup: FlopSetup;
  spot: DrillSpot;
  /** What the opponent did before you, in words ("The BB checks."), or "" when you act first. */
  botLine: string;
  heroIsOop: boolean;
  /** The library board this was dealt on, and the opponent's row in it, so its answer to your play can be drawn. */
  board: LibraryBoard;
  villainRow: number;
  /** How the hand got here, for a turn ("The flop was checked through."); empty on the flop. */
  story: string;
}

/** A hand is a close call on the flop when no action is played this often: the answer is not obvious. */
export const CLOSE_TOP = 0.75;

const norm = (a: string, b: string) => (a < b ? a + b : b + a);
const indexCache = new WeakMap<string[], Map<string, number>>();

/** Where a hand sits in a combo list, whichever order its two cards are written in. */
function indexIn(list: string[], cards: readonly [string, string]): number {
  let map = indexCache.get(list);
  if (!map) {
    map = new Map(list.map((key, i) => [norm(key.slice(0, 2), key.slice(2)), i]));
    indexCache.set(list, map);
  }
  return map.get(norm(cards[0], cards[1])) ?? -1;
}

const sharesCard = (a: readonly string[], b: readonly string[]) => a.some((c) => b.includes(c));

/** The hero's side: out of position when the hero's seat is the one that acts first on the flop. */
export const isOop = (lib: FlopLibrary, seat: Seat) => lib.oop === seat;

function toMix(node: LibraryNode, row: number): Record<string, number> {
  return Object.fromEntries(node.actions.map((a, k) => [a, node.p[row][k] / 100]));
}

const topOf = (mix: Record<string, number>) => Math.max(...Object.values(mix));

/** Draws an action from a row of whole percents, never `all_in` (a facing-a-jam price is not worded here). */
function drawBotAction(node: LibraryNode, row: number, rng: Rng): DrillAction {
  const options = node.actions.map((a, k) => [a, a === "all_in" ? 0 : node.p[row][k]] as const);
  const total = options.reduce((s, [, w]) => s + w, 0);
  if (total <= 0) return "check";
  let roll = rng() * total;
  for (const [action, weight] of options) {
    roll -= weight;
    if (roll < 0) return action;
  }
  return options.find(([, w]) => w > 0)![0];
}

const LINE_STORY: Record<"flop" | "turn", Record<string, string>> = {
  flop: {
    "check-check": "The flop was checked through.",
    "bet_small-call": "On the flop there was a small bet (25% of the pot) and a call.",
    "bet_medium-call": "On the flop there was a bet of three-quarters of the pot and a call.",
  },
  turn: {
    "check-check": "The turn was checked through.",
    "bet_small-call": "On the turn there was a small bet (25% of the pot) and a call.",
    "bet_medium-call": "On the turn there was a bet of three-quarters of the pot and a call.",
  },
};

/** How the hand got to this board: the flop line for a turn, the flop and turn lines for a river. */
function storyOf(board: LibraryBoard): string {
  if (!board.line) return "";
  if (board.flopLine) return `${LINE_STORY.flop[board.flopLine] ?? ""} ${LINE_STORY.turn[board.line] ?? ""}`.trim();
  return LINE_STORY.flop[board.line] ?? "";
}

function describeBot(spot: DrillSpot, villain: Seat): string {
  if (spot.situation === "first_to_act") return "";
  if (spot.situation === "facing_check") return `The ${villain} checks.`;
  const pct = { bet_small: 25, bet_medium: 75, bet_large: 125 }[spot.facing as string];
  return `The ${villain} bets ${formatBb(betAmount(spot))}bb${pct ? ` (${pct}% of the pot)` : ""}.`;
}

function buildDeal(lib: FlopLibrary, board: LibraryBoard, setup: FlopSetup, rng: Rng): FlopDeal | null {
  const heroIsOop = isOop(lib, setup.heroSeat);
  const heroRow = indexIn(heroIsOop ? board.oop : board.ip, setup.heroCards);
  const villainRow = indexIn(heroIsOop ? board.ip : board.oop, setup.villainCards);
  if (heroRow < 0 || villainRow < 0) return null;

  let nodeName = "root";
  let facing: DrillAction | undefined;
  if (!heroIsOop) {
    const action = drawBotAction(board.nodes.root, villainRow, rng);
    nodeName = action === "check" ? "check" : action;
    if (action !== "check") facing = action;
  }
  const node = board.nodes[nodeName];
  if (!node) return null;
  const spot: DrillSpot = {
    id: `${lib.id}:${board.board.join("")}:${board.line ? `${board.line}:` : ""}${nodeName}:${norm(setup.heroCards[0], setup.heroCards[1])}`,
    board: board.board,
    heroPosition: setup.heroSeat,
    villainPosition: setup.villainSeat,
    situation: heroIsOop ? "first_to_act" : facing ? "facing_bet" : "facing_check",
    ...(facing ? { facing } : {}),
    potBb: (board.potBb ?? lib.potBb) as number,
    stackBb: (board.stackBb ?? lib.stackBb) as number,
    hand: setup.heroCards,
    actions: node.actions,
    mix: toMix(node, heroRow),
  };
  return {
    setup,
    spot,
    botLine: describeBot(spot, setup.villainSeat),
    heroIsOop,
    board,
    villainRow,
    story: storyOf(board),
  };
}

/**
 * Puts the two hands on a solved flop. Boards that use one of their cards, or where either hand is not a live combo
 * of its range, are skipped. With `closeOnly` (the default) it prefers a board where the answer is mixed, so the
 * flop is a real decision; when none of the library's boards is, any fitting board does. Null when none fits.
 */
export function dealFlop(lib: FlopLibrary, setup: FlopSetup, rng: Rng, closeOnly = true): FlopDeal | null {
  const held = [...setup.heroCards, ...setup.villainCards];
  const order = lib.boards.filter((b) => !sharesCard(b.board, held));
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  let fallback: FlopDeal | null = null;
  for (const board of order) {
    const deal = buildDeal(lib, board, setup, rng);
    if (!deal) continue;
    if (!closeOnly || topOf(deal.spot.mix) < CLOSE_TOP) return deal;
    fallback ??= deal;
  }
  return fallback;
}

const SIDE_SEATS = (lib: FlopLibrary) => [lib.oop, lib.ip] as const;

/** Two random hands for a matchup, from the live combos of each range (the "Flops" mode, which skips the preflop). */
export function randomSetup(lib: FlopLibrary, rng: Rng): FlopSetup {
  const [oopSeat, ipSeat] = SIDE_SEATS(lib);
  const reference = lib.boards[Math.floor(rng() * lib.boards.length)];
  const heroIsOop = rng() < 0.5;
  const pick = (list: string[]): [string, string] => {
    const key = list[Math.floor(rng() * list.length)];
    return [key.slice(0, 2), key.slice(2)];
  };
  const heroCards = pick(heroIsOop ? reference.oop : reference.ip);
  let villainCards = pick(heroIsOop ? reference.ip : reference.oop);
  for (let tries = 0; sharesCard(heroCards, villainCards) && tries < 50; tries++) {
    villainCards = pick(heroIsOop ? reference.ip : reference.oop);
  }
  return {
    matchup: lib.id,
    heroSeat: heroIsOop ? oopSeat : ipSeat,
    villainSeat: heroIsOop ? ipSeat : oopSeat,
    heroCards,
    villainCards,
  };
}

/**
 * Deals a flop decision straight away, with no preflop: random hands, a board that fits, and a close call where one
 * exists. Retries other hands when the first pair has no board.
 */
export function randomFlop(lib: FlopLibrary, rng: Rng): FlopDeal | null {
  let fallback: FlopDeal | null = null;
  for (let i = 0; i < 60; i++) {
    const deal = dealFlop(lib, randomSetup(lib, rng), rng, true);
    if (!deal) continue;
    if (topOf(deal.spot.mix) < CLOSE_TOP) return deal;
    fallback ??= deal;
  }
  return fallback;
}

// --- following the hand to the next street ------------------------------------------------------------

/** What happens after your play on a street: the hand goes on to the next street along `line`, or it ends. */
export type FollowUp =
  /** The hand goes on: `turn` is the next street already dealt for these two hands. */
  | { kind: "next"; line: string; text: string; turn: FlopDeal }
  | { kind: "end"; text: string };

/** The flop lines the turn library covers, by what your action and the opponent's answer make. */
const FOLLOWED = new Set(["bet_small", "bet_medium"]);

/** Draws from a node's row, whichever actions are allowed (weights are whole percents). */
function drawFrom(node: LibraryNode, row: number, rng: Rng): DrillAction {
  const total = node.p[row].reduce((s, w) => s + w, 0);
  let roll = rng() * total;
  for (let k = 0; k < node.actions.length; k++) {
    roll -= node.p[row][k];
    if (roll < 0) return node.actions[k];
  }
  return node.actions[node.actions.length - 1];
}

const NOT_FOLLOWED = "The hand goes on, but practice stops here: the next street is only dealt for a check-back or a called bet.";

/**
 * After you choose on the flop: the opponent answers from its own strategy for its actual hand, and the hand either
 * reaches the turn along a line the turn library has (checked through, or a small or medium bet called) or ends here.
 */
export function followUp(deal: FlopDeal, action: DrillAction, rng: Rng, next: FlopLibrary | null): FollowUp {
  if (deal.spot.board.length >= 5) return { kind: "end", text: "That was the last street practice deals." };
  const nextStreet = deal.spot.board.length === 3 ? "turn" : "river";
  const villain = deal.setup.villainSeat;
  const { board, villainRow, heroIsOop, spot } = deal;
  /** The hand reaches the next street along `line`, if a solved one exists for these two hands; otherwise it stops. */
  const go = (line: string, text: string): FollowUp => {
    const turn = next ? (nextStreet === "turn" ? dealTurn : dealRiver)(next, deal, line, rng) : null;
    if (turn) return { kind: "next", line, text, turn };
    const why = hasNextLibrary(deal.setup.matchup, deal.spot.board.length)
      ? `there is no solved ${nextStreet} for these cards`
      : `practice only deals the ${nextStreet} for single-raised BTN vs BB pots`;
    return { kind: "end", text: `${text} The hand goes on, but ${why}, so it stops here.` };
  };

  if (heroIsOop) {
    if (action === "check") {
      const bot = drawFrom(board.nodes.check, villainRow, rng);
      return bot === "check"
        ? go("check-check", `You check and the ${villain} checks behind.`)
        : { kind: "end", text: `You check and the ${villain} bets. ${NOT_FOLLOWED}` };
    }
    if (FOLLOWED.has(action)) {
      const bot = drawFrom(board.nodes[action], villainRow, rng);
      if (bot === "call") return go(`${action}-call`, `You bet and the ${villain} calls.`);
      if (bot === "fold") return { kind: "end", text: `You bet and the ${villain} folds. You win the pot.` };
      return { kind: "end", text: `You bet and the ${villain} raises. ${NOT_FOLLOWED}` };
    }
    return { kind: "end", text: NOT_FOLLOWED };
  }

  if (spot.situation === "facing_check") {
    return action === "check" ? go("check-check", "You check behind.") : { kind: "end", text: NOT_FOLLOWED };
  }
  if (action === "fold") return { kind: "end", text: "You fold. The hand is over." };
  if (action === "call" && spot.facing && FOLLOWED.has(spot.facing)) {
    return go(`${spot.facing}-call`, `You call the ${villain}'s bet.`);
  }
  return { kind: "end", text: NOT_FOLLOWED };
}

/**
 * The turn for a hand that played `line` on `flop`: the turn library's solved turn for that flop and line, if both hands
 * are live in the narrowed ranges and the dealt card is not one of theirs. Null otherwise (the hand ends at the flop).
 */
export function dealTurn(lib: FlopLibrary, flop: FlopDeal, line: string, rng: Rng): FlopDeal | null {
  const flopCards = flop.spot.board.join();
  const held = [...flop.setup.heroCards, ...flop.setup.villainCards];
  const entry = lib.boards.find((b) => b.line === line && b.flop?.join() === flopCards);
  if (!entry || sharesCard(entry.board, held)) return null;
  return buildDeal(lib, entry, flop.setup, rng);
}

/**
 * The river for a hand that played `line` on the turn: the river library's solved river for that flop line, turn card and
 * turn line, if both hands are live in the narrowed ranges and the dealt card is not one of theirs. Null otherwise.
 */
export function dealRiver(lib: FlopLibrary, turn: FlopDeal, line: string, rng: Rng): FlopDeal | null {
  const turnCards = turn.spot.board.join();
  const held = [...turn.setup.heroCards, ...turn.setup.villainCards];
  const entry = lib.boards.find(
    (b) => b.flopLine === turn.board.line && b.line === line && b.board.slice(0, 4).join() === turnCards,
  );
  if (!entry || sharesCard(entry.board, held)) return null;
  return buildDeal(lib, entry, turn.setup, rng);
}
