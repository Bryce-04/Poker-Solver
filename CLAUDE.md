# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A web-based poker solver focused on ease of use versus tools like PioSolver
or GTO Wizard. Full roadmap, what's been revised from the original plan and
why, and the architecture rationale live in [docs/plan.md](docs/plan.md) —
read that before making structural decisions. **Current status: Stage 1
and 2 are complete. Stage 3 (text entry, `parseSpotText.ts`) and Stage 4
(hand-history import, `parseHandHistory.ts` — one format, a full 6-handed
6-max table) both recognize only the same two shapes the button builder
does — rule-based, not freeform text, per plan.md's "rule-based parser
first, not LLM-first." The 13×13 range grid (weighted-brush/drag-paint/
keyboard selection with weight shading) is mounted editable everywhere a
matched chart is shown (Ranges on both layouts, and Solve) — adjust before
saving, not just view. The whole app has a design-token visual pass (light +
dark, `index.css`) and is routed into five destinations (Train / Solve / Coach /
Ranges / Library, plus the full-screen Drill; see "Desktop redesign" and "Rank" below). Saved spots is wired end-to-end: `apps/api` persists
Spots as JSONB (`app/db.py`'s `SpotRow`) behind `POST`/`GET /spots`,
matching the contract `apps/web/src/lib/api.ts` was built against (see
`docs/decisions.md`). Stage 6 auth works for saved spots. Frontend:
Supabase email/password sign-in, session state, and an `Authorization`
header on save/list calls (`apps/web/src/lib/auth.tsx`, `lib/supabase.ts`;
sign-in UI is `AuthStatus` in the desktop sidebar and `AccountSheet` on
phones, both over `lib/useSignInForm.ts`); every Save gates on being signed
in. Backend: `apps/api`
verifies that header as a Supabase JWT (`app/auth.py`'s `current_user_id`
dependency, checked against the project's public JWKS keys -- only
`SUPABASE_URL` needed, no secret), `POST`/`GET /spots` and
`PATCH`/`DELETE /spots/{id}` (rename / delete) require it, and every one
only ever touches the caller's own spots (`SpotRow.created_by`). A spot
that's missing, someone else's, or ownerless is the same 404 to
PATCH/DELETE. Rows saved before auth have no owner and are deliberately
left in place, listed for no one. The `spots`, `lesson_progress`, `decisions` and `ranked_sets` tables are managed by Alembic
(`apps/api/migrations`), not `create_all`. `apps/api` is deployed on
Render, `DATABASE_URL` points at Supabase; an Android build (Capacitor,
`apps/web/android/`) has a real app icon/splash and runs end-to-end
against the live API on a physical device. **`services/solver` now
solves any single postflop street** — flop, turn, or river, heads-up,
two ranges, the locked bet-size menu — with `range_cfr.py`: range-vs-range
Discounted CFR (every combo trained every iteration, no hole-card
sampling), terminal values from an exact precomputed equity matrix
(`equity.py`, every runout enumerated), trained until exploitability is
under 0.5% of the pot. It replaced the Monte Carlo trainer
(`postflop_mccfr.py`, kept but unused) on 2026-10-07 after that was
measured producing noise for realistic wide ranges — see
`docs/decisions.md`'s top entry. Checked against closed-form poker theory
(to within 1%), brute-force equity, and a regression test of the exact
bug scenario (`tests/test_range_cfr.py`). It's
wired up now too: `apps/api`'s `POST /spots/solve` (`app/solve.py`) calls
into it synchronously and returns a real per-action-frequency strategy
for whichever player's decision the request implies — see
`docs/decisions.md`'s 2026-10-06 entry for the request contract (a new
convention on `Spot`, not a schema change: `positions_in_hand` needs two
entries, `ranges` needs both). `apps/web` has a screen for it now too: `pages/SolvePage.tsx` ("Solve")
— two positions, two `RangeGrid`s (each with a "Load reference range"
button, open-chart-then-defend-chart fallback so every position pair
has a one-click default instead of starting blank), a board enterable
as validated text (`lib/cards.ts`) or by clicking cards
(`components/CardPicker/CardPicker.tsx` — both converge on the same
`ParseBoardResult`), a "paste a hand history" shortcut
(`lib/parseHandHistory.ts`'s `parseHandHistoryToPostflopSetup`) that
fast-forwards a pasted hand to whichever street it stops at and fills
in board/pot/stack/positions from what actually happened (reading what
happened, not solving it — not a step toward multi-street solving, see
`docs/decisions.md`), and results shown as a 13×13 color-coded strategy
chart (`components/StrategyGrid/StrategyGrid.tsx`), not a table, with
the solve's measured precision (`exploitability_pct`) shown alongside.
Multi-street solving (modeling betting across flop *and* turn *and*
river in one tree, as opposed to one street at a time) stays a separate,
bigger future direction, not done — and the related open question of
where a later street's range should come from is written up in
`docs/plan.md`.

**Shipped since**: the locked bet-size menu is now **Bet Small (25%) /
Bet Medium (75%) / Bet Large (125%) / All-in** (was 33%/66%/100% pot),
and `/spots/solve` seeds from any non-terminal action prefix on the
current street — not just an empty street or a single check — so a
solve can start right after a bet, a raise, or a short sequence (lossy
size-bucketing onto the menu, disclosed via the response's
`bucketed_actions` rather than hidden; an out-of-turn or already-
terminal sequence 422s). On top of that, `SolvePage` gained a real
click-through hand builder (`lib/handBuilder.ts`,
`components/StreetActions/StreetActions.tsx`) as an alternative to
pasting a hand history: distinct preflop/flop/turn/river sections, real
actions with real bb sizes (not the fixed menu — that's only what the
backend buckets a size onto at solve time), preflop supporting repeated
raises (3-bet/4-bet, not just one raise/one call, with each seat
posting its own 0.5/1bb blind and the other seats' blinds as dead money), and `pot_bb`/`effective_stack_bb` computed
from what was actually entered rather than typed in. An earlier street
has to close (not fold) before the next one unlocks; "Solve" targets
whichever street the board's card count reaches, as soon as nothing
upstream is blocking it. The old "paste a hand history" shortcut
(`lib/parseHandHistory.ts`'s `parseHandHistoryToPostflopSetup`) still
exists as a separate, alternative setup mode, not replaced. See
`docs/decisions.md`'s 2026-10-07 entries for both pieces' design.
A phone "black screen" bug from the same day is fixed (a newer frontend
crashed on a response field the older deployed backend didn't send yet,
with no error boundary to catch it): `solveSpot` normalizes responses,
`components/ErrorBoundary` wraps every route, and `solveSpot` has explicit
CapacitorHttp timeouts again — see that decision entry.

**Range chaining, backend only (2026-10-18)**: `RangeCfrTrainer.posterior_ranges`
and `POST /spots/narrow` compute each player's range after a closed street's
recorded actions (Bayesian update from the street's equilibrium strategy) so a
later street can start from them (the Solve page's "Narrow ranges by the flop/turn action" button, `lib/chaining.ts`). Ranges (`HandRange`) now accept
specific-combo keys (`AhKh`) alongside 169-type labels, and narrowed ranges
come back combo-level where suits matter (flush draws, blockers), plus a
`line_probability` per player to flag lines the equilibrium never plays; solve results carry `combo_strategy` (per-suit strategies where suits differ) shown in `StrategyGrid`'s suit view. See
`docs/decisions.md`.

**3-bet / 4-bet ranges (2026-10-18)**: `apps/api/app/preflop_ranges.py` +
`POST /spots/preflop-ranges` give both players' ranges for a single-raised,
3-bet or 4-bet pot at ~100bb (nine position pairs, approximate, constructed by
principle); the Solve page's "Load both ranges from the preflop action"
button uses it. See `docs/reference-chart-coverage.md` and `docs/decisions.md`.

**Checked against postflop-solver (2026-10-21)**: the joint solve's game value matches b-inary's
Rust solver to 0.01 chip on the same game (strong independent confirmation), but ours is ~20x slower
single-thread and ~100x slower than their 12-thread run (numpy's ceiling; same iteration counts).
Harness, how to build their (AGPL, unmaintained) solver, and the options: `services/solver/benchmarks/external/`
and `docs/decisions.md`. Don't vendor their code without a licensing decision.

**Joint turn + river solve (2026-10-21)**: `Spot.river` (schema `RiverSpec`) asks a
`POST /spots/solve` on a TURN board to include the river: closing turn lines deal a river
card and play the river's betting (each card its own strategies), so the turn strategy knows
what the river will be like. `range_cfr.py`'s tree has chance nodes (`RangeSpotConfig.river`,
`_ChanceNode`, `RiverSpec`); money is counted across streets; river cards can be a SAMPLE
(`select_river_cards`) — an approximation whose accuracy is measured in `docs/decisions.md`
(the response's `joint` block says exactly what was used). A sampled game isn't constant-sum,
so convergence is the Nash gap (`exploitability()` switches to it automatically; it equals
the classic formula when every card is dealt). The size is estimated and refused if over
350 MB (`estimate_joint_size`, `app/solve.py`'s `JOINT_MEMORY_BUDGET_BYTES`). Validated by
exact float64 equivalence to the single-street trainer (`tests/test_joint_solve.py`).
`benchmarks/bench_joint.py` times it and (`--accuracy`) measures the sampling error. No UI yet;
"Why?" notes aren't built for it; `/spots/narrow` ignores `river`.

**Solver speed (2026-10-21)**: `range_cfr.py` was rebuilt for speed with the
same answers (2.4x to 4.3x faster end to end; wide flop 10.9s to ~3.3s). The tree is
built once and each pass is planned level by level (`_Schedule`); all of a pass's
terminals are one matrix multiply; every node's training state lives in contiguous
per-player arrays; the equity matrix and hand evaluator are vectorized over runouts;
DCFR is 1.5 / 0.5 / 3. **Equivalence is enforced**: `tests/reference_range_cfr.py` is a
frozen copy of the old trainer and `test_range_cfr_matches_reference.py` holds the real
one to it (exactly, in float64) — if you change the update rule on purpose, change the
reference copy in the same commit and say why. Tools: `services/solver/benchmarks/`
(`bench_trainer.py` for timings, `--reference` for the old one; `sweep_dcfr.py` for
tuning). The equity matrix is cached (64 MB LRU): clear `equity._cache` when timing.
See `docs/decisions.md`.

**Custom bet sizes (2026-10-21)**: `Spot.bet_menu` (schema `BetMenu`: `sizes` as
fractions of the pot, plus `max_aggressive_actions`) replaces the fixed
25/75/125% menu for a solve. The state machine carries it
(`betting_round.BetMenu`, `RangeSpotConfig.bet_menu`); `null` is the default and
changes nothing (the Drill and `hand_notes` still read the default constants).
A custom menu names actions by percentage (`bet_33`); `/spots/solve` and
`/spots/narrow` honor it and `/spots/solve` reports `bet_menu`. Cost is measured
in `docs/decisions.md` (`apps/api/scripts/compare_bet_menus.py`): time grows with
sizes and roughly doubles per extra raise. No UI sets it yet.

**Train tab (2026-11-04)**: the fourth tab is Train (`/train`), a lessons hub with the
Drill reachable from it (the Drill itself is unchanged, still full screen at `/drill`). Lessons are
plain data in `lib/lessons.ts` (reading cards + graded questions), played at `/train?lesson=<id>`,
progress kept per account on the device (`lib/progress.ts`) and, signed in, on the server
(`GET`/`PUT /progress`, table `lesson_progress`; newest attempt wins per lesson; see `docs/decisions.md`).
"Which hands to open" is graded against the reference opening ranges, shipped as
`apps/web/src/data/open-ranges.json` (regenerate with `python apps/api/scripts/make_open_ranges.py`;
a test fails if it drifts). "The continuation bet" is graded by the Drill deck's solver frequencies
(`lib/cbetLesson.ts`). The course is 18 lessons in groups (`GROUP_ORDER` in `lib/lessons.ts`): ten are
**generated from the data** (`lib/generatedLessons.ts`: opening per seat, defending per seat, facing a
3-/4-bet, two postflop lessons from the Drill deck), graded by the same code as the practice table
(`practiceTable.nodeFor`); two are hand-written principles, not graded (`lib/conceptLessons.ts`: the squeeze,
playing against tendencies, **unreviewed**). The solver's play is a baseline against a balanced opponent, not
a rule against real players: every generated lesson says so. "Up next" is rule-based (`recommendNext`). The Train hub also has a **6-max
practice table** (`pages/train/PracticeTable.tsx`, engine `lib/practiceTable.ts`): preflop-first, only close calls (a neighbouring hand on the grid gets a different answer; `isCloseCall`), dealt spot-first from the chart data so about half are plays (`dealScenario`), the bots
play the reference charts and every decision is graded against them (data in
`apps/web/src/data/preflop-pairs.json`, regenerate with `python apps/api/scripts/make_preflop_pairs.py`;
a test fails if it drifts). Not a solver for the preflop part; a single-raised pot that reaches a flop continues on a solved flop from the flop library (all nine pairs, single-raised and 3-bet pots: 18 libraries, `lib/flopLibrary.ts`, `pages/train/FlopStep.tsx`, graded by the Drill's rule and counted as a Drill decision; a **Flops** chip skips the preflop). A hand that checks through the flop or has a small or medium bet called goes on to a solved **turn** (`apps/web/src/data/turn-library/`, BTN vs BB only, ranges narrowed by the flop line; regenerate with `make_turn_library.py`) and then a solved **river** (`river-library/`, 7 MB, `make_river_library.py`), the last street practice deals. See `docs/decisions.md`, which also lists what's planned next
(generated lessons, postflop practice, ranked play, opponent types). Ranked play is now built on the
`rank-mvp-design` branch; see the Rank paragraph below.

**Coach page, Ask mode (spec agreed 2026-11-04; all six phases done)**: `docs/coach.md` is the
spec, with the design as clickable HTML plus screenshots in `docs/coach/mockup/`. Read both before
working on it, and `docs/decisions.md`'s Phase 1-6 entries: the spec predates the Train coach, so
some of it was changed. It's a Coach page where a user describes a spot in plain words, and the
solver decides while Gemini only explains (spec §1). It's separate from the Train coach's "Ask the
coach" (below), which doesn't open a Coach conversation, but the two **share one Gemini client and
one usage limit**. One PR per phase.
- **The code is `apps/api/app/ask_coach/`**, not the spec's `app/coach/`, because `app/coach.py` is
  the Train coach.
  - `routes.py`: the endpoints. `store.py`: database helpers. `limits.py`: the shared limit.
  - `runner.py`: one turn in the background. `prompt.py`: the system prompt. `tools.py`: tool
    declarations and executors. `spot_builder.py`: `describe_spot`'s arguments to a `Spot`.
    `gemini.py`: stored messages to Gemini contents. `solver_tools.py`: the preflop charts and
    the live solver, behind `get_preflop_strategy` and `solve_current_spot`.
- **Data**: tables `coach_conversations` / `coach_messages` (`app/db.py`, migration `0004`). A
  message is `{seq, kind, payload}`; spec §3.1 lists the kinds. Spot cards also carry
  `hero_position` and a `summary`, and errors can be `not_configured`.
- **Endpoints**, all signed-in and owner-only (anyone else's conversation is a 404):
  - `POST`/`GET /coach/conversations`
  - `GET /coach/conversations/{id}?after=N` (the frontend polls it)
  - `POST .../{id}/messages`: 202; 409 while a turn runs; 429 with body
    `{used, limit, all_users_exhausted}`
  - `PATCH`/`DELETE .../{id}`
  - `GET /coach/usage`: `{used, limit, resets_at, all_users_exhausted}`, for this hour
- **A turn** runs on a single-worker pool (`runner.submit`).
  - It calls Gemini through `app/coach.py`'s `GeminiProvider.generate_turn`: function calling, the
    same key and `GEMINI_MODEL` fallback list.
  - At most 4 tool rounds, and each card is stored in its own transaction as it's made.
  - `describe_spot` keeps the suits of the user's hand only if the user wrote them
    (`keep_only_written_suits`); otherwise it uses the hand type.
  - `describe_spot` computes the pot itself: `spot_builder.py` ports `handBuilder.ts`, and the two
    are held together by `apps/web/src/lib/handBuilder.fixtures.json`. **Change both together.**
  - `solve_current_spot` runs the Solve page's chain:
    - ranges from the preflop line, narrowed through each earlier street, then the current street's
      solve;
    - the user's exact combo when the solve split it by suit;
    - labels with the hand's REAL bet amounts, not the menu-rounded ones.

    A busy solver puts the conversation in `waiting_for_solver`, and after 3 minutes the turn ends
    with a `solver_busy` error.
  - `get_preflop_strategy` reads the reference charts (approximate, not solved), and the card and
    the prompt say "the charts".
  - Text after a result carries the spec's source `note`.
  - A conversation busy and untouched for 5 minutes is reset to `error` when it's next read.
- **The limit** is the Train coach's `limiter` (`COACH_PER_HOUR` per user, `COACH_PER_DAY_TOTAL` for
  everyone, in memory). A Coach message counts once. If Gemini is busy or there's no key, the
  message is given back.
- **Tests** never call Gemini. `tests/ask_coach_fakes.py`'s `FakeModel` replaces
  `ask_coach.gemini.get_model`. `test_ask_coach.py` and `test_ask_coach_turns.py` need local
  Postgres. `test_ask_coach_spot_builder.py`, `test_ask_coach_gemini.py` and
  `test_coach_eval_cases.py` don't.
- **With a key** (`GEMINI_API_KEY` in the repo-root `.env`), from `apps/api`:
  `python scripts/coach_try.py "a spot" "a follow-up"` runs real turns against the LOCAL database
  (no sign-in, no UI needed) and prints the cards, `python scripts/coach_smoke.py` checks the key,
  and `python scripts/coach_eval.py` scores the model on
  `coach_eval/cases.jsonl`. Run the eval before and after any prompt change; the target is 90%.
  `--check-cases` validates the cases without a key. **Last results: 84%, then 76% after Phase 3
  (same kinds of misses; runs vary by several points), below the 90% target**; the misses are listed in `docs/decisions.md`. That run used the Gemini 3 model list
  that's now `app/coach.py`'s default.
- **The UI is `apps/web/src/pages/coach/`** (Phases 4-5):
  - `CoachPage` is the layout switch over one `useCoach` (the data; polls every 1.5s while a turn
    runs).
  - Desktop is `CoachWorkspace` with `Composer`; phones are `CoachPhone`, with its own message bar
    and sheets.
  - `CoachCards` has one component per message kind, shared, reshaped for phones by
    `CoachPhone.css`. `coachText` has the helpers.
  - `lib/api.ts` has the seven Coach calls. The usage line says "this hour".
- **Routes:**
  - `/coach`: the most recent conversation on desktop, the empty state on phones.
  - `/coach/new`: empty.
  - `/coach/saved`: the phone's saved list.
  - `/coach/:id`: a conversation.

  A conversation is created on its first message. `pageHeaderFor()` maps `/coach/*` to `/coach`'s
  header.
- **Coach is one of five tabs** at both widths. The order is now Train / Solve / Coach / Ranges / Library (Train
  first since the rank work; `lib/navigation.ts`).
- **On phones it's kept mounted behind other tabs** (`App.tsx`'s `CoachKeepAlive`, like Solve's), so
  a turn keeps polling. The tab dot uses `CoachBadgeContext`. It mounts only once the tab is first
  opened.
- **Enter sends on desktop but is a new line on phones**, where the button sends.
- **Phone card picking is `components/mobile/RankSuitPicker`**, shared with Solve's board step.
- **The root classes are `.coach-page` / `.m-coach`, never `.coach`**: `DrillPage.css` owns a
  global `.coach`. On phones the desktop button roles do nothing, so give the Coach's buttons phone
  styles (`CoachPhone.css`).
- **The Library lists conversations** (Phase 6, `pages/library/useLibrary.ts`'s `items`):
  - a Conversations filter ("Chats" on phones);
  - a violet pill, and Open to `/coach/:id`;
  - Rename and Delete through the Coach endpoints, and no duplicate.

  Spots keep the server's order, with conversations slotted in by date.
- **Before anyone outside the team uses it:**
  - the eval reaching 90%;
  - deploying (Render needs migration `0004`);
  - a real-device check.

**Ratings: Drill and Ranked (the single "Rank" merged to `main` in PR #46; split into two ratings on branch `ranked-6max`,
not merged; specs `docs/rank-mvp.md` and `docs/ranked-6max.md`)**: two separate ratings of decision quality, never chips.
- **`drill`**: flop, turn and river decisions graded against the solver (the Drill, and the practice table's postflop
  steps), source `drill`, weight 1. **`ranked`**: preflop decisions in ranked sets, dealt and graded by the server against the
  charts, source `ranked`, weight 1. **The practice table's preflop hands count for neither** (Practice is for learning,
  Ranked is the test): the formula ignores source `table`, the app no longer records it, and `POST /rank/decisions` accepts
  and drops it so an older app's upload never fails.
- **Why two**: the same skill scores differently on each (`apps/api/scripts/rank_calibration.py`: random play scores ~33 on
  the Drill and ~41 on ranked; playing the solver's own mix scores ~82 on the Drill because it mixes, and 100 on ranked, which
  has one right answer), so one scale would mean different things; they test different skills; and only ranked is graded by the
  server, so only it can ever feed a public board.
- **Each rating**: form is the weighted average of the last 50 counted decisions, 20 place you, five tiers with a 3-point
  demotion buffer, one counted answer per spot **per source** per UTC day. **Each has its own tier floors**: Drill 45 / 60 / 75 / 88,
  Ranked 55 / 68 / 80 / 90 (`TIERS_BY_TRACK`); re-run the calibration if the deck, the ranked pool or the grading changes.
- **The formula is in two languages that must change together**: `apps/api/app/rank.py` (`rating_snapshot(decisions, track)`,
  `ratings`) and `apps/web/src/lib/rank.ts` (`ratingSnapshot`, `ratingsOf`). Both run `apps/web/src/data/rank.fixtures.json`
  (26 cases, 10 of them ranked), which `apps/api/scripts/make_rank_fixtures.py` writes (a test fails if it drifts).
- **Storage**: table `decisions` (migration `0005`, primary key `(user_id, id)` with a client-made id, so a retried upload
  can't double count) behind `POST /rank/decisions` (batches of 50, idempotent, points must match the verdict, no times in the
  future, 2,000 rows kept per account) and `GET /rank` (`app/routes/rank.py`), which returns **both** ratings as `tracks` **and** keeps
  the Drill rating's fields at the top level, so a web app deployed before the split still reads it. Deploys run
  `alembic upgrade head` (Dockerfile CMD), so migrations apply themselves.
- **The app records on the device first** (`lib/decisionLog.ts`): a guest log the account claims at its first sync, batches of
  50, each marked done as it lands. Syncs run one at a time with at most one follow-up queued. `lib/useRecordDecision.ts` is
  called from `DrillPage` and the practice table's flop steps (Drill decisions only). `localRatings` caches until the stored log
  changes and can only know the Drill rating: ranked decisions are server-side. `SyncResult.reason` says why a sync failed.
- **The UI**: `components/Rank/` (`RankBadge` a shield per tier, `RankCard` on the Train hub with **Ranked first and the Drill
  second, each with its own button and its own states** (Ranked says it needs an account, or a connection, when it can't be
  known), `RankChip` on the Drill's start, `RankChange` for a session or a ranked set), `lib/useRank.ts` (`ratings`, live) and
  `lib/rankView.ts` (the wording and arithmetic, pure; `tierProgress` uses the snapshot's own track's floors). Not built on
  purpose: an in-play ticker (see `docs/decisions.md`).
- **Train is the first tab and `/` opens it** on phones and desktop (`lib/navigation.ts`), so the order is Train, Solve, Coach,
  Ranges, Library. A test that lists "all links" must scope to the tab bar now.
- **A test that mocks `lib/api`** and renders the Drill, the practice table or the Train hub must also mock `fetchRank` and
  `postDecisions` (and, for the Train hub, `fetchRankedRating` and `listRankedSets`), or a background sync runs against an unset mock.
- **Verified** with `pnpm check:web`, and real-browser runs against the real API and a local database (the signed-in rating
  flows; the whole ranked flow). **Not done**: a real-phone check and user testing.

**Ranked 6-max (proposed; built on branch `ranked-6max`, not merged; spec `docs/ranked-6max.md`; ownership
`docs/ranked-table-handoff.md`)**: a timed set of 15 close-call preflop decisions, the server dealing and grading.
- **The server holds the truth.** `POST /ranked/sets` deals (no answers in it), `POST /ranked/sets/{id}/submit` grades,
  writes the decisions as `source: "ranked"` (ids from `uuid5(set id, index)`, so a retry can't double count), and refuses a
  second submit, an expired set, someone else's set, a bad action, a duplicate, and a set answered faster than a person can.
  `POST /rank/decisions` still refuses `ranked`. Also `GET /ranked/sets/{id}` (resume), `GET /ranked/sets` (history) and
  `GET /ranked/rating`. Table `ranked_sets` (migration `0006`). Code: `app/ranked.py` (pure: pool, grader, dealer),
  `app/routes/ranked.py`.
- **Two graders of one chart.** The web's `nodeFor` / `isCloseCall` and `app/ranked.py` both run
  `apps/web/src/data/ranked-pool.fixtures.json` (1,314 spots; `python scripts/make_ranked_pool.py` regenerates it). Change the
  charts, `neighbours` or the close-call rule on BOTH sides and regenerate, or CI fails. The server builds its chart data from
  `app.reference_charts` / `app.preflop_ranges` (the same functions the `make_*` scripts use); tests check it equals the JSON the
  web app ships.
- **The formula** has `ranked` as its own rating (source `ranked`, weight 1.0, its own tier floors; see the paragraph above) and
  dedupes the once-a-day rule per source. `POST /ranked/sets/{id}/submit` returns `ranked_before` and `ranked_after`.
- **The app** (`pages/train/RankedTable.tsx`, `RankedReview.tsx`; `?ranked=1`; a card on the Train hub): the calls are in
  `lib/api.ts`; `lib/rankedClock.ts` is the shot clock as arithmetic (15 s + a 30 s bank, a timeout is a miss, `resumeClock`
  doesn't refill the bank); `lib/rankedHeld.ts` keeps the answers on the device. It never records a ranked decision itself, and
  shows no right or wrong until the end. `Felt` and `Feedback` live in `pages/train/tableParts.tsx` (extracted from
  `PracticeTable.tsx`, no behaviour change).
- **Phone layout is part of it**: the clock is pinned under the top bar, the answers are one row above the tab bar, the table
  is small; an end-to-end check measures that nothing needs scrolling and nothing covers the hole cards.
- **A test that mocks `lib/api` and renders the Train hub** also needs `fetchRankedRating` and `listRankedSets` (the ranked
  screen loads them).
- **Not built:** the leaderboard, promotion sets, postflop spots. **Not verified:** a real phone, first-time users.

**Coach chat (2026-11-05)**: `POST /coach/chat` streams the same grounded coach (SSE `delta` /
`done` / `fallback` / `error` events; on any failure before the first word the reply is the app's own
explanation, never an error) and takes the conversation so far, so the learner can ask follow-ups.
The Drill's answer screen uses it (`components/CoachChat`, `lib/coach.ts` builds the context); the
lessons still use the one-shot `POST /coach`. `GEMINI_MODEL` may be a comma-separated list and
`GEMINI_THINKING_LEVEL` defaults to `minimal` (see docs/decisions.md for why, and for local-dev traps:
`SUPABASE_URL` and root certificates).

**AI coach (2026-11-05)**: each answered Train question has "Ask the coach", backed by
`apps/api`'s `POST /coach` (`app/coach.py`): a model (Gemini free tier, `GEMINI_API_KEY` /
`GEMINI_MODEL` env vars, unset = off) explains from the facts the lesson computed and never decides
what's right; any failure, no key, or a rate limit falls back to the app's own explanation. Sign-in
required. `GET /coach/status` (open, free) says whether a key is set on the deployment and why the last call failed
(`last_failure`, model + HTTP status only); the lessons' coach and the Drill's chat share one retrying, multi-model path. See
`docs/decisions.md` (including the unverified-model-name caveat).

**Poker Drill (2026-10-19)**: all of it is on `main`. That's the first
"Swipe Drill" (PR #27), then tap-only actions, the settings cog, table
colors, the pot on the table, bb amounts, and the "why" analysis with its
tap-to-open row (PR #28), plus the iPhone build and haptics (PR #29). See
`docs/decisions.md`:
`/drill` (`apps/web/src/pages/DrillPage.tsx`) is a mobile-first practice
game, rendered full screen *outside* the app shell (`App.tsx`: `/drill` is its
own route; every other path is `Shell`) with its own purple look, an X back to
the app, a settings cog (top right), a start screen, and a summary. A hand is a
felt-table scene — a big "You BB / out of position" seat badge, chips for what's
owed, the pot in the middle of the table, the board and your hand — and you
**tap** an action: Fold/Check/Call, then every legal bet or raise size as its
own button, labelled in bb with the % pot small (or the reverse; see settings).
There is no swiping. Each answer is graded against the
solver's mixed strategy for that exact hand (`lib/drill.ts`: best at >= 40% or
the solver's top action, acceptable at 10-40%, miss below) and the full mix is
shown. The deck is **pre-solved app data, not live solves**:
`apps/api/scripts/make_drill_deck.py` solves BB vs BTN single-raised-pot flops
with `RangeCfrTrainer` and writes `apps/web/src/data/drill-deck.json` (72 spots;
rerun the script after changing the solver, ranges, or bet menu — the deck does
not update itself). It needs no API, so it works offline. Scope is flop only,
one matchup, 100bb; haptics are an opt-in setting (off by default): real
taps via `@capacitor/haptics` in the native app, the Vibration API on Android
web, nothing on iOS Safari (`lib/haptics.ts`). The web build is installable to a
phone home screen (`public/manifest.webmanifest`, apple-touch icons). The
design plan lives on the `plan-swipe-drill` branch's `docs/plan.md`; the
decision record is `docs/decisions.md`'s 2026-10-19 entry. Bet sizes are
deliberately still 25/75/125 (33/66/100 was considered, deferred to the team).
After each answer the feedback screen also has a tap-to-open (inline `<details>`,
collapsed by default) explanation of **why the solver's favorite play is good**: `apps/api/app/drill_analysis.py` (run offline by the
deck script, shipped as each spot's `analysis` in the deck JSON) classifies the
hand (top pair, flush draw, ace high...) and the board, and computes equity
against the opponent's real range, where the hand ranks in its range, how often
the whole range takes each action, and the pot-odds price when facing a bet;
rules then turn those numbers into 3-4 plain bullets (value bet, semi-bluff,
pot control, ...), and it says outright when the solver is near-indifferent. The
numbers are computed; the reasoning sentence is the standard rationale applied by
rules, not derived from the solver, and the UI says so. Tests:
`apps/api/tests/test_drill_analysis.py` (pure, no database).
The settings sheet (cog) has a "Table color" picker (Purple / Midnight / Ocean /
Emerald, `lib/drillTheme.ts`) and a "Show bet sizes as" choice (bb-first or
%-first, `lib/drillSettings.ts`), both remembered in localStorage. Table color is
drill-only and themes only the scene via CSS variables under
`.game[data-theme=...]`; verdict colors, solver-bar colors and the white card
faces are fixed on purpose. Bet amounts in bb come from `lib/drill.ts`'s
`actionAmountBb`, which mirrors `betting_round.py`'s sizing arithmetic (a raise
is shown as "raise to") — keep the two in step if the bet menu changes.

The new solver is merged (PR #21) and deployed, hardened for Render's
free tier in PR #22 (single-threaded BLAS, one solve at a time with a 503
"busy", a 100s server time budget returning `converged: false`). Measured
on Render after: wide-range river 16s, worst-case deep wide flop 90s —
both fully converged, under the phone's 150s timeout. If that's still too
slow, a host with a full CPU (e.g. Cloud Run) would be ~10x faster — see
`docs/decisions.md`'s "Hardening /spots/solve" entry. `pytest apps/api`
has been run against the local docker-compose Postgres (2026-10-20, 129
passed, including the solve route), so that's no longer an open gap.

**Desktop redesign (all six phases done, 2026-10-20)**: `docs/desktop-redesign.md`
is the agreed spec (six phases; built as one commit per phase on the
`desktop-phase-1` branch, one PR at the end), with the design as clickable
HTML in `docs/desktop-redesign/mockup/` (screenshots alongside). Read it
before touching desktop layout. Hard rule: **nothing changes visually
below 1024px wide** (phones, Capacitor builds), and the Drill isn't
touched at all; the one agreed exception is the route merge in its §3.
**Phase 1 (foundation) is done**: the new tokens in `index.css`
(`--sidebar-bg`, `--divider`, `--surface-hover`, `--surface-3`,
`--success-text`, `--warning`/`--warning-subtle`, `--card-face`/`--card-ink`/
`--card-red`, light and dark), and `src/desktop.css` — every rule in it
inside `@media (min-width: 1024px)`: `.btn-primary` / `.btn-secondary` /
`.btn-ghost` / `.btn-danger`, `.section-label`, `.tabular-nums`. On desktop
a bare `<button>` inside the shell is no longer accent-filled; give every
new button a role class (one `btn-primary` per screen at most). The role
classes are inert under 1024px. `components/SegmentedControl` carries its
own CSS for both widths (under 1024px it copies SolvePage's existing
toggle; the mockup's pill above). User-facing "Stage N MVP" copy is gone,
and the uvicorn "is `apps/api` running?" hint only shows in dev builds
(`import.meta.env.DEV`), everywhere.
**Phase 2 (shell + routes) is done**: four nav destinations from
`lib/navigation.ts` — `/solve`, `/ranges`, `/library`, `/drill` — with the
old routes redirecting (`/` → `/solve` at the time, now `/train`; `/saved` → `/library`, `/type-in` →
`/ranges?mode=type`, `/import` → `/ranges?mode=paste`). This applies on
phones too, the agreed §3 exception: the phone nav shows four links.
`pages/RangesPage.tsx` is **interim**: a Pick / Type it / Hand history
switch (`?mode=`) over the unchanged Builder / Type in / Import pages,
until Phase 3 merges them. At >= 1024px, `App.tsx`'s shell swaps the top
header for `components/Sidebar` (nav with subtitles, a beginner's-guide
card with no link yet since the spec leaves its target TBD, and
`AuthStatus variant="sidebar"`: avatar + email + ghost Sign out, or a
Sign in button that opens the form) and adds a page-header bar per route.
Which layout renders is `lib/useIsDesktop.ts`, not CSS. jsdom has no
`matchMedia`, so tests see the phone shell unless they stub it
(`App.test.tsx`'s "at desktop width"). `<main>` sits at the same tree
position in both layouts, so crossing the breakpoint doesn't remount the
page. Pages without their own desktop layout yet (Solve, Library) still
render in their phone-width column (`.app-shell__main--narrow`); pages
marked `workspace` in `PAGE_HEADERS` fill the content area edge to edge.
**Phase 3 (Ranges) is done, desktop only**: `pages/RangesWorkspace.tsx` is
the merged rail-and-chart page (Pick / Type it / Hand history in the rail,
the chart, stats and save card on the right). There's no "get chart"
button: Pick and Type it fetch on every change (250ms debounce), and
"Read hand" loads a pasted hand. Phones kept the old Builder / Type in /
Import pages at the time (the desktop redesign's no-visual-change rule); the
mobile redesign's Phase 4 has since replaced and deleted them (below).
`pages/RangesPage.tsx` picks the layout. All
of them share `lib/useReferenceChart.ts`: fetch (only the latest request's
response is applied), the editable copy of the chart's range, `edited`, and
save. "Solve a flop from here" navigates to `/solve` with route state that
`App.tsx`'s `SolveRoute` turns into `SolvePage`'s optional `prefill` prop
(`lib/solvePrefill.ts`: both seats, one range, the stack). `RangeGrid` has
two optional props: `reset` (a toolbar button) and `showSummary`. On
desktop it gets the mockup's toolbar ("Paint with" pill, ghost Suits /
Reset / Clear), bigger cells, and weight drawn as a bottom-up fill. That
applies to Solve's grids on desktop too. (Phones use `RangeGrid`'s `mode`
prop instead; see the mobile redesign below.)
Not done in Phase 3: the save card's "Save as" name field. It needs Phase
5's `Spot.name`, and showing it before then would silently drop the name.
**Phase 4 (Solve) is done, desktop only**: all of Solve's state, derived
values and actions live in `pages/solve/useSolveSetup.ts`, called once in
`SolvePage`. (At the time phones kept the original markup; the mobile
redesign's Phases 2-3 have since replaced it with `pages/solve/phone/`.) At
>= 1024px `SolveWorkspace.tsx` renders from the same hook, so crossing the
breakpoint keeps the setup. Setup view:
- `ActionTimeline` (a restyle of StreetActions over `lib/handBuilder`)
- `BoardSlots` (five slots, `CardPicker` in a popover, "Or type it")
- a "Ready to solve" checklist
- a canvas with Ranges / Strategy tabs: one big `RangeGrid` with player
  tabs, and "Both players" cards using `components/MiniRange`

Ranges auto-load once preflop closes (`useSolveSetup`'s `autoLoadRanges`:
the preflop line, else typical ranges). Result view: a spot summary, an
accuracy card (`exploitability_pct` / `converged`, time measured
client-side), and Keep exploring (`solveText.ts`'s `exploreOptions`, only
legal moves; it appends an action and calls `solve(nextStreets)`, or opens
the next card's slot). Then `StrategyResult.tsx`: headline sentence,
stacked frequency bar, enlarged `StrategyGrid` (now with optional
controlled `selected` / `onSelect`, `showDetail`, `showLegend`), and a
selected-hand panel with advice rules and the suit view. Page header
actions are "Start over" and "Save spot". Save stores the setup, not the
result; see `docs/decisions.md` for how a saved hand is encoded.
`components/PageHeader` is shared, and a page sets `ownHeader` in
`PAGE_HEADERS` to render it with its own actions. Wording helpers (preflop
line, roles, accuracy tiers, advice) are pure functions in
`pages/solve/solveText.ts`, tested on their own. Not in Phase 4: hand
category labels and "Why?" (Phase 6).
**Phase 5 (Library + API) is done**:
- `Spot.name` (optional, max 120) is in `packages/schema`, with the TS
  regenerated. It lives in the JSONB `data` like every other `Spot` field,
  so there's no new column or migration. This departs from the spec, which
  asked for a column; see `docs/decisions.md`.
- `apps/api` has `PATCH /spots/{id}` (`{name}`) and `DELETE /spots/{id}`,
  owner-only, tested in `tests/test_spots_persistence.py`. `lib/api.ts`
  has `renameSpot` / `deleteSpot`.
- Desktop `/library` is `pages/library/LibraryWorkspace.tsx`: search, an
  All / Preflop / Postflop filter, a table, and a preview panel with Open /
  Duplicate / Rename / Delete (delete asks to confirm).
  `pages/LibraryPage.tsx` picks the layout; on phones it's now
  `LibraryPhone` (the mobile redesign's Phase 5 replaced `SavedSpotsPage`).
- Unnamed spots fall back to `lib/spotText.ts`'s `summarize()`.
- "Open" passes the spot as route state: preflop charts to Ranges
  (`RangesWorkspace`'s `initialSpot`, which shows the *saved* range via
  `useReferenceChart`'s `load(spot, startRange)` and keeps its name),
  setups with a board to Solve (`lib/solvePrefill.ts`'s `seedFromSpot`
  undoes `setupAsSpot`; `useSolveSetup(prefill, savedSpot)`).
- Ranges' save card now has the "Save as" name field. Solve names a save
  "{OOP} vs {IP} on {board}", or keeps an opened spot's name.

**Phase 6 (hand categories and "Why?") is done**:
- `POST /spots/solve` also returns `hand_categories` (169-type label to
  "Top pair, strong kicker") and `hand_reasons` (label to the Drill's
  rule-of-thumb bullets). They come from `apps/api/app/hand_notes.py`,
  which reuses `drill_analysis.py`'s classifier and `explain()`, so web
  and Drill share one source.
- The equity numbers come from `RangeCfrTrainer.combo_equities` (new),
  which reads the trainer's own payoff matrix, so nothing is recomputed.
  The notes take about 16ms on wide flop ranges.
- **Flop only**: `describe_hand` classifies against three board cards, so
  turn and river solves return `{}` and the panel leaves the category and
  the "Why?" out. Spots facing a raise or a jam get categories but no
  "Why?", since the price isn't known from the bet menu.
- A label's category is what most of its live combos are. The notes never
  fail a finished solve (an exception is logged and they're dropped).
- `solveSpot` normalizes both fields to `{}` for an older backend. The hand
  panel shows the category under the hand and a collapsed "Why?" with the
  honesty note ("the percentages come from the solve; the explanation is a
  rule of thumb").

**Mobile redesign (agreed 2026-11-03; all six phases, 0-5, done)**: `docs/mobile-redesign.md`
is the spec for everything under 1024px except the Drill, with the design as
clickable HTML plus screenshots in `docs/mobile-redesign/mockup/`. Read both
before touching phone layout. Phases 0-5 are built in order as one commit each
on the `mobile-redesign` branch, with a single PR at the end (not the spec's
PR per phase; the team's call). Hard rule,
the mirror of the desktop one: **desktop (>= 1024px) must not change**.
**Phase 0 (status bar) is done**: `body` no longer pads by the top safe-area
inset (that padding scrolled away, letting content slide under the Android
status bar). The phone header was made sticky to cover the inset; Phase 1
then replaced it with the sticky `TopBar`, which pads itself by the top inset.
Read insets as `--safe-top` / `--safe-right` / `--safe-bottom` / `--safe-left`
(`index.css`), which prefer Capacitor's injected `--safe-area-inset-*` over
`env()`: Capacitor 8's built-in SystemBars plugin sets those on Android (older
WebViews report `env()` as 0), so no status-bar plugin is needed. Not yet
confirmed on a real Android device.
**Phase 1 (shell) is done**: under 1024px `App.tsx` renders `TopBar` (sticky,
covers the status bar; page title, page actions, account button), the page in
a column at most 560px wide, a fixed `TabBar` (covers the gesture bar), and
`AccountSheet`. All of them are in `components/mobile/`, along with
`BottomSheet`, `ChipGroup`, `ActionBar` and a shared `mobile.css` (`.m-btn`
roles, `.icon-button`, `.m-label`). The old phone header and its inline sign-in
form are gone. `body` pads by no top or bottom inset.
- A page puts actions in the top bar with `<TopBarActions>` (a portal; nothing
  on desktop). Solve's "Start over" is the first.
- `useOpenAccountSheet()` (`lib/mobileShell.ts`) opens the account sheet. It's
  null on desktop, where the sidebar has its own sign-in. A signed-out Save
  opens it via `useReferenceChart.save()`, and so does the signed-out
  Library's Sign in button.
- `BottomSheet` pushes a history entry while open, so Android back / browser
  back closes it first. Closing queues its Back for a moment, and a sheet
  opening in that moment reuses the entry instead of pushing. Without that,
  StrictMode's double mount in development made Chrome's Back land before
  both entries, and sheets closed as soon as they opened.
- Tabs remember their route and scroll position. **Solve is kept mounted but
  hidden** (`SolveKeepAlive` in `App.tsx`), so its setup survives a tab switch
  and a trip into the Drill. The phone shell stays mounted under the Drill,
  and the Drill's X (`/`) returns to the last tab. Route state (prefill, a
  Library open) starts a fresh Solve. **Desktop keeps its old behavior on
  purpose**: Solve unmounts when you leave. (`/` now goes to `/train` on desktop too; see Rank.)
- Ranges and Library are remembered by URL only. When Phases 4 and 5 rebuild
  them, keep their choices in the URL.
- `SegmentedControl` under 1024px is now the mockup's 40px pill.
- Sign-in logic lives in `lib/useSignInForm.ts`, shared with `AuthStatus`.
- Nav icons are in `components/NavIcon`, shared with `Sidebar`.
- New tokens: `--bar-bg`, `--nav-active`, `--chip-border`,
  `--chip-border-hover`, `--chip-selected`, `--scrim`.
- See `docs/decisions.md`.

**Phase 2 (Solve steps) is done**: on phones Solve is four steps plus a
result screen, in `pages/solve/phone/`. `SolvePhone` routes them, and there's
one file per step: `HandStep`, `BoardStep`, `RangesStep`, `ReadyStep`, and
`ResultStep` (Phase 3). All of them run over the same `useSolveSetup` as desktop.
`SolvePage.tsx` is now only the layout switch.
- **Steps are in the URL**: `/solve?step=hand|board|ranges|ready|result`, one
  history entry each. With no `?step=`, Solve opens on the first step that
  still needs something (`firstOpenStep`).
- **Pure logic lives in `phone/phoneSteps.ts`**, tested on its own: step
  blockers, raise names and presets, typed-board parsing, accuracy wording.
- **Sheets**:
  - Raise (presets, plus a stepper in 0.5bb steps).
  - Starting stack.
  - Paste a hand history (fills everything, then jumps to Ready).
  - Card picker (rank, then suit).
  - Hand weight (0 / 25 / 50 / 75 / 100%).
- **Moving to a step from inside a sheet** replaces the sheet's history entry
  (`onSheetEntry()` in `lib/mobileShell.ts`) instead of pushing past it.
- **Shared with desktop**: desktop's error copy and range auto-load are now
  `pages/solve/SolveProblem.tsx` and `useAutoLoadRanges.ts`.
- **`RangeGrid`'s optional `mode` prop** (`"tap"`, which calls `onCellTap`, or
  `"paint"`, which writes `brush`) is the phone editor. Leave `mode` unset
  everywhere else.
- **`SegmentedControl` options** take an optional `detail`, shown as a
  second line.
- **`useSolveSetup.cancelSolve()`** drops the running solve's result. The
  server still finishes it.
- The Solve tab shows a dot while a solve runs and until its result is
  opened.
- Phone chips use **`m-chip`**, never `chip`: `DrillPage.css` owns a global
  `.chip`.
- `useSolveSetup`'s redo (`goForward`) has no UI any more and is a deletion
  candidate.
- Screenshot runs should build with `VITE_API_BASE_URL` pointing at a dead
  address. Production builds call the deployed API.

**Phase 3 (Solve result) is done**: `pages/solve/phone/ResultStep.tsx`.
- **Layout**: the board with an accuracy pill, the headline and mix, the
  strategy chart, Keep exploring pills, and a collapsed "About this solve".
- **Hand sheet**: tapping a hand opens desktop's `HandPanel` in a sheet.
  `StrategyResult.tsx` exports `HandPanel` and `FrequencyBar`, and
  `HandPanel` takes `showHand={false}` when the sheet's title shows the hand.
  Its phone styles live under `.m-hand-sheet`.
- **Top bar**: a page sets a title with a back arrow by rendering
  `<TopBarTitle>` (`TopBarTitleContext`). The result's back arrow goes to
  Ready. Save spot replaces Start over there; it saves the setup, and
  signed out it opens the account sheet.
- **Keep exploring** uses desktop's `exploreOptions`. It solves again on
  Ready, or goes to the board for the next card.
- **The strategy chart scrolls on phones**: `.m-result__grid` undoes
  `RangeGrid`'s `touch-action: none` there.

**Phase 4 (Ranges tab) is done**: on phones `/ranges` is
`pages/ranges/RangesPhone.tsx`, and `RangesPage.tsx` only picks the layout.
- **One page, three modes**: Pick, Type it, or Hand history. The chart follows
  the spot, with no "get chart" button.
- **Editing**: the range editor, then Save (a name sheet, or the account sheet
  when signed out) and "Solve a flop from here".
- **The old Builder / Type in / Import pages and `SpotBuilder.tsx` are
  deleted.** `SpotBuilder.css` stays, because its classes are shared across
  the app.
- **Shared with desktop**: Pick's logic, the chart title, the debounced
  auto-load and the Library-opened chart now live in `lib/rangesSpot.ts`, and
  the no-chart and error messages in `pages/ranges/ChartProblem.tsx`. Both
  layouts use them.
- **One phone range editor**: `components/mobile/RangeEditor.tsx` (Tap / Paint,
  brush, chart, hand-weight sheet), used by Solve's ranges step and Ranges.
- **Choices in the URL**: Pick's are `seat` / `before` / `raiser` / `stack`
  (replace, not push), and the typed phrase is `text`. Switching mode keeps the
  rest of the query. A pasted hand history isn't kept.
- **Shared CSS**: page building blocks (`.m-step`, `.m-section`, `.m-note`,
  `.m-field`, `.m-card`, `.m-link`, `.m-pills`...) moved from Solve's
  `phone.css` to `components/mobile/mobile.css`. Use them on new phone pages.
- `ActionBar` takes a `backLabel`, so its secondary button can say something
  other than "Back" ("Save").

**Phase 5 (Library) is done**: on phones `/library` is
`pages/library/LibraryPhone.tsx`: search, the All / Preflop / Postflop filter,
and spot cards. A card opens a sheet with a preview, Open in Ranges / Solve,
and Duplicate / Rename / Delete (delete asks first).
- Signed out, the page offers Sign in, which opens the account sheet.
- **Opening a saved spot works on phones now.**
- **Shared with desktop**: the data and actions live in
  `pages/library/useLibrary.ts`, used by both layouts. Each action returns
  `{ ok, spot? }` or the message to show.
- `SavedSpotsPage` is deleted, and its test cases moved to
  `LibraryPhone.test.tsx`.
- **What's left for the redesign**: real-device checks (status and gesture
  bars, Android back, the keyboard over inputs) and the single PR. These
  optional extras aren't done: swipe-down to close a sheet, haptics, and hiding
  the tab bar while the keyboard is open.

## Commands

This is a pnpm workspace (`apps/*`, `packages/*`) plus two standalone
Python projects (`apps/api`, `services/solver`) that aren't part of the
pnpm workspace but do depend on `packages/schema` via `pip install -e`.

### Web (`apps/web`)
```
pnpm install                 # from repo root, installs all JS workspace deps
pnpm dev:web                 # dev server
pnpm --filter web build      # production build (tsc -b && vite build)
pnpm --filter web lint       # oxlint
pnpm --filter web test       # vitest
pnpm check:web               # what CI's web job runs: lint, tests, build (run before every push)
pnpm hooks                   # once: run pnpm check:web automatically before every git push
```
**Read the exit code, not just "N passed".** Vitest fails the run for errors that happen in the
background after a test has finished ("Unhandled errors", e.g. an awaited function from a mocked
module that returns `undefined`) even when every test passes; that is how a red CI run got through
once. A test that mocks `lib/api` or `lib/auth` must give every function the component under test
awaits a resolved value (see `TrainPage.test.tsx`'s `beforeEach`).

### Schema (`packages/schema`) — the shared source of truth
Python (Pydantic, in `src/poker_solver_schema/models.py`) is authoritative;
TypeScript types in `generated/` are produced from it, never hand-edited.
After changing `models.py`:
```
cd packages/schema
pnpm generate                # runs export_json_schema.py, then json2ts
```
`generated/*.schema.json` (the intermediate JSON Schema) is gitignored;
`generated/*.d.ts` and `generated/index.ts` (the actual TS output) are
committed. If a model's exported names change, update the re-exports in
`generated/index.ts` by hand to match.

### API (`apps/api`) and solver (`services/solver`)
```
python -m venv .venv && source .venv/Scripts/activate   # or .venv/bin/activate on macOS/Linux
pip install -e packages/schema -e apps/api -e "services/solver[dev]"

cd apps/api && uvicorn app.main:app --reload                 # GET /health
cd services/solver && python -m poker_solver.kuhn_spike      # Stage 1 toy CFR spike demo
cd apps/api && python scripts/make_drill_deck.py             # regenerate the Poker Drill deck (~1 min)
cd apps/api && python scripts/make_open_ranges.py            # regenerate the Train tab's opening-range data
cd apps/api && python scripts/make_preflop_pairs.py          # regenerate the practice table's preflop data
cd apps/api && python scripts/make_flop_library.py              # regenerate the flop library (every hand, 24 flops, 3 matchups; ~3 min)
cd apps/api && python scripts/make_turn_library.py              # regenerate the turn library (BTN vs BB, 24 flops x 3 flop lines; ~3 min)
cd apps/api && python scripts/make_river_library.py             # regenerate the river library (re-solves flops and turns first; ~7 min)
pytest services/solver                                       # from repo root, or `pytest` from within services/solver
pytest services/solver/tests/test_range_cfr.py                # the live solver's theory + regression tests
pytest services/solver/tests/test_range_cfr_matches_reference.py  # the trainer vs its frozen pre-speed-up copy
python services/solver/benchmarks/bench_trainer.py            # timings; --reference for the old trainer
PYTHONPATH=apps/api python services/solver/benchmarks/sweep_dcfr.py   # DCFR parameter sweep
python apps/api/scripts/compare_bet_menus.py                  # what a custom bet menu costs
cd apps/api && python scripts/rank_calibration.py             # where simulated players land on the rank (sets the tier floors)
cd apps/api && python scripts/make_rank_fixtures.py           # rewrite the rating formula's shared test cases (apps/web/src/data/rank.fixtures.json)
cd apps/api && python scripts/make_ranked_pool.py             # rewrite the ranked pool's parity fixture (apps/web/src/data/ranked-pool.fixtures.json)
python services/solver/benchmarks/bench_joint.py              # joint turn+river sizes/timings; --accuracy for the sampling error
```
`apps/api` requires a reachable `DATABASE_URL` even to run `pytest
apps/api` — `/health` does a real `SELECT 1`, and `app.main` (imported by
every test module) creates the engine at import time. **Run the tests
against the local Postgres below, never Supabase**: the persistence tests
`TRUNCATE spots`, and `db.py` loads the repo-root `.env` (which may point
at Supabase) unless `DATABASE_URL` is already set — so set it explicitly:
```
DATABASE_URL=postgresql+psycopg://poker_solver:poker_solver_dev@localhost:5432/poker_solver pytest apps/api
```
Tests that never touch the database can run without Postgres: `DATABASE_URL=
postgresql+psycopg://x:x@localhost:5432/x pytest --noconftest apps/api/tests/test_solve_route.py
apps/api/tests/test_preflop_ranges.py ...` (the engine connects lazily and `--noconftest`
skips the fixture that runs Alembic) — handy when there's no local Postgres; CI still runs
the whole suite against a real one.
The test session runs `alembic upgrade head` itself (`tests/conftest.py`)
and signs its own tokens with a throwaway key, so tests need no Supabase
access. `db.py` loads `.env` itself via `python-dotenv` for bare
`uvicorn --reload` runs; docker-compose and Render set the real env var
directly, so that's a no-op there.

Schema changes to a table (`spots`, `lesson_progress`, `decisions`) go through Alembic, from `apps/api`:
edit its model (`SpotRow`, `LessonProgressRow`, `DecisionRow`) in `app/db.py`, then `alembic revision --autogenerate -m
"..."`, review the generated file, and `alembic upgrade head`. `alembic
check` confirms models and migrations agree. Deploys (the Dockerfile's
CMD, docker-compose) run `alembic upgrade head` before starting uvicorn.
Running the API locally (`uvicorn`) does not migrate — run `alembic
upgrade head` first. Requests to `/spots` (save/list) need `SUPABASE_URL`
set, for token verification.

### Local Postgres
```
docker compose -f infra/docker-compose.yml up -d db
```

### Windows gotcha
On Windows, a bare `python` on PATH can resolve to the Microsoft Store's
app-execution-alias stub instead of a real interpreter (fails with
"Python was not found..."), even when `py` works fine. This bites
anything that shells out to `python` — including `pnpm generate` in
`packages/schema`, which calls `python` internally. Fix: create/activate
the venv above (puts a real `python` first on PATH), or use `py -m venv`
if bootstrapping the venv itself hits the same issue.

## Architecture

Four services, one shared schema, request flow: `web -> api -> {solver, postgres, auth}`.

- **`packages/schema`** is the single source of truth for the `Spot` model
  (positions, effective stack in bb, board, action history, ranges) and
  `User`. Every entry path — button builder (Stage 2), text parser (Stage
  3), hand history import (Stage 4) — must converge on the same `Spot`
  shape from here; don't let any of those define their own parallel
  representation. `apps/web/src/lib/spot.ts` is where that convergence
  actually lives on the frontend: `buildOpenSpot`/`buildVsRaiseSpot` are
  shared by Ranges' Pick (`lib/rangesSpot.ts`) and `parseSpotText.ts` — a new entry path adds a
  call into `lib/spot.ts`, not its own inline `Spot` construction. `apps/api`
  and `services/solver` both `pip install -e` this package rather than
  depending on copies.
- **`apps/api`** (FastAPI) owns spot CRUD, auth glue, and orchestrating
  calls to the solver — it's the only thing that talks to Postgres and to
  `services/solver` directly. The frontend never calls the solver service
  directly.
- **`services/solver`** is intentionally its own package/service, not a
  module inside `apps/api` — Stage 5's real MCCFR engine is meant to be a
  long-running compute service (not request-scoped serverless), and
  keeping it separable now avoids an awkward split later.
  `kuhn_spike.py` is a **throwaway** CFR proof-of-concept on Kuhn poker
  (a toy game with a known closed-form equilibrium, game value -1/18),
  used to validate that CFR-family regret matching converges correctly
  before Stage 5's real solver depended on that assumption. Note: Kuhn
  poker has a *family* of equilibria (parameterized by alpha in [0, 1/3])
  — opening-action frequencies aren't a fixed point to assert on in
  tests; what's invariant is that the best hand always continues facing
  a bet (see `test_kuhn_spike.py`). The live solver is `range_cfr.py`'s
  `RangeCfrTrainer`: range-vs-range Discounted CFR for one postflop
  street (flop, turn, or river), heads-up, the locked bet-size menu —
  every combo of both ranges gets a strategy at every public node on
  every iteration, weighted by reach probability, and nothing is
  Monte-Carlo-sampled at all (runouts are enumerated exactly in
  `equity.py`'s precomputed equity matrix). Backed by
  `evaluator.py` (a from-scratch hand evaluator, plus `evaluate_seven`/
  `evaluate_seven_batch` fast paths that must stay exactly equal to the
  brute-force `evaluate_best` — `test_evaluator.py` checks that),
  `combos.py` (`HandRange`'s 169-type labels → concrete, board-aware
  combos), and `betting_round.py` (the betting abstraction as a pure,
  card-agnostic state machine). Convergence is measured, not assumed:
  `exploitability()` / `train_until()` — use them to compare any future
  change to the update rule or iteration policy. `postflop_mccfr.py`
  (the superseded Monte Carlo trainer) and `kuhn_spike.py` are no longer
  used by `apps/api` — real deletion candidates, kept for now rather
  than deleted reflexively. See `services/solver/README.md` for the
  module layout and how the trainer is validated, and the
  payoff-arithmetic subtlety worth knowing about before touching
  `betting_round.py`'s `terminal_utility` (`range_cfr.py`'s
  `_terminal_value` mirrors it). `apps/api`'s `POST /spots/solve`
  (`app/solve.py`) calls `train_until` and `label_strategies` — see
  `docs/decisions.md`'s 2026-10-06 entry for the request contract.
  `apps/web/src/pages/SolvePage.tsx` ("Solve") consumes it; multi-street
  solving (one tree spanning flop+turn+river, rather than one street at
  a time) is a separate, bigger future direction.
- **`apps/web`** (React + TypeScript + Vite) is the only consumer of the
  generated TS types in `packages/schema/generated`. Routed via
  `react-router-dom`, with `BrowserRouter` nested inside `App.tsx` (not
  `main.tsx`) so `App.test.tsx`'s `render(<App />)` needs no extra wrapper.
  Nav destinations and desktop page titles live in `lib/navigation.ts`.
  Screens live in `apps/web/src/pages/`; `apps/web/src/lib/api.ts` is the
  single fetch chokepoint (never throws — callers switch on a result's
  `kind` instead of try/catch), backing the reference-strategy lookup,
  the solver routes, and `saveSpot` / `listSpots` / `renameSpot` /
  `deleteSpot` (all four send the Supabase access token as
  `Authorization: Bearer`, which `apps/api` requires). `saveSpot` / `listSpots`
  were built against an assumed `apps/api` contract ahead of the
  endpoints and the token check shipping, since confirmed — see
  `docs/decisions.md`.
- Effective stack is modeled as a single symmetric number
  (`Spot.effective_stack_bb`) rather than per-seat, matching the
  heads-up scope locked in for Stage 5. Widening to per-seat stacks is a
  Stage 5+ change, not something to retrofit into the schema speculatively.
- `Spot.created_by` and the `User` model exist now (Stage 1) even though
  no auth/login UI ships until Stage 6 — this was a deliberate fix versus
  the original plan, to avoid retrofitting ownership onto existing rows
  later. Don't remove `created_by` as "unused" — `apps/api` now sets it
  from the verified token on every save (and mirrors it into the
  `SpotRow.created_by` column that `GET /spots` filters on).
