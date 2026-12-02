"""Where do simulated players land on each rating? (docs/rank-mvp.md 3.4, docs/ranked-6max.md 6)

There are two separate ratings (app/rank.py), on different scales, so each gets its own tier floors from this script:

  drill   the real Drill deck's flop spots, graded 1 / 0.5 / 0 against the solver's mix (a mixed strategy: even perfect
          play of the mix scores about 82, because the Drill rewards the solver's most frequent action).
  ranked  ranked sets as the server deals them (app/ranked.py: 15 close-call preflop spots, 5 open, 5 vs-open, 3 vs-3bet,
          2 vs-4bet), graded 1 / 0 against the charts (one right answer, so perfect play scores 100).

Run from apps/api (no database, no network):

    python scripts/rank_calibration.py            # 400 windows per player
    python scripts/rank_calibration.py --runs 100 # quicker

Players:
  random      picks any legal action with equal chance (the floor: nobody should rank above Bronze by guessing)
  top         always picks the best action
  mix         plays the solver's own mixed strategy on the Drill; on ranked (one right answer) the same as `top`
  noisy-NN    picks the best action NN% of the time and a random one otherwise

A window is the WINDOW most recent counted decisions (50): a Drill session of 50 spots, or 3 ranked sets and 5 spots. Each
column after the percentiles is the share of windows that land in each tier, which is what the floors should be read against:
a random player should almost never leave Bronze, a 60%-right player should be Gold, 75% Platinum, 90% Diamond.
"""

from __future__ import annotations

import argparse
import json
import random
import statistics
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import rank, ranked  # noqa: E402

DECK = Path(__file__).resolve().parents[3] / "apps/web/src/data/drill-deck.json"
BEST, GOOD = 0.4, 0.1  # lib/drill.ts: BEST_FREQUENCY and GOOD_FREQUENCY. Keep in step.


def grade(spot: dict, chosen: str) -> float:
    mix = spot["mix"]
    top = max(spot["actions"], key=lambda a: mix.get(a, 0.0))
    f = mix.get(chosen, 0.0)
    if f >= BEST or chosen == top:
        return 1.0
    return 0.5 if f >= GOOD else 0.0


def pct(values: list[float], q: float) -> float:
    s = sorted(values)
    return s[min(len(s) - 1, int(q * len(s)))]


def drill_players(rng: random.Random):
    def top(s):
        return max(s["actions"], key=lambda a: s["mix"].get(a, 0.0))

    def rand(s):
        return rng.choice(s["actions"])

    def mix(s):
        return rng.choices(s["actions"], weights=[max(s["mix"].get(a, 0.0), 0.0) for a in s["actions"]])[0]

    def noisy(p):
        return lambda s: top(s) if rng.random() < p else rand(s)

    return {"random": rand, "mix": mix, "top": top, **{f"noisy-{int(p * 100)}": noisy(p) for p in (0.9, 0.75, 0.6)}}


def ranked_players(rng: random.Random):
    def rand(spot):
        return rng.choice(ranked.OPTIONS[spot.kind])

    def top(spot):
        return ranked.correct(spot)

    def noisy(p):
        return lambda spot: top(spot) if rng.random() < p else rand(spot)

    return {"random": rand, "mix": top, "top": top, **{f"noisy-{int(p * 100)}": noisy(p) for p in (0.9, 0.75, 0.6)}}


def drill_window(rng: random.Random, spots: list[dict], play) -> list[rank.Decision]:
    # One session a day, distinct spots, so the once-per-day rule never drops one.
    picked = rng.sample(spots, rank.WINDOW)
    return [rank.Decision("drill", s["id"], grade(s, play(s)), i * 1000, f"{i:04d}") for i, s in enumerate(picked)]


def ranked_window(rng: random.Random, play) -> list[rank.Decision]:
    # Sets as the server deals them, one a day (a spot may recur across days, never within one), then the latest 50.
    out: list[rank.Decision] = []
    for day in range(4):
        for i, spot in enumerate(ranked.deal_set(rng.getrandbits(32))):
            right = play(spot) == ranked.correct(spot)
            out.append(rank.Decision("ranked", spot.id, 1.0 if right else 0.0, day * rank.DAY_MS + i * 1000, f"{day}-{i:02d}"))
    return out[-rank.WINDOW :]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--runs", type=int, default=400)
    ap.add_argument("--seed", type=int, default=1)
    args = ap.parse_args()

    spots = [s for deck in json.loads(DECK.read_text())["decks"] for s in deck["spots"]]
    rng = random.Random(args.seed)
    print(f"{len(spots)} Drill spots, {len(ranked.pool())} ranked close-call spots, window {rank.WINDOW}, placement {rank.PLACEMENT}, {args.runs} runs per player")
    report("drill", args.runs, drill_players(rng), lambda play: drill_window(rng, spots, play))
    report("ranked", args.runs, ranked_players(rng), lambda play: ranked_window(rng, play))


def report(track: str, runs: int, players, make_window) -> None:
    tiers = rank.TIERS_BY_TRACK[track]
    names = [n for n, _ in tiers]
    print(f"\n== {track} (floors: " + ", ".join(f"{n} {f:g}" for n, f in tiers) + ") ==")
    print(f"{'player':10} {'mean':>6} {'p10':>6} {'p50':>6} {'p90':>6}   " + " ".join(f"{n[:4]:>5}" for n in names) + "   median tier")
    for name, play in players.items():
        forms = [rank.rating_snapshot(make_window(play), track)["form"] for _ in range(runs)]
        share = [sum(1 for f in forms if rank._tier_index(f, tiers) == i) / runs for i in range(len(tiers))]
        median = pct(forms, 0.5)
        print(
            f"{name:10} {statistics.mean(forms):6.1f} {pct(forms, 0.1):6.1f} {median:6.1f} {pct(forms, 0.9):6.1f}   "
            + " ".join(f"{s * 100:4.0f}%" for s in share)
            + f"   {names[rank._tier_index(median, tiers)]}"
        )


if __name__ == "__main__":
    main()
