# Ranked 6-max: a test you can't redo, graded by the server

Status: **built on branch `ranked-6max`, not merged** (2026-12-02). Steps 0 to 4 of section 11 are done and checked end
to end; the leaderboard (section 8), promotion sets and postflop spots are not built. The team has not agreed to it yet.
See section 13 for what was verified and what was not.
Audience: anyone (or any Claude Code session) building it, and wendling, who owns the dealing and the solved data.
Read first: `docs/rank-mvp.md` (the rating, the tiers, the once-per-day rule) and `docs/ranked-table-handoff.md`
(who owns which files). This doc is the **ranked** side of that split.

---

## 1. The idea

The 6-max practice table is for **learning**: you see the answer after every hand, the coach explains, you try again.
Ranked is the **test**: a fixed set of hands, no answers until the end, a clock, a result that counts and can't be
redone. Practice makes you better; Ranked shows how good you are.

| | Practice (today) | Ranked |
|---|---|---|
| Feedback | After every decision | **None until the set ends**, then a full review |
| Unit | Endless hands | **A set of 15 decisions** (about 5 minutes) with a result |
| Pressure | None | **A shot clock** (15 s a decision, with a small time bank). A timeout is a miss. |
| Hands | Random close calls, repeats possible | **Hands you haven't faced lately**, dealt by the server (1,314 close-call spots to draw from) |
| Coach | Available | **Off during the set**, open in the review |
| Grading | In the app, against the charts | **By the server**, against the same charts |
| Counts toward rank | Half weight | **Full weight** (`source: "ranked"`) |
| Needs | Nothing | **A sign-in and a connection** |
| Offline | Works | Doesn't (Practice and the Drill still do) |

Ranked requires an account on purpose: a result that counts has to belong to someone, and a leaderboard (§8) needs names.

## 2. Decision spots, not full hands

Today's practice table plays a **hand through**: bots act, you may face a 3-bet, it may continue to a flop. Ranked v1 deals
**independent decision spots** instead: a `SpotRef` (`kind`, `hero`, `opponent`, `hand`; `lib/practiceTable.ts`) is one
decision with its history shown, like a lesson question. The client draws the table with `nodeFor(ref)`, which already
exists and already knows the table, the options and the right answer.

Why: a spot is graded by a **lookup** (is this hand in the open range, the 3-bet range, the flat range...), so the server
can grade it without simulating bots, and one answer never depends on another. A test measures separate decisions; it
doesn't need the continuity of a hand. The cost is some of the "playing a hand" feel, which Practice keeps.

**v1 is preflop only**: `open`, `vs-open`, `vs-3bet`, `vs-4bet`, 100bb. Flop, turn and river spots come later (§11) because
their solved data (about 19 MB of libraries) lives in the web app and isn't in the API's image.

## 3. Why the server deals and grades (the trust problem)

Today `POST /rank/decisions` **believes** the points the app sends, and the charts ship inside the web bundle. That is fine
for a personal rank, and not fine for anything compared between people: a short script could post perfect answers. So for
Ranked:
- the **server deals** the set and keeps what it dealt;
- the app sends back only **the answers**; the server **grades** them;
- the server writes the resulting decisions itself, and `POST /rank/decisions` **refuses** `source: "ranked"` from a client.

**What this stops:** forged scores, replaying a set, re-rolling for an easy set.
**What it does not stop (be honest about it):** a player looking the answer up. The same charts are in the app for Practice,
so someone can read the right action for a dealt hand from a second tab. The shot clock makes that costly, and the board is
labeled unproctored, but it cannot be prevented while Practice ships the charts. See §9.

## 4. The set

- **15 decisions**: 5 `open`, 5 `vs-open`, 3 `vs-3bet` and 2 `vs-4bet`, all **close calls** (a neighbouring hand gets a
  different answer; the table-data side's `isCloseCall` rule). The pool is 1,314 spots (245 open, 556 vs-open, 422 vs-3bet,
  91 vs-4bet), so a set rarely repeats.
- **Seeded and repeatable**: a set is made from a seed (stored with the set), so the server can always regenerate it.
- **Unseen**: it avoids spots this player faced in ranked in the last N sets (the pool is about 800 close calls, so 15 a
  set rarely repeats). The existing once-per-day rule (`docs/rank-mvp.md` 3.2) also still applies.
- **One active set at a time.** It expires 30 minutes after it is dealt. An expired set counts nothing, but dealing sets is
  capped (10 a day) so you can't deal and abandon until you like the hands.
- **The clock.** 15 s a decision plus a 30 s bank to spend across the set. Running out is a miss (graded as the worst answer,
  so it can't be better than guessing). The clock starts when a spot is shown, not when the server answers. The client
  enforces it; the server only checks that the total time from deal to submit is plausible (not faster than a human could
  read, not longer than the expiry), because a client-side timer is a courtesy, not a guarantee.
- **No going back.** An answer is locked when given. Answers are held in the app and sent together at the end (one request),
  so a dropped connection mid-set doesn't lose it; if the submit itself fails it retries, and the set stays valid until it expires.

## 5. The server

New file `apps/api/app/ranked.py` (pure: pool, dealing, grading) and routes in `app/routes/ranked.py`. The chart data is
**not copied**: the two scripts that write `open-ranges.json` and `preflop-pairs.json` already build it from
`app.reference_charts` and `app.preflop_ranges`, and the server calls the same functions.

### Table `ranked_sets` (migration `0006`)
| Column | Notes |
|---|---|
| `id` uuid (pk) | |
| `user_id` uuid | from the token, never the body; indexed with `dealt_at` |
| `seed` bigint | the set is regenerable from this |
| `spots` jsonb | the dealt `SpotRef`s, in order (what to grade against) |
| `dealt_at`, `expires_at` | ms |
| `submitted_at` null | set once; a second submit is refused |
| `score`, `correct` null | filled when graded |

### Endpoints (signed in, owner-only)
- `POST /ranked/sets` → `{ id, spots: [{kind, hero, opponent, hand}], clock: {perSpotMs, bankMs}, expiresAt }`. **No answers.**
  409 if one is active; 429 over the daily cap.
- `POST /ranked/sets/{id}/submit` with `{ answers: [{ spot: i, action, ms }] }` → `{ results: [{correct, best, explanation}],
  score, rank: <RankSnapshot> }`. Grades, writes the decisions (below), returns the rank before and after.
- `GET /ranked/sets` (recent sets, for a history list).

### Grading and parity
`grade(ref, action)` is a lookup in the same data the web's `nodeFor` reads. The risk is **two graders** (TypeScript's
`nodeFor`, Python's `grade`) disagreeing. So, like the rank formula:
- a committed fixture `apps/web/src/data/ranked-pool.fixtures.json` lists every close-call spot id and its right action;
- a vitest test checks `nodeFor` against it and a pytest checks `ranked.grade` against it, so CI fails if they drift;
- the pool itself is generated by one function and compared the same way (`scripts/rank_calibration.py` already builds the
  pool in Python; that code moves into `app/ranked.py` and the script imports it).

### Writing the decisions
On a valid submit the server inserts `decisions` rows itself: `source: "ranked"`, the spot id (`{kind}:{hero}:{opp}:{hand}`,
within the 64-character limit), points 1 or 0, `decided_at` = the submit time. `POST /rank/decisions` rejects `ranked`.

## 6. How it feeds the rank

- **`ranked` is a new source in `SOURCE_WEIGHT`, weight 1.0** (`app/rank.py` **and** `lib/rank.ts`, with new fixture cases;
  the usual "change both together").
- **One formula fix.** Today a spot counts once per UTC day *across all sources*, so practicing a spot this morning would
  zero the same spot dealt in a ranked set tonight. The dedupe key becomes `(source, spot, day)`.
- **Two separate ratings, not one blended Rank (built).** The **Drill** rating (flop and beyond, graded against the solver in
  the app) and the **Ranked** rating (preflop, graded by the server). They are not combined: the same skill scores differently on
  each (random play scores about 33 on the Drill and 41 in ranked; playing the solver's own mix scores about 82 on the Drill and
  100 in ranked), so each has its own tier floors (Drill 45 / 60 / 75 / 88, Ranked 55 / 68 / 80 / 90, from the calibration), and
  only Ranked, being server-graded, can ever feed a public board. See `docs/decisions.md` (2026-12-02, "Two separate ratings").
- **Practice is not rated** (changed from 0.5). Practice is for learning and Ranked is the test, so the practice table's preflop
  hands count toward neither rating; the formula ignores them and the app no longer records them. Its postflop steps are graded
  against the solver and still count toward the Drill rating. *This reverses a choice the team made on purpose* (the table counted
  at 0.5), so it needs their agreement before this merges.
- **Calibration** (`scripts/rank_calibration.py`) simulates ranked sets as the server deals them (and the Drill deck) and prints, per track, the share of 50-decision windows in each tier, so each track's floors come from data.

## 7. Screens (`pages/train/RankedTable.tsx`, its CSS and tests)

1. **Start.** Your Ranked rating, the rules in four lines (15 hands, 15 s each, no answers until the end, counts
   fully), the best recent set, and **Start**. Signed out: "Ranked needs an account" with the sign-in button. Cold server
   (Render's free tier sleeps): a "Waking the server" state, and the clock only starts once the hands are on screen.
2. **Playing.** The table (reusing the extracted `Felt`), the question, the options, a clock ring and the bank. After you
   answer it says only "Answered" and moves on. No right or wrong, no coach.
3. **Result.** Score ("12 of 15"), the rank change (the existing `RankChange`), and a **review** of all 15: your pick, the
   right action, the explanation (the extracted `Feedback` pieces), and the coach on tap. A promotion or first placement is
   celebrated as in the Drill.
4. **History.** A short list of recent sets with their scores.

States to design, not leave to chance: expired set, a submit that is retrying, the daily cap, a failed deal, the app closed
mid-set (the set is still active for 30 minutes and resumable from the answers already held on the device), reduced motion,
phone safe areas, and a **relaxed clock** option (off by default) that doubles the time, for accessibility.

## 8. The leaderboard (stage 2, after server-graded sets work)

Only ranked, server-graded results appear, so a board entry means something.

- **A display name.** There are none today. New table `profiles` (`user_id`, `display_name` unique ignoring case,
  `hidden`, `created_at`), set once from a small "Choose a name" step the first time you open the board. 3 to 20
  characters (letters, numbers, space, `_`, `-`), a short blocklist, and **never an email or id on the wire**. You can hide
  yourself. Moderation is manual for now (an admin edits the row); say so.
- **Who appears.** A Ranked rating (§6), at least two ranked sets, a display name that isn't hidden.
- **Boards.** All-time, and **this week** (sets submitted in the last 7 days, so a newcomer has something to chase).
  Top 50, plus your own position and the people just above and below you.
- **Refresh.** Computed at most every **10 minutes** and cached in the server's memory ("updated 4 minutes ago"). One Render
  instance, so an in-memory cache is enough; it also keeps the free tier's database quiet.
- **Endpoints.** `PUT /profile` (the name), `GET /ranked/leaderboard?scope=all|week` →
  `{ updatedAt, entries: [{place, name, tier, form, sets}], me: {...} | null }`.
- **Where.** Train, Ranked, "Leaderboard" beside "History".
- **Honest label.** "Unproctored: scores are graded by the server, but anyone can read the charts." See §9.

## 9. What this does not solve

- **Looking up answers** (§3). A shot clock and a label, not a fix.
- **A small, preflop-only, 100bb pool.** 800 close calls is plenty for a set but the rank measures preflop chart knowledge
  here, and the charts are approximate (`docs/reference-chart-coverage.md`). Say so on screen.
- **Free-tier hosting.** Render's free API sleeps and has one worker; a cold start can take about 30 s. The start screen must
  handle it, and a spike of players would be slow. Fine for now; revisit before real traffic.
- **Two graders** (§5). Held together by fixtures, the same pattern as the rank formula, but it is a standing cost.
- **Accounts.** Anyone can make a second account to re-roll a set; fixing that needs more than the MVP warrants.

## 10. Who touches what (from `docs/ranked-table-handoff.md`)

**Mine (ranked):** `pages/train/RankedTable.tsx` (+ CSS, tests), `lib/rank*.ts`, `lib/decisionLog.ts`, `lib/useRank.ts`,
`components/Rank/`, `apps/api/app/rank.py`, the new `app/ranked.py`, `app/routes/ranked.py` and `profile` routes, migrations
`0006`/`0007`, this doc and `docs/rank-mvp.md`.

**What I need from the table-data side** (asked, not done by me; the rule is not to edit their files):
1. **Nothing in `PracticeTable.tsx` until the `Felt` / `Feedback` extraction merges** (they already agreed to this).
2. ~~A pure list of the close-call spots~~ **Not needed after all.** The parity test (`lib/rankedPool.test.ts`) enumerates every
   spot through the existing `nodeFor` and `isCloseCall`, so nothing new is required from `practiceTable.ts`.
3. **A heads-up before they change the dealing rules or the charts.** A change to either changes the right answers, so the
   Python grader and the fixture must change with it (the parity test will fail loudly if not).

**Shared, one person at a time:** `PracticeTable.tsx`, `TrainPage.tsx`. I touch `TrainPage.tsx` once, to add a Ranked entry.

## 11. Build order (one small PR each)

0. **(done) Tell wendling, then the extraction:** `Felt` and `Feedback` moved into `pages/train/tableParts.tsx`, no behaviour
   change (branch `extract-table-parts`, its own small PR, not pushed until wendling has been told).
1. **(done) Formula:** the `ranked` source and the `(source, spot, day)` dedupe, in both languages, five new shared cases, and a
   ranked-only rating. (The calibration needed no change: a form is a weighted average, so 50 table decisions give the same
   result at any single weight.)
2. **(done) Pool and grader:** `app/ranked.py`, `scripts/make_ranked_pool.py`, the fixture and the parity tests on both sides.
3. **(done) Sets API:** migration `0006`, deal, resume, submit, history, `/ranked/rating`; `ranked` still refused on
   `/rank/decisions`; tests for a second submit, an expired set, someone else's set, a forged decision, the cap and a too-fast set.
4. **(done) Client:** the calls in `lib/api.ts`, `lib/rankedClock.ts`, `lib/rankedHeld.ts`, `pages/train/RankedTable.tsx` and
   `RankedReview.tsx`, a Ranked card on the Train hub (`?ranked=1`). Checked in Chrome end to end against a real API and database.
5. **Polish and a real phone**, then 3 to 5 first-time users. Ranked only goes live after this.
6. **Leaderboard:** migration `0007` (`profiles`), the name step, the board and its cache.
7. **Later:** promotion sets (pass a set to rank up), a daily set the same for everyone, postflop spots (needs the library
   data in the API image, loaded one flop at a time), short-stack (40bb) spots, and opponents that play differently.

## 12. What was decided while building (defaults taken, easy to change)

- **Set length 15**, clock **15 s plus a 30 s bank**, a **relaxed clock** option (double), **sign-in required**, **two separate ratings**
  (Drill and Ranked), **practice not rated**, **10 sets a day**, a set **expires after 30 minutes**. Each is a
  constant in `app/routes/ranked.py` or `app/ranked.py`.
- **All four kinds are in v1** (not only opens and defends), because the web engine's `nodeFor` and `isCloseCall` already
  handle `vs-3bet` and `vs-4bet`, so the parity fixture covers them.
- **The server-side time rules are deliberately light**: at least 0.5 s per answered hand in total, and the claimed times can't
  add up to more than the set took. A client-side clock is a courtesy, not a guarantee (section 4).
- **Decisions get ids made from the set id** (`uuid5`), so a retried submit can't double count, and the server writes them with
  the same once-a-day and 2,000-per-account rules as everything else.
- **Phone layout is part of the feature**, not polish: the clock is pinned under the top bar, the answers are one row pinned
  above the tab bar, and the table is small, so nothing needs scrolling while time passes. (Looking at the real screens found
  that the answer bar first covered the hole cards; it is now measured not to.)

## 13. What was verified, and what was not

**Verified**
- `pnpm check:web` (lint, 780 tests, build); the Python and web graders agree on all 1,314 spots and their right answers
  (`ranked-pool.fixtures.json`); 29 route tests, with the two that matter most (submit-once, no answers in the deal) checked to
  fail when the code is broken; migration `0006` up, down and up, `alembic check` clean.
- A 31-check run in Chrome against the real API and a local Postgres (a stand-in for Supabase's keys, no real account): a perfect
  set at a human pace, deliberate misses and the review, placing, closing the app mid-set and resuming, a second deal refused
  while one is open, a graded set refused a second time, a forged `ranked` decision refused, **an instantly-answered set
  refused as too fast**, the network dropping while sending and a retry, and signed out. Each read the database.
- The earlier 18 signed-in rank checks still pass.

**Not verified**
- A real iPhone or Android phone (status bar, safe areas, the keyboard, haptics, how the clock feels), and anyone playing it for
  the first time.
- The real shot clock running out (it is tested with fake timers; the browser run didn't wait 45 seconds).
- CI on GitHub for this branch, and Render (a cold start of about 30 s is handled on screen but not measured).

**Known limits** (also in section 9): the answers can be looked up in the charts the app ships; preflop only, 100bb, approximate
charts; the leaderboard is not built.

## 14. Open questions

1. **Set length.** `ranked-table-handoff.md` guesses 10; I propose **15**. Long enough to mean something, short enough for a phone.
2. **The clock.** 15 s plus a 30 s bank, and a relaxed option. Is a clock right at all for a learning app, or should it be
   opt-in "Blitz"?
3. **Sign-in required for Ranked.** Yes (§1). Agreed?
4. ~~One rank or two?~~ **Decided (2026-12-02): two separate ratings, no blended Rank** (§6).
5. **Practice is not rated** (it was 0.5): this reverses the team's own choice, so it needs their yes.
6. **Leaderboard names and moderation.** The rules in §8 are a first guess; who handles a bad name?
7. **Abandoned sets** (§4): no decisions counted but capped at 10 deals a day. Too lenient, or too strict?
8. **Render.** Can the API's image grow (the postflop libraries are about 19 MB) when we get to postflop sets?
