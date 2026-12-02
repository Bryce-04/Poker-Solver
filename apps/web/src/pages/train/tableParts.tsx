// The pieces of the 6-max table screen that both modes draw: the table picture (Felt) and the practice answer panel
// (Feedback), with the little things they need. Moved here, unchanged, from PracticeTable.tsx so the ranked screen
// (docs/ranked-6max.md) can import them (docs/ranked-table-handoff.md: "extract first, then build on it").

import type { FlopDeal } from "../../lib/flopLibrary";
import {
  SEATS,
  actionLabel,
  describeNode,
  type Action,
  type HeroNode,
  type Outcome,
  type Seat,
  type TableState,
} from "../../lib/practiceTable";
import { CoachPanel } from "./CoachPanel";
import "../TrainPage.css";
import "./PracticeTable.css";

/** Where each seat sits, with you at the bottom and the action going clockwise. */
const SLOTS = [
  { left: 50, top: 90 },
  { left: 11, top: 70 },
  { left: 11, top: 26 },
  { left: 50, top: 8 },
  { left: 89, top: 26 },
  { left: 89, top: 70 },
];

export type Offer = { status: "loading" } | { status: "ready"; deal: FlopDeal } | { status: "none" } | { status: "error" };

const fmt = (n: number) => (Number.isInteger(n) ? `${n}` : n.toFixed(1));

export function Felt({ hero, table }: { hero: Seat; table: TableState }) {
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

export function Feedback({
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
