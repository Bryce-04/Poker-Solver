"""Where do simulated players land on the rank? (docs/rank-mvp.md 3.4)

Plays imaginary players over the real Drill deck, grades them the way the Drill does, and prints the
form each one reaches over a window of WINDOW decisions, so the tier thresholds in app/rank.py come
from data instead of guesses. Run from apps/api (no database, no network):

    python scripts/rank_calibration.py            # 4000 windows per player
    python scripts/rank_calibration.py --runs 500 # quicker

Players:
  random      picks any legal action with equal chance (the floor: nobody should rank above Bronze here)
  top         always picks the solver's most frequent action (the ceiling for the Drill's grading)
  mix         plays the solver's own mixed strategy (what perfect play looks like under this grading)
  noisy-NN    picks the top action NN% of the time and a random one otherwise
"""

from __future__ import annotations

import argparse
import json
import random
import statistics
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import rank  # noqa: E402

DECK = Path(__file__).resolve().parents[3] / "apps/web/src/data/drill-deck.json"
BEST, GOOD = 0.4, 0.1  # lib/drill.ts: BEST_FREQUENCY and GOOD_FREQUENCY. Keep in step.


def grade(spot: dict, chosen: str) -> float:
    mix = spot["mix"]
    top = max(spot["actions"], key=lambda a: mix.get(a, 0.0))
    f = mix.get(chosen, 0.0)
    if f >= BEST or chosen == top:
        return 1.0
    return 0.5 if f >= GOOD else 0.0


def players(rng: random.Random):
    def top(s):
        return max(s["actions"], key=lambda a: s["mix"].get(a, 0.0))

    def rand(s):
        return rng.choice(s["actions"])

    def mix(s):
        return rng.choices(s["actions"], weights=[max(s["mix"].get(a, 0.0), 0.0) for a in s["actions"]])[0]

    def noisy(p):
        return lambda s: top(s) if rng.random() < p else rand(s)

    return {"random": rand, "mix": mix, "top": top, **{f"noisy-{int(p * 100)}": noisy(p) for p in (0.9, 0.75, 0.6)}}


def pct(values: list[float], q: float) -> float:
    s = sorted(values)
    return s[min(len(s) - 1, int(q * len(s)))]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--runs", type=int, default=4000)
    ap.add_argument("--seed", type=int, default=1)
    args = ap.parse_args()

    spots = [s for deck in json.loads(DECK.read_text())["decks"] for s in deck["spots"]]
    rng = random.Random(args.seed)
    day = rank.DAY_MS
    print(f"{len(spots)} spots, window {rank.WINDOW}, placement {rank.PLACEMENT}, {args.runs} runs per player\n")
    print(f"{'player':10} {'mean':>6} {'p10':>6} {'p50':>6} {'p90':>6}   tier at the median")
    for name, play in players(rng).items():
        forms = []
        for _ in range(args.runs):
            # One session a day, WINDOW distinct spots, so the once-per-day rule never drops one.
            picked = rng.sample(spots, rank.WINDOW)
            decisions = [
                rank.Decision("drill", s["id"], grade(s, play(s)), i * 1000, f"{i:04d}") for i, s in enumerate(picked)
            ]
            forms.append(rank.rank_snapshot(decisions)["form"])
        median = pct(forms, 0.5)
        tier = rank.TIERS[rank._tier_index(median)][0]
        print(
            f"{name:10} {statistics.mean(forms):6.1f} {pct(forms, 0.1):6.1f} {median:6.1f} {pct(forms, 0.9):6.1f}   {tier}"
        )
    print("\nCurrent tier floors:", ", ".join(f"{n} {f:g}" for n, f in rank.TIERS))
    print(f"(1 day = {day} ms; sessions here are one per day)")


if __name__ == "__main__":
    main()
