import { useState } from "react";
import { PlayingCard } from "../../components/PlayingCard/PlayingCard";
import { actionText, formatBb, gradeAction, type DrillAction, type Grade } from "../../lib/drill";
import type { FlopDeal, FollowUp } from "../../lib/flopLibrary";
import { CoachPanel } from "./CoachPanel";
import "../TrainPage.css";
import "./PracticeTable.css";

const VERDICT_TITLE: Record<Grade["verdict"], string> = {
  best: "Right.",
  good: "A play the solver mixes in.",
  miss: "Not quite.",
};

const STREETS = ["flop", "turn", "river"] as const;

const pct = (x: number) => `${Math.round(x * 100)}%`;

/**
 * A decision on a solved flop (lib/flopLibrary.ts): the board, the opponent's first action, and the choices. Graded
 * with the Drill's own rule against the solver's mix for your exact hand, so it counts for the rank like the Drill
 * does. Unlike the preflop table it is real solver output, for single-raised pots with the app's approximate ranges.
 */
export function FlopStep({
  deal,
  onGraded,
  followUp,
  onContinue,
  onNext,
}: {
  deal: FlopDeal;
  /** Called once, with the grade, when an answer is chosen. */
  onGraded: (grade: Grade, spotId: string) => void;
  /** What the opponent does in answer, and whether the hand goes on to the next street. */
  followUp: (action: DrillAction) => FollowUp;
  /** Goes on to the next street, already dealt. */
  onContinue: (turn: FlopDeal) => void;
  onNext: () => void;
}) {
  const { spot } = deal;
  const street = STREETS[spot.board.length - 3];
  const [picked, setPicked] = useState<DrillAction | null>(null);
  const [follow, setFollow] = useState<FollowUp | null>(null);
  const grade = picked ? gradeAction(spot, picked) : null;

  function choose(action: DrillAction) {
    if (picked) return;
    setPicked(action);
    setFollow(followUp(action));
    onGraded(gradeAction(spot, action), spot.id);
  }

  const mix = spot.actions
    .map((a) => ({ action: a, share: spot.mix[a] ?? 0 }))
    .sort((a, b) => b.share - a.share);
  const label = (a: DrillAction) => actionText(spot, a, "bb");
  const position = deal.heroIsOop ? "out of position" : "in position";
  const prompt = `${deal.story ? `${deal.story} ` : ""}You're the ${spot.heroPosition}, ${position}, on the ${street}. The pot is ${formatBb(
    spot.potBb,
  )}bb with ${formatBb(spot.stackBb)}bb behind.${deal.botLine ? ` ${deal.botLine}` : " You act first."} What do you do?`;
  const mixText = mix
    .filter((m) => m.share >= 0.01)
    .map((m) => `${label(m.action)} ${pct(m.share)}`)
    .join(", ");

  return (
    <section className="practice__spot" aria-label={`Your ${street} decision`}>
      <p className="train__text practice__prompt">{prompt}</p>
      <div className="pt-board" aria-label={`The ${street}`}>
        {spot.board.map((c) => (
          <PlayingCard key={c} card={c} size="lg" />
        ))}
      </div>
      <div className="train__hand" aria-label="Your hand">
        <PlayingCard card={spot.hand[0]} size="lg" />
        <PlayingCard card={spot.hand[1]} size="lg" />
      </div>

      {!grade ? (
        <ul className="train__choices">
          {spot.actions.map((action) => (
            <li key={action}>
              <button type="button" className="train__choice" onClick={() => choose(action)}>
                {label(action)}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="train__feedback" role="status">
          <p className="train__feedback-title">{VERDICT_TITLE[grade.verdict]}</p>
          <p className="train__text">
            You chose <strong>{label(picked as DrillAction)}</strong>, which the solver plays {pct(grade.frequency)} of the time with
            this hand.
          </p>
          <ul className="pt-mix" aria-label="What the solver does with this hand">
            {mix.map((m) => (
              <li key={m.action} data-picked={m.action === picked || undefined}>
                <span className="pt-mix__label">{label(m.action)}</span>
                <span className="pt-mix__bar" aria-hidden="true">
                  <span style={{ width: `${Math.round(m.share * 100)}%` }} />
                </span>
                <span className="pt-mix__pct">{pct(m.share)}</span>
              </li>
            ))}
          </ul>
          <p className="train__hint">
            Solved for the {deal.setup.matchup.toUpperCase().replace("-", " vs ")} single-raised pot at 100bb, from the app's approximate
            ranges{street === "flop" ? "" : ", with each player's range narrowed by how they played the earlier street"}. The percentages are the solver's; it often mixes, so more than one play can be right.
          </p>

          <CoachPanel
            key={spot.id}
            context={{
              lesson_title: `Practice table (${street})`,
              prompt,
              board: spot.board,
              hand: [...spot.hand],
              picked: label(picked as DrillAction),
              correct: label(grade.topAction),
              explanation: `The solver's mix for this hand: ${mixText}.`,
            }}
          />

          {follow && <p className="train__text practice__summary">{follow.text}</p>}

          <div className="train__actions">
            {follow?.kind === "next" ? (
              <>
                <button type="button" className="train__primary" onClick={() => onContinue(follow.turn)} autoFocus>
                  Continue: the next card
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
      )}
    </section>
  );
}
