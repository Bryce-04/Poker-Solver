# Ranked 6-max table: who owns what

Written for a teammate building the ranked mode of the 6-max practice table, so two people are not editing the same files.
Status: proposed (2026-12-02). Read `docs/rank-mvp.md` first (the rating, the tiers, the once-per-day rule), then this.

## The split

| Area | Owner | Files |
|---|---|---|
| **Ranked mode**: a session of N hands, answers held back until the end, the result screen, what counts for rank | **ranked** | a new `pages/train/RankedTable.tsx` (+ its CSS and tests), `lib/rank*.ts`, `lib/decisionLog.ts`, `lib/useRecordDecision.ts`, `lib/useRank.ts`, `components/Rank/`, `apps/api` rank routes and `app/rank.py`, `docs/rank-mvp.md` |
| **What gets dealt and the solved data**: the spots, the bots, the flop / turn / river libraries, how a hand continues | **table data** | `lib/practiceTable.ts` (dealing and the bots), `lib/flopLibrary.ts`, `apps/web/src/data/*-library/`, `apps/api/scripts/make_*_library.py`, `make_open_ranges.py`, `make_preflop_pairs.py` |
| **The practice screen** | **shared, one person at a time** | `pages/train/PracticeTable.tsx`, `FlopStep.tsx`, `CoachPanel.tsx`, `TrainPage.tsx` |

The rule: **do not edit the other side's files; ask for what you need from them.** The one shared area is the practice screen,
and the way to share it is below.

## The practice screen: extract first, then build on it

`PracticeTable.tsx` holds the whole screen, and its `Felt` (the table picture) and `Feedback` (the answer panel) are local to it,
so a ranked screen cannot reuse them. The first commit of the ranked work should **move `Felt` and `Feedback` into their own file**
(say `pages/train/tableParts.tsx`) and have `PracticeTable.tsx` import them, with no behaviour change. After that:

- the ranked screen is a new file that imports the parts and the engine below;
- `PracticeTable.tsx` is then only touched for bug fixes, and whoever touches it says so in the PR.

Until that extraction is merged, the **table data** side will not edit `PracticeTable.tsx` at all.

## What the ranked mode can call (all in `lib/`)

- `dealHand(rng, filter)` returns `{ deal, node }`: a close call, about half folds and half plays, dealt from the charts.
  `filter` is `"all" | "open" | "defend"`. A seeded `mulberry32(seed)` makes a session repeatable (the same hands for everyone, if you want that).
- `applyAction(deal, node, action)` returns the `Outcome`: `{ correct, best, explanation, table, next, summary, flop }`.
  `next` is another decision of yours (a 3-bet or 4-bet to face); `flop` is who holds what when the hand goes to a solved flop, or null.
- `flopLibrary.ts`: `loadLibrary(setup.matchup)` then `dealFlop(lib, setup, rng)` gives the flop decision (`FlopDeal`);
  `followUp(deal, action, rng, nextLibrary)` says what the opponent does and whether the hand goes on to the turn or river.
  `FlopStep` is the component for a flop, turn or river decision; it grades with `gradeAction` and calls `onGraded(grade, spotId)`.
- Recording for the rank: `useRecordDecision()` returns `(source, spotId, points)`. A preflop table answer is `"table"` (weight 0.5,
  1 or 0 points); a flop, turn or river answer is `"drill"` (weight 1, 1 / 0.5 / 0). `PracticeTable.tsx` shows both calls.

## What a ranked screen has to do that practice does not

1. **Hold the answers back.** `Feedback` shows right or wrong and the explanation at once. For ranked, grade each answer but show
   only "answered" until the end (or a short delay), then show the review. `applyAction` already computes everything up front.
2. **Fix the session.** N hands (10 is a guess), then a result: the rank before and after (`localRank` / `useRank`, `RankChange`).
3. **Decide what counts.** Today every answer counts (`docs/rank-mvp.md` section 3.3). Ranked could count only ranked sessions;
   that is a rank-formula change, so it is yours.
4. **No Coach during a session** (it explains the answer). `CoachPanel` is only rendered by `Feedback`, so this follows from 1.

## What the table-data side is doing now (so you can plan around it)

- **3-bet pots on the flop (done)**: a flop library for each pair's 3-bet pot, so a hand that goes to a flop after a 3-bet is no
  longer cut off. `matchupFor(opener, defender, threeBet)` gives ids like `btn-bb-3b`; `FlopSetup` and `Outcome.flop` keep the same
  shape. 4-bet pots still have no flop. Two one-line edits touched the shared screen (`PracticeTable.tsx` picks the Flops-mode
  matchup with `pickMatchupId`; `FlopStep.tsx` names the pot with `describeMatchup`).
- **Splitting the libraries into one file per flop**, so the data is small to load. `loadLibrary` and `dealFlop` will keep their
  names but may become asynchronous in one more step; I will say so in the PR.
- Nothing in the rank files or the Train hub, and nothing more in `PracticeTable.tsx` until you have extracted `Felt` and `Feedback`.

## If we both need the same file

Tell the other person before you start, not at the PR. Two places that will conflict anyway, so keep both sides' text:
`docs/decisions.md` (everyone adds an entry at the top) and `CLAUDE.md`.
