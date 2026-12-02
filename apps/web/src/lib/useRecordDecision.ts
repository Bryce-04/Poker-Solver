import { useCallback } from "react";
import { useAuth } from "./auth";
import { makeDecision, recordDecision, scheduleSync } from "./decisionLog";
/**
 * What the app may record itself: Drill-style decisions, graded in the app against the solver. Ranked decisions are written
 * by the server when it grades a set, and the practice table's preflop hands are not rated at all.
 */
export type RecordableSource = "drill";

/**
 * Returns a function that records one graded decision for the rank: on this device at once, and, when
 * signed in, uploaded a moment later. Played signed out it goes to the guest log, which the account claims
 * at its first sync. `points` is 1 (best), 0.5 (good) or 0 (miss). Never throws.
 */
export function useRecordDecision(): (source: RecordableSource, spotId: string, points: number) => void {
  const auth = useAuth();
  const account = auth.status === "signed-in" ? auth.email : null;
  return useCallback(
    (source, spotId, points) => {
      recordDecision(account, makeDecision(source, spotId, points));
      if (account !== null) scheduleSync(account);
    },
    [account],
  );
}
