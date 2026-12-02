import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PlayingCard } from "../../components/PlayingCard/PlayingCard";
import { RankBadge } from "../../components/Rank/RankBadge";
import { RankChange } from "../../components/Rank/RankChange";
import {
  dealRankedSet,
  fetchRankedRating,
  getRankedSet,
  listRankedSets,
  submitRankedSet,
  type RankedAnswer,
  type RankedRating,
  type RankedResult,
  type RankedSet,
  type RankedSetSummary,
  type RankedSubmit,
} from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useOpenAccountSheet } from "../../lib/mobileShell";
import { cardsFor } from "../../lib/openRanges";
import { actionLabel, describeNode, nodeFor, type Action } from "../../lib/practiceTable";
import {
  advance,
  configFor,
  inBank,
  nextSpot,
  resumeClock,
  secondsShown,
  startClock,
  type ClockConfig,
  type ClockState,
} from "../../lib/rankedClock";
import { clearHeld, readHeld, readRelaxed, saveHeld, writeRelaxed } from "../../lib/rankedHeld";
import { placingLeft, tierProgress } from "../../lib/rankView";
import type { RankSnapshot } from "../../lib/rank";
import { RankedReview } from "./RankedReview";
import { Felt } from "./tableParts";
import "../TrainPage.css";
import "./PracticeTable.css";
import "./RankedTable.css";

type Screen =
  | { name: "start"; notice?: string }
  | { name: "dealing"; slow: boolean }
  | { name: "dealFailed"; message: string }
  | { name: "playing"; set: RankedSet; answers: RankedAnswer[]; cfg: ClockConfig }
  | { name: "submitting"; set: RankedSet; answers: RankedAnswer[] }
  | { name: "result"; set: RankedSet; submit: RankedSubmit };

const NETWORK_MESSAGE =
  "Couldn't reach the server. It may be waking up, which can take up to half a minute. Try again in a moment.";

/**
 * The ranked 6-max table (docs/ranked-6max.md): a set of 15 hands dealt and graded by the server, with a shot clock and
 * no answers until the end, then a review. It needs an account and a connection. The app never grades anything here and
 * never records a decision itself: it sends its answers, and the server records the result.
 */
export function RankedTable({ onExit }: { onExit: () => void }) {
  const auth = useAuth();
  const account = auth.status === "signed-in" ? (auth.email ?? "account") : null;
  const [screen, setScreen] = useState<Screen>({ name: "start" });
  const [relaxed, setRelaxed] = useState(readRelaxed);

  function setRelaxedSetting(on: boolean) {
    setRelaxed(on);
    writeRelaxed(on);
  }

  const begin = useCallback(async () => {
    if (account === null) return;
    setScreen({ name: "dealing", slow: false });
    // Render's free tier sleeps; say so if the server takes a while to answer instead of looking frozen.
    const slowTimer = window.setTimeout(() => setScreen((s) => (s.name === "dealing" ? { name: "dealing", slow: true } : s)), 4000);
    let res: RankedResult<RankedSet> = await dealRankedSet();
    // A set is already open (the app was closed mid-set): pick it up where it was left.
    if (res.kind === "error" && res.status === 409 && res.activeSetId) res = await getRankedSet(res.activeSetId);
    window.clearTimeout(slowTimer);

    if (res.kind === "signed-out") return setScreen({ name: "start", notice: "Your sign-in has expired. Sign in again to play ranked." });
    if (res.kind === "network-error") return setScreen({ name: "dealFailed", message: NETWORK_MESSAGE });
    if (res.kind === "error") return setScreen({ name: "dealFailed", message: res.message });

    const set = res.value;
    const held = readHeld(account, set.id);
    const cfg = configFor(set.clock, readRelaxed());
    setScreen(
      held.length >= set.spots.length
        ? { name: "submitting", set, answers: held }
        : { name: "playing", set, answers: held, cfg },
    );
  }, [account]);

  if (auth.status === "loading") {
    return (
      <div className="train practice rk">
        <p className="train__text" role="status">
          Loading…
        </p>
      </div>
    );
  }

  switch (screen.name) {
    case "start":
      return <Start account={account} notice={screen.notice} relaxed={relaxed} onRelaxed={setRelaxedSetting} onBegin={begin} onExit={onExit} />;
    case "dealing":
      return (
        <div className="train practice rk">
          <p className="train__text" role="status">
            {screen.slow ? "Waking the server… this can take up to half a minute the first time." : "Dealing your set…"}
          </p>
        </div>
      );
    case "dealFailed":
      return (
        <div className="train practice rk">
          <div className="train__bar">
            <button type="button" className="train__back" onClick={onExit}>
              ← Back
            </button>
          </div>
          <p className="train__text" role="alert">
            {screen.message}
          </p>
          <div className="train__actions">
            <button type="button" className="train__primary" onClick={() => void begin()}>
              Try again
            </button>
            <button type="button" className="train__chip" onClick={() => setScreen({ name: "start" })}>
              Back to Ranked
            </button>
          </div>
        </div>
      );
    case "playing":
      return (
        <Playing
          key={screen.set.id}
          set={screen.set}
          initial={screen.answers}
          cfg={screen.cfg}
          account={account as string}
          onFinish={(answers) => setScreen({ name: "submitting", set: screen.set, answers })}
          onLeave={() => setScreen({ name: "start" })}
        />
      );
    case "submitting":
      return (
        <Submitting
          key={screen.set.id}
          set={screen.set}
          answers={screen.answers}
          account={account as string}
          onResult={(submit) => setScreen({ name: "result", set: screen.set, submit })}
          onLeave={() => setScreen({ name: "start" })}
        />
      );
    case "result":
      return <Result set={screen.set} submit={screen.submit} onAgain={() => void begin()} onExit={onExit} />;
  }
}

// --- the start screen --------------------------------------------------------------------------------

function Start({
  account,
  notice,
  relaxed,
  onRelaxed,
  onBegin,
  onExit,
}: {
  account: string | null;
  notice?: string;
  relaxed: boolean;
  onRelaxed: (on: boolean) => void;
  onBegin: () => void;
  onExit: () => void;
}) {
  const openAccount = useOpenAccountSheet();
  const [rating, setRating] = useState<RankedResult<RankedRating> | null>(null);
  const [history, setHistory] = useState<RankedSetSummary[]>([]);

  useEffect(() => {
    if (account === null) return;
    let cancelled = false;
    void fetchRankedRating().then((r) => !cancelled && setRating(r));
    void listRankedSets().then((r) => !cancelled && r.kind === "ok" && setHistory(r.value.filter((s) => s.status === "submitted").slice(0, 5)));
    return () => {
      cancelled = true;
    };
  }, [account]);

  const back = (
    <div className="train__bar">
      <button type="button" className="train__back" onClick={onExit}>
        ← Back
      </button>
    </div>
  );

  if (account === null) {
    return (
      <div className="train practice rk">
        {back}
        <h1 className="train__heading">Ranked</h1>
        <p className="train__text">
          Ranked sets are dealt and graded by the server and count toward a rating, so they need an account.
        </p>
        {notice && <p className="train__text" role="status">{notice}</p>}
        <div className="train__actions">
          {openAccount ? (
            <button type="button" className="train__primary" onClick={openAccount}>
              Sign in
            </button>
          ) : (
            <p className="train__hint">Sign in from the sidebar to play ranked.</p>
          )}
        </div>
        <p className="train__hint">Practice and the Drill work without an account.</p>
      </div>
    );
  }

  const ready = rating?.kind === "ok" ? rating.value : null;
  const capped = ready !== null && ready.setsToday >= ready.maxSetsPerDay;
  return (
    <div className="train practice rk">
      {back}
      <h1 className="train__heading">Ranked</h1>
      <p className="train__text">A set of 15 hands. You won't see an answer until the end, and the clock is running.</p>

      <section className="rk-rating" aria-label="Your Ranked rating" aria-busy={rating === null}>
        {rating === null ? (
          <div className="rk-rating__skeleton" aria-hidden="true" />
        ) : rating.kind === "ok" ? (
          <RatingLine rating={rating.value} />
        ) : (
          <p className="train__hint">Couldn't load your rating. You can still play.</p>
        )}
      </section>

      {notice && <p className="train__text" role="status">{notice}</p>}
      <div className="train__actions">
        <button type="button" className="train__primary" onClick={onBegin} disabled={capped} autoFocus>
          Start a set
        </button>
      </div>
      {capped && <p className="train__hint">That's the limit of ranked sets for today. Practice any time, and come back tomorrow.</p>}
      {ready && !capped && <p className="train__hint">{ready.setsToday} of {ready.maxSetsPerDay} sets today.</p>}

      <ul className="rk-rules">
        <li>
          <strong>15 hands,</strong> about five minutes.
        </li>
        <li>
          <strong>15 seconds</strong> a hand, plus a bank of 30 seconds to spend across the set. Running out is a miss.
        </li>
        <li>
          <strong>No answers until the end,</strong> then a full review with the coach.
        </li>
        <li>
          <strong>Counts fully</strong> toward your rank. Your answers are graded by the server.
        </li>
      </ul>

      <label className="rk-relaxed">
        <input type="checkbox" checked={relaxed} onChange={(e) => onRelaxed(e.target.checked)} />
        <span>Relaxed clock (double the time)</span>
      </label>

      <p className="train__hint">
        Scores are graded by the server, but the charts are in the app, so this isn't proctored. It also rates preflop only,
        against the app's approximate charts.
      </p>

      {history.length > 0 && (
        <section aria-label="Recent sets">
          <h2 className="train__heading">Recent sets</h2>
          <ul className="rk-history">
            {history.map((s) => (
              <li key={s.id}>
                <span>{new Date(s.dealtAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
                <strong>
                  {s.correct} of {s.total}
                </strong>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function RatingLine({ rating }: { rating: RankedRating }) {
  const p = tierProgress(rating.ranked);
  return (
    <div className="rk-rating__row">
      <RankBadge tier={rating.ranked.tier} size="lg" />
      <div>
        <p className="rk-rating__title">{p ? `${p.label} · ${p.form}%` : "Unranked"}</p>
        <p className="train__hint">
          {p
            ? p.toNext !== null && p.nextLabel
              ? `Ranked rating. ${p.toNext} points to ${p.nextLabel}.`
              : "Ranked rating. You're at the top."
            : `Ranked rating: ${placingLeft(rating.ranked)} more ranked ${placingLeft(rating.ranked) === 1 ? "hand" : "hands"} to place.`}
        </p>
      </div>
    </div>
  );
}

// --- playing a set -----------------------------------------------------------------------------------

function Playing({
  set,
  initial,
  cfg,
  account,
  onFinish,
  onLeave,
}: {
  set: RankedSet;
  initial: RankedAnswer[];
  cfg: ClockConfig;
  account: string;
  onFinish: (answers: RankedAnswer[]) => void;
  onLeave: () => void;
}) {
  const [answers, setAnswers] = useState<RankedAnswer[]>(initial);
  const [clock, setClock] = useState<ClockState>(() => (initial.length ? resumeClock(cfg, initial.map((a) => a.ms)) : startClock(cfg)));
  const clockRef = useRef(clock);
  const shownAt = useRef(0);
  const last = useRef(0);
  const locked = useRef(false);
  const index = answers.length;
  const spot = set.spots[index];
  const node = useMemo(() => nodeFor(spot), [spot]);
  const cards = cardsFor(spot.hand);

  const answer = useCallback(
    (action: string | null) => {
      if (locked.current) return; // a double tap can't answer twice
      locked.current = true;
      const now = Date.now();
      const next = [...answers, { spot: index, action, ms: Math.max(0, now - shownAt.current) }];
      saveHeld(account, set.id, next);
      if (next.length >= set.spots.length) {
        onFinish(next);
        return;
      }
      clockRef.current = nextSpot(clockRef.current, cfg);
      setClock(clockRef.current);
      setAnswers(next);
      shownAt.current = now;
      last.current = now;
      locked.current = false;
    },
    [answers, index, account, set, cfg, onFinish],
  );
  const answerRef = useRef(answer);
  useEffect(() => {
    answerRef.current = answer; // the timer below always calls the latest one
  });

  useEffect(() => {
    // The first hand is shown now.
    shownAt.current = last.current = Date.now();
    const id = window.setInterval(() => {
      const now = Date.now();
      const dt = now - last.current;
      last.current = now;
      const r = advance(clockRef.current, dt);
      clockRef.current = r.state;
      setClock(r.state);
      if (r.expired) answerRef.current(null); // out of time: a miss
    }, 100);
    return () => window.clearInterval(id);
  }, []);

  const bank = inBank(clock);
  const fraction = bank ? clock.bankLeftMs / cfg.bankMs : clock.spotLeftMs / cfg.perSpotMs;
  return (
    <div className="train practice rk rk-play">
      <div className="train__bar">
        <button type="button" className="train__back" onClick={onLeave} aria-label="Leave this set (you can pick it up again for 30 minutes)">
          ← Leave
        </button>
        <span className="train__progress">
          Hand {index + 1} of {set.spots.length}
        </span>
      </div>

      <div className="rk-clock" data-bank={bank || undefined} role="timer" aria-label="Time left for this hand">
        <div className="rk-clock__bar" aria-hidden="true">
          <span style={{ width: `${Math.max(0, Math.min(1, fraction)) * 100}%` }} />
        </div>
        <span className="rk-clock__secs">{secondsShown(clock)}s</span>
        <span className="rk-clock__bank">{bank ? "Using your bank" : `Bank ${Math.ceil(clock.bankLeftMs / 1000)}s`}</span>
      </div>

      <Felt hero={node.seat} table={node.table} />

      <section className="practice__spot" aria-label="Your decision">
        <p className="train__text practice__prompt">{describeNode(node)}</p>
        <div className="train__hand" aria-label="Your hand">
          <PlayingCard card={cards[0]} size="lg" />
          <PlayingCard card={cards[1]} size="lg" />
        </div>
        <ul className="train__choices">
          {node.options.map((action) => (
            <li key={action}>
              <button type="button" className="train__choice" onClick={() => answer(action)}>
                {actionLabel(node, action as Action)}
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

// --- sending the answers -----------------------------------------------------------------------------

function Submitting({
  set,
  answers,
  account,
  onResult,
  onLeave,
}: {
  set: RankedSet;
  answers: RankedAnswer[];
  account: string;
  onResult: (submit: RankedSubmit) => void;
  onLeave: () => void;
}) {
  const [state, setState] = useState<{ status: "sending" } | { status: "retry" | "over"; message: string }>({ status: "sending" });
  const started = useRef(false);

  const attempt = useCallback(async () => {
    setState({ status: "sending" });
    const res = await submitRankedSet(set.id, answers);
    if (res.kind === "ok") {
      clearHeld(account);
      onResult(res.value);
    } else if (res.kind === "network-error") {
      setState({ status: "retry", message: "Couldn't reach the server. Your answers are saved on this device." });
    } else if (res.kind === "signed-out") {
      setState({ status: "retry", message: "Your sign-in expired. Sign in again, then try again; your answers are saved on this device." });
    } else if (res.status >= 500) {
      setState({ status: "retry", message: "The server had a problem. Your answers are saved on this device." });
    } else {
      // 409 (already graded), 410 (expired), 422 (refused): trying again won't change it.
      clearHeld(account);
      setState({ status: "over", message: res.message });
    }
  }, [set.id, answers, account, onResult]);

  useEffect(() => {
    if (started.current) return; // once, even if React replays the effect in development
    started.current = true;
    void attempt();
  }, [attempt]);

  return (
    <div className="train practice rk">
      {state.status === "sending" ? (
        <p className="train__text" role="status">
          Grading your set…
        </p>
      ) : (
        <>
          <p className="train__text" role="alert">
            {state.message}
          </p>
          <div className="train__actions">
            {state.status === "retry" ? (
              <button type="button" className="train__primary" onClick={() => void attempt()} autoFocus>
                Try again
              </button>
            ) : null}
            <button type="button" className={state.status === "retry" ? "train__chip" : "train__primary"} onClick={onLeave}>
              Back to Ranked
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** The Ranked rating in one line: your tier and form, or how far through placing you are. */
function ratedLine(rating: RankSnapshot): string {
  const p = tierProgress(rating);
  return p ? `${p.label} · ${p.form}%` : `${rating.placement.done} of ${rating.placement.needed} ranked hands to place`;
}

// --- the result and the review -----------------------------------------------------------------------

function Result({ set, submit, onAgain, onExit }: { set: RankedSet; submit: RankedSubmit; onAgain: () => void; onExit: () => void }) {
  return (
    <div className="train practice rk">
      <div className="train__bar">
        <button type="button" className="train__back" onClick={onExit}>
          ← Back to Train
        </button>
      </div>

      <div className="rk-score" role="status">
        <span className="rk-score__big">{submit.correct}</span>
        <span className="rk-score__of">of {submit.total}</span>
      </div>
      <p className="train__text rk-score__sub">
        {submit.correct === submit.total
          ? "A perfect set."
          : `${submit.total - submit.correct} ${submit.total - submit.correct === 1 ? "hand" : "hands"} to review below.`}
      </p>

      <RankChange before={submit.rankBefore} after={submit.rankAfter} />
      <p className="train__hint rk-rated" aria-label="Ranked rating">
        <strong>Ranked rating:</strong> {ratedLine(submit.rankedAfter)}
      </p>

      <div className="train__actions">
        <button type="button" className="train__primary" onClick={onAgain}>
          Play another set
        </button>
      </div>

      <RankedReview set={set} results={submit.results} />
    </div>
  );
}
