import { useEffect, useRef, useState } from "react";
import { PlayingCard } from "../../components/PlayingCard/PlayingCard";
import type { Grade } from "../../lib/drill";
import {
  MATCHUP_IDS,
  dealFlop,
  followUp,
  hasNextLibrary,
  loadLibrary,
  loadNextLibrary,
  randomFlop,
  type FlopDeal,
  type FlopLibrary,
} from "../../lib/flopLibrary";
import {
  SEATS,
  actionLabel,
  applyAction,
  dealHand,
  describeNode,
  mulberry32,
  type Action,
  type HeroNode,
  type Outcome,
  type PracticeFilter,
  type Seat,
  type TableState,
} from "../../lib/practiceTable";
import { useRecordDecision } from "../../lib/useRecordDecision";
import { CoachPanel } from "./CoachPanel";
import { FlopStep } from "./FlopStep";
import "../TrainPage.css";
import "./PracticeTable.css";

const FILTERS: Array<{ id: PracticeFilter; label: string }> = [
  { id: "all", label: "Mixed" },
  { id: "open", label: "Opening" },
  { id: "defend", label: "Defending" },
  { id: "flop", label: "Flops" },
];

/** Where each seat sits, with you at the bottom and the action going clockwise. */
const SLOTS = [
  { left: 50, top: 90 },
  { left: 11, top: 70 },
  { left: 11, top: 26 },
  { left: 50, top: 8 },
  { left: 89, top: 26 },
  { left: 89, top: 70 },
];

type Offer = { status: "loading" } | { status: "ready"; deal: FlopDeal } | { status: "none" } | { status: "error" };

const fmt = (n: number) => (Number.isInteger(n) ? `${n}` : n.toFixed(1));

/**
 * The 6-max practice table (docs/decisions.md): a hand is dealt, the bots in
 * front of you act from the reference charts, you choose, the bots answer from
 * the same charts, and each decision of yours is graded against them. It stops
 * where the charts run out (see lib/practiceTable.ts), so this practices the
 * preflop lessons; it is not a solver and it says so.
 */
export function PracticeTable({
  filter,
  onFilter,
  onExit,
  seed,
}: {
  filter: PracticeFilter;
  onFilter: (f: PracticeFilter) => void;
  onExit: () => void;
  /** Fixes the deal, for tests; otherwise every visit deals differently. */
  seed?: number;
}) {
  const [rng] = useState(() => mulberry32(seed ?? Date.now() % 2147483647));
  const [state, setState] = useState(() => dealHand(rng, filter));
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [picked, setPicked] = useState<Action | null>(null);
  const [score, setScore] = useState({ right: 0, total: 0 });
  // The flop after a preflop call (or, in "Flops" mode, instead of the preflop): loaded from the flop library on demand.
  const [flop, setFlop] = useState<{ status: "loading" } | { status: "ready"; deal: FlopDeal } | null>(
    filter === "flop" ? { status: "loading" } : null,
  );
  const latest = useRef(0);
  const record = useRecordDecision();

  const { deal, node } = state;

  function choose(action: Action) {
    if (outcome) return;
    const result = applyAction(deal, node, action);
    // The rank counts it too, at half weight (graded against the charts, not the solver). The table has no
    // middle grade: right is a best (1 point), wrong a miss (0).
    record("table", `${node.kind}:${node.seat}:${node.opponent ?? "-"}:${node.hand}`, result.correct ? 1 : 0);
    setPicked(action);
    setOutcome(result);
    setScore((s) => ({ right: s.right + (result.correct ? 1 : 0), total: s.total + 1 }));
  }

  function newHand(next: PracticeFilter = filter) {
    latest.current++;
    setOutcome(null);
    setPicked(null);
    if (next === "flop") {
      void startRandomFlop();
      return;
    }
    setFlop(null);
    setState(dealHand(rng, next));
  }

  /** Shows a flop when the library has one for these hands, otherwise falls back to a fresh preflop hand. */
  function showFlop(deal: FlopDeal | null, token: number, fallback: PracticeFilter) {
    if (token !== latest.current) return; // the learner moved on while it loaded
    if (deal) setFlop({ status: "ready", deal });
    else {
      setFlop(null);
      setState(dealHand(rng, fallback === "flop" ? "all" : fallback));
    }
  }

  // After a preflop answer that goes to a flop, the flop is looked up straight away, so "Continue" is only offered when there
  // is one. A hand the solver's range does not hold (you called with 74o) has no solved flop; saying so beats dealing a new
  // hand when the button is tapped.
  const [offer, setOffer] = useState<Offer | null>(null);
  useEffect(() => {
    const setup = outcome?.flop;
    if (!setup) {
      setOffer(null);
      return;
    }
    let live = true;
    setOffer({ status: "loading" });
    loadLibrary(setup.matchup)
      .then((lib) => dealFlop(lib, setup, rng))
      .then((deal) => {
        if (live) setOffer(deal ? { status: "ready", deal } : { status: "none" });
      })
      .catch(() => {
        if (live) setOffer({ status: "error" });
      });
    return () => {
      live = false;
    };
  }, [outcome, rng]);

  // The library for the street after the one on screen is fetched as soon as it shows, so that when you answer, the next
  // street is already known to exist (and "Continue" is only offered when it does).
  const nextLibrary = useRef<FlopLibrary | null>(null);
  const shownMatchup = flop?.status === "ready" ? flop.deal.setup.matchup : null;
  const shownLength = flop?.status === "ready" ? flop.deal.spot.board.length : 0;
  useEffect(() => {
    nextLibrary.current = null;
    if (shownMatchup && hasNextLibrary(shownMatchup, shownLength)) {
      let live = true;
      loadNextLibrary(shownMatchup, shownLength)
        .then((lib) => {
          if (live) nextLibrary.current = lib;
        })
        .catch(() => {});
      return () => {
        live = false;
      };
    }
  }, [shownMatchup, shownLength]);

  function startRandomFlop() {
    const token = ++latest.current;
    setFlop({ status: "loading" });
    return loadLibrary(MATCHUP_IDS[Math.floor(rng() * MATCHUP_IDS.length)])
      .then((lib) => randomFlop(lib, rng))
      .catch(() => null)
      .then((deal) => showFlop(deal, token, "all"));
  }

  useEffect(() => {
    if (filter === "flop") void startRandomFlop();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the screen opens in the Flops mode
  }, []);

  function flopGraded(grade: Grade, spotId: string) {
    // Real solver output, graded by the Drill's rule, so it counts as a Drill decision (full weight, best / good / miss).
    record("drill", `flop:${spotId}`, grade.points);
    setScore((s) => ({ right: s.right + (grade.verdict === "best" ? 1 : 0), total: s.total + 1 }));
  }

  function keepGoing() {
    if (!outcome?.next) return;
    setState({ deal, node: outcome.next });
    setOutcome(null);
    setPicked(null);
  }

  function changeFilter(next: PracticeFilter) {
    onFilter(next);
    newHand(next);
  }

  const shown = outcome ? outcome.table : node.table;
  const hand = deal.hands[node.seat];

  return (
    <div className="train practice">
      <div className="train__bar">
        <button type="button" className="train__back" onClick={onExit}>
          ← Back
        </button>
        <span className="train__progress" aria-label="Session score">
          {score.right} of {score.total} right
        </span>
      </div>

      <div className="practice__filters" role="group" aria-label="What to practice">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            className="train__chip"
            aria-pressed={filter === f.id}
            onClick={() => changeFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {flop ? (
        flop.status === "loading" ? (
          <p className="train__text" role="status">
            Dealing…
          </p>
        ) : (
          <FlopStep
            key={flop.deal.spot.id}
            deal={flop.deal}
            onGraded={flopGraded}
            followUp={(action) => followUp(flop.deal, action, rng, nextLibrary.current)}
            onContinue={(turn) => {
              latest.current++;
              setFlop({ status: "ready", deal: turn });
            }}
            onNext={() => newHand()}
          />
        )
      ) : (
        <>
      <Felt hero={node.seat} table={shown} />

      <section className="practice__spot" aria-label="Your decision">
        <p className="train__text practice__prompt">{describeNode(node)}</p>
        <div className="train__hand" aria-label="Your hand">
          <PlayingCard card={hand[0]} size="lg" />
          <PlayingCard card={hand[1]} size="lg" />
        </div>

        {!outcome ? (
          <ul className="train__choices">
            {node.options.map((action) => (
              <li key={action}>
                <button type="button" className="train__choice" onClick={() => choose(action)}>
                  {actionLabel(node, action)}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <Feedback
            node={node}
            cards={hand}
            outcome={outcome}
            picked={picked as Action}
            onNext={() => newHand()}
            onContinue={keepGoing}
            offer={offer}
            onFlop={(deal) => {
              latest.current++;
              setFlop({ status: "ready", deal });
            }}
          />
        )}
      </section>
        </>
      )}
    </div>
  );
}

function Felt({ hero, table }: { hero: Seat; table: TableState }) {
  const pot = SEATS.reduce((sum, seat) => sum + table.bets[seat], 0);
  return (
    <div className="pt-felt" role="group" aria-label="The table">
      <div className="pt-felt__pot" aria-label="Pot">
        <span className="pt-felt__pot-label">Pot</span>
        <span className="pt-felt__pot-amount">{fmt(pot)}bb</span>
      </div>
      {SEATS.map((seat) => {
        const offset = (SEATS.indexOf(seat) - SEATS.indexOf(hero) + SEATS.length) % SEATS.length;
        const slot = SLOTS[offset];
        const isHero = seat === hero;
        return (
          <div
            key={seat}
            className="pt-seat"
            data-hero={isHero || undefined}
            data-folded={table.folded[seat] || undefined}
            style={{ left: `${slot.left}%`, top: `${slot.top}%` }}
            aria-label={`${seat}${isHero ? ", you" : ""}${table.folded[seat] ? ", folded" : ""}`}
          >
            <span className="pt-seat__name">
              {seat}
              {seat === "BTN" && (
                <span className="pt-seat__dealer" title="Dealer button" aria-hidden="true">
                  D
                </span>
              )}
            </span>
            <span className="pt-seat__stack">{isHero ? "You" : table.folded[seat] ? "Fold" : "100bb"}</span>
            {table.bets[seat] > 0 && !table.folded[seat] && <span className="pt-seat__bet">{fmt(table.bets[seat])}bb</span>}
          </div>
        );
      })}
    </div>
  );
}

function Feedback({
  node,
  cards,
  outcome,
  picked,
  onNext,
  onContinue,
  offer,
  onFlop,
}: {
  node: HeroNode;
  cards: [string, string];
  outcome: Outcome;
  picked: Action;
  onNext: () => void;
  onContinue: () => void;
  offer: Offer | null;
  onFlop: (deal: FlopDeal) => void;
}) {
  const bestLabel = actionLabel(node, outcome.best);
  // What the bots did in answer to you: the log lines after your action.
  const after = outcome.table.log.slice(node.table.log.length);
  return (
    <div className="train__feedback" role="status">
      <p className="train__feedback-title">{outcome.correct ? "Right." : "Not quite."}</p>
      {!outcome.correct && (
        <p className="train__text">
          You chose <strong>{actionLabel(node, picked)}</strong>. The chart says <strong>{bestLabel}</strong>.
        </p>
      )}
      <p className="train__text">{outcome.explanation}</p>
      {after.length > 0 && <p className="train__hint practice__log">{after.join(" · ")}</p>}
      {outcome.summary && <p className="train__text practice__summary">{outcome.summary}</p>}
      {outcome.flop && offer?.status === "none" && (
        <p className="train__text practice__summary">
          There is no solved flop for {node.hand} in this pot: it is not in the solver's range for the {outcome.flop.heroSeat}, so
          there is nothing to grade on the flop. Hands you would not play preflop have none.
        </p>
      )}
      {outcome.flop && offer?.status === "error" && (
        <p className="train__text practice__summary">The flop data did not load, so this hand ends here.</p>
      )}

      <CoachPanel
        key={`${node.kind}-${node.hand}-${node.seat}-${node.table.log.length}`}
        context={{
          lesson_title: "Practice table (preflop)",
          prompt: describeNode(node),
          board: [],
          hand: [...cards],
          picked: actionLabel(node, picked),
          correct: bestLabel,
          explanation: outcome.explanation,
        }}
      />

      <div className="train__actions">
        {outcome.next ? (
          <button type="button" className="train__primary" onClick={onContinue} autoFocus>
            Continue: {nextLabel(outcome.next)}
          </button>
        ) : outcome.flop && offer?.status === "ready" ? (
          <>
            <button type="button" className="train__primary" onClick={() => onFlop(offer.deal)} autoFocus>
              Continue: see the flop
            </button>
            <button type="button" className="train__chip" onClick={onNext}>
              Skip to the next hand
            </button>
          </>
        ) : outcome.flop && (offer === null || offer.status === "loading") ? (
          <>
            <button type="button" className="train__primary" disabled>
              Dealing the flop…
            </button>
            <button type="button" className="train__chip" onClick={onNext}>
              Skip to the next hand
            </button>
          </>
        ) : (
          <button type="button" className="train__primary" onClick={onNext} autoFocus>
            Next hand
          </button>
        )}
      </div>
    </div>
  );
}

function nextLabel(next: HeroNode): string {
  return next.kind === "vs-3bet" ? "you face a 3-bet" : "you face a 4-bet";
}
