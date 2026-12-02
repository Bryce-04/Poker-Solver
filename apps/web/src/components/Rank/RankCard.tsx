import { Link } from "react-router-dom";
import { useOpenAccountSheet } from "../../lib/mobileShell";
import type { RankSnapshot } from "../../lib/rank";
import { placingLeft, tierProgress } from "../../lib/rankView";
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

/** The smallest summary: a badge and one line. For the Drill's start screen. */
export function RankChip() {
  const { snapshot, loading } = useRank();
  if (loading) return <div className="rank-chip rank-chip--loading" aria-hidden="true" />;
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
  return (
    <>
      <div className="rank-card__row">
        <RankBadge tier={null} size="lg" />
        <div className="rank-card__main">
          <p className="rank-card__title">Find your level</p>
          <p className="rank-card__text">
            {snapshot.counted === 0
              ? `Play ${snapshot.placement.needed} graded hands and you get a rank.`
              : `${left} more graded ${left === 1 ? "hand" : "hands"} and you get a rank.`}
          </p>
        </div>
      </div>
      <Bar fraction={snapshot.placement.done / snapshot.placement.needed} label="Placement progress" />
      <p className="rank-card__fine">
        {snapshot.placement.done} of {snapshot.placement.needed} graded hands
      </p>
    </>
  );
}

function Ranked({ snapshot }: { snapshot: RankSnapshot }) {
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

/**
 * The Train hub's rank card (docs/rank-mvp.md 5): where you stand, how far to the next tier, and a button into
 * the Drill. Reserves its height while the account's rank loads, so the page doesn't jump.
 */
export function RankCard() {
  const { snapshot, loading, synced, signedIn, reason } = useRank();
  // The account sheet exists only in the phone shell, opened from the top bar's button; desktop signs in from
  // the sidebar.
  const signInPlace = useOpenAccountSheet() ? "with the account button at the top" : "from the sidebar";
  return (
    <section className="rank-card" aria-label="Your rank" aria-busy={loading}>
      {loading ? (
        <div className="rank-card__skeleton" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
      ) : (
        <div aria-live="polite">{snapshot.tier === null ? <Placing snapshot={snapshot} /> : <Ranked snapshot={snapshot} />}</div>
      )}
      {!loading && (
        <div className="rank-card__actions">
          <div className="rank-card__buttons">
            {/* Ranked first: it is the test that moves your rank, and it used to be buried in the Practice list. */}
            <Link to="/train?ranked=1" className="rank-card__play rank-card__play--primary">
              Play ranked
            </Link>
            <Link to="/drill" className="rank-card__play">
              Play the Drill
            </Link>
          </div>
          {/* Points at the one sign-in the page already has (the phone top bar's account button, or the
              desktop sidebar) rather than offering a second Sign in button of its own. */}
          {!signedIn && (
            <p className="rank-card__note">
              Saved on this device. Sign in {signInPlace} to keep your rank everywhere.
            </p>
          )}
          {signedIn && !synced && reason === "signed-out" && (
            <p className="rank-card__note">
              Your sign-in has expired, so this is the hands saved on this device. Sign in again {signInPlace} to
              keep your rank.
            </p>
          )}
          {signedIn && !synced && reason !== "signed-out" && (
            <p className="rank-card__note">Offline: showing the hands saved on this device.</p>
          )}
        </div>
      )}
      <p className="rank-card__basis">
        Rated by how closely your answers match the solver. Practice-table hands count half, since they follow the charts.
      </p>
    </section>
  );
}
