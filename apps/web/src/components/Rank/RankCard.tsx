import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useOpenAccountSheet } from "../../lib/mobileShell";
import type { RankSnapshot, Track } from "../../lib/rank";
import { TRACK_LABEL, placingLeft, tierProgress } from "../../lib/rankView";
import { useRank } from "../../lib/useRank";
import { RankBadge } from "./RankBadge";
import "./Rank.css";

/** A thin trend line of recent form (needs at least two points). Decorative: the numbers are in the text. */
function RankTrend({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = Math.max(hi - lo, 4); // never stretch a flat line into a roller coaster
  const points = values
    .map((v, i) => `${((i / (values.length - 1)) * 100).toFixed(1)},${(26 - ((v - lo) / span) * 22).toFixed(1)}`)
    .join(" ");
  return (
    <svg className="rank-trend" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function Bar({ fraction, label }: { fraction: number; label: string }) {
  const pct = Math.round(fraction * 100);
  return (
    <div className="rank-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

/** True once `active` has been true for `ms` (and false again when it stops). For saying "still loading" after a while. */
function useAfter(ms: number, active: boolean): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => setLate(true), ms);
    return () => {
      window.clearTimeout(timer);
      setLate(false);
    };
  }, [ms, active]);
  return late;
}

/** How long the card waits before admitting it is taking a while. */
export const SLOW_LOADING_MS = 8_000;

/** What each rating measures, in a few words. */
const WHAT: Record<Track, string> = {
  ranked: "6-max, preflop · graded by the server",
  drill: "Flop and beyond · against the solver",
};
/** What a decision is called in each rating, for the placement count. */
const UNIT: Record<Track, string> = { ranked: "ranked", drill: "graded" };

/** The smallest summary: a badge and one line, for the Drill's start screen (the Drill rating). */
export function RankChip() {
  const { ratings, loading } = useRank();
  if (loading) return <div className="rank-chip rank-chip--loading" aria-hidden="true" />;
  const snapshot = ratings.drill;
  const p = tierProgress(snapshot);
  return (
    <p className="rank-chip" aria-live="polite">
      <RankBadge tier={snapshot.tier} size="sm" />
      <span>
        {p ? (
          <>
            <strong>{p.label}</strong> · {p.form}%
          </>
        ) : (
          <>
            <strong>Unranked</strong> · {snapshot.placement.done} of {snapshot.placement.needed} to place
          </>
        )}
      </span>
    </p>
  );
}

function Placing({ snapshot }: { snapshot: RankSnapshot }) {
  const left = placingLeft(snapshot);
  const unit = UNIT[snapshot.track];
  return (
    <>
      <div className="rank-card__row">
        <RankBadge tier={null} size="lg" />
        <div className="rank-card__main">
          <p className="rank-card__title">Find your level</p>
          <p className="rank-card__text">
            {snapshot.counted === 0
              ? `Play ${snapshot.placement.needed} ${unit} hands and you get a rating.`
              : `${left} more ${unit} ${left === 1 ? "hand" : "hands"} and you get a rating.`}
          </p>
        </div>
      </div>
      <Bar fraction={snapshot.placement.done / snapshot.placement.needed} label={`${TRACK_LABEL[snapshot.track]} placement progress`} />
      <p className="rank-card__fine">
        {snapshot.placement.done} of {snapshot.placement.needed} {unit} hands
      </p>
    </>
  );
}

function Rated({ snapshot }: { snapshot: RankSnapshot }) {
  const p = tierProgress(snapshot);
  if (!p) return null;
  return (
    <>
      <div className="rank-card__row">
        <RankBadge tier={p.tier} size="lg" />
        <div className="rank-card__main">
          <p className="rank-card__title">{p.label}</p>
          <p className="rank-card__text">{p.form}% recent accuracy</p>
        </div>
        <RankTrend values={snapshot.recentForm} />
      </div>
      <Bar fraction={p.fraction} label={p.nextLabel ? `Progress to ${p.nextLabel}` : "Top tier"} />
      <p className="rank-card__fine">
        {p.toNext !== null && p.nextLabel ? `${p.toNext} points to ${p.nextLabel}` : "You're at the top tier"}
      </p>
    </>
  );
}

/** One rating: its name and what it measures, where you stand (or why that isn't known), and its own button. */
function RatingRow({
  snapshot,
  unavailable,
  action,
}: {
  snapshot: RankSnapshot;
  /** Said instead of the numbers when they can't be known right now (signed out, or offline). */
  unavailable?: string;
  action: ReactNode;
}) {
  const track = snapshot.track;
  return (
    <div className="rank-rating" data-track={track} role="group" aria-label={`${TRACK_LABEL[track]} rating`}>
      <div className="rank-rating__head">
        <h3 className="rank-rating__name">{TRACK_LABEL[track]}</h3>
        <p className="rank-rating__what">{WHAT[track]}</p>
      </div>
      {unavailable ? (
        <p className="rank-card__text">{unavailable}</p>
      ) : snapshot.tier === null ? (
        <Placing snapshot={snapshot} />
      ) : (
        <Rated snapshot={snapshot} />
      )}
      <div className="rank-card__buttons">{action}</div>
    </div>
  );
}

/**
 * The Train hub's rating card (docs/rank-mvp.md 5): your two ratings, Ranked (the server-graded 6-max sets) first and
 * the Drill's second, each with how far to its next tier and its own button. Reserves its height while the account's
 * ratings load, so the page doesn't jump.
 */
export function RankCard() {
  const { ratings, loading, synced, signedIn, reason } = useRank();
  const slow = useAfter(SLOW_LOADING_MS, loading);
  // The account sheet exists only in the phone shell, opened from the top bar's button; desktop signs in from
  // the sidebar.
  const signInPlace = useOpenAccountSheet() ? "with the account button at the top" : "from the sidebar";
  // Ranked ratings live on the server, so they are only known when signed in and reachable.
  const rankedUnavailable = !signedIn
    ? "Ranked sets are graded by the server, so they need an account."
    : !synced
      ? "Your Ranked rating needs a connection to the server."
      : undefined;
  return (
    <section className="rank-card" aria-label="Your ratings" aria-busy={loading}>
      {loading ? (
        <>
          <div className="rank-card__skeleton" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          {/* Said, not just shown: a placeholder alone looks frozen. After a while it says why it might be slow. */}
          <p className="rank-card__text rank-card__loading" role="status">
            {slow ? "Still loading. The server may be waking up, which can take up to a minute." : "Loading your ratings…"}
          </p>
        </>
      ) : (
        <div aria-live="polite">
          <RatingRow
            snapshot={ratings.ranked}
            unavailable={rankedUnavailable}
            action={
              <Link to="/train?ranked=1" className="rank-card__play rank-card__play--primary">
                Play ranked
              </Link>
            }
          />
          <RatingRow
            snapshot={ratings.drill}
            action={
              <Link to="/drill" className="rank-card__play">
                Play the Drill
              </Link>
            }
          />
        </div>
      )}
      {!loading && (
        <div className="rank-card__actions">
          {/* Points at the one sign-in the page already has (the phone top bar's account button, or the
              desktop sidebar) rather than offering a second Sign in button of its own. */}
          {!signedIn && (
            <p className="rank-card__note">
              Your Drill rating is saved on this device. Sign in {signInPlace} to keep it everywhere and to play ranked.
            </p>
          )}
          {signedIn && !synced && reason === "signed-out" && (
            <p className="rank-card__note">
              Your sign-in has expired, so the Drill rating is from the hands saved on this device. Sign in again {signInPlace}.
            </p>
          )}
          {signedIn && !synced && reason !== "signed-out" && (
            <p className="rank-card__note">Offline: showing the Drill hands saved on this device.</p>
          )}
        </div>
      )}
      <p className="rank-card__basis">
        Ranked is graded by the server against the charts; the Drill is your answers against the solver. Practice isn't rated.
      </p>
    </section>
  );
}
