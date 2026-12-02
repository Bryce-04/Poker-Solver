"""Builds the turn library: a pre-solved strategy for EVERY hand on the turn, after the flop lines the practice table can play.

Run from apps/api with the project venv active:

    python scripts/make_turn_library.py                       # BTN vs BB, every flop of the flop library
    python scripts/make_turn_library.py --boards 2            # a quick try

The turn's ranges are not the preflop ranges: each player's range is narrowed by what they did on the flop. So for
each flop of the flop library this solves the flop, narrows both ranges with the solver's own `posterior_ranges` for
each flop line below, deals one turn card, and solves the turn with those ranges and the pot and stacks that line
leaves. The lines are the ones where the flop library already holds what both players do (a bet being called, or a check
going back), so the practice table can follow a hand from its flop decision to the turn:

  check, check              the flop was checked through
  bet_small, call           a 25% pot bet, called
  bet_medium, call          a 75% pot bet, called

Per (flop, line) one turn card is drawn (seeded, so the same code gives the same library), and the same first-decision
nodes as the flop library are stored for every live combo: the out-of-position player's root, the in-position player
after a check, and in position facing each bet size. Whole percents, as there. One file per matchup is written to
apps/web/src/data/turn-library/. A hand dropped from a narrowed range (the equilibrium never took that line with it) is
simply not in the list, so a hand that played an off-equilibrium line cannot continue.
"""

from __future__ import annotations

import argparse
import json
import random
import sys
import time
from pathlib import Path

from poker_solver.betting_round import BET_SIZE_MENU
from poker_solver.cards import parse_card
from poker_solver.combos import combo_key
from poker_solver.range_cfr import RangeCfrTrainer, RangeSpotConfig

from make_flop_library import BOARDS, MATCHUPS, STACK_BB, TARGET_EXPLOITABILITY_PCT, MAX_ITERATIONS, ranges, rows

FRACTION = {label: frac for frac, label in BET_SIZE_MENU}

# The flop lines a hand can be followed through, by the name the library files and the web app use.
LINES: dict[str, tuple[str, ...]] = {
    "check-check": ("check", "check"),
    "bet_small-call": ("bet_small", "call"),
    "bet_medium-call": ("bet_medium", "call"),
}


def after_line(line: tuple[str, ...], pot: float, stack: float) -> tuple[float, float]:
    """The pot and each player's stack once the flop line has played: a bet and a call each put in `fraction * pot`."""
    if line == ("check", "check"):
        return pot, stack
    put_in = FRACTION[line[0]] * pot
    return pot + 2 * put_in, stack - put_in


def live(weights: dict[str, float]) -> dict[str, float]:
    """The narrowed range without the combos the line ruled out."""
    return {k: v for k, v in weights.items() if v > 1e-6}


def draw_card(board: tuple[str, ...], name: str) -> str:
    """The next street's card for a board and the line played on it: seeded, so the same code gives the same library."""
    rng = random.Random(f"{' '.join(board)}|{name}")
    taken = set(board)
    deck = [r + s for r in "AKQJT98765432" for s in "shdc" if r + s not in taken]
    return rng.choice(deck)


def solve_street(
    board: list[str], range0: dict, range1: dict, pot: float, stack: float, max_iterations: int = MAX_ITERATIONS
) -> tuple[RangeCfrTrainer, dict]:
    """Solves one street with the given ranges and returns the trainer (so the next street can narrow from it) and the
    first-decision nodes for every live combo. Shared by the turn and river libraries."""
    trainer = RangeCfrTrainer(
        RangeSpotConfig(
            board=tuple(parse_card(c) for c in board),
            pot_bb=pot,
            effective_stack_bb=stack,
            range0=range0,
            range1=range1,
        )
    )
    exploitability = trainer.train_until(TARGET_EXPLOITABILITY_PCT, max_iterations)
    root_actions, _ = trainer.average_strategy(())
    nodes = {"root": rows(trainer, (), 0), "check": rows(trainer, ("check",), 1)}
    for action in root_actions:
        if action.startswith("bet_") or action == "all_in":
            nodes[action] = rows(trainer, (action,), 1)
    return trainer, {
        "board": board,
        "potBb": round(pot, 3),
        "stackBb": round(stack, 3),
        "exploitabilityPct": round(float(exploitability), 3),
        "oop": [combo_key(c) for c in trainer.combos[0]],
        "ip": [combo_key(c) for c in trainer.combos[1]],
        "nodes": nodes,
    }


def solve_turn_with_trainer(
    flop_text: str, name: str, flop_trainer: RangeCfrTrainer, pot: float, stack: float
) -> tuple[RangeCfrTrainer, dict]:
    flop = flop_text.split()
    turn = draw_card(tuple(flop), name)
    narrowed0, narrowed1 = (live(r) for r in flop_trainer.posterior_ranges(LINES[name]))
    new_pot, new_stack = after_line(LINES[name], pot, stack)
    trainer, record = solve_street([*flop, turn], narrowed0, narrowed1, new_pot, new_stack)
    return trainer, {"flop": flop, "line": name, **record}


def solve_turn(flop_text: str, name: str, flop_trainer: RangeCfrTrainer, pot: float, stack: float) -> dict:
    return solve_turn_with_trainer(flop_text, name, flop_trainer, pot, stack)[1]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--matchup", default="btn-bb", choices=[m.id for m in MATCHUPS])
    ap.add_argument("--boards", type=int, default=len(BOARDS), help="only the first N flops")
    args = ap.parse_args()

    m = next(x for x in MATCHUPS if x.id == args.matchup)
    out_dir = Path(__file__).resolve().parents[2] / "web" / "src" / "data" / "turn-library"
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
        for name in LINES:
            t0 = time.perf_counter()
            boards.append(solve_turn(flop_text, name, flop_trainer, m.pot_bb, STACK_BB))
            b = boards[-1]
            print(
                f"{m.id} {flop_text} + {b['board'][3]} after {name}: exploitability {b['exploitabilityPct']:.2f}% of pot, "
                f"{len(b['oop'])}/{len(b['ip'])} combos, {time.perf_counter() - t0:.1f}s",
                flush=True,
            )
    library = {
        "id": m.id,
        "street": "turn",
        "name": m.name,
        "oop": m.oop.value,
        "ip": m.ip.value,
        "worstExploitabilityPct": max(b["exploitabilityPct"] for b in boards),
        "boards": boards,
    }
    path = out_dir / f"{m.id}.json"
    path.write_text(json.dumps(library, separators=(",", ":")) + "\n")
    print(f"wrote {path.name}: {len(boards)} turns, {path.stat().st_size / 1e6:.2f} MB, {time.perf_counter() - started:.0f}s", flush=True)


if __name__ == "__main__":
    sys.exit(main())
