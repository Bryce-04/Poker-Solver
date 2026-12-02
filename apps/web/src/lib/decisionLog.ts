// Where graded decisions live (docs/rank-mvp.md 4.4). Always in this browser first, so the rank works
// offline and signed out, per account so two people on one device don't mix; and, when signed in, uploaded
// to the server (apps/api's POST /rank/decisions) in batches. Every decision has an id made here, so a
// retried upload can never double count. Nothing in this file throws.

import { fetchRank, postDecisions, type RankResult } from "./api";
import { ratingsOf, type RankDecision, type Ratings } from "./rank";

const KEY = "poker-solver.rank.v1";
/** The server keeps this many per account, so there is no point keeping more here. */
export const MAX_LOGGED = 2000;
/** The server's limit for one upload. */
export const BATCH = 50;

interface Log {
  decisions: RankDecision[];
  /** Ids not yet confirmed uploaded, oldest first. */
  pending: string[];
}

type Listener = (event: { kind: "record" } | ({ kind: "sync" } & SyncResult)) => void;
const listeners = new Set<Listener>();

/** Hears about every recorded decision and every finished sync (the rank card and the Drill update live). */
export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
const emit: Listener = (event) => listeners.forEach((l) => l(event));

const keyFor = (account: string | null): string => (account === null ? KEY : `${KEY}:${account}`);

function parseLog(raw: string | null): Log {
  if (!raw) return { decisions: [], pending: [] };
  try {
    const parsed = JSON.parse(raw) as Partial<Log>;
    return {
      decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
      pending: Array.isArray(parsed.pending) ? parsed.pending : [],
    };
  } catch {
    return { decisions: [], pending: [] };
  }
}

function readRaw(account: string | null): string | null {
  try {
    return window.localStorage.getItem(keyFor(account));
  } catch {
    return null;
  }
}

function readLog(account: string | null): Log {
  return parseLog(readRaw(account));
}

function writeLog(account: string | null, log: Log): void {
  try {
    window.localStorage.setItem(keyFor(account), JSON.stringify(log));
  } catch {
    // Storage blocked or full: this device just doesn't remember it (it still reaches the server if signed in).
  }
}

function newId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID();
  // Old WebViews: a UUID-shaped id from random numbers (collision-safe enough for one account).
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = Math.floor(Math.random() * 16);
    return (ch === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** Builds a decision stamped now, with a fresh id. `points` is 1 (best), 0.5 (good) or 0 (miss). */
export function makeDecision(source: string, spotId: string, points: number, now: number = Date.now()): RankDecision {
  return { id: newId(), source, spotId, points, at: now };
}

/** Remembers a graded decision on this device, and marks it to be uploaded. */
export function recordDecision(account: string | null, decision: RankDecision): void {
  const log = readLog(account);
  if (log.decisions.some((d) => d.id === decision.id)) return;
  const decisions = [...log.decisions, decision];
  const dropped = decisions.length > MAX_LOGGED ? decisions.splice(0, decisions.length - MAX_LOGGED) : [];
  const gone = new Set(dropped.map((d) => d.id));
  writeLog(account, { decisions, pending: [...log.pending, decision.id].filter((id) => !gone.has(id)) });
  emit({ kind: "record" });
}

// A full history (2,000 decisions) takes a couple of milliseconds to parse and score on a laptop and several
// times that on a budget phone, and the Drill re-renders on every answer. So the result is kept until the stored
// text changes (which also catches another tab, or anything else, writing to it).
const ratingsCache = new Map<string, { raw: string | null; ratings: Ratings }>();

/**
 * Both ratings from what this device holds. Used while signed out, offline, or before the server answers. Only the
 * Drill's can be known here: ranked sets are dealt and graded by the server, so their decisions aren't on the device.
 */
export function localRatings(account: string | null): Ratings {
  const raw = readRaw(account);
  const key = keyFor(account);
  const hit = ratingsCache.get(key);
  if (hit && hit.raw === raw) return hit.ratings;
  const ratings = ratingsOf(parseLog(raw).decisions);
  ratingsCache.set(key, { raw, ratings });
  return ratings;
}

/** How many decisions on this device still wait to be uploaded. */
export function pendingCount(account: string | null): number {
  return readLog(account).pending.length;
}

/** Takes these ids off the waiting list, against what is stored now (so a decision made meanwhile is kept). */
function markUploaded(account: string, ids: readonly string[]): void {
  const done = new Set(ids);
  const latest = readLog(account);
  writeLog(account, { decisions: latest.decisions, pending: latest.pending.filter((id) => !done.has(id)) });
}

/**
 * Brings this device and the account's server copy into agreement, and returns the rank. Anything played
 * while signed out (the guest log) is claimed by the account on its first sync and then cleared. If the
 * server can't be reached the device's own rank is returned and the next sync uploads what's waiting.
 */
async function runSync(account: string): Promise<SyncResult> {
  // Claim the guest log: its decisions join the account's and wait to be uploaded.
  const guest = readLog(null);
  const own = readLog(account);
  let decisions = own.decisions;
  let waiting = own.pending;
  if (guest.decisions.length > 0) {
    const have = new Set(own.decisions.map((d) => d.id));
    const fresh = guest.decisions.filter((d) => !have.has(d.id));
    decisions = [...own.decisions, ...fresh].sort((a, b) => a.at - b.at).slice(-MAX_LOGGED);
    waiting = [...new Set([...own.pending, ...guest.pending, ...fresh.map((d) => d.id)])];
  }
  const known = new Map(decisions.map((d) => [d.id, d]));
  waiting = waiting.filter((id) => known.has(id)); // ids pruned from the log have nothing left to upload
  writeLog(account, { decisions, pending: waiting });

  const offline = (res?: RankResult): SyncResult => ({
    ratings: ratingsOf(decisions),
    synced: false,
    reason: res?.kind === "signed-out" ? "signed-out" : "offline",
  });

  let ratings: Ratings | null = null;
  for (let i = 0; i < waiting.length; i += BATCH) {
    const ids = waiting.slice(i, i + BATCH);
    let res;
    try {
      res = await postDecisions(ids.map((id) => known.get(id) as RankDecision));
    } catch {
      return offline();
    }
    if (!res || res.kind !== "ok") return offline(res);
    ratings = res.ratings;
    markUploaded(account, ids);
  }
  if (ratings === null) {
    let res;
    try {
      res = await fetchRank();
    } catch {
      return offline();
    }
    if (!res || res.kind !== "ok") return offline(res);
    ratings = res.ratings;
  }
  // Everything waiting is on the server now, so the guest copy has been claimed.
  try {
    window.localStorage.removeItem(keyFor(null));
  } catch {
    // ignore
  }
  return { ratings, synced: true };
}

/** `reason` is why it did not reach the server: the connection, or a sign-in the server no longer accepts. */
type SyncResult = { ratings: Ratings; synced: boolean; reason?: "offline" | "signed-out" };

async function execute(account: string): Promise<SyncResult> {
  const result = await runSync(account);
  emit({ kind: "sync", ...result });
  return result;
}

let running: Promise<SyncResult> | null = null;
let queued: { account: string; promise: Promise<SyncResult> } | null = null;

/**
 * Syncs one at a time. A sync asked for while another is running does not start a second upload of the same
 * waiting decisions (the screen opening, the timer and the Drill's summary can all ask at once): it waits for the
 * running one, then runs once, which uploads only what was recorded in between and refreshes the rank. Any number
 * of asks during one run share that single follow-up.
 */
export function syncDecisions(account: string): Promise<SyncResult> {
  const start = (): Promise<SyncResult> => {
    const p = execute(account);
    running = p;
    void p.finally(() => {
      if (running === p) running = null;
    });
    return p;
  };
  if (running === null) return start();
  if (queued === null || queued.account !== account) {
    const entry = {
      account,
      promise: running.catch(() => undefined).then(() => {
        if (queued === entry) queued = null;
        return start();
      }),
    };
    queued = entry;
  }
  return queued.promise;
}

let timer: ReturnType<typeof setTimeout> | null = null;

/** Uploads right now (cancelling a pending delayed upload): the Drill's summary wants the rank as it stands. */
export function flushSync(account: string): Promise<SyncResult> {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
  return syncDecisions(account);
}

/** Uploads soon, once a burst of answers has settled (so a 15-hand Drill session is a few requests, not 15). */
export function scheduleSync(account: string, delayMs = 1500): void {
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void syncDecisions(account);
  }, delayMs);
}
