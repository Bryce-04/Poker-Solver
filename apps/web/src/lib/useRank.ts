import { useEffect, useState } from "react";
import { useAuth } from "./auth";
import { localRatings, subscribe, syncDecisions } from "./decisionLog";
import type { Ratings } from "./rank";

export interface RankState {
  /** The two ratings. For a signed-out player the Ranked one is empty: ranked sets need an account. */
  ratings: Ratings;
  /** Signed in and the account's ratings haven't come back yet: show a placeholder, not a guess. */
  loading: boolean;
  /** False when the account's ratings couldn't be reached: the Drill rating is then the device's own count, and the
   * Ranked one (which lives on the server) is unknown. */
  synced: boolean;
  /** Why not: the connection ("offline"), or a sign-in the server no longer accepts ("signed-out"). */
  reason: "offline" | "signed-out" | null;
  signedIn: boolean;
  account: string | null;
}

/**
 * The ratings to show, kept live. Signed out, the Drill rating is counted from this device. Signed in, both are the
 * server's (which also count the account's other devices), fetched when the screen opens and refreshed every time an
 * upload finishes. Recording a decision re-renders this at once.
 */
export function useRank(): RankState {
  const auth = useAuth();
  const account = auth.status === "signed-in" ? auth.email : null;
  // The server's answer, remembered with the account it was for, so switching accounts shows a placeholder
  // (not the last account's ratings) without needing to reset anything.
  const [answer, setAnswer] = useState<{ account: string; ratings: Ratings; synced: boolean; reason?: "offline" | "signed-out" } | null>(null);
  const [, bump] = useState(0);

  useEffect(() => {
    if (account !== null) void syncDecisions(account); // its result arrives through subscribe() below
  }, [account]);

  useEffect(
    () =>
      subscribe((event) => {
        if (event.kind === "record") bump((n) => n + 1);
        else if (account !== null) setAnswer({ account, ratings: event.ratings, synced: event.synced, reason: event.reason });
      }),
    [account],
  );

  const signedIn = account !== null;
  const server = answer && answer.account === account ? answer : null;
  return {
    ratings: signedIn && server ? server.ratings : localRatings(account),
    loading: signedIn && server === null,
    synced: signedIn ? (server?.synced ?? false) : true,
    reason: signedIn && server && !server.synced ? (server.reason ?? "offline") : null,
    signedIn,
    account,
  };
}
