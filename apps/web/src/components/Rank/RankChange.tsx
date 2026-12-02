import { useEffect, useRef, useState } from "react";
import { flushSync, localRatings } from "../../lib/decisionLog";
import { haptic } from "../../lib/haptics";
import type { RankSnapshot, Ratings } from "../../lib/rank";
import { TRACK_LABEL, changeText, currentChange, describeChange, tierProgress } from "../../lib/rankView";
import { useRank } from "../../lib/useRank";
import { RankBadge } from "./RankBadge";
import "./Rank.css";

/**
 * What a Drill session did to the rank: sets the rank from before the session against the rank after it. It
 * uploads what is waiting first (so the server's count is current), shows a placeholder for that moment, and if
 * the server can't be reached uses the device's own count. A promotion gets a short celebration and a tap of
 * haptics (if the player has turned them on); a demotion is calm and points forward.
 *
 * `after` is for a result that already carries the rank afterwards (a ranked set's does): then nothing is synced here.
 */
export function RankChange({ before, after: given }: { before: RankSnapshot | null; after?: RankSnapshot }) {
  // Which rating this is about: the one the snapshots are for (the Drill's unless they say otherwise).
  const track = given?.track ?? before?.track ?? "drill";
  const { account } = useRank();
  // Signed out, the device's own count is the answer and is worked out as it is drawn. Signed in, it is the
  // server's rank, which arrives once what is waiting has been uploaded.
  const [fromServer, setFromServer] = useState<{ account: string; ratings: Ratings } | null>(null);
  useEffect(() => {
    if (given || account === null) return; // a result that already carries the rank after needs no sync
    let cancelled = false;
    void flushSync(account).then((r) => {
      if (!cancelled) setFromServer({ account, ratings: r.ratings });
    });
    return () => {
      cancelled = true;
    };
  }, [account, given]);
  const after = given ?? (account === null ? localRatings(null)[track] : fromServer?.account === account ? fromServer.ratings[track] : null);

  // With no earlier rank to compare with, say where you stand rather than guess at movement.
  const change = after ? (before ? describeChange(before, after) : currentChange(after)) : null;
  const text = after && change ? changeText(change, after) : null;
  const celebrated = useRef(false);
  useEffect(() => {
    if (text?.celebrate && !celebrated.current) {
      celebrated.current = true;
      haptic("best");
    }
  }, [text]);

  if (!after || !change || !text) return <div className="rank-change rank-change--loading" aria-hidden="true" />;
  const tier = after.tier;
  const progress = tierProgress(after);
  return (
    <section className={`rank-change${text.celebrate ? " rank-change--celebrate" : ""}`} aria-label={`${TRACK_LABEL[track]} rating`} aria-live="polite">
      <RankBadge tier={tier} size="md" />
      <div className="rank-change__text">
        <p className="rank-change__headline">{text.headline}</p>
        <p className="rank-change__detail">{text.detail}</p>
        {progress && (change.kind === "placed" || change.kind === "promoted" || change.kind === "demoted") && (
          <p className="rank-change__detail">
            {progress.form}% · {progress.toNext !== null && progress.nextLabel ? `${progress.toNext} points to ${progress.nextLabel}` : "top tier"}
          </p>
        )}
      </div>
    </section>
  );
}
