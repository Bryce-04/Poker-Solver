import { PlayingCard } from "../../components/PlayingCard/PlayingCard";
import type { RankedResultRow, RankedSet } from "../../lib/api";
import { cardsFor } from "../../lib/openRanges";
import { actionLabel, describeNode, nodeFor, type Action } from "../../lib/practiceTable";
import { CoachPanel } from "./CoachPanel";
import "../TrainPage.css";
import "./RankedTable.css";

/**
 * The review after a ranked set (docs/ranked-6max.md section 7): every hand with what you did, what the charts say, and
 * why, and the coach on tap. This is the first time an answer is shown; during the set nothing is. Each hand opens
 * like a drawer, and the ones you missed start open so the lesson is in front of you.
 */
export function RankedReview({ set, results }: { set: RankedSet; results: RankedResultRow[] }) {
  return (
    <section className="rk-review" aria-label="Review your set">
      <h2 className="train__heading">Review</h2>
      <ul className="rk-review__list">
        {results.map((row) => {
          const spot = set.spots[row.spot];
          const node = nodeFor(spot);
          const cards = cardsFor(spot.hand);
          const yours = row.action ? actionLabel(node, row.action as Action) : "No answer (time ran out)";
          const best = actionLabel(node, row.best as Action);
          return (
            <li key={row.spot}>
              <details className="rk-item" open={!row.correct}>
                <summary className="rk-item__summary">
                  <span className="rk-item__num">{row.spot + 1}</span>
                  <span className="rk-item__cards" aria-hidden="true">
                    <PlayingCard card={cards[0]} />
                    <PlayingCard card={cards[1]} />
                  </span>
                  <span className="rk-item__what">
                    <span className="rk-item__hand">
                      {spot.hand} · {node.seat}
                    </span>
                    <span className="rk-item__verdict" data-correct={row.correct || undefined}>
                      {row.correct ? "✓ Right" : "✗ Missed"}
                    </span>
                  </span>
                </summary>
                <div className="rk-item__body">
                  <p className="train__text">{describeNode(node)}</p>
                  <p className="train__text">
                    You chose <strong>{yours}</strong>.
                    {!row.correct && (
                      <>
                        {" "}
                        The chart says <strong>{best}</strong>.
                      </>
                    )}
                  </p>
                  <p className="train__text">{node.explanation}</p>
                  <CoachPanel
                    key={row.spot}
                    context={{
                      lesson_title: "Ranked set (preflop)",
                      prompt: describeNode(node),
                      board: [],
                      hand: [...cards],
                      picked: yours,
                      correct: best,
                      explanation: node.explanation,
                    }}
                  />
                </div>
              </details>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
