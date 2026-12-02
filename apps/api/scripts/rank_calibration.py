"""Where do simulated players land on the rank? (docs/rank-mvp.md 3.4)

Plays imaginary players over the real Drill deck and the practice table's close calls, grades them the way
the app does, and prints the form each one reaches over a window of WINDOW decisions, so the tier thresholds
in app/rank.py come from data instead of guesses. Run from apps/api (no database, no network):

    python scripts/rank_calibration.py            # 4000 windows per player
    python scripts/rank_calibration.py --runs 500 # quicker

Players:
  random      picks any legal action with equal chance (the floor: nobody should rank above Bronze here)
  top         always picks the best action (the ceiling for the grading)
  mix         plays the solver's own mixed strategy on the Drill; on the table (which has one right answer) it
              is the same as `top`
  noisy-NN    picks the best action NN% of the time and a random one otherwise

Sessions (what the window is made of):
  drill       50 Drill decisions (weight 1, graded 1 / 0.5 / 0 against the solver's mix)
  table       50 practice-table close calls (weight 0.5, graded 1 or 0 against the reference charts)
  mixed       25 of each, shuffled

The table's pool is rebuilt here from the same two data files the app uses, with the same "close call" rule as
lib/practiceTable.ts (isCloseCall): a hand one step away on the grid gets a different answer at that spot.
Spots are drawn uniformly; the app deals random tables, which weights them a little differently.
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

ROOT = Path(__file__).resolve().parents[3]
DECK = ROOT / "apps/web/src/data/drill-deck.json"
OPENS = ROOT / "apps/web/src/data/open-ranges.json"
PAIRS = ROOT / "apps/web/src/data/preflop-pairs.json"
BEST, GOOD = 0.4, 0.1  # lib/drill.ts: BEST_FREQUENCY and GOOD_FREQUENCY. Keep in step.
RANKS = "AKQJT98765432"


def grade(spot: dict, chosen: str) -> float:
    mix = spot["mix"]
    top = max(spot["actions"], key=lambda a: mix.get(a, 0.0))
    f = mix.get(chosen, 0.0)
    if f >= BEST or chosen == top:
        return 1.0
    return 0.5 if f >= GOOD else 0.0


# --- the practice table's close calls ---------------------------------------------------------------


def neighbours(label: str) -> list[str]:
    """lib/practiceTable.ts `neighbours`: one step on the 13x13 grid."""
    if len(label) == 2:
        i = RANKS.index(label[0])
        return [RANKS[j] * 2 for j in (i - 1, i + 1) if 0 <= j < 13]
    hi, lo, kind = RANKS.index(label[0]), RANKS.index(label[1]), label[2]
    out = [
        f"{RANKS[h]}{RANKS[l]}{kind}"
        for h, l in ((hi - 1, lo), (hi + 1, lo), (hi, lo - 1), (hi, lo + 1))
        if 0 <= h < 13 and 0 <= l < 13 and h < l
    ]
    return out + [f"{label[0]}{label[1]}{'o' if kind == 's' else 's'}"]


def all_hands() -> list[str]:
    out = []
    for i in range(13):
        for j in range(i, 13):
            if i == j:
                out.append(RANKS[i] * 2)
            else:
                out += [f"{RANKS[i]}{RANKS[j]}s", f"{RANKS[i]}{RANKS[j]}o"]
    return out


def table_pool() -> list[dict]:
    """Every close-call spot: {id, options, correct}."""
    opens = {seat: set(hands) for seat, hands in json.loads(OPENS.read_text()).items()}
    pairs = json.loads(PAIRS.read_text())
    pool = []

    def add(kind, hero, opp, answer_of, options):
        for hand in all_hands():
            correct = answer_of(hand)
            if any(answer_of(n) != correct for n in neighbours(hand)):
                pool.append({"id": f"{kind}:{hero}:{opp or '-'}:{hand}", "options": options, "correct": correct})

    for seat in ("UTG", "HJ", "CO", "BTN", "SB"):
        add("open", seat, None, lambda h, s=seat: "raise" if h in opens[s] else "fold", ["fold", "raise"])
    for key, pair in pairs.items():
        opener, defender = key.split(">")
        three, flat = set(pair["threeBet"]), set(pair["flat"])
        add(
            "vs-open",
            defender,
            opener,
            lambda h, t=three, f=flat: "raise" if h in t else "call" if h in f else "fold",
            ["fold", "call", "raise"],
        )
    return pool


# --- players ----------------------------------------------------------------------------------------


def players(rng: random.Random):
    """Each player is (drill_pick, table_pick)."""

    def top(s):
        return max(s["actions"], key=lambda a: s["mix"].get(a, 0.0))

    def mix(s):
        return rng.choices(s["actions"], weights=[max(s["mix"].get(a, 0.0), 0.0) for a in s["actions"]])[0]

    def noisy(p):
        return (
            lambda s: top(s) if rng.random() < p else rng.choice(s["actions"]),
            lambda s: s["correct"] if rng.random() < p else rng.choice(s["options"]),
        )

    return {
        "random": (lambda s: rng.choice(s["actions"]), lambda s: rng.choice(s["options"])),
        "mix": (mix, lambda s: s["correct"]),
        "top": (top, lambda s: s["correct"]),
        **{f"noisy-{int(p * 100)}": noisy(p) for p in (0.9, 0.75, 0.6)},
    }


def pct(values: list[float], q: float) -> float:
    s = sorted(values)
    return s[min(len(s) - 1, int(q * len(s)))]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--runs", type=int, default=4000)
    ap.add_argument("--seed", type=int, default=1)
    args = ap.parse_args()

    spots = [s for deck in json.loads(DECK.read_text())["decks"] for s in deck["spots"]]
    table = table_pool()
    rng = random.Random(args.seed)
    day = rank.DAY_MS
    print(f"{len(spots)} Drill spots, {len(table)} table close calls, window {rank.WINDOW}, placement {rank.PLACEMENT}, {args.runs} runs per player")
    print(f"table weight {rank.SOURCE_WEIGHT['table']}, Drill weight {rank.SOURCE_WEIGHT['drill']}")
    sessions = {"drill": (rank.WINDOW, 0), "table": (0, rank.WINDOW), "mixed": (rank.WINDOW // 2, rank.WINDOW - rank.WINDOW // 2)}
    for session, (n_drill, n_table) in sessions.items():
        print(f"\n== {session} sessions ({n_drill} Drill + {n_table} table decisions) ==")
        print(f"{'player':10} {'mean':>6} {'p10':>6} {'p50':>6} {'p90':>6}   tier at the median")
        for name, (drill_pick, table_pick) in players(rng).items():
            forms = []
            for _ in range(args.runs):
                # One session a day, distinct spots, so the once-per-day rule never drops one.
                made = [("drill", s, grade(s, drill_pick(s))) for s in rng.sample(spots, n_drill)]
                made += [("table", s, 1.0 if table_pick(s) == s["correct"] else 0.0) for s in rng.sample(table, n_table)]
                rng.shuffle(made)
                decisions = [rank.Decision(src, s["id"], pts, i * 1000, f"{i:04d}") for i, (src, s, pts) in enumerate(made)]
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
