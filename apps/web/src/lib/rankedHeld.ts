// What a ranked set keeps on this device while it is being played (docs/ranked-6max.md section 4): the answers given so
// far, so closing the app mid-set (the set stays open on the server for 30 minutes) loses nothing, and so a submit that
// fails to reach the server can be retried. Per account. Nothing in this file throws.

import type { RankedAnswer } from "./api";

const KEY = "poker-solver.ranked.held.v1";
const RELAXED_KEY = "poker-solver.ranked.relaxed.v1";

interface Held {
  setId: string;
  answers: RankedAnswer[];
}

const keyFor = (account: string) => `${KEY}:${account}`;

/** The answers already given to this set on this device (none if the stored ones belong to another set). */
export function readHeld(account: string, setId: string): RankedAnswer[] {
  try {
    const raw = window.localStorage.getItem(keyFor(account));
    if (!raw) return [];
    const held = JSON.parse(raw) as Partial<Held>;
    return held.setId === setId && Array.isArray(held.answers) ? held.answers : [];
  } catch {
    return [];
  }
}

export function saveHeld(account: string, setId: string, answers: readonly RankedAnswer[]): void {
  try {
    window.localStorage.setItem(keyFor(account), JSON.stringify({ setId, answers: [...answers] } satisfies Held));
  } catch {
    // Storage blocked or full: the set still plays; it just can't be resumed after closing the app.
  }
}

export function clearHeld(account: string): void {
  try {
    window.localStorage.removeItem(keyFor(account));
  } catch {
    // ignore
  }
}

/** The relaxed-clock setting (off unless the player turned it on). */
export function readRelaxed(): boolean {
  try {
    return window.localStorage.getItem(RELAXED_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeRelaxed(on: boolean): void {
  try {
    window.localStorage.setItem(RELAXED_KEY, on ? "1" : "0");
  } catch {
    // ignore
  }
}
