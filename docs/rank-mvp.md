# MVP: Train, Drill and Rank — design

Status: **proposed and built, not merged**. Phases 1 to 5 and the parts of phase 6 that need no phone or
people are done on branch `rank-mvp-design` (`pnpm check:web` passes; see §11 for what was verified and what was
not). The team has **not agreed to it yet**: ranked play was already on their planned list
(`docs/decisions.md`), so it needs a yes from the people who own the Train tab (wendling, Bryce) before it
merges. It is on its own branch, so going back to `main` costs nothing.

> **Update (2026-12-02): two separate ratings replace the single blended Rank described below.** There is now a **Drill**
> rating (flop and beyond, graded against the solver in the app; source `drill`) and a **Ranked** rating (preflop, graded by the
> server in ranked sets; source `ranked`), each with its own placement, window and **its own tier floors** (Drill 45 / 60 / 75 / 88;
> Ranked 55 / 68 / 80 / 90, from `apps/api/scripts/rank_calibration.py`). **The practice table's preflop hands are no longer rated**
> (the 0.5 weight in sections 3 and 12 is superseded). The numbers behind it: random play scores about 33 on the Drill and 41 in
> ranked, and playing the solver's own mix scores about 82 on the Drill (it mixes) and 100 in ranked (one right answer), so one scale
> meant different things on each. `GET /rank` returns both as `tracks` and keeps the Drill's fields at the top level for older apps.
> Where the sections below say "the rank", read "the Drill rating"; the design and reasoning in `docs/decisions.md` (2026-12-02)
> and `docs/ranked-6max.md` section 6 are current. The rest of this document describes the first version and is kept as history.

The next piece, a ranked mode for the 6-max table with server-graded sets and a leaderboard, is designed in
`docs/ranked-6max.md` (who owns which files: `docs/ranked-table-handoff.md`).

Audience: anyone (or any Claude Code session) implementing it. Read this whole file and `CLAUDE.md`
first. One PR per phase (§9).

---

## 1. The idea

The MVP's story is: **learn it, practice it, see yourself get better**. Training (lessons), the Drill and
a Rank are the product. The solver is the engine underneath that makes every answer trustworthy; the
Coach explains; Solve, Ranges and Library are the tools you reach for when you want to dig deeper.

The one rule that does not change: **the solver decides what is right, and the AI only explains.**
So the rank is a measure of *decision quality against the solver*, never of chips won (chips swing too
much, and a good decision can lose).

What "winning" looks like for a first prototype:
- a new person opens the app and, within a minute, is playing a Drill hand;
- after ~20 decisions they have a rank, and they can see it move;
- every miss is one tap from "why?";
- it feels smooth on a phone: no jank, no empty screens, no dead ends.

## 2. What existed when this was written (checked against the code, 2026-12-01)

| Piece | Where | What it does now |
|---|---|---|
| Drill grading | `apps/web/src/lib/drill.ts` `gradeAction` | Each answer is **best (1)**, **good (0.5)** or **miss (0)**. Best = the solver plays it ≥ 40% of the time or it is the top action; good = 10–40%. |
| Drill session | `apps/web/src/pages/DrillPage.tsx` | `answers` lives only in React state. Nothing is saved except a local best score. |
| Practice table | `apps/web/src/lib/practiceTable.ts` `applyAction` | Every decision is graded **correct / not** against the reference charts (not the solver). Not saved. |
| Lesson progress | `apps/api/app/routes/progress.py`, `lib/progress.ts` | Per account, newest attempt wins, works offline and signed out (localStorage first, server when signed in). |
| Navigation | `apps/web/src/lib/navigation.ts` | Five tabs: Solve, Ranges, Coach, Library, Train. On desktop `/` went to Solve; on phones the Drill's X returned to the last tab. **Changed in phase 5.** |
| Rank | `TrainPage.tsx` | A greyed-out "Ranked play" card under "Coming soon". **Replaced by the rank card in phase 4.** |

The gap was data: nothing recorded individual decisions, so there was nothing to rate. Phases 2 and 3 added it.

## 3. Rating rules

### 3.1 Scoring one decision
- **Drill:** points 1 / 0.5 / 0 straight from `gradeAction`, weight **1.0**.
- **Practice table:** correct = 1, not = 0, weight **0.5**. It is graded against approximate charts, not the
  solver, so it counts for less and the UI says so ("graded against the reference charts").
- Lessons do not count in the MVP (they are teaching, not testing).

### 3.2 Turning decisions into a rank
- **Form** = the weighted average of points over the last **50 counted decisions**, as a percentage.
- **Placement:** under **20** counted decisions you are "Unranked", with a visible "12 of 20 to place" bar.
- **Tiers** (placeholder thresholds, see §3.4): Bronze, Silver, Gold, Platinum, Diamond.
- **No flicker:** you are promoted when form reaches a tier's threshold, and demoted only when it falls
  **3 points below** it.
- **Anti-farming:** a given spot counts once per UTC day. Repeats that day are still graded and shown, but
  carry weight 0 for the rank.

### 3.3 The honest limit
The Drill deck is 72 spots (12 boards), so a rank partly measures how well you know *this* deck.
Mitigations: the practice table deals from many preflop spots (`preflop-pairs.json`), the once-per-day rule
stops grinding one spot, and growing the deck is the real fix (out of scope here). Say this plainly in the
docs; do not pretend the rank is a general poker rating.

### 3.4 Calibrating the thresholds
`apps/api/scripts/rank_calibration.py` plays simulated players over the real Drill deck (72 spots, 50-decision
windows, 3,000 runs each) and prints the form each reaches. Results:

| Simulated player | Median form (p10 to p90) |
|---|---|
| picks any action at random | 33 (27 to 41) |
| picks the solver's favorite 60% of the time | 74 (66 to 81) |
| plays the solver's own mixed strategy | 82 (78 to 86) |
| picks the solver's favorite 75% of the time | 84 (77 to 90) |
| picks the solver's favorite 90% of the time | 94 (89 to 98) |
| always picks the solver's favorite | 100 |

The thresholds in `app/rank.py` and `lib/rank.ts` come from that, so each tier is a real skill level:

| Tier | Form | Roughly |
|---|---|---|
| Bronze | below 45 | guessing (random play sits at 33) |
| Silver | 45 to 59 | better than guessing |
| Gold | 60 to 74 | the favorite about 60% of the time |
| Platinum | 75 to 87 | the favorite about 75% of the time, or the solver's own mix |
| Diamond | 88 and up | the favorite about 90% of the time or more |

One thing this exposes: the Drill rewards picking the solver's *most frequent* action, so even a player who
copies the solver's mixing exactly scores about 82 (Platinum). Diamond therefore means "plays the solver's
favorite almost every time", not "plays the solver's exact mix". That is fine for an MVP, and worth saying
honestly in the app. Re-run the script if the deck or the grading changes.

**With the practice table in the mix (2026-12-01).** The script now also plays the table's 801 close calls
(the table deals only those, see `docs/decisions.md`) at weight 0.5, in Drill-only, table-only and 25/25 sessions
(1,500 runs per player). The floors above hold:

| Player | Drill only | Table only | 25 + 25 |
|---|---|---|---|
| picks any action at random | 33 | 38 (p90 48) | 35 |
| picks the favorite / right answer 60% of the time | 74 | 76 | 75 |
| picks it 75% of the time | 84 | 85 | 84 |
| picks it 90% of the time | 94 | 94 | 94 |

- At equal skill a table-only window lands about 2 points above a Drill-only one, and a pure guesser scores 38
  instead of 33 (the table has two or three options, one of them right). About one table-only guesser in ten
  reaches Silver. Not enough to move a threshold.
- The weight only matters when sources are mixed: the form is a weighted average, so in a window that is all
  table the 0.5 cancels out. Keeping it at 0.5 means a Drill answer moves a mixed window twice as far.
- The table's "mix" player is the same as "always right": the table has one right answer per hand.

## 4. Data

### 4.1 Table `decisions` (migration `0005`, built)

| Column | Type | Notes |
|---|---|---|
| `user_id` | uuid | From the sign-in token, never from the body. Half of the primary key. |
| `id` | uuid | **Made by the client**, so a retried upload is harmless. The other half of the primary key, so one account's ids can never touch another's rows. |
| `source` | text | `drill` or `table`. |
| `spot_id` | text, 64 max | The Drill spot id, or the practice-table spot key. |
| `verdict` | text | `best`, `good` or `miss` (the table has no `good`). |
| `points` | real | 1, 0.5 or 0. The server rejects a mismatch with the verdict. |
| `decided_at` | bigint | Client ms. Rejected if more than 24 h in the future (same rule as `progress.py`). |

Index on `(user_id, decided_at)`. No weight column: the weight (the source's weight, and zero for a repeat
the same day) is worked out when the rank is computed, so changing the formula never needs a migration.
Each account keeps its latest 2,000 decisions and older ones are pruned. Each user only ever sees their own rows.

### 4.2 API

```
POST /rank/decisions     body: { "decisions": [ {id, source, spot_id, verdict, points, at}, ... ] }   (≤ 50)
                         → 200 RankSnapshot        (idempotent on id; unknown ids are inserted)
GET  /rank               → 200 RankSnapshot

RankSnapshot = {
  "tier": "silver" | null,              // null while placing
  "form": 62.5,                          // percent, null while placing
  "counted": 34,                         // decisions that have counted so far
  "placement": { "done": 20, "needed": 20 },
  "next": { "tier": "gold", "form_needed": 65 } | null,
  "recent_form": [58.0, 59.5, 61.0, ...] // last ~20 points, for a small trend line
}
```

The **server** computes the rank (one source of truth). Both sides use the same formula, so:

### 4.3 One formula, two languages
Signed-out play and offline play still need a rank, so the formula exists in TypeScript
(`apps/web/src/lib/rank.ts`) **and** Python (`apps/api/app/rank.py`). A shared fixture file of
decision lists and expected snapshots (`apps/web/src/data/rank.fixtures.json`, like
`handBuilder.fixtures.json`) is run by a test in each language, so they cannot drift.

### 4.4 Signed out and offline
- Decisions are written to localStorage first (per account or "guest", like `progress.ts`).
- When signed in, they are queued and uploaded in batches. A failed upload is retried later; ids make that safe.
- Signing in merges the guest history into the account. The banner is "Sign in to keep your rank".

## 5. Screens and flow

**Front door.** Train becomes the first tab and `/` opens it. Solve, Ranges, Coach and Library stay as the
deeper tools. (Open question §10: the exact tab order.)

**Train hub (top to bottom):**
1. **Rank card**: tier badge, form, a progress bar to the next tier ("4 points to Gold"), or the placement
   bar ("12 more decisions to place").
2. **Up next**: the next lesson, as today.
3. **Play the Drill**: a large button.
4. Lessons and the practice table below.

**Drill:**
- During play: a small, quiet rank ticker that moves after each answer (no popups).
- On a miss: the existing "Why?" row, plus one tap to ask the Coach.
- Session summary: "Silver · 62% → 66%", the misses to review, **Play again** as the main button.
- Promotion: a short celebratory moment (badge animation, plus the existing opt-in haptics). Demotion is
  shown calmly and framed as "one more good session".

**First run:** the first Drill starts as placement ("20 hands to find your level"), with no sign-in wall.

## 6. Polish and fluidity: what "done" means

The goal is a prototype that feels finished. A phase is not done until these hold:

- **Speed:** the first Drill card appears instantly (the deck is local). Route changes feel instant. Nothing
  waits on the network to show a result; the rank updates optimistically and corrects itself.
- **Motion:** transitions 150–250 ms, one easing curve everywhere, and `prefers-reduced-motion` respected.
- **No layout shift:** reserve space for the rank card and ticker; skeletons, never a blank gap.
- **States:** every screen has an empty, loading and error state written in plain words, and no dead ends
  (the Coach's "never dead-ends" rule applies everywhere).
- **Touch:** targets ≥ 44 pt, nothing hidden behind gestures, keyboards never cover inputs.
- **Accessibility:** rank changes announced with `aria-live`, contrast checked in every table theme, labels
  on every control.
- **Consistency:** one set of design tokens in `index.css`; no one-off colors.
- **Proof:** tested on a **real iPhone and an Android phone**, not only a desktop browser, and watched with
  3–5 first-time users. Fix what they stall on before adding anything.

## 7. Where the solver comes in
The rank is only as good as the grades. Every Drill grade comes from the solver's mix for that exact hand;
the "why" rows and the Coach read the same data. Nothing in this design asks the solver to do new work.

## 8. Out of scope for the MVP
Chips and a bankroll, matchmaking, leaderboards, opponent types, a solver-driven 6-max table (the solver
handles two players on one street), the "Also solve the river" checkbox, and a bigger Drill deck.

## 9. Build order (status: 1 to 5 built, 6 started)

1. **Calibration + formula (built):** `rank_calibration.py`, `rank.ts`, `rank.py`, shared fixtures and tests.
2. **Storage (built):** the `decisions` migration, `POST /rank/decisions`, `GET /rank`, API tests (including idempotency,
   bad points, future time, per-user isolation).
3. **Recording (built):** `lib/decisionLog.ts` keeps every graded decision on the device (per account, or a guest log the account claims at its first sync) and uploads in batches of 50, marking each batch done as it lands; `lib/useRecordDecision.ts` is called by the Drill and the practice table. A failed upload keeps everything waiting for the next sync. Syncs run one at a time (the screen opening, the timer and the Drill's summary can all ask at once), with at most one follow-up queued, so a decision is uploaded once. Verified end to end in Chrome against the real API and a local database (18 checks: a new account, a second device, signing in after playing signed out, the network dropping and coming back, a rejected sign-in).
4. **UI (built, except the in-play ticker):** `components/Rank/` has the badge (a shield per tier, one pip per step), the Train hub's rank card, the Drill start screen's chip, and the Drill summary's "what this session did" (promotion and placement are celebrated, a demotion is calm). `lib/useRank.ts` keeps it live (device count signed out, the server's rank signed in, a placeholder while it loads); `lib/rankView.ts` holds the wording and arithmetic. **Not built: the quiet in-play ticker.** A signed-in player's true rank needs the server, so a number that moves after every answer would be a guess that the summary then corrects; the summary and start chip carry the story instead. Revisit once there is real play to look at.
5. **Navigation (built):** the order is Train, Solve, Coach, Ranges, Library on the phone tab bar and the desktop sidebar (both render from `lib/navigation.ts`), and `/` opens Train on both layouts; the Drill's X, which goes to `/`, returns to the last tab (Train until another has been visited). The Train subtitle and page description now mention the Drill and the rank.
6. **Polish pass (started; the parts I can do without a phone are done):**
   - Checked in Chrome: light and dark, 320px and 390px phones, desktop, keyboard focus, no console errors.
   - A rejected sign-in now says "Your sign-in has expired" with a Sign in again button, not "Offline" (`SyncResult.reason`).
   - Inline "Sign in" links have a ~44px tap area (an invisible overlay, so the text's spacing is unchanged) and a visible focus ring.
   - The device's rank is cached until the stored log changes (a full 2,000-decision history cost ~1.6 ms per render on a laptop, and the Drill re-renders on every answer).
   - **Still to do, and needs people or a phone:** try it on a real iPhone and Android phone (status bar, safe areas, the keyboard over inputs, haptics, scroll feel), and watch 3 to 5 first-time users.

Keep CI green at every step (`pnpm check:web`, the API suite including Alembic).

## 10. Questions for the team (all still open: the team has not seen this)
1. Is ranked play yours to build, or should this branch own it? (It is on the planned list.)
2. Tier names and the final thresholds, after the calibration run.
3. Tab order: Train, Solve, Coach, Ranges, Library (built this way; easy to change in `lib/navigation.ts`).
4. ~~Should the practice table count at 0.5, or not count until it is solver-backed?~~ **Answered (proposed): keep
   0.5.** It deals 801 close-call spots (far less farmable than the Drill's 72), the calibration holds with it in
   the mix (§3.4), and it grades against approximate charts, which is why it does not get full weight.
5. `CLAUDE.md` says the Dockerfile's CMD runs `alembic upgrade head` before starting uvicorn, so the new
   table should migrate itself on deploy. Confirm Render builds from that Dockerfile (migration `0004` for
   the Coach needs the same thing).

## 11. What was verified, and what was not

**Verified**
- `pnpm check:web` (lint, tests, build): 656 web tests pass, no lint warnings from the rank files.
- 40 Python tests for the formula (`tests/test_rank.py`) and the route (`tests/test_rank_route.py`); `alembic check` is
  clean and migration `0005` goes up, down and up again. Run against a local Postgres, never Supabase.
- The formula agrees across both languages on all 13 shared cases, and the expected answers were checked by hand.
- An 18-check run in Chrome against the real API and a local database, with a stand-in for Supabase's public keys,
  so no real account was involved: a new account, a second device on the same account, signing in after playing
  signed out (the guest hands moved to the account), the network dropping and coming back, and a rejected sign-in.
  Each check read the database directly. It found one real bug (duplicate uploads), now fixed and covered by tests
  that fail on the old code.
- Looked at in light and dark, at 320 and 390px phones and on desktop, with the keyboard, and with no console errors.

**Not verified**
- A real iPhone or Android phone: the status bar and safe areas, the keyboard over inputs, haptics, scroll and
  animation feel, the iOS app build.
- Anyone using it for the first time.
- The full API test suite in CI. Locally 38 solve and saved-spot tests fail, exactly as they do on plain `main`
  (a local Python setup problem, not this branch), so CI is the real check once this is pushed.
- The in-play ticker was left out on purpose (a signed-in player's true rank needs the server).

**Known limits**
- The deck is 72 spots, so the rank partly measures knowing this deck (§3.3). Growing it is the real fix.
- Diamond means "plays the solver's favorite almost every time", not "plays the solver's exact mix" (§3.4).
- ~~A signed-out player sees two "Sign in" buttons on the Train screen (the top bar's and the rank card's).~~
  Fixed 2026-12-01: the rank card's note now points at the top bar's account button (or the desktop sidebar)
  instead of offering its own Sign in button.
