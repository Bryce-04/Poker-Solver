"""Builds the river library: a pre-solved strategy for EVERY hand on the river, after the flop and turn lines the practice table can play.

Run from apps/api with the project venv active (it re-solves every flop and turn first, since the river's ranges are
narrowed from the turn's solution, which is narrowed from the flop's):

    python scripts/make_river_library.py                      # BTN vs BB, every flop of the flop library
    python scripts/make_river_library.py --boards 1           # a quick try

Chains the way the practice table plays a hand: flop -> a flop line (checked through, a 25% bet called, a 75% bet
called, see make_turn_library.LINES) -> the turn card the turn library deals -> the same three lines on the turn -> one
river card per (turn, line), seeded. The river's ranges are the turn's, narrowed by the turn line with the solver's
own `posterior_ranges`; the pot and stacks are what the two lines leave. Per river the same first-decision nodes as the
flop and turn libraries are stored for every live combo. One file is written to apps/web/src/data/river-library/.
A hand dropped from a narrowed range (the equilibrium never took that line with it) is simply not in the list.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

from poker_solver.cards import parse_card
from poker_solver.range_cfr import RangeCfrTrainer, RangeSpotConfig

from make_flop_library import BOARDS, MATCHUPS, MAX_ITERATIONS, STACK_BB, TARGET_EXPLOITABILITY_PCT, ranges
from make_turn_library import LINES, after_line, draw_card, live, solve_street, solve_turn_with_trainer


# A river in a small pot (both streets checked) needs more than the flop's 250 iterations to get under 0.5% of a pot that
# small; a solve stops the moment it reaches the target, so the cap only matters to the ones that need it.
RIVER_MAX_ITERATIONS = 1000


def solve_river(turn_board: list[str], flop_line: str, turn_line: str, turn_trainer: RangeCfrTrainer, pot: float, stack: float) -> dict:
    """The river after `turn_line` on a turn that followed `flop_line`; `pot` and `stack` are the turn's own."""
    river = draw_card(tuple(turn_board), turn_line)
    narrowed0, narrowed1 = (live(r) for r in turn_trainer.posterior_ranges(LINES[turn_line]))
    new_pot, new_stack = after_line(LINES[turn_line], pot, stack)
    _, record = solve_street([*turn_board, river], narrowed0, narrowed1, new_pot, new_stack, RIVER_MAX_ITERATIONS)
    return {"flop": turn_board[:3], "flopLine": flop_line, "line": turn_line, **record}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--matchup", default="btn-bb", choices=[m.id for m in MATCHUPS])
    ap.add_argument("--boards", type=int, default=len(BOARDS), help="only the first N flops")
    args = ap.parse_args()

    m = next(x for x in MATCHUPS if x.id == args.matchup)
    out_dir = Path(__file__).resolve().parents[2] / "web" / "src" / "data" / "river-library"
    out_dir.mkdir(parents=True, exist_ok=True)
    oop_range, ip_range = ranges(m)
    started = time.perf_counter()
    boards = []
    for flop_text in BOARDS[: args.boards]:
        flop_trainer = RangeCfrTrainer(
            RangeSpotConfig(
                board=tuple(parse_card(c) for c in flop_text.split()),
                pot_bb=m.pot_bb,
                effective_stack_bb=STACK_BB,
                range0=oop_range,
                range1=ip_range,
            )
        )
        flop_trainer.train_until(TARGET_EXPLOITABILITY_PCT, MAX_ITERATIONS)
        for flop_line in LINES:
            turn_trainer, turn = solve_turn_with_trainer(flop_text, flop_line, flop_trainer, m.pot_bb, STACK_BB)
            for turn_line in LINES:
                t0 = time.perf_counter()
                boards.append(solve_river(turn["board"], flop_line, turn_line, turn_trainer, turn["potBb"], turn["stackBb"]))
                b = boards[-1]
                print(
                    f"{m.id} {' '.join(b['board'])} after {flop_line} / {turn_line}: exploitability "
                    f"{b['exploitabilityPct']:.2f}% of pot, {len(b['oop'])}/{len(b['ip'])} combos, {time.perf_counter() - t0:.1f}s",
                    flush=True,
                )
    library = {
        "id": m.id,
        "street": "river",
        "name": m.name,
        "oop": m.oop.value,
        "ip": m.ip.value,
        "worstExploitabilityPct": max(b["exploitabilityPct"] for b in boards),
        "boards": boards,
    }
    path = out_dir / f"{m.id}.json"
    path.write_text(json.dumps(library, separators=(",", ":")) + "\n")
    print(f"wrote {path.name}: {len(boards)} rivers, {path.stat().st_size / 1e6:.2f} MB, {time.perf_counter() - started:.0f}s", flush=True)


if __name__ == "__main__":
    sys.exit(main())
