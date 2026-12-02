import { useCallback } from "react";
import { useAuth } from "./auth";
import { makeDecision, recordDecision, scheduleSync } from "./decisionLog";
import type { RankSource } from "./rank";

/** What the app may record itself. Ranked decisions are written by the server when it grades a set. */
export type RecordableSource = Exclude<RankSource, "ranked">;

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
