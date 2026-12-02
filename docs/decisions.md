# Decision log

Short, dated records of choices that aren't obvious from the code. Newest
first. Status is **proposed** until the team ratifies (a 👍 in the channel
or a review approval is enough); flip to **accepted** then.

---

## 2026-12-02 — The rating and ranked requests give up after 45 seconds, and the Train card says what it is doing

Status: **proposed** (PR `rank-request-timeouts`).

**What.** The Train card's ratings (and the ranked calls) had no time limit. When the server didn't answer, the card stayed on its
grey placeholder forever. That happened for real: a dev site pointed at a network address that had since changed (the Mac moved
networks), so every request hung with nothing to say why. Now `GET /rank`, `POST /rank/decisions` and every ranked call give up
after `RANK_TIMEOUT_MS` (45 s) and report "no connection", which the app already handles (the card says Ranked "needs a connection"
and shows the Drill rating from the device; a ranked set says the server may be waking up and offers Try again). While it waits the
card now says "Loading your ratings…", and after 8 s "Still loading. The server may be waking up, which can take up to a minute."

**Choices.** 45 s is long enough for Render's free tier to wake (30 to 50 s) and short enough that a screen never waits forever.
Capacitor's web build ignores the request options' own timeouts, so the limit is a timer in `lib/api.ts` (`withTimeout`, which never
leaves a timer running); the native build also gets `connectTimeout` / `readTimeout`.

**Verified.** Unit tests (a request that never answers gives up at the limit, not a second before; a prompt answer leaves no timer; the
card's two messages), which fail when the limit is broken. In Chrome with the API never answering: "Loading your ratings…" at 0 s,
"Still loading…" at 8 s, and at 45 s the card shows "Your Ranked rating needs a connection to the server" with the Drill rating.

---

## 2026-12-02 — Two separate ratings: Drill and Ranked (and Practice isn't rated)

Status: **proposed** (on branch `ranked-6max`, not merged). Supersedes the single blended Rank in the 2026-12-01 "Rank" entry.

**What.** There are now two ratings, each from one kind of decision, with its own placement, window and tier floors, and no
blended number:
- **Drill**: flop, turn and river decisions graded against the solver (the Drill, and the practice table's postflop steps).
- **Ranked**: preflop decisions in ranked sets, dealt and graded by the server against the reference charts.
- **The practice table's preflop hands are not rated.** Practice is for learning and Ranked is the test. The formula ignores
  source `table`, the app no longer records it, and `POST /rank/decisions` accepts and drops it so an older app's upload doesn't fail.

**Why.** `apps/api/scripts/rank_calibration.py` shows the two are on different scales: a random player scores about 33 on the Drill
and 41 on ranked sets, and a player who plays the solver's own mix scores about 82 on the Drill (the solver mixes, so the best
single action isn't always the mix) but 100 on ranked (one right answer). With one set of floors, guessing could reach Silver on the
6-max side and the same skill landed a tier higher there. They also test different skills (flop play against the solver, preflop
chart knowledge), only ranked is server-graded (so only it can feed a public board), and two near-identical numbers on different
screens were already being confused (a player asked which of "54%" and "56.7%" was which).

**Choices.**
- **Floors per track**, from the simulation: Drill 45 / 60 / 75 / 88; Ranked 55 / 68 / 80 / 90. A random player stays Bronze (97 to
  98% of windows), a player who is right 60% of the time is mostly Gold, 75% Platinum, 90% Diamond, on both.
- **The API stays compatible.** `GET /rank` and `POST /rank/decisions` return `tracks: {drill, ranked}` and keep the Drill rating's
  fields at the top level, so a web app deployed before the split keeps working; the new app reads `tracks`, and the app parses an
  older flat reply too.
- **The Train card shows both**, Ranked first and the Drill second, each with its own button and states. Ranked says it needs an
  account (signed out) or a connection (offline) instead of showing numbers it can't know. A ranked set's result shows the Ranked
  rating change once.
- **No migration.** The `decisions` table already records the source.

**This reverses a choice the team made on purpose.** The practice table counted at half weight, and wendling kept it there after
calibrating with it. It is the part of this change that most needs the team's agreement, and it is one line to undo in the app
(`PracticeTable.tsx`'s record call) and in `SOURCE_WEIGHT`.

**Verified.** `pnpm check:web` (797 tests); 112 server tests for the rating, the routes and ranked sets; the formula's 26 shared
cases agree in both languages (each checked by hand; the generator is in the repo and a test fails if the file drifts); 36 checks in
Chrome against the real API and a local database for ranked play, and 18 for the signed-in Drill rating, including: the two ratings
are separate over real HTTP, `GET /rank` still has the old fields, and an older app's practice-table decisions are accepted but rate
and store nothing.

**Not done.** A real phone and first-time users. Existing production rows with source `table` stay in the database, ignored.

---

## 2026-12-02 — 3-bet pots on the flop

Status: **proposed**.

**What.** After a 3-bet that is called, the hand goes to a solved flop, whichever of you made the 3-bet (you 3-bet and the opener
calls, or you open, the other seat 3-bets and you call). The flop library gets a 3-bet version of each of the nine pairs
(`btn-bb-3b`, `hj-btn-3b`, ...): `make_flop_library.py`'s `three_bet_version` gives the opener its call-a-3-bet range and the
defender its 3-betting range (`call_vs_3bet_range`, `three_bet_range`), the pot as 9bb each plus the blinds that folded (18.0 to
19.5bb) and 91bb behind. All 18 libraries are solved to the 0.5%-of-pot target (0.1 to 0.4 MB each, because the ranges are narrow).
`matchupFor(opener, defender, threeBet)` and `describeMatchup` name them; the Flops mode picks a 3-bet pot one time in four.

**Result.** Following right answers through any re-raise, **65% of played hands now reach a solved flop** (47% single-raised, 17%
3-bet pots), up from 48%; 2.5% reach a 4-bet pot, which still has none ("Practice only deals a flop for a single-raised or 3-bet
pot"), and the rest are hands where the bots fold. Turn and river are still only for single-raised BTN vs BB pots.

**Limits.** A hand you 3-bet or call with that is not in the library's range (a wrong answer) has no flop, as before. 4-bet pots
(stacks about 78bb, pot about 45bb) are not solved. Tests: `matchupFor` for all 18, the 3-bet pot files' pots and stacks, every
pair's 3-bet-called flop in both directions, and the 4-bet pot ending with its message.

---

## 2026-12-02 — Practice table: deal the spot first, so about half the hands are plays

Status: **proposed** (a request after playing it: "an obvious-fold simulator").

**The problem, measured.** Dealing random tables and keeping the close calls left only 38% of hands as plays (34% first in, 45%
defending), and a hand you played was re-raised only 7% of the time, so most hands were a fold or ended in folds.

**What.** `dealHand` now deals the spot first (`dealScenario` in `lib/practiceTable.ts`): it picks first-in or defending, then the
right answer (50% fold; the other 50% a raise when first in, half call and half 3-bet when defending), then a hand from that
group of close calls, then deals the bots to fit. The close-call groups come straight from the chart data (`closeSpots`: 801
spots, 245 first in and 556 defending, checked in a test against an independent count through `isCloseCall`), so nothing is
searched for any more: 0.05 ms a hand, about twice as fast as before, and every spot is reachable (97%+ in 40,000 deals).
Result: **49 to 52% plays in every mode**, with calls and raises both common when defending.

**Making a play go on.** The bots still answer from the charts for whatever they hold; only what they hold is chosen so a played
hand is met. When you open, one seat behind you is dealt a 3-bet hand 40% of the time and a calling hand 35% of the time; when you
defend, the opener is dealt a 4-bet hand 30% of the time and a call-a-3-bet hand 30% of the time. Afterwards a hand you play meets
a re-raise **30%** of the time (was 7%; 41% when you open) and ends in folds right away 22% of the time. This changes how often
you meet each decision, not how any bot plays. The earlier random dealing is still there (`closeCallsOnly = false`) for tests.

**Not changed.** The decisions after your first one (facing a 3-bet or a 4-bet) are not filtered for being close calls; they follow
from your hand and the bot's. `rank_calibration.py` still draws table spots uniformly, not 50/50, so its table numbers are a little
off for the new mix (a random guesser scores about 38 on the table either way).

---

## 2026-12-02 — Ranked 6-max: a timed set the server deals and grades

Status: **proposed** (built on branch `ranked-6max`, not merged). Spec: `docs/ranked-6max.md`. Ownership:
`docs/ranked-table-handoff.md` (this is the "ranked" side).

**What.** Beside Practice (learn: an answer after every hand, the coach, retry) there is now **Ranked** (test): a set of 15
close-call decisions, no right or wrong until the end, a shot clock, then a review with the coach. A result counts toward
the rank at full weight.
- **The server deals and grades.** A client-graded score can be forged (`POST /rank/decisions` believes the points it is
  sent), so a ranked set is dealt by `POST /ranked/sets` (no answers in it), played in the app, and graded by
  `POST /ranked/sets/{id}/submit`, which writes the decisions itself as `source: "ranked"`. `/rank/decisions` still refuses
  that source. A set is submitted once, expires after 30 minutes, and at most 10 are dealt a day.
- **Spots, not hands.** Ranked deals independent decisions (`open`, `vs-open`, `vs-3bet`, `vs-4bet`) so each is graded by a
  chart lookup, with no bots to simulate. The pool is 1,314 close-call spots. Practice keeps playing a hand through.
- **Two graders of one chart**, held together by `apps/web/src/data/ranked-pool.fixtures.json`: the web's own `nodeFor` /
  `isCloseCall` and the server's `app/ranked.py` are both tested against it, so CI fails if either drifts
  (`scripts/make_ranked_pool.py` writes it).
- **Two numbers.** The personal **Rank** counts everything. The **Ranked rating** is the same formula over ranked-set
  decisions only, so a future public board never includes decisions graded in the app. The once-a-day rule became per
  source, so practising a spot doesn't cancel it in a ranked set.
- **The app holds answers on the device** while you play (resume after closing the app; retry a failed submit) and never
  records a ranked decision itself.

**Choices.** The clock is the app's courtesy; the server only refuses a set answered faster than a person can (under 0.5 s a
hand in total) or with times that add up to more than the set took. Ranked needs an account and a connection; the start
screen says why, and says "waking the server" on a cold start.

**What it does not stop, and the screen says so:** a player looking an answer up in the charts the app also ships for
Practice. Ranked is "graded by the server, not proctored".

**Verified.** `pnpm check:web` (780 tests), the parity of the two graders on all 1,314 spots, 29 route tests (two checked to
fail when the code is broken), migration `0006` both ways, and 31 checks in Chrome against the real API and a local database
(a perfect set, misses and review, resume, a second deal refused, a second submit refused, a forged decision refused, an
instant set refused, the network dropping and a retry). Looking at the real screens found the answers below the fold, then
covering the hole cards, and a doubled result line; all fixed.

**Not done.** The leaderboard (design in `docs/ranked-6max.md` section 8), promotion sets, postflop spots, a real phone, and
first-time users. The team has not seen this.

---

## 2026-12-02 — "Continue: see the flop" no longer deals a new hand when there is no flop

Status: **proposed** (a bug found on a phone).

**The bug.** After a preflop answer that goes to a flop, tapping "Continue: see the flop" sometimes showed the next preflop hand
and no flop. The flop was looked up only on the tap, and when the library had no solved flop for the hand the table fell back
to a fresh hand without a word. Measured over 6,000 deals: every **right** answer that reaches a library pot has a flop (668 of
668), but a **wrong** one often does not (937 had none, 129 did): the table continues a hand after a wrong answer, and a hand the
solver's range does not hold (a call with 74o) has no strategy to look up.

**The fix.** The flop is looked up as soon as the preflop feedback shows (`PracticeTable`'s `offer`), so "Continue" is only
offered when there is one ("Dealing the flop…" until it is known), and when there is none the feedback says so ("There is no
solved flop for 74o in this pot: it is not in the solver's range ... Hands you would not play preflop have none"), or that the
flop data did not load. Tests: a wrong call with no solved flop shows the message and no Continue; every right answer that reaches
a library pot finds a flop (over 400 seeds); the existing flows wait for Continue instead of racing it.

**The bigger cause: only 3 of the 9 preflop pairs had a flop library.** On the phone the screen was a *call against an HJ open*, and
the summary still said "you see a flop" although UTG vs BB, HJ vs BB, HJ vs BTN, CO vs BTN, CO vs SB and BTN vs SB had none. Only
41% of hands that reached a flop (4,660 of 20,000 deals) got a solved one. The flop library now covers **all nine single-raised
pairs** the charts have: six more matchups (`utg-bb`, `hj-bb`, `hj-btn`, `co-btn`, `co-sb`, `btn-sb`; 0.4 to 1.0 MB each, lazy),
solved to the same 0.5%-of-pot target. `make_flop_library.py`'s `Matchup` now names its opener and defender and the pot (6.5bb
when the BTN defends an HJ or CO open, 6.0bb when the SB defends, both blinds being dead money). Afterwards 92% of right answers
that reach a flop get one (the rest are 3-bet and 4-bet pots, which have none by design), and the summary for a 3-bet or 4-bet
pot now says so ("Practice only deals a flop for a single-raised pot, so this hand ends here") instead of promising one. A turn
is still only dealt for BTN vs BB; for the other eight pots a flop answer ends with "practice only deals the turn for BTN vs BB
pots". Slow-data test limits were raised (nine files of data load in tests).

**Left alone.** The hand still continues after a wrong answer (the bots answer from their charts); only the flop is withheld.
Giving an off-range hand a flop strategy would need solving with it in the range, and a solver's strategy for a hand with zero
weight is not meaningful.

---

## 2026-12-02 — The river: chained off the turn, and the practice table plays a hand to the last street

Status: **proposed** (step 4 of adding postflop to Train and Rank; builds on the turn entry below).

**What.** `apps/api/scripts/make_river_library.py` re-solves each flop and turn (the river's ranges come from the turn's
solution, which comes from the flop's), then for each of the 72 turns and each of the three turn lines (checked
through, a 25% bet called, a 75% bet called) draws one river card (seeded) and solves the river with the ranges
narrowed by the turn line (`posterior_ranges` again) and the pot and stacks both lines leave. 216 solves, same
first-decision nodes as the other streets. **Size: 7.2 MB, 1.1 MB gzipped**, one lazy chunk, fetched only when a BTN vs BB
turn is on screen (the biggest thing the app ever downloads on demand; see the limits). Three rivers did not reach the
0.5%-of-pot target in the flop's 250 iterations (worst 0.72%, all with both streets checked, the smallest pots, where
0.5% of the pot is the tightest absolute target); rivers now get up to 1000, and all 216 are at or under target.

**In the app.** The same `followUp` now handles a turn: after you answer, the opponent answers from its own strategy and,
along a covered line with a solved river for these two cards, "Continue: the next card" deals the river (story: "The flop
was checked through. On the turn there was a small bet and a call."). The river is the last street: nothing is dealt after
it, and the hand ends with "Next hand". Each street is graded like the flop (Drill rule, a Drill decision at weight 1), so
a hand that goes to the river records up to three rank decisions, plus the preflop one at 0.5.

**Limits.** BTN vs BB only. The three lines on each street; any other action ends the hand. One river card per turn and
line. The chunk is large: it is fetched in the background as soon as a turn shows, so by the time you answer it is
usually there, but on a slow connection "Continue" may end the hand ("no solved river for these cards") instead of
waiting. Making it smaller (fewer turns covered, or a compact encoding) is the obvious next step if that bites. Tests:
`apps/api/tests/test_river_library_data.py` (shape, the chain from the turn library, the pot arithmetic, one river
re-solved), `lib/flopLibrary.test.ts`, `pages/train/PracticeTable.test.tsx` (plays a hand flop to river).

---

## 2026-12-01 — The turn: a library narrowed by the flop line, and the practice table follows a hand to it

Status: **proposed** (step 3 of adding postflop to Train and Rank; the river is next).

**The problem.** A turn's ranges are not the preflop ranges: each player's is narrowed by how they played the flop
(a player who bet and was called has a different range from one who checked back). Solving the turn with the full
preflop ranges would grade the wrong game.

**What.** `apps/api/scripts/make_turn_library.py` solves each of the flop library's 24 flops for BTN vs BB, narrows both
ranges with the solver's own `posterior_ranges` for each of three flop lines, deals one turn card per (flop, line)
(seeded), and solves the turn with the narrowed ranges and the pot and stacks that line leaves. The lines are the ones
where the flop library already holds what both players do: **checked through, a 25% bet called, a 75% bet called**. Same
node layout as the flop library (the first player's root, the second player after a check, and facing each bet), for every
live combo of the narrowed ranges. 72 solves, all at or under the 0.5%-of-pot target, 3.0 MB (460 KB gzipped), one
lazy chunk fetched when a BTN vs BB flop is on screen. Measured before building: a turn solve takes 1 to 4 s (the flop
takes 3 to 5 s), and the in-position range narrows from about 470 hands to 330 to 390.

**In the app.** After you answer a flop decision, `followUp` (lib/flopLibrary.ts) draws the opponent's answer from
its own strategy for its actual hand (you check: it checks or bets; you bet: it folds, calls or raises; you face a bet:
you fold, call or raise). If the hand reaches the turn along one of the three lines, and a solved turn exists for these
two cards (the turn card must not be one of theirs, and both hands must be live in the narrowed ranges), "Continue: the
next card" is offered with the turn already dealt; otherwise the hand ends with a line saying why. About 78% of hands that
reach a covered line get a turn. The turn is graded like the flop (Drill rule, a Drill decision at weight 1).

**Limits.** BTN vs BB only (CO vs BB and SB vs BB end at the flop). Only the three lines; a raise, a larger bet, a check-raise
or a bet after a check ends the hand with "practice stops here". One turn card per flop and line, so the same turn repeats
on a long session. The ranges after a line are the solver's Bayesian update from the flop equilibrium (not backward
induction): see `posterior_ranges`. Tests: `apps/api/tests/test_turn_library_data.py`, `lib/flopLibrary.test.ts`,
`pages/train/PracticeTable.test.tsx` (plays a hand through to the turn).

---

## 2026-12-01 — Practice table: continue to the flop, and a Flops mode

Status: **proposed** (step 2 of adding postflop to Train and Rank; builds on the flop library entry below).

**What.** A single-raised pot that reaches a flop the library has solved (BTN, CO or SB opening against the BB, either
you opening and the BB calling, or you calling the open) now continues: the preflop feedback offers "Continue: see the
flop". `lib/flopLibrary.ts` loads that matchup's file on demand (each is its own chunk of 98 to 182 KB gzipped, not in
the main bundle), picks a solved board that fits your two cards, and builds a `DrillSpot` for your exact hand from the
library's row. Out of position you act first; in position the bot's first action is **drawn from its own strategy for its
actual cards** (never a jam, since the Drill's "facing a bet" wording only prices the three sizes), so you face a check or
a bet that the solver would really make with that hand. `pages/train/FlopStep.tsx` shows the board, the choices, and the
solver's mix for your hand after you answer.

**Grading and rank.** The Drill's own rule (`gradeAction`: best at >= 40% or the top action, good at 10 to 40%, else a
miss). It is real solver output, so it is recorded as a **Drill decision (weight 1, 1 / 0.5 / 0)** with a spot id
`flop:<matchup>:<board>:<node>:<hand>`; no server change was needed, and the once-per-day-per-spot rule applies. The
preflop answer before it still counts as a table decision at 0.5.

**Close calls on the flop.** Like the preflop, the dealer prefers a flop where the answer is mixed (the top action is
played under 75% of the time, `CLOSE_TOP`), trying the library's boards in random order; when none of the boards makes
this hand a mixed decision, any fitting board is used, so a hand is never dropped. The "Flops" chip (`?practice=flop`)
skips the preflop altogether: random matchup, random hands from the two ranges, a board that fits.

**Limits.** Single-raised pots only (a 3-bet or 4-bet pot ends at the flop as before); one flop decision, then the next
hand (no turn or river yet); ranges are the app's approximate reference charts; 24 flops per matchup, so a flop repeats
across a long session (the rank's once-per-day rule keeps that from farming). Hands that are not live combos of a
range cannot be dealt a flop (the preflop charts and the library's ranges are both the same reference charts, so a hand
that gets here is in them). Tests: `lib/flopLibrary.test.ts`, `lib/practiceTable.test.ts`, `pages/train/PracticeTable.test.tsx`.

---

## 2026-12-01 — Flop library: every hand on 24 flops, three matchups

Status: **proposed** (step 1 of adding postflop to Train and Rank; data only, nothing reads it yet).

**Why.** The Drill deck is 72 spots (six dealt hands per board, one matchup), so the rank partly measures knowing
the deck, and the practice table cannot continue a hand past the flop (a live solve takes 13 to 52 s on Render).

**What.** `apps/api/scripts/make_flop_library.py` solves 24 flops (the Drill's 12 plus 12 more) for BB vs BTN, BB vs
CO and SB vs BB (single-raised, 100bb; SB opens so the pot is 5.0 with no dead money, and the SB acts first) and
stores the solver's mix for EVERY live combo of both players at the first flop decisions: the out-of-position
player's root, the in-position player after a check, and in position facing each bet size. That is enough to deal any
hand onto a solved flop and to draw a bot's first action from its own strategy for its actual cards. One file per
matchup in `apps/web/src/data/flop-library/` (0.75 to 1.3 MB each, about 160 KB gzipped for BTN; whole percents, since
grading only looks at 10% and 40%); load lazily, never in the main bundle. All 72 solves reach the 0.5%-of-pot
target. Tests: `apps/api/tests/test_flop_library_data.py` (shape, distributions, every bet has a facing node, and one
board re-solved against what is shipped).

**Not yet.** Reading it from the web app, continuing the practice table past the flop, counting it toward rank, turn
and river, and a 3-bet pot (that needs range choices from the team).

---

## 2026-12-01 — Practice table: only close calls

Status: **proposed**.

**Problem.** Most dealt hands were obvious (72o from UTG, AA anywhere), so the table was not much practice.

**Decision.** `dealHand` keeps a hand only if it is a *close call*: a neighbour on the 13x13 grid (a rank up or
down on either card, or the same ranks suited/offsuit; a pair's neighbours are the pairs either side) gets a
different answer at the same spot. That is "on the edge of a range", worked out from the charts the table
already grades against, so there is no second list to keep in step. Measured over 400 deals: every seat and all
three answers appear. `dealHand(rng, filter, false)` turns it off.

**Rank credit stays at 0.5** (answers `docs/rank-mvp.md` question 4). The table has 801 close-call spots, so it is
hard to farm under the once-per-day rule, and `apps/api/scripts/rank_calibration.py` now plays Drill-only,
table-only and mixed sessions: the tier floors hold (table-only is about 2 points easier at equal skill, and a
pure guesser scores 38 instead of 33). Numbers in `docs/rank-mvp.md` 3.4.

**Limits.** It filters the first decision only; a 3-bet or 4-bet you then face follows from your hand, and is not
filtered. Close here means close *on the chart*, which is approximate, not a solver's near-indifference.

---

## 2026-12-01 — Rank: a rating of decision quality, with Train as the front door

Status: **proposed** (built on branch `rank-mvp-design`, not merged). Spec: `docs/rank-mvp.md`.

**What.** The product's centre is now learn, practice, rank: Train opens first, the Drill and the 6-max
practice table feed a rank, and the solver stays underneath as the thing that grades. The rank is a rating of
*decision quality against the solver*, never of chips won (chips swing too much, and a good decision can lose).
- **The rule.** Every graded Drill answer (best 1, good 0.5, miss 0) and practice-table decision (right 1, wrong 0,
  at **half weight**, because it is graded against the approximate charts and not the solver) is a decision.
  Form is the weighted average of the last 50 counted decisions. 20 counted decisions place you. Five tiers
  (Bronze, Silver, Gold, Platinum, Diamond), promoted the moment form reaches a floor and demoted only 3 points
  below it. A spot counts once per UTC day, so grinding one spot does nothing.
- **Where it lives.** The formula is in two languages that must change together, `apps/api/app/rank.py` and
  `apps/web/src/lib/rank.ts`, held together by 13 shared cases (`apps/web/src/data/rank.fixtures.json`) that both
  test suites run. Storage is table `decisions` (migration `0005`) behind `POST /rank/decisions` and `GET /rank`.
  The server computes the rank from every stored decision on each read, so changing the formula needs no migration.
- **On the device first.** Decisions are written to localStorage at once (`lib/decisionLog.ts`), so the rank works
  signed out and offline; signed in, they upload in batches of 50. What was played signed out is claimed by the
  account at its first sync.
- **The UI.** A rank card at the top of Train, a chip on the Drill's start screen, and a "what this session did"
  panel on the Drill's summary (a first placement or promotion is celebrated, a demotion is calm).
- **Navigation.** Train is the first tab and `/` opens it, on phones and desktop: Train, Solve, Coach, Ranges,
  Library. The Drill's X returns to the last tab.

**Choices.**
- **Thresholds come from data, not guesses.** `apps/api/scripts/rank_calibration.py` plays simulated players over
  the real 72-spot deck: a random player lands near 33, one who picks the solver's favorite 60% of the time near 74,
  75% near 84, 90% near 94, always near 100. Floors: 45 / 60 / 75 / 88. Re-run it if the deck or the grading changes.
- **An honest limit this exposed.** The Drill rewards picking the solver's *most frequent* action, so a player who
  copies the solver's own mixing exactly scores only about 82 (Platinum). Diamond means "plays the solver's favorite
  almost every time". The deck is also only 72 spots, so the rank partly measures knowing this deck. Both are said
  plainly in `docs/rank-mvp.md` §3.
- **The server's `(user, id)` key.** The client makes each decision's id, so a retried upload can't double count, and
  one account's ids can never collide with another's.
- **Syncs run one at a time.** An end-to-end run found a 15-hand session uploading the same 15 decisions four times
  (the screen opening, a timer and the summary each started a sync). The server ignored the repeats, but now at most
  one sync runs and one follow-up is queued.
- **Left out on purpose:** the quiet in-play ticker (a signed-in player's true rank needs the server, so a number that
  moves after every answer would be a guess the summary then corrects), chips, matchmaking, leaderboards, and the
  river checkbox.

**Verified.** `pnpm check:web` (lint, 656 tests, build). 40 Python tests for the formula and the route, and `alembic
check` plus up, down and up again for `0005`, against a local Postgres (never Supabase). An 18-check run in Chrome
against the real API and a local database, with a stand-in for Supabase's public keys: a new account, a second
device, signing in after playing signed out, the network dropping and recovering, and a rejected sign-in. Looked at
in light and dark, at 320 and 390px and on desktop.

**Not done.** A real iPhone and Android phone (status bar, safe areas, keyboard over inputs, haptics, feel), and
watching 3 to 5 first-time users. The team has not seen this: ranked play was already on their planned list.

---

## 2026-11-06 — The Coach page, Phase 6: conversations in the Library

Status: **proposed**. Spec: `docs/coach.md` §10.

**What.** The Library lists Coach conversations beside the saved spots, on both layouts.
- **The data:** `pages/library/useLibrary.ts` fetches them (`listConversations`) and gives both
  layouts one `items` list of spots and conversations.
- **The filter:** All shows both; Preflop and Postflop show spots; the new **Conversations** shows
  conversations only. On phones that filter is labeled **"Chats"**, since four labels share the
  phone's width and "Conversations" ran off the edge in the screenshot.
- **Rows** get a violet "Conversation" pill and their updated date. Open goes to `/coach/:id`.
  Rename and Delete use the Coach endpoints (`PATCH` / `DELETE /coach/conversations/{id}`).
  Deleting confirms first and says it removes all the conversation's messages.
- **No duplicate for conversations.** The spec doesn't ask for it, and a copied conversation has no
  clear meaning.
- **The sidebar subtitle is now "Saved spots and chats"**, held back from Phase 4 until the Library
  actually listed conversations. The page description mentions them too.

**Choices.**
- **Order:** the spots keep the server's order (newest saved first), and each conversation goes in
  before the first spot older than it. Sorting everything by date would have reordered the spots
  whenever their dates disagree with the server's order, which the existing tests caught.
- **If the conversations fail to load**, the Library still shows the spots, with a short note.
- **Wording:** "Nothing saved yet" and "Nothing matches that search" replace the spot-only wording,
  and the empty state mentions the Coach.

**Checked:**
- Desktop and phone screenshots against the mock API, with spots and conversations mixed.
- `LibraryWorkspace.test.tsx` and `LibraryPhone.test.tsx` add conversation cases: the merged order
  and pill, the filter, Open, Rename, delete after confirming, and a failed load.
- The existing tests' `lib/api` mocks give the conversation calls resolved defaults, so nothing
  resolves to `undefined` (CLAUDE.md's warning).
- `pnpm check:web` exits 0.

**This finishes the spec's six phases.** Still to do before anyone outside the team uses it:
- **The evaluation:** it's under 90% (84%, then 76%).
- **Not deployed:** Render needs migration `0004` and the new code.
- **No real-device check:** the phone keyboard over the message bar, and Android back closing the
  Coach's sheets.

---

## 2026-11-06 — The Coach page, Phase 5: phones

Status: **proposed**. Spec: `docs/coach.md` §9, design in `docs/coach/mockup/phone-*.html`.

**What.** On phones, Coach is the fifth tab: Solve / Ranges / Coach / Library / Train (the mockup's
fifth tab, Drill, now lives inside Train). `pages/coach/CoachPhone.tsx` runs on the same `useCoach`
as desktop. `CoachPage` is now only the layout switch; the desktop page moved to `CoachWorkspace`.
- **`/coach` is the empty state on phones** (spec §9). Desktop opens the most recent conversation
  instead (`useCoach`'s `openRecent`).
- **`/coach/saved`** is the saved-conversations list: New conversation, search, and the list. The
  top bar's history button opens it.
- **A conversation** has the top bar's back arrow (to the saved list) and its title.
- **The cards are the desktop's components, reshaped by `CoachPhone.css`** (all under 1024px):
  - the spot card is one row ("The spot I understood · Open in Solve") that opens;
  - result bars sit under their label and %;
  - the pill drops "solved in Ns";
  - suggestions scroll sideways.
- **The message bar** (cards button, text box, round send) is fixed above the tab bar, with
  "Study tool, for after you play · Processed by Google Gemini · N messages left this hour" under
  it. **Enter is a new line on phones; the send button sends.**
- **"Add cards"** is a sheet: a My hand | Board switch, then rank then suit (at most 2 cards for a
  hand, 5 for a board), then Done, which writes "my hand: A♥ Q♦" into the message.

**Choices (the team's).**
- **The Coach stays mounted on phones** behind other tabs (`App.tsx`'s `CoachKeepAlive`, like
  Solve's). A turn keeps polling, a half-typed message survives a tab switch, and the Coach tab
  shows a dot while it answers or when an answer hasn't been seen. The dot uses a new
  `CoachBadgeContext`, next to Solve's `SolveBadgeContext`, so Solve's code is untouched. The Coach
  mounts the first time it's opened, so nothing is fetched for a tab you haven't visited. Desktop
  keeps the usual behavior and unmounts when you leave.
- **Pasting a hand history** comes from the empty screen ("Or paste a hand history") and from the
  Add cards sheet ("Paste a hand history instead"). The message bar keeps the mockup's single
  cards button.

**Shared now.** Solve's rank-then-suit card picker moved to `components/mobile/RankSuitPicker`
(with its CSS), and Solve's board step renders through it unchanged; its 42 phone tests pass as
before. The Coach's sheet adds `clearAfterPick`. The hand-history helpers (`readHistory`,
`withHistory`) moved to `coachText.ts`, shared by both message boxes.

**Navigation.** Phase 4's `desktopOnly` flag and `PHONE_NAV_ITEMS` are gone: `NAV_ITEMS` is the
same five for both widths.

**Checked against the mockup:** phone screenshots in headless Chrome. Desktop Chrome won't make a
window under ~500px wide, so the app was framed in a 390×844 iframe. The empty state, an answer,
can't-solve and the saved list all match. The first try caught two bugs:
- the desktop button roles do nothing under 1024px, where a bare button is accent-filled, so
  suggestions came out purple;
- the spot card's toggle was unreadable.

Both now have phone styles.

**Tests:**
- `pages/coach/CoachPhone.test.tsx`, inside the phone shell's real contexts:
  - the empty state and its starters;
  - the history button, the saved list and the back arrow;
  - the compact spot card;
  - Enter vs Send;
  - Add cards (rank then suit, the 2-card cap);
  - pasting from the cards sheet;
  - the tab dot;
  - signed out.
- `CoachPage.test.tsx` now stubs desktop width, since it's the desktop layout's.
- `App.test.tsx`: five tabs on phones and in the sidebar.

---

## 2026-11-06 — The Coach page, Phase 4: the desktop UI

Status: **proposed**. Spec: `docs/coach.md` §7-8, design in `docs/coach/mockup/desktop.html`.

**What.** `/coach` (the most recent conversation, or an empty one) and `/coach/:id`, in
`apps/web/src/pages/coach/`:
- `CoachPage.tsx`: the page header with "New conversation", the conversation list with search, and
  the conversation.
- `CoachCards.tsx`: one component per message kind.
- `Composer.tsx`: the message box.
- `useCoach.ts`: the data and the polling.
- `coachText.ts`: plain helpers.

`lib/api.ts` gains the seven Coach calls, in the never-throws pattern. 409 and 429 are their own
result kinds.

**Choices.**
- **Desktop-only navigation** (the team's call). Coach sits between Ranges and Library in the
  sidebar. `NAV_ITEMS` marks it `desktopOnly`, and the phone tab bar renders `PHONE_NAV_ITEMS`, so
  phones keep their four tabs until Phase 5. A phone that opens `/coach` directly still gets the page,
  in the narrow column. The Library's subtitle stays "Your saved spots" until Phase 6 lists
  conversations.
- **The usage line says "this hour"**: "N of 20 messages left this hour", with the amber warning at
  3 or fewer. Phase 2 made the limit the Train coach's hourly one. When everyone's daily total is
  used up, it says so instead.
- **A new conversation is created on its first message**, not by "New conversation", so empty
  conversations never pile up. `/coach/new` is the empty state.
- **Polling:**
  - every 1.5s while the status is `working` or `waiting_for_solver`, from the last message seen;
  - paused while the browser tab is hidden, resumed on focus;
  - the list and the usage line refresh when a turn ends.

  Each piece of per-conversation state is tagged with its conversation's id. A conversation just
  created by sending isn't reloaded, which would race the message and could read "idle" and never
  poll.
- **The cards render the fields Phases 2-3 added:**
  - the result card's `whose` (titled "BB's play (it's their turn)"), `range_rows` (a collapsed
    "How your whole range plays here"), `narrowed` and `notes`;
  - the preflop card's charts note ("The charts' play...", a "Reference chart" pill);
  - `coach_text`'s source `note`.

  A solving card shows only while its solve runs, and says "Waiting for the solver..." in
  `waiting_for_solver`.
- **"Open in Solve"** passes the spot card's `spot` as route state, the way the Library opens a saved
  setup. The spot is encoded as Solve saves a clicked-through hand, so Solve replays it and loads the
  ranges itself.
- **Pasting a hand history:** the existing parser (`parseHandHistoryToPostflopSetup`) reads it, and
  the result goes as `attached_spot`. The history text goes along too, so the model can read the
  user's seat and cards. If the parser can't read the format, it says so, and the user can send the
  text instead.
- **The root class is `.coach-page`, never `.coach`.** `DrillPage.css` owns a global `.coach` (and
  `.coach__*`) for the Drill's coach box. It padded and bordered this page until the screenshots
  showed it.

**Checked against the mockup:** the built page, served with the API mocked and a fake session (in
the scratchpad, never shipped), screenshotted in headless Chrome at 1440×1000 in all four states. It
matches on layout and values, with the app's tokens (light and dark). The placeholder numbers
differ, as the mockup says they should.

**Tests:**
- `pages/coach/CoachPage.test.tsx`: signed out, opening the most recent conversation, the starters,
  the hourly usage line, send then poll (fake timers), Shift+Enter, every card, the
  solving/opponent/chart variants, Edit and Open in Solve, suggestions and Try again, 409/429, an
  attached hand history, and search.
- `coachText.test.ts`.
- `App.test.tsx`: the desktop sidebar has Coach, and the phone tab bar still has four tabs.

---

## 2026-11-05 — The Coach page, Phase 3: the solver tools

Status: **proposed**. Spec: `docs/coach.md` §4.2-4.3.

**What.** `get_preflop_strategy` and `solve_current_spot` now run for real
(`app/ask_coach/solver_tools.py`; `tools.py` dispatches to it).

- **`get_preflop_strategy` reads the app's reference charts.** It covers three situations:
  - Unopened: raise / fold, from the opening charts.
  - Facing an open: 3-bet / call / fold, from `preflop_ranges.py`'s split ranges at 100bb. Where only
    the combined defend chart exists, it's "Call or 3-bet" / fold.
  - Facing a 3-bet: 4-bet / call / fold.

  These charts were built from standard principles, not solved. So the preflop card carries a note
  saying so, the Coach's explanation is noted "from the charts", and the prompt says "the charts",
  never "the solver", for them.
- **`solve_current_spot` runs the same chain as the Solve page:**
  1. Both ranges from the preflop line (`ranges_for_preflop_line`).
  2. Narrowed through each earlier street (`narrow_ranges`). A line either player takes less than 10%
     of the time is flagged as rough, as `lib/chaining.ts` does.
  3. A solve of the current street (`solve_spot`).
  4. The user's exact combo is read from `combo_strategy` when the solve split it by suit, else from
     its hand type. The hand notes' category and reasons come along (flop only).

  It stores a `solving` card first, then a `result_card`.
- **Statuses.** A solve keeps the conversation `working`, and touches its `updated_at` between steps,
  so a long chain (two narrowings and a solve can take minutes on Render) isn't reset as a lost turn.
  While another solve holds the solver, the status is `waiting_for_solver`. It retries every 5s for 3
  minutes, then ends the turn with a `solver_busy` error, and the message is given back to the
  user's limit.
- **The explanation after a result** carries the spec's `note` ("The percentages come from the
  solver..."), or the charts' note.

**Choices.**
- **Bet sizes are labeled with the hand's real amounts.** The solver plays the user's real bets
  rounded onto its menu (a 3bb bet into 5.5bb plays as the 75% size, 4.12bb, disclosed in
  `bucketed_actions`). Labels from that game would say "Call 4.12bb" to someone facing 3bb. So the
  state machine's sizing rules are applied to the real contributions: "Call 3bb", "Raise to 5.88bb".
- **When it's the opponent's turn**, the solve still runs (spec §4.3). The card and the model are both
  told it's the opponent's strategy, and the user's hand isn't shown on it.
- **When the user's hand isn't in their range** (narrowing removed it: the solver would have played
  it differently earlier), the card shows the whole range's play, with a note. The prompt tells the
  model to say why.
- **The card adds fields beyond the spec's `result_card`:**
  - `whose`
  - `range_rows`: the whole range's mix, next to the hand's
  - `narrowed`: which streets narrowed the ranges
  - `notes`

  The preflop card adds `source` and `note`.
- **A pasted hand history's spot can't be solved yet.** It has no preflop betting to take ranges
  from, so the tool says so and asks how the preflop went.
- **Unsupported lines are reasons, not errors.** For example, 3-bet and 4-bet ranges exist only near
  100bb. The model explains them in plain words.

**Eval after Phase 3:** 76% (39 of 51), down from 84%. The prompt change only covers explaining
results, which the eval doesn't reach, and the misses are the same kinds as before. So this looks like
run-to-run variation, not a regression. One run can't measure a change this small: compare several.

**Checked with real conversations** (`coach_try.py`, real Gemini, the real solver):
- The mockup's AQ spot came back as "Bet medium (4.12bb)" 65% / "Bet large (6.88bb)" 34%. The
  mockup's "bet small 55%" was always a placeholder.
- A UTG A5s question got the chart's fold, credited to the charts.
- A turn spot was narrowed by the flop check-back, then solved. That correctly found KhJh outside
  the BTN's checking range.

**Tests:**
- `tests/test_ask_coach_solver.py`: no database, a fake solver except for one real flop solve
  (about 1s locally).
- New runner cases in `tests/test_ask_coach_turns.py`.

---

## 2026-11-05 — The Coach: what real conversations showed

Status: **proposed**. `apps/api/scripts/coach_try.py` runs real Coach turns from a terminal (real
Gemini, the local database only, no sign-in) and prints what's stored. The first real conversations
broke spec rule 4 ("anything not from the solver is labeled") in ways the tests and the eval
couldn't see:
- **The model repeated its general advice as its own, unlabeled text.**
- **It wrote advice as plain text with a fake label**, "[General advice box: ...]", copying how cards
  were summarized in the history it's sent.
- **Its replies included HTML** (a homemade "Not from the solver" box) **and Markdown.**
- **It restated its opening sentences at the end**, and wrote follow-ups as a bullet list.

The fixes are structural, in `runner.py`, so they don't depend on the model obeying the prompt:
- Text becomes plain paragraphs (tags and emphasis removed).
- A paragraph that repeats the advice shown this turn, or the Coach's own earlier text, is dropped.
- A fake advice box becomes the real labeled card; any other imitated app note is dropped.
- A bullet list of short questions becomes the tappable suggestions.
- The history now describes cards as "(App note: ...)" and leaves out the advice's content, so
  there's nothing to copy.
- The prompt forbids strategy advice in the Coach's own text.
- Assumptions are de-duplicated by meaning ("2.5bb open" and "a 2.5bb open" are one).

**Still open:** while the solver tools answer "not connected", the model sometimes adds one sentence
of unlabeled advice ("betting is a strong option"). Phase 3 gives it a real solver answer to explain
instead; re-check with `coach_try.py` after it.

---

## 2026-11-05 — Generated lessons, postflop lessons, squeezing, and "the baseline is not the rule"

**Status:** proposed. The two hand-written lessons need a poker-literate review.

**What.** The course grew from 4 lessons to 18, grouped on the Train hub (Basics, Opening, Defending,
Against re-raises, After the flop, Beyond the baseline). "Up next" walks them in that order.

- **Generated from the data (10 lessons).** One per first-in seat (UTG, HJ, CO, BTN, SB), one per
  defending seat (BB, SB, BTN), "Facing a 3-bet" and "Facing a 4-bet". `lib/generatedLessons.ts`
  builds them at load, seeded by the lesson id (the same every time). The right answers and
  explanations come from the practice table's own grading (`practiceTable.nodeFor`, so a lesson and the
  table can never disagree) and the percentages quoted are computed from the ranges. What is typed is
  only the framing. Hands are chosen to be instructive: at the edge of a range (what a seat adds over
  the tighter one, what the looser one adds), and only hands you could really hold at the spot (you
  can only face a 3-bet with a hand you opened, a 4-bet with one you 3-bet).
- **Postflop (2 lessons), from the Drill's solved deck.** "Out of position on the flop" (check or bet)
  and "Facing a bet on the flop" (fold, call or raise), for the one matchup we have solved (BB vs BTN,
  single-raised, 100bb). Same rule as the continuation-bet lesson: only hands the solver plays one way at
  least 60% of the time are asked (a near-50/50 hand has no one right answer); the explanation quotes the
  solver's shares for that exact hand.
- **Two hand-written lessons**: "The squeeze" and "Playing against tendencies". They are principles, not solver
  output, and say so on their first card (the app has no solver-built squeeze ranges and no
  opponent-modelling yet). **They were written by the assistant and are unreviewed**: a team member who plays
  should read them, especially the squeeze sizing guide (about 4x the open in position, more out of
  position, one more open-size per extra caller) and the tendencies adjustments.

**The baseline is not the rule.** The solver's play is the best play against a *balanced* opponent;
against a real player with a leak, another play wins more. Every generated lesson says its numbers are
a baseline and points at "Playing against tendencies", and the postflop lessons spell out the adjustment
for players who never fold or who fold too much. What the app cannot do yet is *compute* an exploitative
play: that needs the solver to fix an opponent's tendency and solve for the best response (the
best-response pass exists; the "node-locking" does not). Until then the exploitative advice is taught as
principle and clearly not graded.

**Also.** The coach panel now says "AI-written from the facts above. The solver and the charts, not the
AI, decide what is right." under any answer the model wrote (not under the app's own explanation).
`explainOpen` moved to `lib/openRanges.ts` (with the data it explains) so lessons and the table don't
import each other.

**Not done.** The practice table still stops at "you see a flop": continuing the *same* hand postflop would
need a live solve of that exact hand on a random flop (13 s warm, 52 s cold on Render), so the flop is
practised in the Drill and in these lessons instead. No solver-graded squeeze ranges. Hands asked are
random within the instructive pool, not adaptive to what a learner keeps missing.

**Tests.** `lib/generatedLessons.test.ts` (17: answers come from the data, only holdable hands, no repeats,
quoted percentages recomputed independently, the same every time, flop answers are clear majorities, every
generated lesson carries the baseline note; five deliberate breaks of the generator are caught) and the hub
tests in `TrainPage.test.tsx` (grouping, playing a generated lesson through to its drill).

---

## 2026-11-05 — The lessons' coach retries across the model list, and `/coach/status` says why a call failed

**Why.** With the key set on Render, a lesson question still answered "The AI coach couldn't be
reached just now" (the app's own explanation, reason `unavailable`). `/coach/status` said
`configured: true, models: ["gemini-flash-latest"]`, so the server was set up and the call to
Gemini was failing, and nothing outside Render's logs said how. Two gaps, both fixed:

- **The lessons' one-shot answer used only the first model and tried it once.** The Drill's chat
  already tried every model on `GEMINI_MODEL`, twice, and retried a model that rejected the thinking
  setting. `GeminiProvider.generate` is now the chat's `stream` joined into one string, so a busy
  (503), rate-limited (429) or retired (404) first model no longer ends a lesson question when the
  next model would answer. A blank answer is still an error.
- **No way to see why.** `GET /coach/status` now also returns `last_failure` (`{"reason": "gemini-flash-latest:
  HTTP 503", "at": <epoch>}`) and `last_ok_at`, kept in memory for this server process. The reason is the
  model and the HTTP status only: Google's response body stays in the server log, not on a public
  page. Ask a question, then open `/coach/status`: that is the check that needs no log access.
  (`None` until a call happens after a deploy or restart.)

**Reading the reason.** `HTTP 404`: that model name isn't available to this key, so change
`GEMINI_MODEL`. `HTTP 403` or `400`: the key is wrong or restricted. `HTTP 429`: free-tier quota or
rate limit. `HTTP 503`: the model is overloaded, so list more than one in `GEMINI_MODEL`
(for example `gemini-flash-latest, gemini-2.5-flash`). `request failed` / a network error name: the
server can't reach Google.

**Tests.** The Gemini transport tests now describe the streaming request both paths share; a lessons
question falls through to the second model when the first returns 503; the status reason carries no
response body.

---

## 2026-11-05 — CI guard: a failed web run must show up before the push, not after

**Status:** proposed.

**What happened.** PR #40's CI web job failed with every test passing: three "Unhandled errors" (the
Train hub's background progress sync ran against a mocked API function that returned `undefined`
after its test had ended). Locally the same errors were in the output, but the run was already
non-zero from an unrelated flaky test, and checking only the pass count hid them.

**Fixes.**
- The flaky test (`RangesPhone` "follows the seat, a raise and the stack...") raced a 250ms
  debounce: it asserted the last fetch right after a heading that appears *before* the fetch for the
  new stack. It now waits for the call. A failing exit code now means something.
- `pnpm check:web` runs exactly CI's web steps (lint, test, build). `pnpm hooks` (opt-in, once)
  makes git run it before every push (`.githooks/pre-push`; `--no-verify` skips it).
- `CLAUDE.md` says to read the exit code and what a test that mocks an API module must provide.

**Not done.** The api and solver jobs aren't in the hook (they need a Python environment; the API
tests need Postgres). The hook is opt-in, so it protects only whoever runs `pnpm hooks`; CI remains
the backstop.

---

## 2026-11-05 — The 6-max practice table (preflop-first)

**Status:** proposed.

**Why.** The Train tab taught and graded, but there was nowhere to *apply* a lesson at a table. Ranked
play (planned) tests skill; this is where you practice it first.

**Decision (agreed with the team lead): preflop-first, bots from the charts, honest about the limit.**
Our solver handles two players on one street, so a solver-driven 6-max table is not possible, and
pretending otherwise would break the rule that the solver decides what is right. So the table
(`pages/train/PracticeTable.tsx`, engine `lib/practiceTable.ts`, reached from Train as "6-max
practice table", `/train?practice=<mixed|open|defend>`):

- Six seats, you at the bottom, 100bb. A hand is dealt; the bots in front of you act from the
  reference charts (the first seat whose hand is in its opening range raises, the seats behind it
  fold), you decide, the bots answer from the same charts, and **every decision of yours is graded
  against the charts** with an explanation worked out from them.
- It plays the whole preflop chain the data supports: open or fold; facing an open (fold / call /
  3-bet) in the nine charted (opener, defender) pairs; facing a 3-bet after your open (fold / call /
  4-bet); facing a 4-bet after your 3-bet (fold / call). It stops where the charts run out (a call,
  a fold, or a 4-bet answered). 5-bets are not covered.
- Spots the charts can't grade (a seat with no chart against that opener; the big blind when nobody
  raised) are simply dealt again, so every hand has exactly one right answer at every decision.
- **No solver, no postflop, no chips.** Bet sizes (2.5 / 9 / 22bb) are for display; grading is
  range-based. Bots never cold-call or 3-bet before you act (a simplification). The pot and the
  stacks are illustrative. Each question has the same "Ask the coach" panel as the lessons
  (`pages/train/CoachPanel.tsx`, extracted from the Train page, unchanged).
- Lessons link in: "Which hands to open" ends with "Practice this at the table" (`Lesson.practice`).

**Wording** (found by playing it on the phone): a first-in prompt must not describe a table that isn't
there (UTG acts first, so "everyone has folded to you" was wrong for it). `lib/seats.ts` is the one
place seats are spoken of ("under the gun (UTG)", "on the button (BTN)"...) and the first-in prompt is
built there for both the lessons and the table. In the log your own moves read "You raise / 3-bet /
call", a bot's "BTN raises / 3-bets / calls" (a bot's name stands without an article, a sentence
about it takes "The"), a call shows what it adds (the big blind facing 2.5bb calls **1.5bb**, not
2.5bb), and the outcomes read as sentences. Tests pin each of these, and three deliberate breaks of
them are caught.

**Data.** `apps/web/src/data/preflop-pairs.json`, written by `apps/api/scripts/make_preflop_pairs.py`
from `preflop_ranges.py` (the same pattern as the opening ranges and the Drill deck, so the table
works offline). `apps/api/tests/test_preflop_pairs_data.py` fails if it drifts from the charts, and
checks the invariants the engine relies on: at each node the ranges are disjoint (one action per
hand) and you can only hold hands you could have reached the node with. Rerun the script after
changing the charts. The ranges are the app's approximate reference charts, and the table says so.

**Tests.** `lib/practiceTable.test.ts` (23: labelling, how the bots act, every grading node, every
chart pair played through, seeded dealing; three deliberate breaks of the engine are caught) and
`pages/train/PracticeTable.test.tsx` (the table, answering, scoring, the coach, filters, the Train
tab hand-off, the lesson link).

**Next (agreed): more lessons, generated from the data.** One lesson per seat and per spot type
(opening, defending the blinds, 3-bet, facing a 3-bet), with the practice questions drawn from the
ranges and the explanation cards drafted by the AI for the team to review and edit, never
written live (nothing would check them). Then postflop practice for the one matchup we have solved
(BB vs BTN, the Drill deck), then ranked play.

---

## 2026-11-05 — `GET /coach/status`: is the coach switched on in this deployment?

**Why.** The lessons' coach and the Drill's coach only work where `GEMINI_API_KEY` is set. It was set
in a teammate's local `.env`, not on Render, so in the deployed app every "Ask the coach" quietly
fell back to the app's own explanation, and nothing from outside said why. Setting a host's
environment variable cannot be done from the repo, so what the code can do is make the state
checkable.

**What.** `GET /coach/status` (no sign-in, no model call, so it costs no quota) returns
`{"configured": bool, "models": [...]}`: whether a non-blank key is set and which model names are
listed, never the key. After adding the key in Render's Environment tab (it redeploys), open
`https://<api>/coach/status`: `configured: true` means the key is live. A real answer still needs a
model name Google serves (see the model-name caveat in the coach entry), which only an actual
question proves.

**Fix for "the AI isn't on in the lessons":** set `GEMINI_API_KEY` (and, if needed, `GEMINI_MODEL`,
e.g. `gemini-flash-latest`) on the Render service, then check `/coach/status`. No code change makes
a key appear on the host.

---

## 2026-11-05 — Lesson progress follows the account

**Status:** proposed.

**Why.** Train-tab progress lived in one browser's `localStorage`, so the "Up next" guide forgot you
on another phone, and ranked play (planned) needs a per-account record anyway.

**What.** A new table, `lesson_progress` (Alembic `0003`; model `LessonProgressRow` in `app/db.py`),
one row per (user, lesson): `done`, `correct`, `total`, and `updated_at`. Two endpoints, both
sign-in-only and each user sees only their own rows (`app/routes/progress.py`):
`GET /progress` and `PUT /progress/{lesson_id}`. The lessons themselves stay in the web app; the
server stores a slug (`^[a-z0-9][a-z0-9-]{0,63}$`) and a score and never interprets either.

**Merging: newest attempt wins, per lesson.** A `PUT` carries `at`, the attempt's time on the
client's clock (ms). The server applies it only if it is not older than what it holds, and returns
what is stored afterwards. So a late upload from an offline device cannot undo a newer attempt,
repeating a request is harmless, and no device needs to be "the" source of truth. Impossible input
is a 422 (more right than questions, a time more than a day ahead of the server: one bad clock must
not pin a row forever; and more than 100 lessons per account).

**On the device (`lib/progress.ts`).** Progress is still written to `localStorage` first, so a lesson
works offline and signed out, but the key is now **per account** (the email), so two people on one
device no longer share it. When signed in, finishing a lesson also `PUT`s it (fire and forget; if it
fails the device copy is newer and the next sync uploads it), and the Train hub syncs on open: fetch
the server's copy, keep the newer attempt per lesson, store the result, upload whatever the server
lacks or has older. If the server can't be reached the device copy is used as is.

**Guest progress.** What was played signed out is claimed by the first account that syncs on that
device, and the guest copy is cleared only after the upload succeeded. On a shared device the first
account to sign in therefore gets the guest's progress; that was judged better than losing it.

**Not done.** Only Train progress is stored per account (not the Drill's scores). No history of
attempts, only the latest per lesson (a "best score" rule would hide a lesson you've since forgotten).
Ranked play will need its own tables.

**Tests.** `apps/api/tests/test_progress.py` (Postgres, like the other persistence tests; also run
here against SQLite to check the logic before CI), `lib/progress.test.ts` (merge rules, per-account
keys, every sync path), and the Train page tests (server copy appears on a device with none; signed
out never calls the server; a failed upload keeps the result on the device).

---

## 2026-11-04 — The Coach page, Phase 2: Gemini, describe_spot, one client and one limit for the app

Status: **proposed**. Spec: `docs/coach.md` §2-5 and §11.

**What.** A Coach turn now runs Gemini with tools (`app/ask_coach/runner.py`): at most 4 rounds of
tool calls, each card stored as it's made, then the model's text. `describe_spot` turns the user's
description into a `Spot` (`spot_builder.py`); `give_general_advice` and `suggest_followups` store
their cards. The two solver tools are declared, so the prompt is final, but answer "not connected
yet" until Phase 3. Conversations are titled from their first spot card ("AQ on the button, Q-5-2
flop") unless renamed. `scripts/coach_smoke.py` checks a key; `scripts/coach_eval.py` scores the
model on `coach_eval/cases.jsonl` (51 messy descriptions).

**The spec was written before the Train coach existed, so two things changed (the team's call).**
- **One Gemini client.** Not the spec's `google-genai` SDK in its own `gemini.py`: the Coach uses
  the Train coach's `GeminiProvider` (`app/coach.py`), which gained `generate_turn` (one
  non-streamed function-calling turn). Same key, same comma-separated `GEMINI_MODEL` list tried in
  order, same retry rounds. No new dependency. `ask_coach/gemini.py` is now the adapter: it builds
  Gemini's contents from stored messages and is what tests replace with a fake.
- **One limit.** The Coach page counts against the Train coach's `limiter` (`COACH_PER_HOUR` per user,
  `COACH_PER_DAY_TOTAL` for everyone), once per message however many tool rounds it takes. Phase 1's
  `COACH_DAILY_LIMIT` is gone. So `GET /coach/usage` and the 429 report *this hour*, not today, plus
  `all_users_exhausted`. The spec's UI copy ("n of 25 messages left today", "resets at midnight UTC")
  needs rewording in Phase 4. The limiter is in memory, so it resets when the server restarts.
- **The Train coach's "Ask the coach" stays separate.** It doesn't open a Coach conversation.

**Other choices.**
- **No thinking setting is sent** on a Coach turn (the Train chat turns thinking down for speed).
  Reading a messy description is where the model's reasoning helps, and a Coach turn isn't streamed.
  This also keeps `generate_turn` independent of the thinking settings the `coach-on-train` branch
  is changing.
- **Busy means every attempt was rate limited, overloaded or unreachable.** That stores the
  `gemini_busy` error and gives the message back to the user's limit. A bad key or a bad request is
  an `internal` error and still counts. No key at all stores an error of a new kind,
  `not_configured`, and doesn't count.
- **`spot_builder.py` ports `handBuilder.ts`'s arithmetic** instead of trusting the model with pots.
  `apps/web/src/lib/handBuilder.fixtures.json` (18 hands) is checked by both a Python and a TS test.
  A spot is saved the way Solve saves a clicked-through hand, so "Open in Solve" (Phase 4) replays it.
- **`describe_spot` takes three more preflop lines than the spec** for preflop questions:
  `unopened`, `facing_open` and `facing_three_bet`. The spec's three lines all describe finished
  preflop action, which leaves no way to ask "should I open A5s from UTG?".
- **The model gets the backend's assumptions too.** Defaults the backend fills in (100bb, a 2.5bb
  open, a 3x 3-bet, a 2.2x 4-bet) are added to the card's assumptions even if the model forgot to
  list them.
- **A pasted hand history** (`attached_spot`) is used as it is. Only the user's seat and cards come
  from the model, and a card says "read from your hand history".
- **The spot card's payload** carries `hero_position` and a one-line `summary` beyond the spec's
  fields. The summary is how the card is shown to the model in later turns.

**Evaluation (2026-11-04, `gemini-3-flash-preview`):** 65% exact on the first run, then **80%
(41 of 51)** after these fixes, and **84%** after the suits check below. Still short of the 90% target, so the Coach isn't ready for anyone
outside the team.
- **Who raised preflop is worked out from the seats.** In a finished heads-up line the opener is
  always the seat that acts first preflop, so `describe_spot` no longer takes `aggressor`. The model
  often left it out.
- **A street that is just two checks** is put in the right order if the model lists them backwards.
- **The prompt and tool descriptions now say:**
  - list every action, checks included ("checked to me", "check-raised");
  - who acts first after the flop;
  - when to use a preflop-decision line;
  - include every stated fact (stack depth, turn and river cards);
  - never invent suits for the user's hand.
- **The scorer accepts a describe_spot call that comes back with a question** (`asks` cases).

Remaining misses:
- Suits: invented suits ("As2s" for "A2s"), and the opposite, dropping suits the user gave.
- Facts left out: a turn card, the stack depth, the hand.
- A missed check before a check-raise.
- An action that never happened.
- Guessing a position instead of asking.
- Two genuinely ambiguous texts.

**Then the suits check: 84% (43 of 51).** `spot_builder.keep_only_written_suits` keeps the two
exact cards of the user's hand only if the user wrote both, in any form ("Ah", "A♥", "ace of
hearts", "AsAd"), in any message of the conversation. Otherwise the hand becomes its type
("As2s" becomes "A2s"), and `describe_spot` tells the model so. Invented suits can no longer
reach the solver. `normalize_card` also reads suit symbols now ("Q♠").

Two of that run's misses were the model sending a string where an object belongs. `spot_builder`
had crashed on that, which the user would have seen as a broken tool. It's now a question for the
user.

Left:
- An action that never happened (twice).
- A board card misread ("7d" as "Id") or left out (twice).
- Guessing a position instead of asking.
- One ambiguous text.

Runs vary from one to the next, so judge a prompt change on more than one run. The default model in
`app/coach.py` on `main` (`gemini-2.5-flash`) answers 404 for new keys. The eval used
`coach-on-train`'s model list via `GEMINI_MODEL`.

---

## 2026-11-04 — The Coach page (Ask mode), Phase 1: conversations, the daily limit, no Gemini yet

Status: **proposed**. Spec: `docs/coach.md` (design in `docs/coach/mockup/`).

**What.** A new Coach page where a user describes a spot in plain words and gets the solver's
answer, explained. Phase 1 is the backend foundation only: the `coach_conversations` and
`coach_messages` tables (migration `0004`), the `/coach/conversations` and `/coach/usage`
endpoints, the daily message limit, and a background runner that stores a fixed placeholder reply.
No Gemini, no tools, no UI yet.

**The LLM exception.** `docs/plan.md` says "rule-based parser first, not LLM-first", and the Train
coach above only explains facts the app already computed. The Coach goes further: Gemini reads the
user's own description of a spot. That's a deliberate exception, made safe by the spec's core rule
(§1): **the solver decides and the Coach explains.** Gemini turns words into a spot through a tool,
the backend builds every card and every number from tool results, and anything the solver can't
answer goes into a box labeled "General advice · not from the solver". The structure enforces that
labeling; it doesn't rely on the model's prose.

**Choices in Phase 1 that depart from or add to the spec.**
- **The package is `app/ask_coach/`, not the spec's `app/coach/`.** `app/coach.py` is already the
  Train coach, and the unmerged `coach-on-train` branch is still editing it, so renaming it now
  would conflict. The URLs are the spec's (`/coach/conversations`, `/coach/usage`); they share the
  `/coach` prefix with the Train coach's `POST /coach` and `/coach/chat`, without overlapping.
- **Migration number.** Built as `0003`, renumbered `0004` when `lesson_progress` (`0003`) reached
  `main` first.
- **429 body.** The spec's `{ used, limit }` is the whole response body, not FastAPI's usual
  `{"detail": ...}`, so the frontend can read it directly. 409 and 404 keep `{"detail": ...}`.
- **`GET /coach/conversations/{id}` also returns `id` and `title`.** The phone's top bar shows the
  title (§9), so a direct link doesn't need a second request.
- **`attached_spot` is checked against the `Spot` schema now and kept in the `user_text` payload**,
  ready for Phase 2 to use instead of the model's reading of a pasted hand history (§4.1).
- **A turn lost to a restart** is reset to `error` (with an `error` message, so the UI can offer
  Try again) when the conversation is read, listed, or sent to, if it has been busy and untouched
  for 5 minutes.
- **The limit** was a separate `COACH_DAILY_LIMIT` counted from stored messages. Phase 2 replaced
  it with the Train coach's limit (see the Phase 2 entry above).

---

## 2026-11-05 — The coach as a streamed chat, and the Drill's "Ask the coach"

**What.** `POST /coach/chat` (`apps/api/app/coach.py`, `routes/coach.py`): the same grounded coach as
`POST /coach` below, but the answer streams (Server-Sent Events) and the learner can ask follow-ups.
The Drill's answer screen gets an "Ask the coach to explain" box (`components/CoachChat`) with three
suggested questions and a text box. `POST /coach` and the lessons' coach are unchanged.

**Why one coach, not two.** A Drill hand fits the existing `CoachContext` (the hand, the board, what
the learner chose, the solver's most frequent action, and an explanation computed from the solver),
so the Drill reuses the same facts prompt, sign-in, limiter and provider. `lib/coach.ts` builds that
context from a Drill spot; the whole solver mix goes into `explanation`, because a mixed strategy
has no single "correct" action and the model must be able to say so.

**Rules kept.** The solver decides, the model explains, from the given facts only. The coach never
dead-ends: when the model isn't configured, is over the limit, or fails before its first word, the
reply is the app's own explanation (`{"fallback": reason}` then that text as the one delta), and the
UI says so in the same words as the lessons. Only a break *after* words have started is an error
(`{"error": true}`; the UI keeps the partial answer's absence and offers to try again). Each chat
message counts against the hourly and daily limits, so a conversation uses several: raise
`COACH_PER_HOUR` if 20 feels tight. The server keeps no conversation; each call carries the history
(at most 12 messages, opening with the coach's answer).

**Speed and reliability on the free tier** (found by running it against the real service, which the
entry below says hadn't happened yet):
- Measured against a real free key (not guessed): the wait was Gemini's queueing and silent "thinking",
  not the answer. `gemini-3-flash-preview` with `thinkingLevel: "minimal"` returned its first word in
  1.3s (2.3s with default thinking); the `-latest` aliases took 17-59s or failed "high demand".
  `GEMINI_THINKING_LEVEL` defaults to `minimal` (`default` leaves the model alone); a model that
  rejects it (HTTP 400, e.g. `flash-lite-latest`) is retried without. Streaming then shows words as
  they come.
- Model names go stale, and the old default died: `gemini-2.5-flash` and `-flash-lite` now answer
  404 "no longer available to new users". `DEFAULT_MODEL` is now a list, fastest first:
  `gemini-3-flash-preview, gemini-3.1-flash-lite, gemini-3.5-flash-lite, gemini-flash-lite-latest`.
  Preview models can be retired too: if the log shows 404s, set `GEMINI_MODEL` from AI Studio's list
  (`GET /v1beta/models` with your key lists what it can use).
- Free-tier models are often "high demand" (503) or just slow. `GEMINI_MODEL` is a comma-separated
  list tried in order; a stuck model is dropped after 10s of silence, and after 25s in all the app's
  own explanation is shown instead (the learner never waits longer). 404 and 429 also move on to the
  next model; a bad key does not. Every failed attempt is logged with the provider's reason.
- Local-dev traps that look like coach bugs: the API needs `SUPABASE_URL` (the same project URL as
  the web app's `VITE_SUPABASE_URL`) or every sign-in check crashes into a 500 the browser reports as
  "couldn't reach the server"; and a python.org Python with no root certificates fails the sign-in
  check with `CERTIFICATE_VERIFY_FAILED` (a 503). Fix with
  `SSL_CERT_FILE=$(python -c 'import certifi;print(certifi.where())')`. Docker images are not affected.

**Not done.** The lessons' coach still uses the one-shot `POST /coach` (no streaming, one question);
moving it to `/coach/chat` is a small change. No saved conversations, no "describe a spot in words"
coach (the mockup in the design review), no leak finder.

**Tests.** `apps/api/tests/test_coach_chat.py` (25, no network: conversation shape and limits, every
fallback, the limiter, the stream cutting off, and Gemini's streaming transport through
`httpx.MockTransport`: model list, retry rounds, the thinking setting). Web: `CoachChat.test.tsx`,
`coachApi.test.ts` (SSE parsing across chunk boundaries), `coach.test.ts`, and the Drill's keyboard
guard (Space/Enter typed into the coach must not skip the hand).

## 2026-11-05 — Train tab: the AI coach (Gemini free tier, grounded, with a fallback)

**Status:** proposed.

**What.** Under every answered lesson question there is an "Ask the coach" panel: three quick
questions and a free-text box. `POST /coach` (`apps/api/app/coach.py`, `routes/coach.py`) sends a
model the learner's question plus the **facts the lesson already computed** (hand, board, what they
chose, the right answer, and the explanation derived from the solver's frequencies or the range
data). The system prompt says to use only those facts, never invent numbers, say so when the facts
don't cover a question, and treat instructions inside the question as data. **The solver and lesson
data decide what is right; the model only explains.**

**Provider.** One small interface (`CoachProvider.generate`), implemented for Gemini's REST
`generateContent` (`x-goog-api-key` header, system instruction, 20 s timeout). Chosen because it has
a free tier with no card; swapping provider is a new class, not a rewrite. Settings are environment
variables: `GEMINI_API_KEY` (unset = coach off), `GEMINI_MODEL` (default `gemini-2.5-flash`),
`COACH_PER_HOUR` (20 per user) and `COACH_PER_DAY_TOTAL` (800 across users). **Caveat: model names
and free-tier limits change. I could not verify the current model or quota against Google's docs
(the pages I could read describe a newer API and a newer model name), so the default may need
changing to whichever Flash model AI Studio shows; set `GEMINI_MODEL`.**

**Never a dead end.** If there is no key, the model errors or times out, or the user is over their
limit, the response is still 200 with the app's own explanation and `source: "fallback"` plus a
reason, and the panel says why. The limits are in memory on the one server process (a restart
resets them): a free-tier guard, not billing control. Sign-in is required, so the shared quota is
spent only by real accounts.

**Privacy.** Only the question, the hand, the board and the lesson text are sent to the provider:
no email, user id or other account data. A free tier may use requests to improve the provider's
models; nothing sent is private.

**Tests.** `recommendNext` and the Up next card in `lessons.test.ts` / `TrainPage.test.tsx`; `apps/api/tests/test_coach.py` (21, no network or database: grounding, injection text
stays in the user turn, every fallback path, both rate limits, input limits, the Gemini request and
response shape against a fake server) and the panel's states in `TrainPage.test.tsx`.

**The lesson guide ("Up next") is rules, not the model, on purpose.** The Train hub's top card
(`recommendNext` in `lib/lessons.ts`) picks the first lesson you haven't finished, else the weakest
finished lesson under 80% right (shown with your score), else sends you to the Drill. Choosing from
the fixed course by plain rules means it can't invent a lesson or misreport a score, needs no key or
network, and is fully testable. The model could later phrase the message, but the choice stays
rule-based. It read progress from this browser only at first; it now follows the account (see "Lesson
progress follows the account", above).

**Not done.** Streaming answers, account-level progress, and a live check against Google: it needs a
key, so the coach has not run against the real service. Also: Render deploys `main`, so the coach
does nothing in the deployed app until the Train PR is merged.

---

## 2026-11-04 — Train tab: lessons and the Drill under one tab

**Status:** proposed.

**What.** The fourth tab is now **Train** (`/train`, was Drill). It is a normal in-shell page
(`pages/TrainPage.tsx`) with Lessons, Practice (a card that opens the Drill) and Coming soon
(ranked play, playing different opponents). Nothing about the Drill itself changed: it is still the
full-screen game at `/drill`, rendered outside the shell, with its own X. The X goes to "/", which
returns to the last tab, so a Drill started from Train comes back to Train. The phone shell, tab
bar and tab memory are untouched apart from the tab's id/label/icon (`drill` to `train`) and
dropping the old "the Drill is not a remembered tab" special cases.

**Lessons are data** (`lib/lessons.ts`): reading cards and multiple-choice questions with an
explanation per choice, so adding a lesson needs no UI code. Two exist: "Positions and the button"
and "Pot odds and equity" (content checked against the formulas by `lessons.test.ts`). A lesson is
played at `/train?lesson=<id>`; the query string is what makes the tab bar's "last place in each
tab" return to it. Progress (done, score) started in `localStorage` only; see "Lesson progress follows the account".

**Lesson 3, "Which hands to open" (solver-backed grading).** Ten "folded to you in seat X with hand
Y: raise or fold?" questions (five from UTG, five from the BTN), graded against the repo's reference
opening ranges rather than hand-written answers. The ranges ship as app data,
`apps/web/src/data/open-ranges.json`, written by `apps/api/scripts/make_open_ranges.py` from
`reference_charts.py` (the same pattern as the Drill deck, so it works offline), and
`apps/api/tests/test_open_ranges_data.py` fails if the file drifts from the charts: rerun the script
after changing them. A new lesson step kind, `open` (`lib/lessons.ts`), computes the right answer and
the explanation ("not in the UTG range; it becomes an open from the HJ onward") from that data; the
percentages quoted in the reading cards are computed too. The reference ranges are approximate
(constructed from standard opening principles, not solver output), and the lesson says so.

**Lesson 4, "The continuation bet" (graded by the flop solver).** Six "you raised from the BTN, the BB
called and checked this flop: bet or check?" hands, taken from the Drill's pre-solved deck
(`lib/cbetLesson.ts`; the BTN-in-position, facing-a-check spots, 24 of them). It shows the flop and
your two cards; the answer is the solver's own frequency for that exact hand. Hands are picked from
whatever the deck holds (seeded: three clear bets, three clear checks, alternating), so regenerating
the deck changes the hands but cannot make the lesson wrong. "Bet" merges the three bet sizes; the
explanation gives the bet/check split, the size the solver favors, and the Drill's rule-based
reasoning for the hand (a rule of thumb, as the Drill says). A hand counts as a clear bet or check at
60% or more. Mixed hands (nearer 50/50) are left out of the quiz on purpose, since "one right answer"
would be a lie for them; a later lesson on mixed strategies can use them.

**Not done yet (planned).** The AI coach (a provider-agnostic `POST /coach` in
`apps/api`, starting on Gemini's free tier, with the existing rule-based explanations as the
fallback), the lesson guide, ranked play (rated by decision quality against the solver, not by chips
won, which swing too much), and opponent types (needs node-locking in the solver).

**Tests.** `TrainPage.test.tsx`, `lessons.test.ts`, `test_open_ranges_data.py`, the c-bet lesson's tests in `lessons.test.ts`, and two `App.test.tsx` cases (Drill opened from
Train and back; a lesson is remembered when you leave and return to the tab).

---

## 2026-11-03 — Sheets closing as soon as they open, in development

**Status:** proposed.

**Context.** Reported after the mobile redesign merged: on the phone Solve
board step, tapping a flop slot showed the card picker for a moment, then it
vanished. Only in development (`pnpm dev:web`), so production screenshots
never showed it.

**Cause.** React's StrictMode mounts a component, unmounts it and mounts it
again in development. `BottomSheet` pushes a history entry on open (so Back
closes it) and goes Back over it on close. So the sequence was push, Back,
push. Reproduced in real Chrome: the queued Back is resolved to the entry
*before both* pushes. The reopened sheet saw a pop to a non-sheet entry, read
it as the user pressing Back, and closed. jsdom resolves it differently,
which is why the tests never caught it. Phase 1's guard (ignore pops that
land on a sheet entry) assumed the Back would land between the two pushes.

**Decision.** A closing sheet queues its Back for a moment (`setTimeout 0`)
instead of running it at once. A sheet that opens in that moment cancels the
Back and reuses the existing entry, without pushing. This also covers the card
picker moving straight on to the next card (one sheet closes, the next
opens), which now keeps a single history entry instead of pushing and popping.

**Checked.** A development build in Chrome, before and after: before, no sheet;
after, the picker stays open and picks K♠ then Q♥ through to "Pick the 3rd flop
card". A new test covers a sheet reopening at once (no extra push, no Back).
All 372 tests pass.

---

## 2026-11-03 — Mobile redesign Phase 5: the Library on phones

**Status:** proposed.

**Context.** `docs/mobile-redesign.md` §6: replace `SavedSpotsPage` on phones
with a list of cards and a detail sheet, using the open / rename / duplicate /
delete actions the desktop Library added. This is the last phase.

**Decisions.**
- **One data hook, two layouts.** The list fetch (tagged by account, so a
  previous account's list never shows), search, the All / Preflop / Postflop
  filter and the four actions moved from `LibraryWorkspace.tsx` into
  `pages/library/useLibrary.ts`, unchanged. Each action now returns
  `{ ok, spot? }` or the message to show, and each layout reacts in its own
  way (desktop's table and preview panel are as before). Opening from a
  phone sheet replaces the sheet's history entry, as Solve's steps do.
- **`pages/library/LibraryPhone.tsx`**: search, the filter, and cards (name,
  a green Preflop or amber Postflop pill, "BTN · 100bb · Oct 7", a chevron).
  A card opens its sheet: the pill and name, desktop's description line, a
  150px mini range with "% of hands / combos" or the board cards with "Saved
  setup only. Open it and tap Solve to see the strategy again.", then Open in
  Ranges / Solve, and Duplicate / Rename / Delete. Rename and the delete
  confirmation happen inside the sheet; a duplicate opens the copy's sheet.
- **Cards show only the day** ("Oct 7"), as the mockup does; the sheet keeps
  desktop's fuller "saved Oct 7, 11:00 AM".
- **Signed out**: the bookmark in a circle, "Your saved spots live here",
  and Sign in, which opens the account sheet. Empty: "No saved spots yet.
  Save a chart from Ranges or a setup from Solve."
- **Opening saved spots works on phones now**: a chart lands in Ranges with
  its saved range (Phase 4), a setup in Solve on its first open step, usually
  Ready (Phase 2).
- **Deleted**: `SavedSpotsPage` and its test. What it tested (readable names,
  empty, unreachable vs error, signed out without a request, waiting for auth,
  refetching on an account switch) is in `LibraryPhone.test.tsx`, with the
  cards, search, filter and every sheet action.

**Checked.** Build, lint, 370 tests. Desktop at 1440px pixel-identical to the
Phase 4 build, including the Library signed in with a list and a preview.
Phone screenshots of the list, the detail sheet and the signed-out screen
match the mockup. To get a signed-in screenshot without touching Supabase,
the screenshot build pointed at a fake Supabase address with a fake session in
local storage, and a stubbed API served placeholder spots. Not checked on a
real device.

---

## 2026-11-03 — Mobile redesign Phase 4: the Ranges tab on phones

**Status:** proposed.

**Context.** `docs/mobile-redesign.md` §5: one phone Ranges page built on
`useReferenceChart`, replacing the old Builder / Type in / Import pages that
the desktop redesign deliberately left in place for phones.

**Decisions.**
- **`pages/ranges/RangesPhone.tsx`** is the phone layout: Pick (seat chips,
  "Nobody raised | Facing a raise" with the impossible one disabled, "Who
  raised?" chips, a 40bb | 100bb stack switch), Type it (input plus example
  pills), Hand history (textarea, Read hand, Use an example). No "get chart"
  button: the chart follows the spot (250ms debounce, as desktop). Then the
  spot in words, "Standard chart: a starting point, not a live solve.", the
  range editor, and "40.0% of all hands · 530 combos · edited".
- **Shared with desktop, unchanged:** Pick's derivation, the chart's title,
  the debounced auto-load and the "opened from the Library" handling moved
  from `RangesWorkspace.tsx` into `lib/rangesSpot.ts`; the no-chart and
  failed-request messages into `pages/ranges/ChartProblem.tsx`. Desktop is
  pixel-identical.
- **One range editor on phones**: `components/mobile/RangeEditor.tsx` (Tap |
  Paint, brush row, chart, hand-weight sheet) is now used by both Solve's
  ranges step and Ranges, with a round action button that reloads (Solve) or
  resets to the chart (Ranges).
- **Choices in the URL** (as Phase 1 planned): Pick writes all four of
  `seat` / `before` / `raiser` / `stack`, replacing the history entry rather
  than pushing (a seat change isn't something to go Back through), and Type
  it writes `text`. So the tab bar returning to Ranges finds them as left.
  `before` is the user's choice, not BB's forced "facing a raise", so moving
  off BB restores it, as desktop's derived state does. A pasted hand history
  is too long for the URL and starts over. Changing the mode now keeps the
  other parameters (`RangesPage.setMode`); desktop never has any, so nothing
  changes there.
- **Save** (the action bar's secondary): signed out, the account sheet;
  signed in, a "Save to Library" sheet with a name field (desktop's default
  name). It closes once a save started from it succeeds, and the page says
  "Saved to your Library." **Solve a flop from here** is the primary; while
  there's no chart it says why ("Type a spot first", "Read a hand first",
  "No chart for this spot").
- **Deleted**: `BuilderPage`, `TypeInPage`, `ImportPage`, `RangesPage.css`,
  and `components/SpotBuilder/SpotBuilder.tsx` (only Builder used it), with
  their tests. `SpotBuilder.css` stays, as the spec says: its shared classes
  are imported across the app. Their behaviors are covered again in
  `pages/ranges/RangesPhone.test.tsx`: the assembled spot, edit then save the
  edited range, reset, no-match vs unreachable, signed-out save, typed and
  pasted spots, the Library's saved range, plus the URL state.
- **A Library chart opens here on phones too** (route state `spot`, as desktop);
  the phone Library that sends it is Phase 5.

**Checked.** Build, lint, 363 tests. Desktop at 1440px pixel-identical to the
Phase 3 build: Ranges (Pick with a chart, Type it, Hand history), Solve and
Library. Phone screenshots of Pick and Type it match the mockup. Not checked on
a real device.

---

## 2026-11-03 — Mobile redesign Phase 3: the Solve result on phones

**Status:** proposed.

**Context.** `docs/mobile-redesign.md` §4.5: the phone result screen, replacing
Phase 2's interim one (the old phone result).

**Decisions.**
- **Same content as desktop, laid out for a phone** (`pages/solve/phone/ResultStep.tsx`).
  The headline, the line under it, the mix and the advice all come from
  `solveText.ts` / `strategySummary.ts`, as on desktop. `StrategyResult.tsx` now
  exports `FrequencyBar` and `HandPanel`; the hand sheet *is* `HandPanel`
  (category, combos, a bar per action, advice, "Why?", suit view), with a new
  optional `showHand={false}` because the sheet's title shows the hand. Its
  phone styles are scoped to `.m-hand-sheet`, since desktop's only exist at
  1024px and up. The bar's words stay in its accessible label and the legend;
  at 28px they're not drawn on it, as in the mockup.
- **Top bar title and back arrow**: a page renders `<TopBarTitle>` (via
  `TopBarTitleContext`) to show "← BB's flop strategy"; back goes to Ready.
  Start over is hidden on the result; Save spot (a bookmark) takes its place.
- **Save spot saves the setup**, as desktop does. Signed out, it opens the
  account sheet and says so; saved, the icon fills and disables.
- **Keep exploring** uses desktop's `exploreOptions` and wording. It adds the
  action, then either solves again (you watch it on Ready's Solving view) or,
  when it closes the street, goes to the board for the next card.
- **The chart scrolls on phones now**: StrategyGrid reuses RangeGrid's
  `touch-action: none`, which blocked scrolling over the old phone result too.
  `.m-result__grid` sets it back to `manipulation` (the chart is read-only).
- **"About this solve"** (collapsed): iterations, the exploitability sentence,
  the time-limit note and any bucketing notes, which had no other place here.

**Seen, not changed (desktop):** a sub-second solve says "Solved in 1
seconds" (the number is floored at 1, the plural check isn't). The phone's
own wording (`phoneSteps.solvedIn`) gets it right.

**Checked.** Build, lint, 372 tests (new: the top-bar title and back, the
summary, the hand sheet with category and "Why?", Keep exploring's solve,
and Save signed out and in). Desktop at 1440px pixel-identical to the Phase 2
build, including a full solve to its result with a hand's panel open. Phone
screenshots of the result and the hand sheet match the mockup. Not checked on
a real device.

---

## 2026-11-03 — Mobile redesign Phase 2: Solve as four steps on phones

**Status:** proposed.

**Context.** `docs/mobile-redesign.md` §4.1–4.4: replace the long phone Solve
page with Hand / Board / Ranges / Ready steps, over the same `useSolveSetup`.

**Decisions.**
- **New view, same state.** `pages/solve/phone/` (`SolvePhone` and one file
  per step) replaces the old `SolvePhone` markup; `SolvePage.tsx` is now just
  the layout switch. The pure logic (what blocks each step, raise names and
  sizes, typed-board parsing, accuracy wording) is `phoneSteps.ts`, tested on
  its own. Desktop's error copy (`SolveProblem`) and range auto-load
  (`useAutoLoadRanges`) moved out of `SolveWorkspace.tsx` unchanged so both
  layouts share them.
- **Steps in the URL.** `/solve?step=hand|board|ranges|ready|result`, one
  history entry per step, so Android back walks back through the steps. No
  `?step=` opens on the first step that still needs something, which is how a
  spot from Ranges (hand) or the Library (usually Ready) lands. That landing
  isn't written into the URL: replacing the entry would change its key and
  re-seed the kept-alive Solve. A step change made from inside a sheet (a
  pasted hand jumps to Ready) replaces the sheet's history entry instead of
  pushing past it (`onSheetEntry()`), or Back would land on a dead sheet entry.
- **Raise presets, one deviation.** Facing a raise: 3×, 3.5×, 4× it, per the
  spec. **Opening** (only the big blind to beat): 2×, 2.5×, 3×, since 3–4×
  the big blind would be oversized opens. After the flop: the solver's own
  25 / 75 / 125% of the pot, as desktop offers. The stepper moves 0.5bb.
- **The street being solved isn't entered on step 1** (§4.1 shows only earlier
  streets); actions already logged on it still show and can be undone.
  Seeding a decision after a bet is Phase 3's "Keep exploring".
- **Ranges load on their own once preflop closes** (desktop's hook), which is
  before step 3 is reached, so they're usually ready on arrival. If the
  preflop line isn't charted, the server's reason and each seat's fallback
  problem both show.
- **`RangeGrid` gained `mode` / `onCellTap` / `brush`** (§8). Unset, nothing
  changes. "tap" edits nothing itself and lets the page scroll; "paint" writes
  the brush (0 erases) and takes the drag (`touch-action: none` only then).
  Its phone look is scoped to `[data-mode]`.
- **Cancel** (`useSolveSetup.cancelSolve`) stops waiting, not the server: the
  API can't abort, so the server finishes (and answers "busy" until then) and
  the result is dropped. Solves are numbered so a stale response can't land.
- **No fake progress**: the API reports none, so the bar is indeterminate.
- **Solve tab dot**: while a solve runs, and until its result is opened
  (`SolveBadgeContext`; screen readers hear "solving" / "new result").
- **Result screen is interim**: `?step=result` shows the old phone result
  (chart, notes, details) until Phase 3 builds §4.5.
- **Chip class is `m-chip`**, not `chip`: `DrillPage.css` has a global `.chip`
  whose colors only exist inside the Drill, and it was wiping the chips out.
- The old `SolvePage.test.tsx` (it drove the removed markup) is replaced by
  `phone/SolvePhone.test.tsx`, which ports its behaviors (spot shape, 3-bet
  sizes, folds, paste, narrowing, preflop ranges, prefill, errors) through the
  new flow. **Left in place:** `useSolveSetup`'s redo (`goForward`, the redo
  stack) no longer has any UI on either layout; a deletion candidate.

**Checked.** Build, lint, 367 tests. Desktop at 1440px pixel-identical to the
Phase 1 build (Solve, Solve after a preflop line with ranges auto-loaded,
Ranges Pick and Type it, Library). Phone screenshots at 390×844 in dark mode
match the mockup's steps, raise sheet, card sheet, hand sheet, Ready and
Solving (screenshots used a stubbed API, not the deployed one). Screenshots
caught three real bugs before commit: the Drill's `.chip` clash, the board
step showing a pot of 0 before the flop, and "Narrowed by the the flop".
Still not checked on a real Android device.

---

## 2026-11-03 — Mobile redesign Phase 1: the phone shell

**Status:** proposed.

**Context.** `docs/mobile-redesign.md` §3 and §9's Phase 1: replace the phone
header (logo, tagline, link row, inline sign-in form) with a top bar, a bottom
tab bar and an account sheet, add the shared phone components, and make each
tab remember its state.

**Decisions.**
- **Shell** (`App.tsx`, `components/mobile/`): `TopBar` (sticky, covers the
  status bar; the Phase 0 sticky header is gone with the header itself),
  `TabBar` (fixed, covers the gesture bar), `AccountSheet`, plus `BottomSheet`,
  `ChipGroup` and `ActionBar`. `body` now pads by no top or bottom inset; read
  insets as `--safe-top` / `--safe-bottom` (`index.css`), which prefer
  Capacitor's injected variables over `env()`. The tab bar's icons moved from
  `Sidebar` into `components/NavIcon` (same markup), and sign-in logic into
  `lib/useSignInForm` (used by both `AuthStatus` and `AccountSheet`).
- **Page actions in the top bar**: a page renders `<TopBarActions>` (a portal
  into the bar's slot, `lib/mobileShell.ts`); nothing renders on desktop.
  Solve's "Start over" is the first one. The inline "Reset" stays until Phase
  2 rebuilds the Solve phone page.
- **Account sheet triggers**: the top bar, the signed-out Library (a Sign in
  button on the old notice), and a signed-out Save, wired once in
  `useReferenceChart.save()` via `useOpenAccountSheet()` (null on desktop).
  Solve has no phone Save yet (Phase 3).
- **Per-tab state: Solve is kept mounted, hidden, on phones**
  (`SolveKeepAlive`), not persisted to session storage. Serializing the 25-odd
  pieces of `useSolveSetup` state would be fragile, and Phase 2 needs the
  same thing anyway ("the solve keeps running if the user switches tabs").
  Arriving with route state (Ranges' "solve from here", a Library open) still
  starts a fresh setup from it, keyed by the arrival. To survive a trip into
  the Drill too, the phone shell stays mounted (hidden) under the Drill.
  Ranges and Library are remembered by **route** (each tab links back to the
  path + query it was left on) and scroll position, not component state:
  their phone pages are rebuilt in Phases 4 and 5, which should keep their
  choices in the URL. The Drill's X (`/`) goes back to the last tab on phones.
- **Desktop parity, on purpose**: on desktop Solve still unmounts when you
  leave it, the shell still unmounts under the Drill, and `/` still goes to
  `/solve`. Keeping state across tabs on desktop too would be a one-line
  change in `SolveKeepAlive`, but the redesign's rule is that desktop doesn't
  change, so that's for the team to ask for.
- **Back closes a sheet first**: an open `BottomSheet` pushes a history entry
  (keeping React Router's own state in it), and popping it closes the sheet;
  closing another way goes back over the entry. Pops that land on another
  sheet entry are ignored. (This was meant to make StrictMode's double mount
  in development safe, and wasn't: see the 2026-11-03 "Sheets closing as soon
  as they open" entry.)
- **`SegmentedControl` under 1024px** is now the mobile mockup's touch-sized
  pill (40px items); desktop rules unchanged. It's used on phones by the
  Ranges mode switch and the account sheet.
- **Copy**: the password placeholder says "At least 6 characters", not the
  mockup's 8, because 6 is what Supabase (and the existing form) enforces.
  When sign-up needs email confirmation, the sheet now says so instead of
  closing silently.

**Checked.** Build, lint (no new warnings), 367 tests passing, including new
ones for the shell (tab memory, Solve kept across tabs, the Drill returning
to the last tab, desktop still starting Solve blank) and for each phone
component. Desktop screenshots at 1440px are pixel-identical to the Phase 0
build for Solve, Library, Ranges (Pick) and Ranges (Type it). Phone
screenshots at 390×844 in dark mode match the mockup's shell, account sheet
and simulated safe-area insets. A screenshot also caught a real bug before
commit: the keep-alive compared `pathname === "/solve"`, so `/solve/` rendered
nothing on desktop; it now uses the router's matching (regression test
added). Still not checked on a real Android device (no SDK here): Back closing
a sheet, and the insets.

---

## 2026-11-03 — Mobile redesign Phase 0: the status bar no longer covers content

**Status:** proposed.

**Context.** On Android, content scrolled underneath the status bar (the clock
overlapped "Poker Solver" and the range buttons). `index.html` sets
`viewport-fit=cover` and `body` was padded by `env(safe-area-inset-*)`, but
padding on `body` scrolls away with the page, so nothing kept the status-bar
area covered. The app targets SDK 36, where Android 15+ always draws the app
edge to edge, so this hit every phone. `docs/mobile-redesign.md` §2.

**Decision.** As the spec says:
- `body` drops its top inset and keeps left, right and bottom (`index.css`).
- The phone header (`.app__header`, `App.css`) is `position: sticky; top: 0`
  with a solid `var(--bg)` background, `z-index: 10`, and
  `padding-top` equal to the top inset. That's inside `@media (max-width: 1023px)`,
  and the header only renders under 1024px anyway, so desktop is untouched.
  Scrolled to the top, the header sits where it did before, because the inset
  moved from `body`'s padding to the header's.
- Insets are read as `var(--safe-area-inset-top, env(safe-area-inset-top, 0px))`.
  **No new plugin was needed** for the spec's "what if `env()` is 0 in the
  WebView" fallback: Capacitor 8.5's built-in SystemBars plugin (default
  `insetsHandling: "css"`) already handles it. On Android WebView 140+ it
  passes the real insets through to `env()` and also sets the
  `--safe-area-inset-*` variables. On older WebViews it pads the native view
  itself, so the page never draws under the bar. On a browser the variables
  are unset and `env()` applies.

**Trade-off, knowingly accepted.** Until Phase 1 replaces it with the 56px top
bar (§3.1), the sticky header is the *whole* current header: logo, tagline,
nav and, signed out, the inline sign-in form. That's a lot of a phone screen
staying pinned for one phase. A slimmer alternative (a fixed strip just the
height of the status bar, the header scrolling as before) was offered and
declined in favor of following the spec.

**Checked.** Build, lint, tests. Desktop at 1440px is byte-identical before and
after (headless Chrome screenshots of the production build). A 390px phone
simulation with `--safe-area-inset-top: 40px` scrolled down shows the header
pinned under the status bar where the old build let the form scroll under it.
**Not yet checked on a real Android device**: no Android SDK on the machine
this was done on. The spec's acceptance is to scroll every phone screen to the
bottom on the Android build, with no overlap at the status bar. The Drill is
unchanged (it's `position: fixed` with its own insets and never depended on
`body`'s padding).

---

## 2026-10-21 — Checked against postflop-solver (Rust): same answers, ~20-100x slower

**Status:** proposed.

**Context.** After the speed work and the joint turn + river solve, the open question was how
the solver stands against a mature one, on two things: are the answers right, and is the time
"normal". `postflop-solver` (b-inary; Rust; AGPL-3.0) is the reference open implementation.

**Method.** The same game on both sides (spot, ranges, menus and the harness are in
`services/solver/benchmarks/external/`, with how to build it): Q J 7 3 turn, 100bb deep, BB's flat
range vs BTN's open range, turn = one 50% size + all-in, river = one 75% size + all-in, no sized
re-raises, all 48 river cards, DCFR on both. Their tree is made to match ours by turning off their
auto all-in / merging / donk rules; the two players' EVs sum to the pot in both conventions.

**Correctness: they agree.** OOP's equilibrium game value, which is unique, so it cannot hide behind
tied actions:

| precision (% of pot) | ours | postflop-solver |
|---|--:|--:|
| ~0.5 | 411.82 chips | 412.25 |
| ~0.03 | **412.66** | **412.65** |

The 0.01-chip agreement at tight precision (0.0001% of the pot) is strong independent confirmation
that the joint solve's tree, chance handling, money accounting and payoffs are right (it is the
check the exact self-equivalence tests could not give, because both sides of those share our code).
Root strategy at 0.03%: check 90.6% / bet 9.4% (ours) vs 91.1% / 8.9% (theirs), max frequency
difference 0.46 points, range-weighted per-hand strategy difference 0.010. At the rough 0.5% target the
frequencies differ by 3.7 points; that was noise at near-tied actions (both converge to the same answer).
Iteration counts are the same too (110 vs 130 to 0.5%; 750 vs 700 to ~0.02-0.03%): the algorithm
converges equally fast, so the whole gap below is cost per iteration.

**Time: much slower than a compiled solver.** (laptop, i5-11400H, 6 cores / 12 threads)

| | postflop-solver, 12 threads | postflop-solver, 1 thread | ours |
|---|--:|--:|--:|
| to 0.5% of pot | 0.18 s | 0.92 s | 17.9-19.5 s |
| to ~0.03% of pot | 1.3 s | | 106.6 s |
| per iteration | 1.7 ms | 8.3 ms | 134-146 ms |
| memory | 7.3 MB (3.9 compressed) | | 156 MB peak |

So about **100x slower than their multithreaded run and ~20x slower single-thread**, and ~20x the
memory. Our run does not speed up with more threads (it is single-thread bound: numpy's per-array
passes; limiting BLAS to one thread made no difference, 17.4 s vs 19.0 s), theirs does (5x from 1 to
12 threads). This is a ceiling of numpy, not a tuning gap: a pass over a node's regrets and strategies
here is ~25 separate array operations over (actions x hands) float64 arrays; theirs is one fused SIMD
loop over float32 (or 16-bit) data. The earlier 2.4-4.3x speed-up was real, and this shows how much
room is left beyond what numpy can reach.

**What this means.** Our numbers (seconds to a minute) are fine for a class project and for a local
tool; they are NOT competitive with a compiled solver, and the single-street/joint sizes that fit
within Render's budget are set by this gap. It also reframes the roadmap: a full flop + turn + river
solve takes minutes in a compiled solver (TexasSolver's self-reported benchmark: 172 s for a flop setup), and at this gap would plausibly take far longer here (an extrapolation, not a measurement).

**Options (not decided; each is a real trade).**
1. *Keep Python, compile the hot loop* (numba, or a small Rust/C extension we write ourselves):
   realistic 5-20x on the update/traversal passes; the equivalence tests (frozen reference, exact
   float64) already exist to keep it honest. Adds a build/deploy dependency (numba on Render, or a
   wheel).
2. *Use postflop-solver as the engine behind the API.* Fastest by far, but it is AGPL-3.0: a network
   service built on it must offer its source under the AGPL, and it is unmaintained (development
   suspended Oct 2023; to build today it needed its serialization feature off and two compiler lints allowed). It would also replace
   our abstractions (menus, narrowing, joint sampling) with theirs. A licensing decision for the team,
   not a technical one.
3. *Accept it* and keep tuning in numpy (float32 state, fewer passes): maybe 1.5-2x more.

**Caveats.** One spot, one machine; their threading means the 12-thread ratio flatters them on a
laptop and understates the single-core gap on a server; Render was not measured.

---

## 2026-10-21 — Joint turn + river solve: the first multi-street step

**Status:** proposed.

**Context.** A single-street solve ends where that street's betting ends and treats
the rest as "the board runs out, no more betting". So a turn strategy can't know what
the river will be like (a flush draw that bluffs now because it can bluff again; a hand
that checks now to induce), and a range narrowed by a turn line carries that blind spot
forward (the weakness recorded in the 2026-10-18 chaining entry). The fix is to solve the
streets in ONE game. This is the first step: turn + river together.

**What it is.** `Spot.river` (schema `RiverSpec`: `bet_menu`, `cards`) on a turn board.
A turn line that closes without a fold leads to a chance node (the river card) and then
that card's own river betting, each river card with its own strategies and its own
equity matrix; the answer is still the TURN decision. In `range_cfr.py`: the tree gains
chance nodes, terminals carry the river card, and money is counted across both streets
(a river terminal's contribution is the turn's plus the river's, so payoffs are measured
from the start of the turn throughout). The same level-scheduled pass runs it
(`_Schedule` gets chance steps: a river card multiplies the reach vectors by which combos
can still hold it), river showdowns are grouped by card and evaluated with one matrix
product per card (player 1's win mass is its facing mass minus player 0's from the same
reach, so one matrix per card is stored, not two). The single-street path is unchanged
(bit-identical tests, same speed).

**How it is validated (all exact, in float64).**
1. *No river betting, every card == the plain turn solve.* Enumerating the river card is
   just the turn's runout average done explicitly. Measured over 40 iterations:
   strategies 1e-11, exploitability 5e-13 (test: `test_joint_solve.py`).
2. *Turn already closed, each card == a standalone river solve of that card.* The cards
   are independent subgames, so the joint trainer's strategies on a card must equal a
   standalone river trainer's: 1e-11 over 12 river nodes on each card tested.
3. Money: every terminal's pot is the start pot plus both players' total contributions.
4. The Nash gap equals "best responses minus the pot" in any game that deals every card
   (single street, joint with river betting, joint without): same number to 4 decimals
   (0.0263%).
The tests were mutation-checked: scaling the chance weight by 5%, or letting hands that
hold the river card back into the sum, makes them fail.
5. *Against an independent mature solver (b-inary's postflop-solver, Rust).* On the same turn
   game (same ranges, menus and all 48 river cards) OOP's equilibrium game value agrees to 0.01
   chip at tight precision (412.66 vs 412.65), and root frequencies to 0.46 points. See the
   entry "Checked against postflop-solver" for the full comparison, including that our solver is
   ~20x slower single-thread and ~100x slower than their multithreaded run.

**Two things that went wrong first, and what they changed.**
- *Sampled-card exploitability plateaued near 1% and went negative.* With a SAMPLE of the
  river cards the game is no longer constant-sum: a turn fold ends before any card is dealt
  (weight 1), while a hand that holds sampled cards is dealt fewer of them down the river
  lines. "Best responses minus the pot" then has a floor it can't get below. The convergence
  measure for a sampled solve is now the Nash gap (each player's best response minus what it
  actually gets under the average strategies: `value_under_average`, a new "evaluate" pass),
  which equals the old formula whenever the game IS constant-sum. With it every setting
  (4, 12, 24, all 48 cards) converges: ~0.2% of the pot at 250 iterations, ~0.03% at 900.
- *Sampling distorts the hands that hold sampled cards.* A hand holding a sampled card sees
  fewer river cards, so its river-path value was attenuated against its turn-fold value.
  Each hand's river value is now an average over the cards IT can see (per-hand
  normalization; exactly 1/44 for every hand when all cards are enumerated). Measured against
  the exact answer it cut per-hand strategy error by roughly a quarter at every sample size.

**Sampling the river cards (the approximation).** Enumerating all 44-48 cards is exact but
the tree is every closing turn line x every card x the river's betting. `cards` picks a
sample spread over ranks AND suits (`select_river_cards`: evenly spaced along the live cards
ordered by rank, suit order rotated per rank, so the flush can come in), deterministic. How
close, measured (`benchmarks/bench_joint.py --accuracy`, Q J 7 3, the exact turn root is
check 97.1% / bet 2.9%):

| river cards | max turn-root frequency error | per-hand strategy error (range-weighted) |
|-:|-:|-:|
| 6 | 2.4 points | 0.054 |
| 12 | 1.2 points | 0.039 |
| 24 | 0.9 points | 0.013 |

**Cost (measured, `benchmarks/bench_joint.py`, laptop, Q J 7 3, wide BB-flat vs BTN-open
ranges, turn menu one 50% size with a raise cap of 2; to a Nash gap under 0.5% of the pot):**

| setting | decision nodes | est. memory | ms/iteration | iterations | total |
|---|--:|--:|--:|--:|--:|
| river equity only (no river betting), all 48 cards | 12 | 65 MB | 24 | 55 | 1.7 s |
| river 75% (no sized re-raise), 12 cards | 492 | 65 MB | 47 | 130 | 7.3 s |
| river 75% with one raise, 12 cards | 636 | 82 MB | 76 | 155 | 12.5 s |
| river 75%, 24 cards | 972 | 130 MB | 129 | 130 | 17.4 s |
| river 75%, all 48 cards (exact) | 1,932 | 258 MB | 229 | 155 | 39.1 s |

Memory scales with the number of hands as well as nodes. The default turn menu (3 sizes,
raise cap 3) has 131 closing lines; with the default river and 12 cards that is 4,548 decision
nodes and ~460 MB (refused at the 350 MB budget), and with all 48 cards 17,796 nodes and
~1.8 GB. Hence small turn menus. Render: the measured single-street ratio is about 4x this
laptop (a wide flop that takes ~3.3 s here took 13.0 s warm there; see the speed entry), so a
12-card, no-re-raise joint solve (~7 s here) should take roughly 30 s there. That is an
ESTIMATE: no joint solve has run on Render. The larger settings may still pass the 100 s time
budget and come back `converged: false`.

**The API (`POST /spots/solve`).** `river` on a turn spot. `bet_menu` defaults to one 75%
size and no sized re-raise (`DEFAULT_RIVER_MENU`); `null` means no river betting; `cards`
defaults to 12 on the server (`JOINT_DEFAULT_CARDS`). The game is SIZED BEFORE anything is
built (`estimate_joint_size`: exact node counts per closing line, since a size that no
longer fits collapses to all-in; a memory model measured against tracemalloc, ~8-18% above
the real peak) and refused with a 422 naming what it would take and what to shrink if it
exceeds `JOINT_MEMORY_BUDGET_BYTES` (350 MB, under Render's 512). A joint solve needs a turn
board (422 otherwise); an invalid river menu is a 422 (`river.bet_menu: ...`). The response
gains `joint` (null otherwise): `river_cards` used, `river_cards_total`, `exact`,
`river_bet_menu`, `closing_turn_lines`. "Why?" notes and hand categories are skipped (they
are written for one street's equity). `/spots/narrow` ignores a river request: narrowing is
about this street's own line.

**Not done.**
- *No UI.* Nothing in the app sets `river`, and nothing displays `joint` (the type is in
  `lib/api.ts`).
- *Turn + river only.* A flop solve with the turn and river after it would put a chance node
  inside a chance node (every turn card x every river card x betting on each street); that
  needs card sampling at both streets and is the real next step toward a full-hand solve.
- *One river menu per solve* (not per line), and no per-node custom trees.
- *Render hasn't run one.* The cost estimates are laptop numbers and the ~4x factor is the
  single-street one (measured).
- *Range chaining doesn't use it yet.* `/spots/narrow` still narrows from a single-street
  solve, so the weakness in the 2026-10-18 entry (narrowing by a rarely played line) is not
  fixed by this alone; a joint solve is the tool that could fix it, and wiring that in is a
  separate step.
- *Memory could roughly halve* with float32 regret storage (not done; it would end the exact
  float64 equivalence tests).

---

## 2026-10-21 — Solver speed: 2.4x to 4.3x faster, answers unchanged

**Status:** proposed.

**Context.** Asked to make the solver as fast as possible, learning from the
open-source solvers. Profiled first (cProfile, then per-phase timers), because
the obvious guess (terminal matrix products) was only part of it, and wrong
about what came next.

**What the open-source solvers do, and what applies here.** Read directly from
b-inary's `postflop-solver` (Rust; `src/game/evaluation.rs` and its README),
the reference open implementation: DCFR with gamma = 3 (not the paper's 2);
showdown and fold values in O(hands) with sorted hand strengths and per-card
running sums plus inclusion-exclusion for blockers; f32 storage; multithreading;
merging isomorphic turn/river deals. Of those:
- *Applied:* gamma = 3 (and beta = 0.5, found by sweeping, below); the
  inclusion-exclusion blocker counting (for the "how much opponent weight am I
  facing" half of terminal values).
- *Not applicable as-is:* the sorted-strength showdown. Our model values a
  street as "the rest of the board runs out, no more betting", which needs the
  pairwise equity matrix (a hand's showdown value depends on the runout, not one
  strength); the matrix product is the cheaper form of that. It would apply to a
  river street, which is already the fastest.
- *Not done:* f32 regret storage (it breaks the exact-equivalence test below;
  untried bandwidth gain), isomorphism (ranges break suit symmetry), threading
  (the dependency chain is sequential; BLAS is already threaded locally and
  deliberately single-threaded on Render).

**What was changed** (`services/solver`):
1. The game tree is built once, as flat records. The original rebuilt a frozen
   `BettingRoundState` for every visit of every node on every iteration.
2. One matrix multiply per pass for ALL terminals (it was ~150 matrix-vector
   products), sharing a column between terminals that share an opponent-reach
   vector (the fold and call under one decision).
3. "Mass I'm facing" by per-card sums and inclusion-exclusion: O(combos), not the
   second half of the matrix product.
4. Every node's regrets, strategy sums and strategies live in contiguous
   per-player arrays (one row per action; a node owns a run of rows), and each
   pass is planned once (`_Schedule`) and run level by level: reach vectors,
   values and the whole DCFR update are a few array operations per level, not
   ~25 numpy calls per node. Python function calls per 60 iterations on the wide flop
   (measured with cProfile): about 740,000 to 2,600.
5. The equity matrix (`equity.py`): all runouts scored in blocks
   (`evaluator.evaluate_seven_boards`, with quad/trip/pair detection by a
   carry-save counter instead of an (N,4,13) tensor), dead hands handled by
   sentinel scores instead of per-comparison masks, per-pair denominators by one
   matrix product. 1.7s to 0.9s on a wide flop. A small LRU cache keyed by
   (board, both combo lists), bounded to 64 MB, so re-solving the same spot
   (another bet size, one more action, reopening a saved spot) skips it.
6. DCFR discount parameters 1.5 / 0 / 2 to 1.5 / 0.5 / 3, from a sweep
   (`benchmarks/sweep_dcfr.py`) over eight realistic spots at fixed iteration
   counts. On the wide flops (the slow case) it reaches a given precision in up
   to a third of the iterations (K72r: 0.65% by 80 iterations vs 2.0%; A83r 0.83%
   vs 1.38%; monotone 0.46% vs 0.68%; T98 0.54% vs 0.92%), level on the turn and
   the 3-bet pot, marginally behind on a river at under 80 iterations and equal
   by 120.

**Measured** (`benchmarks/bench_trainer.py`, a laptop, cold start, to under
0.5% of the pot as `/spots/solve` does; setup + training, seconds):

| spot | original | now |
|------|---------:|----:|
| flop K72r, BB defend vs BTN open (494x469 combos) | 10.9 | 3.3 |
| flop QJ7 two-tone, BB flat vs BTN open | 3.8 | 1.6 |
| turn QJ73 (flush), BB flat vs BTN open | 2.0 | 0.7 |
| river K7294, BB flat vs BTN open | 1.7 | 0.4 |

Per training iteration on the wide flop: 51 ms to 19 ms. Run-to-run noise on this
laptop is about +/-15%. The bet-menu cost table in the entry below was
re-measured: default menu 6.3s to 2.2s, four sizes 10.3s to 5.4s, raise cap 4
12.7s to 5.0s.

**Why the answers are unchanged (how this was made safe).**
`services/solver/tests/reference_range_cfr.py` is a frozen copy of the
pre-optimization trainer, and `test_range_cfr_matches_reference.py` holds the real
one to it in layers:
- *float64 end to end in both*, the algorithm must agree to ~1e-9 on eight spots
  (flop, two-tone, turn, river, closed-form river, seeded bet, custom menu, and a
  pair given as a label in one range and as specific combos in the other). Measured:
  strategies 1e-10, regrets 1e-8, exploitability 1e-14.
- *as shipped (float32)*: every terminal's value against the reference's own
  per-terminal products; and the new trainer's strategies measured by the
  REFERENCE's exploitability code (same strategies, two independent evaluators:
  they agree to 1e-5 or better).
- the equity matrix and the evaluator each against the original algorithm,
  exactly (`test_equity.py`, `test_evaluator.py`).
This also explains why strategies in the shipped float32 runs are not bit-for-bit
the original's: at near-tied actions a 1e-7 rounding difference steers which of two
equal options a hand mostly takes (a measured 0.14 difference at one deep raise
node, 0.002 averaged over the whole tree; exploitability agrees to 0.015%).
The first version of this test compared strategies directly in float32 and had to
be replaced: it was testing luck, not the algorithm.

**One behaviour change found along the way.** `posterior_ranges` collapses a hand
type's combos back to one weight when they agree. Its tolerance was absolute (1e-3);
narrowed weights aren't normalized (a rarely taken line scales everything to ~1e-4),
so an absolute tolerance erased real suit differences on exactly those lines. It is
now relative to the hand's own heaviest combo.

**Not done, and where the time goes now** (wide flop: ~0.9s setup, ~19 ms per
iteration of which about 5 ms is the matrix multiply and facing counts, the rest
array arithmetic over the level-batched tree): f32 regrets (bandwidth), an
adaptive schedule for the exploitability checks (they run every 25 iterations and
overshoot the target by ~12 on average), and a faster pairwise-comparison loop in
the equity matrix (~0.5s of the 0.9s, a numpy floor at ~3 ns per pair).
`/spots/solve` and the Drill deck script need no change; the deck, solved with the
old trainer, was not regenerated.

---

## 2026-10-21 — Custom bet sizes: the first piece of custom noding

**Status:** proposed.

**Context.** The bet menu (25% / 75% / 125% pot / all-in) and the raise cap (a
bet plus 2 raises) were module constants in `betting_round.py`, so every
solve, saved spot and the Drill shared one fixed tree. Custom noding, a
full-hand solve, and saved/practice spots that remember how they were solved
all need a solve to take a description of its tree. This is the smallest real
step: the sizes and the raise cap.

**Decision.**
- `betting_round.BetMenu` (frozen dataclass): `sizes` (fractions of the pot,
  ascending, at least 1% apart, 0.05 to 5.0, 1 to 5 of them) and
  `max_aggressive_actions` (1 to 5). All-in is always available on top. A
  `BettingRoundState` carries its menu through every transition, so nothing
  else in the solver needs to know which menu is in use; `RangeSpotConfig`
  gets `bet_menu`. `BET_SIZE_MENU`, `MAX_AGGRESSIVE_ACTIONS` and the other
  constants stay, as the default, because the Drill deck script and
  `hand_notes` read them.
- **Action names.** The default menu keeps `bet_small` / `bet_medium` /
  `bet_large`, so every saved result, the Drill and the UI are unchanged
  (a menu spelled out as 0.25/0.75/1.25 is still the default, tested).
  Any other menu names a size by its percentage: `bet_33`, `bet_200`. A name
  always says how big it is, and two menus can't give the same name different
  meanings.
- **Where it lives.** `Spot.bet_menu` (new, optional, schema `BetMenu`), so a
  saved spot can carry it. `null` means the default, so every existing spot and
  request is unchanged. `/spots/solve` and `/spots/narrow` both honor it; a
  recorded bet on the street is bucketed onto the *custom* sizes (disclosed in
  `bucketed_actions` as before); the response reports `bet_menu`
  (`is_default`, `sizes` by action name, `max_aggressive_actions`) so a client
  can label and order the actions. An invalid menu is a 422 that says why.
- **Not for custom menus:** the "Why?" notes and hand categories (their rules
  and bet-size arithmetic are written against the default names) are left out
  of a custom-menu solve rather than describing the wrong sizes.

**What it costs (measured, not guessed; these are the pre-speed-up numbers, see the entry above for the current ones):** `apps/api/scripts/compare_bet_menus.py`,
K♠7♥2♦ flop, 100bb, BB flat range vs BTN open range, to under 0.5% of the pot,
on a laptop:

| menu | seconds | precision |
|------|--------:|----------:|
| one size, 33% | 1.8 | 0.47% |
| two sizes, 33 / 75% | 3.3 | 0.47% |
| default, 25 / 75 / 125% | 6.3 | 0.43% |
| three sizes, 33 / 66 / 100% | 7.2 | 0.39% |
| four sizes, 25 / 50 / 100 / 200% | 10.3 | 0.46% |
| default, raise cap 2 | 3.0 | 0.47% |
| default, raise cap 4 | 12.7 | 0.40% |

Time grows roughly linearly with the number of sizes and roughly doubles with
each extra raise allowed. Render's free tier was assumed to be about 10x slower than a laptop
(later measured at about 4x for a single-street solve, see the speed entry), so four sizes or a
raise cap of 4 would reach or pass its 100-second budget there and may come back
`converged: false`; the schema's limits (5 sizes, cap 5) are
deliberately generous and the time budget is the real guard.

**A note on all-in.** All-in is always in the tree. With a lot behind, a
polarized range will simply jam rather than use a mid-size bet, so a custom
size only matters when stacks make it a real choice (a closed-form check of a
custom size against theory isn't possible deep, which is why the tests check
the mechanics, sizing, the cap, naming, equivalence with the default, and
convergence instead).

**Not done yet.** No UI control: nothing in the app sets `bet_menu`, and the
chart's colours and labels (`lib/strategySummary.ts`) only know the default
action names, so a custom-menu response would render with blank cells until a
bet-size control brings that work with it. Saved spots carry the field but the
Solve page's save/open doesn't round-trip it yet. Raise sizes are the same set
as bet sizes (no separate raise menu), and sizes are per solve, not per street
or per node: per-node trees are the next step toward a full-hand solve.

---

## 2026-10-20 — Hand categories and "Why?" on live solves

**Status:** proposed.

**Context.** `docs/desktop-redesign.md` §7.4: the Solve result's
hand panel should say what a hand is ("Top pair, strong kicker") and
offer a "Why?". `drill_analysis.py` already classifies hands and writes
rule-of-thumb reasons, but only offline, for the Drill deck.

**Decision.** `POST /spots/solve` returns `hand_categories` and
`hand_reasons`, built by `app/hand_notes.py` from the same classifier and
`explain()`, so there's one source of truth. The equity inputs come from
the trainer's own matrix (`RangeCfrTrainer.combo_equities`), so nothing is
recomputed: about 16ms on wide flop ranges. Both fields are optional for
clients and normalized to `{}` in `solveSpot`, because Render deploys
separately from the web build.

**Limits.**
- Flop only, because `describe_hand` handles exactly three board cards.
  Extending it to the turn and river is the natural follow-up, and it
  needs its own tests so the Drill's wording doesn't drift.
- Facing a raise or a jam, the categories still come back, but "Why?" is
  left out: the price bullets need the bet size, which the bet menu alone
  doesn't give there.
- A 169-type label's category is what most of its live combos are, since
  suits can differ (one AKs combo may be a flush draw).
- The same honesty note as the Drill: the numbers are computed, the
  sentence is a rule of thumb, and the UI says so.

---

## 2026-10-20 — Library: spot names, rename and delete

**Status:** proposed.

**Context.** `docs/desktop-redesign.md` §6.4 / §7.1–7.3: Saved was a
dead end, with rows that all read alike and no way to open, rename or
delete one.

**Decision.**
- **API.** `Spot.name` (optional, at most 120 characters).
  `PATCH /spots/{id}` takes `{"name": ...}`, trimmed, 1–120 characters,
  and returns the updated spot. `DELETE /spots/{id}` returns 204. Both
  require auth and act only on the caller's own rows. A missing id,
  someone else's spot, and an ownerless pre-auth row all get the same 404,
  so the API never confirms that another user's spot exists. Ownerless
  rows stay untouchable.
- **No `name` column.** The spec asked for a nullable `SpotRow.name`
  column plus an Alembic migration. Saved spots are stored whole as JSONB
  (`SpotRow.data`), and nothing queries by name: Library search is
  client-side. A column would be a second copy of the value that every
  write must keep in sync. So the name lives in `data` like every other
  `Spot` field, and rename rewrites it there. `created_by` is a column
  because `GET /spots` filters on it. If a server-side search or sort by
  name is ever needed, add the column then.
- **Phones.** As with Ranges and Solve, phones keep the original Saved
  list unchanged (the no-visual-change-under-1024px rule). The table,
  preview, open, rename, delete and duplicate are desktop only.
- **Open** passes the spot as route state. Duplicate is client-side: a
  `POST /spots` of the spot with " (copy)" added to its name, and the
  server assigns the copy a new id, owner and date.

---

## 2026-10-20 — Desktop Solve: one state hook, two layouts; how "Save spot" stores a hand

**Status:** proposed.

**Context.** Phase 4 of `docs/desktop-redesign.md` redesigns Solve for
desktop. Phones must not change, and `SolvePage` was ~1,100 lines of state
and markup together.

**Decision.** Everything above the old `return` moved, unchanged, into
`pages/solve/useSolveSetup.ts`. `SolvePage` calls it once and renders
either the original phone markup (byte-identical, checked by diff and by
screenshot) or `SolveWorkspace` at >= 1024px. Both layouts read one state,
so resizing across the breakpoint keeps a half-built hand. Desktop-only
additions to the hook are things the phone page never reads: `solve()`
callable without a form event (returns whether it solved), `lastSolved`,
solve timing, `loadedRanges` (each seat's last loaded range and where it
came from), `preflopClosed`, `decisionPosition`, `autoLoadRanges`,
`setupAsSpot`.

**How a saved Solve setup is encoded** (`setupAsSpot`, for Phase 5's
"open in Solve"). The setup is saved, not the result. Clicked-through
hands store every street's actions in order (each `BettingAction` carries
its `street` and `size_bb`), `effective_stack_bb` as the **starting**
stack, `pot_bb` as the pot entering `current_street`, the board, and both
ranges. Replaying the actions from the starting stack rebuilds the hand.
A setup read from a hand history has no earlier-street log, so it stores
only the current street's actions (at most OOP's check) and
`effective_stack_bb` as the stack at the decision. Phase 5 tells the two
apart by whether there are preflop actions. This differs from
`/spots/solve`'s request, where `effective_stack_bb` is the stack entering
the street, but a saved setup isn't a solve request.

---

## 2026-10-20 — Four destinations: Solve, Ranges, Library, Drill

**Status:** proposed (the spec's §3 asks the team to confirm the mobile half).

**Context.** `docs/desktop-redesign.md` §1: Builder, Type in and Import were
three tabs for one feature (get a preflop chart and edit it), and the nav
had six entries.

**Decision.** Four routes: `/solve`, `/ranges` (Builder, Type in and Import
merged, `?mode=pick|type|paste`, no mode meaning pick), `/library` (was
Saved), `/drill`. The old routes redirect (`/` → `/solve`, `/saved` →
`/library`, `/type-in` → `/ranges?mode=type`, `/import` →
`/ranges?mode=paste`), so links and bookmarks still work. This applies at
every width, which is the redesign's one exception to "nothing changes under
1024px": a route can't exist on desktop only without keeping two IAs. The
phone nav shows four links, and Ranges gets a small mode switch on phones,
styled like Solve's existing toggle. The default route is now Solve, not
Builder. Rejected alternative: keep the old routes on phones and merge only
on desktop, which means two sets of routes to maintain.

**Interim.** Until Phase 3, `/ranges` renders the unchanged old pages under
the switch.

**Update, same day (Phase 3) — phones keep the old pages.** The spec's §6.3
says to delete `BuilderPage` / `TypeInPage` / `ImportPage` once the merged
Ranges page exists, and to drop the "Get reference strategy" button in
favor of auto-loading. Both would visibly change phones, and the
redesign's hard rule (§2.1, and the user's explicit instruction) is that
nothing changes visually under 1024px. The user chose to keep phones as
they are. So the merged page (`RangesWorkspace`) renders at >= 1024px
only, and under that `/ranges` keeps the three old pages under the mode
switch. To avoid three-plus-one copies of the same logic, the fetch /
editable-range / save state machine moved into `lib/useReferenceChart.ts`,
used by all four. The old pages' markup is untouched, since their status
copy differs slightly from page to page and sharing it would change phone
text. Revisit if the team later wants the merged page on phones too: it
would need a single-column layout, and the old pages could then go.

---

## 2026-10-19 — Swipe Drill, first slice (`/drill`)

**Status:** proposed (built on the `swipe-drill` branch, not yet tried on a device).

**Context.** `docs/plan.md` (on `plan-swipe-drill`) picked a mobile-first
practice mode: a card with a board and your hand, swipe to act, scored against
the solver. Its first design point was pre-solved spots, since a live solve
takes seconds to ~90 s.

**Decision.** `apps/api/scripts/make_drill_deck.py` solves BB (defend range) vs
BTN (open range) on 12 varied flops with `RangeCfrTrainer` (all under the
0.5%-of-pot target) and writes `apps/web/src/data/drill-deck.json`. One solve
gives every flop decision, so each board yields three card types: BB first to
act, BTN facing a check, BTN facing a bet (size drawn by how often BB bets it).
Per board and type, one hand is drawn by range weight and one is the most
mixed of 12 drawn (so the deck isn't all obvious spots). 72 spots, shipped as
app data: the drill needs no API and works offline. `DrillPage` deals 15 per
session. Left = fold/check, right = call, up = bet/raise (then a size picker);
buttons and arrow keys do the same on desktop.

**Grading** (`lib/drill.ts`). A choice is "best" if the solver plays it >= 40%
of the time or it is the solver's top action for that hand (a flat 34/33/33
mix shouldn't mark everything wrong), "good" (half credit) at 10-40%, a miss
below. After every answer the full mix is shown.

**Update, same day — game mode and a purple look.** `/drill` now renders
outside the app shell (`App.tsx`: `/drill` is its own route, everything else is
`Shell`): full screen, no header or nav, an X back to the app, a start screen
with the best score (localStorage), and a summary. Own purple theme, identical
in light and dark mode on purpose (a mode you enter, scoped under `.game`; the
playing cards force white faces because the app-wide tokens flip in dark mode).
Position is the headline: a large "You BB" badge with "Out of position" /
"In position", plus chips for who owes what ("BTN bets 1.4bb", "BB checked to
you"), pot and depth. Swipe zones brighten and the card tints as you drag, a
finger swipe throws the card off-screen before grading, controls sit at the
bottom for thumb reach, and feedback is a full-width verdict then the solver's
mix (bars use the Strategy chart's colors, your pick bold, the solver's top
action starred). Bet sizes stay 25/75/125 (the solver's menu); 33/66/100 was
considered and deferred pending the team.

**Update, same day — the card is a felt table.** The white card read as a
generic UI card rather than a poker scene, so the swipeable area is now a
purple felt oval with a padded rail, and the board and hand sit directly on it
(the playing cards keep white faces and a small shadow). Purely visual; the
swipe, tint, and throw-off behavior is unchanged.

**Update, same day — choosable table color (drill only).** A "Table color"
picker on the start screen: Purple (default, the brand color), Midnight
(near-black, silver accent), Ocean, Emerald. Four curated themes rather than a
free color picker, because each is tuned for text contrast (fills that carry
white text use separate `--g-btn-*` tokens) and a free picker invites
unreadable combinations. Drill-only on purpose: the drill is a mode you enter
with its own look; recoloring the whole app would fight the light/dark tokens
and every other screen. Only the scene changes — verdict green/amber/red, the
solver-bar colors and the white card faces are constant, so a color's meaning
never depends on the theme. Remembered in localStorage (`drill.theme`).

**Update, 2026-10-19 (later) — swiping removed, settings cog, pot on the
table, bet sizes in bb.** Swiping is gone: every legal action is a button
(Fold/Check/Call, then each bet or raise size), which also removes the hidden
two-step "swipe up then pick a size" and puts the size on the button where it
can be read. The name is now "Poker Drill" (the route is still `/drill`).
A settings cog (top right, all screens) opens a bottom sheet with the table
color (moved off the start screen) and a "Show bet sizes as" choice. The pot,
the number every size is judged against, moved from a small chip to the middle
of the table, large, with the faced bet under it. Bet and raise buttons show
the amount in bb with the % of pot small, or the reverse (setting, default bb):
`actionAmountBb` reproduces `betting_round.py`'s arithmetic (bet = fraction of
pot; raise = call + fraction of the pot after calling, shown as "raise to"). The
25/75/125 fractions are duplicated on the frontend and must follow the solver's
`BET_SIZE_MENU` if it changes (bet menu still unchanged).

**Update, 2026-10-19 (later) — "why" explanations (option 1).** After each
answer the feedback screen explains the solver's favorite play. Built offline in
`apps/api/app/drill_analysis.py` and shipped as `analysis` on every deck spot:
hand category and draws, board texture, equity against the opponent's whole
range (from the same exact equity matrix the solver trains on, recomputed in the
script), the hand's percentile within the player's range, whole-range equity and
action frequencies on the board, and the pot-odds price when facing a bet. Rules
turn those into bullets (value bet / semi-bluff / bluff / pot control / call /
fold), and a close mix gets an explicit "this is close" note rather than an
invented reason. **Honesty:** the numbers are computed, but the sentence linking
them to the action is the standard poker rationale chosen by rules — a
description of the mix, not something derived from the solver (which only outputs
frequencies) — and the UI labels it a rule-of-thumb summary. Writing the tests
caught a real wording bug (it could say "equity is below the price" when it was
above), now fixed and covered. Not done: per-action EVs (needs the trainer to
expose action values; would make the "why" much stronger), sizing reasoning
(why 25% vs 75%), blockers, AI-written text.

**Update, same day — the "why" is a tap-to-open row.** Shown in full it pushed
the mix and the Next button down a screen; it is now a single collapsed row ("Why
Bet 4.1bb (75%)?") that drops open in place (native `<details>`, so no JS state,
accessible by default, nothing navigates away) and is closed again on every new
hand. Opening it scrolls the new text into view.

**Limits.** Flop only, single-raised pot, 100bb, BB vs BTN. Ranges are the
repo's approximate reference charts, so "correct" means correct against those
ranges. Not yet done: saved scores, more decks,
turn/river cards. The Add-to-Home-Screen manifest and icons were added so the
web build installs as a home-screen app.

**Update (2026-10-20): iPhone build and haptics.** The drill runs natively on an
iPhone via the Capacitor iOS project (`ios-app` merged in; free Apple ID signing,
so the install expires after 7 days and needs a rebuild). Haptics are now an
opt-in toggle in the drill's settings, off by default (`drill.haptics` in
localStorage): `@capacitor/haptics` success/warning/error taps in the native apps,
the Vibration API in a browser that has it. Turning it on plays a sample tap.
Default-off is deliberate (it was always-on for Android web before). Local Xcode
signing edits (team, bundle id) are not committed.

---

## 2026-10-18 — 3-bet / 4-bet ranges and loading ranges from the preflop line

**Status:** proposed.

**Context.** Postflop solves started from per-seat guesses: "load BB's typical
range" is a single-raised-pot range whatever actually happened preflop, so a
3-bet pot was solved with the wrong ranges for both players. The existing
defend charts are one combined continue range (call + 3-bet) with no split.

**Decision.** `preflop_ranges.py` adds, for each of the nine pairs the defend
charts cover (100bb only), the defender's 3-bet range, the opener's call and
4-bet ranges against it, and the defender's call range against a 4-bet; the
defender's flat range is *derived* (defend chart minus 3-bet) so the existing
charts stay the single source of truth. `POST /spots/preflop-ranges` reads a
preflop line and returns both players' ranges by role (open+call, 3-bet pot,
4-bet pot); the Solve page's button calls it with the clicked-through preflop
action. Constructed by principle, as the existing charts are (the user chose
this over importing a source or solving preflop), and labeled approximate.

**Why a line-reading route instead of more `reference-strategy` charts.**
`reference-strategy` answers "what range for ONE seat in this exact Spot";
a postflop solve needs the pair of ranges that are consistent with each
other, and which seat gets which range depends on the whole line. The
invariants (3-bet within defend, calls and 4-bets within the open range,
disjoint) are tested so a hand-edited range can't give a player hands they
couldn't have reached that node with.

**Limits.** 100bb only; no limped or 5-bet pots; one weight per hand (no
mixed frequencies, so a hand is either always 3-bet or never); not solver
output. Frequencies were sanity-checked (3-bets 3-12%, 4-bets 2-3%, openers
continue 42-62% of their range vs a 3-bet), not validated against a solve.

**Testing note.** `pytest apps/api` normally needs Postgres, but tests that
don't touch the database run fine without it:
`DATABASE_URL=postgresql+psycopg://x:x@localhost:5432/x pytest --noconftest
tests/test_preflop_ranges.py tests/test_solve_route.py ...` (the engine is
lazy; `--noconftest` skips the session fixture that runs Alembic).

---

## 2026-10-18 — Range chaining, step 1: `posterior_ranges` + `POST /spots/narrow`

**Status:** proposed (backend only; no UI yet).

**Context.** The open question in `docs/plan.md`: a later street's range
was whatever the user painted or loaded (often a full preflop range on the
river), not a consequence of what each player did earlier.

**Decision.** Chain single-street solves with a Bayesian update, not a joint
solve. `RangeCfrTrainer.posterior_ranges(line)` multiplies each combo's
prior weight by its average-strategy probability for every action that
player took along `line`, then rolls combos up to 169-type labels (plain
average, same as `label_strategies`). Weights are not renormalized, so they
stay in [0, 1] like a painted range. `POST /spots/narrow` (`app/solve.py`'s
`narrow_ranges`) takes the `/solve` contract, but the current street's
actions are the *line to narrow on* (a closed street: bet + call, check +
check; a fold is rejected as the hand is over). It solves that street from
its start, because seeded `prior_history` actions are never trained and so
would contribute no update. It returns `ranges` per position (labels under
1e-4 dropped), plus the solve's `exploitability_pct`/`converged`.

**Honest limits.** No backward induction: a street's strategy doesn't
account for what it sets up on the next one, so this is not equal to a full
multi-street solve. Action sizes are bucketed onto the menu (disclosed in
`bucketed_actions`). The posterior is only as precise as the street's solve:
calling `narrow_ranges` directly measured 0.75 and 0.23 against the exact
0.8 and 0.2 at the 0.5%-of-pot stop; the solver-level test at 300
iterations is within 1%. Costs one full solve of the street.

**Update, same day — combo-level ranges.** A `HandRange` key can now also
be a specific combo (`AhKh`), which overrides its label's weight for that
combo only (`{"AKs": 1, "AhKh": 0}` = AKs minus the heart combo). No shape
change to the schema (still `dict[str, float]`, so saved spots and the
generated TS types are untouched apart from the doc comment), but the
solver now reads them (`combos.expand_range`), and `posterior_ranges` emits
combo keys wherever a label's combos differ by more than 1e-3 (blockers,
flush draws) instead of averaging them back into the label — averaging
would throw away exactly the information chaining exists to keep. A label is
only collapsed when all its board-live combos are present, so a combo the
prior excluded is never resurrected. `/spots/narrow` also returns
`line_probability` per position (posterior mass / prior mass): measured on
a 7h2h9c flop, BB's 75%-pot bet had probability ~0 because the equilibrium
checks almost everything, and the "range" returned was numerical noise —
the UI must warn on a low value before chaining it. Also tightened
`label_to_combos`, which had accepted `Ah` as AA. Strategy *output* is
still per label; per-combo strategies are the next piece.

**Update, same day — suit editor in the grid.** `lib/rangeCombos.ts` mirrors
the solver's key rule on the frontend (label weight first, combo keys
override; `setComboWeight` re-encodes compactly — back to one label key when
all combos agree, otherwise one key per live combo and no label key).
`RangeGrid` reads everything through it: cells shade by mean combo weight,
a corner dot marks a partly-filled hand type, the combo count is exact, and
a whole-hand toggle/paint wipes that hand's per-suit edits (it previously
would have ignored them). A "Suits" toggle puts the grid in select mode: a
tap opens `components/ComboEditor` (4×4 suit grid; board-blocked combos
greyed via `deadCards`, which `SolvePage` passes). It sits below the grid
for now; moving it into a phone bottom sheet / desktop side panel is the
next step. Not yet checked on a device.

**Update, same day — suits in results, narrowing in the UI, tap-highlight fix.**
Three things reported from the phone, fixed together:

- *Suits weren't visible in a solve.* `RangeCfrTrainer.combo_strategies()` and
  the `/spots/solve` response's `combo_strategy` now carry per-combo
  strategies, but only for hand types whose suits differ by more than 0.01 in
  some action (everything else is already in `strategy`; measured 48 rows /
  8.7 KB on a wide two-heart flop, where A♥K♥ — the nut flush draw — bets 6%
  and its sibling combos never, which the AKs average of 2% hid).
  `StrategyGrid` shows the tapped hand's suits (`SuitStrategy`, same 4×4
  layout as the editor via `lib/rangeCombos.ts`'s `comboSlots`), each colored
  by its own mix, board-blocked combos greyed. `solveSpot` normalizes a
  missing `combo_strategy` to `{}` for an older backend.
- *No way to load narrowed ranges.* `SolvePage` step 3 has a "Narrow ranges by
  the flop (and turn) action" button when the target street is the turn or
  river, in click-through mode with every earlier street closed
  (`lib/chaining.ts`). For each earlier postflop street in order it POSTs
  `/spots/narrow` with that street's own board, pot, stack and recorded
  actions and the current ranges, and carries the result into the next
  street. It refuses to apply a line either player takes under 1% of the time
  (the server's `line_probability`) and says why, leaves ranges untouched on
  any failure, and has Undo. A 404 from an API older than the web build is
  reported as "server doesn't support narrowing yet". Paste mode has no
  earlier-street actions, so it never offers it.
- *Everything looked purple after a tap.* `index.css` had `button:hover`
  repainting every button with the accent color; on a touchscreen :hover sticks
  to the last tapped element, so a tapped grid cell turned purple whatever its
  state, and the just-tapped brush looked inactive. Hover is now gated on
  `@media (hover: hover)`, grid and suit cells keep their own shade on hover
  (`--cell-bg`), and the "hand open in the suit editor" ring is neutral
  (`--text-strong`), not the accent.

**Update, same day — trimming the narrowed range's tail.** Reported from the
phone: after narrowing, the grid said "8.7 combos" yet the solve showed far
more hands. Both were true: the grid's count adds weights up (a narrowed range
is hundreds of hands at small weights), while the solve charts every hand with
any weight at all. Measured on wide ranges on a K♠7♥2♦ flop, "BB bets 75%, BTN
calls" leaves BB with 416 entries, 110 of them under 1% weight. So
`/spots/narrow` now drops every hand under 2% of the range's own heaviest
hand (`solve.py`'s `_trim_tail`; relative, because narrowed weights aren't
normalized — a rare line scales a whole range down) and reports what it
removed in `trimmed` (measured: 124 of those 416 entries gone for 0.98% of
BB's weight; 99 of BTN's for 0.25%). The page says how many hands were
dropped. `RangeGrid`'s summary now reads "8.7 combos (weighted, across 312)"
whenever weights are fractional, so the two numbers can't be confused. Chosen
over leaving the tail in because a full multi-street solve will need pruning
anyway (the tail compounds across chained streets); the threshold is a
constant (`TRIM_BELOW_FRACTION_OF_MAX`) to tune against real solves.

**Update, same day — "the solve jams too many hands" (investigated, three fixes).**
Reported on the phone: BTN facing a 2bb bet into 12.5bb on Q♠J♥7♥3♥ (flush
just arrived), after narrowing both ranges by a flop of check / BTN bets 2bb /
call, jammed a lot of hands (65s 95% all-in, K9o, Q9o...). Reproduced exactly
from the reference charts (BTN `btn_open_100bb`, BB `bb_defend_vs_btn_open_100bb`;
same 392/131 hand-type counts as the phone). Findings, measured:

- The turn spot itself is fine: with the FULL ranges BTN folds 8%, calls 59%,
  raises 12%+19%, and never jams (65s: raise medium 57% / large 40%, all-in 0%).
  The jamming came from the narrowed range.
- The narrowed range came from a line the equilibrium barely plays: on that
  flop BTN's 2bb bet (bucketed to 25% pot) is taken by 3.4% of its range
  (`line_probability`), and the hands that take it are mostly leftover mixing
  (24 hand types sit at 0.5-5% bet_small, the noise floor of an average
  strategy) rather than a coherent betting range. Our 1% guard let it through;
  the guard is now 10% (`chaining.ts`'s `MIN_LINE_PROBABILITY`), with a message
  that says why. The narrow step now refuses lines like this one.
- The result chart overstated junk hands: 65s's "95% all-in" was one combo
  (6♠5♠) at ~1% of the top hand's weight, drawn like a core hand, and the
  headline averaged hand TYPES equally (37% all-in) where the range-weighted
  share is 23%. `StrategyGrid` now takes the solved `range`: hands fade by
  how much of the range they are and say so when tapped, and `overallMix` is
  weighted by `handMass` (combos' worth in the range).
- Bug in the suit view: it drew suits that aren't in the range as if they
  played the hand's strategy (and said "every suit plays the same"). They are
  now marked "not in the range".

Still true and not fixed: a narrowed range is only as good as the street
solve's rarely-reached nodes, and the average strategy there is noisy;
chaining by a line the equilibrium plays often (BB's check-check here is
~59%) is reliable, a rare line is not. A full multi-street solve would not
have this problem, which is another reason it is the real fix.

**Not done yet.** Previously: the UI step ("use narrowed range" feeding the next
street), and running `pytest apps/api` against Postgres (none available this
session; `narrow_ranges` was called directly).

---

## 2026-10-07 — Click-through builder: each seat posts its own blind (corrects "Decision 2" below)

**Status:** accepted.

**Context.** Reported on the Solve page: UTG vs BB, UTG's "Call" cost 0.5bb
instead of the real 1bb. The earlier heads-up simplification (the entry
"SolvePage's click-through hand builder", Decision 2) always made the
in-position player the small blind (0.5bb posted, first to act), which is
only true for SB-vs-BB. For any other pair the in-position seat was credited
a blind it never posted, so its call was 0.5bb short and the pot too small.

**Decision.** `lib/handBuilder.ts`'s `preflopContext` models the real
blinds (0.5/1bb) for whichever two seats are picked: each starts with only
its own seat's blind; blinds posted by seats *not* in the hand are dead money
already in the pot (the other seats are assumed folded); the earlier seat in
preflop order (UTG … BTN, SB, BB) acts first; a call must match at least the
big blind. The big blind's option still follows a limp, but only when the
other player really is the BB.

**Consequences.** Pots entering the flop are 0.5bb larger than before for
pairs where SB isn't in the hand (e.g. BTN vs BB limp/check: 2.5bb, not 2bb)
— that dead small blind is what real 6-max solvers include. Pasted hand
histories are unaffected (they read the real pot).

---

## 2026-10-07 — Hardening /spots/solve for Render's free tier: one solve at a time, a time budget, single-threaded BLAS

**Status:** accepted — shipped in PR #22, measured on Render afterward:
a wide-range river solve went from no response in 5+ minutes to **16s**,
and the deep wide-range 4bb/96bb flop (the worst case) to **90s, fully
converged** (175 iterations, 0.46% of the pot) — under the 100s budget
and the phone's 150s timeout. That's ~10x slower than a laptop, exactly
what 0.1 CPU predicts, so the extra slowdown was the thread
oversubscription and/or pile-up these fixes address (Render's logs were
never checked, so which of the two isn't pinned down).

**Context.** Right after the new solver deployed (PR #21), a wide-range
flop solve from the phone hit the app's 150s timeout ("couldn't reach the
API"). Measured against the deployed API: that flop, and even a wide
*river* (1.6s locally), never returned within 5 minutes. Render's free
plan gets 0.1 CPU, but that alone predicts ~16s for the river, not 300s+
— so something pathological. Leading suspects: numpy's BLAS spawning one
thread per *host* core inside a 0.1-CPU container (a well-known
oversubscription slowdown); abandoned solves piling up (the server keeps
computing after the phone gives up — this session's own timing tests
overlapped with the phone's solve); or running out of the 512MB.

**Decision.** Three mitigations, each worth having regardless of which
suspect is confirmed:
- `apps/api/Dockerfile` sets `OPENBLAS_NUM_THREADS`/`OMP_NUM_THREADS`/
  `MKL_NUM_THREADS=1`.
- `solve.py` runs one solve at a time (a non-blocking lock); a second
  request gets an immediate 503 ("busy"), which `lib/api.ts` maps to a
  `busy` result and `SolvePage` explains — instead of solves piling up
  and all slowing down.
- `solve.py` stops training at `MAX_SOLVE_SECONDS = 100` (headroom under
  the phone's 150s timeout) and returns what it has, with
  `converged: false` and the real `exploitability_pct`; `SolvePage` says
  the result is rougher than usual. This gives up the earlier
  "iteration-based, so reproducible across machines" property *only*
  when the budget is hit — and says so in the response.

**Consequences.** A deep wide-range flop on Render may still come back
unconverged even with all three — the free tier is genuinely ~0.1 CPU.
If it does after the logs confirm what was happening, the remaining
levers are: more solver optimization (batching terminal products), a
paid instance, or running solves on a desktop locally (the professor's
guidance was that mobile doesn't need full speed). Check Render's logs
for `solved in ...` lines to see real times before choosing.

---

## 2026-10-07 — The solver is now range-vs-range Discounted CFR with exact equity; the Monte-Carlo trainer was producing noise

**Status:** accepted — shipped 2026-10-07.

**Context.** A real solve on a physical device (BB vs BTN, 4bb pot, 96bb
stacks, flop) reported BB jamming ~85% of the time — absurd. Reproduced
locally with the same reference-chart ranges (BB's 85-label defend range,
BTN's 82-label open range — ~500 concrete combos each) and measured, not
guessed: at the production setting (`DEFAULT_ITERATIONS = 4000`),
`postflop_mccfr.py` reported AA jamming 70%, J9s 84%, K6s 8%. Raising
iterations moved those toward sane values (K6s: 8.1% → 1.4% → 0.3% at
4k/40k/200k) but still hadn't converged at 200k (7.5 min locally). A
narrow, fully-converged control (overpair + air vs. a villain who never
folds → correctly ~99% check) proved the betting/payoff math was right:
the cause was the trainer sampling *one* hole-card combo per player per
iteration, so each of ~500 combos was only visited on the rare
iterations chance picked it — at 4,000 iterations, a handful of visits
each, far too few for regret matching to settle. No iteration count both
fixed that and stayed fast.

**Decision.** Replace Monte-Carlo hole-card sampling with the standard
range-vs-range approach every serious open-source solver uses (checked:
TexasSolver, opensolver, the DCFR paper):
- `services/solver/src/poker_solver/equity.py` (new) precomputes an exact
  hero-combo × villain-combo equity matrix per board — every runout
  enumerated (990 on the flop, 44 on the turn), never sampled. Sampling
  was tried and rejected on measured error (~4% worst-hand equity error
  vs the whole opposing range even at 500 runouts — shared runouts don't
  average out). Shared-card pairs are NaN, never 0.
- `evaluator.py` gained `evaluate_seven` (single-pass 7-card) and
  `evaluate_seven_batch` (numpy, a whole range at once, packed-int
  scores) — cross-checked for exact equality against the brute-force
  `evaluate_best` on every category's edge cases plus 18,000+ random
  hands. Took the exact flop matrix from impractical to ~2s.
- `range_cfr.py` (new) trains every combo of both ranges at every node on
  every iteration, weighted by reach probability, with terminal values
  from the equity matrix. **Discounted CFR** (alpha 1.5, beta 0, gamma 2)
  rather than the CFR+ the plan specified: measured head to head on the
  bug scenario, DCFR reached 1.1% of the pot in exploitability at 100
  iterations (CFR+: 2.4%) and 0.35% at 200 (CFR+: 1.2%).
- `apps/api/app/solve.py` trains until exploitability is under 0.5% of
  the pot (`TARGET_EXPLOITABILITY_PCT`), checked every 25 iterations,
  capped at 250 (`MAX_ITERATIONS`) — replacing `DEFAULT_ITERATIONS`.
  Iteration-based, not wall-clock, so results reproduce across machines.
  The response now carries `exploitability_pct`, shown on `SolvePage`.

**Results, same scenario.** AA jam 70% → 0.6%, J9s 84% → 0%, K6s 8% → 0%;
AA now plays a sensible mixed strategy (check 31%, bet small/medium/large
16/28/24%). Closed-form river theory (33 bluff-shoves 20%, KJo calls
80%) is hit to within 0.2% at 100 iterations; the old trainer needed
20,000 and a ±5% test tolerance. Local time to 0.5% of the pot with
those wide ranges: deep flop ~12s, two-tone flop ~8s, turn ~4s, river
~2s (old trainer: ~9s on every street, for noise).

**Also found and fixed along the way:** `BettingRoundState.initial`
recorded a seeded `prior_history` without applying it, so since the
generalized-seeding change (entry below) a solve started after a seeded
*bet* had wrong pot math — calling it cost nothing. It now replays the
history (`test_betting_round.py`'s seeded-bet regression tests).

**Consequences.** `postflop_mccfr.py` (and `kuhn_spike.py`) are no
longer used by `apps/api` — kept intact as a known-good reference for
now, real deletion candidates. Render's CPU is still much slower than a
laptop, so a wide-range deep flop can still take a while on the phone;
that's now a hosting limit on a correct answer, not an algorithm
producing a wrong one. If it's still too slow after deploying, profile
first: terminal matrix-vector products are ~half of training time
(memory-bound), and batching an opponent node's terminal children into
one matrix product is the next optimization; Rust (per `CLAUDE.md`'s
escape hatch) only after that, on profiling evidence.

---

## 2026-10-07 — BUG (fixed): a slow solve on the phone eventually blacked out the whole screen

**Status:** fixed 2026-10-07 — root cause confirmed, see "Resolved" below.

**Symptom, as reported.** On a physical Android device, running a solve
via the new click-through builder: the solve "was taking a while" (the
already-known phone/Render slowness below), and **eventually the whole
screen turned black and never showed the solve result** — not a
graceful error message, an actual blank/black render with nothing to
interact with. Separately but possibly related: solves on the phone are
still taking 1+ minutes, "not even a remotely quick solve."

**On the speed complaint — not new, still unresolved.** This is the
same issue tracked in this file's 2026-10-07 `DEFAULT_ITERATIONS`
entry and the session that produced it: Render hosting measured ~14x
slower than local dev hardware for a solve, and the user explicitly
declined the one free algorithmic lever (lowering `MAX_AGGRESSIVE_ACTIONS`)
because it conflicts with wanting the solver to eventually cover more
than single-raised pots. Nothing about today's click-through-builder
work changes solve cost — confirming it's still slow on the phone isn't
a regression, just a reminder this is still genuinely unsolved.

**On the black screen — root cause not confirmed, but one concrete,
verified gap found while documenting this.** `apps/web/src/lib/api.ts`'s
`solveSpot` on **this branch (`handhistory-to-solve`) has no explicit
`connectTimeout`/`readTimeout`** on its `CapacitorHttp.request` call —
confirmed by reading the file directly. The fix for exactly that gap
already exists, written and tested, on a **separate, unmerged branch**:
`fix-solve-client-timeout` (commit `c0217e9`, "solveSpot: set an
explicit client-side timeout long enough for a real solve" —
`connectTimeout: 20_000`, `readTimeout: 150_000`), reported in an
earlier session as giving a premature "Couldn't reach the API" without
it. That branch was never merged before `handhistory-to-solve` was cut,
so today's branch regressed back to having no explicit timeout at all.
**This should be merged in regardless** — it's a real, already-diagnosed
gap — but it may not fully explain *this* symptom: that earlier bug
was a fast, clean failure (a prompt "network-error" message) from a
timeout that fired too *early*, not a long hang ending in a blank
screen with no error shown at all. Worth checking tomorrow whether
merging it changes anything about the black-screen case specifically,
rather than assuming it's the same bug.

**Other hypotheses for the black screen itself, untested, worth
checking before writing a fix:**
- **No React error boundary exists anywhere in this app** (confirmed by
  inspection — grep for "componentDidCatch"/"ErrorBoundary" turns up
  nothing). If anything throws while rendering the solved result (e.g.
  `StrategyGrid`, or the new `bucketed_actions` list in `SolvePage.tsx`,
  hitting an unexpected shape in a very-late response), React unmounts
  the tree with no fallback UI — which would plausibly look exactly like
  "the whole screen turned black" against this app's dark theme, and
  would explain "never showed me the solve" (data came back, something
  broke rendering it) rather than a transport failure. Check `adb
  logcat` captured at the time of a repro for a JS exception/stack
  trace — that would confirm or rule this out directly.
- The phone's screen locking/timing out during a 60s+ wait, and Android
  suspending or killing the WebView's renderer process in the
  background — also consistent with "turned black," and also checkable
  via `adb logcat` (look for a renderer-process-gone / WebView crash
  line) or by deliberately keeping the screen awake during a repro to
  see if the symptom still occurs.

**Consequences.** Next session: merge `fix-solve-client-timeout` into
`handhistory-to-solve` (or `main`) regardless, since it's a confirmed
real gap either way. Then reproduce the black screen specifically with
`adb logcat` running, to tell these apart rather than guessing — an
uncaught render exception and a killed renderer process need completely
different fixes (an error boundary vs. something about how the long
wait is handled), and treating one as the other would waste a session.

**Resolved 2026-10-07:** the no-error-boundary hypothesis, with an exact
trigger. Timed the deployed API directly with the same wide ranges: the
solve *did* complete (~64s, HTTP 200) — but the live backend's response
had no `bucketed_actions` field, because that `solve.py` change was only
on the local, undeployed branch. The phone's build of `SolvePage.tsx`
unconditionally read `outcome.data.bucketed_actions.length` → TypeError
mid-render → with no error boundary, React unmounted to a blank (dark)
screen. Fixed three ways: `lib/api.ts`'s `solveSpot` normalizes a missing
`bucketed_actions` to `[]` at the one place responses are parsed (a
regression test in `api.test.ts` reproduces the old backend's exact
shape); a new `components/ErrorBoundary` wraps every route in `App.tsx`,
so any future unexpected response shape degrades to a visible "Something
went wrong / Try again" instead of a black screen; and the
`fix-solve-client-timeout` branch's explicit `connectTimeout`/
`readTimeout` was re-applied to `solveSpot` (with a test asserting
both). Confirmed on the device afterward — the next solve rendered a
result. The general lesson, recorded in `LiveSolveResponse`'s comments:
Render deploys separately from the web build, so the frontend has to
tolerate a backend that's behind it.

---

## 2026-10-07 — SolvePage's click-through hand builder: real actions/sizes, not the fixed menu; blinds assumed at 1/0.5

**Status:** accepted — shipped 2026-10-07.

**Context.** The user's own words: "I think we need to add functionality
ui wise that splits the different streets, also the pot size being auto
to 100 makes no sense along with the stack behind being 33 we need to
change those values and allow the bet size from the raiser and the call
to be auto added along with the blinds assuming they are 1/2 for now...
I think we should be able to click through the hand to get where we want
then solve when we so desire." The previous `SolvePage` had one flat
form: a single "already checked" checkbox plus typed-in `pot_bb=100`/
`effective_stack_bb=33` defaults with no connection to any real action.
Directly unblocked by the same day's other entry (seeding a solve from
any non-terminal action prefix, not just a check) — the builder needs
that generalized contract to be useful for anything beyond a single
check.

**Decision 1 — real actions, not the engine's fixed menu, during
setup.** `lib/handBuilder.ts`'s `BuilderAction` records real bb sizes
("raises to X" total-this-street semantics, matching
`parseHandHistory.ts`'s existing SET-not-ADD convention) rather than
`bet_small`/`bet_medium`/`bet_large`/`all_in`. Only the *target* street
(wherever "Solve" would act) gets submitted to `/spots/solve` at all —
`apps/api/app/solve.py` already only reads `current_street`'s entries,
so earlier streets' actions exist purely for this screen's own pot/stack
bookkeeping and never leave the browser. The backend's own bucketing
(the other 2026-10-07 entry) is what approximates a real size onto the
fixed menu at solve time, disclosed via the response — the builder
doesn't duplicate that logic.

**Decision 2 — preflop is heads-up-simplified, not 6-max-accurate.**
Modeled as exactly the two chosen positions, OOP posting 1bb (acts last
preflop, first postflop) and IP posting 0.5bb (acts first preflop, last
postflop) — the same heads-up relationship real two-handed poker has,
reused rather than inventing a separate "who's SB" picker. This sidesteps
genuinely modeling 6-max preflop action order for an arbitrary 2-of-6
position pair, which the user's own "assume blinds are 1/2 for now"
framing explicitly invited as a simplification. One real rule
preserved: the small blind completing (calling) does not close
preflop action — the big blind still gets an option (check, closing, or
raise) — `computeStreetState`'s `isCompletingBlindCall` case, covered by
`handBuilder.test.ts`.

**Decision 3 — gate progression on closing, not on card count alone.**
Picking board cards (unchanged `CardPicker`/text toggle) only *requests*
how far to walk; `summarizeHand` actually stops at the first earlier
street that folded or never closed, and that's what the UI keys "which
street is live" off of (`components/StreetActions/StreetActions.tsx`
renders the stopped-at street live, closed-and-passed streets as plain
history, and shows one blocked message for the very next street rather
than hiding everything). A fold on any street ends the hand outright —
no later section renders, and "Solve" stays disabled.

**Consequences.** Two setup modes now coexist on `SolvePage`: "Click
through the hand" (new, now the default) and "From a hand history"
(unchanged, the pre-existing paste shortcut) — kept as genuinely
separate state rather than merged into one model, since a pasted hand
history already tells you pot/stack/board directly and re-deriving that
through a click-by-click replay would be pure overhead. No legality
engine beyond turn-order and street-closing rules enforced client-side
(e.g. no min-raise checking) — the backend's own `_replay_street_actions`
remains the final authority on whether a submitted action is actually
legal, same as it would be for a pasted hand history.

---

## 2026-10-07 — Bet-size menu resize, and letting a solve start from any point (not just a check)

**Status:** accepted — shipped 2026-10-07, both decisions below.

**Context.** Real device testing of `SolvePage` surfaced two concrete
complaints. First, the locked bet-size menu (check / 33%/66%/100% pot /
all-in — see the 2026-09-30 entry below) reads as arbitrary and was
explicitly rejected ("that stupid thing it is at"). Second, `solve.py`'s
seed contract — `current_street.actions` must be empty or exactly one
check from `positions_in_hand[0]` — only lets a solve start on an
untouched street, which blocks the real target: a click-through hand
builder where you walk through actual betting (including bets/raises)
and can solve from wherever you stop. Both are needed together: the
builder needs an arbitrary seed point to be useful, and bucketing a real
bet size onto 33/66/100 was already an awkward three-way split — a
cleaner, more legible menu matters more once real bets start getting
bucketed onto it instead of just a single opening check.

**Decision 1 — new menu.** `services/solver/src/poker_solver/
betting_round.py`'s `BET_SIZE_MENU` changes from `(0.33,"b33"),
(0.66,"b66"),(1.0,"b100")` to `(0.25,"bet_small"),(0.75,"bet_medium"),
(1.25,"bet_large")` (plus the existing `"all_in"`). Descriptive labels,
not percentage codes, since they're user-facing now (the hand builder,
`StrategyGrid`'s legend). `legal_actions`/`apply` already read the menu
generically (`for frac, label in BET_SIZE_MENU`) — the engine itself
needs exactly one constant changed. Ripples: `test_betting_round.py`'s
and `test_postflop_mccfr.py`'s menu-collapse tests are tuned to the old
numbers (e.g. `effective_stack_bb=33` chosen because 33%-pot exactly
equalled the stack — redo with `effective_stack_bb=25` for the same
trick against `bet_small`, and recompute the closed-form β*/c* for the
new shove size); `StrategyGrid.tsx`'s `ACTION_ORDER`/`ACTION_COLOR_VAR`/
`ACTION_LABEL` maps (keyed `b33`/`b66`/`b100` today); every doc naming
"33%/66%/100% pot" as the locked menu (`CLAUDE.md`, root `README.md`,
`docs/plan.md`, `services/solver/README.md`, `solve.py`'s own
docstring).

**Decision 2 — generalize the seed contract.** Replace the "empty or one
check" special case in `apps/api/app/solve.py`'s `build_solve_config`
with: replay the *entire* `current_street.actions` list through
`BettingRoundState` (already a pure state machine), mapping each
recorded `BettingAction` to one of the engine's own labels — check/call/
fold map directly, a bet/raise/all-in gets bucketed to the menu entry
numerically closest to `size_bb` (or `size_pct_pot × pot-before`) as a
fraction of the pot right before that action, or forced to `"all_in"` if
it's within float tolerance of the acting player's remaining stack.
Reject (422, same `InvalidSolveRequest` path) if an action is out of
turn, isn't legal at that point, or if the replayed sequence is already
terminal (fold, or the street's action is closed — nothing left to
solve). This *subsumes* the old empty/one-check cases as the smallest
possible prefixes, so no separate special-casing survives. The response
gains a note on which actions got bucketed and to what (e.g. "BTN's bet
→ bet_large, closest to 125% pot") — the approximation is disclosed, not
silent, matching this project's established convention (same spirit as
`StrategyGrid`'s neutral-cell-for-missing-data choice, the 2026-10-07
entry below).

**Consequences.** This was backend-only and independently testable (same
no-UI-needed approach `solve.py` was originally verified with) —
deliberately scoped apart from the click-through builder UI itself,
which is a real UI project in its own right and is now the active,
separate pass. That UI will additionally need: preflop support for
multiple raises (3-bet/4-bet), not just one raise/one call, and
`pot_bb`/`effective_stack_bb` computed from actual entered actions plus
flat 1/2 blinds instead of typed in (today's `SolvePage` defaults —
`pot_bb=100`, `effective_stack_bb=33` as bare `useState` initial values
with no derivation — are being removed as part of that follow-up, not
this one).

**Resolved 2026-10-07:** shipped. `BET_SIZE_MENU` resized (one line in
`betting_round.py`), `solve.py` gained `_replay_street_actions`/
`_bucket_bet_action` and a `bucketed_actions` list in the response
(threaded into `apps/web/src/lib/api.ts`'s `LiveSolveResponse`),
`StrategyGrid.tsx`'s label maps renamed, both solver test files'
closed-form numbers recomputed (shove=25 instead of 33, since 25%-pot
now collapses the menu the same way 33%-pot used to), and 5 new cases
added to `apps/api/tests/test_solve_route.py` (seeded bet, out-of-turn,
already-terminal, a 2-action bet+raise prefix, missing size). Verified:
`pytest services/solver` (55 passed), the web suite (146 passed), lint,
and build all green; `solve.py`'s own logic was additionally exercised
directly (calling `build_solve_config` with no FastAPI/DB involved)
since this environment had no reachable Postgres to run `pytest
apps/api`'s session-scoped migration fixture — that route-level run is
still owed for real confirmation.

---

## 2026-10-07 — Hand-history fast-forward instead of real multi-street solving

**Status:** accepted

**Context.** Confirmed with the user: real multi-street solving (one tree
connecting flop→turn→river decisions, not one isolated street) is out of
scope. It's a combinatorial-blowup problem, not just a slower version of
what exists — a single wide-range *street* already creates ~42,000 info
sets and strains the current engine (see the 2026-10-07
`DEFAULT_ITERATIONS` entry); a full 3-street tree means solving a
turn-sized problem for every non-fold way the flop could end, then a
river-sized problem for every non-fold way the turn could end.
Real solvers handle this with card abstraction (bucketing similar hands
to shrink the tree) — genuine research-level engineering, not a
reasonable scope addition here. But the underlying need was real: getting
to "the river decision in this hand" shouldn't require manually
re-solving every earlier street by hand.

**Decision.** `lib/parseHandHistory.ts` gains a second entry point,
`parseHandHistoryToPostflopSetup`, alongside the original Stage 4
`parseHandHistory` (unchanged, still backs `ImportPage`). It fast-forwards
through every street present in a pasted hand history and hands
`SolvePage` the board/pot/effective-stack/OOP-IP/already-checked state at
wherever the paste stops — reading what already happened, not
solving/computing it, which is a fundamentally cheaper problem than
multi-street solving and doesn't touch the engine at all. Deliberately
does not return ranges (a hand history doesn't reveal villain's actual
holdings) — those still come from the existing reference-range buttons or
manual painting. Honest-refusal on anything that doesn't fit cleanly
(doesn't reach the flop, more than 2 players still live, the target
street already has betting past a single opening check), same convention
the original parser already uses.

**Consequences.** This is explicitly additive, not a step toward or away
from real multi-street solving — if that gets built later, nothing here
needs to be reworked; it shares no code with the betting-engine side
(`services/solver`) at all. Scope boundaries worth knowing: antes are
folded into the pot total like any other contribution rather than
modeled specially; side-pot math from unequal-stack all-ins isn't
modeled precisely (the existing single-symmetric-effective-stack
simplification is used regardless); run-it-twice and straddles aren't
recognized.

---

## 2026-10-07 — Solve results are a 13×13 color chart, not a table; per-hand precision flagged as unverified at current sample sizes

**Status:** accepted

**Context.** The original results display was a scrolling HTML table
(one row per hand, one column per action) -- unreadable at a glance, and
nothing like how real solvers present a range. Separately, a specific
number surfaced during testing (a wide-range BB spot showing a bottom-
range hand jamming ~25% on a dry ace-high board) read as implausible.

**Decision 1 -- chart, not table.** New `components/StrategyGrid/`
(`apps/web/README.md`'s `## SolvePage` section has the full design):
a 13x13 grid reusing `RangeGrid.css`'s classes directly, each cell a
left-to-right gradient of that hand's action mix, built from a new
palette of theme-aware CSS custom properties (`--strategy-*`, `index.css`)
rather than hardcoded hex. Modeled on a GTO-trainer-style reference image
the project owner shared, adapted to this app's own palette rather than
copied directly.

**Decision 2 -- name the precision gap instead of papering over it.**
Investigated the implausible-looking number rather than just reassuring
that it's fine: the CFR algorithm itself is validated (closed-form
regression tests in `services/solver`), but a wide range creates tens of
thousands of distinct info-sets (see the 2026-10-07 `DEFAULT_ITERATIONS`
entry) against only a few thousand total iterations -- individual fringe
combos can be reporting a frequency built on a handful of samples, not a
converged value. `StrategyGrid` renders a hand missing from the response
(never sampled enough for `aggregate_label_strategies` to report it) as a
visibly flat neutral cell rather than a color, so the gap is visible
rather than hidden, and `apps/web/README.md` now states this limitation
directly instead of implying every displayed number is trustworthy.

**Consequences.** No code fix for the precision issue itself yet --
that needs either more iterations (slower), a smarter sampling scheme, or
labeling low-sample-count cells distinctly from well-sampled ones (not
done: the response doesn't currently carry a per-hand sample count to
render that distinction). Worth a follow-up if wide-range solves are a
primary use case rather than an edge case.

**Resolved 2026-10-07:** the implausible number was real noise, and the
precision gap is now closed at the root rather than labeled — see the
"range-vs-range Discounted CFR" entry at the top. Every combo is trained
on every iteration (no sampling, so no thin cells), and the response
carries a real global precision measure (`exploitability_pct`) instead
of a per-hand sample count.

---

## 2026-10-07 — DEFAULT_ITERATIONS halved to 4,000; real timing logged instead of guessed at

**Status:** superseded 2026-10-07 — `DEFAULT_ITERATIONS` no longer exists;
`solve.py` now trains to an exploitability target with the range-vs-range
trainer (see the entry at the top). Halving iterations here made solves
faster but, as measured later, the 4,000-iteration results were mostly
noise for wide ranges.

**Context.** A real solve on a physical device was reported as taking
over a minute. Measured (not guessed) locally first: 8,000 iterations on
a realistic wide range pair (BTN's 82-hand opening chart vs BB's 85-hand
defend chart, 100bb) took 10.3s and produced ~42,000 distinct info sets.
Chance-sampling keeps the betting-tree walk's cost constant regardless of
range width (exactly one combo per player is sampled either way), but a
wider range does mean more distinct `(combo, history)` dictionary entries
to allocate and update each iteration -- real CPython overhead at this
scale, not something the original `DEFAULT_ITERATIONS` comment accounted
for (see the superseded reasoning in the 2026-10-06 `/spots/solve` entry).

**Decision.** `DEFAULT_ITERATIONS: 8_000 -> 4_000` (`apps/api/app/
solve.py`) -- confirmed via the same local measurement that this roughly
halves wall-clock time (10.3s -> 5.0s on the wide pair) while every hand
in a realistic range still gets a strategy back. `solve_spot` now logs
elapsed time, iteration count, and info-set count server-side (not
returned to the client -- diagnostic, not UI data) so a future "it's
slow" report has real numbers to start from instead of needing to
reproduce the measurement from scratch.

**Consequences.** Per-hand precision is somewhat lower (fewer visits per
combo). If a production deploy is still slow well beyond what halving
implies, that points at the host's CPU allocation rather than the
algorithm -- worth checking Render's plan/instance size before tuning
iterations further or optimizing the engine itself.

---

## 2026-10-06 — SolvePage's board input is a validated text field, not a visual picker yet

**Status:** accepted

**Context.** Stage 5's `SolvePage` (`apps/web/src/pages/SolvePage.tsx`) is
the first screen that needs a board at all — the 2026-09-09 "board card
picker is out of Stage 2" entry re-filed this exact question against
Stage 5. Two ways to let someone enter 3-5 cards: a visual rank/suit
click-grid (closer to this app's "ease of use" pitch and to what that
older entry's wording implied), or a validated text field (type
`"Ks Qh 9d"`, parsed against the schema's card notation).

**Decision.** Text field for v1 (`lib/cards.ts`'s `parseBoardText`) —
confirmed with the project owner, who wants a visual picker eventually
but agreed a validated text field is enough to get the Solve screen
working end to end now. Much less to build than a click-grid, and
matches this app's existing precedent of a "type it in" entry path
(Stage 3's `parseSpotText.ts`).

**Consequences.** A visual rank/suit picker remains a real, wanted
follow-up, not a closed question — re-file it as its own entry when it's
actually built rather than treating this one as having answered it.

**Resolved 2026-10-07:** shipped as `components/CardPicker/CardPicker.tsx`
— an *additional* input mode (a radio toggle next to the existing text
field), not a replacement, matching the "wants both eventually" framing
above. Both modes validate down to the same `ParseBoardResult`
(`parseBoardText`/`lib/cards.ts`'s new `boardFromCards`), so `SolvePage`
has one code path past the board input regardless of which mode filled
it in.

---

## 2026-10-06 — POST /spots/solve: a new Spot convention, not a schema change; sync, not a job queue

**Status:** proposed

**Context.** First real wiring from `apps/api` to `services/solver`. Two
things came up while designing it that aren't obvious from the route code
alone.

**Decision 1 -- Spot convention, not a schema change.** Every entry path
shipped so far (`apps/web/src/lib/spot.ts`) only ever populates ONE entry
in `positions_in_hand`/`ranges` (hero's). A solve needs both players'
ranges. `Spot` already allows two entries in both fields -- nothing
there's used it yet -- so rather than changing the schema, this route
just defines the convention explicitly: `positions_in_hand` must have
exactly 2 entries, **index 0 is out-of-position/first-to-act this
street, index 1 is in position**, and `ranges` must have an entry for
both. Mid-street solving is out of scope for now too: `current_street`'s
`actions` must be empty or exactly one check from `positions_in_hand[0]`
-- anything else 422s with a specific message rather than guessing,
partly because reverse-mapping an arbitrary recorded bet size onto the
engine's fixed 33/66/100%-pot menu isn't always a clean mapping anyway.

**Decision 2 -- synchronous route, not a job queue.** A solve takes
several seconds (~3,000 iterations/sec measured earlier). The route runs
it synchronously in a plain `def` handler (FastAPI runs those in its
thread pool, same style as every other route here) rather than an
async job-and-poll pattern. `DEFAULT_ITERATIONS = 8_000` (`apps/api/app/
solve.py`) is a provisional number, not derived from a latency budget.

**Consequences.** No frontend consumes this yet. Revisit the iteration
count and the sync-vs-async call once this has real traffic to time
against -- not something to build speculatively ahead of that. The
per-action-frequency response (`services/solver`'s new
`aggregate_label_strategies`) answers only the ONE decision point implied
by the request, not the whole downstream tree (mirrors how
`/spots/reference-strategy` already only ever answers for one position).

**Revisited 2026-10-07:** real traffic arrived (a solve on a physical
device, reported as taking over a minute) -- see that date's entry for
the actual measurement and the resulting `DEFAULT_ITERATIONS` change.
The "chance-sampling means range width doesn't change per-iteration
cost" assumption this entry's `DEFAULT_ITERATIONS` reasoning leaned on
turned out to be only half true: the betting-tree walk's cost is
constant, but a wider range creates more distinct info-set dictionary
entries, which is real overhead at scale. Sync-vs-async remains
unrevisited -- still worth watching if the host-CPU hypothesis in the
2026-10-07 entry doesn't fully explain the reported latency.

---

## 2026-10-06 — Solver modules renamed river_* -> generalized names when flop/turn landed

**Status:** accepted

**Context.** `river_game.py`/`river_mccfr.py` (and their `River*` classes)
were named for the river-only MVP. Adding flop/turn support turned out to
need almost no changes to the betting-logic module — it was already
card-agnostic, pure pot/action bookkeeping — which meant the "river"
naming no longer described what the code did or didn't know about.

**Decision.** Renamed `river_game.py` -> `betting_round.py`
(`RiverState` -> `BettingRoundState`) and `river_mccfr.py` ->
`postflop_mccfr.py` (`RiverSpotConfig`/`RiverMccfrTrainer` ->
`PostflopSpotConfig`/`PostflopMccfrTrainer`), done immediately rather
than deferred, since nothing outside `services/solver` depended on the
old names yet (no `apps/api` route, no frontend) — the rename was fully
contained and cheap before that stopped being true.

**Consequences.** `PostflopSpotConfig.board` now accepts 3 (flop), 4
(turn), or 5 (river) cards; `PostflopMccfrTrainer.train` samples a board
runout (`combos.py`'s new `deal_runout`) alongside hole cards when the
board isn't already complete. See `services/solver/README.md` for why
this came out as a small addition rather than a rewrite, and for the
testing wrinkle it introduced: a runout-dependent equilibrium is much
harder to hand-verify in closed form than the river case (the opponent's
own hand strength also varies by runout), so the flop/turn regression
tests check one-sided dominance on a *locked* hand instead (same style as
`kuhn_spike.py`'s own non-unique-equilibrium test), and the real rigor
for the runout-sampling mechanism itself lives in a separate exact-vs-
Monte-Carlo equity test (`test_runout_equity.py`).

---

## 2026-10-06 — /spots requires sign-in, scoped per user; the spots table moves to Alembic

**Status:** proposed

**Context.** Stage 6's backend half: `GET /spots` returned every row to
everyone. Making it per-user needed a real `created_by` column on
`SpotRow` -- the first schema change since persistence shipped -- and
`Base.metadata.create_all` never adds a column to a table that already
exists, so it couldn't carry that change to the deployed Supabase database.

**Decision.**
- `POST` and `GET /spots` both require `Authorization: Bearer <Supabase
  access token>`; missing or invalid is a 401. `/spots/reference-strategy`
  and `/health` stay open. Verification (`apps/api/app/auth.py`) checks the
  signature against the project's public JWKS keys (ES256 -- no shared
  secret, only `SUPABASE_URL`), plus expiry, `aud = "authenticated"`, and
  the project's issuer. Supabase being unreachable is a 503, not a 401.
- `created_by` is always the token's user id, never the request body;
  `GET /spots` filters on it.
- The 3 rows saved before auth have no owner. They're left in place, not
  deleted or backfilled -- listed for no one.
- The `spots` table is managed by Alembic (`apps/api/migrations`).
  `0001` is a baseline that skips creation if the table exists, so the
  deployed database is adopted without a manual `alembic stamp`. Deploys
  run `alembic upgrade head` before uvicorn starts.

**Consequences.** Saved spots are actually private now. A signed-out
`SavedSpotsPage` shows only its sign-in notice instead of fetching.
Render needs `SUPABASE_URL` set (see `render.yaml`) or `/spots` requests
fail. Future `spots` schema changes are Alembic revisions, not model edits
alone.

---

## 2026-09-30 — Frontend sends Authorization: Bearer &lt;Supabase JWT&gt; ahead of backend enforcement

**Status:** accepted — confirmed 2026-10-06: `apps/api` reads exactly this
header and verifies it as a Supabase access token (see the 2026-10-06
entry above); a real sign-in → save → list round trip worked unchanged, no
`authHeaders()` change needed.

**Context.** Stage 6 auth UI (Supabase email/password sign-in, `apps/web`
only) ships before the backend lane's JWT verification lands in
`apps/api`. `lib/api.ts`'s `saveSpot`/`listSpots` now attach
`Authorization: Bearer <token>` (from `supabase.auth.getSession()`) to
every request where a session exists, assuming the backend will read a
standard `Bearer` token from that header and validate it as a Supabase
JWT.

**Decision.** Ship the header now regardless of whether `apps/api` checks
it yet -- it doesn't, today. Omit the header silently when there's no
session rather than blocking the request client-side in `api.ts` (a
separate, UI-level "sign in to save spots" gate exists in `SpotBuilder`/
`TypeInPage` for that). Treat a future 401 as the existing
`{ kind: "error", status: 401 }` outcome, not a special case.

**Consequences.** Unblocks the frontend auth lane without waiting on
backend coordination. If the header name/scheme assumption turns out
wrong (e.g. the backend expects a cookie, a different header, or a
different token audience/claims shape), only `lib/api.ts`'s
`authHeaders()` helper needs to change -- callers already consume the
typed `Result` union, not raw headers. Also unresolved until the backend
lane lands: `GET /spots` still returns every row unfiltered, so saved
spots aren't actually private yet regardless of this header (see
`SavedSpotsPage`'s signed-out notice). Flip Status to
`accepted — confirmed <date>, ...` once the backend lane's JWT
verification ships and the contract is confirmed either way.

---

## 2026-09-30 — Stage 5's solver starts river-only, with a hand-written evaluator

**Status:** accepted

**Context.** Stage 5's locked scope (`docs/plan.md`) is "one postflop
street" generically — that covers a spot starting on the flop, turn, or
river. Going to showdown from the flop or turn needs the rest of the board
dealt out (a runout) before a hand can be evaluated at all; the river
needs none, since the board's already complete. Separately, ranking a
hand at showdown needs some evaluator — write one, or take a small
well-tested dependency (e.g. `treys`).

**Decision.** Build river-only first (`services/solver/src/poker_solver/
river_mccfr.py` + `river_game.py`), with no runout logic. Write the hand
evaluator from scratch (`evaluator.py`) rather than pulling in a
third-party one — for a class project, a self-contained, independently
unit-tested piece we wrote and understand end to end beats a dependency
doing a core piece of the solver's correctness for us.

**Consequences.** Flop/turn spots aren't solvable yet — they need Monte
Carlo runout sampling layered on top of the range sampling this already
does, which is real follow-up work, not a small extension. The engine is
verified against a closed-form poker-theory result (a polarized-range-
vs-bluffcatcher river spot), not just "did it run" — see
`services/solver/README.md` for the one payoff-arithmetic subtlety (the
dead pot must be in the winner's share on a fold, not just the folder's
own street contribution) that a naive implementation would get wrong
while still silently "converging" to the wrong equilibrium.

---

## 2026-09-15 — Saved spots built against a guessed apps/api contract

**Status:** accepted — confirmed 2026-09-16, `apps/api`'s `POST`/`GET
/spots` (see `app/routes/spots.py`) match this contract exactly: `POST`
echoes the full saved `Spot` with server-assigned `id`/`created_at`, `GET`
returns a bare array. `api.ts` needs no changes.

**Context.** The frontend's saved-spots screen (`SavedSpotsPage`, and
`SpotBuilder`'s "Save this spot" button) was built before `apps/api`
shipped `POST`/`GET /spots`, to avoid idling on that lane. `api.ts`'s
`saveSpot`/`listSpots` assume `POST /spots` echoes back the full saved
`Spot` (server-assigned `id`/`created_at`) and `GET /spots` returns a bare
JSON array.

**Decision.** Ship the frontend against that assumed contract now. Treat a
404 as a normal, already-styled "not live yet" outcome, not an error to
special-case later. Confirm the real response shapes once `apps/api` ships
the routes and adjust `SaveSpotResult`/`ListSpotsResult` if they differ.

**Consequences.** Demo-ready without waiting on backend coordination. If
the real contract differs (e.g. `GET /spots` returns a wrapper object
instead of a bare array, or `POST` doesn't echo the saved row), only
`api.ts`'s two functions need to change — `SavedSpotsPage` and the save
button consume the typed result, not the raw response shape.

---

## 2026-09-15 — BrowserRouter lives inside App.tsx, not main.tsx

**Status:** proposed

**Context.** Adding routing (Builder / Saved / Type in) needed a router
provider somewhere. `App.test.tsx`'s existing smoke tests render bare
`<App />` with no wrapper, and changing that contract would mean touching
every test that renders `App`.

**Decision.** Nest `<BrowserRouter>` inside `App.tsx` itself rather than
wrapping `<App />` in `main.tsx`. `App.tsx` becomes the full router shell
(header, nav, routes); `render(<App />)` in tests needs no extra wrapper.

**Consequences.** `main.tsx` stays a one-line mount. A second
router-dependent entry point (not a concern at this app's current scope)
would need `BrowserRouter` lifted back out to a shared ancestor.

---

## 2026-09-09 — Board card picker is out of Stage 2

**Status:** proposed

**Context.** The spot builder scaffold has a TODO for a board (flop/turn/
river) card picker. Stage 2's only output is preflop reference charts, and
`find_matching_chart` returns nothing for any non-preflop street. Nothing
in Stage 2 consumes a board.

**Decision.** Do not build the board picker in Stage 2. Remove the TODO
from `SpotBuilder.tsx` or re-file it against Stage 5 (postflop solving),
which is the first thing that needs a board.

**Consequences.** `Spot.board` stays at its schema default (empty list).
The builder is preflop-only for Stage 2, which matches the reference-chart
scope exactly.

**Resolved 2026-10-06:** Stage 5's `SolvePage` is the screen this was
re-filed against — see that date's entry below for what actually shipped
(a validated text field, not yet the visual picker this entry's wording
implied).

---

## 2026-09-09 — Defend charts stay a combined call-or-3bet range

**Status:** proposed

**Context.** `HandRange` maps each hand to a single weight, so a "defend
vs an open" chart can't express "call 60% / 3bet 15%" as two numbers. The
plan defers a real call/3bet split to Stage 5's live solve.

**Decision.** Stage 2 defend charts represent the whole **continuing**
range (call or 3bet, combined). No schema change. The frontend labels
these results *"Continuing range (call or 3-bet) — reference chart, not a
solve."*

**Consequences.** Users see which hands keep playing versus an open, but
not the action split. Revisit at Stage 5, when the solver produces real
per-action frequencies. See `docs/reference-chart-coverage.md`.
