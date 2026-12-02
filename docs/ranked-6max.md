# Ranked 6-max: a test you can't redo, graded by the server

Status: **proposed** (2026-12-02), not yet agreed with the team.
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
| Hands | Random close calls, repeats possible | **Hands you haven't faced lately**, dealt by the server |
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

- **15 decisions**, a mix of `open` and `vs-open` with some `vs-3bet` / `vs-4bet`, all **close calls** (a neighbouring hand
  gets a different answer; the table-data side's `isCloseCall` rule), about half folds and half plays, all six seats.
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
- **Two numbers, and this one is a real decision (§12 Q4).** The personal **Rank** counts everything, including the
  trust-based Drill and Practice decisions. A public board must not rank by those, so the board uses a **Ranked rating**:
  the same formula over **ranked-source decisions only** (last 50, same tier floors, shown after 30 decisions, two sets).
  It's the same shield and tiers, labeled differently. The alternative, one number only, would let unverified decisions
  into a public ranking.
- **Practice stays at 0.5.** The team chose that on purpose; revisit it with real data.
- **Calibration** (`scripts/rank_calibration.py`) gains a `ranked` session (all close calls, weight 1) so the floors stay honest.

## 7. Screens (`pages/train/RankedTable.tsx`, its CSS and tests)

1. **Start.** Your rank and Ranked rating, the rules in four lines (15 hands, 15 s each, no answers until the end, counts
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
2. **A pure list of the close-call spots**, e.g. `closeCallSpots(): SpotRef[]`, exported from `practiceTable.ts`, with no
   random numbers in it. Today the pool is only reachable through `dealHand(rng, filter)`. The ranked screen and the parity
   test both need to enumerate it.
3. **A heads-up before they change the dealing rules or the charts.** A change to either changes the right answers, so the
   Python grader and the fixture must change with it (the parity test will fail loudly if not).

**Shared, one person at a time:** `PracticeTable.tsx`, `TrainPage.tsx`. I touch `TrainPage.tsx` once, to add a Ranked entry.

## 11. Build order (one small PR each)

0. **Tell wendling.** Then the **extraction** PR: move `Felt` and `Feedback` into `pages/train/tableParts.tsx`, no behaviour change.
1. **Formula:** the `ranked` source and the `(source, spot, day)` dedupe, in both languages, with new fixture cases and
   an updated calibration.
2. **Pool and grader:** `app/ranked.py`, the pool fixture and the parity tests on both sides.
3. **Sets API:** migration `0006`, deal and submit, the refusal of `ranked` on `/rank/decisions`, tests (including a second
   submit, an expired set, someone else's set, a forged `ranked` decision, and the daily cap).
4. **Client:** `lib/ranked.ts` (the API calls, the answers held on the device), then `RankedTable.tsx`: start, play with the
   clock, result and review. Checked in Chrome as before, then end to end against a real API and database.
5. **Polish and a real phone**, then 3 to 5 first-time users. Ranked only goes live after this.
6. **Leaderboard:** migration `0007` (`profiles`), the name step, the board and its cache.
7. **Later:** promotion sets (pass a set to rank up), a daily set the same for everyone, postflop spots (needs the library
   data in the API image, loaded one flop at a time), short-stack (40bb) spots, and opponents that play differently.

## 12. Open questions

1. **Set length.** `ranked-table-handoff.md` guesses 10; I propose **15**. Long enough to mean something, short enough for a phone.
2. **The clock.** 15 s plus a 30 s bank, and a relaxed option. Is a clock right at all for a learning app, or should it be
   opt-in "Blitz"?
3. **Sign-in required for Ranked.** Yes (§1). Agreed?
4. **One rank or two** (§6). I propose Rank (personal, everything) plus Ranked rating (public, server-graded only).
5. **Practice weight** stays 0.5?
6. **Leaderboard names and moderation.** The rules in §8 are a first guess; who handles a bad name?
7. **Abandoned sets** (§4): no decisions counted but capped at 10 deals a day. Too lenient, or too strict?
8. **Render.** Can the API's image grow (the postflop libraries are about 19 MB) when we get to postflop sets?
