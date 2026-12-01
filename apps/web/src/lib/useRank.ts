import { useEffect, useState } from "react";
import { useAuth } from "./auth";
import { localRank, subscribe, syncDecisions } from "./decisionLog";
import type { RankSnapshot } from "./rank";

export interface RankState {
  snapshot: RankSnapshot;
  /** Signed in and the account's rank hasn't come back yet: show a placeholder, not a guess. */
  loading: boolean;
  /** False when the account's rank couldn't be reached and this is the device's own count. */
  synced: boolean;
  /** Why not: the connection ("offline"), or a sign-in the server no longer accepts ("signed-out"). */
  reason: "offline" | "signed-out" | null;
  signedIn: boolean;
  account: string | null;
}

/**
 * The rank to show, kept live. Signed out it is counted from this device; signed in it is the server's rank
 * (which also counts the account's other devices), fetched when the screen opens and refreshed every time an
 * upload finishes. Recording a decision re-renders this at once.
 */
export function useRank(): RankState {
  const auth = useAuth();
  const account = auth.status === "signed-in" ? auth.email : null;
  // The server's answer, remembered with the account it was for, so switching accounts shows a placeholder
  // (not the last account's rank) without needing to reset anything.
  const [answer, setAnswer] = useState<{ account: string; snapshot: RankSnapshot; synced: boolean; reason?: "offline" | "signed-out" } | null>(null);
  const [, bump] = useState(0);

  useEffect(() => {
    if (account !== null) void syncDecisions(account); // its result arrives through subscribe() below
  }, [account]);

  useEffect(
    () =>
      subscribe((event) => {
        if (event.kind === "record") bump((n) => n + 1);
        else if (account !== null) setAnswer({ account, snapshot: event.snapshot, synced: event.synced, reason: event.reason });
      }),
    [account],
  );

  const signedIn = account !== null;
  const server = answer && answer.account === account ? answer : null;
  return {
    snapshot: signedIn && server ? server.snapshot : localRank(account),
    loading: signedIn && server === null,
    synced: signedIn ? (server?.synced ?? false) : true,
    reason: signedIn && server && !server.synced ? (server.reason ?? "offline") : null,
    signedIn,
    account,
  };
}
