// The ranked shot clock (docs/ranked-6max.md section 4), as plain arithmetic so it can be tested without a timer.
//
// Each hand gets `perSpotMs`; when that runs out the player starts spending a bank shared across the whole set
// (`bankMs`); when both are gone the hand times out (a miss). Answering resets the hand's time but not the bank.
// The clock is the app's courtesy: the server only checks that a set's total time is plausible.

export interface ClockConfig {
  perSpotMs: number;
  bankMs: number;
}

export interface ClockState {
  spotLeftMs: number;
  bankLeftMs: number;
}

/** A relaxed clock (an accessibility setting, off by default) doubles both. */
export function configFor(clock: ClockConfig, relaxed: boolean): ClockConfig {
  return relaxed ? { perSpotMs: clock.perSpotMs * 2, bankMs: clock.bankMs * 2 } : clock;
}

/** The clock at the start of a set. */
export function startClock(cfg: ClockConfig): ClockState {
  return { spotLeftMs: cfg.perSpotMs, bankLeftMs: cfg.bankMs };
}

/**
 * The clock for resuming a set with some answers already given: a fresh hand, and the bank minus what those answers
 * spent beyond their own hand's time (a resume must not refill the bank).
 */
export function resumeClock(cfg: ClockConfig, answeredMs: readonly number[]): ClockState {
  const spentFromBank = answeredMs.reduce((sum, ms) => sum + Math.max(0, ms - cfg.perSpotMs), 0);
  return { spotLeftMs: cfg.perSpotMs, bankLeftMs: Math.max(0, cfg.bankMs - spentFromBank) };
}

/** After an answer: the next hand gets its full time again; whatever is left in the bank carries over. */
export function nextSpot(state: ClockState, cfg: ClockConfig): ClockState {
  return { spotLeftMs: cfg.perSpotMs, bankLeftMs: state.bankLeftMs };
}

/** Lets `dtMs` pass. The hand's own time goes first, then the bank. `expired` once both are gone. */
export function advance(state: ClockState, dtMs: number): { state: ClockState; expired: boolean } {
  const dt = Math.max(0, dtMs);
  const fromSpot = Math.min(state.spotLeftMs, dt);
  const fromBank = Math.min(state.bankLeftMs, dt - fromSpot);
  const next = { spotLeftMs: state.spotLeftMs - fromSpot, bankLeftMs: state.bankLeftMs - fromBank };
  return { state: next, expired: next.spotLeftMs === 0 && next.bankLeftMs === 0 };
}

/** Whole seconds to show: the hand's time while it lasts, then the bank. */
export function secondsShown(state: ClockState): number {
  return Math.ceil((state.spotLeftMs > 0 ? state.spotLeftMs : state.bankLeftMs) / 1000);
}

/** True once the hand's own time is gone and the bank is being spent (the ring changes to say so). */
export const inBank = (state: ClockState): boolean => state.spotLeftMs === 0 && state.bankLeftMs > 0;
