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
  potBb: number;
  stackBb: number;
  worstExploitabilityPct: number;
  boards: LibraryBoard[];
}

/** The opener and the defender of a single-raised pot, to the matchup that has been solved for it. */
const MATCHUP_OF: Record<string, string> = { "BTN>BB": "btn-bb", "CO>BB": "co-bb", "SB>BB": "sb-bb" };

export const matchupFor = (opener: Seat, defender: Seat): string | null => MATCHUP_OF[`${opener}>${defender}`] ?? null;

export const MATCHUP_IDS: readonly string[] = Object.values(MATCHUP_OF);

const LOADERS: Record<string, () => Promise<{ default: unknown }>> = {
  "btn-bb": () => import("../data/flop-library/btn-bb.json"),
  "co-bb": () => import("../data/flop-library/co-bb.json"),
  "sb-bb": () => import("../data/flop-library/sb-bb.json"),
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
    id: `${lib.id}:${board.board.join("")}:${nodeName}:${norm(setup.heroCards[0], setup.heroCards[1])}`,
    board: board.board,
    heroPosition: setup.heroSeat,
    villainPosition: setup.villainSeat,
    situation: heroIsOop ? "first_to_act" : facing ? "facing_bet" : "facing_check",
    ...(facing ? { facing } : {}),
    potBb: lib.potBb,
    stackBb: lib.stackBb,
    hand: setup.heroCards,
    actions: node.actions,
    mix: toMix(node, heroRow),
  };
  return { setup, spot, botLine: describeBot(spot, setup.villainSeat), heroIsOop };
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
